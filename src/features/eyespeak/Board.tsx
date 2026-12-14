"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRequests } from "@/features/requests/RequestProvider";
import { speak } from "@/features/speech/speak";
import { cn } from "@/lib/cn";
import { pilotLog } from "@/features/pilot/log";
import { activeDialog } from "@/lib/dialog";
import { tileBefore } from "./cursor-logic.js";
import { BOARDS, CONFIRM_TILES, DwellSelector, GlanceDetector, HALF_STEPS, THIRD_STEPS, TileTracker, inside, isGroup, measureRects, pathAt, readsAcrossOnly, steadyRadius, wordsIn } from "./gaze";
import type { BoardSize, GazeModel, Group, Rect, Step } from "./gaze";
import { GazeSession } from "./gaze-session";
import { applyAct, spellTree, tidy } from "./speller.js";
import type { Feed } from "./Calibration";

/** Below this many face results per second, say so on the board. */
const SLOW_FPS = 5;
/** A slow blink that starts this soon after the scanning light moves could be meant for either tile. */
const REACTION_MS = 250;
/** Scanning waits this long before the light starts, and again after each choice. */
const SCAN_PAUSE_MS = 1200;
/** Without a face for this long, scanning stops and says so. */
const NO_FACE_MS = 1500;
const NO_FACE = "Asha can’t see your eyes. Face the camera and the light carries on.";
/** Glancing: "Yes, send" needs the eyes to stay on its side this long, so a look away never sends. */
const GLANCE_HOLD_MS = 1000;

export type BoardMode = "gaze" | "scan" | "glance";

/**
 * Full screen tiles chosen with the eyes.
 *
 * Gaze: a tile is chosen after the smoothed gaze point stays on it for the selection time (brief
 * jitter, blinks and slow frames pause rather than restart it), or at once with a slow blink (eyes
 * closed for 0.7 s or more; natural blinks don't count). With accuracy for only three columns or two
 * halves of the screen, they open in steps until a word is reached, and closing the eyes for two
 * seconds goes back a step. Those boards are a single row, so they read only where the eyes are left
 * to right: up and down, the weakest direction on a webcam, cannot make them miss.
 *
 * Scan: needs no calibration. A light moves from tile to tile and a slow blink chooses the lit one.
 *
 * Glance: needs no accurate calibration. The screen is two halves in steps, and a quick look to the
 * left or right edge chooses that half (GlanceDetector reads only the direction the eyes move from
 * where they rest). The eyes come back to the middle before the next glance. "Yes, send" also needs
 * the eyes to stay on its side for a second, so looking away at someone in the room never sends.
 *
 * Spell: the same looks and blinks type any message, letter by letter (speller.js). A look opens a
 * group of letters, the next look picks the letter, and word suggestions finish a word. The message
 * is spoken, or sent to the caregiver after the same confirmation as any request.
 *
 * Touch works on every tile in both. Needs (water, toilet…) go through the same confirmation as
 * everywhere in Asha, answered here with two halves of the screen.
 */
