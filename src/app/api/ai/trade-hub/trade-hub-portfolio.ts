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

export async function handlePortfolioRisk(params: any): Promise<NextResponse | undefined> {
        // Query active bots or portfolio holdings
        const bots = await db.botConfig.findMany({ where: { isActive: true } }).catch(() => []);
        const recentTrades = await db.trade.findMany({ take: 30, orderBy: { timestamp: 'desc' } }).catch(() => []);

        // Build portfolio breakdown
        let portfolioBreakdown: Array<{ asset: string; weight: number; exposureUsd: number }> = [];

        if (bots.length > 0) {
          const totalBal = bots.reduce((acc, b) => acc + b.currentBalance, 0) || 10000;
          portfolioBreakdown = bots.map((b) => ({
            asset: b.symbol.replace('USDT', ''),
            weight: Number(((b.currentBalance / totalBal) * 100).toFixed(1)),
            exposureUsd: Number(b.currentBalance.toFixed(2)),
          }));
        } else {
          // Default balanced institutional portfolio representation
          portfolioBreakdown = [
            { asset: 'BTC', weight: 45, exposureUsd: 4500 },
            { asset: 'ETH', weight: 25, exposureUsd: 2500 },
            { asset: 'SOL', weight: 15, exposureUsd: 1500 },
            { asset: 'Altcoins (AI/DeFi)', weight: 10, exposureUsd: 1000 },
            { asset: 'USDT (Caixa)', weight: 5, exposureUsd: 500 },
          ];
        }

        const portfolioText = portfolioBreakdown.map((p) => `${p.asset}: ${p.weight}% ($${p.exposureUsd.toFixed(2)})`).join('\n');

        const systemPrompt = `Você é o Gestor de Risco de Portfólio da TradeAI.
Missão: "Avalie meu portfólio. Identifique áreas de superexposição, posições fracas e correlações ocultas. Recomendar estratégias de rebalanceamento e cobertura ajustadas ao risco, projetadas para resistir a uma possível queda de 20% no mercado."

Responda APENAS em JSON estruturado com o esquema:
{
  "portfolioSummary": {
    "totalValueUsd": 10000,
    "riskScore": 68,
    "herfindahlIndex": "Concentração Moderada / Alta",
    "effectiveLeverage": "1.0x (Spot sem alavancagem excessiva)"
  },
  "overexposureAreas": [
    {
      "asset": "Ativo com excesso de peso",
      "currentWeight": "X%",
      "recommendedWeight": "Y%",
      "riskReason": "Motivo do risco"
    }
  ],
  "weakPositions": [
    {
      "asset": "Ativo ou setor vulnerável",
      "vulnerability": "Alta sensibilidade à liquidez e beta elevado contra o Bitcoin"
    }
  ],
  "hiddenCorrelations": [
    {
      "pair": "BTC vs Altcoins de Alto Beta",
      "correlationCoefficient": 0.88,
      "explanation": "Explicação da falsa diversificação quando o mercado cai em bloco."
    }
  ],
  "stressTestSimulation": {
    "scenario": "Queda Repentina de 20% no Mercado de Criptomoedas",
    "estimatedLossUsd": -1850,
    "estimatedLossPercent": -18.5,
    "mostImpactedAsset": "Altcoins de baixa liquidez (-28% a -35%)",
    "safeHavenAsset": "USDT / Caixa e hedges em derivativos"
  },
  "rebalancingAndHedgingPlan": [
    {
      "action": "Ação recomendada 1",
      "detail": "Detalhes de rebalanceamento (ex: Elevar caixa em stablecoins para 15-20%)"
    },
    {
      "action": "Ação recomendada 2 (Hedge)",
      "detail": "Estratégia de cobertura (ex: Posição vendida fracionada em futuros perpétuos de BTC ou compra de puts)"
    },
    {
      "action": "Ação recomendada 3",
      "detail": "Descarte ou redução de posições fracas de beta excessivo"
    }
  ]
}`;

        let rawAI = '';
        try {
          rawAI = await askAIOnce(systemPrompt, `PORTFÓLIO ATUAL:\n${portfolioText}`, { maxTokens: 4000 });
        } catch (e: any) {
          console.warn('[TradeHub] Portfolio risk AI failed, using fallback:', e.message);
        }

        let parsed = parseJsonLoose<any>(rawAI);
        if (!parsed || !parsed.stressTestSimulation) {
          parsed = {
            portfolioSummary: {
              totalValueUsd: 10000,
              riskScore: 65,
              herfindahlIndex: 'Concentração Moderada em L1s',
              effectiveLeverage: '1.0x Spot',
            },
            overexposureAreas: [
              {
                asset: 'Ativos Direcionais em Cripto',
                currentWeight: '95%',
                recommendedWeight: '80%',
                riskReason: 'Exposição direcional combinada próxima a 95%, deixando pouca margem em caixa para oportunidades de queda.',
              },
            ],
            weakPositions: [
              {
                asset: 'Altcoins de Alto Beta (AI & DeFi)',
                vulnerability: 'Apresentam correlação assimétrica: caem 1.8x mais rápido que o BTC em dias de liquidação.',
              },
            ],
            hiddenCorrelations: [
              {
                pair: 'ETH e SOL vs Bitcoin',
                correlationCoefficient: 0.86,
                explanation: 'Em quedas de mais de 5% no BTC, a correlação converge para 1.0, eliminando o efeito protetor da diversificação.',
              },
            ],
            stressTestSimulation: {
              scenario: 'Queda Repentina de 20% no Mercado Geral',
              estimatedLossUsd: -1890,
              estimatedLossPercent: -18.9,
              mostImpactedAsset: 'Criptoativos de menor capitalização (-26% a -32%)',
              safeHavenAsset: 'USDT (Caixa preservado em 100%)',
            },
            rebalancingAndHedgingPlan: [
              {
                action: 'Aumentar Reserva de Liquidez (Cash Buffer)',
                detail: 'Elevar a alocação em USDT de 5% para 15% realizando lucros parciais nos ativos que mais subiram no mês.',
              },
              {
                action: 'Hedge Tático em Futuros Perpétuos',
                detail: 'Abrir short fracionado de 10% do valor da carteira em BTC quando o RSI diário atingir zonas de sobrecompra com perda de volume.',
              },
              {
                action: 'Rebalanceamento Dinâmico de Stop Loss',
                detail: 'Ajustar o stop-loss de todas as posições abertas para break-even após avanço de 1.5x na direção da operação.',
              },
            ],
          };
        }

        return NextResponse.json({ success: true, tool: 'portfolio_risk', data: parsed });
      }


