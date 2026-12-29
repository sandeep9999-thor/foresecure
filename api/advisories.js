// Special Advisories — visible to everyone, but only publishable by whoever
// knows ADVISORY_PASSWORD (set in Vercel → Project → Settings → Environment
// Variables; give it to your host/handlers only).
//
// Stored in your Neon (Postgres) database in an "advisories" table that is
// created automatically on first use. (This used to live in Upstash Redis; that
// database was uninstalled, so the old advisories are gone.)
import { randomUUID } from "crypto";
import { sql } from "../lib/neon.js";

const MAX_ITEMS = 60;
const VALID_REGIONS = ["APAC", "INDIA", "EMEA", "AMERICAS"];
const VALID_RISKS = ["HIGH", "MEDIUM", "LOW"];

let ready = null;
function ensureSchema() {
  if (!ready) {
    ready = (async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS advisories (
          id                 TEXT PRIMARY KEY,
          title              TEXT NOT NULL,
          description        TEXT,
          impact             TEXT,
          risk               TEXT NOT NULL,
          incident_type      TEXT NOT NULL,
          region             TEXT NOT NULL,
          location_name      TEXT,
          mass_communication BOOLEAN NOT NULL DEFAULT false,
          source             TEXT NOT NULL,
          url                TEXT,
          published_at       TIMESTAMPTZ NOT NULL,
          created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
        )`;
    })().catch((err) => { ready = null; throw err; });
  }
  return ready;
}

// Same shape the website has always received from this endpoint.
function toItem(r) {
  return {
    id: r.id,
    title: r.title,
    description: r.description,
    impact: r.impact,
    risk: r.risk,
    incidentType: r.incident_type,
    region: r.region,
    location: r.location_name ? { name: r.location_name } : null,
    massCommunication: r.mass_communication,
    source: r.source,
    url: r.url,
    publishedAt: new Date(r.published_at).toISOString(),
  };
}

async function listItems() {
  await ensureSchema();
  const rows = await sql`SELECT * FROM advisories ORDER BY created_at DESC LIMIT ${MAX_ITEMS}`;
  return rows.map(toItem);
}

export default async function handler(req, res) {
  try {
    if (req.method === "GET") {
      return res.status(200).json({ items: await listItems() });
    }

    if (req.method === "POST") {
      const { password, title, description, impact, risk, incidentType, region, location, dateTime, massCommunication, source, url } = req.body || {};

      if (!process.env.ADVISORY_PASSWORD) {
        return res.status(500).json({ error: "Publishing isn't configured yet — ADVISORY_PASSWORD is missing." });
      }
      if (!password || password !== process.env.ADVISORY_PASSWORD) {
        return res.status(401).json({ error: "Incorrect publishing password." });
      }
      if (!title || !title.trim()) {
        return res.status(400).json({ error: "A headline is required." });
      }

      // dateTime comes from a <input type="datetime-local"> (local time, no
      // timezone) — fall back to "now" if left blank.
      const parsedDate = dateTime ? new Date(dateTime) : new Date();
      const publishedAt = isNaN(parsedDate.getTime()) ? new Date().toISOString() : parsedDate.toISOString();

      await ensureSchema();
      await sql`
        INSERT INTO advisories
          (id, title, description, impact, risk, incident_type, region, location_name,
           mass_communication, source, url, published_at)
        VALUES (
          ${randomUUID()},
          ${title.trim()},
          ${(description || "").trim() || null},
          ${(impact || "").trim() || null},
          ${VALID_RISKS.includes(risk) ? risk : "HIGH"},
          ${(incidentType || "Crisis").trim() || "Crisis"},
          ${VALID_REGIONS.includes(region) ? region : "APAC"},
          ${location && location.trim() ? location.trim() : null},
          ${massCommunication === "yes"},
          ${(source || "Special Advisory").trim() || "Special Advisory"},
          ${(url || "").trim() || null},
          ${publishedAt}
        )`;
      // Keep only the newest MAX_ITEMS, as before.
      await sql`
        DELETE FROM advisories
        WHERE id NOT IN (SELECT id FROM advisories ORDER BY created_at DESC LIMIT ${MAX_ITEMS})`;

      return res.status(200).json({ items: await listItems() });
    }

    if (req.method === "DELETE") {
      const { password, id } = req.body || {};

      if (!process.env.ADVISORY_PASSWORD) {
        return res.status(500).json({ error: "Deletion isn't configured yet — ADVISORY_PASSWORD is missing." });
      }
      if (!password || password !== process.env.ADVISORY_PASSWORD) {
        return res.status(401).json({ error: "Incorrect password." });
      }
      if (!id) {
        return res.status(400).json({ error: "Missing advisory id." });
      }

      await ensureSchema();
      await sql`DELETE FROM advisories WHERE id = ${String(id)}`;
      return res.status(200).json({ items: await listItems() });
    }

    res.setHeader("Allow", "GET, POST, DELETE");
    return res.status(405).json({ error: "Method not allowed." });
  } catch (err) {
    console.error("api/advisories:", err);
    return res.status(500).json({ error: "The advisories couldn't be reached. Try again in a moment." });
  }
}
