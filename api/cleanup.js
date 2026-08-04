// GET /api/cleanup
//
// Deletes anything older than the retention window. Run automatically once a
// day by Vercel Cron (configured in vercel.json) — nothing to do manually.
//
// WHY THIS EXISTS: without it, the events table grows forever. At this
// product's volume (a few hundred rows a day at most) that would take years
// to matter, but "store 3 months" was the actual requirement — this is what
// makes that true rather than aspirational. Row count also stays predictable,
// which keeps api/history.js fast indefinitely rather than slowing down
// gradually as the table grows unbounded.

import { sql } from "../lib/db.js";

const RETENTION_DAYS = 90; // ~3 months

export default async function handler(req, res) {
  // Vercel Cron calls this with a header only it can set, so a stray public
  // request can't trigger a bulk delete.
  const isCron = req.headers["x-vercel-cron"] !== undefined;
  if (!isCron && process.env.NODE_ENV === "production") {
    return res.status(403).json({ error: "This endpoint only runs on schedule." });
  }

  try {
    const cutoff = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000);
    const result = await sql`
      DELETE FROM events WHERE published_at < ${cutoff.toISOString()}
    `;
    console.log(`cleanup: removed ${result.rowCount} events older than ${cutoff.toISOString()}`);
    return res.status(200).json({ deleted: result.rowCount, cutoff: cutoff.toISOString() });
  } catch (err) {
    console.error("cleanup: failed —", err.message);
    return res.status(500).json({ error: "Cleanup failed." });
  }
}
