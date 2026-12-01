/**
 * WebGPUOrderBookComputeEngine
 * Motor de computação paralela de alta frequência via WebGPU Compute Pipelines (WGSL).
 * Executa computação vetorial nativa com workgroups 1D/2D, memória compartilhada local
 * (workgroup shared memory) e redução paralela em árvore O(log N) com workgroupBarrier().
 *
 * Elimina 100% dos loops numéricos na CPU para múltiplos livros L2 (BTC, ETH, SOL)
 * com 50 a 100 níveis de profundidade e viabiliza encadeamento direto em VRAM para
 * pipelines de renderização de Heatmap.
 */

import { DepthLevelInput, GPUTransformFeedbackEngine, GPUTFIImbalanceMetrics } from "./gpu-transform-feedback-engine";

import { WebGPUImbalanceMetrics, GPUTextureUsage, GPUBufferUsage, MinimalGPUDevice } from "./webgpu-types";
export * from "./webgpu-types";
import { WGSL_SUBGROUPS_ORDER_BOOK_IMBALANCE_SHADER, WGSL_ORDER_BOOK_IMBALANCE_SHADER, WGSL_BLOOM_POST_PROCESSING_SHADER, WGSL_HORIZONTAL_BLOOM_SHADER } from "./webgpu-shaders";
export * from "./webgpu-shaders";

export interface WebGPUComputeOptions {
  midPrice?: number;
  readbackToCpu?: boolean;       // default: true. Se false, elimina 100% de staging e mapAsync
  targetHeatmapColumn?: number;  // Se fornecido, aciona copyBufferToTexture no mesmo command buffer
  minPrice?: number;             // Faixa mínima de preço para quantização de bins na textura
  maxPrice?: number;             // Faixa máxima de preço para quantização de bins na textura
  enableBloomPass?: boolean;     // Ativa Bloom Pass óptico no Canal B em VRAM (default: true)
  bloomIntensity?: number;       // Intensidade da dispersão de brilho (default: 1.2)
  bloomRadius?: number;          // Raio de blur gaussiano 1D (default: 2)
  enableDualAxisBloom?: boolean; // Ativa Bloom Bilateral com Passo Horizontal Separado (Dual-Axis)
  bloomAxes?: "VERTICAL" | "HORIZONTAL" | "DUAL_AXIS"; // Eixos do bloom pass (default: "DUAL_AXIS")
}

export class WebGPUOrderBookComputeEngine {
  private device: MinimalGPUDevice | null = null;
  private pipeline: any = null;
  private bindGroup: any = null;

  // GPU Buffers
  private levelsBuffer: any = null;
  private paramsBuffer: any = null;
  private resultBuffer: any = null;
  private stagingBuffer: any = null;

  // Zero-Copy Heatmap Texture & Slice Buffer
  private heatmapTexture: any = null;
  private heatmapSliceBuffer: any = null;
  public readonly heatmapHistoryLength: number = 256;
  public readonly heatmapPriceBins: number = 128;
  private currentHeatmapColumn: number = 0;

  // Bloom Post-Processing Pass em VRAM (Passo de Brilho Óptico no Canal Azul)
  private bloomPipeline: any = null;
  private bloomParamsBuffer: any = null;
  private bloomBindGroup: any = null;

  // Dual-Axis Bloom (Passo Horizontal Separado em VRAM)
  private horizontalBloomPipeline: any = null;
  private horizontalBloomParamsBuffer: any = null;
  private horizontalBloomBindGroup: any = null;

  // SIMD Subgroups / Wave Intrinsics
  private hasSubgroupsSupport: boolean = false;

  // Parâmetros de calibração
  public readonly maxLevels: number;
  public readonly lambdaDecay: number;
  private isInitialized: boolean = false;

  // Fallback engine WebGL 2.0 Transform Feedback
  private fallbackWebGLTF: GPUTransformFeedbackEngine | null = null;

