import React, { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircle2,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Mail,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { CinovaWordmark, UserAvatar } from './Navbar';
import RecoveryCodesPanel from './RecoveryCodesPanel';
import { isFirebaseAuthConfigured } from '../services/firebaseClient';
import { useOverlayLifecycle } from '../hooks/useOverlayLifecycle';

export default function AccountSecurityModal({
  user,
  open = true,
  phase = 'enter',
  firebaseConfig,
  onResendVerification,
  onRefreshUser,
  onChangePassword,
  onRegenerateRecoveryCodes,
  onRevokeOtherSessions,
  onClose,
}) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [regenPassword, setRegenPassword] = useState('');
  const [freshCodes, setFreshCodes] = useState([]);
  const [busyAction, setBusyAction] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const dialogRef = useRef(null);

  const { dataPhase } = useOverlayLifecycle({
    open: Boolean(user) && open,
    phase,
    onClose,
    dialogRef,
  });

  if (!user) return null;

  const isFirebaseUser = user.authProvider === 'firebase' && isFirebaseAuthConfigured(firebaseConfig);
  const canVerifyEmail = isFirebaseUser && Boolean(user.email) && !user.emailVerified;

  const runAction = async (key, fn) => {
    setError('');
    setNotice('');
    setBusyAction(key);
    try {
      await fn();
    } catch (err) {
      setError(err?.message || 'Unable to complete action.');
    } finally {
      setBusyAction('');
    }
  };

  const handleChangePasswordSubmit = (e) => {
    e.preventDefault();
    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New passwords do not match.');
      return;
    }
    runAction('password', async () => {
      await onChangePassword({ currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setNotice('Password updated and older sessions signed out.');
    });
  };

  const handleRegenerateCodes = (e) => {
    e.preventDefault();
    runAction('codes', async () => {
      const codes = await onRegenerateRecoveryCodes({ currentPassword: regenPassword });
      setFreshCodes(codes);
      setRegenPassword('');
      setNotice('Generated 8 new backup recovery codes. Previous unused codes were replaced.');
    });
  };

  const modalNode = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 overflow-y-auto cinova-overlay-backdrop"
      data-phase={dataPhase}
      role="dialog"
      aria-modal="true"
      aria-hidden={dataPhase === 'exit' ? 'true' : undefined}
      aria-label="Account Security and Recovery"
      onClick={() => {
        if (dataPhase !== 'exit') onClose();
      }}
    >
      <div
        ref={dialogRef}
        data-phase={dataPhase}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[92dvh] overflow-y-auto rounded-3xl bg-[#141418] border border-white/15 shadow-2xl cinova-overlay-panel my-auto"
      >
        <div className="sticky top-0 z-10 px-6 py-4 bg-[#0B0B0D]/95 backdrop-blur-md border-b border-white/10 flex items-center justify-between">
          <div>
            <CinovaWordmark className="mb-1.5 [&_img]:h-5" />
            <p className="text-[11px] font-bold uppercase tracking-widest text-[#E50914]">
              Account & Recovery
            </p>
            <h2 className="text-lg font-bold text-white truncate max-w-[260px] sm:max-w-sm">
              {user.displayName || user.identifier}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close account security"
            className="p-2 rounded-full hover:bg-white/10 text-[#B3B3B3] hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {error && (
            <div className="rounded-lg bg-[#E50914]/15 border border-[#E50914]/40 px-3 py-2 text-xs text-white">
              {error}
            </div>
          )}
          {notice && (
            <div className="rounded-lg bg-[#46D369]/15 border border-[#46D369]/40 px-3 py-2 text-xs text-white">
              {notice}
            </div>
          )}

          {/* Identity & Verification Status */}
          <div className="rounded-xl bg-[#141414] border border-white/10 p-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <UserAvatar user={user} className="w-10 h-10 text-sm" />
                <div className="min-w-0">
                  <p className="text-xs font-bold uppercase tracking-wider text-[#808080]">
                    Signed-In Account
                  </p>
                  <p className="text-sm font-semibold text-white truncate mt-1">
                    {user.email || user.identifier}
                  </p>
                </div>
              </div>
              {user.emailVerified ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#46D369]/15 border border-[#46D369]/40 text-[11px] font-semibold text-[#46D369] shrink-0">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Verified
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-500/40 text-[11px] font-semibold text-amber-300 shrink-0">
                  <ShieldAlert className="w-3.5 h-3.5" />
                  Unverified
                </span>
              )}
            </div>

            {canVerifyEmail && (
              <div className="pt-2 border-t border-white/10 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() =>
                    runAction('verify', async () => {
                      await onResendVerification?.();
                      setNotice(`Verification link sent to ${user.email}. Check your inbox & spam folder.`);
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#E50914] hover:bg-[#F40612] disabled:opacity-60 text-xs font-semibold text-white transition cursor-pointer"
                >
                  {busyAction === 'verify' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Mail className="w-3.5 h-3.5" />
                  )}
                  Send Verification Link
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() =>
                    runAction('refresh', async () => {
                      const refreshed = await onRefreshUser?.();
                      if (refreshed?.emailVerified) {
                        setNotice('Email verified successfully!');
                      } else {
                        setNotice('Still pending — open the verification link in your email first, then click Refresh.');
                      }
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 disabled:opacity-60 text-xs font-semibold text-white transition cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'refresh' ? 'animate-spin' : ''}`} />
                  Refresh Status
                </button>
              </div>
            )}
          </div>

          {/* Backup Recovery Codes */}
          <form
            onSubmit={handleRegenerateCodes}
            className="rounded-xl bg-[#141414] border border-white/10 p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-amber-400" />
                <span className="text-xs font-bold uppercase tracking-wider text-white">
                  Backup Recovery Codes
                </span>
              </div>
              <span className="text-xs font-semibold text-[#B3B3B3]">
                {user.recoveryCodesRemaining ?? 0} / 8 left
              </span>
            </div>

            {freshCodes.length > 0 ? (
              <RecoveryCodesPanel codes={freshCodes} identifier={user.email || user.identifier} />
            ) : (
              <p className="text-xs text-[#B3B3B3] leading-relaxed">
                Regenerating codes invalidates older unused codes. Use these if you ever lose email access.
              </p>
            )}

            <div className="flex flex-col sm:flex-row gap-2">
              {(!isFirebaseUser || (user.recoveryCodesRemaining ?? 0) > 0) && (
                <input
                  type="password"
                  value={regenPassword}
                  onChange={(e) => setRegenPassword(e.target.value)}
                  placeholder={isFirebaseUser ? 'Current password (if email sign-in)' : 'Current password'}
                  className="flex-1 rounded-lg bg-[#080808] border border-white/15 focus:border-[#E50914] px-3 py-2 text-xs text-white placeholder-[#808080] focus:outline-none"
                />
              )}
              <button
                type="submit"
                disabled={Boolean(busyAction)}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-60 text-xs font-semibold text-white transition cursor-pointer shrink-0"
              >
                {busyAction === 'codes' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Generate 8 New Codes
              </button>
            </div>
          </form>

          {/* Change Password */}
          <form
            onSubmit={handleChangePasswordSubmit}
            className="rounded-xl bg-[#141414] border border-white/10 p-4 space-y-3"
          >
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-[#E50914]" />
              <span className="text-xs font-bold uppercase tracking-wider text-white">
                Change Password
              </span>
            </div>

            <input
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="Current password"
              className="w-full rounded-lg bg-[#080808] border border-white/15 focus:border-[#E50914] px-3 py-2 text-xs text-white placeholder-[#808080] focus:outline-none"
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="New password (8+ chars)"
                className="w-full rounded-lg bg-[#080808] border border-white/15 focus:border-[#E50914] px-3 py-2 text-xs text-white placeholder-[#808080] focus:outline-none"
              />
              <input
                type="password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Confirm new password"
                className="w-full rounded-lg bg-[#080808] border border-white/15 focus:border-[#E50914] px-3 py-2 text-xs text-white placeholder-[#808080] focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={Boolean(busyAction)}
              className="w-full inline-flex items-center justify-center gap-2 py-2 rounded-lg bg-[#E50914] hover:bg-[#F40612] disabled:opacity-60 text-xs font-bold text-white transition cursor-pointer"
            >
              {busyAction === 'password' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5" />
              )}
              Update Password
            </button>
          </form>

          {/* Session Revocation */}
          <div className="rounded-xl bg-[#141414] border border-white/10 p-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-bold text-white">Active Devices</p>
              <p className="text-[11px] text-[#808080] mt-0.5">
                Invalidate CINOVA sessions on all other browsers and phones.
              </p>
            </div>
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() =>
                runAction('revoke', async () => {
                  await onRevokeOtherSessions?.();
                  setNotice('All other devices have been signed out.');
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-60 text-xs font-semibold text-white transition cursor-pointer shrink-0"
            >
              {busyAction === 'revoke' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <LogOut className="w-3.5 h-3.5" />
              )}
              Sign Out Others
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalNode, document.body) : modalNode;
}
