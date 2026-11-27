/**
 * auth/session.js — where the signed-in session lives. Pure apart from the injected storage / clock, so it is
 * tested in plain node.
 *
 * The session is { token, user: { id, name }, expiresAt }. It is kept in sessionStorage: it survives navigating
 * between the app's pages (index / modeller / dashboard) in the SAME tab and disappears when the tab closes. Not
 * localStorage on purpose: a token there outlives the tab and is readable by any script of the origin for days.
 * (A real identity service can move this to an httpOnly cookie: only this file and auth/service.js change.)
 */
const KEY = 'dm_auth';
const SKEW_MS = 5000; // a token that expires within 5 s is already treated as expired

function browserStorage() {
  try { return globalThis.sessionStorage ?? null; } catch { return null; } // blocked storage (private mode): memory only
}

export function createSession({ storage = browserStorage(), now = () => Date.now() } = {}) {
  let memory = null; // used when storage is unavailable
  const listeners = new Set();
  let expiryTimer = null;

  const read = () => {
    try {
      const raw = storage ? storage.getItem(KEY) : null;
      return raw ? JSON.parse(raw) : memory;
    } catch { return memory; }
  };
  const write = (value) => {
    memory = value;
    try {
      if (!storage) return;
      if (value) storage.setItem(KEY, JSON.stringify(value)); else storage.removeItem(KEY);
    } catch { /* storage full / blocked: memory copy still works for this page */ }
  };
  const emit = () => listeners.forEach((cb) => { try { cb(); } catch (err) { console.error('[auth] listener failed', err); } });

  function scheduleExpiry(s) {
    clearTimeout(expiryTimer);
    if (!s) return;
    const ms = Math.min(s.expiresAt - SKEW_MS - now(), 2 ** 31 - 1);
    expiryTimer = setTimeout(() => get(), Math.max(ms, 0) + 50); // get() notices the expiry and signs out
    expiryTimer.unref?.();
  }

  function get() {
    const s = read();
    if (!s) return null;
    const valid = typeof s.token === 'string' && s.token && s.user?.id && Number.isFinite(s.expiresAt);
    if (!valid || s.expiresAt - SKEW_MS <= now()) { clear(); return null; }
    return s;
  }

  function set({ token, user, expiresIn }) {
    const s = { token, user: { id: String(user.id), name: String(user.name ?? user.id) }, expiresAt: now() + expiresIn * 1000 };
    write(s);
    scheduleExpiry(s);
    emit();
  }

  function clear() {
    const had = read() !== null;
    write(null);
    scheduleExpiry(null);
    if (had) emit();
  }

  return { get, set, clear, subscribe(cb) { listeners.add(cb); return () => listeners.delete(cb); } };
}
