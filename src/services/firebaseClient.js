import { getApps, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  reauthenticateWithCredential,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updatePassword,
  updateProfile,
} from 'firebase/auth';

const ENV_FIREBASE_CONFIG = {
  apiKey: import.meta.env?.VITE_FIREBASE_API_KEY || '',
  authDomain: import.meta.env?.VITE_FIREBASE_AUTH_DOMAIN || '',
  projectId: import.meta.env?.VITE_FIREBASE_PROJECT_ID || '',
  appId: import.meta.env?.VITE_FIREBASE_APP_ID || '',
};

let runtimeFirebaseConfig = { ...ENV_FIREBASE_CONFIG };
let cachedAuth = null;

export function setRuntimeFirebaseConfig(config) {
  if (!config || typeof config !== 'object') return;
  const projectId = String(config.projectId || ENV_FIREBASE_CONFIG.projectId || '').trim();
  const apiKey = String(config.apiKey || ENV_FIREBASE_CONFIG.apiKey || '').trim();
  let authDomain =
    String(config.authDomain || ENV_FIREBASE_CONFIG.authDomain || '').trim() ||
    (projectId ? `${projectId}.firebaseapp.com` : '');
  const appId = String(config.appId || ENV_FIREBASE_CONFIG.appId || '').trim();

  if (
    typeof window !== 'undefined' &&
    window.location?.protocol === 'https:' &&
    window.location?.host &&
    !window.location.hostname.endsWith('.firebaseapp.com') &&
    !window.location.hostname.endsWith('.web.app')
  ) {
    authDomain = window.location.host;
  }

  if (projectId && apiKey) {
    runtimeFirebaseConfig = { apiKey, authDomain, projectId, appId };
  }
}

export function isMobileViewportForRedirect() {
  if (typeof window === 'undefined') return false;
  return Boolean(
    window.innerWidth < 768 || window.matchMedia?.('(pointer: coarse)')?.matches
  );
}

export function getRuntimeFirebaseConfig() {
  return runtimeFirebaseConfig;
}

export function isFirebaseAuthConfigured(config = runtimeFirebaseConfig) {
  return Boolean(config?.apiKey && config?.projectId);
}

export function isEmbeddedAndroidWebView() {
  if (typeof window === 'undefined') return false;
  if (window.CinovaApp) return true;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  return /\bwv\b|; wv\)/i.test(ua);
}

export function hasNativeBrowserLauncher() {
  return (
    typeof window !== 'undefined' &&
    typeof window.CinovaApp?.openInBrowser === 'function'
  );
}

export function getGoogleSignInMode(config = runtimeFirebaseConfig) {
  if (!isFirebaseAuthConfigured(config)) return 'disabled';
  if (isEmbeddedAndroidWebView()) {
    return hasNativeBrowserLauncher() ? 'native_chrome_handoff' : 'unsupported_webview';
  }
  return 'browser';
}

export function isGoogleSignInSupported(config = runtimeFirebaseConfig) {
  const mode = getGoogleSignInMode(config);
  return mode === 'browser' || mode === 'native_chrome_handoff';
}

export function launchAppGoogleSignInInChrome() {
  if (typeof window === 'undefined' || typeof window.CinovaApp?.openInBrowser !== 'function') {
    return false;
  }
  const origin =
    window.location.origin ||
    (window.location.protocol && window.location.host
      ? `${window.location.protocol}//${window.location.host}`
      : 'https://cinova.coderxx.workers.dev');
  const target = `${origin}/?app_google_login=1`;
  try {
    return window.CinovaApp.openInBrowser(target) !== false;
  } catch {
    return false;
  }
}

export function buildAppReturnIntentUrl(ticket) {
  const host = typeof window !== 'undefined' ? window.location.host : 'cinova.coderxx.workers.dev';
  return `intent://${host}/?app_auth_ticket=${encodeURIComponent(ticket)}#Intent;scheme=https;package=com.cinova.app;end`;
}

