import {
  listEvents, listShots, getShot, deleteShot, clearAll, countEvents, countShots,
  allEvents, allShots, prune, usage
} from './lib/db.js';
import { getSettings, saveSettings } from './lib/settings.js';
import { getAuth, setPassword, verifyPassword, removePassword } from './lib/auth.js';
import { checkForUpdate } from './lib/update.js';
import { applyI18n, LANGUAGES } from './lib/i18n.js';

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

const TL_PAGE = 100;
const SN_PAGE = 48;

let settings = await getSettings();
let t = applyI18n(settings.language);
let lbCurrent = null;
let auth = null;
let appReady = false;

// ------------------------------------------------------------------- helpers

const pad = (n) => String(n).padStart(2, '0');

function fmtDateTime(ts) {
  const d = new Date(ts);
  return d.toLocaleString(undefined, {
    year: 'numeric', month: 'short', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit'
  });
}

function fmtBytes(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let n = bytes;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i += 1; }
  return `${n.toFixed(n >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

function stamp() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
}

function fieldName(field) {
  const f = field || {};
  return f.label || f.placeholder || f.name || f.id || f.type || 'field';
}

function parseList(value) {
  return String(value || '')
    .split(/[\n,;]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .filter((v, i, arr) => arr.indexOf(v) === i);
}

function dateStart(value) {
  return value ? new Date(`${value}T00:00:00`).getTime() : 0;
}

function dateEnd(value) {
  return value ? new Date(`${value}T23:59:59.999`).getTime() : Number.MAX_SAFE_INTEGER;
}

function download(name, text, mime = 'application/json') {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// ---------------------------------------------------------------------- tabs

$$('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    sessionStorage.setItem('ta-tab', btn.dataset.tab);
    $$('.tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
    $$('.panel').forEach((p) => p.classList.toggle('active', p.id === `panel-${btn.dataset.tab}`));
    if (btn.dataset.tab === 'snapshots' && !snLoaded) loadShots(true);
    if (btn.dataset.tab === 'settings') refreshUsage();
  });
});

// ------------------------------------------------------------------ timeline

let tlOffset = 0;
let tlBusy = false;
let tlDone = false;

function timelineFilters() {
  return {
    q: $('#tl-q').value.trim(),
    host: $('#tl-host').value.trim().toLowerCase(),
    from: dateStart($('#tl-from').value),
    to: dateEnd($('#tl-to').value)
  };
}

function noteHost(host) {
  if (!host) return;
  const list = $('#tl-hosts');
  const exists = Array.from(list.options).some((o) => o.value === host);
  if (!exists && list.options.length < 300) {
    const opt = document.createElement('option');
    opt.value = host;
    list.append(opt);
  }
}

function renderEvent(e) {
  const article = document.createElement('article');
  article.className = 'ev';

  const meta = document.createElement('div');
  meta.className = 'ev-meta';

  const time = document.createElement('time');
  time.dateTime = new Date(e.ts).toISOString();
  time.textContent = fmtDateTime(e.ts);
  meta.append(time);

  const host = document.createElement('span');
  host.className = 'pill';
  host.textContent = e.host || t('tl.unknownHost');
  host.title = e.url || '';
  meta.append(host);
  noteHost(e.host);

  const field = document.createElement('span');
  field.className = 'muted';
  field.textContent = fieldName(e.field);
  field.title = [e.field && e.field.name, e.field && e.field.type].filter(Boolean).join(' · ');
  meta.append(field);

  if (e.mode === 'paste') {
    const mode = document.createElement('span');
    mode.className = 'mode paste';
    mode.textContent = t('mode.paste');
    meta.append(mode);
  }

  const copy = document.createElement('button');
  copy.className = 'copy';
  copy.type = 'button';
  copy.textContent = t('common.copy');
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(e.text);
      copy.textContent = t('common.copied');
      setTimeout(() => { copy.textContent = t('common.copy'); }, 1200);
    } catch (_) {
      copy.textContent = t('common.failed');
    }
  });
  meta.append(copy);

  const pre = document.createElement('pre');
  pre.className = 'ev-text clamped';
  pre.textContent = e.text;
  pre.title = t('tl.expand');
  pre.addEventListener('click', () => pre.classList.toggle('open'));

  article.append(meta, pre);
  return article;
}

function emptyState(text) {
  const div = document.createElement('div');
  div.className = 'empty';
  div.textContent = text;
  return div;
}

async function loadTimeline(reset) {
  if (tlBusy) return;
  tlBusy = true;
  $('#tl-more').disabled = true;
  try {
    const f = timelineFilters();
    if (reset) {
      tlOffset = 0;
      tlDone = false;
      $('#tl-list').textContent = '';
    }

    const rows = await listEvents({
      from: f.from,
      to: f.to,
      host: f.host,
      query: f.q,
      limit: TL_PAGE,
      offset: tlOffset
    });

    const host = $('#tl-list');
    if (reset && rows.length === 0) {
      host.append(emptyState(t('tl.empty')));
    }
    for (const row of rows) host.append(renderEvent(row));

    tlOffset += rows.length;
    tlDone = rows.length < TL_PAGE;
    $('#tl-more').classList.toggle('hidden', tlDone);

    const total = await countEvents({ from: f.from, to: f.to, host: f.host, query: f.q });
    $('#tl-info').textContent = t('tl.info', {
      shown: tlOffset.toLocaleString(),
      total: total.toLocaleString()
    });
  } catch (err) {
    $('#tl-list').append(emptyState(t('err.events', { error: err.message || err })));
  } finally {
    tlBusy = false;
  }
}

$('#tl-refresh').addEventListener('click', () => loadTimeline(true));
$('#tl-more').addEventListener('click', () => loadTimeline(false));

let searchTimer = 0;
$('#tl-q').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => loadTimeline(true), 250);
});
$('#tl-host').addEventListener('change', () => loadTimeline(true));
$('#tl-from').addEventListener('change', () => loadTimeline(true));
$('#tl-to').addEventListener('change', () => loadTimeline(true));

// ----------------------------------------------------------------- snapshots

let snOffset = 0;
let snBusy = false;
let snDone = false;
let snLoaded = false;

function renderShot(shot) {
  const card = document.createElement('article');
  card.className = 'shot';
  card.tabIndex = 0;
  card.setAttribute('role', 'button');
  card.title = t('sn.open');

  if (shot.thumb) {
    const img = document.createElement('img');
    img.className = 'thumb';
    img.src = shot.thumb;
    img.alt = t('sn.alt', { host: shot.host || t('tl.unknownHost'), time: fmtDateTime(shot.ts) });
    img.loading = 'lazy';
    card.append(img);
  } else {
    const ph = document.createElement('div');
    ph.className = 'thumb';
    card.append(ph);
  }

  const meta = document.createElement('div');
  meta.className = 'shot-meta';
  const time = document.createElement('time');
  time.dateTime = new Date(shot.ts).toISOString();
  time.textContent = fmtDateTime(shot.ts);
  const where = document.createElement('span');
  where.textContent = shot.title || shot.host || shot.url || '';
  where.title = shot.url || '';
  meta.append(time, where);
  card.append(meta);

  const open = () => openLightbox(shot.id);
  card.addEventListener('click', open);
  card.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
  });

  return card;
}

async function loadShots(reset) {
  if (snBusy) return;
  snBusy = true;
  snLoaded = true;
  try {
    const from = dateStart($('#sn-from').value);
    const to = dateEnd($('#sn-to').value);
    if (reset) {
      snOffset = 0;
      snDone = false;
      $('#sn-grid').textContent = '';
    }

    const rows = await listShots({ from, to, limit: SN_PAGE, offset: snOffset });
    const grid = $('#sn-grid');
    if (reset && rows.length === 0) {
      grid.append(emptyState(t('sn.empty')));
    }
    for (const row of rows) grid.append(renderShot(row));

    snOffset += rows.length;
    snDone = rows.length < SN_PAGE;
    $('#sn-more').classList.toggle('hidden', snDone);

    const total = await countShots({ from, to });
    $('#sn-info').textContent = t('sn.info', {
      shown: snOffset.toLocaleString(),
      total: total.toLocaleString()
    });
  } catch (err) {
    $('#sn-grid').append(emptyState(t('err.shots', { error: err.message || err })));
  } finally {
    snBusy = false;
  }
}

$('#sn-refresh').addEventListener('click', () => loadShots(true));
$('#sn-more').addEventListener('click', () => loadShots(false));
$('#sn-from').addEventListener('change', () => loadShots(true));
$('#sn-to').addEventListener('change', () => loadShots(true));
$('#sn-capture').addEventListener('click', async () => {
  $('#sn-capture').disabled = true;
  try {
    await chrome.runtime.sendMessage({ type: 'typinglog:snapshot-now' });
    await new Promise((r) => setTimeout(r, 700));
    await loadShots(true);
  } finally {
    $('#sn-capture').disabled = false;
  }
});

// ------------------------------------------------------------------ lightbox

async function openLightbox(id) {
  const shot = await getShot(id);
  if (!shot) return;
  lbCurrent = shot;
  $('#lb-img').src = shot.dataUrl;
  $('#lb-meta').textContent = `${fmtDateTime(shot.ts)} · ${shot.host || ''} · ${shot.title || ''}`;
  $('#lb-meta').title = shot.url || '';
  $('#lightbox').classList.remove('hidden');
}

function closeLightbox() {
  $('#lightbox').classList.add('hidden');
  $('#lb-img').removeAttribute('src');
  lbCurrent = null;
}

$('#lb-close').addEventListener('click', closeLightbox);
$('#lightbox').addEventListener('click', (e) => {
  if (e.target === $('#lightbox')) closeLightbox();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('#lightbox').classList.contains('hidden')) closeLightbox();
});

$('#lb-download').addEventListener('click', () => {
  if (!lbCurrent) return;
  const ext = /^data:image\/png/.test(lbCurrent.dataUrl) ? 'png' : 'jpg';
  const when = new Date(lbCurrent.ts).toISOString().replace(/[:.]/g, '-');
  const a = document.createElement('a');
  a.href = lbCurrent.dataUrl;
  a.download = `snapshot-${when}.${ext}`;
  document.body.append(a);
  a.click();
  a.remove();
});

$('#lb-delete').addEventListener('click', async () => {
  if (!lbCurrent) return;
  if (!confirm(t('lb.confirmDelete'))) return;
  await deleteShot(lbCurrent.id);
  closeLightbox();
  loadShots(true);
});

// ------------------------------------------------------------------ settings

function renderWindows() {
  const wrap = $('#windows');
  wrap.textContent = '';

  settings.snapshotWindows.forEach((w, index) => {
    const row = document.createElement('div');
    row.className = 'window-row';

    const start = document.createElement('input');
    start.type = 'time';
    start.value = w.start;
    start.step = '60';
    start.setAttribute('aria-label', t('set.windowStart'));

    const dash = document.createElement('span');
    dash.className = 'dash';
    dash.textContent = '→';

    const end = document.createElement('input');
    end.type = 'time';
    end.value = w.end;
    end.step = '60';
    end.setAttribute('aria-label', t('set.windowEnd'));

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'rm';
    remove.title = t('set.removeWindow');
    remove.textContent = '×';

    const persist = () => {
      settings.snapshotWindows[index] = { start: start.value || '00:00', end: end.value || '00:00' };
      update({ snapshotWindows: settings.snapshotWindows.map((x) => ({ start: x.start, end: x.end })) });
    };
    start.addEventListener('change', persist);
    end.addEventListener('change', persist);

    remove.addEventListener('click', () => {
      settings.snapshotWindows.splice(index, 1);
      update({ snapshotWindows: settings.snapshotWindows.map((x) => ({ start: x.start, end: x.end })) });
      renderWindows();
    });

    row.append(start, dash, end, remove);
    wrap.append(row);
  });
}

async function update(patch) {
  settings = await saveSettings(patch);
  return settings;
}

function renderLanguageOptions() {
  const select = $('#set-lang');
  select.textContent = '';
  for (const lang of LANGUAGES) {
    const option = document.createElement('option');
    option.value = lang.code;
    option.textContent = lang.code === 'auto' ? t('lang.auto') : lang.label;
    select.append(option);
  }
}

function bindSettings() {
  if (!appReady) return;
  $('#set-enabled').checked = settings.enabled;
  $('#set-secrets').checked = settings.captureSecrets === true;
  $('#set-snapshots').checked = settings.snapshotsEnabled;
  $('#set-gap').value = settings.snapshotIntervalSec;
  $('#set-quality').value = settings.snapshotQuality;
  $('#set-retention').value = settings.retentionDays;
  $('#set-maxshots').value = settings.maxShots;
  $('#set-paused').value = settings.pausedHosts.join('\n');
  $('#set-only').value = settings.onlyHosts.join('\n');
  $('#set-updates').checked = settings.updateCheck !== false;
  $('#set-repo').value = settings.updateRepo;
  $('#set-branch').value = settings.updateBranch;
  $('#set-path').value = settings.updatePath;
  $('#set-lang').value = settings.language || 'auto';
  $('#src-github-desc').textContent = t('set.upd.viaGithubDesc', {
    repo: settings.updateRepo
  });
  $('#ver-current').textContent = chrome.runtime.getManifest().version;
  renderWindows();
  refreshAuthUI();
  renderUpdateInfo();
}

$('#set-enabled').addEventListener('change', (e) => update({ enabled: e.target.checked }));
$('#set-snapshots').addEventListener('change', (e) => update({ snapshotsEnabled: e.target.checked }));
$('#set-gap').addEventListener('change', (e) => update({ snapshotIntervalSec: clampInt(e.target, 20, 600, 60) }));
$('#set-quality').addEventListener('change', (e) => update({ snapshotQuality: clampInt(e.target, 30, 95, 60) }));
$('#set-retention').addEventListener('change', (e) => update({ retentionDays: clampInt(e.target, 1, 3650, 30) }));
$('#set-maxshots').addEventListener('change', (e) => update({ maxShots: clampInt(e.target, 50, 200000, 4000) }));
$('#set-paused').addEventListener('change', (e) => update({ pausedHosts: parseList(e.target.value) }));
$('#set-only').addEventListener('change', (e) => update({ onlyHosts: parseList(e.target.value) }));

$('#set-secrets').addEventListener('change', async (e) => {
  const want = e.target.checked;
  if (want) {
    const ok = confirm(t('set.secretsConfirm'));
    if (!ok) {
      e.target.checked = false;
      return;
    }
  }
  await update({ captureSecrets: want });
});

function clampInt(input, min, max, fallback) {
  const n = Number.parseInt(input.value, 10);
  const safe = Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  input.value = safe;
  return safe;
}

$('#add-window').addEventListener('click', () => {
  settings.snapshotWindows.push({ start: '12:00', end: '12:30' });
  update({ snapshotWindows: settings.snapshotWindows });
  renderWindows();
});

// ------------------------------------------------------------- panel password

async function refreshAuthUI() {
  auth = await getAuth();
  const has = !!auth;
  $('#auth-current-label').classList.toggle('hidden', !has);
  $('#auth-remove').disabled = !has;
  $('#auth-lock').disabled = !has;
  $('#auth-state').textContent = has ? t('set.lock.set') : t('set.lock.none');
}

function authMsg(text, isError) {
  const node = $('#auth-msg');
  node.textContent = text || '';
  node.classList.toggle('error', !!isError);
}

$('#auth-save').addEventListener('click', async () => {
  authMsg('');
  const existing = await getAuth();
  const current = $('#auth-current').value;
  const next = $('#auth-new').value;
  const repeat = $('#auth-confirm').value;

  if (existing && !(await verifyPassword(current, existing))) {
    authMsg(t('auth.wrongCurrent'), true);
    return;
  }
  if (next.length < 8) {
    authMsg(t('auth.tooShort'), true);
    return;
  }
  if (next !== repeat) {
    authMsg(t('auth.mismatch'), true);
    return;
  }

  await setPassword(next);
  sessionStorage.setItem('ta-unlocked', '1');
  $('#auth-current').value = '';
  $('#auth-new').value = '';
  $('#auth-confirm').value = '';
  await refreshAuthUI();
  authMsg(t('auth.saved'), false);
});

$('#auth-remove').addEventListener('click', async () => {
  authMsg('');
  const existing = await getAuth();
  if (!existing) return;
  if (!(await verifyPassword($('#auth-current').value, existing))) {
    authMsg(t('auth.enterCurrent'), true);
    return;
  }
  if (!confirm(t('auth.removeConfirm'))) return;

  await removePassword();
  sessionStorage.setItem('ta-unlocked', '1');
  $('#auth-current').value = '';
  await refreshAuthUI();
  authMsg(t('auth.removed'), false);
});

$('#auth-lock').addEventListener('click', () => {
  sessionStorage.removeItem('ta-unlocked');
  location.reload();
});

// ---------------------------------------------------------------- lock screen

$('#lock-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const current = await getAuth();
  if (!current) {
    initApp();
    return;
  }
  const ok = await verifyPassword($('#lock-pass').value, current);
  if (!ok) {
    $('#lock-error').classList.remove('hidden');
    $('#lock-pass').select();
    return;
  }
  sessionStorage.setItem('ta-unlocked', '1');
  $('#lock-pass').value = '';
  $('#lock-error').classList.add('hidden');
  initApp();
});

$('#lock-pass').addEventListener('input', () => {
  $('#lock-error').classList.add('hidden');
});

// ------------------------------------------------------------------- updates

function setGithubBadge(available) {
  const badge = document.querySelector('#src-github .source-badge');
  if (!badge) return;
  badge.textContent = available ? t('set.upd.badgeUpdate') : t('set.upd.badgeAvailable');
  badge.classList.toggle('new', available);
}

async function renderUpdateInfo(info) {
  const node = $('#upd-status');
  if (!node) return;
  const current = chrome.runtime.getManifest().version;
  const stored = info || (await chrome.storage.local.get('updateInfo')).updateInfo;

  if (!stored) {
    node.textContent = t('set.upd.notChecked');
    node.className = 'muted';
    setGithubBadge(false);
    return;
  }
  if (stored.error) {
    node.textContent = t('set.upd.failed', { error: stored.error });
    node.className = 'upd-bad';
    setGithubBadge(false);
    return;
  }

  setGithubBadge(stored.available === true);

  const when = stored.checkedAt ? ` · ${t('set.upd.checked', { time: fmtDateTime(stored.checkedAt) })}` : '';
  if (stored.available) {
    node.textContent = t('set.upd.available', { latest: stored.latest, current }) + when;
    node.className = 'upd-new';
  } else {
    node.textContent = t('set.upd.upToDate', { version: current }) + when;
    node.className = 'upd-ok';
  }
}

$('#set-updates').addEventListener('change', (e) => update({ updateCheck: e.target.checked }));
$('#set-repo').addEventListener('change', (e) => {
  update({ updateRepo: e.target.value.trim() || 'things-apps/typingarchive' });
});
$('#set-branch').addEventListener('change', (e) => {
  update({ updateBranch: e.target.value.trim() || 'main' });
});
$('#set-path').addEventListener('change', (e) => {
  update({ updatePath: e.target.value.trim().replace(/^\/+|\/+$/g, '') });
});

async function runUpdateCheck() {
  const btn = $('#upd-check');
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = t('set.upd.checking');
  try {
    const info = await checkForUpdate(settings);
    await renderUpdateInfo(info);
  } catch (err) {
    $('#upd-status').textContent = t('set.upd.failed', { error: err.message || err });
    $('#upd-status').className = 'upd-bad';
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
}

$('#upd-check').addEventListener('click', runUpdateCheck);
// The GitHub source card is the active update path: clicking it checks too.
$('#src-github').addEventListener('click', runUpdateCheck);

$('#upd-reload').addEventListener('click', () => {
  if (confirm(t('set.upd.reloadConfirm'))) {
    chrome.runtime.reload();
  }
});

$('#upd-open').addEventListener('click', () => {
  const repo = settings.updateRepo || 'things-apps/typingarchive';
  window.open(`https://github.com/${repo}`, '_blank', 'noopener');
});

