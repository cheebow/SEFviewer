import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSef, SefError } from '../js/sef.js';
import { makeSef } from './make-sef.js';

// 仕様ページの例と同じ形のツリー
const SAMPLE = [
  { depth: 0, title: 'サンタクロースの贈り物', rtf: '{\\rtf1 root\\par}' },
  { depth: 1, title: '現在', rtf: null },
  { depth: 2, title: '喫茶店で待ち合わせ', rtf: '{\\rtf1 cafe\\par}' },
  { depth: 1, title: '過去', rtf: '{\\rtf1 past\\par}' },
  { depth: 2, title: '学校帰り', rtf: null },
  { depth: 2, title: '公園', rtf: '{\\rtf1 park\\par}' },
];

const ascii = (bytes) => String.fromCharCode(...bytes);

test('ツリーと本文を復元する', async () => {
  const doc = await parseSef(makeSef(SAMPLE));
  assert.equal(doc.nodes.length, 6);
  assert.deepEqual(doc.nodes.map((n) => [n.depth, n.title]), SAMPLE.map((n) => [n.depth, n.title]));

  assert.equal(doc.roots.length, 1);
  const [root] = doc.roots;
  assert.deepEqual(root.children.map((n) => n.title), ['現在', '過去']);
  assert.deepEqual(root.children[0].children.map((n) => n.title), ['喫茶店で待ち合わせ']);
  assert.deepEqual(root.children[1].children.map((n) => n.title), ['学校帰り', '公園']);
  assert.equal(root.children[1].children[1].parent, root.children[1]);

  // Saved=0 のノードは本文なし、それ以外は Size どおりに切り出される
  assert.deepEqual(
    doc.nodes.map((n) => (n.rtf ? ascii(n.rtf) : null)),
    SAMPLE.map((n) => n.rtf),
  );
});

test('ArrayBuffer も受け取れる', async () => {
  const bytes = makeSef(SAMPLE);
  const doc = await parseSef(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  assert.equal(doc.nodes.length, 6);
});

test('複数のルートと、解凍後の余剰バイトを許容する', async () => {
  const doc = await parseSef(
    makeSef(
      [
        { depth: 0, title: 'A', rtf: 'aa' },
        { depth: 1, title: 'A1' },
        { depth: 0, title: 'B', rtf: 'bbb' },
      ],
      {
        parts: (p) => {
          p.recs = Uint8Array.from([...p.recs, 1, 2, 3]);
        },
        recNum: 90,
      },
    ),
  );
  assert.deepEqual(doc.roots.map((n) => n.title), ['A', 'B']);
  assert.equal(ascii(doc.nodes[2].rtf), 'bbb');
});

const rejects = (name, bytes, code) =>
  test(`破損を検出: ${name}`, async () => {
    await assert.rejects(parseSef(bytes), (err) => err instanceof SefError && err.code === code);
  });

rejects('15 バイト未満', new Uint8Array(10), 'TOO_SHORT');
rejects('バージョン違い', makeSef(SAMPLE, { version: [3, 2, 0] }), 'VERSION');
rejects('負のサイズ', makeSef(SAMPLE, { tvNum: -1 }), 'NEGATIVE');
rejects('zlib として展開できない', makeSef(SAMPLE, { payload: Buffer.from('not zlib data at all') }), 'INFLATE');
rejects('展開後の長さ不足', makeSef(SAMPLE, { txtNum: 100000 }), 'TRUNCATED');
rejects('RecNum が 30 の倍数でない', makeSef(SAMPLE, { recNum: 179 }), 'RECORD_SIZE');
rejects(
  'レコード数とノード数の不一致',
  makeSef(SAMPLE, { parts: (p) => { p.recs = p.recs.subarray(0, 150); } }),
  'COUNT_MISMATCH',
);
rejects(
  'Size 合計が TxtNum より小さい',
  makeSef(SAMPLE, { parts: (p) => { new DataView(p.recs.buffer).setUint32(1, 3, true); } }),
  'TEXT_SIZE',
);
rejects(
  'Size 合計が TxtNum より大きい',
  makeSef(SAMPLE, { parts: (p) => { new DataView(p.recs.buffer).setUint32(1, 9999, true); } }),
  'TEXT_SIZE',
);
