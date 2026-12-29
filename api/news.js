// Vercel serverless function — runs on the server, never in the browser.
//
import { saveEvents } from "../lib/persist.js";

// WHAT THIS FEED IS FOR
// ---------------------
// This is not a general news feed. It answers one question: "is there
// anything happening that would make an organization move, warn, or account
// for its people?" That framing decides what gets in and what is dropped.
//
// KEPT — things that threaten employee safety or disrupt operations:
//   - natural disasters (earthquake, storm, flood, wildfire, volcano)
//   - violence and unrest (attack, terrorism, shooting, riot, armed conflict)
//   - infrastructure and travel disruption (airport/airspace closures,
//     power/telecom outages, transport shutdowns, evacuations)
//   - civil and political instability that affects movement (coup, martial
//     law, state of emergency, border closures)
//   - major disease outbreaks
//
// DROPPED — dramatic but not operationally relevant:
//   - ordinary crime (a single murder, a robbery) unless mass-casualty
//   - politics, elections, diplomacy, economy, courts
//   - sports, entertainment, business, celebrity
//   - isolated accidents with no wider disruption
//
// TWO SOURCES, COMBINED
//   1. USGS earthquake feed (GeoJSON) — magnitude 4.5+, worldwide, with EXACT
//      coordinates and magnitude for every event. This is why quake pins land
//      on the actual epicenter instead of a country centroid.
//   2. Regional + global news RSS — for everything that isn't an earthquake.
//
// LOCATION ACCURACY
//   Earthquakes carry real coordinates from USGS. News stories do not, so we
//   match place names against the gazetteer below (PLACES). That gazetteer has
//   been expanded substantially so more incidents resolve to a pin, and a
//   handful of high-risk sub-national regions were added. A news pin is still
//   an approximation — it marks the named place, not the exact street — but
//   the coverage gap is much smaller now.

// ---------------------------------------------------------------------------
// THREAT CLASSIFICATION
// ---------------------------------------------------------------------------
// The old filter matched "dramatic" words. This one matches operational
// threat categories, and — critically — also carries an EXCLUSION filter, so
// a headline that merely contains "killed" (a phrase common in sports, crime,
// and politics writing) no longer sneaks through on its own.

function categorize(text = "") {
  const t = text.toLowerCase();
  if (/(earthquake|quake|seismic|tremor|magnitude)/.test(t)) return "Earthquake";
  if (/(flood|cyclone|typhoon|hurricane|storm|wildfire|volcano|volcanic|tsunami|landslide|drought|weather)/.test(t))
    return "Weather";
  if (/(protest|riot|unrest|terror|attack|militant|insurgen|shooting|gunman|clash|armed|coup|martial law|airstrike|missile|shelling|explosion|bomb)/.test(t))
    return "Security";
  if (/(flight|airport|airline|airspace|aviation|rail|transport|evacuat|border clos|shutdown|blackout|outage)/.test(t))
    return "Disruption";
  if (/(outbreak|epidemic|pandemic|cholera|ebola|virus|disease)/.test(t)) return "Health";
  return "Crisis";
}

// -- INCLUSION: at least one of these must be present. --
// Grouped by threat type. English + Spanish/Portuguese so Latin America and
// Iberian sources are not silently excluded.
const THREAT_TERMS = new RegExp(
  [
    // disasters
    "earthquake", "quake", "tsunami", "volcan(o|ic)", "erupt", "wildfire",
    "hurricane", "cyclone", "typhoon", "flood(ing)?", "landslide", "mudslide",
    "storm surge", "severe storm", "tornado", "drought",
    // violence / conflict
    "terroris(t|m)", "attack", "bomb(ing)?", "explosion", "blast",
    "gunm(a|e)n", "gunfire", "gunmen", "mass shooting", "shooting",
    "stabbing", "assailant", "militant", "insurgen(t|cy)", "raid",
    "armed clash", "air ?strike", "airstrike", "missile", "shelling", "rocket",
    "ambush", "hostage", "kidnap", "siege", "car bomb", "suicide bomb",
    "invasion", "offensive", "armed conflict",
    // unrest / instability
    "riot", "protest(s|ers)?", "demonstration", "unrest", "coup", "martial law",
    "state of emergency", "curfew", "crackdown", "clashes?", "uprising",
    "general strike", "tear ?gas", "water cannon", "baton charge",
    // India-specific local unrest & incidents — these are the words local
    // desks use for exactly the events national feeds miss (a city bandh, a
    // factory fire, communal trouble). Kept scoped enough to stay signal.
    "bandh", "hartal", "chakka jam", "rasta roko", "lathi ?charge",
    "communal (tension|clash|violence)", "stone[- ]?pelting", "arson",
    "building (fire|collapse)", "factory fire", "gas leak", "stampede",
    "cordon", "prohibitory order", "section 144", "internet (shut|suspend)",
    // disruption
    "evacuat", "airport clos", "airspace clos", "flights? (cancel|ground|suspend)",
    "border clos", "power outage", "blackout", "mass casualt",
    // fire (general — a major blaze is operationally relevant anywhere)
    "major fire", "massive fire", "blaze", "fire breaks out", "engulf",
    // health
    "outbreak", "epidemic", "pandemic", "ebola", "cholera",
    // severity markers (kept, but the exclusion list below neutralizes the
    // false positives these used to cause)
    "death toll", "dozens (killed|dead)", "many killed", "mass grave",
    // Spanish / Portuguese
    "terremoto", "sismo", "tsunami", "volc[aá]n", "erupci[oó]n", "incendio forestal",
    "hurac[aá]n", "cicl[oó]n", "tif[oó]n", "inundaci[oó]n", "deslizamiento",
    "atentado", "terrorismo", "ataque", "explosi[oó]n", "tiroteo", "disparos",
    "milicia", "insurgen", "ataque a[eé]reo", "misil", "secuestro", "rehen",
    "invasi[oó]n", "golpe de estado", "ley marcial", "estado de emergencia",
    "toque de queda", "disturbios", "evacuaci[oó]n", "apag[oó]n", "brote",
    "epidemia", "muertos", "v[ií]ctimas mortales",
  ].join("|"),
  "i"
);

// -- EXCLUSION: if the headline is really about one of these, drop it even if
//    a threat word appears. This is what removes the "unwanted alerts" — the
//    sports "clash", the political "attack on the opposition", the market
//    "bloodbath", the celebrity death. --
const EXCLUDE_TERMS = new RegExp(
  [
    "\\b(vs|v\\.)\\b", "cup final", "\\bleague\\b", "tournament", "striker",
    // "season" is only sports when it is not a weather season, and "league" needs
    // word boundaries or it matches "colleague".
    "\\bgoal(s)?\\b", "\\bcoach\\b", "playoff",
    "(?<!monsoon |hurricane |wildfire |fire |rainy |storm |cyclone |flood |typhoon |dry )\\bseason\\b",
    "\\bfixture",
    "friendly match", "test match",
    // Each of these used to match inside unrelated words ("poll" in "pollution",
    // "vote" in "devoted") or in real disaster/conflict stories ("military
    // campaign", "volcano summit"), silently dropping genuine alerts.
    "election", "\\bpolls?\\b",
    "(?<!military |bombing |air |terror |insurgent |offensive )\\bcampaign\\b",
    "\\bvot(e|es|ed|ing|er|ers)\\b", "\\bballots?\\b", "parliament", "senate",
    "congress", "minister (says|denies)", "diplomat",
    "(?<!volcano |volcanic |mountain |crater |peak )\\bsummit\\b", "treaty",
    "trump", "biden", "budget", "\\btax\\b", "inflation", "\\bstocks?\\b",
    "\\bshares?\\b", "stock market", "bond market", "economy", "trade deal",
    "earnings", "quarterly", "wall street", "nasdaq",
    "verdict", "\\btrials?\\b", "lawsuit", "court (rules|hears)", "sentenced",
    "\\bactor\\b", "\\bsinger\\b", "celebrity", "\\bfilm\\b", "\\bmovie\\b", "\\balbum\\b", "box office",
    "wins award", "awards", "premiere",
    // Spanish false-positive guards
    "elecci[oó]n", "partido", "campa[nñ]a", "mercado", "econom[ií]a",
  ].join("|"),
  "i"
);

function classifyRisk(title) {
  if (EXCLUDE_TERMS.test(title)) return null;   // hard drop, checked first
  if (!THREAT_TERMS.test(title)) return null;    // must be an actual threat

  // Within the survivors, grade severity for the badge colour.
  // HIGH — mass-casualty / major-force events.
  const high = /earthquake|tsunami|explosion|bomb|terroris|mass shooting|missile|air ?strike|airstrike|invasion|coup|martial law|evacuat|wildfire|hurricane|cyclone|typhoon|volcan|death toll|dozens|mass casualt|hostage|siege|terremoto|atentado|explosi[oó]n|misil|evacuaci[oó]n|muertos/i;
  if (high.test(title)) return "HIGH";

  // MEDIUM — serious but contained: active violence, real disruption, or an
  // unrest word paired with a severity/scale signal. A bare "protest" without
  // any escalation cue is minor and falls through to LOW below.
  const mediumStrong = /killed|shooting|stabbing|\battack|shelling|bombard|building (fire|collapse)|factory fire|major fire|massive fire|blaze|gas leak|stampede|communal (clash|violence|tension)|lathi ?charge|\bbandh\b|hartal|flood|landslide|derail|outbreak|section 144|internet (shut|suspend)|curfew|lockdown/i;
  const unrestWord = /riot|protest|clash|unrest|demonstration|strike/i;
  const scaleSignal = /violen|injured|hurt|dead|tear ?gas|water cannon|arson|storm|thousands|hundreds|erupt|escalat|intensif|shut ?down/i;
  if (mediumStrong.test(title) || (unrestWord.test(title) && scaleSignal.test(title))) return "MEDIUM";

  // LOW — minor incidents worth noting but not acting on: minor tremors, small
  // or early-stage unrest, warnings and advisories. These previously fell
  // through as MEDIUM or were dropped; capturing them as LOW keeps the feed
  // complete without inflating severity.
  return "LOW";
}