export function Board({
  size,
  mode = "gaze",
  model,
  dwellMs,
  showDot,
  feed,
  onExit,
  spell = false,
}: {
  size: Exclude<BoardSize, 0>;
  mode?: BoardMode;
  /** Type a message letter by letter instead of choosing whole words. */
  spell?: boolean;
  model: GazeModel | null;
  dwellMs: number;
  showDot: boolean;
  feed: Feed;
  onExit: () => void;
}) {
  const { pending, propose, confirm, cancel, delivery } = useRequests();
  const confirming = !!pending && pending.source === "eyespeak";
  const scan = mode === "scan";
  const glance = mode === "glance";
  const steps = glance || (!scan && (size === 2 || size === 3));
  // Single-row boards look only at left and right: the gaze point is read at the middle height.
  const across = !scan && !glance && readsAcrossOnly(size);
  const layout = scan ? 9 : glance ? 2 : size;
  const board = BOARDS[layout];
  const [path, setPath] = useState<string[]>([]);
  // The message being typed, and the text sent for confirmation (cleared once it goes).
  const [text, setText] = useState("");
  const sentText = useRef<string | null>(null);
  // Groups to open in steps: the halves of the word board, or the letter groups when typing.
  const tree: Group | null = useMemo(() => (spell ? (spellTree(layout, text) as Group) : steps ? (layout === 3 ? THIRD_STEPS : HALF_STEPS) : null), [spell, layout, text, steps]);
  const tiles: Step[] = useMemo(() => (confirming ? CONFIRM_TILES : tree ? pathAt(path, tree).node.options : board.tiles), [confirming, tree, path, board]);
  const cols = confirming ? 2 : steps ? (layout === 3 ? 3 : 2) : spell ? 3 : board.cols;
  const crumbs = useMemo(() => (tree ? pathAt(path, tree).labels : []), [path, tree]);
  const grid = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const dot = useRef<HTMLDivElement>(null);
  const rects = useRef<Rect[]>([]);
  const nodes = useRef(new Map<string, HTMLElement>());
  // Slow devices deliver a face result every few hundred milliseconds; a late one must not restart the fill.
  const dwell = useMemo(() => new DwellSelector({ dwellMs, maxGapMs: 900 }), [dwellMs]);
  // Each tile stays lit a little longer than the selection time, enough to see it and blink slowly.
  const stepMs = dwellMs + 600;
  // One gaze session for the whole board: it learns what this person's open eyes look like, and a
  // new layout must not make it start learning again (a closure in that moment would count as open).
  const sessionRef = useRef<GazeSession | null>(null);
  const session = (sessionRef.current ??= new GazeSession());
  // Glances are read against where the eyes rest; like the session, that must survive a new layout.
  const glancer = useMemo(() => new GlanceDetector({ model }), [model]);
  const swipe = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState("");
  const [lit, setLit] = useState(-1);
  const [said, setSaid] = useState<string[]>([]);
  // The note shows whatever happened last: a word spoken after a request replaces its delivery note.
  const [saidOver, setSaidOver] = useState<typeof delivery | null>(null);

  const back = useCallback(() => setPath((p) => (p.length ? p.slice(0, -1) : p)), []);
  const choose = useCallback(
    (step: Step) => {
      // Pilot log (off unless opted in): which kind of pick, never the words. "No" and Back/Delete
      // are the person correcting a wrong pick, which is what the pilot needs to count.
      pilotLog("gaze_pick", { board: glance ? "glance" : scan ? "scan" : steps ? "steps" : String(size), spelling: !!spell, pick: step.id === "confirm-yes" ? "confirm_yes" : step.id === "confirm-no" ? "confirm_no" : isGroup(step) ? "group" : step.act?.kind ?? (step.need ? "need" : "word") });
      if (isGroup(step)) return setPath((p) => [...p, step.id]);
      if (step.act?.kind === "back") return back();
      setPath((p) => (p.length ? [] : p));
      if (step.id === "confirm-yes") return void confirm();
      if (step.id === "confirm-no") return cancel();
      const act = step.act;
      if (act) {
        const message = tidy(text);
        if (act.kind === "speak") {
          if (!message) return;
          setSaid((s) => [message, ...s].slice(0, 6));
          setSaidOver(delivery);
          return speak(message);
        }
        if (act.kind === "send") {
          if (message && propose("message", message.slice(0, 250), "eyespeak")) sentText.current = message.slice(0, 250);
          return;
        }
        return setText((t) => applyAct(t, act));
      }
      setSaid((s) => [step.label, ...s].slice(0, 6));
      if (step.need) propose(step.need, step.say, "eyespeak");
      else {
        setSaidOver(delivery);
        speak(step.say);
      }
    },
    [confirm, cancel, propose, delivery, back, text, scan, glance, steps, size, spell],
  );
  // A typed message that was confirmed and sent (or recognised on this device) is cleared; one that
  // was cancelled stays, to change or send again.
  useEffect(() => {
    if (pending || sentText.current === null) return;
    if (delivery.text === sentText.current) setText("");
    sentText.current = null;
  }, [pending, delivery]);
  const chooseRef = useRef(choose);
  useEffect(() => {
    chooseRef.current = choose;
  });

  // Tile positions as fractions of the screen, the same frame the calibration used.
  useLayoutEffect(() => {
    const measure = () => {
      rects.current = measureRects(nodes.current);
    };
    measure();
    addEventListener("resize", measure);
    return () => removeEventListener("resize", measure);
  }, [tiles]);

  useEffect(() => {
    dwell.reset();
    const tracker = new TileTracker();
    // A new layout appears under a still gaze (after "Water" the left half is "No"). The tile under
    // where the eyes were when it changed is ignored until they move off it, so nothing is chosen
    // without a deliberate look. (Tile positions are already measured: layout effects run first.)
    // Single-row boards: every gaze point is read at the tiles' middle height, so only left and right count.
    const level = <P extends { x: number; y: number }>(p: P): P => {
      if (!across || !rects.current.length) return p;
      const top = Math.min(...rects.current.map((r) => r.y)), bottom = Math.max(...rects.current.map((r) => r.y + r.h));
      return { ...p, y: (top + bottom) / 2 };
    };
    const lastSeen = session.history.at(-1);
    const was = lastSeen ? level(lastSeen) : null;
    dwell.hold(was ? (rects.current.find((r) => inside(was, r))?.id ?? null) : null);
    session.reset();
    let lastT: number | null = null;
    const steady = steadyRadius((across ? model?.validation?.p90ErrorX : undefined) ?? model?.validation?.p90Error ?? 0.1);
    let rate = 0;
    // Glancing: a glance at "Yes, send" waiting for the eyes to stay there.
    let holding: { id: string; side: "left" | "right" } | null = null;
    // A short message that outlasts the per-frame status for a few seconds.
    let hint: { text: string; until: number } | null = null;

    // Scanning: which tile was lit from when, on the camera's clock (performance.now), so a blink is
    // matched to the tile that was lit when the eyes began to close, not when the closure was seen.
    const start = performance.now();
    const lights: { i: number; at: number }[] = [{ i: 0, at: start + SCAN_PAUSE_MS }];
    let seenAt = start;
    let paused = 0;
    let lastTick = start;

    const paint = (id: string | null, progress: number) => {
      for (const [key, el] of nodes.current) el.style.setProperty("--dwell", key === id ? String(progress) : "0");
    };
    const pick = (id: string, via: "blink" | "dwell" | "scan" | "glance") => {
      if (root.current) root.current.dataset.chosenBy = via;
      // A glance swipes the chosen half off the screen, so the choice is seen.
      const rect = via === "glance" ? rects.current.find((r) => r.id === id) : null;
      if (rect && swipe.current?.animate) {
        const left = rect.x + rect.w / 2 < 0.5;
        swipe.current.style.left = left ? "0" : "50%";
        swipe.current.animate([{ opacity: 0.55, transform: "translateX(0)" }, { opacity: 0, transform: `translateX(${left ? "-" : ""}12%)` }], { duration: 450, easing: "ease-out" });
      }
      dwell.hold(id);
      paint(null, 0);
      if (scan) {
        // Start again from the first tile after a pause, so the next choice begins from a known place.
        lights.push({ i: 0, at: performance.now() + SCAN_PAUSE_MS });
        paused = 0;
        setLit(-1);
      }
      const tile = tiles.find((x) => x.id === id);
      if (tile) chooseRef.current(tile);
    };

    const timer = scan
      ? setInterval(() => {
          const now = performance.now();
          const dt = now - lastTick;
          lastTick = now;
          const cur = lights[lights.length - 1];
          const asking = !!activeDialog(now);
          const away = now - seenAt > NO_FACE_MS;
          setStatus(asking ? "Answer the question on screen first." : away ? NO_FACE : hint && now < hint.until ? hint.text : "");
          if (now < cur.at) return setLit(-1);
          setLit(cur.i);
          // The light waits while the eyes are closing (it may be a choice), while the face is away
          // and while another question is open.
          if (session.closing || away || asking) {
            paused += dt;
            return;
          }
          if (now - cur.at - paused < stepMs) return;
          paused = 0;
          lights.push({ i: (cur.i + 1) % tiles.length, at: now });
          if (lights.length > 8) lights.shift();
        }, 50)
      : null;

    feed((f, t, open) => {
      if (lastT !== null && t > lastT) rate = rate ? rate * 0.9 + (1000 / (t - lastT)) * 0.1 : 1000 / (t - lastT);
      lastT = t;
      if (open !== null) seenAt = t;
      if (activeDialog()) {
        if (!scan) setStatus("Answer the question on screen first.");
        return;
      }
      // Scanning and glancing need no gaze point, so the session only looks for blinks there.
      const step = session.step({ features: f, t, open }, scan || glance ? null : model);
      const b = step.blink;
      if (glance) {
        // Closing the eyes for about two seconds goes back a step.
        if (b?.kind === "long") back();
        if (!f.valid) {
          if (t - seenAt > NO_FACE_MS) setStatus(f.reason);
          glancer.update(null, t);
          return;
        }
        seenAt = t;
        const side = glancer.update(f.values, t);
        const half = (which: "left" | "right") => rects.current.find((r) => (r.x + r.w / 2 < 0.5) === (which === "left"))?.id ?? null;
        if (side) {
          const id = half(side);
          if (id === "confirm-yes") holding = { id, side };
          else if (id) pick(id, "glance");
        }
        if (holding) {
          // Still on that side (the glance itself counts as 0 ms held): fill, and send after a second.
          if (glancer.side === holding.side) {
            const held = glancer.heldFor(t);
            if (held >= GLANCE_HOLD_MS) {
              const id = holding.id;
              holding = null;
              paint(null, 0);
              return pick(id, "glance");
            }
            paint(holding.id, held / GLANCE_HOLD_MS);
          } else {
            // The eyes came back before the second was up: nothing is sent.
            holding = null;
            paint(null, 0);
            hint = { text: "To send, glance at “Yes, send” and keep your eyes there for a second.", until: t + 4000 };
          }
        }
        setStatus(hint && t < hint.until ? hint.text : glancer.ready ? "" : "Rest your eyes on the dot in the middle for a moment.");
        return;
      }
      if (scan) {
        // Closing the eyes for about two seconds goes back out of a group of letters.
        if (b?.kind === "long" && spell) return back();
        if (b?.kind !== "click") return;
        const at = [...lights].reverse().find((l) => l.at <= b.closedAt);
        if (!at) return; // during the pause after a choice
        if (b.closedAt - at.at >= REACTION_MS) return pick(tiles[at.i].id, "scan");
        hint = { text: "That blink began just as the light moved, so nothing was chosen. Blink while your tile is lit.", until: t + 3000 };
        return;
      }
      if (b?.kind === "click") {
        const id = tileBefore(across ? session.history.map(level) : session.history, rects.current, b.closedAt, { radius: steady });
        if (id) return pick(id, "blink");
        hint = { text: "Your eyes were still moving. Rest them on a tile for a moment, then blink slowly.", until: t + 3000 };
      }
      // Closing the eyes for about two seconds goes back a step.
      if (b?.kind === "long" && (steps || spell)) back();
      if (!model) return;
      if (!step.point) {
        // A blink or a frame or two without irises pauses the fill; a longer loss clears it.
        if (!step.lost) return;
        dwell.update(null, t, false);
        tracker.reset();
        paint(null, 0);
        if (dot.current) dot.current.style.opacity = "0";
        setStatus(step.reason);
        return;
      }
      const s = level(step.point);
      if (dot.current) {
        dot.current.style.opacity = "1";
        dot.current.style.transform = `translate(${s.x * innerWidth}px, ${s.y * innerHeight}px)`;
      }
      setStatus(hint && t < hint.until ? hint.text : rate && rate < SLOW_FPS ? `Tracking is slow on this device (${Math.round(rate)} per second), so hold your gaze a little longer. Closing other apps helps.` : "");
      const over = tracker.update(s, rects.current, t);
      const chosen = dwell.update(over, t, true);
      paint((dwell.target as string | null) ?? null, dwell.progress ?? 0);
      if (chosen) pick(chosen as string, "dwell");
    });
    return () => {
      feed(null);
      if (timer) clearInterval(timer);
    };
  }, [feed, model, dwell, tiles, scan, glance, glancer, steps, across, spell, stepMs, back, session]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onExit();
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [onExit]);

  const startNote = glance
    ? `Rest your eyes on the dot in the middle, then glance quickly to the left or right edge to choose that half. Each half opens two more until you reach your ${spell ? "letter" : "word"}.`
    : spell
    ? scan
      ? "A light moves over the letters in groups. Blink slowly on a group, then on your letter."
      : steps && layout === 3
        ? "Look at a column and hold your gaze, or blink slowly. Only left and right count. Each column opens three more until you reach your letter."
      : steps
        ? "Look at a half and hold your gaze, or blink slowly. Each half opens two more until you reach your letter."
        : "Look at a group of letters, then at your letter. Hold your gaze or blink slowly. Words finish a word in one look."
    : scan
    ? "A light moves from tile to tile. Blink slowly when it reaches the word you want."
    : steps && layout === 3
      ? "Look at a column and hold your gaze, or blink slowly. Only left and right count. Each column opens three words."
    : steps
      ? "Look at a half and hold your gaze, or blink slowly. Each half opens two more until you reach your word."
      : "Look at a tile and hold your gaze until it fills, or blink slowly.";
  const saidNote = said.length ? `Said: ${said.join(" · ")}` : startNote;
  const deliveryNote: Partial<Record<typeof delivery.state, string>> = {
    sending: "Sending to your caregiver…",
    sent: "Sent to your caregiver.",
    local: "Recognised on this device. Connect a caregiver to deliver requests.",
    failed: "Not sent. Check the connection, or use touch.",
  };
  const note = confirming
    ? `Send to your caregiver: “${pending!.text}”?${scan ? " Blink slowly when your answer is lit." : glance ? " Glance at your answer. To send, keep your eyes on “Yes, send” for a second." : ""}`
    : crumbs.length
      ? `${crumbs.join(" › ")}. Close your eyes for 2 seconds to go back.`
      : (delivery !== saidOver && deliveryNote[delivery.state]) || saidNote;

  return (
    <div
      ref={root}
      className="fixed inset-0 z-[60] flex flex-col bg-wash"
      role="dialog"
      aria-modal="true"
      aria-label={spell ? "Type with your eyes" : scan ? "Blink to choose" : glance ? "Glance to choose" : "Look to choose"}
      data-testid="gaze-board"
      data-mode={mode}
      data-size={confirming ? 2 : steps ? (layout === 3 ? "columns" : "steps") : layout}
      data-across={across || undefined}
      data-spell={spell || undefined}
    >
      <div className="flex min-h-12 items-center gap-3 px-4 pt-2 text-sm">
        <p role="status" aria-live="polite" className="min-w-0 flex-1 truncate text-ink" data-testid="board-note">
          {note}
        </p>
        {tree && !confirming && path.length > 0 && (
          <button onClick={back} className="shrink-0 rounded-full px-4 py-2 font-medium text-ink ring-1 ring-line hover:bg-surface" data-testid="board-back">
            Back
          </button>
        )}
        <button onClick={onExit} className="shrink-0 rounded-full px-4 py-2 font-medium text-muted ring-1 ring-line hover:bg-surface">
          Close
        </button>
      </div>
      {status && (
        <p className="px-4 pt-1 text-sm text-warn" data-testid="board-status">
          {status}
        </p>
      )}
      {spell && (
        <div className="mx-[3vmin] mt-2 flex min-h-[11vh] items-center rounded-3xl bg-surface px-[3vmin] py-2 ring-1 ring-line" aria-live="polite" aria-label="Your message">
          <p className="min-w-0 text-[clamp(1.5rem,5.5vmin,3.5rem)] leading-tight font-semibold break-words text-ink" data-testid="spell-text" data-text={text}>
            {text ? text.toUpperCase() : <span className="font-normal text-muted">Your message appears here</span>}
            <span aria-hidden="true" className="ml-1 inline-block h-[0.9em] w-[0.08em] animate-pulse bg-brand align-[-0.1em]" />
          </p>
        </div>
      )}
      <div ref={grid} className="grid grid-cols-1 flex-1 gap-[3vmin] p-[3vmin]" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
        {tiles.map((t, i) => {
          const yes = t.id === "confirm-yes";
          const on = scan && i === lit;
          const words = isGroup(t) ? wordsIn(t).filter((w) => w !== "Back") : [];
          // Letter groups already say what they hold (A–E); a list helps for words and mixed halves.
          const list = spell ? !/^[A-Z]–[A-Z]$/.test(t.label) && words.length <= 8 : words.length > 3;
          const letter = t.label.length === 1;
          return (
            <button
              key={t.id}
              ref={(el) => {
                if (el) nodes.current.set(t.id, el);
                else nodes.current.delete(t.id);
              }}
              data-tile={t.id}
              data-group={isGroup(t) || undefined}
              data-scan={on || undefined}
              onClick={() => choose(t)}
              className={cn(
                "relative grid place-items-center overflow-hidden rounded-3xl text-center transition-[box-shadow,opacity] duration-150",
                yes ? "bg-brand text-on-brand" : "bg-surface text-ink",
                on ? (yes ? "ring-[6px] ring-ink" : "ring-[6px] ring-brand") : yes ? "ring-1 ring-brand" : "ring-1 ring-line",
                scan && !on && "opacity-55",
              )}
              style={{ ["--dwell" as string]: "0" }}
            >
              <span aria-hidden="true" className={cn("absolute inset-x-0 bottom-0 origin-bottom transition-transform duration-100", yes ? "bg-surface/30" : "bg-brand/20")} style={{ height: "100%", transform: "scaleY(var(--dwell))" }} />
              <span className="relative px-[2vmin]">
                <span className={cn("block leading-tight font-semibold", letter ? "text-[clamp(2.5rem,10vmin,6rem)]" : "text-[clamp(1.5rem,5vmin,3.5rem)]")}>{t.label}</span>
                {t.bn && <span className={cn("mt-1 block text-[clamp(1rem,3vmin,1.75rem)]", yes ? "text-white/80" : "text-muted")}>{t.bn}</span>}
                {list && words.length > 0 && <span className="mt-2 block text-[clamp(0.875rem,2.4vmin,1.25rem)] text-muted">{words.join(" · ")}</span>}
              </span>
            </button>
          );
        })}
      </div>
      {glance && (
        <>
          <div ref={swipe} aria-hidden="true" className="pointer-events-none fixed inset-y-0 z-[61] w-1/2 bg-brand/30 opacity-0" />
          {/* Where the eyes rest between glances. */}
          <span aria-hidden="true" data-testid="glance-rest" className="pointer-events-none fixed top-1/2 left-1/2 z-[61] size-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-brand ring-4 ring-surface" />
        </>
      )}
      {showDot && !scan && !glance && (
        <div ref={dot} data-testid="gaze-dot" aria-hidden="true" className="pointer-events-none fixed top-0 left-0 z-[61] -mt-4 -ml-4 size-8 rounded-full border-4 border-brand/70 bg-brand/15 opacity-0 ring-2 ring-surface transition-opacity" />
      )}
    </div>
  );
}
