
/**
 * SharedL2DepthMatrix & DoubleBufferedL2DepthMatrix
 * Matriz colunar (Structure of Arrays - SoA) de profundidade L2 em SharedArrayBuffer
 * com suporte nativo a Double-Buffering (Front & Back Buffer) e sincronização atômica (Store-Release).
 * 
 * Permite que o Web Worker de Rede (Ingestão) acumule deltas e grave snapshots de livro de ofertas
 * de alta densidade (depth@100ms / depth1000) no Back Buffer em memória compartilhada,
 * enquanto o Web Worker de Renderização Gráfica consome o Front Buffer para alimentar
 * diretamente comandos gl.texSubImage2D (WebGL) ou device.queue.writeTexture (WebGPU) em VRAM,
 */
import { DEFAULT_MAX_DEPTH_LEVELS } from "./shared-l2-depth-types";
export * from "./shared-l2-depth-types";
export class SharedL2DepthMatrix {
import { SharedL2DepthMatrix } from "./shared-l2-depth-matrix";

    return this.slotsAskPrices[this.getBackBufferIndex()];
  }

  public getBackAskVolumes(): Float64Array {
    return this.slotsAskVolumes[this.getBackBufferIndex()];
  }
}

/**
 * DoubleBufferedL2DepthMatrix
 * Subclasse tipada para conveniência institucional quando Double-Buffering é explicitamente requerido.
 */
export class DoubleBufferedL2DepthMatrix extends SharedL2DepthMatrix {
  public static create(maxLevels: number = DEFAULT_MAX_DEPTH_LEVELS): DoubleBufferedL2DepthMatrix {
    return SharedL2DepthMatrix.createDoubleBuffered(maxLevels) as DoubleBufferedL2DepthMatrix;
  }

  public static fromBuffer(buffer: SharedArrayBuffer, maxLevels: number = DEFAULT_MAX_DEPTH_LEVELS): DoubleBufferedL2DepthMatrix {
    return SharedL2DepthMatrix.fromBuffer(buffer, maxLevels) as DoubleBufferedL2DepthMatrix;
  }
}

