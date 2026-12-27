import { config } from './config.ts';

export type Query = <T = any>(sql: string, params?: unknown[]) => Promise<T[]>;
export interface Db {
  query: Query;
  tx<T>(fn: (query: Query) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, email TEXT UNIQUE, password_hash TEXT, name TEXT NOT NULL,
  address TEXT NOT NULL, city TEXT NOT NULL, lat DOUBLE PRECISION, lng DOUBLE PRECISION,
  diet TEXT NOT NULL, allergens TEXT NOT NULL, budget INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS tokens (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS restaurants (id TEXT PRIMARY KEY, city TEXT NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS dishes (
  id TEXT PRIMARY KEY, restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS carts (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, restaurant_id TEXT NOT NULL,
  items TEXT NOT NULL, constraints TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS confirmations (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cart_hash TEXT NOT NULL, total INTEGER NOT NULL, expires_at BIGINT NOT NULL, used_at BIGINT);
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id TEXT NOT NULL, restaurant_name TEXT NOT NULL, items TEXT NOT NULL,
  total INTEGER NOT NULL, address TEXT NOT NULL, eta_minutes INTEGER NOT NULL,
  status TEXT NOT NULL, placed_at BIGINT NOT NULL);
CREATE INDEX IF NOT EXISTS orders_user ON orders(user_id, placed_at DESC);
CREATE TABLE IF NOT EXISTS chats (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, state TEXT NOT NULL);
`;

export async function openDb(): Promise<Db> {
  if (config.databaseUrl) {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({ connectionString: config.databaseUrl });
    pool.on('error', (e) => console.error('postgres pool error', e.message));
    await pool.query(SCHEMA);
    return {
      query: async (sql, params) => (await pool.query(sql, params)).rows,
      async tx(fn) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const result = await fn(async (sql, params) => (await client.query(sql, params)).rows);
          await client.query('COMMIT');
          return result;
        } catch (e) {
          await client.query('ROLLBACK');
          throw e;
        } finally {
          client.release();
        }
      },
      close: () => pool.end(),
    };
  }
  const { PGlite } = await import('@electric-sql/pglite');
  const lite = new PGlite(config.pgliteDir);
  await lite.exec(SCHEMA);
  return {
    query: async (sql, params) => (await lite.query(sql, params as any[])).rows as any[],
    tx: (fn) => lite.transaction((t) => fn(async (sql, params) => (await t.query(sql, params as any[])).rows as any[])) as any,
    close: () => lite.close(),
  };
}
