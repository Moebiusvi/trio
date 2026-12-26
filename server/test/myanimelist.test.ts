import { describe, expect, it } from 'vitest';
import { linkedId, MyAnimeList, readAnime } from '../src/meta/myanimelist.js';
import type { FetchLike } from '../src/meta/types.js';

const CDN = 'https://cdn.myanimelist.net';
const field = (name: string, value: string) =>
  `<div class="spaceit_pad"><span class="dark_text">${name}:</span> ${value}\n</div>`;
const PAGE = `<meta property="og:title" content="Umi no Memorial">
  <meta property="og:image" content="${CDN}/images/anime/6/4.jpg">
  ${field('Japanese', '海のメモリアル')}${field('English', 'Sea Girl&#039;s Memorial')}
  ${field('Episodes', '5')}${field('Status', 'Finished Airing')}
  ${field('Aired', 'Aug 7, 1998 to May 21, 1999')}${field('Producers', 'None found, <a>add some</a>')}
  ${field('Studios', '<a href="/x">Toei</a>')}
  ${field('Genre', '<span itemprop="genre" style="display: none">Romance</span><a>Romance</a>')}
  ${field('Duration', '1 hr. 30 min. per ep.')}
  <span itemprop="ratingValue" class="score-label">7.39</span>
  <p itemprop="description">A summary of each season.<br />
  <br />
  [Written by MAL Rewrite]</p>
  <h2>Characters</h2><div class="detail-characters-list clearfix">
  <h3 class="h3_characters_voice_actors"><a href="/character/1/U">Tsuki, Umi</a></h3>
  <a href="https://myanimelist.net/people/9/A">Mori, Aki</a><small>Japanese</small>
  <img data-src="${CDN}/r/42x62/images/voiceactors/3/8.jpg?s=1" /></div><h2>Staff</h2>`;
const item = (id: number, name: string, media_type: string) => ({
  ...{ id, type: 'anime', name, image_url: `${CDN}/r/116x180/images/anime/6/${id}.jpg?s=2` },
  payload: { media_type, start_year: 1998 },
});
const web: FetchLike = async (input) => {
  const url = new URL(String(input));
  if (url.pathname === '/anime/8756') return new Response(PAGE);
  if (url.pathname !== '/search/prefix.json') return new Response('', { status: 404 });
  const items = [item(1, 'Umi', 'TV'), item(2, 'Umi no Memorial', 'OVA'), item(3, 'Film', 'Movie')];
  return Response.json({ categories: [{ type: 'anime', items }] });
};

describe('MyAnimeList', () => {
  const site = new MyAnimeList(web);
  it('reads a page', () => {
    expect(readAnime(PAGE, '8756', true)).toMatchObject({
      ...{ title: 'Umi no Memorial', original: '海のメモリアル', alts: ["Sea Girl's Memorial"] },
      ...{ year: 1998, endYear: 1999, runtime: 90, rating: 7.39, network: 'Toei', adult: false },
      ...{ overview: 'A summary of each season.', genres: ['Romance'], status: 'Ended' },
      poster: `${CDN}/images/anime/6/4l.jpg`,
      people: [{ name: 'Aki Mori', role: 'Umi Tsuki', img: `${CDN}/images/voiceactors/3/8.jpg` }],
    });
    expect(readAnime('<title>Busy</title>', '1', true)).toBeNull();
  });
  it('searches by name, for films or for series', async () => {
    const ids = async (series: boolean) => (await site.search('Umi', series)).map((h) => h.id);
    expect(await ids(true)).toEqual(['1', '2']);
    expect(await ids(false)).toEqual(['2', '3']);
    expect((await site.search('Umi', true))[1]?.poster).toBe(`${CDN}/images/anime/6/2.jpg`);
  });
  it('takes a link', async () => {
    const link = 'https://myanimelist.net/anime/8756/Umi_no_Memorial';
    expect(linkedId(link)).toBe('8756');
    expect(linkedId('https://example.com/anime/8756')).toBeNull();
    expect(await site.search(link, true)).toMatchObject([{ id: '8756', series: true }]);
  });
});
