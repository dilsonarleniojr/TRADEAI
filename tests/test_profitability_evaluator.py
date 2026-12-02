import unittest
from scripts.evaluate_ai_profitability import SignalRecord, simulate_trade, compute_metrics


class TestProfitabilityEvaluator(unittest.TestCase):
    def test_conservative_sl_when_both_sl_and_tp_hit_same_candle(self):
        sig = SignalRecord(
            timestamp=1700000000000,
            symbol="BTCUSDT",
            action="BUY",
            entry=100.0,
            stop_loss=95.0,
            take_profit=110.0,
            risk_reward_ratio=2.0,
        )
        candles = [{"open": 100.0, "high": 112.0, "low": 94.0, "close": 105.0}]
        res = simulate_trade(sig, candles, capital_usdt=1000.0, risk_pct=0.01, fee=0.001, slippage=0.0)
        self.assertIsNotNone(res)
        self.assertEqual(res.outcome, "SL")
        self.assertLess(res.pnl_usdt, 0.0)

    def test_fee_and_profit_factor_calculation(self):
        win_sig = SignalRecord(1, "BTCUSDT", "BUY", 100.0, 95.0, 110.0, 2.0)
        loss_sig = SignalRecord(2, "BTCUSDT", "BUY", 100.0, 95.0, 110.0, 2.0)
        t_win = simulate_trade(win_sig, [{"open": 100.0, "high": 111.0, "low": 99.0, "close": 110.0}], fee=0.001, slippage=0.0005)
        t_loss = simulate_trade(loss_sig, [{"open": 100.0, "high": 101.0, "low": 94.0, "close": 95.0}], fee=0.001, slippage=0.0005)
        assert t_win and t_loss
        self.assertEqual(t_win.outcome, "TP")
        self.assertEqual(t_loss.outcome, "SL")
        metrics = compute_metrics([t_win, t_loss], initial_capital=1000.0)
        self.assertGreater(metrics["profit_factor"], 1.3)
        self.assertEqual(metrics["win_rate_pct"], 50.0)


if __name__ == "__main__":
    unittest.main()
