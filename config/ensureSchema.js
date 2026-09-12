import pool from "./db.js";

export const ensurePasswordResetColumns = async () => {
  const [cols] = await pool.query(
    `SELECT COLUMN_NAME
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'gebruikers'
       AND COLUMN_NAME IN ('resetTokenHash', 'resetTokenExpires')`,
  );

  const names = new Set(cols.map((col) => col.COLUMN_NAME));

  if (!names.has("resetTokenHash")) {
    await pool.query(
      "ALTER TABLE gebruikers ADD COLUMN resetTokenHash VARCHAR(64) NULL",
    );
  }

  if (!names.has("resetTokenExpires")) {
    await pool.query(
      "ALTER TABLE gebruikers ADD COLUMN resetTokenExpires DATETIME NULL",
    );
  }
};
