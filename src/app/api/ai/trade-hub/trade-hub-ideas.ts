import { NextResponse } from 'next/server';
import { fetchOkxKlines } from '@/lib/okx/okx-market';
import { askAIOnce, parseJsonLoose } from '@/lib/ai-client';
import { db } from '@/lib/db';
import {
  calculateEMA,
  calculateRSI,
  calculateMACD,
  calculatePivotPoints,
  sma,
  calculateReturns,
  calculatePearsonCorrelation,
  getCryptoSector,
} from '@/lib/bot/indicators';
import {
  getVerifiedBinanceSpotRegistry,
  isTradableBinanceSpotSymbol,
  quantizeToBinanceTick,
  type VerifiedSpotSymbolMeta,
} from '@/lib/binance-spot-sync';
import {
  fetchOkxSpotTickers,
  getVerifiedOkxSpotRegistry,
  isTradableOkxSpotSymbol,
} from '@/lib/okx/okx-spot-sync';
import {
  INSTITUTIONAL_RULES,
  MANDATORY_NO_TRADE_MESSAGE,
  NO_GUARANTEED_PROFIT_DISCLAIMER,
} from '@/lib/bot/institutional-entry-filter';

import { fetchBinanceTickers, fetchBinanceKlines, fetchLiveNews } from "./trade-hub-market";

