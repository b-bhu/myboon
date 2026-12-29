import { validDrawing } from './market-chart.drawings';
import { compatibleStudies, lowerStudy, parameters, studyNames } from './market-chart.indicators';
import { validIntervals } from './market-chart.interval';
import { validLevels } from './market-chart.levels';
import type { LevelVisibility, MarketChartMode, MarketDrawing, MarketDrawingKind, MarketInterval,
  MarketLevel, MarketStudy, MarketStudyId } from './market-chart.types';

export type Scope = 'user' | 'venue' | 'instrument';
export interface Identity {
  user?: string;
  venue?: string;
  instrument?: string;
  layout?: string;
}
export interface Preferences {
  mode?: MarketChartMode;
  auto?: boolean;
  studies?: readonly MarketStudy[];
  interval?: string;
  visibility?: LevelVisibility;
  panelHeight?: number;
  drawings?: readonly MarketDrawing[];
}
export interface Capabilities {
  mode?: boolean;
  auto?: boolean;
  studies?: readonly MarketStudyId[];
  points?: boolean;
  volume?: boolean;
  intervals?: readonly MarketInterval[];
  levels?: readonly MarketLevel[];
  drawings?: readonly MarketDrawingKind[];
}
export interface Fields extends Omit<Preferences, 'panelHeight'> {
  layouts?: Readonly<Record<string, number>>;
}
const id = (x: unknown): x is string => typeof x === 'string' && !!x.trim();
const object = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
export function preferenceKey(scope: Scope | 'index' | 'cleanup', { user, venue, instrument }: Identity) {
  const parts = scope === 'instrument' ? [user, venue, instrument] : scope === 'venue' ? [user, venue] : [user];
  return parts.every(id) ? JSON.stringify(['market-chart', 2, scope, ...parts]) : undefined;
}
export function owned(key: unknown, user: string) {
  if (typeof key !== 'string') return false;
  const tuple = JSON.parse(key);
  if (!Array.isArray(tuple)) return false;
  const [, , scope, owner, venue, instrument] = tuple;
  return owner === user && ['user', 'venue', 'instrument'].includes(scope) &&
    key === preferenceKey(scope, { user, venue, instrument });
}

function drawings(input: readonly MarketDrawing[]) {
  const seen = new Set<string>();
  return input.filter(validDrawing).filter(d => {
    if (seen.has(d.id)) return false;
    seen.add(d.id);
    return true;
  }).map(({ id, kind, anchors }) => ({ id, kind, anchors: anchors.map(({ timeMs, value }) => ({ timeMs, value })) }));
}
function studies(input: readonly MarketStudy[]) {
  const result: MarketStudy[] = [];
  for (const item of input) {
    if (!id(item?.id) || !Object.hasOwn(studyNames, item.id) || !object(item.parameters)) continue;
    const key = item.id as MarketStudyId;
    const values = parameters(key, item.parameters);
    if (Object.entries(item.parameters).some(([k, v]) => !Object.hasOwn(values, k) || values[k] !== v) ||
        (key === 'macd' && values.fast >= values.slow)) continue;
    if (!result.some(s => s.id === key || (lowerStudy(key) && lowerStudy(s.id)))) {
      result.push({ id: key, parameters: values });
    }
  }
  return result;
}

function entries(input: unknown, accept: (v: unknown) => boolean) {
  return object(input) ? Object.fromEntries(Object.entries(input).filter(([k, v]) => id(k) && accept(v))) : undefined;
}
export function decode(scope: Scope, raw: string | null): Fields | 'unsupported' {
  if (raw === null) return {};
  const data = JSON.parse(raw);
  if (!object(data) || typeof data.version !== 'number' || !Number.isInteger(data.version)) throw Error('Invalid chart record');
  if (data.version > 2) return 'unsupported';
  if (data.version !== 2) throw Error('Invalid chart version');
  const fields: Fields = {};
  if (scope === 'user') {
    if (data.mode === 'candles' || data.mode === 'line') fields.mode = data.mode;
    if (typeof data.auto === 'boolean') fields.auto = data.auto;
  } else if (scope === 'instrument') {
    if (Array.isArray(data.drawings)) {
      const valid = drawings(data.drawings);
      if (valid.length || !data.drawings.length) fields.drawings = valid;
    }
  } else {
    if (id(data.interval)) fields.interval = data.interval;
    if (Array.isArray(data.studies)) {
      const valid = studies(data.studies);
      if (valid.length || !data.studies.length) fields.studies = valid;
    }
    fields.visibility = entries(data.visibility, v => typeof v === 'boolean') as LevelVisibility | undefined;
    fields.layouts = entries(data.layouts, Number.isFinite) as Fields['layouts'];
  }
  return fields;
}

