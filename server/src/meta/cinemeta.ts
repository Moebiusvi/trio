/**
 * Cinemeta, the public film and series list of Stremio, numbered like IMDb. No key. It finds things
 * by any name they have, but doesn't say which name that was; Wikidata knows those.
 */
import { Http } from './http.js';
import {
  type Details,
  type EpisodeMeta,
  type FetchLike,
  type Hit,
  type Person,
  plain,
  type Source,
  yearOf,
} from './types.js';
import type { Wikidata } from './wikidata.js';

const API = 'https://v3-cinemeta.strem.io';

interface Meta {
  id: string;
  name: string;
  /** "2024", "1997–1998" or "2025–" */
  releaseInfo?: string;
  year?: string;
  poster?: string;
  background?: string;
  description?: string;
  country?: string;
  genres?: string[];
  genre?: string[];
  imdbRating?: string;
  runtime?: string;
  status?: string;
  cast?: string[] | null;
  director?: string[] | null;
  credits_cast?: { name: string; character?: string | null }[];
  videos?: {
    season: number;
    episode?: number;
    number?: number;
    name?: string;
    title?: string;
    overview?: string;
    description?: string;
    released?: string;
    thumbnail?: string;
  }[];
}

/** "Japan" → JP: the names of all countries, the other way round. */
const COUNTRIES = new Map<string, string>([
  ['usa', 'US'],
  ['uk', 'GB'],
  ['hong kong', 'HK'],
  ['taiwan', 'TW'],
  ['turkey', 'TR'],
  ['czech republic', 'CZ'],
]);
const names = new Intl.DisplayNames('en', { type: 'region', fallback: 'none' });
const A = 65;
for (let i = 0; i < 26 * 26; i++) {
  const code = String.fromCharCode(A + Math.floor(i / 26), A + (i % 26));
  const name = names.of(code)?.toLowerCase();
  if (name && !COUNTRIES.has(name)) COUNTRIES.set(name, code);
}
const codes = (list: string | undefined) =>
  (list ?? '').split(',').flatMap((c) => COUNTRIES.get(c.trim().toLowerCase()) ?? []);

const ENGLISH = new Set(['US', 'GB', 'CA', 'AU', 'NZ', 'IE']);

const large = (url: string | undefined) => url?.replace('/poster/small/', '/poster/medium/');

const toHit = (m: Meta, series: boolean): Hit => {
  const countries = codes(m.country);
  const genres = m.genres ?? m.genre ?? [];
  return {
    source: 'cinemeta',
    id: m.id,
    title: m.name,
    original: null,
    alts: [],
    year: yearOf(m.releaseInfo ?? m.year),
    poster: large(m.poster) ?? null,
    overview: plain(m.description),
    series,
    anime: genres.includes('Animation') && countries.includes('JP'),
    countries,
  };
};

const people = (m: Meta): Person[] => [
  ...(m.director ?? []).slice(0, 2).map(
    (name): Person => ({
      name,
      role: 'Director',
      img: null,
      crew: true,
    }),
  ),
  ...(m.credits_cast?.length
    ? m.credits_cast.slice(0, 18).map((c) => ({ name: c.name, role: c.character || null }))
    : (m.cast ?? []).map((name) => ({ name, role: null }))
  ).map((p): Person => ({ name: plain(p.name) ?? p.name, role: plain(p.role), img: null })),
];

export class Cinemeta implements Source {
  readonly name = 'cinemeta';
  private readonly http: Http;

  constructor(
    private readonly wikidata: Wikidata,
    fetchImpl?: FetchLike,
  ) {
    this.http = new Http('Cinemeta', 300, fetchImpl);
  }

  async search(query: string, series: boolean): Promise<Hit[]> {
    // A slash would end the address early, also when it is written as %2F.
    const q = encodeURIComponent(query.replace(/[/\\]/g, ' '));
    const type = series ? 'series' : 'movie';
    const found = await this.http.json<{ metas?: Meta[] }>(
      `${API}/catalog/${type}/top/search=${q}.json`,
    );
    return (
      (found?.metas ?? [])
        // Without a year it is an empty entry, or not made yet.
        .filter((m) => yearOf(m.releaseInfo ?? m.year))
        .map((m, i) => ({ ...toHit(m, series), ...(i < 2 ? { foundFirst: true as const } : {}) }))
    );
  }

  async otherNames(id: string): Promise<string[]> {
    return (await this.wikidata.namesOf(id)).names;
  }

  async details(id: string, series: boolean): Promise<Details | null> {
    if (!/^tt\d+$/.test(id)) return null;
    const type = series ? 'series' : 'movie';
    const m = (await this.http.json<{ meta?: Meta }>(`${API}/meta/${type}/${id}.json`))?.meta;
    if (!m?.name) return null;
    const hit = toHit(m, series);
    // Films from here are called the same everywhere.
    const english = hit.countries.length > 0 && hit.countries.every((c) => ENGLISH.has(c));
    const known = english
      ? { original: null, names: [], adult: false }
      : await this.wikidata.namesOf(id, true);
    const end = /[–-](\d{4})/.exec(m.releaseInfo ?? '')?.[1];
    return {
      ...hit,
      original: known.original,
      alts: known.names,
      adult: known.adult,
      url: `https://www.imdb.com/title/${id}/`,
      endYear: series && end ? Number(end) : null,
      status: m.status ?? null,
      tagline: null,
      rating: Number(m.imdbRating) || null,
      runtime: Number.parseInt(m.runtime ?? '', 10) || null,
      genres: m.genres ?? m.genre ?? [],
      network: null,
      people: people(m),
      backdrop: m.background ?? null,
      episodes: (series ? (m.videos ?? []) : []).flatMap((v): EpisodeMeta[] => {
        const episode = v.episode ?? v.number;
        if (!episode) return [];
        const name = v.name ?? v.title ?? '';
        return [
          {
            season: v.season,
            episode,
            name: !name || /^(?:Episode \d+|\d+(?:st|nd|rd|th) Episode)$/i.test(name) ? null : name,
            overview: plain(v.overview ?? v.description),
            air: v.released?.slice(0, 10) ?? null,
            runtime: null,
            still: v.thumbnail ?? null,
          },
        ];
      }),
    };
  }
}
