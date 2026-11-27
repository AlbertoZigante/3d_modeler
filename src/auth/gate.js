/**
 * auth/gate.js — pages that need a signed-in user (the dashboard). The page content stays hidden until a valid
 * session exists; there is no way to dismiss the sign-in dialog.
 */
import { auth } from './index.js';
import { openSignIn } from './ui.js';

const LOCK_CSS = 'html[data-auth="locked"] body > :not(dialog):not(script):not(style){display:none!important}';

export async function gateSignedIn({ reason = 'Sign in to open your dashboard.' } = {}) {
  await auth.init();
  if (!auth.isSignedIn()) {
    const style = document.createElement('style');
    style.textContent = LOCK_CSS;
    document.head.append(style);
    document.documentElement.dataset.auth = 'locked';
    await openSignIn({ reason, dismissible: false });
    delete document.documentElement.dataset.auth;
    style.remove();
  }
  // signed out later (button, expired session): back to the gate
  auth.onChange(() => { if (!auth.isSignedIn()) location.reload(); });
  return auth.getUser();
}
