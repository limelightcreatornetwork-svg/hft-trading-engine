import type { StrategyEvaluator, Signal, MarketSnapshot, RsiParams } from '../types';
import { rsi as computeRsi } from '../indicators';

export const rsiEvaluator: StrategyEvaluator = {
  validateConfig(params: Record<string, unknown>): string | null {
    const p = params as unknown as RsiParams;
    if (typeof p.period !== 'number' || p.period <= 0) return 'period must be a positive number';
    if (typeof p.oversoldLevel !== 'number' || p.oversoldLevel < 0 || p.oversoldLevel > 100) {
      return 'oversoldLevel must be between 0 and 100';
    }
    if (typeof p.overboughtLevel !== 'number' || p.overboughtLevel < 0 || p.overboughtLevel > 100) {
      return 'overboughtLevel must be between 0 and 100';
    }
    if (p.oversoldLevel >= p.overboughtLevel) return 'oversoldLevel must be less than overboughtLevel';
    if (typeof p.qty !== 'number' || p.qty <= 0) return 'qty must be a positive number';
    return null;
  },

  evaluate(snapshot: MarketSnapshot, params: Record<string, unknown>): Signal[] {
    const { period, oversoldLevel, overboughtLevel, qty } = params as unknown as RsiParams;
    const closes = snapshot.bars.map(b => b.close);
    const value = computeRsi(closes, period);

    if (Number.isNaN(value)) return [];

    if (value <= oversoldLevel) {
      return [{
        action: 'buy',
        qty,
        reason: `RSI(${period}) = ${value.toFixed(1)} <= ${oversoldLevel} (oversold)`,
      }];
    }

    if (value >= overboughtLevel) {
      return [{
        action: 'sell',
        qty,
        reason: `RSI(${period}) = ${value.toFixed(1)} >= ${overboughtLevel} (overbought)`,
      }];
    }

    return [];
  },
};
