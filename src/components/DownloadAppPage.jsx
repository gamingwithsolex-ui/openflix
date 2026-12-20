import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Chrome,
  Cloud,
  Copy,
  Download,
  ExternalLink,
  Film,
  Layers,
  Lock,
  Maximize2,
  Play,
  Shield,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Tv,
  Zap,
} from 'lucide-react';
import { SITE_URL } from '../../shared/seoMetadata.mjs';
import {
  LATEST_ANDROID_APP_VERSION,
  LATEST_ANDROID_VERSION_CODE,
} from '../../shared/appUpdatePolicy.mjs';
import { detectLegacyCinovaAndroidApp } from '../utils/appVersion';

const APK_DOWNLOAD_PATH = '/cinova.apk';
const APK_FILENAME = `CINOVA-v${LATEST_ANDROID_APP_VERSION}.apk`;
const APK_DIRECT_URL = `${SITE_URL}${APK_DOWNLOAD_PATH}`;
const DOWNLOAD_PAGE_URL = `${SITE_URL}/download`;

const BENTO_FEATURES = [
  {
    icon: Zap,
    title: 'Direct Multi-Server Embeds + MovieBox HD',
    badge: 'Zero Click Ads',
    description:
      'Defaults to MovieBox HTML5 Server 1 alongside VidRift Server 2, Viduki Server 3, VidFast Server 4, and Backup Server 5.',
  },
  {
    icon: Maximize2,
    title: 'Native Landscape Cinema Mode',
    badge: 'Auto-Rotate',
    description:
      'Hardware-accelerated fullscreen player automatically locks landscape orientation and hides system bars during playback.',
  },
  {
    icon: Shield,
    title: 'Built-In Ad-Shield Protection',
    badge: 'Zero Popups',
    description:
      'Native Android popup & redirect defense blocks third-party embed popunders and external ad hijacks before they ever leave the player.',
  },
  {
    icon: Cloud,
    title: 'Cloud D1 Sync & Offline Queue',
    badge: 'Persistent Session',
    description:
      'Keeps your account signed in with persistent HttpOnly cookies and syncs Watchlist, Continue Watching, and History across web & Android.',
  },
  {
    icon: Smartphone,
    title: '191 KB Featherweight APK',
    badge: 'Android 7.0 – 16',
    description:
      'R8-shrunk native Kotlin shell (com.cinova.app) with built-in network-layer ad blocking, external Chrome update launcher, edge-to-edge OLED styling, and instant cold launch.',
  },
  {
    icon: Layers,
    title: 'Deep Links & Episode Navigator',
    badge: 'Zero Feature Loss',
    description:
      'Opens cinova.coderxx.workers.dev title links directly in-app with full Season & Episode guides, smart typo search, and Up-Next countdowns.',
  },
];

const INSTALL_STEPS = [
  {
    step: '01',
    title: 'Download CINOVA APK',
    summary: `Tap "Download APK" to fetch the official 191 KB v${LATEST_ANDROID_APP_VERSION} release package directly from CINOVA.`,
    tip: `File saved as ${APK_FILENAME} in your browser Downloads folder.`,
  },
  {
    step: '02',
    title: 'Allow Browser Install Permission',
    summary:
      'Tap Open on the download notification. If prompted for unknown apps, toggle "Allow from this source" once.',
    tip: 'Settings -> Apps -> Special app access -> Install unknown apps -> Allow your browser.',
  },
  {
    step: '03',
    title: 'Install & Launch CINOVA',
    summary:
      'Tap Install (if Play Protect asks about direct APKs, choose More details -> Install anyway), then open CINOVA from your home screen.',
    tip: 'Sign in with your existing CINOVA account to immediately restore your Watchlist & progress.',
  },
];

const SECURITY_SPECS = [
  { label: 'Package ID', value: 'com.cinova.app' },
  { label: 'Version', value: `v${LATEST_ANDROID_APP_VERSION} (Build ${LATEST_ANDROID_VERSION_CODE})` },
  { label: 'APK Size', value: '191 KB (Minified)' },
  { label: 'Min Android', value: 'Android 7.0+ (API 24)' },
  { label: 'Permissions', value: 'INTERNET, NETWORK_STATE' },
  { label: 'Transport', value: 'HTTPS Enforced' },
];

const CREATOR_STACK = [
  'React 18',
  'Tailwind CSS v4',
  'Cloudflare Workers',
  'D1 SQLite + KV',
  'Android Kotlin',
  'HLS.js Engine',
];

