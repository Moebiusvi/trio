/** Filtering, sorting and searching the titles. All of them are in the browser already. */
import type { Card, Home, Kind, UpNext } from '../api/types';

export const SORTS = {
  added: 'Newest here',
  title: 'Title',
  year: 'Release year',
  rating: 'Rating',
  length: 'Shortest',
} as const;
export type Sort = keyof typeof SORTS;

export const SHOWS = {
  unwatched: 'Not watched',
  started: 'Started',
  watched: 'Watched',
  watchlist: 'On my list',
} as const;
export type Show = keyof typeof SHOWS;

export interface Filters {
  show: Show | '';
  genre: string;
  country: string;
  /** Like "1990". */
  decade: string;
  uhd: boolean;
  sort: Sort;
}

const has = <T extends object>(o: T, k: string | null): k is Extract<keyof T, string> =>
  k !== null && Object.hasOwn(o, k);

export function readFilters(q: URLSearchParams): Filters {
  const show = q.get('show');
  const sort = q.get('sort');
  return {
    show: has(SHOWS, show) ? show : '',
    genre: q.get('genre') ?? '',
    country: q.get('country') ?? '',
    decade: q.get('decade') ?? '',
    uhd: q.has('4k'),
    sort: has(SORTS, sort) ? sort : 'added',
  };
}

export function writeFilters(f: Filters): URLSearchParams {
  const q = new URLSearchParams();
  for (const key of ['show', 'genre', 'country', 'decade'] as const) if (f[key]) q.set(key, f[key]);
  if (f.uhd) q.set('4k', '');
  if (f.sort !== 'added') q.set('sort', f.sort);
  return q;
}

const words = (s: string) =>
  ` ${s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()} `;
/** The shows something can be a special of, those that are in its name first. */
export function showsFor(cards: Card[], names: string[], self: number) {
  const text = names.map(words).join('|');
  const closeness = (c: Card) =>
    Math.max(
      0,
      ...[c.title, c.original ?? '', ...c.alts].map((n) => {
        const w = words(n);
        // Japanese has no spaces between words.
        const own = /[\u3040-\u9fff]{3}/.test(w) ? w.trim() : w;
        return w.trim().length > 2 && text.includes(own) ? w.length : 0;
      }),
    );
  const shows = cards
    .filter((c) => c.series && c.id !== self)
    .map((card) => ({ card, fit: closeness(card) }))
    // With more episodes it is the show itself, not another special of it.
    .sort(
      (a, b) =>
        b.fit - a.fit ||
        (a.fit ? b.card.episodes - a.card.episodes : a.card.title.localeCompare(b.card.title)),
    );
  return { shows: shows.map((s) => s.card), likely: shows[0]?.fit ? shows[0].card.id : null };
}

export const isWatched = (c: Card) => c.watched >= c.episodes;
export const isStarted = (c: Card) => !isWatched(c) && (c.watched > 0 || c.progress !== null);

const shows: Record<Show, (c: Card) => boolean> = {
  unwatched: (c) => c.watched === 0 && c.progress === null,
  started: isStarted,
  watched: isWatched,
  watchlist: (c) => c.watchlist,
};

const decadeOf = (c: Card) => (c.year ? String(Math.floor(c.year / 10) * 10) : '');

/** "The Thin Man" is under T of Thin. */
const sortName = (c: Card) => c.title.replace(/^(?:the|an?)\s+/i, '');
/** Where it is in the alphabet: a letter, # for numbers and signs, or 文 for other writing. */
export function letterOf(c: Card): string {
  const first = fold(sortName(c))[0]?.toUpperCase() ?? '#';
  return /[A-Z]/.test(first) ? first : /\p{L}/u.test(first) ? '文' : '#';
}
const byName = (a: Card, b: Card) =>
  sortName(a).localeCompare(sortName(b), 'en', { numeric: true, sensitivity: 'base' });

const orders: Record<Sort, (a: Card, b: Card) => number> = {
  added: (a, b) => b.added - a.added,
  title: byName,
  year: (a, b) => (b.year ?? 0) - (a.year ?? 0),
  rating: (a, b) => (b.rating ?? 0) - (a.rating ?? 0),
  length: (a, b) => (a.runtime ?? 1e6) - (b.runtime ?? 1e6),
};

