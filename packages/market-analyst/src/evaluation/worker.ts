export type Pending = { key: string; cutoff: number };

export type ShadowWorker =
  | { phase: 'off'; workerEnabled: false; publicationEnabled: false }
  | {
      phase: 'shadow';
      workerEnabled: true;
      publicationEnabled: false;
      intake: true;
      checkpoint: number;
      pending: Pending[];
      quarantine: Pending[];
    }
  | {
      phase: 'disabled';
      workerEnabled: false;
      publicationEnabled: false;
      intake: false;
      checkpoint: number;
      pending: [];
      quarantine: Pending[];
    };

export type Flags = { workerEnabled: boolean; publicationEnabled: boolean };

export function flags(env: NodeJS.ProcessEnv = process.env): Flags {
  return {
    workerEnabled: env.MARKET_ANALYST_ENABLED === 'true',
    publicationEnabled: env.MARKET_ANALYST_PUBLICATION_ENABLED === 'true',
  };
}

export function start(env: NodeJS.ProcessEnv, checkpoint: number): ShadowWorker {
  const current = flags(env);
  if (!current.workerEnabled || current.publicationEnabled)
    return { phase: 'off', workerEnabled: false, publicationEnabled: false };
  return {
    phase: 'shadow', workerEnabled: true, publicationEnabled: false, intake: true,
    checkpoint, pending: [], quarantine: [],
  };
}

export function enqueue(worker: ShadowWorker, item: Pending): ShadowWorker {
  if (worker.phase !== 'shadow' || !worker.intake) return worker;
  if (worker.pending.some(row => row.key === item.key) || worker.quarantine.some(row => row.key === item.key))
    return worker;
  return { ...worker, pending: [...worker.pending, item] };
}

export function disable(worker: ShadowWorker): ShadowWorker {
  if (worker.phase === 'off') return worker;
  const publicationOff = { publicationEnabled: false as const };
  if (worker.phase === 'disabled') return { ...worker, ...publicationOff };
  return {
    phase: 'disabled',
    workerEnabled: false,
    publicationEnabled: false,
    intake: false,
    checkpoint: worker.checkpoint,
    pending: [],
    quarantine: [...worker.quarantine, ...worker.pending],
  };
}

export function restart(worker: ShadowWorker, now: number): ShadowWorker {
  if (worker.phase !== 'disabled') return worker;
  const kept = worker.quarantine.filter(item => item.cutoff >= worker.checkpoint && item.cutoff <= now);
  return {
    phase: 'shadow',
    workerEnabled: true,
    publicationEnabled: false,
    intake: true,
    checkpoint: worker.checkpoint,
    pending: kept,
    quarantine: [],
  };
}

export function dispatch(worker: ShadowWorker): { status: 'blocked'; reason: string } {
  void worker;
  return { status: 'blocked', reason: 'Shadow output cannot reach production dispatch' };
}
