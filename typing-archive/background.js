import { addEvent, addShot, prune } from './lib/db.js';
import { getSettings, windowContains } from './lib/settings.js';
import { checkForUpdate } from './lib/update.js';

const TICK = 'typing-archive:tick';
const DAILY = 'typing-archive:daily';
const UPDATE = 'typing-archive:update';

// ---------------------------------------------------------------- lifecycle

chrome.runtime.onInstalled.addListener(bootstrap);
chrome.runtime.onStartup.addListener(bootstrap);
bootstrap();

async function bootstrap() {
  let tick = null;
  try {
    tick = await chrome.alarms.get(TICK);
  } catch (_) { /* older Chrome */ }
  if (!tick) {
    // 30s is the MV3 minimum; Chrome silently clamps smaller values.
    try {
      await chrome.alarms.create(TICK, { periodInMinutes: 0.5 });
    } catch (_) { /* ignore */ }
  }

  let daily = null;
  try {
    daily = await chrome.alarms.get(DAILY);
  } catch (_) { /* older Chrome */ }
  if (!daily) {
    try {
      await chrome.alarms.create(DAILY, { periodInMinutes: 60 * 12 });
    } catch (_) { /* ignore */ }
  }

  let update = null;
  try {
    update = await chrome.alarms.get(UPDATE);
  } catch (_) { /* older Chrome */ }
  if (!update) {
    try {
      await chrome.alarms.create(UPDATE, { periodInMinutes: 60 * 6 });
    } catch (_) { /* ignore */ }
  }

  const settings = await getSettings();
  await paintBadge(settings);
  maybeCheckUpdate(false).catch(() => {});
}

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === TICK) {
    await tick();
  } else if (alarm.name === DAILY) {
    const settings = await getSettings();
    await prune(settings.retentionDays, settings.maxShots).catch(() => {});
  } else if (alarm.name === UPDATE) {
    await maybeCheckUpdate(true).catch(() => {});
  }
});

async function maybeCheckUpdate(force) {
  const settings = await getSettings();
  if (!settings.updateCheck) return null;
  if (!force) {
    const { updateInfo } = await chrome.storage.local.get('updateInfo');
    const last = updateInfo && updateInfo.checkedAt ? updateInfo.checkedAt : 0;
    if (Date.now() - last < 6 * 3600 * 1000) return updateInfo || null;
  }
  return checkForUpdate(settings);
}

// ------------------------------------------------------------------ ingest

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg || typeof msg !== 'object') return false;

  if (msg.type === 'typinglog:event') {
    ingest(msg.data, sender)
      .then(() => reply({ ok: true }))
      .catch((err) => reply({ ok: false, error: String(err) }));
    return true; // async reply
  }

  if (msg.type === 'typinglog:snapshot-now') {
    getSettings()
      .then((s) => grab(s, true))
      .then(() => reply({ ok: true }))
      .catch((err) => reply({ ok: false, error: String(err) }));
    return true;
  }

  return false;
});

async function ingest(data, sender) {
  if (!data || typeof data !== 'object') return;
  const settings = await getSettings();
  if (!settings.enabled) return;

  // The page is never trusted about its own identity. sender.url is the frame
  // that sent the message (also correct for sub-frames); sender.tab.url is the
  // top-level tab.
  const frameUrl = sender?.url || '';
  const tabUrl = sender?.tab?.url || '';
  if (!/^https?:/i.test(frameUrl)) return;

  let host;
  let tabHost = '';
  try {
    host = new URL(frameUrl).hostname;
    tabHost = tabUrl && /^https?:/i.test(tabUrl) ? new URL(tabUrl).hostname : '';
  } catch (_) {
    return;
  }
  if (!host) return;

  const paused = (h) => !!h && settings.pausedHosts.includes(h);
  if (paused(host) || paused(tabHost)) return;
  if (
    settings.onlyHosts.length > 0 &&
    !settings.onlyHosts.includes(host) &&
    !settings.onlyHosts.includes(tabHost)
  ) return;

  const text = String(data.text ?? '').slice(0, 4000);
  if (!text.trim()) return;

  await addEvent({
    id: crypto.randomUUID(),
    ts: Number(data.ts) || Date.now(),
    host,
    url: frameUrl.slice(0, 2000),
    title: String(data.title || sender?.tab?.title || '').slice(0, 200),
    field: sanitizeField(data.field),
    text,
    mode: data.mode === 'paste' ? 'paste' : 'typed'
  });
}

