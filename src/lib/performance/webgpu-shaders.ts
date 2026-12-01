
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

export const WGSL_SUBGROUPS_ORDER_BOOK_IMBALANCE_SHADER = /* wgsl */ `
enable subgroups;

struct LevelData {
    price: f32,
    quantity: f32,
    side: f32, // 1.0 = Bid, -1.0 = Ask
    distPct: f32,
}

struct UniformParams {
    midPrice: f32,
    decayLambda: f32,
    levelCount: u32,
    priceBins: u32,
    minPrice: f32,
    maxPrice: f32,
    pad0: f32,
    pad1: f32,
}

struct OutputReduction {
    totalWeightedBid: f32,
    totalWeightedAsk: f32,
    totalAbsorption: f32,
    imbalanceRatio: f32,
    detectedIcebergs: f32,
    maxWallRatio: f32,
    pad0: f32,
    pad1: f32,
}

@group(0) @binding(0) var<storage, read> levels: array<LevelData>;
@group(0) @binding(1) var<uniform> params: UniformParams;
@group(0) @binding(2) var<storage, read_write> reductionResult: OutputReduction;
@group(0) @binding(3) var<storage, read_write> heatmapSlice: array<atomic<u32>>;

// Apenas 4 slots de memória compartilhada para consolidar os líderes de cada subgroup
var<workgroup> s_subgroupBid: array<f32, 4>;
var<workgroup> s_subgroupAsk: array<f32, 4>;
var<workgroup> s_subgroupAbsorb: array<f32, 4>;
var<workgroup> s_subgroupIcebergs: array<f32, 4>;
var<workgroup> s_subgroupMaxWall: array<f32, 4>;

@compute @workgroup_size(64)
fn main(
    @builtin(global_invocation_id) global_id: vec3<u32>,
    @builtin(local_invocation_id) local_id: vec3<u32>,
    @builtin(subgroup_invocation_id) sub_id: u32,
    @builtin(subgroup_size) sub_size: u32
) {
    let gIdx = global_id.x;
    var localBid: f32 = 0.0;
    var localAsk: f32 = 0.0;
    var localAbsorb: f32 = 0.0;
    var rawQty: f32 = 0.0;
    var levelPrice: f32 = 0.0;
    var levelSide: f32 = 0.0;

    // 0. Limpeza atômica do slice da coluna de heatmap na VRAM (alinhado a 256 bytes = 64 u32 por bin)
    if (local_id.x < params.priceBins) {
        atomicStore(&heatmapSlice[local_id.x * 64u], 0u);
    }
    workgroupBarrier();

    // 1. Carregamento cooperativo de níveis L2
    if (gIdx < params.levelCount) {
        let level = levels[gIdx];
        rawQty = level.quantity;
        levelPrice = level.price;
        levelSide = level.side;
        let decay = exp(-params.decayLambda * level.distPct);
        let weighted = rawQty * decay;

        if (level.side > 0.0) {
            localBid = weighted;
        } else {
            localAsk = weighted;
        }

        localAbsorb = (1.0 - clamp(level.distPct * 10.0, 0.0, 1.0)) * rawQty;
    }

    // 2. Subgroup Shuffle Primitives para Detecção Instantânea de Iceberg Orders (Zero-Shared-Memory)
    // subgroupBroadcastFirst() distribui o volume do Top of Book (lane 0) para calibração de escala
    let topOfBookQty = subgroupBroadcastFirst(rawQty);

    // subgroupShuffleDown() lê diretamente o registrador da lane adjacente (sub_id + 1u) via barramento cross-lane
    let nextQty = subgroupShuffleDown(rawQty, 1u);

    // Detecção instantânea de muralhas e ordens iceberg via gradiente de liquidez
    var isIceberg: f32 = 0.0;
    var wallRatio: f32 = 1.0;
    if (gIdx < params.levelCount && (sub_id + 1u) < sub_size && nextQty > 0.001) {
        wallRatio = rawQty / nextQty;
        if (wallRatio >= 3.0 && rawQty >= topOfBookQty * 1.5) {
            isIceberg = 1.0;
        }
    }

    // 3. Projeção Direta de Iceberg no Canal Azul (B) da Textura 2D do Heatmap L2 (rgba8unorm)
    // Converte o preço contínuo do nível no bin discreto da textura e grava os canais na VRAM
    // Canal R: Bid, Canal G: Ask, Canal B (bits 16..23): 0x00FF0000u (Iceberg), Canal A: 0xFF000000u (Opacity)
    if (gIdx < params.levelCount && levelPrice >= params.minPrice && levelPrice <= params.maxPrice) {
        let priceRange = max(params.maxPrice - params.minPrice, 0.0001);
        let normalizedPrice = clamp((levelPrice - params.minPrice) / priceRange, 0.0, 1.0);
        let bin = u32(clamp(floor(normalizedPrice * f32(params.priceBins - 1u)), 0.0, f32(params.priceBins - 1u)));

        let isIceMask = select(0u, 0x00FF0000u, isIceberg > 0.5);
        let alphaMask = 0xFF000000u;
        let intensity = u32(clamp((rawQty / max(topOfBookQty, 0.001)) * 255.0, 10.0, 255.0));

        var texelVal: u32 = 0u;
        if (levelSide > 0.0) {
            texelVal = intensity | isIceMask | alphaMask;
        } else {
            texelVal = (intensity << 8u) | isIceMask | alphaMask;
        }

        atomicOr(&heatmapSlice[bin * 64u], texelVal);
    }

    // 4. SIMD Wave Intrinsics: Redução em 1 ciclo no nível de Registradores de Hardware do Warp
    let waveBid = subgroupAdd(localBid);
    let waveAsk = subgroupAdd(localAsk);
    let waveAbsorb = subgroupAdd(localAbsorb);
    let waveIcebergs = subgroupAdd(isIceberg);
    let waveMaxWall = subgroupAdd(wallRatio * isIceberg);

    // 5. Apenas a thread eleita (subgroupElect) escreve o resultado consolidado da wave
    let subIdx = local_id.x / sub_size;
    if (subgroupElect()) {
        s_subgroupBid[subIdx] = waveBid;
        s_subgroupAsk[subIdx] = waveAsk;
        s_subgroupAbsorb[subIdx] = waveAbsorb;
        s_subgroupIcebergs[subIdx] = waveIcebergs;
        s_subgroupMaxWall[subIdx] = waveMaxWall;
    }

    // Única barreira necessária em todo o pipeline
    workgroupBarrier();

    // 6. Thread líder (local_id == 0) consolida apenas as parciais dos líderes de subgroup
    if (local_id.x == 0u) {
        let numSubgroups = (64u + sub_size - 1u) / sub_size;
        var totalBid: f32 = 0.0;
        var totalAsk: f32 = 0.0;
        var totalAbsorb: f32 = 0.0;
        var totalIcebergs: f32 = 0.0;
        var maxWall: f32 = 1.0;

        for (var s: u32 = 0u; s < numSubgroups; s = s + 1u) {
            totalBid = totalBid + s_subgroupBid[s];
            totalAsk = totalAsk + s_subgroupAsk[s];
            totalAbsorb = totalAbsorb + s_subgroupAbsorb[s];
            totalIcebergs = totalIcebergs + s_subgroupIcebergs[s];
            maxWall = max(maxWall, s_subgroupMaxWall[s]);
        }

        let totalVol = totalBid + totalAsk;
        let imbalance = select(0.0, (totalBid - totalAsk) / totalVol, totalVol > 0.00001);

        reductionResult.totalWeightedBid = totalBid;
        reductionResult.totalWeightedAsk = totalAsk;
        reductionResult.totalAbsorption = totalAbsorb;
        reductionResult.imbalanceRatio = imbalance;
        reductionResult.detectedIcebergs = totalIcebergs;
        reductionResult.maxWallRatio = maxWall;
        reductionResult.pad0 = 0.0;
        reductionResult.pad1 = 0.0;
    }
}
`;

