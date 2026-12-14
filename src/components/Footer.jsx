import React, { useState } from 'react';
import { ArrowUpRight, Smartphone, X } from 'lucide-react';
import { FAQ_ITEMS, SITE_URL, TAB_TO_PATH } from '../../shared/seoMetadata.mjs';
import { openDownloadPageInBrowser } from '../utils/appVersion';
import { CinovaWordmark } from './Navbar';

const INFO_CONTENT = {
  about: {
    id: 'about',
    title: 'About CINOVA',
    body: 'CINOVA is a curated streaming discovery platform designed for exploring trending films, global series, cast details, official trailers, and lawful watch providers powered by The Movie Database (TMDB).',
  },
  contact: {
    title: 'Contact CINOVA',
    body: 'For catalog inquiries, press, or technical feedback, reach the CINOVA product team at hello@cinova.example.',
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

  const browseLinks = [
    { id: 'home', label: 'Home' },
    { id: 'movies', label: 'Movies' },
    { id: 'tv', label: 'TV Shows' },
    { id: 'kdrama', label: 'K-Drama' },
    { id: 'anime', label: 'Anime' },
    { id: 'trending', label: 'Trending' },
    { id: 'search', label: 'Search' },
  ];

  const links = [
    { id: 'about', label: 'About CINOVA' },
    { id: 'contact', label: 'Contact' },
    { id: 'privacy', label: 'Privacy' },
    { id: 'terms', label: 'Terms' },
    { id: 'help', label: 'Help' },
  ];

  return (
    <>
      <footer className="border-t border-white/10 bg-[#080808] mt-12">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-8 lg:px-14 py-10 sm:py-12">
          <section
            aria-label="About CINOVA and Frequently Asked Questions"
            className="mb-8 pb-8 border-b border-white/10"
          >
            <div className="flex flex-wrap items-center justify-between gap-4 mb-5">
              <div>
                <h2 className="text-sm sm:text-base font-bold text-white">
                  Explore Movies, TV Series, K-Drama &amp; Anime on CINOVA
                </h2>
                <p className="text-xs text-[#B3B3B3] mt-1 max-w-2xl">
                  Discover trending titles, watch official trailers, explore cast filmographies, and sync your personal Watchlist and Continue Watching progress across devices.
                </p>
              </div>
              <nav className="flex flex-wrap items-center gap-3" aria-label="Browse discovery sections">
                {browseLinks.map((section) => (
                  <a
                    key={section.id}
                    href={TAB_TO_PATH[section.id] || '/'}
                    onClick={(e) => {
                      if (onNavigate) {
                        e.preventDefault();
                        onNavigate(section.id);
                      }
                    }}
                    className="px-2.5 py-1 rounded-md bg-white/[0.04] hover:bg-white/[0.1] border border-white/10 text-xs text-[#E5E5E5] hover:text-white transition"
                  >
                    {section.label}
                  </a>
                ))}
              </nav>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {FAQ_ITEMS.map((item) => (
                <div
                  key={item.question}
                  className="rounded-xl bg-[#101010] border border-white/10 p-4"
                >
                  <h3 className="text-xs sm:text-sm font-semibold text-white">
                    {item.question}
                  </h3>
                  <p className="text-xs text-[#B3B3B3] leading-relaxed mt-1.5">
                    {item.answer}
                  </p>
                </div>
              ))}
            </div>
          </section>

          <div className="flex flex-col md:flex-row md:items-start justify-between gap-6">
            <div className="space-y-2 max-w-md">
              <CinovaWordmark />
              <p className="text-xs text-[#808080] leading-relaxed">
                Cinematic discovery for films and series. Metadata and artwork powered by TMDB. Lawful streaming availability via JustWatch.
              </p>
            </div>

            <div className="flex flex-col items-start md:items-end gap-3.5">
              <nav className="flex flex-wrap items-center gap-x-6 gap-y-2" aria-label="Footer navigation">
                {links.map((link) => (
                  <button
                    key={link.id}
                    type="button"
                    onClick={() => setActiveDoc(INFO_CONTENT[link.id])}
                    className="text-xs sm:text-sm text-[#B3B3B3] hover:text-white transition cursor-pointer"
                  >
                    {link.label}
                  </button>
                ))}
              </nav>

              <a
                href={TAB_TO_PATH.download || '/download'}
                onClick={(e) => {
                  if (onNavigate) {
                    e.preventDefault();
                    const res = openDownloadPageInBrowser({
                      downloadUrl: `${SITE_URL}/download`,
                      apkUrl: `${SITE_URL}/cinova.apk`,
                      onInAppNavigate: onNavigate,
                    });
                    if (res === 'none') onNavigate('download');
                  }
                }}
                className="cinova-shine-btn group inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#E50914]/15 hover:bg-[#E50914] border border-[#E50914]/45 hover:border-[#E50914] text-xs font-bold tracking-wider uppercase text-white shadow-[0_0_20px_rgba(229,9,20,0.2)] transition-all duration-300"
              >
                <Smartphone className="w-3.5 h-3.5 text-[#ff6b72] group-hover:text-white transition-colors" />
                <span>DOWNLOAD APP</span>
                <ArrowUpRight className="w-3.5 h-3.5 transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </a>
            </div>
          </div>

          <div className="mt-8 pt-6 border-t border-white/5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] text-[#808080]">
            <p>&copy; {new Date().getFullYear()} CINOVA Entertainment Discovery. All rights reserved.</p>
            <p>This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
          </div>

          <div className="mt-6 pt-5 border-t border-white/5 flex justify-center">
            <a
              href="https://amal42.pages.dev"
              target="_blank"
              rel="noopener noreferrer"
              style={{ fontFamily: 'var(--font-display)' }}
              className="group inline-flex items-center gap-2.5 px-4 py-2 rounded-full bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 hover:border-[#E50914]/50 shadow-[0_0_24px_rgba(229,9,20,0.08)] hover:shadow-[0_0_28px_rgba(229,9,20,0.22)] text-sm sm:text-base font-medium tracking-wide transition-all duration-300"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-[#E50914] shadow-[0_0_8px_#E50914]" />
              <span className="text-[#B3B3B3] group-hover:text-white transition-colors">
                Designed and engineered by{' '}
                <span className="font-bold bg-gradient-to-r from-white via-[#ffe5e7] to-[#ff4d57] bg-clip-text text-transparent">
                  Amal
                </span>
              </span>
              <ArrowUpRight className="w-4 h-4 text-[#E50914] transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
            </a>
          </div>
        </div>
      </footer>

      {activeDoc && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setActiveDoc(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-[#181818] border border-white/15 p-6 shadow-2xl animate-modal-enter"
          >
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-lg font-bold text-white">{activeDoc.title}</h3>
              <button
                type="button"
                onClick={() => setActiveDoc(null)}
                aria-label="Close dialog"
                className="p-1.5 rounded-full hover:bg-white/10 text-[#B3B3B3] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-sm text-[#B3B3B3] leading-relaxed">{activeDoc.body}</p>
            {activeDoc.id === 'about' && (
              <div className="mt-5 pt-4 border-t border-white/10">
                <a
                  href={TAB_TO_PATH.download || '/download'}
                  onClick={(e) => {
                    if (onNavigate) {
                      e.preventDefault();
                      setActiveDoc(null);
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
      )}
    </>
  );
}
