import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Flame } from 'lucide-react';

/**
 * CITY SKYLINE — the climb to the target, as a city built window by window.
 *
 * THE MECHANIC
 *   ONE WINDOW = $100. Every $100 lights exactly one more window (it never waits for a round
 *   thousand). A FLOOR is 5 windows ($500). A building is 10 floors = 50 windows ($5,000) in a
 *   5-column × 10-row facade. Windows light bottom row first, left to right, then the row above —
 *   a building gets built the way a building gets built, from the ground up.
 *
 * THE MONEY LADDER:
 *   1 window = 1 coin ($100) · 1 floor = 5 windows ($500) · 1 building = 50 windows ($5,000).
 *
 * TWO MODES — and the difference is the whole point of `target` being nullable:
 *   · WITH A TARGET (the personal side): the goal fixes how many buildings the city will ever have,
 *     the last one is the goal skyscraper (platinum, with the antenna every other roof points at),
 *     and the unbuilt ones sit there as faint outlines so the whole climb is visible from $0.
 *   · WITHOUT A TARGET (the prop side): there is no goal to measure against, so the city simply
 *     GROWS. One building stands at $0 and another appears for every building's worth earned —
 *     `floor(windows / 50) + 1`. Nothing is ever "complete", because the prop side has no finish
 *     line; the count just goes up.
 *
 * THE LOOK
 *   Buildings of DIFFERENT heights on a common baseline, deterministic (same balance = same
 *   skyline, never reshuffles). Every building is a grid of individual window cells, not a solid
 *   rectangle and not a bar chart. Unlit windows stay visible as faint dark cells, so the whole
 *   city reads as buildings from $0.
 *
 *   TWO THINGS make it read as a city rather than a yellow grid:
 *
 *   1. FLOOR BANDS. A floor is only its own colour once ALL FIVE of its windows are lit. Until
 *      then its windows are plain gold. So the colour climbs the building a floor at a time and
 *      the exact moment a floor completes is a visible event — the whole band snaps to its hue
 *      and flashes. The ramp runs amber at the ground through red/violet to night blue at the roof.
 *
 *   2. THE BACK ROW. A row of distant buildings sits behind the front row — darker, cooler,
 *      blurred, lifted slightly so their rooftops show above the shorter front buildings and
 *      their bases hide behind the front facades. That is the whole 3D read, and it costs TEN
 *      DOM NODES, not five hundred: the back row is one rectangle per building carrying a
 *      repeating-gradient window texture, not a second grid of cells. (A real second grid would
 *      double the node count to ~1000 and is exactly the kind of thing that makes iPad Safari
 *      stutter.)
 */

const COLS = 5;
const ROWS = 10;
const WIN_PER_FLOOR = COLS;                     // 5 windows = $500
const WIN_PER_BLDG = COLS * ROWS;               // 50 windows = $5,000

/**
 * Deterministic silhouette. Index 9 is the tallest. The gaps between heights are wide enough that
 * the tallest roof reads unmistakably as the tallest roof.
 */
const SCALE = [0.72, 0.84, 0.62, 0.92, 0.68, 0.80, 0.64, 0.88, 0.76, 1.00];

/**
 * THE BACK ROW's heights, deterministic and per-slot. Deliberately chosen to sit ABOVE its front
 * neighbour in five of the ten slots, so back rooftops genuinely peek out. The rest are hidden
 * behind their front building, which is fine — a skyline you can fully see is a fence.
 */
const BACK_SCALE = [0.76, 0.66, 0.78, 0.70, 0.74, 0.68, 0.72, 0.74, 0.80, 0.70];

/**
 * ⚠️ HOW MANY BUILDINGS ARE EVER DRAWN AT ONCE.
 *
 * The no-target mode grows forever, and the geometry fits the whole skyline to the available WIDTH
 * — so without a cap, the 40th building would shrink every window to a few pixels and the city
 * would stop reading as a city. Past this count only the LAST ones are drawn: the camera follows
 * the newest building, so every cell stays legible however far he runs.
 *
 * It matters in goal mode too: it is what keeps the goal skyscraper on screen if the target is
 * ever raised far enough to push it past the width.
 */
const MAX_SHOWN = 10;

/** px between windows and between buildings — kept small and FIXED so cells can be big. */
const GAP = 2;

