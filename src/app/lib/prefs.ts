import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export interface Trip { net: string; from: string; to: string }
export type Theme = 'auto' | 'light' | 'dark';
interface Prefs {
  theme: Theme; lang: string; favourites: string[]; recents: string[]; stepFree: boolean; /** Recent journeys, newest first. Stored in this browser only. */ trips: Trip[];
  setTheme(t: Theme): void; setLang(l: string): void; toggleFavourite(id: string): void; visit(id: string): void; setStepFree(v: boolean): void; travelled(t: Trip): void; clearTrips(): void;
}
export const usePrefs = create<Prefs>()(persist((set) => ({
  theme: 'auto', lang: 'en', favourites: [], recents: [], stepFree: false, trips: [],
  travelled: (t) => set((s) => { const k = (x: Trip) => `${x.net}|${x.from}|${x.to}`; return s.trips[0] && k(s.trips[0]) === k(t) ? s : { trips: [t, ...s.trips.filter((x) => k(x) !== k(t))].slice(0, 30) }; }), clearTrips: () => set({ trips: [] }),
  setTheme: (theme) => set({ theme }), setLang: (lang) => set({ lang }), setStepFree: (stepFree) => set({ stepFree }),
  toggleFavourite: (id) => set((s) => ({ favourites: s.favourites.includes(id) ? s.favourites.filter((x) => x !== id) : [id, ...s.favourites] })),
  visit: (id) => set((s) => (s.recents[0] === id ? s : { recents: [id, ...s.recents.filter((x) => x !== id)].slice(0, 6) })),
}), { name: 'nox-urban-rail' }));

export function useMedia(q: string): boolean {
  const [m, set] = useState(() => matchMedia(q).matches);
  useEffect(() => { const l = matchMedia(q), f = () => set(l.matches); f(); l.addEventListener('change', f); return () => l.removeEventListener('change', f); }, [q]);
  return m;
}
export const useIsMobile = () => useMedia('(max-width: 760px)');
export function useDark(): boolean {
  const t = usePrefs((s) => s.theme), sys = useMedia('(prefers-color-scheme: dark)');
  return t === 'dark' || (t === 'auto' && sys);
}
export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
