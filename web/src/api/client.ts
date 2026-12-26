import { isRemote, useSession } from '../lib/store';
import type {
  AdultMode,
  Card,
  FolderCheck,
  FolderKind,
  FolderList,
  Home,
  Kind,
  PlayResult,
  SettingsState,
  SourceHit,
  Status,
  TitleDetail,
  Watch,
} from './types';

/** What the server answered instead of what was asked. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(url: string, body?: object): Promise<T> {
  let res: Response;
  try {
    res = await fetch(
      url,
      body && {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-trio': '1' },
        body: JSON.stringify(body),
      },
    );
  } catch {
    throw new Error(
      isRemote()
        ? 'Can’t reach the PC. Is it on, and is this device on your home Wi-Fi?'
        : 'Trio isn’t running. Start it again, then reload this page.',
    );
  }
  const json = (await res.json().catch(() => ({}))) as { error?: string };
  // The PIN was changed: ask for the new one.
  if (res.status === 401 && isRemote() && useSession.getState().signedIn) {
    useSession.setState({ signedIn: false, ended: true });
  }
  if (!res.ok) throw new ApiError(json.error ?? `Request failed (${res.status})`, res.status, json);
  return json as T;
}

type Done = { ok: true };

export const api = {
  status: () => request<Status>('/api/status'),
  titles: () => request<Card[]>('/api/titles'),
  home: () => request<Home>('/api/home'),
  title: (id: number) => request<TitleDetail>(`/api/titles/${id}`),
  watch: (file: number) => request<Watch>(`/api/watch/${file}`),

  play: (file: number, start: number) => request<PlayResult>('/api/play', { file, start }),
  reveal: (file: number) => request<Done>('/api/reveal', { file }),
  progress: (file: number, position: number, duration: number) =>
    request<Done>('/api/progress', { file, position, duration }),
  watched: (files: number[], watched: boolean) => request<Done>('/api/watched', { files, watched }),
  watchlist: (id: number, on: boolean) => request<Done>(`/api/titles/${id}/watchlist`, { on }),
  hide: (id: number, on: boolean) => request<Done>(`/api/titles/${id}/hidden`, { on }),
  adult: (id: number, on: boolean) => request<Done>(`/api/titles/${id}/adult`, { on }),
  kind: (id: number, kind: Kind) => request<Done>(`/api/titles/${id}/kind`, { kind }),
  confirm: (id: number) => request<Done>(`/api/titles/${id}/confirm`, {}),
  rename: (id: number, title: string, year: number | null) =>
    request<Done>(`/api/titles/${id}/name`, { title, year }),
  makeSpecial: (id: number, show: number) => request<Done>(`/api/titles/${id}/special`, { show }),
  searchSources: (q: string, series: boolean, year: string) =>
    request<{ hits: SourceHit[]; failed: string[] }>(
      `/api/search-sources?${new URLSearchParams({ q, series: series ? '1' : '0', year })}`,
    ),
  match: (id: number, hit: Pick<SourceHit, 'source' | 'id' | 'series'>) =>
    request<{ id: number }>(`/api/titles/${id}/match`, {
      source: hit.source,
      id: hit.id,
      series: hit.series,
    }),

  update: () => request<Done>('/api/update', {}),
  stopUpdate: () => request<Done>('/api/update/stop', {}),
  retry: () => request<Done>('/api/update/retry', {}),

  settings: () => request<SettingsState>('/api/settings'),
  listFolders: (path: string | null, nearest = false) =>
    request<FolderList>('/api/folders/list', { path, nearest }),
  checkFolder: (path: string) => request<FolderCheck>('/api/folders/check', { path }),
  addFolder: (f: { path: string; kind: FolderKind; sameDrive: boolean }) =>
    request<SettingsState>('/api/folders', f),
  changeFolder: (f: { path: string; kind?: FolderKind }) =>
    request<SettingsState>('/api/folders/change', f),
  removeFolder: (path: string) => request<SettingsState>('/api/folders/remove', { path }),
  player: (path: string | null, startArgs?: string[]) =>
    request<SettingsState>('/api/settings/player', { path, ...(startArgs ? { startArgs } : {}) }),
  tmdb: (key: string) => request<SettingsState>('/api/settings/tmdb', { key }),
  remote: (change: { enabled?: boolean; newPin?: true }) =>
    request<SettingsState>('/api/settings/remote', change),

  adultMode: (mode: AdultMode) => request<SettingsState>('/api/settings/adult', { mode }),

  packed: (on: boolean) => request<SettingsState>('/api/settings/packed', { on }),

  session: () => request<{ signedIn: boolean }>('/api/session'),
  signIn: (by: { pin: string } | { code: string }) =>
    request<{ signedIn: boolean }>('/api/session', by),
  signOut: () => request<{ signedIn: boolean }>('/api/session/end', {}),
};

/** Where a picture is. Widths: 240, 480, 1920. */
export const img = (id: number, size: 240 | 480 | 1920 | 'square' | 'triangle') =>
  `/img/${id}/${size}`;
