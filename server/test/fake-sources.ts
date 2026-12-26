/**
 * TMDB with a few titles, answering like the documented API does. The other sources know nothing.
 * Pictures are drawn on the spot. Any key works, except "0" times 32.
 */
import type { FetchLike } from '../src/meta/types.js';

interface Film {
  id: number;
  title: string;
  original?: string;
  language?: string;
  year: number;
  genres?: [number, string][];
  countries?: string[];
  aka?: string[];
  /** What it is called in another language. */
  translated?: string;
  /** Episodes per season; the first is season 1. */
  seasons?: number[];
}

export const FILMS: Film[] = [
  {
    id: 1,
    title: 'The Grand Budapest Hotel',
    year: 2014,
    genres: [[35, 'Comedy']],
    countries: ['US'],
  },
  {
    ...{ id: 7, title: 'The Light Within', translated: 'Ljuset inom', year: 2018 },
    ...{ genres: [[12, 'Adventure']], countries: ['US'] },
  },
  { id: 2, title: 'Anora', year: 2024, genres: [[18, 'Drama']], countries: ['US'] },
  { id: 3, title: 'Civil War', year: 2024, genres: [[28, 'Action']], countries: ['US'] },
  { id: 4, title: 'Civil War', year: 1999, genres: [[99, 'Documentary']], countries: ['GB'] },
  { id: 5, title: 'Tampopo', original: 'タンポポ', language: 'ja', year: 1985, countries: ['JP'] },
  {
    ...{ id: 6, title: 'Your Name.', original: '君の名は。', language: 'ja', year: 2016 },
    ...{
      genres: [
        [16, 'Animation'],
        [18, 'Drama'],
      ],
      countries: ['JP'],
    },
  },
];

export const SERIES: Film[] = [
  {
    id: 101,
    title: 'Alien: Earth',
    year: 2025,
    seasons: [8],
    genres: [[10765, 'Sci-Fi & Fantasy']],
    countries: ['US'],
  },
  {
    ...{
      id: 102,
      title: 'My Wife is a Witch',
      original: '奥さまは魔女',
      language: 'ja',
      year: 2004,
    },
    ...{ aka: ['Okusama wa Majo'], seasons: [11], countries: ['JP'] },
  },
  {
    ...{ id: 103, title: 'Shangri-La Frontier', language: 'ja', year: 2023, seasons: [15, 25] },
    ...{ genres: [[16, 'Animation']], countries: ['JP'] },
  },
  {
    ...{ id: 104, title: 'DAN DA DAN', original: 'ダンダダン', language: 'ja', year: 2024 },
    ...{ aka: ['Dandadan'], seasons: [12, 12], genres: [[16, 'Animation']], countries: ['JP'] },
  },
];

const picture = (path: string) => {
  const hue = [...path].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 7);
  const wide = /b|s/.test(path[1] ?? '');
  const [w, h] = wide ? [1280, 720] : [600, 900];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
    <rect width="100%" height="100%" fill="hsl(${hue} 45% 28%)"/>
    <circle cx="${w * 0.68}" cy="${h * 0.42}" r="${h * 0.24}" fill="hsl(${(hue + 40) % 360} 60% 58%)"/>
  </svg>`;
  return new Response(svg, { headers: { 'Content-Type': 'image/svg+xml' } });
};

const item = (f: Film, series: boolean) => ({
  id: f.id,
  [series ? 'name' : 'title']: f.title,
  [series ? 'original_name' : 'original_title']: f.original ?? f.title,
  original_language: f.language ?? 'en',
  [series ? 'first_air_date' : 'release_date']: `${f.year}-04-01`,
  poster_path: `/p${f.id}.jpg`,
  backdrop_path: `/b${f.id}.jpg`,
  overview: `What ${f.title} is about, in a sentence or two, as the source tells it.`,
  genre_ids: (f.genres ?? []).map(([id]) => id),
  ...(series ? { origin_country: f.countries ?? [] } : {}),
});

const season = (f: Film, n: number) => ({
  episodes: Array.from({ length: f.seasons?.[n - 1] ?? 0 }, (_, i) => ({
    season_number: n,
    episode_number: i + 1,
    name: `Chapter ${i + 1}`,
    overview: 'Things get worse before they get better.',
    air_date: `${f.year + n - 1}-05-${String(i + 1).padStart(2, '0')}`,
    runtime: 45,
    still_path: `/s${f.id}-${n}-${i + 1}.jpg`,
  })),
});

const plainName = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

const json = (data: unknown, status = 200) => Response.json(data, { status });

export const fakeSources: FetchLike = async (input) => {
  const url = new URL(String(input));
  if (url.hostname === 'image.tmdb.org') return picture(`/${url.pathname.split('/').at(-1)}`);
  if (url.hostname !== 'api.themoviedb.org')
    return json(url.pathname.includes('search') ? [] : {}, 200);
  if (url.searchParams.get('api_key') === '0'.repeat(32)) return json({ status_code: 7 }, 401);
  const path = url.pathname.replace('/3', '');
  const series = /\/tv\b/.test(path);
  const all = series ? SERIES : FILMS;
  if (path.startsWith('/search/')) {
    const q = plainName(url.searchParams.get('query') ?? '');
    const year = Number(url.searchParams.get(series ? 'first_air_date_year' : 'year'));
    const results = all.filter(
      (f) =>
        [f.title, f.original ?? '', f.translated ?? '', ...(f.aka ?? [])].some((n) =>
          plainName(n).includes(q),
        ) &&
        (!year || f.year === year),
    );
    return json({ results: results.map((f) => item(f, series)) });
  }
  if (path === '/configuration') return json({});
  const f = all.find((x) => x.id === Number(/\d+/.exec(path)?.[0]));
  if (!f) return json({ status_code: 34 }, 404);
  const names = { [series ? 'results' : 'titles']: (f.aka ?? []).map((title) => ({ title })) };
  if (path.endsWith('/alternative_titles')) return json(names);
  const parts = (url.searchParams.get('append_to_response') ?? '')
    .split(',')
    .flatMap((p) => (p.startsWith('season/') ? [[p, season(f, Number(p.slice(7)))]] : []));
  const people = [{ name: 'Mika Aoyama', character: 'The lead', profile_path: `/p9${f.id}.jpg` }];
  return json({
    ...item(f, series),
    genres: (f.genres ?? []).map(([id, name]) => ({ id, name })),
    production_countries: (f.countries ?? []).map((c) => ({ iso_3166_1: c })),
    status: series ? 'Ended' : 'Released',
    tagline: 'A made-up tagline.',
    vote_average: 7.4,
    vote_count: 200,
    runtime: series ? undefined : 101,
    networks: series ? [{ name: 'Channel One' }] : undefined,
    seasons: (f.seasons ?? []).map((_, i) => ({ season_number: i + 1 })),
    alternative_titles: names,
    translations: { translations: f.translated ? [{ data: { title: f.translated } }] : [] },
    credits: { cast: people, crew: [{ name: 'R. Director', job: 'Director' }] },
    aggregate_credits: { cast: people },
    ...Object.fromEntries(parts),
  });
};