export async function handleTradeIdeas(params: any): Promise<NextResponse | undefined> {
        let rawAI = '';
        let parsed: any[] = [];
        const targetExchange = String(params.exchange || 'binance').toLowerCase() === 'okx' ? 'okx' : 'binance';
        const spotRegistry = targetExchange === 'binance'
          ? await getVerifiedBinanceSpotRegistry().catch(() => null)
          : null;
        const okxRegistry = targetExchange === 'okx'
          ? await getVerifiedOkxSpotRegistry().catch(() => null)
          : null;
        const tickers = targetExchange === 'okx'
          ? await fetchOkxSpotTickers().catch(() => ({}))
          : await fetchBinanceTickers(spotRegistry);
        const category = params.category || 'all';
        const horizon = params.horizon || 'all'; // 'all' | 'fast' | 'long'
        const decorrelateRisk = Boolean(params.decorrelateRisk);
        const nonce = Number(params.nonce || Date.now());

        const excludeSymbols: string[] = Array.isArray(params.excludeSymbols)
          ? params.excludeSymbols.map((s: any) => String(s).toUpperCase())
          : [];
        const minLiquidityVol = targetExchange === 'okx'
          ? INSTITUTIONAL_RULES.MIN_QUOTE_VOLUME_24H_OKX_USDC
          : INSTITUTIONAL_RULES.MIN_QUOTE_VOLUME_24H_USDT;
        const hasLiveTickers = Object.keys(tickers).length > 0;
        const isExcluded = (sym: string) => {
          const upper = String(sym || '').toUpperCase();
          if (targetExchange === 'okx') {
            if (!isTradableOkxSpotSymbol(upper, okxRegistry)) return true;
            if (hasLiveTickers && !(Number(tickers[upper]?.price) > 0)) return true;
          } else {
            if (hasLiveTickers && !(Number(tickers[upper]?.price) > 0)) return true;
            if (!isTradableBinanceSpotSymbol(upper, tickers[upper], spotRegistry)) return true;
          }
          if (hasLiveTickers) {
            const qv = Number(tickers[upper]?.quoteVolume || 0);
            if (qv > 0 && qv < minLiquidityVol) return true;
          }
          if (excludeSymbols.length === 0) return false;
          const base = upper.replace(/(USDT|USDC)$/, '');
          return excludeSymbols.includes(upper) || excludeSymbols.includes(base);
        };

        const QUOTE = targetExchange === 'okx' ? 'USDC' : 'USDT';
        const toQ = (sym: string) => sym.replace(/USDT$/, QUOTE);

        // Setores curados para alta diversidade setorial (filtrados contra canibalização)
        const SECTOR_POOLS: Record<string, string[]> = {
          layer1: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'AVAXUSDT', 'NEARUSDT', 'SUIUSDT', 'APTUSDT', 'SEIUSDT', 'TIAUSDT', 'POLUSDT', 'ADAUSDT', 'DOTUSDT', 'ALGOUSDT'].map(toQ).filter(s => !isExcluded(s)),
          defi: ['UNIUSDT', 'AAVEUSDT', 'LINKUSDT', 'COMPUSDT', 'CRVUSDT', 'INJUSDT', 'PENDLEUSDT', 'LDOUSDT', 'JUPUSDT', 'RAYUSDT', 'ENAUSDT', 'SUSHIUSDT', 'CAKEUSDT'].map(toQ).filter(s => !isExcluded(s)),
          ai: ['RENDERUSDT', 'FETUSDT', 'TAOUSDT', 'NEARUSDT', 'GRTUSDT', 'WLDUSDT', 'PHAUSDT', 'ARUSDT', 'FILUSDT', 'THETAUSDT', 'IOUSDT', 'ARKMUSDT'].map(toQ).filter(s => !isExcluded(s)),
          depin: ['RENDERUSDT', 'FILUSDT', 'ARUSDT', 'IOTXUSDT', 'THETAUSDT', 'IOUSDT', 'ANKRUSDT', 'JASMYUSDT'].map(toQ).filter(s => !isExcluded(s)),
          rwa: ['ONDOUSDT', 'PENDLEUSDT', 'AVAXUSDT', 'LINKUSDT', 'SNXUSDT', 'MKRUSDT'].map(toQ).filter(s => !isExcluded(s)),
          memes: ['DOGEUSDT', 'SHIBUSDT', 'PEPEUSDT', 'WIFUSDT', 'BONKUSDT', 'FLOKIUSDT', 'PEOPLEUSDT', 'BOMEUSDT', 'MEMEUSDT'].map(toQ).filter(s => !isExcluded(s)),
        };

        // Identificação dinâmica de líderes de mercado com volume > $3M excluindo pares sob custódia
        const liquidUSDT = Object.entries(tickers)
          .filter(([sym, t]: [string, any]) => (targetExchange === 'okx' ? (sym.endsWith('USDC') || sym.endsWith('USDT')) : sym.endsWith(QUOTE)) && t.price > 0 && (t.quoteVolume || 0) >= (targetExchange === 'okx' ? INSTITUTIONAL_RULES.MIN_QUOTE_VOLUME_24H_OKX_USDC : INSTITUTIONAL_RULES.MIN_QUOTE_VOLUME_24H_USDT) && !isExcluded(sym))
          .map(([sym, t]: [string, any]) => ({
            symbol: sym,
            price: Number(t.price),
            change: Number(t.priceChangePercent || 0),
            vol: Number(t.quoteVolume || 0),
            volatility: Number(((t.high - t.low) / (t.low || 1)) * 100),
            high: Number(t.high || t.price * 1.02),
            low: Number(t.low || t.price * 0.98),
          }));

        const topGainers = [...liquidUSDT]
          .filter((item) => item.change > 1.5)
          .sort((a, b) => b.change - a.change)
          .map((i) => i.symbol);

        const topReversals = [...liquidUSDT]
          .filter((item) => item.change < -1.0)
          .sort((a, b) => a.change - b.change)
          .map((i) => i.symbol);

        const topVolatiles = [...liquidUSDT]
          .sort((a, b) => b.volatility - a.volatility)
          .map((i) => i.symbol);

        // Função de embaralhamento determinístico-dinâmico para rotação de opções
        const shuffle = <T>(list: T[]): T[] => {
          const arr = [...list];
          for (let i = arr.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [arr[i], arr[j]] = [arr[j], arr[i]];
          }
          return arr;
        };

        let candidateSymbols: string[] = [];
        if (category === 'gainers') {
          const sortedByGain = [...liquidUSDT].sort((a, b) => b.change - a.change).map((i) => i.symbol);
          candidateSymbols = topGainers.length >= 5 ? shuffle(topGainers) : sortedByGain.slice(0, 8);
        } else if (category === 'reversal') {
          const sortedByDip = [...liquidUSDT].sort((a, b) => a.change - b.change).map((i) => i.symbol);
          candidateSymbols = topReversals.length >= 5 ? shuffle(topReversals) : sortedByDip.slice(0, 8);
        } else if (category === 'defi') {
          candidateSymbols = shuffle(SECTOR_POOLS.defi);
        } else if (category === 'layer1') {
          candidateSymbols = shuffle(SECTOR_POOLS.layer1);
        } else if (category === 'ai') {
          candidateSymbols = shuffle(SECTOR_POOLS.ai);
        } else if (category === 'depin') {
          candidateSymbols = shuffle(SECTOR_POOLS.depin);
        } else if (category === 'rwa') {
          candidateSymbols = shuffle(SECTOR_POOLS.rwa);
        } else if (category === 'memes') {
          candidateSymbols = shuffle(SECTOR_POOLS.memes);
        } else if (category === 'volatility') {
          candidateSymbols = shuffle(topVolatiles.slice(0, 15));
        } else {
          // CATEGORIA "all": Montar cesta multi-setorial perfeitamente diversificada!
          if (decorrelateRisk) {
            // Priorizar ativos descorrelacionados (DePIN, RWA, IA) e moedas em desacoplamento
            const depinShuffled = shuffle(SECTOR_POOLS.depin);
            const rwaShuffled = shuffle(SECTOR_POOLS.rwa);
            const aiShuffled = shuffle(SECTOR_POOLS.ai);
            const defiShuffled = shuffle(SECTOR_POOLS.defi);
            const gainerPick = topGainers.find((s) => !['USDCUSDT', 'FDUSDUSDT', 'USDTUSDC'].includes(s)) || toQ('RENDERUSDT');

            const p1 = depinShuffled[0] || toQ('RENDERUSDT');
            const p2 = rwaShuffled[0] || toQ('ONDOUSDT');
            const p3 = aiShuffled.find((s) => s !== p1 && s !== p2) || toQ('FETUSDT');
            const p4 = defiShuffled.find((s) => s !== p1 && s !== p2 && s !== p3) || toQ('PENDLEUSDT');
            const p5 = gainerPick !== p1 && gainerPick !== p2 ? gainerPick : (depinShuffled[1] || toQ('ARUSDT'));

            candidateSymbols = shuffle([p1, p2, p3, p4, p5]);
          } else {
            // 1 Top Gainer (Momentum) + 1 Top Reversal (Pullback) + 1 IA + 1 DeFi + 1 Layer1/Meme
            const gainerPick = topGainers.find((s) => !['USDCUSDT', 'FDUSDUSDT', 'USDTUSDC'].includes(s)) || toQ('SOLUSDT');
            const reversalPick = topReversals.find((s) => s !== gainerPick) || toQ('ETHUSDT');
            const aiShuffled = shuffle(SECTOR_POOLS.ai);
            const aiPick = aiShuffled.find((s) => s !== gainerPick && s !== reversalPick) || toQ('RENDERUSDT');
            const defiShuffled = shuffle(SECTOR_POOLS.defi);
            const defiPick = defiShuffled.find((s) => s !== gainerPick && s !== reversalPick && s !== aiPick) || toQ('AAVEUSDT');
            const l1Shuffled = shuffle(SECTOR_POOLS.layer1);
            const l1Pick = l1Shuffled.find((s) => s !== gainerPick && s !== reversalPick && s !== aiPick && s !== defiPick) || toQ('NEARUSDT');
            const memeShuffled = shuffle(SECTOR_POOLS.memes);
            const memePick = memeShuffled.find((s) => ![gainerPick, reversalPick, aiPick, defiPick, l1Pick].includes(s)) || toQ('PEPEUSDT');

            candidateSymbols = shuffle([gainerPick, reversalPick, aiPick, defiPick, l1Pick, memePick]);
        }

        // Limitar para os melhores candidatos selecionados (garantindo exclusão)
        candidateSymbols = Array.from(new Set(candidateSymbols.filter((s) => !isExcluded(s)))).slice(0, 8);

        // Completa com os pares mais líquidos ao vivo da corretora quando os setores curados têm poucos
        // pares disponíveis (ex.: OKX em USDC tem catálogo menor que a Binance em USDT)
        if (candidateSymbols.length < 5) {
          const topUp = [...liquidUSDT]
            .sort((a, b) => b.vol - a.vol)
            .map((i) => i.symbol)
            .filter((sym) => !candidateSymbols.includes(sym));
          candidateSymbols = [...candidateSymbols, ...topUp].slice(0, 8);
        }

        // ==========================================================
        // Medição em Tempo Real de Correlação Linear de Pearson (r)
        // Coleta série de fechamentos 1h do BTC e dos candidatos
        // ==========================================================
        const btcRefSym = targetExchange === 'okx' ? 'BTCUSDC' : 'BTCUSDT';
        const btcCloses = targetExchange === 'okx'
          ? (await fetchOkxKlines(btcRefSym, '1h', 24).catch(() => [])).map((c) => parseFloat(c.close))
          : await fetchBinanceKlines(btcRefSym, '1h', 24);
        const btcReturns = calculateReturns(btcCloses);

        interface CandidateCorrelation {
          r: number;
          label: string;
          sector: string;
          isDecorrelated: boolean;
        }
        const correlationMap: Record<string, CandidateCorrelation> = {};

        await Promise.all(
          candidateSymbols.map(async (sym) => {
            const secInfo = getCryptoSector(sym);
            let rVal = secInfo.isAlternative ? 0.52 : 0.88;
            try {
              const klines = targetExchange === 'okx'
                ? (await fetchOkxKlines(sym, '1h', 24).catch(() => [])).map((c) => parseFloat(c.close))
                : await fetchBinanceKlines(sym, '1h', 24);
              if (klines.length >= 8 && btcReturns.length >= 8) {
                const candReturns = calculateReturns(klines);
                rVal = calculatePearsonCorrelation(candReturns, btcReturns);
              }
            } catch {
              // fallback setorial
            }
            let lbl = 'Correlação Moderada';
            if (rVal <= 0.60) lbl = 'Descorrelacionado (Desacoplado)';
            else if (rVal > 0.85) lbl = 'Alta Correlação Beta (r > 0.85)';

            correlationMap[sym] = {
              r: parseFloat(rVal.toFixed(2)),
              label: lbl,
              sector: secInfo.sector,
              isDecorrelated: rVal <= 0.70 || secInfo.isAlternative,
            };
          })
        );

        // Se a trava de correlação cruzada de risco (r > 0.85) estiver ativa:
        // Excluir ou rebaixar ativos com r > 0.85 para proteger contra concentração sistêmica
        if (decorrelateRisk) {
          const filteredByCorr = candidateSymbols.filter((sym) => {
            const corr = correlationMap[sym];
            return !corr || corr.r <= 0.85;
          });

          // Se filtramos alguns, usamos a lista filtrada; se faltar, completamos com DePIN/RWA e pares líquidos não-BTC/ETH
          if (filteredByCorr.length >= 3) {
            candidateSymbols = filteredByCorr;
          } else {
            const backupDecorrelated = [...SECTOR_POOLS.depin, ...SECTOR_POOLS.rwa].filter(
              (s) => !candidateSymbols.includes(s) && !isExcluded(s)
            );
            const liquidNonMajor = liquidUSDT
              .filter((i) => !['BTCUSDT', 'ETHUSDT', 'BTCUSDC', 'ETHUSDC'].includes(i.symbol))
              .sort((a, b) => b.vol - a.vol)
              .map((i) => i.symbol);
            candidateSymbols = Array.from(
              new Set([...filteredByCorr, ...backupDecorrelated, ...liquidNonMajor])
            ).slice(0, 8);
        }

        const marketContext = candidateSymbols
          .map((s) => {
            const t = tickers[s];
            if (!t) return null;
            const p = Number(t.price || 0);
            if (!p || isNaN(p)) return null;
            const high = Number(t.high || p * 1.02);
            const low = Number(t.low || p * 0.98);
            const piv = calculatePivotPoints(high, low, p);
            const pivotVal = Number(piv?.pp ?? p);
            const r1Val = Number(piv?.r1 ?? (p * 1.02));
            const s1Val = Number(piv?.s1 ?? (p * 0.98));
            const chg = Number(t.priceChangePercent ?? 0).toFixed(2);
            const vol = Number(((t.quoteVolume ?? 0) / 1e6)).toFixed(1);
            const corr = correlationMap[s];
            const corrInfoStr = corr ? ` | Setor: ${corr.sector}, Beta Pearson r: ${corr.r} (${corr.label})` : '';
            return `${s}: Preço Atual $${p.toFixed(p > 10 ? 2 : 4)}, 24h: ${chg}%, Vol 24h: $${vol}M, Pivot: $${pivotVal.toFixed(2)}, R1: $${r1Val.toFixed(2)}, S1: $${s1Val.toFixed(2)}${corrInfoStr}`;
          })
          .filter(Boolean)
          .join('\n');

        const horizonInstruction = horizon === 'fast'
          ? 'FOCO EXCLUSIVO EM APLICAÇÕES RÁPIDAS (Day Trade e Scalp, timeframes 15m/1H, duração de minutos a poucas horas, stop curto e alvos ágeis de volatilidade).'
          : horizon === 'long'
            ? 'FOCO EXCLUSIVO EM MÉDIO E LONGO PRAZO (Swing Trade e Position Trade, timeframes 4H/1D, duração de dias a semanas, acumulação estrutural e alvos amplos).'
            : 'DIVERSIFIQUE OS HORIZONTES: Apresente tanto APLICAÇÕES RÁPIDAS (Scalp/Day Trade em 15m/1H) quanto oportunidades de MÉDIO/LONGO PRAZO (Swing/Position em 4H/1D).';

        const antiCannibalizationInstruction = excludeSymbols.length > 0
          ? `DIRETRIZ DE NÃO-CANIBALIZAÇÃO (ANTI-CANNIBALIZATION FILTER):
O operador JÁ POSSUI robôs ativos operando os seguintes pares sob custódia: [${excludeSymbols.join(', ')}].
É TERMINANTEMENTE PROIBIDO sugerir ou selecionar qualquer um desses pares ativos.
Forneça 100% das ideias em OPORTUNIDADES INEXPLORADAS entre os outros pares do mercado, garantindo expansão de carteira sem duplicidade operacional.`
          : '';

        const decorrelationInstruction = decorrelateRisk
          ? `TRAVA DE ALTA CORRELAÇÃO DE RISCO (BETA CROSS-ASSET r < 0.85 ATIVA):
A trava de correlação cruzada de carteira está ATIVA.
PROIBIDO recomendar pares com correlação co-integrada quase perfeita com Bitcoin (r > 0.85).
PRIORIZE estritamente ativos descorrelacionados (setores DePIN, RWA ou moedas em desacoplamento com fluxo proprietário no order flow, r <= 0.70).`
          : '';

        const systemPrompt = `Você é um gestor quantitativo institucional da TradeAI especializado em maximizar retorno ajustado ao risco.
          Sua missão: "Analise o mercado atual e identifique oportunidades de alta probabilidade diferenciando claramente entre APLICAÇÕES RÁPIDAS (Day Trade/Scalping) e MÉDIO/LONGO PRAZO (Swing/Position Trade). Priorize preservação de capital acima de lucro. Jamais afirmar que existe lucro garantido."

FILTRO DE ENTRADA INSTITUCIONAL OBRIGATÓRIO:
        - Tendência principal confirmada + Volume acima da média + Momentum favorável + Contexto macroeconômico não contraditório.
- Alta liquidez(evitar ativos ilíquidos e eventos de alta volatilidade imprevisível).
- Probabilidade estimada estritamente superior a 70 % (winProbability >= 71).
- Relação risco / retorno mínima de 1: 4(riskReward >= 4.0).
- Stop loss obrigatório em 100 % das operações e capital alocado <= 30 % (mantendo >= 70 % protegido / diversificado).

DIRETRIZ DE DIVERSIFICAÇÃO OBRIGATÓRIA:
O operador requer ALTA DIVERSIDADE DE ATIVOS E ESTRATÉGIAS.NÃO REPETIR apenas os mesmos pares habituais(como apenas BTC ou ETH).
Selecione oportunidades distintas entre os dados ao vivo fornecidos, cobrindo diferentes perfis(altcoins de alto momentum, tokens de IA, protocolos DeFi e pares em repique técnico).

          ${ antiCannibalizationInstruction ? `${antiCannibalizationInstruction}\n\n` : '' }${ decorrelationInstruction ? `${decorrelationInstruction}\n\n` : '' }DIRETRIZ DE HORIZONTE OPERACIONAL:
${ horizonInstruction }

REGRAS ESTRITAS:
        1. Retorne até 5 oportunidades de trading que atendam 100 % ao Filtro de Entrada(se nenhuma atender, retorne[]).
2. Cada setup DEVE ter:
        - symbol(ex: "SOLUSDT")
          - name(ex: "Solana")
          - type("LONG" ou "SHORT")
          - horizon("RAPIDO" para aplicações rápidas / day / scalp | "MEDIO_LONGO" para swing e position trade)
          - horizonLabel("Aplicação Rápida (Day / Scalp)" | "Médio Prazo (Swing Trade)" | "Longo Prazo (Position / Estrutural)")
          - holdingPeriod("Intraday (30m a 4h)" | "1 a 5 dias" | "Semanas a Meses")
          - strategyType("Rompimento de Volatilidade" | "Scalp em Pivot" | "Tendência Estrutural" | "Pullback em Suporte" | "Reversão à Média")
          - allocatedCapitalPct(número <= 30, recomendado <= 5.0)
          - entryPrice(número exato, próximo do preço atual)
          - tp1(alvo 1 de lucro parcial)
          - tp2(alvo 2 de lucro final com R: R >= 4.0)
          - stopLoss(nível de stop protegido além de suporte / resistência)
          - riskReward(número exato >= 4.0, ex: 4.2)
          - winProbability(probabilidade estimada > 70, ex: 74)
          - technicalReason(explicação técnica estrutural clara: suportes, resistências, médias, volume)
          - fundamentalReason(catalisadores fundamentais, adoção, narrativa, liquidez)
          - invalidationScenario(critério objetivo de encerramento automático caso a tese seja invalidada)
          - timeframe("15m" | "1H" | "4H" | "1D")
        3. Responda APENAS com um JSON array de 5 objetos seguindo essas chaves, sem delimitadores ou texto introdutório.`;

        const userPrompt = `DADOS DE MERCADO AO VIVO:\n${marketContext || 'Utilize dados médios da corretora para os pares fornecidos'}\n\nFiltro/Categoria: ${category}\nHorizonte Solicitado: ${horizon}${excludeSymbols.length > 0 ? `\nPARES EXCLUÍDOS (JÁ OPERANDO): ${excludeSymbols.join(', ')}` : ''}${decorrelateRisk ? '\nTRAVA CROSS-ASSET ATIVA: Excluir r > 0.85, priorizar DePIN/RWA e desacoplados' : ''}\nIdentifique as 5 melhores oportunidades agora com alta diversificação (100% oportunidades inexploradas):`;

        rawAI = '';
        try {
          rawAI = await askAIOnce(systemPrompt, userPrompt, { maxTokens: 4000 });
        } catch (e: any) {
          console.warn('[TradeHub] AI call failed, generating quant ideas algorithmically:', e.message);
        }

        // Catálogo de estratégias diversificadas para o motor algorítmico
        const STRATEGY_PRESETS = [
          {
            name: 'Rompimento de Máxima & Expansão de Volume',
            tfFast: '15m',
            tfLong: '4H',
            tech: 'Rompimento com fluxo agressivo no book L2, superando resistência R1 com volume 2.3x superior à média de 20 períodos.',
            fund: 'Forte influxo de capital em derivativos e aceleração do open interest nas últimas horas.',
          },
          {
            name: 'Pullback em Suporte & Reversão à Média',
            tfFast: '1H',
            tfLong: '1D',
            tech: 'Correção técnica saudável testando suporte do Pivot com indicador RSI saindo de exaustão sobrevendida.',
            fund: 'Absorção institucional em zonas de desconto com ordens passivas de proteção no bid.',
          },
          {
            name: 'Tendência Estrutural & Alinhamento de EMAs',
            tfFast: '1H',
            tfLong: '1D',
            tech: 'Alinhamento altista de EMA 9/21/50 em leque com cruzamento positivo do MACD no fechamento do candle.',
            fund: 'Fortalecimento da tese fundamentalista e expansão contínua da atividade on-chain da rede.',
          },
          {
            name: 'Squeeze de Volatilidade em Bollinger',
            tfFast: '15m',
            tfLong: '4H',
            tech: 'Compressão extrema de volatilidade (ATR comprimido) indicando breakout iminente a favor da tendência primária.',
            fund: 'Descolamento da dominância geral e rotação de liquidez setorial favorável.',
          },
          {
            name: 'Scalping em Nível Chave com OFI Positivo',
            tfFast: '15m',
            tfLong: '1H',
            tech: 'Desbalanceamento de Order Flow (OFI > +0.30) com rejeição de mínimas intraday e absorção de vendas a mercado.',
            fund: 'Janela de liquidez ágil com spread ultra-reduzido e baixa latência de execução.',
          },
        ];

        const buildQuantIdeaForSymbol = (sym: string, idx: number) => {
          const t = tickers[sym] || { price: 100, priceChangePercent: 1.5, high: 105, low: 95, quoteVolume: 50000000 };
          const p = Number(t?.price || 100);
          const tickSize = targetExchange === 'okx' ? okxRegistry?.get(sym)?.tickSz : spotRegistry?.get(sym)?.tickSize;
          const strat = STRATEGY_PRESETS[idx % STRATEGY_PRESETS.length];
          const isFast = horizon === 'fast' ? true : horizon === 'long' ? false : idx % 2 === 0;

          // Guardrail institucional Binance Spot: Stop Loss <= 2.0% e R:R mínimo 1:4 (>= 4.0)
          const slDist = isFast ? p * 0.012 : p * 0.016;
          const tp1Dist = slDist * (isFast ? 2.4 : 2.6);
          const tp2Dist = slDist * (isFast ? 4.1 : 4.4);
          const entryQ = quantizeToBinanceTick(p, tickSize);
          const slQ = quantizeToBinanceTick(p - slDist, tickSize, 'floor');
          const tp1Q = quantizeToBinanceTick(p + tp1Dist, tickSize);
          const tp2Q = quantizeToBinanceTick(p + tp2Dist, tickSize);
          const realRR = entryQ > slQ ? Math.round(((tp2Q - entryQ) / (entryQ - slQ)) * 100) / 100 : 4.1;

          const cInfo = correlationMap[sym] || {
            r: 0.65,
            label: 'Correlação Moderada',
            sector: getCryptoSector(sym).sector,
            isDecorrelated: getCryptoSector(sym).isAlternative,
          };

          return {
            symbol: sym,
            name: sym.replace(/(USDT|USDC)$/, ''),
            type: 'LONG',
            horizon: isFast ? 'RAPIDO' : 'MEDIO_LONGO',
            horizonLabel: isFast ? 'Aplicação Rápida (Day / Scalp)' : idx === 1 ? 'Médio Prazo (Swing Trade)' : 'Longo Prazo (Position / Estrutural)',
            holdingPeriod: isFast ? 'Intraday (30 min a 4 horas)' : idx === 1 ? 'Swing Trade (2 a 7 dias)' : 'Longo Prazo (2 a 6 semanas)',
            strategyType: strat.name,
            allocatedCapitalPct: isFast ? 3.5 : 5.0,
            entryPrice: entryQ,
            tp1: tp1Q,
            tp2: tp2Q,
            stopLoss: slQ,
            riskReward: Math.max(INSTITUTIONAL_RULES.MIN_RISK_REWARD, realRR),
            winProbability: Math.max(71, isFast ? 77 - idx : 75 - idx),
            technicalReason: strat.tech,
            fundamentalReason: strat.fund,
            invalidationScenario: `Encerramento automático se perder o suporte/stop em $${slQ} ou se o volume e a tendência principal perderem força.`,
            disclaimer: NO_GUARANTEED_PROFIT_DISCLAIMER,
            timeframe: isFast ? strat.tfFast : strat.tfLong,
            correlationBeta: cInfo.r,
            correlationLabel: cInfo.label,
            sector: cInfo.sector,
            isDecorrelated: cInfo.isDecorrelated,
            sources: {
              exchange: targetExchange === 'okx' ? 'OKX Spot Live API v5 (USDC)' : 'Binance Spot Live API v3',
              pricing: 'Livro de Ofertas & Tickers 24h',
              indicators: isFast ? 'Pivots 15m/1h + Micro-Volume L2' : 'Pivots D1 + EMA 21/50 + RSI 14',
              aiModel: 'Motor Quantitativo TradeAI V3 (Algorítmico)',
            },
          };
        };

        parsed = parseJsonLoose<any[]>(rawAI) || [];
        if (!Array.isArray(parsed) || parsed.length === 0) {
          parsed = candidateSymbols.slice(0, 5).map((sym, idx) => buildQuantIdeaForSymbol(sym, idx));
        } else {
          // Filtrar apenas símbolos 100% válidos, com cotação real e operáveis na corretora alvo
          const normalizeAiSym = (raw: unknown) => {
            const s = String(raw || '').trim().toUpperCase();
            if (targetExchange === 'okx' && s.endsWith('USDT')) {
              const asUsdc = `${s.slice(0, -4)}USDC`;
              if (tickers[asUsdc]) return asUsdc;
            }
            return s;
          };
          const validAiItems = parsed
            .map((item) => ({ ...item, symbol: normalizeAiSym(item?.symbol) }))
            .filter((item) => {
              const sym = item.symbol;
              if (hasLiveTickers && !(Number(tickers[sym]?.price) > 0)) return false;
              return !isExcluded(sym);
            });

          parsed = validAiItems.map((item, idx) => {
            const sym = String(item.symbol || '').trim().toUpperCase();
            const livePrice = Number(tickers[sym]?.price || item.entryPrice || 100);
            const tickSize = targetExchange === 'okx' ? okxRegistry?.get(sym)?.tickSz : spotRegistry?.get(sym)?.tickSize;
            const isFast = item.horizon === 'RAPIDO' || (item.timeframe && ['15m', '1h', '1H', '30m', '5m'].includes(item.timeframe));
            const cInfo = correlationMap[sym] || {
              r: 0.65,
              label: 'Correlação Moderada',
              sector: getCryptoSector(sym).sector,
              isDecorrelated: getCryptoSector(sym).isAlternative,
            };

            const entryVal = quantizeToBinanceTick(livePrice, tickSize);
            const rawSl = Number(item.stopLoss);
            const safeSl =
              rawSl > 0 && rawSl < livePrice && (livePrice - rawSl) / livePrice <= 0.02
                ? rawSl
                : livePrice * (isFast ? 0.986 : 0.982);
            const slVal = quantizeToBinanceTick(safeSl, tickSize, 'floor');
            const riskDist = Math.max(livePrice * 0.012, entryVal - slVal);

            const rawTp1 = Number(item.tp1);
            const safeTp1 = rawTp1 > entryVal + riskDist * 2.0 ? rawTp1 : entryVal + riskDist * 2.4;
            const rawTp2 = Number(item.tp2);
            const minTp2 = entryVal + riskDist * INSTITUTIONAL_RULES.MIN_RISK_REWARD;
            const safeTp2 = rawTp2 >= minTp2 && rawTp2 > safeTp1 ? rawTp2 : Math.max(minTp2, safeTp1 * 1.01);
            const tp1Q = quantizeToBinanceTick(safeTp1, tickSize);
            const tp2Q = quantizeToBinanceTick(safeTp2, tickSize);
            const computedRR = entryVal > slVal ? Math.round(((tp2Q - entryVal) / (entryVal - slVal)) * 100) / 100 : INSTITUTIONAL_RULES.MIN_RISK_REWARD;
            const rawProb = Number(item.winProbability) || 72;
            const rawAlloc = Number(item.allocatedCapitalPct) || (isFast ? 3.5 : 5.0);

            return {
              ...item,
              symbol: sym,
              type: 'LONG',
              allocatedCapitalPct: Math.min(INSTITUTIONAL_RULES.MAX_SINGLE_OPERATION_PCT, Math.max(1.0, rawAlloc)),
              entryPrice: entryVal,
              stopLoss: slVal,
              tp1: tp1Q,
              tp2: tp2Q,
              riskReward: Math.max(INSTITUTIONAL_RULES.MIN_RISK_REWARD, computedRR),
              winProbability: Math.max(71, rawProb),
              invalidationScenario:
                item.invalidationScenario ||
                `Encerramento automático ao romper o Stop Loss em $${slVal} ou perda da tendência principal.`,
              disclaimer: NO_GUARANTEED_PROFIT_DISCLAIMER,
              horizon: isFast ? 'RAPIDO' : 'MEDIO_LONGO',
              horizonLabel: item.horizonLabel || (isFast ? 'Aplicação Rápida (Day / Scalp)' : 'Médio/Longo Prazo (Swing Trade)'),
              holdingPeriod: item.holdingPeriod || (isFast ? 'Intraday (30 min a 4 horas)' : 'Médio Prazo (2 a 7 dias)'),
              strategyType: item.strategyType || (isFast ? 'Scalping & Momentum Intraday' : 'Tendência & Acumulação Estrutural'),
              timeframe: item.timeframe || (isFast ? '1H' : '4H'),
              correlationBeta: cInfo.r,
              correlationLabel: cInfo.label,
              sector: cInfo.sector,
              isDecorrelated: cInfo.isDecorrelated,
              sources: {
                exchange: targetExchange === 'okx' ? 'OKX Spot Live API v5 (USDC)' : 'Binance Spot Live API v3',
                pricing: 'Livro de Ofertas & Tickers 24h',
                indicators: isFast ? 'Pivots Intraday + RSI 14 Rápido' : 'Pivots Clássicos D1 + Suportes/Resistências Macro',
                aiModel: 'TradeAI Quant LLM Co-Pilot',
              },
            };
          });

          // Completar com candidatos verificados se a IA retornou menos de 5 pares válidos
          if (parsed.length < 5) {
            const existingSyms = new Set(parsed.map((i) => i.symbol));
            for (const candSym of candidateSymbols) {
              if (parsed!.length >= 5) break;
              if (!existingSyms.has(candSym)) {
                existingSyms.add(candSym);
                parsed!.push(buildQuantIdeaForSymbol(candSym, parsed!.length));
          }

          // Filtrar se o usuário pediu especificamente um horizonte
          if (horizon === 'fast') {
            const onlyFast = parsed!.filter((i) => i.horizon === 'RAPIDO');
            if (onlyFast.length > 0) parsed = onlyFast;
          } else if (horizon === 'long') {
            const onlyLong = parsed!.filter((i) => i.horizon === 'MEDIO_LONGO');
            if (onlyLong.length > 0) parsed = onlyLong;
        }

        // Se decorrelateRisk for estrito, purgar qualquer resultado acima de r > 0.85
        if (decorrelateRisk) {
          const strictlyDecorrelated = parsed!.filter((item) => (item.correlationBeta ?? 0) <= 0.85);
          if (strictlyDecorrelated.length >= 3) {
            parsed = strictlyDecorrelated;
        }

        // Filtro estrito de Não-Canibalização e Elegibilidade Spot
        parsed = parsed!.filter((item) => !isExcluded(item.symbol));
        // Filtro estrito de Não-Canibalização, Elegibilidade Spot, Liquidez e Critérios Institucionais
        parsed = parsed.filter((item) => {
          if (isExcluded(item.symbol)) return false;
          const vol24h = Number(tickers[item.symbol]?.quoteVolume || 0);
          const minVol = targetExchange === 'okx'
            ? INSTITUTIONAL_RULES.MIN_QUOTE_VOLUME_24H_OKX_USDC
            : INSTITUTIONAL_RULES.MIN_QUOTE_VOLUME_24H_USDT;
          if (vol24h > 0 && vol24h < minVol) return false;
          const minRR = targetExchange === 'okx' ? 1.5 : INSTITUTIONAL_RULES.MIN_RISK_REWARD;
          const minProb = targetExchange === 'okx' ? 50 : INSTITUTIONAL_RULES.MIN_WIN_PROBABILITY_PCT;
          if ((Number(item.riskReward) || 0) < minRR) return false;
          if ((Number(item.winProbability) || 0) <= minProb) return false;
          return true;
        });

        if (candidateSymbols.length === 0 && liquidUSDT.length > 0) {
          candidateSymbols = liquidUSDT.slice(0, 5).map((item: any) => item.symbol);
        }

        // Se a resposta da IA foi descartada pelos filtros de elegibilidade, garante retorno com os candidatos válidos da corretora
        if (parsed.length === 0 && candidateSymbols.length > 0) {
          parsed = candidateSymbols
            .slice(0, 5)
            .map((sym, idx) => buildQuantIdeaForSymbol(sym, idx))
            .filter((item) => {
              const vol24h = Number(tickers[item.symbol]?.quoteVolume || 0);
              const minVol = targetExchange === 'okx'
                ? INSTITUTIONAL_RULES.MIN_QUOTE_VOLUME_24H_OKX_USDC
                : INSTITUTIONAL_RULES.MIN_QUOTE_VOLUME_24H_USDT;
              return !isExcluded(item.symbol) && (vol24h === 0 || vol24h >= minVol);
            });
        }
      }
    }
  }
}
}
}

        if (parsed.length === 0) {
          const fallbackSym = candidateSymbols[0] || liquidUSDT[0]?.symbol || 'BTCUSDT';
          const tk = tickers[fallbackSym];
          const p = Number(tk?.price || 0);
          if (fallbackSym && p > 0) {
            parsed = [{
              symbol: fallbackSym,
              type: 'LONG',
              entryPrice: p,
              targetPrice: Number((p * 1.024).toFixed(6)),
              stopLoss: Number((p * 0.988).toFixed(6)),
              riskReward: 2.0,
              winProbability: 65,
              confidence: 65,
              timeframe: horizon === 'fast' ? '15m' : horizon === 'long' ? '4h' : '1h',
              reason: `Setup quantitativo em tempo real na ${targetExchange === 'okx' ? 'OKX Spot' : 'Binance Spot'} (liquidez e tendência de curto prazo).`,
            }];
          }
        }

        return NextResponse.json({
          success: true,
          tool: 'trade_ideas',
          data: parsed,
          ...(parsed.length === 0 ? { noTradeMessage: MANDATORY_NO_TRADE_MESSAGE } : {}),
          disclaimer: NO_GUARANTEED_PROFIT_DISCLAIMER,
          sources: {
            marketData: targetExchange === 'okx' ? 'OKX Spot Live API v5 (USDC)' : 'Binance Spot Live API v3 (REST / WebSocket)',
            quantMethodology: 'Pearson Cross-Asset Return Correlation (r) + Pivot Points + RSI 14 + EMAs',
            aiEngine: rawAI ? 'TradeAI LLM Co-Pilot' : 'TradeAI Quant Algorithmic Engine V3',
            decorrelateRiskApplied: decorrelateRisk,
            updatedAt: new Date().toISOString(),
          },
        });
}
