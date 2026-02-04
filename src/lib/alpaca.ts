import Alpaca from '@alpacahq/alpaca-trade-api';
import { alpacaConfig } from './env';
import { alpacaTradingCircuit, alpacaMarketDataCircuit } from './circuit-breaker';

// Initialize Alpaca client with validated environment variables
const alpaca = new Alpaca({
  keyId: alpacaConfig.apiKey,
  secretKey: alpacaConfig.apiSecret,
  paper: alpacaConfig.isPaper,
  baseUrl: alpacaConfig.baseUrl,
});

export interface AlpacaAccount {
  id: string;
  status: string;
  currency: string;
  buying_power: string;
  cash: string;
  portfolio_value: string;
  equity: string;
  last_equity: string;
  long_market_value: string;
  short_market_value: string;
  initial_margin: string;
  maintenance_margin: string;
  daytrade_count: number;
  pattern_day_trader: boolean;
}

export interface AlpacaPosition {
  asset_id: string;
  symbol: string;
  exchange: string;
  asset_class: string;
  qty: string;
  avg_entry_price: string;
  side: string;
  market_value: string;
  cost_basis: string;
  unrealized_pl: string;
  unrealized_plpc: string;
  unrealized_intraday_pl: string;
  unrealized_intraday_plpc: string;
  current_price: string;
  lastday_price: string;
  change_today: string;
}

export interface AlpacaOrder {
  id: string;
  client_order_id: string;
  created_at: string;
  updated_at: string;
  submitted_at: string;
  filled_at: string | null;
  expired_at: string | null;
  canceled_at: string | null;
  failed_at: string | null;
  asset_id: string;
  symbol: string;
  asset_class: string;
  qty: string;
  filled_qty: string;
  type: string;
  side: string;
  time_in_force: string;
  limit_price: string | null;
  stop_price: string | null;
  filled_avg_price: string | null;
  status: string;
  extended_hours: boolean;
  legs: null;
  trail_price: null;
  trail_percent: null;
}

export interface AlpacaAccountActivity {
  id: string;
  activity_type: string;
  transaction_time: string;
  type: string;
  price: string;
  qty: string;
  side: string;
  symbol: string;
  net_amount?: string;
  order_id?: string;
}

export interface AlpacaPortfolioHistory {
  timestamp: number[];
  equity: number[];
  profit_loss: number[];
  profit_loss_pct: number[];
  timeframe: string;
  base_value?: number;
}

export interface OrderRequest {
  symbol: string;
  qty: number;
  side: 'buy' | 'sell';
  type: 'market' | 'limit' | 'stop' | 'stop_limit';
  time_in_force: 'day' | 'gtc' | 'opg' | 'cls' | 'ioc' | 'fok';
  limit_price?: number;
  stop_price?: number;
  extended_hours?: boolean;
  client_order_id?: string;
}

export interface AlpacaBar {
  Timestamp: string;
  OpenPrice: number;
  HighPrice: number;
  LowPrice: number;
  ClosePrice: number;
  Volume: number;
  TradeCount: number;
  VWAP: number;
}

export interface GetBarsParams {
  timeframe?: 'minute' | '1Min' | '5Min' | '15Min' | 'day' | '1D';
  limit?: number;
  start?: string;
  end?: string;
  after?: string;
  until?: string;
  feed?: 'iex' | 'sip' | 'otc';
}

