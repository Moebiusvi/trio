import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../api/client';
import type { AdultMode, FolderKind, SettingsState } from '../api/types';
import { AddFolder, HOLDS } from '../components/Folders';
import { Choice, Dialog, LoadError, Toggle } from '../components/Parts';
import { plural } from '../lib/format';
import { refresh, useAction, useSettings, useWorld } from '../lib/hooks';
import { isRemote, type Spoilers, type Theme, usePrefs, useSession } from '../lib/store';

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="grid grid-cols-[220px_minmax(0,1fr)] gap-x-12 gap-y-4 border-t-2 border-line py-9 max-lg:grid-cols-1"
    >
      <h2 id={`${id}-title`} className="title-row m-0">
        {title}
      </h2>
      <div className="grid max-w-[68ch] min-w-0 grid-cols-1 content-start gap-5">{children}</div>
    </section>
  );
}

function Appearance() {
  const { theme, set } = usePrefs();
  return (
    <Section id="look" title="Appearance">
      <div>
        <Choice<Theme>
          label="Appearance"
          value={theme}
          options={[
            { value: 'dark', label: 'Dark' },
            { value: 'light', label: 'Light' },
            { value: 'system', label: 'Same as this device' },
          ]}
          onChange={(v) => set({ theme: v })}
        />
      </div>
    </Section>
  );
}

function FolderList({ s }: { s: SettingsState }) {
  const act = useAction();
  const [removing, setRemoving] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  return (
    <Section id="folders" title="Folders">
      <ul className="m-0 grid list-none grid-cols-1 gap-6 p-0">
        {s.folders.map((f) => (
          <li key={f.path} className="grid grid-cols-1 gap-2" data-testid="folder">
            <div className="flex flex-wrap items-baseline gap-x-3">
              <p className="m-0 font-bold break-all">{f.path}</p>
              <p className="facts m-0 text-sm text-soft">
                {plural(f.titles, 'title')}, {plural(f.videos, 'video')}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <Choice<FolderKind>
                label={`What ${f.path} holds`}
                value={f.kind}
                options={HOLDS}
                onChange={(kind) => void act(() => api.changeFolder({ path: f.path, kind }))}
              />
              <button type="button" className="btn-quiet" onClick={() => setRemoving(f.path)}>
                Remove
              </button>
            </div>
          </li>
        ))}
      </ul>
      {adding || !s.folders.length ? (
        <AddFolder
          onAdded={() => {
            setAdding(false);
            void act(async () => undefined, 'Folder added. Its titles show up as they are found.');
          }}
        />
      ) : (
        <div>
          <button type="button" className="btn" onClick={() => setAdding(true)}>
            Add folder
          </button>
        </div>
      )}
      <Toggle
        checked={s.packed}
        onChange={(on) =>
          void act(
            () => api.packed(on),
            on ? 'Looking for videos in RAR files' : 'Videos in RAR files are left out',
          )
        }
      >
        Also show videos packed in RAR files
        <span className="block text-sm text-soft">
          Movies and shows that were never unpacked. They play as they are.
        </span>
      </Toggle>
      <p className="m-0 text-sm wrap-anywhere text-soft">
        Trio only reads these folders. Its own data is in {s.dataDir}.
      </p>
      {removing && (
        <Dialog title="Remove this folder?" onClose={() => setRemoving(null)}>
          <p className="mt-0 break-all">
            {removing} is taken out of Trio. Nothing on the drive is deleted, and what you watched
            is remembered in case you add it again.
          </p>
          <button
            type="button"
            className="btn-solid"
            onClick={() =>
              void act(() => api.removeFolder(removing), 'Folder removed').then(() =>
                setRemoving(null),
              )
            }
          >
            Remove folder
          </button>
        </Dialog>
      )}
    </Section>
  );
}

