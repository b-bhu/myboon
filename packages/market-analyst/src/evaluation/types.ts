export const REPORT_VERSION = 'market-analyst-eval-v1';
export const FIXTURE_VERSION = 1;
export const POLICY = 'rolling-shadow-v1';
export const INPUT_VERSION = 'market-windows-v1';

export type Mode = 'offline';
export type Source = 'v4' | 'analyst';
export type Direction = 'up' | 'down';
export type ActionKind = 'move' | 'news' | 'filing';

export type Metric<T> =
  | { status: 'present'; value: T }
  | { status: 'missing'; reason: string };

export type Clocks = {
  eventTime: number | null;
  ingestedAt: number | null;
  cutoff: number;
  firstEligibleOutputAt: number | null;
  simulated: true;
  deliveryClaimed: false;
};

export type Action = {
  entityId: string;
  kind: ActionKind;
  instrumentId: string;
  direction: Direction | null;
};

export type Finding = {
  id: string;
  source: Source;
  eventId: string;
  action: Action;
  clocks: Clocks;
};

export type Label = {
  eventId: string;
  entityId: string;
  kind: ActionKind;
  instrumentId: string;
  direction: Direction | null;
};

export type SharedMatch = { eventId: string; v4: Finding; analyst: Finding };
export type UncertainMatch = { left: Finding; right: Finding; reason: string };

export type MatchSet = {
  shared: SharedMatch[];
  v4Only: Finding[];
  analystOnly: Finding[];
  missed: Label[];
  uncertain: UncertainMatch[];
};

export type LeadTime =
  | { claimed: false; eventId: string; reason: 'unmatched' | 'missing_detection_time' | 'not_shared' }
  | { claimed: true; eventId: string; ms: number };

export type TimingRow = {
  eventId: string;
  observationId: string | null;
  entityId: string;
  clocks: Clocks;
  leadTime: LeadTime;
};

export type CaseName =
  | 'broad_move'
  | 'reversal'
  | 'no_news_discovery'
  | 'news_first'
  | 'unmatched'
  | 'post_cutoff'
  | 'suppressed_duplicate';

export type Classification = {
  broadMove: { peers: number; gainers: number; outlierId: string };
  reversal: { instrumentId: string; spike: Direction; reverse: Direction };
  noNewsDiscovery: { instrumentId: string; eventId: string };
  newsFirst: { eventId: string; v4DetectedAt: number; analystDetectedAt: number };
  unmatched: { instrumentId: string; eventId: string };
  postCutoffExcluded: string[];
  suppressedDuplicates: string[];
};

export type GateMetrics = {
  shadowDays: Metric<number>;
  reviewedDecisions: Metric<number>;
  usefulness: Metric<number>;
  duplicateRate: Metric<number>;
  incrementalFindings: Metric<number>;
  publicSideEffects: Metric<number>;
  budgetBreaches: Metric<number>;
  unseenDay: Metric<'pass' | 'fail' | 'unavailable'>;
};

export type Verdict = { decision: 'go' | 'hold'; reasons: string[] };

export type HoldoutReport =
  | { status: 'unavailable'; reason: string; verdict: Verdict }
  | {
      status: 'compared';
      fixture: string;
      classification: Classification;
      matches: MatchSet;
      verdict: Verdict;
    };

export type Report = {
  version: typeof REPORT_VERSION;
  fixture: string;
  fixtureVersion: typeof FIXTURE_VERSION;
  mode: Mode;
  policy: typeof POLICY;
  inputVersion: typeof INPUT_VERSION;
  modelVersion: string;
  promptVersion: string;
  cutoff: number;
  classification: Classification;
  matches: MatchSet;
  timing: TimingRow[];
  denominators: {
    labels: number;
    v4: number;
    analyst: number;
    shared: number;
    excluded: number;
    duplicatesSuppressed: number;
    queueDrops: number;
    modelCalls: number;
    providerCost: number;
    coverageGaps: number;
  };
  holdout: HoldoutReport;
  gates: { metrics: GateMetrics; verdict: Verdict };
  publicSideEffects: 0;
  deliveryClaimed: false;
};

export type InstrumentSpec = {
  id: string;
  assetId: string;
  entityId: string;
  role: 'gainer' | 'outlier' | 'reversal' | 'unmatched' | 'flat';
  movePct: number;
  turnover: number;
};

export type V4Spec = {
  id: string;
  eventId: string;
  entityId: string;
  kind: ActionKind;
  instrumentId: string;
  direction: Direction | null;
  eventTime: number | null;
  ingestedAt: number | null;
  detectedAt: number | null;
};

export type FilingSpec = {
  id: string;
  entityId: string;
  instrumentId: string;
  availableAt: number;
};

export type DuplicateSpec = { id: string; of: string };

export type Fixture = {
  id: string;
  version: typeof FIXTURE_VERSION;
  policy: typeof POLICY;
  inputVersion: typeof INPUT_VERSION;
  modelVersion: string;
  promptVersion: string;
  day: string;
  eventClose: number;
  cutoff: number;
  baselineHours: number;
  budget: number;
  instruments: InstrumentSpec[];
  reversal: { instrumentId: string; spikePct: number; reversePct: number };
  v4: V4Spec[];
  labels: Label[];
  filings: FilingSpec[];
  duplicates: DuplicateSpec[];
};

export type ExpectedClassification = Classification & {
  id: string;
  version: typeof FIXTURE_VERSION;
};

export function present<T>(value: T): Metric<T> {
  return { status: 'present', value };
}

export function missing<T>(reason: string): Metric<T> {
  return { status: 'missing', reason };
}
