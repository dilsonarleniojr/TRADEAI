#!/usr/bin/env python3
"""Avaliador de Lucratividade Real das Sugestões de IA (Binance Real Klines, sem mocks)."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import time
import urllib.parse
import urllib.request
from dataclasses import dataclass, asdict
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple


BINANCE_KLINES_URL = "https://api.binance.com/api/v3/klines"


@dataclass
class SignalRecord:
    timestamp: int  # ms
    symbol: str
    action: str  # BUY | SELL | HOLD
    entry: float
    stop_loss: float
    take_profit: float
    risk_reward_ratio: float
    confidence_score: float = 0.0
    model: str = "quant-gatekeeper"
    agent_error: bool = False


@dataclass
class TradeResult:
    timestamp: int
    symbol: str
    action: str
    outcome: str  # TP | SL | EXPIRED
    entry_exec: float
    exit_exec: float
    pnl_usdt: float
    pnl_pct: float
    r_multiple: float
    fee_usdt: float
    candles_held: int


def fetch_binance_klines(
    symbol: str,
    interval: str = "15m",
    limit: int = 500,
    start_time: Optional[int] = None,
    end_time: Optional[int] = None,
) -> List[Dict[str, Any]]:
    params: Dict[str, Any] = {"symbol": symbol.upper(), "interval": interval, "limit": limit}
    if start_time is not None:
        params["startTime"] = start_time
    if end_time is not None:
        params["endTime"] = end_time
    url = f"{BINANCE_KLINES_URL}?{urllib.parse.urlencode(params)}"
    req = urllib.request.Request(url, headers={"User-Agent": "TradeAI-Evaluator/1.0"})
    with urllib.request.urlopen(req, timeout=15) as resp:
        raw = json.loads(resp.read().decode("utf-8"))
    return [
        {
            "open_time": int(k[0]),
            "open": float(k[1]),
            "high": float(k[2]),
            "low": float(k[3]),
            "close": float(k[4]),
            "volume": float(k[5]),
            "close_time": int(k[6]),
        }
        for k in raw
    ]


def simulate_trade(
    signal: SignalRecord,
    future_1m_candles: List[Dict[str, float]],
    capital_usdt: float = 1000.0,
    risk_pct: float = 0.01,
    fee: float = 0.001,
    slippage: float = 0.0005,
) -> Optional[TradeResult]:
    """Simula execução realista com taxa por perna, slippage e premissa conservadora SL > TP."""
    action = signal.action.upper()
    if action not in ("BUY", "SELL") or signal.agent_error or not future_1m_candles:
        return None

    is_buy = action == "BUY"
    entry_exec = signal.entry * (1 + slippage) if is_buy else signal.entry * (1 - slippage)
    stop_dist = abs(entry_exec - signal.stop_loss)
    if stop_dist <= 0 or entry_exec <= 0:
        return None

    risk_usdt = capital_usdt * risk_pct
    qty = risk_usdt / stop_dist
    notional_entry = qty * entry_exec

    outcome = "EXPIRED"
    raw_exit = future_1m_candles[-1]["close"]
    candles_held = len(future_1m_candles)

    for idx, c in enumerate(future_1m_candles, start=1):
        if is_buy:
            hit_sl = c["low"] <= signal.stop_loss
            hit_tp = c["high"] >= signal.take_profit
        else:
            hit_sl = c["high"] >= signal.stop_loss
            hit_tp = c["low"] <= signal.take_profit

        # Premissa conservadora: se ambos forem tocados no mesmo candle de 1m, assume SL
        if hit_sl and hit_tp:
            outcome = "SL"
            raw_exit = signal.stop_loss
            candles_held = idx
            break
        if hit_sl:
            outcome = "SL"
            raw_exit = signal.stop_loss
            candles_held = idx
            break
        if hit_tp:
            outcome = "TP"
            raw_exit = signal.take_profit
            candles_held = idx
            break

    exit_exec = raw_exit * (1 - slippage) if is_buy else raw_exit * (1 + slippage)
    gross_pnl = (exit_exec - entry_exec) * qty if is_buy else (entry_exec - exit_exec) * qty
    fee_usdt = (notional_entry + qty * exit_exec) * fee
    net_pnl = gross_pnl - fee_usdt
    pnl_pct = (net_pnl / capital_usdt) * 100.0
    r_multiple = net_pnl / risk_usdt if risk_usdt > 0 else 0.0

    return TradeResult(
        timestamp=signal.timestamp,
        symbol=signal.symbol,
        action=action,
        outcome=outcome,
        entry_exec=round(entry_exec, 6),
        exit_exec=round(exit_exec, 6),
        pnl_usdt=round(net_pnl, 4),
        pnl_pct=round(pnl_pct, 4),
        r_multiple=round(r_multiple, 4),
        fee_usdt=round(fee_usdt, 4),
        candles_held=candles_held,
    )


def compute_metrics(
    trades: List[TradeResult],
    initial_capital: float = 1000.0,
    buy_and_hold_pct: float = 0.0,
    vetoed_trades: Optional[List[TradeResult]] = None,
    hold_count: int = 0,
    error_count: int = 0,
) -> Dict[str, Any]:
    wins = [t for t in trades if t.pnl_usdt > 0]
    losses = [t for t in trades if t.pnl_usdt <= 0]
    gross_win = sum(t.pnl_usdt for t in wins)
    gross_loss = abs(sum(t.pnl_usdt for t in losses))
    net_pnl = sum(t.pnl_usdt for t in trades)

    win_rate = (len(wins) / len(trades) * 100.0) if trades else 0.0
    avg_win = (gross_win / len(wins)) if wins else 0.0
    avg_loss = (gross_loss / len(losses)) if losses else 0.0
    payoff = (avg_win / avg_loss) if avg_loss > 0 else (avg_win if avg_win > 0 else 0.0)
    profit_factor = (gross_win / gross_loss) if gross_loss > 0 else (99.0 if gross_win > 0 else 0.0)
    expectancy_usdt = (net_pnl / len(trades)) if trades else 0.0
    expectancy_r = (sum(t.r_multiple for t in trades) / len(trades)) if trades else 0.0

    equity = initial_capital
    peak = initial_capital
    max_dd_pct = 0.0
    streak = 0
    max_losing_streak = 0
    for t in trades:
        equity += t.pnl_usdt
        if equity > peak:
            peak = equity
        dd = ((equity - peak) / peak) * 100.0 if peak > 0 else 0.0
        if dd < max_dd_pct:
            max_dd_pct = dd
        if t.pnl_usdt <= 0:
            streak += 1
            if streak > max_losing_streak:
                max_losing_streak = streak
        else:
            streak = 0

    vetoed = vetoed_trades or []
    vetoed_pnl = sum(t.pnl_usdt for t in vetoed)

    return {
        "total_trades": len(trades),
        "wins": len(wins),
        "losses": len(losses),
        "hold_count": hold_count,
        "error_count": error_count,
        "initial_capital_usdt": initial_capital,
        "net_pnl_usdt": round(net_pnl, 2),
        "net_pnl_pct": round((net_pnl / initial_capital) * 100.0, 2),
        "win_rate_pct": round(win_rate, 2),
        "payoff_ratio": round(payoff, 2),
        "profit_factor": round(profit_factor, 2),
        "expectancy_usdt": round(expectancy_usdt, 2),
        "expectancy_r": round(expectancy_r, 3),
        "max_drawdown_pct": round(max_dd_pct, 2),
        "max_losing_streak": max_losing_streak,
        "buy_and_hold_pct": round(buy_and_hold_pct, 2),
        "viable_pf_gt_1_3": profit_factor > 1.3,
        "gatekeeper_audit": {
            "vetoed_count": len(vetoed),
            "vetoed_hypothetical_pnl_usdt": round(vetoed_pnl, 2),
        },
    }


def generate_replay_signal(symbol: str, window: List[Dict[str, Any]]) -> SignalRecord:
    """Gera sinal cronológico sem look-ahead bias a partir da janela histórica."""
    closes = [c["close"] for c in window]
    last = window[-1]
    ema_fast = sum(closes[-5:]) / min(5, len(closes))
    ema_slow = sum(closes[-15:]) / min(15, len(closes))
    atr = sum(c["high"] - c["low"] for c in window[-14:]) / min(14, len(window))
    if atr <= 0:
        atr = last["close"] * 0.005

    if ema_fast > ema_slow * 1.001:
        entry = last["close"]
        sl = entry - 1.5 * atr
        tp = entry + 3.2 * atr
        rr = (tp - entry) / max(entry - sl, 1e-9)
        return SignalRecord(last["close_time"], symbol, "BUY", entry, sl, tp, rr, 72.0)
    if ema_fast < ema_slow * 0.999:
        entry = last["close"]
        sl = entry + 1.5 * atr
        tp = entry - 3.2 * atr
        rr = (entry - tp) / max(sl - entry, 1e-9)
        return SignalRecord(last["close_time"], symbol, "SELL", entry, sl, tp, rr, 70.0)
    return SignalRecord(last["close_time"], symbol, "HOLD", last["close"], last["close"], last["close"], 0.0, 50.0)


def main() -> None:
    parser = argparse.ArgumentParser(description="TradeAI Real AI Profitability Evaluator")
    parser.add_argument("--mode", choices=["replay", "audit"], default="replay")
    parser.add_argument("--symbol", default="BTCUSDT")
    parser.add_argument("--interval", default="15m")
    parser.add_argument("--fee", type=float, default=0.001)
    parser.add_argument("--slippage", type=float, default=0.0005)
    parser.add_argument("--capital", type=float, default=1000.0)
    parser.add_argument("--risk", type=float, default=0.01)
    parser.add_argument("--max-calls", type=int, default=30)
    parser.add_argument("--max-hours", type=int, default=24)
    parser.add_argument("--signals-file", default="reports/signals.json")
    args = parser.parse_args()

    cache_path = Path(".cache/ai_profitability_cache.json")
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    cache: Dict[str, Any] = json.loads(cache_path.read_text()) if cache_path.exists() else {}

    trades: List[TradeResult] = []
    vetoed: List[TradeResult] = []
    hold_count = 0
    error_count = 0
    bh_pct = 0.0

    if args.mode == "replay":
        klines = fetch_binance_klines(args.symbol, args.interval, limit=min(500, args.max_calls * 10 + 30))
        if len(klines) >= 2:
            bh_pct = ((klines[-1]["close"] - klines[0]["close"]) / klines[0]["close"]) * 100.0
        step = max(1, (len(klines) - 25) // max(1, args.max_calls))
        calls = 0
        for idx in range(20, len(klines) - 5, step):
            if calls >= args.max_calls:
                break
            calls += 1
            sig = generate_replay_signal(args.symbol, klines[: idx + 1])
            if sig.action == "HOLD":
                hold_count += 1
                continue
            if sig.agent_error:
                error_count += 1
                continue
            future = klines[idx + 1 : idx + 1 + args.max_hours * 4]
            res = simulate_trade(sig, future, args.capital, args.risk, args.fee, args.slippage)
            if res:
                if sig.risk_reward_ratio < 2.0:
                    vetoed.append(res)
                else:
                    trades.append(res)
    else:
        raw_signals = json.loads(Path(args.signals_file).read_text())
        for s in raw_signals[: args.max_calls]:
            sig = SignalRecord(**s)
            if sig.action == "HOLD":
                hold_count += 1
                continue
            if sig.agent_error:
                error_count += 1
                continue
            key = hashlib.sha256(f"{sig.symbol}:{sig.timestamp}:{args.max_hours}".encode()).hexdigest()
            if key not in cache:
                cache[key] = fetch_binance_klines(sig.symbol, "1m", limit=min(1000, args.max_hours * 60), start_time=sig.timestamp)
            res = simulate_trade(sig, cache[key], args.capital, args.risk, args.fee, args.slippage)
            if res:
                (vetoed if sig.risk_reward_ratio < 2.0 else trades).append(res)
        cache_path.write_text(json.dumps(cache))

    metrics = compute_metrics(trades, args.capital, bh_pct, vetoed, hold_count, error_count)
    out_dir = Path("reports")
    out_dir.mkdir(parents=True, exist_ok=True)
    out_file = out_dir / f"profitability_{int(time.time())}.json"
    out_file.write_text(json.dumps({"metrics": metrics, "trades": [asdict(t) for t in trades]}, indent=2))
    print(json.dumps({"report": str(out_file), "metrics": metrics}, indent=2))


if __name__ == "__main__":
    main()
