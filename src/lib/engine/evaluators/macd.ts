import type { StrategyEvaluator, Signal, MarketSnapshot, MacdParams } from '../types';
import { macd as computeMacd } from '../indicators';

export const macdEvaluator: StrategyEvaluator = {
  validateConfig(params: Record<string, unknown>): string | null {
    const p = params as unknown as MacdParams;
    if (typeof p.fastPeriod !== 'number' || p.fastPeriod <= 0) return 'fastPeriod must be a positive number';
    if (typeof p.slowPeriod !== 'number' || p.slowPeriod <= 0) return 'slowPeriod must be a positive number';
    if (p.fastPeriod >= p.slowPeriod) return 'fastPeriod must be less than slowPeriod';
    if (typeof p.signalPeriod !== 'number' || p.signalPeriod <= 0) return 'signalPeriod must be a positive number';
    if (typeof p.qty !== 'number' || p.qty <= 0) return 'qty must be a positive number';
    return null;
  },

  evaluate(snapshot: MarketSnapshot, params: Record<string, unknown>): Signal[] {
    const { fastPeriod, slowPeriod, signalPeriod, qty } = params as unknown as MacdParams;
    const closes = snapshot.bars.map(b => b.close);

    if (closes.length < slowPeriod + signalPeriod + 1) return [];

    // Current MACD
    const current = computeMacd(closes, fastPeriod, slowPeriod, signalPeriod);
    // Previous MACD (exclude last bar)
    const prev = computeMacd(closes.slice(0, -1), fastPeriod, slowPeriod, signalPeriod);

    if (Number.isNaN(current.macdLine) || Number.isNaN(prev.macdLine)) return [];

    // Bullish crossover: MACD crosses above signal
    if (prev.macdLine <= prev.signalLine && current.macdLine > current.signalLine) {
      return [{
        action: 'buy',
        qty,
        reason: `MACD bullish crossover: MACD(${current.macdLine.toFixed(3)}) crossed above signal(${current.signalLine.toFixed(3)})`,
      }];
    }

    // Bearish crossover: MACD crosses below signal
    if (prev.macdLine >= prev.signalLine && current.macdLine < current.signalLine) {
      return [{
        action: 'sell',
        qty,
        reason: `MACD bearish crossover: MACD(${current.macdLine.toFixed(3)}) crossed below signal(${current.signalLine.toFixed(3)})`,
      }];
    }

    return [];
  },
};
