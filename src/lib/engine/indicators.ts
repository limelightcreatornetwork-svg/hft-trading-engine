/**
 * Technical Indicators — Pure Functions
 *
 * All functions accept an array of closing prices (oldest first)
 * and return computed values. They return NaN when given insufficient data.
 */

/** Simple Moving Average */
export function sma(prices: number[], period: number): number {
  if (prices.length < period || period <= 0) return NaN;
  const slice = prices.slice(prices.length - period);
  return slice.reduce((sum, p) => sum + p, 0) / period;
}

/** Exponential Moving Average */
export function ema(prices: number[], period: number): number {
  if (prices.length < period || period <= 0) return NaN;
  const k = 2 / (period + 1);
  let value = sma(prices.slice(0, period), period);
  for (let i = period; i < prices.length; i++) {
    value = prices[i] * k + value * (1 - k);
  }
  return value;
}

/**
 * Relative Strength Index (0-100)
 *
 * Uses Wilder's smoothing (exponential moving average of gains/losses).
 */
export function rsi(prices: number[], period: number): number {
  if (prices.length < period + 1 || period <= 0) return NaN;

  let avgGain = 0;
  let avgLoss = 0;

  // Seed with SMA of first `period` changes
  for (let i = 1; i <= period; i++) {
    const change = prices[i] - prices[i - 1];
    if (change > 0) avgGain += change;
    else avgLoss += Math.abs(change);
  }
  avgGain /= period;
  avgLoss /= period;

  // Wilder's smoothing for remaining data
  for (let i = period + 1; i < prices.length; i++) {
    const change = prices[i] - prices[i - 1];
    if (change > 0) {
      avgGain = (avgGain * (period - 1) + change) / period;
      avgLoss = (avgLoss * (period - 1)) / period;
    } else {
      avgGain = (avgGain * (period - 1)) / period;
      avgLoss = (avgLoss * (period - 1) + Math.abs(change)) / period;
    }
  }

  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

/**
 * MACD (Moving Average Convergence Divergence)
 *
 * Returns { macdLine, signalLine, histogram }.
 */
export function macd(
  prices: number[],
  fastPeriod: number,
  slowPeriod: number,
  signalPeriod: number,
): { macdLine: number; signalLine: number; histogram: number } {
  if (prices.length < slowPeriod + signalPeriod || fastPeriod <= 0 || slowPeriod <= 0 || signalPeriod <= 0) {
    return { macdLine: NaN, signalLine: NaN, histogram: NaN };
  }

  // Build MACD line series: EMA(fast) - EMA(slow) for each point
  // We need enough data for slow EMA to be computed at each step
  const macdSeries: number[] = [];
  for (let end = slowPeriod; end <= prices.length; end++) {
    const slice = prices.slice(0, end);
    const fastEma = ema(slice, fastPeriod);
    const slowEma = ema(slice, slowPeriod);
    if (Number.isNaN(fastEma) || Number.isNaN(slowEma)) continue;
    macdSeries.push(fastEma - slowEma);
  }

  if (macdSeries.length < signalPeriod) {
    return { macdLine: NaN, signalLine: NaN, histogram: NaN };
  }

  const macdLine = macdSeries[macdSeries.length - 1];
  const signalLine = ema(macdSeries, signalPeriod);
  const histogram = macdLine - signalLine;

  return { macdLine, signalLine, histogram };
}
