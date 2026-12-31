import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FIXTURE_VERSION, INPUT_VERSION, POLICY,
  type DuplicateSpec, type ExpectedClassification, type FilingSpec, type Fixture,
  type InstrumentSpec, type Label, type V4Spec,
} from './types.js';

const here = dirname(fileURLToPath(import.meta.url));

function fail(message: string): never {
  throw Error(message);
}

function str(value: unknown, name: string): string {
  if (typeof value !== 'string' || !value.trim()) fail('Invalid ' + name);
  return value;
}

function num(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail('Invalid ' + name);
  return value;
}

function int(value: unknown, name: string): number {
  const n = num(value, name);
  if (!Number.isSafeInteger(n)) fail('Invalid ' + name);
  return n;
}

function optionalTime(value: unknown, name: string): number | null {
  if (value === null) return null;
  return int(value, name);
}

function parseInstrument(value: unknown): InstrumentSpec {
  if (!value || typeof value !== 'object') fail('Invalid instrument');
  const row = value as Record<string, unknown>;
  const role = str(row.role, 'instrument.role');
  if (!['gainer', 'outlier', 'reversal', 'unmatched', 'flat'].includes(role)) fail('Invalid instrument.role');
  return {
    id: str(row.id, 'instrument.id'),
    assetId: str(row.assetId, 'instrument.assetId'),
    entityId: str(row.entityId, 'instrument.entityId'),
    role: role as InstrumentSpec['role'],
    movePct: num(row.movePct, 'instrument.movePct'),
    turnover: num(row.turnover, 'instrument.turnover'),
  };
}

function parseLabel(value: unknown): Label {
  if (!value || typeof value !== 'object') fail('Invalid label');
  const row = value as Record<string, unknown>;
  const kind = str(row.kind, 'label.kind');
  if (!['move', 'news', 'filing'].includes(kind)) fail('Invalid label.kind');
  const direction = row.direction === null ? null : str(row.direction, 'label.direction');
  if (direction !== null && direction !== 'up' && direction !== 'down') fail('Invalid label.direction');
  return {
    eventId: str(row.eventId, 'label.eventId'),
    entityId: str(row.entityId, 'label.entityId'),
    kind: kind as Label['kind'],
    instrumentId: str(row.instrumentId, 'label.instrumentId'),
    direction,
  };
}

function parseV4(value: unknown): V4Spec {
  if (!value || typeof value !== 'object') fail('Invalid v4 finding');
  const row = value as Record<string, unknown>;
  const kind = str(row.kind, 'v4.kind');
  if (!['move', 'news', 'filing'].includes(kind)) fail('Invalid v4.kind');
  const direction = row.direction === null ? null : str(row.direction, 'v4.direction');
  if (direction !== null && direction !== 'up' && direction !== 'down') fail('Invalid v4.direction');
  return {
    id: str(row.id, 'v4.id'),
    eventId: str(row.eventId, 'v4.eventId'),
    entityId: str(row.entityId, 'v4.entityId'),
    kind: kind as V4Spec['kind'],
    instrumentId: str(row.instrumentId, 'v4.instrumentId'),
    direction,
    eventTime: optionalTime(row.eventTime, 'v4.eventTime'),
    ingestedAt: optionalTime(row.ingestedAt, 'v4.ingestedAt'),
    detectedAt: optionalTime(row.detectedAt, 'v4.detectedAt'),
  };
}

function parseFiling(value: unknown): FilingSpec {
  if (!value || typeof value !== 'object') fail('Invalid filing');
  const row = value as Record<string, unknown>;
  return {
    id: str(row.id, 'filing.id'),
    entityId: str(row.entityId, 'filing.entityId'),
    instrumentId: str(row.instrumentId, 'filing.instrumentId'),
    availableAt: int(row.availableAt, 'filing.availableAt'),
  };
}

function parseDuplicate(value: unknown): DuplicateSpec {
  if (!value || typeof value !== 'object') fail('Invalid duplicate');
  const row = value as Record<string, unknown>;
  return { id: str(row.id, 'duplicate.id'), of: str(row.of, 'duplicate.of') };
}

export function parseFixture(input: unknown): Fixture {
  if (!input || typeof input !== 'object') fail('Invalid fixture');
  const row = input as Record<string, unknown>;
  if (row.version !== FIXTURE_VERSION) fail('Unsupported fixture version');
  if (row.policy !== POLICY) fail('Unsupported fixture policy');
  if (row.inputVersion !== INPUT_VERSION) fail('Unsupported fixture input version');
  if (!Array.isArray(row.instruments) || row.instruments.length !== 10) fail('Fixture needs ten peers');
  if (!row.reversal || typeof row.reversal !== 'object') fail('Invalid reversal');
  const reversal = row.reversal as Record<string, unknown>;
  if (!Array.isArray(row.v4) || !Array.isArray(row.labels) || !Array.isArray(row.filings) || !Array.isArray(row.duplicates))
    fail('Invalid fixture collections');
  return {
    id: str(row.id, 'id'),
    version: FIXTURE_VERSION,
    policy: POLICY,
    inputVersion: INPUT_VERSION,
    modelVersion: str(row.modelVersion, 'modelVersion'),
    promptVersion: str(row.promptVersion, 'promptVersion'),
    day: str(row.day, 'day'),
    eventClose: int(row.eventClose, 'eventClose'),
    cutoff: int(row.cutoff, 'cutoff'),
    baselineHours: int(row.baselineHours, 'baselineHours'),
    budget: int(row.budget, 'budget'),
    instruments: row.instruments.map(parseInstrument),
    reversal: {
      instrumentId: str(reversal.instrumentId, 'reversal.instrumentId'),
      spikePct: num(reversal.spikePct, 'reversal.spikePct'),
      reversePct: num(reversal.reversePct, 'reversal.reversePct'),
    },
    v4: row.v4.map(parseV4),
    labels: row.labels.map(parseLabel),
    filings: row.filings.map(parseFiling),
    duplicates: row.duplicates.map(parseDuplicate),
  };
}

export function parseExpected(input: unknown): ExpectedClassification {
  if (!input || typeof input !== 'object') fail('Invalid expected classification');
  const row = input as Record<string, unknown>;
  if (row.version !== FIXTURE_VERSION) fail('Unsupported expected version');
  const classification = row as unknown as ExpectedClassification;
  if (!classification.broadMove || !classification.reversal || !classification.noNewsDiscovery ||
      !classification.newsFirst || !classification.unmatched ||
      !Array.isArray(classification.postCutoffExcluded) || !Array.isArray(classification.suppressedDuplicates))
    fail('Invalid expected classification');
  return classification;
}

export function fixturePath(id: string, kind: 'input' | 'expected' = 'input') {
  const suffix = kind === 'expected' ? '.expected.json' : '.json';
  return join(here, 'fixtures', id + suffix);
}

export function loadFixture(id: string): Fixture {
  return parseFixture(JSON.parse(readFileSync(fixturePath(id), 'utf8')));
}

export function loadExpected(id: string): ExpectedClassification {
  return parseExpected(JSON.parse(readFileSync(fixturePath(id, 'expected'), 'utf8')));
}
