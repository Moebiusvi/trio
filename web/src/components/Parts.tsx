/** Small pieces used everywhere: messages, dialogs, menus, load errors. */
import { WarningCircle, X } from '@phosphor-icons/react';
import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useDismiss } from '../lib/hooks';
import { type Toast, useToasts } from '../lib/store';

function ToastItem({ toast }: { toast: Toast }) {
  const dismiss = useToasts((s) => s.dismiss);
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (toast.error || held) return; // errors stay until dismissed
    const timer = setTimeout(() => dismiss(toast.id), toast.action ? 10_000 : 5000);
    return () => clearTimeout(timer);
  }, [toast, held, dismiss]);
  return (
    <li
      className="panel pointer-events-auto flex w-104 max-w-[calc(100vw-32px)] animate-rise items-center gap-2 py-1 pr-1 pl-4"
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      {toast.error && <WarningCircle size={20} aria-hidden className="shrink-0 text-danger" />}
      <p className="m-0 flex-1 py-1.5 text-sm font-bold">{toast.text}</p>
      {toast.action && (
        <button
          type="button"
          className="btn-quiet"
          onClick={() => {
            toast.action?.run();
            dismiss(toast.id);
          }}
        >
          {toast.action.label}
        </button>
      )}
      <button
        type="button"
        className="btn-icon"
        aria-label="Dismiss"
        onClick={() => dismiss(toast.id)}
      >
        <X size={16} />
      </button>
    </li>
  );
}

export function Toasts() {
  const items = useToasts((s) => s.items);
  return (
    <ul
      className="pointer-events-none fixed right-4 bottom-[calc(16px+env(safe-area-inset-bottom))] z-60 m-0 grid list-none gap-2 p-0 max-md:inset-x-4 max-md:bottom-[calc(76px+env(safe-area-inset-bottom))] max-md:justify-items-center"
      aria-live="polite"
    >
      {items.map((t) => (
        <ToastItem key={t.id} toast={t} />
      ))}
    </ul>
  );
}

/** Closed with Escape, its button, or a click beside it. */
export function Dialog({
  title,
  onClose,
  width = 'w-[min(640px,calc(100vw-24px))]',
  children,
}: {
  title: string;
  onClose: () => void;
  width?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
    useToasts.setState((s) => ({ dialogs: s.dialogs + 1 }));
    return () => useToasts.setState((s) => ({ dialogs: s.dialogs - 1 }));
  }, []);
  // Beside the page: inside a coloured block it would take the colours of that.
  return createPortal(
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape already closes it
    <dialog
      ref={ref}
      aria-label={title}
      className={`panel m-auto max-h-[calc(100dvh-32px)] overflow-y-auto p-0 backdrop:bg-[rgb(10_9_13/0.72)] ${width}`}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) ref.current.close();
      }}
    >
      <div className="p-5 md:p-6">
        <div className="mb-4 flex items-start justify-between gap-3">
          <h2 className="title-row m-0 pt-2">{title}</h2>
          <button
            type="button"
            className="btn-icon -mt-1 -mr-2"
            aria-label="Close"
            onClick={() => ref.current?.close()}
          >
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
      <Toasts />
    </dialog>,
    document.body,
  );
}

/** A button that opens a short list of buttons. */
export function Menu({
  button,
  label,
  className = 'btn',
  align = 'left',
  children,
}: {
  button: ReactNode;
  label?: string;
  className?: string;
  align?: 'left' | 'right';
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref: RefObject<HTMLDivElement | null> = useRef<HTMLDivElement>(null);
  useDismiss(ref, open, () => setOpen(false));
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        className={className}
        aria-expanded={open}
        aria-label={label}
        onClick={() => setOpen(!open)}
      >
        {button}
      </button>
      {open && (
        <div
          className={`panel absolute top-[calc(100%+6px)] z-30 grid w-68 animate-rise p-1 ${align === 'right' ? 'right-0' : 'left-0'}`}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

export function MenuItem({
  icon,
  onClick,
  children,
}: {
  icon?: ReactNode;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="flex min-h-11 w-full items-center gap-3 px-3 text-left font-bold hover:bg-text hover:text-bg"
      onClick={onClick}
    >
      <span aria-hidden="true">{icon}</span>
      {children}
    </button>
  );
}

export function LoadError({ error, retry }: { error: Error; retry: () => void }) {
  return (
    <div
      role="alert"
      className="mx-auto grid max-w-[46ch] justify-items-start gap-4 px-(--edge) py-24"
    >
      <h1 className="title-row m-0">This didn’t load</h1>
      <p className="m-0 text-soft">{error.message}</p>
      <button type="button" className="btn-solid" onClick={retry}>
        Try again
      </button>
    </div>
  );
}

/** One choice out of a few, side by side. */
export function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <fieldset className="segments">
      <legend className="sr-only">{label}</legend>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          onClick={() => {
            if (o.value !== value) onChange(o.value);
          }}
        >
          {o.label}
        </button>
      ))}
    </fieldset>
  );
}

export function Toggle({
  checked,
  onChange,
  disabled = false,
  children,
}: {
  checked: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-start gap-3 py-2">
      <input
        type="checkbox"
        className="mt-0.5 size-5 shrink-0 accent-shape"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>{children}</span>
    </label>
  );
}
