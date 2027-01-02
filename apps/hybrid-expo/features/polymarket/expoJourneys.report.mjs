// Run from apps/hybrid-expo with node --conditions=import --import tsx features/polymarket/expoJourneys.report.mjs
// Derive evidence from this execution only. Never infer acceptance from a closed issue or an old log.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { run } from 'node:test';

const areas = {
  1628: 'navigationSession navigationRoutes polymarket.navigation expoJourneys',
  1629: 'catalog/discoverHome navigationSession expoJourneys',
  1630: 'catalog/sportsDirectory catalog/cricket navigationSession',
  1631: 'catalog/competition catalog/calendar',
  1632: 'catalog/universalSearch expoJourneys',
  1633: 'catalog/marketFinder',
  1634: 'catalog/calendar navigationSession',
  1635: 'catalog/crypto catalog/cryptoHub',
  1636: 'catalog/roundPicker catalog/rounds',
  1637: 'catalog/fastLifecycle catalog/rounds',
  1638: 'catalog/politicsHub',
  1639: 'catalog/electionDirectory',
  1640: 'catalog/worldStories',
  1641: 'catalog/worldMap',
  1642: 'catalog/moreDirectory navigationSession',
  1643: 'catalog/following',
  1644: 'catalog/matchBrowser catalog/family expoJourneys',
  1645: 'catalog/binaryDetail',
  1646: 'catalog/groupedDetail',
  1647: 'catalog/marketRules',
  1648: 'catalog/oddsAdapter catalog/stream catalog/selectionStream',
  1649: 'catalog/selectedDepth',
  1650: 'accessReturn catalog/matchBrowser',
  1651: 'marketBuy expoJourneys',
  1652: 'limitBuy confirmRecovery',
  1653: 'confirmRecovery expoJourneys',
  1654: 'orderReceipt expoJourneys',
  1655: 'accountOverview',
  1656: 'moveReturn',
  1657: 'positionExposure',
  1658: 'sellPosition',
  1659: 'orderLifecycle usePolymarketUserStream',
  1660: 'activityTimeline',
  1661: 'claimRecovery',
  1662: 'watchlistState',
  1663: 'watchAlerts',
  1664: 'updatesDigest',
  1800: 'venueEligibility',
  1803: 'profileCurrency',
  1736: 'minimumOrderSize marketBuy limitBuy sellPosition expoJourneys',
};

