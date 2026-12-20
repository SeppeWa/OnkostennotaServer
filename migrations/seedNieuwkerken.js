import "../config/env.js";
import bcrypt from "bcrypt";
import pool from "../config/db.js";
import { FIXED_BESTUURSTAKEN } from "../config/bestuurstaken.js";
import { replaceRoles } from "../config/roles.js";
import { ensureDatabase } from "../config/schema.js";

const ORGANISATIE_NAAM = "KLJ Nieuwkerken";
const PASSWORD = process.env.BESTUUR_SEED_PASSWORD || "azerty";

const USERS = [
  {
    naam: "Seppe Wauman",
    email: "seppe@kljnieuwkerken.be",
    roles: ["hoofdleiding", "bestuur"],
    bestuurstaak: "Hoofdleiding",
  },
  {
    naam: "Wannes Feys",
    email: "wannes@kljnieuwkerken.be",
    roles: ["hoofdleiding", "bestuur"],
    bestuurstaak: "Hoofdleiding",
  },
  {
    naam: "Kyona Van Goethem",
    email: "kyona@kljnieuwkerken.be",
    roles: ["leiding", "bestuur"],
  },
  {
    naam: "Marit Beck",
    email: "marit@kljnieuwkerken.be",
    roles: ["leiding", "bestuur"],
  },
  {
    naam: "Teun Maes",
    email: "teun@kljnieuwkerken.be",
    roles: ["leiding", "bestuur", "kassier"],
    bestuurstaak: "Kassier",
  },
  {
    naam: "Diego Maes",
    email: "diego@kljnieuwkerken.be",
    roles: ["leiding", "bestuur"],
  },
  {
    naam: "Yoran Van Goethem",
    email: "yoran@kljnieuwkerken.be",
    roles: ["leiding", "bestuur"],
  },
  {
    naam: "Lies Coucke",
    email: "lies@kljnieuwkerken.be",
    roles: ["leiding", "bestuur"],
  },
  {
    naam: "Michiel Coucke",
    email: "michiel@kljnieuwkerken.be",
    roles: ["leiding", "bestuur"],
  },
  {
    naam: "Arthur Cap",
    email: "arthur@kljnieuwkerken.be",
    roles: ["leiding", "bestuur"],
  },
  {
    naam: "Emma Alluwé",
    email: "emmaa@kljnieuwkerken.be",
    roles: ["leiding"],
  },
  {
    naam: "Emma Van Mullem",
    email: "emmav@kljnieuwkerken.be",
    roles: ["leiding", "bestuur"],
  },
  {
    naam: "Wout Van Mullem",
    email: "wout@kljnieuwkerken.be",
    roles: ["leiding", "bestuur"],
  },
  {
    naam: "Niels de Witte",
    email: "niels@kljnieuwkerken.be",
    roles: ["leiding", "bestuur"],
  },
  {
    naam: "Corneel de Cauwer",
    email: "corneel@kljnieuwkerken.be",
    roles: ["leiding", "bestuur"],
  },
  {
    naam: "Stien Alluwé",
    email: "stien@kljnieuwkerken.be",
    roles: ["leiding", "bestuur"],
  },
  {
    naam: "Josefien Cap",
    email: "josefien@kljnieuwkerken.be",
    roles: ["leiding", "bestuur"],
  },
];

const primaryRole = (roles) => {
  if (roles.includes("hoofdleiding")) return "hoofdleiding";
  if (roles.includes("kassier")) return "kassier";
  return "gebruiker";
};

const TEST_EMAILS = [
  "admin@kljnieuwkerken.be",
  "lisa@kljnieuwkerken.be",
  "jonas@kljnieuwkerken.be",
  "emma@kljnieuwkerken.be",
  "marie@kljnieuwkerken.be",
];

const KEEP_EMAILS = new Set(USERS.map((user) => user.email.toLowerCase()));
const deactivateOthers = process.argv.includes("--deactivate-others");

const query = (sql, params = []) => pool.query(sql, params);

const ensureTables = async () => {
  await ensureDatabase();
};

const getOrCreateOrganisatie = async () => {
  const [existing] = await query(
    "SELECT id FROM organisaties WHERE naam = ?",
    [ORGANISATIE_NAAM],
  );

  if (existing.length > 0) {
    return existing[0].id;
  }

  const [result] = await query("INSERT INTO organisaties (naam) VALUES (?)", [
    ORGANISATIE_NAAM,
  ]);

  return result.insertId;
};

