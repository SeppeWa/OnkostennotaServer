import * as XLSX from "xlsx";

const HEADER_ALIASES = {
  betaald: "status",
  status: "status",
  familienaam: "familienaam",
  voornaam: "voornaam",
  straat: "straat",
  nummer: "nummer",
  postcode: "postcode",
  gemeente: "gemeente",
  "gsm lid": "gsmLid",
  gsmlid: "gsmLid",
  gsm: "gsm",
  "gsm 2": "gsm2",
  gsm2: "gsm2",
  telefoon: "telefoon",
  email: "email",
  "email 2": "email2",
  email2: "email2",
  "m/v": "geslacht",
  geslacht: "geslacht",
  gjaar: "geboortejaar",
  geboortejaar: "geboortejaar",
  gmaand: "geboortemaand",
  geboortemaand: "geboortemaand",
  gdag: "geboortedag",
  geboortedag: "geboortedag",
  gdatum: "geboortedatum",
  geboortedatum: "geboortedatum",
  leeftijd: "leeftijd",
  groep: "groep",
  wijk: "wijk",
  "gdpr klj": "gdprKlj",
  gdprklj: "gdprKlj",
  "gdpr nationaal": "gdprNationaal",
  gdprnationaal: "gdprNationaal",
  opmerkingen: "opmerkingen",
};

const DEFAULT_WIJK_LABELS = [
  "Josefien",
  "Lies",
  "Diego",
  "Vemma",
  "Stien",
  "Niels",
];

const WIJK_STREETS = [
  [
    "WALLENHOF",
    "MEESTERSTRAAT",
    "RAOULSTEPPESTRAAT",
    "KLOMPENMAKERSSTRAAT",
    "GERY HELDERENBERGSTRAAT",
    "DE CLEENESTRAAT",
    "NIEUWKERKENSTRAAT",
    "SANDERWIJNANTSLAAN",
    "BERKENHOF",
    "TEN BOS",
  ],
  [
    "KWAKKELHOEKSTRAAT",
    "VLASBLOEMSTRAAT",
    "KALVERWEIDE",
    "ZOETWATERSTRAAT",
    "MULDERSTRAAT",
  ],
  [
    "POELSTRAAT",
    "ZEVENEEKHOEKSTRAAT",
    "DRIELINDENSTRAAT",
    "SCHUILHOEK",
    "EKELSTRAAT",
    "BUITENSTRAAT",
    "PORTUGESESTRAAT",
  ],
  [
    "BELLESTRAAT",
    "SLAGMOLENSTRAAT",
    "CALLAERTSTRAAT",
    "ZONNESTRAAT",
    "HEIHOEKSTRAAT",
    "SCHOMMELAARSTRAAT",
    "BOOMEZELSTRAAT",
    "HOUTZAGERIJSTRAAT",
    "ZONNEKEN",
    "STER",
    "SCHUTTERHOF",
  ],
  [
    "GYSELSTRAAT",
    "VRASENESTRAAT",
    "PEPERSTRAAT",
    "PASTORIJSTRAAT",
    "KOLKSTRAAT",
    "KROMSTRAAT",
    "KRIEKELAARSTRAAT",
    "BRANDSTRAAT",
  ],
  [
    "IEPENSTRAAT",
    "TURKYEN",
    "KLAPPERBEEKSTRAAT",
    "VIJFSTRATEN",
    "ROOTPUTHOF",
    "ROOTPUTSTRAAT",
    "REPELSTRAAT",
    "VLASSTRAAT",
    "GROTE HEIMELINKSTRAAT",
    "LIJNZAADSTRAAT",
    "UILENSTRAAT",
    "GODSSCHALKSTRAAT",
    "BLINDESTRAAT",
    "GEERSTRAAT",
    "HUIS TEN HALVE",
  ],
];

