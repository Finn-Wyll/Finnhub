import { Info, Play, SpeakerHigh, SpeakerSlash } from '@phosphor-icons/react';
import { animate } from 'animejs';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useTmdb } from '../app-context';
import type { TitleDetail, TitleSummary } from '../core/models';
import { useContinue } from '../hooks/useContinue';
import { isTV } from '../lib/input';
import { runtime } from '../lib/format';
import { prefersReducedMotion, springs } from '../lib/motion';
import { LinkButton } from './Button';
import { Img } from './Img';
import { titleHref } from './PosterCard';
import { Rating } from './Rating';
import { WatchlistButton } from './WatchlistButton';

/**
 * Netflix-style preview: dwell on a title (mouse hover, or D-pad/keyboard focus)
 * and a panel grows out of the card with the synopsis, details and a muted
 * trailer. One shared panel for the whole app. Pointer previews are interactive
 * (Play, Watchlist, More Info, sound); focus previews are informational, since
 * the focused card itself opens the title (OK/Enter).
 */

type Via = 'pointer' | 'focus';
interface Target {
  item: TitleSummary;
  el: HTMLElement;
  via: Via;
}

interface PreviewApi {
  hover: (item: TitleSummary, el: HTMLElement) => void;
  leave: () => void;
  focus: (item: TitleSummary, el: HTMLElement) => void;
  blur: () => void;
}

const noop = () => {};
const Ctx = createContext<PreviewApi>({ hover: noop, leave: noop, focus: noop, blur: noop });
export const usePreview = () => useContext(Ctx);

const HOVER_DELAY = 450;
const FOCUS_DELAY = 700;
/** On a TV the panel covers the neighbouring cards, so it waits until the viewer has clearly stopped. */
const TV_FOCUS_DELAY = 1200;
const CLOSE_DELAY = 160;
/** The trailer starts only after the preview has been open this long, so skimming past cards does not load videos. */
const TRAILER_DWELL = 900;

export function PreviewProvider({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<Target | null>(null);
  const [closing, setClosing] = useState(false);
  const openTimer = useRef<number>(undefined);
  const closeTimer = useRef<number>(undefined);
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const playFor = useContinue();
  const targetRef = useRef(target);
  targetRef.current = target;

  const clear = () => {
    window.clearTimeout(openTimer.current);
    window.clearTimeout(closeTimer.current);
  };
  const show = useCallback((t: Target, delay: number) => {
    clear();
    openTimer.current = window.setTimeout(() => {
      setClosing(false);
      setTarget(t);
    }, delay);
  }, []);
  const hide = useCallback((delay: number) => {
    window.clearTimeout(openTimer.current);
    window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => setClosing(true), delay);
  }, []);

  const api = useMemo<PreviewApi>(
    () => ({
      hover: (item, el) => {
        // Switching between cards while one preview is open feels quicker than the first open.
        show({ item, el, via: 'pointer' }, targetRef.current ? 250 : HOVER_DELAY);
      },
      leave: () => hide(CLOSE_DELAY),
      focus: (item, el) => {
        if (!el.matches(':focus-visible')) return; // taps and clicks do not open previews
        show({ item, el, via: 'focus' }, isTV() ? TV_FOCUS_DELAY : FOCUS_DELAY);
      },
      blur: () => {
        if (targetRef.current?.via === 'focus' || !targetRef.current) hide(60);
      },
    }),
    [show, hide],
  );

  // Close on navigation, on scrolling the page, and on Escape.
  useEffect(() => {
    clear();
    setTarget(null);
  }, [pathname]);
  useEffect(() => {
    if (!target) return;
    const onWheel = () => hide(0);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') hide(0);
      // Play on the remote (or keyboard media key) while a title's preview is up: start it.
      if ((e.key === 'MediaPlayPause' || e.key === 'MediaPlay') && document.activeElement === target.el) {
        e.preventDefault();
        navigate(playFor(target.item).href);
      }
    };
    window.addEventListener('wheel', onWheel, { passive: true });
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKey);
    };
  }, [target, hide, navigate, playFor]);
  useEffect(() => clear, []);

  return (
    <Ctx.Provider value={api}>
      {children}
      {target &&
        createPortal(
          <Preview
            key={`${target.item.mediaType}-${target.item.id}`}
            target={target}
            closing={closing}
            onPointerEnter={() => window.clearTimeout(closeTimer.current)}
            onPointerLeave={() => hide(CLOSE_DELAY)}
            onExited={() => {
              setTarget(null);
              setClosing(false);
            }}
          />,
          document.body,
        )}
    </Ctx.Provider>
  );
}

