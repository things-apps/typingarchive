/**
 * Settings are deliberately tiny and live in chrome.storage.local so that the
 * content script can read them synchronously-ish without touching IndexedDB.
 */

export const DEFAULT_WINDOWS = [
  { start: '08:45', end: '09:00' },
  { start: '09:35', end: '09:45' },
  { start: '10:25', end: '10:45' },
  { start: '11:00', end: '11:55' }
];

export const DEFAULTS = {
  enabled: true,
  language: 'auto',
  pausedHosts: [],
  onlyHosts: [],
  captureSecrets: false,
  updateCheck: true,
  updateRepo: 'things-apps/typingarchive',
  updateBranch: 'main',
  updatePath: 'typing-archive',
  snapshotsEnabled: true,
  snapshotWindows: DEFAULT_WINDOWS,
  snapshotIntervalSec: 60,
  snapshotQuality: 60,
  retentionDays: 30,
  maxShots: 4000
};

export async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  const merged = { ...DEFAULTS, ...(settings || {}) };
  if (!Array.isArray(merged.snapshotWindows) || merged.snapshotWindows.length === 0) {
    merged.snapshotWindows = DEFAULT_WINDOWS;
  }
  if (!Array.isArray(merged.pausedHosts)) merged.pausedHosts = [];
  if (!Array.isArray(merged.onlyHosts)) merged.onlyHosts = [];
  return merged;
}

export async function saveSettings(patch) {
  const current = await getSettings();
  const next = { ...current, ...patch };
  await chrome.storage.local.set({ settings: next });
  return next;
}

export function parseClock(value) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value || '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/** True when `date` falls inside any of the configured [start, end) windows. */
export function windowContains(date, windows) {
  const now = date.getHours() * 60 + date.getMinutes();
  for (const w of windows || []) {
    const a = parseClock(w && w.start);
    const b = parseClock(w && w.end);
    if (a == null || b == null) continue;
    if (a <= b) {
      if (now >= a && now < b) return true;
    } else {
      // Window crosses midnight, e.g. 23:30 -> 00:15
      if (now >= a || now < b) return true;
    }
  }
  return false;
}

export function formatClock(minutes) {
  const h = String(Math.floor(minutes / 60)).padStart(2, '0');
  const m = String(minutes % 60).padStart(2, '0');
  return `${h}:${m}`;
}

export function describeWindows(windows) {
  return (windows || [])
    .map((w) => `${w.start}–${w.end}`)
    .join(', ');
}
