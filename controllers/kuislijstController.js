import pool from "../config/db.js";
import { attachRolesToUsers, userHasRole } from "../config/roles.js";

export const KUIS_TAKEN = [
  { id: "lokaal", label: "Lokaal kuisen" },
  { id: "materiaalkot", label: "Materiaalkot kuisen" },
];

const TAAk_IDS = new Set(KUIS_TAKEN.map((item) => item.id));
const MONTH_LABELS = [
  "januari",
  "februari",
  "maart",
  "april",
  "mei",
  "juni",
  "juli",
  "augustus",
  "september",
  "oktober",
  "november",
  "december",
];

const canEditKuislijst = (user) => userHasRole(user, "hoofdleiding", "admin");

const capitalize = (value) =>
  value ? value.charAt(0).toUpperCase() + value.slice(1) : "";

const formatMonthLabel = (jaar, maand) =>
  `${capitalize(MONTH_LABELS[maand - 1] || "")} ${jaar}`;

const shiftMonth = (jaar, maand, delta) => {
  const date = new Date(jaar, maand - 1 + delta, 1);
  return {
    jaar: date.getFullYear(),
    maand: date.getMonth() + 1,
  };
};

export const getWerkjaarStart = (date = new Date()) => {
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  return month >= 9 ? year : year - 1;
};

const getWerkjaarMonths = (werkjaar) =>
  Array.from({ length: 12 }, (_, index) => {
    if (index < 4) {
      return { jaar: werkjaar, maand: 9 + index };
    }
    return { jaar: werkjaar + 1, maand: index - 3 };
  });

const normalizeIdList = (value) =>
  Array.from(
    new Set(
      (Array.isArray(value) ? value : [])
        .map((id) => Number(id))
        .filter((id) => Number.isInteger(id) && id > 0),
    ),
  ).slice(0, 2);

const parseJsonArray = (value) => {
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    return Array.isArray(parsed) ? parsed.filter(Boolean) : [];
  } catch {
    return [];
  }
};

const buildMonth = (jaar, maand, takenByKey = new Map()) => ({
  jaar,
  maand,
  label: formatMonthLabel(jaar, maand),
  taken: KUIS_TAKEN.map((taak) => {
    const existing = takenByKey.get(`${jaar}-${maand}-${taak.id}`);
    return existing || { taak: taak.id, label: taak.label, leden: [] };
  }),
});

const fetchBeurten = async (organisatieId, months) => {
  if (!months.length) return [];

  const placeholders = months.map(() => "(jaar = ? AND maand = ?)").join(" OR ");
  const params = months.flatMap((month) => [month.jaar, month.maand]);

  const [rows] = await pool.query(
    `SELECT
       kb.id,
       kb.jaar,
       kb.maand,
       kb.taak,
       COALESCE(
         JSON_ARRAYAGG(
           CASE
             WHEN g.gebruikerId IS NOT NULL THEN JSON_OBJECT(
               'gebruikerId', g.gebruikerId,
               'naam', g.naam,
               'volgorde', kbl.volgorde
             )
             END
         ),
         JSON_ARRAY()
       ) AS leden
     FROM kuisbeurten kb
     LEFT JOIN kuisbeurt_leden kbl ON kbl.kuisbeurtId = kb.id
     LEFT JOIN gebruikers g
       ON g.gebruikerId = kbl.gebruikerId
      AND g.organisatieId = kb.organisatieId
      AND g.isDeleted = 0
     WHERE kb.organisatieId = ?
       AND (${placeholders})
     GROUP BY kb.id, kb.jaar, kb.maand, kb.taak`,
    [organisatieId, ...params],
  );

  return rows.map((row) => ({
    ...row,
    leden: parseJsonArray(row.leden)
      .filter((item) => item && item.gebruikerId)
      .sort((a, b) => Number(a.volgorde) - Number(b.volgorde))
      .map((item) => ({
        gebruikerId: Number(item.gebruikerId),
        naam: item.naam,
      })),
  }));
};

const indexBeurten = (rows) => {
  const map = new Map();
  for (const row of rows) {
    const taak = KUIS_TAKEN.find((item) => item.id === row.taak);
    map.set(`${row.jaar}-${row.maand}-${row.taak}`, {
      taak: row.taak,
      label: taak?.label || row.taak,
      leden: row.leden,
    });
  }
  return map;
};

const fetchGebruikers = async (organisatieId) => {
  const [rows] = await pool.query(
    `SELECT gebruikerId, naam, email, role
     FROM gebruikers
     WHERE organisatieId = ? AND isDeleted = 0 AND role <> 'admin'
     ORDER BY naam ASC`,
    [organisatieId],
  );

  const withRoles = await attachRolesToUsers(rows);
  return withRoles.filter((gebruiker) => !userHasRole(gebruiker, "admin"));
};

