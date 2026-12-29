// GET /api/history
//
// Queries the events table built up by api/news.js over time. This is the
// endpoint that answers "what happened at our Jakarta site last March" —
// api/news.js only ever knows about the live feed's current window.
//
// Query params (all optional):
//   from    ISO date/time — start of range. Default: 30 days ago.
//   to      ISO date/time — end of range.   Default: now.
//   region  APAC | INDIA | EMEA | AMERICAS
//   risk    HIGH | MEDIUM
//   tag     Earthquake | Weather | Security | Disruption | Health | Crisis
//   q       free-text search against the title
//   limit   max rows to return. Default 200, hard-capped at 1000 so one
//           request can't pull the entire 3-month table at once.
//   offset  for paging past the first `limit` rows.
//
// Examples:
//   /api/history?from=2026-04-01&to=2026-04-30&region=APAC
//   /api/history?risk=HIGH&tag=Earthquake&limit=50
//   /api/history?q=Jakarta

import { sql } from "../lib/db.js";

const DAY_MS = 24 * 60 * 60 * 1000;

function parseDate(v, fallback) {
  if (!v) return fallback;
  const d = new Date(v);
  return isNaN(d.getTime()) ? fallback : d;
}

export default async function handler(req, res) {
  try {
    const now = new Date();
    const from = parseDate(req.query.from, new Date(now.getTime() - 30 * DAY_MS));
    const to = parseDate(req.query.to, now);

    const region = ["APAC", "INDIA", "EMEA", "AMERICAS"].includes(req.query.region)
      ? req.query.region
      : null;
    const risk = ["HIGH", "MEDIUM", "LOW"].includes(req.query.risk) ? req.query.risk : null;
    const tag = req.query.tag || null;
    const q = req.query.q ? `%${req.query.q}%` : null;

    const limit = Math.min(Math.max(parseInt(req.query.limit) || 200, 1), 1000);
    const offset = Math.max(parseInt(req.query.offset) || 0, 0);

    // @vercel/postgres's sql tagged template doesn't support conditionally
    // omitting clauses, so unused filters are passed as SQL NULL and the
    // `column = filter OR filter IS NULL` pattern makes them a no-op rather
    // than needing to build the query string by hand.
    const result = await sql`
      SELECT
        url, title, source, tag, risk, region, description,
        location_name, lat, lng, published_at
      FROM events
      WHERE published_at >= ${from.toISOString()}
        AND published_at <= ${to.toISOString()}
        AND (region = ${region} OR ${region}::text IS NULL)
        AND (risk   = ${risk}   OR ${risk}::text   IS NULL)
        AND (tag    = ${tag}    OR ${tag}::text    IS NULL)
        AND (${q}::text IS NULL OR title ILIKE ${q})
      ORDER BY published_at DESC
      LIMIT ${limit} OFFSET ${offset}
    `;

    const countResult = await sql`
      SELECT COUNT(*)::int AS total
      FROM events
      WHERE published_at >= ${from.toISOString()}
        AND published_at <= ${to.toISOString()}
        AND (region = ${region} OR ${region}::text IS NULL)
        AND (risk   = ${risk}   OR ${risk}::text   IS NULL)
        AND (tag    = ${tag}    OR ${tag}::text    IS NULL)
        AND (${q}::text IS NULL OR title ILIKE ${q})
    `;

    res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=30");
    return res.status(200).json({
      from: from.toISOString(),
      to: to.toISOString(),
      total: countResult.rows[0]?.total ?? 0,
      count: result.rows.length,
      limit,
      offset,
      events: result.rows.map((r) => ({
        title: r.title,
        url: r.url,
        source: r.source,
        tag: r.tag,
        risk: r.risk,
        region: r.region,
        description: r.description,
        location: r.lat != null ? { name: r.location_name, lat: r.lat, lng: r.lng } : null,
        publishedAt: r.published_at,
      })),
    });
  } catch (err) {
    console.error("history: query failed —", err.message);
    return res.status(500).json({ error: "Could not query event history." });
  }
}