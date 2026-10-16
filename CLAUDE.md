# Steam Trend Desk

A local Next.js 16 / React 19 app that tells an indie developer which kinds of PC games to look at on Steam. A research run (web search + fetch, SteamDB first) produces a structured JSON report; the page renders it. It runs on the owner's Windows PC, opened from a desktop shortcut as its own app window.

**Billing rule: research must run on the owner's Claude subscription, never the API.** It shells out to the Claude Code CLI (`claude -p`) signed in with a claude.ai account. Don't add the Anthropic SDK, an API key, or `--bare` (bare mode ignores the subscription login).

## Commands

- `npm run dev` — dev server on http://localhost:3000 (hot reload; use this while editing)
- `npm run build` — production build (the desktop launcher rebuilds automatically when source files are newer than `.next/BUILD_ID`)
- `npm run typecheck` — `tsc --noEmit`; run after every change
- `Setup.cmd` — one-time Windows setup (Claude Code install + subscription sign-in, packages, `.env.local`, build, shortcuts, 6 AM scheduled task). Safe to re-run.
- Trigger a research run without the UI: `curl -H "Authorization: Bearer <CRON_SECRET>" http://localhost:3777/api/research`
- Check the CLI login the app relies on: `claude auth status` (`authMethod` must be `claude.ai` or `oauth_token`)

## Layout

