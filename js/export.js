// ツリー(sef.js のノード)を Markdown / HTML に書き出す
import { parseRtf, isEmptyParagraph } from './rtf.js';

/** ノードの本文を段落配列で返す(結果はノードにキャッシュする) */
export function bodyOf(node) {
  if (!node.paragraphs) node.paragraphs = node.rtf ? parseRtf(node.rtf) : [];
  return node.paragraphs;
}

function hasContent(node) {
  return bodyOf(node).some((p) => !isEmptyParagraph(p)) || node.children.some(hasContent);
}

/** 深さ優先で [{ node, level }] に並べる。level は書き出しの起点を 0 とした深さ */
export function flatten(roots, { skipEmpty = false } = {}) {
  const out = [];
  const walk = (node, level) => {
    if (skipEmpty && !hasContent(node)) return;
    out.push({ node, level });
    for (const child of node.children) walk(child, level + 1);
  };
  for (const root of roots) walk(root, 0);
  return out;
}

// ---------------------------------------------------------------- Markdown

const escMd = (text) => text.replace(/[\\`*_[\]<>&~]/g, '\\$&');
const isSpace = (ch) => ch === '' || /\s/u.test(ch);
const isPunct = (ch) => /[\p{P}\p{S}]/u.test(ch);
const firstChar = (s) => (s ? String.fromCodePoint(s.codePointAt(0)) : '');
const lastChar = (s) => (s ? [...s.slice(-2)].pop() : '');

/** 段落を \line の位置で行に分ける */
function splitLines(paragraph) {
  const lines = [[]];
  for (const run of paragraph.runs) {
    run.text.split('\n').forEach((part, idx) => {
      if (idx > 0) lines.push([]);
      if (part) lines[lines.length - 1].push({ ...run, text: part });
    });
  }
  return lines;
}

function lineToMd(runs) {
  let out = '';
  let afterMarker = false; // 直前が Markdown の装飾記号で終わっているか
  runs.forEach((run, idx) => {
    const decorated = run.b || run.i || run.u || run.s;
    const [, lead, core, trail] = /^(\s*)([\s\S]*?)(\s*)$/u.exec(run.text);
    if (!decorated || !core) {
      out += escMd(run.text);
      afterMarker = false;
      return;
    }
    out += lead;

    let inner = escMd(core);
    if (run.u) inner = `<u>${inner}</u>`;

    // CommonMark の強調は前後の文字種によって効かないことがある(「**「強調」**の」など)。
    // 効かない並びのときは HTML タグで書く。
    const prev = lastChar(out);
    const next = trail ? firstChar(trail) : firstChar(runs[idx + 1]?.text ?? '');
    const openOk = !isPunct(firstChar(inner)) || isSpace(prev) || isPunct(prev);
    const closeOk = !isPunct(lastChar(inner)) || isSpace(next) || isPunct(next);
    const md = !afterMarker && openOk && closeOk;

    if (run.s) inner = md ? `~~${inner}~~` : `<del>${inner}</del>`;
    if (run.i) inner = md ? `*${inner}*` : `<em>${inner}</em>`;
    if (run.b) inner = md ? `**${inner}**` : `<strong>${inner}</strong>`;

    out += inner + trail;
    afterMarker = md && (run.s || run.i || run.b) && !trail;
  });

  // 行頭の空白はコードブロック扱いを避けるため NBSP にする
  out = out.replace(/^[ \t]+/, (ws) => ws.replace(/\t/g, '    ').replace(/ /g, '\u00A0'));
  // 行頭で見出し・リスト・水平線になる記号をエスケープ
  out = out.replace(/^([#+\-=])/, '\\$1').replace(/^(\d+)([.)])/, '$1\\$2');
  return out.trimEnd();
}

function bodyToMd(paragraphs) {
  // 連続する行は改行(行末スペース 2 つ)でつなぎ、空行で段落を分ける
  const blocks = [];
  let current = [];
  for (const paragraph of paragraphs) {
    for (const runs of splitLines(paragraph)) {
      const line = lineToMd(runs);
      if (line.trim() === '') {
        if (current.length) blocks.push(current);
        current = [];
      } else {
        current.push(line);
      }
    }
  }
  if (current.length) blocks.push(current);
  return blocks.map((lines) => lines.join('  \n')).join('\n\n');
}

export function toMarkdown(roots, options = {}) {
  const parts = [];
  for (const { node, level } of flatten(roots, options)) {
    const title = escMd(node.title).replace(/#/g, '\\#').trim() || '(無題)';
    parts.push(`${'#'.repeat(Math.min(level + 1, 6))} ${title}`);
    const body = bodyToMd(bodyOf(node));
    if (body) parts.push(body);
  }
  return parts.join('\n\n') + '\n';
}

// -------------------------------------------------------------------- HTML

export const escHtml = (text) =>
  String(text).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

/** 文字数がいちばん多い文字サイズ(= 標準サイズ)を求める */
export function baseSizeOf(nodes) {
  const counts = new Map();
  for (const node of nodes) {
    for (const paragraph of bodyOf(node)) {
      for (const run of paragraph.runs) {
        if (run.size) counts.set(run.size, (counts.get(run.size) ?? 0) + run.text.length);
      }
    }
  }
  let best = null;
  for (const [size, count] of counts) {
    if (best === null || count > counts.get(best)) best = size;
  }
  return best;
}

function runToHtml(run, baseSize) {
  let html = escHtml(run.text).replace(/\n/g, '<br>');
  if (run.s) html = `<s>${html}</s>`;
  if (run.u) html = `<u>${html}</u>`;
  if (run.i) html = `<em>${html}</em>`;
  if (run.b) html = `<strong>${html}</strong>`;
  const styles = [];
  if (run.color && /^#[0-9a-f]{6}$/.test(run.color)) styles.push(`color:${run.color}`);
  if (run.size && baseSize && run.size !== baseSize) styles.push(`font-size:${+(run.size / baseSize).toFixed(2)}em`);
  if (styles.length) html = `<span style="${styles.join(';')}">${html}</span>`;
  return html;
}

/** 本文を <p> の並びにする。プレビューでも使う */
export function bodyToHtml(paragraphs, baseSize = null) {
  return paragraphs
    .map((p) => `<p>${p.runs.map((run) => runToHtml(run, baseSize)).join('') || '<br>'}</p>`)
    .join('\n');
}

const DOCUMENT_CSS = `
:root { color-scheme: light dark; }
body { max-width: 42em; margin: 2em auto; padding: 0 1em; line-height: 1.8;
  font-family: "Hiragino Sans", "Yu Gothic", "Meiryo", system-ui, sans-serif; }
h1, h2, h3, h4, h5, h6 { line-height: 1.4; margin: 2em 0 0.8em; }
p { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
nav { margin-bottom: 3em; padding: 1em 1.5em; border: 1px solid color-mix(in srgb, currentColor 25%, transparent); border-radius: 6px; }
nav ul { list-style: none; margin: 0; padding: 0; }
nav a { text-decoration: none; }
nav a:hover { text-decoration: underline; }
`;

export function toHtml(roots, options = {}) {
  const items = flatten(roots, options);
  const baseSize = baseSizeOf(items.map((item) => item.node));
  const docTitle = options.title ?? roots[0]?.title ?? 'SEF';
  const label = (node) => escHtml(node.title.trim() || '(無題)');

  const toc = items
    .map(({ node, level }) => `<li style="margin-left:${level * 1.2}em"><a href="#n${node.id}">${label(node)}</a></li>`)
    .join('\n');

  const sections = items
    .map(({ node, level }) => {
      const h = `h${Math.min(level + 1, 6)}`;
      const body = bodyToHtml(bodyOf(node), baseSize);
      return `<section>\n<${h} id="n${node.id}">${label(node)}</${h}>\n${body}\n</section>`;
    })
    .join('\n');

  return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escHtml(docTitle)}</title>
<style>${DOCUMENT_CSS}</style>
</head>
<body>
<nav aria-label="目次">
<ul>
${toc}
</ul>
</nav>
${sections}
</body>
</html>
`;
}
