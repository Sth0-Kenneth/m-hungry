// Creates the database (if needed) and applies mysql/schema.sql.
// Usage:  pnpm db:init            (reads DATABASE_URL from .env.local)
// The schema uses CREATE TABLE IF NOT EXISTS, so re-running is safe.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import mysql from "mysql2/promise";

try {
  process.loadEnvFile(resolve(process.cwd(), ".env.local"));
} catch {
  // Fine if DATABASE_URL is already in the environment.
}

const url = process.env.DATABASE_URL;
if (!url?.startsWith("mysql://")) {
  console.error("Set DATABASE_URL in .env.local, e.g. mysql://mhungry:password@127.0.0.1:3306/mhungry");
  process.exit(1);
}

const parsed = new URL(url);
const database = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
if (!/^[A-Za-z0-9_]+$/.test(database)) {
  console.error(`Invalid database name in DATABASE_URL: "${database}"`);
  process.exit(1);
}

const connection = await mysql.createConnection({
  host: parsed.hostname,
  port: Number(parsed.port || 3306),
  user: decodeURIComponent(parsed.username),
  password: decodeURIComponent(parsed.password),
  multipleStatements: true,
});

try {
  await connection.query(`CREATE DATABASE IF NOT EXISTS \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
  await connection.query(`USE \`${database}\``);
  await connection.query(readFileSync(resolve(process.cwd(), "mysql/schema.sql"), "utf8"));
  const [tables] = await connection.query("SHOW TABLES");
  console.log(`Schema applied to "${database}" on ${parsed.hostname}:${parsed.port || 3306} (${tables.length} tables).`);
} catch (error) {
  console.error(`Schema setup failed: ${error.code ?? ""} ${error.message}`);
  if (error.code === "ER_DBACCESS_DENIED_ERROR" || error.code === "ER_ACCESS_DENIED_ERROR") {
    console.error("Create the database and user first (see docs/LOCAL_MYSQL_SETUP.md), or use an account allowed to create databases.");
  }
  process.exitCode = 1;
} finally {
  await connection.end();
}
