import pool, { isConnectionError } from "../config/db.js";
import { heeftPoefToegang } from "../config/poef.js";

// Bedragen worden overal in cent bewaard (integers) om afrondingsfouten te vermijden.

const MAX_NAAM = 80;
const MAX_OPMERKING = 120;
const MAX_AANTAL = 999;
const MAX_DRANKPRIJS_CENT = 99_900;
const MAX_BEDRAG_CENT = 9_999_900;
const BETAALWIJZEN = ["Cash", "Overschrijving", "Payconiq"];

const GROEPEN = {
  leden: { table: "poef_leden", enkelvoud: "Lid" },
  dranken: { table: "poef_dranken", enkelvoud: "Drank" },
  evenementen: { table: "poef_evenementen", enkelvoud: "Evenement" },
};

class PoefError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const fail = (status, message) => {
  throw new PoefError(status, message);
};

const cleanNaam = (value) => {
  const naam = String(value ?? "").trim().replace(/\s+/g, " ");
  if (!naam) fail(400, "Vul een naam in.");
  if (naam.length > MAX_NAAM) {
    fail(400, `Een naam mag maximaal ${MAX_NAAM} tekens lang zijn.`);
  }
  return naam;
};

const parseCents = (value, max, foutmelding) => {
  const number = Number(String(value ?? "").trim().replace(",", "."));
  const cents = Math.round(number * 100);
  if (!Number.isFinite(number) || !Number.isSafeInteger(cents) || cents <= 0 || cents > max) {
    fail(400, foutmelding);
  }
  return cents;
};

const parseId = (value) => {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
};

const formatEuro = (cents) =>
  new Intl.NumberFormat("nl-BE", { style: "currency", currency: "EUR" }).format(
    cents / 100,
  );

const getGroep = (req) => {
  const groep = GROEPEN[req.params.groep];
  if (!groep) fail(404, "Onbekende lijst.");
  return groep;
};

const loadState = async (organisatieId) => {
  const [leden] = await pool.query(
    `SELECT id, naam, gearchiveerd
     FROM poef_leden
     WHERE organisatieId = ?
     ORDER BY lower(naam) ASC`,
    [organisatieId],
  );
  const [dranken] = await pool.query(
    `SELECT id, naam, prijs_cent, gearchiveerd
     FROM poef_dranken
     WHERE organisatieId = ?
     ORDER BY lower(naam) ASC`,
    [organisatieId],
  );
  const [evenementen] = await pool.query(
    `SELECT id, naam, gearchiveerd
     FROM poef_evenementen
     WHERE organisatieId = ?
     ORDER BY id DESC`,
    [organisatieId],
  );
  const [boekingen] = await pool.query(
    `SELECT b.id, b.lid_id, b.evenement_id, b.drank_id, b.aantal, b.bedrag_cent,
            b.soort, b.omschrijving, b.geboekt_op, g.naam AS geboekt_door_naam
     FROM poef_boekingen b
     LEFT JOIN gebruikers g ON g.gebruikerId = b.geboekt_door
     WHERE b.organisatieId = ?
     ORDER BY b.geboekt_op DESC, b.id DESC`,
    [organisatieId],
  );

  return {
    leden: leden.map((row) => ({
      id: row.id,
      naam: row.naam,
      gearchiveerd: Number(row.gearchiveerd) === 1,
    })),
    dranken: dranken.map((row) => ({
      id: row.id,
      naam: row.naam,
      prijs: Number(row.prijs_cent),
      gearchiveerd: Number(row.gearchiveerd) === 1,
    })),
    evenementen: evenementen.map((row) => ({
      id: row.id,
      naam: row.naam,
      gearchiveerd: Number(row.gearchiveerd) === 1,
    })),
    boekingen: boekingen.map((row) => ({
      id: row.id,
      lidId: row.lid_id,
      evenementId: row.evenement_id ?? null,
      drankId: row.drank_id ?? null,
      aantal: row.aantal ?? null,
      bedrag: Number(row.bedrag_cent),
      soort: row.soort,
      omschrijving: row.omschrijving,
      tijd: row.geboekt_op,
      geboektDoor: row.geboekt_door_naam || null,
    })),
  };
};

