# Typing Archive

A local-only browser extension that keeps a timestamped journal of what **you** type into
web forms, plus scheduled snapshots of the page you are looking at.

Everything is written to this browser profile's IndexedDB. The only outbound request is the
optional update check against GitHub (a version number, nothing else).

Repository: `https://github.com/things-apps/typingarchive` (files live in the `typing-archive/`
sub-folder).

---

## Install (unpacked, 1 minute)

1. Open `chrome://extensions` (or `edge://extensions`).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and pick the `typing-archive` folder.
4. Pin the extension so you can see the badge:
   - green `ON` — typing capture running, snapshots idle
   - red `REC` — you are inside a snapshot window
   - no badge — capture paused

> Chrome and Edge only. Firefox/Safari use a different extension format.

## Self-update from GitHub

Two layers, because Chrome does not let an unpacked extension rewrite its own files:

1. **Version check inside the extension.** Every 6 hours the service worker asks the GitHub
   releases API for the newest published release
   (`api.github.com/repos/things-apps/typingarchive/releases/latest`) and compares its tag with
   the running version. Tags may be written `V1.4.0` or `v1/4/0`; both read as `1.4.0`. Drafts
   and pre-releases are ignored. If the repository has no release yet, it falls back to
   `manifest.json` on the configured branch. Settings → **Update** shows two sources:
   **Update via GitHub** (active — check now, repo/branch/sub-folder, reload button) and
   **Update via Things! Program Library** (shown greyed out, not available yet). The popup shows
   "Update available" when there is a newer version. This is a plain GET; nothing is uploaded.
2. **File update on disk.** `update.ps1` in the extension folder downloads the latest release's
   `.zip` asset (or the branch ZIP when a release has no asset) and copies the newer files over
   the folder, skipping itself:

   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File .\update.ps1
   ```

   To make that automatic, run once:

   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File .\install-autoupdate.ps1
   ```

   That registers the scheduled task `TypingArchiveUpdate` (every 6 hours). Remove it with
   `Unregister-ScheduledTask -TaskName TypingArchiveUpdate -Confirm:$false`.

Chrome applies new code after **Settings → Update → Reload extension** (or a browser restart).
Files update themselves; the running instance cannot swap its own code, that click is the one
manual step.

The **Things! Program Library** source is present so the layout is settled, but it is disabled
until that channel exists. GitHub is the only working update path for now.

Because the updater copies whatever is in the repo, treat that GitHub account as part of your
trust boundary: anyone who can push there can change the code on your machine.

## What it does

**Typing journal.** A content script listens for `input`, `change`, `paste`, `focusout`, `submit`
and `pagehide` on text-like fields: `text`, `email`, `search`, `url`, `tel`, `number`, `password`,
`textarea`, `contenteditable`. Values are debounced (~650 ms) so a typing burst becomes a few
records, not one per keystroke. Each record stores time, host, full URL, page title, field
label/name/type, the text, and typed-vs-pasted. Runs in sub-frames too, so embedded editors and
inline login forms are covered.

**Timed page snapshots.** A service-worker alarm wakes every 30 s. Inside a configured window it
captures the visible tab of the focused window as JPEG, makes a thumbnail, and saves both.

Default windows (edit in the panel):

| # | Start | End |
|---|-------|-----|
| 1 | 08:45 | 09:00 |
| 2 | 09:35 | 09:45 |
| 3 | 10:25 | 10:45 |
| 4 | 11:00 | 11:55 |

The 11:00–11:35 and 11:35–11:55 ranges are contiguous, so they are one window. Add, remove or
retime any window under **Settings → Recording windows**.

**Control panel** (`chrome://extensions` → Details → Extension options, or the popup button):

- **Timeline** — newest first, searchable across typed text / field / page, filter by host and date,
  one-click copy per entry.
- **Snapshots** — thumbnail grid, click for full size, download or delete, "Capture now", date filters.
- **Settings** — capture on/off, secret-field capture, paused and allowed hosts, snapshot windows,
  shot gap, JPEG quality, retention, max shots, panel password, update source, language, exports,
  prune, wipe, uninstall.

**Popup** — read-only: a green ✓ **ENABLED** pill (or red ✕ **DISABLED**), the number of entries
recorded today, a recording indicator, and a button to the panel. Clicking the pill also opens the
panel. Enabling and disabling lives only in the panel.

**Uninstall** — use **Settings → Data → Uninstall TypingArchive**. It removes the extension and its
stored entries and snapshots immediately, with no extra confirmation. Uninstalling from
`chrome://extensions` still works too.

## Languages

The panel and popup are translated into **English, French and Spanish**. Settings → **Language**
offers *Auto (browser)* plus a manual override; the choice is stored locally and applies instantly
(no reload of the archive, just the UI). `_locales/` also localises the extension name and
description shown by the browser, using the same three languages.

Adding a language: copy a block in `lib/i18n.js`, translate the values, add it to `LANGUAGES` and the
`<select id="set-lang">` list, then add `_locales/<code>/messages.json`.

## Password and sensitive fields