export function mapFirebaseAuthError(err) {
  const code = err?.code || '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email or password.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Try signing in or resetting your password.';
    case 'auth/weak-password':
      return 'Password must be at least 8 characters.';
    case 'auth/invalid-email':
      return 'Enter a valid email address.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a few minutes before trying again.';
    case 'auth/popup-closed-by-user':
      return 'Google sign-in popup was closed before finishing.';
    case 'auth/popup-blocked':
      return 'Popup was blocked by your browser. Allow popups or sign in with email & password.';
    case 'auth/unauthorized-domain':
      return 'This domain is not yet authorized in Firebase Auth settings.';
    case 'auth/requires-recent-login':
      return 'Please sign out and sign back in before changing sensitive security settings.';
    default:
      return err?.message || 'Authentication failed.';
  }
}

function resolveAuthInstance() {
  if (!isFirebaseAuthConfigured(runtimeFirebaseConfig)) {
    throw new Error('Firebase Authentication is not configured.');
  }
  if (cachedAuth) return cachedAuth;
  const existing = getApps();
  const app =
    existing.length > 0
      ? existing[0]
      : initializeApp({
          apiKey: runtimeFirebaseConfig.apiKey,
          authDomain: runtimeFirebaseConfig.authDomain,
          projectId: runtimeFirebaseConfig.projectId,
          ...(runtimeFirebaseConfig.appId ? { appId: runtimeFirebaseConfig.appId } : {}),
        });
  cachedAuth = getAuth(app);
  return cachedAuth;
}

export async function firebaseSignUpWithEmail({ email, password, displayName }) {
  const auth = resolveAuthInstance();
  try {
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    if (displayName?.trim()) {
      await updateProfile(cred.user, { displayName: displayName.trim().slice(0, 60) }).catch(() => {});
    }
    let verificationSent = false;
    try {
      await sendEmailVerification(cred.user);
      verificationSent = true;
    } catch {
      verificationSent = false;
    }
    const idToken = await cred.user.getIdToken(true);
    return {
      idToken,
      emailVerified: Boolean(cred.user.emailVerified),
      verificationSent,
    };
  } catch (err) {
    const mapped = new Error(mapFirebaseAuthError(err));
    mapped.code = err?.code || '';
    throw mapped;
  }
}

export async function firebaseSignInWithEmail({ email, password }) {
  const auth = resolveAuthInstance();
  try {
    const cred = await signInWithEmailAndPassword(auth, email, password);
    const idToken = await cred.user.getIdToken();
    return {
      idToken,
      emailVerified: Boolean(cred.user.emailVerified),
    };
  } catch (err) {
    const mapped = new Error(mapFirebaseAuthError(err));
    mapped.code = err?.code || '';
    throw mapped;
  }
}

export async function firebaseSignInWithGoogle({ preferRedirect = false } = {}) {
  if (getGoogleSignInMode(runtimeFirebaseConfig) === 'native_chrome_handoff') {
    launchAppGoogleSignInInChrome();
    return { launchedInChrome: true };
  }
  if (isEmbeddedAndroidWebView()) {
    throw new Error('Google Sign-In is unavailable in this legacy WebView. Update the app or sign in with Email & Password.');
  }
  const auth = resolveAuthInstance();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  if (preferRedirect || isMobileViewportForRedirect()) {
    await signInWithRedirect(auth, provider);
    return { redirected: true };
  }

  try {
    const cred = await signInWithPopup(auth, provider);
    const idToken = await cred.user.getIdToken();
    return {
      redirected: false,
      idToken,
      displayName: cred.user.displayName || '',
      email: cred.user.email || '',
    };
  } catch (err) {
    if (err?.code === 'auth/popup-blocked' || err?.code === 'auth/cancelled-popup-request') {
      await signInWithRedirect(auth, provider);
      return { redirected: true };
    }
    const mapped = new Error(mapFirebaseAuthError(err));
    mapped.code = err?.code || '';
    mapped.canTryRedirect = err?.code === 'auth/popup-closed-by-user';
    throw mapped;
  }
}

