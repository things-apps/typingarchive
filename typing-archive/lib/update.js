/**
 * GitHub update check.
 *
 * This is the only outbound request the extension makes: a plain GET of the
 * repo's manifest.json to compare version numbers. No archive data, no
 * identifiers, nothing is uploaded.
 */

export const DEFAULT_REPO = 'things-apps/typingarchive';
export const DEFAULT_BRANCH = 'main';
export const DEFAULT_PATH = 'typing-archive';

export function repoConfig(settings) {
  const s = settings || {};
  return {
    repo: String(s.updateRepo || DEFAULT_REPO).trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\/+$/, ''),
    branch: String(s.updateBranch || DEFAULT_BRANCH).trim() || DEFAULT_BRANCH,
    subpath: String(s.updatePath ?? DEFAULT_PATH).trim().replace(/^\/+|\/+$/g, '')
  };
}

export function manifestUrl(settings) {
  const { repo, branch, subpath } = repoConfig(settings);
  const base = `https://raw.githubusercontent.com/${repo}/${branch}`;
  return subpath ? `${base}/${subpath}/manifest.json` : `${base}/manifest.json`;
}

/** Numeric dotted comparison; tolerates suffixes like 1.2.0-beta. */
export function compareVersions(a, b) {
  const norm = (v) => String(v || '').trim().replace(/^v/i, '').split(/[.+-]/).map((p) => {
    const n = Number.parseInt(p, 10);
    return Number.isFinite(n) ? n : 0;
  });
  const left = norm(a);
  const right = norm(b);
  const len = Math.max(left.length, right.length);
  for (let i = 0; i < len; i += 1) {
    const x = left[i] || 0;
    const y = right[i] || 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}

export async function checkForUpdate(settings) {
  const cfg = repoConfig(settings);
  const current = chrome.runtime.getManifest().version;
  const checkedAt = Date.now();

  let info;
  try {
    const res = await fetch(manifestUrl(cfg), {
      cache: 'no-store',
      headers: { Accept: 'application/json' }
    });
    if (!res.ok) throw new Error(`GitHub returned HTTP ${res.status}`);

    const remote = await res.json();
    const latest = String(remote.version || '').trim();
    if (!latest) throw new Error('Remote manifest has no version field');

    info = {
      ...cfg,
      current,
      latest,
      available: compareVersions(latest, current) > 0,
      checkedAt,
      error: ''
    };
  } catch (err) {
    info = {
      ...cfg,
      current,
      latest: '',
      available: false,
      checkedAt,
      error: String(err && err.message ? err.message : err)
    };
  }

  await chrome.storage.local.set({ updateInfo: info });
  return info;
}
