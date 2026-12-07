// 小さな RTF リーダー。本文テキストと基本的な文字装飾だけを取り出す。
// 戻り値: [{ runs: [{ text, b, i, u, s, color, size }] }]  (1 要素 = 1 段落)

const CHARSET_ENCODING = {
  0: 'windows-1252',
  128: 'shift_jis',
  129: 'euc-kr',
  134: 'gbk',
  136: 'big5',
  161: 'windows-1253',
  162: 'windows-1254',
  163: 'windows-1258',
  177: 'windows-1255',
  178: 'windows-1256',
  186: 'windows-1257',
  204: 'windows-1251',
  222: 'windows-874',
  238: 'windows-1250',
};

const CODEPAGE_ENCODING = {
  874: 'windows-874',
  932: 'shift_jis',
  936: 'gbk',
  949: 'euc-kr',
  950: 'big5',
  1250: 'windows-1250',
  1251: 'windows-1251',
  1252: 'windows-1252',
  1253: 'windows-1253',
  1254: 'windows-1254',
  1255: 'windows-1255',
  1256: 'windows-1256',
  1257: 'windows-1257',
  1258: 'windows-1258',
};

// 本文ではないので丸ごと読み飛ばすグループ
const SKIP_DESTINATIONS = new Set([
  'stylesheet', 'info', 'object', 'header', 'headerl', 'headerr', 'headerf',
  'footer', 'footerl', 'footerr', 'footerf', 'footnote', 'annotation',
  'xe', 'tc', 'generator', 'listtable', 'listoverridetable', 'rsidtbl',
  'themedata', 'colorschememapping', 'latentstyles', 'datastore', 'fldinst',
]);

const SPECIAL_CHARS = {
  lquote: '‘',
  rquote: '’',
  ldblquote: '“',
  rdblquote: '”',
  emdash: '—',
  endash: '–',
  bullet: '•',
  emspace: ' ',
  enspace: ' ',
  qmspace: ' ',
  tab: '\t',
  cell: '\t',
  line: '\n',
};

const UNDERLINE_WORDS = new Set(['ul', 'uld', 'uldb', 'ulw', 'uldash', 'uldashd', 'uldashdd', 'ulwave', 'ulth']);

const decoders = new Map();
function decoderFor(encoding) {
  let d = decoders.get(encoding);
  if (!d) {
    try {
      d = new TextDecoder(encoding);
    } catch {
      d = new TextDecoder('windows-1252');
    }
    decoders.set(encoding, d);
  }
  return d;
}

const isLetter = (c) => (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);
const isDigit = (c) => c >= 0x30 && c <= 0x39;
const hexVal = (c) => {
  if (c >= 0x30 && c <= 0x39) return c - 0x30;
  if (c >= 0x41 && c <= 0x46) return c - 0x37;
  if (c >= 0x61 && c <= 0x66) return c - 0x57;
  return -1;
};

/**
 * @param {Uint8Array | string} input RTF のバイト列(文字列を渡した場合は 1 文字 = 1 バイトとして扱う)
 */