// ---------------------------------------------------------------------------
// GAZETTEER  (expanded)
// ---------------------------------------------------------------------------
// A news story rarely carries coordinates, so we resolve it by matching the
// longest place name present in the headline/description. Longer names are
// tried first (see SORTED_PLACES) so "New Delhi" wins over "Delhi" and
// "South Sudan" over "Sudan".

const PLACES = [
  // ---------- APAC ----------
  { name: "Tokyo", region: "APAC", lat: 35.6762, lng: 139.6503 },
  { name: "Osaka", region: "APAC", lat: 34.6937, lng: 135.5023 },
  { name: "Fukushima", region: "APAC", lat: 37.7608, lng: 140.4747 },
  { name: "Japan", region: "APAC", lat: 36.2048, lng: 138.2529 },
  { name: "Beijing", region: "APAC", lat: 39.9042, lng: 116.4074 },
  { name: "Shanghai", region: "APAC", lat: 31.2304, lng: 121.4737 },
  { name: "Shenzhen", region: "APAC", lat: 22.5431, lng: 114.0579 },
  { name: "Chengdu", region: "APAC", lat: 30.5728, lng: 104.0668 },
  { name: "China", region: "APAC", lat: 35.8617, lng: 104.1954 },
  { name: "Hong Kong", region: "APAC", lat: 22.3193, lng: 114.1694 },
  { name: "Manila", region: "APAC", lat: 14.5995, lng: 120.9842 },
  { name: "Mindanao", region: "APAC", lat: 8.4800, lng: 124.6319 },
  { name: "Philippines", region: "APAC", lat: 12.8797, lng: 121.7740 },
  { name: "Jakarta", region: "APAC", lat: -6.2088, lng: 106.8456 },
  { name: "Bali", region: "APAC", lat: -8.4095, lng: 115.1889 },
  { name: "Sumatra", region: "APAC", lat: -0.5897, lng: 101.3431 },
  { name: "Sulawesi", region: "APAC", lat: -1.8479, lng: 120.5279 },
  { name: "Indonesia", region: "APAC", lat: -0.7893, lng: 113.9213 },
  { name: "Singapore", region: "APAC", lat: 1.3521, lng: 103.8198 },
  { name: "Bangkok", region: "APAC", lat: 13.7563, lng: 100.5018 },
  { name: "Thailand", region: "APAC", lat: 15.8700, lng: 100.9925 },
  { name: "Seoul", region: "APAC", lat: 37.5665, lng: 126.9780 },
  { name: "South Korea", region: "APAC", lat: 35.9078, lng: 127.7669 },
  { name: "North Korea", region: "APAC", lat: 40.3399, lng: 127.5101 },
  { name: "Sydney", region: "APAC", lat: -33.8688, lng: 151.2093 },
  { name: "Melbourne", region: "APAC", lat: -37.8136, lng: 144.9631 },
  { name: "Australia", region: "APAC", lat: -25.2744, lng: 133.7751 },
  { name: "Auckland", region: "APAC", lat: -36.8485, lng: 174.7633 },
  { name: "New Zealand", region: "APAC", lat: -40.9006, lng: 174.8860 },
  { name: "Kuala Lumpur", region: "APAC", lat: 3.1390, lng: 101.6869 },
  { name: "Malaysia", region: "APAC", lat: 4.2105, lng: 101.9758 },
  { name: "Taipei", region: "APAC", lat: 25.0330, lng: 121.5654 },
  { name: "Taiwan", region: "APAC", lat: 23.6978, lng: 120.9605 },
  { name: "Hanoi", region: "APAC", lat: 21.0285, lng: 105.8542 },
  { name: "Vietnam", region: "APAC", lat: 14.0583, lng: 108.2772 },
  { name: "Islamabad", region: "APAC", lat: 33.6844, lng: 73.0479 },
  { name: "Karachi", region: "APAC", lat: 24.8607, lng: 67.0011 },
  { name: "Pakistan", region: "APAC", lat: 30.3753, lng: 69.3451 },
  { name: "Dhaka", region: "APAC", lat: 23.8103, lng: 90.4125 },
  { name: "Bangladesh", region: "APAC", lat: 23.6850, lng: 90.3563 },
  { name: "Myanmar", region: "APAC", lat: 21.9162, lng: 95.9560 },
  { name: "Kathmandu", region: "APAC", lat: 27.7172, lng: 85.3240 },
  { name: "Nepal", region: "APAC", lat: 28.3949, lng: 84.1240 },
  { name: "Kabul", region: "APAC", lat: 34.5553, lng: 69.2075 },
  { name: "Afghanistan", region: "APAC", lat: 33.9391, lng: 67.7100 },
  { name: "Cambodia", region: "APAC", lat: 12.5657, lng: 104.9910 },
  { name: "Sri Lanka", region: "APAC", lat: 7.8731, lng: 80.7718 },

  // ---------- INDIA ----------
  { name: "Mumbai", region: "INDIA", lat: 19.0760, lng: 72.8777 },
  { name: "New Delhi", region: "INDIA", lat: 28.6139, lng: 77.2090 },
  { name: "Delhi", region: "INDIA", lat: 28.7041, lng: 77.1025 },
  { name: "Bengaluru", region: "INDIA", lat: 12.9716, lng: 77.5946 },
  { name: "Bangalore", region: "INDIA", lat: 12.9716, lng: 77.5946 },
  { name: "Chennai", region: "INDIA", lat: 13.0827, lng: 80.2707 },
  { name: "Kolkata", region: "INDIA", lat: 22.5726, lng: 88.3639 },
  { name: "Hyderabad", region: "INDIA", lat: 17.3850, lng: 78.4867 },
  { name: "Pune", region: "INDIA", lat: 18.5204, lng: 73.8567 },
  { name: "Ahmedabad", region: "INDIA", lat: 23.0225, lng: 72.5714 },
  { name: "Jaipur", region: "INDIA", lat: 26.9124, lng: 75.7873 },
  { name: "Lucknow", region: "INDIA", lat: 26.8467, lng: 80.9462 },
  { name: "Kochi", region: "INDIA", lat: 9.9312, lng: 76.2673 },
  { name: "Guwahati", region: "INDIA", lat: 26.1445, lng: 91.7362 },
  // State capitals & major cities — so a local incident resolves to a pin and
  // lands in the India box instead of going unplaced.
  { name: "Thiruvananthapuram", region: "INDIA", lat: 8.5241, lng: 76.9366 },
  { name: "Vijayawada", region: "INDIA", lat: 16.5062, lng: 80.6480 },
  { name: "Amaravati", region: "INDIA", lat: 16.5730, lng: 80.3570 },
  { name: "Visakhapatnam", region: "INDIA", lat: 17.6868, lng: 83.2185 },
  { name: "Patna", region: "INDIA", lat: 25.5941, lng: 85.1376 },
  { name: "Bhopal", region: "INDIA", lat: 23.2599, lng: 77.4126 },
  { name: "Indore", region: "INDIA", lat: 22.7196, lng: 75.8577 },
  { name: "Chandigarh", region: "INDIA", lat: 30.7333, lng: 76.7794 },
  { name: "Bhubaneswar", region: "INDIA", lat: 20.2961, lng: 85.8245 },
  { name: "Raipur", region: "INDIA", lat: 21.2514, lng: 81.6296 },
  { name: "Ranchi", region: "INDIA", lat: 23.3441, lng: 85.3096 },
  { name: "Dehradun", region: "INDIA", lat: 30.3165, lng: 78.0322 },
  { name: "Shimla", region: "INDIA", lat: 31.1048, lng: 77.1734 },
  { name: "Srinagar", region: "INDIA", lat: 34.0837, lng: 74.7973 },
  { name: "Gandhinagar", region: "INDIA", lat: 23.2156, lng: 72.6369 },
  { name: "Panaji", region: "INDIA", lat: 15.4909, lng: 73.8278 },
  { name: "Imphal", region: "INDIA", lat: 24.8170, lng: 93.9368 },
  { name: "Shillong", region: "INDIA", lat: 25.5788, lng: 91.8933 },
  { name: "Agartala", region: "INDIA", lat: 23.8315, lng: 91.2868 },
  { name: "Gangtok", region: "INDIA", lat: 27.3389, lng: 88.6065 },
  { name: "Nagpur", region: "INDIA", lat: 21.1458, lng: 79.0882 },
  { name: "Surat", region: "INDIA", lat: 21.1702, lng: 72.8311 },
  { name: "Kanpur", region: "INDIA", lat: 26.4499, lng: 80.3319 },
  { name: "Mysuru", region: "INDIA", lat: 12.2958, lng: 76.6394 },
  { name: "Mangaluru", region: "INDIA", lat: 12.9141, lng: 74.8560 },
  { name: "Coimbatore", region: "INDIA", lat: 11.0168, lng: 76.9558 },
  { name: "Raichur", region: "INDIA", lat: 16.2076, lng: 77.3463 },
  { name: "Hubballi", region: "INDIA", lat: 15.3647, lng: 75.1240 },
  { name: "Karnataka", region: "INDIA", lat: 15.3173, lng: 75.7139 },
  { name: "Kerala", region: "INDIA", lat: 10.8505, lng: 76.2711 },
  { name: "Tamil Nadu", region: "INDIA", lat: 11.1271, lng: 78.6569 },
  { name: "Telangana", region: "INDIA", lat: 18.1124, lng: 79.0193 },
  { name: "Andhra Pradesh", region: "INDIA", lat: 15.9129, lng: 79.7400 },
  { name: "Bihar", region: "INDIA", lat: 25.0961, lng: 85.3131 },
  { name: "Punjab", region: "INDIA", lat: 31.1471, lng: 75.3412 },
  { name: "Kashmir", region: "INDIA", lat: 34.0837, lng: 74.7973 },
  { name: "Manipur", region: "INDIA", lat: 24.6637, lng: 93.9063 },
  { name: "Gujarat", region: "INDIA", lat: 22.2587, lng: 71.1924 },
  { name: "Maharashtra", region: "INDIA", lat: 19.7515, lng: 75.7139 },
  { name: "Kerala", region: "INDIA", lat: 10.8505, lng: 76.2711 },
  { name: "Assam", region: "INDIA", lat: 26.2006, lng: 92.9376 },
  { name: "India", region: "INDIA", lat: 20.5937, lng: 78.9629 },
  // --- more Indian states / UTs (so state-level headlines resolve) ---
  { name: "Uttar Pradesh", region: "INDIA", lat: 26.8467, lng: 80.9462 },
  { name: "Madhya Pradesh", region: "INDIA", lat: 22.9734, lng: 78.6569 },
  { name: "Rajasthan", region: "INDIA", lat: 27.0238, lng: 74.2179 },
  { name: "West Bengal", region: "INDIA", lat: 22.9868, lng: 87.8550 },
  { name: "Odisha", region: "INDIA", lat: 20.9517, lng: 85.0985 },
  { name: "Jharkhand", region: "INDIA", lat: 23.6102, lng: 85.2799 },
  { name: "Chhattisgarh", region: "INDIA", lat: 21.2787, lng: 81.8661 },
  { name: "Haryana", region: "INDIA", lat: 29.0588, lng: 76.0856 },
  { name: "Himachal Pradesh", region: "INDIA", lat: 31.1048, lng: 77.1734 },
  { name: "Uttarakhand", region: "INDIA", lat: 30.0668, lng: 79.0193 },
  { name: "Goa", region: "INDIA", lat: 15.2993, lng: 74.1240 },
  { name: "Tripura", region: "INDIA", lat: 23.9408, lng: 91.9882 },
  { name: "Meghalaya", region: "INDIA", lat: 25.4670, lng: 91.3662 },
  { name: "Nagaland", region: "INDIA", lat: 26.1584, lng: 94.5624 },
  { name: "Mizoram", region: "INDIA", lat: 23.1645, lng: 92.9376 },
  { name: "Arunachal Pradesh", region: "INDIA", lat: 28.2180, lng: 94.7278 },
  { name: "Sikkim", region: "INDIA", lat: 27.5330, lng: 88.5122 },
  { name: "Jammu and Kashmir", region: "INDIA", lat: 33.7782, lng: 76.5762 },
  { name: "Ladakh", region: "INDIA", lat: 34.1526, lng: 77.5771 },
  // --- more Indian cities ---
  { name: "Varanasi", region: "INDIA", lat: 25.3176, lng: 82.9739 },
  { name: "Agra", region: "INDIA", lat: 27.1767, lng: 78.0081 },
  { name: "Prayagraj", region: "INDIA", lat: 25.4358, lng: 81.8463 },
  { name: "Noida", region: "INDIA", lat: 28.5355, lng: 77.3910 },
  { name: "Gurugram", region: "INDIA", lat: 28.4595, lng: 77.0266 },
  { name: "Gurgaon", region: "INDIA", lat: 28.4595, lng: 77.0266 },
  { name: "Ghaziabad", region: "INDIA", lat: 28.6692, lng: 77.4538 },
  { name: "Faridabad", region: "INDIA", lat: 28.4089, lng: 77.3178 },
  { name: "Meerut", region: "INDIA", lat: 28.9845, lng: 77.7064 },
  { name: "Bareilly", region: "INDIA", lat: 28.3670, lng: 79.4304 },
  { name: "Gorakhpur", region: "INDIA", lat: 26.7606, lng: 83.3732 },
  { name: "Aligarh", region: "INDIA", lat: 27.8974, lng: 78.0880 },
  { name: "Moradabad", region: "INDIA", lat: 28.8386, lng: 78.7733 },
  { name: "Jhansi", region: "INDIA", lat: 25.4484, lng: 78.5685 },
  { name: "Mathura", region: "INDIA", lat: 27.4924, lng: 77.6737 },
  { name: "Amritsar", region: "INDIA", lat: 31.6340, lng: 74.8723 },
  { name: "Ludhiana", region: "INDIA", lat: 30.9010, lng: 75.8573 },
  { name: "Jalandhar", region: "INDIA", lat: 31.3260, lng: 75.5762 },
  { name: "Patiala", region: "INDIA", lat: 30.3398, lng: 76.3869 },
  { name: "Mohali", region: "INDIA", lat: 30.7046, lng: 76.7179 },
  { name: "Ambala", region: "INDIA", lat: 30.3782, lng: 76.7767 },
  { name: "Rohtak", region: "INDIA", lat: 28.8955, lng: 76.6066 },
  { name: "Panipat", region: "INDIA", lat: 29.3909, lng: 76.9635 },
  { name: "Hisar", region: "INDIA", lat: 29.1492, lng: 75.7217 },
  { name: "Jammu", region: "INDIA", lat: 32.7266, lng: 74.8570 },
  { name: "Haridwar", region: "INDIA", lat: 29.9457, lng: 78.1642 },
  { name: "Rishikesh", region: "INDIA", lat: 30.0869, lng: 78.2676 },
  { name: "Jodhpur", region: "INDIA", lat: 26.2389, lng: 73.0243 },
  { name: "Udaipur", region: "INDIA", lat: 24.5854, lng: 73.7125 },
  { name: "Ajmer", region: "INDIA", lat: 26.4499, lng: 74.6399 },
  { name: "Vadodara", region: "INDIA", lat: 22.3072, lng: 73.1812 },
  { name: "Rajkot", region: "INDIA", lat: 22.3039, lng: 70.8022 },
  { name: "Nashik", region: "INDIA", lat: 19.9975, lng: 73.7898 },
  { name: "Aurangabad", region: "INDIA", lat: 19.8762, lng: 75.3433 },
  { name: "Thane", region: "INDIA", lat: 19.2183, lng: 72.9781 },
  { name: "Navi Mumbai", region: "INDIA", lat: 19.0330, lng: 73.0297 },
  { name: "Kolhapur", region: "INDIA", lat: 16.7050, lng: 74.2433 },
  { name: "Jabalpur", region: "INDIA", lat: 23.1815, lng: 79.9864 },
  { name: "Gwalior", region: "INDIA", lat: 26.2183, lng: 78.1828 },
  { name: "Ujjain", region: "INDIA", lat: 23.1765, lng: 75.7885 },
  { name: "Madurai", region: "INDIA", lat: 9.9252, lng: 78.1198 },
  { name: "Tiruchirappalli", region: "INDIA", lat: 10.7905, lng: 78.7047 },
  { name: "Vellore", region: "INDIA", lat: 12.9165, lng: 79.1325 },
  { name: "Puducherry", region: "INDIA", lat: 11.9416, lng: 79.8083 },
  { name: "Kozhikode", region: "INDIA", lat: 11.2588, lng: 75.7804 },
  { name: "Thrissur", region: "INDIA", lat: 10.5276, lng: 76.2144 },
  { name: "Belagavi", region: "INDIA", lat: 15.8497, lng: 74.4977 },
  { name: "Kalaburagi", region: "INDIA", lat: 17.3297, lng: 76.8343 },
  { name: "Ballari", region: "INDIA", lat: 15.1394, lng: 76.9214 },
  { name: "Vijayapura", region: "INDIA", lat: 16.8302, lng: 75.7100 },
  { name: "Davanagere", region: "INDIA", lat: 14.4644, lng: 75.9218 },
  { name: "Shivamogga", region: "INDIA", lat: 13.9299, lng: 75.5681 },
  { name: "Tumakuru", region: "INDIA", lat: 13.3379, lng: 77.1173 },
  { name: "Warangal", region: "INDIA", lat: 17.9689, lng: 79.5941 },
  { name: "Guntur", region: "INDIA", lat: 16.3067, lng: 80.4365 },
  { name: "Tirupati", region: "INDIA", lat: 13.6288, lng: 79.4192 },
  { name: "Nellore", region: "INDIA", lat: 14.4426, lng: 79.9865 },
  { name: "Kurnool", region: "INDIA", lat: 15.8281, lng: 78.0373 },
  { name: "Cuttack", region: "INDIA", lat: 20.4625, lng: 85.8830 },
  { name: "Jamshedpur", region: "INDIA", lat: 22.8046, lng: 86.2029 },
  { name: "Dhanbad", region: "INDIA", lat: 23.7957, lng: 86.4304 },
  { name: "Siliguri", region: "INDIA", lat: 26.7271, lng: 88.3953 },
  { name: "Howrah", region: "INDIA", lat: 22.5958, lng: 88.2636 },
  { name: "Darjeeling", region: "INDIA", lat: 27.0410, lng: 88.2663 },
  { name: "Muzaffarpur", region: "INDIA", lat: 26.1209, lng: 85.3647 },
  { name: "Bhagalpur", region: "INDIA", lat: 25.2425, lng: 87.0117 },
  { name: "Dibrugarh", region: "INDIA", lat: 27.4728, lng: 94.9120 },
  { name: "Aizawl", region: "INDIA", lat: 23.7271, lng: 92.7176 },
  { name: "Kohima", region: "INDIA", lat: 25.6751, lng: 94.1086 },
  { name: "Itanagar", region: "INDIA", lat: 27.0844, lng: 93.6053 },

  // ---------- EMEA ----------
  { name: "London", region: "EMEA", lat: 51.5072, lng: -0.1276 },
  { name: "Ankara", region: "EMEA", lat: 39.9334, lng: 32.8597 },
  { name: "Jeddah", region: "EMEA", lat: 21.4858, lng: 39.1925 },
  { name: "Alexandria", region: "EMEA", lat: 31.2001, lng: 29.9187 },
  { name: "Accra", region: "EMEA", lat: 5.6037, lng: -0.1870 },
  { name: "Amsterdam", region: "EMEA", lat: 52.3676, lng: 4.9041 },
  { name: "Warsaw", region: "EMEA", lat: 52.2297, lng: 21.0122 },
  { name: "Lisbon", region: "EMEA", lat: 38.7223, lng: -9.1393 },
  { name: "Milan", region: "EMEA", lat: 45.4642, lng: 9.1900 },
  { name: "Doha", region: "EMEA", lat: 25.2854, lng: 51.5310 },
  { name: "Amman", region: "EMEA", lat: 31.9454, lng: 35.9284 },
  { name: "Manchester", region: "EMEA", lat: 53.4808, lng: -2.2426 },
  { name: "United Kingdom", region: "EMEA", lat: 55.3781, lng: -3.4360 },
  { name: "Paris", region: "EMEA", lat: 48.8566, lng: 2.3522 },
  { name: "France", region: "EMEA", lat: 46.2276, lng: 2.2137 },
  { name: "Berlin", region: "EMEA", lat: 52.5200, lng: 13.4050 },
  { name: "Munich", region: "EMEA", lat: 48.1351, lng: 11.5820 },
  { name: "Germany", region: "EMEA", lat: 51.1657, lng: 10.4515 },
  { name: "Madrid", region: "EMEA", lat: 40.4168, lng: -3.7038 },
  { name: "Barcelona", region: "EMEA", lat: 41.3874, lng: 2.1686 },
  { name: "Spain", region: "EMEA", lat: 40.4637, lng: -3.7492 },
  { name: "Rome", region: "EMEA", lat: 41.9028, lng: 12.4964 },
  { name: "Italy", region: "EMEA", lat: 41.8719, lng: 12.5674 },
  { name: "Athens", region: "EMEA", lat: 37.9838, lng: 23.7275 },
  { name: "Greece", region: "EMEA", lat: 39.0742, lng: 21.8243 },
  { name: "Moscow", region: "EMEA", lat: 55.7558, lng: 37.6173 },
  { name: "Russia", region: "EMEA", lat: 61.5240, lng: 105.3188 },
  { name: "Kyiv", region: "EMEA", lat: 50.4501, lng: 30.5234 },
  // Active conflict zones — so war events resolve to a pin and land in EMEA.
  { name: "Odesa", region: "EMEA", lat: 46.4825, lng: 30.7233 },
  { name: "Odessa", region: "EMEA", lat: 46.4825, lng: 30.7233 },
  { name: "Kherson", region: "EMEA", lat: 46.6354, lng: 32.6169 },
  { name: "Zaporizhzhia", region: "EMEA", lat: 47.8388, lng: 35.1396 },
  { name: "Donetsk", region: "EMEA", lat: 48.0159, lng: 37.8028 },
  { name: "Luhansk", region: "EMEA", lat: 48.5740, lng: 39.3078 },
  { name: "Mariupol", region: "EMEA", lat: 47.0951, lng: 37.5413 },
  { name: "Bakhmut", region: "EMEA", lat: 48.5951, lng: 38.0016 },
  { name: "Dnipro", region: "EMEA", lat: 48.4647, lng: 35.0462 },
  { name: "Lviv", region: "EMEA", lat: 49.8397, lng: 24.0297 },
  { name: "Rafah", region: "EMEA", lat: 31.2870, lng: 34.2517 },
  { name: "Khan Younis", region: "EMEA", lat: 31.3547, lng: 34.3088 },
  { name: "West Bank", region: "EMEA", lat: 31.9522, lng: 35.2332 },
  { name: "Aleppo", region: "EMEA", lat: 36.2021, lng: 37.1343 },
  { name: "Sanaa", region: "EMEA", lat: 15.3694, lng: 44.1910 },
  { name: "Khartoum", region: "EMEA", lat: 15.5007, lng: 32.5599 },
  { name: "Tripoli", region: "EMEA", lat: 32.8872, lng: 13.1913 },
  { name: "Mogadishu", region: "EMEA", lat: 2.0469, lng: 45.3182 },
  { name: "Bamako", region: "EMEA", lat: 12.6392, lng: -8.0029 },
  { name: "Ouagadougou", region: "EMEA", lat: 12.3714, lng: -1.5197 },
  { name: "Kinshasa", region: "EMEA", lat: -4.4419, lng: 15.2663 },
  { name: "Goma", region: "EMEA", lat: -1.6792, lng: 29.2228 },
  { name: "Nairobi", region: "EMEA", lat: -1.2921, lng: 36.8219 },
  { name: "Lagos", region: "EMEA", lat: 6.5244, lng: 3.3792 },
  { name: "Johannesburg", region: "EMEA", lat: -26.2041, lng: 28.0473 },
  { name: "Kharkiv", region: "EMEA", lat: 49.9935, lng: 36.2304 },
  { name: "Ukraine", region: "EMEA", lat: 48.3794, lng: 31.1656 },
  { name: "Istanbul", region: "EMEA", lat: 41.0082, lng: 28.9784 },
  { name: "Turkey", region: "EMEA", lat: 38.9637, lng: 35.2433 },
  { name: "Cairo", region: "EMEA", lat: 30.0444, lng: 31.2357 },
  { name: "Egypt", region: "EMEA", lat: 26.8206, lng: 30.8025 },
  { name: "Lagos", region: "EMEA", lat: 6.5244, lng: 3.3792 },
  { name: "Abuja", region: "EMEA", lat: 9.0765, lng: 7.3986 },
  { name: "Nigeria", region: "EMEA", lat: 9.0820, lng: 8.6753 },
  { name: "Nairobi", region: "EMEA", lat: -1.2921, lng: 36.8219 },
  { name: "Kenya", region: "EMEA", lat: -0.0236, lng: 37.9062 },
  { name: "Johannesburg", region: "EMEA", lat: -26.2041, lng: 28.0473 },
  { name: "Cape Town", region: "EMEA", lat: -33.9249, lng: 18.4241 },
  { name: "South Africa", region: "EMEA", lat: -30.5595, lng: 22.9375 },
  { name: "Addis Ababa", region: "EMEA", lat: 9.0300, lng: 38.7400 },
  { name: "Ethiopia", region: "EMEA", lat: 9.1450, lng: 40.4897 },
  { name: "Democratic Republic of Congo", region: "EMEA", lat: -4.0383, lng: 21.7587 },
  { name: "DR Congo", region: "EMEA", lat: -4.0383, lng: 21.7587 },
  { name: "Dubai", region: "EMEA", lat: 25.2048, lng: 55.2708 },
  { name: "Abu Dhabi", region: "EMEA", lat: 24.4539, lng: 54.3773 },
  { name: "UAE", region: "EMEA", lat: 23.4241, lng: 53.8478 },
  { name: "Riyadh", region: "EMEA", lat: 24.7136, lng: 46.6753 },
  { name: "Saudi Arabia", region: "EMEA", lat: 23.8859, lng: 45.0792 },
  { name: "Tel Aviv", region: "EMEA", lat: 32.0853, lng: 34.7818 },
  { name: "Jerusalem", region: "EMEA", lat: 31.7683, lng: 35.2137 },
  { name: "Israel", region: "EMEA", lat: 31.0461, lng: 34.8516 },
  { name: "Gaza", region: "EMEA", lat: 31.5017, lng: 34.4668 },
  { name: "Beirut", region: "EMEA", lat: 33.8938, lng: 35.5018 },
  { name: "Lebanon", region: "EMEA", lat: 33.8547, lng: 35.8623 },
  { name: "Brussels", region: "EMEA", lat: 50.8503, lng: 4.3517 },
  { name: "Poland", region: "EMEA", lat: 51.9194, lng: 19.1451 },
  { name: "Tehran", region: "EMEA", lat: 35.6892, lng: 51.3890 },
  { name: "Iran", region: "EMEA", lat: 32.4279, lng: 53.6880 },
  { name: "Baghdad", region: "EMEA", lat: 33.3152, lng: 44.3661 },
  { name: "Iraq", region: "EMEA", lat: 33.2232, lng: 43.6793 },
  { name: "Damascus", region: "EMEA", lat: 33.5138, lng: 36.2765 },
  { name: "Syria", region: "EMEA", lat: 34.8021, lng: 38.9968 },
  { name: "South Sudan", region: "EMEA", lat: 6.8770, lng: 31.3070 },
  { name: "Sudan", region: "EMEA", lat: 12.8628, lng: 30.2176 },
  { name: "Yemen", region: "EMEA", lat: 15.5527, lng: 48.5164 },
  { name: "Libya", region: "EMEA", lat: 26.3351, lng: 17.2283 },
  { name: "Somalia", region: "EMEA", lat: 5.1521, lng: 46.1996 },
  { name: "Mali", region: "EMEA", lat: 17.5707, lng: -3.9962 },
  { name: "Morocco", region: "EMEA", lat: 31.7917, lng: -7.0926 },

  // ---------- AMERICAS ----------
  { name: "New York", region: "AMERICAS", lat: 40.7128, lng: -74.0060 },
  { name: "Washington", region: "AMERICAS", lat: 38.9072, lng: -77.0369 },
  { name: "Los Angeles", region: "AMERICAS", lat: 34.0522, lng: -118.2437 },
  { name: "Chicago", region: "AMERICAS", lat: 41.8781, lng: -87.6298 },
  { name: "Houston", region: "AMERICAS", lat: 29.7604, lng: -95.3698 },
  { name: "Miami", region: "AMERICAS", lat: 25.7617, lng: -80.1918 },
  { name: "New Orleans", region: "AMERICAS", lat: 29.9511, lng: -90.0715 },
  { name: "San Francisco", region: "AMERICAS", lat: 37.7749, lng: -122.4194 },
  { name: "Seattle", region: "AMERICAS", lat: 47.6062, lng: -122.3321 },
  { name: "California", region: "AMERICAS", lat: 36.7783, lng: -119.4179 },
  { name: "Florida", region: "AMERICAS", lat: 27.6648, lng: -81.5158 },
  { name: "Texas", region: "AMERICAS", lat: 31.9686, lng: -99.9018 },
  { name: "United States", region: "AMERICAS", lat: 37.0902, lng: -95.7129 },
  { name: "Toronto", region: "AMERICAS", lat: 43.6532, lng: -79.3832 },
  { name: "Vancouver", region: "AMERICAS", lat: 49.2827, lng: -123.1207 },
  { name: "Canada", region: "AMERICAS", lat: 56.1304, lng: -106.3468 },
  { name: "Mexico City", region: "AMERICAS", lat: 19.4326, lng: -99.1332 },
  { name: "Mexico", region: "AMERICAS", lat: 23.6345, lng: -102.5528 },
  { name: "Guatemala", region: "AMERICAS", lat: 15.7835, lng: -90.2308 },
  { name: "Haiti", region: "AMERICAS", lat: 18.9712, lng: -72.2852 },
  { name: "Cuba", region: "AMERICAS", lat: 21.5218, lng: -77.7812 },
  { name: "São Paulo", region: "AMERICAS", lat: -23.5505, lng: -46.6333 },
  { name: "Rio de Janeiro", region: "AMERICAS", lat: -22.9068, lng: -43.1729 },
  { name: "Brazil", region: "AMERICAS", lat: -14.2350, lng: -51.9253 },
  { name: "Buenos Aires", region: "AMERICAS", lat: -34.6037, lng: -58.3816 },
  { name: "Argentina", region: "AMERICAS", lat: -38.4161, lng: -63.6167 },
  { name: "Bogotá", region: "AMERICAS", lat: 4.7110, lng: -74.0721 },
  { name: "Colombia", region: "AMERICAS", lat: 4.5709, lng: -74.2973 },
  { name: "Lima", region: "AMERICAS", lat: -12.0464, lng: -77.0428 },
  { name: "Peru", region: "AMERICAS", lat: -9.1900, lng: -75.0152 },
  { name: "Santiago", region: "AMERICAS", lat: -33.4489, lng: -70.6693 },
  { name: "Chile", region: "AMERICAS", lat: -35.6751, lng: -71.5430 },
  { name: "Caracas", region: "AMERICAS", lat: 10.4806, lng: -66.9036 },
  { name: "Venezuela", region: "AMERICAS", lat: 6.4238, lng: -66.5897 },
  { name: "Quito", region: "AMERICAS", lat: -0.1807, lng: -78.4678 },
  { name: "Ecuador", region: "AMERICAS", lat: -1.8312, lng: -78.1834 },
  { name: "Bolivia", region: "AMERICAS", lat: -16.2902, lng: -63.5887 },
];

