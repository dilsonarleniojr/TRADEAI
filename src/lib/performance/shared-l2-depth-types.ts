
/**
 * SharedL2DepthMatrix & DoubleBufferedL2DepthMatrix
 * Matriz colunar (Structure of Arrays - SoA) de profundidade L2 em SharedArrayBuffer
 * com suporte nativo a Double-Buffering (Front & Back Buffer) e sincronização atômica (Store-Release).
 * 
 * Permite que o Web Worker de Rede (Ingestão) acumule deltas e grave snapshots de livro de ofertas
 * de alta densidade (depth@100ms / depth1000) no Back Buffer em memória compartilhada,
 * enquanto o Web Worker de Renderização Gráfica consome o Front Buffer para alimentar
 * diretamente comandos gl.texSubImage2D (WebGL) ou device.queue.writeTexture (WebGPU) em VRAM,

 * com zero contenção e sem passar pela Main Thread.
 */

export const L2_HEADER_BYTES = 64; // Alinhado para 64 bytes (1 cache line L1/L2)
export const L2_MASTER_HEADER_BYTES = 64; // Alinhado para 64 bytes
export const DEFAULT_MAX_DEPTH_LEVELS = 1000;

// Offsets Int32 no Master Header (0 a 15)
export const L2_MASTER_ACTIVE_INDEX = 0;       // 0 | 1 (Front Buffer atual)
export const L2_MASTER_SWAP_SEQ = 1;          // Contador atômico de swaps
export const L2_MASTER_IS_DOUBLE_BUFFERED = 2;// 1 = Double-Buffered, 0 = Single
export const L2_MASTER_MAX_LEVELS = 3;        // Capacidade máxima configurada
export const L2_MASTER_SLOT_BYTES = 4;        // Tamanho em bytes de cada slot
export const L2_MASTER_DELTA_COUNT = 5;       // Quantidade de deltas acumulados no back buffer
export const L2_MASTER_RESERVED_A = 6;
export const L2_MASTER_RESERVED_B = 7;

// Offsets Int32 no Header de cada Slot (0 a 15)
export const L2_OFFSET_WRITE_SEQ = 0;       // Atomics sequence counter
export const L2_OFFSET_BIDS_COUNT = 1;      // Quantidade real de bids preenchidos
export const L2_OFFSET_ASKS_COUNT = 2;      // Quantidade real de asks preenchidos
export const L2_OFFSET_MAX_LEVELS = 3;      // Capacidade máxima configurada
export const L2_OFFSET_TIMESTAMP_LO = 4;   // Timestamp (baixo 32-bit)
export const L2_OFFSET_TIMESTAMP_HI = 5;   // Timestamp (alto 32-bit)
export const L2_OFFSET_RESERVED_A = 6;
export const L2_OFFSET_RESERVED_B = 7;

// Offsets Float64 no Header de cada Slot (indices 4 a 7 em Float64)
export const L2_F64_BEST_BID = 4;
export const L2_F64_BEST_ASK = 5;
export const L2_F64_TOTAL_BID_VOL = 6;
export const L2_F64_TOTAL_ASK_VOL = 7;

export interface L2DepthSnapshotSummary {
  sequence: number;
  writeSequence: number;
  timestamp: number;
  bidsCount: number;
  asksCount: number;
  bestBid: number;
  bestAsk: number;
  spread: number;
  totalBidVol: number;
  totalBidVolume: number;
  totalAskVol: number;
  totalAskVolume: number;
}

export interface DeltaOptions {
  autoSync?: boolean; // Sincroniza Back Buffer com Front Buffer antes de aplicar delta (default: false)
  autoSwap?: boolean; // Alterna atomicamente os buffers após aplicar o delta (default: false)
}

export interface DynamicQuantizationOptions {
  atr?: number;
  centerPrice?: number;
  compressionFactor?: number;
}

/**
 * Nível L2 bruto em formato de tupla [preço, quantidade].
 */
export type L2DepthTuple = readonly [price: number, quantity: number];

/**
 * Nível L2 bruto em formato de objeto { price, quantity }.
 */
export interface L2DepthObject {
  readonly price: number;
  readonly quantity: number;
}

/**
 * União estrita dos formatos suportados de nível L2 no caminho de ingestão.
 */
export type L2DepthInput = L2DepthTuple | L2DepthObject;

/**
 * Type guard puro para determinar se o nível L2 é representado como tupla array.
 */
export function isL2Tuple(item: unknown): item is L2DepthTuple {
  return Array.isArray(item);
}

/**
 * Busca binária para livro de compra (Bids) ordenado de forma DECRESCENTE (maior preço primeiro).
 */
export function binarySearchBid(prices: Float64Array, count: number, target: number): { found: boolean; index: number } {
  let low = 0;
  let high = count - 1;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    const midVal = prices[mid];
    if (midVal === target) {
      return { found: true, index: mid };
    }
    if (midVal < target) {
      high = mid - 1;
    } else {
      low = mid + 1;
    }
  }
  return { found: false, index: low };
}

/**
 * Busca binária para livro de venda (Asks) ordenado de forma CRESCENTE (menor preço primeiro).
 */
export function binarySearchAsk(prices: Float64Array, count: number, target: number): { found: boolean; index: number } {
  let low = 0;
  let high = count - 1;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    const midVal = prices[mid];
    if (midVal === target) {
      return { found: true, index: mid };
    }
    if (midVal < target) {
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return { found: false, index: low };
}

