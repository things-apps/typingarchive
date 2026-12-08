import { countEvents } from './lib/db.js';
import { getSettings, windowContains } from './lib/settings.js';
import { applyI18n } from './lib/i18n.js';

const $ = (sel) => document.querySelector(sel);

const settings = await getSettings();
const t = applyI18n(settings.language);
const enabled = settings.enabled === true;

// Status pill. Enabling and disabling lives only in the control panel; here it
// is a read-only indicator that doubles as a shortcut into the panel.
const state = $('#state');
state.classList.toggle('enabled', enabled);
state.classList.toggle('disabled', !enabled);
state.querySelector('.tick').textContent = enabled ? '✓' : '✕';
$('#stateLabel').textContent = enabled ? t('popup.enabled') : t('popup.disabled');
state.title = enabled ? t('popup.tipOn') : t('popup.tipOff');
$('#status').textContent = enabled ? t('popup.capturing') : t('popup.paused');

const recording =
  enabled &&
  settings.snapshotsEnabled &&
  windowContains(new Date(), settings.snapshotWindows);

if (recording) {
  $('#recRow').classList.remove('hidden');
  $('#recText').textContent = t('popup.rec', { sec: settings.snapshotIntervalSec });
}

const start = new Date();
start.setHours(0, 0, 0, 0);
countEvents({ from: start.getTime(), to: Date.now() })
  .then((n) => {
    $('#todayCount').textContent = Number(n).toLocaleString();
  })
  .catch(() => {});

const { updateInfo } = await chrome.storage.local.get('updateInfo');
if (updateInfo && updateInfo.available) {
  $('#updateRow').classList.remove('hidden');
}

function openPanel() {
  chrome.runtime.openOptionsPage();
  window.close();
}

state.addEventListener('click', openPanel);
$('#open').addEventListener('click', openPanel);
