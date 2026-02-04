import type { StrategyEvaluator, Signal, MarketSnapshot, MaCrossoverParams } from '../types';
import { sma, ema } from '../indicators';

export const maCrossoverEvaluator: StrategyEvaluator = {
  validateConfig(params: Record<string, unknown>): string | null {
    const p = params as unknown as MaCrossoverParams;
    if (typeof p.shortPeriod !== 'number' || p.shortPeriod <= 0) return 'shortPeriod must be a positive number';
    if (typeof p.longPeriod !== 'number' || p.longPeriod <= 0) return 'longPeriod must be a positive number';
    if (p.shortPeriod >= p.longPeriod) return 'shortPeriod must be less than longPeriod';
    if (p.maType !== 'sma' && p.maType !== 'ema') return 'maType must be "sma" or "ema"';
    if (typeof p.qty !== 'number' || p.qty <= 0) return 'qty must be a positive number';
    return null;
  },

  evaluate(snapshot: MarketSnapshot, params: Record<string, unknown>): Signal[] {
    const { shortPeriod, longPeriod, maType, qty } = params as unknown as MaCrossoverParams;
    const closes = snapshot.bars.map(b => b.close);

    if (closes.length < longPeriod + 1) return [];

    const maFn = maType === 'ema' ? ema : sma;

    // Current values
    const shortCurrent = maFn(closes, shortPeriod);
    const longCurrent = maFn(closes, longPeriod);

    // Previous values (exclude last bar)
    const prevCloses = closes.slice(0, -1);
    const shortPrev = maFn(prevCloses, shortPeriod);
    const longPrev = maFn(prevCloses, longPeriod);

    if ([shortCurrent, longCurrent, shortPrev, longPrev].some(v => Number.isNaN(v))) {
      return [];
    }

    // Golden cross: short was below long, now above
    if (shortPrev <= longPrev && shortCurrent > longCurrent) {
      return [{
        action: 'buy',
        qty,
        reason: `Golden cross: ${maType.toUpperCase()}(${shortPeriod}) crossed above ${maType.toUpperCase()}(${longPeriod})`,
      }];
    }

    // Death cross: short was above long, now below
    if (shortPrev >= longPrev && shortCurrent < longCurrent) {
      return [{
        action: 'sell',
        qty,
        reason: `Death cross: ${maType.toUpperCase()}(${shortPeriod}) crossed below ${maType.toUpperCase()}(${longPeriod})`,
      }];
    }

    return [];
  },
};
