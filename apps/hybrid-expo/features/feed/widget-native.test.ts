import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('Android prebuild generates private Feed resources and only uses a public HTTPS base', async () => {
  const root = await mkdtemp(join(tmpdir(), 'myboon-widget-'));
  const previous = process.env.EXPO_PUBLIC_API_BASE_URL;
  const main = join(root, 'app/src/main');
  const configure = require('../../plugins/feed-widget');
  const app = require('../../app.json').expo;
  const generate = async (url: string) => {
    process.env.EXPO_PUBLIC_API_BASE_URL = url;
    const config = configure(app);
    await config.mods.android.dangerous({
      ...config, modRequest: { platformProjectRoot: root }, modResults: {},
    });
    return readFile(join(main, 'java', ...app.android.package.split('.'), 'FeedWidget.java'), 'utf8');
  };
  try {
    const receiver = await generate('https://api.example.org/v1/');
    assert.ok(receiver.includes('package ' + app.android.package + ';'));
    assert.ok(receiver.includes('String API = "https://api.example.org/v1"'));
    assert.match(receiver, /\/market\/activity\/timeline/);
    assert.match(receiver, /&activityEventId=/);
    assert.match(receiver, /SocketTimeoutException timeout/);
    assert.match(receiver, /Tap " \+ MODES\[mode\] \+ " to retry/);
    assert.doesNotMatch(receiver, /new Tile\("Offline"\)/);
    assert.doesNotMatch(receiver, /token-heatmap|&mint=|getString\("address"\)/);
    const provider = await readFile(join(main, 'res/xml/feed_widget_info.xml'), 'utf8');
    assert.match(provider, /updatePeriodMillis="1800000"/);
    const layout = await readFile(join(main, 'res/layout/feed_widget.xml'), 'utf8');
    for (const id of ['latest', 'calendar', 'activity', 'target', 'line', 'stamp']) {
      assert.ok(layout.includes('@+id/feed_' + id));
    }
    for (const base of ['', 'http://localhost:3000', 'https://api.example.org/?key=secret']) {
      assert.ok((await generate(base)).includes('String API = ""'));
    }
  } finally {
    if (previous === undefined) delete process.env.EXPO_PUBLIC_API_BASE_URL;
    else process.env.EXPO_PUBLIC_API_BASE_URL = previous;
    await rm(root, { recursive: true, force: true });
  }
});
