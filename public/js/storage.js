/* A page's mode determines its physical keys before state.js reads any settings. */
export function isDemoMode() {
  if (typeof location === 'undefined') return false;
  const value = new URLSearchParams(location.search).get('demo');
  if (value === '0' || value === 'false') return false;
  if (value === '1' || value === 'true') return true;
  return /\.github\.io$/i.test(location.hostname || '');
}

export function storageKey(key) {
  return isDemoMode() ? 'im-demo:' + key : key;
}

// Only unsaved writes shadow localStorage. Successful writes from other tabs remain visible.
const unsaved = new Map();
export function readRaw(key) {
  const name = storageKey(key);
  if (unsaved.has(name)) return unsaved.get(name);
  try {
    return typeof localStorage === 'undefined' ? null : localStorage.getItem(name);
  } catch (_) {
    return null; // Privacy mode can deny access even to the storage getter.
  }
}

export function writeRaw(key, raw) {
  const name = storageKey(key);
  try {
    if (typeof localStorage === 'undefined') {
      unsaved.set(name, raw);
      return;
    }
    localStorage.setItem(name, raw);
    unsaved.delete(name);
  } catch (err) {
    unsaved.set(name, raw);
    throw err;
  }
}

export function removeStored(key) {
  const name = storageKey(key);
  if (typeof localStorage !== 'undefined') localStorage.removeItem(name);
  unsaved.delete(name);
}

export function resetDemoStorage() {
  if (!isDemoMode()) return;
  const prefix = storageKey('');
  const keys = new Set(unsaved.keys());
  for (let i = 0; i < localStorage.length; i++) keys.add(localStorage.key(i));
  for (const name of keys) {
    if (name?.startsWith(prefix)) removeStored(name.slice(prefix.length));
  }
}