export async function firebaseConsumeRedirectResult() {
  if (!isFirebaseAuthConfigured(runtimeFirebaseConfig)) return null;
  try {
    const auth = resolveAuthInstance();
    const cred = await getRedirectResult(auth);
    if (!cred?.user) return null;
    const idToken = await cred.user.getIdToken();
    return {
      idToken,
      displayName: cred.user.displayName || '',
      email: cred.user.email || '',
    };
  } catch (err) {
    const mapped = new Error(mapFirebaseAuthError(err));
    mapped.code = err?.code || '';
    throw mapped;
  }
}

export async function firebaseSendPasswordReset(email) {
  const auth = resolveAuthInstance();
  try {
    await sendPasswordResetEmail(auth, String(email || '').trim());
    return { ok: true };
  } catch (err) {
    // Avoid user enumeration when user-not-found is returned
    if (err?.code === 'auth/user-not-found') {
      return { ok: true };
    }
    const mapped = new Error(mapFirebaseAuthError(err));
    mapped.code = err?.code || '';
    throw mapped;
  }
}

export async function firebaseResendVerificationEmail() {
  const auth = resolveAuthInstance();
  if (!auth.currentUser) {
    throw new Error('Sign in with your email first to resend a verification link.');
  }
  try {
    await sendEmailVerification(auth.currentUser);
    return { ok: true };
  } catch (err) {
    const mapped = new Error(mapFirebaseAuthError(err));
    mapped.code = err?.code || '';
    throw mapped;
  }
}

export async function firebaseReloadAndGetIdToken() {
  const auth = resolveAuthInstance();
  if (typeof auth.authStateReady === 'function') {
    await auth.authStateReady().catch(() => {});
  }
  if (!auth.currentUser) return null;
  await auth.currentUser.reload();
  return auth.currentUser.getIdToken(true);
}

export async function firebaseGetActiveIdToken() {
  if (!isFirebaseAuthConfigured(runtimeFirebaseConfig)) return null;
  try {
    const auth = resolveAuthInstance();
    if (typeof auth.authStateReady === 'function') {
      await auth.authStateReady().catch(() => {});
    }
    if (!auth.currentUser) return null;
    const idToken = await auth.currentUser.getIdToken();
    return {
      idToken,
      displayName: auth.currentUser.displayName || '',
      email: auth.currentUser.email || '',
      photoURL: auth.currentUser.photoURL || '',
    };
  } catch {
    return null;
  }
}

export async function firebaseReauthenticateWithPassword(currentPassword) {
  const auth = resolveAuthInstance();
  const user = auth.currentUser;
  if (!user || !user.email) return null;
  try {
    const cred = EmailAuthProvider.credential(user.email, currentPassword);
    await reauthenticateWithCredential(user, cred);
    return user.getIdToken(true);
  } catch (err) {
    const mapped = new Error(mapFirebaseAuthError(err));
    mapped.code = err?.code || '';
    throw mapped;
  }
}

export async function firebaseChangeUserPassword({ currentPassword, newPassword }) {
  const auth = resolveAuthInstance();
  const user = auth.currentUser;
  if (!user) {
    throw new Error('No active Firebase session.');
  }
  try {
    if (user.email && currentPassword) {
      const cred = EmailAuthProvider.credential(user.email, currentPassword);
      await reauthenticateWithCredential(user, cred);
    }
    await updatePassword(user, newPassword);
    return user.getIdToken(true);
  } catch (err) {
    const mapped = new Error(mapFirebaseAuthError(err));
    mapped.code = err?.code || '';
    throw mapped;
  }
}

export async function firebaseSignOutUser() {
  if (!isFirebaseAuthConfigured(runtimeFirebaseConfig)) return;
  try {
    const auth = resolveAuthInstance();
    await signOut(auth);
  } catch {
    // Ignore Firebase sign-out cleanup failures
  }
}
