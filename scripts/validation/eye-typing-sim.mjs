// How fast and how reliably can someone type with ASHA's eye-typing board? A simulation, not a
// measurement: it drives the app's own speller (src/features/eyespeak/speller.js) the way a careful
// user would (type letters until the word is offered, take the word, delete any wrong letter, go
// Back from a wrong group) and gives each look a gaze error drawn from a 2D Gaussian.
//   node scripts/validation/eye-typing-sim.mjs [--runs 400] [--out file.json]
// Error levels: the worst error a person can have and still be offered each board (the app's check
// thresholds: mean 0.06 / 0.11 / 0.18 of the screen for 9 / 6 / 2 tiles), and half of that.
// Time per look: the 1.1 s dwell + 0.6 s to move and settle. Going back on 6 tiles or halves is
// closing the eyes for 2 s (+0.5 s). A look landing on an empty cell is wasted and repeated.
import { writeFile } from "node:fs/promises";
import { applyAct, route, spellTree, walk } from "../../src/features/eyespeak/speller.js";

const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
const RUNS = +arg("--runs", 400);
const LAYOUT = { 9: [3, 3], 6: [3, 2], 2: [2, 1] };
const ADMIT = { 9: 0.06, 6: 0.11, 2: 0.18 };
const LOOK_S = 1.1 + 0.6, CLOSE_BACK_S = 2.5, MAX_LOOKS = 600;
const PHRASES = ["i need water", "please call my daughter", "my back hurts", "turn off the light", "i love you", "i want to sit up", "the pain is worse today", "thank you"];

let seed = 12345;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const gauss = () => Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand());

function look(size, n, i, sigma) {
  const [c, r] = LAYOUT[size];
  const x = Math.min(0.9999, Math.max(0, ((i % c) + 0.5) / c + gauss() * sigma));
  const y = Math.min(0.9999, Math.max(0, (Math.floor(i / c) + 0.5) / r + gauss() * sigma));
  const j = Math.floor(x * c) + c * Math.floor(y * r);
  return j < n ? j : -1; // -1: an empty cell
}

function nextTarget(text, goal, tree) {
  if (!goal.startsWith(text)) return "k-delete";
  if (text === goal) return "k-speak";
  const rest = goal.slice(text.length);
  const typed = /([a-z']*)$/.exec(text)[1];
  const word = goal.slice(text.length - typed.length).split(" ")[0];
  if (rest[0] === " ") return "k-space";
  // Take the word as soon as it is offered (a word pick also types the space after it).
  const done = text.length - typed.length + word.length === goal.length;
  if (!done && route(tree, `w-${word}`)) return `w-${word}`;
  if (done && route(tree, `w-${word}`) && word.length - typed.length > 1) return `w-${word}`;
  return `k-${rest[0]}`;
}

function typePhrase(size, sigma, goal) {
  let text = "", path = [], looks = 0, wrong = 0, seconds = 0;
  while (looks < MAX_LOOKS) {
    const tree = spellTree(size, text);
    // A word pick types "word " even at the end; treat a trailing space as done.
    if (text.trimEnd() === goal && !goal.startsWith(text)) text = text.trimEnd();
    const target = nextTarget(text, goal, tree);
    const want = route(tree, target);
    if (!want) throw new Error(`no route to ${target} on ${size}`);
    const node = walk(tree, path);
    const onTrack = path.every((id, k) => want[k] === id);
    if (!onTrack) {
      const backTile = node.options.findIndex((o) => o.id === "k-back");
      if (backTile < 0) { path = path.slice(0, -1); seconds += CLOSE_BACK_S; continue; }
      looks++; seconds += LOOK_S;
      const j = look(size, node.options.length, backTile, sigma);
      if (j < 0) continue;
      if (j !== backTile) wrong++;
      ({ text, path } = pick(node.options[j], text, path));
      continue;
    }
    const intended = node.options.findIndex((o) => o.id === want[path.length]);
    looks++; seconds += LOOK_S;
    const j = look(size, node.options.length, intended, sigma);
    if (j < 0) continue;
    if (j !== intended) wrong++;
    const step = node.options[j];
    if (step.id === "k-speak" && target === "k-speak") return { looks, wrong, seconds, ok: true };
    ({ text, path } = pick(step, text, path));
  }
  return { looks, wrong, seconds, ok: false };
}
function pick(step, text, path) {
  if ("options" in step) return { text, path: [...path, step.id] };
  if (step.act?.kind === "back") return { text, path: path.slice(0, -1) };
  const kind = step.act?.kind;
  if (kind === "speak" || kind === "send" || kind === "none") return { text, path: [] };
  return { text: applyAct(text, step.act), path: [] };
}

const result = { note: "Simulation with the app's speller and Gaussian gaze error; not a measurement on people.", lookSeconds: LOOK_S, phrases: PHRASES, runs: RUNS, bands: {} };
// Plus the averaged error measured on public photos of 15 people (0.123, docs/validation/PUBLIC_DATA_VALIDATION.md),
// on the boards those people could be offered.
const CASES = [9, 6, 2].flatMap((size) => [[size, ADMIT[size]], [size, ADMIT[size] / 2]]).concat([[6, 0.123], [2, 0.123]]);
for (const [size, meanErr] of CASES) {
  const sigma = meanErr / Math.sqrt(Math.PI / 2);
  let looks = 0, wrong = 0, seconds = 0, chars = 0, words = 0, fails = 0, ideal = 0;
  for (let r = 0; r < RUNS; r++) for (const p of PHRASES) {
    const o = typePhrase(size, sigma, p);
    looks += o.looks; wrong += o.wrong; seconds += o.seconds; chars += p.length; words += p.split(" ").length; fails += o.ok ? 0 : 1;
  }
  for (const p of PHRASES) ideal += typePhrase(size, 0, p).looks;
  const n = RUNS * PHRASES.length;
  result.bands[`${size} tiles, error ${meanErr.toFixed(3)}`] = {
    lookRight: +(1 - wrong / looks).toFixed(3), looksPerPhrase: +(looks / n).toFixed(1), looksPerPhraseNoErrors: +(ideal / PHRASES.length).toFixed(1),
    secondsPerPhrase: +(seconds / n).toFixed(1), wordsPerMinute: +(words / (seconds / 60)).toFixed(1), charsPerMinute: +(chars / (seconds / 60)).toFixed(1), unfinished: fails,
  };
}
if (arg("--out")) await writeFile(arg("--out"), JSON.stringify(result, null, 1));
console.log(JSON.stringify(result.bands, null, 1));
