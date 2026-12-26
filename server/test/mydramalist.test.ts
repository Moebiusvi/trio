/** MyDramaList's pages, as they are built (shortened, with made-up shows). */
import { describe, expect, it } from 'vitest';
import { AniList } from '../src/meta/anilist.js';
import { Cinemeta } from '../src/meta/cinemeta.js';
import { candidates, findMatch, type Sources, type Wanted } from '../src/meta/match.js';
import { MyAnimeList } from '../src/meta/myanimelist.js';
import {
  MyDramaList,
  readCast,
  readEpisodes,
  readSearch,
  readTitle,
} from '../src/meta/mydramalist.js';
import { Tmdb } from '../src/meta/tmdb.js';
import { TvMaze } from '../src/meta/tvmaze.js';
import type { Details, FetchLike, Hit } from '../src/meta/types.js';
import { Wikidata } from '../src/meta/wikidata.js';

const box = (
  id: string,
  title: string,
  about: string,
) => `<div id="mdl-${id.split('-')[0]}" class="box">
  <img class="img-responsive cover lazy" data-src="https://i.mydramalist.com/ab1_4s.jpg?v=1" alt=""/>
  <h6 class="text-primary title"><a href="/${id}">${title}</a>
  </h6><span class="text-muted">${about}</span>
  <p><span class="rating"></span> <span class="p-l-xs score">7.3</span></p><p>About it&#8230;</p></div>`;
const SEARCH = `<div id="mdl-lang"></div>
  ${box('12-umi-no-pan', 'Umi no Pan', 'Japanese Drama -\n2013, 10 episodes')}
  ${box('13-umi-no-pan-eiga', 'Umi no Pan &amp; Co', 'Japanese Movie -\n2014')}
  <div class="box"><h6 class="text-primary title"><a href="/people/1-someone">Someone</a></h6>
  <p>A singer.</p></div>`;
const li = (name: string, value: string) =>
  `<li class="list-item p-a-0"><b class="inline">${name}:</b> ${value}</li>`;
const TITLE = `<h1 class="film-title">Umi no Pan</h1>
  <script type="application/ld+json">{"name":"Umi no Pan","image":"https://i.mydramalist.com/ab1_4f.jpg",
    "genre":["Comedy"],"datePublished":"2013-01-19","aggregateRating":{"ratingValue":7.4}}</script>
  <div class="show-synopsis"> <p><span>A baker&rsquo;s first<span class="read-more-hidden"> day.

  (Source: Someone)</span></span> <a href="/edit/titles/details?id=12" class="text-primary">Edit Translation</a></p></div>
  ${li('Native Title', '<a href="/12-umi-no-pan">海のパン</a>')}
  ${li('Also Known As', '<span class="mdl-aka-titles">  Sea Bread! ,  Bread, by the Sea   </span>')}
  ${li('Country', 'Japan <i class="flag"></i>')}
  ${li('Aired', 'Jan 19, 2013 - Mar 23, 2013')}
  ${li('Original Network', '<a href="/search?nt=9">NTV</a>')}
  ${li('Duration', '1 hr. 4 min.')}`;
const person = (name: string, role: string) => `<li class="list-item col-sm-6">
  <a href="/people/7-x"><img class="img-responsive" src="https://i.mydramalist.com/p1_5s.jpg"/></a>
  <a href="/people/7-x" class="text-primary"><b>${name}</b></a><div><small title="${role}">${role}</small></div>
  <small class="text-muted">Main Role</small></li>`;
const CAST = `<h3 class="header b-b p-b">Director</h3><ul><li class="list-item col-sm-6">
    <a href="/people/3-d" class="text-primary text-ellipsis"><b>Di Rector</b></a></li></ul>
  <h3 class="header b-b p-b">Main Role</h3><ul>${person('Aki Ta', 'Baker')}</ul>
  <h3 class="header b-b p-b">Guest Role</h3><ul>${person('Gu Est', 'Cat')}</ul>`;
