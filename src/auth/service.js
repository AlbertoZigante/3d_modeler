/**
 * auth/service.js — the sign-in state of the app, behind a small interface so the identity service can change
 * without touching the rest of the modeller.
 *
 * `api` is the ADAPTER to whatever signs people in:
 *   getAuthConfig()            -> { provider, loginAvailable, loginRequired }   (public)
 *   login(username, password)  -> { accessToken, expiresIn, user: { id, name } }
 *   getMe()                    -> { id, kind, plan, roles, features, quotas }   (validates the stored token; plan et al. are
 *                                  null / empty while the API runs without entitlements)
 *   logout(token)              -> void   (optional: ends the session on the server)
 * Today it is this repo's API (api/client.js: development provider, POST /v1/auth/login). A real service
 * (Supabase, Auth0, ...) is another adapter with the same three functions; callers only use what is returned here.
 *
 * Rules the rest of the app relies on:
 *   - the modeller itself is free: `needsSignIn()` is only true when the API says sign-in is required AND there is
 *     no valid session; it concerns the API-backed features (cut list, nesting, hardware, assembly)
 *   - an unknown configuration (API unreachable) never blocks the UI: the normal error path reports it
 */
const SESSION_ERRORS = new Set(['unauthorized', 'invalid_token', 'token_expired', 'token_revoked']);

export function createAuthService({ session, api }) {
  let config = null; // { provider, loginAvailable, loginRequired } | null = unknown
  let profile = null; // what the API says about the signed-in user: plan, roles, features, quotas (null until known)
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
    try { profile = await api.getMe(); } catch (err) { if (SESSION_ERRORS.has(err?.code)) session.clear(); }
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
    /** { plan, roles, features, quotas } of the signed-in user as last reported by the API (null = unknown). */
    getProfile: () => (isSignedIn() ? profile : null),
    /** Re-reads the profile (after using a quota-limited feature, to show what is left). */
    async refreshProfile() { if (isSignedIn()) { try { profile = await api.getMe(); emit(); } catch { /* keep the last one */ } } return profile; },
    hasRole: (role) => Boolean(profile?.roles?.includes(role)) && isSignedIn(),
    /** true = the API requires sign-in, false = it does not, null = unknown. */
    isRequired: () => (config ? Boolean(config.loginRequired) : null),
    needsSignIn: () => config?.loginRequired === true && !isSignedIn(),
    canUseApi() { return !this.needsSignIn(); },
    async signIn(username, password) {
      const res = await api.login(username, password);
      session.set({ token: res.accessToken, user: res.user, expiresIn: res.expiresIn });
      profile = null;
      this.refreshProfile(); // plan / quotas for the UI; never blocks or fails the sign-in
      return session.get().user;
    },
    /** Ends the session here AND on the server (best effort: the local sign-out never waits for it). */
    signOut() {
      const token = session.get()?.token;
      profile = null;
      session.clear();
      if (token && api.logout) api.logout(token).catch(() => { /* offline: the token still expires by itself */ });
    },
    /** A service call answered 401: the session is gone. Returns true when it was a sign-in problem. */
    handleAuthError(err) {
      if (!SESSION_ERRORS.has(err?.code)) return false;
      session.clear();
      profile = null;
      config = { ...(config ?? { provider: 'none', loginAvailable: false }), loginRequired: true };
      emit();
      return true;
    },
    onChange(cb) { listeners.add(cb); return () => listeners.delete(cb); },
  };
}
