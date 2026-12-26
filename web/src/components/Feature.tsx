/** The one title of a section that is shown big: on the home page, and on top of its own page. */
import { Play } from '@phosphor-icons/react';
import { Link } from 'react-router';
import type { Kind } from '../api/types';
import { country, length, years } from '../lib/format';
import { usePlay, useTitle } from '../lib/hooks';
import type { TopPick } from '../lib/library';
import { usePrefs } from '../lib/store';
import { leftOf, RemoveButton, useEpisodeName } from './Cards';
import { Cut, Gauge } from './Shapes';

/** Its own picture is made to be looked at; one of an episode can be anything, or say too much. */
function useBigPicture({ card, up }: TopPick): number | null {
  const all = usePrefs((p) => p.spoilers) === 'show';
  return card.backdrop ?? (all || !card.series ? up?.still : null) ?? null;
}

function about({ card: c, up }: TopPick, episode: ReturnType<typeof useEpisodeName>): string {
  if (up && c.series) return episode(up);
  const facts = [years(c), c.countries[0] && country(c.countries[0])].filter(Boolean).join(', ');
  return up ? facts : [facts, 'new here'].filter(Boolean).join(', ');
}

function Words({ of: p }: { of: TopPick }) {
  const { card: c, up } = p;
  const play = usePlay();
  const episode = useEpisodeName();
  // What was never started has no file yet: its page knows.
  const { data: t } = useTitle(up ? undefined : c.id);
  const file = up?.file ?? t?.next?.file;
  const position = up?.position ?? 0;
  const verb = position ? 'Resume' : 'Play';
  const label = up?.label ?? (c.series ? t?.next?.label : null);
  const part = up?.duration ? position / up.duration : 0;
  const left = up ? leftOf(up) : c.runtime ? length(c.runtime) : null;
  return (
    <>
      <h2 className="title-feature line-clamp-3" data-kind={c.kind}>
        <Link to={`/title/${c.id}`} className="no-underline hover:underline" viewTransition>
          {c.title}
        </Link>
      </h2>
      <p className="facts m-0 mt-1 mb-3 line-clamp-2">{about(p, episode)}</p>
      <div className="feature-actions facts">
        <button
          type="button"
          className="btn-solid min-h-12"
          aria-label={`${verb} ${[c.title, label].filter(Boolean).join(', ')}`}
          disabled={!file}
          onClick={() => file && void play(file, position)}
        >
          <Play size={18} weight="fill" aria-hidden />
          {verb}
        </button>
        {left && (
          <span className="flex items-center gap-2">
            {part > 0 && <Gauge kind={c.kind} part={part} />}
            {left}
          </span>
        )}
        {up && part > 0 && <RemoveButton item={up} className="-ml-3" />}
      </div>
    </>
  );
}

/** On the home page: one of the three. */
export function HomeFeature({ of: p }: { of: TopPick }) {
  const { card: c } = p;
  const picture = useBigPicture(p);
  return (
    <article data-kind={c.kind} data-testid={`feature-${c.kind}`} className="trio-one">
      <div className="trio-picture">
        <span className="trio-back" aria-hidden="true" />
        <Link to={`/title/${c.id}`} tabIndex={-1} aria-hidden="true" viewTransition>
          <Cut key={picture} of={c} picture={picture} />
        </Link>
      </div>
      <div className="trio-words">
        <Words of={p} />
      </div>
    </article>
  );
}

/** A section without titles is its shape, and nothing else. */
export function NoFeature({ kind, name }: { kind: Kind; name: string }) {
  return (
    <article data-kind={kind} className="trio-one">
      <div className="trio-picture">
        <span className="trio-back" aria-hidden="true" />
        <span className="cut" data-kind={kind} aria-hidden="true" />
      </div>
      <div className="trio-words">
        <h2 className="title-feature" data-kind={kind}>
          {name}
        </h2>
        <p className="m-0 mt-1 text-soft">Nothing here yet</p>
      </div>
    </article>
  );
}

const FRAME: Record<Kind, string> = {
  movie: 'aspect-square w-full',
  tv: 'min-h-72 flex-1',
  anime: 'aspect-[1.15] w-full',
};
const WORDS: Record<Kind, string> = {
  movie: 'pt-4 text-center *:justify-center',
  tv: 'block-tv p-4.5',
  anime: 'pt-3',
};

/** On the page of a section: as big as six posters. */
export function SectionFeature({ of: p }: { of: TopPick }) {
  const { card: c } = p;
  const picture = useBigPicture(p);
  return (
    <div data-testid={`feature-${c.kind}`} className="flex h-full flex-col">
      <Link
        to={`/title/${c.id}`}
        tabIndex={-1}
        aria-hidden="true"
        className={c.kind === 'tv' ? 'flex flex-1' : ''}
        viewTransition
      >
        <Cut key={picture} of={c} picture={picture} className={FRAME[c.kind]} />
      </Link>
      <div className={WORDS[c.kind]}>
        <Words of={p} />
      </div>
    </div>
  );
}