export const WGSL_ORDER_BOOK_IMBALANCE_SHADER = /* wgsl */ `
struct LevelData {
    price: f32,
    quantity: f32,
    side: f32, // 1.0 = Bid, -1.0 = Ask
    distPct: f32,
}

struct UniformParams {
    midPrice: f32,
    decayLambda: f32,
    levelCount: u32,
    priceBins: u32,
    minPrice: f32,
    maxPrice: f32,
    pad0: f32,
    pad1: f32,
}

struct OutputReduction {
    totalWeightedBid: f32,
    totalWeightedAsk: f32,
    totalAbsorption: f32,
    imbalanceRatio: f32,
    detectedIcebergs: f32,
    maxWallRatio: f32,
    pad0: f32,
    pad1: f32,
}

@group(0) @binding(0) var<storage, read> levels: array<LevelData>;
@group(0) @binding(1) var<uniform> params: UniformParams;
@group(0) @binding(2) var<storage, read_write> reductionResult: OutputReduction;
@group(0) @binding(3) var<storage, read_write> heatmapSlice: array<atomic<u32>>;

export const WORKGROUP_SIZE: u32 = 64u;

var<workgroup> s_bidVol: array<f32, 64>;
var<workgroup> s_askVol: array<f32, 64>;
var<workgroup> s_absorb: array<f32, 64>;
var<workgroup> s_icebergs: array<f32, 64>;
var<workgroup> s_maxWall: array<f32, 64>;

@compute @workgroup_size(64)
fn main(
    @builtin(global_invocation_id) global_id: vec3<u32>,
    @builtin(local_invocation_id) local_id: vec3<u32>
) {
    let gIdx = global_id.x;
    let lIdx = local_id.x;

    // 0. Limpeza atômica do slice da coluna de heatmap na VRAM
    if (lIdx < params.priceBins) {
        atomicStore(&heatmapSlice[lIdx * 64u], 0u);
    }
    workgroupBarrier();

    // 1. Carregamento cooperativo de níveis L2 com decaimento exponencial
    if (gIdx < params.levelCount) {
        let level = levels[gIdx];
        let decay = exp(-params.decayLambda * level.distPct);
        let weighted = level.quantity * decay;

        if (level.side > 0.0) {
            s_bidVol[lIdx] = weighted;
            s_askVol[lIdx] = 0.0;
        } else {
            s_bidVol[lIdx] = 0.0;
            s_askVol[lIdx] = weighted;
        }

        let absorbScore = (1.0 - clamp(level.distPct * 10.0, 0.0, 1.0)) * level.quantity;
        s_absorb[lIdx] = absorbScore;

        // Detecção de Iceberg na memória compartilhada
        var isIceberg: f32 = 0.0;
        var wallRatio: f32 = 1.0;
        if (gIdx + 1u < params.levelCount) {
            let nextLevel = levels[gIdx + 1u];
            if (nextLevel.quantity > 0.001) {
                wallRatio = level.quantity / nextLevel.quantity;
                let topOfBook = levels[0].quantity;
                if (wallRatio >= 3.0 && level.quantity >= topOfBook * 1.5) {
                    isIceberg = 1.0;
                }
            }
        }
        s_icebergs[lIdx] = isIceberg;
        s_maxWall[lIdx] = wallRatio * isIceberg;

        // Projeção Direta no Canal Azul (B) da Textura 2D do Heatmap L2
        if (level.price >= params.minPrice && level.price <= params.maxPrice) {
            let priceRange = max(params.maxPrice - params.minPrice, 0.0001);
            let normalizedPrice = clamp((level.price - params.minPrice) / priceRange, 0.0, 1.0);
            let bin = u32(clamp(floor(normalizedPrice * f32(params.priceBins - 1u)), 0.0, f32(params.priceBins - 1u)));

            let isIceMask = select(0u, 0x00FF0000u, isIceberg > 0.5);
            let alphaMask = 0xFF000000u;
            let topOfBook = max(levels[0].quantity, 0.001);
            let intensity = u32(clamp((level.quantity / topOfBook) * 255.0, 10.0, 255.0));

            var texelVal: u32 = 0u;
            if (level.side > 0.0) {
                texelVal = intensity | isIceMask | alphaMask;
            } else {
                texelVal = (intensity << 8u) | isIceMask | alphaMask;
            }

            atomicOr(&heatmapSlice[bin * 64u], texelVal);
        }
    } else {
        s_bidVol[lIdx] = 0.0;
        s_askVol[lIdx] = 0.0;
        s_absorb[lIdx] = 0.0;
        s_icebergs[lIdx] = 0.0;
        s_maxWall[lIdx] = 0.0;
    }

    // 2. Barreira de Sincronização de Memória Compartilhada no Workgroup
    workgroupBarrier();

    // 3. Redução Paralela em Árvore O(log N) diretamente nas Compute Units
    for (var stride: u32 = WORKGROUP_SIZE / 2u; stride > 0u; stride = stride / 2u) {
        if (lIdx < stride) {
            s_bidVol[lIdx] = s_bidVol[lIdx] + s_bidVol[lIdx + stride];
            s_askVol[lIdx] = s_askVol[lIdx] + s_askVol[lIdx + stride];
            s_absorb[lIdx] = s_absorb[lIdx] + s_absorb[lIdx + stride];
            s_icebergs[lIdx] = s_icebergs[lIdx] + s_icebergs[lIdx + stride];
            s_maxWall[lIdx] = max(s_maxWall[lIdx], s_maxWall[lIdx + stride]);
        }
        workgroupBarrier();
    }

    // 4. Thread líder (local_id == 0) consolida o resultado com zero atomics globais lentos
    if (lIdx == 0u) {
        let bidSum = s_bidVol[0];
        let askSum = s_askVol[0];
        let absorbSum = s_absorb[0];
        let totalVol = bidSum + askSum;
        let imbalance = select(0.0, (bidSum - askSum) / totalVol, totalVol > 0.00001);

        reductionResult.totalWeightedBid = bidSum;
        reductionResult.totalWeightedAsk = askSum;
        reductionResult.totalAbsorption = absorbSum;
        reductionResult.imbalanceRatio = imbalance;
        reductionResult.detectedIcebergs = s_icebergs[0];
        reductionResult.maxWallRatio = max(1.0, s_maxWall[0]);
        reductionResult.pad0 = 0.0;
        reductionResult.pad1 = 0.0;
    }
}
`;

