/** What is around every page: the bar at the top, the tabs of a phone, and what is going on. */
import {
  ArrowsClockwise,
  CircleNotch,
  House,
  MagnifyingGlass,
  SlidersHorizontal,
} from '@phosphor-icons/react';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate, useSearchParams } from 'react-router';
import { api } from '../api/client';
import type { Kind } from '../api/types';
import { clock, plural } from '../lib/format';
import { useAction, useRefresh, useStatus, useTitle } from '../lib/hooks';
import { isRemote } from '../lib/store';
import { Menu, Toasts } from './Parts';
import { Gauge, Mark, Shape } from './Shapes';

const SECTIONS: { to: string; label: string; kind: Kind }[] = [
  { to: '/movies', label: 'Movies', kind: 'movie' },
  { to: '/tv', label: 'TV', kind: 'tv' },
  { to: '/anime', label: 'Anime', kind: 'anime' },
];

function SearchBox() {
  const [params] = useSearchParams();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  const there = pathname === '/search';
  const asked = there ? (params.get('q') ?? '') : '';
  const [text, setText] = useState(asked);
  const [seen, setSeen] = useState(asked);
  // Back and Forward change the address, not the box.
  if (seen !== asked) {
    setSeen(asked);
    if (asked !== text.trim()) setText(asked);
  }
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    const el = e.target as HTMLElement;
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
    if (el.closest('input, textarea, select') || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    input.current?.focus();
    input.current?.select();
  });
  useEffect(() => {
    const listener = (e: KeyboardEvent) => onKey(e);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);
  return (
    <search className="relative w-62.5 max-lg:w-44 max-md:hidden">
      <MagnifyingGlass
        size={18}
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2"
      />
      <input
        ref={input}
        type="search"
        aria-label="Search titles and people"
        aria-keyshortcuts="/"
        placeholder="A title or a person"
        value={text}
        className="field border-text! pl-10.5!"
        onChange={(e) => {
          const q = e.target.value;
          setText(q);
          if (q.trim() || there) {
            navigate(`/search?${new URLSearchParams({ q: q.trim() })}`, { replace: there });
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') e.currentTarget.blur();
        }}
      />
    </search>
  );
}

const STEPS = {
  scan: 'Looking for videos',
  match: 'Finding out what they are',
  probe: 'Reading the files',
};

function UpdateButton() {
  const u = useStatus().data?.update;
  const act = useAction();
  if (!u) return null;
  const part = u.total ? u.done / u.total : 0;
  return (
    <Menu
      className="btn-icon"
      align="right"
      label={u.running ? 'Updating the library' : 'Update the library'}
      button={
        u.running ? (
          <CircleNotch size={22} weight="bold" className="animate-spin" />
        ) : (
          <ArrowsClockwise size={22} weight="bold" />
        )
      }
    >
      {(close) => (
        <div className="grid gap-3 p-3 text-sm">
          {u.running ? (
            <>
              <p className="m-0 font-bold" role="status">
                {u.step ? STEPS[u.step] : 'Starting'}
              </p>
              <p className="facts m-0 text-soft">
                {u.total
                  ? `${u.done.toLocaleString('en')} of ${u.total.toLocaleString('en')}`
                  : `${plural(u.done, 'video')} so far`}
              </p>
              {u.total > 0 && (
                <div className="bar-line" aria-hidden="true">
                  <span style={{ width: `${part * 100}%` }} />
                </div>
              )}
              <p className="m-0 truncate text-soft">{u.current?.split(/[\\/]/).at(-1)}</p>
              <button
                type="button"
                className="btn"
                disabled={u.stopping}
                onClick={() => void act(api.stopUpdate)}
              >
                {u.stopping ? 'Stopping…' : 'Stop'}
              </button>
            </>
          ) : (
            <>
              <p className="m-0 text-soft">
                {u.summary ?? 'Looks for new videos in your folders.'}
                {u.finishedAt &&
                  ` (${new Date(u.finishedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })})`}
              </p>
              <button
                type="button"
                className="btn-solid"
                onClick={() => {
                  close();
                  void act(api.update, 'Updating the library');
                }}
              >
                Update now
              </button>
            </>
          )}
          {u.problems.map((p) => (
            <p key={p} className="m-0 break-words text-danger">
              {p}
            </p>
          ))}
        </div>
      )}
    </Menu>
  );
}

/** What is on in the user's own player right now. */
function Playing() {
  const playing = useStatus().data?.playing;
  const { data: t } = useTitle(playing?.title);
  if (!playing || !t) return null;
  const { position, duration } = playing;
  return (
    <aside
      aria-label="Playing now"
      className="panel fixed bottom-4 left-(--edge) z-30 w-80 animate-rise max-md:hidden"
    >
      <Link to={`/title/${t.id}`} className="flex items-center gap-4 px-4 py-3 no-underline">
        {duration ? <Gauge kind={t.kind} part={position / duration} size={34} /> : null}
        <span className="min-w-0">
          <span className="block text-xs text-soft">Playing in your player</span>
          <span className="block truncate font-bold">{t.title}</span>
          <span className="facts text-sm">
            {clock(position)}
            {duration ? ` / ${clock(duration)}` : ''}
          </span>
        </span>
      </Link>
    </aside>
  );
}

/** A title belongs to a section too, so that one stays marked on its page. */
function useSection(): Kind | undefined {
  const { pathname } = useLocation();
  const id = Number(/^\/title\/(\d+)/.exec(pathname)?.[1]);
  return useTitle(id || undefined).data?.kind;
}

export function Shell() {
  useRefresh();
  const { pathname } = useLocation();
  const main = useRef<HTMLElement>(null);
  const first = useRef(true);
  const unsure = useStatus().data?.unsure ?? 0;
  const section = useSection();
  // A new page begins at its start, also for a screen reader. Not while typing a search.
  // biome-ignore lint/correctness/useExhaustiveDependencies: with every page
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (!(document.activeElement instanceof HTMLInputElement)) {
      main.current?.focus({ preventScroll: true });
    }
  }, [pathname]);
  return (
    <>
      <a
        href="#main"
        className="btn-solid fixed top-2 left-2 z-50 -translate-y-20 focus:translate-y-0"
      >
        Skip to content
      </a>
      <header className="top-bar fixed inset-x-0 top-0 z-40 flex h-(--bar) items-center gap-7 bg-bg px-(--edge) max-lg:gap-3">
        <Link
          to="/"
          aria-label="Trio, home"
          className="flex min-h-11 items-center gap-3 text-[1.9375rem] leading-none font-extrabold tracking-[-0.04em] no-underline max-md:text-[1.625rem]"
          viewTransition
        >
          <Mark className="h-6.25 max-md:h-5" />
          Trio
        </Link>
        <nav aria-label="Library" className="flex gap-0.5 max-md:hidden">
          <NavLink to="/" end className="place place-top max-lg:hidden" viewTransition>
            Home
          </NavLink>
          {SECTIONS.map((p) => (
            <NavLink
              key={p.to}
              to={p.to}
              className="place place-top"
              data-here={section === p.kind || undefined}
              viewTransition
            >
              <Shape kind={p.kind} />
              {p.label}
            </NavLink>
          ))}
        </nav>
        <span className="flex-1" />
        <SearchBox />
        <div className="flex items-center">
          {!isRemote() && unsure > 0 && (
            <Link to="/check" className="btn-quiet text-sm max-lg:hidden">
              {unsure} to check
            </Link>
          )}
          {!isRemote() && <UpdateButton />}
          <Link to="/settings" className="btn-icon" aria-label="Settings">
            <SlidersHorizontal size={22} weight="bold" />
          </Link>
        </div>
      </header>
      <main id="main" ref={main} tabIndex={-1} className="pt-(--bar) pb-28 outline-none md:pb-20">
        <Outlet />
      </main>
      <nav
        aria-label="Library"
        data-testid="tabs"
        className="tab-bar fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t-2 border-text bg-bg pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        <NavLink to="/" end className="tab" viewTransition>
          <House size={20} weight="bold" aria-hidden />
          Home
        </NavLink>
        {SECTIONS.map((p) => (
          <NavLink
            key={p.to}
            to={p.to}
            className="tab place"
            data-here={section === p.kind || undefined}
            viewTransition
          >
            <Shape kind={p.kind} />
            {p.label}
          </NavLink>
        ))}
        <NavLink to="/search" className="tab" viewTransition>
          <MagnifyingGlass size={20} weight="bold" aria-hidden />
          Search
        </NavLink>
      </nav>
      <Playing />
      <Toasts />
    </>
  );
}
