import test from "node:test";
import assert from "node:assert/strict";
import { cleanPilotData } from "../src/features/pilot/clean.js";

test("Pilot log keeps numbers and short ids, never free text", () => {
  const out = cleanPilotData({ meanError: 0.123456, board: "2", pick: "confirm_no", ok: true, none: null, bad: NaN, text: "I need water please", name: "Rahim Uddin", nested: { a: 1 }, "bad key": 1 });
  assert.deepEqual(out, { meanError: 0.123, board: "2", pick: "confirm_no", ok: true, none: null, bad: null });
});

test("Move set records pass through with their counts", () => {
  const out = cleanPilotData({ exercise: "arm_raise", reps: 8, camera: 6, manual: 2, partials: 3, countedBy: "camera and manual", personalTarget: 52 });
  assert.deepEqual(out, { exercise: "arm_raise", reps: 8, camera: 6, manual: 2, partials: 3, personalTarget: 52 });
});
