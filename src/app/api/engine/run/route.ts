/**
 * Strategy Engine Run API
 *
 * POST /api/engine/run — Trigger engine cycle (fill sync + strategy evaluation).
 * Designed to be called by an external cron job.
 */

import { apiHandler, apiSuccess } from '@/lib/api-helpers';
import { runEngine } from '@/lib/engine/runner';

export const dynamic = 'force-dynamic';

export const POST = apiHandler(async () => {
  const result = await runEngine();
  return apiSuccess(result);
});
