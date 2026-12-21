import nodemailer from "nodemailer";
import { getOptionalEnv } from "./env.js";

// Verzendvolgorde:
// 1. Gmail API over HTTPS (GMAIL_CLIENT_ID/SECRET/REFRESH_TOKEN). Werkt op Railway,
//    want daar is uitgaand SMTP geblokkeerd buiten het Pro-plan.
// 2. SMTP (SMTP_HOST/USER/PASS), bv. lokaal.
// 3. Niets ingesteld: de resetlink wordt enkel gelogd.

const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GMAIL_SEND_URL =
  "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const REQUEST_TIMEOUT_MS = 15_000;

export const getFrontendUrl = () =>
  getOptionalEnv("FRONTEND_URL", "http://localhost:5173").replace(/\/$/, "");

const isGmailApiConfigured = () =>
  Boolean(
    getOptionalEnv("GMAIL_CLIENT_ID") &&
      getOptionalEnv("GMAIL_CLIENT_SECRET") &&
      getOptionalEnv("GMAIL_REFRESH_TOKEN"),
  );

const isSmtpConfigured = () =>
  Boolean(
    getOptionalEnv("SMTP_HOST") &&
      getOptionalEnv("SMTP_USER") &&
      getOptionalEnv("SMTP_PASS"),
  );

export const isMailConfigured = () => isGmailApiConfigured() || isSmtpConfigured();

export const getMailMethod = () =>
  isGmailApiConfigured() ? "gmail-api" : isSmtpConfigured() ? "smtp" : "geen";

const getFromAddress = () =>
  getOptionalEnv(
    "MAIL_FROM",
    getOptionalEnv(
      "SMTP_FROM",
      getOptionalEnv("GMAIL_USER", getOptionalEnv("SMTP_USER")),
    ),
  );

const postWithTimeout = async (url, options) => {
  const response = await fetch(url, {
    ...options,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const body = await response.json().catch(() => ({}));
  return { response, body };
};

let cachedAccessToken = null;

const getGmailAccessToken = async () => {
  if (cachedAccessToken && cachedAccessToken.expiresAt > Date.now() + 60_000) {
    return cachedAccessToken.token;
  }

  const { response, body } = await postWithTimeout(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: getOptionalEnv("GMAIL_CLIENT_ID"),
      client_secret: getOptionalEnv("GMAIL_CLIENT_SECRET"),
      refresh_token: getOptionalEnv("GMAIL_REFRESH_TOKEN"),
      grant_type: "refresh_token",
    }),
  });

  if (!response.ok || !body.access_token) {
    // invalid_grant = refresh token ingetrokken of verlopen: opnieuw
    // `npm run gmail:auth` draaien en GMAIL_REFRESH_TOKEN vervangen.
    throw new Error(
      `Gmail access token ophalen mislukt (${response.status}): ${
        body.error_description || body.error || "onbekende fout"
      }`,
    );
  }

  cachedAccessToken = {
    token: body.access_token,
    expiresAt: Date.now() + Number(body.expires_in || 3600) * 1000,
  };
  return cachedAccessToken.token;
};

// Bouwt het volledige RFC 822-bericht (headers, UTF-8, text + html) zonder te verzenden.
const buildRawMessage = async (mail) => {
  const composer = nodemailer.createTransport({
    streamTransport: true,
    buffer: true,
    newline: "windows",
  });
  const info = await composer.sendMail(mail);
  return info.message;
};

const sendViaGmailApi = async (mail) => {
  const raw = (await buildRawMessage(mail)).toString("base64url");
  const accessToken = await getGmailAccessToken();

  const { response, body } = await postWithTimeout(GMAIL_SEND_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ raw }),
  });

  if (!response.ok) {
    if (response.status === 401) cachedAccessToken = null;
    throw new Error(
      `Gmail API verzenden mislukt (${response.status}): ${
        body.error?.message || "onbekende fout"
      }`,
    );
  }
};

const sendViaSmtp = async (mail) => {
  const port = Number(getOptionalEnv("SMTP_PORT", "587"));
  const transporter = nodemailer.createTransport({
    host: getOptionalEnv("SMTP_HOST"),
    port,
    secure: getOptionalEnv("SMTP_SECURE") === "true" || port === 465,
    auth: {
      user: getOptionalEnv("SMTP_USER"),
      pass: getOptionalEnv("SMTP_PASS"),
    },
    connectionTimeout: REQUEST_TIMEOUT_MS,
  });
  await transporter.sendMail(mail);
};

export const sendMail = async ({ to, subject, text, html }) => {
  const method = getMailMethod();
  if (method === "geen") return { delivered: false };

  const mail = { from: getFromAddress(), to, subject, text, html };
  if (method === "gmail-api") {
    await sendViaGmailApi(mail);
  } else {
    await sendViaSmtp(mail);
  }
  return { delivered: true, method };
};

const escapeHtml = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

export const sendPasswordResetMail = async ({ to, naam, resetUrl }) => {
  if (!isMailConfigured()) {
    console.log(
      `[wachtwoord-reset] Geen mail ingesteld (Gmail API of SMTP). Resetlink voor ${to}: ${resetUrl}`,
    );
    return { delivered: false };
  }

  const greeting = naam ? `Hallo ${naam},` : "Hallo,";

  return sendMail({
    to,
    subject: "Wachtwoord opnieuw instellen",
    text: [
      greeting,
      "",
      "We kregen een verzoek om je wachtwoord opnieuw in te stellen.",
      "Open deze link om een nieuw wachtwoord te kiezen (1 uur geldig):",
      resetUrl,
      "",
      "Heb jij dit niet aangevraagd? Dan mag je deze mail negeren.",
    ].join("\n"),
    html: `
      <p>${escapeHtml(greeting)}</p>
      <p>We kregen een verzoek om je wachtwoord opnieuw in te stellen.</p>
      <p>
        <a href="${escapeHtml(resetUrl)}">Klik hier om een nieuw wachtwoord te kiezen</a>
      </p>
      <p>Deze link is 1 uur geldig. Heb jij dit niet aangevraagd? Dan mag je deze mail negeren.</p>
    `,
  });
};