export const getKuislijst = async (req, res) => {
  try {
    const today = new Date();
    const requested = Number.parseInt(req.query.werkjaar, 10);
    const werkjaar = Number.isInteger(requested)
      ? requested
      : getWerkjaarStart(today);
    const months = getWerkjaarMonths(werkjaar);
    const rows = await fetchBeurten(req.user.organisatieId, months);
    const byKey = indexBeurten(rows);

    res.json({
      werkjaar,
      canEdit: canEditKuislijst(req.user),
      taken: KUIS_TAKEN,
      gebruikers: await fetchGebruikers(req.user.organisatieId),
      months: months.map((month) =>
        buildMonth(month.jaar, month.maand, byKey),
      ),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Kon de kuislijst niet laden." });
  }
};

export const getKuislijstRondom = async (req, res) => {
  try {
    const today = new Date();
    const current = {
      jaar: today.getFullYear(),
      maand: today.getMonth() + 1,
    };
    const months = [-1, 0, 1].map((delta) =>
      shiftMonth(current.jaar, current.maand, delta),
    );
    const rows = await fetchBeurten(req.user.organisatieId, months);
    const byKey = indexBeurten(rows);

    res.json({
      canEdit: canEditKuislijst(req.user),
      months: months.map((month, index) => ({
        ...buildMonth(month.jaar, month.maand, byKey),
        kind: index === 0 ? "vorige" : index === 1 ? "huidige" : "volgende",
      })),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Kon de kuislijst niet laden." });
  }
};

export const updateKuisbeurt = async (req, res) => {
  if (!canEditKuislijst(req.user)) {
    return res.status(403).json({ message: "Alleen hoofdleiding kan dit aanpassen." });
  }

  const jaar = Number.parseInt(req.body?.jaar, 10);
  const maand = Number.parseInt(req.body?.maand, 10);
  const taak = (req.body?.taak || "").toString().trim();
  const gebruikerIds = normalizeIdList(req.body?.gebruikerIds);

  if (!Number.isInteger(jaar) || jaar < 2000 || jaar > 2100) {
    return res.status(400).json({ message: "Ongeldig jaar." });
  }
  if (!Number.isInteger(maand) || maand < 1 || maand > 12) {
    return res.status(400).json({ message: "Ongeldige maand." });
  }
  if (!TAAk_IDS.has(taak)) {
    return res.status(400).json({ message: "Ongeldige taak." });
  }

  const connection = await pool.getConnection();
  let inTransaction = false;

  try {
    if (gebruikerIds.length) {
      const placeholders = gebruikerIds.map(() => "?").join(", ");
      const [found] = await connection.query(
        `SELECT gebruikerId
         FROM gebruikers
         WHERE organisatieId = ? AND isDeleted = 0 AND gebruikerId IN (${placeholders})`,
        [req.user.organisatieId, ...gebruikerIds],
      );
      if (found.length !== gebruikerIds.length) {
        return res.status(400).json({ message: "Een gekozen persoon is ongeldig." });
      }
    }

    await connection.beginTransaction();
    inTransaction = true;

    const [existing] = await connection.query(
      `SELECT id
       FROM kuisbeurten
       WHERE organisatieId = ? AND jaar = ? AND maand = ? AND taak = ?
       LIMIT 1`,
      [req.user.organisatieId, jaar, maand, taak],
    );

    let kuisbeurtId = existing[0]?.id;
    if (!kuisbeurtId) {
      const [created] = await connection.query(
        `INSERT INTO kuisbeurten (organisatieId, jaar, maand, taak)
         VALUES (?, ?, ?, ?)`,
        [req.user.organisatieId, jaar, maand, taak],
      );
      kuisbeurtId = created.insertId;
    }

    await connection.query("DELETE FROM kuisbeurt_leden WHERE kuisbeurtId = ?", [
      kuisbeurtId,
    ]);

    if (gebruikerIds.length) {
      const values = gebruikerIds.map((gebruikerId, index) => [
        kuisbeurtId,
        gebruikerId,
        index + 1,
      ]);
      await connection.query(
        "INSERT INTO kuisbeurt_leden (kuisbeurtId, gebruikerId, volgorde) VALUES ?",
        [values],
      );
    }

    await connection.commit();
    inTransaction = false;

    const [updated] = await pool.query(
      `SELECT
         kb.jaar,
         kb.maand,
         kb.taak,
         COALESCE(
           JSON_ARRAYAGG(
             CASE
               WHEN g.gebruikerId IS NOT NULL THEN JSON_OBJECT(
                 'gebruikerId', g.gebruikerId,
                 'naam', g.naam,
                 'volgorde', kbl.volgorde
               )
             END
           ),
           JSON_ARRAY()
         ) AS leden
       FROM kuisbeurten kb
       LEFT JOIN kuisbeurt_leden kbl ON kbl.kuisbeurtId = kb.id
       LEFT JOIN gebruikers g
         ON g.gebruikerId = kbl.gebruikerId
        AND g.isDeleted = 0
       WHERE kb.id = ?
       GROUP BY kb.id, kb.jaar, kb.maand, kb.taak`,
      [kuisbeurtId],
    );

    const row = updated[0];
    const taakInfo = KUIS_TAKEN.find((item) => item.id === taak);

    res.json({
      jaar,
      maand,
      label: formatMonthLabel(jaar, maand),
      taak,
      labelTaak: taakInfo?.label || taak,
      leden: parseJsonArray(row?.leden)
        .filter((item) => item && item.gebruikerId)
        .sort((a, b) => Number(a.volgorde) - Number(b.volgorde))
        .map((item) => ({
          gebruikerId: Number(item.gebruikerId),
          naam: item.naam,
        })),
    });
  } catch (err) {
    if (inTransaction) {
      try {
        await connection.rollback();
      } catch (rollbackErr) {
        console.error(rollbackErr);
      }
    }
    console.error(err);
    res.status(500).json({ message: "Kuisbeurt opslaan is mislukt." });
  } finally {
    connection.release();
  }
};
