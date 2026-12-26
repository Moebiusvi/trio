/** What this browser knows by itself. What comes from the server is in hooks.ts. */
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type Theme = 'dark' | 'light' | 'system';
export type EpisodeView = 'pictures' | 'list';
/** What is kept back of episodes that weren't watched yet: pictures, names as well, or nothing. */
export type Spoilers = 'pictures' | 'names' | 'show';

const CHOICES = {
  theme: 'dark' as Theme,
  /** Null: pictures, or a list when there are many. */
  episodes: null as EpisodeView | null,
  spoilers: 'pictures' as Spoilers,
};
type Choices = typeof CHOICES;

/** Stays when the browser is closed. */
export const usePrefs = create<Choices & { set: (change: Partial<Choices>) => void }>()(
  persist((set) => ({ ...CHOICES, set: (change) => set(change) }), { name: 'trio', version: 1 }),
);

/** This is a phone or tablet: the server for those puts a mark on the page. */
export const isRemote = (): boolean => 'remote' in document.documentElement.dataset;

export const useSession = create(() => ({
  /** Null as long as that isn't known. */
  signedIn: null as boolean | null,
  /** It was signed in, until the PC put an end to that. */
  ended: false,
}));

/** A short message at the bottom of the page. */
export interface Toast {
  id: number;
  text: string;
  error: boolean;
  action?: { label: string; run: () => void };
}

const AT_ONCE = 3;
let made = 0;

export const useToasts = create<{
  items: Toast[];
  /** How many dialogs are open. The page is behind those, so the messages go in front in them. */
  dialogs: number;
  show: (text: string, error?: boolean, action?: Toast['action']) => void;
  dismiss: (id: number) => void;
}>()((set, get) => ({
  items: [],
  dialogs: 0,
  show(text, error = false, action) {
    const toast: Toast = { id: ++made, text, error };
    if (action) toast.action = action;
    set({ items: [...get().items.slice(1 - AT_ONCE), toast] });
  },
  dismiss(id) {
    set({ items: get().items.filter((t) => t.id !== id) });
  },
}));
