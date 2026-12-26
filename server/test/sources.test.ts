/** What the sources say, in the shape they really answer in (shortened). */
import { describe, expect, it } from 'vitest';
import { AniList } from '../src/meta/anilist.js';
import { Cinemeta } from '../src/meta/cinemeta.js';
import { findMatch, type Sources, type Wanted } from '../src/meta/match.js';
import { MyAnimeList } from '../src/meta/myanimelist.js';
import { MyDramaList } from '../src/meta/mydramalist.js';
import { Tmdb } from '../src/meta/tmdb.js';
import { TvMaze } from '../src/meta/tvmaze.js';
import { type FetchLike, SourceError } from '../src/meta/types.js';
import { Wikidata } from '../src/meta/wikidata.js';
import { fakeSources } from './fake-sources.js';

const channel = { name: 'NHK', country: { code: 'JP' } };
const show = (id: number, name: string, year: number, akas: string[] = [], type = 'Scripted') => ({
  ...{ id, name, type, url: `https://www.tvmaze.com/shows/${id}`, language: 'Japanese' },
  ...{ genres: ['Drama'], status: 'Ended', averageRuntime: 45, premiered: `${year}-01-01` },
  ...{ ended: `${year}-03-01`, network: channel, webChannel: null, image: null },
  summary: '<p>A <b>story</b> &amp; more.</p>',
  _embedded: {
    akas: akas.map((n) => ({ name: n })),
    episodes: [
      ...[1, 2, 3].map((n) => ({
        ...{ season: 1, number: n, name: n === 1 ? 'Beginning' : `Episode ${n}`, runtime: 45 },
        ...{ airdate: `${year}-01-0${n}`, image: null, summary: null },
      })),
      {
        season: 1,
        number: null,
        name: 'Special',
        airdate: '',
        runtime: 0,
        image: null,
        summary: null,
      },
    ],
    cast: [{ person: { name: 'Actor', image: null }, character: { name: 'Hero' } }],
  },
});
/** Many seasons, each of them with a name of its own on the files. */
function longShow() {
  const s = { ...show(30, 'Zéphyra', 1997, [], 'Animation'), averageRuntime: 25 };
  const [first] = s._embedded.episodes;
  if (!first) throw new Error('no episode');
  const episodes = [82, 36, 41, 52, 65, 40, 52, 52, 47].flatMap((n, i) =>
    Array.from({ length: n }, (_, e) => ({
      ...{ ...first, season: i + 1, number: e + 1, airdate: `${1997 + i}-05-01` },
    })),
  );
  return { ...s, _embedded: { ...s._embedded, episodes } };
}
const SHOWS = [
  show(1, 'Galileo', 2007),
  show(2, 'Galileo', 2019),
  show(3, 'Bride and Father', 2007, ['Hanayome to Papa']),
  show(4, 'Dandadan', 2024, [], 'Animation'),
  show(6, 'Profit', 1996),
  show(7, 'The Profit', 2013),
  show(8, 'Mushoku Tensei: Jobless Reincarnation', 2021),
  show(9, 'Brand New Life', 1989),
  show(5, 'Late Blooming Sunflower', 2012),
  { ...show(20, 'Working Man', 2006, [], 'Animation'), averageRuntime: 21 },
  show(21, 'Working Man', 2007),
  { ...show(22, 'Behind Doors', 2030), premiered: null },
  show(23, 'Behind Doors', 2014),
  longShow(),
];
const anime = (
  id: number,
  english: string | null,
  romaji: string,
  year: number,
  format = 'TV',
) => ({
  ...{ id, siteUrl: `https://anilist.co/anime/${id}`, format, status: 'FINISHED' },
  ...{ averageScore: 84, duration: 24, genres: ['Action'], synonyms: [] },
  title: { romaji, english, native: 'ダンダダン' },
  ...{ startDate: { year }, endDate: { year }, description: 'About <i>it</i>.' },
  ...{ coverImage: { extraLarge: 'https://s4.anilist.co/a.jpg' }, bannerImage: null },
  studios: { nodes: [{ name: 'Science SARU' }] },
  characters: {
    edges: [
      {
        node: { name: { full: 'Momo' } },
        voiceActors: [{ name: { full: 'Shion Wakayama' }, image: { large: null } }],
      },
    ],
  },
});
const ANIME = [
  anime(11, 'Dandadan', 'Dandadan', 2024),
  anime(12, null, 'Ghost Film', 2020, 'MOVIE'),
];

