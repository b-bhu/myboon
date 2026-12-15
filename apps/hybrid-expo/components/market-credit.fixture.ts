import { URL } from 'node:url';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import ts from 'typescript';

// The mobile component tests use VM modules with native views replaced by host strings.
export function creditFixture(openURL = async (_url: string) => {}) {
  const source = readFileSync(new URL('./MarketCredit.tsx', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React,
  } });
  const exports = {} as typeof import('./MarketCredit');
  runInNewContext(outputText, { React, exports, require: (id: string) => id === 'react' ? React : ({ View: 'View', Text: 'Text', Linking: { openURL } }) });
  return exports;
}
