// Eenmalig: haalt een Gmail refresh token op voor GMAIL_REFRESH_TOKEN.
// Gebruik: zet GMAIL_CLIENT_ID en GMAIL_CLIENT_SECRET in .env, dan `npm run gmail:auth`.
import crypto from "node:crypto";
import http from "node:http";
import "../config/env.js";
import { getRequiredEnv } from "../config/env.js";

const SCOPE = "https://www.googleapis.com/auth/gmail.send";
const clientId = getRequiredEnv("GMAIL_CLIENT_ID");
const clientSecret = getRequiredEnv("GMAIL_CLIENT_SECRET");
const state = crypto.randomBytes(16).toString("hex");

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname !== "/") {
    res.writeHead(404).end();
    return;
  }

  const finish = (status, message) => {
    res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
    res.end(message);
    server.close();
  };

  if (url.searchParams.get("state") !== state) {
    return finish(400, "Ongeldige state. Start het script opnieuw.");
  }
  if (url.searchParams.get("error")) {
    console.error("Google weigerde toegang:", url.searchParams.get("error"));
    return finish(400, "Toegang geweigerd. Zie de terminal.");
  }

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: url.searchParams.get("code") || "",
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
  });
  const body = await response.json();

  if (!body.refresh_token) {
    console.error("Geen refresh token ontvangen:", body);
    return finish(500, "Mislukt. Zie de terminal.");
  }

  console.log("\n✅ Gelukt. Zet deze variabele in .env én op Railway:\n");
  console.log(`GMAIL_REFRESH_TOKEN=${body.refresh_token}\n`);
  finish(200, "Gelukt! Je mag dit venster sluiten en teruggaan naar de terminal.");
});

let redirectUri;
server.listen(0, "127.0.0.1", () => {
  redirectUri = `http://127.0.0.1:${server.address().port}`;
  const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authUrl.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: SCOPE,
    access_type: "offline",
    prompt: "consent",
    state,
  });

  console.log("Open deze link en log in met het Gmail-account dat de mails verstuurt:\n");
  console.log(`${authUrl}\n`);
  console.log("Wachten op Google...");
});
