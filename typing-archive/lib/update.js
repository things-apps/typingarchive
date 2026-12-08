/**
 * GitHub update check.
 *
 * Primary source: the repository's latest published release
 * (GET /repos/:owner/:repo/releases/latest). Release tag names are compared
 * with the running manifest version, so "V1.4.0", "v1/4/0" and "1.4.0-beta"
 * all read as 1.4.0.
 *
 * Fallback source: `manifest.json` on the configured branch, used when the
 * repository has no published release or GitHub's API rejects the request.
 *
 * These are the only outbound requests the extension makes: plain GETs of
 * public metadata. No archive data, no identifiers, nothing is uploaded.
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

/** Latest published release (drafts and pre-releases excluded by GitHub). */
export function releaseUrl(settings) {
  const { repo } = repoConfig(settings);
  return `https://api.github.com/repos/${repo}/releases/latest`;
}

export function manifestUrl(settings) {
  const { repo, branch, subpath } = repoConfig(settings);
  const base = `https://raw.githubusercontent.com/${repo}/${branch}`;
  return subpath ? `${base}/${subpath}/manifest.json` : `${base}/manifest.json`;
}

/**
 * Extract a dotted version from a tag or manifest value.
 * "V1.4.0" -> "1.4.0", "v1/4/0" -> "1.4.0", "1.4.0-beta" -> "1.4.0".
 */
export function normalizeVersion(value) {
  const cleaned = String(value || '').trim().replace(/^[vV]/, '').replace(/\//g, '.');
  const match = cleaned.match(/\d+(?:\.\d+){0,3}/);
  return match ? match[0] : '';
}

/** Numeric dotted comparison; tolerates tags like V1.4.0 and 1/4/0. */
export function compareVersions(a, b) {
  const norm = (v) => {
    const value = normalizeVersion(v);
    if (!value) return [0];
    return value.split('.').map((p) => {
      const n = Number.parseInt(p, 10);
      return Number.isFinite(n) ? n : 0;
    });
  };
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

async function fetchLatestRelease(cfg) {
  const res = await fetch(releaseUrl(cfg), {
    cache: 'no-store',
    headers: { Accept: 'application/vnd.github+json' }
  });
  // 404 means the repository has no published, non-draft, non-prerelease
  // release yet. Other statuses (403 rate limit, 5xx) are real errors.
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub releases API returned HTTP ${res.status}`);

  const release = await res.json();
  const tag = String((release && release.tag_name) || '').trim();
  const latest = normalizeVersion(tag);
  if (!latest) throw new Error('Latest release tag has no version number');
  return { latest, tag, htmlUrl: String((release && release.html_url) || '') };
}

async function fetchManifestVersion(cfg) {
  const res = await fetch(manifestUrl(cfg), {
    cache: 'no-store',
    headers: { Accept: 'application/json' }
  });
  if (!res.ok) throw new Error(`GitHub returned HTTP ${res.status}`);

  const remote = await res.json();
  const latest = normalizeVersion(remote && remote.version);
  if (!latest) throw new Error('Remote manifest has no version field');
  return { latest, tag: String((remote && remote.version) || '').trim(), htmlUrl: '' };
}

export async function checkForUpdate(settings) {
  const cfg = repoConfig(settings);
  const current = chrome.runtime.getManifest().version;
  const checkedAt = Date.now();

  let info;
  try {
    let result = null;
    let source = 'release';
    let releaseError = null;

    try {
      result = await fetchLatestRelease(cfg);
    } catch (err) {
      releaseError = err;
    }

    if (!result) {
      source = 'manifest';
      try {
        result = await fetchManifestVersion(cfg);
      } catch (manifestErr) {
        if (releaseError) {
          throw new Error(`${releaseError.message}; manifest fallback: ${manifestErr.message}`);
        }
        throw manifestErr;
      }
    }

    info = {
      ...cfg,
      current,
      latest: result.latest,
      tag: result.tag,
      htmlUrl: result.htmlUrl,
      source,
      available: compareVersions(result.latest, current) > 0,
      checkedAt,
      error: ''
    };
  } catch (err) {
    info = {
      ...cfg,
      current,
      latest: '',
      tag: '',
      htmlUrl: '',
      source: '',
      available: false,
      checkedAt,
      error: String(err && err.message ? err.message : err)
    };
  }

  await chrome.storage.local.set({ updateInfo: info });
  return info;
}
