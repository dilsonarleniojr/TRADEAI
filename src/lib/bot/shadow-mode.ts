/**
 * Shadow Mode (#5)
 * Executa robôs em modo produção simulada paralelo aos robôs reais,
 * registrando entradas/saídas virtuais e comparando performance sem risco financeiro.
 */

export interface ShadowPosition {
  botId: string;
  symbol: string;
  exchange: "binance" | "okx";
  entryPrice: number;
  quantity: number;
  notionalUsd: number;
  openedAt: number;
}

export interface ShadowClosedTrade {
  botId: string;
  symbol: string;
  exchange: "binance" | "okx";
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  netPnlUsd: number;
  netPnlPct: number;
  closedAt: number;
}

class ShadowModeEngine {
  private positions = new Map<string, ShadowPosition>();
  private history: ShadowClosedTrade[] = [];
  private readonly feeRate = 0.001; // 0.10% por lado

  openVirtualPosition(pos: Omit<ShadowPosition, "openedAt">): ShadowPosition {
    const entry: ShadowPosition = { ...pos, openedAt: Date.now() };
    this.positions.set(pos.botId, entry);
    return entry;
  }

  closeVirtualPosition(botId: string, exitPrice: number): ShadowClosedTrade | null {
    const pos = this.positions.get(botId);
    if (!pos) return null;
    this.positions.delete(botId);

    const gross = (exitPrice - pos.entryPrice) * pos.quantity;
    const fees = (pos.entryPrice * pos.quantity + exitPrice * pos.quantity) * this.feeRate;
    const netPnlUsd = parseFloat((gross - fees).toFixed(4));
    const netPnlPct = pos.notionalUsd > 0 ? parseFloat(((netPnlUsd / pos.notionalUsd) * 100).toFixed(2)) : 0;

    const closed: ShadowClosedTrade = {
      botId: pos.botId,
      symbol: pos.symbol,
      exchange: pos.exchange,
      entryPrice: pos.entryPrice,
      exitPrice,
      quantity: pos.quantity,
      netPnlUsd,
      netPnlPct,
      closedAt: Date.now(),
    };
    this.history.push(closed);
    if (this.history.length > 500) this.history.shift();
    return closed;
  }

  getSummary() {
    const totalTrades = this.history.length;
    const wins = this.history.filter((t) => t.netPnlUsd > 0).length;
    const totalNetPnlUsd = parseFloat(this.history.reduce((s, t) => s + t.netPnlUsd, 0).toFixed(4));
    return {
      openShadowPositions: Array.from(this.positions.values()),
      totalTrades,
      winRatePct: totalTrades > 0 ? parseFloat(((wins / totalTrades) * 100).toFixed(1)) : 0,
      totalNetPnlUsd,
      recentTrades: this.history.slice(-20),
    };
  }
}

export const shadowModeEngine = new ShadowModeEngine();

