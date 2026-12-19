import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft, ChevronRight, ChevronUp, ChevronDown, Plus, X, Trash2, Check, Loader2, AlertCircle,
  Clock, CalendarDays, ListTodo, Inbox, Pencil,
} from 'lucide-react';
import { NeonCard } from './NeonCard';
import { toLocalISODate, todayLocalISO, parseLocalDate } from '../utils/dates';

/**
 * LifeCalendar — the Life tab's own calendar (events + todos).
 *
 * ⚠️ Three different "calendars" exist in this app. Do not merge them:
 *   - `Calendar.tsx`            — the TRADING rule calendar (followed-rules ticks)
 *   - the old blue arcade button — a one-day agenda modal (replaced by this)
 *   - THIS component            — Daniel's own month view, backed by
 *                                 `life_calendar_items` via `db-life-calendar`.
 *
 * It renders TWO layers on purpose:
 *   1. **My items** (`life_calendar_items`) — full CRUD, DRAGGABLE between days.
 *   2. **From your agenda** (`daily_agenda`, pushed by Whispersonalbot from
 *      Obsidian) — READ-ONLY here. That table belongs to the bot and its POST
 *      replaces a whole day's entries, so editing it from the UI would be
 *      reverted on the next sync (and could race it). Edit those in Obsidian.
 *
 * DRAG & DROP uses POINTER events, never the HTML5 `draggable` attribute:
 * `draggable` swallows taps on iPad Safari (a bug already fought in the
 * cockpit). A chip is `touch-none` so a drag can't be a scroll, and a 7px
 * movement threshold keeps a tap a tap.
 */

export interface LifeItem {
  id: string;
  kind: 'event' | 'todo';
  title: string;
  notes: string | null;
  date: string;
  startTime: string | null;
  endTime: string | null;
  category: string | null;
  /** Todos only — 'soon' | 'mid' | 'long', null = unfiled. */
  bucket: string | null;
  /** Events only — a PALETTE key ('teal'…), null = use the category colour. */
  color: string | null;
  done: boolean;
  /** Todos only — position inside its own list (one day + one horizon). */
  sortOrder?: number;
}

interface AgendaEntry {
  title: string;
  startTime?: string;
  endTime?: string;
  category?: string;
  icon?: string;
}

/**
 * Daniel's site-side edit of an imported agenda entry (`agenda_overrides`).
 *
 * It exists so a drag on an Obsidian entry is NOT a rewrite of `daily_agenda` —
 * the bot's next push would silently revert that. An override WINS over the
 * stored value, so his edit survives every re-push, and the bot reconciles
 * Obsidian from it and then clears it.
 */
export interface AgendaOverride {
  id: string;
  date: string; // the day the entry lives on in daily_agenda
  title: string;
  movedToDate: string | null;
  startTime: string | null;
  endTime: string | null;
  /** true = he deleted this entry here. The bot removes it from Obsidian, then clears the row. */
  deleted?: boolean;
}

/**
 * What the item menu is about.
 *
 * An entry the BOT pushed gets only a delete: the site must never rewrite `daily_agenda` (its POST
 * replaces a whole day, so a site-side edit comes straight back). The delete is recorded as an
 * override for the bot to reconcile — see `removeAgendaEntry`.
 */
type MenuState =
  | { x: number; y: number; kind: 'item'; item: LifeItem }
  | { x: number; y: number; kind: 'agenda'; date: string; title: string };

/** An agenda entry, placed on a day AFTER any override has been applied. */
interface PlacedAgenda extends AgendaEntry {
  sourceDate: string; // the day it is stored on in daily_agenda (the override key)
  overridden: boolean;
}

const API = '/.netlify/functions/db-life-calendar';
const AGENDA_API = '/.netlify/functions/daily-agenda';

/**
 * How long a finger must HOLD before the item menu opens. 0.5s is the iOS convention, and going
 * longer than the system's own long-press makes the gesture feel broken.
 */
const LONG_PRESS_MS = 500;

/**
 * The categories offered in the editor, with their colours.
 *
 * Full class strings per category — never build them by interpolating Tailwind
 * fragments, they get purged and the chips silently render unstyled.
 */
const CATS: { key: string; label: string; dot: string; chip: string }[] = [
  { key: 'trading', label: 'Trading', dot: 'bg-cyan-400', chip: 'bg-cyan-500/20 border-cyan-400/40 text-cyan-100' },
  { key: 'work', label: 'Work', dot: 'bg-amber-400', chip: 'bg-amber-500/20 border-amber-400/40 text-amber-100' },
  { key: 'health', label: 'Health', dot: 'bg-emerald-400', chip: 'bg-emerald-500/20 border-emerald-400/40 text-emerald-100' },
  { key: 'study', label: 'Study', dot: 'bg-violet-400', chip: 'bg-violet-500/20 border-violet-400/40 text-violet-100' },
  { key: 'personal', label: 'Personal', dot: 'bg-pink-400', chip: 'bg-pink-500/20 border-pink-400/40 text-pink-100' },
  { key: 'other', label: 'Other', dot: 'bg-slate-400', chip: 'bg-slate-500/20 border-slate-400/40 text-slate-100' },
];

/**
 * A category that is NOT in the list above still gets its own STABLE colour.
 *
 * The imported agenda arrives with categories of its own — Whispersonalbot pushes
 * `spark`, `workouts` and `prep` today, and whatever it invents tomorrow — and
 * without this every one of them rendered as the same grey "Other" chip, so a day
 * of imported entries was an undifferentiated wall. Hashing the name means the
 * same category is the same colour on every render and every reload, with no
 * registry to keep in sync.
 */
const EXTRA_CHIP = [
  'bg-rose-500/20 border-rose-400/40 text-rose-100',
  'bg-teal-500/20 border-teal-400/40 text-teal-100',
  'bg-lime-500/20 border-lime-400/40 text-lime-100',
  'bg-orange-500/20 border-orange-400/40 text-orange-100',
  'bg-indigo-500/20 border-indigo-400/40 text-indigo-100',
  'bg-fuchsia-500/20 border-fuchsia-400/40 text-fuchsia-100',
];
const EXTRA_DOT = ['bg-rose-400', 'bg-teal-400', 'bg-lime-400', 'bg-orange-400', 'bg-indigo-400', 'bg-fuchsia-400'];

/**
 * The colour palette Daniel picks from, deliberately separate from CATS.
 *
 * CATS answers "what KIND of thing is this" (Trading, Work, Health…) and drives the
 * category picker. This answers "what colour do I want" — he asked for "a lot of
 * colour options" on top of the ones he already had, and pinning a colour to a
 * category would mean renaming Trading to recolour a single event.
 *
 * Keys are stored per item ('teal'), never hex, so the theme stays re-tunable.
 * Classes are written out in full because Tailwind's JIT scans source literals.
 * The first six mirror the CATS colours, so a hand-picked 'cyan' matches Trading.
 */
const PALETTE: { key: string; label: string; dot: string; chip: string }[] = [
  { key: 'cyan', label: 'Cyan', dot: 'bg-cyan-400', chip: 'bg-cyan-500/20 border-cyan-400/40 text-cyan-100' },
  { key: 'teal', label: 'Teal', dot: 'bg-teal-400', chip: 'bg-teal-500/20 border-teal-400/40 text-teal-100' },
  { key: 'emerald', label: 'Emerald', dot: 'bg-emerald-400', chip: 'bg-emerald-500/20 border-emerald-400/40 text-emerald-100' },
  { key: 'lime', label: 'Lime', dot: 'bg-lime-400', chip: 'bg-lime-500/20 border-lime-400/40 text-lime-100' },
  { key: 'yellow', label: 'Yellow', dot: 'bg-yellow-400', chip: 'bg-yellow-500/20 border-yellow-400/40 text-yellow-100' },
  { key: 'amber', label: 'Amber', dot: 'bg-amber-400', chip: 'bg-amber-500/20 border-amber-400/40 text-amber-100' },
  { key: 'orange', label: 'Orange', dot: 'bg-orange-400', chip: 'bg-orange-500/20 border-orange-400/40 text-orange-100' },
  { key: 'red', label: 'Red', dot: 'bg-red-400', chip: 'bg-red-500/20 border-red-400/40 text-red-100' },
  { key: 'rose', label: 'Rose', dot: 'bg-rose-400', chip: 'bg-rose-500/20 border-rose-400/40 text-rose-100' },
  { key: 'pink', label: 'Pink', dot: 'bg-pink-400', chip: 'bg-pink-500/20 border-pink-400/40 text-pink-100' },
  { key: 'fuchsia', label: 'Fuchsia', dot: 'bg-fuchsia-400', chip: 'bg-fuchsia-500/20 border-fuchsia-400/40 text-fuchsia-100' },
  { key: 'purple', label: 'Purple', dot: 'bg-purple-400', chip: 'bg-purple-500/20 border-purple-400/40 text-purple-100' },
  { key: 'violet', label: 'Violet', dot: 'bg-violet-400', chip: 'bg-violet-500/20 border-violet-400/40 text-violet-100' },
  { key: 'indigo', label: 'Indigo', dot: 'bg-indigo-400', chip: 'bg-indigo-500/20 border-indigo-400/40 text-indigo-100' },
  { key: 'sky', label: 'Sky', dot: 'bg-sky-400', chip: 'bg-sky-500/20 border-sky-400/40 text-sky-100' },
  { key: 'slate', label: 'Slate', dot: 'bg-slate-400', chip: 'bg-slate-500/20 border-slate-400/40 text-slate-100' },
];
const PALETTE_BY_KEY = new Map(PALETTE.map((p) => [p.key, p]));

/**
 * Todo horizons — THREE lists, in the order they are shown:
 * Immediate / Mid-term / Regular.
 *
 * ⚠️ The KEYS stay 'soon' | 'mid' | '' even though the labels changed, because the
 * keys are what the DB constraint (69 migration) and every stored row already use.
 * Renaming keys would mean rewriting live rows for a cosmetic change.
 *
 * 'long' is no longer offered: Daniel asked for exactly three ("immidiate todos
 * midterm and just regular todos"). Rows still carrying 'long' from the old picker
 * are filed under Regular by `bucketKey` below, so nothing disappears from the tab
 * and nothing has to be rewritten in the database.
 */
const BUCKET_OPTS = [
  { key: 'soon', label: 'Immediate' },
  { key: 'mid', label: 'Mid-term' },
  { key: '', label: 'Regular' },
];

/**
 * Which list a todo actually belongs to. Anything not explicitly "Immediate" or
 * "Mid-term" — including the retired 'long', a null, or an empty string — is a
 * plain REGULAR todo. Grouping by this (not by the raw column) is what guarantees
 * every todo is visible: a row whose bucket isn't in BUCKET_OPTS would otherwise
 * fall through every group and silently disappear from the calendar.
 */
const BUCKET_KEYS = new Set(BUCKET_OPTS.map((b) => b.key).filter((k) => k !== ''));
const bucketKey = (b?: string | null) => (b && BUCKET_KEYS.has(b) ? b : '');

const nameHash = (s: string) => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
};

/**
 * Resolve an item's chip styling.
 *
 * `color` is an OPTIONAL explicit palette choice. When present it wins over the
 * category colour but keeps the category's label, so the legend still reads
 * "Trading" whether that event is cyan (Trading's own hue) or, say, red because he
 * wanted it to stand out. Omitting `color` reproduces the old behaviour exactly,
 * which is why every pre-existing call site still works untouched.
 */
const catOf = (c?: string | null, color?: string | null) => {
  const known = CATS.find((x) => x.key === c);
  let base: { key: string; label: string; dot: string; chip: string };
  if (known) {
    base = known;
  } else {
    const k = (c || '').trim().toLowerCase();
    if (!k) {
      base = CATS[CATS.length - 1]; // no category at all -> "Other"
    } else {
      const i = nameHash(k) % EXTRA_CHIP.length;
      base = { key: k, label: k, dot: EXTRA_DOT[i], chip: EXTRA_CHIP[i] };
    }
  }
  const pick = color ? PALETTE_BY_KEY.get(color) : undefined;
  return pick ? { ...base, dot: pick.dot, chip: pick.chip } : base;
};

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const CHIPS_PER_DAY = 3;

/** 42 cells, Sunday-first (Google Calendar's default), including the spill of the neighbouring months. */
function monthGrid(year: number, month: number) {
  const firstDow = new Date(year, month, 1).getDay();
  return Array.from({ length: 42 }, (_, i) => {
    const d = new Date(year, month, 1 - firstDow + i);
    return { date: toLocalISODate(d), inMonth: d.getMonth() === month && d.getFullYear() === year, day: d.getDate() };
  });
}

