// ForeSecure — design tokens (LIGHT MODE · DEEP BLUE)
//
// Palette: deep corporate blue on white. Modern-SaaS crispness with bold,
// alive energy. The old gold/black/red identity is retired.
//
// IMPORTANT — why the token names still say "gold"/"red":
// Every component across the codebase references T.gold as "the brand accent"
// and T.red as "the threat signal". Renaming them would mean editing hundreds
// of call sites. Instead the NAMES stay and the VALUES are repointed: "gold"
// now IS the deep blue accent, "red" stays a (deepened) alert red. This keeps
// one source of truth and lets the whole site reskin from this file alone.

export const T = {
  // surfaces — clean white with cool-tinted greys for depth
  void:    "#EEF2F7",   // page base — soft cool off-white, not glaring
  hull:    "#E4EAF1",   // secondary surface — a touch deeper than base
  panel:   "#FFFFFF",   // raised card (lifted by shadow, not fill)
  ridge:   "#DCE3EC",   // borders / hairlines (cool, visible)
  ridgeHi: "#BCC8D6",   // hover borders

  // ink — deep navy-black for strong readability (fixes the "light grey" text)
  ink:     "#0C1B2A",   // primary text — near-black navy
  inkMid:  "#4A5A6E",   // secondary text (metadata, captions)
  body:    "#293849",   // long-form body copy — dark, comfortable to read
  inkLow:  "#6B7A8D",   // tertiary / captions

  // brand accent — DEEP BLUE (occupies the old "gold" slots everywhere)
  gold:    "#1D63C4",   // primary blue accent
  goldDim: "#0F4C9A",   // deeper blue — borders, hovers
  goldWash:"rgba(29,99,196,0.08)",   // faint blue tint for pills/washes

  // a genuinely bright blue for "pop" moments (buttons hover, highlights)
  blueBright: "#3B82E6",

  // signal (threat states only) — deepened alert red, reads on white
  red:     "#D42A3C",
  redDim:  "#F0B8BE",
  redWash: "rgba(212,42,60,0.08)",
  amber:   "#C77D14",
  green:   "#1E9E5A",

  // Risk tier palette — BOLD saturated card fills (like a risk matrix), with
  // dark navy text kept readable on top (verified: red 4.9:1, orange 7:1,
  // yellow 10:1). Fills are near-solid so cards read as vivid colour blocks.
  riskHigh:     "#C0182B",              // deep red — badge text/HIGH
  riskHighBg:   "rgba(232,86,78,0.85)", // bold red card fill
  riskHighBd:   "rgba(200,30,45,0.9)",  // strong red border
  riskMed:      "#8A3D02",              // deep orange — badge text/MEDIUM
  riskMedBg:    "rgba(242,145,61,0.9)", // bold orange card fill
  riskMedBd:    "rgba(214,110,20,0.95)",// strong orange border
  riskLow:      "#6B5300",              // deep amber — badge text/LOW
  riskLowBg:    "rgba(244,196,48,0.92)",// bold yellow card fill
  riskLowBd:    "rgba(210,168,20,0.95)",// strong yellow border

  // elevation — light mode lifts cards with shadow, not borders. Cool-tinted
  // so shadows read as blue-grey depth, not muddy black.
  shadow:   "rgba(15,40,80,0.08)",
  shadowHi: "rgba(15,40,80,0.16)",
  shadowLg: "rgba(15,40,80,0.22)",
};

export const FONTS =
  "https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;600;700&family=Inter:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500&display=swap";