export function visibleDrawings(allowed: Capabilities['drawings'], records: Preferences['drawings']) {
  return drawings(records ?? []).filter(d => allowed?.includes(d.kind));
}

export function project(c: Capabilities, layout: string | undefined, defaults: Preferences, overrides: Preferences,
  user: Fields, venue: Fields) {
  const visible = compatibleStudies(!!c.points, !!c.volume, c.studies);
  const levels = validLevels(c.levels);
  const intervals = validIntervals(c.intervals);
  const preferred = [overrides.interval, venue.interval, defaults.interval].find(x => intervals.some(i => i.id === x));
  const height = id(layout) ? venue.layouts?.[layout] : undefined;
  return {
    mode: c.points ? 'line' : overrides.mode ?? (c.mode ? user.mode : undefined) ?? defaults.mode,
    auto: overrides.auto ?? (c.auto ? user.auto : undefined) ?? defaults.auto,
    interval: preferred,
    panelHeight: [overrides.panelHeight, height, defaults.panelHeight].find(Number.isFinite),
    visibility: Object.fromEntries(levels.flatMap(({ id }) => {
      const value = overrides.visibility?.[id] ?? venue.visibility?.[id] ?? defaults.visibility?.[id];
      return typeof value === 'boolean' ? [[id, value]] : [];
    })),
    studies: studies(overrides.studies ?? venue.studies ?? defaults.studies ?? []).filter(s => visible.includes(s.id as MarketStudyId)),
  };
}

// Replay only the touched entries over a late read. Hidden tools remain in the stored record.
export type Patch = (base: Fields) => Fields;
export function patches(c: Capabilities, layout: string | undefined, current: Preferences, next: Preferences) {
  const changes: Partial<Record<Scope, Patch>> = {};
  const user: Fields = {};
  if (c.mode && !c.points && (next.mode === 'line' || next.mode === 'candles')) user.mode = next.mode;
  if (c.auto && typeof next.auto === 'boolean') user.auto = next.auto;
  if (Object.keys(user).length) changes.user = base => ({ ...base, ...user });
  const interval = validIntervals(c.intervals).find(i => i.id === next.interval)?.id;
  const levels = validLevels(c.levels).flatMap(({ id }) => {
    const value = next.visibility?.[id];
    return typeof value === 'boolean' && value !== (current.visibility?.[id] ?? true) ? [[id, value]] : [];
  });
  const height = next.panelHeight;
  const allowed = compatibleStudies(!!c.points, !!c.volume, c.studies);
  const selected = next.studies && allowed.length ? studies(next.studies.filter(s => allowed.includes(s?.id as MarketStudyId))) : undefined;
  if (interval || levels.length || selected || (id(layout) && Number.isFinite(height))) {
    changes.venue = base => {
      const result = { ...base };
      if (interval) result.interval = interval;
      if (levels.length) result.visibility = { ...base.visibility, ...Object.fromEntries(levels) };
      if (id(layout) && height !== undefined && Number.isFinite(height)) result.layouts = { ...base.layouts, [layout]: height };
      if (selected) result.studies = [...selected, ...(base.studies ?? []).filter(s =>
        !allowed.includes(s.id as MarketStudyId) && !(lowerStudy(s.id) && selected.some(v => lowerStudy(v.id))))];
      return result;
    };
  }
  if (next.drawings && c.drawings?.length) {
    const allowed = [...c.drawings];
    const selected = visibleDrawings(allowed, next.drawings);
    changes.instrument = base => {
      // Resolve against the actual base on every replay, including a late read.
      // Hidden shapes own their IDs. Reserve all incoming IDs before renaming
      // collisions so a replacement never takes another visible shape's ID.
      const hidden = (base.drawings ?? []).filter(d => !allowed.includes(d.kind as MarketDrawingKind));
      if (!hidden.length) return { drawings: selected };
      const protectedIds = new Set(hidden.map(d => d.id));
      const reserved = new Set([...protectedIds, ...selected.map(d => d.id)]);
      const visible = selected.map(d => {
        if (!protectedIds.has(d.id)) return d;
        let suffix = 1;
        let id: string;
        do { id = d.id + '-' + suffix++; } while (reserved.has(id));
        reserved.add(id);
        return { ...d, id };
      });
      return { drawings: [...visible, ...hidden] };
    };
  }
  return changes;
}
