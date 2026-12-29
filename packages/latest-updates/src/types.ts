/** Shapes shared by the runner, the checks and the eval script. */

export type Item = {
  id: string;
  title: string;
  summary: string | null;
  note: string | null;
  angle: string | null;
  occurred_at: string | null;
  created_at: string;
  signal_id: string | null;
};

export type Signal = {
  signal_id: string;
  type: string | null;
  source: string | null;
  text: string | null;
  excerpt: string | null;
  numbers: unknown;
  link: string | null;
  occurred_at: string | null;
  created_at: string | null;
};

/** Legacy paragraph fields used only to build historical memory fixtures. */
export type LegacyLastCard = { title: string; what_happened: string; how_we_got_here: string; what_to_watch: string };

type LastUpdateBase = {
  id: string;
  title: string | null;
  /** All the text of the last update, used by the novelty and period checks. */
  text: string;
  date: string | null;
};
/** What we last told readers: our own newest latest_updates row, or (none yet) the entity's newest earlier item. */
export type LastUpdate = LastUpdateBase & { kind: 'published' | 'earlier_item' };

export type Bundle = {
  candidateKeys?: string[];
  /** Worker observation time. The shared decoder returns identities without the snapshot creation time. */
  editorShortlistObservedAt?: string | null;
  /** Local validation data, never sent as provider payloads to the editor. */
  eligibleIdentities?: import('@myboon/shared/latest-updates').EditorialIdentity[];
  ambiguousLabels?: string[];
  verifiedAssetKey?: string | null;
  assetInput?: 'unlinked' | 'shortlist_failed' | 'no_eligible_match' | 'eligible';
  secondarySubjects?: { sourceItemId: string; assetKey: string }[];
  entity: { id: string; slug: string; name: string; type: string; summary: string | null };
  /** The newest eligible item: with the entity it is the key of the decision. */
  newest_item_id: string;
  new_items: Item[];
  prior_items: Item[];
  origin_signals: Signal[];
  last_update: LastUpdate | null;
  /** The run's clock (ISO, UTC), set by loadBundle from the runner's `now`. The prompt and the time checks read it. */
  now: string;
};

export type Claim = { text: string; source_item_id: string | null; source_signal_id: string | null };

export type AssetIntent = { assetKey: string; sourceItemId: string; priceWindowHours: number|null; actionKinds: ActionKind[] };
export type EditorialNotification = {
  importance: number;
  audience: 'general' | 'followers' | 'none';
  headline: string;
  body: string;
};

export type Draft = {
  notification?: EditorialNotification;
  assets?: AssetIntent[];
  approvedAssets?: (AssetIntent & { priceWindowEndsAt: string|null })[];
  title: string;
  body: string;
  claims: Claim[];
  /** Untrusted editorial intent. `intent.ts` filters these against new evidence before storage. */
  priceWindowHours: number | null;
  /** Code-derived end of the measured move, floored to a closed UTC hourly observation. */
  priceWindowEndsAt: string | null;
  actionKinds: ActionKind[];
};

export type ActionKind = 'swap' | 'spot' | 'perps';

export type CheckName = 'novelty' | 'claims' | 'numbers' | 'period' | 'repeat_previous' | 'stale_timeframe';
export type CheckFailure = { check: CheckName; detail: string };

export type ModelDecision =
  | { decision: 'hold' | 'skip'; reason: string }
  | { decision: 'write'; reason: string; draft: Draft };

export type ErrorCode = 'timeout' | 'bad_json' | 'llm_error';
export type EditorOutcome =
  | { kind: 'decision'; model: ModelDecision }
  | { kind: 'error'; code: ErrorCode; message: string };

/** V5. Only the accepting worker can supply identity, source bindings and times. */
export type AcceptedRevision = {
  itemId: string; revision: string; entityId: string; sourceIds: string[];
  eventAt: number; recordedAt: number; headline: string; summary: string | null;
};

export type Citation = {
  id: string; entityId: string; itemId: string; revision: string;
  sourceId: string; reference: string; provider: string;
  observedAt: number; publishedAt: number; availableAt: number;
};
export type ItemEvidence = Citation & (
  | { kind: 'history'; text: string }
  | { kind: 'fact' | 'followUp' | 'dispute'; text: string }
  | { kind: 'cause'; mechanism: 'forced_exits' | 'outage' | 'supply_change'; instrument: string;
      explicitlyVerified: true; measurementId: string }
  | { kind: 'measurement'; instrument: string; metric: string; value: number;
      unit: string; period: string; from: number; through: number }
);

export type ItemBrief = {
  item: AcceptedRevision; currentRevision: string; cutoff: number;
  instruments: string[]; evidence: ItemEvidence[];
};
export type Section = 'headline' | 'summary' | 'context' | 'interpretation' | 'uncertainty' | 'whatToWatch';
export type ItemClaim = { section: Section; text: string; evidenceIds: string[] };
export type ItemDraft = AcceptedRevision & {
  promptVersion: 'feed-item-v1'; cutoff: number; summary: string; context?: string;
  interpretation?: string; uncertainty?: string; whatToWatch?: string;
  claims: ItemClaim[]; cited: ItemEvidence[];
};
export type ItemEditFailure = 'bad_input' | 'stale_revision' | 'timeout' | 'llm_error' | 'bad_json' | 'unsupported_claim';
export type ItemEdit = { kind: 'draft'; draft: ItemDraft }
  | { kind: 'fallback'; reason: ItemEditFailure; original: AcceptedRevision };