function TmdbKey({ isSet, onSaved }: { isSet: boolean; onSaved: () => void }) {
  const [key, setKey] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (value: string) => {
    setBusy(true);
    setError(null);
    try {
      await api.tmdb(value);
      setKey('');
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void save(key);
  };
  return (
    <form className="grid gap-1.5" onSubmit={submit}>
      <label htmlFor="tmdb-key" className="font-bold">
        TMDB key (optional)
      </label>
      <div className="flex flex-wrap gap-2">
        <input
          id="tmdb-key"
          type="password"
          autoComplete="off"
          className="field flex-1 basis-60"
          placeholder={isSet ? 'A key is saved' : 'Paste your key'}
          value={key}
          aria-describedby="tmdb-help"
          onChange={(e) => {
            setKey(e.target.value);
            setError(null);
          }}
        />
        <button type="submit" className="btn-solid" disabled={busy || !key.trim()}>
          {busy ? 'Trying it…' : 'Save key'}
        </button>
        {isSet && (
          <button type="button" className="btn-quiet" disabled={busy} onClick={() => void save('')}>
            Forget it
          </button>
        )}
      </div>
      <p role="alert" className="m-0 text-danger empty:hidden">
        {error}
      </p>
      <p id="tmdb-help" className="m-0 text-sm text-soft">
        You don’t need this: everything is looked up without it. If you ever have a TMDB key, that
        is asked first, which finds a little more. It is on{' '}
        <a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noreferrer">
          your TMDB account’s API page
        </a>
        . It stays on this PC.
      </p>
    </form>
  );
}

function Player({ s }: { s: SettingsState }) {
  const act = useAction();
  const known = s.players.some((p) => p.path === s.player.path);
  const [own, setOwn] = useState(known ? '' : (s.player.path ?? ''));
  const [other, setOther] = useState(!!s.player.path && !known);
  const choices = [
    {
      path: null,
      name: s.defaultPlayer
        ? `The Windows default (${s.defaultPlayer.name})`
        : 'The Windows default',
      tracked: s.defaultPlayer?.tracked ?? false,
    },
    ...s.players.map((p) => ({ path: p.path as string | null, name: p.name, tracked: p.tracked })),
  ];
  return (
    <Section id="player" title="Player">
      <fieldset className="m-0 grid border-0 p-0">
        <legend className="mb-1 font-bold">Play videos with</legend>
        {choices.map((p) => (
          <label key={p.path ?? ''} className="flex min-h-11 cursor-pointer items-center gap-3">
            <input
              type="radio"
              name="player"
              className="size-5 accent-shape"
              checked={!other && s.player.path === p.path}
              onChange={() => {
                setOther(false);
                void act(() => api.player(p.path), 'Player changed');
              }}
            />
            <span>
              {p.name}
              <span className="facts text-sm text-soft">
                {' '}
                {p.tracked ? 'Keeps your place' : 'Can’t keep your place'}
              </span>
            </span>
          </label>
        ))}
        <label className="flex min-h-11 cursor-pointer items-center gap-3">
          <input
            type="radio"
            name="player"
            className="size-5 accent-shape"
            checked={other}
            onChange={() => setOther(true)}
          />
          Another program
        </label>
      </fieldset>
      {other && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void act(() => api.player(own.trim()), 'Player changed');
          }}
        >
          <label className="grid flex-1 basis-60 gap-1.5 font-bold">
            Path of the program
            <input
              className="field font-normal"
              placeholder="C:\Program Files\mpv\mpv.exe"
              value={own}
              spellCheck={false}
              onChange={(e) => setOwn(e.target.value)}
            />
          </label>
          <button type="submit" className="btn-solid" disabled={!own.trim()}>
            Use it
          </button>
        </form>
      )}
      <p className="m-0 text-sm text-soft">
        mpv, VLC, MPC-HC and MPC-BE tell Trio where you stop, so you can go on from there.
      </p>
    </Section>
  );
}