// How precise a pin is. "country" and "state" pins sit at the centre of a large
// area (or a region too big for a distance check), so they are fine for the map
// but meaningless for "is this within 50 km of someone". Everything else in the
// gazetteer is a single city or town -> "city". api/notify.js uses this to
// decide which alerts may trigger an employee email, so a new country or state
// added to PLACES must also be added here or it will be treated as a city.
const COUNTRY_NAMES = new Set([
  "Japan", "China", "Philippines", "Indonesia", "Thailand", "South Korea", "North Korea",
  "Australia", "New Zealand", "Malaysia", "Taiwan", "Vietnam", "Pakistan", "Bangladesh",
  "Myanmar", "Nepal", "Afghanistan", "Cambodia", "Sri Lanka", "India",
  "United Kingdom", "France", "Germany", "Spain", "Italy", "Greece", "Russia", "Ukraine",
  "Turkey", "Egypt", "Nigeria", "Kenya", "South Africa", "Ethiopia",
  "Democratic Republic of Congo", "DR Congo", "UAE", "Saudi Arabia", "Israel", "Lebanon",
  "Poland", "Iran", "Iraq", "Syria", "South Sudan", "Sudan", "Yemen", "Libya", "Somalia",
  "Mali", "Morocco", "United States", "Canada", "Mexico", "Guatemala", "Haiti", "Cuba",
  "Brazil", "Argentina", "Colombia", "Peru", "Chile", "Venezuela", "Ecuador", "Bolivia",
]);
// States, provinces and large regions/islands.
const STATE_NAMES = new Set([
  "Karnataka", "Kerala", "Tamil Nadu", "Telangana", "Andhra Pradesh", "Bihar", "Punjab",
  "Kashmir", "Manipur", "Gujarat", "Maharashtra", "Assam",
  "Uttar Pradesh", "Madhya Pradesh", "Rajasthan", "West Bengal", "Odisha", "Jharkhand",
  "Chhattisgarh", "Haryana", "Himachal Pradesh", "Uttarakhand", "Goa", "Tripura",
  "Meghalaya", "Nagaland", "Mizoram", "Arunachal Pradesh", "Sikkim", "Jammu and Kashmir",
  "Ladakh", "California", "Florida", "Texas", "Mindanao", "Sumatra", "Sulawesi", "West Bank",
]);
function levelOf(name) {
  if (COUNTRY_NAMES.has(name)) return "country";
  if (STATE_NAMES.has(name)) return "state";
  return "city";
}

