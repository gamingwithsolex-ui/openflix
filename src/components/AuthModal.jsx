import React, { useState } from 'react';
import { Loader2, Lock, User, X } from 'lucide-react';
import { CinovaWordmark } from './Navbar';

export default function AuthModal({ onLogin, onRegister, onClose }) {
  const [mode, setMode] = useState('login');
  const [identifier, setIdentifier] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      if (mode === 'login') {
        await onLogin({ identifier, password });
      } else {
        await onRegister({ identifier, password, displayName });
      }
      onClose();
    } catch (err) {
      setError(err?.message || 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="CINOVA Account"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl bg-[#181818] border border-white/15 shadow-2xl overflow-hidden animate-modal-enter"
      >
        <div className="px-6 py-4 bg-[#080808] border-b border-white/10 flex items-center justify-between">
          <div>
            <CinovaWordmark className="mb-1.5 [&_img]:h-5" />
            <p className="text-[11px] font-bold uppercase tracking-widest text-[#E50914]">
              Account Sync
            </p>
            <h2 className="text-lg font-bold text-white">
              {mode === 'login' ? 'Sign In' : 'Create Account'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close account modal"
            className="p-2 rounded-full hover:bg-white/10 text-[#B3B3B3] hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className="flex rounded-lg bg-[#141414] border border-white/10 p-1 text-xs font-semibold">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError('');
              }}
              className={`flex-1 py-1.5 rounded-md transition cursor-pointer ${
                mode === 'login' ? 'bg-[#E50914] text-white' : 'text-[#B3B3B3] hover:text-white'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError('');
              }}
              className={`flex-1 py-1.5 rounded-md transition cursor-pointer ${
                mode === 'register' ? 'bg-[#E50914] text-white' : 'text-[#B3B3B3] hover:text-white'
              }`}
            >
              Create Account
            </button>
          </div>

          <p className="text-xs text-[#B3B3B3] leading-relaxed">
            Sync your Watchlist, Continue Watching, playback timestamps, and Recently Watched history across browsers via Cloudflare D1.
          </p>

          {error && (
            <div className="rounded-lg bg-[#E50914]/15 border border-[#E50914]/40 px-3 py-2 text-xs text-white">
              {error}
            </div>
          )}

          <label className="block">
            <span className="block text-xs font-medium text-[#B3B3B3] mb-1">
              Email or Username
            </span>
            <div className="flex items-center rounded-lg bg-[#141414] border border-white/15 focus-within:border-[#E50914] px-3 py-2">
              <User className="w-4 h-4 text-[#808080] shrink-0" />
              <input
                type="text"
                required
                minLength={3}
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="you@example.com"
                className="ml-2 w-full bg-transparent text-sm text-white placeholder-[#808080] focus:outline-none"
              />
            </div>
          </label>

          {mode === 'register' && (
            <label className="block">
              <span className="block text-xs font-medium text-[#B3B3B3] mb-1">
                Display Name (optional)
              </span>
              <input
                type="text"
                maxLength={60}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Your name"
                className="w-full rounded-lg bg-[#141414] border border-white/15 focus:border-[#E50914] px-3 py-2 text-sm text-white placeholder-[#808080] focus:outline-none"
              />
            </label>
          )}

          <label className="block">
            <span className="block text-xs font-medium text-[#B3B3B3] mb-1">
              Password (minimum 8 characters)
            </span>
            <div className="flex items-center rounded-lg bg-[#141414] border border-white/15 focus-within:border-[#E50914] px-3 py-2">
              <Lock className="w-4 h-4 text-[#808080] shrink-0" />
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="ml-2 w-full bg-transparent text-sm text-white placeholder-[#808080] focus:outline-none"
              />
            </div>
          </label>

          <button
            type="submit"
            disabled={submitting}
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-md bg-[#E50914] hover:bg-[#F40612] disabled:opacity-60 text-sm font-bold text-white transition cursor-pointer"
          >
            {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
            {mode === 'login' ? 'Sign In & Sync' : 'Create Account & Sync'}
          </button>
        </form>
      </div>
    </div>
  );
}
