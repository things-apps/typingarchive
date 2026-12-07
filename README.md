# Typing Archive

A local-only browser extension that keeps a timestamped journal of what **you** type into
web forms, plus scheduled snapshots of the page you are looking at.

Self-tracking tool: no account, no server, no analytics, no network code. Everything is written to
this browser profile's IndexedDB and stays there until you delete it.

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

The 11:00–11:35 and 11:35–11:55 ranges you listed are contiguous, so they are one window. Add,
remove or retime any window under **Settings → Recording windows**.

**Control panel** (`chrome://extensions` → Details → Extension options, or the popup button):

- **Timeline** — newest first, searchable across typed text / field / page, filter by host and date,
  one-click copy per entry.
- **Snapshots** — thumbnail grid, click for full size, download or delete, "Capture now", date filters.
- **Settings** — capture on/off, secret-field capture, paused and allowed hosts, snapshot windows,
  shot gap, JPEG quality, retention, max shots, panel password, exports, prune, wipe.

**Popup** — on/off, today's count, current-site count, pause/resume this site, recording indicator.

## Password and sensitive fields

Password, payment and secret-looking fields are **skipped by default**. If you turn on
**Settings → "Also record password and payment fields"** (default off, confirmation dialog), the
collector records them like any other field, and while a password field is focused it shows a small
grey notice on the page:

> Your password is being recorded by TypingArchive.

Notes on that:

- The notice is 11 px grey on a dark chip in the bottom-right corner — small, but readable. It is
  not configurable to be invisible. A warning nobody can read is camouflage, and if this machine is
  ever used by someone else that distinction is what keeps this a tool instead of spyware.
- Turning the option on writes real credentials into the extension's IndexedDB in plain text. Use
  full-disk encryption and an OS login password, and think twice before enabling it on a shared
  profile.
- Hidden and file inputs are still never recorded (they contain no typed text).

## Control panel password

**Settings → Control panel lock** lets you set a password. Only a salted PBKDF2-SHA256 hash is
stored (240 000 iterations, random 16-byte salt). While a password is set:

- opening the panel shows a lock screen instead of the archive;
- unlocking lasts for the current tab session — refresh stays unlocked, closing the tab locks again;
- **Lock now** re-locks immediately; **Remove password** requires the current one.

Boundaries, stated honestly:

- This gates the **UI**, not the data. The archive is not encrypted, so someone with filesystem
  access to the browser profile can still read it. The password stops casual access, not forensics.
- There is no recovery. Forget it and the only way in is deleting the extension's storage
  (which also deletes the archive).
- The popup still shows counts (not the text) without unlocking.

## What it still will not do

- **No whole-screen or other-app capture.** `chrome.tabs.captureVisibleTab` only sees the active tab
  of the focused window; the extension does not request `desktopCapture`.
- **No network access.** No `fetch`, `XMLHttpRequest`, `WebSocket`, or remote scripts anywhere in
  the source. `<all_urls>` exists for the content script and tab capture only.
- **No trusting the page about its identity.** The stored host is re-derived in the service worker
  from `sender.tab.url`.
- **No invisible disclosure.** See above.

## Limitations

- Snapshots need the browser open and focused. `chrome://`, `edge://`, DevTools, extension pages and
  the PDF viewer are skipped.
- Chrome throttles extension alarms: expect roughly one shot per 30–60 s. It is a slide show, not
  video. Real video needs a desktop recorder with a visible indicator.
- MV3 service workers are suspended aggressively; state is persisted, and the 30 s alarm revives the
  worker, so gaps are short but possible.
- Data is stored unencrypted in the browser profile (see above).
- Snapshot JSON export can be hundreds of MB; prefer per-image download.

## Privacy and legal

Records include third-party content: messages, searches, addresses. On a shared machine, pause the
extension or use an allow-list when someone else is at the keyboard. Recording another person's
screen or keystrokes without their knowledge is illegal in most jurisdictions; this tool is built
for your own machine and your own typing.

## Layout

```
typing-archive/
  manifest.json          MV3 manifest
  background.js          service worker: ingest, alarms, capture, thumbnails
  content/collector.js   field detection, secret opt-in, debounce, on-page notice
  lib/db.js              IndexedDB stores, queries, pruning
  lib/settings.js        defaults + window matching
  lib/auth.js            PBKDF2 panel password
  popup.html/.css/.js    toolbar UI
  options.html/.css/.js  control panel + lock screen
  icons/                 generated PNGs
```

## Quick test

1. Load the extension; open the panel; keep capture enabled.
2. Search something on a site (e.g. Wikipedia), wait a second, click away.
3. Panel → **Timeline**: the entry appears with time, host and text.
4. Type into a password field: nothing appears while secret capture is off.
5. Enable secret capture, type into that password field again: the grey notice appears and the
   entry is stored.
6. Set a panel password, close the tab, reopen the panel: lock screen.
7. **Lock now**: immediate lock. **Remove password** with the current password: lock gone.

## Tweaking

- Debounce, max length, notice text/style: `content/collector.js`.
- Sensitive-field patterns: `SENSITIVE` in `content/collector.js`.
- Snapshot min gap: `Math.max(20, …)` in `background.js`.
- Defaults (windows, quality, retention): `lib/settings.js`.
- Password iterations: `ITERATIONS` in `lib/auth.js`.

No build step. Edit a file, then press the reload icon on the extension card.
