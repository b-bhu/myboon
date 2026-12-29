/** Synthetic, pre-review public snapshots. No provider, private records or network. */
import type { Jev } from '../../clients.js';
import type { DiscoveryRow, DiscoverySnapshot } from '../snapshot.js';
import { answer, fixture, fixtureJev, observations, row } from './selection-v1.js';

export type Day = 'development' | 'held-out';
export const SYNTHETIC_MODEL = 'synthetic-importance-v1';

export function rankingFixture(day: Day) {
  const development = day === 'development';
  const date = development ? '2026-12-22' : '2026-12-24';
  const cutoff = development ? fixture.cutoff : '2026-12-25T00:00:00Z';
  const rows: DiscoveryRow[] = development ? [...fixture.rows] : [];
  const prefix = development ? 'bay' : 'hill';
  const strength = new Map<string, number>();
  for (const [i, item] of rows.entries()) strength.set(item.title, (i * 23 % 41) / 41);

  function add(entity: string, id: string, title: string, weight: number, hour: number, patch: Partial<DiscoveryRow> = {}) {
    const at = new Date(Date.parse(date) + hour * 3_600_000).toISOString();
    rows.push(row(id, {
      main_entity_id: entity, title, occurred_at: at, created_at: at, ...patch,
    }));
    strength.set(title, weight);
  }
  const count = development ? 36 : 45;
  const action = development ? 'joint loan' : 'escrow release';
  const shared = [prefix + '-0', prefix + '-1'];
  for (let i = 0; i < count; i++) {
    const entity = prefix + '-' + i;
    add(entity, entity + '-old', entity + ' publishes accounts', 0, -50);
    add(entity, entity + '-prior', entity + ' appoints an auditor', 0, -25);
    const weight = development ? (17 * i % 37) / 37 : (13 * i % 47) / 47;
    const title = i < 2 ? entity + ' confirms ' + action : entity + ' repays a bond of $' + (i + 1) + ' million';
    add(entity, entity, title, i === 2 ? 0.02 : weight, i < 3 ? 22 : (i * 7 % 20) + 1);
    if (i === 2) add(entity, entity + '-refund', entity + ' refunds depositors', 0.99, 0, {
      origin_signal_ids: ['notice', 'receipt', 'receipt'], summary: 'Customers recovered all frozen deposits.',
    });
  }
  const recap = prefix + '-recap';
  add(prefix + '-3', recap, 'Looking back at the auditor appointment', 0, 23);
  const snapshot: DiscoverySnapshot = { rows, cutoff, reviewed: false };
  const ids = new Map(rows.map(item => [item.title, item.id]));
  const baseIds = new Set(fixture.rows.map(item => item.id));
  const selectorJev: Jev = async (state, question, choices) => {
    const { report, left, right } = state as Record<string, { headline: string }>;
    if (report) {
      const id = ids.get(report.headline)!;
      if (baseIds.has(id)) return fixtureJev(state, question, choices);
      return answer(id === recap ? 'recap' : 'independent', choices);
    }
    const pair = [ids.get(left.headline)!, ids.get(right.headline)!];
    if (pair.every(id => baseIds.has(id))) return fixtureJev(state, question, choices);
    return answer(pair.every(id => shared.includes(id)) ? 'same' : 'distinct', choices);
  };

  // Synthetic preferences include a position bias. Weights live outside all model inputs.
  const rankingJev: Jev = async state => {
    const { left, right } = state as Record<string, { item: { headline: string } }>;
    const delta = strength.get(left.item.headline)! - strength.get(right.item.headline)!;
    const p = 0.535 + 0.45 * delta;
    return { choice: p >= 0.5 ? 'left' : 'right', probabilities: { left: p, right: 1 - p } };
  };
  return {
    id: 'ranking-v1-' + day, snapshot, observations: development ? observations : [],
    selectorJev, rankingJev, recapIds: development ? ['b2', recap] : [recap],
  };
}
