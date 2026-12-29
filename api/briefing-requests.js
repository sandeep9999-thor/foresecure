// Briefing Requests — the leads that come in from the "Request a briefing"
// form. Anyone can submit (POST), but only your team can view the list (GET,
// gated by the same ADVISORY_PASSWORD you already use for Special Advisories).
//
// Stored in your Neon (Postgres) database in a "briefing_requests" table that
// is created automatically on first use. (This used to live in Upstash Redis;
// that database was uninstalled, so earlier requests are gone.)
import { randomUUID } from "crypto";
import { sql } from "../lib/neon.js";

const MAX_ITEMS = 500;

let ready = null;
function ensureSchema() {
  if (!ready) {
    ready = (async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS briefing_requests (
          id           TEXT PRIMARY KEY,
          first_name   TEXT NOT NULL,
          last_name    TEXT NOT NULL,
          phone        TEXT NOT NULL,
          email        TEXT NOT NULL,
          organization TEXT NOT NULL,
          designation  TEXT NOT NULL,
          message      TEXT,
          submitted_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )`;
    })().catch((err) => { ready = null; throw err; });
  }
  return ready;
}

function toItem(r) {
  return {
    id: r.id,
    firstName: r.first_name,
    lastName: r.last_name,
    phone: r.phone,
    email: r.email,
    organization: r.organization,
    designation: r.designation,
    message: r.message,
    submittedAt: new Date(r.submitted_at).toISOString(),
  };
}

export default async function handler(req, res) {
  try {
    if (req.method === "GET") {
      const { password } = req.query || {};
      if (!process.env.ADVISORY_PASSWORD || password !== process.env.ADVISORY_PASSWORD) {
        return res.status(401).json({ error: "Incorrect password." });
      }
      await ensureSchema();
      const rows = await sql`SELECT * FROM briefing_requests ORDER BY submitted_at DESC LIMIT ${MAX_ITEMS}`;
      return res.status(200).json({ items: rows.map(toItem) });
    }

    if (req.method === "POST") {
      const { firstName, lastName, phone, email, organization, designation, message, website } = req.body || {};

      // Honeypot: real visitors never see or fill this field. If it has a
      // value, silently pretend to succeed rather than telling a bot it
      // tripped a filter.
      if (website) {
        return res.status(200).json({ ok: true });
      }

      if (!firstName || !lastName || !phone || !email || !organization || !designation) {
        return res.status(400).json({ error: "Please fill in all required fields." });
      }
      if (!email.includes("@")) {
        return res.status(400).json({ error: "Please enter a valid email address." });
      }

      await ensureSchema();
      await sql`
        INSERT INTO briefing_requests
          (id, first_name, last_name, phone, email, organization, designation, message)
        VALUES (
          ${randomUUID()},
          ${firstName.trim()},
          ${lastName.trim()},
          ${phone.trim()},
          ${email.trim()},
          ${organization.trim()},
          ${designation.trim()},
          ${(message || "").trim() || null}
        )`;
      await sql`
        DELETE FROM briefing_requests
        WHERE id NOT IN (SELECT id FROM briefing_requests ORDER BY submitted_at DESC LIMIT ${MAX_ITEMS})`;

      return res.status(200).json({ ok: true });
    }

    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "Method not allowed." });
  } catch (err) {
    console.error("api/briefing-requests:", err);
    return res.status(500).json({ error: "That couldn't be saved right now. Try again in a moment." });
  }
}
