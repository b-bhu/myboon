import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';

// Render the real TokenIcon error path without native image or network dependencies.
const mocks: Record<string, unknown> = {
  react: React,
  'react-native': { View: 'View', Text: 'Text', StyleSheet: { create: (styles: unknown) => styles } },
  'expo-image': { Image: 'Image' },
  '@expo/vector-icons/MaterialIcons': 'Icon',
  '@/lib/token-identity': { tokenIconUrl: (url: string) => url },
  '@/theme': { semantic: { background: {}, text: {} }, tokens: { fontSize: {} } },
  '../feed-design': { FEED_TOKENS: { colors: {} } },
  '../feed-updates': { updateTimeAgo: () => '1m ago' },
};

function load(path: string) {
  const source = readFileSync(fileURLToPath(new URL(path, import.meta.url).href), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React,
  } });
  const exports: Record<string, unknown> = {};
  runInNewContext(outputText, { React, exports, require: (id: string) => mocks[id] });
  return exports;
}

test('Latest uses the asset entity for its icon and never falls back to article art for assets', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  mocks['@/components/TokenIcon'] = load('../../components/TokenIcon.tsx');
  const Identity = load('./components/update-header.tsx').Identity as React.ComponentType<{ post: object }>;
  const imageUrl = 'https://publisher.example/article.jpg';
  const bitcoin = { entityType: 'asset', entitySlug: 'bitcoin', entityName: 'Bitcoin', imageUrl };
  let renderer!: ReactTestRenderer;
  await act(() => { renderer = create(<Identity post={bitcoin} />); });
  const images = () => renderer.root.findAllByType('Image' as never);
  const initial = () => renderer.root.findAllByType('Text' as never)[0].children.join('');
  const update = (post: object) => act(() => { renderer.update(<Identity post={post} />); });
  assert.equal(images()[0].props.source.uri, '/tokens/icon/btc');
  await act(() => { images()[0].props.onError(); });
  assert.equal(images().length, 0);
  assert.equal(initial(), 'B');

  await update({ ...bitcoin, entitySlug: 'venice-token', entityName: 'Venice Token', assets: [] });
  assert.equal(images()[0].props.source.uri, '/tokens/icon/vvv');
  await update({ ...bitcoin, entitySlug: 'solana', assets: [{ assetKey: 'bitcoin' }] });
  assert.equal(images()[0].props.source.uri, '/tokens/icon/sol');
  for (const entitySlug of ['btc', 'jpy', 'rlusd', 'other-sol', 'constructor']) {
    await update({ ...bitcoin, entitySlug, assets: [{ assetKey: 'bitcoin' }] });
    assert.equal(images().length, 0);
    assert.equal(initial(), 'B');
  }
  await update({ ...bitcoin, entityType: 'organization' });
  assert.equal(images()[0].props.source, imageUrl);
  await act(() => renderer.unmount());
});
