import pg from "pg";
import { getRequiredEnv } from "./env.js";
import { camelizeRow, expandPlaceholders, pickInsertId, prepareSql } from "./sql.js";

const { Pool, types } = pg;

types.setTypeParser(20, (value) => {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : value;
});

types.setTypeParser(1700, (value) => Number(value));
types.setTypeParser(1082, (value) => value);

if (!process.env.DATABASE_URL?.trim()) {
  throw new Error(
    "DATABASE_URL ontbreekt in environment variables (of .env). Gebruik de Supabase Session pooler-URL (poort 5432).",
  );
}

const connectionString = getRequiredEnv("DATABASE_URL");
if (/pooler\.supabase\.com:6543\b/i.test(connectionString)) {
  console.warn(
    "⚠️  DATABASE_URL gebruikt poort 6543 (Supabase Transaction pooler). Gebruik poort 5432 (Session pooler) voor deze server.",
  );
}

const useSsl =
  /supabase\.(co|com)/i.test(connectionString) ||
  /[?&]sslmode=(require|verify-ca|verify-full)/i.test(connectionString) ||
  process.env.DB_SSL === "true";

const pool = new Pool({
  connectionString,
  max: 5,
  idleTimeoutMillis: 10_000,
  connectionTimeoutMillis: 10_000,
  ssl: useSsl ? { rejectUnauthorized: false } : undefined,
});

pool.on("error", (err) => {
  console.error("Onverwachte PostgreSQL pool-fout:", err);
});

const execute = async (runner, sql, params = []) => {
  const { text, values } = expandPlaceholders(prepareSql(sql), params);

  try {
    const result = await runner.query(text, values);

    if (result.command === "SELECT" || result.command === "EXPLAIN") {
      return [result.rows.map(camelizeRow)];
    }

    return [
      {
        affectedRows: result.rowCount ?? 0,
        insertId: pickInsertId(result.rows?.[0]),
      },
    ];
  } catch (error) {
    error.sqlMessage = error.sqlMessage || error.message;
    throw error;
  }
};

const database = {
  query(sql, params) {
    return execute(pool, sql, params);
  },

  async getConnection() {
    const client = await pool.connect();
    let released = false;

    const release = () => {
      if (released) return;
      released = true;
      client.release();
    };

    return {
      query(sql, params) {
        return execute(client, sql, params);
      },
      async beginTransaction() {
        await client.query("BEGIN");
      },
      async commit() {
        await client.query("COMMIT");
      },
      async rollback() {
        await client.query("ROLLBACK");
      },
      release,
    };
  },

  end() {
    return pool.end();
  },
};

export default database;
