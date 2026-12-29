import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Bell,
  Bookmark,
  ChevronDown,
  Clapperboard,
  Clock,
  Film,
  Flame,
  Globe,
  Home,
  LogIn,
  LogOut,
  Menu,
  Search,
  ShieldCheck,
  Sparkles,
  Tv,
  X,
} from 'lucide-react';
import { getImageUrl, IMAGE_SIZES } from '../services/tmdbService';
import { useOverlayPresence } from '../hooks/useOverlayLifecycle';
import LiquidGlass from './LiquidGlass';

const NAV_ITEMS = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'movies', label: 'Movies', icon: Film },
  { id: 'tv', label: 'TV Shows', icon: Tv },
  { id: 'kdrama', label: 'K-Drama', icon: Clapperboard },
  { id: 'anime', label: 'Anime', icon: Sparkles },
  { id: 'trending', label: 'Trending', icon: Flame },
  { id: 'mylist', label: 'My List', icon: Bookmark },
];

const REGIONS = [
  { code: 'US', label: 'United States' },
  { code: 'IN', label: 'India' },
  { code: 'GB', label: 'United Kingdom' },
  { code: 'CA', label: 'Canada' },
  { code: 'AU', label: 'Australia' },
];

export function CinovaWordmark({ className = '' }) {
  return (
    <span className={`inline-flex items-center select-none ${className}`}>
      <img
        src="/cinova-logo.png"
        alt="CINOVA"
        width="140"
        height="36"
        className="h-7 md:h-6 lg:h-9 w-auto object-contain transition-transform duration-200 hover:scale-[1.03]"
        decoding="async"
      />
    </span>
  );
}

export function UserAvatar({ user, className = 'w-8 h-8 text-xs' }) {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [user?.avatarUrl]);

  if (user?.avatarUrl && !imgError) {
    return (
      <img
        src={user.avatarUrl}
        alt={user.displayName || user.identifier || 'Profile'}
        referrerPolicy="no-referrer"
        onError={() => setImgError(true)}
        className={`${className} rounded-xl object-cover border border-white/20 shadow shrink-0 bg-[#141418]`}
      />
    );
  }

  return (
    <div
      className={`${className} rounded-xl bg-gradient-to-br from-[#E50914] to-[#B00610] flex items-center justify-center font-extrabold text-white shadow shrink-0`}
    >
      {user?.displayName ? user.displayName.slice(0, 2).toUpperCase() : 'CN'}
    </div>
  );
}

