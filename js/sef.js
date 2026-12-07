// StoryEditor v3.3 (.sef) リーダー
// 仕様: https://cheebow.info/docs/sef-format.html

const HEADER_SIZE = 15;
const RECORD_SIZE = 30;

export class SefError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'SefError';
    this.code = code;
  }
}

async function inflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function parseTree(text) {
  const lines = text.split(/\r\n|\r|\n/);
  while (lines.length && lines[lines.length - 1] === '') lines.pop();

  const nodes = [];
  const roots = [];
  const stack = [];
  for (const line of lines) {
    let tabs = 0;
    while (line.charCodeAt(tabs) === 0x09) tabs++;
    while (stack.length > tabs) stack.pop();
    const parent = stack.length ? stack[stack.length - 1] : null;
    const node = {
      id: nodes.length,
      title: line.slice(tabs),
      depth: stack.length,
      parent,
      children: [],
      rtf: null,
    };
    (parent ? parent.children : roots).push(node);
    nodes.push(node);
    stack.push(node);
  }
  return { nodes, roots };
}

/**
 * @param {ArrayBuffer | Uint8Array} input .sef ファイルの中身
 * @returns {Promise<{version: string, roots: object[], nodes: object[]}>}
 */
export async function parseSef(input) {
  const file = input instanceof Uint8Array ? input : new Uint8Array(input);

  if (file.length < HEADER_SIZE) {
    throw new SefError('TOO_SHORT', 'ファイルが短すぎます(ヘッダの 15 バイトに届きません)。');
  }
  if (file[0] !== 3 || file[1] !== 3 || file[2] !== 0) {
    throw new SefError(
      'VERSION',
      `対応していないバージョンです(${file[0]}.${file[1]}.${file[2]})。StoryEditor v3.3 形式のファイルだけ読み込めます。`,
    );
  }

  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const tvNum = view.getInt32(3, true);
  const txtNum = view.getInt32(7, true);
  const recNum = view.getInt32(11, true);
  if (tvNum < 0 || txtNum < 0 || recNum < 0) {
    throw new SefError('NEGATIVE', 'ヘッダのサイズ情報が不正です(負の値)。');
  }

  let data;
  try {
    data = await inflate(file.subarray(HEADER_SIZE));
  } catch {
    throw new SefError('INFLATE', '圧縮データを展開できませんでした。ファイルが壊れている可能性があります。');
  }

  if (data.length < tvNum + txtNum + recNum) {
    throw new SefError('TRUNCATED', '展開後のデータがヘッダの示すサイズに足りません。ファイルが壊れている可能性があります。');
  }
  if (recNum % RECORD_SIZE !== 0) {
    throw new SefError('RECORD_SIZE', 'レコード部のサイズが 30 の倍数ではありません。');
  }

  const treeText = new TextDecoder('shift_jis').decode(data.subarray(0, tvNum));
  const { nodes, roots } = parseTree(treeText);

  const recCount = recNum / RECORD_SIZE;
  if (recCount !== nodes.length) {
    throw new SefError(
      'COUNT_MISMATCH',
      `ツリーのノード数(${nodes.length})とレコード数(${recCount})が一致しません。`,
    );
  }

  const textStart = tvNum;
  const recStart = tvNum + txtNum;
  const recView = new DataView(data.buffer, data.byteOffset + recStart, recNum);
  let offset = 0;
  for (let i = 0; i < recCount; i++) {
    const saved = recView.getUint8(i * RECORD_SIZE) !== 0;
    if (!saved) continue;
    const size = recView.getUint32(i * RECORD_SIZE + 1, true);
    if (offset + size > txtNum) {
      throw new SefError('TEXT_SIZE', '本文サイズの合計がヘッダの値を超えています。ファイルが壊れている可能性があります。');
    }
    nodes[i].rtf = data.subarray(textStart + offset, textStart + offset + size);
    offset += size;
  }
  if (offset !== txtNum) {
    throw new SefError('TEXT_SIZE', '本文サイズの合計がヘッダの値と一致しません。ファイルが壊れている可能性があります。');
  }

  return { version: '3.3.0', roots, nodes };
}
