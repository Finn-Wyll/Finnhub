import {
  ArrowClockwise,
  ArrowCounterClockwise,
  ArrowLeft,
  ArrowsIn,
  ArrowsOut,
  ClockClockwise,
  ClockCounterClockwise,
  CaretUp,
  ClosedCaptioning,
  HardDrives,
  Pause,
  Play,
  Queue,
  SkipForward,
  WarningCircle,
} from '@phosphor-icons/react';
import { animate } from 'animejs';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useApp, useTmdb } from '../app-context';
import type { Episode, MediaType, TitleDetail } from '../core/models';
import { Img } from '../components/Img';
import { ErrorState } from '../components/States';
import { ControlButton } from '../components/player/ControlButton';
import { EpisodeSheet } from '../components/player/EpisodeSheet';
import { MenuGroup, MenuOption, Popover } from '../components/player/Popover';
import { Scrubber } from '../components/player/Scrubber';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useQuery } from '../hooks/useQuery';
import { clock } from '../lib/format';
import { enter, prefersReducedMotion, springs } from '../lib/motion';
import { isMacSafari } from '../lib/browser';
import { isTizenApp, isTV } from '../lib/input';
import { SOURCE_ORDER, SOURCES, useVidfast, vidfastUrl, type Source } from '../lib/vidfast';
import NotFound from './NotFound';

/** Set once a TV viewer says sound already plays, so the "No sound?" offer stops appearing. */
const SOUND_OK_KEY = 'finnhub:tv-sound-ok';

/**
 * Player. VidFast plays the media in an iframe but ignores playback commands,
 * and clicks inside it open ad pop-ups (its ad script listens for mousedown). So the
 * embed never receives a pointer event, and our controls drive it through its URL:
 * each play, seek or subtitle change starts a new "session" (a fresh embed load at
 * the right second with autoPlay), and pause ends the session. Its own keyboard
 * shortcuts do work and never trigger ads, so while it plays it is given keyboard
 * focus: the viewer's real keys (Space, arrows, M for sound) then act on it directly.
 * Pages cannot send synthetic keys into a cross-origin frame, so our buttons cannot
 * use that path. The events VidFast posts back keep the clock, progress and up-next honest.
 */
export default function Player() {
  const { type, id, season, episode } = useParams();
  const mediaType: MediaType | null = type === 'movie' ? 'movie' : type === 'tv' ? 'tv' : null;
  const tid = Number(id);
  const s = Number(season ?? 1);
  const e = Number(episode ?? 1);
  if (!mediaType || !Number.isInteger(tid) || (mediaType === 'tv' && (!Number.isInteger(s) || !Number.isInteger(e)))) return <NotFound />;
  // Keyed per episode, so every episode starts from a clean session.
  return <PlayerView key={`${mediaType}-${tid}-${s}-${e}`} type={mediaType} id={tid} season={s} episode={e} />;
}

const SUBTITLES = [
  { id: null, label: 'Off' },
  { id: 'en', label: 'English' },
  { id: 'es', label: 'Spanish' },
  { id: 'fr', label: 'French' },
  { id: 'de', label: 'German' },
  { id: 'pt', label: 'Portuguese' },
] as const;

/**
 * An embed that has not reported within this time of starting is treated as stuck,
 * whether or not its page ever loaded (a host that is down never fires the iframe's load).
 */
const NO_ANSWER_MS = 25000;
/** After this long loading, say that it can take a while (and that pressing play again will not help). */
const SLOW_LOAD_MS = 10000;
/** Skips and scrubs that land within this window are combined into one reload. */
const SEEK_SETTLE_MS = 600;

const SOURCE_KEY = 'finnhub.player.source';
const readSource = (): Source => {
  try {
    const v = sessionStorage.getItem(SOURCE_KEY);
    return v && v in SOURCES ? (v as Source) : 'vidfast';
  } catch {
    return 'vidfast';
  }
};

const SUB_KEY = 'finnhub.player.sub';
const readSub = () => {
  try {
    return sessionStorage.getItem(SUB_KEY) || null;
  } catch {
    return null;
  }
};

interface Session {
  /** Increments on every embed load; the iframe is keyed by it. */
  n: number;
  /** Second the embed starts at, or null to let VidFast resume on its own. */
  at: number | null;
}

