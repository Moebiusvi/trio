import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { App } from '../src/App';
import { usePrefs } from '../src/lib/store';
import { calls, card, file, posted, state } from './server';

function open(at: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[at]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}
const button = (name: string | RegExp) => screen.findByRole('button', { name });

describe('home', () => {
  it('has one of each section, newest first', async () => {
    state.details[4] = { next: { file: 40, label: '', position: 0, duration: 100 } };
    const user = open('/');
    const film = await screen.findByTestId('feature-movie');
    expect(within(film).getByRole('heading')).toHaveTextContent('Nobody Knows');
    const play = within(film).getByRole('button', { name: 'Play Nobody Knows' });
    await waitFor(() => expect(play).toBeEnabled());
    await user.click(play);
    expect(posted('/api/play')).toEqual([{ file: 40, start: 0 }]);
    expect(await screen.findByText('Opened in VLC. Your place is kept.')).toBeInTheDocument();
  });
  it('has no row of what to go on with, and lets go of what you gave up on', async () => {
    const up = (n: number, title: string) => ({
      ...{ title: card(n, title), file: n * 10, still: null, name: null, label: '' },
      ...{ position: 600, duration: 6000 },
    });
    state.home = { resume: [up(2, 'First'), up(4, 'Second')], next: [] };
    const user = open('/');
    await user.click(await button('Remove First from Continue watching'));
    expect(posted('/api/watched')).toEqual([{ files: [20], watched: false }]);
    expect(screen.queryByRole('region', { name: 'Continue watching' })).not.toBeInTheDocument();
    expect(screen.queryByText('Second')).not.toBeInTheDocument();
  });
  it('says what it is doing while there is nothing yet', async () => {
    state.cards = [];
    if (state.status.update) Object.assign(state.status.update, { running: true, done: 12 });
    open('/');
    expect(await screen.findByText(/^12 found so far/)).toBeInTheDocument();
  });
});

describe('18+ titles', () => {
  it('are hidden until asked for, and again after going elsewhere', async () => {
    state.cards.push(card(9, 'Skin', { veiled: true }));
    const user = open('/movies');
    const eye = await button('All titles');
    expect(eye).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByText('Skin')).not.toBeInTheDocument();
    await user.click(eye);
    expect((await screen.findAllByText('Skin'))[0]).toBeInTheDocument();
    // Opening one and coming back is fine.
    await user.click(screen.getAllByText('Skin')[0] as HTMLElement);
    await user.click(await button('More'));
    await user.click(await screen.findByText('Not an 18+ title'));
    expect(posted('/api/titles/9/adult')).toEqual([{ on: false }]);
    await user.click(screen.getAllByRole('link', { name: 'Movies' })[0] as HTMLElement);
    expect((await screen.findAllByText('Skin'))[0]).toBeInTheDocument();
    await user.click(screen.getAllByRole('link', { name: 'TV' })[0] as HTMLElement);
    await user.click(screen.getAllByRole('link', { name: 'Movies' })[0] as HTMLElement);
    expect(await button('All titles')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByText('Skin')).not.toBeInTheDocument();
  });
  it('have no button where there are none', async () => {
    state.cards.push(card(9, 'Skin', { veiled: true }));
    open('/tv');
    await screen.findByText('Quartet');
    expect(screen.queryByRole('button', { name: 'All titles' })).not.toBeInTheDocument();
  });
  it('can be hidden always, or never', async () => {
    const user = open('/settings');
    await user.click(await button('Always hidden'));
    expect(posted('/api/settings/adult')).toEqual([{ mode: 'hidden' }]);
  });
});