/**
 * Window shape — the whole point is that a lit cell reads as a WINDOW, not a letterbox slit.
 * A real building window is square or slightly taller than it is wide; a short-and-wide cell
 * reads as a vent. So the aspect is pinned to the square band: never wider than square (MAX),
 * and allowed to go a little VERTICAL (MIN) on narrow screens, because a tall window still
 * reads as a window while a wide one does not. Spare width on a big screen is left empty and
 * the skyline sits centred in it — it never widens the windows into slits.
 */
const MIN_ASPECT = 0.75;
const MAX_ASPECT = 1.0;

/**
 * THE FLOOR RAMP — one knob each end. Amber at the ground, night blue at the roof. The only rule
 * is that the two ends stay far apart, or neighbouring floors stop being tellable apart at 12px.
 */
const FLOOR_HUE_GROUND = 42;                    // amber at the ground
const FLOOR_HUE_TOP = 224;                      // night blue at the roof
/**
 * ⚠️ THE RAMP DELIBERATELY TAKES THE LONG WAY ROUND. Interpolating 42° → 224° directly climbs
 * through 90–180, i.e. straight through GREEN — and a gold-and-green city reads as a flag, not as
 * money at night. Sweeping DOWNWARD instead runs 42 → 0 → 340 → 280 → 224: amber, red, magenta,
 * violet, blue. Identical endpoints, no green. Change these two numbers to re-aim the whole city.
 */
const FLOOR_HUE_SWEEP = FLOOR_HUE_TOP - 360 - FLOOR_HUE_GROUND;   // -178

/**
 * THE CITY'S ONE PROGRESS HUE. `t` runs 0 → 1 across the whole climb.
 */
export const progressHue = (t: number): number =>
  FLOOR_HUE_GROUND + FLOOR_HUE_SWEEP * Math.min(1, Math.max(0, t));

/** A floor's hue. Floor 0 is the ground, so the ramp climbs the way the building was built. */
const floorHue = (floor: number): number => progressHue(ROWS > 1 ? floor / (ROWS - 1) : 0);

/**
 * ⚠️ VERIFYING THESE COLOURS: the browser NORMALISES `hsl()` to `rgb()` in the inline style it
 * echoes back, so probing the DOM with an /hsl\(/ regex finds nothing and looks like the colours
 * never applied. Match `rgb(` instead — that is how the floor bands were proven.
 */
export const cityHsl = (h: number, s: number, l: number): string => {
  // The sweep goes negative (42 → -136), and a negative hue is legal CSS but confusing to read.
  const hue = ((Math.round(h) % 360) + 360) % 360;
  return `hsl(${hue} ${s}% ${Math.round(l)}%)`;
};

/** One money formatter for the whole city. */
export const fmtMoney = (n: number): string =>
  '$' + n.toLocaleString('en-US', { maximumFractionDigits: 0 });

/**
 * A COMPLETED floor's window colour. `floor` is 0 at the ground, so the ramp climbs the building
 * in the same direction the building was built. The goal gets a platinum-family ramp instead of
 * the hue ramp: it still bands, but it never turns into just another coloured tower.
 */
const bandFill = (floor: number, isGoal: boolean): string => {
  const t = ROWS > 1 ? floor / (ROWS - 1) : 0;
  if (isGoal) {
    const l = 97 - t * 27;                      // 97% at the lobby → 70% at the roof
    return `linear-gradient(180deg, ${cityHsl(210, 34, Math.min(99, l + 7))} 0%, `
      + `${cityHsl(212, 26, l)} 55%, ${cityHsl(215, 22, l - 24)} 100%)`;
  }
  const h = floorHue(floor);
  return `linear-gradient(180deg, ${cityHsl(h, 96, 78)} 0%, ${cityHsl(h, 92, 60)} 55%, ${cityHsl(h, 84, 40)} 100%)`;
};

/** The halo a completed floor's windows throw — matched to the band so the floor reads as one slab. */
const bandGlow = (floor: number, isGoal: boolean): string => {
  const c = isGoal
    ? `rgba(226,232,240,`
    : `hsla(${((Math.round(floorHue(floor)) % 360) + 360) % 360} 92% 62% / `;
  const a = (0.5 + (isGoal ? 0 : 0.06)).toFixed(2);
  return `inset 0 0 0 1px rgba(255,255,255,0.3), 0 0 5px ${c}${a})`;
};

