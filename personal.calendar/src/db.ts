import pg from "pg";
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const { Pool } = pg;
const __dir = dirname(fileURLToPath(import.meta.url));

export const pool = new Pool({
  host:     process.env.PG_HOST     ?? "localhost",
  port:     Number(process.env.PG_PORT ?? 5432),
  user:     process.env.PG_USER     ?? "ss",
  password: process.env.PG_PASSWORD ?? "ss",
  database: process.env.PG_DB      ?? "ss",
  max: 5,
});

export interface User {
  id: number;
  email: string;
  name: string | null;
}

export async function initDb(): Promise<void> {
  const sql = readFileSync(join(__dir, "schema.sql"), "utf8");
  const client = await pool.connect();
  try {
    // Serialize concurrent migrations across containers
    await client.query("SELECT pg_advisory_lock(7391823456)");
    await client.query(sql);
  } finally {
    await client.query("SELECT pg_advisory_unlock(7391823456)");
    client.release();
  }
}

export async function getOrCreateUser(email: string): Promise<User> {
  const res = await pool.query<User>(
    `INSERT INTO personal.users (email)
     VALUES ($1)
     ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email
     RETURNING id, email, name`,
    [email]
  );
  return res.rows[0];
}