function PlayerView({ type, id, season, episode }: { type: MediaType; id: number; season: number; episode: number }) {
  const client = useTmdb();
  const navigate = useNavigate();
  const location = useLocation();
  const { progress } = useApp();
  const { data: title, error, retry } = useQuery((sig) => client.detail(type, id, sig), [type, id]);
  const { data: episodes } = useQuery((sig) => client.season(id, season, sig), [id, season], type === 'tv');
  const ep = episodes?.find((x) => x.episodeNumber === episode);

  useDocumentTitle(title ? (type === 'tv' ? `${title.title} S${season} E${episode}` : title.title) : 'Player');

  const root = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const flashRef = useRef<HTMLDivElement>(null);
  const captionsBtn = useRef<HTMLButtonElement>(null);
  const sourceBtn = useRef<HTMLButtonElement>(null);
  const episodesBtn = useRef<HTMLButtonElement>(null);
  const upNextRef = useRef<HTMLAnchorElement>(null);
  const chipRef = useRef<HTMLDivElement>(null);

  // Where this film or episode was left off, read once when it opens.
  const [resumedFrom] = useState(() => progress.resumeFor(type, id, season, episode));

  // Playback state. `wantPlay` is what the viewer asked for; `status.playing` is what the embed reports.
  const [session, setSession] = useState<Session>(() => ({ n: 0, at: resumedFrom > 0 ? resumedFrom : null }));
  // Opened before any interaction with the page (a direct link or refresh): wait for a
  // click, so the embed is allowed to start with sound where the browser permits it.
  const [wantPlay, setWantPlay] = useState(() => {
    try {
      return navigator.userActivation?.hasBeenActive ?? true;
    } catch {
      return true;
    }
  });
  const [pos, setPos] = useState(resumedFrom);
  const [dur, setDur] = useState(0);
  const [sub, setSubState] = useState<string | null>(readSub);
  const [source, setSourceState] = useState<Source>(readSource);
  // Sources already tried for this episode, so the automatic fallback never loops.
  const tried = useRef(new Set<Source>([source]));
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingSeek, setPendingSeek] = useState<number | null>(null);
  const [problem, setProblem] = useState<'unavailable' | 'stuck' | null>(null);
  // The session whose embed page has loaded (for the loading stage shown to the viewer).
  const [loadedN, setLoadedN] = useState<number | null>(null);
  // The session whose embed has reported `play` at least once.
  const [playedN, setPlayedN] = useState<number | null>(null);
  const sessionRef = useRef(session.n);
  sessionRef.current = session.n;

  const src = vidfastUrl(type, id, season, episode, { sub, startAt: session.at, source });

  const next = useMemo(() => nextEpisode(title, episodes, season, episode), [title, episodes, season, episode]);
  const nextHref = next ? `/watch/tv/${id}/${next.season}/${next.episode}` : null;

  const lastSave = useRef(0);
  const { status } = useVidfast(frameRef, String(session.n), {
    onEnded: () => {
      if (nextHref) navigate(nextHref, { replace: true });
      else setWantPlay(false);
    },
    onUnavailable: () => setProblem('unavailable'),
    onMediaData: (data) => {
      progress.merge(data);
      if (title) progress.describe(type, id, { title: title.title, poster_path: title.posterPath, backdrop_path: title.backdropPath });
    },
    onEvent: (event, { currentTime, duration: total }) => {
      if (event === 'play') setPlayedN(sessionRef.current);
      if (total > 0) setDur(total);
      // A fresh embed can report 0 before it reaches startAt; only trust positions past the first second.
      if (currentTime >= 1 || event === 'ended') setPos(event === 'ended' ? total : currentTime);
      if (!total || event === 'playerstatus') return;
      const now = performance.now();
      if (event === 'timeupdate' && now - lastSave.current < 5000) return;
      if (currentTime < 10 && event !== 'seeked' && event !== 'ended') return;
      lastSave.current = now;
      progress.record({
        type,
        id,
        season,
        episode,
        watched: event === 'ended' ? total : currentTime,
        duration: total,
        meta: title ? { title: title.title, poster_path: title.posterPath, backdrop_path: title.backdropPath } : undefined,
      });
    },
  });

  /** Load a new embed at `at` and play from there. */
  const startSession = useCallback((at: number) => {
    setProblem(null);
    setPendingSeek(null);
    setPos(at);
    setSession((s) => ({ n: s.n + 1, at }));
    setWantPlay(true);
  }, []);

  // A seek waits briefly so repeated skips or a scrub become a single reload.
  useEffect(() => {
    if (pendingSeek === null) return;
    const t = window.setTimeout(() => startSession(pendingSeek), SEEK_SETTLE_MS);
    return () => window.clearTimeout(t);
  }, [pendingSeek, startSession]);

  /** Switch embed host and reload at the current second. */
  const switchSource = useCallback(
    (next: Source) => {
      tried.current.add(next);
      setSourceState(next);
      try {
        sessionStorage.setItem(SOURCE_KEY, next);
      } catch {
        /* not remembered across episodes; fine */
      }
      startSession(pos);
    },
    [pos, startSession],
  );

  // Automatic fallback: when a host cannot play the title, or never responds, try the next untried one.
  useEffect(() => {
    if (!problem) return;
    const next = SOURCE_ORDER.find((x) => !tried.current.has(x));
    if (!next) {
      // Every source failed: the problem screen says so, and a stale "now playing" notice must not.
      setNotice(null);
      return;
    }
    setNotice(`${SOURCES[source].label} could not play this, so ${SOURCES[next].label} is playing it.`);
    switchSource(next);
  }, [problem, source, switchSource]);

  // "Starting" covers everything between asking to play and the embed's first `play` event.
  const hasPlayed = playedN === session.n;
  const starting = wantPlay && !problem && !hasPlayed;
  // Playing now, as reported; paused from the embed's own keys leaves the embed loaded.
  const playingNow = wantPlay && hasPlayed && status.playing;
  // Loading feedback: which stage we are in, and whether it is taking a while.
  const loadStage: 'connecting' | 'loading' | 'starting' = loadedN !== session.n ? 'connecting' : !status.ready ? 'loading' : 'starting';
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!starting) return;
    const t = window.setTimeout(() => setSlow(true), SLOW_LOAD_MS);
    return () => window.clearTimeout(t);
  }, [starting, session.n]);
  // Pressing play while loading must not restart the load (each press used to start it over);
  // it nudges the status text instead, so the press is acknowledged.
  const [nudge, setNudge] = useState(0);
  const statusRef = useRef<HTMLDivElement>(null);
  const ringRef = useRef<SVGSVGElement>(null);

  // An embed that never reports is stuck (slow, or its host is down): fall back or offer a retry
  // rather than showing "Starting" forever.
  useEffect(() => {
    if (!wantPlay || status.ready || problem) return;
    const t = window.setTimeout(() => setProblem('stuck'), NO_ANSWER_MS);
    return () => window.clearTimeout(t);
  }, [wantPlay, status.ready, problem, session.n]);

  const [menu, setMenu] = useState<'captions' | 'source' | null>(null);
  const [sheet, setSheet] = useState(false);
  const [idle, setIdle] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [drag, setDrag] = useState<number | null>(null);
  const [chipGone, setChipGone] = useState(false);
  const [flash, setFlash] = useState<{ icon: 'play' | 'pause' | 'back' | 'fwd'; n: number } | null>(null);
  const target = pendingSeek ?? pos;
  const time = drag ?? target;

  // Controls hide after 3s of inactivity while playing and nothing is open.
  const idleTimer = useRef<number>(undefined);
  const wake = useCallback(() => {
    setIdle(false);
    window.clearTimeout(idleTimer.current);
    idleTimer.current = window.setTimeout(() => setIdle(true), 3000);
  }, []);
  useEffect(() => () => window.clearTimeout(idleTimer.current), []);
  // Playback can start by itself (arriving from Play on a title page), and a menu can close without
  // any further input: start the countdown then too, or the controls would stay up forever.
  useEffect(() => {
    if (playingNow && menu === null && !sheet && drag === null) wake();
  }, [playingNow, menu, sheet, drag, session.n, wake]);
  const chromeVisible = !playingNow || !!problem || !idle || menu !== null || sheet || drag !== null;

  const hiddenRef = useRef(false);
  hiddenRef.current = !chromeVisible;

  // The page reserves a scrollbar gutter (scrollbar-gutter: stable), which would
  // shift this full-viewport overlay left of true centre. Release it while the player is open.
  useEffect(() => {
    const html = document.documentElement;
    const prev = { gutter: html.style.scrollbarGutter, overflow: html.style.overflow };
    html.style.scrollbarGutter = 'auto';
    html.style.overflow = 'hidden';
    return () => {
      html.style.scrollbarGutter = prev.gutter;
      html.style.overflow = prev.overflow;
    };
  }, []);

  useEffect(() => {
    const onFs = () => setFullscreen(document.fullscreenElement === root.current);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  // State transition: the embed fades in over the still once it has started; it stays
  // visible if paused from its own keys, showing the real frame.
  const showing = wantPlay && hasPlayed;
  useEffect(() => {
    const el = frameRef.current;
    if (!showing || !el) return;
    const anim = prefersReducedMotion()
      ? animate(el, { opacity: [0, 1], duration: 180, ease: 'linear' })
      : animate(el, { opacity: [0, 1], scale: [0.985, 1], ease: springs.default() });
    return () => {
      anim.revert();
    };
  }, [showing]);

  const showFlash = (icon: 'play' | 'pause' | 'back' | 'fwd') => setFlash((f) => ({ icon, n: (f?.n ?? 0) + 1 }));
  useEffect(() => {
    const el = flashRef.current;
    if (!flash || !el) return;
    const anim = animate(
      el,
      prefersReducedMotion()
        ? { opacity: [0.9, 0], duration: 400, ease: 'linear' }
        : { opacity: [{ to: 1, duration: 80 }, { to: 0, duration: 380, delay: 160 }], scale: [0.7, 1.08], ease: springs.snappy() },
    );
    return () => {
      anim.revert();
    };
  }, [flash]);

  // Loading ring: an indeterminate spin while starting (static under reduced motion).
  useEffect(() => {
    const el = ringRef.current;
    if (!starting || !el || prefersReducedMotion()) return;
    const anim = animate(el, { rotate: '1turn', duration: 1100, ease: 'linear', loop: true });
    return () => {
      anim.revert();
    };
  }, [starting]);
  // A press while loading: the status line pulses to acknowledge it.
  useEffect(() => {
    const el = statusRef.current;
    if (!nudge || !el) return;
    const anim = prefersReducedMotion()
      ? animate(el, { opacity: [0.5, 1], duration: 300, ease: 'linear' })
      : animate(el, { scale: [1.08, 1], ease: springs.snappy() });
    return () => {
      anim.revert();
    };
  }, [nudge]);

  const clampTime = (t: number) => Math.max(0, dur ? Math.min(dur - 1, t) : t);

  const togglePlay = () => {
    if (starting) {
      setNudge((n) => n + 1);
      wake();
      return;
    }
    if (playingNow) {
      // Pausing unloads the embed; the last reported position is kept for the next play.
      setWantPlay(false);
      setPendingSeek(null);
      showFlash('pause');
    } else {
      // Playing again after the end starts over.
      startSession(dur && pos >= dur - 2 ? 0 : pos);
      showFlash('play');
    }
    wake();
  };

  /** Move to `t`. While playing this reloads the embed there (after a short settle); while paused it only moves the playhead. */
  const seekTo = (t: number) => {
    const at = clampTime(t);
    if (wantPlay) setPendingSeek(at);
    else setPos(at);
    wake();
  };

  const skip = (delta: number) => {
    seekTo(target + delta);
    showFlash(delta < 0 ? 'back' : 'fwd');
  };

  const chooseSubtitles = (lang: string | null) => {
    if (lang === sub) return;
    setSubState(lang);
    try {
      if (lang) sessionStorage.setItem(SUB_KEY, lang);
      else sessionStorage.removeItem(SUB_KEY);
    } catch {
      /* not remembered across episodes; fine */
    }
    if (wantPlay) startSession(pos);
  };

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await root.current?.requestFullscreen();
    } catch {
      /* Fullscreen can be blocked (permissions, embedded contexts). The UI simply stays windowed. */
    }
  };

  const exit = () => {
    if (location.key !== 'default') navigate(-1);
    else navigate(`/title/${type}/${id}`);
  };

  // "Resumed at" chip: rises in once playback starts from the saved point, leaves after 8s.
  const showChip = resumedFrom > 0 && session.at === resumedFrom && playingNow && !chipGone;
  useEffect(() => {
    if (!showChip) return;
    const anim = chipRef.current ? enter(chipRef.current, { distance: 12 }) : null;
    const t = window.setTimeout(() => setChipGone(true), 8000);
    return () => {
      window.clearTimeout(t);
      anim?.revert();
    };
  }, [showChip]);

  // The up-next card rises in when it appears, so the change is noticed without being abrupt.
  const upNextShown = type === 'tv' && !!next && wantPlay && dur > 0 && dur - time <= 25 && time > 0;
  useEffect(() => {
    if (!upNextShown || !upNextRef.current) return;
    const anim = enter(upNextRef.current, { distance: 12 });
    return () => {
      anim?.revert();
    };
  }, [upNextShown]);

  // TV: Up Next takes focus when it appears over the bare video, so one press of OK plays it.
  useEffect(() => {
    if (upNextShown && hiddenRef.current && isTV()) upNextRef.current?.focus({ preventScroll: true });
  }, [upNextShown]);

  // Keyboard focus goes to the embed while it plays and nothing of ours is open, so the
  // viewer's keys act on it natively. Clicking anywhere on our page takes focus back.
  const [keysInEmbed, setKeysInEmbed] = useState(false);
  // On a TV the remote must stay on our controls: once inside the embed's frame it could not get back out.
  const [tv] = useState(isTV);
  useEffect(() => {
    if (tv || !playingNow || menu !== null || sheet || problem) return;
    frameRef.current?.focus({ preventScroll: true });
  }, [tv, playingNow, menu, sheet, problem, session.n]);

  // TV: keep D-pad focus on something useful. The centre button is replaced as it switches between
  // loading and play/pause, so put focus back on it whenever focus has fallen off the page.
  const centreBtn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!tv || menu !== null || sheet) return;
    const a = document.activeElement;
    if (!a || a === document.body || a === root.current) centreBtn.current?.focus({ preventScroll: true });
  });

  // TV sound: the embed starts muted (TV browsers refuse sound without a press inside it), and its
  // own Up key raises the volume and unmutes. Pressing "Turn On Sound" lends the embed focus for
  // that key press. Once sound is on, the remote stays with the embed ("remote mode"): its own
  // left/right seek and up/down volume work there without reloading, so the sound stays on (every
  // reload starts muted again). Back returns to our controls: lending focus adds one history step,
  // so the remote's Back pops that step instead of leaving the player.
  const [soundStep, setSoundStep] = useState<'ask' | 'press-up' | 'remote' | null>(null);
  const soundBtn = useRef<HTMLButtonElement>(null);
  // The remote-mode tip shows for a few seconds, then gets out of the way of the video.
  const [remoteTip, setRemoteTip] = useState(false);
  const asked = useRef(0);
  const [tizenApp] = useState(isTizenApp);
  // Some TV browsers play with sound but the embed still reports muted. "Sound Is On" hides the
  // offer for good on this device (a later reload there starts with sound too).
  const [soundOk, setSoundOk] = useState(() => {
    try {
      return localStorage.getItem(SOUND_OK_KEY) === '1';
    } catch {
      return false;
    }
  });
  const dismissSound = () => {
    setSoundOk(true);
    setSoundStep(null);
    try {
      localStorage.setItem(SOUND_OK_KEY, '1');
    } catch {
      /* private mode: hidden for this visit only */
    }
    // TV: back to our controls. Elsewhere: back to the embed, so its keys keep working.
    (tv ? centreBtn.current : frameRef.current)?.focus({ preventScroll: true });
  };
  const leaveRemote = useCallback(() => {
    setSoundStep(null);
    centreBtn.current?.focus({ preventScroll: true });
  }, []);
  const lendFocus = () => {
    setSoundStep('press-up');
    try {
      window.history.pushState({ ...window.history.state, finnhubRemote: true }, '');
    } catch {
      /* without the extra step Back leaves the player, which is still a way out */
    }
    frameRef.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (soundStep !== 'press-up') return;
    if (status.muted === false) {
      // In the Samsung app the embed would swallow the remote's Back key (no browser to catch it),
      // so take the remote straight back once sound is on instead of staying in remote mode.
      if (tizenApp) {
        if (window.history.state?.finnhubRemote) window.history.back();
        else leaveRemote();
      } else setSoundStep('remote');
      return;
    }
    // No Up within a few seconds: take the remote back (and drop the extra history step).
    const t = window.setTimeout(() => {
      if (window.history.state?.finnhubRemote) window.history.back();
      else leaveRemote();
    }, 8000);
    return () => window.clearTimeout(t);
  }, [soundStep, status.muted, leaveRemote, tizenApp]);
  useEffect(() => {
    if (!tv) return;
    const onPop = () => {
      if (soundStepRef.current === 'press-up' || soundStepRef.current === 'remote') leaveRemote();
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [tv, leaveRemote]);
  const soundStepRef = useRef(soundStep);
  soundStepRef.current = soundStep;
  // A new embed (after a skip or pause) starts muted again: offer sound again, but only the first
  // offer takes focus, so it never pulls the remote away from what the viewer was doing.
  useEffect(() => {
    if (tv && !soundOk && soundStep === null && playingNow && status.muted === true) setSoundStep('ask');
    if (soundStep === 'ask' && (status.muted === false || soundOk)) setSoundStep(null);
  }, [tv, soundOk, soundStep, playingNow, status.muted]);
  useEffect(() => {
    if (soundStep !== 'ask' || asked.current > 0 || !soundBtn.current) return;
    asked.current = 1;
    soundBtn.current.focus({ preventScroll: true });
  }, [soundStep, chromeVisible]);
  useEffect(() => {
    if (soundStep !== 'remote') return;
    setRemoteTip(true);
    const t = window.setTimeout(() => setRemoteTip(false), 6000);
    return () => window.clearTimeout(t);
  }, [soundStep]);
  // Leaving remote mode any other way (a new session) drops the extra history step too.
  useEffect(() => {
    if (soundStep === 'remote' && !wantPlay && window.history.state?.finnhubRemote) window.history.back();
  }, [soundStep, wantPlay]);

  useEffect(() => {
    const check = () => window.setTimeout(() => setKeysInEmbed(!!frameRef.current && document.activeElement === frameRef.current), 0);
    window.addEventListener('blur', check);
    window.addEventListener('focus', check);
    document.addEventListener('focusin', check);
    return () => {
      window.removeEventListener('blur', check);
      window.removeEventListener('focus', check);
      document.removeEventListener('focusin', check);
    };
  }, []);
  const noticeRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!notice) return;
    const anim = noticeRef.current ? enter(noticeRef.current, { distance: -8 }) : null;
    const t = window.setTimeout(() => setNotice(null), 7000);
    return () => {
      window.clearTimeout(t);
      anim?.revert();
    };
  }, [notice]);

  // Sound hint: the embed started muted (the browser refused sound); M inside it unmutes without a click.
  // It hides with the controls, and "Sound Is On" removes it for good (the embed can report muted
  // while sound plays).
  const mutedHint = !tv && !soundOk && chromeVisible && playingNow && keysInEmbed && status.muted === true && !notice;
  const hintRef = useRef<HTMLDivElement>(null);
  const [macSafari] = useState(isMacSafari);
  const soundOnBtn = (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        dismissSound();
      }}
      className="press pointer-events-auto h-8 shrink-0 rounded-full bg-white/16 px-3 text-xs font-semibold hover:bg-white/24"
    >
      Sound Is On
    </button>
  );
  useEffect(() => {
    if (!mutedHint || !hintRef.current) return;
    const anim = enter(hintRef.current, { distance: -8 });
    return () => {
      anim?.revert();
    };
  }, [mutedHint]);

  // Keyboard shortcuts, YouTube/Apple TV style. While the embed has focus, keys go to it instead.
  const current = { togglePlay, skip, toggleFullscreen, type, nextHref, tv, playing: playingNow };
  const keys = useRef(current);
  keys.current = current;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (tag === 'SELECT' || tag === 'TEXTAREA' || (tag === 'INPUT' && (e.target as HTMLInputElement).type !== 'range')) return;
      const k = e.key.toLowerCase();
      const a = keys.current;
      // Remote and keyboard media keys.
      if (e.key === 'MediaPlayPause' || e.key === 'MediaPlay' || e.key === 'MediaPause') {
        if (e.key === 'MediaPlayPause' || (e.key === 'MediaPlay') !== a.playing) a.togglePlay();
      } else if (e.key === 'MediaFastForward') a.skip(10);
      else if (e.key === 'MediaRewind') a.skip(-10);
      else if (e.key === 'MediaTrackNext' && a.nextHref) navigate(a.nextHref, { replace: true });
      // On a TV the arrows move between controls (spatial navigation), so they do not skip,
      // except left/right on the timeline, which skip as on a TV app.
      else if (a.tv && k.startsWith('arrow')) {
        const onTimeline = tag === 'INPUT' && (e.target as HTMLInputElement).type === 'range';
        if (!onTimeline || (k !== 'arrowleft' && k !== 'arrowright')) return;
        a.skip(k === 'arrowleft' ? -10 : 10);
      }
      else if (k === ' ' || k === 'k') {
        if (tag === 'BUTTON' && k === ' ') return; // let focused buttons activate
        a.togglePlay();
      } else if (k === 'arrowleft' || k === 'j') a.skip(-10);
      else if (k === 'arrowright' || k === 'l') a.skip(10);
      else if (k === 'f') void a.toggleFullscreen();
      else if (k === 'c') setMenu((m) => (m === 'captions' ? null : 'captions'));
      else if (k === 'e' && a.type === 'tv') setSheet((v) => !v);
      else if (k === 'n' && a.nextHref) navigate(a.nextHref, { replace: true });
      else return;
      e.preventDefault();
      wake();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate, wake]);

  // TV: every press keeps the controls up a little longer. While they are hidden, the first D-pad press only brings them back (it does not also
  // move focus or press whatever happens to be focused), as on a TV app.
  useEffect(() => {
    if (!tv) return;
    const onKey = (e: KeyboardEvent) => {
      if (!/^(Arrow|Enter$)/.test(e.key)) return;
      if (!hiddenRef.current) {
        wake();
        return;
      }
      // Something on screen without the controls (Up Next) can still be pressed.
      if (e.key === 'Enter' && document.activeElement?.closest('[data-keep-keys]')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      // Always start from the same place.
      centreBtn.current?.focus({ preventScroll: true });
      wake();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [tv, wake]);

  if (error) {
    return (
      <div className="grid min-h-[100dvh] place-items-center bg-[#08080a] p-6 [color-scheme:dark]">
        <ErrorState error={error} onRetry={retry} />
      </div>
    );
  }

  const label = title?.title ?? '';
  const subtitle = type === 'tv' ? `S${season} E${episode}${ep ? `  ${ep.name}` : ''}` : title?.year ? String(title.year) : '';
  const still = ep?.stillPath ?? title?.backdropPath ?? null;
  const transportLabel = playingNow ? 'Pause' : 'Play';
  const loadLabel =
    loadStage === 'connecting'
      ? `Connecting to ${SOURCES[source].label}…`
      : loadStage === 'loading'
        ? 'Loading the video…'
        : target >= 1
          ? `Starting at ${clock(target)}…`
          : 'Starting…';

  const nextLink = nextHref && (
    <Link
      to={nextHref}
      replace
      aria-label="Next episode"
      title="Next episode (N)"
      className="press tv-fill-media inline-grid size-11 shrink-0 place-items-center rounded-full text-white outline-offset-2 hover:bg-white/12 focus-visible:bg-white/12"
    >
      <SkipForward size={22} weight="fill" aria-hidden />
    </Link>
  );

  return (
    <div
      ref={root}
      // Desktop: the arrow keys skip, so page-wide spatial navigation stays out of the player.
      data-spatial={tv ? undefined : 'off'}
      onPointerMove={wake}
      onPointerDown={wake}
      className={`fixed inset-0 z-50 select-none overflow-hidden bg-[#08080a] text-white [color-scheme:dark] ${chromeVisible ? '' : 'cursor-none'}`}
    >
      <h1 className="sr-only">
        {label} {subtitle}
      </h1>

      {/* Stage: the embed, letterboxed to 16:9. It never receives pointer events or focus. */}
      <div className="absolute inset-0 grid place-items-center [container-type:size]">
        <div className="relative aspect-video w-[min(100cqw,calc(100cqh*16/9))] overflow-hidden bg-black">
          {!showing && (
            // The still is dimmed on a wrapper: Img sets its own opacity for its fade-in.
            <div className={`absolute inset-0 transition-opacity duration-300 ${wantPlay ? 'opacity-30' : 'opacity-50'}`} aria-hidden>
              {still && <Img path={still} size="w1280" alt="" priority className="size-full object-cover" />}
            </div>
          )}
          {wantPlay && !problem && (
            <iframe
              ref={frameRef}
              key={session.n}
              title={label ? `${label} video player. Space, arrow keys and M work here.` : 'Video player'}
              src={src}
              // Focusable only by script (see keysInEmbed); never by Tab or pointer.
              tabIndex={-1}
              onLoad={() => setLoadedN(session.n)}
              allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
              referrerPolicy="origin"
              className={`pointer-events-none absolute inset-0 size-full border-0 bg-black ${showing ? '' : 'opacity-0'}`}
            />
          )}
        </div>
      </div>

      {/* Click layer over the embed: single click toggles, double click toggles fullscreen. */}
      <div
        className="absolute inset-0"
        aria-hidden
        onClick={(e) => {
          if (e.detail === 1 && !problem) togglePlay();
        }}
        onDoubleClick={() => void toggleFullscreen()}
      />

      {/* Loading status under the transport: which stage, and reassurance when it is slow. */}
      {starting && (
        <div className="pointer-events-none absolute inset-x-0 top-[calc(50%+64px)] flex justify-center px-6" aria-hidden>
          <div ref={statusRef} className="text-center">
            <p className="text-[0.9375rem] font-medium text-white">{loadLabel}</p>
            <p className={`mt-1 text-sm text-white/65 transition-opacity duration-300 ${slow ? 'opacity-100' : 'opacity-0'}`}>
              This can take up to 30 seconds. No need to press play again.
            </p>
          </div>
        </div>
      )}

      {/* Transient feedback in the middle of the stage. */}
      <div className="pointer-events-none absolute inset-0 grid place-items-center" aria-hidden>
        <div ref={flashRef} className="grid size-20 place-items-center rounded-full bg-black/45 opacity-0 backdrop-blur-md">
          {flash?.icon === 'play' && <Play size={34} weight="fill" />}
          {flash?.icon === 'pause' && <Pause size={34} weight="fill" />}
          {flash?.icon === 'back' && <ClockCounterClockwise size={32} />}
          {flash?.icon === 'fwd' && <ClockClockwise size={32} />}
        </div>
      </div>

      {/* Chrome */}
      <div
        className={`pointer-events-none absolute inset-0 transition-opacity duration-300 ${chromeVisible ? 'opacity-100' : 'opacity-0'}`}
        aria-hidden={!chromeVisible}
      >
        <div className="absolute inset-x-0 top-0 h-40 bg-gradient-to-b from-black/75 to-transparent" />
        <div className="absolute inset-x-0 bottom-0 h-56 bg-gradient-to-t from-black/85 via-black/40 to-transparent" />

        {/* Top bar */}
        <div
          data-row="start"
          className={`${chromeVisible ? 'pointer-events-auto' : ''} player-edge-top absolute inset-x-0 top-0 flex items-center gap-3 py-4 pl-[max(16px,env(safe-area-inset-left))] pr-[max(16px,env(safe-area-inset-right))] pt-[max(16px,env(safe-area-inset-top))] md:py-6 md:pl-[max(24px,env(safe-area-inset-left))] md:pr-[max(24px,env(safe-area-inset-right))]`}
        >
          <ControlButton label="Exit player" onClick={exit} className="bg-white/10 backdrop-blur-md">
            <ArrowLeft size={20} weight="bold" aria-hidden />
          </ControlButton>
          <div className="min-w-0 flex-1">
            {title ? (
              <>
                <Link to={`/title/${type}/${id}`} className="block truncate text-[1.0625rem] font-semibold tracking-[-0.01em] hover:underline">
                  {label}
                </Link>
                {subtitle && <p className="truncate text-sm text-white/70">{subtitle}</p>}
              </>
            ) : (
              <div className="space-y-2" aria-hidden>
                <div className="h-4 w-48 rounded-full bg-white/15" />
                <div className="h-3 w-24 rounded-full bg-white/10" />
              </div>
            )}
          </div>
        </div>

        {/* Centre transport */}
        {!problem && (
          <div data-row="start" className={`${chromeVisible ? 'pointer-events-auto' : ''} absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center gap-6 md:gap-10`}>
            <ControlButton label="Back 10 seconds" data-nav-left="#resume-chip button" size="lg" onClick={() => skip(-10)} className="bg-black/25 backdrop-blur-md">
              <ArrowCounterClockwise size={32} aria-hidden />
              <span className="absolute pt-0.5 text-[10px] font-semibold tnum" aria-hidden>
                10
              </span>
            </ControlButton>
            {starting ? (
              <ControlButton ref={centreBtn} data-row-home label="Loading, please wait" size="xl" onClick={togglePlay} aria-busy className="cursor-progress bg-white/10 backdrop-blur-xl">
                <svg ref={ringRef} viewBox="0 0 72 72" className="absolute inset-0 size-full" aria-hidden>
                  <circle cx="36" cy="36" r="33" fill="none" stroke="currentColor" strokeOpacity="0.18" strokeWidth="3" />
                  <circle cx="36" cy="36" r="33" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeDasharray="52 156" />
                </svg>
                <Play size={30} weight="fill" className="opacity-35" aria-hidden />
              </ControlButton>
            ) : (
              <ControlButton ref={centreBtn} data-row-home label={transportLabel} size="xl" onClick={togglePlay} className="bg-white/14 backdrop-blur-xl hover:bg-white/20">
                {playingNow ? <Pause size={34} weight="fill" aria-hidden /> : <Play size={34} weight="fill" aria-hidden />}
              </ControlButton>
            )}
            <ControlButton label="Forward 10 seconds" data-nav-right="#up-next" size="lg" onClick={() => skip(10)} className="bg-black/25 backdrop-blur-md">
              <ArrowClockwise size={32} aria-hidden />
              <span className="absolute pt-0.5 text-[10px] font-semibold tnum" aria-hidden>
                10
              </span>
            </ControlButton>
          </div>
        )}

        {/* Problem: unavailable, or the embed never reported. */}
        {problem && (
          <div className="pointer-events-auto absolute left-1/2 top-1/2 w-[min(92vw,420px)] -translate-x-1/2 -translate-y-1/2 text-center">
            <WarningCircle size={36} className="mx-auto text-white/80" aria-hidden />
            <p className="mt-3 text-lg font-semibold">{problem === 'unavailable' ? 'Not Available Right Now' : 'The Player Is Not Responding'}</p>
            <p className="mt-1 text-sm text-white/70">
              {problem === 'unavailable'
                ? `None of ${SOURCES[source].label}’s servers can play this title at the moment.`
                : `${SOURCES[source].label} is not responding. It may be down for a while; trying again later usually helps.`}
            </p>
            <div className="mt-5 flex justify-center gap-3">
              <button
                type="button"
                onClick={() => startSession(pos)}
                className="press h-11 rounded-full bg-white px-5 text-sm font-semibold text-zinc-900 outline-offset-2 hover:bg-white/90"
              >
                Try Again
              </button>
              {SOURCE_ORDER.filter((x) => x !== source).map((x) => (
                <button
                  key={x}
                  type="button"
                  onClick={() => switchSource(x)}
                  className="press h-11 rounded-full bg-white/12 px-5 text-sm font-semibold outline-offset-2 hover:bg-white/18 focus-visible:bg-white/18"
                >
                  Try {SOURCES[x].label}
                </button>
              ))}
              <button
                type="button"
                onClick={exit}
                className="press h-11 rounded-full bg-white/12 px-5 text-sm font-semibold outline-offset-2 hover:bg-white/18 focus-visible:bg-white/18"
              >
                Go Back
              </button>
            </div>
          </div>
        )}

        {/* Bottom bar (hidden when there is nothing to play) */}
        {!problem && (
        <div
          className={`${chromeVisible ? 'pointer-events-auto' : ''} player-edge-bottom absolute inset-x-0 bottom-0 pb-[max(16px,env(safe-area-inset-bottom))] pl-[max(16px,env(safe-area-inset-left))] pr-[max(16px,env(safe-area-inset-right))] md:pb-6 md:pl-[max(24px,env(safe-area-inset-left))] md:pr-[max(24px,env(safe-area-inset-right))]`}
        >
          <div className="flex items-center gap-3 font-mono text-xs text-white/80 tnum md:gap-4">
            <span className="w-14 text-right">{clock(time)}</span>
            <div className="flex-1">
              <Scrubber
                value={time}
                duration={dur}
                buffered={time}
                previewPath={still}
                onScrubStart={() => setDrag(target)}
                onSeek={(v) => {
                  if (drag !== null) setDrag(v);
                  else seekTo(v);
                  wake();
                }}
                onScrubEnd={() => {
                  if (drag !== null) seekTo(drag);
                  setDrag(null);
                }}
              />
            </div>
            <span className="w-14">{dur ? `-${clock(dur - time)}` : '--:--'}</span>
          </div>

          <div data-row className="mt-2 flex items-center gap-1 md:gap-2">
            {/* A TV already has this in the middle, where focus starts, and is always full screen. */}
            {!tv && (
            <ControlButton label={starting ? 'Loading, please wait' : transportLabel} onClick={togglePlay} aria-busy={starting || undefined} className={starting ? 'cursor-progress' : ''}>
              {playingNow ? <Pause size={22} weight="fill" aria-hidden /> : <Play size={22} weight="fill" className={starting ? 'opacity-35' : ''} aria-hidden />}
            </ControlButton>
            )}
            {nextLink}

            <div className="ml-auto flex items-center gap-1 md:gap-2">
              {type === 'tv' && title && (
                <ControlButton ref={episodesBtn} label="Episodes" active={sheet} aria-expanded={sheet} onClick={() => setSheet((v) => !v)}>
                  <Queue size={22} aria-hidden />
                </ControlButton>
              )}
              <div className="relative">
                <ControlButton
                  ref={captionsBtn}
                  label="Subtitles"
                  active={sub !== null}
                  aria-expanded={menu === 'captions'}
                  aria-haspopup="dialog"
                  onClick={() => setMenu((m) => (m === 'captions' ? null : 'captions'))}
                >
                  <ClosedCaptioning size={22} weight={sub !== null ? 'fill' : 'regular'} aria-hidden />
                </ControlButton>
                <Popover open={menu === 'captions'} onClose={() => setMenu(null)} anchor={captionsBtn.current} label="Subtitles" className="w-60">
                  <MenuGroup title="Subtitles">
                    {SUBTITLES.map((c) => (
                      <MenuOption key={c.label} checked={sub === c.id} onSelect={() => chooseSubtitles(c.id)}>
                        {c.label}
                      </MenuOption>
                    ))}
                  </MenuGroup>
                  <p className="px-3 pb-2 text-xs text-white/55">Changing subtitles reloads the player where you are.</p>
                </Popover>
              </div>
              <div className="relative">
                <ControlButton
                  ref={sourceBtn}
                  label="Source"
                  aria-expanded={menu === 'source'}
                  aria-haspopup="dialog"
                  onClick={() => setMenu((m) => (m === 'source' ? null : 'source'))}
                >
                  <HardDrives size={22} aria-hidden />
                </ControlButton>
                <Popover open={menu === 'source'} onClose={() => setMenu(null)} anchor={sourceBtn.current} label="Source" className="w-60">
                  <MenuGroup title="Source">
                    {SOURCE_ORDER.map((x) => (
                      <MenuOption
                        key={x}
                        checked={source === x}
                        onSelect={() => {
                          if (x !== source) switchSource(x);
                          setMenu(null);
                        }}
                      >
                        {SOURCES[x].label}
                      </MenuOption>
                    ))}
                  </MenuGroup>
                  <p className="px-3 pb-2 text-xs text-white/55">If a title will not play, try the other source. Switching reloads the player where you are.</p>
                </Popover>
              </div>
              {!tv && (
              <ControlButton label={fullscreen ? 'Exit full screen' : 'Full screen'} onClick={() => void toggleFullscreen()}>
                {fullscreen ? <ArrowsIn size={22} aria-hidden /> : <ArrowsOut size={22} aria-hidden />}
              </ControlButton>
              )}
            </div>
          </div>
        </div>
        )}
      </div>

      {notice && (
        <div ref={noticeRef} className="glass-dark pointer-events-none absolute left-1/2 top-[max(20px,env(safe-area-inset-top))] z-30 w-max max-w-[min(92vw,520px)] -translate-x-1/2 rounded-full px-4 py-2 text-center text-sm md:top-6" role="status">
          {notice}
        </div>
      )}

      {tv && soundStep && (soundStep === 'ask' ? chromeVisible : soundStep !== 'remote' || remoteTip) && (
        <div
          data-keep-keys
          className={`glass-dark absolute left-1/2 top-[max(20px,env(safe-area-inset-top))] z-30 flex -translate-x-1/2 items-center gap-3 rounded-full py-2 ${soundStep === 'ask' ? 'pl-5 pr-2' : 'pl-2 pr-5'} md:top-6`}
          role="status"
        >
          {soundStep === 'ask' ? (
            <>
              <span className="text-sm text-white/80">No sound?</span>
              <button
                ref={soundBtn}
                type="button"
                onClick={lendFocus}
                className="press h-10 rounded-full bg-white px-4 text-sm font-semibold text-zinc-900"
              >
                Turn On Sound
              </button>
              <button
                type="button"
                onClick={dismissSound}
                className="press h-10 rounded-full bg-white/16 px-4 text-sm font-semibold text-white"
              >
                Sound Is On
              </button>
            </>
          ) : soundStep === 'press-up' ? (
            <>
              <span className="grid size-10 place-items-center rounded-full bg-white/16" aria-hidden>
                <CaretUp size={20} weight="bold" />
              </span>
              <span className="text-sm font-medium">Now press up on your remote</span>
            </>
          ) : (
            <span className="px-3 py-2 text-sm font-medium">
              Left and right seek, up and down change the volume. Press Back for the controls.
            </span>
          )}
        </div>
      )}

      {mutedHint &&
        (macSafari ? (
          // Safari on a Mac: also say how to start with sound every time (its per-site Auto-Play setting).
          <div
            ref={hintRef}
            className="glass-dark pointer-events-none absolute left-1/2 top-[max(20px,env(safe-area-inset-top))] z-30 w-[min(92vw,440px)] -translate-x-1/2 rounded-[var(--radius-panel)] px-4 py-3 md:top-6"
            role="status"
          >
            <div className="flex items-center gap-2.5">
              <kbd className="grid size-7 shrink-0 place-items-center rounded-[8px] bg-white/16 font-sans text-sm font-semibold">M</kbd>
              <p className="flex-1 text-sm font-medium">Press M to turn on sound</p>
              {soundOnBtn}
            </div>
            <p className="mt-2 text-xs leading-relaxed text-white/75">
              To start with sound every time, choose Safari &gt; Settings for This Website&hellip;, then set Auto-Play to Allow All Auto-Play and reload. The steps are
              also in Settings.
            </p>
          </div>
        ) : (
          <div ref={hintRef} className="glass-dark pointer-events-none absolute left-1/2 top-[max(20px,env(safe-area-inset-top))] z-30 flex -translate-x-1/2 items-center gap-2.5 rounded-full py-1.5 pl-2 pr-1.5 md:top-6" role="status">
            <kbd className="grid size-7 place-items-center rounded-[8px] bg-white/16 font-sans text-sm font-semibold">M</kbd>
            <span className="pr-1 text-sm">Press M to turn on sound</span>
            {soundOnBtn}
          </div>
        ))}

      {showChip && (
        <div ref={chipRef} id="resume-chip" className="player-edge-x glass-dark absolute bottom-32 left-4 z-30 flex items-center gap-3 rounded-full py-1.5 pl-4 pr-1.5 md:left-6">
          <p className="text-sm">
            Resumed at <span className="tnum">{clock(resumedFrom)}</span>
          </p>
          <button
            type="button"
            onClick={() => {
              setChipGone(true);
              startSession(0);
              wake();
            }}
            className="press h-9 rounded-full bg-white/14 px-3.5 text-sm font-medium outline-offset-2 hover:bg-white/20 focus-visible:bg-white/20"
          >
            Start Over
          </button>
        </div>
      )}

      {upNextShown && nextHref && (
        <Link
          ref={upNextRef}
          id="up-next"
          data-keep-keys
          to={nextHref}
          replace
          className="press player-edge-x glass-dark absolute bottom-32 right-4 z-30 flex w-72 items-center gap-3 rounded-[var(--radius-panel)] p-3 md:right-6"
        >
          <SkipForward size={22} weight="fill" aria-hidden />
          <div className="min-w-0">
            <p className="text-xs text-white/60">Up next in {Math.max(0, Math.ceil(dur - time))}s</p>
            <p className="truncate text-sm font-medium">
              S{next!.season} E{next!.episode}
              {next!.name ? `  ${next!.name}` : ''}
            </p>
          </div>
        </Link>
      )}

      {type === 'tv' && title && <EpisodeSheet open={sheet} onClose={() => setSheet(false)} anchor={episodesBtn.current} show={title} season={season} episode={episode} />}

      <p className="sr-only" aria-live="polite">
        {problem === 'unavailable'
          ? 'Not available right now.'
          : problem === 'stuck'
            ? 'The player is not responding.'
            : starting
              ? loadLabel
              : playingNow
                ? 'Playing'
                : 'Paused'}
      </p>
    </div>
  );
}

function nextEpisode(show: TitleDetail | undefined, episodes: Episode[] | undefined, season: number, episode: number) {
  if (!show || show.mediaType !== 'tv') return null;
  const inSeason = episodes?.find((x) => x.episodeNumber === episode + 1);
  if (inSeason) return { season, episode: episode + 1, name: inSeason.name };
  const current = show.seasons.find((x) => x.seasonNumber === season);
  if (current && episode < current.episodeCount) return { season, episode: episode + 1, name: '' };
  const following = show.seasons.find((x) => x.seasonNumber > season);
  return following ? { season: following.seasonNumber, episode: 1, name: '' } : null;
}