export default function Navbar({
  activeTab,
  onNavigate,
  searchQuery,
  onSearchChange,
  onSearchSubmit,
  myListCount = 0,
  recentlyWatchedCount = 0,
  notifications = [],
  unreadCount = 0,
  onMarkNotificationsRead,
  onSelectTitle,
  preferences,
  onUpdatePreferences,
  user = null,
  syncStatus = 'idle',
  onOpenAuth,
  onOpenAccountSecurity,
  onLogout,
}) {
  const [scrolled, setScrolled] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);

  const searchInputRef = useRef(null);
  const notifRef = useRef(null);
  const profileRef = useRef(null);
  const desktopNavRef = useRef(null);
  const navBtnRefs = useRef({});
  const [navIndicator, setNavIndicator] = useState({ left: 0, width: 0, visible: false });

  const notifPresence = useOverlayPresence(notifOpen);
  const profilePresence = useOverlayPresence(profileOpen);
  const drawerPresence = useOverlayPresence(mobileMenuOpen);

  useLayoutEffect(() => {
    const updateIndicator = () => {
      const navEl = desktopNavRef.current;
      const btnEl = navBtnRefs.current[activeTab];
      if (!navEl || !btnEl || btnEl.offsetWidth === 0) {
        setNavIndicator((prev) => (prev.visible ? { ...prev, visible: false } : prev));
        return;
      }
      setNavIndicator({
        left: btnEl.offsetLeft,
        width: btnEl.offsetWidth,
        visible: true,
      });
    };

    updateIndicator();
    window.addEventListener('resize', updateIndicator);
    let ro = null;
    if (typeof ResizeObserver === 'function' && desktopNavRef.current) {
      ro = new ResizeObserver(updateIndicator);
      ro.observe(desktopNavRef.current);
    }
    return () => {
      window.removeEventListener('resize', updateIndicator);
      ro?.disconnect();
    };
  }, [activeTab, myListCount]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (searchOpen && searchInputRef.current) {
      searchInputRef.current.focus();
    }
  }, [searchOpen]);

  useEffect(() => {
    const handleOutside = (e) => {
      if (notifRef.current && !notifRef.current.contains(e.target)) {
        setNotifOpen(false);
      }
      if (profileRef.current && !profileRef.current.contains(e.target)) {
        setProfileOpen(false);
      }
    };
    const handleEscape = (e) => {
      if (e.key !== 'Escape') return;
      if (notifOpen) setNotifOpen(false);
      else if (profileOpen) setProfileOpen(false);
      else if (mobileMenuOpen) setMobileMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEscape);
    };
  }, [notifOpen, profileOpen, mobileMenuOpen]);

  const handleToggleNotif = () => {
    const next = !notifOpen;
    setNotifOpen(next);
    setProfileOpen(false);
    if (next && unreadCount > 0 && onMarkNotificationsRead) {
      onMarkNotificationsRead();
    }
  };

  const handleSearchIconClick = () => {
    if (!searchOpen) {
      setSearchOpen(true);
    } else if (searchQuery.trim()) {
      onSearchSubmit();
    } else {
      setSearchOpen(false);
    }
  };

  const handleSearchKeyDown = (e) => {
    if (e.key === 'Escape') {
      setSearchOpen(false);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      onSearchSubmit();
    }
  };

  return (
    <header
      className={`cinova-header-bar animate-cinova-bar-in fixed top-0 inset-x-0 z-40 pt-[env(safe-area-inset-top,0px)] ${
        mobileMenuOpen
          ? 'bg-black/88 backdrop-blur-2xl border-b border-[#E50914]/25 shadow-lg'
          : scrolled
          ? 'cinova-header-glass-scrolled'
          : 'bg-gradient-to-b from-black/78 via-black/32 to-transparent border-b border-transparent'
      }`}
    >
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-14 h-16 sm:h-[70px] flex items-center justify-between gap-2 lg:gap-3">
        {/* Left: Wordmark + Primary Nav */}
        <div className="flex items-center gap-3 lg:gap-6 min-w-0 flex-1">
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              onNavigate('home');
            }}
            className="shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] rounded cursor-pointer"
            aria-label="CINOVA Home"
          >
            <CinovaWordmark />
          </button>

          <LiquidGlass
            as="nav"
            radius={9999}
            refractionScale={28}
            chromaticFringe={5}
            className="hidden md:block min-w-0 max-w-full"
            contentClassName="relative flex items-center gap-0.5 lg:gap-1 p-1 min-w-0 overflow-x-auto no-scrollbar"
            aria-label="Primary navigation"
          >
            <div
              ref={desktopNavRef}
              className="relative flex items-center gap-0.5 lg:gap-1 min-w-0"
            >
              <span
                aria-hidden="true"
                className="cinova-nav-indicator cinova-glass-active-pill pointer-events-none absolute top-0 bottom-0 left-0 rounded-full"
                style={{
                  width: `${navIndicator.width}px`,
                  transform: `translate3d(${navIndicator.left}px, 0, 0)`,
                  opacity: navIndicator.visible ? 1 : 0,
                }}
              />
              {NAV_ITEMS.map((item) => {
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    ref={(el) => {
                      if (el) navBtnRefs.current[item.id] = el;
                    }}
                    type="button"
                    onClick={() => onNavigate(item.id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`cinova-press-btn cinova-glass-text relative z-10 shrink-0 whitespace-nowrap text-[11px] lg:text-[13px] transition-colors cursor-pointer px-2 lg:px-3.5 py-1.5 rounded-full ${
                      isActive
                        ? 'text-white font-semibold'
                        : 'text-[rgba(245,245,250,0.88)] hover:text-white hover:bg-white/[0.08] font-medium'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      {item.label}
                      {item.id === 'mylist' && myListCount > 0 && (
                        <span
                          className={`px-1.5 py-0.5 text-[10px] font-bold leading-none rounded-full ${
                            isActive
                              ? 'bg-black/75 text-white ring-1 ring-white/30'
                              : 'bg-[#C40812] text-white'
                          }`}
                        >
                          {myListCount}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </LiquidGlass>
        </div>

        {/* Right: Search, Notifications, Profile, Mobile Menu */}
        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          {/* Expandable Desktop/Tablet Search */}
          <LiquidGlass
            radius={9999}
            refractionScale={16}
            chromaticFringe={2.5}
            className={`hidden sm:block transition-all duration-300 ${
              searchOpen || searchQuery ? 'w-44 lg:w-56 xl:w-64' : 'w-10 h-10'
            }`}
            contentClassName={`flex items-center h-full ${
              searchOpen || searchQuery ? 'px-3.5 py-2' : 'justify-center'
            }`}
          >
            <button
              type="button"
              onClick={handleSearchIconClick}
              aria-label="Toggle search"
              className="text-white/95 hover:text-white shrink-0 cursor-pointer"
            >
              <Search className="w-4 h-4 sm:w-5 sm:h-5" />
            </button>
            {(searchOpen || searchQuery) && (
              <>
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => onSearchChange(e.target.value)}
                  onKeyDown={handleSearchKeyDown}
                  placeholder="Titles, genres, series..."
                  aria-label="Search movies and TV shows"
                  className="ml-2 w-full bg-transparent text-sm text-white placeholder-[#B4B4BE] focus:outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => onSearchChange('')}
                    aria-label="Clear search"
                    className="text-[#B4B4BE] hover:text-white ml-1 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </>
            )}
          </LiquidGlass>

          {/* Mobile Search Button */}
          <LiquidGlass
            as="button"
            type="button"
            radius={9999}
            refractionScale={14}
            chromaticFringe={2}
            onClick={() => {
              setMobileMenuOpen(false);
              onNavigate('search');
            }}
            aria-label="Search"
            className="cinova-press-icon sm:hidden w-10 h-10 cursor-pointer shrink-0"
            contentClassName="w-full h-full flex items-center justify-center text-white"
          >
            <Search className="w-[18px] h-[18px]" />
          </LiquidGlass>

          {/* Notifications Dropdown */}
          <div className="relative" ref={notifRef}>
            <LiquidGlass
              as="button"
              type="button"
              radius={9999}
              refractionScale={14}
              chromaticFringe={2}
              onClick={handleToggleNotif}
              aria-label="Notifications"
              aria-expanded={notifOpen}
              className="cinova-press-icon w-10 h-10 sm:w-11 sm:h-11 cursor-pointer shrink-0"
              contentClassName="relative w-full h-full flex items-center justify-center text-white"
            >
              <Bell className="w-[18px] h-[18px]" />
              {unreadCount > 0 && (
                <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-[#FF453A] ring-2 ring-black" />
              )}
            </LiquidGlass>

            {notifPresence.mounted && (
              <div
                data-phase={notifPresence.phase}
                className="cinova-menu-popover fixed left-3 right-3 top-16 sm:absolute sm:left-auto sm:right-0 sm:top-full sm:mt-3 sm:w-96 max-h-[75dvh] flex flex-col rounded-2xl bg-[#141418]/98 backdrop-blur-xl border border-white/15 shadow-2xl overflow-hidden z-50"
              >
                <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
                  <span className="text-xs font-bold uppercase tracking-wider text-white">
                    New & Upcoming Spotlight
                  </span>
                  <span className="text-[11px] text-[#808080] shrink-0">Live from TMDB</span>
                </div>
                <div className="max-h-80 overflow-y-auto divide-y divide-white/5">
                  {notifications.length === 0 ? (
                    <p className="p-4 text-xs text-[#808080]">No recent release alerts.</p>
                  ) : (
                    notifications.slice(0, 6).map((item) => {
                      const img = getImageUrl(
                        item.backdropPath || item.posterPath,
                        item.backdropPath ? 'w300' : IMAGE_SIZES.posterSm
                      );
                      return (
                        <button
                          key={`${item.mediaType}-${item.id}`}
                          type="button"
                          onClick={() => {
                            setNotifOpen(false);
                            onSelectTitle(item);
                          }}
                          className="w-full text-left px-4 py-3 flex items-center gap-3 hover:bg-white/5 transition cursor-pointer"
                        >
                          {img ? (
                            <img
                              src={img}
                              alt={item.title}
                              loading="eager"
                              className="w-14 h-9 object-cover rounded bg-[#262626] shrink-0"
                            />
                          ) : (
                            <div className="w-14 h-9 rounded bg-[#262626] shrink-0" />
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-semibold text-white truncate">{item.title}</p>
                            <p className="text-xs text-[#B3B3B3]">
                              {item.releaseDate || 'Now Playing'} · {item.mediaType === 'tv' ? 'Series' : 'Movie'}
                            </p>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Profile & Preferences Dropdown */}
          <div className="relative" ref={profileRef}>
            <LiquidGlass
              as="button"
              type="button"
              radius={16}
              refractionScale={12}
              chromaticFringe={2}
              onClick={() => {
                setProfileOpen((p) => !p);
                setNotifOpen(false);
              }}
              aria-label="Profile and preferences"
              aria-expanded={profileOpen}
              className={`cursor-pointer ${profileOpen ? 'ring-2 ring-[#E50914]/80' : ''}`}
              contentClassName="flex items-center gap-1.5 p-1"
            >
              <UserAvatar user={user} className="w-8 h-8 sm:w-9 sm:h-9 text-xs" />
              <ChevronDown
                className={`hidden sm:block w-4 h-4 text-[#D4D4DC] mr-1 transition-transform ${
                  profileOpen ? 'rotate-180 text-white' : ''
                }`}
              />
            </LiquidGlass>

            {profilePresence.mounted && (
              <div
                data-phase={profilePresence.phase}
                className="cinova-menu-popover fixed left-3 right-3 top-[68px] sm:absolute sm:left-auto sm:right-0 sm:top-full sm:mt-3 sm:w-[336px] rounded-[22px] bg-[#141418]/98 backdrop-blur-xl border border-white/15 shadow-2xl p-4 z-50"
              >
                <div
                  aria-hidden="true"
                  className="hidden sm:block absolute right-6 -top-1.5 w-3 h-3 rotate-45 bg-[#141418] border-l border-t border-white/15"
                />

                <div className="flex items-center gap-3 pb-3.5">
                  <UserAvatar user={user} className="w-11 h-11 text-sm" />
                  <div className="min-w-0 flex-1">
                    <p
                      style={{ fontFamily: 'var(--font-display)' }}
                      className="text-base font-bold text-white truncate leading-tight"
                    >
                      {user?.displayName || 'CINOVA Guest'}
                    </p>
                    <p className="text-xs text-[#8E8E98] truncate mt-0.5">
                      {user
                        ? `${user.identifier} · ${syncStatus === 'offline' ? 'Offline queued' : 'D1 synced'}`
                        : `Local profile · ${myListCount} saved`}
                    </p>
                  </div>
                </div>

                {user ? (
                  <div className="mb-3 space-y-2 rounded-2xl bg-[#1A1A1F] border border-white/[0.08] p-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setProfileOpen(false);
                        onOpenAccountSecurity?.();
                      }}
                      className="w-full text-left px-2.5 py-2 rounded-xl text-xs font-semibold text-[#F4F4F5] hover:bg-white/10 transition flex items-center justify-between cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-[#46D369]" />
                        Account & Recovery
                      </span>
                      {!user.emailVerified && (
                        <span
                          className="w-2 h-2 rounded-full bg-amber-400"
                          title="Email verification pending"
                        />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setProfileOpen(false);
                        onLogout?.();
                      }}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.08] hover:bg-white/15 text-xs font-semibold text-white transition cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      Sign Out
                    </button>
                  </div>
                ) : (
                  <div className="mb-3 rounded-2xl bg-[#E50914]/[0.09] border border-[#E50914]/25 p-3.5 space-y-3">
                    <p className="text-xs text-[#E4E4E7] leading-relaxed">
                      Sign in to sync your list and watch history across devices.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setProfileOpen(false);
                        onOpenAuth?.();
                      }}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#E50914] hover:bg-[#F40612] text-sm font-bold text-white shadow-[0_6px_18px_rgba(229,9,20,0.35)] transition cursor-pointer"
                    >
                      <LogIn className="w-4 h-4" />
                      Sign In / Sync Account
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2.5 mb-3">
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      onNavigate('mylist');
                    }}
                    className="rounded-2xl bg-[#1A1A1F] hover:bg-[#22222A] border border-white/[0.08] p-3.5 text-left transition cursor-pointer"
                  >
                    <div className="flex items-center justify-between">
                      <span
                        style={{ fontFamily: 'var(--font-display)' }}
                        className="text-xl font-bold text-white leading-none"
                      >
                        {myListCount}
                      </span>
                      <Bookmark className="w-4 h-4 text-[#E50914]" />
                    </div>
                    <span className="block text-xs text-[#A1A1AA] mt-2">My List</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      onNavigate('history');
                    }}
                    className="rounded-2xl bg-[#1A1A1F] hover:bg-[#22222A] border border-white/[0.08] p-3.5 text-left transition cursor-pointer"
                  >
                    <div className="flex items-center justify-between">
                      <span
                        style={{ fontFamily: 'var(--font-display)' }}
                        className="text-xl font-bold text-white leading-none"
                      >
                        {recentlyWatchedCount}
                      </span>
                      <Clock className="w-4 h-4 text-[#E50914]" />
                    </div>
                    <span className="block text-xs text-[#A1A1AA] mt-2 truncate">
                      Recently Watched
                    </span>
                  </button>
                </div>

                <div className="rounded-2xl bg-[#1A1A1F] border border-white/[0.08] overflow-hidden">
                  <label className="block p-3.5">
                    <span className="flex items-center gap-2 text-xs font-medium text-[#A1A1AA] mb-2">
                      <Globe className="w-3.5 h-3.5 text-[#8E8E98]" />
                      Watch provider region
                    </span>
                    <select
                      value={preferences?.region || 'US'}
                      onChange={(e) => onUpdatePreferences?.({ region: e.target.value })}
                      className="w-full rounded-xl bg-[#121216] border border-white/10 px-3 py-2 text-xs sm:text-sm font-medium text-white focus:outline-none focus:border-[#E50914]"
                    >
                      {REGIONS.map((r) => (
                        <option key={r.code} value={r.code}>
                          {r.label} ({r.code})
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="flex items-center justify-between gap-3 px-3.5 py-3 border-t border-white/[0.08] cursor-pointer">
                    <span className="text-xs sm:text-sm font-medium text-[#F4F4F5]">
                      Autoplay next episode
                    </span>
                    <span className="relative inline-flex items-center shrink-0">
                      <input
                        type="checkbox"
                        checked={preferences?.autoplayNextEpisode !== false}
                        onChange={(e) =>
                          onUpdatePreferences?.({ autoplayNextEpisode: e.target.checked })
                        }
                        className="sr-only peer"
                      />
                      <span className="w-11 h-6 rounded-full bg-white/15 peer-checked:bg-[#E50914] transition-colors after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:w-5 after:h-5 after:rounded-full after:bg-white after:shadow-sm after:transition-transform peer-checked:after:translate-x-5" />
                    </span>
                  </label>
                </div>
              </div>
            )}
          </div>

          {/* Mobile Hamburger */}
          <LiquidGlass
            as="button"
            type="button"
            radius={9999}
            refractionScale={14}
            chromaticFringe={2}
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label="Toggle menu"
            aria-expanded={mobileMenuOpen}
            className="cinova-press-icon md:hidden w-10 h-10 cursor-pointer shrink-0"
            contentClassName="w-full h-full flex items-center justify-center text-white"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </LiquidGlass>
        </div>
      </div>

      {/* Mobile Navigation Drawer */}
      {drawerPresence.mounted && (
        <div
          data-phase={drawerPresence.phase}
          className="cinova-drawer-panel md:hidden border-t border-white/10 bg-[#080808]/98 px-4 py-4 space-y-1"
        >
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onNavigate(item.id);
                }}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium transition cursor-pointer ${
                  isActive
                    ? 'bg-[#E50914]/15 text-white border border-[#E50914]/40'
                    : 'text-[#B3B3B3] hover:text-white hover:bg-white/5'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className="w-4 h-4 text-[#E50914]" />
                  {item.label}
                </span>
                {item.id === 'mylist' && myListCount > 0 && (
                  <span className="px-2 py-0.5 text-xs rounded-full bg-[#E50914] text-white font-semibold">
                    {myListCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </header>
  );
}
