/**
 * auth/index.js — the app's single auth service, wired to this repo's API. Importing it registers the token provider
 * of the transport, so every API call carries the signed-in user's token (nothing else has to know).
 */
import { clearPlanCaches, getAuthConfig, getMe, postLogin, postLogout, setAuthTokenProvider } from '../api/client.js';
import { createSession } from './session.js';
import { createAuthService } from './service.js';

export const auth = createAuthService({
  session: createSession(),
  api: { getAuthConfig, login: postLogin, logout: postLogout, getMe },
});

setAuthTokenProvider(() => auth.getAccessToken());
// Results computed for a user must not outlive their session.
auth.onChange(() => { if (!auth.isSignedIn()) clearPlanCaches(); });