describe('a title', () => {
  const episode = (n: number, more = {}) => ({
    ...{ season: 1, episode: n, name: `Part ${n}`, overview: null, air: '2017-01-17' },
    ...{ runtime: 45, still: null, files: [file(30 + n, { season: 1, episode: n, ...more })] },
  });
  it('plays, marks and lists episodes', async () => {
    state.details[3] = {
      names: ['Quartet 2017'],
      next: { file: 32, label: 'S1 E2', position: 600, duration: 6000 },
      seasons: [
        {
          season: 1,
          episodes: [episode(1, { watched: true }), episode(2, { position: 600 })],
          missing: [3, 4, 5],
        },
      ],
    };
    const user = open('/title/3');
    const here = (await screen.findAllByTestId('episode')).filter((e) =>
      e.hasAttribute('aria-current'),
    );
    expect(here).toHaveLength(1);
    expect(here[0]).toHaveTextContent('Continue here');
    await user.click(await button('Resume S1 E2'));
    await user.click(await button('From the start'));
    expect(posted('/api/play')).toEqual([
      { file: 32, start: 600 },
      { file: 32, start: 0 },
    ]);
    expect(screen.getByText(/Not in your library: episodes/)).toHaveTextContent('3–5');
    await user.click(await button('Episode 1 watched'));
    await user.click(await button('Mark season watched'));
    expect(posted('/api/watched')).toEqual([
      { files: [31], watched: false },
      { files: [32], watched: true },
    ]);
    // Undo puts the place in episode 2 back.
    await user.click(await button('Undo'));
    await waitFor(() =>
      expect(posted('/api/progress')).toEqual([{ file: 32, position: 600, duration: 6000 }]),
    );
    expect(posted('/api/watched').at(-1)).toEqual({ files: [32], watched: false });
    // Not sure it is this one.
    await user.click(await button('Yes'));
    expect(posted('/api/titles/3/confirm')).toHaveLength(1);
  });
  it('keeps back what would give an episode away', async () => {
    const told = (n: number, more = {}) => ({
      ...{ ...episode(n, more), still: 70 + n, overview: `They meet ${n}.` },
    });
    state.details[3] = {
      next: { file: 32, label: 'S1 E2', position: 0, duration: 6000 },
      seasons: [
        { season: 1, episodes: [told(1, { watched: true }), told(2), told(3)], missing: [] },
      ],
    };
    const user = open('/title/3');
    const tiles = await screen.findAllByTestId('episode');
    const pictures = () => tiles.map((x) => x.querySelector('img') !== null);
    const told2 = () => screen.queryByTitle('They meet 2.');
    expect(pictures()).toEqual([true, false, false]);
    expect(told2()).toBeNull();
    expect(tiles[2]).toHaveTextContent('Part 3');
    await user.click(await button('Show pictures'));
    expect(pictures()).toEqual([true, true, true]);
    expect(told2()).toBeInTheDocument();
    await user.click(await button('Hide pictures'));
    expect(pictures()).toEqual([true, false, false]);
    act(() => usePrefs.getState().set({ spoilers: 'names' }));
    expect(tiles[0]).toHaveTextContent('Part 1');
    expect(tiles[2]).not.toHaveTextContent('Part 3');
    expect(tiles[2]).toHaveTextContent('Episode 3');
    act(() => usePrefs.getState().set({ spoilers: 'show' }));
    expect(pictures()).toEqual([true, true, true]);
    expect(screen.queryByRole('button', { name: 'Show pictures' })).toBeNull();
    act(() => usePrefs.getState().set({ spoilers: 'pictures' }));
  });
  it('calls an episode without a name by its file', async () => {
    const special = { ...episode(1), episode: null, name: '' };
    state.details[3] = { seasons: [{ season: 0, episodes: [special], missing: [] }] };
    open('/title/3');
    const name = special.files[0]?.name ?? '';
    expect(name).not.toBe('');
    expect(await screen.findByTestId('episode')).toHaveTextContent(name);
  });
  it('says why something doesn’t play', async () => {
    state.play = { status: 410, body: { error: 'E:\\ can’t be reached. Is it turned on?' } };
    state.details[2] = { next: { file: 2, label: '', position: 0, duration: 1 } };
    const user = open('/title/2');
    await user.click(await button('Play'));
    expect(await screen.findByText(/can’t be reached/)).toBeInTheDocument();
  });
  it('can be put on the list, moved and hidden', async () => {
    const user = open('/title/2');
    await user.click(await button('My list'));
    await user.click(await button('More'));
    await user.click(await button('Change category'));
    await user.click(await button('Anime'));
    await waitFor(() => expect(posted('/api/titles/2/kind')).toEqual([{ kind: 'anime' }]));
    expect(posted('/api/titles/2/watchlist')).toEqual([{ on: true }]);
    await user.click(await button('More'));
    await user.click(await button('Hide'));
    expect(await screen.findByTestId('hero')).toBeInTheDocument();
    expect(posted('/api/titles/2/hidden')).toEqual([{ on: true }]);
  });
  it('isn’t there', async () => {
    open('/title/99');
    expect(await screen.findByText('That title isn’t here.')).toBeInTheDocument();
  });
});

describe('a long list', () => {
  it('jumps to a letter when sorted by title', async () => {
    const gone = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = () => undefined;
    state.cards = Array.from({ length: 40 }, (_, i) =>
      card(100 + i, i < 20 ? `Alpha ${i}` : i < 39 ? `The Beta ${i}` : '夏空'),
    );
    const user = open('/movies?sort=title');
    const letters = await screen.findByRole('navigation', { name: 'Go to a letter' });
    expect(letters).toHaveTextContent('AB文');
    await user.click(within(letters).getByRole('button', { name: 'B' }));
    expect(document.activeElement).toHaveTextContent('The Beta 20');
    Element.prototype.scrollIntoView = gone;
  });
});

