import { sql } from "./db.js";

// Writes every item from a live fetch into the events table, keyed on url so
// re-fetching the same story on the next poll updates it rather than
// duplicating it.
//
// Deliberately fire-and-forget from the caller's point of view: if the
// database is briefly unreachable, the live feed must still work — history
// storage failing should never take down the page people are looking at
// right now. Errors are logged, not thrown.
export async function saveEvents(items) {
  if (!items || items.length === 0) return { saved: 0, failed: 0 };

  let saved = 0;
  let failed = 0;

  // One row at a time rather than a single bulk statement: with @vercel/postgres
  // over HTTP, a single failed row (e.g. a stray null) would otherwise abort
  // the whole batch. This way one bad item can't block the other 29.
  for (const item of items) {
    try {
      await sql`
        INSERT INTO events (
          url, title, source, tag, risk, region, description,
          location_name, lat, lng, published_at
        ) VALUES (
          ${item.url}, ${item.title}, ${item.source}, ${item.tag},
          ${item.risk}, ${item.region}, ${item.description || null},
          ${item.location?.name || null},
          ${item.location?.lat ?? null},
          ${item.location?.lng ?? null},
          ${item.publishedAt}
        )
        ON CONFLICT (url) DO UPDATE SET
          title = EXCLUDED.title,
          risk = EXCLUDED.risk,
          description = EXCLUDED.description
      `;
      saved++;
    } catch (err) {
      failed++;
      console.error("saveEvents: failed to persist", item.url, err.message);
    }
  }

  return { saved, failed };
}
