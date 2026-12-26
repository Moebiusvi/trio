/** The episodes of a series: whole pictures, or for a long season names in columns. */
import { CheckCircle, Circle, Eye, EyeSlash } from '@phosphor-icons/react';
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { img } from '../api/client';
import type { EpisodeInfo, FileInfo, SeasonInfo, TitleDetail } from '../api/types';
import { date, length, plural, quality, timeLeft } from '../lib/format';
import { useMark, usePlay } from '../lib/hooks';
import { type EpisodeView, type Spoilers, usePrefs } from '../lib/store';
import { Choice } from './Parts';
import { Gauge } from './Shapes';

/** With more than this in a season, names are quicker to look through than pictures. */
const MANY = 26;

interface Shown {
  file: FileInfo;
  number: string;
  name: string;
  watched: boolean;
  /** Where Play starts. */
  position: number;
  left: string | null;
  play: string;
}

function show(e: EpisodeInfo, spoilers: Spoilers): Shown | null {
  const file = e.files.find((f) => f.position > 0) ?? e.files[0];
  if (!file) return null;
  const watched = e.files.some((f) => f.watched);
  const number =
    e.episode === null
      ? '–'
      : file.episodeEnd
        ? `${e.episode}–${file.episodeEnd}`
        : String(e.episode);
  const plain = e.episode === null ? null : `Episode ${number}`;
  const name =
    spoilers === 'names' && !watched ? (plain ?? 'Special') : (e.name ?? plain ?? file.name);
  const position = watched ? 0 : file.position;
  return {
    file,
    number,
    name,
    watched,
    position,
    left: timeLeft(position, file.duration),
    play: `${position ? 'Resume' : 'Play'} episode ${number}, ${name}`,
  };
}

function Seen({ e, s }: { e: EpisodeInfo; s: Shown }) {
  const mark = useMark();
  return (
    <button
      type="button"
      className="btn-icon"
      aria-pressed={s.watched}
      aria-label={`Episode ${s.number} watched`}
      title={s.watched ? 'Watched' : 'Mark as watched'}
      onClick={() => void mark(e.files, !s.watched)}
    >
      {s.watched ? <CheckCircle size={24} weight="fill" /> : <Circle size={24} />}
    </button>
  );
}

