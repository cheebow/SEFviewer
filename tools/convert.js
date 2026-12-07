#!/usr/bin/env node
// 動作確認用: .sef をコマンドラインで Markdown / HTML に変換する
//   node tools/convert.js samples/foo.sef          → ツリーの一覧を表示
//   node tools/convert.js samples/foo.sef md       → Markdown を標準出力へ
//   node tools/convert.js samples/foo.sef html     → HTML を標準出力へ
import { readFile } from 'node:fs/promises';
import { parseSef } from '../js/sef.js';
import { bodyOf, toMarkdown, toHtml } from '../js/export.js';

const [path, format] = process.argv.slice(2);
if (!path) {
  console.error('使い方: node tools/convert.js <file.sef> [md|html]');
  process.exit(1);
}

const doc = await parseSef(new Uint8Array(await readFile(path)));
if (format === 'md') {
  process.stdout.write(toMarkdown(doc.roots));
} else if (format === 'html') {
  process.stdout.write(toHtml(doc.roots));
} else {
  for (const node of doc.nodes) {
    const chars = bodyOf(node).reduce((sum, p) => sum + p.runs.reduce((s, r) => s + r.text.length, 0), 0);
    console.log(`${'  '.repeat(node.depth)}${node.title || '(無題)'}  [${node.rtf ? `${chars} 文字` : '本文なし'}]`);
  }
}
