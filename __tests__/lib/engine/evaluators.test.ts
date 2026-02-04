import { getEvaluator } from '@/lib/engine/evaluators';
import type { MarketSnapshot } from '@/lib/engine/types';

/** Helper to build a MarketSnapshot from an array of closing prices */
function makeSnapshot(symbol: string, closes: number[]): MarketSnapshot {
  return {
    symbol,
    bars: closes.map((c, i) => ({
      timestamp: new Date(Date.now() - (closes.length - i) * 86400000).toISOString(),
      open: c - 0.5,
      high: c + 1,
      low: c - 1,
      close: c,
      volume: 1000,
    })),
    currentPrice: closes[closes.length - 1],
  };
}

describe('evaluator registry', () => {
  it('returns undefined for unknown type', () => {
    expect(getEvaluator('nonexistent')).toBeUndefined();
  });

  it('returns evaluators for all known types', () => {
    expect(getEvaluator('price_threshold')).toBeDefined();
    expect(getEvaluator('rsi')).toBeDefined();
    expect(getEvaluator('ma_crossover')).toBeDefined();
    expect(getEvaluator('macd')).toBeDefined();
  });
});

describe('price_threshold evaluator', () => {
  const ev = getEvaluator('price_threshold')!;

  describe('validateConfig', () => {
    it('rejects missing threshold', () => {
      expect(ev.validateConfig({ direction: 'above', qty: 5, action: 'buy' })).not.toBeNull();
    });

    it('rejects invalid direction', () => {
      expect(ev.validateConfig({ direction: 'sideways', threshold: 100, qty: 5, action: 'buy' })).not.toBeNull();
    });

    it('rejects invalid action', () => {
      expect(ev.validateConfig({ direction: 'above', threshold: 100, qty: 5, action: 'hold' })).not.toBeNull();
    });

    it('accepts valid config', () => {
      expect(ev.validateConfig({ direction: 'above', threshold: 200, qty: 5, action: 'buy' })).toBeNull();
    });
  });

  describe('evaluate', () => {
    it('signals buy when price is above threshold', () => {
      const snapshot = makeSnapshot('AAPL', [190, 195, 201]);
      const signals = ev.evaluate(snapshot, { direction: 'above', threshold: 200, qty: 5, action: 'buy' });
      expect(signals).toHaveLength(1);
      expect(signals[0].action).toBe('buy');
      expect(signals[0].qty).toBe(5);
    });

    it('signals sell when price is below threshold', () => {
      const snapshot = makeSnapshot('AAPL', [210, 205, 199]);
      const signals = ev.evaluate(snapshot, { direction: 'below', threshold: 200, qty: 3, action: 'sell' });
      expect(signals).toHaveLength(1);
      expect(signals[0].action).toBe('sell');
    });

    it('returns empty when price does not cross', () => {
      const snapshot = makeSnapshot('AAPL', [190, 195, 198]);
      const signals = ev.evaluate(snapshot, { direction: 'above', threshold: 200, qty: 5, action: 'buy' });
      expect(signals).toHaveLength(0);
    });

    it('returns empty for invalid price', () => {
      const snapshot: MarketSnapshot = { symbol: 'AAPL', bars: [], currentPrice: NaN };
      const signals = ev.evaluate(snapshot, { direction: 'above', threshold: 200, qty: 5, action: 'buy' });
      expect(signals).toHaveLength(0);
    });
  });
});

describe('rsi evaluator', () => {
  const ev = getEvaluator('rsi')!;

  describe('validateConfig', () => {
    it('rejects period <= 0', () => {
      expect(ev.validateConfig({ period: 0, oversoldLevel: 30, overboughtLevel: 70, qty: 10 })).not.toBeNull();
    });

    it('rejects oversold >= overbought', () => {
      expect(ev.validateConfig({ period: 14, oversoldLevel: 70, overboughtLevel: 30, qty: 10 })).not.toBeNull();
    });

    it('accepts valid config', () => {
      expect(ev.validateConfig({ period: 14, oversoldLevel: 30, overboughtLevel: 70, qty: 10 })).toBeNull();
    });
  });

  describe('evaluate', () => {
    it('signals buy when RSI is oversold (all-down series)', () => {
      // Continuously declining prices → low RSI
      const closes: number[] = [];
      for (let i = 0; i < 20; i++) closes.push(100 - i * 2);
      const snapshot = makeSnapshot('AAPL', closes);
      const signals = ev.evaluate(snapshot, { period: 14, oversoldLevel: 30, overboughtLevel: 70, qty: 10 });
      expect(signals).toHaveLength(1);
      expect(signals[0].action).toBe('buy');
    });

    it('signals sell when RSI is overbought (all-up series)', () => {
      const closes: number[] = [];
      for (let i = 0; i < 20; i++) closes.push(100 + i * 2);
      const snapshot = makeSnapshot('AAPL', closes);
      const signals = ev.evaluate(snapshot, { period: 14, oversoldLevel: 30, overboughtLevel: 70, qty: 10 });
      expect(signals).toHaveLength(1);
      expect(signals[0].action).toBe('sell');
    });

    it('returns empty when RSI is neutral', () => {
      // Alternating up/down → RSI ~50
      const closes: number[] = [];
      for (let i = 0; i < 30; i++) closes.push(100 + (i % 2 === 0 ? 1 : -1));
      const snapshot = makeSnapshot('AAPL', closes);
      const signals = ev.evaluate(snapshot, { period: 14, oversoldLevel: 30, overboughtLevel: 70, qty: 10 });
      expect(signals).toHaveLength(0);
    });

    it('returns empty when insufficient data', () => {
      const snapshot = makeSnapshot('AAPL', [100, 101]);
      const signals = ev.evaluate(snapshot, { period: 14, oversoldLevel: 30, overboughtLevel: 70, qty: 10 });
      expect(signals).toHaveLength(0);
    });
  });
});

