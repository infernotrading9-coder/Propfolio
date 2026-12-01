import React, { useEffect, useRef, useState } from 'react';
import { Building2, Volume2, VolumeX } from 'lucide-react';
import { CitySkyline } from './CitySkyline';

/**
 * THE CLIMB — the goal as a city, with the celebration chrome around it.
 *
 * ⚠️ THIS FILE IS STILL CALLED CoinTower.tsx. It isn't one any more: the coin tower was removed on
 * Daniel's call ("I like the idea of the city one better, so let's get rid of the coin tower"), and
 * what is left is the CITY plus the milestone chrome that always sat around it. The name is kept
 * only because a second agent has uncommitted work in this file and in the layout that mounts it —
 * renaming it now would collide with them. Rename it once their work has landed.
 *
 * WHAT IS HERE (and why it is not more):
 *   · the city itself, in CitySkyline — the towers, filling the whole box
 *   · the milestone celebration — screen vignette, award banner, chime. All driven by the BALANCE
 *     crossing `notch`/`bigNotch`, so it survived the tower's removal untouched.
 *   · a per-window clink on each $100 window lit.
 *
 * WHAT WENT WITH THE TOWER: the coin/ingot/bar metal, the hero coin ring, the stacked-column
 * geometry and its one-scale solve, the piece-diff that animated forges and splits, the "★ Best"
 * high-water marker on the column, and the dev-only comparison sheets. Roughly 900 lines of it.
 */

const NOTCH = 1000;                    // one $1,000 milestone
const PER = 10;                        // windows per building-tier — used only for the clink guard

const CITY_STYLE = `
/* A wash over the whole screen at a milestone. */
@keyframes pfVignette {
  0%   { opacity: 0; }
  16%  { opacity: 1; }
  100% { opacity: 0; }
}
/* The award banner: pops in, holds, drifts out. Transform carries its own -50% x-offset
   so it stays centred regardless of the element's width. */
@keyframes pfBannerIn {
  0%   { opacity: 0; transform: translate(-50%, -8px) scale(0.92); }
  12%  { opacity: 1; transform: translate(-50%, 0) scale(1.05); }
  20%  { transform: translate(-50%, 0) scale(1); }
  78%  { opacity: 1; }
  100% { opacity: 0; transform: translate(-50%, -6px); }
}
@media (prefers-reduced-motion: reduce) {
  .pf-anim { animation: none !important; }
}
`;

const SOUND_KEY = 'pf-coin-sound';

/**
 * A tiny synthesized "clink" — no audio file, no library, ~30 lines.
 *
 * WHY WEB AUDIO AND NOT AN <audio> ELEMENT: iOS refuses to start playback without a user
 * gesture, and Daniel has already been bitten by `setTimeout`-scheduled audio being unreliable
 * there. Web Audio sidesteps both — the context is created/resumed inside a real tap, and
 * everything after that is scheduled on the AUDIO clock, not the JS timer queue.
 */
let audioCtx: AudioContext | null = null;

const getAudio = (): AudioContext | null => {
  if (typeof window === 'undefined') return null;
  try {
    const Ctor = window.AudioContext || (window as any).webkitAudioContext;
    if (!Ctor) return null;
    if (!audioCtx) audioCtx = new Ctor();
    if (audioCtx.state === 'suspended') void audioCtx.resume();
    return audioCtx;
  } catch {
    return null;
  }
};

/**
 * Two figures, and the MILESTONE one is deliberately the brightest: a milestone should be
 * recognisable with your eyes closed. (The tower's forge and split figures went with the tower —
 * there is nothing to forge or split in a city.)
 */