const YT = 'https://www.youtube-nocookie.com';

function Preview({
  target,
  closing,
  onPointerEnter,
  onPointerLeave,
  onExited,
}: {
  target: Target;
  closing: boolean;
  onPointerEnter: () => void;
  onPointerLeave: () => void;
  onExited: () => void;
}) {
  const client = useTmdb();
  const playFor = useContinue();
  const { item, el, via } = target;
  const interactive = via === 'pointer';
  const ref = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [detail, setDetail] = useState<TitleDetail | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number; width: number } | null>(null);
  const [dwelt, setDwelt] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const [muted, setMuted] = useState(true);
  const entered = useRef(false);

  // Details (genres, runtime, trailer): cached by the client, so revisiting a card is instant.
  useEffect(() => {
    const ac = new AbortController();
    client.detail(item.mediaType, item.id, ac.signal).then(setDetail, () => {});
    return () => ac.abort();
  }, [client, item.mediaType, item.id]);

  useEffect(() => {
    const t = window.setTimeout(() => setDwelt(true), TRAILER_DWELL);
    return () => window.clearTimeout(t);
  }, []);

  // Place over the card: wider than it, centred on it, kept inside the viewport and below the nav.
  useLayoutEffect(() => {
    const r = el.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    // Sized with the text, which is larger on TVs.
    const unit = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;
    const width = Math.round(Math.min(Math.max(r.width * 1.75, 300 * unit), 380 * unit, vw - 32));
    const left = Math.min(Math.max(r.left + r.width / 2 - width / 2, 16), vw - width - 16);
    setPos({ left, top: r.top - 24, width });
  }, [el]);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || !pos) return;
    const h = node.offsetHeight;
    const top = Math.min(Math.max(pos.top, 76), window.innerHeight - h - 16);
    if (Math.abs(top - pos.top) > 1) setPos({ ...pos, top: Math.max(76, top) });
  }, [pos, detail]);

  // Grow out of the card on enter; shrink back into it on exit (same path both ways).
  const fromCard = () => {
    const node = ref.current!;
    const r = el.getBoundingClientRect();
    const p = node.getBoundingClientRect();
    node.style.transformOrigin = `${r.left + r.width / 2 - p.left}px ${r.top + r.height / 2 - p.top}px`;
    return Math.min(1, r.width / p.width);
  };
  useEffect(() => {
    const node = ref.current;
    if (!node || !pos) return;
    if (!closing) {
      // Reopened while shrinking away: continue from where it is now rather than restarting.
      const again = entered.current;
      entered.current = true;
      const anim = prefersReducedMotion()
        ? animate(node, { opacity: again ? 1 : [0, 1], duration: 160, ease: 'linear' })
        : animate(node, again ? { opacity: 1, scale: 1, ease: springs.default() } : { opacity: [0, 1], scale: [fromCard(), 1], ease: springs.default() });
      return () => {
        anim.pause();
      };
    }
    // Leaving: a short timed curve back into the card (springs take ~1s to settle fully).
    const anim = prefersReducedMotion()
      ? animate(node, { opacity: 0, duration: 120, ease: 'linear' })
      : animate(node, { opacity: 0, scale: fromCard(), duration: 200, ease: 'inQuad' });
    anim.then(onExited);
    return () => {
      anim.pause();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closing, pos === null]);

  // Trailer state from YouTube's iframe API messages: show it only once it is really playing.
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== YT || e.source !== frame.current?.contentWindow || typeof e.data !== 'string') return;
      try {
        const msg = JSON.parse(e.data) as { event?: string; info?: { playerState?: number } | number };
        if (msg.event === 'onError') setFailed(true);
        const state = typeof msg.info === 'number' ? msg.info : msg.info?.playerState;
        if ((msg.event === 'onStateChange' || msg.event === 'infoDelivery') && state === 1) setPlaying(true);
      } catch {
        /* not a player message */
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const command = (func: string) => frame.current?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args: [] }), YT);
  const toggleSound = () => {
    command(muted ? 'unMute' : 'mute');
    setMuted(!muted);
  };

  const trailer = detail?.trailer && detail.trailer.site === 'YouTube' ? detail.trailer : null;
  const showTrailer = !!trailer && dwelt && !failed;
  const play = playFor(detail ?? item);
  const type = item.mediaType === 'movie' ? 'Film' : 'Series';
  const length =
    detail && detail.mediaType === 'tv' && detail.seasons.length
      ? `${detail.seasons.length} ${detail.seasons.length === 1 ? 'season' : 'seasons'}`
      : detail?.runtime
        ? runtime(detail.runtime)
        : null;
  const overview = item.overview || detail?.overview || '';

  return (
    <div
      ref={ref}
      role={interactive ? 'dialog' : undefined}
      aria-label={interactive ? `${item.title} preview` : undefined}
      aria-hidden={interactive && !closing ? undefined : true}
      onPointerEnter={interactive ? onPointerEnter : undefined}
      onPointerLeave={interactive ? onPointerLeave : undefined}
      style={pos ? { left: pos.left, top: pos.top, width: pos.width } : { visibility: 'hidden' }}
      // Solid, not glass: it sits over busy poster art, where a translucent panel would lose legibility.
      className={`fixed z-40 overflow-hidden rounded-[var(--radius-panel)] border border-line-strong bg-surface opacity-0 shadow-[0_24px_60px_-20px_rgb(0_0_0/0.65)] ${interactive && !closing ? '' : 'pointer-events-none'}`}
    >
      <div className="relative aspect-video overflow-hidden bg-surface-2">
        <Img path={item.backdropPath ?? detail?.backdropPath} size="w780" alt="" fallback={item.title} className="absolute inset-0 size-full object-cover" />
        {showTrailer && (
          <iframe
            ref={frame}
            title={`${item.title} trailer`}
            src={`${YT}/embed/${encodeURIComponent(trailer.key)}?autoplay=1&mute=1&controls=0&loop=1&playlist=${encodeURIComponent(trailer.key)}&playsinline=1&rel=0&modestbranding=1&disablekb=1&iv_load_policy=3&enablejsapi=1&origin=${encodeURIComponent(window.location.origin)}`}
            allow="autoplay; encrypted-media"
            referrerPolicy="strict-origin-when-cross-origin"
            tabIndex={-1}
            onLoad={() => frame.current?.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), YT)}
            // Scaled up slightly so YouTube's own edges and corner overlays stay off-frame.
            className={`pointer-events-none absolute inset-0 size-full scale-[1.18] border-0 transition-opacity duration-500 ${playing ? 'opacity-100' : 'opacity-0'}`}
          />
        )}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/60 to-transparent" aria-hidden />
        {interactive && playing && (
          <button
            type="button"
            onClick={toggleSound}
            aria-label={muted ? 'Turn trailer sound on' : 'Mute trailer'}
            className="press glass-dark absolute bottom-2.5 right-2.5 grid size-9 place-items-center rounded-full text-white"
          >
            {muted ? <SpeakerSlash size={16} aria-hidden /> : <SpeakerHigh size={16} aria-hidden />}
          </button>
        )}
      </div>

      <div className="p-4">
        {interactive && (
          <div className="mb-3.5 flex items-center gap-2">
            <LinkButton to={play.href} size="sm" icon={<Play size={14} weight="fill" aria-hidden />}>
              {play.label}
            </LinkButton>
            <WatchlistButton item={detail ?? item} size="sm" />
            <Link
              to={titleHref(item)}
              aria-label={`More about ${item.title}`}
              title="More Info"
              className="press glass ml-auto grid size-9 shrink-0 place-items-center rounded-full text-text hover:bg-surface-2"
            >
              <Info size={18} aria-hidden />
            </Link>
          </div>
        )}
        <p className="truncate text-[1.0625rem] font-semibold tracking-[-0.01em]">{item.title}</p>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-text-2">
          {item.voteCount > 20 && <Rating value={item.rating} />}
          {item.year && <span className="tnum">{item.year}</span>}
          {length && <span>{length}</span>}
          {detail?.certification && <span className="rounded-md border border-line-strong px-1.5 text-xs font-medium">{detail.certification}</span>}
          <span>{type}</span>
        </div>
        {detail && detail.genres.length > 0 && <p className="mt-1.5 truncate text-sm text-text-3">{detail.genres.slice(0, 3).map((g) => g.name).join(', ')}</p>}
        {overview && <p className="mt-2.5 line-clamp-3 text-sm leading-relaxed text-text-2">{overview}</p>}
        {!interactive && <p className="mt-3 text-xs font-medium text-text-3">{isTV() ? 'Press OK to open' : 'Press Enter to open'}</p>}
      </div>
    </div>
  );
}
