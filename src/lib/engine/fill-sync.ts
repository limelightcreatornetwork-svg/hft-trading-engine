/**
 * Fill Sync
 *
 * Polls Alpaca for the status of pending orders and updates the local DB.
 * - Filled orders: record fill price and mark FILLED
 * - Canceled/expired orders: mark appropriately
 * - Partially filled: update filledQty
 */

import { prisma } from '../db';
import { getOrder } from '../alpaca';
import { createLogger, serializeError } from '../logger';

const log = createLogger('engine:fill-sync');

export interface FillSyncResult {
  checked: number;
  filled: number;
  canceled: number;
  errors: string[];
}

/**
 * Sync pending orders with Alpaca broker status.
 * Queries all local orders that have a brokerOrderId and are still in
 * PENDING or SUBMITTED status, then polls Alpaca for their current state.
 */
export async function syncFills(): Promise<FillSyncResult> {
  const result: FillSyncResult = { checked: 0, filled: 0, canceled: 0, errors: [] };

  const pendingOrders = await prisma.order.findMany({
    where: {
      brokerOrderId: { not: null },
      status: { in: ['PENDING', 'SUBMITTED', 'PARTIALLY_FILLED'] },
    },
  });

  result.checked = pendingOrders.length;

  for (const order of pendingOrders) {
    if (!order.brokerOrderId) continue;

    try {
      const alpacaOrder = await getOrder(order.brokerOrderId);
      const alpacaStatus = alpacaOrder.status.toLowerCase();

      if (alpacaStatus === 'filled') {
        const filledQty = parseInt(alpacaOrder.filled_qty, 10) || order.quantity;
        const avgPrice = alpacaOrder.filled_avg_price ? parseFloat(alpacaOrder.filled_avg_price) : null;

        await prisma.order.update({
          where: { id: order.id },
          data: {
            status: 'FILLED',
            filledQty,
            avgFillPrice: avgPrice,
          },
        });

        // Record fill record
        if (avgPrice !== null) {
          await prisma.fill.create({
            data: {
              orderId: order.id,
              quantity: filledQty,
              price: avgPrice,
              timestamp: alpacaOrder.filled_at ? new Date(alpacaOrder.filled_at) : new Date(),
            },
          });
        }

        result.filled++;
        log.info('Order filled', { orderId: order.id, symbol: order.symbol, filledQty, avgPrice });
      } else if (alpacaStatus === 'canceled' || alpacaStatus === 'expired') {
        await prisma.order.update({
          where: { id: order.id },
          data: { status: alpacaStatus.toUpperCase() },
        });
        result.canceled++;
        log.info('Order canceled/expired', { orderId: order.id, symbol: order.symbol, status: alpacaStatus });
      } else if (alpacaStatus === 'partially_filled') {
        const filledQty = parseInt(alpacaOrder.filled_qty, 10) || 0;
        const avgPrice = alpacaOrder.filled_avg_price ? parseFloat(alpacaOrder.filled_avg_price) : null;
        await prisma.order.update({
          where: { id: order.id },
          data: {
            status: 'PARTIALLY_FILLED',
            filledQty,
            avgFillPrice: avgPrice,
          },
        });
      }
      // Other statuses (new, accepted, pending_new) — no action needed
    } catch (error) {
      const msg = `Failed to sync order ${order.id}: ${error instanceof Error ? error.message : String(error)}`;
      result.errors.push(msg);
      log.error('Fill sync error', { orderId: order.id, ...serializeError(error) });
    }
  }

  log.info('Fill sync complete', { checked: result.checked, filled: result.filled, canceled: result.canceled, errorCount: result.errors.length });
  return result;
}
