import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../api/client';
import type { SourceHit, TitleDetail } from '../api/types';
import { country, langOf } from '../lib/format';
import { useAction, useTitles } from '../lib/hooks';
import { showsFor } from '../lib/library';
import { Poster } from './Cards';
import { Choice, Dialog } from './Parts';

const SOURCE = {
  tmdb: 'TMDB',
  anilist: 'AniList',
  tvmaze: 'TVmaze',
  cinemeta: 'Cinemeta',
  mydramalist: 'MyDramaList',
  myanimelist: 'MyAnimeList',
};

type Of = Pick<TitleDetail, 'id' | 'title' | 'names' | 'year' | 'series' | 'source'>;

/** It is no title of its own: it goes with the specials of a show. */
function SpecialOf({ t, onDone }: { t: Of; onDone: (show: number) => void }) {
  const act = useAction();
  const { data: cards } = useTitles();
  const { shows, likely } = showsFor(cards ?? [], t.names.length ? t.names : [t.title], t.id);
  const [chosen, setChosen] = useState<number | null>(null);
  const show = shows.find((c) => c.id === (chosen ?? likely));
  if (!shows.length) return null;
  const add = async () => {
    if (!show) return;
    const done = `Now with the specials of ${show.title}`;
    if (await act(() => api.makeSpecial(t.id, show.id), done)) onDone(show.id);
  };
  return (
    <div className="mt-4 grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 border-t-2 border-line pt-4 max-sm:grid-cols-1">
      <label className="grid gap-1 text-sm">
        Or it’s a special of a show you have
        <select
          className="field text-base"
          value={show?.id ?? ''}
          onChange={(e) => setChosen(Number(e.target.value))}
        >
          {!show && <option value="">Choose a show</option>}
          {shows.map((c) => (
            <option key={c.id} value={c.id}>
              {[c.title, c.year && `(${c.year})`].filter(Boolean).join(' ')}
            </option>
          ))}
        </select>
      </label>
      <button type="button" className="btn" disabled={!show} onClick={() => void add()}>
        Add to its specials
      </button>
    </div>
  );
}

/** Looks the title up under another name, or takes the user's word for it. */
export function FixMatch({ title: t, onClose }: { title: Of; onClose: () => void }) {
  const act = useAction();
  const navigate = useNavigate();
  const [text, setText] = useState(t.names[0] ?? t.title);
  const [year, setYear] = useState('');
  const [series, setSeries] = useState(t.series);
  const [asked, setAsked] = useState({ text, year, series });
  const [busy, setBusy] = useState(false);
  const { data, error, isFetching } = useQuery({
    queryKey: ['sources', asked],
    queryFn: () => api.searchSources(asked.text, asked.series, asked.year),
    enabled: asked.text.trim() !== '',
    staleTime: 10 * 60_000,
    retry: false,
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setAsked({ text, year, series });
  };
  const choose = async (hit: SourceHit) => {
    setBusy(true);
    let to = t.id;
    const ok = await act(async () => {
      to = (await api.match(t.id, hit)).id;
    }, `Now listed as ${hit.title}`);
    setBusy(false);
    if (!ok) return;
    onClose();
    // It was the same as another title: they are one now.
    if (to !== t.id && window.location.pathname.startsWith('/title/')) {
      navigate(`/title/${to}`, { replace: true });
    }
  };
  const own = async () => {
    setBusy(true);
    const ok = await act(() => api.rename(t.id, text, Number(year) || null), 'Name saved');
    setBusy(false);
    if (ok) onClose();
  };
  const mdl = `https://mydramalist.com/search?${new URLSearchParams({ q: text })}`;
  return (
    <Dialog
      title={`What is “${t.names[0] ?? t.title}”?`}
      onClose={onClose}
      width="w-[min(760px,calc(100vw-24px))]"
    >
      <form className="grid gap-3" onSubmit={submit}>
        <div className="grid grid-cols-[minmax(0,1fr)_104px_auto] gap-2 max-sm:grid-cols-[minmax(0,1fr)_96px]">
          <label className="grid gap-1 text-sm">
            Title in any language, or a MyAnimeList link
            <input
              className="field text-base"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          <label className="grid gap-1 text-sm">
            Year
            <input
              className="field text-base"
              inputMode="numeric"
              maxLength={4}
              value={year}
              onChange={(e) => setYear(e.target.value.replace(/\D/g, ''))}
            />
          </label>
          <button
            type="submit"
            className="btn-solid self-end max-sm:col-span-2"
            disabled={isFetching}
          >
            {isFetching ? 'Searching…' : 'Search'}
          </button>
        </div>
        <Choice
          label="Kind"
          value={series ? 'series' : 'film'}
          options={[
            { value: 'film', label: 'Film' },
            { value: 'series', label: 'Series' },
          ]}
          onChange={(v) => {
            setSeries(v === 'series');
            setAsked({ text, year, series: v === 'series' });
          }}
        />
      </form>
      <SpecialOf
        t={t}
        onDone={(show) => {
          onClose();
          if (window.location.pathname.startsWith('/title/')) {
            navigate(`/title/${show}`, { replace: true });
          }
        }}
      />
      <div aria-live="polite" className="mt-5">
        {(error || !!data?.failed.length) && (
          <p className="m-0 mb-3 text-sm text-soft">{error?.message ?? data?.failed.join(' ')}</p>
        )}
        {data && data.hits.length === 0 && !isFetching && (
          <p className="m-0 py-4">
            Nothing found. Try the original name, or a shorter one.{' '}
            <a href={mdl} target="_blank" rel="noreferrer">
              MyDramaList
            </a>{' '}
            often knows what an Asian show is called elsewhere. For rare anime, paste its link from
            MyAnimeList.
          </p>
        )}
        <ul className="m-0 grid list-none p-0">
          {data?.hits.map((h) => (
            <li key={`${h.source}${h.id}`} className="border-t-2 border-line">
              <button
                type="button"
                data-testid="hit"
                disabled={busy}
                className="grid w-full grid-cols-[56px_minmax(0,1fr)] gap-4 py-3 text-left hover:bg-raised-2"
                onClick={() => void choose(h)}
              >
                <Poster of={{ title: h.title, poster: h.poster, color: null }} />
                <span className="min-w-0">
                  <span className="block font-bold">
                    {h.title}
                    {h.original && h.original !== h.title && (
                      <span className="font-normal text-soft" lang={langOf(h.original)}>
                        {' '}
                        {h.original}
                      </span>
                    )}
                  </span>
                  <span className="facts block text-sm text-soft">
                    {[
                      h.year,
                      h.countries.map(country).join(', '),
                      h.anime && 'anime',
                      SOURCE[h.source],
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                  {h.overview && (
                    <span className="mt-1 line-clamp-2 text-sm text-soft">{h.overview}</span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      {!t.source && (
        <div className="mt-4 border-t-2 border-line pt-4">
          <button
            type="button"
            className="btn"
            disabled={busy || !text.trim()}
            onClick={() => void own()}
          >
            None of these: just call it “{text.trim() || '…'}”
          </button>
        </div>
      )}
    </Dialog>
  );
}
