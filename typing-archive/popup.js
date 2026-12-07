import { countEvents } from './lib/db.js';
import { getSettings, windowContains } from './lib/settings.js';

const $ = (sel) => document.querySelector(sel);

const settings = await getSettings();
const enabled = settings.enabled === true;

// Status pill. Enabling and disabling lives only in the control panel; here it
// is a read-only indicator that doubles as a shortcut into the panel.
const state = $('#state');
state.classList.toggle('enabled', enabled);
state.classList.toggle('disabled', !enabled);
state.querySelector('.tick').textContent = enabled ? '✓' : '✕';
$('#stateLabel').textContent = enabled ? 'ENABLED' : 'DISABLED';
state.title = enabled
  ? 'Enabled. Open the control panel to turn it off.'
  : 'Disabled. Open the control panel to turn it on.';
$('#status').textContent = enabled ? 'capturing locally' : 'capture paused';

const recording =
  enabled &&
  settings.snapshotsEnabled &&
  windowContains(new Date(), settings.snapshotWindows);

if (recording) {
  $('#recRow').classList.remove('hidden');
  $('#recGap').textContent = settings.snapshotIntervalSec;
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