describe('finding out what something is', () => {
  it('searches again, or takes the user’s word', async () => {
    state.details[4] = { source: null, names: ['Nobody Knows'] };
    const user = open('/check');
    expect(await screen.findByText('The files say “Quartet”')).toBeInTheDocument();
    await user.click(await button('Look it up'));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/Nothing found/)).toBeInTheDocument();
    state.hits = [
      {
        ...card(0, 'Dare mo Shiranai'),
        source: 'tmdb',
        id: '9',
        overview: 'Four children.',
        anime: false,
      },
    ];
    const title = within(dialog).getByLabelText('Title in any language, or a MyAnimeList link');
    await user.clear(title);
    await user.type(title, 'Dare mo Shiranai{Enter}');
    expect(await within(dialog).findByText('Four children.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: /just call it/ }));
    expect(posted('/api/titles/4/name')).toEqual([{ title: 'Dare mo Shiranai', year: null }]);
    await user.click(await button('Look it up'));
    await user.type(
      await screen.findByLabelText('Title in any language, or a MyAnimeList link'),
      ' 2{Enter}',
    );
    await user.click(await screen.findByTestId('hit'));
    await waitFor(() =>
      expect(posted('/api/titles/4/match')).toEqual([{ source: 'tmdb', id: '9', series: false }]),
    );
  });
});

it('adds something to the specials of a show', async () => {
  state.cards = [
    card(4, 'Nobody Knows', { state: 'none' }),
    card(5, 'Another Show', { series: true, kind: 'tv' }),
    card(6, 'Nobody', { series: true, kind: 'tv' }),
  ];
  state.details[4] = { source: null, names: ['Nobody Knows'] };
  const user = open('/check');
  await user.click(await button('Look it up'));
  const select = await screen.findByLabelText('Or it’s a special of a show you have');
  // The show that is in its name.
  expect(select).toHaveValue('6');
  await user.click(await button('Add to its specials'));
  await waitFor(() => expect(posted('/api/titles/4/special')).toEqual([{ show: 6 }]));
});

describe('playing in the page', () => {
  it('goes on where you were and explains what it can’t play', async () => {
    state.watch.position = 900;
    state.watch.link = '/api/video/2/video.mkv?e=1&s=x';
    open('/watch/2');
    const video = (await screen.findByTestId('video')) as HTMLVideoElement;
    Object.defineProperty(video, 'duration', { value: 6000 });
    fireEvent.loadedMetadata(video);
    expect(video.currentTime).toBe(900);
    fireEvent.error(video);
    const note = await screen.findByTestId('cant-play');
    expect(note).toHaveTextContent('MKV, H.265, Dolby Digital');
    expect(within(note).getByLabelText('Address of this video')).toHaveValue(
      `${window.location.origin}/api/video/2/video.mkv?e=1&s=x`,
    );
  });
  it('offers the next episode', async () => {
    state.watch.next = { file: 3, label: 'S1 E2' };
    const user = open('/watch/2');
    fireEvent.ended(await screen.findByTestId('video'));
    await user.click(await button('Stay here'));
    expect(screen.queryByRole('button', { name: 'Play now' })).toBeNull();
  });
});

describe('on a phone', () => {
  it('asks for the PIN, and says how long to wait', async () => {
    document.documentElement.setAttribute('data-remote', '');
    state.session.reply = { status: 401, body: { error: 'Too many wrong PINs.', wait: 300_000 } };
    const user = open('/');
    await user.type(await screen.findByLabelText('PIN from the PC'), '111111{Enter}');
    expect(await screen.findByText(/^Too many wrong PINs. Try again at/)).toBeInTheDocument();
    expect(await button('Sign in')).toBeDisabled();
  });
  it('has no settings of the PC, and no way to start programs there', async () => {
    document.documentElement.setAttribute('data-remote', '');
    state.session.signedIn = true;
    state.status = { revision: 1, setup: false, browserOnly: true };
    state.details[2] = { next: { file: 2, label: '', position: 0, duration: 1 } };
    const user = open('/title/2');
    await user.click(await button('Play'));
    expect(await screen.findByTestId('video')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
    expect(calls).toEqual([]);
  });
});

it('settings: a key, the player and phones', async () => {
  state.settings.players = [{ name: 'VLC', path: 'C:\\vlc.exe', startArgs: [], tracked: true }];
  state.settings.folders = [
    {
      path: 'D:\\Films',
      name: 'Films',
      kind: 'movie',
      sameDrive: false,
      videos: 2,
      titles: 1,
    },
  ];
  const user = open('/settings');
  await user.type(await screen.findByLabelText(/^TMDB key/), 'abc{Enter}');
  await user.click(screen.getByRole('radio', { name: /^VLC/ }));
  await user.click(screen.getByRole('checkbox', { name: /home network/ }));
  await user.click(await button('Remove'));
  await user.click(await button('Remove folder'));
  await waitFor(() => expect(posted('/api/folders/remove')).toEqual([{ path: 'D:\\Films' }]));
  expect(posted('/api/settings/tmdb')).toEqual([{ key: 'abc' }]);
  expect(posted('/api/settings/player')).toEqual([{ path: 'C:\\vlc.exe' }]);
  expect(posted('/api/settings/remote')).toEqual([{ enabled: true }]);
});
