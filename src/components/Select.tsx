import { CaretDown, Check } from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { isTV } from '../lib/input';
import { dematerialize, materialize } from '../lib/motion';

interface Option {
  value: string | number;
  label: string;
}

interface Props {
  id: string;
  /** Names the control and heads the list on TVs. The page supplies the visible <label>. */
  label: string;
  value: string | number;
  options: Option[];
  onChange: (value: string) => void;
  className: string;
}

/**
 * A pill select. Everywhere but TVs it is the native control. A native select keeps every arrow
 * key, so a remote that reached one could not leave it; on TVs it is a button that opens a list.
 */
export function Select({ id, label, value, options, onChange, className }: Props) {
  const [tv] = useState(isTV);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const caret = <CaretDown size={14} weight="bold" className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 opacity-70" aria-hidden />;

  if (!tv) {
    return (
      <div className="relative">
        <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={`press cursor-pointer appearance-none ${className}`}>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        {caret}
      </div>
    );
  }

  const current = options.find((o) => String(o.value) === String(value));
  return (
    <>
      <button
        ref={trigger}
        id={id}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${label}: ${current?.label ?? ''}`}
        onClick={() => setOpen(true)}
        className={`press relative ${className}`}
      >
        {current?.label}
        {caret}
      </button>
      {open && (
        <OptionList
          label={label}
          value={value}
          options={options}
          origin={trigger.current}
          onPick={(v) => {
            if (v !== String(value)) onChange(v);
          }}
          onClosed={() => {
            setOpen(false);
            trigger.current?.focus({ preventScroll: true });
          }}
        />
      )}
    </>
  );
}

/** The TV list: grows out of its button and goes back into it. Back closes it (as Escape does). */
function OptionList({
  label,
  value,
  options,
  origin,
  onPick,
  onClosed,
}: {
  label: string;
  value: string | number;
  options: Option[];
  origin: HTMLElement | null;
  onPick: (value: string) => void;
  onClosed: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const closing = useRef(false);

  useEffect(() => {
    const d = dialog.current;
    const p = panel.current;
    if (!d || !p) return;
    if (!d.open) d.showModal();
    const o = origin?.getBoundingClientRect();
    const r = p.getBoundingClientRect();
    const anim = materialize(p, o ? { x: o.left + o.width / 2 - r.left, y: o.top + o.height / 2 - r.top } : undefined);
    const selected = p.querySelector<HTMLElement>('[aria-checked="true"]') ?? p.querySelector<HTMLElement>('button');
    selected?.focus({ preventScroll: true });
    selected?.scrollIntoView({ block: 'center' });
    return () => {
      anim.pause();
    };
  }, [origin]);

  const close = async () => {
    if (closing.current) return;
    closing.current = true;
    if (panel.current) await dematerialize(panel.current);
    dialog.current?.close();
    onClosed();
  };

  return (
    <dialog
      ref={dialog}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        void close();
      }}
      onClick={(e) => {
        if (e.target === dialog.current) void close();
      }}
      className="m-0 grid h-full max-h-none w-full max-w-none place-items-center overscroll-contain bg-transparent backdrop:bg-[var(--scrim)]"
    >
      <div ref={panel} className="flex max-h-[80dvh] w-[22rem] flex-col rounded-[var(--radius-panel)] border border-line-strong bg-surface p-2 text-text">
        <p className="px-4 pb-2 pt-3 text-sm font-medium text-text-2">{label}</p>
        <div role="radiogroup" aria-label={label} className="overflow-y-auto overscroll-contain p-1">
          {options.map((o) => {
            const checked = String(o.value) === String(value);
            return (
              <button
                key={o.value}
                type="button"
                role="radio"
                aria-checked={checked}
                onClick={() => {
                  onPick(String(o.value));
                  void close();
                }}
                className="press tv-fill flex h-12 w-full items-center gap-3 rounded-[12px] px-4 text-left font-medium"
              >
                <span className="min-w-0 flex-1 truncate">{o.label}</span>
                {checked && <Check size={18} weight="bold" className="shrink-0" aria-hidden />}
              </button>
            );
          })}
        </div>
      </div>
    </dialog>
  );
}