/** How many cards are beside each other. */
function useColumns(list: { current: HTMLElement | null }, on: boolean): number {
  const [columns, setColumns] = useState(0);
  useEffect(() => {
    const el = list.current;
    if (!on || !el || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(() =>
      setColumns(getComputedStyle(el).gridTemplateColumns.split(' ').length),
    );
    watch.observe(el);
    return () => watch.disconnect();
  }, [list, on]);
  return columns;
}

interface EpisodeProps {
  /** Twice as wide, where that leaves no hole in its row. */
  wide?: boolean;
  e: EpisodeInfo;
  t: TitleDetail;
  /** The one to go on with. */
  current: boolean;
  /** The pictures of this season were asked for. */
  open: boolean;
}

/** A picture or a description can give away what happens. */
const isSafe = (s: Shown, spoilers: Spoilers, open: boolean) =>
  s.watched || open || spoilers === 'show';

function EpisodePicture({ e, t, current, wide, open }: EpisodeProps) {
  const play = usePlay();
  const spoilers = usePrefs((p) => p.spoilers);
  const s = show(e, spoilers);
  if (!s) return null;
  const safe = isSafe(s, spoilers, open);
  const minutes = s.file.duration ? s.file.duration / 60 : e.runtime;
  const facts = [
    e.air && date(e.air),
    s.left ?? (minutes && length(minutes)),
    quality(s.file.width),
    e.files.length > 1 && `${e.files.length} copies`,
  ];
  return (
    <li
      data-testid="episode"
      data-watched={s.watched}
      aria-current={current ? 'true' : undefined}
      data-wide={wide || undefined}
      className="episode"
    >
      <button
        type="button"
        className="episode-still"
        data-current={current || undefined}
        data-numbered={!safe || undefined}
        aria-label={s.play}
        title={(safe && e.overview) || undefined}
        onClick={() => void play(s.file.id, s.position)}
      >
        {safe && e.still && (
          <img
            src={img(e.still, 480)}
            alt=""
            width={480}
            height={270}
            loading="lazy"
            decoding="async"
            onError={(x) => {
              x.currentTarget.style.visibility = 'hidden';
            }}
          />
        )}
        {safe ? (
          <span className="episode-number" aria-hidden="true">
            {s.number}
          </span>
        ) : (
          <span
            className="episode-big"
            style={{ '--letters': Math.max(2, s.number.length) } as CSSProperties}
            aria-hidden="true"
          >
            {s.number}
          </span>
        )}
      </button>
      <div className="flex min-w-0 flex-1 items-start gap-1 py-2.5 pr-0.5 pl-3">
        <div className="min-w-0 flex-1">
          {current && (
            <p className="facts m-0 mb-1 flex items-center gap-2 text-sm font-bold">
              <Gauge kind={t.kind} part={s.position / (s.file.duration ?? 1)} size={24} />
              {s.position ? 'Continue here' : 'Up next'}
            </p>
          )}
          <h3
            className={`m-0 leading-tight font-bold ${current ? 'line-clamp-3 text-lg' : 'line-clamp-2 text-base'}`}
          >
            {s.name}
          </h3>
          <p className="facts m-0 mt-1 text-xs text-soft">{facts.filter(Boolean).join(', ')}</p>
        </div>
        <Seen e={e} s={s} />
      </div>
    </li>
  );
}

function EpisodeLine({ e, t, current, open }: EpisodeProps) {
  const play = usePlay();
  const spoilers = usePrefs((p) => p.spoilers);
  const s = show(e, spoilers);
  if (!s) return null;
  return (
    <li
      data-testid="episode"
      data-watched={s.watched}
      aria-current={current ? 'true' : undefined}
      className="episode-line"
    >
      <button
        type="button"
        className="flex min-h-11 min-w-0 items-center gap-2.5 px-2 text-left hover:underline"
        data-current={current || undefined}
        aria-label={s.play}
        title={(isSafe(s, spoilers, open) && e.overview) || undefined}
        onClick={() => void play(s.file.id, s.position)}
      >
        <span className="facts min-w-8 font-bold">{s.number}</span>
        <span
          className={`min-w-0 flex-1 truncate ${current ? 'font-bold' : s.watched ? 'text-soft' : ''}`}
        >
          {s.name}
        </span>
        {s.left && (
          <span className="facts flex shrink-0 items-center gap-1.5 text-xs font-bold">
            {!current && (
              <Gauge kind={t.kind} part={s.position / (s.file.duration ?? 1)} size={14} />
            )}
            {s.left}
          </span>
        )}
      </button>
      <Seen e={e} s={s} />
    </li>
  );
}

const seasonName = (n: number) => (n === 0 ? 'Specials' : `Season ${n}`);

/** 3, 4, 5, 9 → "3–5, 9" */
export function ranges(list: number[]): string {
  const out: [number, number][] = [];
  for (const n of [...list].sort((a, b) => a - b)) {
    const last = out.at(-1);
    if (last && n === last[1] + 1) last[1] = n;
    else out.push([n, n]);
  }
  return out.map(([a, b]) => (a === b ? String(a) : `${a}–${b}`)).join(', ');
}

export function Seasons({ t }: { t: TitleDetail }) {
  const mark = useMark();
  const list = useRef<HTMLUListElement>(null);
  const [params, setParams] = useSearchParams();
  const { episodes: chosen, spoilers, set } = usePrefs();
  // The season whose pictures were asked for: only while it is on the page.
  const [opened, setOpened] = useState<number | null>(null);
  // It opens at the season Play goes on with.
  const at = t.seasons.find((s) =>
    s.episodes.some((e) => e.files.some((f) => f.id === t.next?.file)),
  );
  const asked = params.get('season');
  const season: SeasonInfo | undefined =
    t.seasons.find((s) => asked !== null && s.season === Number(asked)) ?? at ?? t.seasons[0];
  const count = season?.episodes.length ?? 0;
  const view: EpisodeView =
    count < 7 ? 'pictures' : (chosen ?? (count > MANY ? 'list' : 'pictures'));
  // A long list opens at the one you are at. Only its own box moves, not the page.
  // biome-ignore lint/correctness/useExhaustiveDependencies: with every other list
  useEffect(() => {
    const box = list.current;
    const row = box?.querySelector('[data-current]')?.closest('li');
    if (view === 'list' && box && row) {
      box.scrollTop = row.offsetTop - (box.clientHeight - row.offsetHeight) / 2;
    }
  }, [view, season?.season]);
  const columns = useColumns(list, view === 'pictures');
  if (!season) return null;
  const files = season.episodes.flatMap((e) => e.files);
  const seen = season.episodes.filter((e) => e.files.some((f) => f.watched)).length;
  const all = seen === count;
  const open = opened === season.season;
  const hides = view === 'pictures' && spoilers !== 'show' && !all;
  // Somebody who hasn't begun knows where to start.
  const begun = t.watched > 0 || (t.next?.position ?? 0) > 0;
  const isCurrent = (e: EpisodeInfo) => begun && e.files.some((f) => f.id === t.next?.file);
  const here = season.episodes.find(isCurrent);
  const far = view === 'pictures' && here && season.episodes.indexOf(here) > 9;
  const goThere = () => {
    const el = list.current?.querySelector<HTMLElement>('[data-current]');
    el?.scrollIntoView({ block: 'center' });
    el?.focus({ preventScroll: true });
  };
  const Item = view === 'list' ? EpisodeLine : EpisodePicture;
  return (
    <section aria-label="Episodes" className="mt-8 px-(--edge)">
      <div className="mb-4 flex flex-wrap items-center gap-x-5 gap-y-2 max-md:gap-x-2">
        {t.seasons.length > 1 ? (
          <div
            className={t.seasons.length > 8 ? 'segments max-h-24 overflow-y-auto' : 'segments'}
            role="tablist"
            aria-label="Seasons"
          >
            {t.seasons.map((s) => (
              <button
                key={s.season}
                type="button"
                role="tab"
                aria-selected={s === season}
                aria-controls="episodes"
                onClick={() => {
                  setOpened(null);
                  setParams(
                    { season: String(s.season) },
                    { replace: true, preventScrollReset: true },
                  );
                }}
              >
                {seasonName(s.season)}
              </button>
            ))}
          </div>
        ) : (
          <h2 className="title-row m-0">
            {season.season === 0 || season.season > 1 ? seasonName(season.season) : 'Episodes'}
          </h2>
        )}
        <p className="facts m-0 text-sm">
          {plural(count, 'episode')}
          {seen > 0 && `, ${seen} watched`}
        </p>
        {far && (
          <button type="button" className="btn" onClick={goThere}>
            Go to episode {here.episode}
          </button>
        )}
        <span className="flex-1 max-md:hidden" />
        {hides && (
          <button
            type="button"
            className="btn-quiet text-sm max-md:-ml-2.5"
            onClick={() => setOpened(open ? null : season.season)}
          >
            {open ? <EyeSlash size={20} aria-hidden /> : <Eye size={20} aria-hidden />}
            {open ? 'Hide pictures' : 'Show pictures'}
          </button>
        )}
        <button
          type="button"
          className="btn-quiet text-sm"
          onClick={() =>
            void mark(
              files,
              !all,
              all ? 'Season marked as not watched' : 'Season marked as watched',
            )
          }
        >
          {all ? 'Mark season unwatched' : 'Mark season watched'}
        </button>
        {count > 6 && (
          <Choice<EpisodeView>
            label="Show episodes as"
            value={view}
            options={[
              { value: 'pictures', label: 'Pictures' },
              { value: 'list', label: 'List' },
            ]}
            onChange={(episodes) => set({ episodes })}
          />
        )}
      </div>
      <ul ref={list} id="episodes" className={view === 'list' ? 'episode-list' : 'episodes'}>
        {season.episodes.map((e, i) => (
          <Item
            key={e.files[0]?.id}
            e={e}
            t={t}
            current={isCurrent(e)}
            open={hides && open}
            wide={isCurrent(e) && columns > 2 && (i + 1) % columns !== 0}
          />
        ))}
      </ul>
      {season.missing.length > 0 && (
        <p className="facts m-0 mt-4 text-sm text-soft">
          Not in your library: {season.missing.length === 1 ? 'episode' : 'episodes'}{' '}
          {ranges(season.missing)}
        </p>
      )}
    </section>
  );
}