const METAS = [
  {
    ...{ id: 'tt286', type: 'movie', name: 'Anora', also: [], releaseInfo: '2024' },
    ...{ country: 'United States, UK', genres: ['Comedy'], runtime: '139 min', imdbRating: '7.4' },
    ...{ poster: 'https://images.metahub.space/poster/small/tt286/img', director: ['Sean Baker'] },
    ...{ cast: ['Mikey Madison'], description: 'A B&amp;B.' },
  },
  {
    ...{ id: 'tt317', type: 'movie', name: 'City of God', also: [], releaseInfo: '2002' },
    ...{ country: 'Brazil', genres: ['Crime'] },
  },
  { id: 'tt999', type: 'movie', name: 'Anora', also: [], releaseInfo: '' },
  {
    ...{ id: 'tt408', type: 'movie', name: 'Nobody Knows', also: ['Dare mo Shiranai'] },
    ...{ releaseInfo: '2004', country: 'Japan', genres: ['Drama'] },
  },
  {
    ...{ id: 'tt411', type: 'series', name: 'Bewitched in Tokyo', also: ['Okusama wa Majo'] },
    ...{ releaseInfo: '2004–2004', country: 'Japan', genres: ['Comedy'] },
    videos: [
      { season: 1, episode: 1, title: 'Episode 1', released: '2004-01-16T00:00:00.000Z' },
      { season: 1, number: 2, name: 'The Broom', overview: '' },
    ],
  },
];

const web: FetchLike = async (input, init) => {
  const url = new URL(String(input));
  const q = (url.searchParams.get('q') ?? url.searchParams.get('search') ?? '').toLowerCase();
  if (url.hostname === 'api.tvmaze.com') {
    const id = Number(/shows\/(\d+)/.exec(url.pathname)?.[1]);
    const found = SHOWS.find((s) => s.id === id);
    if (url.pathname.endsWith('/akas')) return Response.json(found?._embedded.akas ?? []);
    if (id) return found ? Response.json(found) : new Response('', { status: 404 });
    // Like the real one, the search finds other names but doesn't say so.
    const bare = (n: string) => n.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
    const hits = SHOWS.filter((s) =>
      [s.name, ...s._embedded.akas.map((a) => a.name)].some((n) => bare(n).includes(bare(q))),
    );
    return Response.json(hits.map(({ _embedded, ...s }) => ({ show: s })));
  }
  if (url.hostname === 'graphql.anilist.co') {
    const { variables: v } = JSON.parse(String(init?.body)) as {
      variables: { q?: string; id?: number };
    };
    if (v.id) return Response.json({ data: { Media: ANIME.find((a) => a.id === v.id) ?? null } });
    const media = ANIME.filter((a) =>
      a.title.romaji.toLowerCase().includes((v.q ?? '').toLowerCase()),
    );
    return Response.json({ data: { Page: { media } } });
  }
  if (url.hostname === 'v3-cinemeta.strem.io') {
    const id = /\/(tt\d+)\.json$/.exec(url.pathname)?.[1];
    const type = url.pathname.includes('/series/') ? 'series' : 'movie';
    const all = METAS.filter((m) => m.type === type);
    if (id) {
      const meta = all.find((m) => m.id === id);
      // Its own page has the year it came to America.
      if (id === 'tt317') return Response.json({ meta: { ...meta, releaseInfo: '2004' } });
      return meta ? Response.json({ meta }) : new Response('', { status: 404 });
    }
    const text = decodeURIComponent(
      /search=(.*)\.json/.exec(url.pathname)?.[1] ?? '',
    ).toLowerCase();
    // Results are short, and don't say which name was found.
    const metas = all
      .filter((m) => [m.name, ...m.also].some((n) => n.toLowerCase().includes(text)))
      .map(({ id, name, releaseInfo }) => ({ id, name, releaseInfo }));
    return Response.json({ metas });
  }
  if (url.hostname === 'www.wikidata.org') {
    const by = url.searchParams.get('srsearch');
    if (by) {
      const search = by.endsWith('=tt408')
        ? [{ title: 'Q4' }]
        : by.startsWith('Staden Filmen')
          ? [{ title: 'Q5' }]
          : [];
      return Response.json({ query: { search } });
    }
    if (url.searchParams.get('ids') === 'Q4') {
      const labels = { ja: { value: '誰も知らない' }, en: { value: 'Nobody Knows' } };
      const aliases = { en: [{ value: 'Dare mo Shiranai' }] };
      const claims = { P1476: [{ mainsnak: { datavalue: { value: { text: '誰も知らない' } } } }] };
      return Response.json({ entities: { Q4: { id: 'Q4', labels, aliases, claims } } });
    }
    if (url.searchParams.get('ids') === 'Q5') {
      const labels = { en: { value: 'City of God' }, sv: { value: 'Staden – Filmen: Guds stad!' } };
      const claims = { P345: [{ mainsnak: { datavalue: { value: 'tt317' } } }] };
      return Response.json({ entities: { Q5: { id: 'Q5', labels, claims } } });
    }
    if (q === 'osozaki no himawari') return Response.json({ search: [{ id: 'Q1', label: q }] });
    if (!url.searchParams.has('ids')) return Response.json({ search: [] });
    const value = (v: unknown) => [{ mainsnak: { datavalue: { value: v } } }];
    const claims = { P8600: value('5'), P580: value({ time: '+2012-10-23T00:00:00Z' }) };
    return Response.json({ entities: { Q1: { id: 'Q1', claims } } });
  }
  return new Response('', { status: 404 });
};