function Phones({ s }: { s: SettingsState }) {
  const act = useAction();
  const client = useQueryClient();
  const r = s.remote;
  const [sure, setSure] = useState(false);
  // The code works once and for ten minutes, so the one on screen has to stay fresh.
  useEffect(() => {
    if (!r.running) return;
    const timer = setInterval(
      () => void client.invalidateQueries({ queryKey: ['settings'] }),
      15_000,
    );
    return () => clearInterval(timer);
  }, [r.running, client]);
  return (
    <Section id="phones" title="Phones and tablets">
      <Toggle checked={r.enabled} onChange={(enabled) => void act(() => api.remote({ enabled }))}>
        Let devices on my home network in
        <span className="block text-sm text-soft">
          Only with the PIN, and only to look and watch. They can’t change settings or start
          programs.
        </span>
      </Toggle>
      {r.error && (
        <p role="alert" className="m-0 text-danger">
          {r.error}
        </p>
      )}
      {r.running && (
        <div className="flex flex-wrap items-center gap-7">
          {r.code && (
            <svg
              data-testid="qr"
              role="img"
              aria-label="Code that signs a phone in"
              viewBox={`-4 -4 ${r.code.size + 8} ${r.code.size + 8}`}
              width={184}
              height={184}
              shapeRendering="crispEdges"
              className="rounded-sm bg-white"
            >
              <path d={r.code.path} fill="#000" />
            </svg>
          )}
          <div className="grid gap-3">
            <p className="m-0">Point the phone’s camera at the code. Or go to</p>
            <p className="m-0 font-bold break-all select-all">
              {r.addresses[0] ?? 'No network found'}
            </p>
            <p className="m-0">
              and type this PIN:{' '}
              <span className="text-xl font-bold tracking-widest tabular-nums" data-testid="pin">
                {r.pin}
              </span>
            </p>
            <div>
              <button type="button" className="btn" onClick={() => setSure(true)}>
                New PIN
              </button>
            </div>
          </div>
        </div>
      )}
      {sure && (
        <Dialog title="Make a new PIN?" onClose={() => setSure(false)}>
          <p className="mt-0">Every phone and tablet is signed out and needs the new one.</p>
          <button
            type="button"
            className="btn-solid"
            onClick={() =>
              void act(() => api.remote({ newPin: true }), 'New PIN made').then(() =>
                setSure(false),
              )
            }
          >
            Make a new PIN
          </button>
        </Dialog>
      )}
    </Section>
  );
}

const ADULT: { value: AdultMode; label: string }[] = [
  { value: 'hidden', label: 'Always hidden' },
  { value: 'ask', label: 'Hidden, with a button' },
  { value: 'shown', label: 'Always shown' },
];

const SPOILERS: { value: Spoilers; label: string; about: string }[] = [
  {
    ...{ value: 'pictures', label: 'Hide pictures' },
    about:
      'Their number is shown instead, until you have watched them. The episodes of a show have a button that shows the pictures.',
  },
  {
    ...{ value: 'names', label: 'Hide pictures and names' },
    about: 'You only see their number, until you have watched them.',
  },
  {
    ...{ value: 'show', label: 'Show everything' },
    about: 'All pictures, names and descriptions are shown.',
  },
];

function SpoilerChoice() {
  const { spoilers, set } = usePrefs();
  return (
    <Section id="spoilers" title="Spoilers">
      <div className="grid justify-items-start gap-2">
        <p className="m-0">Episodes you haven’t watched</p>
        <Choice<Spoilers>
          label="Episodes you haven’t watched"
          value={spoilers}
          options={SPOILERS}
          onChange={(v) => set({ spoilers: v })}
        />
      </div>
      <p className="m-0 max-w-[65ch] text-soft">
        {SPOILERS.find((x) => x.value === spoilers)?.about}
      </p>
    </Section>
  );
}

function Adult({ s }: { s: SettingsState }) {
  const act = useAction();
  return (
    <Section id="adult" title="18+ titles">
      <div>
        <Choice
          label="18+ titles"
          value={s.adult}
          options={ADULT}
          onChange={(mode) => void act(() => api.adultMode(mode))}
        />
      </div>
      <p className="m-0 max-w-[65ch] text-soft">
        {s.adult === 'ask'
          ? 'Movies has a small eye next to the sorting that shows them. They are hidden again when you go to another section, reload the page, or after an hour.'
          : s.adult === 'hidden'
            ? 'They are nowhere in Trio, also not on phones and tablets.'
            : 'They are listed like all other titles.'}
      </p>
      <p className="m-0 max-w-[65ch] text-sm text-soft">
        Trio knows them by their age rating and genre. For one it got wrong, open the title, then
        More.
      </p>
    </Section>
  );
}

