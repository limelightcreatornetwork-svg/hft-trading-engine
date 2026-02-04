/**
 * Strategy Engine Types
 *
 * Interfaces for the JSON-configured strategy evaluation engine.
 */

/** A trading signal emitted by an evaluator */
export interface Signal {
  action: 'buy' | 'sell' | 'hold';
  qty: number;
  reason: string;
}

/** OHLCV bar snapshot used by evaluators */
export interface MarketSnapshot {
  symbol: string;
  bars: {
    timestamp: string;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  }[];
  currentPrice: number;
}

/** Envelope for strategy JSON config stored in Strategy.entryConditions */
export interface StrategyConfig {
  type: 'rsi' | 'ma_crossover' | 'macd' | 'price_threshold';
  symbols: string[];
  assetClass: 'us_equity' | 'crypto';
  barTimeframe: string;
  barLimit: number;
  orderType?: 'market' | 'limit';
  timeInForce?: 'day' | 'gtc';
  params: Record<string, unknown>;
}

/** Type-specific params */
export interface PriceThresholdParams {
  direction: 'above' | 'below';
  threshold: number;
  qty: number;
  action: 'buy' | 'sell';
}

export interface RsiParams {
  period: number;
  oversoldLevel: number;
  overboughtLevel: number;
  qty: number;
}

export interface MaCrossoverParams {
  shortPeriod: number;
  longPeriod: number;
  maType: 'sma' | 'ema';
  qty: number;
}

export interface MacdParams {
  fastPeriod: number;
  slowPeriod: number;
  signalPeriod: number;
  qty: number;
}

/** Interface that all evaluators must implement */
export interface StrategyEvaluator {
  validateConfig(params: Record<string, unknown>): string | null;
  evaluate(snapshot: MarketSnapshot, params: Record<string, unknown>): Signal[];
}
