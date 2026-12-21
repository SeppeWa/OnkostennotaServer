// Stuurt een testmail via dezelfde weg als de server (Gmail API of SMTP).
// Gebruik: npm run mail:test -- jouw@adres.be
import "../config/env.js";
import { getMailMethod, sendMail } from "../config/mail.js";

const to = process.argv[2];
if (!to) {
  console.error("Gebruik: npm run mail:test -- jouw@adres.be");
  process.exit(1);
}

const method = getMailMethod();
if (method === "geen") {
  console.error("Geen mail ingesteld: zet GMAIL_* (of SMTP_*) in .env.");
  process.exit(1);
}

try {
  await sendMail({
    to,
    subject: "Testmail Onkostennota",
    text: `Deze testmail werd verstuurd via ${method}.`,
    html: `<p>Deze testmail werd verstuurd via <strong>${method}</strong>.</p>`,
  });
  console.log(`✅ Testmail verstuurd naar ${to} via ${method}.`);
} catch (err) {
  console.error(`❌ Verzenden via ${method} mislukt:`, err.message);
  process.exit(1);
}