const upsertUsers = async (organisatieId, passwordHash) => {
  const idsByEmail = {};
  const created = [];
  const updated = [];

  for (const user of USERS) {
    const [existing] = await query(
      "SELECT gebruikerId FROM gebruikers WHERE email = ?",
      [user.email],
    );

    const role = primaryRole(user.roles);

    if (existing.length > 0) {
      await query(
        `UPDATE gebruikers
         SET naam = ?, wachtwoord = ?, role = ?, organisatieId = ?, isDeleted = 0
         WHERE email = ?`,
        [user.naam, passwordHash, role, organisatieId, user.email],
      );
      idsByEmail[user.email] = existing[0].gebruikerId;
      await replaceRoles(pool, existing[0].gebruikerId, user.roles);
      updated.push(user.email);
      continue;
    }

    const [result] = await query(
      `INSERT INTO gebruikers
       (naam, email, wachtwoord, role, organisatieId, isDeleted)
       VALUES (?, ?, ?, ?, ?, 0)`,
      [user.naam, user.email, passwordHash, role, organisatieId],
    );

    idsByEmail[user.email] = result.insertId;
    await replaceRoles(pool, result.insertId, user.roles);
    created.push(user.email);
  }

  return { idsByEmail, created, updated };
};

const deactivateTestUsers = async (organisatieId) => {
  const [candidates] = await query(
    `SELECT gebruikerId, naam, email
     FROM gebruikers
     WHERE organisatieId = ?
       AND isDeleted = 0`,
    [organisatieId],
  );

  const toDeactivate = candidates.filter((user) => {
    const email = String(user.email || "").toLowerCase();
    if (KEEP_EMAILS.has(email)) return false;
    if (TEST_EMAILS.includes(email)) return true;
    return deactivateOthers;
  });

  for (const user of toDeactivate) {
    await query("UPDATE gebruikers SET isDeleted = 1 WHERE gebruikerId = ?", [
      user.gebruikerId,
    ]);
    await query("DELETE FROM bestuurstaak_gebruikers WHERE gebruikerId = ?", [
      user.gebruikerId,
    ]);
  }

  return toDeactivate;
};

const ensureBestuurstaken = async (organisatieId) => {
  const idsByNaam = {};

  for (const naam of FIXED_BESTUURSTAKEN) {
    const [existing] = await query(
      `SELECT id FROM bestuurstaken
       WHERE organisatieId = ? AND naam = ? AND isDeleted = 0
       ORDER BY id ASC
       LIMIT 1`,
      [organisatieId, naam],
    );

    if (existing.length > 0) {
      idsByNaam[naam] = existing[0].id;
      continue;
    }

    const [result] = await query(
      "INSERT INTO bestuurstaken (organisatieId, naam, isDeleted) VALUES (?, ?, 0)",
      [organisatieId, naam],
    );
    idsByNaam[naam] = result.insertId;
  }

  return idsByNaam;
};

const assignBestuurstaken = async (userIds, bestuurstaakIds) => {
  for (const user of USERS) {
    if (!user.bestuurstaak) continue;

    const bestuurstaakId = bestuurstaakIds[user.bestuurstaak];
    const gebruikerId = userIds[user.email];
    if (!bestuurstaakId || !gebruikerId) continue;

    await query(
      `INSERT IGNORE INTO bestuurstaak_gebruikers (bestuurstaakId, gebruikerId)
       VALUES (?, ?)`,
      [bestuurstaakId, gebruikerId],
    );
  }
};

const run = async () => {
  await ensureTables();

  const organisatieId = await getOrCreateOrganisatie();
  const passwordHash = await bcrypt.hash(PASSWORD, 10);
  const { idsByEmail, created, updated } = await upsertUsers(
    organisatieId,
    passwordHash,
  );
  const bestuurstaakIds = await ensureBestuurstaken(organisatieId);
  await assignBestuurstaken(idsByEmail, bestuurstaakIds);
  const deactivated = await deactivateTestUsers(organisatieId);

  console.log("Bestuur KLJ Nieuwkerken is klaar.");
  console.log({
    organisatie: ORGANISATIE_NAAM,
    organisatieId,
    wachtwoord: PASSWORD,
    toegevoegd: created,
    bijgewerkt: updated,
    gedeactiveerd: deactivated.map((user) => `${user.naam} <${user.email}>`),
    accounts: USERS.map((user) => `${user.roles.join(", ")}: ${user.email}`),
  });
};

run()
  .catch((err) => {
    console.error("Seed mislukt:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
