import { neonConfig } from '@neondatabase/serverless';
import { PrismaNeon } from '@prisma/adapter-neon';
import { PrismaClient } from '@prisma/client';
import { createLogger } from '@/lib/logger';

const log = createLogger('db');

// Configure WebSocket for Neon serverless in Node.js.
// Always prefer the `ws` package over the built-in global WebSocket here:
// Neon expects Node-style WebSocket behavior in server runtimes.
if (typeof process !== 'undefined' && !!process.versions?.node) {
  try {
    // Dynamic require needed for conditional WebSocket polyfill
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const ws = require('ws');
    neonConfig.webSocketConstructor = ws;
  } catch {
    // Ignore if ws is not available during build
  }
}

// PrismaClient singleton for Next.js
// Prevents creating multiple instances during development hot reloading

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

/**
 * Create a PrismaClient instance
 * Throws an error if DATABASE_URL is not set at runtime (except during build)
 */
function createPrismaClient(): PrismaClient {
  const databaseUrl = process.env.DATABASE_URL;

  // During Next.js build, DATABASE_URL may not be set
  // We detect this by checking for typical build-time indicators
  const isBuildTime = process.env.NEXT_PHASE === 'phase-production-build' ||
    process.argv.some(arg => arg.includes('next') && arg.includes('build'));

  if (!databaseUrl) {
    if (isBuildTime) {
      // Return a dummy client during build that will be replaced at runtime
      // This allows the build to complete without a database connection
      log.warn('DATABASE_URL not set during build - using placeholder client');
      // We still need to return something for type safety during build
      // This client will never be used at runtime since createPrismaClient is called again
      return new Proxy({} as PrismaClient, {
        get(_, prop) {
          if (prop === 'then') return undefined; // Prevent treating as Promise
          throw new Error(
            `DATABASE_URL is required. Cannot access prisma.${String(prop)} without a database connection.`
          );
        },
      });
    }

    throw new Error(
      'DATABASE_URL environment variable is required. ' +
      'Please set it to your Neon or Postgres connection string.'
    );
  }

  // Check if using Prisma Accelerate (prisma:// or prisma+postgres:// URLs)
  const isPrismaAccelerate = databaseUrl.startsWith('prisma://') ||
    databaseUrl.startsWith('prisma+postgres://');

  const forceNeonAdapter = process.env.PRISMA_USE_NEON_ADAPTER === 'true';
  const isNeonUrl = (() => {
    try {
      const hostname = new URL(databaseUrl).hostname.toLowerCase();
      return hostname.includes('neon.tech') || hostname.includes('neon.build');
    } catch {
      return false;
    }
  })();

  if (isPrismaAccelerate) {
    // For Prisma Accelerate, use standard PrismaClient configuration
    // The connection string is passed via datasource in schema.prisma
    // No need to pass accelerateUrl - it's handled via DATABASE_URL
    return new PrismaClient({
      log: process.env.NODE_ENV === 'development' ? ['error', 'warn'] : ['error'],
    });
  }

  if (forceNeonAdapter || isNeonUrl) {
    const adapter = new PrismaNeon({ connectionString: databaseUrl });
    return new PrismaClient({
      log: process.env.NODE_ENV === 'development' ? ['error', 'warn'] : ['error'],
      adapter,
    });
  }

  // For non-Neon postgres URLs use the default Prisma driver.
  return new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['error', 'warn'] : ['error'],
  });
}

// Create singleton instance
// The nullish coalescing handles the case where globalForPrisma.prisma is undefined
const prismaInstance = globalForPrisma.prisma ?? createPrismaClient();

// Store in global for development hot reloading
if (process.env.NODE_ENV !== 'production' && prismaInstance) {
  globalForPrisma.prisma = prismaInstance;
}

export const prisma = prismaInstance;
export default prisma;
