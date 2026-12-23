import React, { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRight,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
  User,
  X,
} from 'lucide-react';
import { CinovaWordmark } from './Navbar';
import RecoveryCodesPanel from './RecoveryCodesPanel';
import {
  isEmbeddedAndroidWebView,
  isFirebaseAuthConfigured,
  isGoogleSignInSupported,
} from '../services/firebaseClient';
import { useBottomSheetDrag, useOverlayLifecycle } from '../hooks/useOverlayLifecycle';

export default function AuthModal({
  open = true,
  phase = 'enter',
  firebaseConfig,
  initialRecoveryCodes = [],
  initialIdentifier = '',
  onLogin,
  onRegister,
  onGoogleLogin,
  onSendPasswordReset,
  onResetWithRecoveryCode,
  onClose,
}) {
  const [mode, setMode] = useState(
    Array.isArray(initialRecoveryCodes) && initialRecoveryCodes.length > 0 ? 'codes' : 'login'
  ); // 'login' | 'register' | 'recovery' | 'codes'
  const [recoveryMethod, setRecoveryMethod] = useState('email'); // 'email' | 'code'
  const [identifier, setIdentifier] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [canTryRedirectFallback, setCanTryRedirectFallback] = useState(false);
  const [notice, setNotice] = useState('');
  const [issuedRecoveryCodes, setIssuedRecoveryCodes] = useState(
    Array.isArray(initialRecoveryCodes) ? initialRecoveryCodes : []
  );
  const [createdAccountMeta, setCreatedAccountMeta] = useState({
    identifier: initialIdentifier || '',
    verificationSent: false,
  });
  const sheetRef = useRef(null);

  const { dataPhase, isActive } = useOverlayLifecycle({
    open,
    phase,
    onClose,
    dialogRef: sheetRef,
  });

  useBottomSheetDrag({
    enabled: isActive,
    sheetRef,
    onDismiss: onClose,
  });

  const firebaseReady = isFirebaseAuthConfigured(firebaseConfig);
  const googleReady = isGoogleSignInSupported(firebaseConfig);
  const inAndroidWebView = isEmbeddedAndroidWebView();

  const clearFeedback = () => {
    setError('');
    setCanTryRedirectFallback(false);
    setNotice('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    clearFeedback();
    setSubmitting(true);
    try {
      if (mode === 'login') {
        await onLogin({ identifier, password });
        onClose();
        return;
      }

      if (mode === 'register') {
        const res = await onRegister({ identifier, password, displayName });
        const codes = res?.recoveryCodes || [];
        if (codes.length > 0) {
          setIssuedRecoveryCodes(codes);
          setCreatedAccountMeta({
            identifier: res?.user?.email || res?.user?.identifier || identifier,
            verificationSent: Boolean(res?.verificationSent),
          });
          setMode('codes');
        } else {
          onClose();
        }
        return;
      }

      if (mode === 'recovery') {
        if (recoveryMethod === 'email') {
          await onSendPasswordReset(identifier);
          setNotice(
            `If ${identifier} is registered, a Firebase password reset link has been sent. Check your inbox and spam folder.`
          );
          return;
        }
        await onResetWithRecoveryCode({
          identifier,
          recoveryCode,
          newPassword,
        });
        onClose();
      }
    } catch (err) {
      setError(err?.message || 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async (preferRedirect = false) => {
    clearFeedback();
    setSubmitting(true);
    try {
      const res = await onGoogleLogin?.({ preferRedirect });
      if (res?.launchedInChrome) {
        setNotice(
          'Opened Chrome for Google Sign-In. Select your Google account in Chrome to return signed in automatically.'
        );
        return;
      }
      if (res?.redirected) {
        return;
      }
      const codes = res?.recoveryCodes || [];
      if (codes.length > 0) {
        setIssuedRecoveryCodes(codes);
        setCreatedAccountMeta({
          identifier: res?.user?.email || res?.user?.identifier || '',
          verificationSent: false,
        });
        setMode('codes');
      } else {
        onClose();
      }
    } catch (err) {
      setError(err?.message || 'Google sign-in failed.');
      setCanTryRedirectFallback(Boolean(err?.canTryRedirect));
    } finally {
      setSubmitting(false);
    }
  };

  const modalNode = (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto cinova-overlay-backdrop"
      data-phase={dataPhase}
      role="dialog"
      aria-modal="true"
      aria-hidden={dataPhase === 'exit' ? 'true' : undefined}
      aria-label="CINOVA Account"
      onClick={() => {
        if (dataPhase !== 'exit') onClose();
      }}
    >
      <div
        ref={sheetRef}
        data-phase={dataPhase}
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md max-h-[94dvh] overflow-y-auto rounded-t-[28px] sm:rounded-[28px] bg-[#1C1C1E] border-t border-white/[0.12] sm:border shadow-[0_-10px_40px_rgba(0,0,0,0.65)] sm:shadow-2xl cinova-overlay-sheet sm:my-auto safe-bottom"
      >
        <div className="px-5 pt-2.5 pb-2 sm:pt-5" data-sheet-handle="true">
          <div className="w-[38px] h-[5px] rounded-full bg-white/30 mx-auto mb-3 sm:hidden touch-none" aria-hidden="true" />
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <CinovaWordmark className="mb-3 [&_img]:h-6" />
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#E50914]">
                {mode === 'recovery'
                  ? 'Password Recovery'
                  : mode === 'codes'
                  ? 'Account Ready'
                  : 'Account Sync'}
              </p>
              <h2
                style={{ fontFamily: 'var(--font-display)' }}
                className="text-2xl sm:text-[26px] font-bold text-white tracking-tight mt-0.5"
              >
                {mode === 'login'
                  ? 'Welcome back'
                  : mode === 'register'
                  ? 'Create account'
                  : mode === 'recovery'
                  ? 'Reset your password'
                  : 'Backup recovery codes'}
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close account modal"
              className="w-9 h-9 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-[#B4B4BC] hover:text-white flex items-center justify-center shrink-0 transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {mode === 'codes' ? (
          <div className="px-6 pb-7 pt-2 space-y-4">
            {createdAccountMeta.verificationSent && (
              <div className="rounded-xl bg-[#46D369]/15 border border-[#46D369]/40 px-3.5 py-2.5 text-xs text-white flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 text-[#46D369] shrink-0 mt-0.5" />
                <span>
                  Verification email sent to <strong>{createdAccountMeta.identifier}</strong>. Open the link anytime to verify your recovery email.
                </span>
              </div>
            )}

            <RecoveryCodesPanel
              codes={issuedRecoveryCodes}
              identifier={createdAccountMeta.identifier}
            />

            <button
              type="button"
              onClick={onClose}
              className="w-full py-3 rounded-xl bg-[#E50914] hover:bg-[#F40612] text-sm font-bold text-white shadow-[0_8px_24px_rgba(229,9,20,0.35)] transition cursor-pointer"
            >
              Continue to CINOVA
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="px-6 pb-7 pt-1 space-y-4">
            <p className="text-xs sm:text-[13px] text-[#A1A1AA] leading-relaxed">
              {mode === 'recovery'
                ? recoveryMethod === 'email'
                  ? 'Enter your email address to receive a free instant password reset link.'
                  : 'Enter your username or email with one of your 8 single-use backup codes.'
                : 'Sync your Watchlist, Continue Watching and history across all your devices.'}
            </p>

            {/* 3-way segmented pill: Sign in | Create account | Recovery */}
            <div className="h-[36px] rounded-full bg-white/[0.10] border border-white/[0.12] p-[3px] flex text-xs sm:text-[13px] font-semibold">
              {[
                { id: 'login', label: 'Sign in' },
                { id: 'register', label: 'Create account' },
                { id: 'recovery', label: 'Recovery' },
              ].map((tab) => {
                const active = mode === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setMode(tab.id);
                      if (tab.id === 'recovery') {
                        setRecoveryMethod(firebaseReady ? 'email' : 'code');
                      }
                      clearFeedback();
                    }}
                    className={`flex-1 rounded-full transition cursor-pointer ${
                      active
                        ? 'bg-white text-black shadow-sm'
                        : 'text-[rgba(235,235,245,0.72)] hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {mode === 'recovery' && (
              <div className="flex rounded-full bg-black/40 border border-white/[0.10] p-1 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => {
                    setRecoveryMethod('email');
                    clearFeedback();
                  }}
                  className={`flex-1 py-1.5 rounded-full transition cursor-pointer ${
                    recoveryMethod === 'email'
                      ? 'bg-[#E50914] text-white shadow-sm'
                      : 'text-[rgba(235,235,245,0.72)] hover:text-white'
                  }`}
                >
                  Email Link
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRecoveryMethod('code');
                    clearFeedback();
                  }}
                  className={`flex-1 py-1.5 rounded-full transition cursor-pointer ${
                    recoveryMethod === 'code'
                      ? 'bg-[#E50914] text-white shadow-sm'
                      : 'text-[rgba(235,235,245,0.72)] hover:text-white'
                  }`}
                >
                  Backup Code
                </button>
              </div>
            )}

            {error && (
              <div className="rounded-xl bg-[#E50914]/15 border border-[#E50914]/40 px-3.5 py-2.5 text-xs text-white space-y-2">
                <p>{error}</p>
                {canTryRedirectFallback && googleReady && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => handleGoogleSignIn(true)}
                    className="w-full py-2 px-3 rounded-lg bg-white text-[#111] hover:bg-white/90 text-xs font-semibold transition cursor-pointer"
                  >
                    Use Same-Tab Google Sign-In (No Popup)
                  </button>
                )}
              </div>
            )}
            {notice && (
              <div className="rounded-xl bg-[#46D369]/15 border border-[#46D369]/40 px-3.5 py-2.5 text-xs text-white">
                {notice}
              </div>
            )}

            {mode !== 'recovery' && googleReady && (
              <>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleGoogleSignIn(false)}
                  className="w-full h-[50px] inline-flex items-center justify-center gap-2.5 rounded-full bg-white hover:bg-white/95 disabled:opacity-60 text-[15px] font-bold text-black shadow-sm transition cursor-pointer"
                >
                  <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.56-5.15 3.56-8.65Z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.44 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.28v3.1A12 12 0 0 0 12 24Z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.28 14.29A7.2 7.2 0 0 1 4.9 12c0-.8.14-1.57.38-2.29v-3.1H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.39l4-3.1Z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.76c1.76 0 3.34.61 4.58 1.8l3.43-3.43C17.94 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.61l4 3.1C6.23 6.87 8.88 4.76 12 4.76Z"
                    />
                  </svg>
                  Continue with Google
                </button>
                <div className="flex items-center gap-3 text-xs text-[#8E8E98]">
                  <span className="h-px flex-1 bg-white/10" />
                  <span>or with email</span>
                  <span className="h-px flex-1 bg-white/10" />
                </div>
              </>
            )}

            {mode !== 'recovery' && !googleReady && firebaseReady && inAndroidWebView && (
              <p className="text-[11px] text-[#8E8E98] bg-[#1A1A1F] border border-white/10 rounded-xl px-3.5 py-2.5">
                Use your email &amp; password below inside the Android app, or sign in with Google in Chrome.
              </p>
            )}

            <label className="block">
              <span className="block text-xs font-medium text-[#D4D4D8] mb-1.5">
                {mode === 'recovery' && recoveryMethod === 'email'
                  ? 'Account Email'
                  : mode === 'register' && firebaseReady
                  ? 'Email (recommended for password reset) or Username'
                  : 'Email or username'}
              </span>
              <div className="flex items-center rounded-xl bg-[#1A1A1F] border border-white/[0.1] focus-within:border-[#E50914] px-3.5 py-3 transition">
                {mode === 'recovery' && recoveryMethod === 'email' ? (
                  <Mail className="w-4 h-4 text-[#8E8E98] shrink-0" />
                ) : (
                  <User className="w-4 h-4 text-[#8E8E98] shrink-0" />
                )}
                <input
                  type={mode === 'recovery' && recoveryMethod === 'email' ? 'email' : 'text'}
                  required
                  minLength={3}
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="you@example.com"
                  className="ml-2.5 w-full bg-transparent text-sm text-white placeholder-[#71717A] focus:outline-none"
                />
              </div>
            </label>

            {mode === 'register' && (
              <label className="block">
                <span className="block text-xs font-medium text-[#D4D4D8] mb-1.5">
                  Display Name (optional)
                </span>
                <input
                  type="text"
                  maxLength={60}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Your name"
                  className="w-full rounded-xl bg-[#1A1A1F] border border-white/[0.1] focus:border-[#E50914] px-3.5 py-3 text-sm text-white placeholder-[#71717A] focus:outline-none transition"
                />
              </label>
            )}

            {mode !== 'recovery' && (
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label htmlFor="cinova-auth-password" className="text-xs font-medium text-[#D4D4D8]">
                    {mode === 'register' ? 'Password (min 8 characters)' : 'Password'}
                  </label>
                  {mode === 'login' && (
                    <button
                      type="button"
                      onClick={() => {
                        setMode('recovery');
                        setRecoveryMethod(firebaseReady ? 'email' : 'code');
                        clearFeedback();
                      }}
                      className="text-xs font-semibold text-[#E50914] hover:text-[#ff4d57] transition cursor-pointer"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="flex items-center rounded-xl bg-[#1A1A1F] border border-white/[0.1] focus-within:border-[#E50914] px-3.5 py-3 transition">
                  <Lock className="w-4 h-4 text-[#8E8E98] shrink-0" />
                  <input
                    id="cinova-auth-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="ml-2.5 w-full bg-transparent text-sm text-white placeholder-[#71717A] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="ml-2 text-[#8E8E98] hover:text-white transition cursor-pointer shrink-0"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            {mode === 'recovery' && recoveryMethod === 'code' && (
              <>
                <label className="block">
                  <span className="block text-xs font-medium text-[#D4D4D8] mb-1.5">
                    Backup Recovery Code
                  </span>
                  <div className="flex items-center rounded-xl bg-[#1A1A1F] border border-white/[0.1] focus-within:border-[#E50914] px-3.5 py-3 transition">
                    <KeyRound className="w-4 h-4 text-[#8E8E98] shrink-0" />
                    <input
                      type="text"
                      required
                      value={recoveryCode}
                      onChange={(e) => setRecoveryCode(e.target.value.toUpperCase())}
                      placeholder="ABCD-EFGH"
                      className="ml-2.5 w-full bg-transparent font-mono text-sm tracking-wider text-white placeholder-[#71717A] focus:outline-none"
                    />
                  </div>
                </label>

                <label className="block">
                  <span className="block text-xs font-medium text-[#D4D4D8] mb-1.5">
                    New Password (minimum 8 characters)
                  </span>
                  <div className="flex items-center rounded-xl bg-[#1A1A1F] border border-white/[0.1] focus-within:border-[#E50914] px-3.5 py-3 transition">
                    <Lock className="w-4 h-4 text-[#8E8E98] shrink-0" />
                    <input
                      type={showNewPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="Enter new password"
                      className="ml-2.5 w-full bg-transparent text-sm text-white placeholder-[#71717A] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassword((prev) => !prev)}
                      aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}
                      className="ml-2 text-[#8E8E98] hover:text-white transition cursor-pointer shrink-0"
                    >
                      {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </label>
              </>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-[50px] inline-flex items-center justify-center gap-2 rounded-full bg-[#E50914] hover:bg-[#F40612] disabled:opacity-60 text-[16px] font-bold text-white shadow-[0_8px_24px_rgba(229,9,20,0.4)] transition cursor-pointer"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : null}
              <span>
                {mode === 'login'
                  ? 'Sign In & Sync'
                  : mode === 'register'
                  ? 'Create Account & Sync'
                  : recoveryMethod === 'email'
                  ? 'Send Password Reset Link'
                  : 'Reset Password & Sign In'}
              </span>
              {!submitting && <ArrowRight className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={onClose}
              className="w-full py-1.5 text-center text-xs sm:text-[13px] font-medium text-[#A1A1AA] hover:text-white transition cursor-pointer"
            >
              Continue as guest
            </button>
          </form>
        )}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalNode, document.body) : modalNode;
}
