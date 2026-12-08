/**
 * IndexedDB layer shared by the service worker, popup and options page.
 * Everything is stored locally in the extension's own origin. There is no
 * fetch/XHR/WebSocket call anywhere in this project.
 */

const DB_NAME = 'typing-archive';
const VERSION = 1;

let dbPromise = null;

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, VERSION);
    open.onupgradeneeded = () => {
      const db = open.result;
      if (!db.objectStoreNames.contains('events')) {
        const st = db.createObjectStore('events', { keyPath: 'id' });
        st.createIndex('ts', 'ts', { unique: false });
        st.createIndex('host', 'host', { unique: false });
      }
      if (!db.objectStoreNames.contains('shots')) {
        const st = db.createObjectStore('shots', { keyPath: 'id' });
        st.createIndex('ts', 'ts', { unique: false });
      }
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
    open.onblocked = () => reject(new Error('Database upgrade blocked by another open tab.'));
  }).catch((err) => {
    dbPromise = null;
    throw err;
  });
  return dbPromise;
}

function request(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function finished(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('aborted'));
  });
}

function tsRange(from, to) {
  const lo = Number.isFinite(from) ? from : 0;
  const hi = Number.isFinite(to) ? to : Number.MAX_SAFE_INTEGER;
  return IDBKeyRange.bound(lo, hi);
}

/**
 * Walk a ts index newest-first, applying an in-memory filter.
 * Used for both events and shots so pagination stays consistent.
 */
async function scan(storeName, opts = {}) {
  const {
    from = 0,
    to = Number.MAX_SAFE_INTEGER,
    limit = Infinity,
    offset = 0,
    filter = null,
    direction = 'prev'
  } = opts;

  const db = await openDB();
  const out = [];
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const index = tx.objectStore(storeName).index('ts');
    const cursorReq = index.openCursor(tsRange(from, to), direction);
    let skipped = 0;

    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (!cursor) return resolve(out);
      const value = cursor.value;
      if (!filter || filter(value)) {
        if (skipped < offset) {
          skipped += 1;
        } else {
          out.push(value);
          if (out.length >= limit) return resolve(out);
        }
      }
      cursor.continue();
    };
    cursorReq.onerror = () => reject(cursorReq.error);
  });
}

export async function addEvent(event) {
  const db = await openDB();
  const tx = db.transaction('events', 'readwrite');
  tx.objectStore('events').put(event);
  await finished(tx);
  return event;
}

export async function addShot(shot) {
  const db = await openDB();
  const tx = db.transaction('shots', 'readwrite');
  tx.objectStore('shots').put(shot);
  await finished(tx);
  return shot;
}

function matchesEvent(e, { host = '', query = '' } = {}) {
  if (host && e.host !== host) return false;
  if (!query) return true;
  const q = query.toLowerCase();
  return (
    String(e.text || '').toLowerCase().includes(q) ||
    String(e.title || '').toLowerCase().includes(q) ||
    String(e.host || '').toLowerCase().includes(q) ||
    String(e.url || '').toLowerCase().includes(q) ||
    String((e.field && e.field.label) || '').toLowerCase().includes(q) ||
    String((e.field && e.field.name) || '').toLowerCase().includes(q)
  );
}

export function listEvents(opts = {}) {
  const { host = '', query = '', ...rest } = opts;
  return scan('events', { ...rest, filter: (e) => matchesEvent(e, { host, query }) });
}

export async function countEvents(opts = {}) {
  const { host = '', query = '' } = opts;
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('events', 'readonly');
    const index = tx.objectStore('events').index('ts');
    const cursorReq = index.openCursor(tsRange(opts.from ?? 0, opts.to ?? Number.MAX_SAFE_INTEGER), 'prev');
    let n = 0;
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (!cursor) return resolve(n);
      if (matchesEvent(cursor.value, { host, query })) n += 1;
      cursor.continue();
    };
    cursorReq.onerror = () => reject(cursorReq.error);
  });
}

/** Shots are returned without the full-resolution dataUrl to keep the grid light. */
export async function listShots(opts = {}) {
  const rows = await scan('shots', opts);
  return rows.map(({ dataUrl, ...meta }) => meta);
}

export async function countShots(opts = {}) {
  const db = await openDB();
  const index = db.transaction('shots', 'readonly').objectStore('shots').index('ts');
  return request(index.count(tsRange(opts.from ?? 0, opts.to ?? Number.MAX_SAFE_INTEGER)));
}

export async function getShot(id) {
  const db = await openDB();
  return request(db.transaction('shots', 'readonly').objectStore('shots').get(id));
}

export async function deleteShot(id) {
  const db = await openDB();
  const tx = db.transaction('shots', 'readwrite');
  tx.objectStore('shots').delete(id);
  await finished(tx);
}

export function allEvents() {
  return scan('events', { limit: Infinity, direction: 'next' });
}

export function allShots() {
  return scan('shots', { limit: Infinity, direction: 'next' });
}

export async function clearAll() {
  const db = await openDB();
  const tx = db.transaction(['events', 'shots'], 'readwrite');
  tx.objectStore('events').clear();
  tx.objectStore('shots').clear();
  await finished(tx);
}

async function deleteWhere(storeName, predicate) {
  const db = await openDB();
  const tx = db.transaction(storeName, 'readwrite');
  const store = tx.objectStore(storeName);
  const cursorReq = store.index('ts').openCursor();
  cursorReq.onsuccess = () => {
    const cursor = cursorReq.result;
    if (!cursor) return;
    if (predicate(cursor.value)) cursor.delete();
    cursor.continue();
  };
  await finished(tx);
}

/** Drop entries older than the retention window and cap the shot count. */
export async function prune(retentionDays = 30, maxShots = 4000) {
  const cutoff = Date.now() - Math.max(1, retentionDays) * 864e5;
  await deleteWhere('events', (e) => e.ts < cutoff);
  await deleteWhere('shots', (s) => s.ts < cutoff);

  const db = await openDB();
  const total = await request(db.transaction('shots', 'readonly').objectStore('shots').count());
  if (total > maxShots) {
    const excess = total - maxShots;
    const tx = db.transaction('shots', 'readwrite');
    const cursorReq = tx.objectStore('shots').index('ts').openCursor(null, 'next');
    let deleted = 0;
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (!cursor || deleted >= excess) return;
      cursor.delete();
      deleted += 1;
      cursor.continue();
    };
    await finished(tx);
  }
}

export async function usage() {
  const [events, shots, estimate] = await Promise.all([
    countEvents({}),
    countShots({}),
    navigator.storage && navigator.storage.estimate
      ? navigator.storage.estimate().catch(() => ({}))
      : Promise.resolve({})
  ]);
  return { events, shots, bytes: estimate.usage || 0, quota: estimate.quota || 0 };
}
