import React, { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight, ChevronDown, Smartphone, X } from 'lucide-react';
import { FAQ_ITEMS, SITE_URL, TAB_TO_PATH } from '../../shared/seoMetadata.mjs';
import { openDownloadPageInBrowser } from '../utils/appVersion';
import { CinovaWordmark } from './Navbar';
import { useOverlayLifecycle, useOverlayPresence } from '../hooks/useOverlayLifecycle';

const INFO_CONTENT = {
  about: {
    id: 'about',
    title: 'About CINOVA',
    body: 'CINOVA is a curated streaming discovery platform designed for exploring trending films, global series, cast details, official trailers, and lawful watch providers powered by The Movie Database (TMDB).',
  },
  contact: {
    id: 'contact',
    title: 'Contact CINOVA',
    email: 'amaljoe.dev@gmail.com',
    body: 'For catalog inquiries, press, or technical feedback, reach out at amaljoe.dev@gmail.com.',
  },
  privacy: {
    title: 'Privacy Policy',
    body: 'CINOVA respects your privacy. Your My List watchlist, liked titles, recent searches, and region preferences are stored exclusively in your browser LocalStorage and are never sold or shared.',
  },
  terms: {
    title: 'Terms of Use',
    body: 'CINOVA is a discovery guide and official trailer viewer. Metadata and artwork are provided by TMDB, and watch provider availability is attributed to JustWatch. Always use authorized streaming services.',
  },
  help: {
    title: 'Help Center',
    body: 'Use the top navigation bar to switch between Home, Movies, TV Shows, K-Drama, Anime, Trending, and My List. Click any card for full synopsis, cast, TV season episodes, official trailers, and regional watch providers.',
  },
};