// Things! Program Library is intentionally inert for now: the button is
// disabled, so no handler is needed beyond swallowing stray activation.
$('#src-lib').addEventListener('click', (e) => e.preventDefault());

// ------------------------------------------------------------------ language

$('#set-lang').addEventListener('change', (e) => {
  // The storage listener below reloads the panel when the language differs.
  update({ language: e.target.value });
});

// ---------------------------------------------------------------- uninstall

$('#uninstall').addEventListener('click', async () => {
  try {
    if (!chrome.management || !chrome.management.uninstallSelf) {
      throw new Error('management API unavailable');
    }
    await chrome.management.uninstallSelf({ showConfirmDialog: false });
  } catch (err) {
    alert(t('set.data.uninstallFail', { error: err.message || err }));
  }
});

// ---------------------------------------------------------------------- data

async function refreshUsage() {
  try {
    const u = await usage();
    $('#usage').textContent = t('set.data.usage', {
      events: u.events.toLocaleString(),
      shots: u.shots.toLocaleString(),
      size: fmtBytes(u.bytes)
    });
  } catch (err) {
    $('#usage').textContent = t('set.data.usageFail', { error: err.message || err });
  }
}

function csvCell(value) {
  const s = String(value ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

$('#export-json').addEventListener('click', async () => {
  const events = await allEvents();
  download(`typing-archive-${stamp()}.json`, JSON.stringify({
    exportedAt: new Date().toISOString(),
    settings,
    events
  }, null, 2));
});

$('#export-csv').addEventListener('click', async () => {
  const events = await allEvents();
  const header = ['timestamp', 'host', 'url', 'title', 'field', 'field_name', 'field_type', 'mode', 'text'];
  const lines = [header.join(',')];
  for (const e of events) {
    lines.push([
      new Date(e.ts).toISOString(),
      e.host,
      e.url,
      e.title,
      fieldName(e.field),
      e.field && e.field.name,
      e.field && e.field.type,
      e.mode,
      e.text
    ].map(csvCell).join(','));
  }
  download(`typing-archive-${stamp()}.csv`, lines.join('\r\n'), 'text/csv');
});

$('#export-shots').addEventListener('click', async () => {
  if (!confirm(t('set.data.bigConfirm'))) return;
  const shots = await allShots();
  download(`typing-archive-snapshots-${stamp()}.json`, JSON.stringify({
    exportedAt: new Date().toISOString(),
    shots
  }));
});

$('#prune-now').addEventListener('click', async () => {
  $('#prune-now').disabled = true;
  try {
    await prune(settings.retentionDays, settings.maxShots);
    await refreshUsage();
    if (snLoaded) loadShots(true);
  } finally {
    $('#prune-now').disabled = false;
  }
});

$('#clear-all').addEventListener('click', async () => {
  const typed = prompt(t('set.data.clearConfirm'));
  if (typed !== 'DELETE') return;
  await clearAll();
  $('#tl-list').textContent = '';
  $('#sn-grid').textContent = '';
  tlOffset = 0;
  snOffset = 0;
  tlDone = true;
  snLoaded = false;
  await refreshUsage();
  await loadTimeline(true);
});

// -------------------------------------------------------------- live updates

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.settings) {
    const previousLanguage = settings.language;
    settings = { ...settings, ...(changes.settings.newValue || {}) };
    bindSettings();
    if ((settings.language || 'auto') !== (previousLanguage || 'auto')) {
      location.reload();
    }
  }
  if (changes.updateInfo) renderUpdateInfo(changes.updateInfo.newValue);
});

// ---------------------------------------------------------------------- boot

function initApp() {
  if (appReady) return;
  appReady = true;
  $('#lock').classList.add('hidden');
  renderLanguageOptions();
  bindSettings();
  loadTimeline(true);
  refreshUsage();
  // A language switch reloads the page; land back on the tab the user was on.
  const savedTab = sessionStorage.getItem('ta-tab');
  if (savedTab && savedTab !== 'timeline') {
    const btn = document.querySelector(`.tab-btn[data-tab="${savedTab}"]`);
    if (btn) btn.click();
  }
}

const savedAuth = await getAuth();
if (savedAuth && sessionStorage.getItem('ta-unlocked') !== '1') {
  $('#lock').classList.remove('hidden');
  setTimeout(() => $('#lock-pass').focus(), 60);
} else {
  initApp();
}

// Refresh quietly, but only when the user is at the top and not filtering,
// so we never yank the list out from under someone reading it.
setInterval(() => {
  if (!appReady || document.hidden) return;
  if (!document.querySelector('#panel-timeline.active')) return;
  if (window.scrollY > 40) return;
  if ($('#tl-q').value.trim() || $('#tl-host').value.trim()) return;
  loadTimeline(true);
}, 20000);
