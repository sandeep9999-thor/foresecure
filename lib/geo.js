// Great-circle distance in km between two { lat, lng } points (haversine).
export function distanceKm(a, b) {
  const R = 6371;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Turns a typed work location ("Whitefield, Bengaluru") into coordinates using
// OpenStreetMap's free Nominatim service. Its usage policy asks for an
// identifying User-Agent and at most ~1 request per second; the employees page
// spaces out CSV imports to respect that.
// Returns { lat, lng, label } or null if nothing was found.
export async function geocode(query) {
  const url =
    "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=" +
    encodeURIComponent(query);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6000);
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": "ForeSecure/1.0 (+https://foresecure.vercel.app)",
        "Accept-Language": "en",
      },
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const [hit] = await res.json();
    if (!hit) return null;
    return { lat: Number(hit.lat), lng: Number(hit.lon), label: hit.display_name };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
