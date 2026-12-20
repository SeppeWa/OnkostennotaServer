import ical from "node-ical";
import "../config/env.js";

const CACHE_MS = 5 * 60 * 1000;
const LOOKBACK_MONTHS = 6;
const LOOKAHEAD_MONTHS = 12;
const MAX_EVENTS = 500;

const getCalendarWindow = (now = new Date()) => ({
  start: new Date(now.getFullYear(), now.getMonth() - LOOKBACK_MONTHS, 1),
  end: new Date(
    now.getFullYear(),
    now.getMonth() + LOOKAHEAD_MONTHS + 1,
    0,
    23,
    59,
    59,
    999,
  ),
});

let cache = {
  expiresAt: 0,
  payload: null,
};

const decodeCalendarId = (value) => {
  const raw = (value || "").trim();
  if (!raw) return "";

  try {
    const fromUrl = new URL(raw);
    const cid = fromUrl.searchParams.get("cid");
    if (cid) {
      const padded = cid + "=".repeat((4 - (cid.length % 4)) % 4);
      return Buffer.from(padded, "base64").toString("utf8").trim();
    }

    const src = fromUrl.searchParams.get("src");
    if (src) return decodeURIComponent(src).trim();
  } catch {
    // not a URL, treat as calendar id
  }

  return raw;
};

const buildPublicIcsUrl = (calendarId) =>
  `https://calendar.google.com/calendar/ical/${encodeURIComponent(calendarId)}/public/basic.ics`;

const getCalendarConfig = () => {
  const explicitIcsUrl = (process.env.GOOGLE_CALENDAR_ICS_URL || "").trim();
  const apiKey = (process.env.GOOGLE_CALENDAR_API_KEY || "").trim();
  const calendarId = decodeCalendarId(
    process.env.GOOGLE_CALENDAR_ID || process.env.GOOGLE_CALENDAR_URL || "",
  );
  const calendarUrl = (process.env.GOOGLE_CALENDAR_URL || "").trim();
  const icsUrl = explicitIcsUrl || (calendarId ? buildPublicIcsUrl(calendarId) : "");

  return {
    icsUrl,
    apiKey,
    calendarId,
    calendarUrl:
      calendarUrl ||
      (calendarId
        ? `https://calendar.google.com/calendar/embed?src=${encodeURIComponent(calendarId)}&ctz=Europe/Brussels`
        : ""),
    configured: Boolean(icsUrl || (apiKey && calendarId)),
  };
};

const isAllDayDate = (value) => {
  if (!value) return false;
  if (value.dateOnly || value.isDate) return true;
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
};

const toDate = (value) => {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const serializeEvent = ({
  id,
  title,
  start,
  end,
  location,
  url,
  allDay,
}) => ({
  id,
  title: title || "Activiteit",
  start: start ? start.toISOString() : null,
  end: end ? end.toISOString() : null,
  location: location || "",
  url: url || "",
  allDay: Boolean(allDay),
});

const parseLimit = (value) => {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed) || parsed <= 0) return null;
  return Math.min(parsed, MAX_EVENTS);
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const isTransientFetchError = (err) => {
  const code = err?.cause?.code || err?.code;
  return (
    code === "UND_ERR_CONNECT_TIMEOUT" ||
    code === "ETIMEDOUT" ||
    code === "ECONNRESET" ||
    code === "EAI_AGAIN" ||
    err?.name === "TimeoutError"
  );
};

const fetchExternal = async (url, options = {}) => {
  let lastError;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await fetch(url, {
        ...options,
        signal: AbortSignal.timeout(12_000),
      });
    } catch (err) {
      lastError = err;
      if (attempt === 1 || !isTransientFetchError(err)) throw err;
      await sleep(250);
    }
  }

  throw lastError;
};

