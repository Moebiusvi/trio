/** The Movie Database: films and series. Needs the user's own free key. */
import { Http } from './http.js';
import {
  type Details,
  type EpisodeMeta,
  type FetchLike,
  type Hit,
  type Person,
  type Source,
  yearOf,
} from './types.js';

const API = 'https://api.themoviedb.org/3';
const IMG = 'https://image.tmdb.org/t/p';
/** TMDB answers at most 20 extra parts in one request. */
const MOST_PARTS = 14;

interface Item {
  id: number;
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  original_language?: string;
  release_date?: string;
  first_air_date?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  overview?: string;
  genre_ids?: number[];
  origin_country?: string[];
}

interface Credit {
  name: string;
  character?: string;
  job?: string;
  roles?: { character?: string }[];
  profile_path?: string | null;
}

interface SeasonJson {
  episodes?: {
    season_number: number;
    episode_number: number;
    name?: string;
    overview?: string;
    air_date?: string | null;
    runtime?: number | null;
    still_path?: string | null;
  }[];
}

interface Full extends Item {
  adult?: boolean;
  genres?: { id: number; name: string }[];
  production_countries?: { iso_3166_1: string }[];
  last_air_date?: string;
  status?: string;
  tagline?: string;
  vote_average?: number;
  vote_count?: number;
  runtime?: number;
  episode_run_time?: number[];
  networks?: { name: string }[];
  production_companies?: { name: string }[];
  created_by?: Credit[];
  seasons?: { season_number: number }[];
  credits?: { cast?: Credit[]; crew?: Credit[] };
  aggregate_credits?: { cast?: Credit[] };
  alternative_titles?: { titles?: { title: string }[]; results?: { title: string }[] };
  translations?: { translations?: { data?: { title?: string; name?: string } }[] };
  [season: `season/${number}`]: SeasonJson | undefined;
}

const ANIMATION = 16;
const img = (size: string, path: string | null | undefined) =>
  path ? `${IMG}/${size}${path}` : null;

const toHit = (x: Item & { genres?: { id: number }[] }, series: boolean): Hit => {
  const title = x.title ?? x.name ?? '';
  const drawn = (x.genre_ids ?? x.genres?.map((g) => g.id) ?? []).includes(ANIMATION);
  return {
    source: 'tmdb',
    id: String(x.id),
    title,
    original: x.original_title ?? x.original_name ?? null,
    alts: [],
    year: yearOf(x.release_date ?? x.first_air_date),
    poster: img('w780', x.poster_path),
    overview: x.overview || null,
    series,
    anime: drawn && x.original_language === 'ja',
    countries: x.origin_country ?? [],
  };
};

const otherTitles = (x: Pick<Full, 'alternative_titles'>) =>
  (x.alternative_titles?.titles ?? x.alternative_titles?.results ?? []).map((t) => t.title);

export class Tmdb implements Source {
  readonly name = 'tmdb';
  private readonly http: Http;

  constructor(
    /** Asked for with every request, so a new key in Settings works at once. */
    private readonly key: () => string,
    fetchImpl?: FetchLike,
  ) {
    this.http = new Http('TMDB', 30, fetchImpl);
  }

  get ready(): boolean {
    return this.key() !== '';
  }

  private get<T>(path: string, query: Record<string, string> = {}): Promise<T | null> {
    const key = this.key();
    const token = key.length > 40;
    const q = new URLSearchParams({
      language: 'en-US',
      ...query,
      ...(token ? {} : { api_key: key }),
    });
    return this.http.json<T>(
      `${API}${path}?${q}`,
      token ? { headers: { Authorization: `Bearer ${key}` } } : {},
    );
  }

  /** Throws a SourceError when the key is no good. */
  async test(): Promise<void> {
    await this.get('/configuration');
  }

  async search(query: string, series: boolean, year: number | null): Promise<Hit[]> {
    const find = async (extra: Record<string, string>) =>
      (
        await this.get<{ results: Item[] }>(`/search/${series ? 'tv' : 'movie'}`, {
          query,
          ...extra,
        })
      )?.results ?? [];
    // A year that is one off finds nothing, so without it is the second try.
    const yearKey = series ? 'first_air_date_year' : 'year';
    const dated = year ? await find({ [yearKey]: String(year) }) : [];
    const list = dated.length ? dated : await find({});
    return list.slice(0, 10).map((x) => toHit(x, series));
  }