const SORTED_PLACES = [...PLACES].sort((a, b) => b.name.length - a.name.length);

// Strip accents so "Sao Paulo" in a headline matches "São Paulo" in the
// gazetteer, and vice versa. News sources are inconsistent about diacritics.
function deaccent(s) {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function findLocation(text = "") {
  const haystack = deaccent(text);
  for (const place of SORTED_PLACES) {
    const escaped = deaccent(place.name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`\\b${escaped}\\b`, "i");
    if (re.test(haystack)) {
      return { name: place.name, lat: place.lat, lng: place.lng, region: place.region, level: levelOf(place.name) };
    }
  }
  return null;
}

// Assign an earthquake (which has real coordinates) to a region by longitude/
// latitude band, so it lands in the right box without needing a name match.
function regionFromCoords(lat, lng) {
  if (lng >= 60 && lng <= 97 && lat >= 5 && lat <= 37) return "INDIA";
  if (lng > 60) return "APAC";                    // rest of Asia-Pacific
  if (lng >= -30 && lng <= 60) return "EMEA";      // Europe, Africa, Middle East
  return "AMERICAS";                               // the Americas
}

const REGION_KEYS = ["APAC", "INDIA", "EMEA", "AMERICAS"];
const REGION_LABELS = {
  APAC: "APAC",
  INDIA: "India",
  EMEA: "EMEA",
  AMERICAS: "Americas",
};

// ---------------------------------------------------------------------------
// FEEDS
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// NEWS CHANNELS + SOCIAL (free routes)
// ---------------------------------------------------------------------------
// TV channels themselves publish no feed, but two free things stand in for
// them: (1) every YouTube channel has an Atom feed of its latest uploads — no
// key, no quota — and (2) the big Indian TV groups run web newsrooms with RSS.
// Social: Bluesky exposes an RSS feed per profile. X/Twitter is NOT here: it
// still needs a paid API plan, and the free bridges for it are dead.
//
// The channel IDs below were written from memory and could not be tested when
// they were added. A wrong ID simply returns nothing (the feed is skipped), and
// /api/news?health=1 lists every feed that is dead so they can be fixed.
// To add a channel: find its channel ID (YouTube > channel > About > Share >
// Copy channel ID) and add it to YT_NAMES, then to YT_GLOBAL or YT_INDIA.
const YT_NAMES = {
  "UCNye-wNBqNL5ZzHSJj3l8Bg": "Al Jazeera English",
  "UCknLrEdhRCp1aegoMqRaCZg": "DW News",
  "UCQfwfsi5VrQ8yKZ-UWmAEFg": "France 24 English",
  "UCoMdktPbSTixAyNGwb-UYkQ": "Sky News",
  "UC16niRr50-MSBwiO3YDb3RA": "BBC News",
  "UCSrZ3UV4jOidv8ppoVuvW9Q": "Euronews",
  "UC7fWeaHhqgM4Ry-RMpM2YYw": "TRT World",
  "UCupvZG-5ko_eiXAupbDfxWw": "CNN",
  "UC_gUM8rL-Lrg6O3adPW9K1g": "WION",
  "UCZFMm1mMw0F81Z37aaEzTUA": "NDTV",
  "UCYPvAwZP8pZhSMW8qs7cVCw": "India Today",
  "UC6RJ7-PaXg6TIH2BzZfTV7w": "Times Now",
};
const ytFeed = (id) => `https://www.youtube.com/feeds/videos.xml?channel_id=${id}`;
const YT_GLOBAL = [
  "UCNye-wNBqNL5ZzHSJj3l8Bg", "UCknLrEdhRCp1aegoMqRaCZg", "UCQfwfsi5VrQ8yKZ-UWmAEFg",
  "UCoMdktPbSTixAyNGwb-UYkQ", "UC16niRr50-MSBwiO3YDb3RA", "UCSrZ3UV4jOidv8ppoVuvW9Q",
  "UC7fWeaHhqgM4Ry-RMpM2YYw", "UCupvZG-5ko_eiXAupbDfxWw",
];
const YT_INDIA = [
  "UC_gUM8rL-Lrg6O3adPW9K1g", "UCZFMm1mMw0F81Z37aaEzTUA",
  "UCYPvAwZP8pZhSMW8qs7cVCw", "UC6RJ7-PaXg6TIH2BzZfTV7w",
];

const DIRECT_REGION_FEEDS = {
  APAC: [
    "https://feeds.bbci.co.uk/news/world/asia/rss.xml",
    "https://www.theguardian.com/world/asia/rss",
    "https://www.channelnewsasia.com/rssfeeds/8395986",
    "https://www.aljazeera.com/xml/rss/all.xml",
  ],
  INDIA: [
    // National desks — broad coverage
    "https://www.theguardian.com/world/india/rss",
    "https://timesofindia.indiatimes.com/rssfeedstopstories.cms",
    "https://feeds.feedburner.com/ndtvnews-top-stories",
    "https://www.thehindu.com/news/national/feeder/default.rss",
    "https://www.hindustantimes.com/feeds/rss/india-news/rssfeed.xml",
    "https://indianexpress.com/section/india/feed/",

    // City editions — this is what catches local events (a Bangalore bandh, a
    // Pune fire) that national desks miss or report late. Times of India city
    // feeds use numeric cityId; The Hindu and Indian Express use city slugs.
    // Metros:
    "https://timesofindia.indiatimes.com/rssfeeds/-2128833038.cms", // Bengaluru
    "https://timesofindia.indiatimes.com/rssfeeds/-2128838597.cms", // Mumbai
    "https://timesofindia.indiatimes.com/rssfeeds/-2128839596.cms", // Delhi
    "https://timesofindia.indiatimes.com/rssfeeds/-2128816011.cms", // Hyderabad
    "https://timesofindia.indiatimes.com/rssfeeds/-2128833036.cms", // Chennai
    "https://timesofindia.indiatimes.com/rssfeeds/-2128830821.cms", // Kolkata
    "https://timesofindia.indiatimes.com/rssfeeds/-2128821991.cms", // Pune
    "https://timesofindia.indiatimes.com/rssfeeds/-2128838452.cms", // Ahmedabad
    "https://timesofindia.indiatimes.com/rssfeeds/3947060.cms",     // Jaipur
    "https://timesofindia.indiatimes.com/rssfeeds/-2128819658.cms", // Lucknow
    // State capitals / major cities via The Hindu city sections:
    "https://www.thehindu.com/news/cities/bangalore/feeder/default.rss",
    "https://www.thehindu.com/news/cities/mumbai/feeder/default.rss",
    "https://www.thehindu.com/news/cities/Delhi/feeder/default.rss",
    "https://www.thehindu.com/news/cities/Hyderabad/feeder/default.rss",
    "https://www.thehindu.com/news/cities/chennai/feeder/default.rss",
    "https://www.thehindu.com/news/cities/kochi/feeder/default.rss",
    "https://www.thehindu.com/news/cities/Thiruvananthapuram/feeder/default.rss",
    "https://www.thehindu.com/news/cities/Vijayawada/feeder/default.rss",
    "https://www.thehindu.com/news/cities/bhopal/feeder/default.rss",
    // Indian Express city sections:
    "https://indianexpress.com/section/cities/bangalore/feed/",
    "https://indianexpress.com/section/cities/mumbai/feed/",
    "https://indianexpress.com/section/cities/delhi/feed/",
    "https://indianexpress.com/section/cities/pune/feed/",
    "https://indianexpress.com/section/cities/kolkata/feed/",
    "https://indianexpress.com/section/cities/chandigarh/feed/",
    // Regional papers with strong local desks — Deccan Herald (Bengaluru HQ)
    // and New Indian Express (South India) catch state-level events, esp.
    // Karnataka/Tamil Nadu/Kerala/Telangana, better than national city editions.
    "https://www.deccanherald.com/rss/karnataka.rss",
    "https://www.deccanherald.com/rss/top-stories.rss",
    "https://www.newindianexpress.com/States/Karnataka/rssfeed/?id=186&getXmlFeed=true",
    "https://www.newindianexpress.com/States/Tamil_Nadu/rssfeed/?id=185&getXmlFeed=true",
    "https://www.newindianexpress.com/States/Kerala/rssfeed/?id=60&getXmlFeed=true",
    "https://www.newindianexpress.com/States/Telangana/rssfeed/?id=193&getXmlFeed=true",
    "https://www.newindianexpress.com/States/Andhra_Pradesh/rssfeed/?id=184&getXmlFeed=true",
    "https://www.telegraphindia.com/rss/west-bengal.xml",
    "https://www.tribuneindia.com/rss/feed?catId=17", // Punjab/Haryana/Chandigarh
    // TV news groups' web newsrooms (the channels themselves have no feed)
    "https://www.indiatoday.in/rss/1206578",                       // India Today
    "https://www.news18.com/commonfeeds/v1/eng/rss/india.xml",     // News18
    "https://zeenews.india.com/rss/india-national-news.xml",       // Zee News
    // YouTube news channels (Atom feeds of latest uploads)
    ...YT_INDIA.map(ytFeed),
  ],
  EMEA: [
    // General world desks
    "https://feeds.bbci.co.uk/news/world/europe/rss.xml",
    "https://feeds.bbci.co.uk/news/world/africa/rss.xml",
    "https://feeds.bbci.co.uk/news/world/middle_east/rss.xml",
    "https://www.theguardian.com/world/middleeast/rss",
    "https://www.theguardian.com/world/africa/rss",
    "https://www.theguardian.com/world/europe-news/rss",

    // Middle East — dedicated regional desks. With active conflict, these
    // carry far more, and faster, than the world desks above.
    "https://www.aljazeera.com/xml/rss/all.xml",
    "https://www.middleeasteye.net/rss",
    "https://english.alarabiya.net/tools/rss",
    "https://www.timesofisrael.com/feed/",

    // Ukraine / Russia war — dedicated sources
    "https://kyivindependent.com/feed/",
    "https://www.pravda.com.ua/eng/rss/",
    "https://www.theguardian.com/world/ukraine/rss",
    "https://www.theguardian.com/world/russia/rss",

    // Europe — wire + regional
    "https://apnews.com/hub/europe?utm_source=rss", // AP Europe
    "https://www.euronews.com/rss?level=theme&name=news",
    "https://rss.dw.com/rdf/rss-en-eu",             // Deutsche Welle Europe
    "https://www.france24.com/en/europe/rss",

    // Africa — regional desks
    "https://allafrica.com/tools/headlines/rdf/latest/headlines.rdf",
    "https://www.theeastafrican.co.ke/rss",
    "https://mg.co.za/feed/",                        // Mail & Guardian (SA)
    "https://www.premiumtimesng.com/feed",           // Nigeria
    "https://www.enca.com/rss",                      // South Africa
    // --- additional EMEA sources with working RSS ---
    // Europe
    "https://www.lemonde.fr/en/rss/une.xml",         // Le Monde (English)
    "https://www.ansa.it/english/english_rss.xml",   // ANSA (Italy, English)
    "https://efe.com/en/feed/",                      // EFE (Spain, English)
    "https://feeds.nos.nl/nosnieuwsalgemeen",        // NOS (Netherlands)
    "https://www.rtbf.be/site-media/rss/rtbfinfo.xml", // RTBF (Belgium)
    "https://www.pap.pl/en/rss.xml",                 // PAP (Poland, English)
    // Middle East / Turkey
    "https://www.aa.com.tr/en/rss/default?cat=live", // Anadolu Agency (Turkey)
    "https://www.thenationalnews.com/rss",           // The National (UAE)
    "https://www.arabnews.com/rss.xml",              // Arab News (Saudi/Gulf)
    "https://today.lorientlejour.com/feed",          // L'Orient Today (Lebanon)
    "https://english.ahram.org.eg/rss.aspx",         // Ahram Online (Egypt)
    "https://www.ynetnews.com/Integration/StoryRss3082.xml", // Ynet (Israel)
    // Africa
    "https://www.africanews.com/feed/rss",           // Africanews (pan-African)
    "https://www.news24.com/news24/rss",             // News24 (South Africa)
    "https://nation.africa/kenya/rss",               // Nation (Kenya)
    "https://www.channelstv.com/feed/",              // Channels TV (Nigeria)
    "https://punchng.com/feed/",                     // Punch (Nigeria)
    "https://citinewsroom.com/feed/",                // Citi Newsroom (Ghana)
    "https://addisstandard.com/feed/",               // Addis Standard (Ethiopia)
    "https://www.ukrinform.net/rss/block-lastnews",  // Ukrinform (Ukraine)
  ],
  AMERICAS: [
    // US / Canada — wire + majors
    "https://feeds.bbci.co.uk/news/world/us_and_canada/rss.xml",
    "https://www.theguardian.com/us-news/rss",
    "http://rss.cnn.com/rss/cnn_us.rss",
    "https://abcnews.go.com/abcnews/usheadlines",
    "https://feeds.npr.org/1001/rss.xml",              // NPR national
    "https://feeds.nbcnews.com/nbcnews/public/news",   // NBC
    "https://www.cbc.ca/webfeed/rss/rss-topstories",   // CBC Canada
    "https://globalnews.ca/feed/",                     // Global News Canada
    "https://apnews.com/hub/us-news?utm_source=rss",   // AP US
    // Latin America — regional + local
    "https://feeds.bbci.co.uk/news/world/latin_america/rss.xml",
    "https://www.theguardian.com/world/americas/rss",
    "https://feeds.bbci.co.uk/mundo/rss.xml",
    "https://g1.globo.com/rss/g1/",                    // Brazil
    "https://www.eluniversal.com.mx/rss.xml",          // Mexico
    "https://www.clarin.com/rss/lo-ultimo/",           // Argentina
    "https://www.eltiempo.com/rss/colombia.xml",       // Colombia
    "https://elcomercio.pe/arcio/rss/",                // Peru
  ],
};

const GLOBAL_FEEDS = [
  "https://feeds.bbci.co.uk/news/world/rss.xml",
  "https://www.aljazeera.com/xml/rss/all.xml",
  "https://feeds.npr.org/1004/rss.xml",
  "http://rss.cnn.com/rss/cnn_world.rss",
  "https://feeds.skynews.com/feeds/rss/world.xml",
  "https://feeds.nbcnews.com/nbcnews/public/world",
  "https://www.reutersagency.com/feed/?best-topics=world&post_type=best",
  // Reddit — free, no API key, no rate-limit wall (unlike Twitter/X, which
  // killed free RSS/API access entirely: reading tweets now needs a paid
  // developer account, ~$100/mo minimum). Reddit's own communities often
  // break safety-relevant news (unrest, disasters, security incidents)
  // faster than wire services get to it. Subreddits chosen to match
  // ForeSecure's risk categories, not general chatter.
  "https://www.reddit.com/r/worldnews/.rss",         // general breaking world news
  "https://www.reddit.com/r/geopolitics/.rss",        // conflict / political risk
  "https://www.reddit.com/r/disaster/.rss",           // natural disasters
  "https://www.reddit.com/r/UkrainianConflict/.rss",  // active conflict tracking
  "https://www.reddit.com/r/CredibleDefense/.rss",    // vetted security/defense analysis
  // Telegram — public channels have NO native RSS (unlike Reddit). Telegram
  // only serves a plain HTML preview at t.me/s/<channel>, no XML. RSSHub is
  // an open-source bridge that scrapes that HTML and republishes it as RSS;
  // this uses RSSHub's free public instance since self-hosting is out of
  // scope here. Be aware this is the LEAST reliable source in the whole feed
  // list — the public instance gets rate-limited or blocked by Telegram
  // periodically, and can go down with no warning. The 4s timeout + cache
  // already in place means a dead RSSHub simply contributes nothing that
  // cycle, same as any other dead feed — it won't hang or break /api/news.
  // Channels chosen for crisis/breaking-news signal, not general chatter.
  "https://rsshub.app/telegram/channel/breaking_news",     // Breaking News Now
  "https://rsshub.app/telegram/channel/ntdaily",            // NTD breaking wire
  "https://rsshub.app/telegram/channel/RALee85",            // conflict/OSINT analysis
  "https://rsshub.app/telegram/channel/UkraineNow",         // Ukraine conflict updates
  // YouTube news channels (Atom feeds of latest uploads; no key needed)
  ...YT_GLOBAL.map(ytFeed),
  // Bluesky — per-profile RSS, free. Handles are the outlets' domains; wrong
  // ones just return nothing (see /api/news?health=1).
  "https://bsky.app/profile/apnews.com/rss",
  "https://bsky.app/profile/npr.org/rss",
  "https://bsky.app/profile/aljazeera.com/rss",
  "https://bsky.app/profile/theguardian.com/rss",
];

// USGS — significant earthquakes over the last day, magnitude 4.5+, worldwide.
// GeoJSON with exact coordinates and magnitude on every feature.
const USGS_FEED =
  "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson";

// ---------------------------------------------------------------------------
// RSS PARSER (unchanged from your version)
// ---------------------------------------------------------------------------
function stripCDATA(s) {
  const m = /^<!\[CDATA\[([\s\S]*)\]\]>$/.exec(s.trim());
  return m ? m[1] : s;
}
function decodeEntities(s) {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&apos;/g, "'");
}
function stripTags(s) {
  // A space, not empty string, replaces each tag — deleting tags outright
  // would run adjacent paragraphs together with no space between them
  // ("...last hour" + "Russian strikes..." becomes "hourRussian strikes").
  return s.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}