// Elke wijziging geeft de volledige, actuele poef terug, zodat de frontend
// altijd synchroon blijft met de database.
const withState = (action) => async (req, res) => {
  let message;
  try {
    message = action ? await action(req) : undefined;
  } catch (err) {
    if (err instanceof PoefError) {
      return res.status(err.status).json({ message: err.message });
    }
    if (err?.code === "23505") {
      return res.status(409).json({ message: "Deze naam staat al in de lijst." });
    }
    console.error(`Poef: ${req.method} ${req.originalUrl} mislukt:`, err);
    return res.status(isConnectionError(err) ? 503 : 500).json({
      message: isConnectionError(err)
        ? "Geen verbinding met de database. Er is niets opgeslagen, probeer opnieuw."
        : "Er ging iets mis op de server. Probeer opnieuw.",
    });
  }

  try {
    const state = await loadState(req.user.organisatieId);
    res.json(message ? { message, ...state } : state);
  } catch (err) {
    console.error(`Poef: ${req.method} ${req.originalUrl} herladen mislukt:`, err);
    if (message) {
      // De wijziging is wel opgeslagen; laat de frontend de poef zelf herladen.
      return res.json({ message, herladen: true });
    }
    res.status(isConnectionError(err) ? 503 : 500).json({
      message: "De poef kon niet geladen worden. Probeer opnieuw.",
    });
  }
};

const findItem = async (executor, table, organisatieId, id) => {
  const [rows] = await executor.query(
    `SELECT * FROM ${table} WHERE id = ? AND organisatieId = ?`,
    [id, organisatieId],
  );
  return rows[0] || null;
};

const findActiveItem = async (executor, table, organisatieId, id, foutmelding) => {
  const item = id ? await findItem(executor, table, organisatieId, id) : null;
  if (!item || Number(item.gearchiveerd) === 1) fail(400, foutmelding);
  return item;
};

const getSaldo = async (executor, organisatieId, lidId) => {
  const [[row]] = await executor.query(
    `SELECT COALESCE(SUM(bedrag_cent), 0) AS saldo
     FROM poef_boekingen
     WHERE organisatieId = ? AND lid_id = ?`,
    [organisatieId, lidId],
  );
  return Number(row?.saldo || 0);
};

