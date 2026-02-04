import { sma, ema, rsi, macd } from '@/lib/engine/indicators';

describe('indicators', () => {
  // Deterministic price series for testing
  const prices = [44, 44.34, 44.09, 43.61, 44.33, 44.83, 45.10, 45.42, 45.84, 46.08,
    45.89, 45.60, 46.03, 45.32, 44.97];

  describe('sma', () => {
    it('returns NaN when data is insufficient', () => {
      expect(sma([1, 2], 5)).toBeNaN();
    });

    it('returns NaN for period <= 0', () => {
      expect(sma([1, 2, 3], 0)).toBeNaN();
    });

    it('computes SMA correctly for period 5', () => {
      // SMA of last 5: [45.60, 46.03, 45.32, 44.97] — wait, need to count
      const data = [10, 20, 30, 40, 50];
      expect(sma(data, 5)).toBeCloseTo(30, 5);
    });

    it('uses only the last N values', () => {
      const data = [100, 10, 20, 30];
      // SMA(3) of last 3: (10+20+30)/3 = 20
      expect(sma(data, 3)).toBeCloseTo(20, 5);
    });
  });

  describe('ema', () => {
    it('returns NaN when data is insufficient', () => {
      expect(ema([1], 5)).toBeNaN();
    });

    it('returns NaN for period <= 0', () => {
      expect(ema([1, 2, 3], 0)).toBeNaN();
    });

    it('equals SMA when data length equals period', () => {
      const data = [10, 20, 30, 40, 50];
      expect(ema(data, 5)).toBeCloseTo(sma(data, 5), 5);
    });

    it('weights recent prices more heavily', () => {
      // With a spike at the end, EMA should be higher than SMA
      const data = [10, 10, 10, 10, 10, 10, 10, 10, 10, 100];
      expect(ema(data, 5)).toBeGreaterThan(sma(data, 5));
    });

    it('computes EMA(10) matching manual calculation', () => {
      const data = [22.27, 22.19, 22.08, 22.17, 22.18, 22.13, 22.23, 22.43, 22.24, 22.29, 22.15, 22.39];
      const result = ema(data, 10);
      // SMA(10) of first 10 = 22.221
      // k = 2/11 = 0.18182
      // EMA after index 10: 22.221 * (1-k) + 22.15 * k ≈ 22.2081
      // EMA after index 11: 22.2081 * (1-k) + 22.39 * k ≈ 22.2412
      expect(result).toBeCloseTo(22.241, 2);
    });
  });

  describe('rsi', () => {
    it('returns NaN when data is insufficient', () => {
      expect(rsi([1, 2, 3], 14)).toBeNaN();
    });

    it('returns NaN for period <= 0', () => {
      expect(rsi([1, 2, 3], 0)).toBeNaN();
    });

    it('returns 100 when all moves are up', () => {
      const rising = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
      expect(rsi(rising, 14)).toBe(100);
    });

    it('returns value between 0 and 100', () => {
      const result = rsi(prices, 14);
      expect(result).toBeGreaterThanOrEqual(0);
      expect(result).toBeLessThanOrEqual(100);
    });

    it('computes RSI(14) in expected range for mixed data', () => {
      const result = rsi(prices, 14);
      // With this slightly uptrending data, RSI should be moderate
      expect(result).toBeGreaterThan(30);
      expect(result).toBeLessThan(80);
    });
  });

  describe('macd', () => {
    it('returns NaN when data is insufficient', () => {
      const result = macd([1, 2, 3], 12, 26, 9);
      expect(result.macdLine).toBeNaN();
      expect(result.signalLine).toBeNaN();
      expect(result.histogram).toBeNaN();
    });

    it('returns NaN for period <= 0', () => {
      const result = macd(prices, 0, 26, 9);
      expect(result.macdLine).toBeNaN();
    });

    it('computes MACD with enough data', () => {
      // Generate a longer price series with a trend
      const longPrices: number[] = [];
      let p = 100;
      for (let i = 0; i < 50; i++) {
        p += (Math.sin(i / 5) * 2) + 0.1;
        longPrices.push(p);
      }
      const result = macd(longPrices, 12, 26, 9);
      expect(Number.isNaN(result.macdLine)).toBe(false);
      expect(Number.isNaN(result.signalLine)).toBe(false);
      expect(result.histogram).toBeCloseTo(result.macdLine - result.signalLine, 10);
    });

    it('histogram equals macdLine minus signalLine', () => {
      const longPrices: number[] = [];
      let p = 50;
      for (let i = 0; i < 60; i++) {
        p += Math.random() * 2 - 1;
        longPrices.push(p);
      }
      const result = macd(longPrices, 12, 26, 9);
      if (!Number.isNaN(result.macdLine)) {
        expect(result.histogram).toBeCloseTo(result.macdLine - result.signalLine, 10);
      }
    });
  });
});
