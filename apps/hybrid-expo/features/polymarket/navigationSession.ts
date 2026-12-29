import { useCallback, useLayoutEffect, useSyncExternalStore } from 'react';
import type { WorldView } from './catalog/worldStories';

import type { Category } from './catalog/moreDirectory';

export function isPolymarketPreviewEnabled(): boolean {
  return process.env.EXPO_PUBLIC_POLYMARKET_PREVIEW === '1';
}

export const destinations = ['Discover', 'Sports', 'Crypto', 'Politics', 'World', 'More'] as const;
export type Destination = typeof destinations[number];

export interface BrowseState {
  personal?: { only?: string; origin: Pick<BrowseState, 'anchorId' | 'anchorIndex' | 'anchorOffset' | 'scrollY'> };
  league: string | null;
  sportsQuery?: string;
  electionSort?: 'By date' | 'By volume';
  electionOffice?: string;
  electionRace?: { id: string; origin: Pick<BrowseState, 'anchorId' | 'anchorIndex' | 'anchorOffset' | 'scrollY'> };
  leagueCount?: number;
  category?: Category;
  categoryPages?: number;
  politicsCalendar?: boolean;
  world?: WorldView;
  competitionKickoff?: number;
  localDate: string | null;
  segment: string | null;
  filters: readonly string[];
  carouselId: string | null;
  carouselIndex: number;
  anchorId: string | null;
  anchorIndex: number;
  anchorOffset: number;
  scrollY: number;
  showAllLive: boolean;
  showAllUpcoming: boolean;
  showAllMovers: boolean;
}

const empty: BrowseState = {
  league: null, localDate: null, segment: null, filters: [],
  carouselId: null, carouselIndex: 0, anchorId: null, anchorIndex: 0,
  anchorOffset: 0, scrollY: 0,
  showAllLive: false, showAllUpcoming: false, showAllMovers: false,
};

// Keep only browsing state across unmounts. Never serialize tickets, credentials
// or modal state. The router owns the actual detail and caller stack.
type Session = {
  wallet: string | null | undefined;
  destination: Destination;
  leagueReturn?: { origin: Destination; sports: BrowseState };
  pages: Partial<Record<Destination, BrowseState>>;
  directory?: BrowseState;
  categories?: Partial<Record<Category, BrowseState>>;
};

const initial: Session = { wallet: undefined, destination: 'Discover', pages: {} };
let session = initial;
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function publish(next: Session) {
  session = next;
  listeners.forEach(listener => listener());
}

export function resetNavigationSession() {
  publish({ ...initial, wallet: session.wallet });
}

export function nearestAnchor(ids: readonly string[], id: string | null, previous: number): number {
  const found = id === null ? -1 : ids.indexOf(id);
  return found >= 0 ? found : Math.max(0, Math.min(previous, ids.length - 1));
}

function withCategory(current: Session, category?: Category): Session {
  const page = current.pages.More ?? empty;
  const directory = page.category ? current.directory : page;
  const categories = { ...current.categories };
  if (page.category) categories[page.category] = page;
  const target = category ? categories[category] ?? { ...empty, category } : directory ?? empty;
  return { ...current, destination: 'More', directory, categories, pages: { ...current.pages, More: target } };
}

