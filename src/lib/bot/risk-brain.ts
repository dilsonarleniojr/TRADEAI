/**
 * Risk Brain (#7)
 * Camada superior ao RiskManager: concentração por exchange, estratégia, setor e provedor de IA.
 */

export interface RiskBrainPosition {
  symbol: string;
  exchange: "binance" | "okx";
  strategy: string;
  sector?: string;
  aiProvider?: string;
  notionalUsd: number;
}

export interface RiskBrainReport {
  approved: boolean;
  totalExposureUsd: number;
  exposureByExchange: Record<string, number>;
  exposureByStrategy: Record<string, number>;
  exposureBySector: Record<string, number>;
  exposureByAi: Record<string, number>;
  warnings: string[];
}

export class RiskBrain {
  static evaluatePortfolio(
    positions: RiskBrainPosition[],
    totalNavUsd: number,
    maxExchangeConcentrationPct = 75,
    maxSingleAssetPct = 35
  ): RiskBrainReport {
    const exposureByExchange: Record<string, number> = {};
    const exposureByStrategy: Record<string, number> = {};
    const exposureBySector: Record<string, number> = {};
    const exposureByAi: Record<string, number> = {};
    const warnings: string[] = [];

    let totalExposureUsd = 0;
    for (const p of positions) {
      const val = Math.max(0, p.notionalUsd || 0);
      totalExposureUsd += val;
      exposureByExchange[p.exchange] = (exposureByExchange[p.exchange] || 0) + val;
      exposureByStrategy[p.strategy] = (exposureByStrategy[p.strategy] || 0) + val;
      const sec = p.sector || "Geral";
      exposureBySector[sec] = (exposureBySector[sec] || 0) + val;
      const ai = p.aiProvider || "Algorítmico";
      exposureByAi[ai] = (exposureByAi[ai] || 0) + val;

      if (totalNavUsd > 0 && (val / totalNavUsd) * 100 > maxSingleAssetPct) {
        warnings.push(`Concentração em ${p.symbol} (${((val / totalNavUsd) * 100).toFixed(1)}%) acima de ${maxSingleAssetPct}%.`);
      }
    }

    if (totalExposureUsd > 0) {
      for (const [ex, val] of Object.entries(exposureByExchange)) {
        const pct = (val / totalExposureUsd) * 100;
        if (positions.length >= 2 && pct > maxExchangeConcentrationPct) {
          warnings.push(`Concentração na corretora ${ex.toUpperCase()} em ${pct.toFixed(1)}% (> ${maxExchangeConcentrationPct}%).`);
        }
      }
    }

    return {
      approved: warnings.length === 0,
      totalExposureUsd: parseFloat(totalExposureUsd.toFixed(2)),
      exposureByExchange,
      exposureByStrategy,
      exposureBySector,
      exposureByAi,
      warnings,
    };
  }
}

