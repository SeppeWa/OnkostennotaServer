import nodemailer from "nodemailer";
import { getOptionalEnv } from "./env.js";

export const getFrontendUrl = () =>
  getOptionalEnv("FRONTEND_URL", "http://localhost:5173").replace(/\/$/, "");

export const isMailConfigured = () =>
  Boolean(
    getOptionalEnv("SMTP_HOST") &&
      getOptionalEnv("SMTP_USER") &&
      getOptionalEnv("SMTP_PASS"),
  );

const createTransport = () => {
  const port = Number(getOptionalEnv("SMTP_PORT", "587"));

  return nodemailer.createTransport({
    host: getOptionalEnv("SMTP_HOST"),
    port,
    secure: getOptionalEnv("SMTP_SECURE") === "true" || port === 465,
    auth: {
      user: getOptionalEnv("SMTP_USER"),
      pass: getOptionalEnv("SMTP_PASS"),
    },
  });
};

export const sendPasswordResetMail = async ({ to, naam, resetUrl }) => {
  if (!isMailConfigured()) {
    console.log(
      `[wachtwoord-reset] SMTP is niet ingesteld. Resetlink voor ${to}: ${resetUrl}`,
    );
    return { delivered: false };
  }

  const from = getOptionalEnv("SMTP_FROM", getOptionalEnv("SMTP_USER"));
  const transporter = createTransport();
  const greeting = naam ? `Hallo ${naam},` : "Hallo,";

  await transporter.sendMail({
    from,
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
      <p>${greeting}</p>
      <p>We kregen een verzoek om je wachtwoord opnieuw in te stellen.</p>
      <p>
        <a href="${resetUrl}">Klik hier om een nieuw wachtwoord te kiezen</a>
      </p>
      <p>Deze link is 1 uur geldig. Heb jij dit niet aangevraagd? Dan mag je deze mail negeren.</p>
    `,
  });

  return { delivered: true };
};
