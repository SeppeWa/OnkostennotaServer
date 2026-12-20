import pool from "./db.js";
import { ensureGebruikerRollen } from "./roles.js";

export { ensureGebruikerRollen };

export const ensureLedenlijstTables = async () => {
  await pool.query(
    "ALTER TABLE leden ADD COLUMN IF NOT EXISTS telefoon VARCHAR(40) NOT NULL DEFAULT ''",
  );
  await pool.query("ALTER TABLE leden ALTER COLUMN postcode TYPE VARCHAR(32)");
  await pool.query("ALTER TABLE leden ALTER COLUMN postcode SET DEFAULT ''");
};

export const ensureOnkostenPaymentColumns = async () => {
  await pool.query(
    "ALTER TABLE onkostennotas ADD COLUMN IF NOT EXISTS betaaldDoorId INTEGER",
  );
};

export const ensurePasswordResetColumns = async () => {
  await pool.query(
    "ALTER TABLE gebruikers ADD COLUMN IF NOT EXISTS resetTokenHash VARCHAR(64)",
  );
  await pool.query(
    "ALTER TABLE gebruikers ADD COLUMN IF NOT EXISTS resetTokenExpires TIMESTAMP",
  );
};