function extractTag(block, tag) {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i");
  const m = re.exec(block);
  if (!m) return "";
  // Decode entities BEFORE stripping tags, not after. Some sources (The
  // Guardian's RSS among them) double-encode their HTML — the tags arrive as
  // literal text "&lt;p&gt;", not real angle brackets. Stripping first can't
  // touch that text since it doesn't look like a tag yet; only afterward does
  // decoding turn it into a real <p>, by which point stripping has already
  // run and the tag is left sitting in the output as visible text. Decoding
  // first means stripTags always sees genuine tags, whichever way the source
  // encoded them.
  return stripTags(decodeEntities(stripCDATA(m[1]).trim()));
}
function parseRSS(xml) {
  const items = [];
  const itemRe = /<item>([\s\S]*?)<\/item>/g;
  let match;
  while ((match = itemRe.exec(xml)) !== null) {
    const block = match[1];
    const title = extractTag(block, "title");
    const link = extractTag(block, "link");
    const pubDate = extractTag(block, "pubDate");
    const description = extractTag(block, "description");
    if (title && link) items.push({ title, link, pubDate, description });
  }
  // Reddit (and Atom feeds generally — YouTube, Mastodon) don't use classic
  // RSS <item> blocks, they use Atom <entry> blocks with a self-closing
  // <link href="..."/> instead of a <link>text</link>, and <updated>/<summary>
  // instead of <pubDate>/<description>. Without this, every Reddit feed above
  // would silently return zero items — parseRSS would find no <item> tags and
  // just move on, no error, no article, nothing.
  if (items.length === 0 && /<entry[\s>]/.test(xml)) {
    const entryRe = /<entry[\s>][\s\S]*?<\/entry>/g;
    let em;
    while ((em = entryRe.exec(xml)) !== null) {
      const block = em[0];
      const title = extractTag(block, "title");
      // Atom link is an attribute, not tag content: <link href="..." />
      const linkMatch = /<link[^>]*href="([^"]+)"/.exec(block);
      const link = linkMatch ? decodeEntities(linkMatch[1]) : "";
      // Prefer <published>: YouTube's <updated> shifts when a video is merely
      // edited, which would let old uploads slip past the age filter.
      const pubDate = extractTag(block, "published") || extractTag(block, "updated");
      const description =
        extractTag(block, "summary") || extractTag(block, "content") || extractTag(block, "media:description");
      if (title && link) items.push({ title, link, pubDate, description });
    }
  }
  return items;
}
function sourceFromUrl(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, "");
    // Reddit: every subreddit's RSS shares the same hostname, so without this
    // every Reddit item would show source "reddit.com" — useless for telling
    // r/worldnews apart from r/geopolitics. Pull the subreddit from the path.
    if (host.includes("reddit.com")) {
      const m = u.pathname.match(/\/r\/([^/]+)/);
      return m ? `r/${m[1]}` : "Reddit";
    }
    // Telegram (via RSSHub bridge): the hostname is always rsshub.app
    // regardless of which channel it's proxying, so — same problem as
    // Reddit — every item would otherwise show source "rsshub.app". Pull
    // the actual channel name out of the path instead.
    if (host.includes("rsshub.app") && u.pathname.includes("/telegram/channel/")) {
      const m = u.pathname.match(/\/telegram\/channel\/([^/]+)/);
      return m ? `Telegram: ${m[1]}` : "Telegram";
    }
    // YouTube: all channel feeds share one URL path; the channel_id says which.
    if (host.includes("youtube.com")) {
      const id = u.searchParams.get("channel_id");
      return YT_NAMES[id] ? `YouTube: ${YT_NAMES[id]}` : "YouTube";
    }
    // Bluesky: the handle is in the path (/profile/<handle>/rss).
    if (host.includes("bsky.app")) {
      const m = u.pathname.match(/\/profile\/([^/]+)/);
      return m ? `Bluesky: ${m[1]}` : "Bluesky";
    }
    if (host.includes("bbc")) return "BBC News";
    if (host.includes("theguardian")) return "The Guardian";
    if (host.includes("aljazeera")) return "Al Jazeera";
    if (host.includes("npr")) return "NPR";
    if (host.includes("cnn")) return "CNN";
    if (host.includes("skynews")) return "Sky News";
    if (host.includes("nbcnews")) return "NBC News";
    if (host.includes("reuters")) return "Reuters";
    if (host.includes("channelnewsasia")) return "CNA";
    if (host.includes("timesofindia")) return "Times of India";
    if (host.includes("ndtv")) return "NDTV";
    if (host.includes("thehindu")) return "The Hindu";
    if (host.includes("hindustantimes")) return "Hindustan Times";
    if (host.includes("globo")) return "G1";
    if (host.includes("abcnews")) return "ABC News";
    return host;
  } catch {
    return "News wire";
  }
}
// Feeds that are one city's (or one state's) local desk. Stories from them are
// local to that place even when the headline never names it ("Fire breaks out
// at factory, 3 injured"), so they fall back to the desk's own location when
// no place is found in the text. Substring match, case-insensitive.
const FEED_PLACE = {
  "-2128833038.cms": "Bengaluru",       // Times of India city desks
  "-2128838597.cms": "Mumbai",
  "-2128839596.cms": "Delhi",
  "-2128816011.cms": "Hyderabad",
  "-2128833036.cms": "Chennai",
  "-2128830821.cms": "Kolkata",
  "-2128821991.cms": "Pune",
  "-2128838452.cms": "Ahmedabad",
  "/3947060.cms": "Jaipur",
  "-2128819658.cms": "Lucknow",
  "thehindu.com/news/cities/bangalore": "Bengaluru",   // The Hindu city desks
  "thehindu.com/news/cities/mumbai": "Mumbai",
  "thehindu.com/news/cities/delhi": "Delhi",
  "thehindu.com/news/cities/hyderabad": "Hyderabad",
  "thehindu.com/news/cities/chennai": "Chennai",
  "thehindu.com/news/cities/kochi": "Kochi",
  "thehindu.com/news/cities/thiruvananthapuram": "Thiruvananthapuram",
  "thehindu.com/news/cities/vijayawada": "Vijayawada",
  "thehindu.com/news/cities/bhopal": "Bhopal",
  "indianexpress.com/section/cities/bangalore": "Bengaluru",   // Indian Express
  "indianexpress.com/section/cities/mumbai": "Mumbai",
  "indianexpress.com/section/cities/delhi": "Delhi",
  "indianexpress.com/section/cities/pune": "Pune",
  "indianexpress.com/section/cities/kolkata": "Kolkata",
  "indianexpress.com/section/cities/chandigarh": "Chandigarh",
  "deccanherald.com/rss/karnataka": "Karnataka",       // state desks
  "States/Karnataka": "Karnataka",
  "States/Tamil_Nadu": "Tamil Nadu",
  "States/Kerala": "Kerala",
  "States/Telangana": "Telangana",
  "States/Andhra_Pradesh": "Andhra Pradesh",
  "telegraphindia.com/rss/west-bengal": "West Bengal",
  "tribuneindia.com/rss/feed?catId=17": "Chandigarh",
};
function feedDefaultPlace(url) {
  const u = url.toLowerCase();
  for (const [key, place] of Object.entries(FEED_PLACE)) {
    if (u.includes(key.toLowerCase())) return place;
  }
  return null;
}
function placeByName(name) {
  const p = PLACES.find((x) => x.name === name);
  return p ? { name: p.name, lat: p.lat, lng: p.lng, region: p.region, level: levelOf(p.name) } : null;
}

