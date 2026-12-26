/** Before the library: the first start on the PC, and signing in on a phone. */
import { WarningCircle } from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useEffect, useEffectEvent, useRef, useState } from 'react';
import { ApiError, api } from '../api/client';
import type { SignInProblem } from '../api/types';
import { AddFolder } from '../components/Folders';
import { Toasts } from '../components/Parts';
import { Mark } from '../components/Shapes';
import { plural } from '../lib/format';
import { refresh, useSettings, useStatus, useWorld } from '../lib/hooks';
import { useSession } from '../lib/store';

/** Folders first, then the key. Both can be changed later. */
export function Setup({ onDone }: { onDone: () => void }) {
  useWorld('home');
  const client = useQueryClient();
  const { data: s } = useSettings();
  const { data: status } = useStatus();
  const update = status?.update;
  const folders = s?.folders ?? [];
  return (
    <main className="grid min-h-dvh grid-cols-[minmax(0,5fr)_minmax(0,7fr)] max-lg:grid-cols-1">
      <title>Welcome · Trio</title>
      <div className="welcome">
        <span className="flex items-center gap-3 text-[1.9375rem] leading-none font-extrabold tracking-[-0.04em]">
          <Mark />
          Trio
        </span>
        <h1 className="title-page m-0" data-size="small">
          Your films, shows and anime, in one place.
        </h1>
        <i />
        <i />
        <i />
      </div>
      <div className="grid content-center gap-10 p-(--edge)">
        <section aria-label="Folders" className="grid max-w-[60ch] gap-4">
          <h2 className="title-row m-0">Where are your videos?</h2>
          {folders.length > 0 && (
            <ul className="m-0 grid list-none gap-1 p-0">
              {folders.map((f) => (
                <li key={f.path} className="break-all">
                  <span className="font-bold">{f.path}</span>
                </li>
              ))}
            </ul>
          )}
          <AddFolder onAdded={() => void refresh(client)} />
        </section>
        {folders.length > 0 && (
          <>
            <section
              aria-label="Details"
              className="grid max-w-[60ch] gap-4 border-t-2 border-line pt-8"
            >
              <h2 className="title-row m-0">Posters and descriptions</h2>
              <p className="m-0">
                These are looked up by themselves, by the names of your titles. File names and
                folders are never sent. A big library takes a while; you can start watching right
                away.
              </p>
            </section>
            <div className="flex flex-wrap items-center gap-4">
              <button type="button" className="btn-solid min-h-12" onClick={onDone}>
                Open the library
              </button>
              <p className="facts m-0 text-sm text-soft" role="status">
                {update?.running && update.step === 'scan'
                  ? `${plural(update.done, 'video')} found so far`
                  : update?.running
                    ? 'Finding out what they are'
                    : ''}
              </p>
            </div>
          </>
        )}
      </div>
      <Toasts />
    </main>
  );
}

const WHERE = 'It’s on the PC, in Settings, under Phones and tablets.';

/** The code a phone's camera read from the PC's screen. It doesn't stay in the address. */
function takeCode(): string | null {
  const code = /^#k=([\w-]+)$/.exec(window.location.hash)?.[1] ?? null;
  if (code) window.history.replaceState(window.history.state, '', window.location.pathname);
  return code;
}

function Pin({ first }: { first: string | null }) {
  const client = useQueryClient();
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(first);
  const [wait, setWait] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  // The button comes back by itself when the wait is over.
  useEffect(() => {
    if (!wait) return;
    const timer = setTimeout(() => {
      setWait(0);
      setMessage(null);
    }, wait);
    return () => clearTimeout(timer);
  }, [wait]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || wait) return;
    if (!/^\d{6,8}$/.test(pin.trim())) {
      setMessage(`Type the digits of the PIN. ${WHERE}`);
      return field.current?.focus();
    }
    setBusy(true);
    try {
      await api.signIn({ pin: pin.trim() });
      await client.invalidateQueries();
      useSession.setState({ signedIn: true, ended: false });
    } catch (err) {
      const p = err instanceof ApiError ? (err.body as Partial<SignInProblem>) : {};
      if (p.wait) {
        setWait(p.wait);
        const until = new Date(Date.now() + p.wait);
        setMessage(
          `Too many wrong PINs. Try again at ${until.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}.`,
        );
      } else {
        const text = err instanceof Error ? err.message : String(err);
        setMessage(err instanceof ApiError ? `${text} ${WHERE}` : text);
      }
      setBusy(false);
      field.current?.select();
    }
  };
  return (
    <main className="grid min-h-dvh content-center justify-items-center p-6">
      <title>Trio</title>
      <form className="grid w-full max-w-80 gap-5" noValidate onSubmit={(e) => void submit(e)}>
        <Mark className="h-9" />
        <h1 className="title-page m-0">Sign in</h1>
        <label className="grid gap-2 font-bold">
          PIN from the PC
          <input
            ref={field}
            data-testid="pin-input"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            inputMode="numeric"
            autoComplete="current-password"
            maxLength={8}
            aria-describedby="pin-message"
            className="field h-13! text-xl font-bold tracking-[0.25em] tabular-nums"
          />
        </label>
        <div id="pin-message" role="alert">
          {message && (
            <p className="m-0 flex items-start gap-2 text-sm">
              <WarningCircle size={20} aria-hidden className="shrink-0 text-danger" />
              {message}
            </p>
          )}
        </div>
        <button type="submit" className="btn-solid min-h-12" disabled={busy || wait > 0}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <p className="m-0 text-sm text-soft">
          Easier: point the camera at the code in Settings on the PC.
        </p>
      </form>
    </main>
  );
}

/** Signs in with the code from the address, or finds out whether this phone already was. */
async function begin(code: string | null): Promise<string | null> {
  let problem: string | null = null;
  try {
    if (code) {
      try {
        await api.signIn({ code });
        useSession.setState({ signedIn: true });
        return null;
      } catch (err) {
        if (!(err instanceof ApiError) || err.status !== 401) throw err;
        problem = err.message;
      }
    }
    const { signedIn } = await api.session();
    useSession.setState({ signedIn });
    return signedIn ? null : problem;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

export function SignIn({ children }: { children: ReactNode }) {
  const { signedIn, ended } = useSession();
  const [problem, setProblem] = useState<string | null>(null);
  const [code] = useState(takeCode);
  const first = useEffectEvent(async () => setProblem(await begin(code)));
  useEffect(() => void first(), []);
  if (signedIn) return children;
  if (signedIn === false) {
    const why = ended ? 'You were signed out, because the PIN was changed.' : problem;
    return <Pin first={why} />;
  }
  return (
    <main className="grid min-h-dvh place-content-center justify-items-center gap-4 p-6 text-center">
      <title>Trio</title>
      <p role="alert" className="m-0">
        {problem}
      </p>
      {problem && (
        <button
          type="button"
          className="btn-solid"
          onClick={() => void begin(null).then(setProblem)}
        >
          Try again
        </button>
      )}
    </main>
  );
}