export default function Footer({ onNavigate } = {}) {
  const [activeDoc, setActiveDoc] = useState(null);
  const [openFaqIndex, setOpenFaqIndex] = useState(0);
  const docPresence = useOverlayPresence(activeDoc);

  const links = [
    { id: 'about', label: 'About' },
    { id: 'contact', label: 'Contact' },
    { id: 'privacy', label: 'Privacy' },
    { id: 'terms', label: 'Terms' },
    { id: 'help', label: 'Help' },
  ];

  const handleDownloadAppClick = (e) => {
    if (!onNavigate) return;
    e.preventDefault();
    const res = openDownloadPageInBrowser({
      downloadUrl: `${SITE_URL}/download`,
      apkUrl: `${SITE_URL}/cinova.apk`,
      onInAppNavigate: onNavigate,
    });
    if (res === 'none') onNavigate('download');
  };

  return (
    <>
      <footer className="border-t border-white/[0.10] bg-black mt-10 pb-28 md:pb-10">
        <div className="max-w-[1440px] mx-auto px-5 sm:px-8 lg:px-14 py-9 sm:py-12">
          {/* App Download Banner Card */}
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-4 p-4 sm:p-5 rounded-[18px] bg-[#1C1C1E] border border-white/[0.10] mb-9">
            <span
              aria-hidden="true"
              className="w-12 h-12 rounded-[14px] bg-[#E50914] text-white flex items-center justify-center shrink-0 shadow-[0_6px_18px_rgba(229,9,20,0.35)]"
            >
              <Smartphone className="w-6 h-6" />
            </span>
            <div className="flex-1 min-w-[160px]">
              <h2
                style={{ fontFamily: 'var(--font-display)' }}
                className="text-base sm:text-lg font-semibold text-white leading-tight"
              >
                Get the CINOVA app
              </h2>
              <p className="text-xs sm:text-[13px] text-[#A1A1AA] mt-0.5">
                Install it free, no subscription.
              </p>
            </div>
            <a
              href={TAB_TO_PATH.download || '/download'}
              onClick={handleDownloadAppClick}
              aria-label="DOWNLOAD APP"
              className="cinova-shine-btn shrink-0 h-11 px-4 sm:px-5 rounded-xl bg-[#F4F4F5] hover:bg-white text-[#0B0B0D] inline-flex items-center gap-1.5 text-xs font-bold tracking-wider uppercase transition"
            >
              <span>DOWNLOAD APP</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </a>
          </div>

          {/* About CINOVA & Collapsible FAQ */}
          <section aria-label="About CINOVA and Frequently Asked Questions" className="mb-8">
            <h2
              style={{ fontFamily: 'var(--font-display)' }}
              className="text-lg sm:text-xl font-semibold text-white tracking-tight"
            >
              About CINOVA
            </h2>
            <p className="text-sm text-[#A1A1AA] leading-relaxed mt-1.5 mb-4 max-w-2xl">
              Discover trending titles, watch official trailers, explore cast filmographies and keep your Watchlist and Continue Watching in sync across devices.
            </p>
            <div className="rounded-[14px] bg-[#1C1C1E] border border-white/[0.10] overflow-hidden divide-y divide-white/[0.10]">
              {FAQ_ITEMS.map((item, idx) => {
                const isOpen = openFaqIndex === idx;
                return (
                  <div key={item.question} className="px-4">
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setOpenFaqIndex((prev) => (prev === idx ? -1 : idx))}
                      className="w-full min-h-[54px] py-3.5 flex items-center justify-between gap-4 text-left cursor-pointer group"
                    >
                      <span
                        style={{ fontFamily: 'var(--font-display)' }}
                        className="text-[15px] font-semibold text-[#F4F4F5] group-hover:text-white transition"
                      >
                        {item.question}
                      </span>
                      <ChevronDown
                        className={`w-4 h-4 text-[#A1A1AA] shrink-0 transition-transform duration-200 ${
                          isOpen ? 'rotate-180 text-white' : ''
                        }`}
                      />
                    </button>
                    {isOpen && (
                      <p className="pb-4 text-sm text-[#B4B4BC] leading-relaxed">
                        {item.answer}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Footer links & Wordmark */}
          <nav className="flex flex-wrap items-center gap-x-6 gap-y-2 mb-5" aria-label="Footer navigation">
            {links.map((link) => (
              <button
                key={link.id}
                type="button"
                onClick={() => setActiveDoc(INFO_CONTENT[link.id])}
                className="text-sm font-medium text-[#D4D4D8] hover:text-white transition cursor-pointer"
              >
                {link.label}
              </button>
            ))}
          </nav>

          <div className="space-y-2.5 max-w-2xl">
            <CinovaWordmark />
            <p className="text-xs text-[#A1A1AA] leading-relaxed">
              Cinematic discovery for films and series. Metadata and artwork powered by TMDB. Lawful streaming availability via JustWatch.
            </p>
            <p className="text-xs text-[#8E8E98] leading-relaxed">
              &copy; {new Date().getFullYear()} CINOVA Entertainment Discovery. All rights reserved. This product uses the TMDB API but is not endorsed or certified by TMDB.
            </p>
          </div>

          <div className="mt-6 flex justify-center sm:justify-start">
            <a
              href="https://amal42.pages.dev"
              target="_blank"
              rel="noopener noreferrer"
              style={{ fontFamily: 'var(--font-serif-editorial)' }}
              className="group inline-flex items-center gap-2.5 px-6 h-12 rounded-full border border-white/15 hover:border-[#E50914]/50 bg-white/[0.02] hover:bg-white/[0.06] text-lg italic text-[#D4D4D8] hover:text-white transition"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-[#E50914] shadow-[0_0_8px_#E50914]" />
              <span>
                Designed and engineered by{' '}
                <strong className="not-italic font-normal text-white">Amal</strong>
              </span>
              <ArrowUpRight className="w-4 h-4 text-[#E50914] transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
            </a>
          </div>
        </div>
      </footer>

      {docPresence.mounted && docPresence.value && (
        <FooterInfoDialog
          doc={docPresence.value}
          open={docPresence.open}
          phase={docPresence.phase}
          onNavigate={onNavigate}
          onClose={() => setActiveDoc(null)}
        />
      )}
    </>
  );
}

function FooterInfoDialog({ doc, open, phase, onNavigate, onClose }) {
  const dialogRef = useRef(null);
  const { dataPhase } = useOverlayLifecycle({
    open,
    phase,
    onClose,
    dialogRef,
  });

  const modalNode = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 cinova-overlay-backdrop"
      data-phase={dataPhase}
      role="dialog"
      aria-modal="true"
      aria-hidden={dataPhase === 'exit' ? 'true' : undefined}
      aria-label={doc.title}
      onClick={() => {
        if (dataPhase !== 'exit') onClose();
      }}
    >
      <div
        ref={dialogRef}
        data-phase={dataPhase}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl bg-[#181818] border border-white/15 p-6 shadow-2xl cinova-overlay-panel"
      >
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-lg font-bold text-white">{doc.title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="p-1.5 rounded-full hover:bg-white/10 text-[#B3B3B3] hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-sm text-[#B3B3B3] leading-relaxed">{doc.body}</p>
        {doc.email && (
          <div className="mt-4 pt-4 border-t border-white/10">
            <a
              href={`mailto:${doc.email}`}
              className="inline-flex items-center gap-2 text-sm font-semibold text-[#E50914] hover:text-[#ff4d57] transition break-all"
            >
              <span>{doc.email}</span>
              <ArrowUpRight className="w-4 h-4 shrink-0" />
            </a>
          </div>
        )}
        {doc.id === 'about' && (
          <div className="mt-5 pt-4 border-t border-white/10">
            <a
              href={TAB_TO_PATH.download || '/download'}
              onClick={(e) => {
                if (onNavigate) {
                  e.preventDefault();
                  onClose();
                  const res = openDownloadPageInBrowser({
                    downloadUrl: `${SITE_URL}/download`,
                    apkUrl: `${SITE_URL}/cinova.apk`,
                    onInAppNavigate: onNavigate,
                  });
                  if (res === 'none') onNavigate('download');
                }
              }}
              className="cinova-shine-btn w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#E50914] hover:bg-[#F40612] text-xs font-bold tracking-wider uppercase text-white transition"
            >
              <Smartphone className="w-4 h-4" />
              <span>DOWNLOAD APP</span>
              <ArrowUpRight className="w-4 h-4" />
            </a>
          </div>
        )}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalNode, document.body) : modalNode;
}
