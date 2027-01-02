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
  1659: 'orderLifecycle',
  1660: 'activityTimeline',
  1661: 'claimRecovery',
  1662: 'watchlistState',
  1663: 'watchAlerts',
  1664: 'updatesDigest',
  1736: 'minimumOrderSize marketBuy limitBuy sellPosition expoJourneys',
};

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const revision = git('rev-parse', 'HEAD');
const clean = () => !git('status', '--porcelain', '--', ':/');
const startedClean = clean();
const files = new Map();
const suites = {};
for (const list of Object.values(areas)) {
  for (const key of list.split(' ')) {
    const file = resolve('features/polymarket/' + key + '.test.ts');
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
  if (!suite.pass.length && !suite.fail.length && !suite.blocked.length) suite.blocked.push('No test observations: ' + key);
}
if (!startedClean || !clean() || git('rev-parse', 'HEAD') !== revision) errors.push('Unpinned working tree');
const rows = [];
for (const issue of [...Array.from({ length: 37 }, (_, i) => 1628 + i), 1736]) {
  const evidence = areas[issue]?.split(' ') ?? [];
  const missing = evidence.filter(key => !suites[key]?.pass.length || suites[key].blocked.length);
  const failed = evidence.filter(key => suites[key]?.fail.length);
  const status = failed.length ? 'fail' : errors.length || missing.length || !evidence.length ? 'blocked' : 'pass';
  rows.push({ issue, status, evidence, missing, failed });
}
const automated = rows.every(row => row.status === 'pass');
console.log(JSON.stringify({ revision, runtime: process.version, platform: process.platform,
  mode: 'offline doubles', automated, device: 'pending', manual: 'pending', releaseAuthorized: false,
  rows, errors, suites }, null, 2));
if (!automated) process.exitCode = 1;
