export type SourceName = 'tmdb' | 'anilist' | 'tvmaze' | 'cinemeta' | 'mydramalist' | 'myanimelist';

/** One result of a search. */
export interface Hit {
  source: SourceName;
  id: string;
  title: string;
  original: string | null;
  /** Every other name the source gave. */
  alts: string[];
  year: number | null;
  poster: string | null;
  overview: string | null;
  series: boolean;
  /** Drawn, from Japan. */
  anime: boolean;
  /** ISO codes. */
  countries: string[];
  /** The source put it on top, perhaps for a name that it doesn't tell us. */
  foundFirst?: true;
}

export interface Person {
  name: string;
  /** The character, or the job. */
  role: string | null;
  img: string | null;
  crew?: true;
}

export interface EpisodeMeta {
  season: number;
  episode: number;
  name: string | null;
  overview: string | null;
  air: string | null;
  runtime: number | null;
  still: string | null;
}

/** All there is to know about one title. */
export interface Details extends Hit {
  /** Not for every moment: erotic films and the like. */
  adult?: boolean;
  url: string;
  endYear: number | null;
  status: string | null;
  tagline: string | null;
  /** Out of 10. */
  rating: number | null;
  runtime: number | null;
  genres: string[];
  network: string | null;
  people: Person[];
  backdrop: string | null;
  episodes: EpisodeMeta[];
}

export interface Source {
  name: SourceName;
  search(query: string, series: boolean, year: number | null): Promise<Hit[]>;
  /** `seasons`: which seasons are in the library, so only those are asked for. */
  details(id: string, series: boolean, seasons: number[]): Promise<Details | null>;
  /** Names in other languages, for a result whose own name doesn't look like the file's. */
  otherNames?(id: string, series: boolean): Promise<string[]>;
}

/** A source that can't be used right now: not the title's fault, so it is tried again later. */
export class SourceError extends Error {
  constructor(
    readonly source: string,
    message: string,
    readonly key = false,
  ) {
    super(message);
    this.name = 'SourceError';
  }
}

export type FetchLike = typeof fetch;

export const yearOf = (date: string | null | undefined): number | null =>
  /^\d{4}/.test(date ?? '') ? Number(date?.slice(0, 4)) : null;

/** Plain text of a description with HTML in it. */
export const plain = (html: string | null | undefined): string | null =>
  html
    ?.replace(/<br\s*\/?>|<\/p>\s*<p>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;|&rsquo;|&lsquo;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim() || null;
