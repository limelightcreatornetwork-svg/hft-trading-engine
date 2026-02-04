import { syncFills } from '@/lib/engine/fill-sync';

jest.mock('@/lib/db', () => ({
  prisma: {
    order: {
      findMany: jest.fn(),
      update: jest.fn(),
    },
    fill: {
      create: jest.fn(),
    },
  },
}));

jest.mock('@/lib/alpaca', () => ({
  getOrder: jest.fn(),
}));

import { prisma } from '@/lib/db';
import { getOrder } from '@/lib/alpaca';

const mockFindMany = prisma.order.findMany as jest.Mock;
const mockUpdate = prisma.order.update as jest.Mock;
const mockFillCreate = prisma.fill.create as jest.Mock;
const mockGetOrder = getOrder as jest.Mock;

describe('fill-sync', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns zeroes when no pending orders exist', async () => {
    mockFindMany.mockResolvedValue([]);

    const result = await syncFills();

    expect(result.checked).toBe(0);
    expect(result.filled).toBe(0);
    expect(result.canceled).toBe(0);
    expect(result.errors).toHaveLength(0);
  });

  it('marks filled orders and creates fill record', async () => {
    mockFindMany.mockResolvedValue([
      { id: 'ord-1', brokerOrderId: 'alpaca-1', symbol: 'AAPL', quantity: 10, status: 'SUBMITTED' },
    ]);
    mockGetOrder.mockResolvedValue({
      id: 'alpaca-1',
      status: 'filled',
      filled_qty: '10',
      filled_avg_price: '150.25',
      filled_at: '2025-01-15T10:00:00Z',
      symbol: 'AAPL',
    });
    mockUpdate.mockResolvedValue({});
    mockFillCreate.mockResolvedValue({});

    const result = await syncFills();

    expect(result.filled).toBe(1);
    expect(mockUpdate).toHaveBeenCalledWith({
      where: { id: 'ord-1' },
      data: { status: 'FILLED', filledQty: 10, avgFillPrice: 150.25 },
    });
    expect(mockFillCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orderId: 'ord-1',
        quantity: 10,
        price: 150.25,
      }),
    });
  });

  it('marks canceled orders', async () => {
    mockFindMany.mockResolvedValue([
      { id: 'ord-2', brokerOrderId: 'alpaca-2', symbol: 'TSLA', quantity: 5, status: 'SUBMITTED' },
    ]);
    mockGetOrder.mockResolvedValue({
      id: 'alpaca-2',
      status: 'canceled',
      filled_qty: '0',
      filled_avg_price: null,
      filled_at: null,
    });
    mockUpdate.mockResolvedValue({});

    const result = await syncFills();

    expect(result.canceled).toBe(1);
    expect(mockUpdate).toHaveBeenCalledWith({
      where: { id: 'ord-2' },
      data: { status: 'CANCELED' },
    });
  });

  it('marks expired orders', async () => {
    mockFindMany.mockResolvedValue([
      { id: 'ord-3', brokerOrderId: 'alpaca-3', symbol: 'GOOG', quantity: 2, status: 'PENDING' },
    ]);
    mockGetOrder.mockResolvedValue({
      id: 'alpaca-3',
      status: 'expired',
      filled_qty: '0',
      filled_avg_price: null,
      filled_at: null,
    });
    mockUpdate.mockResolvedValue({});

    const result = await syncFills();

    expect(result.canceled).toBe(1);
    expect(mockUpdate).toHaveBeenCalledWith({
      where: { id: 'ord-3' },
      data: { status: 'EXPIRED' },
    });
  });

  it('updates partially filled orders', async () => {
    mockFindMany.mockResolvedValue([
      { id: 'ord-4', brokerOrderId: 'alpaca-4', symbol: 'MSFT', quantity: 20, status: 'SUBMITTED' },
    ]);
    mockGetOrder.mockResolvedValue({
      id: 'alpaca-4',
      status: 'partially_filled',
      filled_qty: '12',
      filled_avg_price: '300.50',
      filled_at: null,
    });
    mockUpdate.mockResolvedValue({});

    const result = await syncFills();

    expect(result.filled).toBe(0);
    expect(result.canceled).toBe(0);
    expect(mockUpdate).toHaveBeenCalledWith({
      where: { id: 'ord-4' },
      data: { status: 'PARTIALLY_FILLED', filledQty: 12, avgFillPrice: 300.50 },
    });
  });

  it('records errors and continues processing', async () => {
    mockFindMany.mockResolvedValue([
      { id: 'ord-5', brokerOrderId: 'alpaca-5', symbol: 'BAD', quantity: 1, status: 'SUBMITTED' },
      { id: 'ord-6', brokerOrderId: 'alpaca-6', symbol: 'GOOD', quantity: 1, status: 'SUBMITTED' },
    ]);
    mockGetOrder
      .mockRejectedValueOnce(new Error('Network timeout'))
      .mockResolvedValueOnce({
        id: 'alpaca-6',
        status: 'filled',
        filled_qty: '1',
        filled_avg_price: '50.00',
        filled_at: '2025-01-15T10:00:00Z',
      });
    mockUpdate.mockResolvedValue({});
    mockFillCreate.mockResolvedValue({});

    const result = await syncFills();

    expect(result.checked).toBe(2);
    expect(result.filled).toBe(1);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain('Network timeout');
  });

  it('skips orders without brokerOrderId', async () => {
    mockFindMany.mockResolvedValue([
      { id: 'ord-7', brokerOrderId: null, symbol: 'SKIP', quantity: 1, status: 'PENDING' },
    ]);

    const result = await syncFills();

    expect(result.checked).toBe(1);
    expect(mockGetOrder).not.toHaveBeenCalled();
  });
});