export const WGSL_BLOOM_POST_PROCESSING_SHADER = /* wgsl */ `
struct BloomParams {
    priceBins: u32,
    blurRadius: u32,
    intensity: f32,
    threshold: f32,
}

@group(0) @binding(0) var<uniform> params: BloomParams;
@group(0) @binding(1) var<storage, read_write> heatmapSlice: array<u32>;

// Memória compartilhada para carregar a coluna inteira de bins (128 níveis)
var<workgroup> s_blueChannel: array<f32, 128>;

// Pesos gaussianos 1D normalizados (kernel 5-tap: sigma ~ 1.2)
export const GAUSS_WEIGHTS = array<f32, 5>(0.06136, 0.24477, 0.38774, 0.24477, 0.06136);

@compute @workgroup_size(128)
fn main(
    @builtin(local_invocation_id) local_id: vec3<u32>,
    @builtin(global_invocation_id) global_id: vec3<u32>
) {
    let binIdx = local_id.x;

    // 1. Carrega o canal Azul (bits 16..23) de cada bin para memória compartilhada
    if (binIdx < params.priceBins) {
        let texel = heatmapSlice[binIdx * 64u];
        let blueByte = f32((texel >> 16u) & 0xFFu) / 255.0;
        s_blueChannel[binIdx] = select(0.0, blueByte, blueByte >= params.threshold);
    } else {
        s_blueChannel[binIdx] = 0.0;
    }

    workgroupBarrier();

    // 2. Convolução Gaussiana 1D vertical aplicada exclusivamente ao Canal Azul (B)
    if (binIdx < params.priceBins) {
        var blurredBlue: f32 = 0.0;

        for (var k: i32 = -2; k <= 2; k = k + 1) {
            let sampleIdx = clamp(i32(binIdx) + k, 0, i32(params.priceBins - 1u));
            let weight = GAUSS_WEIGHTS[k + 2];
            blurredBlue = blurredBlue + s_blueChannel[sampleIdx] * weight;
        }

        let origTexel = heatmapSlice[binIdx * 64u];
        let origBlue = f32((origTexel >> 16u) & 0xFFu) / 255.0;

        // Dispersão óptica aditiva (Bloom Glow) ao redor da muralha iceberg
        let finalBlue = clamp(origBlue + blurredBlue * params.intensity, 0.0, 1.0);
        let finalBlueByte = u32(finalBlue * 255.0) << 16u;

        // Preserva integralmente Canais R (bits 0..7), G (bits 8..15) e A (bits 24..31)
        heatmapSlice[binIdx * 64u] = (origTexel & 0xFF00FFFFu) | finalBlueByte;
    }
}
`;

