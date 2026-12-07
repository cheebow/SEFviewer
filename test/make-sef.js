// テスト用: 仕様どおりの .sef を組み立てる
import { deflateSync } from 'node:zlib';

let sjisTable = null;
function buildSjisTable() {
  const decoder = new TextDecoder('shift_jis', { fatal: true });
  const table = new Map();
  const tryAdd = (bytes) => {
    try {
      const ch = decoder.decode(Uint8Array.from(bytes));
      if ([...ch].length === 1 && !table.has(ch)) table.set(ch, bytes);
    } catch { /* 未定義のコード */ }
  };
  for (let b = 0; b < 0x80; b++) table.set(String.fromCharCode(b), [b]);
  for (let b = 0xa1; b <= 0xdf; b++) tryAdd([b]);
  for (let lead = 0x81; lead <= 0xfc; lead++) {
    if (lead >= 0xa0 && lead <= 0xdf) continue;
    for (let trail = 0x40; trail <= 0xfc; trail++) tryAdd([lead, trail]);
  }
  return table;
}

/** 文字列を Shift_JIS のバイト配列にする */
export function sjis(text) {
  sjisTable ??= buildSjisTable();
  const out = [];
  for (const ch of text) {
    const bytes = sjisTable.get(ch);
    if (!bytes) throw new Error(`Shift_JIS にできない文字: ${ch}`);
    out.push(...bytes);
  }
  return out;
}

/** 文字列を RTF の \'hh 列(Shift_JIS)にする */
export function sjisHex(text) {
  // 2 バイト文字は後続バイトが \ { } になり得るので、両方のバイトを \'hh にする
  return [...text]
    .map((ch) => {
      const bytes = sjis(ch);
      return bytes.length === 1 && bytes[0] < 0x80 ? ch : bytes.map((b) => `\\'${b.toString(16)}`).join('');
    })
    .join('');
}

const toBytes = (v) => (typeof v === 'string' ? Uint8Array.from(v, (ch) => ch.charCodeAt(0) & 0xff) : Uint8Array.from(v));

/**
 * @param {{depth: number, title: string, rtf?: string | Uint8Array | number[] | null}[]} nodes
 * @param {object} [tweak] 壊れたファイルを作るための上書き
 *   version / tvNum / txtNum / recNum: ヘッダ値の上書き
 *   parts(p): { tv, text, recs } を書き換えるコールバック
 *   payload: 圧縮済みペイロードを丸ごと差し替え
 */
export function makeSef(nodes, tweak = {}) {
  const tv = [];
  const text = [];
  const recs = [];
  for (const node of nodes) {
    tv.push(...Array(node.depth).fill(0x09), ...sjis(node.title), 0x0d, 0x0a);
    const rec = new Uint8Array(30);
    if (node.rtf != null) {
      const body = toBytes(node.rtf);
      text.push(...body);
      rec[0] = 1;
      new DataView(rec.buffer).setUint32(1, body.length, true);
    }
    rec.fill(0xee, 5); // 補足情報(読み手は無視する)
    recs.push(...rec);
  }

  const parts = { tv: Uint8Array.from(tv), text: Uint8Array.from(text), recs: Uint8Array.from(recs) };
  tweak.parts?.(parts);

  const payload = tweak.payload ?? deflateSync(Buffer.concat([parts.tv, parts.text, parts.recs]));
  const header = new Uint8Array(15);
  header.set(tweak.version ?? [3, 3, 0]);
  const view = new DataView(header.buffer);
  view.setInt32(3, tweak.tvNum ?? parts.tv.length, true);
  view.setInt32(7, tweak.txtNum ?? parts.text.length, true);
  view.setInt32(11, tweak.recNum ?? parts.recs.length, true);
  return new Uint8Array(Buffer.concat([header, payload]));
}
