/** AniList: anime. No key. It has an entry per season and no episode list. */
import { Http } from './http.js';
import {
  type Details,
  type FetchLike,
  type Hit,
  plain,
  type Source,
  SourceError,
} from './types.js';

const FIELDS = `id siteUrl format status countryOfOrigin averageScore duration genres synonyms
  title { romaji english native } startDate { year } endDate { year }
  description(asHtml: false) coverImage { extraLarge } bannerImage
  studios(isMain: true) { nodes { name } }`;

interface Media {
  id: number;
  siteUrl: string;
  format: string | null;
  status: string | null;
  averageScore: number | null;
  duration: number | null;
  genres: string[];
  synonyms: string[];
  title: { romaji: string | null; english: string | null; native: string | null };
  startDate: { year: number | null };
  endDate: { year: number | null };
  description: string | null;
  coverImage: { extraLarge: string | null };
  bannerImage: string | null;
  studios: { nodes: { name: string }[] };
  characters?: {
    edges: {
      node: { name: { full: string } };
      voiceActors: { name: { full: string }; image: { large: string | null } }[];
    }[];
  };
}

const STATUS: Record<string, string> = {
  FINISHED: 'Ended',
  RELEASING: 'Running',
  NOT_YET_RELEASED: 'Not yet released',
  CANCELLED: 'Cancelled',
};

const toHit = (m: Media): Hit => {
  const { romaji, english, native } = m.title;
  const title = english ?? romaji ?? native ?? '';
  return {
    source: 'anilist',
    id: String(m.id),
    title,
    original: native,
    alts: [romaji, ...m.synonyms].filter((t): t is string => !!t && t !== title),
    year: m.startDate.year,
    poster: m.coverImage.extraLarge,
    overview: plain(m.description?.replace(/\n?\(Source:[^)]*\)|<i>Note[\s\S]*$/gi, '')),
    series: m.format !== 'MOVIE',
    anime: true,
    countries: ['JP'],
  };
};

export class AniList implements Source {
  readonly name = 'anilist';
  private readonly http: Http;

  constructor(fetchImpl?: FetchLike) {
    // 30 requests a minute.
    this.http = new Http('AniList', 2100, fetchImpl);
  }

  private async ask<T>(query: string, variables: Record<string, unknown>): Promise<T | null> {
    const res = await this.http.json<{ data: T | null; errors?: { message: string }[] }>(
      'https://graphql.anilist.co',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, variables }),
      },
    );
    if (res?.errors?.length && !res.data) {
      throw new SourceError('AniList', res.errors[0]?.message ?? 'AniList failed');
    }
    return res?.data ?? null;
  }

  async search(query: string, series: boolean): Promise<Hit[]> {
    const formats = series ? '[TV, TV_SHORT, ONA, OVA, SPECIAL]' : '[MOVIE, SPECIAL, OVA]';
    const data = await this.ask<{ Page: { media: Media[] } }>(
      `query ($q: String) { Page(perPage: 8) { media(search: $q, type: ANIME, isAdult: false,
        countryOfOrigin: "JP", format_in: ${formats}, sort: SEARCH_MATCH) { ${FIELDS} } } }`,
      { q: query },
    );
    return (data?.Page.media ?? []).map(toHit);
  }

  async details(id: string): Promise<Details | null> {
    const data = await this.ask<{ Media: Media | null }>(
      `query ($id: Int) { Media(id: $id, type: ANIME) { ${FIELDS}
        characters(sort: [ROLE, RELEVANCE], perPage: 14) { edges { node { name { full } }
          voiceActors(language: JAPANESE, sort: [RELEVANCE]) { name { full } image { large } } } } } }`,
      { id: Number(id) },
    );
    const m = data?.Media;
    if (!m) return null;
    return {
      ...toHit(m),
      url: m.siteUrl,
      endYear: m.endDate.year,
      status: STATUS[m.status ?? ''] ?? null,
      tagline: null,
      rating: m.averageScore ? m.averageScore / 10 : null,
      runtime: m.duration,
      genres: m.genres,
      network: m.studios.nodes[0]?.name ?? null,
      people: (m.characters?.edges ?? []).flatMap((e) => {
        const actor = e.voiceActors[0];
        return actor
          ? [{ name: actor.name.full, role: e.node.name.full, img: actor.image.large }]
          : [];
      }),
      backdrop: m.bannerImage,
      episodes: [],
    };
  }
}