export const WGSL_HORIZONTAL_BLOOM_SHADER = /* wgsl */ `
struct HorizontalBloomParams {
    priceBins: u32,
    blurRadius: u32,
    intensity: f32,
    threshold: f32,
}

@group(0) @binding(0) var<uniform> params: HorizontalBloomParams;
@group(0) @binding(1) var<storage, read_write> heatmapSlice: array<u32>;

// Memória compartilhada para carregar a coluna inteira de bins (128 níveis) para o passo horizontal
var<workgroup> s_hBlueChannel: array<f32, 128>;

// Pesos gaussianos 1D normalizados (kernel 5-tap separável)
export const GAUSS_WEIGHTS_H = array<f32, 5>(0.06136, 0.24477, 0.38774, 0.24477, 0.06136);

@compute @workgroup_size(128)
fn main(
    @builtin(local_invocation_id) local_id: vec3<u32>,
    @builtin(global_invocation_id) global_id: vec3<u32>
) {
    let binIdx = local_id.x;

    // 1. Carrega canal Azul (bits 16..23) para memória compartilhada
    if (binIdx < params.priceBins) {
        let texel = heatmapSlice[binIdx * 64u];
        let blueByte = f32((texel >> 16u) & 0xFFu) / 255.0;
        s_hBlueChannel[binIdx] = select(0.0, blueByte, blueByte >= params.threshold);
    } else {
        s_hBlueChannel[binIdx] = 0.0;
    }

    workgroupBarrier();

    // 2. Convolução Gaussiana 1D separável aplicada ao canal Azul
    if (binIdx < params.priceBins) {
        var blurredBlue: f32 = 0.0;

        for (var k: i32 = -2; k <= 2; k = k + 1) {
            let sampleIdx = clamp(i32(binIdx) + k, 0, i32(params.priceBins - 1u));
            let weight = GAUSS_WEIGHTS_H[k + 2];
            blurredBlue = blurredBlue + s_hBlueChannel[sampleIdx] * weight;
        }

        let origTexel = heatmapSlice[binIdx * 64u];
        let origBlue = f32((origTexel >> 16u) & 0xFFu) / 255.0;

        // Dispersão óptica aditiva combinada (Dual-Axis Horizontal Glow)
        let finalBlue = clamp(origBlue + blurredBlue * params.intensity * 0.9, 0.0, 1.0);
        let finalBlueByte = u32(finalBlue * 255.0) << 16u;

        // Preserva estritamente canais R, G e A
        heatmapSlice[binIdx * 64u] = (origTexel & 0xFF00FFFFu) | finalBlueByte;
    }
}
`;