const playChime = (kind: 'coin' | 'ingot' | 'bar') => {
  const ctx = getAudio();
  if (!ctx) return;
  const notes = kind === 'coin' ? [1568, 2093]
    // The bar is the biggest milestone in the game so far, so it gets the longest run: a full octave up.
    : kind === 'bar' ? [523, 659, 784, 1047, 1319, 1568]
    : [784, 1047, 1319, 1568, 2093];
  const step = kind === 'coin' ? 0 : 0.055;
  const tail = kind === 'coin' ? 0.22 : kind === 'bar' ? 0.62 : 0.5;
  const peakBase = kind === 'coin' ? 0.13 : 0.15;
  notes.forEach((freq, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.value = freq;
    const start = ctx.currentTime + i * step;
    const end = start + tail;
    const peak = peakBase / (1 + i * 0.35);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(peak, start + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
    osc.connect(gain).connect(ctx.destination);
    osc.start(start);
    osc.stop(end + 0.02);
  });
};

const fmtMoney = (n: number): string =>
  '$' + n.toLocaleString('en-US', { maximumFractionDigits: 0 });

export const CoinTower: React.FC<{
  /**
   * The goal value, or NULL for a climb with no finish line. The prop side has no target (Daniel:
   * *"only personal account should have a target, the prop side should not"*), so it passes null and
   * the city grows instead of filling up — see CitySkyline's no-target mode.
   */
  target: number | null;
  /** One window, in dollars. $100. */
  unit: number;
  balance: number | null;
  /**
   * The all-time high. ⚠️ KEPT IN THE TYPE BUT NO LONGER DRAWN — it used to mark a piece on the
   * coin column, and a city has no single piece to mark. The caller still passes it, so dropping it
   * here would be a type error in GameMode for no gain.
   */
  peak?: number | null;
  /** How to print one window's value. */
  formatValue?: (n: number) => string;
  /** How to print a whole milestone — the award banner's label. */
  formatMilestone?: (n: number) => string;
  /** Size the city to the leftover page height instead of a fixed strip (Game Mode). */
  fill?: boolean;
  /** A milestone's worth of value, for the level-up award. */
  notch?: number;
  bigNotch?: number;
  /** DEV ONLY. Passing it renders the ± buttons; production never passes it. */
  onNudge?: (delta: number) => void;
}> = ({
  target, unit, balance, formatValue, formatMilestone, fill = false,
  notch = NOTCH, bigNotch = 5000, onNudge,
}) => {
  const fmt = formatValue ?? fmtMoney;
  const fmtMile = formatMilestone ?? fmtMoney;
  const have = balance ?? 0;

  /** How many $100 windows are lit — the clink fires on each one. */
  const windowsLit = balance == null ? 0 : Math.max(0, Math.floor(have / unit));

  /**
   * The box the city is allowed to fill, in game mode.
   *
   * ⚠️ Read ONE WAY ONLY. The box is sized by the flex LAYOUT (min-h-0 + flex-1), never by its own
   * content, and the city's height is derived from that number — so nothing here feeds back into
   * the measurement. A box that grew with its content is exactly how a ResizeObserver loop starts.
   */
  const guardRef = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const measure = () => {
      const w = guardRef.current?.clientWidth ?? 0;
      const h = guardRef.current?.clientHeight ?? 0;
      setBox((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (ro && guardRef.current) ro.observe(guardRef.current);
    window.addEventListener('resize', measure);
    window.addEventListener('orientationchange', measure);
    return () => {
      if (ro) ro.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('orientationchange', measure);
    };
  }, [fill]);

  // ── sound ─────────────────────────────────────────────────────────────────
  const [soundOn, setSoundOn] = useState(() => {
    try { return localStorage.getItem(SOUND_KEY) !== 'off'; } catch { return true; }
  });
  const soundRef = useRef(soundOn);
  useEffect(() => { soundRef.current = soundOn; }, [soundOn]);
  const toggleSound = () => setSoundOn((v) => {
    const next = !v;
    try { localStorage.setItem(SOUND_KEY, next ? 'on' : 'off'); } catch { /* private mode */ }
    return next;
  });

  /**
   * iOS will not let audio start without a gesture, and the FEED can move the balance with no tap
   * involved. So the context is woken on the first interaction ANYWHERE.
   */
  useEffect(() => {
    const wake = () => { getAudio(); };
    window.addEventListener('pointerdown', wake, { once: true });
    return () => window.removeEventListener('pointerdown', wake);
  }, []);

  /**
   * Milestone crossings, compared against the previous thresholds so a jump fires ONCE.
   * ⚠️ Driven by the BALANCE, not by any visual — which is why this worked untouched when the
   * tower came out.
   */
  const prevNotch = useRef<number | null>(null);
  const prevBig = useRef<number | null>(null);
  const [award, setAward] = useState<{ label: string; big: boolean; id: number } | null>(null);
  const [burst, setBurst] = useState<number | null>(null);

  useEffect(() => {
    if (balance == null) return;
    const lvl = Math.floor(have / notch);
    const bigLvl = Math.floor(have / bigNotch);
    const wasLvl = prevNotch.current;
    const wasBig = prevBig.current;
    prevNotch.current = lvl;
    prevBig.current = bigLvl;
    if (wasLvl == null || wasBig == null) return;   // the first paint is not an achievement
    const hitBig = bigLvl > wasBig;
    const hitLvl = lvl > wasLvl;
    if (!hitLvl && !hitBig) return;                 // a losing day gets no fanfare

    setAward(hitBig
      ? { label: `${fmtMile(bigLvl * bigNotch)} banked`, big: true, id: Date.now() }
      : { label: `${fmtMile(lvl * notch)} banked`, big: false, id: Date.now() });
    setBurst(Date.now());
    const s = window.setTimeout(() => {
      if (soundRef.current) playChime(hitBig ? 'bar' : 'ingot');
    }, 120);
    const t = window.setTimeout(() => { setAward(null); setBurst(null); }, hitBig ? 3200 : 2600);
    return () => { window.clearTimeout(s); window.clearTimeout(t); };
  }, [balance, have, notch, bigNotch, fmtMile]);

  /**
   * One clink per window lit — a batch of five is ONE sound, not five overlapping ones.
   *
   * ⚠️ THE GUARD IS ARITHMETIC, NOT STATE. `windowsLit % PER === 0` means this deposit also
   * completed a building-tier milestone, and the milestone chime owns that moment; playing both is
   * just noise. This replaces the tower's piece-diff, which could look at what had actually been
   * forged — but with a fixed 10-windows-per-tier ladder the same fact is a modulo.
   */
  const prevWindows = useRef<number | null>(null);
  useEffect(() => {
    const prev = prevWindows.current;
    prevWindows.current = windowsLit;
    if (prev == null || windowsLit <= prev || !soundRef.current) return;
    if (windowsLit % PER === 0) return;
    playChime('coin');
  }, [windowsLit]);

  /**
   * THE CITY'S HEIGHT — it takes the whole box now, with no upper cap. Daniel on the two-view
   * version: *"I don't like it, get rid of it, keep the city, make it super big."*
   *
   * ⚠️ ONE WAY, like every other measurement in here: `box.h` is sized by the flex LAYOUT (min-h-0 +
   * flex-1), never by its own content, and the strip height is derived from it. The skyline cannot
   * push the box out, so there is no measure loop. `- 46` is the room the skyline's own two caption
   * lines need inside the box.
   */
  const skylineH = fill
    ? Math.max(140, Math.round((box.h || 380) - 46))
    : 300;

  return (
    <div
      className={`relative rounded-xl border border-white/10 bg-white/[0.03] p-3${
        fill ? ' flex min-h-0 flex-1 flex-col' : ''
      }`}
    >
      <style>{CITY_STYLE}</style>

      {/* The milestone wash — a purple glow round the screen edges.
          FIXED and pointer-events-none so it covers the viewport without touching layout or
          stealing a click. */}
      {burst != null && (
        <div
          aria-hidden
          className="pf-anim pointer-events-none fixed inset-0 z-[60]"
          style={{
            boxShadow: 'inset 0 0 150px 18px rgba(168,85,247,0.45)',
            animation: 'pfVignette 1300ms ease-out both',
          }}
        />
      )}

      {/* The award banner. Keyed on the award id so a second award re-runs the animation. */}
      {award != null && (
        <div
          key={award.id}
          className="pf-anim pointer-events-none absolute left-1/2 top-2 z-20 whitespace-nowrap"
          style={{ animation: `pfBannerIn ${award.big ? 3200 : 2600}ms ease-out both` }}
        >
          <span className={`rounded-full px-3 py-1 text-[11px] font-black tracking-wide shadow-lg ${
            award.big
              ? 'bg-gradient-to-r from-fuchsia-300 via-violet-300 to-cyan-200 text-violet-950'
              : 'border border-violet-400/40 bg-[#09040f] text-violet-200'
          }`}>
            {award.big ? '★ ' : '◆ '}{award.label}
          </span>
        </div>
      )}

      <div className="mb-2.5 flex shrink-0 items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Building2 className="h-4 w-4 text-amber-300" />
          <h3 className="text-sm font-bold text-amber-200">The City</h3>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            onClick={toggleSound}
            title={soundOn ? 'Mute the milestone sound' : 'Unmute the milestone sound'}
            aria-label={soundOn ? 'Mute milestone sound' : 'Unmute milestone sound'}
            className="flex h-6 w-6 items-center justify-center rounded-md border border-white/15 text-white/50 transition-colors hover:bg-white/10 hover:text-white"
          >
            {soundOn ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
          </button>
          {onNudge && (
            <>
              <button
                onClick={() => onNudge(-unit)}
                title={`Test only — simulate losing ${fmt(unit)}`}
                aria-label={`Simulate losing ${fmt(unit)}`}
                className="flex h-6 w-6 items-center justify-center rounded-md border border-white/15 text-sm font-bold text-white/60 transition-colors hover:bg-white/10 hover:text-white"
              >
                −
              </button>
              <button
                onClick={() => onNudge(unit)}
                title={`Test only — simulate depositing ${fmt(unit)}`}
                aria-label={`Simulate depositing ${fmt(unit)}`}
                className="flex h-6 w-6 items-center justify-center rounded-md border border-amber-400/40 bg-amber-400/10 text-sm font-bold text-amber-200 transition-colors hover:bg-amber-400/25"
              >
                +
              </button>
            </>
          )}
        </div>
      </div>

      {/* THE CITY — the only visual, and it takes the whole box. */}
      <div
        ref={guardRef}
        className={`relative w-full${
          fill ? ' flex min-h-0 flex-1 flex-col justify-end overflow-hidden' : ''
        }`}
      >
        <CitySkyline
          value={Math.max(0, have)}
          target={target}
          unit={unit}
          format={fmt}
          height={skylineH}
        />
      </div>

      {/*
        DEV ONLY — jump the balance to any decade, so the city can be looked at at $10k or $50k
        instead of one $100 deposit at a time. Gated on `import.meta.env.DEV` AND `onNudge`
        (production passes neither), so this compiles away to `void 0` in the bundle.
      */}
      {import.meta.env.DEV && onNudge && (
        <div className="mt-2 flex shrink-0 flex-wrap items-center gap-1 rounded-md border border-dashed border-rose-400/40 px-2 py-1.5 text-[10px] text-rose-200/80">
          <span className="mr-0.5 font-black uppercase tracking-wider text-rose-300/90">Dev</span>
          {[0, 1000, 5000, 10000, 25000, 50000].map((v) => (
            <button
              key={v}
              onClick={() => onNudge(v - have)}
              title={`Jump to ${fmt(v)}`}
              className="rounded border border-rose-300/30 px-1.5 py-0.5 font-bold transition-colors hover:bg-rose-400/20"
            >
              {v === 0 ? 'reset' : `$${v / 1000}k`}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

export default CoinTower;
