import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSef } from '../js/sef.js';
import { toMarkdown, toHtml, bodyToHtml } from '../js/export.js';
import { makeSef, sjisHex } from './make-sef.js';

const HEAD = '{\\rtf1\\ansi\\ansicpg932\\deff0{\\fonttbl{\\f0\\fnil\\fcharset128 Mincho;}}{\\colortbl ;\\red255\\green0\\blue0;}\\pard\\f0\\fs20 ';
const rtf = (body) => `${HEAD}${body}\\par}`;
const j = sjisHex;

async function load(nodes) {
  return parseSef(makeSef(nodes));
}

test('Markdown: 見出しレベルと段落', async () => {
  const doc = await load([
    { depth: 0, title: '物語', rtf: rtf(`${j('一行目')}\\par ${j('二行目')}\\par\\par ${j('次の段落')}`) },
    { depth: 1, title: '第一章', rtf: null },
    { depth: 2, title: '場面', rtf: rtf(j('本文')) },
  ]);
  assert.equal(
    toMarkdown(doc.roots),
    '# 物語\n\n一行目  \n二行目\n\n次の段落\n\n## 第一章\n\n### 場面\n\n本文\n',
  );
});

test('Markdown: 選択ノード以下は見出しを # から始める / 空ノードの省略', async () => {
  const doc = await load([
    { depth: 0, title: 'R', rtf: null },
    { depth: 1, title: 'A', rtf: rtf('a') },
    { depth: 2, title: 'A1', rtf: null },
    { depth: 1, title: 'B', rtf: null },
    { depth: 2, title: 'B1', rtf: rtf('b') },
  ]);
  assert.equal(toMarkdown([doc.nodes[1]]), '# A\n\na\n\n## A1\n');
  assert.equal(toMarkdown(doc.roots, { skipEmpty: true }), '# R\n\n## A\n\na\n\n## B\n\n### B1\n\nb\n');
});

test('Markdown: 装飾', async () => {
  const doc = await load([
    { depth: 0, title: 'T', rtf: rtf(`${j('これは')}{\\b ${j('太字')}}${j('と')}{\\i ${j('斜体')}}${j('と')}{\\strike ${j('取消')}}${j('と')}{\\ul ${j('下線')}}`) },
  ]);
  assert.equal(toMarkdown(doc.roots), '# T\n\nこれは**太字**と*斜体*と~~取消~~と<u>下線</u>\n');
});

test('Markdown: 強調が効かない並びでは HTML タグにする', async () => {
  const doc = await load([
    // 約物で終わる強調の直後に文字が続くと ** は強調として解釈されない
    { depth: 0, title: 'T', rtf: rtf(`{\\b ${j('「太字」')}}${j('の後')}\\par {\\b a}{\\i b}\\par x{\\b  y }z`) },
  ]);
  assert.equal(toMarkdown(doc.roots), '# T\n\n<strong>「太字」</strong>の後  \n**a**<em>b</em>  \nx **y** z\n');
});

test('Markdown: 記号のエスケープ', async () => {
  const doc = await load([
    { depth: 0, title: '# a*b #', rtf: rtf('# h\\par - item\\par 1. one\\par a*b_c [x] <tag> &amp;\\par     indented') },
  ]);
  assert.equal(
    toMarkdown(doc.roots),
    '# \\# a\\*b \\#\n\n\\# h  \n\\- item  \n1\\. one  \na\\*b\\_c \\[x\\] \\<tag\\> \\&amp;  \n\u00A0\u00A0\u00A0\u00A0indented\n',
  );
});

test('HTML: 構造・装飾・エスケープ', async () => {
  const doc = await load([
    { depth: 0, title: '<script>alert(1)</script>', rtf: rtf(`a<b>&"\\par\\par {\\b B}{\\i I}{\\cf1 red}{\\fs40 big}x\\line y`) },
    { depth: 1, title: '子', rtf: null },
  ]);
  const html = toHtml(doc.roots);
  assert.ok(html.startsWith('<!DOCTYPE html>'));
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('<title>&lt;script&gt;alert(1)&lt;/script&gt;</title>'));
  assert.ok(html.includes('<h1 id="n0">&lt;script&gt;alert(1)&lt;/script&gt;</h1>'));
  assert.ok(html.includes('<h2 id="n1">子</h2>'));
  assert.ok(html.includes('<a href="#n1">子</a>'));
  assert.ok(html.includes('<p>a&lt;b&gt;&amp;&quot;</p>\n<p><br></p>\n<p><strong>B</strong><em>I</em><span style="color:#ff0000">red</span><span style="font-size:2em">big</span>x<br>y</p>'));
});

test('bodyToHtml: 空の本文', () => {
  assert.equal(bodyToHtml([]), '');
});