function Hidden({ s }: { s: SettingsState }) {
  const act = useAction();
  if (!s.hidden.length) return null;
  return (
    <Section id="hidden" title="Hidden titles">
      <ul className="m-0 list-none p-0">
        {s.hidden.map((t) => (
          <li key={t.id} className="flex items-center justify-between gap-4">
            {t.title}
            <button
              type="button"
              className="btn-quiet"
              aria-label={`Show ${t.title} again`}
              onClick={() => void act(() => api.hide(t.id, false))}
            >
              Show again
            </button>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function Credits() {
  return (
    <Section id="credits" title="Where the details come from">
      <p className="m-0 flex flex-wrap items-center gap-4">
        <img src="/tmdb.svg" alt="TMDB" width={64} height={64} />
        <span className="flex-1 basis-60">
          This product uses the TMDB API but is not endorsed or certified by TMDB.
        </span>
      </p>
      <p className="m-0 text-soft">
        Films, and series the others don’t have, come from Cinemeta, the public list of{' '}
        <a href="https://www.stremio.com" target="_blank" rel="noreferrer">
          Stremio
        </a>
        . Series come from{' '}
        <a href="https://www.tvmaze.com" target="_blank" rel="noreferrer">
          TVmaze
        </a>{' '}
        (
        <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer">
          CC BY-SA
        </a>
        ), films, series and cast from Asia also from{' '}
        <a href="https://mydramalist.com" target="_blank" rel="noreferrer">
          MyDramaList
        </a>
        , anime from{' '}
        <a href="https://anilist.co" target="_blank" rel="noreferrer">
          AniList
        </a>{' '}
        and{' '}
        <a href="https://myanimelist.net" target="_blank" rel="noreferrer">
          MyAnimeList
        </a>
        , and names in other languages from{' '}
        <a href="https://www.wikidata.org" target="_blank" rel="noreferrer">
          Wikidata
        </a>
        . Only the names of your titles are sent to them, never file names or paths.
      </p>
    </Section>
  );
}

function PcSettings() {
  const { data: s, error, refetch } = useSettings();
  const client = useQueryClient();
  // "/settings#details": the parts are only there once this has loaded.
  const ready = !!s;
  useEffect(() => {
    if (ready && window.location.hash) {
      document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
    }
  }, [ready]);
  if (error) return <LoadError error={error} retry={() => void refetch()} />;
  if (!s) return <div className="h-dvh" aria-busy="true" />;
  return (
    <>
      <FolderList s={s} />
      <Section id="details" title="Details and posters">
        {s.tmdb.fromEnvironment ? (
          <p className="m-0">The TMDB key is set by the server (TRIO_TMDB_KEY).</p>
        ) : (
          <TmdbKey isSet={s.tmdb.set} onSaved={() => void refresh(client)} />
        )}
        <Link to="/check" className="btn mt-4">
          Titles to check
        </Link>
      </Section>
      {s.players.length > 0 || s.defaultPlayer ? <Player key={s.player.path} s={s} /> : null}
      <Phones s={s} />
      <Appearance />
      <SpoilerChoice />
      <Adult s={s} />
      <Hidden s={s} />
      <Credits />
    </>
  );
}

export function SettingsPage() {
  useWorld('home');
  return (
    <div className="max-w-280 px-(--edge) pt-6 max-md:pt-4">
      <title>Settings · Trio</title>
      <h1 className="title-page m-0 mb-8" data-size="small">
        Settings
      </h1>
      {isRemote() ? (
        <>
          <Appearance />
          <Section id="session" title="This device">
            <p className="m-0 text-soft">Everything else is set on the PC.</p>
            <div>
              <button
                type="button"
                className="btn"
                onClick={() =>
                  void api
                    .signOut()
                    .finally(() => useSession.setState({ signedIn: false, ended: false }))
                }
              >
                Sign out
              </button>
            </div>
          </Section>
          <Credits />
        </>
      ) : (
        <PcSettings />
      )}
    </div>
  );
}
