import { countEvents } from './lib/db.js';
import { getSettings, saveSettings, windowContains } from './lib/settings.js';

const $ = (sel) => document.querySelector(sel);

const settings = await getSettings();
const enabledBox = $('#enabled');
enabledBox.checked = settings.enabled;

let host = '';
let tab = null;
try {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  tab = tabs && tabs[0];
  if (tab && tab.url && /^https?:/i.test(tab.url)) host = new URL(tab.url).hostname;
} catch (_) { /* no tab access */ }

function describeSite() {
  if (host) {
    $('#site').textContent = host;
    $('#siteLabel').textContent = 'on this site';
    return;
  }
  $('#site').textContent = 'this page is not a website';
  $('#siteLabel').textContent = 'on this site';
}

async function renderCounts() {
  const start = new Date();
  start.setHours(0, 0, 0, 0);

  const [today, here] = await Promise.all([
    countEvents({ from: start.getTime(), to: Date.now() }),
    host ? countEvents({ host }) : Promise.resolve(0)
  ]);

  $('#todayCount').textContent = today.toLocaleString();
  $('#siteCount').textContent = here.toLocaleString();
}

function renderSiteButton() {
  const btn = $('#toggleSite');
  if (!host) {
    btn.disabled = true;
    btn.textContent = 'Pause site';
    return;
  }
  const paused = settings.pausedHosts.includes(host);
  btn.textContent = paused ? 'Resume site' : 'Pause site';
  btn.dataset.paused = paused ? '1' : '0';
}

function renderStatus() {
  const recording = settings.snapshotsEnabled && windowContains(new Date(), settings.snapshotWindows);
  $('#status').textContent = !settings.enabled
    ? 'capture paused'
    : recording
      ? 'typing + snapshots active'
      : 'typing only — snapshots idle';

  if (recording && settings.enabled) {
    $('#recRow').classList.remove('hidden');
    $('#recGap').textContent = settings.snapshotIntervalSec;
  } else {
    $('#recRow').classList.add('hidden');
  }
}

enabledBox.addEventListener('change', async () => {
  const next = await saveSettings({ enabled: enabledBox.checked });
  Object.assign(settings, next);
  renderStatus();
});

$('#toggleSite').addEventListener('click', async () => {
  if (!host) return;
  const paused = new Set(settings.pausedHosts);
  if (paused.has(host)) paused.delete(host);
  else paused.add(host);
  const next = await saveSettings({ pausedHosts: Array.from(paused) });
  Object.assign(settings, next);
  renderSiteButton();
});

$('#open').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
  window.close();
});

describeSite();
renderSiteButton();
renderStatus();
renderCounts().catch(() => {});