  async otherNames(id: string, series: boolean): Promise<string[]> {
    const x = await this.get<Full>(`/${series ? 'tv' : 'movie'}/${id}`, {
      append_to_response: 'alternative_titles,translations',
    });
    // The title in every language, empty where it is the same.
    const translated = (x?.translations?.translations ?? []).flatMap(
      (t) => t.data?.title || t.data?.name || [],
    );
    return x ? [...otherTitles(x), ...translated] : [];
  }

  async details(id: string, series: boolean, seasons: number[]): Promise<Details | null> {
    const base = `/${series ? 'tv' : 'movie'}/${id}`;
    const credits = series ? 'aggregate_credits' : 'credits';
    // The first seasons too: files that number straight on can only be placed with those.
    const upTo = Math.max(1, ...seasons);
    const wanted = series
      ? [...new Set([0, ...Array.from({ length: upTo }, (_, i) => i + 1)])]
      : [];
    const parts = (list: number[]) => list.map((n) => `season/${n}`);
    const x = await this.get<Full>(base, {
      append_to_response: [
        credits,
        'alternative_titles',
        ...parts(wanted.slice(0, MOST_PARTS)),
      ].join(),
    });
    if (!x) return null;
    // What was asked for may not be all there is ("Title - 41" of a show with three seasons).
    const all = (x.seasons ?? []).map((s) => s.season_number);
    const more = all.filter((n) => !wanted.slice(0, MOST_PARTS).includes(n));
    const seasonData: (SeasonJson | undefined)[] = wanted.map((n) => x[`season/${n}`]);
    for (let i = 0; i < more.length; i += MOST_PARTS) {
      const chunk = more.slice(i, i + MOST_PARTS);
      const extra = await this.get<Full>(base, { append_to_response: parts(chunk).join() });
      seasonData.push(...chunk.map((n) => extra?.[`season/${n}`]));
    }
    const episodes = seasonData.flatMap((s) =>
      (s?.episodes ?? []).map(
        (e): EpisodeMeta => ({
          season: e.season_number,
          episode: e.episode_number,
          // "Episode 5" says nothing the number doesn't.
          name: /^Episode \d+$/.test(e.name ?? '') ? null : e.name || null,
          overview: e.overview || null,
          air: e.air_date || null,
          runtime: e.runtime ?? null,
          still: img('w780', e.still_path),
        }),
      ),
    );
    const cast = (x.aggregate_credits?.cast ?? x.credits?.cast ?? []).slice(0, 18).map(
      (c): Person => ({
        name: c.name,
        role: c.character || c.roles?.[0]?.character || null,
        img: img('w342', c.profile_path),
      }),
    );
    const makers = [
      ...(x.created_by ?? []).map((c) => ({ ...c, job: 'Creator' })),
      ...(x.credits?.crew ?? []).filter((c) => c.job === 'Director'),
    ].slice(0, 4);
    return {
      ...toHit(x, series),
      adult: x.adult === true,
      countries: x.origin_country?.length
        ? x.origin_country
        : (x.production_countries ?? []).map((c) => c.iso_3166_1),
      alts: otherTitles(x),
      url: `https://www.themoviedb.org${base}`,
      endYear: series ? yearOf(x.last_air_date) : null,
      status: x.status ?? null,
      tagline: x.tagline || null,
      rating: x.vote_count ? Math.round((x.vote_average ?? 0) * 10) / 10 : null,
      runtime: x.runtime || x.episode_run_time?.[0] || null,
      genres: (x.genres ?? []).flatMap((g) => g.name.split(' & ')),
      network: x.networks?.[0]?.name ?? x.production_companies?.[0]?.name ?? null,
      people: [
        ...makers.map(
          (c): Person => ({ name: c.name, role: c.job ?? null, img: null, crew: true }),
        ),
        ...cast,
      ],
      backdrop: img('w1280', x.backdrop_path)?.replace('/w1280/', '/original/') ?? null,
      episodes,
    };
  }
}