async function fetchFeed(url) {
  // Per-feed timeout is essential: all feeds are fetched with Promise.all, so
  // without it a single dead or slow feed would stall the entire /api/news
  // response until the platform kills the function — the user sees an endless
  // "Connecting to the feed...". 4s is generous for RSS; a feed slower than
  // that is treated as absent (returns []) and the rest proceed.
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4000);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; ForeSecureBot/1.0)" },
      signal: ctrl.signal,
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const defaultPlace = feedDefaultPlace(url);
    return parseRSS(xml).map((item) => ({ ...item, source: sourceFromUrl(url), defaultPlace }));
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

// USGS returns GeoJSON, not RSS — its own small fetch+map.
async function fetchEarthquakes() {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4000);
  try {
    const res = await fetch(USGS_FEED, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; ForeSecureBot/1.0)" },
      signal: ctrl.signal,
    });
    if (!res.ok) return [];
    const data = await res.json();
    if (!Array.isArray(data.features)) return [];

    return data.features
      .map((f) => {
        const p = f.properties || {};
        const g = f.geometry || {};
        const coords = g.coordinates || [];
        const lng = Number(coords[0]);
        const lat = Number(coords[1]);
        const mag = Number(p.mag);
        if (!isFinite(lat) || !isFinite(lng) || !isFinite(mag)) return null;

        // p.place looks like "24km SSE of Some Town, Country"
        const place = (p.place || "Unknown location").replace(/^\d+\s*km.*?of\s*/i, "");
        return {
          title: `M${mag.toFixed(1)} earthquake — ${place}`,
          url: p.url || "https://earthquake.usgs.gov/",
          source: "USGS",
          _ts: p.time || Date.now(),
          // magnitude drives severity: 6.0+ HIGH, 5.0-5.9 MEDIUM, 4.5-4.9 LOW
          risk: mag >= 6.0 ? "HIGH" : mag >= 5.0 ? "MEDIUM" : "LOW",
          tag: "Earthquake",
          mag,
          lat,
          lng,
          place,
        };
      })
      .filter(Boolean);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