const EPISODES = [1, 2]
  .map(
    (n) => `<div class="col-xs-12 col-sm-6 col-md-4 p-a episode"><div class="cover missing">
      <a href="/12-umi-no-pan/episode/${n}"><img data-src="https://i.mydramalist.com/ab1_4m.jpg"/></a></div>
      <h2 class="title"><a href="/12-umi-no-pan/episode/${n}">Umi no Pan Episode ${n}</a></h2>
      <div class="air-date">Jan ${n + 8}, 2013</div><div class="summary hide"></div></div>`,
  )
  .join('');

const pages =
  (asked: string[] = [], status = 200): FetchLike =>
  async (input) => {
    const url = new URL(String(input));
    if (url.hostname !== 'mydramalist.com') return new Response('', { status: 404 });
    asked.push(url.pathname);
    if (status !== 200) return new Response('', { status });
    if (url.pathname === '/search') return new Response(SEARCH);
    if (url.pathname.endsWith('/cast')) return new Response(CAST);
    if (url.pathname.endsWith('/episodes')) return new Response(EPISODES);
    return new Response(TITLE);
  };
const sources = (f: FetchLike): Sources => {
  const wikidata = new Wikidata(f);
  return {
    ...{ wikidata, cinemeta: new Cinemeta(wikidata, f), tmdb: new Tmdb(() => '', f) },
    ...{ tvmaze: new TvMaze(f), anilist: new AniList(f), mydramalist: new MyDramaList(f) },
    myanimelist: new MyAnimeList(f),
  };
};
const wanted = (name: string): Wanted => ({
  ...{ names: [name], year: null, series: true, kind: 'tv', kindFixed: false },
  ...{ hints: { asian: true, anime: false }, seasons: [1], lastEpisode: 2 },
});

describe('MyDramaList', () => {
  it('reads search results, without people and other kinds', () => {
    const [hit, ...rest] = readSearch(SEARCH, true);
    expect(rest).toEqual([]);
    expect(hit).toMatchObject({ id: '12-umi-no-pan', year: 2013, countries: ['JP'] });
    expect(hit?.poster).toBe('https://i.mydramalist.com/ab1_4c.jpg');
    expect(readSearch(SEARCH, false)).toMatchObject([
      { title: 'Umi no Pan & Co', overview: 'About it…' },
    ]);
  });
  it('reads a title', () => {
    expect(readTitle(TITLE, '12-umi-no-pan', true)).toMatchObject({
      ...{ title: 'Umi no Pan', original: '海のパン', year: 2013, endYear: 2013, rating: 7.4 },
      ...{ alts: ['Sea Bread!', 'Bread, by the Sea'], runtime: 64, network: 'NTV' },
      ...{ countries: ['JP'], overview: "A baker's first day.", genres: ['Comedy'] },
    });
    const pink = TITLE.replace('"genre":["Comedy"]', '"keywords":"Debt,Pink Film"');
    expect(readTitle(pink, '12-umi-no-pan', false)?.adult).toBe(true);
    expect(readTitle(TITLE, '12-umi-no-pan', false)?.adult).toBe(false);
    expect(readTitle('<p>Something else</p>', '1-x', true)).toBeNull();
  });
  it('reads the cast with their roles, and not the guests', () => {
    expect(readCast(CAST)).toEqual([
      { name: 'Di Rector', role: 'Director', img: null, crew: true },
      { name: 'Aki Ta', role: 'Baker', img: 'https://i.mydramalist.com/p1_5m.jpg' },
    ]);
  });
  it('reads episodes, without the poster in place of a picture', () => {
    expect(readEpisodes(EPISODES)[0]).toMatchObject({ air: '2013-01-09', name: null, still: null });
  });
  it('finds a show by any of its names', async () => {
    const m = await findMatch(sources(pages()), wanted('Sea Bread!'));
    expect(m).toMatchObject({ unsure: false, details: { source: 'mydramalist' } });
    expect(m?.details.people).toHaveLength(2);
    expect(m?.details.episodes).toHaveLength(2);
  });
  it('leaves the site alone when it says no', async () => {
    const asked: string[] = [];
    const s = sources(pages(asked, 403));
    expect(await findMatch(s, wanted('Umi no Pan'))).toBeNull();
    expect(await findMatch(s, wanted('Umi no Pan'))).toBeNull();
    expect(asked).toHaveLength(1);
  });
  it('puts what the user typed first, whichever source knows it', async () => {
    const s = sources(pages());
    const hit = (source: 'cinemeta' | 'mydramalist', title: string, year: number): Hit => ({
      ...{ source, id: title, title, year, original: null, alts: [], poster: null },
      ...{ overview: null, series: false, anime: false, countries: [] },
    });
    s.cinemeta.search = async () => [
      hit('cinemeta', 'Sunshine', 2007),
      hit('cinemeta', 'Sun', 1998),
    ];
    s.mydramalist.search = async () => [
      ...Array.from({ length: 9 }, (_, i) => hit('mydramalist', `Sunny Day ${i}`, 2010)),
      ...[hit('mydramalist', 'Taiyo', 2016), hit('mydramalist', 'Sun', 2016)],
    ];
    const found = async (year: number | null) =>
      (await candidates(s, 'sun', false, year)).hits.map((h) => `${h.title} ${h.year}`);
    // By a name we aren't told, but from that year: still before what only looks alike.
    expect((await found(2016)).slice(0, 2)).toEqual(['Sun 2016', 'Sun 1998']);
    expect((await found(2016)).indexOf('Taiyo 2016')).toBeLessThan(4);
    expect((await found(null)).slice(0, 2)).toEqual(['Sun 1998', 'Sun 2016']);
  });
});

