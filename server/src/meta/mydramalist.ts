/**
 * MyDramaList: films and series from Asia, by every name they have, with photos of the cast. It has
 * no public service for programs, so this reads its pages: few, slowly, and not at all for a while
 * when it says no.
 */
import { adultTag } from './adult.js';
import { Http } from './http.js';
import {
  type Details,
  type EpisodeMeta,
  type FetchLike,
  type Hit,
  type Person,
  plain,
  type Source,
  SourceError,
  yearOf,
} from './types.js';

const SITE = 'https://mydramalist.com';
const HOUR = 60 * 60_000;

const COUNTRY: Record<string, string> = {
  ...{ japan: 'JP', japanese: 'JP', 'south korea': 'KR', korean: 'KR', china: 'CN', chinese: 'CN' },
  ...{ taiwan: 'TW', taiwanese: 'TW', 'hong kong': 'HK', thailand: 'TH', thai: 'TH' },
  ...{ philippines: 'PH', filipino: 'PH', singapore: 'SG', singaporean: 'SG' },
};
const country = (s: string | undefined) => {
  const code = COUNTRY[(s ?? '').trim().toLowerCase()];
  return code ? [code] : [];
};

const text = (html: string | undefined): string =>
  (
    plain(
      html?.replace(/&#(x?)([\da-f]+);/gi, (_, x, n) => char(Number.parseInt(n, x ? 16 : 10))),
    ) ?? ''
  ).replace(/[ \t]+/g, ' ');
const char = (n: number) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '');

/** Pictures come in sizes: "6mKj2_4s.jpg" is the poster, small. */
const picture = (url: string | undefined, size: string) =>
  url?.startsWith('https://i.mydramalist.com/')
    ? url.replace(/\?.*$/, '').replace(/_(\d)[a-z](?=\.\w+$)/, `_$1${size}`)
    : null;

/** What is behind "Duration:" and the like. */
const field = (page: string, name: string) =>
  text(new RegExp(`<b class="inline">${name}:</b>(.*?)</li>`, 's').exec(page)?.[1]);

const MONTHS = 'JanFebMarAprMayJunJulAugSepOctNovDec';
/** "Jan 19, 2013" → 2013-01-19 */
const isoDate = (s: string) => {
  const m = /([A-Z][a-z]{2}) (\d{1,2}), (\d{4})/.exec(s);
  const month = m?.[1] ? MONTHS.indexOf(m[1]) / 3 + 1 : 0;
  return m && month ? `${m[3]}-${String(month).padStart(2, '0')}-${m[2]?.padStart(2, '0')}` : null;
};

export function readSearch(page: string, series: boolean): Hit[] {
  return page
    .split(/<div id="mdl-(?=\d)/)
    .slice(1)
    .flatMap((part): Hit[] => {
      // People of that name can come next, in boxes of their own.
      const box = part.split('<div class="box">')[0] ?? '';
      const link = /class="[^"]*\btitle"><a href="\/(\d+-[^"/?#]+)">(.*?)<\/a>/s.exec(box);
      const about = /<span class="text-muted">(.*?)<\/span>/s.exec(box)?.[1]?.replace(/\s+/g, ' ');
      const kind = /^(.*?) (Drama|TV Show|Special|Movie) -/.exec(about ?? '');
      if (!link?.[1] || !kind) return [];
      // A special can be in the library as either.
      if (kind[2] !== 'Special' && (kind[2] !== 'Movie') !== series) return [];
      const summary = [...box.matchAll(/<p>(.*?)<\/p>/gs)].map((m) => m[1]).at(-1);
      return [
        {
          source: 'mydramalist',
          id: link[1],
          title: text(link[2]),
          original: null,
          alts: [],
          year: Number(/- (\d{4})/.exec(about ?? '')?.[1]) || null,
          poster: picture(/data-src="([^"]+)"/.exec(box)?.[1], 'c'),
          overview: summary?.includes('class="rating"') ? null : text(summary) || null,
          series,
          anime: false,
          countries: country(kind[1]),
        },
      ];
    });
}

interface Linked {
  name?: string;
  image?: string;
  datePublished?: string;
  genre?: string[];
  /** Tags, with commas in between. */
  keywords?: string;
  aggregateRating?: { ratingValue?: number };
}

export function readTitle(page: string, id: string, series: boolean): Details | null {
  let ld: Linked = {};
  try {
    ld = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/s.exec(page)?.[1] ?? '');
  } catch {
    // The rest of the page says most of it too.
  }
  const title = text(ld.name) || text(/<h1[^>]*>(.*?)<\/h1>/s.exec(page)?.[1]);
  if (!title) return null;
  const synopsis = /<div class="show-synopsis">.*?<p>(.*?)<\/p>/s
    .exec(page)?.[1]
    ?.replace(/<a [^>]*href="\/edit\/.*?<\/a>/gs, '');
  const aired = field(page, 'Aired') || field(page, 'Release Date');
  const [from, to] = aired.split(' - ');
  const duration = field(page, 'Duration');
  const minutes =
    Number(/(\d+) hr/.exec(duration)?.[1] ?? 0) * 60 + Number(/(\d+) min/.exec(duration)?.[1] ?? 0);
  return {
    source: 'mydramalist',
    id,
    title,
    original: field(page, 'Native Title') || null,
    alts: field(page, 'Also Known As')
      .split(/\s,\s|\n/)
      .map((s) => s.replace(/^,|,$/g, '').trim())
      .filter(Boolean),
    year: yearOf(ld.datePublished) ?? yearOf(isoDate(from ?? '')),
    poster: picture(ld.image, 'f'),
    overview:
      text(synopsis)
        .replace(/\s*\((?:Source|Sources):[^)]*\)\s*$/i, '')
        .replace(/\s*~~[^~\n]*$/, '')
        .trim() || null,
    series,
    anime: false,
    countries: country(field(page, 'Country')),
    url: `${SITE}/${id}`,
    endYear: series ? yearOf(isoDate(to ?? '')) : null,
    status: null,
    tagline: null,
    rating: Number(ld.aggregateRating?.ratingValue) || null,
    runtime: minutes || null,
    genres: (ld.genre ?? []).map((g) => text(g)),
    adult: [...(ld.genre ?? []), ...(ld.keywords ?? '').split(',')].some(adultTag),
    network: field(page, 'Original Network').split(/,\s*/)[0] || null,
    people: [],
    backdrop: null,
    episodes: [],
  };
}