const insertBoeking = (executor, values) =>
  executor.query(
    `INSERT INTO poef_boekingen
       (organisatieId, lid_id, evenement_id, drank_id, aantal, bedrag_cent,
        soort, omschrijving, geboekt_door)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      values.organisatieId,
      values.lidId,
      values.evenementId ?? null,
      values.drankId ?? null,
      values.aantal ?? null,
      values.bedrag,
      values.soort,
      values.omschrijving,
      values.geboektDoor ?? null,
    ],
  );

export const getPoefToegang = async (req, res) => {
  try {
    res.json({ toegang: await heeftPoefToegang(req.user) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
};

export const getPoef = withState();

export const addPoefItem = withState(async (req) => {
  const groep = getGroep(req);
  const organisatieId = req.user.organisatieId;
  const naam = cleanNaam(req.body?.naam);
  const isDrank = groep.table === "poef_dranken";
  const prijs = isDrank
    ? parseCents(req.body?.prijs, MAX_DRANKPRIJS_CENT, "Vul een geldige prijs in.")
    : null;

  const [bestaand] = await pool.query(
    `SELECT id, gearchiveerd FROM ${groep.table}
     WHERE organisatieId = ? AND lower(naam) = lower(?)`,
    [organisatieId, naam],
  );
  const match = bestaand[0];

  if (match) {
    const gearchiveerd = Number(match.gearchiveerd) === 1;
    if (isDrank) {
      await pool.query(
        "UPDATE poef_dranken SET naam = ?, prijs_cent = ?, gearchiveerd = 0 WHERE id = ?",
        [naam, prijs, match.id],
      );
      return `${naam} opgeslagen aan ${formatEuro(prijs)}.`;
    }
    if (!gearchiveerd) fail(409, "Deze naam staat al in de lijst.");
    await pool.query(`UPDATE ${groep.table} SET gearchiveerd = 0 WHERE id = ?`, [
      match.id,
    ]);
    return `${naam} stond in de verwijderde lijst en is teruggezet.`;
  }

  if (isDrank) {
    await pool.query(
      "INSERT INTO poef_dranken (organisatieId, naam, prijs_cent) VALUES (?, ?, ?)",
      [organisatieId, naam, prijs],
    );
  } else {
    await pool.query(
      `INSERT INTO ${groep.table} (organisatieId, naam) VALUES (?, ?)`,
      [organisatieId, naam],
    );
  }
  return `${naam} toegevoegd.`;
});

export const setPoefItemGearchiveerd = withState(async (req) => {
  const groep = getGroep(req);
  const id = parseId(req.params.id);
  const gearchiveerd = Boolean(req.body?.gearchiveerd);
  const item = id
    ? await findItem(pool, groep.table, req.user.organisatieId, id)
    : null;
  if (!item) fail(404, `${groep.enkelvoud} bestaat niet meer.`);

  await pool.query(`UPDATE ${groep.table} SET gearchiveerd = ? WHERE id = ?`, [
    gearchiveerd ? 1 : 0,
    id,
  ]);
  return gearchiveerd
    ? `${item.naam} verwijderd uit de actieve lijst.`
    : `${item.naam} teruggezet.`;
});

const MAX_DRANKREGELS = 30;

// Aanvaardt meerdere dranken in één keer ({ items: [{ drankId, aantal }] })
// of één drank ({ drankId, aantal }). Elke drank wordt een aparte boeking.
const parseDrankItems = (body) => {
  const raw = Array.isArray(body?.items)
    ? body.items
    : [{ drankId: body?.drankId, aantal: body?.aantal }];

  const perDrank = new Map();
  for (const item of raw) {
    const drankId = parseId(item?.drankId);
    const aantal = Number(item?.aantal);
    if (!drankId) fail(400, "Kies een drank.");
    if (!Number.isInteger(aantal) || aantal < 1 || aantal > MAX_AANTAL) {
      fail(400, `Vul een aantal in tussen 1 en ${MAX_AANTAL}.`);
    }
    perDrank.set(drankId, (perDrank.get(drankId) || 0) + aantal);
  }

  if (perDrank.size === 0) fail(400, "Kies minstens één drank.");
  if (perDrank.size > MAX_DRANKREGELS) fail(400, "Te veel verschillende dranken in één keer.");
  for (const aantal of perDrank.values()) {
    if (aantal > MAX_AANTAL) fail(400, `Maximaal ${MAX_AANTAL} per drank.`);
  }
  return [...perDrank.entries()].map(([drankId, aantal]) => ({ drankId, aantal }));
};

export const boekDrank = withState(async (req) => {
  const organisatieId = req.user.organisatieId;
  const items = parseDrankItems(req.body);

  const lid = await findActiveItem(
    pool,
    "poef_leden",
    organisatieId,
    parseId(req.body?.lidId),
    "Kies een lid.",
  );

  let evenementId = null;
  if (req.body?.evenementId) {
    const evenement = await findActiveItem(
      pool,
      "poef_evenementen",
      organisatieId,
      parseId(req.body.evenementId),
      "Dit evenement is verwijderd. Kies een ander evenement of Algemeen.",
    );
    evenementId = evenement.id;
  }

  const regels = [];
  for (const item of items) {
    const drank = await findActiveItem(
      pool,
      "poef_dranken",
      organisatieId,
      item.drankId,
      "Een van de gekozen dranken bestaat niet meer. Kies opnieuw.",
    );
    regels.push({ drank, aantal: item.aantal, bedrag: Number(drank.prijs_cent) * item.aantal });
  }

  // Alles of niets: een halve bestelling op poef is erger dan een foutmelding.
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    for (const { drank, aantal, bedrag } of regels) {
      await insertBoeking(connection, {
        organisatieId,
        lidId: lid.id,
        evenementId,
        drankId: drank.id,
        aantal,
        bedrag,
        soort: "drank",
        omschrijving: `${aantal} × ${drank.naam}`,
        geboektDoor: req.user.gebruikerId,
      });
    }
    await connection.commit();
  } catch (err) {
    try {
      await connection.rollback();
    } catch (rollbackErr) {
      console.error(rollbackErr);
    }
    throw err;
  } finally {
    connection.release();
  }

  const totaal = regels.reduce((sum, regel) => sum + regel.bedrag, 0);
  const lijst = regels.map(({ drank, aantal }) => `${aantal} × ${drank.naam}`);
  const tekst =
    lijst.length > 1 ? `${lijst.slice(0, -1).join(", ")} en ${lijst.at(-1)}` : lijst[0];
  return `${tekst} op poef gezet voor ${lid.naam} (${formatEuro(totaal)}).`;
});

export const boekBetaling = withState(async (req) => {
  const organisatieId = req.user.organisatieId;
  const lidId = parseId(req.body?.lidId);
  const bedrag = parseCents(
    req.body?.bedrag,
    MAX_BEDRAG_CENT,
    "Vul een geldig bedrag in.",
  );
  const betaalwijze = BETAALWIJZEN.includes(req.body?.betaalwijze)
    ? req.body.betaalwijze
    : fail(400, "Kies een betaalwijze.");

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();

    // Lock het lid, zodat twee gelijktijdige betalingen het saldo niet
    // samen onder nul kunnen duwen.
    const [lidRows] = await connection.query(
      "SELECT id, naam FROM poef_leden WHERE id = ? AND organisatieId = ? FOR UPDATE",
      [lidId, organisatieId],
    );
    const lid = lidRows[0];
    if (!lid) fail(400, "Kies een lid.");

    const open = await getSaldo(connection, organisatieId, lid.id);
    if (bedrag > open) {
      fail(
        400,
        open > 0
          ? `Het bedrag mag maximaal ${formatEuro(open)} zijn.`
          : `${lid.naam} heeft geen openstaande poef.`,
      );
    }

    await insertBoeking(connection, {
      organisatieId,
      lidId: lid.id,
      bedrag: -bedrag,
      soort: "betaling",
      omschrijving: `Betaling via ${betaalwijze}`,
      geboektDoor: req.user.gebruikerId,
    });

    await connection.commit();
    const rest = open - bedrag;
    return rest === 0
      ? `Betaling van ${formatEuro(bedrag)} geboekt. De poef van ${lid.naam} is volledig betaald.`
      : `Deel betaald: ${formatEuro(bedrag)} geboekt voor ${lid.naam}. Nog ${formatEuro(rest)} open.`;
  } catch (err) {
    try {
      await connection.rollback();
    } catch (rollbackErr) {
      console.error(rollbackErr);
    }
    throw err;
  } finally {
    connection.release();
  }
});

export const boekOudePoef = withState(async (req) => {
  const organisatieId = req.user.organisatieId;
  const lidId = parseId(req.body?.lidId);
  const lid = lidId
    ? await findItem(pool, "poef_leden", organisatieId, lidId)
    : null;
  if (!lid) fail(400, "Kies een lid.");

  const bedrag = parseCents(
    req.body?.bedrag,
    MAX_BEDRAG_CENT,
    "Vul een geldig openstaand bedrag in.",
  );
  const opmerking = String(req.body?.opmerking ?? "").trim().slice(0, MAX_OPMERKING);

  await insertBoeking(pool, {
    organisatieId,
    lidId: lid.id,
    bedrag,
    soort: "oud",
    omschrijving: opmerking ? `Oude poef · ${opmerking}` : "Oude poef",
    geboektDoor: req.user.gebruikerId,
  });

  return `Oude poef van ${formatEuro(bedrag)} geboekt voor ${lid.naam}.`;
});

export const deletePoefBoeking = withState(async (req) => {
  const id = parseId(req.params.id);
  const [result] = await pool.query(
    "DELETE FROM poef_boekingen WHERE id = ? AND organisatieId = ?",
    [id, req.user.organisatieId],
  );
  if (!result.affectedRows) fail(404, "Deze boeking bestaat niet meer.");
  return "Boeking verwijderd.";
});
