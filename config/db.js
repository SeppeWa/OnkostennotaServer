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

// Fouten waarbij de verbinding met de database zelf mislukte (netwerk, pooler,
// time-out). Die zijn vaak tijdelijk; een tweede poging lukt meestal wel.
const CONNECTION_ERROR_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EPIPE",
  "ENOTFOUND",
  "EAI_AGAIN",
  "57P01", // admin_shutdown
  "08000",
  "08001",
  "08003",
  "08004",
  "08006",
]);

export const isConnectionError = (error) =>
  CONNECTION_ERROR_CODES.has(error?.code) ||
  /connection terminated|timeout exceeded when trying to connect|connection timeout/i.test(
    error?.message || "",
  );

const RETRY_DELAY_MS = 400;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Een verbinding openen mag altijd opnieuw: er is dan nog niets uitgevoerd.
const connectWithRetry = async () => {
  try {
    return await pool.connect();
  } catch (error) {
    if (!isConnectionError(error)) throw error;
    console.warn(`DB-verbinding mislukt (${error.message}), nieuwe poging...`);
    await wait(RETRY_DELAY_MS);
    return pool.connect();
  }
};

// Alleen leesquery's worden bij een verbroken verbinding herhaald. Een INSERT,
// UPDATE of DELETE nooit: die kan al uitgevoerd zijn en zou dan dubbel gebeuren.
const isReadOnly = (sql) => /^\s*select\b/i.test(sql) && !/\bfor\s+update\b/i.test(sql);

const runOnce = async (sql, params) => {
  const client = await connectWithRetry();
  let broken = false;
  try {
    return await execute(client, sql, params);
  } catch (error) {
    broken = isConnectionError(error);
    throw error;
  } finally {
    // Een kapotte verbinding niet teruggeven aan de pool, maar weggooien.
    client.release(broken || undefined);
  }
};

const database = {
  async query(sql, params) {
    try {
      return await runOnce(sql, params);
    } catch (error) {
      if (!isConnectionError(error) || !isReadOnly(sql)) throw error;
      console.warn(`DB-verbinding verbroken tijdens leesquery (${error.message}), nieuwe poging...`);
      await wait(RETRY_DELAY_MS);
      return runOnce(sql, params);
    }
  },

  async getConnection() {
    const client = await connectWithRetry();
    let released = false;
    let broken = false;

    const track = async (promise) => {
      try {
        return await promise;
      } catch (error) {
        if (isConnectionError(error)) broken = true;
        throw error;
      }
    };

    const release = () => {
      if (released) return;
      released = true;
      client.release(broken || undefined);
    };

    return {
      query(sql, params) {
        return track(execute(client, sql, params));
      },
      async beginTransaction() {
        await track(client.query("BEGIN"));
      },
      async commit() {
        await track(client.query("COMMIT"));
      },
      async rollback() {
        await track(client.query("ROLLBACK"));
      },
      release,
    };
  },

  end() {
    return pool.end();
  },
};

export default database;
