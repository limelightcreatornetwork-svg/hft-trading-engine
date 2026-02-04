/**
 * Engine Runner — Orchestrator
 *
 * Called by POST /api/engine/run (external cron).
 * 1. Always runs fill sync to reconcile pending orders.
 * 2. Loads active strategies whose type matches an engine evaluator.
 * 3. For each strategy+symbol: fetches bars, evaluates signals, executes trades.
 */

import { prisma } from '../db';
import { getBars, isMarketOpen, submitOrder, getPositions } from '../alpaca';
import { createLogger, serializeError } from '../logger';
import { syncFills, type FillSyncResult } from './fill-sync';
import { getEvaluator } from './evaluators';
import type { StrategyConfig, MarketSnapshot, Signal } from './types';
import { CircuitOpenError } from '../circuit-breaker';

const log = createLogger('engine:runner');

/** Maps Alpaca bar field names to MarketSnapshot bar shape */
function toSnapshotBars(alpacaBars: { Timestamp: string; OpenPrice: number; HighPrice: number; LowPrice: number; ClosePrice: number; Volume: number }[]) {
  return alpacaBars.map(b => ({
    timestamp: b.Timestamp,
    open: b.OpenPrice,
    high: b.HighPrice,
    low: b.LowPrice,
    close: b.ClosePrice,
    volume: b.Volume,
  }));
}

export interface StrategyRunResult {
  strategyId: string;
  strategyName: string;
  symbol: string;
  signals: Signal[];
  executed: boolean;
  orderId?: string;
  error?: string;
}

export interface EngineRunResult {
  fillSync: FillSyncResult;
  strategies: StrategyRunResult[];
  skippedReasons: string[];
  durationMs: number;
}

/**
 * Parse and validate the JSON config stored in Strategy.entryConditions.
 * Returns null with a reason string if invalid.
 */
function parseConfig(raw: unknown): { config: StrategyConfig; error: null } | { config: null; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { config: null, error: 'entryConditions is empty or not an object' };
  }

  const obj = raw as Record<string, unknown>;

  if (typeof obj.type !== 'string') {
    return { config: null, error: 'config missing "type" field' };
  }

  const evaluator = getEvaluator(obj.type);
  if (!evaluator) {
    return { config: null, error: `unknown evaluator type: ${obj.type}` };
  }

  if (!Array.isArray(obj.symbols) || obj.symbols.length === 0) {
    return { config: null, error: 'config missing "symbols" array' };
  }

  const params = (obj.params && typeof obj.params === 'object') ? obj.params as Record<string, unknown> : {};
  const validationError = evaluator.validateConfig(params);
  if (validationError) {
    return { config: null, error: `invalid params: ${validationError}` };
  }

  return {
    config: {
      type: obj.type as StrategyConfig['type'],
      symbols: obj.symbols as string[],
      assetClass: (obj.assetClass as StrategyConfig['assetClass']) || 'us_equity',
      barTimeframe: (obj.barTimeframe as string) || '1Day',
      barLimit: typeof obj.barLimit === 'number' ? obj.barLimit : 50,
      orderType: (obj.orderType as 'market' | 'limit') || 'market',
      timeInForce: (obj.timeInForce as 'day' | 'gtc') || 'day',
      params,
    },
    error: null,
  };
}

/** Map barTimeframe config string to Alpaca SDK timeframe value */
function toAlpacaTimeframe(tf: string): '1Min' | '5Min' | '15Min' | 'day' | '1D' {
  const map: Record<string, '1Min' | '5Min' | '15Min' | 'day' | '1D'> = {
    '1Min': '1Min',
    '5Min': '5Min',
    '15Min': '15Min',
    '1Hour': '1D',  // fallback
    '1Day': '1D',
    '1D': '1D',
    day: 'day',
  };
  return map[tf] || '1D';
}

/**
 * Run the full engine cycle.
 */
