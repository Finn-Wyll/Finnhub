import { Desktop, Moon, SpeakerHigh, Sun } from '@phosphor-icons/react';
import { useState } from 'react';
import { useApp, useWatchlist, type ThemePref } from '../app-context';
import { Button } from '../components/Button';
import { UpdateCheck } from '../components/UpdateCheck';
import { KeyForm } from '../components/KeyForm';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { isMacSafari } from '../lib/browser';

const THEMES: { value: ThemePref; label: string; icon: typeof Sun }[] = [
  { value: 'system', label: 'System', icon: Desktop },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'light', label: 'Light', icon: Sun },
];

export default function Settings() {
  const { theme, setTheme, credentialSource, credential, setCredential } = useApp();
  const { entries } = useWatchlist();
  const [replacing, setReplacing] = useState(false);
  useDocumentTitle('Settings');

  const safari = isMacSafari();
  const host = typeof window !== 'undefined' ? window.location.hostname : 'this website';

  const masked = credential ? `${credential.slice(0, 6)}…${credential.slice(-4)}` : '';

  return (
    <div className="mx-auto max-w-3xl page-x pb-24 pt-24 md:pt-28">
      <h1 className="t-title1">Settings</h1>

      <section aria-labelledby="appearance" className="mt-10 rounded-[var(--radius-panel)] border border-line bg-surface p-6">
        <h2 id="appearance" className="text-lg font-semibold">
          Appearance
        </h2>
        <div role="radiogroup" aria-labelledby="appearance" className="mt-4 grid grid-cols-3 gap-2">
          {THEMES.map(({ value, label, icon: Icon }) => (
            <button
              key={value}
              role="radio"
              aria-checked={theme === value}
              onClick={() => setTheme(value)}
              className={`press flex h-20 flex-col items-center justify-center gap-1.5 rounded-[12px] border text-sm font-medium ${
                theme === value ? 'border-accent bg-surface-2 text-text' : 'border-line text-text-2 hover:text-text'
              }`}
            >
              <Icon size={22} weight={theme === value ? 'fill' : 'regular'} aria-hidden />
              {label}
            </button>
          ))}
        </div>
      </section>

      <section aria-labelledby="sound" className="mt-6 rounded-[var(--radius-panel)] border border-line bg-surface p-6">
        <h2 id="sound" className="flex items-center gap-2 text-lg font-semibold">
          <SpeakerHigh size={20} aria-hidden />
          Sound in Safari
        </h2>
        {safari && <p className="mt-2 text-sm font-medium text-accent-text">You are using Safari, so this applies to you.</p>}
        <p className="mt-2 max-w-[65ch] text-text-2">
          Safari on a Mac starts videos muted. Press <kbd className="rounded-md border border-line-strong px-1.5 font-mono text-sm text-text">M</kbd> while
          a video plays to turn the sound on, or allow sound for this site once:
        </p>
        <ol className="mt-4 grid max-w-[65ch] gap-3 text-text-2">
          {[
            <>
              With Finnhub open in Safari, choose <span className="font-medium text-text">Safari &gt; Settings for {host}&hellip;</span> in the menu bar. You
              can also right-click the address bar and choose <span className="font-medium text-text">Settings for This Website&hellip;</span>
            </>,
            <>
              Set <span className="font-medium text-text">Auto-Play</span> to <span className="font-medium text-text">Allow All Auto-Play</span>.
            </>,
            <>Reload the page. Videos now start with sound.</>,
          ].map((step, i) => (
            <li key={i} className="grid grid-cols-[28px_minmax(0,1fr)] items-start gap-3">
              <span className="grid size-7 place-items-center rounded-full bg-surface-2 text-sm font-semibold text-text tnum" aria-hidden>
                {i + 1}
              </span>
              <span className="pt-0.5">{step}</span>
            </li>
          ))}
        </ol>
        <p className="mt-4 max-w-[65ch] text-sm text-text-3">
          Chrome and Edge start with sound once you have clicked anywhere on the page. iPhone and iPad have no such setting, so videos there start muted.
        </p>
      </section>

      <section aria-labelledby="tmdb" className="mt-6 rounded-[var(--radius-panel)] border border-line bg-surface p-6">
        <h2 id="tmdb" className="text-lg font-semibold">
          TMDB Connection
        </h2>
        {credentialSource !== 'none' && !replacing ? (
          <div className="mt-3">
            <p className="text-text-2">
              Connected with <span className="font-mono text-sm text-text">{masked}</span>
              {credentialSource === 'env' ? ' from the build environment.' : ', saved in this browser.'}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" onClick={() => setReplacing(true)}>
                Replace Key
              </Button>
              {credentialSource === 'user' && (
                <Button variant="ghost" size="sm" onClick={() => setCredential(null)} className="!text-danger">
                  Remove Key
                </Button>
              )}
            </div>
          </div>
        ) : (
          <div className="mt-4">
            <KeyForm submitLabel="Save Key" onSaved={() => setReplacing(false)} />
          </div>
        )}
      </section>

      <UpdateCheck />

      <section aria-labelledby="data" className="mt-6 rounded-[var(--radius-panel)] border border-line bg-surface p-6">
        <h2 id="data" className="text-lg font-semibold">
          Data
        </h2>
        <p className="mt-2 text-text-2">
          Your watchlist has {entries.length} {entries.length === 1 ? 'title' : 'titles'} and lives only in this browser.
        </p>
        <p className="mt-4 text-sm text-text-3">This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
      </section>
    </div>
  );
}