function sanitizeField(field) {
  const f = field && typeof field === 'object' ? field : {};
  const str = (v, n) => String(v ?? '').slice(0, n);
  return {
    tag: str(f.tag, 20),
    type: str(f.type, 20),
    name: str(f.name, 120),
    id: str(f.id, 120),
    label: str(f.label, 100),
    placeholder: str(f.placeholder, 100)
  };
}

// ---------------------------------------------------------------- schedule

let busy = false;

async function tick() {
  if (busy) return;
  busy = true;
  try {
    const settings = await getSettings();
    await paintBadge(settings);

    if (!settings.enabled || !settings.snapshotsEnabled) return;
    if (!windowContains(new Date(), settings.snapshotWindows)) return;

    const now = Date.now();
    const { lastShotAt = 0 } = await chrome.storage.local.get('lastShotAt');
    const gap = Math.max(20, Number(settings.snapshotIntervalSec) || 60) * 1000;
    if (now - lastShotAt < gap) return;

    await chrome.storage.local.set({ lastShotAt: now });
    await grab(settings, false);
  } catch (err) {
    console.warn('[typing-archive] tick failed:', err);
  } finally {
    busy = false;
  }
}

async function paintBadge(settings) {
  try {
    if (!settings.enabled) {
      await chrome.action.setBadgeText({ text: '' });
      return;
    }
    const recording =
      settings.snapshotsEnabled && windowContains(new Date(), settings.snapshotWindows);
    await chrome.action.setBadgeBackgroundColor({ color: recording ? '#e5484d' : '#2f9e44' });
    await chrome.action.setBadgeText({ text: recording ? 'REC' : 'ON' });
  } catch (_) { /* badge is cosmetic */ }
}

// --------------------------------------------------------------- snapshots

async function grab(settings, manual) {
  let tab;
  try {
    // captureVisibleTab only ever sees the focused window's active tab.
    const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    tab = tabs && tabs[0];
  } catch (_) {
    return;
  }
  if (!tab || !tab.url || !/^https?:/i.test(tab.url)) return;
  if (tab.url.startsWith(chrome.runtime.getURL(''))) return;

  let dataUrl;
  try {
    dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, {
      format: 'jpeg',
      quality: Number(settings.snapshotQuality) || 60
    });
  } catch (err) {
    // Happens for minimized windows, chrome:// pages, PDF viewer, etc.
    if (manual) console.warn('[typing-archive] capture failed:', err);
    return;
  }
  if (!dataUrl) return;

  const thumb = await makeThumb(dataUrl, 360);
  let host = '';
  try {
    host = new URL(tab.url).hostname;
  } catch (_) { /* ignore */ }

  await addShot({
    id: crypto.randomUUID(),
    ts: Date.now(),
    host,
    url: tab.url.slice(0, 2000),
    title: String(tab.title || '').slice(0, 200),
    width: tab.width || 0,
    height: tab.height || 0,
    manual: !!manual,
    thumb,
    dataUrl
  });

  const settingsNow = await getSettings();
  await prune(settingsNow.retentionDays, settingsNow.maxShots).catch(() => {});
}

// ------------------------------------------------------------- thumbnails

function dataUrlToBlob(dataUrl) {
  const [meta, b64] = String(dataUrl).split(',');
  const mimeMatch = /data:([^;]+)/.exec(meta || '');
  const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const bin = atob(b64 || '');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

async function blobToDataUrl(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return `data:${blob.type || 'image/jpeg'};base64,${btoa(binary)}`;
}

async function makeThumb(dataUrl, maxWidth) {
  try {
    const blob = dataUrlToBlob(dataUrl);
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, maxWidth / bitmap.width);
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close?.();
    const thumbBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.62 });
    return blobToDataUrl(thumbBlob);
  } catch (_) {
    return '';
  }
}
