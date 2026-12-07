import { parseSef } from './sef.js';
import { bodyOf, bodyToHtml, baseSizeOf, toMarkdown, toHtml } from './export.js';

const $ = (id) => document.getElementById(id);
const els = {
  file: $('file'),
  fileName: $('file-name'),
  error: $('error'),
  status: $('status'),
  empty: $('empty'),
  workspace: $('workspace'),
  tree: $('tree'),
  preview: $('preview'),
  scope: $('scope'),
  skipEmpty: $('skip-empty'),
  saveMd: $('save-md'),
  saveHtml: $('save-html'),
  copyMd: $('copy-md'),
  drop: $('drop'),
};

let doc = null;
let fileBase = 'export';
let selected = null;
const treeButtons = new Map();

function showError(message) {
  els.error.textContent = message;
  els.error.hidden = !message;
}

let statusTimer;
function showStatus(message) {
  els.status.textContent = message;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => (els.status.textContent = ''), 3000);
}

async function openFile(file) {
  showError('');
  try {
    const parsed = await parseSef(await file.arrayBuffer());
    if (!parsed.nodes.length) throw new Error('このファイルにはノードがありません。');
    doc = parsed;
    fileBase = file.name.replace(/\.sef$/i, '') || 'export';
    els.fileName.textContent = `${file.name}(${doc.nodes.length} ノード)`;
    els.empty.hidden = true;
    els.workspace.hidden = false;
    for (const el of [els.scope, els.skipEmpty, els.saveMd, els.saveHtml, els.copyMd]) el.disabled = false;
    renderTree();
    select(doc.nodes[0]);
  } catch (err) {
    console.error(err);
    showError(`「${file.name}」を読み込めませんでした: ${err.message}`);
  }
}

function renderTree() {
  treeButtons.clear();
  const build = (nodes) => {
    const ul = document.createElement('ul');
    for (const node of nodes) {
      const li = document.createElement('li');
      const row = document.createElement('div');
      row.className = 'row';

      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'toggle';
      if (node.children.length) {
        toggle.textContent = '▾';
        toggle.setAttribute('aria-label', '折りたたむ');
        toggle.setAttribute('aria-expanded', 'true');
        toggle.addEventListener('click', () => {
          const collapsed = li.classList.toggle('collapsed');
          toggle.textContent = collapsed ? '▸' : '▾';
          toggle.setAttribute('aria-label', collapsed ? '展開する' : '折りたたむ');
          toggle.setAttribute('aria-expanded', String(!collapsed));
        });
      } else {
        toggle.disabled = true;
        toggle.setAttribute('aria-hidden', 'true');
      }

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'node';
      button.textContent = node.title || '(無題)';
      if (!bodyOf(node).length) button.classList.add('no-body');
      button.addEventListener('click', () => select(node));
      treeButtons.set(node, button);

      row.append(toggle, button);
      li.append(row);
      if (node.children.length) li.append(build(node.children));
      ul.append(li);
    }
    return ul;
  };
  els.tree.replaceChildren(build(doc.roots));
}

function select(node) {
  if (selected) treeButtons.get(selected)?.removeAttribute('aria-current');
  selected = node;
  treeButtons.get(node)?.setAttribute('aria-current', 'true');

  const heading = document.createElement('h2');
  heading.textContent = node.title || '(無題)';
  const body = document.createElement('div');
  body.className = 'body';
  const paragraphs = bodyOf(node);
  if (paragraphs.length) {
    // bodyToHtml はテキストをすべてエスケープした HTML を返す
    body.innerHTML = bodyToHtml(paragraphs, baseSizeOf([node]));
  } else {
    body.classList.add('none');
    body.textContent = '(本文なし)';
  }
  els.preview.replaceChildren(heading, body);
  els.preview.scrollTop = 0;
}

function exportTarget() {
  const subtree = els.scope.value === 'subtree' && selected;
  return {
    roots: subtree ? [selected] : doc.roots,
    options: { skipEmpty: els.skipEmpty.checked, title: subtree ? selected.title : fileBase },
  };
}

function download(text, extension, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${fileBase}.${extension}`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

els.file.addEventListener('change', () => {
  if (els.file.files[0]) openFile(els.file.files[0]);
  els.file.value = '';
});

els.saveMd.addEventListener('click', () => {
  const { roots, options } = exportTarget();
  download(toMarkdown(roots, options), 'md', 'text/markdown;charset=utf-8');
});

els.saveHtml.addEventListener('click', () => {
  const { roots, options } = exportTarget();
  download(toHtml(roots, options), 'html', 'text/html;charset=utf-8');
});

els.copyMd.addEventListener('click', async () => {
  const { roots, options } = exportTarget();
  try {
    await navigator.clipboard.writeText(toMarkdown(roots, options));
    showStatus('Markdown をコピーしました');
  } catch {
    showError('クリップボードにコピーできませんでした。');
  }
});

// ドラッグ&ドロップ(ウィンドウ全体で受け付ける)
let dragDepth = 0;
const hasFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes('Files');
window.addEventListener('dragenter', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth++;
  els.drop.hidden = false;
});
window.addEventListener('dragover', (e) => {
  if (hasFiles(e)) e.preventDefault();
});
window.addEventListener('dragleave', (e) => {
  if (!hasFiles(e)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) els.drop.hidden = true;
});
window.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  els.drop.hidden = true;
  if (e.dataTransfer.files[0]) openFile(e.dataTransfer.files[0]);
});