export function readCast(page: string): Person[] {
  const parts = page.split(/<h3 class="header b-b p-b">/).slice(1);
  const list = (name: string, role: string | null): Person[] => {
    const part = parts.find((p) => p.startsWith(`${name}<`)) ?? '';
    return part.split('<li class="list-item').flatMap((item): Person[] => {
      const who = /<a href="\/people\/[^>]*><b>(.*?)<\/b>/s.exec(item)?.[1];
      if (!who) return [];
      const as = text(/<small(?: title="[^"]*")?>(.*?)<\/small>/s.exec(item)?.[1]);
      const src = /<img[^>]* src="([^"]+)"/.exec(item)?.[1];
      const person = { name: text(who), role: role ?? (as || null), img: picture(src, 'm') };
      return [role ? { ...person, crew: true } : person];
    });
  };
  return [
    ...list('Director', 'Director').slice(0, 2),
    ...[...list('Main Role', null), ...list('Support Role', null)].slice(0, 18),
  ];
}

export function readEpisodes(page: string): EpisodeMeta[] {
  return page
    .split(/<div class="[^"]*\bp-a episode">/)
    .slice(1)
    .flatMap((box): EpisodeMeta[] => {
      const episode = Number(/\/episode\/(\d+)"/.exec(box)?.[1]);
      if (!episode) return [];
      const name = text(/<h2 class="title">(.*?)<\/h2>/s.exec(box)?.[1]);
      const still = /class="cover missing"/.test(box)
        ? undefined
        : /data-src="([^"]+)"/.exec(box)?.[1];
      return [
        {
          season: 1,
          episode,
          // Without a name it is that of the show, with "Episode 1" behind it.
          name: /\bEpisode \d+$/.test(name) ? null : name || null,
          overview: text(/<div class="summary[^>]*>(.*?)<\/div>/s.exec(box)?.[1]) || null,
          air: isoDate(/<div class="air-date">(.*?)<\/div>/s.exec(box)?.[1] ?? ''),
          runtime: null,
          still: picture(still, 'm'),
        },
      ];
    });
}

export class MyDramaList implements Source {
  readonly name = 'mydramalist';
  private readonly http: Http;
  private closedUntil = 0;
  /** The last few titles: their names are looked at first, and then all of it. */
  private readonly pages = new Map<string, Promise<string | null>>();

  constructor(fetchImpl?: FetchLike) {
    this.http = new Http('MyDramaList', 1500, fetchImpl);
  }

  private async page(path: string): Promise<string | null> {
    if (Date.now() < this.closedUntil) return null;
    try {
      return await this.http.text(`${SITE}/${path}`);
    } catch (err) {
      if (!(err instanceof SourceError) || !err.key) throw err;
      // It doesn't want us now. The others go on without it.
      this.closedUntil = Date.now() + HOUR;
      return null;
    }
  }

  private title(id: string): Promise<string | null> {
    const known = this.pages.get(id);
    if (known) return known;
    const page = this.page(id);
    this.pages.set(id, page);
    page.catch(() => this.pages.delete(id));
    for (const old of [...this.pages.keys()].slice(0, -30)) this.pages.delete(old);
    return page;
  }

  async search(query: string, series: boolean): Promise<Hit[]> {
    return readSearch((await this.page(`search?q=${encodeURIComponent(query)}`)) ?? '', series);
  }

  async otherNames(id: string, series: boolean): Promise<string[]> {
    const d = readTitle((await this.title(id)) ?? '', id, series);
    return d ? [...(d.original ? [d.original] : []), ...d.alts] : [];
  }

  async details(id: string, series: boolean): Promise<Details | null> {
    if (!/^\d+-[^/?#\s]+$/.test(id)) return null;
    const d = readTitle((await this.title(id)) ?? '', id, series);
    if (!d) return null;
    const people = readCast((await this.page(`${id}/cast`)) ?? '');
    return { ...d, people };
  }

  async episodes(id: string): Promise<EpisodeMeta[]> {
    return readEpisodes((await this.page(`${id}/episodes`)) ?? '');
  }
}
