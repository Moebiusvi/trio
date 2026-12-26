/**
 * MyAnimeList: also the anime that no other source has, like recaps only sold on tape. Its service
 * for programs needs a key, so this reads its pages, and only when the user looks for something.
 */
import { Http } from './http.js';
import {
  type Details,
  type FetchLike,
  type Hit,
  type Person,
  plain,
  type Source,
  yearOf,
} from './types.js';

const SITE = 'https://myanimelist.net';

const text = (html: string | undefined): string =>
  (
    plain(html?.replace(/&#0*(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))) ?? ''
  ).replace(/\s+/g, ' ');

/** The large one, not the thumbnail: "/r/116x180/images/anime/6/4.jpg?s=1" → "/images/anime/6/4l.jpg" */
const picture = (url: string | undefined, size = ''): string | null => {
  const m =
    /^https:\/\/cdn\.myanimelist\.net\/(?:r\/\d+x\d+\/)?(images\/.+?)l?\.(\w+)(?:\?|$)/.exec(
      url ?? '',
    );
  return m && !/questionmark|\/na\b/.test(url ?? '')
    ? `https://cdn.myanimelist.net/${m[1]}${size}.${m[2]}`
    : null;
};

/** "Tsukino, Usagi" → "Usagi Tsukino" */
const nameOf = (s: string) => s.split(', ').reverse().join(' ');

/** What is behind "Episodes:" and the like. */
const field = (page: string, name: string) => {
  const found = new RegExp(`<span class="dark_text">${name}:</span>(.*?)</div>`, 's').exec(page);
  const s = text(found?.[1]);
  return /^(?:None found|Unknown|N\/A)/.test(s) ? '' : s;
};

/** The number in a link that the user pasted. */
export const linkedId = (s: string): string | null =>
  /^(?:https?:\/\/)?(?:www\.)?myanimelist\.net\/anime\/(\d+)/i.exec(s.trim())?.[1] ?? null;

export function readAnime(page: string, id: string, series: boolean): Details | null {
  const title = text(/<meta property="og:title" content="([^"]*)"/.exec(page)?.[1]);
  if (!title || !page.includes('class="dark_text"')) return null;
  const [from, to] = field(page, 'Aired').split(' to ');
  const year = (s: string | undefined) => yearOf(/\d{4}/.exec(s ?? '')?.[0]);
  const duration = field(page, 'Duration');
  const minutes =
    Number(/(\d+) hr/.exec(duration)?.[1] ?? 0) * 60 + Number(/(\d+) min/.exec(duration)?.[1] ?? 0);
  const genres = [...page.matchAll(/<span itemprop="genre"[^>]*>(.*?)<\/span>/g)].map((m) =>
    text(m[1]),
  );
  const cast = page.split('class="detail-characters-list')[1]?.split('<h2')[0] ?? '';
  const people = cast
    .split('<h3 class="h3_characters_voice_actors">')
    .slice(1)
    .flatMap((part): Person[] => {
      const actor = /href="[^"]*\/people\/[^"]*">([^<]+)<\/a>/.exec(part)?.[1];
      if (!actor) return [];
      const img = /data-src="([^"]*\/images\/voiceactors\/[^"]*)"/.exec(part)?.[1];
      const role = text(/^<a[^>]*>(.*?)<\/a>/s.exec(part)?.[1]);
      return [{ name: nameOf(text(actor)), role: nameOf(role) || null, img: picture(img) }];
    });
  const names = [field(page, 'English'), ...field(page, 'Synonyms').split(', ')];
  return {
    source: 'myanimelist',
    id,
    title,
    original: field(page, 'Japanese') || null,
    alts: names.filter((n) => n && n !== title),
    year: year(from),
    poster: picture(/<meta property="og:image" content="([^"]*)"/.exec(page)?.[1], 'l'),
    overview:
      plain(/<p itemprop="description">(.*?)<\/p>/s.exec(page)?.[1])
        ?.replace(/\s*(?:\((?:Source|Sources):[^)]*\)|\[Written by MAL Rewrite\])\s*$/i, '')
        .trim() || null,
    series,
    anime: true,
    countries: ['JP'],
    adult: genres.some((g) => /^(?:hentai|erotica)$/i.test(g)),
    url: `${SITE}/anime/${id}`,
    endYear: series ? year(to) : null,
    status: /^Finished/.test(field(page, 'Status')) ? 'Ended' : null,
    tagline: null,
    rating: Number(/itemprop="ratingValue"[^>]*>([\d.]+)</.exec(page)?.[1]) || null,
    runtime: minutes || null,
    genres,
    network: field(page, 'Studios').split(', ')[0] || null,
    people,
    backdrop: null,
    episodes: [],
  };
}

interface Found {
  categories?: {
    items?: {
      id: number;
      type: string;
      name: string;
      image_url?: string;
      payload?: { media_type?: string; start_year?: number };
    }[];
  }[];
}

export class MyAnimeList implements Source {
  readonly name = 'myanimelist';
  private readonly http: Http;

  constructor(fetchImpl?: FetchLike) {
    this.http = new Http('MyAnimeList', 1500, fetchImpl);
  }

  async search(query: string, series: boolean): Promise<Hit[]> {
    const id = linkedId(query);
    if (id) {
      const d = await this.details(id, series);
      return d ? [d] : [];
    }
    // It wants at least three letters.
    if (query.trim().length < 3) return [];
    const q = new URLSearchParams({ type: 'anime', keyword: query.slice(0, 100), v: '1' });
    const found = await this.http.json<Found>(`${SITE}/search/prefix.json?${q}`);
    return (found?.categories ?? [])
      .flatMap((c) => c.items ?? [])
      .filter((i) => i.type === 'anime')
      .flatMap((i): Hit[] => {
        const kind = i.payload?.media_type ?? '';
        // A special or a video can be in the library as either.
        if (series ? kind === 'Movie' : /^(?:TV|ONA)$/.test(kind)) return [];
        return [
          {
            ...{ source: 'myanimelist', id: String(i.id), title: i.name, original: null, alts: [] },
            ...{ year: i.payload?.start_year || null, poster: picture(i.image_url) },
            ...{ overview: null, series, anime: true, countries: ['JP'] },
          },
        ];
      });
  }

  async details(id: string, series: boolean): Promise<Details | null> {
    if (!/^\d+$/.test(id)) return null;
    return readAnime((await this.http.text(`${SITE}/anime/${id}`)) ?? '', id, series);
  }
}
