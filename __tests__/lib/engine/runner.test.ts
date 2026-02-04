import { runEngine } from '@/lib/engine/runner';

jest.mock('@/lib/db', () => ({
  prisma: {
    order: {
      findMany: jest.fn(),
      update: jest.fn(),
      create: jest.fn(),
    },
    fill: {
      create: jest.fn(),
    },
    strategy: {
      findMany: jest.fn(),
    },
    intent: {
      create: jest.fn(),
    },
  },
}));

jest.mock('@/lib/alpaca', () => ({
  getOrder: jest.fn(),
  getBars: jest.fn(),
  isMarketOpen: jest.fn(),
  submitOrder: jest.fn(),
  getPositions: jest.fn(),
}));

import { prisma } from '@/lib/db';
import { getBars, isMarketOpen, submitOrder, getPositions } from '@/lib/alpaca';

const mockOrderFindMany = prisma.order.findMany as jest.Mock;
const mockOrderCreate = prisma.order.create as jest.Mock;
const mockStrategyFindMany = prisma.strategy.findMany as jest.Mock;
const mockIntentCreate = prisma.intent.create as jest.Mock;
const mockGetBars = getBars as jest.Mock;
const mockIsMarketOpen = isMarketOpen as jest.Mock;
const mockSubmitOrder = submitOrder as jest.Mock;
const mockGetPositions = getPositions as jest.Mock;

