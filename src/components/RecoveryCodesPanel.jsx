import React, { useState } from 'react';
import { Check, Copy, Download, KeyRound } from 'lucide-react';

/**
 * Displays freshly generated single-use backup recovery codes with Copy and Download actions.
 */
export default function RecoveryCodesPanel({ codes = [], identifier = '' }) {
  const [copied, setCopied] = useState(false);

  if (!Array.isArray(codes) || codes.length === 0) return null;

  const formattedText = [
    'CINOVA Backup Recovery Codes (Single-Use)',
    identifier ? `Account: ${identifier}` : '',
    `Generated: ${new Date().toISOString()}`,
    '',
    ...codes.map((code, i) => `${i + 1}. ${code}`),
    '',
    'Keep these codes in a safe place. Each code can reset your password once.',
  ]
    .filter(Boolean)
    .join('\n');

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(codes.join('\n'));
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleDownload = () => {
    const blob = new Blob([formattedText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'cinova-recovery-codes.txt';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="rounded-xl bg-[#141414] border border-amber-500/35 p-4 space-y-3">
      <div className="flex items-start gap-2.5">
        <KeyRound className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
        <div>
          <p className="text-xs font-bold text-white">Save Your 8 Backup Recovery Codes</p>
          <p className="text-[11px] text-[#B3B3B3] leading-relaxed mt-0.5">
            Shown once. Use any code to reset your password instantly even without email access.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        {codes.map((code) => (
          <div
            key={code}
            className="rounded-md bg-[#080808] border border-white/10 px-2.5 py-1.5 text-center font-mono text-xs font-semibold tracking-wider text-white select-all"
          >
            {code}
          </div>
        ))}
      </div>

      <div className="flex gap-2">
        <button
          type="button"
          onClick={handleCopy}
          className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-semibold text-white transition cursor-pointer"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-[#46D369]" /> : <Copy className="w-3.5 h-3.5" />}
          {copied ? 'Copied' : 'Copy All'}
        </button>
        <button
          type="button"
          onClick={handleDownload}
          className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-semibold text-white transition cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          Download .txt
        </button>
      </div>
    </div>
  );
}