const normalizeHeader = (value) =>
  String(value ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[_./]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const cleanText = (value) =>
  String(value ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const clip = (value, max) => cleanText(value).slice(0, max);

const normalizePostcode = (value) => {
  const text = cleanText(value).replace(/\.0$/, "");
  const match = text.match(/\b(\d{4})\b/);
  return match ? match[1] : clip(text, 16);
};

const looksLikeName = (value) => /[a-zA-ZÀ-ÿ]/.test(cleanText(value));

const toInt = (value) => {
  if (value == null || value === "") return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.getFullYear();
  }
  const text = cleanText(value).replace(",", ".");
  const number = Number(text);
  if (!Number.isFinite(number)) return null;
  return Math.round(number);
};

const excelSerialToDate = (value) => {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  const serial = Number(value);
  if (!Number.isFinite(serial) || serial < 20000 || serial > 80000) return null;
  const utc = Date.UTC(1899, 11, 30) + Math.round(serial) * 86400000;
  return new Date(utc).toISOString().slice(0, 10);
};

const formatPhone = (value) => {
  if (value == null || value === "") return "";
  let text = cleanText(value);
  if (!text || text === "#ERROR!" || text === "#N/A") return "";
  if (/e/i.test(text)) {
    const number = Number(text);
    if (Number.isFinite(number)) text = String(Math.round(number));
  }
  text = text.replace(/[^\d+]/g, "");
  if (/^\d{8,9}$/.test(text) && !text.startsWith("0")) text = `0${text}`;
  return text;
};

const normalizeJaNee = (value) => {
  const text = cleanText(value).toUpperCase();
  if (!text) return "";
  if (["JA", "J", "YES", "Y", "1"].includes(text)) return "JA";
  if (["NEE", "N", "NO", "0"].includes(text)) return "NEE";
  return text;
};

const normalizeStatus = (value) => {
  const text = cleanText(value).toLowerCase();
  if (!text) return "";
  if (["lid", "l", "ja", "click", "actief"].includes(text)) return "lid";
  if (["stop", "gestopt", "nee"].includes(text)) return "stop";
  if (["bet", "betaald", "ok"].includes(text)) return "bet";
  if (text === "kbc") return "kbc";
  return text.slice(0, 32);
};

const normalizeGeslacht = (value) => {
  const text = cleanText(value).toUpperCase();
  if (text === "M" || text === "MAN" || text === "JONGEN") return "M";
  if (text === "V" || text === "VROUW" || text === "MEISJE") return "V";
  return "";
};

const normalizeStreet = (value) =>
  cleanText(value)
    .toUpperCase()
    .replace(/[.'’]/g, "")
    .replace(/\s+/g, " ");

const parseHouseNumber = (value) => {
  const match = cleanText(value).match(/\d+/);
  return match ? Number(match[0]) : null;
};

export const getCurrentWerkjaar = (date = new Date()) => {
  const year = date.getFullYear();
  return date.getMonth() + 1 >= 9 ? year : year - 1;
};

export const werkjaarFromFilename = (filename) => {
  const match = String(filename || "").match(/(\d{4})\s*[-–_/]\s*(\d{2,4})/);
  return match ? Number(match[1]) : null;
};

export const groepFromBirthYear = (year, werkjaar) => {
  const birthYear = Number(year);
  const start = Number(werkjaar);
  if (!Number.isInteger(birthYear) || birthYear < 1980 || birthYear > 2100) {
    return "";
  }
  if (!Number.isInteger(start)) return "";
  if (birthYear > start - 9) return "-9";
  if (start - 12 < birthYear) return "-12";
  if (start - 16 < birthYear) return "-16";
  return "+16";
};

const wijkFromStreet = (street, nummer, labels) => {
  const normalized = normalizeStreet(street);
  if (!normalized) return "";
  const house = parseHouseNumber(nummer);
  if (normalized === "UILENSTRAAT" && house != null && house > 99) {
    return labels[3] || DEFAULT_WIJK_LABELS[3];
  }
  const index = WIJK_STREETS.findIndex((streets) =>
    streets.includes(normalized),
  );
  if (index >= 0) return labels[index] || DEFAULT_WIJK_LABELS[index];
  return "Post";
};

const pickSheetName = (workbook) => {
  const names = workbook.SheetNames || [];
  return (
    names.find((name) => normalizeHeader(name) === "algemeen") ||
    names.find((name) => {
      const sheet = workbook.Sheets[name];
      const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "" });
      return rows
        .slice(0, 6)
        .some(
          (row) =>
            Array.isArray(row) &&
            row.some((cell) => normalizeHeader(cell) === "familienaam") &&
            row.some((cell) => normalizeHeader(cell) === "voornaam"),
        );
    }) ||
    names[0]
  );
};

const findHeaderRow = (rows) => {
  const index = rows.findIndex(
    (row) =>
      Array.isArray(row) &&
      row.some((cell) => HEADER_ALIASES[normalizeHeader(cell)] === "familienaam") &&
      row.some((cell) => HEADER_ALIASES[normalizeHeader(cell)] === "voornaam"),
  );
  return index >= 0 ? index : 0;
};

const prettyLabel = (value) => {
  const text = cleanText(value);
  if (!text) return "";
  if (text.toLowerCase() === "vemma") return "Vemma";
  return text
    .toLowerCase()
    .replace(/(^|[\s'-])\p{L}/gu, (match) => match.toUpperCase());
};

const isWijkName = (value) => {
  const text = cleanText(value);
  if (!text || text.length > 24) return false;
  if (/^wijk\s*\d+$/i.test(text)) return false;
  if (/^\d+(\.\d+)?$/.test(text)) return false;
  if (["verander mij", "laat mij staan!!!!", "post"].includes(text.toLowerCase())) {
    return false;
  }
  return looksLikeName(text);
};

const readWijkLabels = (sheet, headerRow = [], headerIndex = 0) => {
  const labels = [...DEFAULT_WIJK_LABELS];
  const headerCols = headerRow.map((cell) => normalizeHeader(cell));
  let column = headerCols.findIndex((name) => name.includes("verander"));
  if (column < 0) {
    column = [25, 24, 23].find((index) => {
      const cell = sheet[XLSX.utils.encode_cell({ r: headerIndex + 1, c: index })];
      return isWijkName(cell?.w || cell?.v);
    });
  }
  if (column == null || column < 0) return labels;

  for (let index = 0; index < 6; index += 1) {
    const cell = sheet[XLSX.utils.encode_cell({ r: headerIndex + 1 + index, c: column })];
    const value = prettyLabel(cell?.w || cell?.v);
    if (isWijkName(value)) labels[index] = value;
  }
  return labels;
};

const mapRow = (row, columns, werkjaar, wijkLabels) => {
  const get = (key) => {
    const column = columns[key];
    return column == null ? "" : row[column];
  };

  const familienaam = cleanText(get("familienaam"));
  const voornaam = cleanText(get("voornaam"));
  if (!looksLikeName(familienaam) || !looksLikeName(voornaam)) return null;
  if (["familienaam", "jongens"].includes(familienaam.toLowerCase())) return null;

  const geboortedatum =
    excelSerialToDate(get("geboortedatum")) ||
    (toInt(get("geboortejaar")) &&
    toInt(get("geboortemaand")) &&
    toInt(get("geboortedag"))
      ? `${toInt(get("geboortejaar"))}-${String(toInt(get("geboortemaand"))).padStart(2, "0")}-${String(toInt(get("geboortedag"))).padStart(2, "0")}`
      : null);
  const geboortejaar =
    toInt(get("geboortejaar")) ||
    (geboortedatum ? Number(geboortedatum.slice(0, 4)) : null);
  const geboortemaand =
    toInt(get("geboortemaand")) ||
    (geboortedatum ? Number(geboortedatum.slice(5, 7)) : null);
  const geboortedag =
    toInt(get("geboortedag")) ||
    (geboortedatum ? Number(geboortedatum.slice(8, 10)) : null);

  const straat = cleanText(get("straat"));
  const nummer = cleanText(get("nummer")).replace(/\.0$/, "");
  const computedGroep = groepFromBirthYear(geboortejaar, werkjaar);
  const excelGroep = cleanText(get("groep")).replace(/\.0$/, "");
  const groep =
    computedGroep ||
    (excelGroep === "16" || excelGroep === "+16"
      ? "+16"
      : ["-9", "-12", "-16"].includes(excelGroep)
        ? excelGroep
        : "");

  const knownWijken = new Set(
    [...wijkLabels, "Post"].map((name) => name.toLowerCase()),
  );
  const excelWijk = prettyLabel(get("wijk"));
  const computedWijk = wijkFromStreet(straat, nummer, wijkLabels);
  const wijk =
    excelWijk && knownWijken.has(excelWijk.toLowerCase())
      ? excelWijk
      : computedWijk;

  const rawStatus = normalizeStatus(get("status"));
  const status = rawStatus || "lid";

  return {
    status: status.slice(0, 32),
    familienaam: clip(familienaam, 120),
    voornaam: clip(voornaam, 120),
    straat: clip(straat, 160),
    nummer: clip(nummer, 32),
    postcode: normalizePostcode(get("postcode")),
    gemeente: clip(get("gemeente"), 120),
    telefoon: formatPhone(get("telefoon")).slice(0, 40),
    gsmLid: formatPhone(get("gsmLid")).slice(0, 40),
    gsm: formatPhone(get("gsm")).slice(0, 40),
    gsm2: formatPhone(get("gsm2")).slice(0, 40),
    email: clip(get("email").toString().toLowerCase(), 190),
    email2: clip(get("email2").toString().toLowerCase(), 190),
    geslacht: normalizeGeslacht(get("geslacht")),
    geboortejaar,
    geboortemaand,
    geboortedag,
    geboortedatum,
    leeftijd:
      toInt(get("leeftijd")) ||
      (geboortedatum
        ? Math.max(
            0,
            Math.floor(
              (Date.now() - new Date(`${geboortedatum}T00:00:00`).getTime()) /
                (365.25 * 24 * 60 * 60 * 1000),
            ),
          )
        : null),
    groep: clip(groep, 16),
    wijk: clip(wijk, 64),
    gdprKlj: clip(normalizeJaNee(get("gdprKlj")), 16),
    gdprNationaal: clip(normalizeJaNee(get("gdprNationaal")), 16),
    opmerkingen: cleanText(get("opmerkingen")),
  };
};

export const parseLedenlijstWorkbook = (buffer, { filename = "", werkjaar } = {}) => {
  const workbook = XLSX.read(buffer, {
    type: "buffer",
    cellDates: false,
    raw: true,
  });

  const sheetName = pickSheetName(workbook);
  const sheet = workbook.Sheets[sheetName];
  if (!sheet) {
    throw new Error("Geen bruikbaar blad gevonden in de Excel.");
  }

  const rows = XLSX.utils.sheet_to_json(sheet, {
    header: 1,
    defval: "",
    raw: true,
    blankrows: false,
  });

  if (!rows.length) {
    throw new Error("De Excel is leeg.");
  }

  const headerIndex = findHeaderRow(rows);
  const headerRow = rows[headerIndex] || [];
  const columns = {};
  headerRow.forEach((cell, index) => {
    const field = HEADER_ALIASES[normalizeHeader(cell)];
    if (field && columns[field] == null) columns[field] = index;
  });

  if (columns.status == null) {
    const statusIndex = headerRow.findIndex((cell, index) => {
      if (cleanText(cell)) return false;
      return rows.slice(headerIndex + 1).some((row) => {
        const value = normalizeStatus(row?.[index]);
        return ["lid", "stop", "bet", "kbc"].includes(value);
      });
    });
    if (statusIndex >= 0) columns.status = statusIndex;
  }

  if (columns.familienaam == null || columns.voornaam == null) {
    throw new Error(
      "Kolommen Familienaam en Voornaam ontbreken. Gebruik het Algemeen-blad van de ledenlijst.",
    );
  }

  const resolvedWerkjaar =
    Number(werkjaar) ||
    werkjaarFromFilename(filename) ||
    getCurrentWerkjaar();
  const wijkLabels = readWijkLabels(sheet, headerRow, headerIndex);

  const leden = rows
    .slice(headerIndex + 1)
    .map((row) => mapRow(row, columns, resolvedWerkjaar, wijkLabels))
    .filter(Boolean);

  if (leden.length === 0) {
    throw new Error("Er werden geen leden gevonden in de Excel.");
  }

  return {
    werkjaar: resolvedWerkjaar,
    sheetName,
    leden,
  };
};
