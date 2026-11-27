/**
 * auth/ui.js — the sign-in dialog, the "Sign in / Sign out" badge, and the guard the API-backed features call.
 *
 * Text is English source text: the i18n layer translates it (src/i18n/catalog.js has a row for each string).
 * No framework: one native <dialog> built on demand (focus trap, Escape and backdrop come from the platform).
 */
import { describeApiError } from '../api/errors.js';
import { tr } from '../i18n/index.js';
import { showToast } from '../ui/toast.js';
import { auth } from './index.js';

const REASON_DEFAULT = 'Sign in to use the cut list, nesting and assembly instructions. The modeller itself stays free.';
let dialog = null;
let pending = null; // Promise<boolean> of the dialog currently open

function injectStyles() {
  if (document.getElementById('auth-styles')) return;
  const style = document.createElement('style');
  style.id = 'auth-styles';
  style.textContent = `
    .auth-dialog{border:1px solid var(--line-strong,#d9bfa4);border-radius:12px;padding:0;max-width:380px;width:calc(100% - 32px);
      background:var(--surface,#fff);color:var(--fg,#33261c);box-shadow:0 18px 50px rgba(0,0,0,.25)}
    .auth-dialog::backdrop{background:rgba(20,14,8,.55)}
    .auth-dialog form{display:flex;flex-direction:column;gap:12px;padding:22px}
    .auth-dialog h2{margin:0;font-size:18px}
    .auth-dialog p{margin:0;font-size:13px;color:var(--muted,#96826f);line-height:1.5}
    .auth-dialog label{display:flex;flex-direction:column;gap:4px;font-size:12px;font-weight:600}
    .auth-dialog input{font:inherit;font-size:14px;padding:8px 10px;border:1px solid var(--line-strong,#d9bfa4);border-radius:8px;
      background:var(--bg,#fafaf8);color:inherit}
    .auth-dialog input:focus-visible,.auth-dialog button:focus-visible,.auth-btn:focus-visible{outline:2px solid var(--accent,#a0702c);outline-offset:2px}
    .auth-dialog .auth-error{color:#b3261e;font-weight:600}
    .auth-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:4px}
    .auth-dialog button,.auth-btn{font:inherit;font-size:13px;padding:7px 14px;border-radius:8px;cursor:pointer;
      border:1px solid var(--line-strong,#d9bfa4);background:var(--surface,#fff);color:inherit}
    .auth-dialog button.primary{background:var(--accent,#a0702c);border-color:var(--accent,#a0702c);color:#fff}
    .auth-dialog button:disabled{opacity:.6;cursor:progress}
    .auth-badge{display:flex;align-items:center;gap:8px;font-size:12px}
    .auth-badge .auth-user{font-weight:600}
    .auth-btn{padding:4px 10px;font-size:12px}
    .auth-notice button{margin-left:8px}
  `;
  document.head.append(style);
}

function build() {
  injectStyles();
  dialog = document.createElement('dialog');
  dialog.className = 'auth-dialog';
  dialog.setAttribute('aria-labelledby', 'auth-title');
  dialog.innerHTML = `
    <form id="auth-form" novalidate>
      <h2 id="auth-title">Sign in</h2>
      <p id="auth-why"></p>
      <label>Username<input name="username" autocomplete="username" required maxlength="128"></label>
      <label>Password<input name="password" type="password" autocomplete="current-password" required maxlength="128"></label>
      <p class="auth-error" id="auth-error" role="alert" hidden></p>
      <div class="auth-actions">
        <button type="button" data-cancel>Cancel</button>
        <button type="submit" class="primary">Sign in</button>
      </div>
    </form>`;
  document.body.append(dialog);
}

/**
 * Opens the sign-in dialog. Resolves true once signed in, false when dismissed.
 * `dismissible: false` (the dashboard) has no Cancel and ignores Escape.
 */
export function openSignIn({ reason = REASON_DEFAULT, dismissible = true } = {}) {
  if (pending) return pending;
  if (!dialog) build();
  const form = dialog.querySelector('#auth-form');
  const errorEl = dialog.querySelector('#auth-error');
  const submit = form.querySelector('[type=submit]');
  const cancel = form.querySelector('[data-cancel]');
  const why = dialog.querySelector('#auth-why');

  const showError = (message) => { errorEl.textContent = tr(message); errorEl.hidden = false; };
  errorEl.hidden = true;
  form.reset();
  why.textContent = tr(reason);
  cancel.hidden = !dismissible;

  pending = new Promise((resolve) => {
    const finish = (ok) => {
      form.removeEventListener('submit', onSubmit);
      cancel.removeEventListener('click', onCancel);
      dialog.removeEventListener('cancel', onEscape);
      if (dialog.open) dialog.close();
      pending = null;
      resolve(ok);
    };
    const onCancel = () => finish(false);
    const onEscape = (event) => { if (dismissible) finish(false); else event.preventDefault(); };
    async function onSubmit(event) {
      event.preventDefault();
      const username = form.elements.username.value.trim();
      const password = form.elements.password.value;
      if (!username || !password) { showError('Enter your username and password.'); return; }
      submit.disabled = true;
      errorEl.hidden = true;
      try {
        await auth.signIn(username, password);
        finish(true);
      } catch (err) {
        showError(describeApiError(err).message);
        form.elements.password.value = '';
        form.elements.password.focus();
      } finally {
        submit.disabled = false;
      }
    }
    form.addEventListener('submit', onSubmit);
    cancel.addEventListener('click', onCancel);
    dialog.addEventListener('cancel', onEscape);
  });

  // A sign-in service that is not this API (not connected yet) cannot be used from this form.
  auth.init().then(() => {
    const cfg = auth.getConfig();
    if (cfg && !cfg.loginAvailable) {
      showError('Sign-in is provided by an external identity service that is not connected yet.');
      submit.disabled = true;
    } else if (!cfg) {
      showError('Backend unavailable — cut list and nesting need the API.');
    }
  });

  dialog.showModal();
  form.elements.username.focus();
  return pending;
}

/**
 * Guard for the features that need the API. Synchronous on purpose: the callers open export tabs inside the click
 * handler (popup blockers), so they cannot wait for a dialog. When sign-in is needed the dialog opens and this returns
 * false; the person clicks the button again once signed in.
 */
export function requireSignIn(reason) {
  if (auth.canUseApi()) return true;
  openSignIn({ reason }).then((ok) => { if (ok) showToast(tr('Signed in — click the button again.')); });
  return false;
}

/** Fills `container` with "Sign in" or "<name> · Sign out" and keeps it in sync. */
export function mountAuthBadge(container) {
  if (!container) return;
  injectStyles();
  const render = () => {
    const user = auth.getUser();
    container.className = 'auth-badge';
    container.innerHTML = user
      ? `<span class="auth-user" data-no-i18n title="${user.id.replace(/"/g, '&quot;')}"></span><button type="button" class="auth-btn" data-signout>Sign out</button>`
      : '<button type="button" class="auth-btn" data-signin>Sign in</button>';
    const nameEl = container.querySelector('.auth-user');
    if (nameEl) nameEl.textContent = user.name; // textContent: a name is never markup
  };
  container.addEventListener('click', (event) => {
    if (event.target.closest('[data-signout]')) auth.signOut();
    else if (event.target.closest('[data-signin]')) openSignIn();
  });
  auth.onChange(render);
  render();
}