Password, payment and secret-looking fields are **skipped by default**. Turning on
**Settings → "Also record password and payment fields"** (default off, confirmation dialog) makes
the collector record them like any other field, and while a password field is focused it shows a
small grey notice on the page:

> Your password is being recorded by TypingArchive.

The notice is shown in English, French or Spanish to match the panel language (or the browser
language in *Auto* mode).

Notes:

- The notice is 11 px grey on a dark chip in the bottom-right corner — small, but readable. It is
  not configurable to be invisible. A warning nobody can read is camouflage, and if this machine is
  ever used by someone else that distinction is what keeps this a tool instead of spyware.
- Turning it on writes real credentials into IndexedDB in plain text. Use full-disk encryption and
  an OS login password.
- Hidden and file inputs are still never recorded (they contain no typed text).

## Control panel password

**Settings → Control panel lock** sets a password. Only a salted PBKDF2-SHA256 hash is stored
(240 000 iterations, random 16-byte salt). While set:

- opening the panel shows a lock screen instead of the archive;
- unlocking lasts for the current tab session — refresh stays unlocked, closing the tab locks again;
- **Lock now** re-locks immediately; **Remove password** requires the current one.

Boundaries: this gates the UI, not the data. The archive is not encrypted, so filesystem access to
the profile still exposes it. No recovery — forgetting the password means deleting the extension's
storage. The popup still shows counts (not text) while locked.

## What it still will not do

- **No whole-screen or other-app capture.** `chrome.tabs.captureVisibleTab` only sees the active tab
  of the focused window; the extension does not request `desktopCapture`.
- **No data leaves the device.** Apart from the update version check described above, there is no
  `fetch`, `XMLHttpRequest`, `WebSocket`, or remote script anywhere in the source.
- **No trusting the page about its identity.** The stored host is re-derived in the service worker
  from `sender.url` / `sender.tab.url`.
- **No invisible disclosure.** See above.

## Limitations

- Snapshots need the browser open and focused. `chrome://`, `edge://`, DevTools, extension pages and
  the PDF viewer are skipped.
- Chrome throttles extension alarms: expect roughly one shot per 30–60 s. It is a slide show, not
  video. Real video needs a desktop recorder with a visible indicator.
- MV3 service workers are suspended aggressively; state is persisted, and the 30 s alarm revives the
  worker, so gaps are short but possible.
- Data is stored unencrypted in the browser profile.
- Snapshot JSON export can be hundreds of MB; prefer per-image download.
- Update checks can fail behind a proxy/firewall; the panel then shows the HTTP error.

## Privacy and legal

Records include third-party content: messages, searches, addresses. On a shared machine, pause the
extension or use an allow-list when someone else is at the keyboard. Recording another person's
screen or keystrokes without their knowledge is illegal in most jurisdictions; this tool is built
for your own machine and your own typing.

## Layout

```
typing-archive/
  manifest.json             MV3 manifest (version 1.3.1, en/fr/es locales)
  background.js             service worker: ingest, alarms, capture, update checks
  content/collector.js      field detection, secret opt-in, debounce, on-page notice
  lib/db.js                 IndexedDB stores, queries, pruning
  lib/settings.js           defaults + window matching
  lib/auth.js               PBKDF2 panel password
  lib/update.js             GitHub version check
  lib/i18n.js               UI translations and data-i18n binding
  _locales/                 browser-level name/description (en, fr, es)
  popup.html/.css/.js       read-only status + today's count
  options.html/.css/.js     control panel + lock screen
  update.ps1                pulls new files from GitHub
  install-autoupdate.ps1    schedules update.ps1 every 6 hours
  icons/                    generated PNGs
```

## Quick test

1. Load the extension; open the panel; keep capture enabled.
2. Search something on a site (e.g. Wikipedia), wait a second, click away.
3. Panel → **Timeline**: the entry appears with time, host and text.
4. Popup: green ✓ ENABLED and today's count; no toggle there.
5. Settings → **Update → Check now**: "up to date" or "update available"; the GitHub source card
   is active and Things! Program Library is greyed out.
6. Settings → **Language**: switch to Français — tabs, hints and buttons change immediately.
7. Type into a password field: nothing appears while secret capture is off.
8. Enable secret capture, type again: the grey notice appears and the entry is stored.
9. Set a panel password, close the tab, reopen the panel: lock screen.
10. Settings → **Data → Uninstall TypingArchive** removes the extension and its data immediately.

## Tweaking

- Debounce, max length, notice text/style: `content/collector.js`.
- Sensitive-field patterns: `SENSITIVE` in `content/collector.js`.
- Snapshot min gap: `Math.max(20, …)` in `background.js`.
- Defaults (windows, quality, retention, repo): `lib/settings.js`.
- UI strings and available languages: `lib/i18n.js` and `_locales/`.
- Password iterations: `ITERATIONS` in `lib/auth.js`.
- Update cadence: `periodInMinutes` for `UPDATE` in `background.js`.

No build step. Edit a file, then press the reload icon on the extension card.
