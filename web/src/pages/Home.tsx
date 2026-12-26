import { Link } from 'react-router';
import type { Card, Kind } from '../api/types';
import { POSTER_WIDTH, PosterCard, Shelf } from '../components/Cards';
import { HomeFeature, NoFeature } from '../components/Feature';
import { LoadError } from '../components/Parts';
import { useHome, useStatus, useTitles, useWorld } from '../lib/hooks';
import { pick } from '../lib/library';

const SECTIONS: { kind: Kind; name: string }[] = [
  { kind: 'movie', name: 'Movies' },
  { kind: 'tv', name: 'TV' },
  { kind: 'anime', name: 'Anime' },
];

function Empty() {
  const { data } = useStatus();
  const busy = data?.update?.running;
  return (
    <div className="grid min-h-[80dvh] content-center justify-items-start gap-5 px-(--edge)">
      <title>Trio</title>
      <h1 className="title-page m-0">{busy ? 'Looking for videos' : 'Nothing here yet'}</h1>
      <p className="m-0 max-w-[52ch] text-lg text-soft" role="status">
        {busy
          ? `${data?.update?.done.toLocaleString('en') ?? 0} found so far. Titles show up here as soon as the folders have been read.`
          : 'No films or episodes were found in your folders. Samples, extras and files under 20 MB are left out.'}
      </p>
      {!busy && (
        <Link to="/settings" className="btn-solid">
          Check your folders
        </Link>
      )}
    </div>
  );
}

const newest = (cards: Card[]) => [...cards].sort((a, b) => b.added - a.added).slice(0, 24);

export function HomePage() {
  useWorld('home');
  const titles = useTitles();
  const home = useHome();
  const error = titles.error ?? home.error;
  if (error) {
    return (
      <LoadError
        error={error}
        retry={() => {
          void titles.refetch();
          void home.refetch();
        }}
      />
    );
  }
  if (!titles.data || !home.data) return <div className="h-dvh" aria-busy="true" />;
  const cards = titles.data;
  if (!cards.length) return <Empty />;
  const { data: up } = home;
  const picks = SECTIONS.map((s) => ({ ...s, top: pick(cards, up, s.kind) }));
  const listed = cards.filter((c) => c.watchlist);
  return (
    <div className="overflow-x-clip">
      <title>Trio</title>
      <h1 className="sr-only">What to watch</h1>
      <div data-testid="hero" className="trio mx-(--edge) max-md:mt-1">
        <div className="trio-row">
          {picks.map((p) =>
            p.top ? (
              <HomeFeature key={p.kind} of={p.top} />
            ) : (
              <NoFeature key={p.kind} kind={p.kind} name={p.name} />
            ),
          )}
        </div>
      </div>
      {listed.length > 0 && (
        <Shelf title="My list" width={POSTER_WIDTH}>
          {listed.map((c) => (
            <li key={c.id}>
              <PosterCard card={c} />
            </li>
          ))}
        </Shelf>
      )}
      <Shelf title="New here" width={POSTER_WIDTH}>
        {newest(cards).map((c) => (
          <li key={c.id}>
            <PosterCard card={c} />
          </li>
        ))}
      </Shelf>
    </div>
  );
}
