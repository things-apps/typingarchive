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

1. **Version check inside the extension.** Every 6 hours the service worker fetches
   `raw.githubusercontent.com/things-apps/typingarchive/main/typing-archive/manifest.json` and
   compares its `version` with the running one. Settings → **Updates** shows the result, a
   **Check now** button, and the repo/branch/sub-folder if you ever move it. The popup shows
   "Update available" when there is a newer version. This is a plain GET; nothing is uploaded.
2. **File update on disk.** `update.ps1` in the extension folder downloads the branch ZIP and
   copies the newer files over the folder, skipping itself:

   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File .\update.ps1
   ```

   To make that automatic, run once:

   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File .\install-autoupdate.ps1
   ```

   That registers the scheduled task `TypingArchiveUpdate` (every 6 hours). Remove it with
   `Unregister-ScheduledTask -TaskName TypingArchiveUpdate -Confirm:$false`.

Chrome applies new code after **Settings → Updates → Reload extension** (or a browser restart).
Files update themselves; the running instance cannot swap its own code, that click is the one
manual step.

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
  shot gap, JPEG quality, retention, max shots, panel password, updates, exports, prune, wipe.

**Popup** — read-only: a green ✓ **ENABLED** pill (or red ✕ **DISABLED**), the number of entries
recorded today, a recording indicator, and a button to the panel. Clicking the pill also opens the
panel. Enabling and disabling lives only in the panel.

## Password and sensitive fields

Password, payment and secret-looking fields are **skipped by default**. Turning on
**Settings → "Also record password and payment fields"** (default off, confirmation dialog) makes
the collector record them like any other field, and while a password field is focused it shows a
small grey notice on the page:

> Your password is being recorded by TypingArchive.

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
  manifest.json             MV3 manifest (version 1.1.0)
  background.js             service worker: ingest, alarms, capture, update checks
  content/collector.js      field detection, secret opt-in, debounce, on-page notice
  lib/db.js                 IndexedDB stores, queries, pruning
  lib/settings.js           defaults + window matching
  lib/auth.js               PBKDF2 panel password
  lib/update.js             GitHub version check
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
5. Settings → **Updates → Check now**: "up to date" or "update available".
6. Type into a password field: nothing appears while secret capture is off.
7. Enable secret capture, type again: the grey notice appears and the entry is stored.
8. Set a panel password, close the tab, reopen the panel: lock screen.

## Tweaking

- Debounce, max length, notice text/style: `content/collector.js`.
- Sensitive-field patterns: `SENSITIVE` in `content/collector.js`.
- Snapshot min gap: `Math.max(20, …)` in `background.js`.
- Defaults (windows, quality, retention, repo): `lib/settings.js`.
- Password iterations: `ITERATIONS` in `lib/auth.js`.
- Update cadence: `periodInMinutes` for `UPDATE` in `background.js`.

No build step. Edit a file, then press the reload icon on the extension card.