export function parseRtf(input) {
  const bytes = typeof input === 'string' ? Uint8Array.from(input, (ch) => ch.charCodeAt(0) & 0xff) : input;
  const n = bytes.length;

  const fonts = new Map(); // フォント番号 → fcharset
  const colors = []; // 色表(null = 自動色)
  let defaultEncoding = 'shift_jis';
  let defaultFont = null;
  let fontDef = null;
  let colorDef = null;

  let st = { b: false, i: false, u: false, s: false, v: false, cf: 0, fs: null, font: null, uc: 1, dest: null };
  const stack = [];

  const paragraphs = [];
  let runs = [];
  let pending = [];
  let pendingEncoding = null;
  let skip = 0; // \uN の後ろに続く代替文字の残り数

  const appendText = (text) => {
    if (!text || st.dest || st.v) return;
    let color = st.cf > 0 ? colors[st.cf] ?? null : null;
    if (color === '#000000') color = null;
    const size = st.fs ? st.fs / 2 : null;
    const last = runs[runs.length - 1];
    if (last && last.b === st.b && last.i === st.i && last.u === st.u && last.s === st.s && last.color === color && last.size === size) {
      last.text += text;
    } else {
      runs.push({ text, b: st.b, i: st.i, u: st.u, s: st.s, color, size });
    }
  };

  // Shift_JIS などの 2 バイト文字を壊さないよう、バイトは溜めてからまとめて復号する
  const flush = () => {
    if (!pending.length) return;
    const text = decoderFor(pendingEncoding).decode(Uint8Array.from(pending));
    pending = [];
    appendText(text);
  };

  const emitByte = (byte) => {
    if (st.dest === 'colortbl') {
      if (byte === 0x3b) {
        colors.push(colorDef ? '#' + [colorDef.r, colorDef.g, colorDef.b].map((v) => (v & 0xff).toString(16).padStart(2, '0')).join('') : null);
        colorDef = null;
      }
      return;
    }
    if (st.dest || st.v) return;
    const cs = fonts.get(st.font);
    const encoding = CHARSET_ENCODING[cs] ?? defaultEncoding;
    if (pending.length && encoding !== pendingEncoding) flush();
    pendingEncoding = encoding;
    pending.push(byte);
  };

  const endParagraph = () => {
    if (st.dest) return;
    paragraphs.push({ runs });
    runs = [];
  };

  const handleWord = (word, param, hasParam) => {
    if (st.dest === 'fonttbl') {
      if (word === 'f') fontDef = param;
      else if (word === 'fcharset' && fontDef !== null) fonts.set(fontDef, param);
      return;
    }
    if (st.dest === 'colortbl') {
      if (word === 'red' || word === 'green' || word === 'blue') {
        colorDef ??= { r: 0, g: 0, b: 0 };
        colorDef[word[0]] = param;
      }
      return;
    }
    if (st.dest) return;

    const on = !hasParam || param !== 0;
    if (word in SPECIAL_CHARS) return appendText(SPECIAL_CHARS[word]);
    if (UNDERLINE_WORDS.has(word)) return void (st.u = on);
    if (SKIP_DESTINATIONS.has(word)) return void (st.dest = 'skip');

    switch (word) {
      case 'fonttbl': st.dest = 'fonttbl'; break;
      case 'colortbl': st.dest = 'colortbl'; colorDef = null; break;
      case 'pict': appendText('[画像]'); st.dest = 'skip'; break;
      case 'ansicpg': defaultEncoding = CODEPAGE_ENCODING[param] ?? defaultEncoding; break;
      case 'deff': defaultFont = param; if (st.font === null) st.font = param; break;
      case 'uc': st.uc = hasParam ? param : 1; break;
      case 'u': {
        const code = param < 0 ? param + 65536 : param;
        appendText(String.fromCharCode(code));
        skip = st.uc;
        break;
      }
      case 'par': case 'sect': case 'page': case 'row': endParagraph(); break;
      case 'b': st.b = on; break;
      case 'i': st.i = on; break;
      case 'strike': case 'striked': st.s = on; break;
      case 'ulnone': st.u = false; break;
      case 'v': st.v = on; break;
      case 'cf': st.cf = hasParam ? param : 0; break;
      case 'fs': st.fs = hasParam ? param : null; break;
      case 'f': st.font = param; break;
      case 'plain':
        st.b = st.i = st.u = st.s = st.v = false;
        st.cf = 0;
        st.fs = null;
        st.font = defaultFont;
        break;
      default: break; // 未知の制御語は無視
    }
  };

  let pos = 0;
  while (pos < n) {
    const c = bytes[pos];

    if (c === 0x7b) { // {
      flush();
      skip = 0;
      stack.push(st);
      st = { ...st };
      pos++;
    } else if (c === 0x7d) { // }
      flush();
      skip = 0;
      if (stack.length) st = stack.pop();
      pos++;
    } else if (c === 0x5c) { // バックスラッシュ
      pos++;
      if (pos >= n) break;
      const d = bytes[pos];
      if (isLetter(d)) {
        const start = pos;
        while (pos < n && isLetter(bytes[pos])) pos++;
        const word = String.fromCharCode(...bytes.subarray(start, pos));
        let hasParam = false;
        let param = 0;
        let negative = false;
        if (bytes[pos] === 0x2d && isDigit(bytes[pos + 1])) { negative = true; pos++; }
        while (pos < n && isDigit(bytes[pos])) {
          param = param * 10 + (bytes[pos] - 0x30);
          hasParam = true;
          pos++;
        }
        if (negative) param = -param;
        if (bytes[pos] === 0x20) pos++;
        if (word === 'bin') { if (hasParam && param > 0) pos += param; continue; }
        if (skip > 0) { skip--; continue; }
        flush();
        handleWord(word, param, hasParam);
      } else if (d === 0x27) { // \'hh
        const hi = hexVal(bytes[pos + 1]);
        const lo = hexVal(bytes[pos + 2]);
        pos += 3;
        if (skip > 0) { skip--; continue; }
        if (hi >= 0 && lo >= 0) emitByte(hi * 16 + lo);
      } else {
        pos++;
        if (skip > 0) { skip--; continue; }
        if (d === 0x5c || d === 0x7b || d === 0x7d) emitByte(d);
        else if (d === 0x7e) { flush(); appendText(' '); }
        else if (d === 0x5f) { flush(); appendText('‑'); }
        else if (d === 0x2a) { flush(); if (!st.dest) st.dest = 'skip'; }
        else if (d === 0x0a || d === 0x0d) { flush(); endParagraph(); }
        // \- \| \: などは無視
      }
    } else if (c === 0x0a || c === 0x0d || c === 0x00) {
      pos++;
    } else {
      pos++;
      if (skip > 0) { skip--; continue; }
      emitByte(c);
    }
  }

  flush();
  if (runs.length) paragraphs.push({ runs });
  while (paragraphs.length && isEmptyParagraph(paragraphs[paragraphs.length - 1])) paragraphs.pop();
  return paragraphs;
}

export function isEmptyParagraph(paragraph) {
  return paragraph.runs.every((run) => run.text.trim() === '');
}
