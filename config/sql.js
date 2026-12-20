const CAMEL_CASE_COLUMNS = {
  gebruikerid: "gebruikerId",
  organisatieid: "organisatieId",
  onkostenid: "onkostenId",
  fotoid: "fotoId",
  fotokey: "fotoKey",
  fotoaantal: "fotoAantal",
  isdeleted: "isDeleted",
  resettokenhash: "resetTokenHash",
  resettokenexpires: "resetTokenExpires",
  datumbetaald: "datumBetaald",
  betaalddoorid: "betaaldDoorId",
  betaalddoornaam: "betaaldDoorNaam",
  kuisbeurtid: "kuisbeurtId",
  geimporteerddoor: "geimporteerdDoor",
  geimporteerdop: "geimporteerdOp",
  gsmlid: "gsmLid",
  gdprklj: "gdprKlj",
  gdprnationaal: "gdprNationaal",
  bestuurstaakid: "bestuurstaakId",
  afgeronddoorid: "afgerondDoorId",
  afgeronddoor: "afgerondDoor",
  assignedgebruikers: "assignedGebruikers",
  assignedbestuurstaken: "assignedBestuurstaken",
  todoid: "todoId",
};

const INSERT_ID_KEYS = [
  "id",
  "onkostenid",
  "fotoid",
  "gebruikerid",
  "organisatieid",
];

// Postgres folds unquoted names to lowercase. The app reads camelCase fields.
export const camelizeRow = (row) => {
  if (!row || typeof row !== "object" || Array.isArray(row)) return row;

  const camelized = {};
  for (const [key, value] of Object.entries(row)) {
    camelized[CAMEL_CASE_COLUMNS[key] || key] = value;
  }
  return camelized;
};

export const pickInsertId = (row) => {
  if (!row) return 0;

  for (const key of INSERT_ID_KEYS) {
    if (row[key] != null && row[key] !== "") return Number(row[key]);
  }

  return 0;
};

const translateFunctions = (sql) =>
  sql
    .replace(/\bJSON_ARRAYAGG\s*\(/gi, "json_agg(")
    .replace(/\bJSON_OBJECT\s*\(/gi, "json_build_object(")
    .replace(/\bJSON_ARRAY\s*\(\s*\)/gi, "'[]'::json")
    .replace(
      /\bDATE_ADD\s*\(\s*NOW\(\)\s*,\s*INTERVAL\s+1\s+HOUR\s*\)/gi,
      "(NOW() + INTERVAL '1 hour')",
    )
    .replace(
      /\bYEAR\s*\(\s*([A-Za-z0-9_.]+)\s*\)/gi,
      "EXTRACT(YEAR FROM $1)::int",
    )
    .replace(/\bBINARY\s+/gi, "");

export const prepareSql = (sql) => {
  const ignore = /^\s*insert\s+ignore\b/i.test(sql);
  let text = sql.replace(/^\s*insert\s+ignore\b/i, "INSERT");
  text = translateFunctions(text);

  if (ignore && !/\bon\s+conflict\b/i.test(text)) {
    text = text.replace(/;\s*$/, "");
    text += " ON CONFLICT DO NOTHING";
  }

  if (/^\s*insert\b/i.test(text) && !/\breturning\b/i.test(text)) {
    text = text.replace(/;\s*$/, "");
    text += " RETURNING *";
  }

  return text;
};

// Supports mysql2 placeholders: ?, IN (?), and VALUES ? with an array of rows.
export const expandPlaceholders = (sql, params = []) => {
  const values = [];
  let placeholder = 0;
  let paramIndex = 0;
  let text = "";
  let index = 0;

  const bind = (value) => {
    values.push(value);
    placeholder += 1;
    return `$${placeholder}`;
  };

  while (index < sql.length) {
    const char = sql[index];

    if (char === "'") {
      const start = index;
      index += 1;
      while (index < sql.length) {
        if (sql[index] === "'" && sql[index + 1] === "'") {
          index += 2;
          continue;
        }
        if (sql[index] === "'") {
          index += 1;
          break;
        }
        index += 1;
      }
      text += sql.slice(start, index);
      continue;
    }

    if (char === "?") {
      const value = params[paramIndex];
      paramIndex += 1;

      if (Array.isArray(value)) {
        if (value.length === 0) {
          text += bind(null);
        } else if (Array.isArray(value[0])) {
          text += value
            .map((row) => `(${row.map((cell) => bind(cell)).join(", ")})`)
            .join(", ");
        } else {
          text += value.map((cell) => bind(cell)).join(", ");
        }
      } else {
        text += bind(value);
      }

      index += 1;
      continue;
    }

    text += char;
    index += 1;
  }

  return { text, values };
};
