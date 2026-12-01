import "server-only";

import mysql, { type Pool, type PoolConnection, type ResultSetHeader, type RowDataPacket } from "mysql2/promise";
import { serverEnv } from "@/lib/server-env";

/**
 * MySQL access for the local build (replaces the Supabase clients).
 *
 * There is no Row Level Security in MySQL, so every query that touches user
 * data MUST filter by the signed-in user's id. Always pass values as `?`
 * placeholders; never interpolate them into the SQL string.
 */

type Field = { type: string; length: number; string: () => string | null };

/**
 * Keeps row values shaped like the old Supabase responses so the UI code works
 * unchanged: DATETIME -> ISO-8601 UTC string, TINYINT(1) -> boolean,
 * DATE -> "YYYY-MM-DD" (via dateStrings), DECIMAL -> number (via decimalNumbers).
 */
export function castField(field: Field, next: () => unknown) {
  if (field.type === "DATETIME" || field.type === "TIMESTAMP") {
    const value = field.string();
    return value === null ? null : new Date(`${value.replace(" ", "T")}Z`).toISOString();
  }
  if (field.type === "TINY" && field.length === 1) {
    const value = field.string();
    return value === null ? null : value === "1";
  }
  return next();
}

const globalForDb = globalThis as unknown as { mhungryPool?: Pool };

function createPool() {
  if (!serverEnv.DATABASE_URL) throw new Error("DATABASE_URL is not configured");
  return mysql.createPool({
    uri: serverEnv.DATABASE_URL,
    connectionLimit: 10,
    timezone: "Z",
    dateStrings: ["DATE"],
    decimalNumbers: true,
    supportBigNumbers: true,
    charset: "utf8mb4_0900_ai_ci",
    typeCast: castField as never,
  });
}

/** One pool per server process (survives Next.js dev hot reloads). */
export function pool() {
  globalForDb.mhungryPool ??= createPool();
  return globalForDb.mhungryPool;
}

type Executor = Pick<Pool, "query"> | Pick<PoolConnection, "query">;
export type Db = { query: Executor["query"] };

export async function query<T = Record<string, unknown>>(sql: string, params: unknown[] = [], db: Db = pool()) {
  const [rows] = await db.query<RowDataPacket[]>(sql, params);
  return rows as unknown as T[];
}

export async function queryOne<T = Record<string, unknown>>(sql: string, params: unknown[] = [], db: Db = pool()) {
  const rows = await query<T>(sql, params, db);
  return rows[0] ?? null;
}

/** INSERT / UPDATE / DELETE. Returns affectedRows. */
export async function execute(sql: string, params: unknown[] = [], db: Db = pool()) {
  const [result] = await db.query<ResultSetHeader>(sql, params);
  return result.affectedRows;
}

/** Runs `work` in a transaction; rolls back if it throws. */
export async function transaction<T>(work: (connection: PoolConnection) => Promise<T>) {
  const connection = await pool().getConnection();
  try {
    await connection.beginTransaction();
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback().catch(() => undefined);
    throw error;
  } finally {
    connection.release();
  }
}

/** Serialises a value for a JSON column. */
export function json(value: unknown) {
  return JSON.stringify(value ?? null);
}

export function newId() {
  return crypto.randomUUID();
}
