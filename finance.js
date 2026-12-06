// Pure helpers shared by app.js: the savings-interest model and small formatting/color utilities.
// No Supabase or DOM code here, so these are easy to unit-test on their own.

export const PLAN_DEFS = {
  annual: { label: "פיקדון שנתי", rate: 0.10, termDays: 365, short: "שנה" },
  monthly: { label: "פיקדון חודשי", rate: 0.04, termDays: 30, short: "חודש" },
};

// Simple interest, pro-rated by elapsed days and capped at the plan's term.
export function planValueNow(plan, now = Date.now()) {
  const elapsedMs = now - new Date(plan.start_ts).getTime();
  const elapsedDays = Math.max(0, elapsedMs / 86400000);
  const cappedDays = Math.min(elapsedDays, plan.term_days);
  const interest = plan.principal * plan.rate_annual * (cappedDays / 365);
  return {
    value: plan.principal + interest,
    interest,
    matured: elapsedDays >= plan.term_days,
    progress: Math.max(0, Math.min(1, elapsedDays / plan.term_days)),
    daysLeft: Math.max(0, Math.ceil(plan.term_days - elapsedDays)),
  };
}

export function projectMaturity(planType, amount) {
  const def = PLAN_DEFS[planType];
  const principal = Math.max(0, Number(amount) || 0);
  const interest = principal * def.rate * (def.termDays / 365);
  return { payout: principal + interest, interest };
}

export function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

export function fmt(n) {
  n = Number(n) || 0;
  return "₪" + n.toLocaleString("he-IL", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function fmtDate(ts) {
  try { return new Date(ts).toLocaleDateString("he-IL", { day: "numeric", month: "short", year: "numeric" }); }
  catch { return ""; }
}

export function fmtDateTime(ts) {
  try {
    return new Date(ts).toLocaleDateString("he-IL", { day: "numeric", month: "short" }) + " · " +
      new Date(ts).toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" });
  } catch { return ""; }
}

export function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

// App-wide theme colors a kid can pick, spaced around the wheel and kept out of the
// amber band (reserved for the savings/interest accent) and the danger-red band.
const THEME_HUES = [165, 205, 235, 275, 310, 340, 95, 15];
function hslToHex(h, s, l) {
  s /= 100; l /= 100;
  const f = (n) => {
    const k = (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)))));
  };
  const hx = (v) => v.toString(16).padStart(2, "0");
  return "#" + hx(f(0)) + hx(f(8)) + hx(f(4));
}
export const AVATAR_COLORS = THEME_HUES.map((h) => hslToHex(h, 62, 45));
export const ANIMALS = ["🐶", "🐱", "🐰", "🦊", "🐼", "🐨", "🦁", "🐯", "🐸", "🐵", "🦄", "🐧", "🐢", "🐥", "🐻", "🐷"];
export function colorFor(idx) { return AVATAR_COLORS[idx % AVATAR_COLORS.length]; }
export function initials(name) { name = (name || "").trim(); return name ? name[0].toUpperCase() : "?"; }
export function avatarColorOf(k) { return (k && k.color) || colorFor(0); }
export function avatarGlyphOf(k) { return (k && k.animal) || (k ? initials(k.name) : "?"); }

// ---------- color math for the per-kid app theme ----------
function hexToRgb(hex) {
  hex = hex.replace("#", "");
  return { r: parseInt(hex.substr(0, 2), 16), g: parseInt(hex.substr(2, 2), 16), b: parseInt(hex.substr(4, 2), 16) };
}
function rgbToHex(r, g, b) {
  const h = (v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0");
  return "#" + h(r) + h(g) + h(b);
}
export function mixHex(hexA, hexB, t) {
  const a = hexToRgb(hexA), b = hexToRgb(hexB);
  return rgbToHex(a.r + (b.r - a.r) * t, a.g + (b.g - a.g) * t, a.b + (b.b - a.b) * t);
}
export function relLuminance(hex) {
  const c = hexToRgb(hex);
  const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
}
export function isDarkTheme() {
  const attr = document.documentElement.getAttribute("data-theme");
  if (attr === "dark") return true;
  if (attr === "light") return false;
  return !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
}
export const DEFAULT_THEME_COLOR = "#0E7C66";
export function computeAppTheme(hex) {
  hex = hex || DEFAULT_THEME_COLOR;
  const dark = isDarkTheme();
  let primary, primaryDark, primaryTint;
  if (dark) {
    primary = mixHex(hex, "#FFFFFF", 0.18);
    primaryDark = mixHex(hex, "#000000", 0.22);
    primaryTint = mixHex(hex, "#0D1917", 0.82);
  } else {
    primary = hex;
    primaryDark = mixHex(hex, "#000000", 0.30);
    primaryTint = mixHex(hex, "#FFFFFF", 0.87);
  }
  const worstLum = Math.max(relLuminance(primary), relLuminance(primaryDark));
  const heroDark = worstLum > 0.35;
  return {
    primary, primaryDark, primaryTint,
    heroInk: heroDark ? "#16302B" : "#FFFFFF",
    heroInkSoft: heroDark ? "rgba(22,48,43,.14)" : "rgba(255,255,255,.22)",
  };
}
