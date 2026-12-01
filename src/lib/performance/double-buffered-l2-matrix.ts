import { DEFAULT_MAX_DEPTH_LEVELS } from "./shared-l2-depth-types";
import { SharedL2DepthMatrix } from "./shared-l2-depth-matrix";

/**
 * DoubleBufferedL2DepthMatrix
 * Subclasse tipada para conveniência institucional quando Double-Buffering é explicitamente requerido.
 */
export class DoubleBufferedL2DepthMatrix extends SharedL2DepthMatrix {
  public static create(maxLevels: number = DEFAULT_MAX_DEPTH_LEVELS): DoubleBufferedL2DepthMatrix {
    return SharedL2DepthMatrix.createDoubleBuffered(maxLevels) as DoubleBufferedL2DepthMatrix;
  }

  public static fromBuffer(
    buffer: SharedArrayBuffer,
    maxLevels: number = DEFAULT_MAX_DEPTH_LEVELS
  ): DoubleBufferedL2DepthMatrix {
    return SharedL2DepthMatrix.fromBuffer(buffer, maxLevels) as DoubleBufferedL2DepthMatrix;
  }
}
