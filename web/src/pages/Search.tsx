import { useDeferredValue } from 'react';
import { useSearchParams } from 'react-router';
import { PosterCard } from '../components/Cards';
import { LoadError } from '../components/Parts';
import { plural } from '../lib/format';
import { useTitles, useWorld } from '../lib/hooks';
import { search } from '../lib/library';

export function SearchPage() {
  useWorld('home');
  const [params, setParams] = useSearchParams();
  const { data: cards, error, refetch } = useTitles();
  const q = params.get('q') ?? '';
  const asked = useDeferredValue(q);
  if (error) return <LoadError error={error} retry={() => void refetch()} />;
  const found = cards ? search(cards, asked) : [];
  return (
    <div className="px-(--edge) pt-6 max-md:pt-4">
      <title>{`${q || 'Search'} · Trio`}</title>
      <h1 className="title-page m-0 max-md:sr-only" data-size="small">
        {q ? `“${q}”` : 'Search'}
      </h1>
      <input
        type="search"
        aria-label="Search titles and people"
        placeholder="A title or a person"
        className="field h-12! text-lg md:hidden"
        // biome-ignore lint/a11y/noAutofocus: opening this tab is asking for it
        autoFocus={!q && window.matchMedia('(max-width: 767px)').matches}
        value={q}
        onChange={(e) => setParams({ q: e.target.value }, { replace: true })}
      />
      <p className="facts m-0 mt-2 mb-8 text-soft" role="status">
        {!asked.trim()
          ? 'Any name works: the original, the English one, or an actor.'
          : cards &&
            (found.length
              ? plural(found.length, 'title')
              : 'Nothing in your library is called that.')}
      </p>
      <ul className="poster-grid" aria-label="Found">
        {found.map(({ card, person }) => (
          <li key={card.id}>
            <PosterCard card={card} />
            {person && <p className="m-0 truncate text-sm font-bold">with {person}</p>}
          </li>
        ))}
      </ul>
    </div>
  );
}
