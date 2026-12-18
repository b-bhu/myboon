import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'expo-router';
import { eligibleActionKinds, type TimelineUpdate } from '@myboon/shared/latest-updates';
import { destinationPath, exploring, shortcuts, type Destinations } from './latest-destination-model';
import { storyHref } from './feed-stories';
import { postAssets, sampleTimeline } from './timeline';
import { readFeed } from './use-replay';

type Group = 'story' | 'phoenix' | 'jupiter';
type Result = Destinations & { entitySlug?: string | null };
type Status = Result | 'failed' | 'loading' | null;
const names = { phoenix: 'Phoenix', spot: 'Spot', swap: 'Wallet Swap' } as const;

function destinations(post: TimelineUpdate) {
  const assets = postAssets(post);
  // Do not let a slow or failed venue check decide which asset wins.
  function unique(group: Group) {
    if (group === 'story') return;
    const matches = assets.filter(a => eligibleActionKinds(a.assetKey).some(kind =>
      a.actions.includes(kind) && (kind === 'perps' ? group === 'phoenix' : group === 'jupiter')));
    const [asset] = matches;
    if (asset && matches.length === 1 && assets.filter(a => a.assetKey === asset.assetKey).length === 1) return asset;
  }

  const groups = (['story', 'phoenix', 'jupiter'] as const).filter(g => g === 'story' || unique(g));
  const path = (group: Group) => destinationPath('update', post.id, unique(group)?.assetKey, [group]);
  function links(group: Group, data: Status) {
    if (!data || typeof data === 'string' || data.failed.includes(group)
      || (data.entitySlug != null && data.entitySlug !== post.entitySlug)) return [];
    if (group === 'story') {
      const story = exploring(post.entitySlug, undefined, { ...data, related: data.related.filter(Boolean) })
        .find(r => r.kind === 'story');
      return story ? [{ app: 'story' as const, name: 'Story', caption: post.entityName,
        route: storyHref(story.id), identity: story.id, group }] : [];
    }
    const asset = unique(group);
    if (!asset) return [];
    const actions = data.actions.filter(a => a && ['spot', 'swap', 'perps'].includes(a.kind));
    const exact = shortcuts(asset, { ...data, actions });
    return (['phoenix', 'spot', 'swap'] as const).flatMap(app => {
      const link = exact.find(a => a.group === group && a.app === app);
      const kind = app === 'phoenix' ? 'perps' : app;
      if (!link || actions.filter(a => a.kind === kind).length !== 1) return [];
      const caption = app === 'phoenix' ? asset.symbol + '-PERP'
        : app === 'spot' ? asset.symbol + ' spot' : 'To ' + asset.symbol;
      return [{ ...link, group, app, name: names[app], caption }];
    });
  }
  return { groups, path, links };
}

export function useLatestLinks(post: TimelineUpdate, active: boolean) {
  const router = useRouter();
  const { groups, path, links } = useMemo(() => destinations(post), [post]);
  const [results, setResults] = useState<Partial<Record<Group, Status>>>({});
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const previous = useRef<TimelineUpdate | null>(null);
  const opening = useRef(false);
  const request = useRef<AbortController | null>(null);

  const load = useCallback(async (group: Group, controller: AbortController, recheck = false) => {
    if (controller.signal.aborted) return null;
    if (!recheck) setResults(prev => ({ ...prev, [group]: 'loading' }));
    let data: Status;
    try {
      data = await readFeed<Result>(path(group), controller.signal);
      if (data && (!Array.isArray(data.actions) || !Array.isArray(data.related)
        || !Array.isArray(data.failed) || data.failed.includes(group))) data = 'failed';
    } catch { data = 'failed'; }
    if (controller.signal.aborted) return null;
    setResults(prev => ({ ...prev, [group]: data }));
    return data;
  }, [path]);

  useLayoutEffect(() => {
    opening.current = false;
    setBusy(false);
    setNotice('');
    const returning = previous.current === post;
    if (!returning) setResults({});
    if (!active || sampleTimeline) return;
    previous.current = post;
    const controller = new AbortController();
    request.current = controller;
    if (returning) setBusy(true);
    void Promise.all(groups.map(group => load(group, controller, returning))).then(() => {
      if (!controller.signal.aborted && !opening.current) setBusy(false);
    });
    return () => controller.abort();
  }, [active, post, groups, load]);

  const controller = request.current;
  async function open(target: ReturnType<typeof links>[number]) {
    if (!controller || controller.signal.aborted || opening.current || busy) return;
    opening.current = true;
    setBusy(true);
    setNotice('');
    const next = await load(target.group, controller, true);
    if (controller.signal.aborted) return;
    if (links(target.group, next).some(item => item.identity === target.identity)) {
      try { router.push(target.route); return; }
      catch { setNotice('Could not open. Tap again to retry.'); }
    } else if (next !== 'failed') setNotice('This destination is no longer available.');
    opening.current = false;
    setBusy(false);
  }
  return {
    story: links('story', results.story ?? null)[0],
    actions: [...links('phoenix', results.phoenix ?? null), ...links('jupiter', results.jupiter ?? null)],
    loading: groups.some(g => results[g] === 'loading'),
    failed: groups.filter(g => results[g] === 'failed'),
    retry: (group: Group) => controller && load(group, controller),
    open, notice, busy,
  };
}
