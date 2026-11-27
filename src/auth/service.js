/**
 * auth/service.js — the sign-in state of the app, behind a small interface so the identity service can change
 * without touching the rest of the modeller.
 *
 * `api` is the ADAPTER to whatever signs people in:
 *   getAuthConfig()            -> { provider, loginAvailable, loginRequired }   (public)
 *   login(username, password)  -> { accessToken, expiresIn, user: { id, name } }
 *   getMe()                    -> { id, kind }   (validates the stored token)
 * Today it is this repo's API (api/client.js: development provider, POST /v1/auth/login). A real service
 * (Supabase, Auth0, ...) is another adapter with the same three functions; callers only use what is returned here.
 *
 * Rules the rest of the app relies on:
 *   - the modeller itself is free: `needsSignIn()` is only true when the API says sign-in is required AND there is
 *     no valid session; it concerns the API-backed features (cut list, nesting, hardware, assembly)
 *   - an unknown configuration (API unreachable) never blocks the UI: the normal error path reports it
 */
const SESSION_ERRORS = new Set(['unauthorized', 'invalid_token', 'token_expired']);

export function createAuthService({ session, api }) {
  let config = null; // { provider, loginAvailable, loginRequired } | null = unknown
  let ready = null;
  const listeners = new Set();
  const emit = () => listeners.forEach((cb) => { try { cb(); } catch (err) { console.error('[auth] listener failed', err); } });
  session.subscribe(emit);

  async function loadConfig() {
    try { config = await api.getAuthConfig(); } catch { config = null; }
    emit();
    return config;
  }

  async function validate() {
    if (!session.get()) return;
    try { await api.getMe(); } catch (err) { if (SESSION_ERRORS.has(err?.code)) session.clear(); }
  }

  const isSignedIn = () => session.get() !== null;

  return {
    /** Loads the sign-in configuration and checks a stored session once. Safe to call many times. */
    init() { ready ??= (async () => { await loadConfig(); await validate(); })(); return ready; },
    getConfig: () => config,
    /** Token for the transport (api/client.js setAuthTokenProvider). */
    getAccessToken: () => session.get()?.token ?? null,
    isSignedIn,
    getUser: () => session.get()?.user ?? null,
    /** true = the API requires sign-in, false = it does not, null = unknown. */
    isRequired: () => (config ? Boolean(config.loginRequired) : null),
    needsSignIn: () => config?.loginRequired === true && !isSignedIn(),
    canUseApi() { return !this.needsSignIn(); },
    async signIn(username, password) {
      const res = await api.login(username, password);
      session.set({ token: res.accessToken, user: res.user, expiresIn: res.expiresIn });
      return session.get().user;
    },
    signOut() { session.clear(); },
    /** A service call answered 401: the session is gone. Returns true when it was a sign-in problem. */
    handleAuthError(err) {
      if (!SESSION_ERRORS.has(err?.code)) return false;
      session.clear();
      config = { ...(config ?? { provider: 'none', loginAvailable: false }), loginRequired: true };
      emit();
      return true;
    },
    onChange(cb) { listeners.add(cb); return () => listeners.delete(cb); },
  };
}
