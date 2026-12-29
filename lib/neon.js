// One shared Neon (Postgres) client for the API files that keep their data in
// the database. Vercel's Neon integration provides DATABASE_URL (POSTGRES_URL is
// an alias). Tables are created on first use by each file, so there is nothing
// to set up by hand.
import { neon } from "@neondatabase/serverless";

export const sql = neon(process.env.DATABASE_URL || process.env.POSTGRES_URL);
