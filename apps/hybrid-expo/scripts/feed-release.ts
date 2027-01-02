import { readFileSync } from 'node:fs';
import { assess } from './feed-release-report';

try {
  const report = assess(JSON.parse(readFileSync(process.argv[2]!, 'utf8')));
  console.log(JSON.stringify(report, null, 2));
  if (!report.passed) process.exitCode = 1;
} catch {
  console.error('Missing or invalid offline measurements. Promotion blocked.');
  process.exitCode = 1;
}