function toNumber(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string') {
    const parsed = parseFloat(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function toDateIso(value: unknown): string {
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : new Date().toISOString();
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    const millis = value > 1_000_000_000_000 ? value : value * 1000;
    return new Date(millis).toISOString();
  }
  return new Date().toISOString();
}

function normalizeQuote(rawQuote: unknown): { bid: number; ask: number; last: number } {
  const quote = (rawQuote && typeof rawQuote === 'object'
    ? (rawQuote as Record<string, unknown>)
    : {}) as Record<string, unknown>;

  const maybeLast = quote.last && typeof quote.last === 'object'
    ? quote.last as Record<string, unknown>
    : null;

  const bid = toNumber(
    quote.BidPrice ??
      quote.bidPrice ??
      quote.bidprice ??
      maybeLast?.BidPrice ??
      maybeLast?.bidPrice ??
      maybeLast?.bidprice
  );
  const ask = toNumber(
    quote.AskPrice ??
      quote.askPrice ??
      quote.askprice ??
      maybeLast?.AskPrice ??
      maybeLast?.askPrice ??
      maybeLast?.askprice
  );
  const last = toNumber(
    quote.LastPrice ??
      quote.lastPrice ??
      quote.lastprice ??
      maybeLast?.LastPrice ??
      maybeLast?.lastPrice ??
      maybeLast?.lastprice
  );

  // Fallback to midpoint if last isn't provided.
  const midpoint = bid > 0 && ask > 0 ? (bid + ask) / 2 : ask || bid || 0;
  return { bid, ask, last: last || midpoint };
}

function normalizeBars(rawBars: unknown, symbol: string): AlpacaBar[] {
  if (!rawBars || typeof rawBars !== 'object') return [];
  const response = rawBars as Record<string, unknown>;
  const symbolBars = response[symbol];
  if (!Array.isArray(symbolBars)) return [];

  return symbolBars.map((bar) => {
    const row = (bar && typeof bar === 'object' ? bar : {}) as Record<string, unknown>;
    return {
      Timestamp: toDateIso(row.Timestamp ?? row.timestamp ?? row.startEpochTime ?? row.t),
      OpenPrice: toNumber(row.OpenPrice ?? row.openPrice ?? row.o),
      HighPrice: toNumber(row.HighPrice ?? row.highPrice ?? row.h),
      LowPrice: toNumber(row.LowPrice ?? row.lowPrice ?? row.l),
      ClosePrice: toNumber(row.ClosePrice ?? row.closePrice ?? row.c),
      Volume: toNumber(row.Volume ?? row.volume ?? row.v),
      TradeCount: toNumber(row.TradeCount ?? row.tradeCount ?? row.n),
      VWAP: toNumber(row.VWAP ?? row.vwap ?? row.vw),
    };
  });
}

/**
 * Get account information
 */
export async function getAccount(): Promise<AlpacaAccount> {
  return alpacaMarketDataCircuit.execute(async () => {
    const account = await alpaca.getAccount();
    return account as AlpacaAccount;
  });
}

/**
 * Get all positions
 */
export async function getPositions(): Promise<AlpacaPosition[]> {
  return alpacaMarketDataCircuit.execute(async () => {
    const positions = await alpaca.getPositions();
    return positions as AlpacaPosition[];
  });
}

/**
 * Get all open orders
 */
export async function getOrders(status: 'open' | 'closed' | 'all' = 'open'): Promise<AlpacaOrder[]> {
  return alpacaTradingCircuit.execute(async () => {
    const orders = await alpaca.getOrders({
      status,
      limit: 100,
      until: undefined,
      after: undefined,
      direction: undefined,
      nested: undefined,
      symbols: undefined,
    } as Parameters<typeof alpaca.getOrders>[0]);
    return orders as AlpacaOrder[];
  });
}

/**
 * Submit a new order
 */
export async function submitOrder(order: OrderRequest): Promise<AlpacaOrder> {
  return alpacaTradingCircuit.execute(async () => {
    const submittedOrder = await alpaca.createOrder({
      symbol: order.symbol,
      qty: order.qty,
      side: order.side,
      type: order.type,
      time_in_force: order.time_in_force,
      limit_price: order.limit_price,
      stop_price: order.stop_price,
      extended_hours: order.extended_hours,
      client_order_id: order.client_order_id,
    });
    return submittedOrder as AlpacaOrder;
  });
}

/**
 * Get a single order by its Alpaca order ID
 */
export async function getOrder(orderId: string): Promise<AlpacaOrder> {
  return alpacaTradingCircuit.execute(async () => {
    const order = await alpaca.getOrder(orderId);
    return order as AlpacaOrder;
  });
}

/**
 * Cancel an order by ID
 */
export async function cancelOrder(orderId: string): Promise<boolean> {
  return alpacaTradingCircuit.execute(async () => {
    await alpaca.cancelOrder(orderId);
    return true;
  });
}

/**
 * Cancel all open orders
 */
export async function cancelAllOrders(): Promise<{ cancelled: number }> {
  return alpacaTradingCircuit.execute(async () => {
    const orders = await alpaca.cancelAllOrders();
    return { cancelled: Array.isArray(orders) ? orders.length : 0 };
  });
}

/**
 * Get latest quote for a symbol
 */
export async function getLatestQuote(symbol: string): Promise<{ bid: number; ask: number; last: number }> {
  return alpacaMarketDataCircuit.execute(async () => {
    // SDK compatibility:
    // - Newer clients use getLatestQuote
    // - Legacy @alpacahq/alpaca-trade-api (1.x) exposes lastQuote/getLastQuote
    const client = alpaca as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
    const quote =
      typeof client.getLatestQuote === 'function'
        ? await client.getLatestQuote(symbol)
        : typeof client.lastQuote === 'function'
          ? await client.lastQuote(symbol)
          : typeof client.getLastQuote === 'function'
            ? await client.getLastQuote(symbol)
            : null;

    return normalizeQuote(quote);
  });
}

/**
 * Get historical bars and normalize to a stable shape.
 */
export async function getBars(symbol: string, params: GetBarsParams = {}): Promise<AlpacaBar[]> {
  return alpacaMarketDataCircuit.execute(async () => {
    const client = alpaca as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
    const timeframe = params.timeframe ?? '5Min';
    const limit = params.limit ?? 100;

    if (typeof client.getBarsV2 === 'function') {
      const bars = await client.getBarsV2(symbol, {
        timeframe,
        limit,
        feed: params.feed,
      });

      const normalized: AlpacaBar[] = [];
      // getBarsV2 returns an async iterator.
      for await (const bar of bars as AsyncIterable<Record<string, unknown>>) {
        normalized.push({
          Timestamp: toDateIso(bar.Timestamp ?? bar.timestamp ?? bar.startEpochTime ?? bar.t),
          OpenPrice: toNumber(bar.OpenPrice ?? bar.openPrice ?? bar.o),
          HighPrice: toNumber(bar.HighPrice ?? bar.highPrice ?? bar.h),
          LowPrice: toNumber(bar.LowPrice ?? bar.lowPrice ?? bar.l),
          ClosePrice: toNumber(bar.ClosePrice ?? bar.closePrice ?? bar.c),
          Volume: toNumber(bar.Volume ?? bar.volume ?? bar.v),
          TradeCount: toNumber(bar.TradeCount ?? bar.tradeCount ?? bar.n),
          VWAP: toNumber(bar.VWAP ?? bar.vwap ?? bar.vw),
        });
      }
      return normalized;
    }

    if (typeof client.getBars !== 'function') {
      return [];
    }

    const legacyBars = await client.getBars(timeframe, symbol, {
      limit,
      start: params.start,
      end: params.end,
      after: params.after,
      until: params.until,
    });
    return normalizeBars(legacyBars, symbol);
  });
}

/**
 * Get portfolio history
 */
export async function getPortfolioHistory(params: {
  period?: '1M' | '3M' | '6M' | '1A' | 'all' | 'intraday';
  timeframe?: '1Min' | '5Min' | '15Min' | '1H' | '1D';
  date_start?: Date;
  date_end?: Date;
  extended_hours?: boolean;
} = {}): Promise<AlpacaPortfolioHistory> {
  return alpacaMarketDataCircuit.execute(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Alpaca SDK method not in type definitions
    const history = await (alpaca as any).getPortfolioHistory(params);
    return history as AlpacaPortfolioHistory;
  });
}

/**
 * Get account activities (fills, etc.)
 */
export async function getAccountActivities(params: {
  activityTypes?: string | string[];
  until?: Date;
  after?: Date;
  direction?: 'asc' | 'desc';
  date?: Date;
  pageSize?: number;
  pageToken?: string;
} = {}): Promise<AlpacaAccountActivity[]> {
  return alpacaMarketDataCircuit.execute(async () => {
    const safePageSize = typeof params.pageSize === 'number'
      ? Math.max(1, Math.min(100, Math.floor(params.pageSize)))
      : undefined;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Alpaca SDK method not in type definitions
    const activities = await (alpaca as any).getAccountActivities({
      ...params,
      pageSize: safePageSize,
    });
    return activities as AlpacaAccountActivity[];
  });
}

/**
 * Check if market is open
 */
export async function isMarketOpen(): Promise<boolean> {
  try {
    return await alpacaMarketDataCircuit.execute(async () => {
      const clock = await alpaca.getClock();
      return clock.is_open;
    });
  } catch {
    return false;
  }
}

export default alpaca;