function normalizeForDedupe(title) {
  return title.toLowerCase().replace(/[^a-z0-9 ]/g, "").slice(0, 60);
}

// Widened from 10h to 18h. Risk-filtered feeds yield far fewer matches than an
// unfiltered feed, so a short window was leaving boxes near-empty; 18h keeps
// coverage up without letting genuinely stale items surface.
const MAX_AGE_MS = 18 * 60 * 60 * 1000;

// Items kept per region. This was 10, which capped the whole dashboard at ~40
// alerts and left India with a handful, most of them unplottable.
const REGION_CAP = 30;

function buildNewsItem(raw, fallbackRegion) {
  const risk = classifyRisk(raw.title);
  if (!risk) return null;

  const ts = raw.pubDate ? new Date(raw.pubDate).getTime() : NaN;
  if (!ts || isNaN(ts) || Date.now() - ts > MAX_AGE_MS) return null;

  let loc = findLocation(`${raw.title} ${raw.description || ""}`);
  let inferred = false;
  if (!loc && raw.defaultPlace) {
    loc = placeByName(raw.defaultPlace);
    inferred = Boolean(loc);
  }
  const region = loc ? loc.region : fallbackRegion;
  if (!region) return null;

  return {
    title: raw.title,
    url: raw.link,
    source: raw.source,
    publishedAt: new Date(ts).toISOString(),
    tag: categorize(raw.title),
    risk,
    description: (raw.description || "").slice(0, 400),
    // inferred: true means the pin is the feed's city desk, not a place named in
    // the story. Fine for the map, but anything that acts on proximity (e.g.
    // emailing nearby staff) should ignore these.
    location: loc ? { name: loc.name, lat: loc.lat, lng: loc.lng, level: loc.level, ...(inferred ? { inferred: true } : {}) } : null,
    region,
    _ts: ts,
  };
}

