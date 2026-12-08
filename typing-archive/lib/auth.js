/**
 * Control-panel lock.
 *
 * Only a salted PBKDF2-SHA256 hash is stored, never the password itself.
 * This gates the UI; it does not encrypt the IndexedDB archive. See README.
 */

const KEY = 'panelAuth';
const ITERATIONS = 240000;

function toB64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function fromB64(value) {
  const binary = atob(String(value || ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function derive(password, salt, iterations) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    key,
    256
  );
  return new Uint8Array(bits);
}

export async function getAuth() {
  const { panelAuth } = await chrome.storage.local.get(KEY);
  return panelAuth && panelAuth.hash ? panelAuth : null;
}

export async function setPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(password, salt, ITERATIONS);
  await chrome.storage.local.set({
    [KEY]: {
      algorithm: 'PBKDF2-SHA256',
      iterations: ITERATIONS,
      salt: toB64(salt),
      hash: toB64(hash),
      createdAt: Date.now()
    }
  });
}

export async function verifyPassword(password, auth) {
  if (!auth || !auth.hash || !auth.salt) return false;
  const hash = await derive(password, fromB64(auth.salt), Number(auth.iterations) || ITERATIONS);
  const expected = fromB64(auth.hash);
  if (hash.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < hash.length; i += 1) diff |= hash[i] ^ expected[i];
  return diff === 0;
}

export async function removePassword() {
  await chrome.storage.local.remove(KEY);
}
