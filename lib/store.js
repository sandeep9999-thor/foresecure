// Employee records and the "already emailed" log, kept in your Neon
// (Postgres) database — the same one the rest of the site uses.
//
// The two tables are created automatically the first time this runs, so
// there is nothing to set up by hand.
import { neon } from "@neondatabase/serverless";
import { randomUUID } from "node:crypto";

// Vercel's Neon integration provides DATABASE_URL (and POSTGRES_URL as an alias).
const sql = neon(process.env.DATABASE_URL || process.env.POSTGRES_URL);

let ready = null;
function ensureSchema() {
  if (!ready) {
    ready = (async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS employees (
          id                TEXT PRIMARY KEY,
          name              TEXT NOT NULL,
          email             TEXT NOT NULL UNIQUE,
          location          TEXT NOT NULL,
          resolved_location TEXT,
          lat               DOUBLE PRECISION NOT NULL,
          lng               DOUBLE PRECISION NOT NULL,
          radius_km         DOUBLE PRECISION NOT NULL DEFAULT 50,
          created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
        )`;
      await sql`
        CREATE TABLE IF NOT EXISTS alert_sends (
          employee_id TEXT NOT NULL,
          alert_url   TEXT NOT NULL,
          sent_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
          PRIMARY KEY (employee_id, alert_url)
        )`;
      // Sent-log rows only need to outlive the feed's 18h window. Clearing
      // anything older than 48h keeps the table small.
      await sql`DELETE FROM alert_sends WHERE sent_at < now() - interval '48 hours'`;
    })().catch((err) => { ready = null; throw err; });
  }
  return ready;
}

const toEmployee = (r) => ({
  id: r.id,
  name: r.name,
  email: r.email,
  location: r.location,
  resolvedLocation: r.resolved_location,
  lat: Number(r.lat),
  lng: Number(r.lng),
  radiusKm: Number(r.radius_km),
  createdAt: r.created_at,
});

export async function listEmployees() {
  await ensureSchema();
  const rows = await sql`SELECT * FROM employees ORDER BY lower(name)`;
  return rows.map(toEmployee);
}

export async function addEmployee(d) {
  await ensureSchema();
  const id = randomUUID();
  await sql`
    INSERT INTO employees (id, name, email, location, resolved_location, lat, lng, radius_km)
    VALUES (${id}, ${d.name}, ${d.email}, ${d.location}, ${d.resolvedLocation}, ${d.lat}, ${d.lng}, ${d.radiusKm})`;
  return { id, ...d };
}

export async function removeEmployee(id) {
  await ensureSchema();
  await sql`DELETE FROM employees WHERE id = ${id}`;
  await sql`DELETE FROM alert_sends WHERE employee_id = ${id}`;
}

// Claims the right to send this alert to this employee. Returns false if it was
// already sent (or an overlapping run claimed it first). Claiming BEFORE
// sending is what prevents duplicate emails.
export async function claimSend(employeeId, alertUrl) {
  await ensureSchema();
  const rows = await sql`
    INSERT INTO alert_sends (employee_id, alert_url) VALUES (${employeeId}, ${alertUrl})
    ON CONFLICT DO NOTHING
    RETURNING 1 AS claimed`;
  return rows.length > 0;
}

// Gives the claim back when the email failed, so the next run retries it.
export async function releaseSend(employeeId, alertUrl) {
  await sql`DELETE FROM alert_sends WHERE employee_id = ${employeeId} AND alert_url = ${alertUrl}`;
}