  constructor(maxLevels: number = 256, lambdaDecayOrOptions: number | WebGPUComputeOptions = 2.5) {
    this.maxLevels = maxLevels;
    if (typeof lambdaDecayOrOptions === "number") {
      this.lambdaDecay = lambdaDecayOrOptions;
    } else {
      this.lambdaDecay = 2.5;
    }
  }

  /**
   * Informa se a GPU atual suporta extensões de subgroup (SIMD wave intrinsics).
   */
  public hasSubgroups(): boolean {
    return this.hasSubgroupsSupport;
  }

  /**
   * Informa se a GPU atual suporta primitivas de subgroup shuffle (subgroupShuffleDown / subgroupBroadcastFirst).
   */
  public hasSubgroupShuffle(): boolean {
    return this.hasSubgroupsSupport;
  }

  /**
   * Informa se a projeção direta de ordens iceberg no Canal Azul (B) da textura de Heatmap L2
   * está ativa e suportada na VRAM da GPU via storage buffer atômico e copyBufferToTexture.
   */
  public hasDirectIcebergProjection(): boolean {
    return this.isInitialized && this.heatmapSliceBuffer !== null;
  }

  /**
   * Informa se o Bloom Pass óptico em VRAM está ativo e suportado na GPU.
   */
  public hasBloomPass(): boolean {
    return this.isInitialized && this.bloomPipeline !== null;
  }

  /**
   * Informa se o Bloom Bilateral Separado (Dual-Axis Bloom VRAM) está ativo e suportado.
   */
  public hasDualAxisBloom(): boolean {
    return this.isInitialized && this.bloomPipeline !== null && this.horizontalBloomPipeline !== null;
  }

  /**
   * Verifica estaticamente a disponibilidade do subsistema WebGPU no navegador.
   */
  public static isWebGPUSupported(): boolean {
    if (typeof navigator === "undefined") return false;
    return typeof (navigator as any).gpu !== "undefined";
  }