describe('shows of the same name', () => {
  const show = (id: string, year: number, country: string, episodes: number): Details => ({
    ...{ source: 'tvmaze', id, title: 'Destiny', year, original: null, alts: [], poster: null },
    ...{ overview: null, series: true, anime: false, countries: [country], url: '' },
    ...{ endYear: null, status: null, tagline: null, rating: null, runtime: null, genres: [] },
    ...{ network: null, people: [], backdrop: null },
    episodes: Array.from({ length: episodes }, (_, i) => ({
      ...{ season: 1, episode: i + 1, name: null, overview: null, air: null, runtime: null },
      still: null,
    })),
  });
  const find = async (shows: Details[], more: Partial<Wanted>) => {
    const s = sources(async () => new Response('', { status: 404 }));
    s.tvmaze.search = async () => shows.map((d) => ({ ...d }));
    s.tvmaze.details = async (id) => shows.find((d) => d.id === id) ?? null;
    s.mydramalist.search = async () => [];
    const m = await findMatch(s, { ...wanted('Destiny'), lastEpisode: 9, ...more });
    return m && { id: m.details.id, unsure: m.unsure };
  };
  const [cn, jp] = [show('1', 2025, 'CN', 9), show('2', 2024, 'JP', 9)];

  it('goes by the language of the files', async () => {
    expect(await find([cn, jp], { spoken: 'jpn' })).toEqual({ id: '2', unsure: false });
    expect(await find([cn, jp], { spoken: 'chi' })).toEqual({ id: '1', unsure: false });
    expect(await find([cn, jp], { spoken: 'und' })).toMatchObject({ unsure: true });
  });
  it('goes by the number of episodes', async () => {
    const long = show('3', 2006, 'JP', 24);
    expect(await find([long, jp], { spoken: 'jpn' })).toEqual({ id: '2', unsure: false });
    expect(await find([long, jp], { lastEpisode: 5 })).toMatchObject({ unsure: true });
  });
  it('believes the year before the language', async () => {
    expect(await find([jp, cn], { spoken: 'jpn', year: 2025 })).toEqual({ id: '1', unsure: false });
  });
});
