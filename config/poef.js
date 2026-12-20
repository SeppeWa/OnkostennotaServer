import pool from "./db.js";
import { userHasRole } from "./roles.js";

// Wie een van deze bestuurstaken heeft, mag de poef beheren.
export const POEF_BESTUURSTAKEN = ["Drankverantwoordelijke", "Hoofdleiding"];
// Deze rollen hebben altijd toegang.
export const POEF_ROLLEN = ["admin", "hoofdleiding"];

export const heeftPoefToegang = async (user) => {
  if (!user) return false;
  if (userHasRole(user, ...POEF_ROLLEN)) return true;

  const [rows] = await pool.query(
    `SELECT 1
     FROM bestuurstaak_gebruikers bg
     JOIN bestuurstaken b ON b.id = bg.bestuurstaakId
     WHERE bg.gebruikerId = ?
       AND b.organisatieId = ?
       AND b.isDeleted = 0
       AND lower(b.naam) IN (${POEF_BESTUURSTAKEN.map(() => "?").join(", ")})
     LIMIT 1`,
    [
      user.gebruikerId,
      user.organisatieId,
      ...POEF_BESTUURSTAKEN.map((naam) => naam.toLowerCase()),
    ],
  );

  return rows.length > 0;
};