const sources = (fetchImpl: FetchLike, key = '', wikidata = new Wikidata(fetchImpl)): Sources => ({
  cinemeta: new Cinemeta(wikidata, fetchImpl),
  tmdb: new Tmdb(() => key, fetchImpl),
  tvmaze: new TvMaze(fetchImpl),
  anilist: new AniList(fetchImpl),
  wikidata,
  mydramalist: new MyDramaList(fetchImpl),
  myanimelist: new MyAnimeList(fetchImpl),
});
const wanted = (name: string, more: Partial<Wanted> = {}): Wanted => ({
  ...{ names: [name], year: null, series: true, kind: 'tv', kindFixed: false },
  ...{ hints: { asian: true, anime: false }, seasons: [1], lastEpisode: null, ...more },
});

describe('asking Wikidata about many films at once', () => {
  const row = (imdb: string, kind: string, value: string) => ({
    ...{ imdb: { value: imdb }, kind: { value: kind }, value: { value } },
  });
  it('tells what they are called, and which are for adults', async () => {
    const bindings = [
      row('tt1', 'genre', 'http://www.wikidata.org/entity/Q130232'),
      row('tt1', 'genre', 'http://www.wikidata.org/entity/Q599558'),
      row('tt1', 'original', '恋の豚'),
      row('tt1', 'name', 'Lovely Chubby'),
      row('tt2', 'genre', 'http://www.wikidata.org/entity/Q130232'),
    ];
    const known = await new Wikidata(async () => Response.json({ results: { bindings } })).labelsOf(
      ['tt1', 'tt2', 'tt3'],
    );
    expect([...(known ?? [])]).toEqual([
      ['tt1', { original: '恋の豚', names: ['Lovely Chubby'], adult: true }],
      ['tt2', { original: null, names: [], adult: false }],
    ]);
  });
  it('knows when there was no answer', async () => {
    const none = new Wikidata(async () => new Response('', { status: 404 }));
    expect(await none.labelsOf(['tt1'])).toBeNull();
  });
});

