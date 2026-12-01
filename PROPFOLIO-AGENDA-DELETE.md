# Agenda delete contract — the bot's half

**Status: the SITE half is built and live. The BOT half is not implemented yet.**

Daniel, Dec 1 2026:

> *"for the obsidian, if I delete it on the calendar, then next time on the next run job should
> delete it from the obsidian"*

This is the contract for `Wispersonalbot` (Wiz). The site does **not** implement it — it cannot.
`daily_agenda` is the bot's table and its POST replaces a whole day, so a site-side DELETE would be
recreated on the very next push.

## What the site now does

Deleting an imported entry in the calendar (right-click / long-press → Delete, or the ✕ on the row
in the day panel) records an **override** with `deleted: true`:

```
POST /.netlify/functions/daily-agenda
  { "action": "override-entry", "date": "2026-12-01", "title": "🚗 Spark deliveries", "deleted": true }
```

That is the *same* `agenda_overrides` mechanism a drag already writes — migration
`71-agenda-override-deleted.mjs` added the `deleted boolean NOT NULL DEFAULT false` column.

The calendar applies overrides ON TOP of the stored entry, so the entry disappears immediately and
**stays gone across every re-push**. If the bot never acts, the calendar is still correct; it just
never reaches Obsidian.

## What the bot must do

`GET /.netlify/functions/daily-agenda?from=…&to=…` now returns `deleted` on each override:

```json
"overrides": [
  { "id": "…", "date": "2026-12-01", "title": "🚗 Spark deliveries",
    "movedToDate": null, "startTime": null, "endTime": null, "deleted": true }
]
```

On the next run, for every override with `deleted: true`:

1. **Delete that entry from the Obsidian day file** — match on the same `(date, title)` key the
   override uses. The title is the entry's title **as it appears in `daily_agenda`**, which is what
   the calendar displayed.
2. **Remove it from the pushed day** so the next `POST { date, entries }` no longer contains it.
3. **Clear the override** once Obsidian matches:
   `POST { "action": "clear-overrides", "keys": [{ "date": "…", "title": "…" }] }`

⚠️ **Order matters: delete from the file FIRST, then clear the override.** Clearing first would make
the entry reappear in the calendar on the next read until the file is actually fixed.

## Rules that did not change

- Overrides are keyed by **(user_id, date, title)**, never by array index — the bot rewrites the
  array wholesale, so an index points at a different entry the moment anything is added.
- A non-deleted override carries `movedToDate`/`startTime`/`endTime` and means "he moved it" — that
  path is unchanged.
- `deleted` and the time fields are independent; a row is normally one or the other.

## Known gap

If Daniel deletes an imported entry and then wants it back **before** the bot runs, there is no
restore in the UI — the entry is hidden until the override clears (which only happens once the bot
deletes it from Obsidian). If that bites, the fix is a "restore" action that clears the override
by key; it needs no bot change.
