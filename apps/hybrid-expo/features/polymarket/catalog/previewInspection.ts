import type { InspectedMarket } from '../inspection';
import { client } from './client';
import { groupedDetail, groupedQuestion, type QuestionReader } from './details';
import { assetId, kickoff, label, open, sortMoneylines } from './model';
import { isFastRound } from './rounds';

type FixtureLink = { previewEventId: string; fixtureSlug: string };
type QuestionLink = {
  previewEventId: string;
  questionId: string;
  questionSlug: string;
  conditionId: string;
  version: 'v1' | 'v2';
  yesId: string;
  noId: string;
};
export type PreviewLink = FixtureLink | QuestionLink;

function id(value: unknown): value is string {
  return typeof value === 'string' && /^[1-9]\d{0,77}$/.test(value);
}
function slug(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9_-]+$/i.test(value);
}

export function parsePreviewLink(params: Record<string, unknown>): PreviewLink | null {
  const { previewEventId, fixtureSlug, questionId, questionSlug, conditionId, version, yesId, noId } = params;
  if (!id(previewEventId)) return null;
  const keys = Object.keys(params).length;
  if (keys === 2 && slug(fixtureSlug)) return { previewEventId, fixtureSlug };
  if (keys !== 7 || !slug(questionSlug) || !id(questionId) || !id(yesId) || !id(noId) || yesId === noId ||
      typeof conditionId !== 'string' || !/^0x[a-f0-9]{64}$/i.test(conditionId) ||
      (version !== 'v1' && version !== 'v2')) return null;
  return { previewEventId, questionId, questionSlug, conditionId, version, yesId, noId };
}

// A whole-card link never implies a side. Verify the exact SDK event and keep
// its own outcome labels even where the legacy priced detail cannot open it.
export async function inspectPreview(
  link: PreviewLink, sdk: QuestionReader = client,
): Promise<InspectedMarket | null> {
  const event = await sdk.fetchEvent({ id: link.previewEventId });
  if (event.id !== link.previewEventId || !event.title || isFastRound(event)) return null;
  const closed = event.state.closed || event.state.archived || event.state.ended;
  const available = event.state.active === true && event.state.closed === false;
  if ('fixtureSlug' in link) {
    if (event.slug !== link.fixtureSlug) return null;
    const lines = event.markets.filter(m => m.sports.sportsMarketType === 'moneyline');
    // A child, a fixture with only props, or a newly listed match may
    // have no Winner here. The browser verifies the complete family.
    if (!lines.length) return {
      fixture: true, eventTitle: event.title, marketTitle: event.title, outcome: '',
      status: closed ? 'Closed' : 'Trading unavailable',
    };
    sortMoneylines(lines, event.title);
    const names = lines.length === 1
      ? Object.values(lines[0].outcomes).map(o => o.label) : lines.map(label);
    if (names.some(name => !name)) return null;
    return {
      fixture: true, eventTitle: event.title, marketTitle: 'Match result', outcome: names.join(' / '),
      status: closed ? 'Closed' : available && lines.every(open) ? 'Open' : 'Trading unavailable',
    };
  }
  const matches = event.markets.filter(m => m.id === link.questionId);
  const line = matches[0];
  if (matches.length !== 1 || line.slug !== link.questionSlug || !line.question || line.sports.sportsMarketType ||
      line.conditionId !== link.conditionId || line.version !== link.version) return null;
  const yes = line.outcomes.yes.label === 'Yes' ? 'yes' : 'no';
  const no = yes === 'yes' ? 'no' : 'yes';
  if (line.outcomes[yes].label !== 'Yes' || line.outcomes[no].label !== 'No' ||
      assetId(line, yes) !== link.yesId || assetId(line, no) !== link.noId) return null;
  const grouped = groupedQuestion(event, line);
  const binary = grouped ? await groupedDetail(event, line, sdk) : null;
  if (grouped && !binary) return null;
  const ended = [line.state.endDate, event.schedule.endDate].some(date => kickoff(date) <= Date.now());
  return {
    ...(binary && { binary }),
    eventTitle: event.title, marketTitle: line.question, outcome: 'Yes / No',
    status: closed || line.state.closed ? 'Closed' : ended ? 'Ended'
      : available && open(line) ? 'Open' : 'Trading unavailable',
  };
}
