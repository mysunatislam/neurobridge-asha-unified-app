// Pilot log values: finite numbers (3 decimals), booleans, null, and short ids such as "arm_raise"
// or "confirm_no". Anything else, above all free text a person typed or said, is dropped.
const ID = /^[a-z0-9_.:-]{1,40}$/i;

/** @param {Record<string, unknown>} data @returns {Record<string, string | number | boolean | null>} */
export function cleanPilotData(data) {
  /** @type {Record<string, string | number | boolean | null>} */
  const out = {};
  for (const [k, v] of Object.entries(data ?? {})) {
    if (!ID.test(k)) continue;
    if (typeof v === "number") out[k] = Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null;
    else if (typeof v === "boolean" || v === null) out[k] = v;
    else if (typeof v === "string" && ID.test(v)) out[k] = v;
  }
  return out;
}
