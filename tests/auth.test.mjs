/**
 * tests/auth.test.mjs — src/auth/session.js + src/auth/service.js (plain node, fake storage / clock / API).
 * Run with: node tests/auth.test.mjs
 */
import { createSession } from '../src/auth/session.js';
import { createAuthService } from '../src/auth/service.js';

let pass = 0, fail = 0;
const check = (name, ok) => { ok ? pass++ : (fail++, console.error('  FAIL:', name)); };
const memStorage = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k), raw: m }; };
const user = { id: 'local:alberto', name: 'alberto' };

console.log('session');
{
  let t = 1_000_000;
  const storage = memStorage();
  const s = createSession({ storage, now: () => t });
  let changes = 0; s.subscribe(() => changes++);
  check('starts empty', s.get() === null);
  s.set({ token: 'tok', user, expiresIn: 3600 });
  check('stores token + user', s.get().token === 'tok' && s.get().user.name === 'alberto');
  check('lives in the storage (survives a page change in the tab)', createSession({ storage, now: () => t }).get()?.token === 'tok');
  check('listeners are told', changes === 1);
  t += 3600_000 - 6000;
  check('valid until 5 s before expiry', s.get() !== null);
  t += 2000; // now 4 s before expiry: inside the 5 s skew
  check('expired within the skew -> signed out', s.get() === null && storage.raw.size === 0);
  check('expiry is announced', changes === 2);
  storage.setItem('dm_auth', '{not json');
  check('corrupt storage is ignored', createSession({ storage, now: () => t }).get() === null);
  storage.setItem('dm_auth', JSON.stringify({ token: 'x', user: {}, expiresAt: t + 99999 }));
  check('incomplete session is ignored', createSession({ storage, now: () => t }).get() === null);
  const broken = createSession({ storage: { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() {} }, now: () => t });
  broken.set({ token: 'm', user, expiresIn: 60 });
  check('blocked storage falls back to memory', broken.get()?.token === 'm');
}

console.log('service');
{
  const calls = [];
  const api = {
    getAuthConfig: async () => { calls.push('config'); return { provider: 'local', loginAvailable: true, loginRequired: true }; },
    login: async (u, p) => {
      calls.push('login');
      if (p !== 'good') { const e = new Error('no'); e.code = 'invalid_credentials'; throw e; }
      return { accessToken: 'jwt-1', expiresIn: 3600, user };
    },
    getMe: async () => { calls.push('me'); if (api.meFails) { const e = new Error('x'); e.code = 'token_expired'; throw e; } return { id: user.id, kind: 'user' }; },
  };
  const session = createSession({ storage: memStorage() });
  const auth = createAuthService({ session, api });

  check('unknown config never blocks', auth.needsSignIn() === false && auth.isRequired() === null && auth.canUseApi());
  await auth.init(); await auth.init();
  check('init loads the config once', calls.filter((c) => c === 'config').length === 1);
  check('sign-in required and nobody signed in -> needsSignIn', auth.needsSignIn() && !auth.canUseApi() && auth.getAccessToken() === null);

  let changed = 0; auth.onChange(() => changed++);
  let rejected = null; try { await auth.signIn('alberto', 'bad'); } catch (e) { rejected = e; }
  check('wrong password: error code kept, still signed out', rejected?.code === 'invalid_credentials' && !auth.isSignedIn());
  const who = await auth.signIn('alberto', 'good');
  check('sign-in stores the session', who.name === 'alberto' && auth.getAccessToken() === 'jwt-1' && auth.canUseApi() && changed >= 1);

  auth.signOut();
  check('sign-out clears the token', auth.getAccessToken() === null && auth.needsSignIn());

  await auth.signIn('alberto', 'good');
  check('401 invalid_token ends the session', auth.handleAuthError({ code: 'invalid_token' }) === true && !auth.isSignedIn());
  check('other errors do not touch the session', (await auth.signIn('alberto', 'good'), auth.handleAuthError({ code: 'rate_limited' })) === false && auth.isSignedIn());

  // stored session checked at startup
  const stored = createSession({ storage: memStorage() });
  stored.set({ token: 'old', user, expiresIn: 3600 });
  api.meFails = true;
  const auth2 = createAuthService({ session: stored, api });
  await auth2.init();
  check('a stored session the API rejects is dropped at startup', !auth2.isSignedIn());

  // API without login required (open dev mode)
  const open = createAuthService({ session: createSession({ storage: memStorage() }), api: { ...api, getAuthConfig: async () => ({ provider: 'none', loginAvailable: false, loginRequired: false }) } });
  await open.init();
  check('login not required: the features stay usable signed out', !open.needsSignIn() && open.canUseApi() && open.isRequired() === false);

  // API unreachable at startup
  const down = createAuthService({ session: createSession({ storage: memStorage() }), api: { ...api, getAuthConfig: async () => { throw new Error('down'); } } });
  await down.init();
  check('config unreachable: unknown, not blocking', down.getConfig() === null && !down.needsSignIn());
  check('a 401 later flips it to "sign-in required"', (down.handleAuthError({ code: 'unauthorized' }), down.needsSignIn()));
}

console.log('server-side authorization');
{
  const logouts = [];
  const api = {
    getAuthConfig: async () => ({ provider: 'local', loginAvailable: true, loginRequired: true }),
    login: async () => ({ accessToken: 'jwt-A', expiresIn: 3600, user }),
    logout: async (token) => { logouts.push(token); },
    getMe: async () => ({ id: user.id, kind: 'user', plan: 'free', roles: ['admin'], features: ['bom'], quotas: [{ feature: 'nesting', limit: 5, remaining: 3, resetsInS: 100 }] }),
  };
  const auth = createAuthService({ session: createSession({ storage: memStorage() }), api });
  await auth.init();
  check('no profile while signed out', auth.getProfile() === null && !auth.hasRole('admin'));
  await auth.signIn('alberto', 'x');
  await auth.refreshProfile();
  check('profile (plan, quotas) after sign-in', auth.getProfile().plan === 'free' && auth.getProfile().quotas[0].remaining === 3);
  check('roles come from the profile', auth.hasRole('admin') && !auth.hasRole('root'));
  auth.signOut();
  await Promise.resolve();
  check('sign-out ends the session ON THE SERVER with the token it just cleared', logouts.length === 1 && logouts[0] === 'jwt-A');
  check('and drops the profile', auth.getProfile() === null && auth.getAccessToken() === null);
  await auth.signIn('alberto', 'x');
  check('token_revoked ends the session like an expired one', auth.handleAuthError({ code: 'token_revoked' }) === true && !auth.isSignedIn());
  const failing = createAuthService({ session: createSession({ storage: memStorage() }), api: { ...api, logout: async () => { throw new Error('offline'); } } });
  await failing.signIn('a', 'b');
  let threw = false; try { failing.signOut(); await new Promise((r) => setTimeout(r, 0)); } catch { threw = true; }
  check('an offline logout never breaks the local sign-out', !threw && !failing.isSignedIn());
}

console.log(`auth.test: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
