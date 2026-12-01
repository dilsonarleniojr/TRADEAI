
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

import { GPUTFIImbalanceMetrics } from "./gpu-transform-feedback-engine";

export interface WebGPUImbalanceMetrics extends GPUTFIImbalanceMetrics {
  backend: "WEBGPU_COMPUTE" | "WEBGL2_TRANSFORM_FEEDBACK" | "VECTORIZED_CPU_FALLBACK";
  hasSubgroups?: boolean;
  hasSubgroupShuffle?: boolean;
  detectedIcebergs?: number;
  maxWallRatio?: number;
  icebergBlueChannelProjected?: boolean;
  bloomPassApplied?: boolean;
  dualAxisBloomApplied?: boolean;
  computeTimeUs?: number; // Tempo de execução em microssegundos
}

export const GPUTextureUsage = {
  COPY_SRC: 0x01,
  COPY_DST: 0x02,
  TEXTURE_BINDING: 0x04,
  STORAGE_BINDING: 0x08,
  RENDER_ATTACHMENT: 0x10,
};

export const GPUBufferUsage = {
  MAP_READ: 1,
  MAP_WRITE: 2,
  COPY_SRC: 4,
  COPY_DST: 8,
  INDEX: 16,
  VERTEX: 32,
  UNIFORM: 64,
  STORAGE: 128,
};

// Ambient Type Definitions para compatibilidade irrestrita sem depender de @types/webgpu externo
export interface MinimalGPUDevice {
  queue: {
    writeBuffer(buffer: any, bufferOffset: number, data: BufferSource): void;
    submit(commandBuffers: any[]): void;
  };
  createShaderModule(descriptor: { code: string }): any;
  createComputePipeline(descriptor: any): any;
  createBuffer(descriptor: { size: number; usage: number; mappedAtCreation?: boolean }): any;
  createTexture?(descriptor: {
    size: [number, number, number] | { width: number; height: number; depthOrArrayLayers?: number };
    format: string;
    usage: number;
  }): any;
  createBindGroup(descriptor: any): any;
  createCommandEncoder(descriptor?: any): any;
  destroy?(): void;
}

