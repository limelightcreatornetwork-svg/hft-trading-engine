import type { StrategyEvaluator, Signal, MarketSnapshot, PriceThresholdParams } from '../types';

export const priceThresholdEvaluator: StrategyEvaluator = {
  validateConfig(params: Record<string, unknown>): string | null {
    const p = params as unknown as PriceThresholdParams;
    if (typeof p.threshold !== 'number' || p.threshold <= 0) return 'threshold must be a positive number';
    if (typeof p.qty !== 'number' || p.qty <= 0) return 'qty must be a positive number';
    if (p.direction !== 'above' && p.direction !== 'below') return 'direction must be "above" or "below"';
    if (p.action !== 'buy' && p.action !== 'sell') return 'action must be "buy" or "sell"';
    return null;
  },

  evaluate(snapshot: MarketSnapshot, params: Record<string, unknown>): Signal[] {
    const { direction, threshold, qty, action } = params as unknown as PriceThresholdParams;
    const { currentPrice } = snapshot;

    if (Number.isNaN(currentPrice) || currentPrice <= 0) return [];

    const crossed = direction === 'above'
      ? currentPrice > threshold
      : currentPrice < threshold;

    if (crossed) {
      return [{
        action,
        qty,
        reason: `Price ${currentPrice.toFixed(2)} is ${direction} threshold ${threshold.toFixed(2)}`,
      }];
    }

    return [];
  },
};
