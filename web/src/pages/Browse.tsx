import { Eye, EyeClosed } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import type { Kind } from '../api/types';
import { PosterCard } from '../components/Cards';
import { SectionFeature } from '../components/Feature';
import { Choice, LoadError } from '../components/Parts';
import { country, plural } from '../lib/format';
import { useHasVeiled, useHome, useTitles, useWorld } from '../lib/hooks';
import {
  browse,
  type Filters,
  letterOf,
  type Option,
  options,
  pick,
  readFilters,
  SHOWS,
  SORTS,
  writeFilters,
} from '../lib/library';
import { useVeil } from '../lib/veil';

const SECTION: Record<Kind, string> = { movie: '/movies', tv: '/tv', anime: '/anime' };
const NAMES: Record<Kind, string> = { movie: 'Movies', tv: 'TV', anime: 'Anime' };

function Select({
  label,
  value,
  any,
  list,
  onChange,
  className = '',
}: {
  className?: string;
  label: string;
  value: string;
  /** What it says when nothing is chosen. */
  any?: string;
  list: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <select
      aria-label={label}
      value={value}
      data-set={!!(value && any)}
      className={`field w-auto! max-w-46 text-sm ${className}`}
      onChange={(e) => onChange(e.target.value)}
    >
      {any && <option value="">{any}</option>}
      {list.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

const counted = (list: Option[], name: (v: string) => string = (v) => v) =>
  list.map((o) => ({ value: o.value, label: `${name(o.value)} (${o.n})` }));
const named = <T extends string>(o: Record<T, string>) =>
  Object.entries<string>(o).map(([value, label]) => ({ value: value as T, label }));

const SHOWN: { value: Filters['show']; label: string }[] = [
  { value: '', label: 'All' },
  ...named(SHOWS),
];

/** Jumps to a letter of a long list; that puts the list in the order of its titles. */
function Letters({ letters, go }: { letters: string[]; go: (letter: string) => void }) {
  return (
    <nav aria-label="Go to a letter" className="letters">
      {letters.map((l) => (
        <button
          key={l}
          type="button"
          aria-label={l === '文' ? 'Titles in other writing' : l === '#' ? 'Numbers' : l}
          onClick={() => go(l)}
        >
          {l}
        </button>
      ))}
    </nav>
  );
}

/** Says nothing about what it shows: anyone can be looking. */
function VeilButton({ section }: { section: string }) {
  const { open, lift, drop } = useVeil();
  const Icon = open ? Eye : EyeClosed;
  return (
    <button
      type="button"
      className="btn-icon text-soft"
      aria-label="All titles"
      title="All titles"
      aria-pressed={open !== null}
      onClick={() => (open ? drop() : lift(section))}
    >
      <Icon size={20} aria-hidden />
    </button>
  );
}

export function BrowsePage({ kind }: { kind: Kind }) {
  useWorld(kind);
  const [params, setParams] = useSearchParams();
  const { data: cards, error, refetch } = useTitles();
  const { data: home } = useHome();
  const hasVeiled = useHasVeiled(kind);
  const [jump, setJump] = useState<{ to: string } | null>(null);
  const f = readFilters(params);
  const sorted = f.sort === 'title';
  useEffect(() => {
    if (!jump || !sorted) return;
    const el = document.getElementById(`letter-${jump.to}`);
    el?.scrollIntoView();
    el?.querySelector('a')?.focus({ preventScroll: true });
  }, [jump, sorted]);
  if (error) return <LoadError error={error} retry={() => void refetch()} />;
  const set = (change: Partial<Filters>) =>
    setParams(writeFilters({ ...f, ...change }), { replace: true, preventScrollReset: true });
  const filtered = !!(f.show || f.genre || f.country || f.decade || f.uhd);
  const found = cards && home && browse(cards, kind, f);
  const top =
    found && !filtered && f.sort === 'added'
      ? pick(
          cards.filter((c) => !c.veiled),
          home,
          kind,
        )
      : null;
  const shown = found?.filter((c) => c.id !== top?.card.id);
  // The first title of every letter. Only where a list is long enough to get lost in.
  const starts = new Map<string, number>();
  if (cards && found && found.length > 30) {
    for (const c of browse(cards, kind, { ...f, sort: 'title' })) {
      if (!starts.has(letterOf(c))) starts.set(letterOf(c), c.id);
    }
  }
  const has4k = cards?.some((c) => c.kind === kind && c.width >= 3200);
  return (
    <div className="relative isolate min-h-[calc(100dvh-var(--bar))] overflow-x-clip px-(--edge) pt-6 max-md:pt-3">
      <title>{`${NAMES[kind]} · Trio`}</title>
      <div className="deco" aria-hidden="true" />
      <h1 className="title-page m-0">{NAMES[kind]}</h1>
      {cards && (
        <fieldset className="m-0 mt-5 mb-6 flex min-w-0 flex-wrap items-center gap-2 border-0 p-0 max-md:-mx-(--edge) max-md:mt-3 max-md:mb-4 max-md:flex-nowrap max-md:overflow-x-auto max-md:px-(--edge) max-md:py-1 max-md:[scrollbar-width:none] max-md:*:shrink-0">
          <legend className="sr-only">Filter and sort</legend>
          <Choice
            label="Watched or not"
            value={f.show}
            options={SHOWN}
            onChange={(show) => set({ show })}
          />
          <Select
            label="Genre"
            any="Any genre"
            value={f.genre}
            list={counted(options(cards, kind, f, 'genre'))}
            onChange={(genre) => set({ genre })}
          />
          <Select
            label="Country"
            any="Any country"
            value={f.country}
            list={counted(options(cards, kind, f, 'country'), country)}
            onChange={(v) => set({ country: v })}
          />
          <Select
            label="Decade"
            any="Any year"
            value={f.decade}
            list={counted(options(cards, kind, f, 'decade'), (v) => `${v}s`)}
            onChange={(decade) => set({ decade })}
          />
          {has4k && (
            <button
              type="button"
              aria-pressed={f.uhd}
              className={`btn px-3.5! ${f.uhd ? '' : 'bg-bg'}`}
              onClick={() => set({ uhd: !f.uhd })}
            >
              4K
            </button>
          )}
          {filtered && (
            <button
              type="button"
              className="btn-quiet"
              onClick={() => set({ show: '', genre: '', country: '', decade: '', uhd: false })}
            >
              Clear filters
            </button>
          )}
          <p className="facts m-0 ml-auto px-2 text-sm font-bold max-md:hidden" role="status">
            {found ? plural(found.length, 'title') : ''}
          </p>
          <Select
            label="Sort by"
            className="max-md:order-first"
            value={f.sort}
            list={named(SORTS)}
            onChange={(v) => set({ sort: v as Filters['sort'] })}
          />
          {hasVeiled && <VeilButton section={SECTION[kind]} />}
        </fieldset>
      )}
      {!shown ? (
        <div className="h-dvh" aria-busy="true" />
      ) : shown.length || top ? (
        <div className={starts.size > 1 ? 'with-letters' : ''}>
          {starts.size > 1 && (
            <Letters
              letters={[...starts.keys()]}
              go={(to) => {
                setJump({ to });
                if (!sorted) set({ sort: 'title' });
              }}
            />
          )}
          <ul className="poster-grid" aria-label={NAMES[kind]}>
            {top && (
              <li className="feature">
                <SectionFeature of={top} />
              </li>
            )}
            {shown.map((c, i) => (
              <li
                key={c.id}
                {...(starts.get(letterOf(c)) === c.id ? { id: `letter-${letterOf(c)}` } : {})}
              >
                <PosterCard card={c} eager={i < 12} original={kind === 'anime'} />
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="m-0 max-w-[50ch] py-10 text-lg">
          {filtered
            ? 'No titles fit all of these filters.'
            : `Nothing in ${NAMES[kind]} yet. A title in the wrong place can be moved: open it, then More, Change category.`}
        </p>
      )}
    </div>
  );
}
