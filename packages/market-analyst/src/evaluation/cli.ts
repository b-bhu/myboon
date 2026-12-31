import { render, replay } from './replay.js';
import type { Mode } from './types.js';

function arg(name: string) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const fixture = arg('--fixture') ?? 'synthetic-v1';
const mode = (arg('--mode') ?? 'offline') as Mode;
if (mode !== 'offline') {
  console.error('Only --mode offline is available');
  process.exit(1);
}
process.stdout.write(render(replay(fixture, mode)));