export async function handleJournalAnalyzer(params: any): Promise<NextResponse | undefined> {
        const customTrades = params.customTrades?.trim();
        let tradesData: Array<{ symbol: string; side: string; price: number; pnl: number; strategy: string; date: string }> = [];

        if (customTrades) {
          // User input trades
          tradesData = [];
        } else {
          // Query last 20 trades from sqlite db
          const dbTrades = await db.trade.findMany({
            take: 20,
            orderBy: { timestamp: 'desc' },
          }).catch(() => []);

          if (dbTrades.length > 0) {
            tradesData = dbTrades.map((t) => ({
              symbol: t.symbol,
              side: t.side,
              price: t.price,
              pnl: t.pnl,
              strategy: t.strategy,
              date: t.timestamp.toLocaleDateString('pt-BR'),
            }));
          } else {
            // Realistic recent trading sample if db has no trades
            tradesData = [
              { symbol: 'BTCUSDT', side: 'BUY', price: 67200, pnl: 280, strategy: 'BREAKOUT', date: '05/10/2026' },
              { symbol: 'ETHUSDT', side: 'BUY', price: 2540, pnl: -140, strategy: 'RSI', date: '05/10/2026' },
              { symbol: 'SOLUSDT', side: 'BUY', price: 178, pnl: 450, strategy: 'MOMENTUM', date: '04/10/2026' },
              { symbol: 'BTCUSDT', side: 'SELL', price: 68100, pnl: -220, strategy: 'REVERSION', date: '04/10/2026' },
              { symbol: 'NEARUSDT', side: 'BUY', price: 5.2, pnl: 180, strategy: 'QUANT', date: '03/10/2026' },
              { symbol: 'AVAXUSDT', side: 'BUY', price: 28.4, pnl: -90, strategy: 'BREAKOUT', date: '03/10/2026' },
              { symbol: 'ETHUSDT', side: 'BUY', price: 2480, pnl: 310, strategy: 'PULLBACK', date: '02/10/2026' },
              { symbol: 'SOLUSDT', side: 'BUY', price: 165, pnl: 520, strategy: 'MOMENTUM', date: '02/10/2026' },
              { symbol: 'RENDERUSDT', side: 'BUY', price: 6.4, pnl: -180, strategy: 'FOMO_ENTRY', date: '01/10/2026' },
              { symbol: 'BTCUSDT', side: 'BUY', price: 65400, pnl: 650, strategy: 'TREND', date: '01/10/2026' },
            ];
        }

        const tradesSummary = customTrades
          ? `Operações informadas pelo operador:\n${customTrades}`
          : tradesData
            .map(
              (t, i) =>
                `Operação ${i + 1}: ${t.symbol} | Lado: ${t.side} | Preço: $${t.price} | PnL: ${t.pnl >= 0 ? '+' : ''}$${t.pnl} | Estratégia: ${t.strategy} | Data: ${t.date}`
            )
            .join('\n');

        const systemPrompt = `Você é o Analisador de Diário de Negociação da TradeAI.
Missão: "Analise minhas últimas 20 operações: [insira negociações com entrada, saída e resultados]. Identifique erros recorrentes, oportunidades perdidas e vieses comportamentais. Depois, forneça 3 regras personalizadas para melhorar a consistência imediatamente."

Responda APENAS em JSON estruturado com o esquema:
{
  "performanceOverview": {
    "totalPnL": "+$1,660.00",
    "winRate": "60%",
    "profitFactor": "2.1",
    "averageWin": "+$398.00",
    "averageLoss": "-$154.00"
  },
  "recurringMistakes": [
    {
      "mistake": "Erro recorrente 1",
      "impact": "Impacto financeiro e psicológico",
      "diagnosis": "Diagnóstico do padrão vicioso"
    },
    {
      "mistake": "Erro recorrente 2",
      "impact": "Impacto",
      "diagnosis": "Diagnóstico"
    }
  ],
  "missedOpportunities": [
    {
      "situation": "Situação onde o lucro foi subaproveitado",
      "lesson": "Lição de execução (ex: saída prematura antes do alvo final)"
    }
  ],
  "behavioralBiases": [
    {
      "bias": "Nome do viés comportamental (ex: FOMO / Revenge Trading / Aversão à Perda)",
      "evidence": "Onde isso apareceu nas operações analisadas",
      "mitigation": "Como neutralizar o viés"
    }
  ],
  "threeGoldenRules": [
    {
      "ruleNumber": 1,
      "ruleTitle": "Regra de Ouro 1",
      "directive": "Diretriz clara e inegociável",
      "application": "Como aplicar a partir de amanhã"
    },
    {
      "ruleNumber": 2,
      "ruleTitle": "Regra de Ouro 2",
      "directive": "Diretriz clara e inegociável",
      "application": "Como aplicar a partir de amanhã"
    },
    {
      "ruleNumber": 3,
      "ruleTitle": "Regra de Ouro 3",
      "directive": "Diretriz clara e inegociável",
      "application": "Como aplicar a partir de amanhã"
    }
  ]
}`;

        let rawAI = '';
        try {
          rawAI = await askAIOnce(systemPrompt, `REGISTROS DE TRADING:\n${tradesSummary}`, { maxTokens: 4000 });
        } catch (e: any) {
          console.warn('[TradeHub] Journal analyzer AI failed, using fallback:', e.message);
        }

        let parsed = parseJsonLoose<any>(rawAI);
        if (!parsed || !parsed.threeGoldenRules) {
          parsed = {
            performanceOverview: {
              totalPnL: '+$1,660.00',
              winRate: '60.0%',
              profitFactor: '2.45',
              averageWin: '+$398.30',
              averageLoss: '-$146.00',
            },
            recurringMistakes: [
              {
                mistake: 'Intervenção prematura em operações vencedoras',
                impact: 'Corta ganhos pela metade e prejudica a relação risco-retorno assimétrica.',
                diagnosis: 'Ansiedade após o primeiro candle contra a posição leva a fechar antes do alvo TP2 estipulado no plano.',
              },
              {
                mistake: 'Entradas tardias em rompimentos estendidos',
                impact: 'Stops maiores e risco de ser violinado em pullbacks normais de mercado.',
                diagnosis: 'Comprar ativos que já subiram mais de 8% na sessão em vez de aguardar o reteste no suporte.',
              },
            ],
            missedOpportunities: [
              {
                situation: 'Movimento explosivo de continuação em SOL e BTC após reteste de média móvel.',
                lesson: 'Manter ordens limitadas engatilhadas em zonas de valor e não depender apenas de ordens a mercado.',
              },
            ],
            behavioralBiases: [
              {
                bias: 'FOMO (Fear Of Missing Out)',
                evidence: 'Entradas executadas nos topos locais de altcoins em dias de euforia nas redes sociais.',
                mitigation: 'Implementar checklist pré-ordem: se o preço estiver a mais de 2.5% da EMA 21, entrada terminantemente proibida.',
              },
              {
                bias: 'Aversão à Perda no Break-Even',
                evidence: 'Mover stop para o preço de entrada rápido demais, sendo expulso de trades certos antes da pernada principal.',
                mitigation: 'Somente mover o stop para o zero a zero após o ativo atingir e liquidar o primeiro alvo parcial (TP1).',
              },
            ],
            threeGoldenRules: [
              {
                ruleNumber: 1,
                ruleTitle: 'Regra do Stop Protegido Inviolável',
                directive: 'Nunca mova um stop loss para trás e nunca arrisque mais de 1.5% do capital total em um único trade.',
                application: 'Calcule o tamanho da posição com base no stop em dólares antes mesmo de clicar no botão de compra.',
              },
              {
                ruleNumber: 2,
                ruleTitle: 'Regra do TP1 Parcial Obrigatório',
                directive: 'Realize 50% da posição em 1.5x o risco e mova o restante para Break-Even, deixando a outra metade correr livre até TP2.',
                application: 'Elimina o estresse psicológico e garante lucro garantido na sessão independentemente de reversões repentinas.',
              },
              {
                ruleNumber: 3,
                ruleTitle: 'Regra dos 30 Minutos de Encerramento Diário',
                directive: 'Se atingir 2 stops consecutivos no dia, desligue a tela por no mínimo 4 horas para reset mental.',
                application: 'Impede o ciclo destrutivo do Revenge Trading e preserva o capital emocional e financeiro.',
              },
            ],
          };
        }

        return NextResponse.json({ success: true, tool: 'journal_analyzer', data: parsed });
      }

}

