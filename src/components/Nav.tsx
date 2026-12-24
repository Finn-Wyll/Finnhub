import { BookmarkSimple, FilmSlate, GearSix, House, MagnifyingGlass, Television, X } from '@phosphor-icons/react';
import { NavLink, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useEffect, useRef, useState } from 'react';
import { isTV } from '../lib/input';
import { Logo } from './Logo';
import { IconButton } from './Button';

const LINKS = [
  { to: '/', label: 'Home', icon: House, end: true },
  { to: '/movies', label: 'Films', icon: FilmSlate },
  { to: '/tv', label: 'Series', icon: Television },
  { to: '/watchlist', label: 'Watchlist', icon: BookmarkSimple },
];

/**
 * Translucent top bar. It sits over the hero and gains its material only once
 * content scrolls underneath (IntersectionObserver on a sentinel, no scroll listener).
 */
export function TopNav() {
  const [solid, setSolid] = useState(false);
  const [tv] = useState(isTV);
  const { pathname } = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    const sentinel = document.getElementById('top-sentinel');
    if (!sentinel) return;
    const io = new IntersectionObserver(([e]) => setSolid(!e.isIntersecting));
    io.observe(sentinel);
    return () => io.disconnect();
  }, [pathname]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (e.key === '/' && !/input|textarea|select/i.test(target.tagName) && !target.isContentEditable) {
        e.preventDefault();
        // The nav search box when it is on screen (desktop), otherwise the search page.
        if (!focusNavSearch()) navigate('/search');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate]);

  return (
    <header
      className={`fixed inset-x-0 top-0 z-30 transition-[background-color,backdrop-filter,border-color] duration-300 ${
        solid ? 'glass !rounded-none border-x-0 border-t-0 !shadow-none' : 'border-b border-transparent'
      }`}
    >
      {/* Legibility scrim over hero art; taller than the bar so it has no visible edge. */}
      <div
        aria-hidden
        className={`pointer-events-none absolute inset-x-0 top-0 -z-10 h-32 bg-gradient-to-b from-bg/80 via-bg/30 to-transparent transition-opacity duration-300 ${solid ? 'opacity-0' : 'opacity-100'}`}
      />
      <a
        href="#main"
        className="absolute left-4 top-2 -translate-y-20 rounded-full bg-text px-4 py-2 text-sm text-bg focus:translate-y-0"
      >
        Skip to content
      </a>
      <nav aria-label="Primary" data-row="current" className="mx-auto flex h-16 max-w-[var(--page-max)] items-center gap-8 page-x">
        <NavLink to="/" aria-label="Finnhub home" tabIndex={tv ? -1 : undefined} className="press flex rounded-lg">
          <Logo />
        </NavLink>
        <ul className="hidden items-center gap-1 md:flex">
          {LINKS.map(({ to, label, end }) => (
            <li key={to}>
              <NavLink
                to={to}
                end={end}
                className={({ isActive }) =>
                  `press tv-fill relative block rounded-full px-3.5 py-2 text-[0.9375rem] font-medium ${
                    isActive ? 'text-text' : 'text-text-2 hover:text-text'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    {label}
                    {isActive && <span className="absolute inset-x-3.5 -bottom-0.5 h-0.5 rounded-full bg-accent" aria-hidden />}
                  </>
                )}
              </NavLink>
            </li>
          ))}
        </ul>
        <div className="ml-auto flex items-center gap-2">
          <NavSearch />
          <IconButton label="Settings" onClick={() => navigate('/settings')}>
            <GearSix size={18} aria-hidden />
          </IconButton>
        </div>
      </nav>
    </header>
  );
}

export const NAV_SEARCH_ID = 'nav-search';

/** Focus the nav search box if it is on screen. Returns false when it is hidden (small screens). */
export function focusNavSearch(): boolean {
  const el = document.getElementById(NAV_SEARCH_ID) as HTMLInputElement | null;
  if (!el || el.offsetParent === null) return false;
  el.focus({ preventScroll: true });
  return true;
}

/**
 * The desktop search box: a real input, so one click focuses it on any page.
 * Typing takes you to /search and keeps the query in the URL (shareable, Back works).
 * On small screens it is hidden and the search page has its own input.
 */
function NavSearch() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const onSearch = pathname === '/search';
  const q = onSearch ? params.get('q') ?? '' : '';
  const [text, setText] = useState(q);
  const input = useRef<HTMLInputElement>(null);
  // The query this box last wrote to the URL. Any other URL change (Back, a link, leaving
  // the search page) is the URL moving underneath us, and the box follows it, even while focused;
  // otherwise Back would be undone by the next debounce.
  const written = useRef(q);
  // On a TV, focusing a text field opens the on-screen keyboard over the page, so passing over this
  // box with the remote must not: it is read-only until OK is pressed.
  const [tv] = useState(isTV);
  const [editing, setEditing] = useState(false);
  const reopening = useRef(false);
  useEffect(() => {
    const el = input.current;
    if (!tv || !editing || !el) return;
    // The keyboard opens when an editable field gains focus, so give it focus afresh.
    reopening.current = true;
    el.blur();
    el.focus({ preventScroll: true });
    reopening.current = false;
  }, [tv, editing]);
  useEffect(() => {
    if (q === written.current) return;
    written.current = q;
    setText(q);
  }, [q]);

  // Debounce typing into the URL. The first keystroke from another page pushes /search
  // (so Back returns there); refinements replace.
  useEffect(() => {
    const trimmed = text.trim();
    if (trimmed === q) return;
    if (!onSearch && !trimmed) return;
    const t = window.setTimeout(() => {
      written.current = trimmed;
      navigate(trimmed ? `/search?q=${encodeURIComponent(trimmed)}` : '/search', { replace: onSearch });
    }, onSearch ? 250 : 120);
    return () => window.clearTimeout(t);
  }, [text, q, onSearch, navigate]);

  return (
    <form
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        const trimmed = text.trim();
        written.current = trimmed;
        navigate(trimmed ? `/search?q=${encodeURIComponent(trimmed)}` : '/search', { replace: onSearch });
      }}
      className="glass nav-search group relative hidden h-10 w-64 items-center rounded-full text-sm transition-[border-color,box-shadow] duration-200 md:flex"
    >
      <MagnifyingGlass size={16} className="pointer-events-none absolute left-4 text-text-2" aria-hidden />
      <input
        id={NAV_SEARCH_ID}
        ref={input}
        type="search"
        inputMode="search"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="search"
        aria-label="Search films, series and people"
        placeholder="Search…"
        value={text}
        onChange={(e) => setText(e.target.value)}
        readOnly={tv && !editing}
        onBlur={() => {
          if (!reopening.current) setEditing(false);
        }}
        onKeyDown={(e) => {
          if (tv && !editing && e.key === 'Enter') {
            e.preventDefault();
            setEditing(true);
            return;
          }
          // Samsung's keyboard sends these for Done and Cancel.
          if (e.keyCode === 65376 || e.keyCode === 65385) setEditing(false);
          if (e.key === 'Escape') {
            if (text) setText('');
            else input.current?.blur();
          }
        }}
        className="size-full rounded-full bg-transparent pl-10 pr-10 text-text outline-none placeholder:text-text-2 [&::-webkit-search-cancel-button]:hidden"
      />
      {text ? (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => {
            setText('');
            input.current?.focus();
          }}
          className="press absolute right-1.5 grid size-7 place-items-center rounded-full text-text-2 hover:bg-surface-2 hover:text-text"
        >
          <X size={12} weight="bold" aria-hidden />
        </button>
      ) : (!tv && (
        <kbd className="pointer-events-none absolute right-3 rounded-md border border-line px-1.5 font-mono text-xs text-text-3 group-focus-within:opacity-0" aria-hidden>
          /
        </kbd>
      ))}
    </form>
  );
}

/** Bottom tab bar on small screens, in the thumb zone. */
export function TabBar() {
  const tabs = [...LINKS.slice(0, 3), { to: '/search', label: 'Search', icon: MagnifyingGlass }, LINKS[3]];
  return (
    <nav
      aria-label="Tabs"
      className="glass fixed inset-x-3 bottom-[max(12px,env(safe-area-inset-bottom))] z-30 rounded-full md:hidden"
    >
      <ul className="grid grid-cols-5">
        {tabs.map(({ to, label, icon: Icon, ...rest }) => (
          <li key={to}>
            <NavLink
              to={to}
              end={'end' in rest ? rest.end : undefined}
              className={({ isActive }) =>
                `press flex h-14 flex-col items-center justify-center gap-0.5 text-[0.6875rem] font-medium ${
                  isActive ? 'text-text' : 'text-text-3'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <Icon size={22} weight={isActive ? 'fill' : 'regular'} aria-hidden />
                  {label}
                </>
              )}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