export async function runEngine(): Promise<EngineRunResult> {
  const start = Date.now();
  const skippedReasons: string[] = [];
  const strategyResults: StrategyRunResult[] = [];

  // Step 1: Always sync fills
  let fillResult: FillSyncResult;
  try {
    fillResult = await syncFills();
  } catch (error) {
    log.error('Fill sync failed', serializeError(error));
    fillResult = { checked: 0, filled: 0, canceled: 0, errors: [String(error)] };
  }

  // Step 2: Determine market status
  let marketOpen = false;
  try {
    marketOpen = await isMarketOpen();
  } catch {
    // If we can't check, assume closed for safety
  }

  // Step 3: Load active strategies with engine evaluator types
  const evaluatorTypes = ['rsi', 'ma_crossover', 'macd', 'price_threshold'];
  const strategies = await prisma.strategy.findMany({
    where: {
      isActive: true,
      type: { in: evaluatorTypes },
    },
  });

  if (strategies.length === 0) {
    log.info('No active engine strategies found');
  }

  // Get current positions to check for duplicates
  let currentPositionSymbols: Set<string>;
  try {
    const positions = await getPositions();
    currentPositionSymbols = new Set(positions.map(p => p.symbol.toUpperCase()));
  } catch {
    currentPositionSymbols = new Set();
  }

  // Also check for pending orders to avoid duplicate submissions
  let pendingOrderSymbols: Set<string>;
  try {
    const pendingOrders = await prisma.order.findMany({
      where: { status: { in: ['PENDING', 'SUBMITTED'] } },
      select: { symbol: true },
    });
    pendingOrderSymbols = new Set(pendingOrders.map(o => o.symbol.toUpperCase()));
  } catch {
    pendingOrderSymbols = new Set();
  }

  // Step 4: Evaluate each strategy
  for (const strategy of strategies) {
    const parsed = parseConfig(strategy.entryConditions);
    if (parsed.config === null) {
      skippedReasons.push(`Strategy "${strategy.name}": ${parsed.error}`);
      continue;
    }
    const config = parsed.config;

    // Skip equity strategies when market is closed
    if (config.assetClass === 'us_equity' && !marketOpen) {
      skippedReasons.push(`Strategy "${strategy.name}": market closed (us_equity)`);
      continue;
    }

    const evaluator = getEvaluator(config.type);
    if (!evaluator) continue;

    for (const symbol of config.symbols) {
      const upperSymbol = symbol.toUpperCase();

      try {
        // Fetch bars from Alpaca
        const timeframe = toAlpacaTimeframe(config.barTimeframe);
        const bars = await getBars(upperSymbol, { timeframe, limit: config.barLimit });

        if (bars.length === 0) {
          strategyResults.push({
            strategyId: strategy.id,
            strategyName: strategy.name,
            symbol: upperSymbol,
            signals: [],
            executed: false,
            error: 'No bar data returned',
          });
          continue;
        }

        const snapshot: MarketSnapshot = {
          symbol: upperSymbol,
          bars: toSnapshotBars(bars),
          currentPrice: bars[bars.length - 1].ClosePrice,
        };

        const signals = evaluator.evaluate(snapshot, config.params);

        const result: StrategyRunResult = {
          strategyId: strategy.id,
          strategyName: strategy.name,
          symbol: upperSymbol,
          signals,
          executed: false,
        };

        // Execute first actionable signal
        if (signals.length > 0) {
          const signal = signals[0];

          // Skip sell if no position
          if (signal.action === 'sell' && !currentPositionSymbols.has(upperSymbol)) {
            result.error = 'Sell signal skipped: no position';
            strategyResults.push(result);
            continue;
          }

          // Skip if there's already a pending order for this symbol
          if (pendingOrderSymbols.has(upperSymbol)) {
            result.error = 'Skipped: pending order exists for symbol';
            strategyResults.push(result);
            continue;
          }

          const order = await submitOrder({
            symbol: upperSymbol,
            qty: signal.qty,
            side: signal.action as 'buy' | 'sell',
            type: config.orderType || 'market',
            time_in_force: config.timeInForce || 'day',
          });

          // Record intent + order
          const intent = await prisma.intent.create({
            data: {
              symbol: upperSymbol,
              side: signal.action.toUpperCase(),
              quantity: signal.qty,
              orderType: (config.orderType || 'market').toUpperCase(),
              strategy: `engine:${config.type}`,
              status: 'EXECUTED',
            },
          });

          await prisma.order.create({
            data: {
              intentId: intent.id,
              brokerOrderId: order.id,
              symbol: upperSymbol,
              side: signal.action.toUpperCase(),
              quantity: signal.qty,
              orderType: (config.orderType || 'market').toUpperCase(),
              status: 'SUBMITTED',
              estimatedCost: signal.qty * snapshot.currentPrice,
            },
          });

          result.executed = true;
          result.orderId = order.id;
          pendingOrderSymbols.add(upperSymbol);
        }

        strategyResults.push(result);
      } catch (error) {
        if (error instanceof CircuitOpenError) {
          skippedReasons.push(`Strategy "${strategy.name}" / ${upperSymbol}: circuit breaker open`);
          break; // Break out of symbol loop for this strategy
        }
        log.error('Strategy evaluation error', { strategyId: strategy.id, symbol, ...serializeError(error) });
        strategyResults.push({
          strategyId: strategy.id,
          strategyName: strategy.name,
          symbol: upperSymbol,
          signals: [],
          executed: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  const durationMs = Date.now() - start;
  log.info('Engine run complete', {
    durationMs,
    strategiesEvaluated: strategyResults.length,
    executed: strategyResults.filter(r => r.executed).length,
    fillsChecked: fillResult.checked,
  });

  return {
    fillSync: fillResult,
    strategies: strategyResults,
    skippedReasons,
    durationMs,
  };
}
