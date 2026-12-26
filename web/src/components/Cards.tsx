import { CaretLeft, CaretRight, X } from '@phosphor-icons/react';
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from 'react';
import { Link } from 'react-router';
import { img } from '../api/client';
import type { Card, UpNext } from '../api/types';
import { langOf, length, quality, timeLeft, years } from '../lib/format';
import { useMark } from '../lib/hooks';
import { isWatched } from '../lib/library';
import { usePrefs } from '../lib/store';
import { Gauge } from './Shapes';

/** A poster, whole. Without one: its title on the shape of its section. */
export function Poster({
  of: t,
  eager = false,
  className = '',
}: {
  of: Pick<Card, 'title' | 'poster' | 'color'> & Partial<Pick<Card, 'kind'>>;
  eager?: boolean;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <span
      className={`poster ${className}`}
      style={t.color ? ({ '--own': t.color } as CSSProperties) : {}}
    >
      {t.poster && !failed ? (
        <img
          src={img(t.poster, 480)}
          alt=""
          width={480}
          height={720}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="made" data-kind={t.kind} aria-hidden="true">
          <b>{t.title}</b>
        </span>
      )}
    </span>
  );
}

/** Where you are in a title, in words and as a part of it. Null when you haven't begun. */
export function placeIn(c: Card): { part: number; text: string } | null {
  if (isWatched(c)) return { part: 1, text: 'Watched' };
  if (c.series) {
    if (!c.watched && c.progress === null) return null;
    return {
      part: (c.watched + (c.progress ?? 0)) / c.episodes,
      text: c.watched ? `${c.watched} of ${c.episodes} watched` : 'Started',
    };
  }
  if (c.progress === null) return null;
  const left = c.runtime && length(c.runtime * (1 - c.progress));
  return { part: c.progress, text: left ? `${left} left` : 'Started' };
}

/** A title in a grid or on a shelf. Nothing is ever put on the poster itself. */
export function PosterCard({
  card: c,
  eager = false,
  original = false,
}: {
  card: Card;
  eager?: boolean;
  /** Also say what it is called in its own language. */
  original?: boolean;
}) {
  const place = placeIn(c);
  const facts = [
    years(c),
    c.series ? `${c.episodes} ep.` : c.runtime && length(c.runtime),
    c.width >= 3200 ? quality(c.width) : null,
  ].filter(Boolean);
  return (
    <Link
      to={`/title/${c.id}`}
      data-testid="card"
      data-kind={c.kind}
      className="card"
      viewTransition
    >
      <Poster of={c} eager={eager} />
      <span className="card-words">
        <span className="card-title">{c.title}</span>
        {original && c.original && c.original.toLowerCase() !== c.title.toLowerCase() && (
          <span className="card-other block truncate" lang={langOf(c.original)}>
            {c.original}
          </span>
        )}
        <span className="card-facts facts">{facts.join(', ')}</span>
        {place && (
          <span className="card-facts facts" data-place>
            <Gauge kind={c.kind} part={place.part} size={16} />
            {place.text}
          </span>
        )}
      </span>
    </Link>
  );
}

/** "S1 E4, Wish", or without its name when that is kept back. */
export function useEpisodeName(): (item: UpNext) => string {
  const hidden = usePrefs((p) => p.spoilers) === 'names';
  return (item) =>
    [item.label ?? (hidden && item.title.series ? 'Special' : null), hidden ? null : item.name]
      .filter(Boolean)
      .join(', ');
}

export const leftOf = (item: UpNext): string | null =>
  timeLeft(item.position, item.duration) ?? (item.duration ? length(item.duration / 60) : null);

export function RemoveButton({ item, className = '' }: { item: UpNext; className?: string }) {
  const mark = useMark();
  return (
    <button
      type="button"
      className={`btn-icon ${className}`}
      aria-label={`Remove ${item.title.title} from Continue watching`}
      title="Remove from Continue watching"
      onClick={() =>
        void mark(
          [{ ...item, id: item.file, watched: false }],
          false,
          'Removed from Continue watching',
        )
      }
    >
      <X size={18} aria-hidden />
    </button>
  );
}

/** One row that scrolls sideways. */
export function Shelf({
  title,
  width,
  children,
}: {
  title: string;
  /** Of one card, as CSS. */
  width: string;
  children: ReactNode;
}) {
  const list = useRef<HTMLUListElement>(null);
  const [ends, setEnds] = useState({ start: true, end: true });
  const look = () => {
    const el = list.current;
    if (!el) return;
    const start = el.scrollLeft < 8;
    const end = el.scrollLeft + el.clientWidth > el.scrollWidth - 8;
    setEnds((e) => (e.start === start && e.end === end ? e : { start, end }));
  };
  const onSize = useEffectEvent(look);
  useEffect(() => {
    const el = list.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(() => onSize());
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const go = (way: 1 | -1) =>
    list.current?.scrollBy({ left: way * list.current.clientWidth * 0.8, behavior: 'smooth' });
  return (
    <section aria-label={title} className="mt-10">
      <div className="flex min-h-11 items-center gap-3 px-(--edge)">
        <h2 className="title-row m-0">{title}</h2>
        <span className="flex-1" />
        {!(ends.start && ends.end) && (
          <span className="flex pointer-coarse:hidden">
            <button
              type="button"
              className="btn-icon"
              aria-label={`${title}: back`}
              disabled={ends.start}
              onClick={() => go(-1)}
            >
              <CaretLeft size={20} weight="bold" />
            </button>
            <button
              type="button"
              className="btn-icon"
              aria-label={`${title}: further`}
              disabled={ends.end}
              onClick={() => go(1)}
            >
              <CaretRight size={20} weight="bold" />
            </button>
          </span>
        )}
      </div>
      <ul ref={list} className="shelf" style={{ '--w': width } as CSSProperties} onScroll={look}>
        {children}
      </ul>
    </section>
  );
}

export const POSTER_WIDTH = 'clamp(108px, 28vw, 164px)';