const fetchFromGoogleApi = async (calendarId, apiKey) => {
  const window = getCalendarWindow();
  const params = new URLSearchParams({
    key: apiKey,
    timeMin: window.start.toISOString(),
    timeMax: window.end.toISOString(),
    maxResults: String(MAX_EVENTS),
    singleEvents: "true",
    orderBy: "startTime",
  });

  const response = await fetchExternal(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events?${params}`,
  );

  if (!response.ok) {
    throw new Error(`Google Calendar API gaf ${response.status} terug`);
  }

  const data = await response.json();

  return (data.items || [])
    .map((item) => {
      const startValue = item.start?.dateTime || item.start?.date;
      const endValue = item.end?.dateTime || item.end?.date;
      return serializeEvent({
        id: item.id,
        title: item.summary,
        start: toDate(startValue),
        end: toDate(endValue),
        location: item.location,
        url: item.htmlLink,
        allDay: Boolean(item.start?.date && !item.start?.dateTime),
      });
    })
    .filter((item) => item.start)
    .slice(0, MAX_EVENTS);
};

const overlapsWindow = (start, end, rangeStart, rangeEnd) => {
  if (!start || start > rangeEnd) return false;
  const eventEnd = end && end > start ? end : start;
  return eventEnd >= rangeStart;
};

const collectIcsOccurrences = (event, rangeStart, rangeEnd) => {
  const occurrences = [];
  const start = toDate(event.start);
  const end = toDate(event.end);
  const duration = start && end ? end.getTime() - start.getTime() : 0;
  const allDay = isAllDayDate(event.start) || event.datetype === "date";

  if (event.rrule) {
    const dates = event.rrule.between(rangeStart, rangeEnd, true);
    const excluded = new Set(
      Object.values(event.exdate || {}).map((value) => toDate(value)?.getTime()),
    );

    for (const date of dates) {
      const occurrenceStart = toDate(date);
      if (!occurrenceStart || excluded.has(occurrenceStart.getTime())) continue;
      occurrences.push({
        start: occurrenceStart,
        end: duration ? new Date(occurrenceStart.getTime() + duration) : null,
        allDay,
        title: event.summary,
        location: event.location,
        url: event.url,
        id: `${event.uid}-${occurrenceStart.toISOString()}`,
      });
    }

    for (const recurrence of Object.values(event.recurrences || {})) {
      const recurrenceStart = toDate(recurrence.start);
      if (
        !recurrenceStart ||
        !overlapsWindow(recurrenceStart, toDate(recurrence.end), rangeStart, rangeEnd)
      ) {
        continue;
      }
      occurrences.push({
        start: recurrenceStart,
        end: toDate(recurrence.end),
        allDay: isAllDayDate(recurrence.start) || recurrence.datetype === "date",
        title: recurrence.summary || event.summary,
        location: recurrence.location || event.location,
        url: recurrence.url || event.url,
        id: `${event.uid}-${recurrenceStart.toISOString()}`,
      });
    }

    return occurrences;
  }

  if (!overlapsWindow(start, end, rangeStart, rangeEnd)) return occurrences;

  occurrences.push({
    start,
    end,
    allDay,
    title: event.summary,
    location: event.location,
    url: event.url,
    id: event.uid || start.toISOString(),
  });

  return occurrences;
};

const fetchFromIcs = async (icsUrl) => {
  const preview = await fetchExternal(icsUrl, {
    headers: { "User-Agent": "OnkostenPlanner/1.0" },
  });

  if (preview.status === 404) {
    const error = new Error("CALENDAR_NOT_PUBLIC");
    error.code = "CALENDAR_NOT_PUBLIC";
    throw error;
  }

  if (!preview.ok) {
    throw new Error(`Google iCal-feed gaf ${preview.status} terug`);
  }

  const body = await preview.text();
  const events = ical.sync.parseICS(body);
  const { start: rangeStart, end: rangeEnd } = getCalendarWindow();
  const now = new Date();

  const collected = Object.values(events)
    .filter((event) => event?.type === "VEVENT")
    .flatMap((event) => {
      try {
        return collectIcsOccurrences(event, rangeStart, rangeEnd);
      } catch (err) {
        console.warn("Agenda-item overgeslagen:", event?.summary, err?.message);
        return [];
      }
    })
    .sort((a, b) => a.start.getTime() - b.start.getTime());

  const nowIndex = collected.findIndex((event) => event.start >= now);
  const anchor = nowIndex === -1 ? collected.length : nowIndex;
  const sliceStart = Math.max(0, anchor - Math.floor(MAX_EVENTS / 4));

  return collected.slice(sliceStart, sliceStart + MAX_EVENTS).map(serializeEvent);
};

export const getUpcomingCalendarEvents = async (req, res) => {
  const config = getCalendarConfig();

  if (!config.configured) {
    return res.json({
      configured: false,
      calendarUrl: "",
      events: [],
    });
  }

  const limit = parseLimit(req.query.limit);
  const respond = (payload) => {
    const events = limit
      ? payload.events
          .filter((event) => {
            const end = event.end ? new Date(event.end) : new Date(event.start);
            return end >= new Date();
          })
          .slice(0, limit)
      : payload.events;

    return res.json({
      ...payload,
      events,
    });
  };

  if (cache.payload && Date.now() < cache.expiresAt) {
    return respond(cache.payload);
  }

  try {
    const events =
      config.apiKey && config.calendarId
        ? await fetchFromGoogleApi(config.calendarId, config.apiKey)
        : await fetchFromIcs(config.icsUrl);

    const payload = {
      configured: true,
      calendarUrl: config.calendarUrl,
      events,
    };
    cache = {
      expiresAt: Date.now() + CACHE_MS,
      payload,
    };

    respond(payload);
  } catch (err) {
    console.error("Google Agenda laden mislukt:", err);
    if (err.code === "CALENDAR_NOT_PUBLIC") {
      return res.status(502).json({
        message:
          "Deze agenda is nog niet openbaar. Zet in Google Agenda 'Beschikbaar maken voor publiek' aan, of plak het geheime iCal-adres (eindigt op /basic.ics).",
      });
    }
    res.status(500).json({ message: "Kon de Google Agenda niet laden." });
  }
};
