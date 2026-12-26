/** Titles that weren't found, or not for sure. */
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../api/client';
import type { Card } from '../api/types';
import { Poster } from '../components/Cards';
import { FixMatch } from '../components/FixMatch';
import { LoadError } from '../components/Parts';
import { country, KIND, langOf, plural, years } from '../lib/format';
import { useAction, useStatus, useTitle, useTitles, useWorld } from '../lib/hooks';

function Fix({ id, onClose }: { id: number; onClose: () => void }) {
  const { data: t } = useTitle(id);
  return t ? <FixMatch title={t} onClose={onClose} /> : null;
}

function Row({ card: c, onFix }: { card: Card; onFix: () => void }) {
  const act = useAction();
  const { data: t } = useTitle(c.id);
  const unsure = c.state === 'unsure';
  const file = t?.files[0] ?? t?.seasons[0]?.episodes[0]?.files[0];
  const from = [c.countries.map(country).join(', '), c.genres.slice(0, 2).join(', ')];
  return (
    <li className="grid grid-cols-[72px_minmax(0,1fr)_auto] items-center gap-5 border-t-2 border-line py-4 max-sm:grid-cols-[56px_minmax(0,1fr)] max-sm:gap-4">
      <Poster of={c} />
      <div className="min-w-0">
        <h3 className="m-0 text-base font-bold">
          <Link to={`/title/${c.id}`} className="no-underline hover:underline">
            {c.title}
          </Link>
        </h3>
        <p className="facts m-0 text-sm text-soft">
          {[KIND[c.kind], years(c), c.series && plural(c.episodes, 'episode')]
            .filter(Boolean)
            .join(' · ')}
        </p>
        {/* What was found, next to what the files say: enough to tell two of the same name apart. */}
        {unsure && t && (
          <>
            <p className="m-0 mt-1 text-sm text-soft">
              {c.original && c.original !== c.title && (
                <>
                  <span lang={langOf(c.original)}>{c.original}</span>
                  {' · '}
                </>
              )}
              {from.filter(Boolean).join(' · ')}
            </p>
            {t.overview && (
              <p className="m-0 mt-1 line-clamp-2 max-w-[72ch] text-sm text-soft">{t.overview}</p>
            )}
            <p className="m-0 mt-2 text-sm">The files say “{t.names[0]}”</p>
          </>
        )}
        {file && (
          <p className="m-0 mt-0.5 text-sm break-all text-soft">
            {[file.folder, file.name]
              .filter(Boolean)
              .join(file.folder?.includes('\\') ? '\\' : '/')}
          </p>
        )}
      </div>
      <div className="flex gap-2 max-sm:col-span-2">
        {unsure && (
          <button
            type="button"
            className="btn-solid"
            onClick={() => void act(() => api.confirm(c.id))}
          >
            That’s right
          </button>
        )}
        <button type="button" className="btn" onClick={onFix}>
          {unsure ? 'Choose another' : 'Look it up'}
        </button>
      </div>
    </li>
  );
}

export function CheckPage() {
  useWorld('home');
  const { data: cards, error, refetch } = useTitles();
  const { data: status } = useStatus();
  const act = useAction();
  const [fixing, setFixing] = useState<number | null>(null);
  if (error) return <LoadError error={error} retry={() => void refetch()} />;
  const unsure = (cards ?? []).filter((c) => c.state === 'unsure');
  const none = (cards ?? []).filter((c) => c.state === 'none');
  return (
    <div className="max-w-280 px-(--edge) pt-6 max-md:pt-4">
      <title>Titles to check · Trio</title>
      <h1 className="title-page m-0" data-size="small">
        Titles to check
      </h1>
      {!cards ? null : unsure.length + none.length === 0 ? (
        <p className="mt-4 text-lg text-soft">Every title was found. Nothing to do here.</p>
      ) : (
        <>
          {unsure.length > 0 && (
            <section aria-label="Is this right?" className="mt-10">
              <h2 className="title-row m-0 mb-3">Is this right?</h2>
              <ul className="m-0 list-none border-b-2 border-line p-0">
                {unsure.map((c) => (
                  <Row key={c.id} card={c} onFix={() => setFixing(c.id)} />
                ))}
              </ul>
            </section>
          )}
          {none.length > 0 && (
            <section aria-label="Not found" className="mt-10">
              <div className="mb-3 flex items-center gap-4">
                <h2 className="title-row m-0">Not found</h2>
                <button
                  type="button"
                  className="btn-quiet"
                  disabled={status?.update?.running}
                  onClick={() => void act(api.retry, 'Looking them up again')}
                >
                  Try all again
                </button>
              </div>
              <ul className="m-0 list-none border-b-2 border-line p-0">
                {none.map((c) => (
                  <Row key={c.id} card={c} onFix={() => setFixing(c.id)} />
                ))}
              </ul>
            </section>
          )}
        </>
      )}
      {fixing !== null && <Fix id={fixing} onClose={() => setFixing(null)} />}
    </div>
  );
}