describe('engine runner', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // Default: no pending orders for fill sync
    mockOrderFindMany.mockResolvedValue([]);
    // Default: market open
    mockIsMarketOpen.mockResolvedValue(true);
    // Default: no positions
    mockGetPositions.mockResolvedValue([]);
  });

  it('returns fill sync results even with no strategies', async () => {
    mockStrategyFindMany.mockResolvedValue([]);

    const result = await runEngine();

    expect(result.fillSync).toBeDefined();
    expect(result.strategies).toHaveLength(0);
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('skips equity strategies when market is closed', async () => {
    mockIsMarketOpen.mockResolvedValue(false);
    mockStrategyFindMany.mockResolvedValue([
      {
        id: 'strat-1',
        name: 'RSI AAPL',
        type: 'rsi',
        isActive: true,
        entryConditions: {
          type: 'rsi',
          symbols: ['AAPL'],
          assetClass: 'us_equity',
          barTimeframe: '1Day',
          barLimit: 50,
          params: { period: 14, oversoldLevel: 30, overboughtLevel: 70, qty: 10 },
        },
      },
    ]);

    const result = await runEngine();

    expect(result.strategies).toHaveLength(0);
    expect(result.skippedReasons).toContainEqual(expect.stringContaining('market closed'));
    expect(mockGetBars).not.toHaveBeenCalled();
  });

  it('evaluates crypto strategies even when market is closed', async () => {
    mockIsMarketOpen.mockResolvedValue(false);
    mockStrategyFindMany.mockResolvedValue([
      {
        id: 'strat-2',
        name: 'Price BTC',
        type: 'price_threshold',
        isActive: true,
        entryConditions: {
          type: 'price_threshold',
          symbols: ['BTCUSD'],
          assetClass: 'crypto',
          barTimeframe: '1Day',
          barLimit: 10,
          params: { direction: 'above', threshold: 50000, qty: 1, action: 'buy' },
        },
      },
    ]);
    mockGetBars.mockResolvedValue([
      { Timestamp: '2025-01-15T00:00:00Z', OpenPrice: 51000, HighPrice: 52000, LowPrice: 50500, ClosePrice: 51500, Volume: 1000, TradeCount: 100, VWAP: 51200 },
    ]);
    mockSubmitOrder.mockResolvedValue({ id: 'alpaca-btc-1', symbol: 'BTCUSD', side: 'buy', qty: '1', type: 'market', status: 'accepted' });
    mockIntentCreate.mockResolvedValue({ id: 'intent-btc-1' });
    mockOrderCreate.mockResolvedValue({ id: 'order-btc-1' });

    const result = await runEngine();

    expect(result.strategies).toHaveLength(1);
    expect(result.strategies[0].executed).toBe(true);
    expect(mockGetBars).toHaveBeenCalled();
  });

  it('skips strategies with invalid config', async () => {
    mockStrategyFindMany.mockResolvedValue([
      {
        id: 'strat-3',
        name: 'Bad Config',
        type: 'rsi',
        isActive: true,
        entryConditions: { type: 'rsi', symbols: [] }, // missing symbols
      },
    ]);

    const result = await runEngine();

    expect(result.strategies).toHaveLength(0);
    expect(result.skippedReasons.length).toBeGreaterThan(0);
  });

  it('skips strategies with unknown evaluator type in config', async () => {
    mockStrategyFindMany.mockResolvedValue([
      {
        id: 'strat-4',
        name: 'Unknown',
        type: 'rsi', // type in DB matches filter, but entryConditions has different type
        isActive: true,
        entryConditions: { type: 'alien_strategy', symbols: ['AAPL'], params: {} },
      },
    ]);

    const result = await runEngine();

    expect(result.strategies).toHaveLength(0);
    expect(result.skippedReasons).toContainEqual(expect.stringContaining('unknown evaluator type'));
  });

  it('executes a buy signal and records intent + order', async () => {
    mockStrategyFindMany.mockResolvedValue([
      {
        id: 'strat-5',
        name: 'Price Threshold Buy',
        type: 'price_threshold',
        isActive: true,
        entryConditions: {
          type: 'price_threshold',
          symbols: ['AAPL'],
          assetClass: 'us_equity',
          barTimeframe: '1Day',
          barLimit: 10,
          params: { direction: 'above', threshold: 100, qty: 5, action: 'buy' },
        },
      },
    ]);
    mockGetBars.mockResolvedValue([
      { Timestamp: '2025-01-15T00:00:00Z', OpenPrice: 149, HighPrice: 152, LowPrice: 148, ClosePrice: 150, Volume: 5000, TradeCount: 200, VWAP: 150.5 },
    ]);
    mockSubmitOrder.mockResolvedValue({ id: 'alpaca-order-1', symbol: 'AAPL', side: 'buy', qty: '5', type: 'market', status: 'accepted' });
    mockIntentCreate.mockResolvedValue({ id: 'intent-1' });
    mockOrderCreate.mockResolvedValue({ id: 'order-1' });

    const result = await runEngine();

    expect(result.strategies).toHaveLength(1);
    expect(result.strategies[0].executed).toBe(true);
    expect(result.strategies[0].orderId).toBe('alpaca-order-1');
    expect(mockSubmitOrder).toHaveBeenCalledWith(
      expect.objectContaining({ symbol: 'AAPL', qty: 5, side: 'buy' }),
    );
    expect(mockIntentCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ symbol: 'AAPL', side: 'BUY', strategy: 'engine:price_threshold' }),
    });
    expect(mockOrderCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        brokerOrderId: 'alpaca-order-1',
        symbol: 'AAPL',
        estimatedCost: 750, // 5 * 150
      }),
    });
  });

  it('skips sell signal when no position exists', async () => {
    mockGetPositions.mockResolvedValue([]); // no positions
    mockStrategyFindMany.mockResolvedValue([
      {
        id: 'strat-6',
        name: 'Price Threshold Sell',
        type: 'price_threshold',
        isActive: true,
        entryConditions: {
          type: 'price_threshold',
          symbols: ['AAPL'],
          assetClass: 'us_equity',
          barTimeframe: '1Day',
          barLimit: 10,
          params: { direction: 'below', threshold: 200, qty: 5, action: 'sell' },
        },
      },
    ]);
    mockGetBars.mockResolvedValue([
      { Timestamp: '2025-01-15T00:00:00Z', OpenPrice: 149, HighPrice: 152, LowPrice: 148, ClosePrice: 150, Volume: 5000, TradeCount: 200, VWAP: 150.5 },
    ]);

    const result = await runEngine();

    expect(result.strategies).toHaveLength(1);
    expect(result.strategies[0].executed).toBe(false);
    expect(result.strategies[0].error).toContain('no position');
    expect(mockSubmitOrder).not.toHaveBeenCalled();
  });

  it('skips symbol with pending order to prevent duplicates', async () => {
    // Second findMany call returns pending orders
    mockOrderFindMany
      .mockResolvedValueOnce([]) // fill sync: no pending
      .mockResolvedValueOnce([{ symbol: 'AAPL', status: 'SUBMITTED' }]); // runner: pending order exists
    mockStrategyFindMany.mockResolvedValue([
      {
        id: 'strat-7',
        name: 'Dup Check',
        type: 'price_threshold',
        isActive: true,
        entryConditions: {
          type: 'price_threshold',
          symbols: ['AAPL'],
          assetClass: 'us_equity',
          barTimeframe: '1Day',
          barLimit: 10,
          params: { direction: 'above', threshold: 100, qty: 5, action: 'buy' },
        },
      },
    ]);
    mockGetBars.mockResolvedValue([
      { Timestamp: '2025-01-15T00:00:00Z', OpenPrice: 149, HighPrice: 152, LowPrice: 148, ClosePrice: 150, Volume: 5000, TradeCount: 200, VWAP: 150.5 },
    ]);

    const result = await runEngine();

    expect(result.strategies).toHaveLength(1);
    expect(result.strategies[0].executed).toBe(false);
    expect(result.strategies[0].error).toContain('pending order');
    expect(mockSubmitOrder).not.toHaveBeenCalled();
  });

  it('returns empty signals when no bar data', async () => {
    mockStrategyFindMany.mockResolvedValue([
      {
        id: 'strat-8',
        name: 'No Data',
        type: 'rsi',
        isActive: true,
        entryConditions: {
          type: 'rsi',
          symbols: ['XYZ'],
          assetClass: 'us_equity',
          barTimeframe: '1Day',
          barLimit: 50,
          params: { period: 14, oversoldLevel: 30, overboughtLevel: 70, qty: 10 },
        },
      },
    ]);
    mockGetBars.mockResolvedValue([]);

    const result = await runEngine();

    expect(result.strategies).toHaveLength(1);
    expect(result.strategies[0].error).toContain('No bar data');
    expect(result.strategies[0].executed).toBe(false);
  });

  it('handles getBars error gracefully', async () => {
    mockStrategyFindMany.mockResolvedValue([
      {
        id: 'strat-9',
        name: 'Error Test',
        type: 'price_threshold',
        isActive: true,
        entryConditions: {
          type: 'price_threshold',
          symbols: ['ERR'],
          assetClass: 'us_equity',
          barTimeframe: '1Day',
          barLimit: 10,
          params: { direction: 'above', threshold: 100, qty: 5, action: 'buy' },
        },
      },
    ]);
    mockGetBars.mockRejectedValue(new Error('API unavailable'));

    const result = await runEngine();

    expect(result.strategies).toHaveLength(1);
    expect(result.strategies[0].error).toBe('API unavailable');
    expect(result.strategies[0].executed).toBe(false);
  });

  it('handles multiple symbols per strategy', async () => {
    mockStrategyFindMany.mockResolvedValue([
      {
        id: 'strat-10',
        name: 'Multi Symbol',
        type: 'price_threshold',
        isActive: true,
        entryConditions: {
          type: 'price_threshold',
          symbols: ['AAPL', 'GOOG'],
          assetClass: 'us_equity',
          barTimeframe: '1Day',
          barLimit: 10,
          params: { direction: 'above', threshold: 100, qty: 5, action: 'buy' },
        },
      },
    ]);
    mockGetBars.mockResolvedValue([
      { Timestamp: '2025-01-15T00:00:00Z', OpenPrice: 149, HighPrice: 152, LowPrice: 148, ClosePrice: 150, Volume: 5000, TradeCount: 200, VWAP: 150.5 },
    ]);
    mockSubmitOrder.mockResolvedValue({ id: 'alpaca-order-x', symbol: 'TEST', side: 'buy', qty: '5', type: 'market', status: 'accepted' });
    mockIntentCreate.mockResolvedValue({ id: 'intent-x' });
    mockOrderCreate.mockResolvedValue({ id: 'order-x' });

    const result = await runEngine();

    expect(result.strategies).toHaveLength(2);
    expect(mockGetBars).toHaveBeenCalledTimes(2);
  });
});
