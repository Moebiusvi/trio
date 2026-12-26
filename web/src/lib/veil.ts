/** 18+ titles stay out of sight until they are asked for, and go again by themselves. */
import { useEffect } from 'react';
import { useLocation } from 'react-router';
import { create } from 'zustand';

const HOUR = 60 * 60_000;

interface Veil {
  /** The section they were asked for in, like "/movies". Not remembered: reloading hides them. */
  open: string | null;
  lift: (section: string) => void;
  drop: () => void;
}

let timer: ReturnType<typeof setTimeout> | undefined;
export const useVeil = create<Veil>()((set) => ({
  open: null,
  lift: (section) => {
    clearTimeout(timer);
    // For when someone walks away from it.
    timer = setTimeout(() => set({ open: null }), HOUR);
    set({ open: section });
  },
  drop: () => {
    clearTimeout(timer);
    set({ open: null });
  },
}));

/** Looking at one of them and coming back is fine; going anywhere else hides them. Mount once. */
export function useVeilDrops(): void {
  const { pathname } = useLocation();
  const { open, drop } = useVeil();
  const stays = open === pathname || /^\/(?:title|watch|search)(?:\/|$)/.test(pathname);
  useEffect(() => {
    if (open && !stays) drop();
  }, [open, stays, drop]);
}