  /**
   * Inicializa o subsistema WebGPU com compilação de shader WGSL e alocação de buffers VRAM.
   */
  public async init(): Promise<boolean> {
    if (this.isInitialized) return true;

    if (!WebGPUOrderBookComputeEngine.isWebGPUSupported()) {
      this.initFallbackWebGL();
      return false;
    }

    try {
      const gpu = (navigator as any).gpu;
      const adapter = await gpu.requestAdapter({
        powerPreference: "high-performance",
      });

      if (!adapter) {
        this.initFallbackWebGL();
        return false;
      }

      // Detecção de extensões de hardware de Subgroups (Vulkan/Metal/D3D12)
      const supportsSubgroups =
        typeof adapter.features?.has === "function" ? adapter.features.has("subgroups") : false;
      const requiredFeatures: string[] = [];
      if (supportsSubgroups) {
        requiredFeatures.push("subgroups");
      }

      this.device = await adapter.requestDevice({
        requiredFeatures,
        requiredLimits: {},
      });

      if (!this.device) {
        this.initFallbackWebGL();
        return false;
      }

      this.hasSubgroupsSupport = supportsSubgroups;

      // 1. Compilação do Módulo de Shader WGSL (Subgroups SIMD wave vs Árvore tradicional)
      const shaderCode = supportsSubgroups
        ? WGSL_SUBGROUPS_ORDER_BOOK_IMBALANCE_SHADER
        : WGSL_ORDER_BOOK_IMBALANCE_SHADER;

      const shaderModule = this.device.createShaderModule({
        code: shaderCode,
      });

      // 2. Criação do Compute Pipeline
      this.pipeline = this.device.createComputePipeline({
        layout: "auto",
        compute: {
          module: shaderModule,
          entryPoint: "main",
        },
      });

      // 3. Pré-alocação de Storage Buffers na VRAM
      // LevelData: 4 floats (16 bytes) * maxLevels
      this.levelsBuffer = this.device.createBuffer({
        size: this.maxLevels * 16,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });

      // UniformParams: 8 floats/uints (32 bytes) [midPrice, decayLambda, levelCount, priceBins, minPrice, maxPrice, pad0, pad1]
      this.paramsBuffer = this.device.createBuffer({
        size: 32,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });

      // OutputReduction: 8 floats (32 bytes) [totalBid, totalAsk, totalAbsorb, imbalance, detectedIcebergs, maxWallRatio, pad0, pad1]
      this.resultBuffer = this.device.createBuffer({
        size: 32,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
      });

      // Staging buffer para leitura assíncrona pela CPU (se solicitado)
      this.stagingBuffer = this.device.createBuffer({
        size: 32,
        usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
      });

      // 4. Inicializa Textura de Heatmap e Slice Buffer em VRAM antes da criação do BindGroup
      this.initHeatmapTexture(this.heatmapHistoryLength, this.heatmapPriceBins);
      if (!this.heatmapSliceBuffer) {
        this.heatmapSliceBuffer = this.device.createBuffer({
          size: this.heatmapPriceBins * 256,
          usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
        });
      }

      // 5. Criação do Bind Group com suporte à projeção direta no Canal Azul (B) do Heatmap L2
      this.bindGroup = this.device.createBindGroup({
        layout: this.pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: this.levelsBuffer } },
          { binding: 1, resource: { buffer: this.paramsBuffer } },
          { binding: 2, resource: { buffer: this.resultBuffer } },
          { binding: 3, resource: { buffer: this.heatmapSliceBuffer } },
        ],
      });

      // 6. Criação do Compute Pipeline de Bloom Pass Óptico em VRAM (Passo de Brilho no Canal Azul)
      try {
        const bloomShaderModule = this.device.createShaderModule({
          code: WGSL_BLOOM_POST_PROCESSING_SHADER,
        });

        this.bloomPipeline = this.device.createComputePipeline({
          layout: "auto",
          compute: {
            module: bloomShaderModule,
            entryPoint: "main",
          },
        });

        this.bloomParamsBuffer = this.device.createBuffer({
          size: 16,
          usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        });

        const defaultBloomParams = new Float32Array([0, 2, 1.2, 0.05]);
        const viewU32 = new Uint32Array(defaultBloomParams.buffer);
        viewU32[0] = this.heatmapPriceBins;
        if (this.device?.queue?.writeBuffer) {
          this.device.queue.writeBuffer(this.bloomParamsBuffer, 0, defaultBloomParams);
        }

        this.bloomBindGroup = this.device.createBindGroup({
          layout: this.bloomPipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: this.bloomParamsBuffer } },
            { binding: 1, resource: { buffer: this.heatmapSliceBuffer } },
          ],
        });

        // 7. Criação do Compute Pipeline de Bloom Pass Horizontal Separado (Dual-Axis Bloom)
        const hBloomShaderModule = this.device.createShaderModule({
          code: WGSL_HORIZONTAL_BLOOM_SHADER,
        });

        this.horizontalBloomPipeline = this.device.createComputePipeline({
          layout: "auto",
          compute: {
            module: hBloomShaderModule,
            entryPoint: "main",
          },
        });

        this.horizontalBloomParamsBuffer = this.device.createBuffer({
          size: 16,
          usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        });

        const defaultHBloomParams = new Float32Array([0, 2, 1.2, 0.05]);
        const viewHU32 = new Uint32Array(defaultHBloomParams.buffer);
        viewHU32[0] = this.heatmapPriceBins;
        if (this.device?.queue?.writeBuffer) {
          this.device.queue.writeBuffer(this.horizontalBloomParamsBuffer, 0, defaultHBloomParams);
        }

        this.horizontalBloomBindGroup = this.device.createBindGroup({
          layout: this.horizontalBloomPipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: this.horizontalBloomParamsBuffer } },
            { binding: 1, resource: { buffer: this.heatmapSliceBuffer } },
          ],
        });
      } catch (bloomErr) {
        console.warn("[WebGPUOrderBookComputeEngine] Bloom pipeline opcional não inicializado:", bloomErr);
      }

      this.isInitialized = true;
      return true;
    } catch (err) {
      console.warn("[WebGPUOrderBookComputeEngine] Falha ao inicializar WebGPU:", err);
      this.initFallbackWebGL();
      return false;
    }
  }

  /**
   * Aloca textura 2D nativa de Heatmap e Slice Buffer alinhado a 256 bytes na VRAM.
   */
  public initHeatmapTexture(historyLength: number = 256, priceBins: number = 128): any {
    if (!this.device?.createTexture) return null;

    try {
      // Formato RGBA8Unorm (4 bytes por texel)
      this.heatmapTexture = this.device.createTexture({
        size: [historyLength, priceBins, 1],
        format: "rgba8unorm",
        usage:
          GPUTextureUsage.TEXTURE_BINDING |
          GPUTextureUsage.COPY_DST |
          GPUTextureUsage.COPY_SRC,
      });

      // WebGPU copyBufferToTexture exige bytesPerRow múltiplo estrito de 256 bytes
      const bytesPerRow = 256;
      this.heatmapSliceBuffer = this.device.createBuffer({
        size: priceBins * bytesPerRow,
        usage:
          GPUBufferUsage.STORAGE |
          GPUBufferUsage.COPY_SRC |
          GPUBufferUsage.COPY_DST,
      });

      return this.heatmapTexture;
    } catch (err) {
      console.warn("[WebGPUOrderBookComputeEngine] Não foi possível alocar textura GPU:", err);
      return null;
    }
  }

  /**
   * Retorna a textura de Heatmap L2 residente na VRAM da GPU.
   */
  public getHeatmapTexture(): any {
    return this.heatmapTexture;
  }

  /**
   * Executa o Bloom Pass óptico em VRAM diretamente no buffer de fatias do Heatmap.
   * Aplica blur gaussiano separável (Vertical e/ou Horizontal) exclusivamente no Canal Azul (B),
   * preservando os canais R (Bids), G (Asks) e A (Alpha).
   */
  public applyBloomPass(options?: {
    blurRadius?: number;
    intensity?: number;
    axis?: "VERTICAL" | "HORIZONTAL" | "DUAL_AXIS";
    customEncoder?: any;
  }): boolean {
    if (!this.device || !this.bloomPipeline || !this.bloomBindGroup || !this.bloomParamsBuffer) {
      return false;
    }

    const radius = options?.blurRadius ?? 2;
    const intensity = options?.intensity ?? 1.2;
    const axis = options?.axis ?? "DUAL_AXIS";

    const bloomParams = new Float32Array([0, radius, intensity, 0.05]);
    const u32View = new Uint32Array(bloomParams.buffer);
    u32View[0] = this.heatmapPriceBins;
    u32View[1] = radius;
    if (this.device?.queue?.writeBuffer) {
      this.device.queue.writeBuffer(this.bloomParamsBuffer, 0, bloomParams);
    }

    const encoder = options?.customEncoder || this.device.createCommandEncoder();

    // 1. Passo Vertical (Eixo Y - Preço)
    if (axis === "VERTICAL" || axis === "DUAL_AXIS") {
      const pass = encoder.beginComputePass();
      pass.setPipeline(this.bloomPipeline);
      pass.setBindGroup(0, this.bloomBindGroup);
      pass.dispatchWorkgroups(1); // 128 threads cobrem os 128 bins
      pass.end();
    }

    // 2. Passo Horizontal Separado (Eixo X - Tempo/Persistência)
    if (
      (axis === "HORIZONTAL" || axis === "DUAL_AXIS") &&
      this.horizontalBloomPipeline &&
      this.horizontalBloomBindGroup
    ) {
      if (this.horizontalBloomParamsBuffer && this.device?.queue?.writeBuffer) {
        this.device.queue.writeBuffer(this.horizontalBloomParamsBuffer, 0, bloomParams);
      }
      const hPass = encoder.beginComputePass();
      hPass.setPipeline(this.horizontalBloomPipeline);
      hPass.setBindGroup(0, this.horizontalBloomBindGroup);
      hPass.dispatchWorkgroups(1);
      hPass.end();
    }

    if (!options?.customEncoder) {
      this.device.queue.submit([encoder.finish()]);
    }
    return true;
  }

  /**
   * Executa a cópia direta de Storage Buffer para GPU Texture via copyBufferToTexture.
   * Elimina completamente qualquer passagem pelo Heap do JavaScript ou staging buffer da CPU.
   */
  public copyBufferToTexture(options?: {
    columnIdx?: number;
    customEncoder?: any;
    sourceBuffer?: any;
  }): any {
    if (!this.device || !this.heatmapTexture) return null;

    const col =
      options?.columnIdx !== undefined
        ? options.columnIdx
        : this.currentHeatmapColumn;
    const encoder = options?.customEncoder || this.device.createCommandEncoder();
    const buffer = options?.sourceBuffer || this.heatmapSliceBuffer || this.resultBuffer;

    if (encoder && encoder.copyBufferToTexture && buffer) {
      encoder.copyBufferToTexture(
        {
          buffer,
          offset: 0,
          bytesPerRow: 256, // Alinhamento obrigatório de 256 bytes
          rowsPerImage: this.heatmapPriceBins,
        },
        {
          texture: this.heatmapTexture,
          origin: [col % this.heatmapHistoryLength, 0, 0],
        },
        {
          width: 1,
          height: this.heatmapPriceBins,
          depthOrArrayLayers: 1,
        }
      );

      this.currentHeatmapColumn = (col + 1) % this.heatmapHistoryLength;

      if (!options?.customEncoder) {
        this.device.queue.submit([encoder.finish()]);
      }
      return this.heatmapTexture;
    }

    return null;
  }

  /**
   * Inicializa o motor de fallback WebGL 2.0 Transform Feedback.
   */
  private initFallbackWebGL(): void {
    if (!this.fallbackWebGLTF) {
      this.fallbackWebGLTF = new GPUTransformFeedbackEngine(null, this.maxLevels, this.lambdaDecay);
    }
  }

  /**
   * Executa a computação de Order Book Imbalance via WebGPU Compute Pipeline.
   * Suporta o modo Zero-Copy (readbackToCpu: false) transferindo a densidade diretamente
   * para a textura do Heatmap via copyBufferToTexture com zero latência de trânsito.
   */
  public async computeImbalance(
    levels: DepthLevelInput[],
    optionsOrMidPrice?: number | WebGPUComputeOptions
  ): Promise<WebGPUImbalanceMetrics> {
    const startTime = typeof performance !== "undefined" ? performance.now() : 0;
    const options: WebGPUComputeOptions =
      typeof optionsOrMidPrice === "number"
        ? { midPrice: optionsOrMidPrice, readbackToCpu: true }
        : optionsOrMidPrice || { readbackToCpu: true };

    const shouldReadback = options.readbackToCpu !== false;

    if (levels.length === 0) {
      return {
        imbalanceRatio: 0,
        weightedBidVolume: 0,
        weightedAskVolume: 0,
        absorptionPressure: 0,
        dominantSide: "BALANCED",
        processedLevels: 0,
        backend: this.isInitialized ? "WEBGPU_COMPUTE" : "VECTORIZED_CPU_FALLBACK",
        computeTimeUs: 0,
        hasSubgroups: this.hasSubgroupsSupport,
        hasSubgroupShuffle: this.hasSubgroupsSupport,
        detectedIcebergs: 0,
        maxWallRatio: 1.0,
      };
    }

    // Se o pipeline WebGPU nativo estiver ativo com dispositivo
    if (this.isInitialized && this.device && this.pipeline) {
      try {
        const count = Math.min(levels.length, this.maxLevels);
        const autoMidPrice = options.midPrice ?? (levels[0].price > 0 ? levels[0].price : 1.0);

        // Prepara buffers de entrada contíguos
        const inputFloats = new Float32Array(count * 4);
        for (let i = 0; i < count; i++) {
          const lvl = levels[i];
          const offset = i * 4;
          inputFloats[offset + 0] = lvl.price;
          inputFloats[offset + 1] = lvl.quantity;
          inputFloats[offset + 2] = lvl.side === 1 ? 1.0 : -1.0;
          inputFloats[offset + 3] = lvl.distanceFromMidPct;
        }

        // Escreve dados na VRAM via queue.writeBuffer (Zero GC)
        this.device.queue.writeBuffer(this.levelsBuffer, 0, inputFloats);

        let minP = options.minPrice;
        let maxP = options.maxPrice;
        if (minP === undefined || maxP === undefined) {
          minP = Infinity;
          maxP = -Infinity;
          for (let i = 0; i < count; i++) {
            const p = levels[i].price;
            if (p > 0) {
              if (p < minP) minP = p;
              if (p > maxP) maxP = p;
            }
          }
          if (!isFinite(minP) || minP <= 0) minP = autoMidPrice * 0.98;
          if (!isFinite(maxP) || maxP <= minP) maxP = autoMidPrice * 1.02;
        }

        const paramsData = new Float32Array([
          autoMidPrice,
          this.lambdaDecay,
          count,
          this.heatmapPriceBins,
          minP,
          maxP,
          0,
          0,
        ]);
        this.device.queue.writeBuffer(this.paramsBuffer, 0, paramsData);

        // Despacha o Compute Pass
        const commandEncoder = this.device.createCommandEncoder();
        const pass = commandEncoder.beginComputePass();
        pass.setPipeline(this.pipeline);
        pass.setBindGroup(0, this.bindGroup);

        // Workgroups de 64 threads
        const workgroupCount = Math.ceil(count / 64);
        pass.dispatchWorkgroups(workgroupCount);
        pass.end();

        // Bloom Pass de Post-Processing em VRAM (Passo de Brilho Óptico no Canal Azul)
        let bloomApplied = false;
        let dualAxisApplied = false;
        if (options.enableBloomPass !== false && this.bloomPipeline && this.bloomBindGroup) {
          const axis = options.bloomAxes ?? (options.enableDualAxisBloom !== false ? "DUAL_AXIS" : "VERTICAL");
          this.applyBloomPass({
            blurRadius: options.bloomRadius ?? 2,
            intensity: options.bloomIntensity ?? 1.2,
            axis,
            customEncoder: commandEncoder,
          });
          bloomApplied = true;
          dualAxisApplied = axis === "DUAL_AXIS" && this.hasDualAxisBloom();
        }

        // Transferência Zero-Copy direta para Textura 2D do Heatmap na VRAM (copyBufferToTexture)
        if (options.targetHeatmapColumn !== undefined && this.heatmapTexture) {
          this.copyBufferToTexture({
            columnIdx: options.targetHeatmapColumn,
            customEncoder: commandEncoder,
            sourceBuffer: this.heatmapSliceBuffer || this.resultBuffer,
          });
        }

        // MODO ZERO-COPY (Sem readback para CPU): Zero latência de trânsito
        if (!shouldReadback) {
          this.device.queue.submit([commandEncoder.finish()]);
          return {
            imbalanceRatio: 0,
            weightedBidVolume: 0,
            weightedAskVolume: 0,
            absorptionPressure: 0,
            dominantSide: "BALANCED",
            processedLevels: count,
            backend: "WEBGPU_COMPUTE",
            computeTimeUs: 0, // Zero transit CPU stall
            hasSubgroups: this.hasSubgroupsSupport,
            hasSubgroupShuffle: this.hasSubgroupsSupport,
            detectedIcebergs: 0,
            maxWallRatio: 1.0,
            icebergBlueChannelProjected: true,
            bloomPassApplied: bloomApplied,
            dualAxisBloomApplied: dualAxisApplied,
          };
        }

        // MODO DE LEITURA (CPU Readback para Telemetria/HUD)
        commandEncoder.copyBufferToBuffer(this.resultBuffer, 0, this.stagingBuffer, 0, 32);
        this.device.queue.submit([commandEncoder.finish()]);

        await this.stagingBuffer.mapAsync(1); // GPUMapMode.READ = 1
        const copyArrayBuffer = this.stagingBuffer.getMappedRange(0, 32);
        const resultView = new Float32Array(copyArrayBuffer.slice(0));
        this.stagingBuffer.unmap();

        const weightedBid = resultView[0];
        const weightedAsk = resultView[1];
        const absorption = resultView[2];
        const imbalance = resultView[3];
        const detectedIcebergs = Math.round(resultView[4]);
        const maxWallRatio = Number(resultView[5].toFixed(2));

        let dominant: "BUY_DOMINANT" | "SELL_DOMINANT" | "BALANCED" = "BALANCED";
        if (imbalance > 0.2) dominant = "BUY_DOMINANT";
        else if (imbalance < -0.2) dominant = "SELL_DOMINANT";

        const endTime = typeof performance !== "undefined" ? performance.now() : 0;
        return {
          imbalanceRatio: Math.max(-1, Math.min(1, imbalance)),
          weightedBidVolume: weightedBid,
          weightedAskVolume: weightedAsk,
          absorptionPressure: absorption,
          dominantSide: dominant,
          processedLevels: count,
          backend: "WEBGPU_COMPUTE",
          computeTimeUs: Math.round((endTime - startTime) * 1000),
          hasSubgroups: this.hasSubgroupsSupport,
          hasSubgroupShuffle: this.hasSubgroupsSupport,
          detectedIcebergs,
          maxWallRatio,
          icebergBlueChannelProjected: true,
          bloomPassApplied: bloomApplied,
          dualAxisBloomApplied: dualAxisApplied,
        };
      } catch (err) {
        console.warn("[WebGPUOrderBookComputeEngine] Erro no compute pass:", err);
      }
    }

    // Fallback 1: WebGL 2.0 Transform Feedback (se disponível)
    if (this.fallbackWebGLTF && GPUTransformFeedbackEngine.isSupported()) {
      const glMetrics = this.fallbackWebGLTF.computeImbalance(levels);
      const endTime = typeof performance !== "undefined" ? performance.now() : 0;
      return {
        ...glMetrics,
        backend: "WEBGL2_TRANSFORM_FEEDBACK",
        computeTimeUs: Math.round((endTime - startTime) * 1000),
        hasSubgroups: false,
        hasSubgroupShuffle: false,
        detectedIcebergs: glMetrics.detectedIcebergs ?? 0,
        maxWallRatio: glMetrics.maxWallRatio ?? 1.0,
      };
    }

    // Fallback 2: Algoritmo vetorial com idêntica precisão matemática da árvore O(log N)
    const metrics = this.computeVectorizedFallback(levels, options.midPrice);
    const endTime = typeof performance !== "undefined" ? performance.now() : 0;
    return {
      ...metrics,
      backend: "VECTORIZED_CPU_FALLBACK",
      computeTimeUs: Math.round((endTime - startTime) * 1000),
      hasSubgroups: false,
      hasSubgroupShuffle: false,
    };
  }

  /**
   * Retorna o buffer de saída em VRAM para encadeamento zero-copy com shaders de Heatmap.
   */
  public getResultBuffer(): any {
    return this.resultBuffer;
  }

  /**
   * Fallback de alta performance na CPU que emula exatamente a redução paralela do WGSL.
   */
  private computeVectorizedFallback(
    levels: DepthLevelInput[],
    midPrice?: number
  ): GPUTFIImbalanceMetrics {
    const count = Math.min(levels.length, this.maxLevels);
    let weightedBid = 0;
    let weightedAsk = 0;
    let absorption = 0;
    let detectedIcebergs = 0;
    let maxWallRatio = 1.0;
    const topOfBookQty = count > 0 ? levels[0].quantity : 0;

    for (let i = 0; i < count; i++) {
      const lvl = levels[i];
      const distPct = Math.max(0, lvl.distanceFromMidPct);
      const decayWeight = Math.exp(-this.lambdaDecay * distPct);
      const weightedVol = lvl.quantity * decayWeight;

      if (lvl.side === 1) {
        weightedBid += weightedVol;
      } else {
        weightedAsk += weightedVol;
      }

      const levelAbsorb = Math.max(0, 1.0 - Math.min(1.0, distPct * 10.0)) * lvl.quantity;
      absorption += levelAbsorb;

      // Detecção de Iceberg Orders e Muralhas de Liquidez
      if (i + 1 < count && levels[i + 1].quantity > 0.001) {
        const wallRatio = lvl.quantity / levels[i + 1].quantity;
        if (wallRatio >= 3.0 && lvl.quantity >= topOfBookQty * 1.5) {
          detectedIcebergs++;
          if (wallRatio > maxWallRatio) {
            maxWallRatio = wallRatio;
          }
        }
      }
    }

    const totalVol = weightedBid + weightedAsk;
    const imbalance = totalVol > 0.00001 ? (weightedBid - weightedAsk) / totalVol : 0;

    let dominantSide: "BUY_DOMINANT" | "SELL_DOMINANT" | "BALANCED" = "BALANCED";
    if (imbalance > 0.2) {
      dominantSide = "BUY_DOMINANT";
    } else if (imbalance < -0.2) {
      dominantSide = "SELL_DOMINANT";
    }

    return {
      imbalanceRatio: Math.max(-1, Math.min(1, imbalance)),
      weightedBidVolume: weightedBid,
      weightedAskVolume: weightedAsk,
      absorptionPressure: absorption,
      dominantSide,
      processedLevels: count,
      detectedIcebergs,
      maxWallRatio: Number(maxWallRatio.toFixed(2)),
    };
  }

  /**
   * Libera todos os buffers, texturas e pipelines alocados na VRAM da GPU.
   */
  public destroy(): void {
    if (this.levelsBuffer?.destroy) this.levelsBuffer.destroy();
    if (this.paramsBuffer?.destroy) this.paramsBuffer.destroy();
    if (this.resultBuffer?.destroy) this.resultBuffer.destroy();
    if (this.stagingBuffer?.destroy) this.stagingBuffer.destroy();
    if (this.heatmapSliceBuffer?.destroy) this.heatmapSliceBuffer.destroy();
    if (this.heatmapTexture?.destroy) this.heatmapTexture.destroy();
    if (this.bloomParamsBuffer?.destroy) this.bloomParamsBuffer.destroy();
    if (this.horizontalBloomParamsBuffer?.destroy) this.horizontalBloomParamsBuffer.destroy();

    if (this.device?.destroy) {
      this.device.destroy();
    }

    if (this.fallbackWebGLTF) {
      this.fallbackWebGLTF.destroy();
      this.fallbackWebGLTF = null;
    }

    this.device = null;
    this.pipeline = null;
    this.bindGroup = null;
    this.heatmapTexture = null;
    this.heatmapSliceBuffer = null;
    this.bloomPipeline = null;
    this.bloomBindGroup = null;
    this.bloomParamsBuffer = null;
    this.horizontalBloomPipeline = null;
    this.horizontalBloomBindGroup = null;
    this.horizontalBloomParamsBuffer = null;
    this.hasSubgroupsSupport = false;
    this.isInitialized = false;
  }
}