function SpotlightCard({ children, className = '', delayMs = 0 }) {
  const cardRef = useRef(null);
  const [coords, setCoords] = useState({ x: 50, y: 50, active: false });

  const handleMouseMove = (e) => {
    const rect = cardRef.current?.getBoundingClientRect();
    if (!rect) return;
    setCoords({
      x: ((e.clientX - rect.left) / rect.width) * 100,
      y: ((e.clientY - rect.top) / rect.height) * 100,
      active: true,
    });
  };

  return (
    <div
      ref={cardRef}
      data-reveal
      style={{ transitionDelay: `${delayMs}ms` }}
      onMouseMove={handleMouseMove}
      onMouseLeave={() => setCoords((prev) => ({ ...prev, active: false }))}
      className={`cinova-reveal relative rounded-2xl bg-[#121212]/90 border border-white/10 hover:border-[#E50914]/45 transition-all duration-300 overflow-hidden group ${className}`}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 transition-opacity duration-300"
        style={{
          opacity: coords.active ? 1 : 0,
          background: `radial-gradient(360px circle at ${coords.x}% ${coords.y}%, rgba(229, 9, 20, 0.16), transparent 65%)`,
        }}
      />
      <div className="relative z-10 h-full">{children}</div>
    </div>
  );
}

export default function DownloadAppPage({ onNavigate }) {
  const pageRef = useRef(null);
  const heroCtaRef = useRef(null);

  const [tilt, setTilt] = useState({ rx: 0, ry: 0, hovering: false });
  const [downloadStarted, setDownloadStarted] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedPageLink, setCopiedPageLink] = useState(false);
  const [activeStep, setActiveStep] = useState(0);
  const [showStickyBar, setShowStickyBar] = useState(false);
  const [isLegacyAndroidApp] = useState(() => detectLegacyCinovaAndroidApp());

  // Scroll-triggered staggered card reveals
  useEffect(() => {
    const root = pageRef.current;
    if (!root) return undefined;
    const targets = Array.from(root.querySelectorAll('[data-reveal]'));
    if (typeof IntersectionObserver === 'undefined') {
      targets.forEach((el) => el.setAttribute('data-visible', 'true'));
      return undefined;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.setAttribute('data-visible', 'true');
            observer.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.12, rootMargin: '0px 0px -24px 0px' }
    );

    targets.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, []);

  // Show sticky mobile bar after scrolling past hero CTA
  useEffect(() => {
    const onScroll = () => {
      if (!heroCtaRef.current) return;
      const rect = heroCtaRef.current.getBoundingClientRect();
      setShowStickyBar(rect.bottom < 20);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const handlePhoneMove = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width - 0.5;
    const py = (e.clientY - rect.top) / rect.height - 0.5;
    setTilt({
      rx: Number((-py * 12).toFixed(2)),
      ry: Number((px * 14).toFixed(2)),
      hovering: true,
    });
  };

  const resetPhoneTilt = () => {
    setTilt({ rx: 0, ry: 0, hovering: false });
  };

  const handleDownloadTrigger = () => {
    setDownloadStarted(true);
    setTimeout(() => setDownloadStarted(false), 4500);
  };

  const handleCopyApkLink = async () => {
    try {
      await navigator.clipboard?.writeText(APK_DIRECT_URL);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  };

  const handleCopyDownloadPageLink = async () => {
    try {
      await navigator.clipboard?.writeText(DOWNLOAD_PAGE_URL);
      setCopiedPageLink(true);
      setTimeout(() => setCopiedPageLink(false), 2500);
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  };

  const scrollToInstall = () => {
    const el = document.getElementById('how-to-install');
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <main
      ref={pageRef}
      className="relative min-h-screen bg-[#080808] text-white pt-20 sm:pt-24 pb-24 sm:pb-16 overflow-hidden"
    >
      {/* Atmospheric Volumetric Background */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="animate-cinova-aurora absolute -top-36 left-1/2 -translate-x-1/2 w-[780px] h-[460px] rounded-full bg-[radial-gradient(ellipse_at_center,rgba(229,9,20,0.28),rgba(229,9,20,0.06)_52%,transparent_75%)] blur-3xl" />
        <div className="animate-cinova-aurora absolute top-[42%] -right-40 w-[460px] h-[460px] rounded-full bg-[radial-gradient(circle,rgba(229,9,20,0.14),transparent_70%)] blur-3xl" />
        <div
          className="absolute inset-0 opacity-[0.14]"
          style={{
            backgroundImage:
              'radial-gradient(rgba(255,255,255,0.22) 1px, transparent 1px)',
            backgroundSize: '28px 28px',
            maskImage: 'linear-gradient(to bottom, black 10%, transparent 75%)',
          }}
        />
      </div>

      <div className="relative z-10 max-w-[1320px] mx-auto px-4 sm:px-8 lg:px-12 space-y-20 sm:space-y-28">
        {/* Top Back Breadcrumb */}
        <div className="flex items-center justify-between gap-4 animate-fade-up">
          <button
            type="button"
            onClick={() => onNavigate?.('home')}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-full bg-white/[0.05] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-[#E5E5E5] hover:text-white transition cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5 text-[#E50914]" />
            Back to CINOVA
          </button>

          <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#141414] border border-white/10 text-[11px] font-medium text-[#B3B3B3]">
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#46D369] opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-[#46D369]" />
            </span>
            Direct APK · v{LATEST_ANDROID_APP_VERSION} Ready
          </span>
        </div>

        {/* HERO STAGE */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-8 items-center">
          <div className="lg:col-span-7 space-y-6 sm:space-y-7 animate-fade-up">
            <div className="inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-full bg-[#E50914]/15 border border-[#E50914]/35 text-xs font-semibold text-[#ff9ca1]">
              <Sparkles className="w-3.5 h-3.5 text-[#E50914]" />
              <span>Official Android Release v{LATEST_ANDROID_APP_VERSION} · Zero Click Ads</span>
            </div>

            <h1
              style={{ fontFamily: 'var(--font-display)' }}
              className="text-4xl sm:text-5xl lg:text-6xl font-bold tracking-tight leading-[1.06]"
            >
              <span className="text-white">Cinema in Your Pocket.</span>
              <br />
              <span className="bg-gradient-to-r from-[#ff4b55] via-[#E50914] to-[#ff858b] bg-clip-text text-transparent">
                CINOVA for Android.
              </span>
            </h1>

            <p className="text-sm sm:text-base lg:text-lg text-[#B3B3B3] max-w-2xl leading-relaxed">
              Every single CINOVA feature distilled into a blazing-fast <strong className="text-white font-semibold">191 KB</strong> native Android app — MovieBox HTML5 Server 1, Vumeto Server 2, VidGold Server 3, MoonFlix Server 4, and VidRift Server 5, network-level ad blocking, Chrome download launcher, true landscape fullscreen, K-Drama &amp; Anime hubs, and persistent Watchlist sync.
            </p>

            {isLegacyAndroidApp && (
              <div
                role="alert"
                className="rounded-xl bg-[#E50914]/15 border border-[#E50914]/45 px-4 py-3 text-xs sm:text-sm text-[#ffe6e8] space-y-2"
              >
                <p className="font-bold text-white">
                  Updating from an older CINOVA APK?
                </p>
                <p>
                  Tap <strong>Download Android APK</strong> below — or copy this page link and open it in Chrome if your older app version blocks in-app APK downloads. Installing v{LATEST_ANDROID_APP_VERSION} updates seamlessly while keeping your account data and opens future updates straight in Chrome.
                </p>
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={handleCopyDownloadPageLink}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-semibold text-white transition cursor-pointer"
                  >
                    {copiedPageLink ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#46D369]" />
                        <span className="text-[#46D369]">Copied /download URL</span>
                      </>
                    ) : (
                      <>
                        <Chrome className="w-3.5 h-3.5 text-[#ff9ca1]" />
                        <span>Copy /download Page Link for Chrome</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}

            {/* Primary Download CTA Group */}
            <div ref={heroCtaRef} className="flex flex-col sm:flex-row sm:items-center gap-3.5 pt-1">
              <a
                href={APK_DOWNLOAD_PATH}
                download={APK_FILENAME}
                onClick={handleDownloadTrigger}
                className="cinova-shine-btn group inline-flex items-center justify-center gap-3 px-7 py-4 rounded-xl bg-gradient-to-r from-[#E50914] via-[#f0131e] to-[#b80710] hover:from-[#ff1622] hover:to-[#d40812] text-white font-bold text-sm sm:text-base shadow-[0_12px_36px_rgba(229,9,20,0.45)] hover:shadow-[0_16px_46px_rgba(229,9,20,0.65)] hover:-translate-y-0.5 active:translate-y-0 transition-all duration-300"
              >
                {downloadStarted ? (
                  <>
                    <CheckCircle2 className="w-5 h-5 text-white animate-bounce" />
                    <span>Downloading {APK_FILENAME}...</span>
                  </>
                ) : (
                  <>
                    <Download className="w-5 h-5 transition-transform duration-300 group-hover:translate-y-0.5" />
                    <span>Download Android APK</span>
                    <span className="px-2 py-0.5 rounded-md bg-black/30 text-[11px] font-semibold tracking-wide text-white/95">
                      191 KB
                    </span>
                  </>
                )}
              </a>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={scrollToInstall}
                  className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-5 py-4 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 text-sm font-semibold text-white transition cursor-pointer"
                >
                  How to Install
                </button>
                <button
                  type="button"
                  onClick={handleCopyApkLink}
                  aria-label="Copy direct APK download link"
                  title="Copy direct APK link"
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-4 rounded-xl bg-white/[0.04] hover:bg-white/[0.1] border border-white/10 text-xs font-semibold text-[#E5E5E5] hover:text-white transition cursor-pointer"
                >
                  {copiedLink ? (
                    <>
                      <Check className="w-4 h-4 text-[#46D369]" />
                      <span className="text-[#46D369]">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4" />
                      <span className="hidden sm:inline">Copy Link</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {downloadStarted && (
              <div className="rounded-xl bg-[#46D369]/10 border border-[#46D369]/35 px-4 py-3 text-xs sm:text-sm text-[#d9ffe3] flex items-start gap-2.5 animate-fade-up">
                <CheckCircle2 className="w-4 h-4 text-[#46D369] shrink-0 mt-0.5" />
                <span>
                  Download initiated! Tap <strong>Open</strong> in your browser notification when it finishes, or follow the 3-step install guide below.
                </span>
              </div>
            )}

            {/* Quick Trust Pills */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2">
              {[
                { label: 'Version', val: `v${LATEST_ANDROID_APP_VERSION}` },
                { label: 'Minimum OS', val: 'Android 7.0+' },
                { label: 'Package', val: 'com.cinova.app' },
                { label: 'Price', val: '100% Free' },
              ].map((stat) => (
                <div
                  key={stat.label}
                  className="rounded-xl bg-[#121212]/90 border border-white/10 px-3.5 py-2.5"
                >
                  <p className="text-[10px] uppercase tracking-wider text-[#808080]">{stat.label}</p>
                  <p className="text-xs sm:text-sm font-bold text-white mt-0.5 truncate">
                    {stat.val}
                  </p>
                </div>
              ))}
            </div>
          </div>

          {/* Interactive 3D Phone Preview Stage */}
          <div
            className="lg:col-span-5 flex items-center justify-center py-4"
            onMouseMove={handlePhoneMove}
            onMouseLeave={resetPhoneTilt}
          >
            <div
              className="relative w-[280px] sm:w-[306px]"
              style={{ perspective: '1200px' }}
            >
              {/* Glowing Back Halo */}
              <div
                aria-hidden="true"
                className="animate-cinova-aurora absolute -inset-8 rounded-[48px] bg-[radial-gradient(circle,rgba(229,9,20,0.34),transparent_68%)] blur-2xl"
              />

              {/* Floating Official App Icon Badge (Top Left) */}
              <div className="animate-cinova-float-slow absolute -left-4 sm:-left-10 top-10 z-30 flex items-center gap-2.5 px-3 py-2 rounded-2xl bg-[#141414]/95 backdrop-blur-xl border border-white/15 shadow-2xl">
                <div className="relative cinova-pulse-ring w-11 h-11 rounded-xl bg-[#080808] border border-[#E50914]/45 flex items-center justify-center p-1.5 shadow-lg">
                  <img
                    src="/cinova-logo.png"
                    alt="CINOVA App Icon"
                    className="w-full h-auto object-contain"
                  />
                </div>
                <div className="pr-1">
                  <p className="text-[11px] font-bold text-white leading-tight">Official Icon</p>
                  <p className="text-[10px] text-[#B3B3B3]">CINOVA Logo</p>
                </div>
              </div>

              {/* Floating Security Badge (Bottom Right) */}
              <div className="animate-cinova-float absolute -right-3 sm:-right-8 bottom-12 z-30 flex items-center gap-2 px-3.5 py-2.5 rounded-2xl bg-[#141414]/95 backdrop-blur-xl border border-[#46D369]/35 shadow-2xl">
                <ShieldCheck className="w-4 h-4 text-[#46D369] shrink-0" />
                <div>
                  <p className="text-[11px] font-bold text-white leading-tight">Ad-Shield Active</p>
                  <p className="text-[10px] text-[#B3B3B3]">HTTPS · Zero Trackers</p>
                </div>
              </div>

              {/* Phone Body */}
              <div
                className="animate-cinova-float relative z-20 rounded-[40px] p-2.5 bg-gradient-to-b from-[#2f2f2f] via-[#1a1a1a] to-[#0f0f0f] border border-white/20 shadow-[0_30px_80px_rgba(0,0,0,0.9)] transition-transform duration-200 ease-out"
                style={{
                  transform: tilt.hovering
                    ? `rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg) scale(1.02)`
                    : 'rotateX(3deg) rotateY(-6deg)',
                  transformStyle: 'preserve-3d',
                }}
              >
                {/* Inner Screen */}
                <div className="relative rounded-[31px] bg-[#080808] overflow-hidden border border-black aspect-[9/19]">
                  {/* Punch-Hole Camera & Status Bar */}
                  <div className="px-5 pt-3 pb-2 flex items-center justify-between text-[10px] font-semibold text-white/80">
                    <img src="/cinova-logo.png" alt="CINOVA" className="h-3 w-auto object-contain" />
                    <span className="w-2.5 h-2.5 rounded-full bg-black ring-1 ring-white/20" />
                    <span className="text-[#46D369]">HD</span>
                  </div>

                  {/* Mini Navbar inside Phone */}
                  <div className="px-4 py-2 flex items-center justify-between border-b border-white/5">
                    <img src="/cinova-logo.png" alt="" className="h-4 w-auto object-contain" />
                    <div className="flex items-center gap-1.5">
                      <span className="px-2 py-0.5 rounded bg-white/10 text-[9px] text-white/90">
                        K-Drama
                      </span>
                      <span className="px-2 py-0.5 rounded bg-[#E50914] text-[9px] font-bold text-white">
                        Anime
                      </span>
                    </div>
                  </div>

                  {/* Mini Hero Stage inside Phone */}
                  <div className="mx-3 mt-3 rounded-2xl bg-gradient-to-br from-[#2a0709] via-[#171717] to-[#0c0c0c] border border-white/10 p-3.5 relative overflow-hidden">
                    <div className="flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-wider text-[#E50914]">
                      <Film className="w-3 h-3" />
                      <span>Top 10 Trending</span>
                    </div>
                    <p
                      style={{ fontFamily: 'var(--font-display)' }}
                      className="text-base font-bold text-white mt-1"
                    >
                      Stream Without Limits
                    </p>
                    <p className="text-[10px] text-[#B3B3B3] mt-1 line-clamp-2">
                      Zero-ad Server 1-5 embeds + MovieBox HD, landscape mode &amp; tracking.
                    </p>
                    <div className="mt-3 flex items-center gap-2">
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#E50914] text-[10px] font-bold text-white shadow">
                        <Play className="w-2.5 h-2.5 fill-current" />
                        Play Now
                      </span>
                      <span className="px-2.5 py-1 rounded-md bg-white/10 text-[10px] font-semibold text-white">
                        + My List
                      </span>
                    </div>
                  </div>

                  {/* Mini Continue Watching Cards */}
                  <div className="px-3.5 mt-4 space-y-2.5">
                    <div className="flex items-center justify-between text-[10px] font-bold text-white">
                      <span>Continue Watching</span>
                      <span className="text-[#E50914]">D1 Synced</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {[
                        { label: 'Server 1 · 1080p', pct: '68%' },
                        { label: 'S2 · E04 Up Next', pct: '42%' },
                      ].map((card) => (
                        <div
                          key={card.label}
                          className="rounded-xl bg-[#141414] border border-white/10 p-2 space-y-2"
                        >
                          <div className="h-12 rounded-lg skeleton-shimmer" />
                          <p className="text-[9px] font-semibold text-[#E5E5E5] truncate">
                            {card.label}
                          </p>
                          <div className="h-1 w-full rounded-full bg-white/10 overflow-hidden">
                            <div
                              className="h-full bg-[#E50914] rounded-full"
                              style={{ width: card.pct }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Mini Bottom Navigation Pill */}
                  <div className="absolute inset-x-3 bottom-3 rounded-2xl bg-[#141414]/95 border border-white/10 px-3 py-2 flex items-center justify-around text-[9px] text-[#B3B3B3]">
                    <span className="text-white font-bold flex items-center gap-1">
                      <Film className="w-3 h-3 text-[#E50914]" />
                      Movies
                    </span>
                    <span className="flex items-center gap-1">
                      <Tv className="w-3 h-3" />
                      Series
                    </span>
                    <span className="flex items-center gap-1">
                      <ShieldCheck className="w-3 h-3 text-[#46D369]" />
                      Sync
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* FEATURE BENTO GRID */}
        <section className="space-y-8">
          <div data-reveal className="cinova-reveal max-w-2xl space-y-2">
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#E50914]">
              Full Website Parity
            </p>
            <h2
              style={{ fontFamily: 'var(--font-display)' }}
              className="text-2xl sm:text-4xl font-bold text-white"
            >
              Built to feel native. Engineered without compromise.
            </h2>
            <p className="text-sm sm:text-base text-[#B3B3B3]">
              Everything you love on cinova.coderxx.workers.dev runs natively inside the APK with added Android fullscreen rotation and popup protection.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
            {BENTO_FEATURES.map((feat, idx) => {
              const Icon = feat.icon;
              return (
                <SpotlightCard key={feat.title} delayMs={idx * 70} className="p-6">
                  <div className="flex items-center justify-between mb-4">
                    <div className="w-11 h-11 rounded-xl bg-[#E50914]/15 border border-[#E50914]/35 flex items-center justify-center text-[#E50914] group-hover:scale-110 transition-transform duration-300">
                      <Icon className="w-5 h-5" />
                    </div>
                    <span className="px-2.5 py-1 rounded-full bg-white/[0.05] border border-white/10 text-[10px] font-semibold uppercase tracking-wider text-[#B3B3B3]">
                      {feat.badge}
                    </span>
                  </div>
                  <h3 className="text-base sm:text-lg font-bold text-white mb-2">
                    {feat.title}
                  </h3>
                  <p className="text-xs sm:text-sm text-[#B3B3B3] leading-relaxed">
                    {feat.description}
                  </p>
                </SpotlightCard>
              );
            })}
          </div>
        </section>

        {/* HOW TO INSTALL */}
        <section id="how-to-install" className="scroll-mt-24 space-y-8">
          <div
            data-reveal
            className="cinova-reveal flex flex-col md:flex-row md:items-end justify-between gap-4"
          >
            <div className="space-y-2 max-w-2xl">
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#E50914]">
                Quick Setup · Takes 30 Seconds
              </p>
              <h2
                style={{ fontFamily: 'var(--font-display)' }}
                className="text-2xl sm:text-4xl font-bold text-white"
              >
                How to Install on Android
              </h2>
              <p className="text-sm sm:text-base text-[#B3B3B3]">
                Follow these three simple steps after downloading the APK file.
              </p>
            </div>

            <a
              href={APK_DOWNLOAD_PATH}
              download={APK_FILENAME}
              onClick={handleDownloadTrigger}
              className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#E50914] hover:bg-[#F40612] text-xs sm:text-sm font-bold text-white transition shrink-0 shadow-lg shadow-[#E50914]/25"
            >
              <Download className="w-4 h-4" />
              Get {APK_FILENAME}
            </a>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {INSTALL_STEPS.map((item, idx) => {
              const selected = activeStep === idx;
              return (
                <button
                  key={item.step}
                  type="button"
                  data-reveal
                  style={{ transitionDelay: `${idx * 90}ms` }}
                  onClick={() => setActiveStep(idx)}
                  className={`cinova-reveal text-left rounded-2xl p-6 border transition-all duration-300 cursor-pointer flex flex-col justify-between gap-4 ${
                    selected
                      ? 'bg-gradient-to-b from-[#1e0b0d] to-[#121212] border-[#E50914]/60 shadow-[0_12px_36px_rgba(229,9,20,0.18)] -translate-y-1'
                      : 'bg-[#121212]/90 border-white/10 hover:border-white/25'
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span
                        style={{ fontFamily: 'var(--font-display)' }}
                        className={`text-2xl font-bold ${
                          selected ? 'text-[#E50914]' : 'text-[#808080]'
                        }`}
                      >
                        {item.step}
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                          selected
                            ? 'bg-[#E50914] text-white'
                            : 'bg-white/5 text-[#B3B3B3]'
                        }`}
                      >
                        Step {idx + 1}
                      </span>
                    </div>
                    <h3 className="text-lg font-bold text-white">{item.title}</h3>
                    <p className="text-xs sm:text-sm text-[#B3B3B3] leading-relaxed">
                      {item.summary}
                    </p>
                  </div>

                  <div className="rounded-xl bg-black/40 border border-white/10 px-3.5 py-2.5 text-[11px] text-[#E5E5E5] leading-relaxed">
                    {item.tip}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Known Issue & Fix: Google Play Protect Advanced Protection */}
          <div
            data-reveal
            className="cinova-reveal rounded-2xl bg-gradient-to-br from-[#1f1208] via-[#141110] to-[#101010] border border-amber-500/35 p-5 sm:p-6 space-y-4 shadow-[0_12px_36px_rgba(245,158,11,0.08)]"
          >
            <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-white/10">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/40 flex items-center justify-center text-amber-400 shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-500/40 text-[10px] font-bold uppercase tracking-wider text-amber-300">
                      Known Issue
                    </span>
                    <h3 className="text-sm sm:text-base font-bold text-white">
                      &ldquo;App blocked by Advanced Protection&rdquo;
                    </h3>
                  </div>
                  <p className="text-xs sm:text-sm text-[#B3B3B3] mt-1 leading-relaxed">
                    If Android or Google Play Protect shows <strong className="text-white">&ldquo;Advanced Protection only allows apps from Google Play and other app stores pre-installed on your phone&rdquo;</strong>, your device has system-wide Advanced Protection enabled, which blocks all direct APK installs.
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl bg-black/40 border border-[#46D369]/30 p-4 space-y-2">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#46D369]">
                  <Chrome className="w-4 h-4" />
                  <span>Fix 1 (Recommended): Install via Chrome</span>
                </div>
                <p className="text-xs text-[#E5E5E5] leading-relaxed">
                  Works even with Advanced Protection turned ON — no APK sideloading required:
                </p>
                <ol className="text-xs text-[#B3B3B3] space-y-1 list-decimal list-inside">
                  <li>Open <strong className="text-white">cinova.coderxx.workers.dev</strong> in Google Chrome.</li>
                  <li>Tap <strong className="text-white">&#8942; Menu</strong> (top-right) &rarr; <strong className="text-white">Add to Home screen</strong> &rarr; <strong className="text-white">Install</strong>.</li>
                  <li>Launch <strong className="text-white">CINOVA</strong> from your home screen with full-screen mode &amp; icon.</li>
                </ol>
              </div>

              <div className="rounded-xl bg-black/40 border border-white/10 p-4 space-y-2">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#ff8b91]">
                  <Shield className="w-4 h-4 text-[#E50914]" />
                  <span>Fix 2: Turn Off Advanced Protection for APK</span>
                </div>
                <p className="text-xs text-[#E5E5E5] leading-relaxed">
                  If you prefer installing <strong className="text-white">{APK_FILENAME}</strong> directly:
                </p>
                <ol className="text-xs text-[#B3B3B3] space-y-1 list-decimal list-inside">
                  <li>Open Android <strong className="text-white">Settings &rarr; Security &amp; privacy &rarr; Advanced Protection</strong>.</li>
                  <li>Toggle off <strong className="text-white">Advanced Protection</strong> (or check Google Account &rarr; Security).</li>
                  <li>Open <strong className="text-white">{APK_FILENAME}</strong> in Downloads and tap <strong className="text-white">Install</strong>.</li>
                </ol>
              </div>
            </div>
          </div>

          {/* Transparent Security & Permissions Panel */}
          <div
            data-reveal
            className="cinova-reveal rounded-2xl bg-[#101010] border border-white/10 p-5 sm:p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4 pb-4 border-b border-white/10">
              <div className="flex items-center gap-2.5">
                <Lock className="w-4 h-4 text-[#46D369]" />
                <h3 className="text-sm sm:text-base font-bold text-white">
                  Verified Package &amp; Privacy Transparency
                </h3>
              </div>
              <span className="text-xs text-[#B3B3B3]">
                Zero camera, location, contacts, or storage spyware permissions
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              {SECURITY_SPECS.map((spec) => (
                <div
                  key={spec.label}
                  className="rounded-xl bg-[#161616] border border-white/5 px-3 py-2.5"
                >
                  <p className="text-[10px] uppercase tracking-wider text-[#808080]">
                    {spec.label}
                  </p>
                  <p className="text-xs font-semibold text-white mt-0.5 break-all">
                    {spec.value}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ABOUT CINOVA & BUILT BY AMALJOE */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* About CINOVA */}
          <div
            data-reveal
            className="cinova-reveal lg:col-span-6 rounded-2xl bg-[#121212] border border-white/10 p-6 sm:p-8 flex flex-col justify-between gap-6"
          >
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <img
                  src="/cinova-logo.png"
                  alt="CINOVA"
                  className="h-7 w-auto object-contain"
                />
                <span className="px-2.5 py-1 rounded-full bg-white/5 border border-white/10 text-[10px] font-semibold uppercase tracking-wider text-[#B3B3B3]">
                  About CINOVA
                </span>
              </div>

              <h2
                style={{ fontFamily: 'var(--font-display)' }}
                className="text-2xl sm:text-3xl font-bold text-white"
              >
                Curated Entertainment Discovery, Reimagined.
              </h2>

              <p className="text-sm text-[#B3B3B3] leading-relaxed">
                CINOVA is a free, modern streaming discovery platform spanning Hollywood cinema, global TV series, Korean dramas, and Japanese anime. Explore live TMDB ratings, official YouTube trailers, actor &amp; director filmographies, regional JustWatch availability, and multi-server playback — all backed by edge caching and D1 cloud synchronization.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-white/10">
              <button
                type="button"
                onClick={() => onNavigate?.('home')}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold text-white transition cursor-pointer"
              >
                Explore Catalog
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate?.('kdrama')}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/[0.04] hover:bg-white/10 border border-white/10 text-xs font-semibold text-[#E5E5E5] transition cursor-pointer"
              >
                K-Drama Hub
              </button>
              <button
                type="button"
                onClick={() => onNavigate?.('anime')}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/[0.04] hover:bg-white/10 border border-white/10 text-xs font-semibold text-[#E5E5E5] transition cursor-pointer"
              >
                Anime Hub
              </button>
            </div>
          </div>

          {/* Built by amaljoe */}
          <div
            data-reveal
            style={{ transitionDelay: '100ms' }}
            className="cinova-reveal lg:col-span-6 relative rounded-2xl p-[1px] bg-gradient-to-br from-[#E50914]/70 via-white/15 to-[#E50914]/25 overflow-hidden shadow-[0_20px_60px_rgba(229,9,20,0.12)]"
          >
            <div className="h-full rounded-[15px] bg-gradient-to-br from-[#190b0d] via-[#101010] to-[#0a0a0a] p-6 sm:p-8 flex flex-col justify-between gap-6">
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5">
                    <div className="relative cinova-pulse-ring w-12 h-12 rounded-2xl bg-gradient-to-br from-[#E50914] to-[#7a040a] flex items-center justify-center font-extrabold text-lg text-white shadow-lg">
                      AJ
                    </div>
                    <div>
                      <p className="text-[11px] uppercase tracking-[0.18em] text-[#ff8b91] font-bold">
                        Creator &amp; Engineer
                      </p>
                      <h2
                        style={{ fontFamily: 'var(--font-display)' }}
                        className="text-xl sm:text-2xl font-bold text-white"
                      >
                        Built by amaljoe
                      </h2>
                    </div>
                  </div>
                </div>

                <p className="text-sm text-[#B3B3B3] leading-relaxed">
                  Designed, architected, and engineered from scratch by <strong className="text-white">amaljoe</strong> — combining edge-first Cloudflare Workers, D1 account synchronization, responsive Tailwind cinema UI, and a custom native Android shell crafted for zero-compromise mobile playback.
                </p>

                <div className="flex flex-wrap gap-2">
                  {CREATOR_STACK.map((tech) => (
                    <span
                      key={tech}
                      className="px-2.5 py-1 rounded-lg bg-white/[0.05] border border-white/10 text-[11px] font-medium text-[#E5E5E5]"
                    >
                      {tech}
                    </span>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/10">
                <a
                  href="https://amal42.pages.dev"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white text-black hover:bg-[#f2f2f2] text-xs font-bold transition"
                >
                  Visit amaljoe Portfolio
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>

                <a
                  href={APK_DOWNLOAD_PATH}
                  download={APK_FILENAME}
                  onClick={handleDownloadTrigger}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#E50914] hover:bg-[#F40612] text-xs font-bold text-white transition"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download APK
                </a>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Sticky Mobile Bottom Download Bar */}
      {showStickyBar && (
        <div className="sm:hidden fixed bottom-0 inset-x-0 z-40 p-3 bg-[#080808]/95 backdrop-blur-xl border-t border-white/15 safe-bottom animate-fade-up">
          <a
            href={APK_DOWNLOAD_PATH}
            download={APK_FILENAME}
            onClick={handleDownloadTrigger}
            className="cinova-shine-btn w-full inline-flex items-center justify-center gap-2.5 px-5 py-3.5 rounded-xl bg-[#E50914] text-white font-bold text-sm shadow-lg shadow-[#E50914]/35"
          >
            <Download className="w-4 h-4" />
            <span>{downloadStarted ? 'Downloading APK...' : 'Download CINOVA APK (191 KB)'}</span>
          </a>
        </div>
      )}
    </main>
  );
}