const CELL_STYLE = `
@keyframes pfWindowLit {
  0%   { opacity: 0; transform: scale(0.4); filter: brightness(2.6); }
  55%  { opacity: 1; transform: scale(1.1);  filter: brightness(1.6); }
  100% { opacity: 1; transform: none;        filter: brightness(1); }
}
@keyframes pfNextPulse { 0%, 100% { opacity: 0.18; } 50% { opacity: 0.8; } }
@media (prefers-reduced-motion: reduce) { .pf-window { animation: none !important; } }
`;

/** Warm gold for a lit window whose floor is not finished yet. */
const GOLD_LIT = 'linear-gradient(180deg, #fff7d6 0%, #fbbf24 55%, #b45309 100%)';
/** The goal's unfinished floors keep burning platinum. */
const PLAT_LIT = 'linear-gradient(180deg, #ffffff 0%, #e2ecfb 52%, #94a3b8 100%)';

export const CitySkyline: React.FC<{
  /** Where he is — the real balance. Clamped to >= 0 here (windows can't be half-missing). */
  value: number;
  /**
   * The goal, or NULL for a climb with no finish line (the prop side). Null switches on the
   * growing-city mode: one building at $0, one more per building's worth, no skyscraper, no
   * "complete", nothing measured against a target.
   */
  target: number | null;
  /** One window, in dollars. $100. */
  unit?: number;
  format?: (n: number) => string;
  /** How tall the strip may stand, in px. The caller sizes it from the viewport minus chrome. */
  height?: number;
}> = ({ value, target, unit = 100, format = fmtMoney, height = 170 }) => {
  const fmt = format;

  const balance = Math.max(0, value);
  const bldgWorth = unit * WIN_PER_BLDG;                       // $5,000
  const windowsLit = Math.max(0, Math.floor(balance / unit));

  /** A target that is null, zero or nonsense is no target at all — never a divide-by-zero. */
  const hasGoal = target != null && Number.isFinite(target) && target > 0;
  const goal = hasGoal ? (target as number) : 0;

  /** How many buildings the city holds — fixed by the goal, or grown one per building's worth. */
  const buildingsTotal = hasGoal
    ? Math.max(1, Math.ceil(goal / bldgWorth))
    : Math.max(1, Math.floor(windowsLit / WIN_PER_BLDG) + 1);

  /** The tail of the city, so the newest building is always the one on screen. See MAX_SHOWN. */
  const shown = Math.min(buildingsTotal, MAX_SHOWN);
  const firstIdx = buildingsTotal - shown;

  const totalWindows = hasGoal ? Math.ceil(goal / unit) : 0;
  const doneBuildings = Math.min(buildingsTotal, Math.floor(windowsLit / WIN_PER_BLDG));
  const nextWindowAt = hasGoal && windowsLit >= totalWindows
    ? null
    : (windowsLit + 1) * unit;
  /** Floors finished across the whole city — the number he actually reasons in. */
  const floorsDone = Array.from({ length: buildingsTotal }, (_, i) =>
    Math.max(0, Math.min(WIN_PER_BLDG, windowsLit - i * WIN_PER_BLDG)) / WIN_PER_FLOOR,
  ).reduce((a, n) => a + Math.floor(n), 0);
  const floorsTotal = hasGoal ? Math.ceil(goal / (unit * WIN_PER_FLOOR)) : 0;

  // ── measure the container WIDTH only (safe: width never depends on the skyline's own height) ──
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [boxW, setBoxW] = useState(0);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      if (w) setBoxW((p) => (p === w ? p : w));
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (ro) ro.observe(el);
    window.addEventListener('resize', measure);
    window.addEventListener('orientationchange', measure);
    return () => {
      if (ro) ro.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('orientationchange', measure);
    };
  }, []);

  /**
   * THE SIZING — fill the height first, then widen with spare width, and shrink for the width
   * before anything overflows.
   *
   * ⚠️ The height comes from the `height` prop (a viewport-minus-chrome number the PARENT computed)
   * and the width is a one-way measurement of the strip — no window or building size feeds back
   * into either, so there is no ResizeObserver feedback loop.
   *
   * The window grid is `1fr` cells inside each building box, so cells can never overflow the
   * building, and every summed quantity is FLOORED so the skyline can never poke past its box.
   *
   * ⚠️ The back row is drawn ABSOLUTELY POSITIONED and takes no part in this arithmetic, so adding
   * it cannot move the front row by a pixel.
   */
  const geo = useMemo(() => {
    const antennaH = Math.max(10, Math.min(22, Math.round(height * 0.1)));
    /** The height of the building drawn in slot `i` of the SHOWN run, at goal-height `g`. */
    const scaleOf = (i: number) => SCALE[(firstIdx + i) % SCALE.length];

    /** Total rendered width at a candidate goal-building height `g` and window aspect `a`. */
    const totalW = (g: number, a: number): number => {
      let sum = 0;
      for (let i = 0; i < shown; i++) {
        const boxH = Math.max(ROWS + (ROWS - 1) * GAP, Math.floor(scaleOf(i) * g));
        const cellH = Math.max(1, (boxH - (ROWS - 1) * GAP) / ROWS);
        sum += COLS * cellH * a + (COLS - 1) * GAP;
      }
      return sum + (shown - 1) * GAP;
    };

    let g = height - antennaH;                 // 1. fill the available height first
    if (boxW > 0 && totalW(g, MIN_ASPECT) > boxW) {
      // 2. narrow screen: the width is binding, so shrink the skyline until it fits at square.
      let lo = 0, hi = g;
      for (let k = 0; k < 32; k++) {
        const mid = (lo + hi) / 2;
        if (totalW(mid, MIN_ASPECT) <= boxW) lo = mid; else hi = mid;
      }
      g = lo;
    }
    // 3. spare width: widen the window aspect (up to square) to spend it.
    let aspect = MIN_ASPECT;
    if (boxW > 0) {
      let lo = MIN_ASPECT, hi = MAX_ASPECT;
      for (let k = 0; k < 32; k++) {
        const mid = (lo + hi) / 2;
        if (totalW(g, mid) <= boxW) lo = mid; else hi = mid;
      }
      aspect = lo;
    }

    const per = Array.from({ length: shown }, (_, i) => {
      const boxH = Math.max(ROWS + (ROWS - 1) * GAP, Math.floor(scaleOf(i) * g));
      const cellH = Math.max(1, (boxH - (ROWS - 1) * GAP) / ROWS);
      const cellW = cellH * aspect;
      const boxWpx = Math.floor(COLS * cellW + (COLS - 1) * GAP);
      return { boxH, boxW: boxWpx };
    });

    /**
     * THE BACK ROW's geometry. Its buildings are plain rectangles (no cells), so only their height
     * and a shared width matter. The width is 0.92 of the front average, which leaves room for the
     * half-a-building horizontal shift without the row bleeding past the card.
     */
    const avgFrontW = per.reduce((a, p) => a + p.boxW, 0) / Math.max(1, per.length);
    const backBoxW = Math.max(6, Math.round(avgFrontW * 0.92));
    const backLift = Math.max(6, Math.min(16, Math.round(g * 0.05)));

    return { per, antennaH, g, backBoxW, backLift };
  }, [boxW, height, shown, firstIdx]);

  return (
    <div ref={wrapRef} className="mx-auto w-full">
      <style>{CELL_STYLE}</style>

      <div className="mb-1.5 flex items-baseline justify-between text-[10px]">
        <span className="font-black uppercase tracking-wider text-amber-200">
          {/* No target: there is no "of N" to be a fraction of, so it is a count, not a ratio. */}
          {doneBuildings} of {buildingsTotal} buildings
          {' · '}
          {hasGoal
            ? `${floorsDone.toLocaleString()} of ${floorsTotal.toLocaleString()} floors`
            : `${floorsDone.toLocaleString()} floors`}
          {firstIdx > 0 && (
            <span className="ml-1.5 font-normal normal-case tracking-normal text-white/40">
              (showing the newest {shown})
            </span>
          )}
        </span>
        <span className="text-white/45">
          {nextWindowAt != null ? `next window at ${fmt(nextWindowAt)}` : `at ${fmt(goal)}`}
        </span>
      </div>

      {/* THE CITY. Buildings are flex-bottom-aligned on a shared baseline, the antenna is drawn
          above the goal into the reserved headroom. */}
      <div
        className="relative flex items-end justify-center"
        style={{ gap: GAP, paddingTop: geo.antennaH }}
      >
        {/*
          THE BACK ROW — one rectangle per distant building, painted BEFORE the front row so the
          front row (also positioned) covers it by DOM order. Each carries its own faint window
          texture plus one deterministic lit window, so it reads as a lived-in city at night and
          not as a stack of slate boxes.

          ⚠️ Kept to TEN nodes on purpose. See the header: a second real window grid would double
          the element count on a device where that is the difference between smooth and stutter.
        */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-center"
          style={{
            gap: GAP,
            opacity: 0.5,
            filter: 'blur(0.7px)',
            // Half a building to the right, so back buildings straddle the seams between front
            // ones instead of hiding exactly behind them.
            paddingLeft: geo.backBoxW / 2,
            transform: `translateY(-${geo.backLift}px)`,
          }}
        >
          {Array.from({ length: shown }, (_, i) => {
            const h = Math.max(ROWS, Math.floor(BACK_SCALE[(firstIdx + i) % BACK_SCALE.length] * geo.g));
            // Deterministic pseudo-positions for the one lit window and its colour.
            const lx = 18 + ((i * 37) % 64);
            const ly = 22 + ((i * 53) % 52);
            const lit = i % 3 === 0 ? 'rgba(251,191,36,0.55)' : 'rgba(226,232,240,0.4)';
            return (
              <div
                key={i}
                className="shrink-0"
                style={{
                  width: geo.backBoxW,
                  height: h,
                  borderRadius: '2px 2px 0 0',
                  backgroundColor: '#0b1220',
                  backgroundImage: [
                    // the one lit window
                    `radial-gradient(circle at ${lx}% ${ly}%, ${lit} 0 1.5px, transparent 1.5px)`,
                    // faint window grid
                    'repeating-linear-gradient(90deg, rgba(148,163,184,0.17) 0 1px, transparent 1px 6px)',
                    'repeating-linear-gradient(0deg, rgba(148,163,184,0.17) 0 1px, transparent 1px 7px)',
                  ].join(','),
                  boxShadow: 'inset 0 1px 0 rgba(226,232,240,0.22)',
                }}
              />
            );
          })}
        </div>

        {Array.from({ length: shown }, (_, i) => {
          const abs = firstIdx + i;                      // this building's place in the whole city
          const isGoal = hasGoal && abs === buildingsTotal - 1;
          const lit = Math.max(0, Math.min(WIN_PER_BLDG, windowsLit - abs * WIN_PER_BLDG));
          const isBuilt = lit >= WIN_PER_BLDG;
          const isCurrent = windowsLit >= abs * WIN_PER_BLDG && windowsLit < (abs + 1) * WIN_PER_BLDG;
          const box = geo.per[i];

          return (
            <div
              key={abs}
              className="relative"
              style={{ width: box.boxW, height: box.boxH }}
              title={`Building ${abs + 1} · ${fmt((abs + 1) * bldgWorth)} — ${lit}/${WIN_PER_BLDG} windows, ${Math.floor(lit / WIN_PER_FLOOR)}/10 floors`}
            >
              {/* roof: a hairline cap, so a top edge reads as a top edge */}
              <div
                className="absolute -top-px left-0 right-0 h-px"
                style={{
                  background: isGoal
                    ? 'rgba(226,232,240,0.75)'
                    : isBuilt ? 'rgba(251,191,36,0.55)' : 'rgba(255,255,255,0.14)',
                }}
              />

              {/* the facade: a 5×10 grid of 1fr window cells — they scale with the building and
                  can never overflow it */}
              <div
                className="absolute inset-0 grid"
                style={{
                  gridTemplateColumns: `repeat(${COLS}, 1fr)`,
                  gridTemplateRows: `repeat(${ROWS}, 1fr)`,
                  gap: GAP,
                  borderRadius: '2px 2px 0 0',
                  background: isGoal
                    ? 'linear-gradient(180deg, rgba(226,232,240,0.06), rgba(15,23,42,0.18))'
                    : isBuilt
                      ? 'linear-gradient(180deg, rgba(251,191,36,0.07), rgba(30,41,59,0.14))'
                      : 'linear-gradient(180deg, rgba(255,255,255,0.035), rgba(0,0,0,0.16))',
                  boxShadow: isGoal
                    ? 'inset 0 0 0 1px rgba(226,232,240,0.28)'
                    : isBuilt
                      ? 'inset 0 0 0 1px rgba(251,191,36,0.35)'
                      : isCurrent
                        ? 'inset 0 0 0 1px rgba(255,255,255,0.16)'
                        : 'inset 0 0 0 1px rgba(255,255,255,0.08)',
                }}
              >
                {Array.from({ length: WIN_PER_BLDG }, (_, cell) => {
                  // DOM fills top-left first; invert the row so a building builds from the ground.
                  const c = cell % COLS;
                  const rFromTop = Math.floor(cell / COLS);
                  const k = (ROWS - 1 - rFromTop) * COLS + c;   // bottom-up index
                  const isLit = k < lit;
                  const isNext = isCurrent && k === lit;
                  /*
                   * THE FLOOR BAND. `k` is bottom-up, so floor 0 is the ground floor. A floor is
                   * DONE only when all five of its windows are lit — and because `lit` counts
                   * contiguously from the ground, "all five lit" is exactly `lit >= (floor+1)*5`.
                   * Until then the window stays plain gold; the instant the fifth lights, the whole
                   * floor takes its hue.
                   */
                  const floor = Math.floor(k / WIN_PER_FLOOR);
                  const floorDone = isLit && lit >= (floor + 1) * WIN_PER_FLOOR;
                  return (
                    /*
                     * ⚠️ `key` includes lit-ness AND floor-completeness — React reuses the node
                     * across a re-render, so without it a window that turns on keeps its old node
                     * and the light-up never animates. Including completeness is deliberate: when
                     * the fifth window of a floor lands, all five cells remount together, so the
                     * band lights AND flashes as one slab instead of five separate windows.
                     */
                    <div key={`${k}${isLit ? '1' : '0'}${floorDone ? 'F' : ''}`} className="relative">
                      <div
                        className="pf-window absolute"
                        data-lit={isLit ? '1' : '0'}
                        data-floor={floorDone ? 'done' : undefined}
                        style={{
                          inset: '12%',
                          borderRadius: 1,
                          background: isLit
                            ? floorDone ? bandFill(floor, isGoal) : isGoal ? PLAT_LIT : GOLD_LIT
                            // unlit stays a faint dark cell, so the grid reads from $0
                            : 'rgba(0,0,0,0.38)',
                          boxShadow: isLit
                            ? floorDone
                              ? bandGlow(floor, isGoal)
                              : isGoal
                                ? 'inset 0 0 0 1px rgba(255,255,255,0.35), 0 0 3px rgba(226,232,240,0.45)'
                                : 'inset 0 0 0 1px rgba(255,255,255,0.22), 0 0 3px rgba(251,191,36,0.4)'
                            : 'inset 0 0 0 1px rgba(255,255,255,0.07)',
                          animation: isLit
                            ? 'pfWindowLit 520ms cubic-bezier(.16,1,.3,1) both'
                            : isNext ? 'pfNextPulse 2s ease-in-out infinite' : undefined,
                        }}
                      >
                        {/* the mullion cross — one black bar each way turns the single square pane
                            into four small panes, which is what makes it read as a window */}
                        {isLit && (
                          <>
                            <div style={{ position: 'absolute', left: 0, right: 0, top: '50%', height: 1, marginTop: -0.5, background: 'rgba(0,0,0,0.62)' }} />
                            <div style={{ position: 'absolute', top: 0, bottom: 0, left: '50%', width: 1, marginLeft: -0.5, background: 'rgba(0,0,0,0.62)' }} />
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* the goal skyscraper's antenna + beacon, so every other roof points at it.
                  Only in goal mode — a climb with no finish line has nothing to point at. */}
              {isGoal && (
                <>
                  <div
                    className="absolute left-1/2 -translate-x-1/2 bg-slate-300/70"
                    style={{ bottom: '100%', width: 1, height: geo.antennaH - 2 }}
                  />
                  <div
                    className="absolute left-1/2 h-1 w-1 -translate-x-1/2 rounded-full bg-rose-400"
                    style={{ bottom: `calc(100% + ${Math.max(0, geo.antennaH - 4)}px)`, boxShadow: '0 0 4px rgba(251,113,133,0.8)' }}
                  />
                </>
              )}
            </div>
          );
        })}
      </div>
      <div className="h-px w-full bg-gradient-to-r from-transparent via-white/25 to-transparent" />

      <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px]">
        <span className="text-white/35">
          1 window = 1 coin = {fmt(unit)} · 1 floor = {WIN_PER_FLOOR} windows ({fmt(unit * WIN_PER_FLOOR)}) · 1 building = {fmt(bldgWorth)}
        </span>
        <span className="flex items-center gap-1.5">
          <Flame className="h-3 w-3 text-amber-300" />
          <span className="font-black uppercase tracking-wider text-amber-200">
            {hasGoal
              ? (windowsLit >= totalWindows
                ? 'skyscraper complete'
                : `${fmt(Math.max(0, goal - balance))} to the skyscraper`)
              // No target: the only meaningful next thing is the next whole building.
              : `next building at ${fmt(doneBuildings * bldgWorth + bldgWorth)}`}
          </span>
        </span>
      </div>
    </div>
  );
};

export default CitySkyline;
