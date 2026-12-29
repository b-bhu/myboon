import { createHash } from 'node:crypto';
import type pg from 'pg';

import type { Llm } from '../clients.js';
import { refresh, type Result } from './refresh.js';
import { templates, type Sources, type Subject, type Template } from './templates.js';
import type { ProviderOptions } from './providers.js';

export type EnrichmentOptions = ProviderOptions & {
  registry: Record<string, Sources>;
  days?: Partial<Record<Template, number>>;
  providerVersion: string;
  limit: number;
};
type Job = Subject & {
  id: string; token: string; eligible: boolean; source_revision: string; template_version: string;
  trigger: 'mapping'|'version'|'signal'|'scheduled'; refresh_key: string;
};
type Completion = {
  status: 'approved'|'partial'|'review'|'retry'|'unchanged'|'ineligible';
  batch_id?: string; coverage?: Result['coverage']; fields?: Result['fields']; research?: Result['research'];
  next_check?: string; errors?: string[];
};
type Pool = Pick<pg.Pool, 'query'>;

// SQL only inspects committed, routed signals after the last check. This is
// a verification prompt, never an enrichment source or an extraction input.
const changePattern = String.raw`\m(appoint(s|ed|ment)?|resign(s|ed|ation)?|steps? down|new (ceo|chair|ticker|token|product|network|headquarters)|acquir(es|ed)|acquisition|merg(es|ed|er)|rebrands?|renames?|changes?|launch(es|ed)?|migrat(es|ed|ion)|upgrades?|relocat(es|ed)|delist(s|ed)?|spins? off)\M`;
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const revision = (options: EnrichmentOptions, sources?: Sources) =>
  hash(['providers.1', options.providerVersion, !!options.secAgent, sources]);

export async function schedule(pool: Pool, options: EnrichmentOptions): Promise<number> {
  const settings = {
    templates: Object.fromEntries(Object.entries(templates).map(([name, template]) => [name, {
      version: template.version, days: options.days?.[name as Template] ?? template.days,
    }])),
    revision: revision(options),
    sources: Object.fromEntries(Object.entries(options.registry).map(([id, source]) => [id, revision(options, source)])),
  };
  const { rows } = await pool.query('select atlas.schedule_profile_refresh($1,$2) as count', [settings, changePattern]);
  return rows[0].count;
}
export async function claim(pool: Pool): Promise<Job | null> {
  return (await pool.query('select atlas.claim_profile_refresh() as job')).rows[0].job;
}
export async function finish(pool: Pool, job: Job, result: Result | { ineligible: true; coverage: Record<string, string> }): Promise<Completion> {
  const { rows } = await pool.query('select atlas.finish_profile_refresh($1,$2,$3) as result', [job.id,job.token,result]);
  return rows[0].result;
}

export async function runEnrichmentPass(pool: Pool, llm: Llm, options: EnrichmentOptions) {
  await schedule(pool, options);
  const counts: Partial<Record<Completion['status'],number>> = {};
  for (let n = 0; n < options.limit; n++) {
    const job = await claim(pool);
    if (!job) break;
    const source = options.registry[job.entity_id];
    const template = Object.hasOwn(templates, job.subtype) ? templates[job.subtype as Template] : templates.other;
    let result: Parameters<typeof finish>[2] = { ineligible: true, coverage: {} };
    if (job.eligible && job.source_revision === revision(options,source) && job.template_version === template.version) {
      // Deliberately project only public subject properties. Never send lease
      // tokens, private approval metadata or source configuration to a model.
      const { entity_id, name, type, subtype } = job;
      result = await refresh({ entity_id, name, type, subtype }, source ?? {}, { ...options, llm });
    }
    const { status } = await finish(pool,job,result);
    counts[status] = (counts[status] ?? 0) + 1;
  }
  return counts;
}