- `app/page.tsx` — the report page (server component). Order: short answer (headline, `GlanceTiles`, TL;DR beside `Glance` visuals) → since the last report (`Changes`: the researcher's `whatChanged` notes beside `compareReports()` from `lib/compare.ts`, computed against the previous report in history) → **category board** → genre odds → indie breakouts → sections → niches/next steps → market context (live chart, key numbers) → sources.
- `components/Hl.tsx` — `<Hl text>` emphasises prices, percentages and counts with units inside report prose (React elements, never HTML); `splitLede()` splits the headline into the big first sentence and the rest. `components/SectionNav.tsx` — sticky jump bar; page anchors are fixed ids, research section ids are rendered as `s-<id>` so they can't collide.
- `components/Trends.tsx` + `lib/trends.ts` — trends panel (after the board): one report per day (last of the day, Pacific), last 30 days; verdict timeline per category and tag-share sparklines from `marketSnapshot`. Needs 2+ days. Links to the full page.
- `app/trends/page.tsx` (+ `app/trends/trends.css`, `components/TrendCharts.tsx`) — full trends page: `?range=14|30|90|all` (uses `listAllReports()`, not capped at 60), summary tiles, per-category history at `?cat=<name>` (step chart, time at each verdict, price/scope changes), day-by-day verdict rows (including categories that dropped off), board-mix stacked bars, change log, tag sparklines. `getTrendHistory()` in `lib/trends.ts` builds it from saved reports only.
- Exports (no Claude call): `GET /api/trends/csv?range=…&kind=verdicts|tags` (`app/api/trends/csv/route.ts`, linked from the /trends range bar) builds CSV from `getTrendHistory()` via `lib/csv.ts`, which defuses spreadsheet formulas since names are research text. `components/CopySummary.tsx` (report meta bar) copies `reportSummary()` from `lib/summary.ts`: headline, `topBets()` (shared with the best-bets cards in `Glance.tsx`) and `whatChanged`, as plain text.
- `app/idea/page.tsx`, `components/IdeaForm.tsx`, `app/api/idea/route.ts`, `lib/idea.ts` — "Check my idea": scores one idea against the latest report via the same `runClaudeResearch` (subscription). One check at a time; each is `.data/ideas/<ISO>_idea.json`. Same optional `UPDATE_PASSCODE`.
- Idea checks can be named (`name` on `IdeaCheck`; `PATCH /api/idea {id, name}` via `components/IdeaName.tsx`, no Claude call). `/idea?edit=<id>` prefills the form from an old check to edit and check again (saved as a new check). `components/IdeaHistory.tsx` lists past checks with verdict filter, search and tick-to-compare; `app/idea/compare/page.tsx` (`/idea/compare?ids=a,b,…`, 2–4 finished checks) shows them side by side, best verdict first. Styles for these live in `app/idea/idea.css`.
- `app/ue/page.tsx` + `components/UeLogTool.tsx` (+ `app/ue/ue.css`) — Unreal log helper, linked from the home masthead: paste or drop a crash log / build output; `analyzeLog()` in `lib/ue-log.ts` tags crash, error, warning and callstack lines in the browser and matches them against the built-in `KNOWN_ISSUES` table in `lib/ue-errors.ts` (causes + what to try; `MODULE_HINTS` suggests Build.cs modules for unresolved symbols). No AI calls, nothing uploaded. Only add table entries whose causes are well established.
- `lib/notify.ts` — Windows toast (PowerShell + WinRT, app id `SteamTrendDesk.App` registered under HKCU) when a research run or idea check finishes or fails. Clicking it opens `steamtrenddesk://open/<path>` (protocol registered under `HKCU\Software\Classes\steamtrenddesk` → `run-hidden.vbs open-app.ps1 "%1"`); `open-app.ps1 -Link` and `loading.html?to=` accept only plain in-app paths.
- Steam capsule art comes from `getArt()` in `lib/steam.ts` (asset paths from Valve's store API; newer games use hashed paths, so URLs are never guessed).
- `components/CategoryBoard.tsx` — client component; verdict filter chips (Build / Consider / Careful / Avoid).
- `components/UpdateButton.tsx` — POSTs `/api/research`, polls `/api/research/status`, refreshes when a new report lands.
- `lib/measured.ts` — the "Measured" strip on category cards (`MeasuredStrip` in `CategoryBoard.tsx`): follows every app in saved `marketSnapshot.newIndie` lists over the last 90 days (up to the report being viewed), computes review pace (reviews/day since release, age floored at 7 days) and compares each category's Steam tags with the pool median. Tags come from the category's `steamTags` (researcher), else are matched from its name against seen tags plus `COMMON_TAGS`. Flags `cooler`/`hotter` vs the verdict only with `MIN_APPS`+ releases (or none at all in a 20+ pool). `measuredContext()` feeds the same numbers into the next research prompt. Valve data only; it's `data`, the verdict stays `opinion`.
- `lib/types.ts` — the `Report` shape. **Keep it in sync with** `REPORT_SCHEMA` in `lib/research.ts`, `normalize()` there, and `data/seed-report.json`.
- `lib/research.ts` — builds the prompt (live chart + previous report), the system prompt (indie focus, SteamDB-first sourcing) and `REPORT_SCHEMA`, then calls `runClaudeResearch`.
- `Connect Claude.cmd` → `launcher/connect-claude.ps1` — one-time: runs `claude setup-token`, takes the token from a hidden prompt, verifies it, and saves it DPAPI-encrypted (current user) at `%LOCALAPPDATA%\SteamTrendDesk\claude-token.dat` (+ `claude-token.json` with `savedAt`). `lib/claude-token.ts` decrypts it and `lib/claude.ts` passes it only to the CLI processes it starts as `CLAUDE_CODE_OAUTH_TOKEN` (fixes the interactive login expiring overnight). Never log or copy the token; it isn't in the project folder. A banner warns after 335 days.
- `lib/claude.ts` — finds `claude.exe`, checks `claude auth status` (refuses API-key auth), and runs `claude -p --output-format json --json-schema … --tools WebSearch,WebFetch --permission-mode dontAsk` from an empty temp dir with API env vars stripped. Reads `structured_output` from the result (falls back to parsing JSON from `result` when only `claude.cmd` exists).
- `lib/runner.ts` — run lifecycle and `status.json`; a run older than 25 min counts as dead (Claude Code is stopped at 20 min). `claimRunSlot()` is an in-process lock taken synchronously before any await, so two requests can't both start a run; `executeRun` frees it.
- `lib/storage.ts` — one JSON per report under `.data/reports/`. Report ids are `<ISO time>_<origin>`, so sorting ids sorts by time. Falls back to `data/seed-report.json`.
- `lib/steam.ts` — Steam's public charts API for live concurrent players; every game links to SteamDB.
- `lib/steam-market.ts` — fetched at the start of each run and put in the prompt (SteamDB usually 403s the researcher's fetches): weekly top sellers, popular new indie releases (last 90 days), most-wishlisted upcoming indie games, each with price/reviews/tags/release date from Valve's store APIs. Saved on the report as `marketSnapshot`.
- `app/api/research/route.ts` — `GET` = scheduled run (Bearer `CRON_SECRET`, optional `?ifOlderThanHours=`), `POST` = Update button (cooldown, optional `UPDATE_PASSCODE`). Both refuse to start unless `checkClaude()` passes.
- `launcher/` — Windows scripts: `open-app.ps1` (shortcut target, single instance — a second click focuses the open window: open Edge/Chrome `--app` window with its own profile on `loading.html` right away → build if stale (hidden) → start `next start -p 3777` hidden; the loading page switches to the app once the server answers → stop server when the window closes and no run is active), `daily-run.ps1` (Task Scheduler), `common.ps1` (shared helpers), `setup.ps1`, `run-hidden.vbs`, `app.ico`.

## Conventions

- Research output is untrusted web content: never render it as HTML; validate indexes and app ids in `normalize()`.
- Never invent numbers, app ids or URLs in seed data. Source indexes are 0-based into `report.sources`.
- Prefer SteamDB (steamdb.info) links for anything that is Steam data. Don't scrape SteamDB from the app; it asks people not to. Live numbers come from Valve's API.
- Reports never mention blocked pages or HTTP errors (owner's rule). The system prompt says so, and `lib/scrub.ts` drops any such sentence when a report is saved and when one is loaded.
- Findings are tagged `data` (measured/estimated) or `opinion` (analyst view); keep that distinction.
- Styling lives in `app/globals.css` with CSS variables for dark/light themes. No CSS framework. Dark is the default; light applies under `prefers-color-scheme: light` unless `<html data-theme="dark">`, or always with `data-theme="light"` — keep the two light blocks identical. `components/ThemeSwitch.tsx` (footer, from `app/layout.tsx`) sets `data-theme` and saves it as `std:theme` in localStorage; an inline script in the layout applies it before paint. Verdict colors come from `--vc` (`.v-build` …); verdict-colored text uses `color-mix(in srgb, var(--vc) var(--ink-mix), var(--text))` so it stays readable in light mode. Check new layouts at 360–390 px wide: grids that collapse to one column need `minmax(0, 1fr)`.
- Windows PowerShell 5.1 compatibility for `launcher/*.ps1` (no `??`, no ternaries); write `.env.local` without a BOM.

## Secrets

`.env.local` holds `CRON_SECRET` and settings. It is git-ignored; never print or commit it. See `.env.example`. There is deliberately no API key.
