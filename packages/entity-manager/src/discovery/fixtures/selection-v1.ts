/** Synthetic inputs only. No production records, model requests or stored completions. */
import type { DiscoveryObservation } from '@myboon/shared/stories';
import type { Jev } from '../../clients.js';
import type { DiscoveryRow, DiscoverySnapshot } from '../snapshot.js';

export const cutoff = '2026-12-23T00:00:00Z';

export function row(id: string, patch: Partial<DiscoveryRow> = {}): DiscoveryRow {
  const entity = patch.main_entity_id ?? id;
  return {
    id, signal_id: 'source-' + id, title: id, summary: null, status: 'active', merged_into_id: null,
    main_entity_id: entity, entity_name: 'Entity ' + entity, entity_slug: entity, entity_status: 'active',
    story_revision: '1', story_legacy: false, story_override: null, story_automated: true,
    occurred_at: '2026-12-22T12:00:00Z', created_at: '2026-12-22T23:55:00Z',
    ...patch,
  };
}

export const fixture: DiscoverySnapshot = {
  cutoff, reviewed: false,
  rows: [
    row('p1', { main_entity_id: 'opal', title: 'Opal climbs through $50', occurred_at: '2026-12-22T10:00:00Z' }),
    row('p2', { main_entity_id: 'opal', title: 'Rally extends to a $53 peak', occurred_at: '2026-12-22T11:00:00Z' }),
    row('p3', { main_entity_id: 'opal', title: 'Lab publishes a study of Opal fees', occurred_at: '2026-12-22T09:00:00Z' }),
    row('p4', { main_entity_id: 'opal', title: 'Opal proposes a governance vote to shorten lockups' }),
    row('l1', { main_entity_id: 'tide', title: 'Tide files Northbridge acquisition lawsuit against Elm' }),
    row('l2', { main_entity_id: 'elm', title: 'Elm faces lawsuit over Northbridge acquisition' }),
    row('b1', {
      main_entity_id: 'flint', title: 'Flint reports lost funds after bridge breach',
      occurred_at: '2026-12-18T13:00:00Z', created_at: '2026-12-18T14:00:00Z',
    }),
    row('b2', {
      main_entity_id: 'flint', title: 'Revisiting the Flint bridge breach', occurred_at: '2026-12-22T23:00:00Z',
    }),
    row('b3', {
      main_entity_id: 'flint', title: 'Flint updates bridge breach report',
      summary: 'The insurer paid affected users $4 million.',
    }),
    row('s1', { main_entity_id: 'cobalt', title: 'Cobalt rolls out security upgrade for wallets' }),
    row('s2', { main_entity_id: 'larch', title: 'Larch approves security upgrade for validators' }),
    row('x1', { main_entity_id: 'ash', title: 'Ash secures its first banking license', signal_id: null }),
  ],
};

export const observations: DiscoveryObservation[] = ['p1', 'p2', 'p3'].map(itemId => ({
  itemId, symbol: 'OPL', price: 53, change24hPct: 8, asOf: '2026-12-22T11:00:00Z',
}));

export function answer(choice: string, choices: string[]) {
  return {
    choice,
    probabilities: Object.fromEntries(choices.map(c => [c, c === choice ? 0.9 : 0.1 / (choices.length - 1)])),
  };
}

// Resolve the mock against synthetic text outside the selector. No item IDs or labels in the prompt.
export const fixtureJev: Jev = async (state, _question, choices) => {
  const { left, right, report } = state as Record<string, { headline: string }>;
  const id = (text: string) => fixture.rows.find(item => item.title === text)!.id;
  if (report) return answer(id(report.headline) === 'b3' ? 'fact_1' : 'recap', choices);
  const pair = [id(left.headline), id(right.headline)].sort().join(',');
  return answer(['l1,l2', 'p1,p2'].includes(pair) ? 'same' : 'distinct', choices);
};