// Each mapped suite must contribute the named behaviors. Node can report an empty file as a pass.
const required = {
  'navigationSession': [
    'More opens All markets and Back discards the draft before closing the finder',
    'More opens Calendar with UTC shortcuts, nested filter Back then focus return',
    'switching account and signing out dismiss private sheets, profile opens the wallet view',
    'preview off preserves legacy search and slug routing',
    'accessible paging and swipe preserve the chosen slide on refresh',
    'outage and empty catalog have distinct states',
    'a whole fixture with a missing quote opens a neutral, verified read-only summary',
    '320px rail with scaled text keeps core destinations and wallet-local pins across Back',
  ],
  'navigationRoutes': [
    'preview requires explicit enablement and a partial rich link cannot open a legacy ticket',
  ],
  'polymarket.navigation': [
    'rich link carries only the verified identity and malformed selections cannot become slug links',
    'Wallet position links require a single exact account row, including across SDK pages',
  ],
  'expoJourneys': [
    'Expo routes retain Liverpool Under across search, detail, Back and legacy fallback',
    'NBA route restores its own focus and never inherits the football route',
    'A fee-inclusive cap and available depth bound the five-share minimum',
    'Liverpool Under at 0.28 with cap 140 reaches the SDK and a single rendered receipt',
    'Liverpool Under at 0.46 with cap 230 reaches the SDK and a single rendered receipt',
    'Liverpool Under at 0.56 with cap 280 reaches the SDK and a single rendered receipt',
    'Liverpool Under at 0.28 with cap 147 reaches the SDK and a single rendered receipt',
    'A lost acknowledgement survives rollback and only reconciles the original wallet and fill',
  ],
  'catalog/discoverHome': [
    'without BTC, the first fixture and two distinct questions win by event volume, never repeats',
  ],
  'catalog/sportsDirectory': [
    'SDK inventory works without games or logos and distinguishes same-name and shared-series competitions',
  ],
  'catalog/cricket': [
    'three-way cricket preserves each named winner and the independent draw asset',
  ],
  'catalog/competition': [
    'competition aliases refer to the same series and an EPL tag-only title never admits a shared or conflicting tag',
  ],
  'catalog/calendar': [
    'UTC midnight, weekend and date endpoints do not depend on local sports days',
  ],
  'catalog/universalSearch': [
    'football aliases preserve the match total, team total, signed spread, Draw and reversed No',
  ],
  'catalog/marketFinder': [
    'Search and All markets require volume, chance and depth on the same exact outcome, not the opposing book',
  ],
  'catalog/crypto': [
    'chart and rounds share a single SDK query, use Up/Down position IDs and retain the official TWAP target',
  ],
  'catalog/cryptoHub': [
    'tagged targets, two-ended ranges and launch markets retain independent children and exact links',
  ],
  'catalog/roundPicker': [
    'only active SDK pairs with matching asset and recurrence are offered',
  ],
  'catalog/rounds': [
    'round windows use startTime inclusive through endDate exclusive, even while awaiting settlement',
  ],
  'catalog/fastLifecycle': [
    'regional check is public, fresh and independent of book, open-order and position reads',
    'foreground after expiry ignores the earlier delayed live response and reconciles orders',
  ],
  'catalog/politicsHub': [
    'a repeated race and overlapping regions stay canonical, unclassified questions remain broad',
  ],
  'catalog/electionDirectory': [
    'French slate preserves real probabilities, verified statuses, reversed sides and #1646 question identities',
    'mounted Elections preserves country, office, order and anchor, retries only related questions and opens exact sides',
  ],
  'catalog/worldStories': [
    'both countries, Politics and Search point to one canonical event and exact versioned contracts',
  ],
  'catalog/worldMap': [
    'native pin and country search reach one story, Back restores its camera and list, reset stays regional',
    'render failures retain a working list, including countries missing from the geometry',
  ],
  'catalog/moreDirectory': [
    'every category and topic maps to an exact venue slug shared by search and the calendar',
  ],
  'catalog/following': [
    'SDK identities support league, overlapping topic and city membership without loose team matches',
  ],
  'catalog/matchBrowser': [
    'the pinned Liverpool inventory contains 221 real lines, excludes synthetic rows and dedupes IDs',
    'Liverpool Under survives deliberate sign-in and credited return through the sport route, never a wallet switch or abandoned screen',
    'direct price preview preserves the inspected book, list and search, and never invokes setup or execution',
  ],
  'catalog/family': [
    'a child slug resolves to its parent, retains the hit and reads every mixed-status page',
  ],
  'catalog/binaryDetail': [
    'the displayed affirmative is separate from the SDK side for normal and No-first responses',
  ],
  'catalog/groupedDetail': [
    'source groups, winner slate, overlapping deadlines and complete range boundaries stay independent',
  ],
  'catalog/marketRules': [
    'selected line owns its terms, origin and UTC clocks, with no sibling or creation-date fallback',
  ],
  'catalog/oddsAdapter': [
    'SDK requests use seconds for each real range and a historic 5m window, and V2 retains milliseconds',
  ],
  'catalog/stream': [
    'sequence gap drops depth, retries once and waits for a new WS snapshot; resolution is terminal',
    'a quiet asset expires when REST cannot confirm it; stopped handles never publish or reconnect',
  ],
  'catalog/selectionStream': [
    'focus resumes only open assets and resolution does not poison the next round',
  ],
  'catalog/selectedDepth': [
    'buy and sell walk aggregated best-first levels with cumulative shares and exact capacity',
  ],
  'accessReturn': [
    'first deliberate connection binds user, EOA and deposit address; a changed selection or owner cannot inherit it',
  ],
  'marketBuy': [
    'FOK uses principal, full ladder and fee-inclusive maximum spend, even for improved prices',
    'actual shared sheet edits Max, invalidates review on reservations and price change, never calls setup or submit',
  ],
  'limitBuy': [
    'verified empty ask can rest on fractional ticks, with the final rounded quantity meeting the minimum',
    'mounted ticket keeps price and cap drafts independent, shows UTC expiry and never auto-submits',
  ],
  'confirmRecovery': [
    'single flight precedes all awaits. Lost ACK blocks a changed quote and a restart without trusting empty pages',
    'rollback exposes unresolved operations only to their owner and permits checks with no submit control',
    'legacy API rejects a lost FOK, exact cancellation and claim after rollback, including missing or corrupt storage',
    'live review path revalidates around the signer, preserves FOK/GTD terms and records acknowledgement before later reads',
    'native 1300 ms hold cancels on early release, blur, lost eligibility or changed quote. Accessible repeat is single flight',
  ],
  'orderReceipt': [
    'FOK requires a full execution, expired partial sales release shares and fees stay unknown',
    'mounted profile keeps both purchases separate after a sale, supports Back and exact position or market links',
    'rollback keeps historical receipts readable without a link to a trading surface',
    'a cancellation signal waits for the FOK rejection read and never displays a resting reserve',
  ],
  'accountOverview': [
    'Wallet exposes a native breakdown, labels P&L scope, preserves tabs and hands cash actions to Move',
    'failed cash or order reads keep context, close old handlers and recover in place without replay',
    'switching the deposit wallet drops the previous snapshot and ignores its late read',
  ],
  'moveReturn': [
    'expired quote, insufficient USDC, stale owner and unreleased operations stop before dispatch',
    'mounted Move uses current reservations, rechecks before withdrawal and retires a changed or blurred account',
  ],
  'positionExposure': [
    'prospective review warns on an opposing or exclusive hold without inventing incomplete event returns',
  ],
  'sellPosition': [
    'mounted native sale keeps Max, percentage and typed shares synchronized, with no silent resize on refresh',
    'lost acknowledgement stays pending across refresh without a second submission',
    'compact Wallet opens the owned asset despite a partial lock and no full-size bid',
    'full Wallet opens the owned asset despite a partial lock and no full-size bid',
  ],
  'orderLifecycle': [
    'a GTD clock or an incomplete MATCHED never unlocks. A reconnect requires an exact terminal read',
    'late fill can shrink a cancellation, fully matched order never sends and a lost ACK never resends',
    'Profile, selected detail, stale recovery, one hold and terminal history retain exact identity',
  ],
  'activityTimeline': [
    'paging uses the SDK cursors independently, retains a failed page, retries only its source, and stops at depth',
    'mounted History retries one failed source, retains stale rows, and opens order, position and exact market with Back',
    'preview Wallet History mounts even when portfolio fails, without lifting the order gate or replaying legacy actions',
  ],
  'claimRecovery': [
    'only the SDK payout vector settles shares, including confirmed zero and asymmetric splits',
    'simultaneous Wallet and detail claims use one condition lock across both outcomes and restart',
    'mounted claim review supports retry, BConfirm and verified credit without a second hold',
  ],
  'watchlistState': [
    'whole fixture and individual lines persist independently, replacing No loses only that baseline',
  ],
  'watchAlerts': [
    'foreground monitor discards late reads, rejects replays and persists the first fresh quote after resume',
    'a mounted Watchlist reviews replacements, handles Back, and keeps alerts after removing a save',
    'reconnect, retry and a closed round recover or keep Save blocked without moving the draft subject',
  ],
  'updatesDigest': [
    'Separate orders retain partial receipts and a later collection enriches one dated award',
    'Replay and late account reads cannot change private badges or redirect an earlier round',
  ],
  'minimumOrderSize': [
    'uses Polymarket share minimum and reports approximate required spend',
  ],
  'profileCurrency': [
    'Profile settings change live amounts in both directions and restore the saved denomination',
    'Verified Profile equivalents preserve profit direction, exact zero and missing figures',
    'Profile expires quotes, rejects failed and late reads and recovers from the next verified response',
    'A delayed stored preference cannot replace a more recent user selection',
    'Profile respects provider freshness and recovers on receipt of a valid quote',
    'Changing Profile units leaves the live sale review and native position precision intact',
    'Preview renders native cash, mark and signed P&L with current INR equivalents only',
  ],
  'venueEligibility': [
    'A failed location lookup preserves the searched and saved Under quote in match detail',
    'Affirmative pauses and closures override clearance while missing venue evidence stays unknown',
    'A live fixture ignores repeated kickoff but closes at a separate elapsed line deadline',
    'A kickoff repeated as endDate cannot turn a pause or missing acceptance into a close',
    'Unknown public evidence never renders as a suspension, even with viewer clearance',
    'Pending denied and unavailable location checks leave open lines inspectable with preview locked',
    'A targeted retry survives obsolete sibling reads and retires pending work on disposal',
  ],
  'usePolymarketUserStream': [
    'user trade events reconcile partial and complete fills by order ID',
    'user cancellation events remove the matching open order',
    'cumulative order and REST sizes never add the same trade twice without associate_trades',
    'failed settlements cannot close a maker or taker order in either SDK or wire format',
    'unidentifiable fill updates cannot close an order',
    'terminal order updates remove a partial and a delayed update cannot put it back',
    'user stream retries use capped exponential backoff with jitter',
    'repeated connection failures request only one resync at reconnect',
    'reconnect stays pending and degraded when REST resync rejects, then retries',
  ],
};

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const revision = git('rev-parse', 'HEAD');
const clean = () => !git('status', '--porcelain', '--', ':/');
const startedClean = clean();
const files = new Map();
const suites = {};
for (const list of Object.values(areas)) {
  for (const key of list.split(' ')) {
    const file = resolve('features/polymarket/' + key + (key === 'profileCurrency' ? '.test.tsx' : '.test.ts'));
    files.set(file, key);
    suites[key] = { pass: [], fail: [], blocked: [] };
    if (!existsSync(file)) suites[key].blocked.push('Missing suite');
  }
}
const errors = [];
const available = [...files.keys()].filter(file => existsSync(file));
if (!available.length) throw new Error('Run from apps/hybrid-expo with the offline suites installed');
const stream = run({ files: available, concurrency: 3 });
for await (const { type, data } of stream) {
  if (type !== 'test:pass' && type !== 'test:fail') continue;
  const key = files.get(data.file);
  if (!key) {
    errors.push('Unattributed result: ' + data.name);
    continue;
  }
  const state = data.skip || data.todo ? 'blocked' : type === 'test:fail' ? 'fail' : 'pass';
  suites[key][state].push(data.name);
}
for (const [key, suite] of Object.entries(suites)) {
  if (!required[key]?.length) suite.blocked.push('No expected cases for ' + key);
  for (const name of required[key] ?? []) {
    if (!suite.pass.includes(name) && !suite.fail.includes(name)) suite.blocked.push('No passing result for ' + name);
  }
}
if (!startedClean || !clean() || git('rev-parse', 'HEAD') !== revision) errors.push('Unpinned working tree');
const rows = [];
for (const issue of [...Array.from({ length: 37 }, (_, i) => 1628 + i), 1736, 1800, 1803]) {
  const evidence = areas[issue]?.split(' ') ?? [];
  const missing = evidence.filter(key => !suites[key]?.pass.length || suites[key].blocked.length);
  const failed = evidence.filter(key => suites[key]?.fail.length);
  const status = failed.length ? 'fail' : errors.length || missing.length || !evidence.length ? 'blocked' : 'pass';
  rows.push({ issue, status, evidence, missing, failed });
}
const automated = rows.every(row => row.status === 'pass');
console.log(JSON.stringify({ revision, runtime: process.version, platform: process.platform,
  mode: 'offline doubles', automated, scope: 'Named offline tests, not a continuous device walkthrough',
  pending: [
    { owner: 'Bibhu', area: 'Device', reason: 'Native focus, large text, reduced motion, media fallback and layout need a device.' },
    { owner: 'Bibhu', area: 'Navigation', reason: 'NBA route restoration does not establish a full detail walkthrough.' },
    { owner: 'Bibhu', area: 'Confirmation', reason: 'Rendered hold and simulated dispatch run separately. Verify the continuous journey.' },
    { owner: 'Bibhu', area: 'Account', reason: 'Provider connectivity and manual fill evidence cannot be established with doubles.' },
  ], device: 'pending', manual: 'pending', releaseAuthorized: false,
  rows, errors, suites }, null, 2));
if (!automated) process.exitCode = 1;
