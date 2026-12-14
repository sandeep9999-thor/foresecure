// Vercel serverless function — manage employee work locations.
//   GET    /api/employees            -> { items }
//   POST   /api/employees  { name, email, location, radiusKm? } -> { items }
//   DELETE /api/employees  { id }    -> { items }
// Every request needs the admin password in the "x-admin-password" header
// (a header rather than a query string, so it never lands in access logs).
import { listEmployees, addEmployee, removeEmployee } from "../lib/store.js";
import { geocode } from "../lib/geo.js";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DEFAULT_RADIUS_KM = 50;

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  const expected = process.env.ADMIN_PASSWORD;
  if (!expected) {
    return res.status(500).json({ error: "ADMIN_PASSWORD is not set on the server." });
  }
  if (req.headers["x-admin-password"] !== expected) {
    return res.status(401).json({ error: "That password wasn't accepted." });
  }

  try {
    if (req.method === "GET") {
      return res.status(200).json({ items: await listEmployees() });
    }

    if (req.method === "POST") {
      const body = req.body || {};
      const name = String(body.name || "").trim();
      const email = String(body.email || "").trim().toLowerCase();
      const location = String(body.location || "").trim();
      const radiusKm = body.radiusKm === "" || body.radiusKm == null
        ? DEFAULT_RADIUS_KM
        : Number(body.radiusKm);

      if (!name || !location) {
        return res.status(400).json({ error: "Name and work location are both required." });
      }
      if (!EMAIL_RE.test(email)) {
        return res.status(400).json({ error: `"${body.email || ""}" isn't a valid email address.` });
      }
      if (!Number.isFinite(radiusKm) || radiusKm < 1 || radiusKm > 500) {
        return res.status(400).json({ error: "Radius must be between 1 and 500 km." });
      }

      const existing = await listEmployees();
      if (existing.some((e) => e.email === email)) {
        return res.status(409).json({ error: `${email} is already registered. Remove it first to change the location.` });
      }

      const place = await geocode(location);
      if (!place) {
        return res.status(422).json({
          error: `Couldn't find "${location}" on the map. Add the city and country, e.g. "Whitefield, Bengaluru, India".`,
        });
      }

      await addEmployee({
        name, email, location, radiusKm,
        resolvedLocation: place.label,
        lat: place.lat, lng: place.lng,
      });
      return res.status(200).json({ items: await listEmployees() });
    }

    if (req.method === "DELETE") {
      const id = String((req.body || {}).id || "");
      if (!id) return res.status(400).json({ error: "Missing employee id." });
      await removeEmployee(id);
      return res.status(200).json({ items: await listEmployees() });
    }

    res.setHeader("Allow", "GET, POST, DELETE");
    return res.status(405).json({ error: "Method not allowed." });
  } catch (err) {
    console.error("api/employees:", err);
    return res.status(500).json({ error: "The employee list couldn't be reached. Try again in a moment." });
  }
}
