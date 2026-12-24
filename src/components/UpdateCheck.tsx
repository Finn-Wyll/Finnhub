import { ArrowsClockwise } from '@phosphor-icons/react';
import { useState } from 'react';
import { BUILD_ID, deployedBuild, updateTo } from '../lib/updates';
import { Button } from './Button';

type State = 'idle' | 'checking' | 'current' | 'updating' | 'failed';
const MESSAGE: Record<State, string> = {
  idle: 'Finnhub updates itself when nothing is playing.',
  checking: 'Checking…',
  current: 'You have the latest version.',
  updating: 'Updating…',
  failed: 'Could not check. Try again when you are online.',
};

export function UpdateCheck() {
  const [state, setState] = useState<State>('idle');
  const check = async () => {
    if (state === 'checking' || state === 'updating') return;
    setState('checking');
    const id = await deployedBuild();
    if (!id) return setState('failed');
    if (id === BUILD_ID) return setState('current');
    setState('updating');
    // Asked for by hand, so try again even if this version was tried before.
    sessionStorage.removeItem('finnhub:updated-to');
    updateTo(id);
  };
  return (
    <section aria-labelledby="updates" className="mt-6 rounded-[var(--radius-panel)] border border-line bg-surface p-6">
      <h2 id="updates" className="text-lg font-semibold">
        Updates
      </h2>
      <p className="mt-2 text-text-2" aria-live="polite">
        {MESSAGE[state]}
      </p>
      <p className="mt-1 text-sm text-text-3">
        Version <span className="font-mono">{BUILD_ID}</span>
      </p>
      <Button variant="secondary" size="sm" className="mt-4" onClick={() => void check()} icon={<ArrowsClockwise size={16} aria-hidden />}>
        Check for Updates
      </Button>
    </section>
  );
}