// Earthquakes already have coordinates, magnitude, and region — just shape
// them like a news item so the front end treats them identically.
function buildQuakeItem(q) {
  if (Date.now() - q._ts > MAX_AGE_MS) return null;
  // USGS names the place ("Barpak, Nepal"), so use that first. The lat/lng boxes
  // are only the fallback (open ocean, or places not in the gazetteer) because
  // the India box also covers Pakistan, Nepal, Bangladesh and Sri Lanka.
  const named = findLocation(q.place);
  const region = named ? named.region : regionFromCoords(q.lat, q.lng);
  return {
    title: q.title,
    url: q.url,
    source: "USGS",
    publishedAt: new Date(q._ts).toISOString(),
    tag: "Earthquake",
    risk: q.risk,
    description: `Magnitude ${q.mag.toFixed(1)} earthquake near ${q.place}.`,
    location: { name: q.place, lat: q.lat, lng: q.lng },
    region,
    _ts: q._ts,
  };
}

// Fetches every configured feed once and reports which ones return items.
// Open /api/news?health=1 on the deployed site. It runs from Vercel's servers,
// which is the vantage point that matters: some sources (Reddit especially)
// block cloud IPs even though they work fine from a home browser.
async function checkFeed(url) {
  const started = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4000);
  try {
    const r = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; ForeSecureBot/1.0)" },
      signal: ctrl.signal,
    });
    if (!r.ok) return { url, status: r.status, items: 0, ms: Date.now() - started };
    const xml = await r.text();
    return { url, status: r.status, items: parseRSS(xml).length, ms: Date.now() - started };
  } catch (e) {
    return { url, status: e && e.name === "AbortError" ? "timeout" : "error", items: 0, ms: Date.now() - started };
  } finally {
    clearTimeout(timer);
  }
}

async function feedHealth(res) {
  const urls = [...new Set([...Object.values(DIRECT_REGION_FEEDS).flat(), ...GLOBAL_FEEDS])];
  const results = await Promise.all(urls.map(checkFeed));
  const dead = results.filter((r) => r.items === 0);
  const working = results.filter((r) => r.items > 0);
  res.setHeader("Cache-Control", "no-store");
  res.status(200).json({
    checked: results.length,
    working: working.length,
    dead: dead.length,
    deadFeeds: dead.map(({ url, status, ms }) => ({ url, status, ms })),
    workingFeeds: working.map(({ url, items, ms }) => ({ url, items, ms })),
  });
}

export default async function handler(req, res) {
  if (req.query && req.query.health) return feedHealth(res);
  try {
    const [directResultsArr, globalRaw, quakes] = await Promise.all([
      Promise.all(
        REGION_KEYS.map(async (key) => {
          const lists = await Promise.all(DIRECT_REGION_FEEDS[key].map(fetchFeed));
          return [key, lists.flat()];
        })
      ),
      Promise.all(GLOBAL_FEEDS.map(fetchFeed)).then((l) => l.flat()),
      fetchEarthquakes(),
    ]);

    const directResults = Object.fromEntries(directResultsArr);

    // Pre-build quake items once and bucket them by region.
    const quakeByRegion = { APAC: [], INDIA: [], EMEA: [], AMERICAS: [] };
    for (const q of quakes) {
      const item = buildQuakeItem(q);
      if (item) quakeByRegion[item.region].push(item);
    }

    const regions = {};

    for (const key of REGION_KEYS) {
      const seen = new Set();
      const items = [];

      // earthquakes first — they are the highest-confidence, best-located items
      for (const item of quakeByRegion[key]) {
        const dupe = normalizeForDedupe(item.title);
        if (seen.has(dupe)) continue;
        seen.add(dupe);
        items.push(item);
      }

      for (const raw of directResults[key]) {
        const item = buildNewsItem(raw, key);
        if (!item) continue;
        const dupe = normalizeForDedupe(item.title);
        if (seen.has(dupe)) continue;
        seen.add(dupe);
        items.push(item);
      }

      for (const raw of globalRaw) {
        const item = buildNewsItem(raw, null);
        if (!item || item.region !== key) continue;
        const dupe = normalizeForDedupe(item.title);
        if (seen.has(dupe)) continue;
        seen.add(dupe);
        items.push(item);
      }

      // Most recent first. Severity already decided admission; within the
      // survivors, freshness is what keeps the box from looking stale.
      items.sort((a, b) => b._ts - a._ts);
      regions[key] = items.slice(0, REGION_CAP).map(({ _ts, ...rest }) => rest);
    }

    // Combined feed for the ticker / global view.
    const all = [];
    const globalSeen = new Set();
    for (const key of REGION_KEYS) {
      for (const item of regions[key]) {
        const dupe = normalizeForDedupe(item.title);
        if (globalSeen.has(dupe)) continue;
        globalSeen.add(dupe);
        all.push(item);
      }
    }
    all.sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt));

    // Persist BEFORE responding. This used to run after res.json(), but a
    // serverless function can be frozen the moment the response is sent, so the
    // save could silently never finish and history would have gaps. The wait is
    // capped at 2.5s so a slow database cannot hold the page hostage, and since
    // this route is served from cache with stale-while-revalidate, visitors
    // almost never sit through this run anyway.
    const saving = saveEvents(all)
      .then(({ failed }) => {
        if (failed > 0) console.error(`saveEvents: ${failed} of ${all.length} items failed to persist`);
      })
      .catch((err) => console.error("saveEvents: batch failed entirely —", err.message));
    await Promise.race([saving, new Promise((resolve) => setTimeout(resolve, 2500))]);

    // Cache strategy tuned so users almost never wait on the ~88-feed fetch:
    //   s-maxage=120        — a fresh response is reused for 2 minutes
    //   stale-while-revalidate=600 — for 10 more minutes, the (stale) cached
    //     copy is served INSTANTLY while a fresh fetch runs in the background.
    // Net effect: the slow multi-feed fetch happens out of band, and visitors
    // get an immediate response almost every time rather than waiting for it.
    res.setHeader("Cache-Control", "s-maxage=120, stale-while-revalidate=600");
    res.status(200).json({
      all: all.slice(0, REGION_CAP * 4),
      regions,
      updatedAt: new Date().toISOString(),
    });

  } catch (err) {
    return res.status(500).json({ error: "Could not reach the news providers." });
  }
}
