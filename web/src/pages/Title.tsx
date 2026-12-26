import {
  ArrowSquareOut,
  Check,
  Checks,
  DotsThree,
  EyeClosed,
  EyeSlash,
  FolderOpen,
  Globe,
  MagnifyingGlass,
  Play,
  Plus,
  Shapes,
} from '@phosphor-icons/react';
import { type ReactNode, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { api, img } from '../api/client';
import type { FileInfo, Kind, TitleDetail } from '../api/types';
import { POSTER_WIDTH, PosterCard, Shelf } from '../components/Cards';
import { Seasons } from '../components/Episodes';
import { FixMatch } from '../components/FixMatch';
import { Choice, Dialog, LoadError, Menu, MenuItem } from '../components/Parts';
import { Cut, Gauge } from '../components/Shapes';
import { country, fileFacts, KIND, langOf, length, quality, timeLeft, years } from '../lib/format';
import {
  useAction,
  useMark,
  usePlay,
  useStatus,
  useTitle,
  useTitles,
  useWorld,
} from '../lib/hooks';
import { similar } from '../lib/library';
import { isRemote } from '../lib/store';

const SOURCE: Record<string, string> = {
  tmdb: 'TMDB',
  anilist: 'AniList',
  tvmaze: 'TVmaze',
  cinemeta: 'IMDb, by Cinemeta',
  mydramalist: 'MyDramaList',
  myanimelist: 'MyAnimeList',
};

const allFiles = (t: TitleDetail): FileInfo[] => [
  ...t.files,
  ...t.seasons.flatMap((s) => s.episodes.flatMap((e) => e.files)),
];

function Actions({ t }: { t: TitleDetail }) {
  const play = usePlay();
  const act = useAction();
  const mark = useMark();
  const navigate = useNavigate();
  const browserOnly = useStatus().data?.browserOnly ?? true;
  const [dialog, setDialog] = useState<'match' | 'kind' | null>(null);
  const files = allFiles(t);
  const watched = files.every((f) => f.watched);
  const { next } = t;
  return (
    <div className="flex flex-wrap items-center gap-2.5">
      {next && (
        <button
          type="button"
          data-testid="play"
          className="btn-solid min-h-12 max-md:w-full"
          onClick={() => void play(next.file, next.position)}
        >
          <Play size={20} weight="fill" aria-hidden />
          {[next.position ? 'Resume' : 'Play', next.label].filter(Boolean).join(' ')}
        </button>
      )}
      {next && next.position > 0 && (
        <button
          type="button"
          className="btn min-h-12 px-4!"
          onClick={() => void play(next.file, 0)}
        >
          From the start
        </button>
      )}
      <button
        type="button"
        className="btn min-h-12 px-4!"
        aria-pressed={t.watchlist}
        onClick={() => void act(() => api.watchlist(t.id, !t.watchlist))}
      >
        {t.watchlist ? <Check size={18} aria-hidden /> : <Plus size={18} aria-hidden />}
        My list
      </button>
      <button
        type="button"
        className="btn min-h-12 px-4!"
        aria-pressed={watched}
        onClick={() =>
          void mark(files, !watched, watched ? 'Marked as not watched' : 'Marked as watched')
        }
      >
        <Checks size={18} aria-hidden />
        {watched ? 'Watched' : t.series ? 'Mark all watched' : 'Mark watched'}
      </button>
      {!isRemote() && (
        <Menu
          className="btn min-h-12 px-3!"
          label="More"
          button={<DotsThree size={24} weight="bold" />}
        >
          {(close) => {
            const then = (run: () => void) => () => {
              close();
              run();
            };
            const file = next?.file ?? files[0]?.id ?? 0;
            return (
              <>
                <MenuItem
                  icon={<MagnifyingGlass size={20} />}
                  onClick={then(() => setDialog('match'))}
                >
                  Not the right title?
                </MenuItem>
                <MenuItem icon={<Shapes size={20} />} onClick={then(() => setDialog('kind'))}>
                  Change category
                </MenuItem>
                {!browserOnly && (
                  <>
                    <MenuItem
                      icon={<Globe size={20} />}
                      onClick={then(() => navigate(`/watch/${file}`))}
                    >
                      Play in this window
                    </MenuItem>
                    <MenuItem
                      icon={<FolderOpen size={20} />}
                      onClick={then(() => void act(() => api.reveal(file)))}
                    >
                      Show the file
                    </MenuItem>
                  </>
                )}
                <MenuItem
                  icon={<EyeClosed size={20} />}
                  onClick={then(
                    () =>
                      void act(
                        () => api.adult(t.id, !t.adult),
                        t.adult ? 'Not an 18+ title any more' : 'Marked as 18+',
                      ),
                  )}
                >
                  {t.adult ? 'Not an 18+ title' : 'Mark as 18+'}
                </MenuItem>
                <MenuItem
                  icon={<EyeSlash size={20} />}
                  onClick={then(() => {
                    void act(
                      () => api.hide(t.id, true),
                      `${t.title} is hidden. Settings has the list.`,
                    ).then((ok) => ok && navigate('/'));
                  })}
                >
                  Hide
                </MenuItem>
              </>
            );
          }}
        </Menu>
      )}
      {dialog === 'match' && <FixMatch title={t} onClose={() => setDialog(null)} />}
      {dialog === 'kind' && (
        <Dialog title="Change category" onClose={() => setDialog(null)} width="w-100">
          <p className="mt-0 mb-4 text-soft">Where {t.title} is listed. Your choice is kept.</p>
          <Choice<Kind>
            label="Category"
            value={t.kind}
            options={(['movie', 'tv', 'anime'] as const).map((value) => ({
              value,
              label: KIND[value],
            }))}
            onChange={(kind) =>
              void act(() => api.kind(t.id, kind), `Moved to ${KIND[kind]}`).then(() =>
                setDialog(null),
              )
            }
          />
        </Dialog>
      )}
    </div>
  );
}

/** A row of faces is only one with faces in it. */
function hasPhotos(t: TitleDetail): boolean {
  const actors = t.cast.filter((p) => !p.crew).slice(0, 8);
  return actors.filter((p) => p.img).length * 2 > actors.length;
}

function Facts({ t }: { t: TitleDetail }) {
  const makers = t.cast.filter((p) => p.crew);
  // With photos they have a row of their own.
  const actors = t.cast.filter((p) => !p.crew);
  const names = hasPhotos(t) ? [] : actors.slice(0, 6);
  const rows: [string, string | null][] = [
    [makers[0]?.role ?? 'Director', makers.map((p) => p.name).join(', ') || null],
    [t.kind === 'anime' ? 'Voices' : 'With', names.map((p) => p.name).join(', ') || null],
    ['Country', t.countries.map(country).join(', ') || null],
    ['Genre', t.genres.join(', ') || null],
    [t.series ? 'Channel' : 'Studio', t.network],
    ['Status', t.series ? t.status : null],
    [
      'Also called',
      t.names
        .filter((n) => n !== t.title)
        .slice(0, 2)
        .join(', ') || null,
    ],
  ];
  return (
    <dl className="m-0 grid max-w-[60ch] content-start gap-y-1.5 text-sm">
      {rows.map(
        ([k, v]) =>
          v && (
            <div key={k} className="grid grid-cols-[96px_1fr] gap-3">
              <dt className="text-soft">{k}</dt>
              <dd className="m-0">{v}</dd>
            </div>
          ),
      )}
      {t.url && t.source && (
        <div className="grid grid-cols-[96px_1fr] gap-3">
          <dt className="text-soft">Details from</dt>
          <dd className="m-0">
            <a
              href={t.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-6 items-center gap-1"
            >
              {SOURCE[t.source] ?? t.source}
              <ArrowSquareOut size={14} aria-hidden />
              <span className="sr-only">(opens in a new tab)</span>
            </a>
          </dd>
        </div>
      )}
    </dl>
  );
}

/** The languages of a file, without the ones it doesn't say. */
const known = (list: string[]) => list.filter((x) => x !== 'und').join(', ');

function Files({ t }: { t: TitleDetail }) {
  const play = usePlay();
  if (!t.files.length) return null;
  return (
    <section aria-label="Files" className="mt-10 px-(--edge)">
      <h2 className="title-row m-0 mb-3">{t.files.length > 1 ? 'Your copies' : 'Your copy'}</h2>
      <ul className="m-0 list-none border-b-2 border-line p-0">
        {t.files.map((f) => (
          <li key={f.id} className="flex items-center gap-4 border-t-2 border-line py-3.5">
            <div className="min-w-0 flex-1">
              <p className="facts m-0 font-bold">{fileFacts(f).join(' · ')}</p>
              <p className="m-0 mt-0.5 text-sm break-all text-soft">{f.name}</p>
              {(known(f.audio) || known(f.subs)) && (
                <p className="facts m-0 mt-0.5 text-sm text-soft">
                  {[
                    known(f.audio) && `Audio: ${known(f.audio)}`,
                    known(f.subs) && `Subtitles: ${known(f.subs)}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              )}
            </div>
            {t.files.length > 1 && (
              <button
                type="button"
                className="btn"
                aria-label={`Play ${f.name}`}
                onClick={() => void play(f.id, f.position)}
              >
                <Play size={16} weight="fill" aria-hidden /> Play
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Cast({ t }: { t: TitleDetail }) {
  const cast = t.cast.filter((p) => !p.crew);
  // Otherwise their names are among the facts.
  if (!hasPhotos(t)) return null;
  return (
    <Shelf title={t.kind === 'anime' ? 'Voices' : 'Cast'} width="clamp(96px, 26vw, 124px)">
      {cast.map((p) => (
        <li key={`${p.name}/${p.role}`}>
          <div className="relative aspect-4/5 overflow-hidden bg-raised-2">
            <span
              aria-hidden="true"
              className="absolute inset-0 grid place-items-center text-[2.5rem] font-extrabold"
            >
              {p.name[0]}
            </span>
            {p.img && (
              <img
                src={img(p.img, 240)}
                alt=""
                width={240}
                height={300}
                loading="lazy"
                className="relative size-full object-cover"
                onError={(e) => {
                  e.currentTarget.style.visibility = 'hidden';
                }}
              />
            )}
          </div>
          <p className="m-0 mt-2 text-sm leading-snug font-bold">{p.name}</p>
          {p.role && <p className="m-0 text-xs leading-snug text-soft">{p.role}</p>}
        </li>
      ))}
    </Shelf>
  );
}

/** A long description starts folded, so the buttons under it stay in sight. */
function Overview({ t, lines }: { t: TitleDetail; lines: 4 | 6 }) {
  const [open, setOpen] = useState(false);
  const text = t.overview ?? 'There is no description of this one yet.';
  const long = text.length > lines * 62;
  const fold = lines === 4 ? 'line-clamp-4' : 'line-clamp-6 max-md:line-clamp-4';
  return (
    <div>
      {t.tagline && <p className="m-0 mb-1.5 font-bold">{t.tagline}</p>}
      <p className={`m-0 max-w-[62ch] whitespace-pre-line ${long && !open ? fold : ''}`}>{text}</p>
      {long && (
        <button
          type="button"
          aria-expanded={open}
          className="btn-quiet -ml-2.5 text-sm"
          onClick={() => setOpen(!open)}
        >
          {open ? 'Show less' : 'Read more'}
        </button>
      )}
    </div>
  );
}

function Name({ t }: { t: TitleDetail }) {
  return (
    <div>
      <h1 className="title-page m-0" data-size={t.title.length > 26 ? 'small' : undefined}>
        {t.title}
      </h1>
      {t.original && t.original.toLowerCase() !== t.title.toLowerCase() && (
        <p className="m-0 mt-2 text-lg font-bold" lang={langOf(t.original)}>
          {t.original}
        </p>
      )}
    </div>
  );
}

function Line({ t }: { t: TitleDetail }) {
  const facts = [
    years(t),
    t.runtime && (t.series ? `${length(t.runtime)} each` : length(t.runtime)),
    t.genres.slice(0, 3).join(', '),
    quality(t.width),
    t.hdr,
    t.rating && `rated ${t.rating.toFixed(1)}`,
  ].filter(Boolean);
  return <p className="facts m-0 font-bold">{facts.join(' · ')}</p>;
}

/** "You are 41 min in, 59 min left" */
function Place({ t }: { t: TitleDetail }) {
  const { next } = t;
  const left = next && timeLeft(next.position, next.duration);
  if (!left || !next.duration) return null;
  return (
    <p className="facts m-0 flex items-center gap-2.5 font-bold">
      <Gauge kind={t.kind} part={next.position / next.duration} />
      {t.series ? `${next.label}: ${left}` : `You are ${length(next.position / 60)} in, ${left}`}
    </p>
  );
}

/** A film's length is the ring around its picture, and you are the dot on it. */
function Ring({ part }: { part: number }) {
  const r = 402;
  const a = Math.min(part, 0.9999) * 2 * Math.PI;
  const [x, y] = [424 + r * Math.sin(a), 424 - r * Math.cos(a)];
  return (
    <svg viewBox="0 0 848 848" aria-hidden="true">
      <circle
        cx="424"
        cy="424"
        r={r}
        fill="none"
        stroke="currentColor"
        strokeOpacity=".3"
        strokeWidth="10"
      />
      {part > 0 && (
        <g className="fill-none stroke-shape">
          <path
            d={`M424 ${424 - r}A${r} ${r} 0 ${part > 0.5 ? 1 : 0} 1 ${x} ${y}`}
            strokeWidth="10"
          />
          {part < 1 && (
            <circle cx={x} cy={y} r="17" className="fill-shape stroke-bg" strokeWidth="5" />
          )}
        </g>
      )}
    </svg>
  );
}

function Head({ t }: { t: TitleDetail }) {
  const name = <Name t={t} />;
  const actions = <Actions t={t} />;
  const unsure = t.state === 'unsure' && !isRemote() && <Unsure t={t} />;
  const wide = t.backdrop ? (
    <img src={img(t.backdrop, 1920)} alt="" width={1920} height={1080} fetchPriority="high" />
  ) : null;
  if (t.kind === 'movie') {
    return (
      <div className="film">
        <div className="grid min-w-0 content-start gap-4.5">
          {name}
          <Place t={t} />
          <Line t={t} />
          <Overview t={t} lines={6} />
          <div className="max-md:hidden">
            <Facts t={t} />
          </div>
          {actions}
          {unsure}
        </div>
        <div className="film-picture">
          <Cut of={t} picture={t.backdrop} />
          <Ring part={t.watched ? 1 : (t.progress ?? 0)} />
        </div>
      </div>
    );
  }
  if (t.kind === 'tv') {
    return (
      <div className="drama">
        <div className="drama-words block-tv">
          {name}
          <Line t={t} />
          <Overview t={t} lines={4} />
          <Place t={t} />
          <div className="mt-auto pt-2">{actions}</div>
          {unsure}
        </div>
        <div className="drama-picture">
          {wide ??
            (t.poster && (
              <img src={img(t.poster, 480)} alt="" width={480} height={720} className="whole" />
            ))}
        </div>
      </div>
    );
  }
  return (
    <div className="series">
      <div className="series-picture">{wide}</div>
      <div className="series-below">
        <div className="series-words block-anime">
          {name}
          <Line t={t} />
          <Place t={t} />
          {actions}
          {unsure}
        </div>
        <div className="series-about">
          <Overview t={t} lines={4} />
        </div>
      </div>
    </div>
  );
}

function Below({ children, only = '' }: { children: ReactNode; only?: string }) {
  return <div className={`mt-10 px-(--edge) ${only}`}>{children}</div>;
}

export function TitlePage() {
  const id = Number(useParams().id);
  const { data: t, error, refetch } = useTitle(id);
  const { data: cards } = useTitles();
  // The list knows its section before the page has loaded.
  useWorld(t?.kind ?? cards?.find((c) => c.id === id)?.kind);
  if (error) return <LoadError error={error} retry={() => void refetch()} />;
  if (!t) return <div className="h-dvh" aria-busy="true" />;
  const like = cards ? similar(cards, t) : [];
  return (
    <article key={t.id} className="relative isolate overflow-x-clip">
      <title>{`${t.title} · Trio`}</title>
      {t.kind === 'movie' && <div className="deco" aria-hidden="true" />}
      <Head t={t} />
      {t.series ? <Seasons t={t} /> : <Files t={t} />}
      <Below only={t.kind === 'movie' ? 'md:hidden' : ''}>
        <h2 className="title-row m-0 mb-3">About it</h2>
        <Facts t={t} />
      </Below>
      <Cast t={t} />
      {like.length > 0 && (
        <Shelf title="More like this in your library" width={POSTER_WIDTH}>
          {like.map((c) => (
            <li key={c.id}>
              <PosterCard card={c} />
            </li>
          ))}
        </Shelf>
      )}
    </article>
  );
}

function Unsure({ t }: { t: TitleDetail }) {
  const act = useAction();
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-l-4 border-shape pl-4 text-sm">
      <p className="m-0">Is this the right one? The files say “{t.names[0]}”.</p>
      <button type="button" className="btn-quiet" onClick={() => void act(() => api.confirm(t.id))}>
        Yes
      </button>
      <button type="button" className="btn-quiet" onClick={() => setOpen(true)}>
        No, choose another
      </button>
      {open && <FixMatch title={t} onClose={() => setOpen(false)} />}
    </div>
  );
}
