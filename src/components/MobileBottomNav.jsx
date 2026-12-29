import React, { useEffect, useRef, useState } from 'react';
import { resolveScrollNavVisibility } from '../utils/navScrollVisibility';
import LiquidGlass from './LiquidGlass';

const BOTTOM_NAV_ITEMS = [
  { id: 'home', label: 'Home' },
  { id: 'movies', label: 'Movies' },
  { id: 'tv', label: 'TV' },
  { id: 'search', label: 'Search' },
  { id: 'mylist', label: 'My List' },
];

function NavTabIcon({ id, active }) {
  const stroke = active ? '#FFFFFF' : 'rgba(245, 245, 250, 0.88)';

  switch (id) {
    case 'home':
      return active ? (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="#FFFFFF" aria-hidden="true">
          <path d="M12.71 2.29a1 1 0 0 0-1.42 0l-9 9A1 1 0 0 0 3 13h1v7a2 2 0 0 0 2 2h3.5a1 1 0 0 0 1-1v-4.5a1.5 1.5 0 0 1 3 0V21a1 1 0 0 0 1 1H18a2 2 0 0 0 2-2v-7h1a1 1 0 0 0 .71-1.71l-9-9Z" />
        </svg>
      ) : (
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke={stroke}
          strokeWidth="1.8"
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
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke={stroke}
          strokeWidth="1.8"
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
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke={stroke}
          strokeWidth="1.8"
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
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke={stroke}
          strokeWidth="1.9"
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
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill={active ? '#FFFFFF' : 'none'}
          stroke={stroke}
          strokeWidth="1.8"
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
  const activeIdx = BOTTOM_NAV_ITEMS.findIndex((item) => item.id === activeTab);

  return (
    <div
      data-testid="mobile-bottom-nav"
      data-visible={isShown ? 'true' : 'false'}
      style={{ bottom: 'calc(10px + env(safe-area-inset-bottom, 0px))' }}
      className={`md:hidden fixed inset-x-0 z-40 flex justify-center px-5 pointer-events-none transition-[transform,opacity] duration-[250ms] ease-[var(--motion-ease-standard)] ${
        isShown ? 'translate-y-0 opacity-100' : 'translate-y-[140%] opacity-0'
      }`}
    >
      <LiquidGlass
        as="nav"
        radius={27}
        refractionScale={28}
        chromaticFringe={5}
        aria-label="Mobile bottom navigation"
        className="pointer-events-auto w-full max-w-[356px] h-[54px] overflow-hidden"
        contentClassName="relative w-full h-full grid grid-cols-5 items-center p-1"
      >
        {activeIdx >= 0 && (
          <span
            aria-hidden="true"
            className="cinova-bottom-nav-indicator cinova-glass-active-pill pointer-events-none absolute top-1 bottom-1 left-1 rounded-[23px]"
            style={{
              width: `calc((100% - 8px) / ${BOTTOM_NAV_ITEMS.length})`,
              transform: `translate3d(${activeIdx * 100}%, 0, 0)`,
            }}
          />
        )}

        {BOTTOM_NAV_ITEMS.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate?.(item.id)}
              aria-current={active ? 'page' : undefined}
              className="cinova-press-icon relative z-10 flex flex-col items-center justify-center h-full min-h-[44px] rounded-[23px] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
            >
              <span className="relative z-10 inline-flex items-center justify-center">
                <NavTabIcon id={item.id} active={active} />
                {item.id === 'mylist' && myListCount > 0 && (
                  <span
                    className={`absolute -top-1 -right-2 min-w-[13px] h-[13px] px-0.5 rounded-full text-[8px] font-bold leading-[13px] text-white text-center shadow ${
                      active ? 'bg-black/80 ring-1 ring-white/40' : 'bg-[#C40812]'
                    }`}
                  >
                    {myListCount > 99 ? '99+' : myListCount}
                  </span>
                )}
              </span>

              <span
                className={`cinova-glass-text relative z-10 mt-[3px] text-[9.5px] leading-none tracking-[-0.01em] ${
                  active ? 'font-semibold text-white' : 'font-medium text-[rgba(245,245,250,0.88)]'
                }`}
              >
                {item.label}
              </span>
            </button>
          );
        })}
      </LiquidGlass>
    </div>
  );
}
