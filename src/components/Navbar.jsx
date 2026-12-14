import React, { useEffect, useRef, useState } from 'react';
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
  Sparkles,
  Tv,
  X,
} from 'lucide-react';
import { getImageUrl, IMAGE_SIZES } from '../services/tmdbService';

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
        className="h-7 sm:h-9 w-auto object-contain transition-transform duration-200 hover:scale-[1.03]"
        decoding="async"
      />
    </span>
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
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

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
      className={`animate-cinova-bar-in fixed top-0 inset-x-0 z-40 transition-colors duration-300 ${
        scrolled || mobileMenuOpen
          ? 'bg-[#080808]/95 backdrop-blur-md border-b border-white/10 shadow-lg'
          : 'bg-gradient-to-b from-[#080808]/90 via-[#080808]/50 to-transparent'
      }`}
    >
      <div className="max-w-[1440px] mx-auto px-4 sm:px-8 lg:px-14 h-16 sm:h-[70px] flex items-center justify-between gap-3">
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

          <nav
            className="hidden md:flex items-center gap-3 lg:gap-4 xl:gap-6 min-w-0 overflow-x-auto no-scrollbar"
            aria-label="Primary navigation"
          >
            {NAV_ITEMS.map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.id)}
                  className={`relative shrink-0 whitespace-nowrap text-xs lg:text-sm font-medium transition-colors cursor-pointer py-1 ${
                    isActive ? 'text-white font-semibold' : 'text-[#B3B3B3] hover:text-white'
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5">
                    {item.label}
                    {item.id === 'mylist' && myListCount > 0 && (
                      <span className="px-1.5 py-0.5 text-[10px] font-bold leading-none rounded-full bg-[#E50914] text-white">
                        {myListCount}
                      </span>
                    )}
                  </span>
                  {isActive && (
                    <span className="absolute -bottom-1 left-0 right-0 h-0.5 rounded-full bg-[#E50914]" />
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Right: Search, Notifications, Profile, Mobile Menu */}
        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          {/* Expandable Desktop/Tablet Search */}
          <div
            className={`hidden sm:flex items-center transition-all duration-300 rounded-full border ${
              searchOpen || searchQuery
                ? 'w-44 lg:w-56 xl:w-64 bg-[#141414]/95 border-white/25 px-3 py-1.5'
                : 'w-9 border-transparent bg-transparent justify-center'
            }`}
          >
            <button
              type="button"
              onClick={handleSearchIconClick}
              aria-label="Toggle search"
              className="text-white/90 hover:text-white shrink-0 cursor-pointer"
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
                  className="ml-2 w-full bg-transparent text-sm text-white placeholder-[#808080] focus:outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => onSearchChange('')}
                    aria-label="Clear search"
                    className="text-[#808080] hover:text-white ml-1 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </>
            )}
          </div>

          {/* Mobile Search Button */}
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              onNavigate('search');
            }}
            aria-label="Search"
            className="sm:hidden p-2 rounded-full text-white/90 hover:text-white hover:bg-white/10 transition cursor-pointer"
          >
            <Search className="w-5 h-5" />
          </button>

          {/* Notifications Dropdown */}
          <div className="relative" ref={notifRef}>
            <button
              type="button"
              onClick={handleToggleNotif}
              aria-label="Notifications"
              className="relative p-2 rounded-full text-white/90 hover:text-white hover:bg-white/10 transition cursor-pointer"
            >
              <Bell className="w-5 h-5" />
              {unreadCount > 0 && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#E50914] ring-2 ring-[#080808]" />
              )}
            </button>

            {notifOpen && (
              <div className="fixed left-3 right-3 top-16 sm:absolute sm:left-auto sm:right-0 sm:top-full sm:mt-2 sm:w-96 max-h-[75dvh] flex flex-col rounded-xl bg-[#181818]/98 backdrop-blur-xl border border-white/15 shadow-2xl overflow-hidden z-50 animate-fade-up">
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
            <button
              type="button"
              onClick={() => {
                setProfileOpen((p) => !p);
                setNotifOpen(false);
              }}
              aria-label="Profile and preferences"
              className="flex items-center gap-1.5 p-1 rounded-full hover:bg-white/10 transition cursor-pointer"
            >
              <div className="w-8 h-8 rounded-md bg-gradient-to-br from-[#E50914] to-[#8A040B] flex items-center justify-center text-xs font-extrabold text-white shadow">
                {user?.displayName ? user.displayName.slice(0, 2).toUpperCase() : 'CN'}
              </div>
              <ChevronDown
                className={`hidden sm:block w-4 h-4 text-[#B3B3B3] transition-transform ${
                  profileOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {profileOpen && (
              <div className="absolute right-0 mt-2 w-68 rounded-xl bg-[#181818]/98 backdrop-blur-xl border border-white/15 shadow-2xl p-3 z-50 animate-fade-up">
                <div className="pb-2.5 mb-2.5 border-b border-white/10 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-white truncate">
                      {user?.displayName || 'CINOVA Guest'}
                    </p>
                    <p className="text-[11px] text-[#808080] truncate">
                      {user
                        ? `${user.identifier} · ${syncStatus === 'offline' ? 'Offline queued' : 'D1 synced'}`
                        : `Local profile · ${myListCount} saved`}
                    </p>
                  </div>
                </div>

                <label className="block mb-3">
                  <span className="flex items-center gap-1.5 text-[11px] font-medium text-[#B3B3B3] mb-1.5">
                    <Globe className="w-3.5 h-3.5" />
                    Watch Provider Region
                  </span>
                  <select
                    value={preferences?.region || 'US'}
                    onChange={(e) => onUpdatePreferences?.({ region: e.target.value })}
                    className="w-full rounded-md bg-[#141414] border border-white/15 px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-[#E50914]"
                  >
                    {REGIONS.map((r) => (
                      <option key={r.code} value={r.code}>
                        {r.label} ({r.code})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex items-center justify-between gap-2 px-2.5 py-2 mb-2 rounded-md bg-[#141414] border border-white/10 cursor-pointer">
                  <span className="text-xs text-[#E5E5E5]">Autoplay Next Episode</span>
                  <input
                    type="checkbox"
                    checked={preferences?.autoplayNextEpisode !== false}
                    onChange={(e) =>
                      onUpdatePreferences?.({ autoplayNextEpisode: e.target.checked })
                    }
                    className="accent-[#E50914] cursor-pointer"
                  />
                </label>

                <button
                  type="button"
                  onClick={() => {
                    setProfileOpen(false);
                    onNavigate('mylist');
                  }}
                  className="w-full text-left px-2.5 py-2 rounded-md text-xs font-medium text-[#B3B3B3] hover:text-white hover:bg-white/10 transition flex items-center justify-between cursor-pointer"
                >
                  <span>Open My List</span>
                  <span className="text-white font-semibold">{myListCount}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setProfileOpen(false);
                    onNavigate('history');
                  }}
                  className="w-full text-left px-2.5 py-2 rounded-md text-xs font-medium text-[#B3B3B3] hover:text-white hover:bg-white/10 transition flex items-center justify-between cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-[#E50914]" />
                    Recently Watched
                  </span>
                  <span className="text-white font-semibold">{recentlyWatchedCount}</span>
                </button>

                <div className="mt-2 pt-2 border-t border-white/10">
                  {user ? (
                    <button
                      type="button"
                      onClick={() => {
                        setProfileOpen(false);
                        onLogout?.();
                      }}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md bg-white/10 hover:bg-white/20 text-xs font-semibold text-white transition cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      Sign Out
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setProfileOpen(false);
                        onOpenAuth?.();
                      }}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md bg-[#E50914] hover:bg-[#F40612] text-xs font-semibold text-white transition cursor-pointer"
                    >
                      <LogIn className="w-3.5 h-3.5" />
                      Sign In / Sync Account
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Mobile Hamburger */}
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label="Toggle menu"
            className="md:hidden p-2 rounded-full text-white/90 hover:text-white hover:bg-white/10 transition cursor-pointer"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="md:hidden border-t border-white/10 bg-[#080808]/98 px-4 py-4 space-y-1 animate-fade-up">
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
