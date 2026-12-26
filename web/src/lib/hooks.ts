import { type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type RefObject,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from 'react';
import { useNavigate } from 'react-router';
import { api } from '../api/client';
import type { Card, Kind } from '../api/types';
import { isRemote, usePrefs, useToasts } from './store';
import { useVeil } from './veil';

/** What the library is doing. Checked every second while something runs, otherwise now and then. */
export function useStatus() {
  return useQuery({
    queryKey: ['status'],
    queryFn: api.status,
    refetchInterval: (q) =>
      isRemote()
        ? 15_000
        : q.state.data?.update?.running
          ? 1000
          : q.state.data?.playing
            ? 2000
            : 5000,
  });
}

export async function refresh(client: QueryClient): Promise<void> {
  const keys = ['titles', 'home', 'title', 'status', 'settings'];
  await Promise.all(keys.map((key) => client.invalidateQueries({ queryKey: [key] })));
}

/** Loads everything again when the library changed, whoever changed it. Mount once. */
export function useRefresh(): void {
  const client = useQueryClient();
  const revision = useStatus().data?.revision;
  const seen = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!revision) return;
    const before = seen.current;
    seen.current = revision;
    if (before && before !== revision) void refresh(client);
  }, [revision, client]);
}

const TITLES = { queryKey: ['titles'], queryFn: api.titles };
const everything = (cards: Card[]) => cards;
const unveiled = (cards: Card[]) => cards.filter((c) => !c.veiled);
/** All titles, without the 18+ ones unless those were asked for. */
export function useTitles() {
  const open = useVeil((s) => s.open !== null);
  return useQuery({ ...TITLES, select: open ? everything : unveiled });
}
/** Whether a section has 18+ titles to ask for. */
export const useHasVeiled = (kind: Kind) =>
  useQuery({ ...TITLES, select: (cards) => cards.some((c) => c.veiled && c.kind === kind) }).data ??
  false;
export const useHome = () => useQuery({ queryKey: ['home'], queryFn: api.home });
export const useTitle = (id: number | undefined) =>
  useQuery({
    queryKey: ['title', id],
    queryFn: () => api.title(id ?? 0),
    enabled: id !== undefined,
  });
export const useSettings = () => useQuery({ queryKey: ['settings'], queryFn: api.settings });

/** Does something, then loads what may have changed. Says so when it fails. */
export function useAction() {
  const client = useQueryClient();
  const show = useToasts((s) => s.show);
  return async (run: () => Promise<unknown>, done?: string): Promise<boolean> => {
    try {
      await run();
      await refresh(client);
      if (done) show(done);
      return true;
    } catch (err) {
      show(err instanceof Error ? err.message : String(err), true);
      return false;
    }
  };
}

interface Marked {
  id: number;
  watched: boolean;
  position: number;
  duration: number | null;
}

/** Marks videos as watched or not. Undo puts back what was marked before, and every place. */
export function useMark() {
  const act = useAction();
  const show = useToasts((s) => s.show);
  return async (files: Marked[], on: boolean, done?: string) => {
    const changed = files.filter((f) => f.watched !== on || (!on && f.position > 0));
    const ids = changed.map((f) => f.id);
    if (!ids.length || !(await act(() => api.watched(ids, on)))) return;
    const places = changed.filter((f) => !f.watched && f.position > 0);
    // One episode can be ticked again; a lost place or a whole season can't.
    if (!done && !places.length) return;
    const undo = async () => {
      const before = changed.filter((f) => f.watched).map((f) => f.id);
      const rest = changed.filter((f) => !f.watched).map((f) => f.id);
      if (before.length) await api.watched(before, true);
      if (rest.length) await api.watched(rest, false);
      for (const f of places) await api.progress(f.id, f.position, f.duration ?? 0);
    };
    show(done ?? (on ? 'Marked as watched' : 'Marked as not watched'), false, {
      label: 'Undo',
      run: () => void act(undo),
    });
  };
}

/** Plays in the user's own player, or on the page where there is none. */
export function usePlay() {
  const navigate = useNavigate();
  const client = useQueryClient();
  const browserOnly = useStatus().data?.browserOnly ?? isRemote();
  const show = useToasts((s) => s.show);
  return async (file: number, start: number) => {
    const here = () => navigate(`/watch/${file}${start ? '' : '?start=0'}`);
    if (browserOnly) return here();
    try {
      const { player, tracked } = await api.play(file, start);
      if (!player) return here();
      show(
        tracked
          ? `Opened in ${player}. Your place is kept.`
          : `Opened in ${player}. It can’t tell where you stop, so mark it as watched yourself.`,
      );
      await client.invalidateQueries({ queryKey: ['status'] });
    } catch (err) {
      show(err instanceof Error ? err.message : String(err), true);
    }
  };
}

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (changed) => {
      const m = window.matchMedia(query);
      m.addEventListener('change', changed);
      return () => m.removeEventListener('change', changed);
    },
    () => window.matchMedia(query).matches,
  );
}

export type World = Kind | 'home';

/** A phone's bars take the colour of the page. */
function paintBars(): void {
  const color = getComputedStyle(document.documentElement).getPropertyValue('--color-bg').trim();
  if (color) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color);
}

/** Applies dark or light to the page. */
export function useAppearance(): void {
  const theme = usePrefs((s) => s.theme);
  const light = useMediaQuery('(prefers-color-scheme: light)');
  const shown = theme === 'system' ? (light ? 'light' : 'dark') : theme;
  useEffect(() => {
    document.documentElement.dataset.theme = shown;
    paintBars();
  }, [shown]);
}

/** Every section has its own colours. Undefined: not known yet, so nothing changes. */
export function useWorld(world: World | undefined): void {
  useLayoutEffect(() => {
    if (!world) return;
    document.documentElement.dataset.world = world;
    paintBars();
  }, [world]);
}

/** Closes something that is open on a click outside it, or Escape. */
export function useDismiss(ref: RefObject<HTMLElement | null>, open: boolean, close: () => void) {
  const onClose = useEffectEvent(() => {
    // What has the focus is about to go: hand it back to the button that opened this.
    if (ref.current?.contains(document.activeElement)) {
      ref.current.querySelector<HTMLElement>('[aria-expanded]')?.focus();
    }
    close();
  });
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener('pointerdown', down);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', down);
      window.removeEventListener('keydown', key, true);
    };
  }, [open, ref]);
}