const passes = (c: Card, f: Filters) =>
  (!f.show || shows[f.show](c)) &&
  (!f.genre || c.genres.includes(f.genre)) &&
  (!f.country || c.countries.includes(f.country)) &&
  (!f.decade || decadeOf(c) === f.decade) &&
  (!f.uhd || c.width >= 3200);

export function browse(cards: Card[], kind: Kind, f: Filters): Card[] {
  return cards
    .filter((c) => c.kind === kind && passes(c, f))
    .sort((a, b) => orders[f.sort](a, b) || byName(a, b));
}

export interface Option {
  value: string;
  n: number;
}

/** The choices of a filter, each with how many titles it would show along with the other filters. */
export function options(
  cards: Card[],
  kind: Kind,
  f: Filters,
  key: 'genre' | 'country' | 'decade',
): Option[] {
  const n = new Map<string, number>();
  const rest = { ...f, [key]: '' };
  for (const c of cards) {
    if (c.kind !== kind || !passes(c, rest)) continue;
    const values =
      key === 'genre' ? c.genres : key === 'country' ? c.countries : [decadeOf(c)].filter(Boolean);
    for (const v of values) n.set(v, (n.get(v) ?? 0) + 1);
  }
  if (f[key] && !n.has(f[key])) n.set(f[key], 0);
  const list = [...n].map(([value, count]) => ({ value, n: count }));
  if (key === 'decade') return list.sort((a, b) => Number(b.value) - Number(a.value));
  return key === 'country'
    ? list.sort((a, b) => b.n - a.n)
    : list.sort((a, b) => a.value.localeCompare(b.value));
}

/** Without accents, capitals and punctuation; Japanese vowels written long or short are the same. */
export const fold = (s: string): string =>
  s
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

export interface Found {
  card: Card;
  /** Found by this person, not by its name. */
  person: string | null;
}

export function search(cards: Card[], query: string): Found[] {
  const q = fold(query);
  if (!q) return [];
  const tight = q.replaceAll(' ', '');
  const words = q.split(' ');
  const rank = (name: string): number => {
    const n = fold(name);
    if (n === q) return 5;
    if (n.startsWith(q)) return 4;
    if (` ${n}`.includes(` ${q}`)) return 3;
    if (tight.length > 2 && n.replaceAll(' ', '').includes(tight)) return 2;
    return words.length > 1 && words.every((w) => n.includes(w)) ? 1 : 0;
  };
  return cards
    .flatMap((card): (Found & { score: number })[] => {
      const names = [card.title, card.original ?? '', ...card.alts];
      const score = Math.max(...names.map((n, i) => rank(n) - (i > 1 ? 0.5 : 0)));
      if (score > 0) return [{ card, person: null, score }];
      const person = q.length > 2 ? card.people.find((p) => rank(p) >= 3) : undefined;
      return person ? [{ card, person, score: 0 }] : [];
    })
    .sort((a, b) => b.score - a.score || byName(a.card, b.card));
}

export interface TopPick {
  card: Card;
  up?: UpNext;
}

/** What you most likely want of a section: to go on, or else the newest thing not watched yet. */
export function pick(cards: Card[], { resume, next }: Home, kind: Kind): TopPick | null {
  const up = [...resume, ...next].find((u) => u.title.kind === kind);
  if (up) return { card: up.title, up };
  const mine = cards.filter((c) => c.kind === kind).sort((a, b) => b.added - a.added);
  const fresh = mine.filter((c) => !isWatched(c));
  const card = fresh.find((c) => c.poster && c.backdrop) ?? fresh[0] ?? mine[0];
  return card ? { card } : null;
}

/** Like this one: shares genres, and country or kind. */
export function similar(
  cards: Card[],
  to: Pick<Card, 'id' | 'kind' | 'genres' | 'countries' | 'year'>,
): Card[] {
  return cards
    .flatMap((c) => {
      if (c.id === to.id) return [];
      const genres = c.genres.filter((g) => to.genres.includes(g)).length;
      if (!genres) return [];
      const score =
        genres * 2 +
        (c.kind === to.kind ? 2 : 0) +
        (c.countries.some((x) => to.countries.includes(x)) ? 2 : 0) +
        (c.year && to.year && Math.abs(c.year - to.year) < 6 ? 1 : 0);
      return score >= 5 ? [{ c, score }] : [];
    })
    .sort((a, b) => b.score - a.score || b.c.added - a.c.added)
    .slice(0, 14)
    .map((x) => x.c);
}