export function useNavigationSession(walletKey: string | null | undefined) {
  const snapshot = useCallback(
    () => walletKey !== undefined && session.wallet === walletKey ? session : initial,
    [walletKey],
  );
  const { destination, pages, leagueReturn } = useSyncExternalStore(subscribe, snapshot, snapshot);
  useLayoutEffect(() => {
    if (walletKey !== undefined && walletKey !== session.wallet) {
      publish({ ...initial, wallet: walletKey });
    }
  }, [walletKey]);

  const openCategory = useCallback((category?: Category) => {
    if (walletKey !== undefined && walletKey === session.wallet) publish(withCategory(session, category));
  }, [walletKey]);

  const select = useCallback((next: Destination) => {
    if (walletKey !== undefined && walletKey === session.wallet && session.destination !== next) {
      publish({ ...session, destination: next });
    }
  }, [walletKey]);

  const update = useCallback((patch: Partial<BrowseState>, page: Destination = destination) => {
    if (walletKey === undefined || walletKey !== session.wallet) return;
    const old = session.pages[page] ?? empty;
    if ((Object.keys(patch) as (keyof BrowseState)[]).every(key => Object.is(old[key], patch[key]))) return;
    publish({ ...session, pages: { ...session.pages, [page]: { ...old, ...patch } } });
  }, [destination, walletKey]);

  const enterLeague = useCallback((league: string, localDate: string | null = null, segment: string | null = null) => {
    if (walletKey === undefined || walletKey !== session.wallet) return;
    const sports = session.pages.Sports ?? empty;
    const leagueReturn = session.destination === 'Sports' && session.leagueReturn
      ? session.leagueReturn
      : { origin: session.destination, sports };
    publish({
      ...session, destination: 'Sports', leagueReturn,
      pages: { ...session.pages, Sports: { ...empty, league, localDate, segment } },
    });
  }, [walletKey]);

  const back = useCallback(() => {
    if (walletKey === undefined || walletKey !== session.wallet) return false;
    const current = session.pages.Sports;
    const world = session.pages.World?.world;
    const story = world?.trail?.at(-1);
    const personal = session.pages[session.destination]?.personal;
    if (personal) {
      update({ personal: undefined, ...personal.origin }, session.destination);
    } else if (session.destination === 'World' && story) {
      update({ world: { ...world, trail: world?.trail?.slice(0, -1) }, ...story.origin }, 'World');
    } else if (session.destination === 'World' && world?.tab === 'Map' && (world.query != null || world.country)) {
      update({ world: { ...world, query: undefined, country: undefined }, scrollY: 0,
        anchorId: null, anchorIndex: 0, anchorOffset: 0 }, 'World');
    } else if (session.destination === 'World' && world?.tab && world.tab !== 'Overview') {
      update({ world: { ...world, tab: 'Overview' }, scrollY: 0, anchorId: null, anchorIndex: 0, anchorOffset: 0 }, 'World');
    } else if (session.destination === 'More' && session.pages.More?.category) {
      publish(withCategory(session));
    } else if (session.destination === 'Politics' && session.pages.Politics?.electionRace) {
      update({ electionRace: undefined, ...session.pages.Politics.electionRace.origin }, 'Politics');
    } else if (session.destination === 'Politics' && session.pages.Politics?.politicsCalendar) {
      update({ politicsCalendar: false, scrollY: 0, anchorId: null, anchorIndex: 0, anchorOffset: 0 }, 'Politics');
    } else if (session.destination === 'Sports' && current?.segment && !current.league) {
      update({ segment: null, scrollY: 0, anchorId: null, anchorIndex: 0, anchorOffset: 0 }, 'Sports');
    } else if (session.destination === 'Sports' && !current?.league && current?.filters.length) {
      update({ filters: [], scrollY: 0, anchorId: null, anchorIndex: 0, anchorOffset: 0 }, 'Sports');
    } else if (session.destination === 'Sports' && session.leagueReturn) {
      const { origin, sports } = session.leagueReturn;
      publish({ ...session, destination: origin, leagueReturn: undefined, pages: { ...session.pages, Sports: sports } });
    } else if (session.pages[session.destination]?.league) {
      update({ league: null, scrollY: 0, anchorId: null, anchorIndex: 0, anchorOffset: 0 }, session.destination);
    } else if (session.destination !== 'Discover') {
      select('Discover');
    } else {
      return false;
    }
    return true;
  }, [walletKey, select, update]);
  return { destination, moreCategory: pages.More?.category, state: pages[destination] ?? empty, select, update, back, enterLeague, openCategory, leagueOrigin: leagueReturn?.origin ?? null };
}
