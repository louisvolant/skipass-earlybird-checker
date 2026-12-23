// src/server/db/d1.ts
// Cloudflare D1 database client abstraction with AsyncLocalStorage request scoping
// and an in-memory SQLite fallback for Node.js unit tests.

import fs from 'node:fs';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createRequire } from 'node:module';

export interface D1Result<T = unknown> {
  results: T[];
  success: boolean;
  meta: Record<string, unknown>;
}

export interface D1Response {
  success: boolean;
  meta: Record<string, unknown>;
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = unknown>(colName?: string): Promise<T | null>;
  all<T = unknown>(): Promise<D1Result<T>>;
  run(): Promise<D1Response>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
  exec(query: string): Promise<{ count: number; duration: number }>;
}

const requestDbStorage = new AsyncLocalStorage<D1Database>();
let inMemoryDb: D1Database | null = null;
let customMockDb: D1Database | null = null;

export function setMockD1Database(mock: D1Database | null): void {
  customMockDb = mock;
}

/**
 * Scope an async operation to a specific D1Database binding (typically `env.DB`
 * from a Cloudflare Worker fetch or scheduled event).
 */
export function runWithDatabase<T>(db: D1Database | undefined, fn: () => Promise<T>): Promise<T> {
  if (!db) {
    return fn();
  }
  return requestDbStorage.run(db, fn);
}

export function createInMemoryD1Database(): D1Database {
  // Initialize lazily so module evaluation never invokes createRequire(import.meta.url)
  // in Cloudflare Workers (workerd), where import.meta.url is undefined.
  const req = createRequire(import.meta.url);
  const { DatabaseSync } = req('node:sqlite');
  const sqlite = new DatabaseSync(':memory:');

  // Load and apply numbered SQL migrations in deterministic order (0001_*, 0002_*, ...)
  try {
    const migrationsDir = path.resolve(process.cwd(), 'migrations');
    if (fs.existsSync(migrationsDir)) {
      const migrationFiles = fs
        .readdirSync(migrationsDir)
        .filter((file) => /^\d{4}_.*\.sql$/.test(file))
        .sort();
      for (const file of migrationFiles) {
        sqlite.exec(fs.readFileSync(path.join(migrationsDir, file), 'utf8'));
      }
    }
  } catch {
    // Ignore migration loading errors in non-filesystem environments
  }

  function wrapStatement(query: string, boundValues: unknown[] = []): D1PreparedStatement {
    return {
      bind(...values: unknown[]): D1PreparedStatement {
        return wrapStatement(query, values);
      },
      async first<T = unknown>(colName?: string): Promise<T | null> {
        const stmt = sqlite.prepare(query);
        const row = stmt.get(...boundValues) as Record<string, unknown> | undefined;
        if (!row) return null;
        if (colName) return (row[colName] as T) ?? null;
        return row as T;
      },
      async all<T = unknown>(): Promise<D1Result<T>> {
        const stmt = sqlite.prepare(query);
        const rows = stmt.all(...boundValues) as T[];
        return {
          results: rows,
          success: true,
          meta: {},
        };
      },
      async run(): Promise<D1Response> {
        const stmt = sqlite.prepare(query);
        stmt.run(...boundValues);
        return {
          success: true,
          meta: {},
        };
      },
    };
  }

  return {
    prepare(query: string): D1PreparedStatement {
      return wrapStatement(query);
    },
    async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
      const results: D1Result<T>[] = [];
      for (const stmt of statements) {
        results.push(await stmt.all<T>());
      }
      return results;
    },
    async exec(query: string): Promise<{ count: number; duration: number }> {
      sqlite.exec(query);
      return { count: 1, duration: 0 };
    },
  };
}

export function resetInMemoryD1Database(): D1Database {
  inMemoryDb = createInMemoryD1Database();
  return inMemoryDb;
}

export function getDatabase(): D1Database {
  if (customMockDb) {
    return customMockDb;
  }

  const scopedDb = requestDbStorage.getStore();
  if (scopedDb) {
    return scopedDb;
  }

  // Fallback to in-memory SQLite database for Node test runner / local unit tests
  if (!inMemoryDb) {
    inMemoryDb = createInMemoryD1Database();
  }
  return inMemoryDb;
}
