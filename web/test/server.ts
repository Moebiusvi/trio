/** The server, as the app sees it: a few titles, and a list of what it was asked to do. */
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import type {
  Card,
  FileInfo,
  Home,
  SettingsState,
  SourceHit,
  Status,
  TitleDetail,
  Watch,
} from '../src/api/types';

export const card = (id: number, title: string, more: Partial<Card> = {}): Card => ({
  ...{ id, title, kind: 'movie', series: false, state: 'matched', original: null, alts: [] },
  ...{ year: 2000 + id, endYear: null, rating: 7, runtime: 100, genres: ['Drama'] },
  ...{ countries: ['JP'], network: null, people: [], poster: null, backdrop: null, color: null },
  ...{ added: id, width: 1920, hdr: null, episodes: 1, watched: 0, progress: null },
  ...{ watchlist: false, veiled: false, ...more },
});
export const file = (id: number, more: Partial<FileInfo> = {}): FileInfo => ({
  ...{ id, season: null, episode: null, episodeEnd: null, label: null, name: `${id}.mkv` },
  ...{ folder: null, size: 4e9, added: 1, duration: 6000, width: 1920, height: 1080 },
  ...{ vcodec: 'hevc', acodec: 'ac3', channels: 6, hdr: null, audio: [], subs: [] },
  ...{ position: 0, watched: false, at: null, ...more },
});
export const detail = (c: Card, more: Partial<TitleDetail> = {}): TitleDetail => {
  const { people: _, veiled: adult, ...rest } = c;
  return {
    ...rest,
    adult,
    ...{ overview: `About ${c.title}.`, tagline: null, status: null, source: 'tmdb' },
    ...{ url: 'https://www.themoviedb.org/movie/1', names: [c.title], cast: [] },
    ...{ files: [file(c.id)], seasons: [], next: null, ...more },
  };
};

export const calls: { url: string; body: unknown }[] = [];
export const posted = (url: string) => calls.filter((c) => c.url === url).map((c) => c.body);

export const state = {
  status: {} as Status,
  cards: [] as Card[],
  home: { resume: [], next: [] } as Home,
  details: {} as Record<number, Partial<TitleDetail>>,
  hits: [] as SourceHit[],
  watch: {} as Watch,
  settings: {} as SettingsState,
  play: { status: 200, body: {} as object },
  session: { signedIn: false, reply: { status: 200, body: { signedIn: true } as object } },
};

export function reset(): void {
  calls.length = 0;
  Object.assign(state, {
    status: {
      ...{ revision: 1, setup: false, hasTmdb: true, browserOnly: false, unsure: 1, playing: null },
      update: {
        ...{ running: false, step: null, done: 0, total: 0, current: null, stopping: false },
        ...{ finishedAt: null, summary: null, problems: [] },
      },
    },
    cards: [
      card(1, 'The Thin Man', { year: 1934, genres: ['Comedy', 'Crime'], countries: ['US'] }),
      card(2, 'Tampopo', { original: 'タンポポ', people: ['Ken Watanabe'], rating: 8 }),
      card(3, 'Quartet', { kind: 'tv', series: true, episodes: 4, watched: 1, state: 'unsure' }),
      card(4, 'Nobody Knows', { state: 'none' }),
    ],
    home: { resume: [], next: [] },
    details: {},
    hits: [],
    play: { status: 200, body: { player: 'VLC', tracked: true } },
    session: { signedIn: false, reply: { status: 200, body: { signedIn: true } } },
    settings: {
      ...{ folders: [], dataDir: 'C:\\data', players: [], defaultPlayer: null, hidden: [] },
      player: { path: null, args: [], startArgs: [] },
      adult: 'ask',
      packed: false,
      tmdb: { set: false, fromEnvironment: false },
      remote: {
        enabled: false,
        running: false,
        error: null,
        pin: '123456',
        addresses: [],
        code: null,
      },
    },
    watch: {
      ...{ file: 2, title: { id: 2, title: 'Tampopo', backdrop: null, color: null } },
      ...{ label: null, name: null, position: 0, duration: 6000, url: '/api/video/2' },
      ...{ link: null, vcodec: 'hevc', acodec: 'ac3', container: 'mkv', subtitles: [], next: null },
    },
  });
}
reset();

const find = (id: unknown) => state.cards.find((c) => c.id === Number(id));

export const server = setupServer(
  http.get('/api/status', () => HttpResponse.json(state.status)),
  http.get('/api/titles', () => HttpResponse.json(state.cards)),
  http.get('/api/home', () => HttpResponse.json(state.home)),
  http.get('/api/titles/:id', ({ params }) => {
    const c = find(params.id);
    return c
      ? HttpResponse.json(detail(c, state.details[c.id]))
      : HttpResponse.json({ error: 'That title isn’t here.' }, { status: 404 });
  }),
  http.get('/api/watch/:file', () => HttpResponse.json(state.watch)),
  http.get('/api/video/:file', () => new HttpResponse('x', { status: 206 })),
  http.get('/api/settings', () => HttpResponse.json(state.settings)),
  http.get('/api/search-sources', ({ request }) => {
    calls.push({ url: '/api/search-sources', body: new URL(request.url).searchParams.get('q') });
    return HttpResponse.json({ hits: state.hits, failed: [] });
  }),
  http.get('/api/session', () => HttpResponse.json({ signedIn: state.session.signedIn })),
  http.post('*', async ({ request }) => {
    const url = new URL(request.url).pathname;
    calls.push({ url, body: await request.json() });
    if (request.headers.get('x-trio') !== '1') return new HttpResponse('', { status: 403 });
    if (url === '/api/play')
      return HttpResponse.json(state.play.body, { status: state.play.status });
    if (url === '/api/session') {
      const { reply } = state.session;
      return HttpResponse.json(reply.body, { status: reply.status });
    }
    if (url.endsWith('/match')) return HttpResponse.json({ id: Number(url.split('/')[3]) });
    if (url.startsWith('/api/settings')) return HttpResponse.json(state.settings);
    return HttpResponse.json({ ok: true });
  }),
);
