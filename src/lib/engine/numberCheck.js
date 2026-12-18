/**
 * Number check (ATLAS Agent Autonomy Standard, Phase 4) — PURE, no I/O.
 *
 * After NEXUS writes a final answer, every numeric figure in it must be
 * traceable to the turn's tool results:
 *   - the same value (commas / Indian grouping / a trailing % are formatting),
 *   - a tool value rounded to the precision the answer shows,
 *   - a fraction in the data shown as a percentage (0.455 → 45.5%), or
 *   - a percentage computed from two tool values, to 1 decimal.
 * Ignored: years 1900–2100, dates, times, list ordinals (1. / 2) / 3rd), and
 * numbers ≤ 10 that are not followed by %.
 *
 * The caller re-asks the model ONCE with `fixInstruction(unsupported)`; if
 * figures are still unsupported it keeps the answer and appends `noteLine(n)`.
 */

const MONTHS = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";

/** Patterns blanked out before figures are read: they are dates, times or ordinals, not figures. */
const IGNORE = [
  /\b\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?\b/g, // ISO dates / timestamps
  /\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b/g, // 18/12/2026, 18-12-26, 18.12.2026
  new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?(?:${MONTHS})\\b\\.?(?:,?\\s+\\d{4})?`, "gi"), // 18 Dec 2026
  new RegExp(`\\b(?:${MONTHS})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\b(?:,?\\s+\\d{4})?`, "gi"), // Dec 18, 2026
  /\b\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm|ist|utc)?\b/gi, // 10:30, 07:15 IST
  /\b\d{1,2}\s*(?:am|pm)\b/gi, // 7 pm
  /\b\d+(?:st|nd|rd|th)\b/gi, // 3rd
  /^\s*(?:[-*•]\s*)?\d{1,3}[.)](?=\s)/gm, // "1. " / "2) " list ordinals
  /#\d+\b/g, // #3
];

// A figure: digits with optional thousands grouping (1,234 / 1,23,456), decimals and a %.
const FIGURE = /(?<![\w.])(\d{1,3}(?:,\d{2,3})+|\d+)(\.\d+)?(\s?%)?(?![\w])/g;

const toNumber = (s) => Number(String(s).replace(/,/g, ""));
const decimals = (frac) => (frac ? frac.length - 1 : 0);
const roundTo = (n, d) => Math.round(n * 10 ** d) / 10 ** d;

/**
 * Figures in an answer that must be checked: [{ raw, value, percent, decimals }].
 */
export function extractFigures(text) {
  let s = String(text ?? "");
  for (const re of IGNORE) s = s.replace(re, (m) => " ".repeat(m.length));
  const out = [];
  for (const m of s.matchAll(FIGURE)) {
    const [, int, frac, pct] = m;
    const value = toNumber(int + (frac || ""));
    if (!Number.isFinite(value)) continue;
    const percent = !!pct;
    if (!percent && !frac && !int.includes(",") && value >= 1900 && value <= 2100) continue; // a year
    if (!percent && value <= 10) continue;
    out.push({ raw: (int + (frac || "") + (pct ? "%" : "")).trim(), value, percent, decimals: decimals(frac) });
  }
  return out;
}

const DATA_NUMBER = /(?<![\w.])(?:\d{1,3}(?:,\d{2,3})+|\d+)(?:\.\d+)?(?![\w])/g;
const MAX_POOL = 400; // distinct tool values used for the pairwise percentage check

/** Every numeric value in the tool results (strings or objects), de-duplicated. */
export function numbersIn(results) {
  const set = new Set();
  const add = (v) => {
    if (typeof v === "number" && Number.isFinite(v)) set.add(v);
  };
  const walkText = (t) => {
    for (const m of String(t).matchAll(DATA_NUMBER)) add(toNumber(m[0]));
  };
  for (const r of Array.isArray(results) ? results : [results]) {
    if (r == null) continue;
    if (typeof r === "string") walkText(r);
    else if (typeof r === "number") add(r);
    else walkText(JSON.stringify(r));
  }
  return set;
}

/** Is one figure traceable to the tool values? */
export function supported(fig, pool, poolList = [...pool]) {
  const v = fig.value;
  if (pool.has(v)) return true;
  for (const n of poolList) {
    if (roundTo(n, fig.decimals) === v) return true; // the answer rounded a tool value
    if (fig.percent && roundTo(n * 100, fig.decimals) === v && Math.abs(n) <= 1) return true; // a fraction shown as %
  }
  if (fig.percent) {
    const list = poolList.filter((n) => n > 0).slice(0, MAX_POOL);
    const d = Math.min(1, fig.decimals);
    for (const a of list) for (const b of list) if (a !== b && roundTo((a / b) * 100, d) === roundTo(v, d)) return true;
  }
  return false;
}

/**
 * Checks an answer against the turn's tool results.
 * Returns { numbersChecked, unsupported: [raw…] } (unsupported de-duplicated).
 */
export function checkNumbers(answer, toolResults) {
  const figs = extractFigures(answer);
  if (!figs.length) return { numbersChecked: 0, unsupported: [] };
  const pool = numbersIn(toolResults);
  const list = [...pool];
  const bad = [];
  for (const f of figs) if (!supported(f, pool, list) && !bad.includes(f.raw)) bad.push(f.raw);
  return { numbersChecked: figs.length, unsupported: bad };
}

/** The one re-ask sent to the model when figures cannot be traced. */
export function fixInstruction(unsupported) {
  return (
    `These figures in your answer do not appear in the tool results: ${unsupported.slice(0, 20).join(", ")}. ` +
    "Rewrite the answer: correct each figure from the tool results, or remove it. Do not add any new figure that is not in the tool results. Reply with the corrected answer only."
  );
}

/** The line appended when figures are still unsupported after the re-ask. */
export function noteLine(n) {
  return `Note: ${n} figure${n === 1 ? "" : "s"} above could not be traced to the data and may be inaccurate.`;
}
