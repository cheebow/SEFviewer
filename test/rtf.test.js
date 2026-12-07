import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRtf } from '../js/rtf.js';
import { sjis, sjisHex } from './make-sef.js';

const HEAD = '{\\rtf1\\ansi\\ansicpg932\\deff0{\\fonttbl{\\f0\\fnil\\fcharset128 \\\'82\\\'6c\\\'82\\\'72 \\\'96\\\'be\\\'92\\\'a9;}{\\f1\\fswiss\\fcharset0 Arial;}}{\\colortbl ;\\red255\\green0\\blue0;\\red0\\green0\\blue0;}';
const texts = (paragraphs) => paragraphs.map((p) => p.runs.map((r) => r.text).join(''));

test('段落とヘッダ類の読み飛ばし', () => {
  const out = parseRtf(`${HEAD}{\\stylesheet{\\s0 Normal;}}{\\info{\\title secret}}{\\*\\generator Riched20;}\\viewkind4\\uc1\\pard\\f0\\fs20 one\\par two\\par\r\n\\par three\\par\r\n}`);
  assert.deepEqual(texts(out), ['one', 'two', '', 'three']);
});

test("\\'hh の Shift_JIS 2 バイト文字(0x5C を含む「表」も)", () => {
  const out = parseRtf(`${HEAD}\\pard\\f0 ${sjisHex('吾輩は猫である。表示ソフト')}\\par}`);
  assert.deepEqual(texts(out), ['吾輩は猫である。表示ソフト']);
});

test('生の 8bit バイトと、エスケープされた後続バイト', () => {
  // 「表」= 95 5C、「本」= 96 7B。後続バイトの \ { } が \\ \{ \} とエスケープされて出てくる形
  const body = sjis('日本語の表').flatMap((b) => (b === 0x5c || b === 0x7b || b === 0x7d ? [0x5c, b] : [b]));
  const bytes = [...Buffer.from(`${HEAD}\\pard\\f0 `, 'latin1'), ...body, ...Buffer.from('\\par}', 'latin1')];
  assert.deepEqual(texts(parseRtf(Uint8Array.from(bytes))), ['日本語の表']);
});

test('フォントの文字セットごとに復号する', () => {
  const out = parseRtf(`${HEAD}\\pard\\f1 caf\\'e9 \\f0 ${sjisHex('珈琲')}\\par}`);
  assert.deepEqual(texts(out), ['café 珈琲']);
});

test('\\uN と \\uc の代替文字', () => {
  assert.deepEqual(texts(parseRtf(`${HEAD}\\uc1 A\\u26085?B\\u-10179?\\u-8704?C\\par}`)), ['A日B\u{1F600}C']);
  assert.deepEqual(texts(parseRtf(`${HEAD}\\uc2 A\\u26085\\'93\\'faB\\par}`)), ['A日B']);
  assert.deepEqual(texts(parseRtf(`${HEAD}\\uc0 A\\u26085 B\\par}`)), ['A日B']);
});

test('文字装飾・色・サイズ', () => {
  const [p] = parseRtf(`${HEAD}\\pard\\fs20 a{\\b b{\\i c}}\\ul d\\ulnone\\strike e\\strike0\\cf1 f\\cf2 g\\cf0\\fs40 h\\plain i\\par}`);
  const pick = (r) => [r.text, r.b, r.i, r.u, r.s, r.color, r.size];
  assert.deepEqual(p.runs.map(pick), [
    ['a', false, false, false, false, null, 10],
    ['b', true, false, false, false, null, 10],
    ['c', true, true, false, false, null, 10],
    ['d', false, false, true, false, null, 10],
    ['e', false, false, false, true, null, 10],
    ['f', false, false, false, false, '#ff0000', 10],
    ['g', false, false, false, false, null, 10], // 黒は既定色として扱う
    ['h', false, false, false, false, null, 20],
    ['i', false, false, false, false, null, null],
  ]);
});

test('特殊文字と制御記号', () => {
  const out = parseRtf(`${HEAD}a\\tab b\\line c\\~d\\{e\\}\\\\ \\ldblquote q\\rdblquote\\emdash\\par}`);
  assert.deepEqual(texts(out), ['a\tb\nc d{e}\\ “q”—']);
});

test('画像はプレースホルダにし、隠し文字は落とす', () => {
  const out = parseRtf(`${HEAD}a{\\pict\\wmetafile8 0102030405}b{\\v hidden}c\\par}`);
  assert.deepEqual(texts(out), ['a[画像]bc']);
});

test('壊れた入力でも例外を出さない', () => {
  assert.deepEqual(parseRtf(''), []);
  assert.deepEqual(texts(parseRtf('}}}{\\b abc')), ['abc']);
  assert.deepEqual(texts(parseRtf("{\\rtf1 a\\'zzb\\")), ['ab']);
});