/** '14:30' → '2:30 PM'. Blank in, blank out. */
function fmt12(t?: string | null) {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  if (Number.isNaN(h)) return t;
  return `${h % 12 || 12}:${String(m || 0).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}

// ─── Time-grid geometry (Week + Day views) ──────────────────────────────────
// The grid IS the day: 24 hour rows, tall enough to breathe (Google Calendar's
// shape). Everything is derived from HOUR_PX — change it and the grid, the drag
// maths and the "which hour did I click" hit test all move together.
const HOUR_PX = 48;
const DAY_MINUTES = 24 * 60;
const SNAP_MIN = 15;
const GRID_BODY_H = (DAY_MINUTES / 60) * HOUR_PX; // 1152px

/** 'HH:MM' → minutes past midnight. null/blank → null ('all day'). */
const toMin = (t?: string | null): number | null => {
  if (!t) return null;
  const [h, m] = t.split(':').map(Number);
  if (Number.isNaN(h)) return null;
  return h * 60 + (m || 0);
};

const pad2 = (n: number) => String(n).padStart(2, '0');

/** minutes → 'HH:MM', clamped inside the day so a drag can't run off midnight. */
const fromMin = (min: number) => {
  const c = Math.max(0, Math.min(DAY_MINUTES - SNAP_MIN, min));
  return `${pad2(Math.floor(c / 60))}:${pad2(c % 60)}`;
};

const snapMin = (min: number) => Math.round(min / SNAP_MIN) * SNAP_MIN;

/**
 * HOW LONG A TIMED ENTRY LASTS — midnight-aware.
 *
 * ⚠️ `end <= start` does NOT mean "no duration". It means the entry runs PAST MIDNIGHT
 * (23:00 → 01:00). Reading it as one hour, which is what this did, drew the wrong block AND — the
 * bug Daniel actually hit — meant the entry never appeared on the day it ended on.
 */
export const spanMin = (start: number, end: number | null): number => {
  if (end === null || end === start) return 60;     // no end given, or a zero-length slip
  return end > start ? end - start : end + DAY_MINUTES - start;
};

/**
 * Step a YYYY-MM-DD by whole days in LOCAL time.
 * ⚠️ Never via `toISOString` — see the DST/timezone note at the top of the file.
 */
export const shiftDay = (iso: string, by: number): string => {
  const d = parseLocalDate(iso);
  d.setDate(d.getDate() + by);
  return toLocalISODate(d);
};

/** True when the end time lands on the following day — used to label it, so there is no guessing. */
export const crossesMidnight = (startTime?: string | null, endTime?: string | null): boolean => {
  const s = toMin(startTime);
  const e = toMin(endTime);
  return s !== null && e !== null && e < s;
};

/**
 * Greedy column packing for a day's timed events, so two overlapping things sit
 * SIDE BY SIDE instead of one drawing over the other. Returns { col, cols } per
 * id: which slot it occupies and how many slots the overlapping group needs.
 */
function packColumns(evts: { key: string; startMin: number; endMin: number }[]) {
  const sorted = [...evts].sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);
  const out = new Map<string, { col: number; cols: number }>();
  let cluster: { key: string; startMin: number; endMin: number; col: number }[] = [];
  let clusterEnd = -Infinity;
  const flush = () => {
    const cols = Math.max(1, ...cluster.map((e) => e.col + 1));
    for (const e of cluster) out.set(e.key, { col: e.col, cols });
    cluster = [];
    clusterEnd = -Infinity;
  };
  for (const e of sorted) {
    if (cluster.length && e.startMin >= clusterEnd) flush();
    let col = 0;
    while (cluster.some((c) => c.col === col && c.endMin > e.startMin)) col++;
    cluster.push({ ...e, col });
    clusterEnd = Math.max(clusterEnd, e.endMin);
  }
  flush();
  return out;
}

function longDay(iso: string) {
  return parseLocalDate(iso).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
}

/** 'Thu 26' — the day chip on a todo that is not due today. Built by hand because
 *  `toLocaleDateString` flips weekday/day order between locales ("26 Thu" on some). */
function shortDay(iso: string) {
  const d = parseLocalDate(iso);
  return `${WEEKDAYS[d.getDay()]} ${d.getDate()}`;
}

type EditorState = {
  open: boolean;
  id: string | null;          // null = creating
  /**
   * WHAT THIS EDIT ACTUALLY WRITES TO.
   *
   *   'item'   — one of his own rows in `life_calendar_items`. A full edit: title, day, times,
   *              category, colour, notes.
   *   'agenda' — an entry the BOT owns, pushed from Obsidian. It can only be edited through an
   *              OVERRIDE, so only the day and the clock times are editable. The title is NOT:
   *              the title is the join key between the override and the bot's next sync, so
   *              renaming it here would orphan the override and the entry would come back.
   *
   * Daniel: *"can I get an option to edit it — I can only edit today's events, not anything I click
   * on."* Half his calendar is bot-owned, and every one of those only ever offered Delete.
   */
  mode: 'item' | 'agenda';
  /** mode 'agenda': the (date, title) of the STORED entry this override targets. */
  agendaSourceDate: string;
  kind: 'event' | 'todo';
  title: string;
  date: string;
  startTime: string;          // '' = all-day
  endTime: string;
  category: string;
  bucket: string;   // todos: 'soon' (Immediate) | 'mid' (Mid-term) | '' (Regular)
  color: string;    // events: PALETTE key, '' = auto (category colour)
  notes: string;
};

const blankEditor = (date: string, kind: 'event' | 'todo' = 'event', startTime = ''): EditorState => ({
  open: true, id: null, mode: 'item', agendaSourceDate: '', kind, title: '', date,
  startTime,
  // An hour by default, so clicking an empty slot in the time grid gives a usable
  // block instead of a zero-length one.
  endTime: startTime ? fromMin((toMin(startTime) ?? 0) + 60) : '',
  category: 'other', notes: '',
  // A new todo starts in "Soon" — that is where most day-to-day items belong, and
  // it beats everything landing in Unfiled. A new event starts on 'auto', i.e. the
  // category colour it already had, so nothing changes until he picks one.
  bucket: kind === 'todo' ? 'soon' : '',
  color: '',
});

export const LifeCalendar: React.FC = () => {
  const [cursor, setCursor] = useState(() => new Date());
  const [selectedDate, setSelectedDate] = useState<string>(() => todayLocalISO());
  /** Month | Week | Day — the same data, three levels of zoom. */
  const [viewMode, setViewMode] = useState<'month' | 'week' | 'day'>('week');
  const [items, setItems] = useState<LifeItem[]>([]);
  /** Straight from `daily_agenda` — the bot's version, before any override. */
  const [rawAgenda, setRawAgenda] = useState<Record<string, AgendaEntry[]>>({});
  const [overrides, setOverrides] = useState<AgendaOverride[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyIds, setBusyIds] = useState<Record<string, boolean>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [editor, setEditor] = useState<EditorState | null>(null);
  /**
   * The READ-ONLY detail sheet: everything about one item at a glance — full title,
   * horizon, day, category, status, and the whole note without a two-line clamp —
   * with the actions that change it (tick, horizons, reorder, edit, delete).
   *
   * It exists because tapping a todo opened the EDIT form, which is the wrong first
   * question: Daniel asked for "a pop up with all the details of the todos".
   *
   * ⚠️ It stores the ID, not a copy of the item. A tick, a horizon change or a
   * reorder updates `items`; holding a snapshot would leave the open sheet showing
   * the OLD state of the thing he just changed, which reads as "the tick didn't work".
   */
  const [detailId, setDetailId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // ── drag state ──────────────────────────────────────────────────────────
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [overDate, setOverDate] = useState<string | null>(null);
  const overDateRef = useRef<string | null>(null);
  const dragRef = useRef<{ id: string; fromDate: string; x: number; y: number; moved: boolean; pid: number } | null>(null);
  /** A drag ends with a click; swallow exactly that one so dropping never opens the editor. */
  const justDragged = useRef(false);

  /**
   * THE ITEM MENU — right-click on a desktop, or a LONG PRESS on a touch device.
   *
   * ⚠️ Touch has no right-click, which is why the hold is here at all: without it the whole
   * affordance would be desktop-only, and Daniel reads this tab on an iPad.
   * ⚠️ A hold is deliberately NOT a double-click. A single tap on a chip already opens the editor,
   * so a double-click would fire that editor FIRST and then drop the menu on top of it.
   */
  const [menu, setMenu] = useState<MenuState | null>(null);
  const pressTimer = useRef<number | null>(null);

  const cancelPress = () => {
    if (pressTimer.current != null) {
      window.clearTimeout(pressTimer.current);
      pressTimer.current = null;
    }
  };

  /**
   * Open the menu at a viewport point.
   *
   * `justDragged` is set here because a HOLD ends with a click exactly like a drag does — and
   * without swallowing it, the chip's own onClick would open the editor behind the menu. Nothing
   * else is guaranteed to run afterwards, so this flag clears itself rather than waiting to be
   * reset by a pointerup that may never fire (a mouse right-click sends none).
   */
  const showMenu = (x: number, y: number, item: LifeItem) => {
    cancelPress();
    justDragged.current = true;
    window.setTimeout(() => { justDragged.current = false; }, 500);
    setMenu({ x, y, kind: 'item', item });
  };

  /** The same menu for an entry the BOT owns. Delete is the only thing it can offer. */
  const showAgendaMenu = (x: number, y: number, date: string, title: string) => {
    cancelPress();
    justDragged.current = true;
    window.setTimeout(() => { justDragged.current = false; }, 500);
    setMenu({ x, y, kind: 'agenda', date, title });
  };

  /**
   * Arm the hold. `open` decides WHICH menu appears; `abort` throws away whatever drag the same
   * finger had started.
   */
  const armPress = (open: () => void, abort: () => void) => {
    cancelPress();
    pressTimer.current = window.setTimeout(() => {
      pressTimer.current = null;
      abort();                     // a hold is not a drag: the release must not move the item
      open();
    }, LONG_PRESS_MS);
  };

  /** Dismissed by Escape, or by scrolling/resizing out from under it. */
  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(null); };
    const close = () => setMenu(null);
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [menu]);

  /** A pending hold must not outlive the component. */
  useEffect(() => () => cancelPress(), []);

  /**
   * The TIME GRID's own drag. It moves an event BOTH ways — vertically to a new
   * time (snapped) and horizontally to a new day — which the month view's
   * day-only drag cannot express. Deliberately separate from the handlers above:
   * those answer "which day CELL did I drop on", this answers "which MINUTE is
   * the pointer at".
   */
  const [dragEv, setDragEv] = useState<{ key: string; date: string; startMin: number; endMin: number } | null>(null);
  /** Mirrored so pointerup can read the live preview even if it lands in the same frame as the last move. */
  const dragEvRef = useRef<{ key: string; date: string; startMin: number; endMin: number } | null>(null);
  const evDragRef = useRef<{
    key: string; source: 'item' | 'agenda'; id: string; title: string; sourceDate: string;
    origDate: string; origStartMin: number | null; durMin: number; grabMin: number;
    /**
     * 'move' drags the whole block; 'resize' drags only its bottom edge. Both share
     * this one gesture record and the same window listeners — a resize is just a move
     * whose start is pinned, so giving it a separate code path would duplicate the
     * re-parenting fix documented on `hitTestGrid` for no gain.
     */
    mode: 'move' | 'resize' | 'resize-top'; origEndMin: number | null;
    x: number; y: number; moved: boolean; pid: number;
  } | null>(null);

  /** The now-line only has to be right to the minute, so a 30s tick is plenty. */
  const [nowMin, setNowMin] = useState(() => {
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  });
  useEffect(() => {
    const t = window.setInterval(() => {
      const d = new Date();
      setNowMin(d.getHours() * 60 + d.getMinutes());
    }, 30000);
    return () => window.clearInterval(t);
  }, []);

  /** The grid opens on the working day, not at midnight. */
  const gridScrollRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (viewMode === 'month') return;
    const el = gridScrollRef.current;
    if (el) el.scrollTop = 7 * HOUR_PX; // 07:00
    // ⚠️ `loading` is in the deps on purpose. On mount the grid is NOT in the DOM —
    // the loading branch renders a spinner instead — so `gridScrollRef.current` is
    // null and the scroll is silently skipped. Without it the grid always opened at
    // midnight, which reads as "the auto-scroll doesn't work".
  }, [viewMode, selectedDate, loading]);

  const year = cursor.getFullYear();
  const month = cursor.getMonth();

  const days = useMemo(() => monthGrid(year, month), [year, month]);
  const today = todayLocalISO();

  /**
   * THE WEEK the selected day sits in (Sunday-first, matching the month grid).
   * Derived from `selectedDate` rather than `cursor` so week/day navigation has
   * exactly ONE thing to move — two anchors would drift apart.
   */
  const weekDates = useMemo(() => {
    const start = parseLocalDate(selectedDate);
    start.setDate(start.getDate() - start.getDay());
    return Array.from({ length: 7 }, (_, i) =>
      toLocalISODate(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)));
  }, [selectedDate]);

  /**
   * The fetch window follows the VIEW:
   *   month — the WHOLE 6-week grid, because the grid shows the neighbouring
   *           months' spill and a drop onto one of those days must be a real move
   *   week  — the 7 days shown
   *   day   — just that day
   * So switching to Day stops pulling a month of rows just to show one.
   */
  /**
   * ⚠️ ONE DAY EARLIER than the view. An entry that ran past midnight is drawn as a continuation
   * on the day it finishes, so the FIRST visible day needs the day before it to know about one.
   */
  const rangeFrom = shiftDay(
    viewMode === 'month' ? days[0].date : viewMode === 'week' ? weekDates[0] : selectedDate,
    -1,
  );
  const rangeTo = viewMode === 'month' ? days[days.length - 1].date : viewMode === 'week' ? weekDates[6] : selectedDate;

  const getAuthHeaders = useCallback(() => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    try {
      const raw = localStorage.getItem('user');
      if (raw) {
        const u = JSON.parse(raw);
        if (u?.id) headers['X-User-Id'] = String(u.id);
        if (u?.email) headers['X-User-Email'] = String(u.email);
        if (u?.name) headers['X-User-Name'] = String(u.name);
      }
    } catch { /* not signed in yet — the request 401s and the panel says so */ }
    return headers;
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [itemsRes, agendaRes, allTodosRes] = await Promise.all([
        fetch(`${API}?from=${rangeFrom}&to=${rangeTo}`, { headers: getAuthHeaders() }),
        fetch(`${AGENDA_API}?from=${rangeFrom}&to=${rangeTo}`, { headers: getAuthHeaders() }),
        // The todo board spans every day, so it cannot ride on the visible range.
        fetch(`${API}?todos=all`, { headers: getAuthHeaders() }),
      ]);
      if (!itemsRes.ok) throw new Error(`Could not load the calendar (${itemsRes.status})`);
      const itemsData = await itemsRes.json();
      const ranged: LifeItem[] = itemsData.items || [];
      const todosAll: LifeItem[] = allTodosRes.ok ? ((await allTodosRes.json()).items || []) : [];
      // Union by id: the ranged fetch still owns the events and the chips, the todo
      // fetch guarantees nothing off-screen is missing from the panel.
      const seen = new Set(ranged.map((i) => i.id));
      setItems([...ranged, ...todosAll.filter((t) => !seen.has(t.id))]);

      // The agenda layer is optional — a failure there must not blank the whole
      // calendar, so it is caught separately.
      if (agendaRes.ok) {
        const agendaData = await agendaRes.json();
        const byDate: Record<string, AgendaEntry[]> = {};
        for (const d of agendaData.days || []) byDate[d.date] = d.entries || [];
        setRawAgenda(byDate);
        setOverrides(agendaData.overrides || []);
      } else {
        setRawAgenda({});
        setOverrides([]);
      }
    } catch (e: any) {
      setError(e?.message || 'Could not load the calendar');
    } finally {
      setLoading(false);
    }
  }, [rangeFrom, rangeTo, getAuthHeaders]);

  useEffect(() => { load(); }, [load]);

  /** Shown after a silently-droppable failure, so a refused save is never invisible. */
  const flash = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice((n) => (n === msg ? null : n)), 4000);
  };

  const post = useCallback(async (payload: Record<string, unknown>) => {
    const res = await fetch(API, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({} as any));
    if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
    return data;
  }, [getAuthHeaders]);

  // ── item maps ───────────────────────────────────────────────────────────
  const byDate = useMemo(() => {
    const m: Record<string, LifeItem[]> = {};
    for (const it of items) (m[it.date] ||= []).push(it);
    for (const k of Object.keys(m)) {
      m[k].sort((a, b) => {
        // all-day / todos first, then by clock time
        if (!a.startTime && b.startTime) return -1;
        if (a.startTime && !b.startTime) return 1;
        if (a.startTime && b.startTime && a.startTime !== b.startTime) return a.startTime < b.startTime ? -1 : 1;
        /*
         * Same slot (every todo lands here): his OWN order wins. This sort used to
         * fall straight through to the title, which silently undid every reorder on
         * the next render — the rows came back alphabetical. `sortOrder` is the
         * manual position; rows he never reordered are all 0 and keep the old
         * alphabetical behaviour.
         */
        return (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.title.localeCompare(b.title);
      });
    }
    return m;
  }, [items]);

  // The selected day's events/todos/agenda are no longer derived here — the single
  // renderer below (renderDayDetail) derives them for whichever date it is given,
  // so the month panel and the Day view can never drift apart.

  /**
   * EVERY todo, in one flat list — the day panel's source of truth.
   *
   * Todos are a global board, not a per-day slice (see renderDayDetail). Order inside
   * a list is his manual `sortOrder`; `date` only breaks ties between rows he has
   * never reordered, then the title, so the fallback stays stable and predictable.
   */
  const allTodos = useMemo(
    () => items
      .filter((i) => i.kind === 'todo')
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)
        || (a.date < b.date ? -1 : a.date > b.date ? 1 : a.title.localeCompare(b.title))),
    [items],
  );

  /**
   * The agenda AS THE CALENDAR SHOWS IT: every stored entry with Daniel's override
   * applied on top, then bucketed onto the day it now falls on.
   *
   * The override WINS over the stored value — that is the entire point. The bot's
   * push cannot undo an edit he made here; only clearing the override can.
   * When an override exists its times are authoritative EVEN WHEN NULL, because
   * null means "he made it all-day" — `?? e.startTime` would undo that.
   */
  const agenda = useMemo(() => {
    const byKey = new Map(overrides.map((o) => [`${o.date}::${o.title}`, o]));
    const out: Record<string, PlacedAgenda[]> = {};
    for (const [date, entries] of Object.entries(rawAgenda)) {
      for (const e of entries) {
        const o = byKey.get(`${date}::${e.title}`);
        /*
         * A DELETED override means he took this entry off the calendar. Skip it entirely — and
         * keep skipping it however often the bot re-pushes the original, which is the whole point
         * of recording the delete as an override instead of a local hide. The bot reads the row,
         * deletes the line from Obsidian, and clears it.
         */
        if (o?.deleted) continue;
        const placed: PlacedAgenda = {
          ...e,
          startTime: o ? (o.startTime ?? undefined) : e.startTime,
          endTime: o ? (o.endTime ?? undefined) : e.endTime,
          sourceDate: date,
          overridden: !!o,
        };
        const on = o?.movedToDate || date;
        (out[on] ||= []).push(placed);
      }
    }
    return out;
  }, [rawAgenda, overrides]);

  /** New item, dated to a specific day (the week columns and grid slots both use this). */
  const openCreateOn = (date: string, kind: 'event' | 'todo' = 'event', startTime = '') =>
    setEditor(blankEditor(date, kind, startTime));
  const openCreate = (kind: 'event' | 'todo') => openCreateOn(selectedDate, kind);

  const openEdit = (it: LifeItem) => setEditor({
    open: true,
    id: it.id,
    mode: 'item',
    agendaSourceDate: '',
    kind: it.kind,
    title: it.title,
    date: it.date,
    startTime: it.startTime || '',
    endTime: it.endTime || '',
    category: it.category || 'other',
    bucket: bucketKey(it.bucket),
    color: it.color || '',
    notes: it.notes || '',
  });

  const openDetail = (it: LifeItem) => { setMenu(null); setDetailId(it.id); };

  /**
   * The list a todo lives in, IN DISPLAY ORDER: one horizon, ACROSS ALL DAYS.
   *
   * The horizon IS the list. There is not "today's Immediate" and then "yesterday's
   * Immediate" — there is exactly one Immediate list, which is what makes the order
   * he sets (and Move up/down) mean the same thing tomorrow. `allTodos` is already in
   * display order, so filtering preserves it.
   */
  const todoListOf = useCallback(
    (it: LifeItem) => allTodos.filter((x) => bucketKey(x.bucket) === bucketKey(it.bucket)),
    [allTodos],
  );

  /**
   * Nudge a todo up or down inside its own list.
   *
   * Optimistic: the array is re-sequenced immediately (the group's slots are filled
   * from the new order, everything else stays exactly where it was), then the whole
   * list is persisted in one `reorder` call. A refusal restores the snapshot — a
   * silent no-op would look like the buttons were broken.
   */
  const moveTodo = async (it: LifeItem, delta: -1 | 1) => {
    const list = todoListOf(it);
    const i = list.findIndex((x) => x.id === it.id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= list.length) return;

    const next = [...list];
    [next[i], next[j]] = [next[j], next[i]];
    const snapshot = items;

    /*
     * The DISPLAY order comes from `sortOrder` (see `allTodos`), so the optimistic
     * update has to renumber, not just hop array positions — the sort would otherwise
     * put the rows straight back where they were until the server replied.
     */
    setItems((prev) => prev.map((x) => {
      const idx = next.findIndex((n) => n.id === x.id);
      return idx >= 0 ? { ...x, sortOrder: (idx + 1) * 10 } : x;
    }));

    try {
      const { items: rows } = await post({
        action: 'reorder',
        ids: next.map((x) => x.id),
        bucket: bucketKey(it.bucket) || null,
      });
      const byId = new Map((rows || []).map((r: LifeItem) => [r.id, r]));
      setItems((prev) => prev.map((x) => (byId.get(x.id) as LifeItem) ?? x));
    } catch (e: any) {
      setItems(snapshot);
      flash(e?.message || 'Could not reorder');
    }
  };

  /**
   * File a todo under another horizon. It lands at the BOTTOM of the destination
   * list (that is what "just move it there" means) and the whole destination list is
   * persisted in the same call, so its new position sticks across a reload.
   */
  const setTodoBucket = async (it: LifeItem, key: string) => {
    if (bucketKey(it.bucket) === key) return;
    const dest = items.filter(
      (x) => x.kind === 'todo' && x.date === it.date && bucketKey(x.bucket) === key && x.id !== it.id,
    );
    const ids = [...dest.map((x) => x.id), it.id];
    const snapshot = items;

    // Pulled out of its old slot and appended, so the array order (which is what the
    // group renders in) already shows it last in its new list.
    setItems((prev) => [
      ...prev.filter((x) => x.id !== it.id),
      { ...it, bucket: key || null, sortOrder: ids.length * 10 },
    ]);

    try {
      const { items: rows } = await post({ action: 'reorder', ids, bucket: key || null });
      const byId = new Map((rows || []).map((r: LifeItem) => [r.id, r]));
      setItems((prev) => prev.map((x) => (byId.get(x.id) as LifeItem) ?? x));
    } catch (e: any) {
      setItems(snapshot);
      flash(e?.message || 'Could not move that todo');
    }
  };

  /**
   * The times an agenda entry is CURRENTLY showing: his override if he has made one, otherwise
   * whatever the bot pushed. Opening the editor on the stored value and then saving would silently
   * undo a drag he already did, which is the kind of quiet revert that costs an hour of trust.
   */
  const agendaEditTarget = (sourceDate: string, title: string) => {
    const o = overrides.find((x) => x.date === sourceDate && x.title === title);
    const e = (rawAgenda[sourceDate] || []).find((x) => x.title === title);
    return {
      startTime: o ? (o.startTime ?? '') : (e?.startTime ?? ''),
      endTime: o ? (o.endTime ?? '') : (e?.endTime ?? ''),
      date: o?.movedToDate || sourceDate,
    };
  };

  /**
   * EDIT A BOT-OWNED ENTRY. Same editor, `mode: 'agenda'` — the title is locked (it is the join
   * key), and saving writes an OVERRIDE rather than touching `daily_agenda`.
   */
  const openAgendaEdit = (sourceDate: string, title: string) => {
    const t = agendaEditTarget(sourceDate, title);
    setEditor({
      open: true, id: null, mode: 'agenda', agendaSourceDate: sourceDate,
      kind: 'event', title,
      date: t.date,
      startTime: t.startTime,
      endTime: t.endTime,
      category: 'other', bucket: '', color: '', notes: '',
    });
  };

  const saveEditor = async () => {
    if (!editor) return;

    /*
     * ⚠️ A BOT-OWNED ENTRY IS SAVED AS AN OVERRIDE, never as a write to `daily_agenda`. That table
     * belongs to the bot and its push replaces a whole day, so a direct save would be reverted on
     * the next run with no explanation. The override wins over the stored value instead, and the bot
     * reconciles Obsidian from it — the same path a drag already uses.
     *
     * `movedTo = null` when the day did not change, so an edit to the times alone cannot be read as
     * "he moved it to the same day" and quietly blank a previous move.
     */
    if (editor.mode === 'agenda') {
      setSaving(true);
      try {
        const movedTo = editor.date === editor.agendaSourceDate ? null : editor.date;
        await overrideAgendaEntry(
          editor.agendaSourceDate,
          editor.title,
          movedTo,
          editor.startTime || null,
          editor.endTime || null,
        );
        setSelectedDate(editor.date);
        setEditor(null);
      } finally {
        setSaving(false);
      }
      return;
    }

    const title = editor.title.trim();
    if (!title) { flash('Give it a title first'); return; }

    setSaving(true);
    const body: Record<string, unknown> = {
      kind: editor.kind,
      title,
      date: editor.date,
      category: editor.category || null,
      // A horizon only means something on a todo; a colour only on a timed event.
      // Sending the other side as null keeps a converted item from carrying stale
      // state — switch an event to a todo and its colour goes with it.
      bucket: editor.kind === 'todo' ? (editor.bucket || null) : null,
      color: editor.kind === 'todo' ? null : (editor.color || null),
      notes: editor.notes || null,
      startTime: editor.kind === 'todo' ? null : (editor.startTime || null),
      endTime: editor.kind === 'todo' ? null : (editor.endTime || null),
    };
    try {
      if (editor.id) {
        const { item } = await post({ action: 'update', id: editor.id, ...body });
        setItems((prev) => prev.map((i) => (i.id === item.id ? item : i)));
      } else {
        const { item } = await post({ action: 'create', ...body });
        setItems((prev) => [...prev, item]);
      }
      setSelectedDate(editor.date);
      setEditor(null);
    } catch (e: any) {
      flash(e?.message || 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  const removeItem = async (it: LifeItem) => {
    if (!window.confirm(`Delete "${it.title}"?`)) return;
    setBusyIds((b) => ({ ...b, [it.id]: true }));
    // Optimistic, so the chip disappears instantly — reverted below if the
    // server refuses (a delete that silently did nothing would reappear on the
    // next month change with no explanation).
    const snapshot = items;
    setItems((prev) => prev.filter((i) => i.id !== it.id));
    try {
      await post({ action: 'delete', id: it.id });
    } catch (e: any) {
      setItems(snapshot);
      flash(e?.message || 'Delete failed');
    } finally {
      setBusyIds((b) => { const n = { ...b }; delete n[it.id]; return n; });
    }
  };

  const toggleTodo = async (it: LifeItem) => {
    const next = !it.done;
    setItems((prev) => prev.map((i) => (i.id === it.id ? { ...i, done: next } : i)));
    try {
      // Send the DESIRED state, not 'toggle'. The API's toggle action FLIPS the
      // stored value, so a stale tab (phone open on yesterday's render) would
      // double-flip and silently disagree with what was tapped. `done: next` is
      // idempotent — the same result however stale the client is.
      const { item } = await post({ action: 'update', id: it.id, done: next });
      setItems((prev) => prev.map((i) => (i.id === item.id ? item : i)));
    } catch (e: any) {
      setItems((prev) => prev.map((i) => (i.id === it.id ? { ...i, done: it.done } : i)));
      flash(e?.message || 'Could not tick that off');
    }
  };

  const moveItem = async (id: string, date: string) => {
    const snapshot = items;
    setItems((prev) => prev.map((i) => (i.id === id ? { ...i, date } : i)));
    try {
      const { item } = await post({ action: 'move', id, date });
      setItems((prev) => prev.map((i) => (i.id === item.id ? item : i)));
    } catch (e: any) {
      setItems(snapshot);
      flash(e?.message || 'Could not move that');
    }
  };

  /**
   * The time grid's commit for one of his OWN items: the same `move` action, but
   * with the clock times too. Optimistic, reverted if the server refuses.
   */
  const moveItemTo = async (id: string, date: string, startTime: string, endTime: string) => {
    const snapshot = items;
    setItems((prev) => prev.map((i) => (i.id === id ? { ...i, date, startTime, endTime } : i)));
    try {
      const { item } = await post({ action: 'move', id, date, startTime, endTime });
      setItems((prev) => prev.map((i) => (i.id === item.id ? item : i)));
    } catch (e: any) {
      setItems(snapshot);
      flash(e?.message || 'Could not move that');
    }
  };

  /**
   * Commit a drag on an IMPORTED agenda entry as an OVERRIDE.
   *
   * Never a rewrite of `daily_agenda` — Whispersonalbot's next push replaces that
   * whole date, so the site's edit would vanish with no explanation. The override
   * is keyed by (sourceDate, title) and WINS over the stored value, so the change
   * sticks however often the bot re-pushes; the bot then reads it, fixes Obsidian,
   * and clears it. If that sync never happens, the site is still correct.
   */
  const overrideAgendaEntry = async (
    sourceDate: string,
    title: string,
    movedToDate: string | null,
    startTime: string | null,
    endTime: string | null,
  ) => {
    const snapshot = overrides;
    const optimistic: AgendaOverride = {
      id: `local:${sourceDate}::${title}`, date: sourceDate, title, movedToDate, startTime, endTime,
    };
    const without = (list: AgendaOverride[]) => list.filter((o) => !(o.date === sourceDate && o.title === title));
    setOverrides((prev) => [...without(prev), optimistic]);
    try {
      const res = await fetch(AGENDA_API, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ action: 'override-entry', date: sourceDate, title, movedToDate, startTime, endTime }),
      });
      const data = await res.json().catch(() => ({} as any));
      if (!res.ok) throw new Error(data?.error || `Could not save (${res.status})`);
      const ov: AgendaOverride = data.override;
      setOverrides((prev) => [...without(prev), ov]);
    } catch (e: any) {
      setOverrides(snapshot);
      flash(e?.message || 'Could not move that agenda entry');
    }
  };

  /**
   * TAKE AN IMPORTED ENTRY OFF THE CALENDAR — and off Obsidian with it.
   *
   * ⚠️ The site cannot delete from `daily_agenda`. That table is Wispersonalbot's and its POST
   * replaces a whole day, so a DELETE here would be recreated on the very next push. So this
   * records a `deleted` OVERRIDE instead — the same mechanism a drag already uses — which does two
   * things at once: the calendar applies it on top of the stored entry, so it vanishes now and
   * STAYS gone across every re-push; and the bot reads it on its next run to delete the line from
   * Obsidian, after which it clears the row. See PROPFOLIO-AGENDA-DELETE.md for the bot's half.
   */
  const removeAgendaEntry = async (sourceDate: string, title: string) => {
    if (!window.confirm(
      `Delete "${title}"?\n\nIt is re-pushed from Obsidian every time, so this also removes it there `
      + `on Wispersonalbot's next run.`,
    )) return;
    const snapshot = overrides;
    const optimistic: AgendaOverride = {
      id: `local:${sourceDate}::${title}`, date: sourceDate, title,
      movedToDate: null, startTime: null, endTime: null, deleted: true,
    };
    const without = (list: AgendaOverride[]) => list.filter((o) => !(o.date === sourceDate && o.title === title));
    setOverrides((prev) => [...without(prev), optimistic]);
    try {
      const res = await fetch(AGENDA_API, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ action: 'override-entry', date: sourceDate, title, deleted: true }),
      });
      const data = await res.json().catch(() => ({} as any));
      if (!res.ok) throw new Error(data?.error || `Could not delete (${res.status})`);
      setOverrides((prev) => [...without(prev), data.override as AgendaOverride]);
      flash('Deleted — it will be removed from Obsidian on the next run.');
    } catch (e: any) {
      setOverrides(snapshot);
      flash(e?.message || 'Could not delete that agenda entry');
    }
  };

  // ── drag handlers (pointer events — iPad safe) ──────────────────────────
  const onChipDown = (e: React.PointerEvent, it: LifeItem) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    // Capture keeps the events coming to this chip even if the finger leaves it.
    // Guarded: a synthetic event (or a browser that refuses the pointerId) would
    // otherwise throw out of the handler and kill the whole chip interaction.
    try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* drag still works without capture */ }
    dragRef.current = { id: it.id, fromDate: it.date, x: e.clientX, y: e.clientY, moved: false, pid: e.pointerId };
    // A hold (not a movement) is the touch route to the menu.
    const px = e.clientX;
    const py = e.clientY;
    armPress(() => showMenu(px, py, it), () => { dragRef.current = null; });
  };

  const onChipMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d || d.pid !== e.pointerId) return;
    if (!d.moved) {
      // 7px of travel is a DRAG, not a tap — otherwise every tap nudges the item.
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 7) return;
      d.moved = true;
      cancelPress();                       // it moved, so it was never a hold
      setDraggingId(d.id);
      justDragged.current = true;
    }
    // The dragged chip is pointer-events:none while dragging, so elementFromPoint
    // sees the day cell underneath rather than the chip itself.
    const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
    const cell = el?.closest('[data-date]') as HTMLElement | null;
    const next = cell?.dataset.date ?? null;
    overDateRef.current = next;
    setOverDate(next);
  };

  const endDrag = (e: React.PointerEvent) => {
    cancelPress();
    const d = dragRef.current;
    if (!d || d.pid !== e.pointerId) return;
    dragRef.current = null;
    const target = overDateRef.current;
    overDateRef.current = null;
    setOverDate(null);
    setDraggingId(null);
    if (d.moved) {
      window.setTimeout(() => { justDragged.current = false; }, 300);
      if (target && target !== d.fromDate) moveItem(d.id, target);
    }
  };

  // ── time-grid drag handlers ─────────────────────────────────────────────
  /**
   * ⚠️ The move/up listeners live on WINDOW, attached at pointerdown, NOT in JSX
   * on the block.
   *
   * Reason (a real bug, found by dragging across columns): the drag preview
   * re-parents the block into the column under the pointer, and React reconciles
   * per parent — so the block is UNMOUNTED from the old column and MOUNTED in the
   * new one. That releases `setPointerCapture`, and the pointerup then lands on the
   * destination COLUMN, which has no pointerup handler. The gesture died silently:
   * the block looked moved, nothing was saved, and nothing errored. Window
   * listeners are immune to that because they never depend on which node survives.
   */
  const evHandlersRef = useRef<{ move: (e: PointerEvent) => void; up: (e: PointerEvent) => void } | null>(null);

  /** Which day column, and which minute inside it, is the pointer over? */
  const hitTestGrid = (x: number, y: number, grabMin: number) => {
    const el = document.elementFromPoint(x, y) as HTMLElement | null;
    const col = el?.closest('[data-daycol]') as HTMLElement | null;
    if (!col) return null;
    const r = col.getBoundingClientRect();
    const minute = ((y - r.top) / HOUR_PX) * 60;
    return { date: String(col.dataset.daycol), startMin: snapMin(minute - grabMin) };
  };

  const detachEvDrag = () => {
    const h = evHandlersRef.current;
    if (!h) return;
    window.removeEventListener('pointermove', h.move);
    window.removeEventListener('pointerup', h.up);
    window.removeEventListener('pointercancel', h.up);
    evHandlersRef.current = null;
  };

  const onEvMove = (e: PointerEvent) => {
    const d = evDragRef.current;
    if (!d || d.pid !== e.pointerId) return;
    if (!d.moved) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return;
      d.moved = true;
      cancelPress();                       // it moved, so it was never a hold
      justDragged.current = true;
    }
    // Resize passes grabMin 0 on purpose: a move offsets by where the finger landed
    // inside the block, but a resize puts the END where the fingertip is.
    const hit = hitTestGrid(e.clientX, e.clientY, d.mode === 'resize' ? 0 : d.grabMin);
    if (!hit) return;
    if (d.mode === 'resize' || d.mode === 'resize-top') {
      // A resize pins ONE edge and lets the other follow the fingertip: the bottom
      // handle moves the end, the top handle moves the start. The day never changes.
      if (d.mode === 'resize-top') {
        const endMin = d.origEndMin ?? hit.startMin + SNAP_MIN;
        const startMin = Math.max(0, Math.min(endMin - SNAP_MIN, hit.startMin));
        const next = { key: d.key, date: d.origDate, startMin, endMin };
        dragEvRef.current = next;
        setDragEv(next);
        return;
      }
      const startMin = d.origStartMin ?? hit.startMin;
      // Never shorter than one snap step, never past midnight. The day stays put.
      const endMin = Math.max(startMin + SNAP_MIN, Math.min(DAY_MINUTES, hit.startMin));
      const next = { key: d.key, date: d.origDate, startMin, endMin };
      dragEvRef.current = next;
      setDragEv(next);
      return;
    }
    const startMin = Math.max(0, Math.min(DAY_MINUTES - d.durMin, hit.startMin));
    const next = { key: d.key, date: hit.date, startMin, endMin: startMin + d.durMin };
    dragEvRef.current = next; // read by onEvUp, which may run before React re-renders
    setDragEv(next);
  };

  const onEvUp = (e: PointerEvent) => {
    const d = evDragRef.current;
    if (!d || d.pid !== e.pointerId) return;
    evDragRef.current = null;
    detachEvDrag();
    const live = dragEvRef.current;
    dragEvRef.current = null;
    setDragEv(null);
    if (!d.moved) return; // a tap, not a drag — let the click handler do its thing
    window.setTimeout(() => { justDragged.current = false; }, 300);
    if (!live) return;

    // ── resize: one edge moved, so the day stays put and the times are committed ──
    if (d.mode === 'resize' || d.mode === 'resize-top') {
      let startMin = d.mode === 'resize-top' ? live.startMin : (d.origStartMin ?? live.startMin);
      let endMin = d.mode === 'resize-top' ? (d.origEndMin ?? live.endMin) : live.endMin;
      startMin = Math.max(0, Math.min(endMin - SNAP_MIN, startMin));
      endMin = Math.min(DAY_MINUTES, Math.max(startMin + SNAP_MIN, endMin));
      if (startMin === d.origStartMin && endMin === d.origEndMin) return; // grabbed an edge and let go
      const startTime = fromMin(startMin);
      const endTime = fromMin(endMin);
      if (d.source === 'item') {
        void moveItemTo(d.id, d.origDate, startTime, endTime);
      } else {
        // movedToDate stays null: resizing never changes which day the entry is on.
        void overrideAgendaEntry(d.sourceDate, d.title, null, startTime, endTime);
      }
      return;
    }

    const dayChanged = live.date !== d.origDate;
    const timeChanged = live.startMin !== d.origStartMin;
    if (!dayChanged && !timeChanged) return;

    const startTime = fromMin(live.startMin);
    const endTime = fromMin(live.startMin + d.durMin);
    if (d.source === 'item') {
      void moveItemTo(d.id, live.date, startTime, endTime);
    } else {
      // movedToDate is relative to the day the ENTRY lives on, not the day it was
      // being displayed on, because that day is the override's key.
      void overrideAgendaEntry(
        d.sourceDate, d.title,
        live.date === d.sourceDate ? null : live.date,
        startTime, endTime,
      );
    }
  };

  /** A drag interrupted by an unmount must not leave global listeners behind. */
  useEffect(() => () => detachEvDrag(), []);

  const onEvDown = (
    e: React.PointerEvent,
    payload: {
      source: 'item' | 'agenda'; id?: string; title: string;
      sourceDate: string; origDate: string;
      startTime?: string | null; endTime?: string | null;
    },
    mode: 'move' | 'resize' | 'resize-top' = 'move',
  ) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const startMin = toMin(payload.startTime);
    const endMin = toMin(payload.endTime);
    // Midnight-aware: 23:00 → 01:00 is TWO hours. See spanMin.
    const durMin = startMin === null ? 60 : spanMin(startMin, endMin);
    evDragRef.current = {
      key: payload.id || `ag:${payload.sourceDate}::${payload.title}`,
      source: payload.source,
      id: payload.id || '',
      title: payload.title,
      sourceDate: payload.sourceDate,
      origDate: payload.origDate,
      origStartMin: startMin,
      durMin,
      mode,
      origEndMin: endMin,
      // Where inside the block the finger landed, so it doesn't jump on the first move.
      grabMin: startMin === null ? 0 : ((e.clientY - rect.top) / HOUR_PX) * 60,
      x: e.clientX, y: e.clientY, moved: false, pid: e.pointerId,
    };
    /*
     * A hold opens the menu for BOTH layers: his own items (Edit + Delete) and the bot's agenda
     * entries (Delete only, recorded as an override for the bot to reconcile).
     */
    const px = e.clientX;
    const py = e.clientY;
    if (payload.source === 'item') {
      const it = items.find((i) => i.id === payload.id);
      if (it) armPress(() => showMenu(px, py, it), () => { evDragRef.current = null; });
    } else {
      const { sourceDate, title } = payload;
      armPress(() => showAgendaMenu(px, py, sourceDate, title), () => { evDragRef.current = null; });
    }
    // These listeners exist because the block's up-handler is on the window, so the release
    // that ends a hold never passes through endDrag.
    window.addEventListener('pointerup', cancelPress, { once: true });
    window.addEventListener('pointercancel', cancelPress, { once: true });
    detachEvDrag();
    evHandlersRef.current = { move: onEvMove, up: onEvUp };
    window.addEventListener('pointermove', onEvMove);
    window.addEventListener('pointerup', onEvUp);
    window.addEventListener('pointercancel', onEvUp);
  };

  const changePeriod = (delta: number) => {
    if (viewMode === 'month') {
      setCursor((c) => new Date(c.getFullYear(), c.getMonth() + delta, 1));
      return;
    }
    // Week and Day both step the SELECTED DAY; cursor is dragged along so switching
    // back to Month lands on the month being looked at, not where cursor was left.
    const next = parseLocalDate(selectedDate);
    next.setDate(next.getDate() + (viewMode === 'week' ? 7 * delta : delta));
    setSelectedDate(toLocalISODate(next));
    setCursor(next);
  };

  const goToday = () => {
    const now = new Date();
    setCursor(now);
    setSelectedDate(todayLocalISO());
  };

  const headerLabel = viewMode === 'month'
    ? cursor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
    : viewMode === 'week'
      ? `${parseLocalDate(weekDates[0]).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – ${parseLocalDate(weekDates[6]).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`
      : parseLocalDate(selectedDate).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });

  /**
   * A day's chips in CHRONOLOGICAL order, with Daniel's own items and the imported
   * agenda MIXED. Keeping the two layers in separate blocks made a day read
   * "2:00 PM Dentist appt" above "9:30 AM Trading" — a calendar that lists the
   * afternoon before the morning reads as broken. All-day items sort first.
   */
  const dayChips = (date: string) => {
    const chips = [
      ...(byDate[date] || []).map((it) => ({ source: 'item' as const, it, key: it.id, time: it.startTime || '', title: it.title })),
      ...(agenda[date] || []).map((a, i) => ({ source: 'agenda' as const, a, key: `ag-${date}-${i}`, time: a.startTime || '', title: a.title })),
    ];
    return chips.sort((x, y) => (x.time === y.time ? x.title.localeCompare(y.title) : x.time < y.time ? -1 : 1));
  };

  /**
   * The period toolbar — Prev / Today / Next, the Month-Week-Day zoom, the period
   * label and the + Event button. Defined once and rendered by all THREE views, so
   * switching zoom can never make the nav (or the way back) disappear.
   */
  const toolbar = () => (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <button
        onClick={() => changePeriod(-1)}
        className="flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm text-white/80 transition-colors hover:bg-white/10 hover:text-white"
        aria-label="Previous"
      >
        <ChevronLeft className="h-4 w-4" />
        <span className="hidden sm:inline">Prev</span>
      </button>
      <button
        onClick={goToday}
        className="rounded-lg border border-cyan-400/30 bg-cyan-400/10 px-3 py-2 text-sm font-medium text-cyan-200 transition-colors hover:bg-cyan-400/20"
      >
        Today
      </button>
      <button
        onClick={() => changePeriod(1)}
        className="flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm text-white/80 transition-colors hover:bg-white/10 hover:text-white"
        aria-label="Next"
      >
        <span className="hidden sm:inline">Next</span>
        <ChevronRight className="h-4 w-4" />
      </button>

      {/* Zoom level. Full class strings per state — Tailwind fragments get purged. */}
      <div className="flex overflow-hidden rounded-lg border border-white/15">
        {(['month', 'week', 'day'] as const).map((m) => (
          <button
            key={m}
            onClick={() => setViewMode(m)}
            className={`px-3 py-2 text-xs font-medium capitalize transition-colors ${
              viewMode === m ? 'bg-white/15 text-white' : 'text-white/55 hover:bg-white/5 hover:text-white'
            }`}
          >
            {m}
          </button>
        ))}
      </div>

      <div className="mx-auto text-center text-lg font-bold text-transparent bg-clip-text bg-gradient-to-r from-cyan-300 to-purple-300">
        {headerLabel}
      </div>

      <button
        onClick={() => openCreate('event')}
        className="ml-auto flex items-center gap-1.5 rounded-lg border border-emerald-400/40 bg-emerald-400/10 px-3 py-2 text-sm font-medium text-emerald-200 transition-colors hover:bg-emerald-400/20"
      >
        <Plus className="h-4 w-4" /> Event
      </button>
    </div>
  );

  /**
   * One draggable chip, shared by the MONTH grid and the WEEK columns so both get
   * identical drag behaviour from ONE implementation.
   */
  const dragChip = (it: LifeItem, cls = '') => {
    const isTodo = it.kind === 'todo';
    return (
      <div
        key={it.id}
        onPointerDown={(e) => onChipDown(e, it)}
        onPointerMove={onChipMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onClick={(e) => { e.stopPropagation(); if (justDragged.current) return; openDetail(it); }}
        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); showMenu(e.clientX, e.clientY, it); }}
        title={`${it.title} — tap for details, hold or right-click for options, drag to another day`}
        className={`flex touch-none select-none items-center gap-1 overflow-hidden rounded border px-1 py-0.5 text-[10px] leading-tight ${
          catOf(it.category, it.color).chip
        } ${draggingId === it.id ? 'pointer-events-none opacity-40' : 'cursor-grab'} ${
          isTodo && it.done ? 'opacity-50 line-through' : ''
        } ${cls}`}
      >
        {isTodo
          ? <span className="shrink-0">{it.done ? '☑' : '☐'}</span>
          : (it.startTime ? <span className="shrink-0 opacity-75">{fmt12(it.startTime)}</span> : null)}
        <span className="truncate">{it.title}</span>
      </div>
    );
  };

  /**
   * An entry Whispersonalbot pushed for a day — READ-ONLY here. `daily_agenda` is
   * the bot's table and its POST replaces a whole date, so an edit made in this UI
   * would be reverted by the next Obsidian sync (and could race it).
   *
   * It still takes its CATEGORY colour, so a day of imported entries is not a wall
   * of identical grey chips; the DASHED border is what marks it as imported.
   */
  const importedChip = (a: AgendaEntry, key: string, cls = '') => (
    <div
      key={key}
      title={`${a.title} — from your Obsidian agenda (read-only; edit it in your calendar files)`}
      className={`overflow-hidden truncate rounded border border-dashed px-1 py-0.5 text-[10px] leading-tight ${catOf(a.category).chip} ${cls}`}
    >
      {a.startTime && <span className="mr-1 opacity-75">{fmt12(a.startTime)}</span>}
      {a.title}
    </div>
  );

  /**
   * The full day detail — events, todos, imported agenda. Used by the MONTH view's
   * side panel (narrow) and, full width, by the DAY view. It takes a date instead
   * of reading `selectedDate`, so the DAY view and the panel can never disagree.
   */
  const renderDayDetail = (date: string) => {
    const list = byDate[date] || [];
    const events = list.filter((i) => i.kind === 'event');
    /*
     * ⚠️ TODOS ARE **NOT** SCOPED TO THE SELECTED DAY.
     *
     * They used to be (`list.filter(kind === 'todo')`), and at every midnight his
     * whole list vanished: 21 todos all dated Dec 18, the calendar rolled to Dec 19,
     * the panel showed "No todos for this day" and it read as data loss.
     *
     * Daniel, Dec 19: "Global lists — all open todos always visible under the
     * calendar, no matter which day you're on. Day = due day, never a filter."
     *
     * So every todo is listed here whatever its day; a row whose day is not the
     * selected one carries its own day chip, and anything due before today is marked
     * overdue. Ordering inside a list is the manual `sortOrder`; the day is only the
     * tiebreak for rows he has never reordered.
     */
    const todos = allTodos;
    const imported = agenda[date] || [];
    const doneCount = todos.filter((t) => t.done).length;

    /**
     * Todos grouped by horizon, in Daniel's order — Immediate, Mid-term, Regular.
     * Empty groups are dropped so a quiet day never renders three blank headers, and
     * when only ONE group has rows its label is hidden too: a lone "Immediate" above
     * a lone todo is just noise.
     */
    const todoGroups = BUCKET_OPTS
      .map((g) => ({ ...g, rows: todos.filter((t) => bucketKey(t.bucket) === g.key) }))
      .filter((g) => g.rows.length > 0);
    const showGroupLabels = todoGroups.length > 1;

    return (
      <>
        {/* Events */}
        <div className="mb-5">
          <div className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-white/45">
            <CalendarDays className="h-3.5 w-3.5" /> Events
          </div>
          {events.length === 0 ? (
            <div className="rounded-lg border border-dashed border-white/10 px-3 py-3 text-center text-xs text-white/30">
              Nothing scheduled
            </div>
          ) : (
            <div className="space-y-1.5">
              {events.map((it) => (
                <div key={it.id} className={`group flex items-start gap-2 rounded-lg border px-3 py-2 ${catOf(it.category, it.color).chip}`}>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold">{it.title}</div>
                    <div className="mt-0.5 flex items-center gap-1 text-[11px] opacity-80">
                      <Clock className="h-3 w-3" />
                      {it.startTime
                        ? `${fmt12(it.startTime)}${it.endTime
                          ? ` – ${fmt12(it.endTime)}${crossesMidnight(it.startTime, it.endTime) ? ' (next day)' : ''}`
                          : ''}`
                        : 'All day'}
                    </div>
                    {it.notes && <div className="mt-1 whitespace-pre-wrap text-[11px] opacity-70">{it.notes}</div>}
                  </div>
                  {/* ⚠️ Always visible. These used to be group-hover only, which on an iPad —
                      where hover never fires — left the only Edit/Delete affordance dimmed. */}
                  <div className="flex shrink-0 gap-0.5 text-white/70">
                    <button onClick={() => openEdit(it)} aria-label="Edit" className="rounded p-1 hover:bg-black/20">
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button onClick={() => removeItem(it)} aria-label="Delete" className="rounded p-1 hover:bg-black/20" disabled={!!busyIds[it.id]}>
                      {busyIds[it.id] ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Todos */}
        <div className="mb-5">
          <div className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-white/45">
            <ListTodo className="h-3.5 w-3.5" /> Todos
            {todos.length > 0 && (
              <span className="font-normal normal-case tracking-normal text-white/35">
                {doneCount}/{todos.length} done
              </span>
            )}
          </div>
          {todos.length === 0 ? (
            <div className="rounded-lg border border-dashed border-white/10 px-3 py-3 text-center text-xs text-white/30">
              No todos yet — add one with the Todo button above
            </div>
          ) : (
            <div className="space-y-3">
              {todoGroups.map((g) => (
                <div key={g.key || 'none'}>
                  {showGroupLabels && (
                    <div className="mb-1 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-white/35">
                      {g.label}
                      <span className="font-normal normal-case tracking-normal text-white/25">{g.rows.length}</span>
                    </div>
                  )}
                  <div className="space-y-1">
              {g.rows.map((it) => (
                <div
                  key={it.id}
                  /*
                   * ⚠️ TAP-TO-OPEN LIVES ON THE ROW, NOT ON AN INNER BUTTON.
                   *
                   * The row captures the pointer on pointerdown (that is what makes a
                   * drag survive the finger leaving the row). Pointer capture RETARGETS
                   * the follow-up click to the capturing element — so the old inner
                   * <button onClick={openEdit}> never received it: tapping a todo did
                   * absolutely nothing. Verified in a browser (click landed on the row,
                   * not the button).
                   *
                   * The fix is two-part: the row itself opens the details, and the small
                   * icon buttons skip the capture entirely (`data-todo-act` below) so
                   * their own click fires normally — the tick and delete were dead for
                   * the same reason.
                   */
                  onPointerDown={(e) => {
                    if ((e.target as HTMLElement).closest('[data-todo-act]')) return;
                    onChipDown(e, it);
                  }}
                  onPointerMove={onChipMove}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                  onClick={() => { if (justDragged.current) return; openDetail(it); }}
                  title={`${it.title} — tap for details, hold for options, drag to another day`}
                  className={`group flex touch-none select-none items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-2.5 py-2 ${
                    draggingId === it.id ? 'pointer-events-none opacity-40' : 'cursor-pointer'
                  }`}
                >
                  <button
                    data-todo-act="toggle"
                    onClick={(e) => { e.stopPropagation(); toggleTodo(it); }}
                    aria-label={it.done ? 'Mark not done' : 'Mark done'}
                    className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                      it.done ? 'border-emerald-400 bg-emerald-400 text-[#020408]' : 'border-white/30 hover:border-white/60'
                    }`}
                  >
                    {it.done && <Check className="h-3 w-3" strokeWidth={3} />}
                  </button>
                  <div className={`min-w-0 flex-1 truncate text-left text-sm ${it.done ? 'text-white/40 line-through' : 'text-white/90'}`}>
                    {it.title}
                  </div>
                  {/* The list now spans every day, so a row that is NOT due today has to
                      say which day it is. Past-due is called out, because on a global
                      board "yesterday's task" is the thing he needs to see first. */}
                  {it.date !== today && (
                    <span
                      className={`shrink-0 rounded border px-1 py-0.5 text-[10px] font-medium ${
                        it.date < today
                          ? 'border-amber-400/40 bg-amber-400/10 text-amber-200'
                          : 'border-white/15 bg-white/5 text-white/40'
                      }`}
                      title={it.date < today ? `Was due ${longDay(it.date)}` : `Due ${longDay(it.date)}`}
                    >
                      {it.date < today ? `due ${shortDay(it.date)}` : shortDay(it.date)}
                    </span>
                  )}
                  <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${catOf(it.category, it.color).dot}`} />
                  <button
                    data-todo-act="delete"
                    onClick={(e) => { e.stopPropagation(); removeItem(it); }}
                    aria-label="Delete"
                    className="shrink-0 rounded p-1 text-white/50 transition-colors hover:bg-white/10 hover:text-white"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Imported agenda layer */}
        {imported.length > 0 && (
          <div>
            <div className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-white/45">
              <Inbox className="h-3.5 w-3.5" /> From your agenda
            </div>
            <div className="space-y-1">
              {imported.map((a, i) => (
                <div key={`ag-${i}`} className="flex items-start gap-2 rounded-lg border border-dashed border-white/15 bg-white/[0.03] px-2.5 py-2">
                  {/* The pushed titles already carry their emoji ("🚗 Spark deliveries")
                      AND ship a separate `icon`, so rendering both doubles it up. Only
                      show the icon when the title doesn't already start with it. */}
                  {a.icon && !a.title.includes(a.icon) && <span className="text-base leading-none">{a.icon}</span>}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm text-white/75">{a.title}</div>
                    <div className="text-[11px] text-white/35">
                      {a.startTime ? `${fmt12(a.startTime)}${a.endTime ? ` – ${fmt12(a.endTime)}` : ''}` : 'All day'}
                    </div>
                  </div>
                  {/* Always visible — a hover-gated button is unreachable on an iPad. */}
                  <button
                    onClick={() => openAgendaEdit(a.sourceDate, a.title)}
                    aria-label={`Edit ${a.title}`}
                    title="Edit the day and times — saved as an override the bot honours"
                    className="shrink-0 rounded p-1 text-white/45 transition-colors hover:bg-white/10 hover:text-white"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    onClick={() => removeAgendaEntry(date, a.title)}
                    aria-label={`Delete ${a.title}`}
                    title="Delete — this also removes it from Obsidian on the bot's next run"
                    className="shrink-0 rounded p-1 text-white/45 transition-colors hover:bg-white/10 hover:text-white"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
            <div className="mt-2 text-[11px] text-white/30">
              Pushed from Obsidian. Hold or right-click one to delete it — that also takes it out
              of Obsidian on Wispersonalbot's next run. Change the times in your calendar files.
            </div>
          </div>
        )}
      </>
    );
  };

  /**
   * The TIME GRID — Week (7 columns) and Day (1 column).
   *
   * Google Calendar's shape: a 24-hour axis down the left, events absolutely
   * positioned by their clock time, tall enough that a day's blocks have room to
   * breathe instead of being squashed into chips. Anything without a clock time
   * (todos, all-day events, untimed agenda entries) sits in the ALL-DAY STRIP above
   * the grid, so a zoom change never hides something.
   *
   * Drag: vertical changes the TIME (15-min snap), horizontal changes the DAY —
   * both in one gesture, because that is what "move this to 1pm" means. Timed
   * agenda entries drag the same way; that is what writes an override.
   *
   * What is NOT draggable, and why: an untimed item in the strip (the strip is not
   * part of the hour grid — the month view is where those move by day), and
   * painting an all-day item into an hour slot (edit it instead; silently inventing
   * a time from a horizontal drag would read as a bug).
   */
  const renderTimeGrid = (dates: string[]) => {
    const hours = Array.from({ length: 24 }, (_, h) => h);

    /** Every TIMED row across the shown days, from both layers. */
    const baseTimed = dates.flatMap((date) => [
      ...(byDate[date] || []).flatMap((it) => {
        const s = toMin(it.startTime);
        if (s === null) return [];
        const span = spanMin(s, toMin(it.endTime));
        /*
         * An entry that runs past midnight is drawn TWICE: clipped at the end of the day it starts
         * on, then again as a `continuation` from 00:00 on the day it actually finishes.
         *
         * ⚠️ The continuation is NOT draggable. Dragging it would rewrite the whole entry from the
         * tail alone — the head's date and time would be silently lost.
         */
        const head = {
          key: it.id, source: 'item' as const, id: it.id, title: it.title,
          sourceDate: date, origDate: date, category: it.category ?? null,
          // Grid blocks honour a picked colour too, not just the panel rows.
          color: it.color ?? null,
          notes: it.notes ?? null,
          startMin: s, endMin: Math.min(DAY_MINUTES, s + span), continuation: false,
          // Where it really ends, when that is past midnight. ⚠️ `endMin` is CLAMPED to the day, so
          // labelling the block from it printed "11:45 PM" for an entry that ends at 1:00 AM.
          spillTo: s + span <= DAY_MINUTES ? null : s + span - DAY_MINUTES,
        };
        return s + span <= DAY_MINUTES ? [head] : [
          head,
          {
            ...head, origDate: shiftDay(date, 1), startMin: 0, endMin: s + span - DAY_MINUTES,
            continuation: true, spillTo: null,
          },
        ];
      }),
      ...(agenda[date] || []).flatMap((a) => {
        const s = toMin(a.startTime);
        if (s === null) return [];
        const span = spanMin(s, toMin(a.endTime));
        const head = {
          key: `ag:${a.sourceDate}::${a.title}`, source: 'agenda' as const, id: '', title: a.title,
          sourceDate: a.sourceDate, origDate: date, category: a.category ?? null,
          color: null, // an imported agenda entry carries no colour of its own
          notes: null,
          startMin: s, endMin: Math.min(DAY_MINUTES, s + span), continuation: false,
          spillTo: s + span <= DAY_MINUTES ? null : s + span - DAY_MINUTES,
        };
        return s + span <= DAY_MINUTES ? [head] : [
          head,
          {
            ...head, origDate: shiftDay(date, 1), startMin: 0, endMin: s + span - DAY_MINUTES,
            continuation: true, spillTo: null,
          },
        ];
      }),
    ]);

    /**
     * The all-day strip carries UNTIMED EVENTS only. Todos are deliberately excluded:
     * they already have tickable rows in the day panel beside the grid, and a second
     * copy running across the top of the calendar was just clutter. Daniel: "on top of
     * the calendar, on the actual calendar, I have to-dos as well and it's messing up
     * the actual calendar." When nothing untimed is in the window, the strip is
     * dropped entirely so the hour grid gets its vertical space back.
     */
    const untimedEventRows = (date: string) => (byDate[date] || []).filter((i) => !i.startTime && i.kind !== 'todo');
    const untimedAgendaRows = (date: string) => (agenda[date] || []).filter((a) => !a.startTime);
    const showAllDayStrip = dates.some((d) => untimedEventRows(d).length > 0 || untimedAgendaRows(d).length > 0);

    /**
     * A day's rows WITH the drag preview applied: the dragged block is removed from
     * where it was and re-drawn at the pointer's position, so the drag follows the
     * finger instead of jumping only on drop.
     */
    const rowsFor = (date: string) => {
      const rows = baseTimed.filter((r) => r.origDate === date && r.key !== dragEv?.key);
      if (dragEv && dragEv.date === date) {
        const origin = baseTimed.find((r) => r.key === dragEv.key);
        if (origin) rows.push({ ...origin, startMin: dragEv.startMin, endMin: dragEv.endMin });
      }
      return rows;
    };

    const gutter = 'w-12 shrink-0 sm:w-14';

    return (
      <div className="overflow-hidden rounded-lg border border-white/10">
        {/* Day headers — Week only; in Day view the toolbar already names the day. */}
        {dates.length > 1 && (
          <div className="flex border-b border-white/10 bg-white/[0.02]">
            <div className={gutter} />
            {dates.map((date) => {
              const d = parseLocalDate(date);
              const isToday = date === today;
              return (
                <button
                  key={date}
                  onClick={() => setSelectedDate(date)}
                  className={`flex-1 border-l border-white/10 px-1 py-2 text-center transition-colors ${
                    isToday ? 'bg-cyan-400/10' : 'hover:bg-white/5'
                  }`}
                >
                  <div className="text-[10px] font-bold uppercase tracking-wider text-white/45">
                    {d.toLocaleDateString(undefined, { weekday: 'short' })}
                  </div>
                  <div className={`text-sm font-bold ${isToday ? 'text-cyan-300' : 'text-white/80'}`}>
                    {d.getDate()}
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* ALL-DAY STRIP — untimed EVENTS only, and only when there are some. */}
        {showAllDayStrip && (
        <div className="flex border-b border-white/10 bg-white/[0.02]">
          <div className={`${gutter} px-1 py-1.5 text-right text-[9px] font-bold uppercase tracking-wider text-white/35 sm:text-[10px]`}>
            all-day
          </div>
          {dates.map((date) => {
            // Untimed EVENTS only — never timed rows (they'd render twice, once here
            // and once in the grid) and never todos (those are the day panel's job).
            const untimed = untimedEventRows(date);
            const untimedAgenda = untimedAgendaRows(date);
            return (
              <div
                key={date}
                data-date={date}
                onClick={() => setSelectedDate(date)}
                className="min-h-[38px] flex-1 cursor-pointer space-y-0.5 border-l border-white/10 p-1"
              >
                {untimed.map((it) => dragChip(it, 'w-full'))}
                {untimedAgenda.map((a, i) => importedChip(a, `gs-${date}-${i}`, 'w-full'))}
                <button
                  onClick={(e) => { e.stopPropagation(); openCreateOn(date, 'todo'); }}
                  aria-label={`Add todo to ${date}`}
                  className="w-full rounded border border-white/10 py-0.5 text-[10px] text-white/30 transition-colors hover:bg-white/10 hover:text-white/70"
                >
                  +
                </button>
              </div>
            );
          })}
        </div>
        )}

        {/* HOUR GRID — the long part. Scrolls internally; opens at 07:00. */}
        <div ref={gridScrollRef} className={dates.length > 1 ? 'max-h-[62vh] overflow-y-auto' : 'max-h-[70vh] overflow-y-auto'}>
          <div className="flex" style={{ height: GRID_BODY_H }}>
            {/* Time axis */}
            <div className={`relative ${gutter}`}>
              {hours.map((h) => (
                <div key={h} style={{ height: HOUR_PX }} className="relative">
                  <span className="absolute right-1 top-0 -translate-y-1/2 text-[10px] text-white/35">
                    {h === 0 ? '' : `${h % 12 || 12}${h < 12 ? 'am' : 'pm'}`}
                  </span>
                </div>
              ))}
            </div>

            {dates.map((date) => {
              const rows = rowsFor(date);
              const pack = packColumns(rows.map((r) => ({ key: r.key, startMin: r.startMin, endMin: r.endMin })));
              const isToday = date === today;
              return (
                <div
                  key={date}
                  data-daycol={date}
                  data-date={date}
                  onClick={() => {
                    if (justDragged.current) return;
                    // A tap on the grid SELECTS the day, so the panel beside it follows.
                    // It deliberately does NOT open the editor: "tap to look at a day" and
                    // "tap to create" cannot be the same gesture, and a modal every time he
                    // taps around the week is the worse of the two. Create from the panel's
                    // Todo/Event buttons, the toolbar's + Event, or the all-day strip's +.
                    setSelectedDate(date);
                  }}
                  className="relative flex-1 border-l border-white/10"
                >
                  {hours.map((h) => (
                    <div key={h} style={{ height: HOUR_PX }} className="border-t border-white/5" />
                  ))}

                  {/* Now-line, today only (the 30s tick keeps it honest). */}
                  {isToday && (
                    <div className="pointer-events-none absolute left-0 right-0 z-20" style={{ top: (nowMin / 60) * HOUR_PX }}>
                      <div className="h-px bg-rose-500/80" />
                      <div className="absolute -left-[3px] -top-[3px] h-1.5 w-1.5 rounded-full bg-rose-500" />
                    </div>
                  )}

                  {rows.map((r) => {
                    const pos = pack.get(r.key) ?? { col: 0, cols: 1 };
                    const widthPct = 100 / pos.cols;
                    const isDragging = dragEv?.key === r.key;
                    const blockH = ((r.endMin - r.startMin) / 60) * HOUR_PX;
                    return (
                      <div
                        key={r.key}
                        onPointerDown={r.continuation ? undefined : (e) => onEvDown(e, {
                          source: r.source, id: r.id || undefined, title: r.title,
                          sourceDate: r.sourceDate, origDate: r.origDate,
                          startTime: fromMin(r.startMin), endTime: fromMin(r.endMin),
                        })}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (justDragged.current) return;
                          if (r.source === 'item') {
                            const it = items.find((i) => i.id === r.id);
                            if (it) openEdit(it);
                          } else {
                            /* A bot-owned entry opens the same editor, in override mode. The grid
                               block knows its own day and times, so a continuation opens on the head. */
                            openAgendaEdit(r.sourceDate, r.title);
                          }
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          if (r.source === 'item') {
                            const it = items.find((i) => i.id === r.id);
                            if (it) showMenu(e.clientX, e.clientY, it);
                          } else {
                            showAgendaMenu(e.clientX, e.clientY, r.sourceDate, r.title);
                          }
                        }}
                        title={r.continuation
                          ? `${r.title} — continued from the day before (this entry runs past midnight); tap to edit`
                          : r.source === 'agenda'
                            ? `${r.title} — from your Obsidian agenda; drag to change the time or day`
                            : `${r.title} — tap to edit, hold or right-click for options, drag to change the time`}
                        className={`absolute z-10 select-none overflow-hidden border px-1 py-0.5 text-[10px] leading-tight ${
                          r.continuation ? '' : 'cursor-grab touch-none'
                        } ${
                          catOf(r.category, r.color).chip
                        } ${r.source === 'agenda' ? 'border-dashed' : ''} ${
                          // A dashed TOP edge is the cue that this is the back half of one entry.
                          r.continuation ? 'border-t-2 border-t-white/45' : ''
                        } ${
                          isDragging ? 'pointer-events-none z-30 opacity-90 shadow-lg ring-2 ring-cyan-300/60' : ''
                        }`}
                        style={{
                          top: (r.startMin / 60) * HOUR_PX,
                          height: Math.max(16, blockH),
                          left: `calc(${pos.col * widthPct}% + 2px)`,
                          width: `calc(${widthPct}% - 4px)`,
                        }}
                      >
                        <div className="flex items-baseline gap-1 overflow-hidden">
                          <span className="shrink-0 font-semibold opacity-80">
                            {r.continuation ? '↳' : fmt12(fromMin(r.startMin))}
                          </span>
                          <span className="truncate">{r.title}</span>
                        </div>
                        {blockH >= 44 && (
                          <div className="truncate opacity-60">
                            {r.notes
                              ? r.notes
                              // An entry that runs past midnight: show where it really ends
                              // (the arrow says "tomorrow"), never the day-clamped 11:45 PM.
                              : r.spillTo !== null
                                ? `→ ${fmt12(fromMin(r.spillTo))}`
                                : fmt12(fromMin(r.endMin))}
                          </div>
                        )}
                        {!r.continuation && (<>
                        {/* TOP HANDLE — drag the top edge to change the START time. */}
                        <div
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            onEvDown(e, {
                              source: r.source, id: r.id || undefined, title: r.title,
                              sourceDate: r.sourceDate, origDate: r.origDate,
                              startTime: fromMin(r.startMin), endTime: fromMin(r.endMin),
                            }, 'resize-top');
                          }}
                          title="Drag to change the start time"
                          className="group absolute inset-x-0 top-0 z-20 flex h-2 cursor-ns-resize touch-none items-start justify-center"
                        >
                          <span className="mt-px h-[3px] w-7 rounded-full bg-white/30 transition-colors group-hover:bg-white/80" />
                        </div>
                        {/* RESIZE HANDLE — drag the bottom edge to change the end time.
                            The stopPropagation is load-bearing: without it the block's own
                            onPointerDown fires as well and starts a MOVE, so the block
                            would slide instead of grow. */}
                        <div
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            onEvDown(e, {
                              source: r.source, id: r.id || undefined, title: r.title,
                              sourceDate: r.sourceDate, origDate: r.origDate,
                              startTime: fromMin(r.startMin), endTime: fromMin(r.endMin),
                            }, 'resize');
                          }}
                          title="Drag to change the end time"
                          className="group absolute inset-x-0 bottom-0 z-20 flex h-2 cursor-ns-resize touch-none items-end justify-center"
                        >
                          <span className="mb-px h-[3px] w-7 rounded-full bg-white/30 transition-colors group-hover:bg-white/80" />
                        </div>
                        </>)}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {notice && (
        <div className="flex items-start justify-between gap-3 rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">
          <span>{notice}</span>
          <button onClick={() => setNotice(null)} aria-label="Dismiss" className="text-amber-200/70 hover:text-amber-100">✕</button>
        </div>
      )}

      {/* The calendar uses the full width it is given. `view === 'calendar'` lets its
          container run wider than the rest of the app (see Dashboard) so the day
          panel fits in the dark space beside the grid instead of squeezing it. */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px] gap-4 items-start">
        {/* ── Month grid ─────────────────────────────────────────────────── */}
        <NeonCard className="p-4 sm:p-5" glow="cyan">
          {toolbar()}

          {loading ? (
            <div className="flex items-center justify-center py-24 text-white/40">
              <Loader2 className="mr-2 h-5 w-5 animate-spin" /> Loading calendar…
            </div>
          ) : error ? (
            <div className="flex flex-col items-center gap-3 py-24 text-center">
              <AlertCircle className="h-6 w-6 text-rose-300" />
              <div className="text-sm text-rose-200">{error}</div>
              <button onClick={load} className="rounded-lg border border-white/20 bg-white/5 px-3 py-1.5 text-sm text-white/80 hover:bg-white/10">
                Try again
              </button>
            </div>
          ) : viewMode === 'week' ? (
            renderTimeGrid(weekDates)
          ) : viewMode === 'day' ? (
            renderTimeGrid([selectedDate])
          ) : (
            <>
              {/* Weekday header */}
              <div className="mb-1 grid grid-cols-7 gap-1 sm:gap-1.5">
                {WEEKDAYS.map((d) => (
                  <div key={d} className="py-1 text-center text-[11px] font-bold uppercase tracking-wider text-white/45">
                    {d}
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
                {days.map((d) => {
                  const agendaCount = (agenda[d.date] || []).length;
                  const chips = dayChips(d.date);
                  const isOpen = !!expanded[d.date];
                  const shown = isOpen ? chips : chips.slice(0, CHIPS_PER_DAY);
                  const hidden = Math.max(0, chips.length - shown.length);
                  const isToday = d.date === today;
                  const isSelected = d.date === selectedDate;
                  const isOver = draggingId !== null && overDate === d.date;

                  return (
                    <div
                      key={d.date}
                      data-date={d.date}
                      onClick={() => setSelectedDate(d.date)}
                      className={`min-h-[86px] sm:min-h-[112px] cursor-pointer rounded-lg border p-1.5 transition-colors sm:p-2 ${
                        d.inMonth ? 'bg-white/[0.03]' : 'bg-transparent'
                      } ${
                        isSelected ? 'border-cyan-400/70 ring-1 ring-cyan-400/40' : 'border-white/10 hover:border-white/25'
                      } ${isOver ? 'border-emerald-400/80 bg-emerald-400/10 ring-2 ring-emerald-400/50' : ''}`}
                    >
                      <div className="mb-1 flex items-center justify-between">
                        <span
                          className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold sm:h-6 sm:w-6 sm:text-xs ${
                            isToday
                              ? 'bg-cyan-400 text-[#020408]'
                              : d.inMonth ? 'text-white/80' : 'text-white/25'
                          }`}
                        >
                          {d.day}
                        </span>
                        {/* Imported agenda marks the day with a dot so it is visible
                            even when the chips are collapsed on a phone. */}
                        {agendaCount > 0 && (
                          <span className="h-1.5 w-1.5 rounded-full bg-white/40" title={`${agendaCount} from your agenda`} />
                        )}
                      </div>

                      <div className="space-y-0.5">
                        {shown.map((c) => (c.source === 'item' ? dragChip(c.it) : importedChip(c.a, c.key)))}

                        {hidden > 0 && (
                          <button
                            onClick={(e) => { e.stopPropagation(); setExpanded((p) => ({ ...p, [d.date]: !isOpen })); }}
                            className="w-full rounded px-1 text-left text-[10px] font-medium text-cyan-300/80 hover:text-cyan-200"
                          >
                            {isOpen ? 'show less' : `+${hidden} more`}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-white/40">
                <span className="flex items-center gap-1"><Pencil className="h-3 w-3" /> Drag any chip onto another day to move it</span>
                <span className="flex items-center gap-1"><span className="h-2 w-3 rounded border border-dashed border-white/40" /> Dashed = from your Obsidian agenda (read-only)</span>
              </div>
            </>
          )}
        </NeonCard>

        {/* ── Day panel — shown in EVERY view (Daniel: "when I'm in monthly I can see
            the to-do list on the right, can you do that for weekly and daily?"). It is
            what makes todos TICKABLE in week/day — the grid's all-day strip only holds
            chips. In Day view it lists the same day as the grid, which is deliberate:
            the grid is the timeline, this is the readable list with notes. ────────── */}
        <NeonCard className="p-4 sm:p-5" glow="purple">
          <div className="mb-4 flex items-center justify-between gap-2">
            <div>
              <div className="text-base font-bold text-white">{longDay(selectedDate)}</div>
              {selectedDate === today && <div className="text-[11px] font-medium uppercase tracking-wider text-cyan-300">Today</div>}
            </div>
            <div className="flex gap-1.5">
              <button
                onClick={() => openCreate('todo')}
                className="flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-white/80 hover:bg-white/10"
              >
                <ListTodo className="h-3.5 w-3.5" /> Todo
              </button>
              <button
                onClick={() => openCreate('event')}
                className="flex items-center gap-1 rounded-lg border border-emerald-400/40 bg-emerald-400/10 px-2.5 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-400/20"
              >
                <Plus className="h-3.5 w-3.5" /> Event
              </button>
            </div>
          </div>

          {renderDayDetail(selectedDate)}

        </NeonCard>
      </div>

      {/* ── Item menu: right-click, or a hold on a touch screen ───────────── */}
      {menu && (() => {
        // Pulled out of `menu` so the handlers below cannot see it as possibly-null.
        const m = menu;
        // ⚠️ Flip back inside the viewport. A menu opened near the bottom-right corner of an iPad
        // would otherwise hang half off the screen with Delete unreachable.
        const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
        const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
        return (
          <div
            className="fixed inset-0 z-[80]"
            onPointerDown={() => setMenu(null)}
            onContextMenu={(e) => { e.preventDefault(); setMenu(null); }}
          >
            <div
              className="absolute min-w-[184px] overflow-hidden rounded-xl border border-white/15 bg-[#0a0f18] py-1 shadow-2xl"
              style={{
                left: Math.max(8, Math.min(menu.x, vw - 200)),
                top: Math.max(8, Math.min(menu.y, vh - 132)),
              }}
              // Taps inside the menu must not reach the backdrop that closes it.
              onPointerDown={(e) => e.stopPropagation()}
            >
              {m.kind === 'item' ? (
                <>
                  <div className="truncate px-3 pb-1 pt-1.5 text-[10px] font-bold uppercase tracking-wider text-white/40">
                    {m.item.kind === 'todo' ? 'Todo' : 'Event'} · {m.item.title}
                  </div>
                  <button
                    onClick={() => { setMenu(null); openEdit(m.item); }}
                    className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm text-white/90 transition-colors hover:bg-white/10"
                  >
                    <Pencil className="h-4 w-4 text-cyan-300" /> Edit
                  </button>
                  <button
                    onClick={() => { setMenu(null); removeItem(m.item); }}
                    disabled={!!busyIds[m.item.id]}
                    className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm text-rose-200 transition-colors hover:bg-rose-400/15 disabled:opacity-50"
                  >
                    <Trash2 className="h-4 w-4" /> Delete
                  </button>
                </>
              ) : (
                <>
                  <div className="truncate px-3 pb-1 pt-1.5 text-[10px] font-bold uppercase tracking-wider text-white/40">
                    From your agenda · {m.title}
                  </div>
                  {/* Edit is offered now — as an OVERRIDE, which the bot honours instead of
                      reverting. The day and the times are editable; the title is not, because it is
                      the key the override joins on. */}
                  <button
                    onClick={() => { setMenu(null); openAgendaEdit(m.date, m.title); }}
                    className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm text-white/90 transition-colors hover:bg-white/10"
                  >
                    <Pencil className="h-4 w-4 text-cyan-300" /> Edit
                  </button>
                  <button
                    onClick={() => { setMenu(null); removeAgendaEntry(m.date, m.title); }}
                    className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm text-rose-200 transition-colors hover:bg-rose-400/15"
                  >
                    <Trash2 className="h-4 w-4" /> Delete
                  </button>
                  <div className="px-3 pb-2 pt-1 text-[10px] leading-snug text-white/35">
                    Edit changes the day and times. Delete also removes it from Obsidian on the next run.
                  </div>
                </>
              )}
            </div>
          </div>
        );
      })()}

      {/* ── Detail card — everything about one item, then the things you can do to it ── */}
      {detailId && (() => {
        const it = items.find((i) => i.id === detailId);
        // The row vanished (deleted from another tab / a failed reload): close instead
        // of rendering an empty shell.
        if (!it) return null;

        const isTodo = it.kind === 'todo';
        const list = isTodo ? todoListOf(it) : [];
        const pos = list.findIndex((x) => x.id === it.id);
        const horizon = BUCKET_OPTS.find((b) => b.key === bucketKey(it.bucket));
        const cat = catOf(it.category, it.color);

        return (
          <div
            className="fixed inset-0 z-[75] flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center"
            onClick={() => setDetailId(null)}
          >
            <div
              className="w-full max-w-md rounded-t-2xl border border-white/15 bg-[#020408] p-5 shadow-2xl sm:rounded-2xl"
              style={{ maxHeight: '88vh', overflowY: 'auto' }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mb-3 flex items-start justify-between gap-2">
                <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${cat.chip}`}>
                  {isTodo ? <ListTodo className="h-3 w-3" /> : <CalendarDays className="h-3 w-3" />}
                  {isTodo ? 'Todo' : 'Event'}
                </span>
                <button onClick={() => setDetailId(null)} className="text-white/40 hover:text-white/70" aria-label="Close">
                  <X className="h-5 w-5" />
                </button>
              </div>

              <h3 className={`mb-3 break-words text-lg font-bold ${it.done ? 'text-white/50 line-through' : 'text-white'}`}>
                {it.title}
              </h3>

              <dl className="mb-4 space-y-1.5 text-sm">
                <div className="flex gap-2">
                  <dt className="w-20 shrink-0 text-[11px] font-bold uppercase tracking-wider text-white/35">Day</dt>
                  <dd className="min-w-0 flex-1 text-white/85">{longDay(it.date)}</dd>
                </div>
                {isTodo ? (
                  <>
                    <div className="flex gap-2">
                      <dt className="w-20 shrink-0 text-[11px] font-bold uppercase tracking-wider text-white/35">When</dt>
                      <dd className="min-w-0 flex-1 text-white/85">
                        {horizon?.label}
                        {list.length > 1 && (
                          <span className="ml-1.5 text-[11px] text-white/35">{pos + 1} of {list.length}</span>
                        )}
                      </dd>
                    </div>
                    <div className="flex gap-2">
                      <dt className="w-20 shrink-0 text-[11px] font-bold uppercase tracking-wider text-white/35">Status</dt>
                      <dd className={`min-w-0 flex-1 ${it.done ? 'text-emerald-300' : 'text-white/60'}`}>
                        {it.done ? 'Done' : 'Not done yet'}
                      </dd>
                    </div>
                  </>
                ) : (
                  <div className="flex gap-2">
                    <dt className="w-20 shrink-0 text-[11px] font-bold uppercase tracking-wider text-white/35">Time</dt>
                    <dd className="min-w-0 flex-1 text-white/85">
                      {it.startTime
                        ? `${fmt12(it.startTime)}${it.endTime
                          ? ` – ${fmt12(it.endTime)}${crossesMidnight(it.startTime, it.endTime) ? ' (next day)' : ''}`
                          : ''}`
                        : 'All day'}
                    </dd>
                  </div>
                )}
                <div className="flex gap-2">
                  <dt className="w-20 shrink-0 text-[11px] font-bold uppercase tracking-wider text-white/35">Category</dt>
                  <dd className="flex min-w-0 flex-1 items-center gap-1.5 text-white/85">
                    <span className={`h-2 w-2 shrink-0 rounded-full ${cat.dot}`} />
                    <span className="capitalize">{cat.label}</span>
                  </dd>
                </div>
              </dl>

              <div className="mb-4">
                <div className="mb-1 text-[11px] font-bold uppercase tracking-wider text-white/35">Notes</div>
                {it.notes ? (
                  <div className="max-h-52 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white/80">
                    {it.notes}
                  </div>
                ) : (
                  <div className="rounded-lg border border-dashed border-white/10 px-3 py-2 text-xs text-white/30">
                    No notes on this one.
                  </div>
                )}
              </div>

              {isTodo && (
                <>
                  {/* Which list it belongs to. Tapping a horizon MOVES the todo there and
                      drops it at the bottom of that list — no save button to forget. */}
                  <div className="mb-4">
                    <div className="mb-1 text-[11px] font-bold uppercase tracking-wider text-white/35">List</div>
                    <div className="flex gap-2">
                      {BUCKET_OPTS.map((b) => (
                        <button
                          key={b.key || 'regular'}
                          onClick={() => setTodoBucket(it, b.key)}
                          className={`flex-1 rounded-lg border px-2 py-2 text-xs font-medium transition-colors ${
                            bucketKey(it.bucket) === b.key
                              ? 'border-cyan-400/60 bg-cyan-400/15 text-cyan-100'
                              : 'border-white/15 bg-white/5 text-white/60 hover:text-white'
                          }`}
                        >
                          {b.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Reorder inside the current list. iPad-safe by design: plain buttons,
                      not a drag gesture — a drag already means "move to another day" here. */}
                  <div className="mb-4 flex gap-2">
                    <button
                      onClick={() => moveTodo(it, -1)}
                      disabled={pos <= 0}
                      className="flex flex-1 items-center justify-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2 py-2 text-xs font-medium text-white/75 transition-colors hover:bg-white/10 disabled:opacity-30"
                    >
                      <ChevronUp className="h-3.5 w-3.5" /> Move up
                    </button>
                    <button
                      onClick={() => moveTodo(it, 1)}
                      disabled={pos < 0 || pos >= list.length - 1}
                      className="flex flex-1 items-center justify-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2 py-2 text-xs font-medium text-white/75 transition-colors hover:bg-white/10 disabled:opacity-30"
                    >
                      <ChevronDown className="h-3.5 w-3.5" /> Move down
                    </button>
                  </div>
                </>
              )}

              <div className="flex flex-wrap gap-2">
                {isTodo && (
                  <button
                    onClick={() => toggleTodo(it)}
                    className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg border px-3 py-2.5 text-sm font-bold transition-colors ${
                      it.done
                        ? 'border-white/20 bg-white/5 text-white/70 hover:bg-white/10'
                        : 'border-emerald-400/50 bg-emerald-400/15 text-emerald-100 hover:bg-emerald-400/25'
                    }`}
                  >
                    <Check className="h-4 w-4" /> {it.done ? 'Undo' : 'Done'}
                  </button>
                )}
                <button
                  onClick={() => { const t = it; setDetailId(null); openEdit(t); }}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-cyan-400/40 bg-cyan-400/10 px-3 py-2.5 text-sm font-bold text-cyan-100 transition-colors hover:bg-cyan-400/20"
                >
                  <Pencil className="h-4 w-4" /> Edit
                </button>
                <button
                  onClick={() => { const t = it; setDetailId(null); removeItem(t); }}
                  aria-label="Delete"
                  className="rounded-lg border border-rose-400/40 bg-rose-400/10 px-3 py-2.5 text-rose-200 transition-colors hover:bg-rose-400/20"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── Editor ──────────────────────────────────────────────────────── */}
      {editor && (
        <div
          className="fixed inset-0 z-[70] flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center"
          onClick={() => setEditor(null)}
        >
          <div
            className="w-full max-w-md rounded-t-2xl border border-white/15 bg-[#020408] p-5 shadow-2xl sm:rounded-2xl"
            style={{ maxHeight: '88vh', overflowY: 'auto' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-lg font-bold text-white">
                {editor.mode === 'agenda'
                  ? 'Edit · from your agenda'
                  : `${editor.id ? 'Edit' : 'New'} ${editor.kind === 'todo' ? 'todo' : 'event'}`}
              </h3>
              <button onClick={() => setEditor(null)} className="text-white/40 hover:text-white/70" aria-label="Close">
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* A bot-owned entry cannot be turned into one of his own todos — it is not his row. */}
            {editor.mode === 'item' && (
            <div className="mb-4 flex gap-2">
              {(['event', 'todo'] as const).map((k) => (
                <button
                  key={k}
                  onClick={() => setEditor((ed) => (ed ? { ...ed, kind: k } : ed))}
                  className={`flex-1 rounded-lg border px-3 py-2 text-sm font-medium capitalize transition-colors ${
                    editor.kind === k ? 'border-cyan-400/60 bg-cyan-400/15 text-cyan-100' : 'border-white/15 bg-white/5 text-white/60 hover:text-white'
                  }`}
                >
                  {k}
                </button>
              ))}
            </div>
            )}

            <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-white/45">Title</label>
            <input
              autoFocus
              value={editor.title}
              onChange={(e) => setEditor((ed) => (ed ? { ...ed, title: e.target.value } : ed))}
              onKeyDown={(e) => { if (e.key === 'Enter') saveEditor(); }}
              readOnly={editor.mode === 'agenda'}
              placeholder={editor.kind === 'todo' ? 'What needs doing?' : 'What is it?'}
              className={`w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/30 outline-none focus:border-cyan-400/60 ${
                editor.mode === 'agenda' ? 'cursor-not-allowed text-white/50' : ''
              }`}
            />
            {editor.mode === 'agenda' && (
              <div className="mb-4 mt-1 text-[11px] leading-snug text-white/30">
                Renaming is done in Obsidian — the title is how this entry is matched back to your
                agenda, so changing it here would just make the original reappear. Day and times are
                yours to change.
              </div>
            )}
            {editor.mode === 'item' && <div className="mb-4" />}

            <div className="mb-4 grid grid-cols-2 gap-3">
              <div className={editor.mode === 'agenda' ? 'col-span-2' : ''}>
                <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-white/45">Date</label>
                <input
                  type="date"
                  value={editor.date}
                  onChange={(e) => setEditor((ed) => (ed ? { ...ed, date: e.target.value } : ed))}
                  className="w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm text-white outline-none focus:border-cyan-400/60"
                />
              </div>
              {editor.mode === 'item' && (
              <div>
                <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-white/45">Category</label>
                <select
                  value={editor.category}
                  onChange={(e) => setEditor((ed) => (ed ? { ...ed, category: e.target.value } : ed))}
                  className="w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm text-white outline-none focus:border-cyan-400/60"
                >
                  {CATS.map((c) => <option key={c.key} value={c.key} className="bg-[#020408]">{c.label}</option>)}
                </select>
              </div>
              )}
            </div>

            {/* A todo's horizon. Three named folders plus the unfiled state. */}
            {editor.kind === 'todo' && (
              <div className="mb-4">
                <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-white/45">When</label>
                <div className="flex gap-2">
                  {BUCKET_OPTS.map((b) => (
                    <button
                      key={b.key || 'none'}
                      onClick={() => setEditor((ed) => (ed ? { ...ed, bucket: b.key } : ed))}
                      className={`flex-1 rounded-lg border px-2 py-2 text-xs font-medium transition-colors ${
                        editor.bucket === b.key ? 'border-cyan-400/60 bg-cyan-400/15 text-cyan-100' : 'border-white/15 bg-white/5 text-white/60 hover:text-white'
                      }`}
                    >
                      {b.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* An event's colour. "Auto" keeps the category hue, so doing nothing
                preserves exactly what the calendar looked like before. */}
            {editor.mode === 'item' && editor.kind === 'event' && (
              <div className="mb-4">
                <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-white/45">Colour</label>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    onClick={() => setEditor((ed) => (ed ? { ...ed, color: '' } : ed))}
                    title="Match the category colour"
                    className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                      editor.color === '' ? 'border-cyan-400/60 bg-cyan-400/15 text-cyan-100' : 'border-white/15 bg-white/5 text-white/55 hover:text-white'
                    }`}
                  >
                    Auto
                  </button>
                  {PALETTE.map((p) => (
                    <button
                      key={p.key}
                      onClick={() => setEditor((ed) => (ed ? { ...ed, color: p.key } : ed))}
                      title={p.label}
                      aria-label={`Colour ${p.label}`}
                      className={`h-7 w-7 rounded-md border transition-transform hover:scale-110 ${
                        editor.color === p.key ? 'border-white ring-2 ring-white/40' : 'border-white/20'
                      } ${p.dot}`}
                    />
                  ))}
                </div>
              </div>
            )}

            {editor.kind === 'event' && (
              <div className="mb-4 grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-white/45">Start</label>
                  <input
                    type="time"
                    value={editor.startTime}
                    onChange={(e) => setEditor((ed) => (ed ? { ...ed, startTime: e.target.value } : ed))}
                    className="w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm text-white outline-none focus:border-cyan-400/60"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-white/45">End</label>
                  <input
                    type="time"
                    value={editor.endTime}
                    onChange={(e) => setEditor((ed) => (ed ? { ...ed, endTime: e.target.value } : ed))}
                    className="w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm text-white outline-none focus:border-cyan-400/60"
                  />
                </div>
                {/*
                  ⚠️ THE PAST-MIDNIGHT CASE IS SPELLED OUT HERE, because an end time EARLIER than the
                  start looks like a mistake and gets people to "fix" it. It is not a mistake: that is
                  the only way a single end field can express 4:00 PM → 12:30 AM. Daniel's work shift:
                  *"I start at four and then I get out at 12:30… even if I edit and put it to 12:30 it
                  doesn't show up on the next day."*
                */}
                <div className="col-span-2 text-[11px] leading-snug">
                  {(() => {
                    const s = toMin(editor.startTime);
                    const e = toMin(editor.endTime);
                    if (s !== null && e !== null && e < s) {
                      return (
                        <span className="font-medium text-amber-300">
                          Ends {fmt12(editor.endTime)} the NEXT day — this runs past midnight and
                          continues at the top of tomorrow's grid.
                        </span>
                      );
                    }
                    return (
                      <span className="text-white/30">
                        Leave the times empty for an all-day event. An end earlier than the start means
                        it runs past midnight.
                      </span>
                    );
                  })()}
                </div>
              </div>
            )}

            {/* Notes belong to his own rows; an agenda entry has nowhere to keep them. */}
            {editor.mode === 'item' && (
              <>
                <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-white/45">Notes</label>
                <textarea
                  value={editor.notes}
                  onChange={(e) => setEditor((ed) => (ed ? { ...ed, notes: e.target.value } : ed))}
                  rows={3}
                  placeholder="Optional"
                  className="mb-5 w-full resize-none rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/30 outline-none focus:border-cyan-400/60"
                />
              </>
            )}

            <div className="flex gap-2">
              <button
                onClick={saveEditor}
                disabled={saving}
                className="flex flex-1 items-center justify-center gap-2 rounded-lg border border-emerald-400/50 bg-emerald-400/15 px-4 py-2.5 text-sm font-bold text-emerald-100 transition-colors hover:bg-emerald-400/25 disabled:opacity-50"
              >
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Save
              </button>
              {editor.id && (
                <button
                  onClick={() => {
                    const it = items.find((i) => i.id === editor.id);
                    setEditor(null);
                    if (it) removeItem(it);
                  }}
                  className="rounded-lg border border-rose-400/40 bg-rose-400/10 px-4 py-2.5 text-sm font-medium text-rose-200 transition-colors hover:bg-rose-400/20"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default LifeCalendar;