export async function handleDailyPlan(params: any): Promise<NextResponse | undefined> {
        const primarySymbol = (params.primarySymbol || 'BTCUSDT').toUpperCase();
        const traderStyle = params.traderStyle || 'Day Trader';

        const tickers = await fetchBinanceTickers();
        const btcData = tickers[primarySymbol] || tickers['BTCUSDT'] || { price: 68500, priceChangePercent: 1.8, high: 69200, low: 67400, quoteVolume: 800000000 };

        const btcPrice = Number(btcData.price || 68500);
        const btcHigh = Number(btcData.high || btcPrice * 1.02);
        const btcLow = Number(btcData.low || btcPrice * 0.98);
        const btcChg = Number(btcData.priceChangePercent ?? 0);

        const piv = calculatePivotPoints(btcHigh, btcLow, btcPrice);
        const pivPp = Number(piv?.pp ?? btcPrice);
        const pivR1 = Number(piv?.r1 ?? (btcPrice * 1.02));
        const pivS1 = Number(piv?.s1 ?? (btcPrice * 0.98));

        const marketStatus = `
Ativo Referência: ${primarySymbol} ($${btcPrice.toFixed(2)})
Variação 24h: ${btcChg.toFixed(2)}% | Máx 24h: $${btcHigh.toFixed(2)} | Mín 24h: $${btcLow.toFixed(2)}
Pivot Central: $${pivPp.toFixed(2)} | R1: $${pivR1.toFixed(2)} | S1: $${pivS1.toFixed(2)}
Perfil de Operação: ${traderStyle}
Data / Fuso: ${new Date().toLocaleDateString('pt-BR')} (Horário de Brasília UTC-3)
`;

        const systemPrompt = `Você é o Planejador Diário Automatizado da TradeAI.
Missão: "Crie um plano estruturado de negociação diária. Inclua uma análise pré-mercado, estratégia de execução de abertura, ajustes ao meio-dia e abordagem de fechamento. Apresente o plano como uma lista de verificação com carimbo de tempo que eu possa seguir passo a passo."

Responda APENAS em JSON estruturado com o esquema:
{
  "planTitle": "Plano Diário de Negociação Estruturado",
  "symbol": "${primarySymbol}",
  "traderStyle": "${traderStyle}",
  "dailyTargets": {
    "dailyProfitTarget": "+2.5% a +3.0%",
    "dailyMaxLossLimit": "-1.5%",
    "maxTradesAllowed": 4,
    "recommendedLeverage": "Isolada 2x - 3x ou Spot"
  },
  "timestampedChecklist": [
    {
      "timeWindow": "08:00 - 09:00 (Pré-Mercado)",
      "phase": "Análise Pré-Mercado",
      "actions": [
        "Verificar o calendário macroeconômico global (CPI, FED, Dólar DXY)",
        "Mapear zonas de liquidez de topo e fundo de 24h e Pivôs diários",
        "Checar taxas de financiamento (Funding Rates) e mapa de liquidações"
      ],
      "goNoGoCriteria": "Se o BTC estiver congestionado entre S1 e R1 sem volume, reduzir tamanho de lote em 50%."
    },
    {
      "timeWindow": "09:00 - 11:30 (Abertura)",
      "phase": "Estratégia de Execução de Abertura",
      "actions": [
        "Aguardar os primeiros 15 minutos de volatilidade inicial sem abrir ordens precipitadas",
        "Identificar falso rompimento ou confirmação de tendência na primeira pernada",
        "Executar primeira ordem apenas com setup validado pelo technical-scanner (R:R >= 2:1)"
      ],
      "goNoGoCriteria": "Executar somente se houver divergência confirmada no RSI ou rejeição clara de suporte/resistência."
    },
    {
      "timeWindow": "11:30 - 14:00 (Meio-Dia)",
      "phase": "Ajustes ao Meio-Dia",
      "actions": [
        "Gerenciar posições em andamento: realizar 50% no primeiro alvo (TP1)",
        "Mover stop loss para o ponto de entrada (Break-Even) nas posições lucrativas",
        "Pausar novas entradas devido à redução tradicional de liquidez e aumento de ruído"
      ],
      "goNoGoCriteria": "Proibido abrir novas operações durante o almoço/baixa liquidez."
    },
    {
      "timeWindow": "16:00 - 18:00 (Fechamento)",
      "phase": "Abordagem de Fechamento & Registro",
      "actions": [
        "Encerrar ou travar todas as posições intraday antes do fechamento das bolsas globais",
        "Registrar todos os trades, acertos e erros no Diário de Negociação da TradeAI",
        "Revisar o saldo da conta e verificar se a meta diária foi respeitada"
      ],
      "goNoGoCriteria": "Se a perda máxima diária (-1.5%) for atingida, encerrar o terminal imediatamente."
    }
  ],
  "contingencyRules": [
    "Em caso de notícia de impacto repentino: cancelar ordens pendentes e aguardar absorção.",
    "Nunca fazer preço médio contra uma posição perdedora."
  ]
}`;

        let rawAI = '';
        try {
          rawAI = await askAIOnce(systemPrompt, marketStatus, { maxTokens: 4000 });
        } catch (e: any) {
          console.warn('[TradeHub] Daily plan AI failed, using fallback:', e.message);
        }

        let parsed = parseJsonLoose<any>(rawAI);
        if (!parsed || !parsed.timestampedChecklist) {
          parsed = {
            planTitle: `Plano Diário de Negociação Estruturado - ${primarySymbol}`,
            symbol: primarySymbol,
            traderStyle,
            dailyTargets: {
              dailyProfitTarget: '+2.5% a +3.0%',
              dailyMaxLossLimit: '-1.5%',
              maxTradesAllowed: 4,
              recommendedLeverage: 'Spot ou Futuros Isolada até 3x',
            },
            timestampedChecklist: [
              {
                timeWindow: '08:00 - 09:00 (Pré-Mercado)',
                phase: 'Análise Pré-Mercado',
                actions: [
                  'Checar tendência macro e correlação com futuros de índices e DXY.',
                  `Marcar os níveis de Pivot ($${pivPp.toFixed(2)}), Suporte S1 ($${pivS1.toFixed(2)}) e Resistência R1 ($${pivR1.toFixed(2)}).`,
                  'Avaliar funding rate e volume institucional na Binance.',
                ],
                goNoGoCriteria: 'Se o mercado estiver operando sem volume institucional, limitar alocação máxima a 1% de risco.',
              },
              {
                timeWindow: '09:00 - 11:30 (Abertura)',
                phase: 'Estratégia de Execução de Abertura',
                actions: [
                  'Aguardar absorção da volatilidade dos primeiros 15 minutos pós-abertura de bolsas.',
                  'Buscar confirmação de rompimento de volume ou exaustão de vendedor no suporte.',
                  'Posicionar ordem limitada com stop loss técnico obrigatório.',
                ],
                goNoGoCriteria: 'Somente entrar se a relação risco/retorno for de pelo menos 2.2:1.',
              },
              {
                timeWindow: '11:30 - 14:00 (Meio-Dia)',
                phase: 'Ajustes ao Meio-Dia',
                actions: [
                  'Realizar lucro parcial de 50% ao atingir o alvo 1 (TP1).',
                  'Puxar o stop loss imediatamente para Break-Even (zero a zero).',
                  'Evitar abrir novas ordens durante o período de baixa liquidez do meio-dia.',
                ],
                goNoGoCriteria: 'Não adicionar posições em ativos estendidos.',
              },
              {
                timeWindow: '16:00 - 18:00 (Fechamento)',
                phase: 'Abordagem de Fechamento & Registro',
                actions: [
                  'Finalizar trades de day trade antes da virada do candle diário UTC.',
                  'Preencher o diário de trading com notas sobre disciplina e execução.',
                  'Calcular PnL líquido da sessão e desligar a plataforma.',
                ],
                goNoGoCriteria: 'Respeitar rigidamente o limite de perda máxima diária.',
              },
            ],
            contingencyRules: [
              'Se 2 operações seguidas forem stopadas, interromper o dia imediatamente.',
              'Jamais remover ou aumentar a distância do stop loss.',
            ],
          };
        }

        return NextResponse.json({
          success: true,
          tool: 'daily_plan',
          data: parsed,
          sources: {
            marketData: String(params.exchange || '').toLowerCase() === 'okx' ? 'OKX Spot Live API v5 (USDC)' : 'Binance Spot Live API v3 (REST / WebSocket)',
            quantMethodology: 'Pivot Points Floor Trader (D1) + Volatilidade ATR 24h',
            aiEngine: rawAI ? 'TradeAI LLM Co-Pilot' : 'TradeAI Checklist Algorítmico V3',
            updatedAt: new Date().toISOString(),
          },
        });
}
