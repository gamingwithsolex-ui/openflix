import React, { useEffect, useRef, useState } from 'react';
import { resolveScrollNavVisibility } from '../utils/navScrollVisibility';

const BOTTOM_NAV_ITEMS = [
  { id: 'home', label: 'Home' },
  { id: 'movies', label: 'Movies' },
  { id: 'tv', label: 'TV' },
  { id: 'search', label: 'Search' },
  { id: 'mylist', label: 'My List' },
];

function NavTabIcon({ id, active }) {
  const stroke = active ? '#E50914' : '#B8B8C2';

  switch (id) {
    case 'home':
      return active ? (
        <svg width="19" height="19" viewBox="0 0 24 24" fill="#E50914" aria-hidden="true">
          <path d="M12.71 2.29a1 1 0 0 0-1.42 0l-9 9A1 1 0 0 0 3 13h1v7a2 2 0 0 0 2 2h3.5a1 1 0 0 0 1-1v-4.5a1.5 1.5 0 0 1 3 0V21a1 1 0 0 0 1 1H18a2 2 0 0 0 2-2v-7h1a1 1 0 0 0 .71-1.71l-9-9Z" />
        </svg>
      ) : (
        <svg
          width="19"
          height="19"
          viewBox="0 0 24 24"
          fill="none"
          stroke={stroke}
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M3 11.5 12 3l9 8.5V20a1.5 1.5 0 0 1-1.5 1.5h-5v-5.5a2.5 2.5 0 0 0-5 0v5.5h-5A1.5 1.5 0 0 1 3 20v-8.5Z" />
        </svg>
      );
    case 'movies':
      return (
        <svg
          width="19"
          height="19"
          viewBox="0 0 24 24"
          fill="none"
          stroke={stroke}
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <rect x="3" y="4" width="18" height="16" rx="2.5" />
          <path d="M7.5 4v16M16.5 4v16M3 9.5h4.5M3 14.5h4.5M16.5 9.5H21M16.5 14.5H21" />
        </svg>
      );
    case 'tv':
      return (
        <svg
          width="19"
          height="19"
          viewBox="0 0 24 24"
          fill="none"
          stroke={stroke}
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <rect x="3" y="5.5" width="18" height="12" rx="2.5" />
          <path d="M8.5 21h7M12 17.5V21" />
        </svg>
      );
    case 'search':
      return (
        <svg
          width="19"
          height="19"
          viewBox="0 0 24 24"
          fill="none"
          stroke={stroke}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.6-3.6" />
        </svg>
      );
    case 'mylist':
    default:
      return (
        <svg
          width="19"
          height="19"
          viewBox="0 0 24 24"
          fill={active ? '#E50914' : 'none'}
          stroke={stroke}
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M6.5 3.5h11a1 1 0 0 1 1 1v16l-6.5-4.3L5.5 20.5v-16a1 1 0 0 1 1-1Z" />
        </svg>
      );
  }
}

export default function MobileBottomNav({
  activeTab = 'home',
  onNavigate,
  myListCount = 0,
  hidden = false,
}) {
  const [visible, setVisible] = useState(true);
  const visibleRef = useRef(true);
  const lastScrollYRef = useRef(0);

  useEffect(() => {
    visibleRef.current = visible;
  }, [visible]);

  useEffect(() => {
    setVisible(true);
    visibleRef.current = true;
    lastScrollYRef.current = typeof window !== 'undefined' ? window.scrollY || 0 : 0;
  }, [activeTab]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;

    lastScrollYRef.current = window.scrollY || 0;

    const handleScroll = () => {
      const next = resolveScrollNavVisibility({
        currentY: window.scrollY || 0,
        lastY: lastScrollYRef.current,
        currentlyVisible: visibleRef.current,
      });
      lastScrollYRef.current = next.nextLastY;
      if (next.visible !== visibleRef.current) {
        visibleRef.current = next.visible;
        setVisible(next.visible);
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  const isShown = visible && !hidden;

  return (
    <div
      data-testid="mobile-bottom-nav"
      data-visible={isShown ? 'true' : 'false'}
      style={{ bottom: 'calc(10px + env(safe-area-inset-bottom, 0px))' }}
      className={`md:hidden fixed inset-x-0 z-40 flex justify-center px-4 pointer-events-none transition-all duration-300 ease-out ${
        isShown ? 'translate-y-0 opacity-100' : 'translate-y-[140%] opacity-0'
      }`}
    >
      <nav
        aria-label="Mobile bottom navigation"
        className="pointer-events-auto relative w-full max-w-[388px] grid grid-cols-5 items-center rounded-full px-1.5 py-1 bg-[#18181D]/40 backdrop-blur-2xl border border-white/[0.16] shadow-[0_12px_32px_rgba(0,0,0,0.58),inset_0_1px_0_rgba(255,255,255,0.14)] overflow-hidden"
      >
        {BOTTOM_NAV_ITEMS.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate?.(item.id)}
              aria-current={active ? 'page' : undefined}
              className="relative flex flex-col items-center justify-center min-h-[44px] py-1 rounded-full transition-transform active:scale-95 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
            >
              {active && (
                <span
                  aria-hidden="true"
                  style={{
                    background:
                      'radial-gradient(circle at 50% 42%, rgba(229, 9, 20, 0.34) 0%, rgba(229, 9, 20, 0.12) 48%, transparent 74%)',
                  }}
                  className="pointer-events-none absolute -inset-y-1 inset-x-0"
                />
              )}

              <span className="relative z-10 inline-flex items-center justify-center">
                <NavTabIcon id={item.id} active={active} />
                {item.id === 'mylist' && myListCount > 0 && (
                  <span className="absolute -top-1 -right-2 min-w-[14px] h-[14px] px-1 rounded-full bg-[#E50914] text-[8px] font-bold leading-[14px] text-white text-center shadow">
                    {myListCount > 99 ? '99+' : myListCount}
                  </span>
                )}
              </span>

              <span
                className={`relative z-10 mt-0.5 text-[10px] leading-none tracking-tight ${
                  active ? 'font-semibold text-[#FF4D57]' : 'font-medium text-[#B8B8C2]'
                }`}
              >
                {item.label}
              </span>

              <span
                aria-hidden="true"
                className={`relative z-10 mt-0.5 h-[2.5px] rounded-full transition-all duration-200 ${
                  active
                    ? 'w-3.5 bg-[#E50914] shadow-[0_0_8px_rgba(229,9,20,0.9)] opacity-100'
                    : 'w-0 bg-transparent opacity-0'
                }`}
              />
            </button>
          );
        })}
      </nav>
    </div>
  );
}