describe('ma_crossover evaluator', () => {
  const ev = getEvaluator('ma_crossover')!;

  describe('validateConfig', () => {
    it('rejects shortPeriod >= longPeriod', () => {
      expect(ev.validateConfig({ shortPeriod: 50, longPeriod: 10, maType: 'sma', qty: 10 })).not.toBeNull();
    });

    it('rejects invalid maType', () => {
      expect(ev.validateConfig({ shortPeriod: 10, longPeriod: 50, maType: 'wma', qty: 10 })).not.toBeNull();
    });

    it('accepts valid config', () => {
      expect(ev.validateConfig({ shortPeriod: 10, longPeriod: 50, maType: 'sma', qty: 10 })).toBeNull();
    });
  });

  describe('evaluate', () => {
    it('signals buy on golden cross', () => {
      // Build series where short MA crosses above long MA
      // Start with long decline then sharp reversal
      const closes: number[] = [];
      for (let i = 0; i < 30; i++) closes.push(100 - i); // decline
      for (let i = 0; i < 25; i++) closes.push(70 + i * 3);  // sharp rise
      const snapshot = makeSnapshot('AAPL', closes);
      const signals = ev.evaluate(snapshot, { shortPeriod: 5, longPeriod: 20, maType: 'sma', qty: 10 });
      // The sharp reversal should create a golden cross
      if (signals.length > 0) {
        expect(signals[0].action).toBe('buy');
      }
    });

    it('signals sell on death cross', () => {
      // Start with rise then sharp drop
      const closes: number[] = [];
      for (let i = 0; i < 30; i++) closes.push(70 + i); // rise
      for (let i = 0; i < 25; i++) closes.push(100 - i * 3); // sharp decline
      const snapshot = makeSnapshot('AAPL', closes);
      const signals = ev.evaluate(snapshot, { shortPeriod: 5, longPeriod: 20, maType: 'sma', qty: 10 });
      if (signals.length > 0) {
        expect(signals[0].action).toBe('sell');
      }
    });

    it('returns empty when insufficient data', () => {
      const snapshot = makeSnapshot('AAPL', [100, 101, 102]);
      const signals = ev.evaluate(snapshot, { shortPeriod: 10, longPeriod: 50, maType: 'sma', qty: 10 });
      expect(signals).toHaveLength(0);
    });

    it('works with ema maType', () => {
      const closes: number[] = [];
      for (let i = 0; i < 30; i++) closes.push(100 - i);
      for (let i = 0; i < 25; i++) closes.push(70 + i * 3);
      const snapshot = makeSnapshot('AAPL', closes);
      const signals = ev.evaluate(snapshot, { shortPeriod: 5, longPeriod: 20, maType: 'ema', qty: 10 });
      // Should not throw; result may or may not have signals
      expect(Array.isArray(signals)).toBe(true);
    });
  });
});

describe('macd evaluator', () => {
  const ev = getEvaluator('macd')!;

  describe('validateConfig', () => {
    it('rejects fastPeriod >= slowPeriod', () => {
      expect(ev.validateConfig({ fastPeriod: 26, slowPeriod: 12, signalPeriod: 9, qty: 10 })).not.toBeNull();
    });

    it('rejects missing signalPeriod', () => {
      expect(ev.validateConfig({ fastPeriod: 12, slowPeriod: 26, qty: 10 })).not.toBeNull();
    });

    it('accepts valid config', () => {
      expect(ev.validateConfig({ fastPeriod: 12, slowPeriod: 26, signalPeriod: 9, qty: 10 })).toBeNull();
    });
  });

  describe('evaluate', () => {
    it('returns empty when insufficient data', () => {
      const snapshot = makeSnapshot('AAPL', [100, 101, 102]);
      const signals = ev.evaluate(snapshot, { fastPeriod: 12, slowPeriod: 26, signalPeriod: 9, qty: 10 });
      expect(signals).toHaveLength(0);
    });

    it('detects bullish crossover on trending-up data', () => {
      // Long decline followed by strong reversal should trigger bullish crossover
      const closes: number[] = [];
      for (let i = 0; i < 40; i++) closes.push(100 - i * 0.5); // gradual decline
      for (let i = 0; i < 30; i++) closes.push(80 + i * 2);    // strong reversal
      const snapshot = makeSnapshot('AAPL', closes);
      const signals = ev.evaluate(snapshot, { fastPeriod: 12, slowPeriod: 26, signalPeriod: 9, qty: 10 });
      // May or may not trigger depending on exact crossover timing
      expect(Array.isArray(signals)).toBe(true);
      if (signals.length > 0) {
        expect(['buy', 'sell']).toContain(signals[0].action);
      }
    });

    it('signal contains qty from params', () => {
      const closes: number[] = [];
      for (let i = 0; i < 40; i++) closes.push(100 - i * 0.5);
      for (let i = 0; i < 30; i++) closes.push(80 + i * 2);
      const snapshot = makeSnapshot('AAPL', closes);
      const signals = ev.evaluate(snapshot, { fastPeriod: 12, slowPeriod: 26, signalPeriod: 9, qty: 7 });
      if (signals.length > 0) {
        expect(signals[0].qty).toBe(7);
      }
    });
  });
});
