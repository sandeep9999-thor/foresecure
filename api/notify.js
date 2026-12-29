// Vercel serverless function — run on a schedule (every 5 minutes).
// Pulls the current alert feed, finds every employee within their radius of
// each alert, and emails them once per alert.
//
// Protected by CRON_SECRET: the caller must send
//   Authorization: Bearer <CRON_SECRET>
// Vercel Cron does this automatically when CRON_SECRET is set; an external
// scheduler (cron-job.org etc.) needs the header added by hand.
import { listEmployees, claimSend, releaseSend } from "../lib/store.js";
import { distanceKm } from "../lib/geo.js";
import { buildAlertEmail, sendBatch } from "../lib/email.js";

// News items are pinned to the place named in the headline. When that place is
// a whole country or a large state, the pin sits at its centre — hundreds of km
// from anywhere in particular — so a radius check against it is meaningless.
// Those items are skipped. Earthquakes (source USGS) always have exact
// coordinates and are never skipped.
const BROAD_PLACES = new Set([
  // countries in the gazetteer
  "Japan", "China", "Philippines", "Indonesia", "Thailand", "South Korea", "North Korea",
  "Australia", "New Zealand", "Malaysia", "Taiwan", "Vietnam", "Pakistan", "Bangladesh",
  "Myanmar", "Nepal", "Afghanistan", "Cambodia", "Sri Lanka", "India",
  "United Kingdom", "France", "Germany", "Spain", "Italy", "Greece", "Russia", "Ukraine",
  "Turkey", "Egypt", "Nigeria", "Kenya", "South Africa", "Ethiopia",
  "Democratic Republic of Congo", "DR Congo", "UAE", "Saudi Arabia", "Israel", "Lebanon",
  "Poland", "Iran", "Iraq", "Syria", "South Sudan", "Sudan", "Yemen", "Libya", "Somalia",
  "Mali", "Morocco", "United States", "Canada", "Mexico", "Guatemala", "Haiti", "Cuba",
  "Brazil", "Argentina", "Colombia", "Peru", "Chile", "Venezuela", "Ecuador", "Bolivia",
  // large states / islands / regions
  "Karnataka", "Kerala", "Tamil Nadu", "Telangana", "Andhra Pradesh", "Bihar", "Punjab",
  "Kashmir", "Manipur", "Gujarat", "Maharashtra", "Assam",
  "California", "Florida", "Texas", "Mindanao", "Sumatra", "Sulawesi", "West Bank",
]);

// True when an alert's pin is precise enough to compare with someone's
// workplace. news.js tags every location with a level ("city", "state" or
// "country") and marks pins guessed from a feed's city desk as inferred; only
// real city-level pins (and earthquakes, which have exact coordinates) pass.
// Older cached items that have no level yet fall back to the name list above.
function isPinPrecise(a) {
  if (a.source === "USGS") return true;
  const loc = a.location;
  if (!loc || loc.inferred) return false;
  if (loc.level) return loc.level === "city";
  return !BROAD_PLACES.has(loc.name);
}

function siteUrl() {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/$/, "");
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  return "https://foresecure.vercel.app";
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  try {
    // Reuse the live feed exactly as the site shows it. This normally comes
    // straight from the CDN cache, so it's fast and adds no load to the feeds.
    const newsRes = await fetch(`${siteUrl()}/api/news`);
    const news = await newsRes.json().catch(() => ({}));
    if (!newsRes.ok || news.error) throw new Error(news.error || `news feed returned ${newsRes.status}`);

    const seen = new Set();
    const alerts = Object.values(news.regions || {})
      .flat()
      .filter((a) => {
        if (!a.url || !a.location || seen.has(a.url)) return false;
        seen.add(a.url);
        return isPinPrecise(a);
      });

    const employees = await listEmployees();

    const matches = [];
    for (const alert of alerts) {
      for (const emp of employees) {
        const km = distanceKm(emp, alert.location);
        if (km <= (emp.radiusKm || 50)) matches.push({ emp, alert, km });
      }
    }

    // Claim each (employee, alert) pair; pairs already emailed drop out here.
    const claimed = await Promise.all(matches.map((m) => claimSend(m.emp.id, m.alert.url)));
    const toSend = matches.filter((_, i) => claimed[i]);

    let sent = 0;
    let failed = 0;
    for (let i = 0; i < toSend.length; i += 100) {
      const chunk = toSend.slice(i, i + 100);
      try {
        await sendBatch(chunk.map((m) => buildAlertEmail(m.emp, m.alert, m.km)));
        sent += chunk.length;
      } catch (err) {
        failed += chunk.length;
        console.error("notify: batch send failed —", err.message);
        // Release the claims so these emails are retried on the next run.
        await Promise.all(chunk.map((m) => releaseSend(m.emp.id, m.alert.url)));
      }
    }

    return res.status(200).json({
      alertsChecked: alerts.length,
      employees: employees.length,
      matched: matches.length,
      sent,
      failed,
      ranAt: new Date().toISOString(),
    });
  } catch (err) {
    console.error("notify:", err);
    return res.status(500).json({ error: err.message });
  }
}
