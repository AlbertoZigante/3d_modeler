/**
 * tests/auth.integration.test.mjs — the sign-in flow over REAL HTTP against a running API configured for local testing:
 *   api:  AUTH_PROVIDER=local LOCAL_USERS=alberto:alberto-local-2026 JWT_SECRET=<32+ chars> USER_AUTH_REQUIRED=true
 *         uvicorn app.main:app --port 8000
 *   here: $env:API_URL="http://localhost:8000"; node tests/auth.integration.test.mjs     (SKIP without API_URL)
 */
import { createHttp } from '../src/api/http.js';
import { createSession } from '../src/auth/session.js';
import { createAuthService } from '../src/auth/service.js';

const API_URL = process.env.API_URL;
if (!API_URL) { console.log('SKIP: set API_URL to run the auth end-to-end test.'); process.exit(0); }
let pass = 0, fail = 0;
const check = (name, ok) => { ok ? pass++ : (fail++, console.error('  FAIL:', name)); };
const store = new Map();
const session = createSession({ storage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) } });
const http = createHttp({ baseUrl: API_URL, getToken: () => session.get()?.token ?? null });
const api = {
  getAuthConfig: () => http.request('/v1/auth/config'),
  login: (username, password) => http.request('/v1/auth/login', { method: 'POST', body: { username, password } }),
  getMe: () => http.request('/v1/auth/me'),
  logout: (token) => http.request('/v1/auth/logout', { method: 'POST', token }),
};
const auth = createAuthService({ session, api });
const codeOf = async (p) => { try { await p; return 'ok'; } catch (e) { return e.code; } };
const bom = () => http.request('/v1/bom', { method: 'POST', body: { panels: [] } });

await auth.init();
check('API says sign-in is required (local provider)', auth.getConfig()?.loginRequired === true && auth.getConfig()?.loginAvailable === true);
check('the catalog is public (the modeller is free)', Array.isArray(await http.request('/v1/catalog/materials')));
check('service call without a session -> 401 unauthorized', (await codeOf(bom())) === 'unauthorized');
check('wrong password -> invalid_credentials', (await codeOf(auth.signIn('alberto', 'nope'))) === 'invalid_credentials');
await auth.signIn('alberto', process.env.TEST_PASSWORD ?? 'alberto-local-2026');
check('signed in as alberto', auth.getUser()?.name === 'alberto' && auth.canUseApi());
check('service call with the session works', (await codeOf(bom())) === 'ok');
check('/me confirms the session', (await api.getMe()).kind === 'user');
const me = await api.getMe();
if (me.plan !== null) check('API reports the plan and roles of the user (entitlements on)', me.plan === 'pro' && me.roles.includes('admin'));
const oldToken = auth.getAccessToken();
auth.signOut();
check('after sign-out the service is closed again', (await codeOf(bom())) === 'unauthorized');
await new Promise((r) => setTimeout(r, 300)); // the server-side logout is fire-and-forget
check('the signed-out token is dead on the SERVER too (token_revoked)', (await codeOf(http.request('/v1/bom', { method: 'POST', body: { panels: [] }, token: oldToken }))) === 'token_revoked');

console.log(`auth.integration: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
