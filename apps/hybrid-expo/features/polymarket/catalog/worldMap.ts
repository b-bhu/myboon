import type { Region } from './civic';
import { worldGeography } from './worldGeography';
import { scopedStories, worldCountries, type WorldStory, type WorldView } from './worldStories';

export type Point = { x: number; y: number };
export type Camera = { lng: number; lat: number; zoom: number };
type Location = Pick<Camera, 'lng' | 'lat'>;

const wrap = (lng: number) => ((lng + 180) % 360 + 360) % 360 - 180;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const defaults: Record<Region | 'all', [number, number, number]> = {
  all: [0, 0, 1], Asia: [98, 30, 2.15], Americas: [-91, 12, 1.36], Europe: [12, 50, 5.8],
  Africa: [18, 0, 1.99], Oceania: [139, -22, 2.55],
};
export const regions = Object.keys(defaults).filter((r): r is Region => r !== 'all');

function bound(lng: number, lat: number, zoom: number): Camera {
  const latitude = 90 - 90 / zoom;
  return { lng: wrap(lng), lat: clamp(lat, -latitude, latitude), zoom };
}
export function home(region?: Region) {
  return bound(...defaults[region ?? 'all']);
}

// Points are fractions of the actual native field, independent of screen size.
export function project(camera: Camera, point: Location): Point {
  return { x: .5 + wrap(point.lng - camera.lng) * camera.zoom / 360,
    y: .5 + (camera.lat - point.lat) * camera.zoom / 180 };
}
const center = { x: .5, y: .5 };
export function move(camera: Camera, scale: number, from = center, to = from): Camera {
  if (scale <= 0 || ![scale, from.x, from.y, to.x, to.y].every(Number.isFinite)) return camera;
  const z = clamp(camera.zoom * scale, 1, 10);
  return bound(camera.lng + 360 * ((from.x - .5) / camera.zoom - (to.x - .5) / z),
    camera.lat - 180 * ((from.y - .5) / camera.zoom - (to.y - .5) / z), z);
}

export function shape(code: string) {
  // This is the one ISO-3 label for a supported ISO-2 country in the asset.
  return /^[A-Z]{2}$/.test(code) ? worldGeography?.[code === 'TW' ? 'TWN' : code] : undefined;
}

// The pinned Natural Earth asset uses absolute M followed by relative line
// segments. Choose the middle of an interior span of its largest landmass,
// never a bounding-box centre over water or a guessed capital.
export function interior(path?: string): Location | undefined {
  if (!path || !/^(M\d+ \d+l[-\d ]+z)+$/.test(path)) return;
  const rings: Point[][] = [];
  let largest = 0;
  let main: Point[] = [];
  for (const part of path.slice(1, -1).split('zM')) {
    const numbers = part.match(/-?\d+/g)?.map(Number) ?? [];
    if (numbers.length % 2 || numbers.length < 6) return;
    const ring: Point[] = [];
    let area = 0;
    let x = 0;
    let y = 0;
    for (let i = 0; i < numbers.length; i += 2) {
      x += numbers[i];
      y += numbers[i + 1];
      if (x < 0 || x > 7200 || y < 0 || y > 3600) return;
      const last = ring.at(-1);
      if (last) area += last.x * y - x * last.y;
      ring.push({ x, y });
    }
    area = Math.abs(area + x * ring[0].y - ring[0].x * y);
    if (area > largest) { largest = area; main = ring; }
    rings.push(ring);
  }
  if (!main.length) return;
  const min = Math.min(...main.map(p => p.y));
  const max = Math.max(...main.map(p => p.y));
  // A half unit avoids crossing polygon vertices. Include holes in each cut.
  const y = Math.floor((min + max) / 2) + .5;
  const crossings: number[] = [];
  for (const ring of rings) {
    let prev = ring[ring.length - 1];
    for (const p of ring) {
      if ((prev.y < y) !== (p.y < y)) crossings.push(p.x + (prev.x - p.x) * (y - p.y) / (prev.y - p.y));
      prev = p;
    }
  }
  crossings.sort((a, b) => a - b);
  let width = 0;
  let lng: number | undefined;
  for (let i = 1; i < crossings.length; i += 2) {
    const span = crossings[i] - crossings[i - 1];
    if (span <= width) continue;
    width = span;
    lng = (crossings[i] + crossings[i - 1]) / 40 - 180;
  }
  if (lng != null) return { lng, lat: 90 - y / 20 };
}

const locations = new Map<string, Location | undefined>();
export function location(code: string) {
  if (!locations.has(code)) locations.set(code, interior(shape(code)));
  return locations.get(code);
}
export function inView(camera: Camera, code: string) {
  const point = location(code);
  if (!point) return false;
  const { x, y } = project(camera, point);
  return x >= 0 && y >= 0 && x <= 1 && y <= 1;
}
export function reveal(camera: Camera, code?: string) {
  const point = code && location(code);
  return code && point && !inView(camera, code) ? bound(point.lng, point.lat, camera.zoom) : camera;
}

const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();
export function atlas(stories: WorldStory[], view: WorldView) {
  const { region, topic, country, sort, map, query, mapFailed } = view;
  const camera = reveal(map ?? home(region), country);
  const scoped = scopedStories(stories, { region, topic, sort });
  const countries = worldCountries(scoped, region);
  const list = query != null || !!mapFailed;
  const key = fold(query ?? '');
  const visible = countries.filter(({ country: c }) => list
    ? !key || fold(c.name).includes(key) || c.code.toLowerCase() === key
    : inView(camera, c.code));
  const ids = new Set((country ? countries.filter(item => item.country.code === country) : visible)
    .flatMap(entry => [...entry.stories]));
  return { camera, list, countries, visible, stories: scoped.filter(story => ids.has(story.event.id)) };
}

export function panTo(camera: Camera, country?: string): WorldView {
  return { map: camera, country: country && (!location(country) || inView(camera, country)) ? country : undefined };
}

// Keep marker targets separate on a phone. Countries too close for a label
// retain their point on the map and remain searchable without zooming.
export function markers(countries: ReturnType<typeof worldCountries>, camera: Camera,
  { x: width, y: height }: Point, selected?: string) {
  const placed: Point[] = [];
  const priority = [...countries].sort((a, b) => Number(b.country.code === selected) - Number(a.country.code === selected)
    || b.stories.size - a.stories.size);
  return priority.flatMap(({ country, stories }) => {
    const point = location(country.code);
    if (!point || !inView(camera, country.code)) return [];
    const p = project(camera, point);
    const x = width * p.x;
    const y = height * p.y;
    const label = [[0, -25], [0, 25], [42, -18], [-42, -18], [42, 18], [-42, 18]]
      .map(([dx, dy]) => ({ x: clamp(x + dx, 23, width - 23), y: clamp(y + dy, 23, height - 23) }))
      .find(candidate => !placed.some(other =>
        Math.abs(candidate.x - other.x) < 45 && Math.abs(candidate.y - other.y) < 45));
    if (label) placed.push(label);
    return [{ country, count: stories.size, x, y, label }];
  });
}