describe('without a TMDB key', () => {
  const s = sources(web);
  it('finds a show by the name it has in another language', async () => {
    const m = await findMatch(s, wanted('Hanayome to Papa'));
    expect(m).toMatchObject({ unsure: false, details: { title: 'Bride and Father' } });
    expect(m?.details).toMatchObject({ overview: 'A story & more.', countries: ['JP'] });
    expect(m?.details.episodes.map((e) => [e.episode, e.name])).toEqual([
      [1, 'Beginning'],
      [2, null],
      [3, null],
    ]);
  });
  it('is unsure between two of the same name, unless the year tells', async () => {
    expect((await findMatch(s, wanted('Galileo')))?.unsure).toBe(true);
    const m = await findMatch(s, wanted('Galileo', { year: 2019 }));
    expect(m).toMatchObject({ unsure: false, details: { id: '2' } });
  });
  it('tells the drama from the anime by how long the episodes are', async () => {
    const more = { hints: { asian: false, anime: false }, lastEpisode: 3 };
    expect((await findMatch(s, wanted('Working Man', more)))?.unsure).toBe(true);
    const m = await findMatch(s, wanted('Working Man', { ...more, minutes: 46 }));
    expect(m).toMatchObject({ unsure: false, details: { id: '21' } });
  });
  it('finds a drama that only looked like anime', async () => {
    const hints = { asian: false, anime: true };
    const like = { kind: 'anime', hints, lastEpisode: 3 } as const;
    // Nothing drawn has this name.
    const m = await findMatch(s, wanted('Behind Doors', like));
    expect(m).toMatchObject({ unsure: false, details: { id: '23', anime: false } });
    // The anime has it too.
    for (const more of [{ minutes: 46 }, { drama: true }]) {
      const d = await findMatch(s, wanted('Working Man', { ...like, ...more }));
      expect(d).toMatchObject({ unsure: false, details: { id: '21' } });
    }
    const a = await findMatch(s, wanted('Working Man', { ...like, minutes: 24 }));
    expect(a).toMatchObject({ details: { id: '20' } });
  });
  it('doesn’t take a show with much the same name that isn’t as long', async () => {
    const of = async (minutes: number) =>
      (await findMatch(s, wanted('Mushoku Tensei', { minutes })))?.unsure;
    expect(await of(46)).toBe(false);
    expect(await of(3)).toBe(true);
  });
  it('doesn’t take an entry without a year for a twin', async () => {
    const m = await findMatch(s, wanted('Behind Doors'));
    expect(m).toMatchObject({ unsure: false, details: { id: '23' } });
  });
  it('forgives a wrong year when all the rest fits and nothing else has the name', async () => {
    const of = (name: string, more: Partial<Wanted>) =>
      findMatch(s, wanted(name, { year: 1998, ...more }));
    expect(await of('Bride and Father', { lastEpisode: 3 })).toMatchObject({ unsure: false });
    expect(await of('Bride and Father', { lastEpisode: 9 })).toMatchObject({ unsure: true });
    expect(await of('Galileo', { lastEpisode: 3 })).toMatchObject({ unsure: true });
  });
  it('knows Profit from The Profit', async () => {
    const m = await findMatch(s, wanted('Profit'));
    expect(m).toMatchObject({ unsure: false, details: { id: '6' } });
    expect(await findMatch(s, wanted('The Profit'))).toMatchObject({ details: { id: '7' } });
  });
  it('knows a title without what comes after the colon, not just any longer one', async () => {
    expect((await findMatch(s, wanted('Mushoku Tensei')))?.unsure).toBe(false);
    expect((await findMatch(s, wanted('Brand')))?.unsure).toBe(true);
  });
  it('follows Wikidata to a name nobody else has', async () => {
    const m = await findMatch(s, wanted('Osozaki no Himawari'));
    expect(m?.details.title).toBe('Late Blooming Sunflower');
  });
  it('joins AniList with the episodes of TVmaze', async () => {
    const hints = { asian: false, anime: true };
    const m = await findMatch(s, wanted('Dandadan', { kind: 'anime', hints }));
    expect(m?.details).toMatchObject({ rating: 8.4, network: 'Science SARU', anime: true });
    expect(m?.details.episodes).toHaveLength(3);
  });
  it('knows the season of a long show by its own name', async () => {
    const of = (name: string, season: number, last: number, year: number | null = 2003) =>
      findMatch(
        s,
        wanted(name, {
          ...{ year, seasons: [season], lasts: [[season, last]], minutes: 22 },
          hints: { asian: false, anime: false },
        }),
      );
    const show = { unsure: false, details: { id: '30', title: 'Zéphyra' } };
    expect(await of('Zephyra Rising', 6, 40)).toMatchObject(show);
    expect(await of('Zéphyra Storm Harbor', 9, 47)).toMatchObject(show);
    // Not all of it is there, but the year is that of the season.
    expect(await of('Zéphyra Storm Harbor', 9, 12, 2005)).toMatchObject(show);
    expect(await of('Zéphyra Storm Harbor', 9, 12)).toBeNull();
    // More episodes or seasons than it has, or from before there was one: something else.
    expect(await of('Zéphyra Storm Harbor', 9, 48)).toBeNull();
    expect(await of('Zéphyra Storm Harbor', 12, 47)).toBeNull();
    expect(await of('Zéphyra Storm Harbor', 9, 47, 1990)).toBeNull();
    expect(await of('Zéphyra Storm Harbor', 9, 47, null)).toBeNull();
  });
  it('says so when there is nothing', async () => {
    expect(await findMatch(s, wanted('Something Else', { year: 2004 }))).toBeNull();
  });
  const film = { series: false, kind: 'movie', hints: { asian: false, anime: false } } as const;
  it('finds films', async () => {
    const m = await findMatch(s, wanted('Anora', { ...film, year: 2024 }));
    expect(m).toMatchObject({ unsure: false, details: { source: 'cinemeta', id: 'tt286' } });
    expect(m?.details).toMatchObject({
      ...{ countries: ['US', 'GB'], runtime: 139, rating: 7.4, overview: 'A B&B.' },
      ...{ poster: 'https://images.metahub.space/poster/medium/tt286/img' },
    });
    // An entry without a year is no twin.
    expect((await findMatch(s, wanted('Anora', film)))?.unsure).toBe(false);
  });
  it('goes by the year a film first came out', async () => {
    const m = await findMatch(s, wanted('City of God', { ...film, year: 2002 }));
    expect(m).toMatchObject({ unsure: false, details: { id: 'tt317', year: 2002 } });
  });
  it('knows a film by its name in another language', async () => {
    const m = await findMatch(s, wanted('Dare mo Shiranai', film));
    expect(m).toMatchObject({ unsure: false, details: { original: '誰も知らない' } });
  });
  it('knows a film by its name in any language that Wikidata has', async () => {
    const m = await findMatch(s, wanted('Staden Filmen - Guds Stad', { ...film, year: 2004 }));
    expect(m).toMatchObject({ unsure: false, details: { id: 'tt317', title: 'City of God' } });
    expect(await findMatch(s, wanted('Staden Filmen - Guds Hus', film))).toBeNull();
    const more = await findMatch(s, wanted('Staden Filmen Guds Stad animerad', film));
    expect(more).toMatchObject({ unsure: false, details: { id: 'tt317' } });
  });
  it('asks when only the year speaks for it', async () => {
    const m = await findMatch(s, wanted('Okusama wa Majo', { year: 2004 }));
    expect(m).toMatchObject({ unsure: true, details: { title: 'Bewitched in Tokyo' } });
    expect(m?.details.episodes.map((e) => e.name)).toEqual([null, 'The Broom']);
    expect(await findMatch(s, wanted('Okusama wa Majo', { year: 2011 }))).toBeNull();
  });
  it('is sure when the year, the country and the episodes all fit', async () => {
    const of = async (lastEpisode: number) =>
      (await findMatch(s, wanted('Okusama wa Majo', { year: 2004, lastEpisode })))?.unsure;
    expect(await of(2)).toBe(false);
    // More than there are: that is another one.
    expect(await of(13)).toBe(true);
  });
});

it('uses TMDB when there is a key', async () => {
  const m = await findMatch(sources(fakeSources, 'k'), wanted('Okusama wa Majo', { year: 2004 }));
  expect(m).toMatchObject({
    unsure: false,
    details: { source: 'tmdb', title: 'My Wife is a Witch' },
  });
});

it('knows a film by its title in another language on TMDB', async () => {
  const film = { series: false, kind: 'movie', hints: { asian: false, anime: false } } as const;
  const m = await findMatch(
    sources(fakeSources, 'k'),
    wanted('Ljuset Inom', { ...film, year: 2019 }),
  );
  expect(m).toMatchObject({ unsure: false, details: { title: 'The Light Within' } });
});

it('knows a refused key from a title that isn’t there', async () => {
  const s = sources(fakeSources, '0'.repeat(32));
  await expect(s.tmdb.test()).rejects.toMatchObject({ key: true });
  await expect(findMatch(s, wanted('Anora', { series: false }))).rejects.toBeInstanceOf(
    SourceError,
  );
});
