// Thin wrapper around @vercel/postgres so every api/ file imports one thing
// instead of re-establishing a connection pattern each time.
//
// SETUP (one-time):
//   1. In the Vercel dashboard: Storage tab -> Create Database -> Postgres.
//      Attach it to this project. Vercel adds the POSTGRES_* env vars
//      automatically — nothing to copy/paste by hand.
//   2. Run schema.sql once, either by pasting it into the Vercel Postgres
//      query console, or via `psql "$POSTGRES_URL" -f schema.sql` locally.
//   3. `npm install @vercel/postgres` in the project root.
//
// That's the whole setup — no separate service to sign up for, no
// connection string to manage by hand.

import { sql } from "@vercel/postgres";

export { sql };
