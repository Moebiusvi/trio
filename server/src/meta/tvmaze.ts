/** TVmaze: series, also many from Japan, Korea and China. No key. Data: CC BY-SA. */
import { Http } from './http.js';
import {
  type Details,
  type EpisodeMeta,
  type FetchLike,
  type Hit,
  plain,
  type Source,
  yearOf,
} from './types.js';

const API = 'https://api.tvmaze.com';

interface Pic {
  medium?: string;
  original?: string;
}

interface Channel {
  name: string;
  country?: { code: string } | null;
}

interface Show {
  id: number;
  url: string;
  name: string;
  type: string;
  language: string | null;
  genres: string[];
  status: string;
  averageRuntime: number | null;
  premiered: string | null;
  ended: string | null;
  rating?: { average: number | null };
  network: Channel | null;
  webChannel: Channel | null;
  image: Pic | null;
  summary: string | null;
  _embedded?: {
    episodes?: {
      season: number;
      number: number | null;
      name: string;
      airdate: string;
      runtime: number | null;
      image: Pic | null;
      summary: string | null;
    }[];
    cast?: { person: { name: string; image: Pic | null }; character: { name: string } }[];
    akas?: { name: string }[];
    images?: { type: string | null; main: boolean; resolutions: { original?: { url: string } } }[];
  };
}

const COUNTRY: Record<string, string> = { Japanese: 'JP', Korean: 'KR', Chinese: 'CN', Thai: 'TH' };

const toHit = (s: Show): Hit => {
  const country = (s.network ?? s.webChannel)?.country?.code ?? COUNTRY[s.language ?? ''];
  return {
    source: 'tvmaze',
    id: String(s.id),
    title: s.name,
    original: null,
    alts: s._embedded?.akas?.map((a) => a.name) ?? [],
    year: yearOf(s.premiered),
    poster: s.image?.original ?? null,
    overview: plain(s.summary),
    series: true,
    anime: s.type === 'Animation' && s.language === 'Japanese',
    countries: country ? [country] : [],
  };
};

export class TvMaze implements Source {
  readonly name = 'tvmaze';
  private readonly http: Http;

  constructor(fetchImpl?: FetchLike) {
    // 20 requests per 10 seconds.
    this.http = new Http('TVmaze', 550, fetchImpl);
  }

  async search(query: string, series: boolean): Promise<Hit[]> {
    if (!series) return [];
    const found = await this.http.json<{ show: Show }[]>(
      `${API}/search/shows?q=${encodeURIComponent(query)}`,
    );
    return (found ?? []).map((f) => toHit(f.show));
  }

  async otherNames(id: string): Promise<string[]> {
    const akas = await this.http.json<{ name: string }[]>(`${API}/shows/${id}/akas`);
    return (akas ?? []).map((a) => a.name);
  }

  async details(id: string): Promise<Details | null> {
    const parts = ['episodes', 'cast', 'akas', 'images'].map((e) => `embed[]=${e}`).join('&');
    const s = await this.http.json<Show>(`${API}/shows/${encodeURIComponent(id)}?${parts}`);
    if (!s) return null;
    const backdrops = (s._embedded?.images ?? []).filter((i) => i.type === 'background');
    const backdrop = backdrops.find((i) => i.main) ?? backdrops[0];
    return {
      ...toHit(s),
      url: s.url,
      endYear: yearOf(s.ended),
      status: s.status,
      tagline: null,
      rating: s.rating?.average ?? null,
      runtime: s.averageRuntime,
      genres: s.genres.filter((g) => g !== 'Anime'),
      network: (s.network ?? s.webChannel)?.name ?? null,
      people: (s._embedded?.cast ?? []).slice(0, 18).map((c) => ({
        name: c.person.name,
        role: c.character.name || null,
        img: c.person.image?.medium ?? null,
      })),
      backdrop: backdrop?.resolutions.original?.url ?? null,
      episodes: (s._embedded?.episodes ?? [])
        .filter((e) => e.number !== null)
        .map(
          (e): EpisodeMeta => ({
            season: e.season,
            episode: e.number ?? 0,
            name: /^Episode \d+$/.test(e.name) ? null : e.name,
            overview: plain(e.summary),
            air: e.airdate || null,
            runtime: e.runtime,
            still: e.image?.original ?? null,
          }),
        ),
    };
  }
}
