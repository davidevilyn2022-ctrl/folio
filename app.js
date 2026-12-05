/* Fólio — protótipo funcional (offline-first)
   Dados: IndexedDB. UI: JS puro. */
'use strict';

/* ---------------- util ---------------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s = '') => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const fmtDate = ts => new Date(ts).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
const COVERS = [
  'linear-gradient(150deg,#f4c76a,#d98b3b)',
  'linear-gradient(150deg,#9ec6a4,#4f7f63)',
  'linear-gradient(150deg,#c3a6e0,#7c5aa6)',
  'linear-gradient(150deg,#f0a48e,#c25a55)',
  'linear-gradient(150deg,#8fb8d8,#3f6e97)',
  'linear-gradient(150deg,#e2c4a0,#9a6a3f)'
];

function toast(msg, ms = 2200) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add('hidden'), ms);
}

/* ---------------- IndexedDB ---------------- */
let _dbp = null;
function openDB() {
  if (_dbp) return _dbp;
  _dbp = new Promise((res, rej) => {
    const r = indexedDB.open('folio', 1);
    r.onupgradeneeded = e => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('books')) db.createObjectStore('books', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('posts')) db.createObjectStore('posts', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings', { keyPath: 'key' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return _dbp;
}
async function dbAll(store) {
  const db = await openDB();
  return new Promise((res, rej) => {
    const req = db.transaction(store, 'readonly').objectStore(store).getAll();
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}
async function dbPut(store, val) {
  const db = await openDB();
  return new Promise((res, rej) => {
    const t = db.transaction(store, 'readwrite');
    t.objectStore(store).put(val);
    t.oncomplete = () => res(val);
    t.onerror = () => rej(t.error);
  });
}
async function dbDel(store, key) {
  const db = await openDB();
  return new Promise((res, rej) => {
    const t = db.transaction(store, 'readwrite');
    t.objectStore(store).delete(key);
    t.oncomplete = () => res();
    t.onerror = () => rej(t.error);
  });
}

/* ---------------- settings ---------------- */
const DEFAULT_SETTINGS = {
  key: 'app',
  theme: 'light',
  readerScale: 1,
  seededClassics: false,
  profile: { name: 'Leitor', handle: '@leitor', bio: 'Minha estante no Fólio.', avatar: '', banner: '', following: 0, followers: 0 },
  github: { user: '', repo: '', branch: 'main', path: 'livros', token: '' }
};

/* ---------------- state ---------------- */
const state = {
  books: [], posts: [], settings: null,
  tab: 'library', query: '', currentBook: null, currentChapter: 0, editor: null,
  gh: { open: false, files: null, status: '', conn: null, loading: false }
};

/* ---------------- boot ---------------- */
async function init() {
  const s = await dbAll('settings').catch(() => []);
  const saved = s.find(x => x.key === 'app');
  state.settings = deepMerge(DEFAULT_SETTINGS, saved || {});
  state.settings.github = Object.assign({}, DEFAULT_SETTINGS.github, state.settings.github || {});
  state.settings.profile = Object.assign({}, DEFAULT_SETTINGS.profile, state.settings.profile || {});
  applyTheme();
  await refresh(false);
  if (!state.settings.seededClassics) {
    $('#view').innerHTML = '<div class="empty"><span class="big">▤</span>Preparando sua estante…</div>';
    await seedClassics();
    await refresh(false);
  }
  bindChrome();
  render();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
}
async function seedClassics(force) {
  if (state.settings.seededClassics && !force) return 0;
  let added = 0;
  try {
    const cat = await (await fetch('./livros/catalogo.json', { cache: 'no-store' })).json();
    if (!Array.isArray(cat)) return 0;
    for (const item of cat) {
      if (state.books.some(b => b.gh === 'livros/' + item.file || b.title === item.title)) { added++; continue; }
      try {
        const r = await fetch('./livros/' + encodeURIComponent(item.file));
        if (!r.ok) continue;
        const text = await r.text();
        await dbPut('books', {
          id: uid(), title: item.title, author: item.author, type: 'book', gh: 'livros/' + item.file,
          chapters: splitChapters(text), progress: { ci: 0, pct: 0 }, color: pickColor(),
          createdAt: Date.now(), updatedAt: Date.now()
        });
        added++;
        await refresh(false);
      } catch (e) { console.warn('Falha ao carregar', item.file, e); }
    }
    if (added) { state.settings.seededClassics = true; await saveSettings(); }
  } catch (e) { console.warn('Catálogo indisponível', e); }
  return added;
}
function deepMerge(a, b) {
  const o = Array.isArray(a) ? a.slice() : Object.assign({}, a);
  for (const k in b) {
    if (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && a[k]) o[k] = deepMerge(a[k], b[k]);
    else o[k] = b[k];
  }
  return o;
}
async function saveSettings() { await dbPut('settings', state.settings); }
function applyTheme() {
  document.documentElement.dataset.theme = state.settings.theme;
  document.querySelector('meta[name=theme-color]').setAttribute('content', state.settings.theme === 'dark' ? '#12100e' : '#f6f1e7');
}
async function refresh(rerender = true) {
  state.books = (await dbAll('books')).sort((a, b) => b.updatedAt - a.updatedAt);
  state.posts = (await dbAll('posts')).sort((a, b) => b.createdAt - a.createdAt);
  if (rerender) render();
}

/* ---------------- chrome ---------------- */
function bindChrome() {
  $('#tabbar').addEventListener('click', e => {
    const b = e.target.closest('.tab'); if (!b) return;
    setTab(b.dataset.tab);
  });
  $('#themeBtn').onclick = toggleTheme;
  $('#search').addEventListener('input', e => { state.query = e.target.value; if (state.tab === 'library') renderLibrary(); });
  $('#search').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });
  $('#rdBack').onclick = closeReader;
  $('#rdPrev').onclick = () => navChapter(-1);
  $('#rdNext').onclick = () => navChapter(1);
  $('#rdProgress').addEventListener('input', e => {
    const c = $('#rdContent');
    c.scrollTop = (c.scrollHeight - c.clientHeight) * (e.target.value / 100);
  });
  $('#rdThemes').onclick = toggleTheme;
  $('#rdFont').onclick = cycleFont;
}
function setTab(tab) {
  if (state.editor) saveEditorSilent();
  state.tab = tab;
  state.editor = null;
  state.query = ''; if ($('#search')) $('#search').value = '';
  $('#search').style.display = tab === 'library' ? '' : 'none';
  $$('#tabbar .tab').forEach(t => t.classList.toggle('active', t.dataset.tab === tab));
  render();
}
async function toggleTheme() {
  state.settings.theme = state.settings.theme === 'dark' ? 'light' : 'dark';
  applyTheme(); await saveSettings();
}
async function cycleFont() {
  const steps = [0.95, 1.1, 1.25, 1.4];
  let i = steps.indexOf(state.settings.readerScale);
  state.settings.readerScale = steps[(i + 1) % steps.length];
  document.documentElement.style.setProperty('--rd-scale', state.settings.readerScale);
  await saveSettings();
  toast('Fonte ' + Math.round(state.settings.readerScale * 100) + '%');
}

/* ---------------- render ---------------- */
function render() {
  document.documentElement.style.setProperty('--rd-scale', state.settings.readerScale);
  if (state.tab === 'library') renderLibrary();
  else if (state.tab === 'write') state.editor ? renderEditor() : renderWrite();
  else if (state.tab === 'social') renderSocial();
  else renderSettings();
}

/* ---------------- library ---------------- */
function renderLibrary() {
  const q = state.query.trim().toLowerCase();
  const books = state.books.filter(b => !q || (b.title + ' ' + b.author).toLowerCase().includes(q));
  const p = state.settings.profile;
  const first = (p.name || 'Leitor').split(' ')[0];
  const reading = !q ? state.books.filter(b => b.progress && b.progress.pct > 0.5)
    .sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 8) : [];
  let html = `
    <div class="lib-head">
      <div>
        <div class="greet">Olá, <span>${esc(first)}</span></div>
        <div class="tiny">${state.books.length} obra(s) na sua estante</div>
      </div>
    </div>`;
  if (reading.length) {
    html += `<div class="section-title">Continuar lendo</div>
      <div class="carousel">${reading.map(continueCard).join('')}</div>`;
  }
  html += `<div class="toolbar">
      <button class="btn primary" data-act="add">＋ Adicionar</button>
      <button class="btn" data-act="sample">Exemplo</button>
    </div>`;
  html += `<div class="section-title">Sua estante</div>`;
  if (books.length === 0) {
    html += `<div class="empty"><span class="big">▤</span>
      ${q ? 'Nada encontrado para “' + esc(q) + '”.' : 'Sua estante está vazia.<br>Adicione um .txt/.md ou carregue os clássicos.'}
      ${q ? '' : '<br><br><button class="btn primary" data-act="classics">Carregar clássicos</button>'}</div>`;
  } else {
    html += `<div class="shelf">` + books.map(bookCard).join('') + `</div>`;
  }
  $('#view').innerHTML = html;
  $$('#view [data-open]').forEach(el => el.onclick = () => openBook(el.dataset.open));
  const add = $('#view [data-act=add]'); if (add) add.onclick = addBookSheet;
  const smp = $('#view [data-act=sample]'); if (smp) smp.onclick = addSample;
  const cls = $('#view [data-act=classics]');
  if (cls) cls.onclick = async () => {
    cls.textContent = 'Carregando…';
    const n = await seedClassics(true);
    await refresh(false);
    toast(n ? n + ' clássico(s) adicionado(s)' : 'Não foi possível carregar os clássicos');
  };
}
function continueCard(b) {
  const pct = clamp(Math.round(b.progress && b.progress.pct || 0), 3, 100);
  const ch = b.chapters[clamp((b.progress && b.progress.ci) || 0, 0, b.chapters.length - 1)];
  return `<button class="continue-card" data-open="${b.id}">
    <div class="mini-cover" style="background:${b.color}">${esc(b.title).slice(0, 14)}</div>
    <div class="cc-body">
      <div class="bt">${esc(b.title)}</div>
      <div class="ba">${esc((ch && ch.title) || '')}</div>
      <div class="progress-mini"><i style="width:${pct}%"></i></div>
    </div>
  </button>`;
}
function bookCard(b) {
  const pct = Math.round(b.progress && b.progress.pct || 0);
  return `<button class="book-card" data-open="${b.id}">
    <div class="cover" style="background:${b.color}">
      <span class="ct">${esc(b.title)}</span>
      <span class="ca">${esc(b.author || '—')}</span>
    </div>
    <div class="book-meta">
      <div class="bt">${esc(b.title)}</div>
      <div class="ba">${b.chapters.length} cap.${pct > 0 ? ' · ' + pct + '%' : ''}</div>
      ${b.type === 'work' ? '<span class="pill">Minha obra</span>' : ''}
    </div>
  </button>`;
}

/* ---------------- add book ---------------- */
function addBookSheet() {
  const html = `
    <div class="field"><label>Título</label><input id="nbTitle" type="text" placeholder="Nome do livro" /></div>
    <div class="field"><label>Autor(a)</label><input id="nbAuthor" type="text" placeholder="Quem escreveu" /></div>
    <div class="field"><label>Arquivo (.txt ou .md)</label><input id="nbFile" type="file" accept=".txt,.md,text/plain,text/markdown" /></div>
    <div class="field"><label>…ou cole o texto</label><textarea id="nbText" placeholder="Cole aqui o conteúdo (opcional se enviou arquivo)"></textarea></div>
    <button class="btn primary block" id="nbSave">Adicionar à estante</button>`;
  openSheet('Adicionar leitura', html, d => {
    $('#nbFile', d).addEventListener('change', e => {
      const f = e.target.files[0]; if (!f) return;
      const t = $('#nbTitle', d); if (!t.value) t.value = f.name.replace(/\.(txt|md)$/i, '');
    });
    $('#nbSave', d).onclick = async () => {
      const title = $('#nbTitle', d).value.trim() || 'Sem título';
      const author = $('#nbAuthor', d).value.trim() || 'Desconhecido';
      const file = $('#nbFile', d).files[0];
      let text = $('#nbText', d).value;
      if (file) text = await readFile(file);
      if (!text || !text.trim()) return toast('Adicione um arquivo ou cole o texto');
      const chapters = splitChapters(text);
      const book = { id: uid(), title, author, type: 'book', chapters, progress: { ci: 0, pct: 0 }, color: pickColor(), createdAt: Date.now(), updatedAt: Date.now() };
      await dbPut('books', book);
      d.close(); await refresh(); toast('Adicionado à estante');
    };
  });
}
async function addSample() {
  const text = `CAPÍTULO 1 — O FAROL

A maré subia mansa naquela noite, como se o mar tivesse esquecido de ter pressa. Do alto do farol, Inês contava os barcos que voltavam: um, dois, três — e o quarto, sempre atrasado, o do velho Tomé.

Ela conhecia cada luz da costa. Sabia qual piscava por teimosia e qual piscava por medo. O farol era o único que nunca hesitava, e talvez por isso ela confiasse mais nele do que nas pessoas.

CAPÍTULO 2 — A CARTA

A carta chegou numa terça-feira, dobrada em quatro, com o cheiro de sal e de outro lugar. Inês a leu duas vezes antes de acreditar, e uma terceira para ter certeza de que não tinha inventado.

Alguém do continente perguntava pelo farol. Perguntava por ela. E, pela primeira vez em muitos invernos, a ideia de partir não lhe pareceu uma traição ao mar.`;
  const chapters = splitChapters(text);
  const book = { id: uid(), title: 'O Farol e a Maré', author: 'Exemplo', type: 'book', chapters, progress: { ci: 0, pct: 0 }, color: pickColor(), createdAt: Date.now(), updatedAt: Date.now() };
  await dbPut('books', book);
  await refresh(); toast('Livro de exemplo adicionado');
}
function pickColor() { return COVERS[Math.floor(Math.random() * COVERS.length)]; }
function readFile(file) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsText(file, 'utf-8'); });
}
function readImageResized(file, maxW) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file); const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxW / img.width);
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url); res(c.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = rej; img.src = url;
  });
}
function splitChapters(raw) {
  const text = String(raw).replace(/\r\n/g, '\n').trim();
  const headingRe = /^\s*(cap[íi]tulo|chapter|parte|part)\b.{0,70}$/i;
  const lines = text.split('\n');
  let chapters = [], curTitle = null, buf = [];
  const flush = () => {
    const t = buf.join('\n').trim();
    if (t || curTitle) chapters.push({ title: curTitle || ('Capítulo ' + (chapters.length + 1)), text: t });
    curTitle = null; buf = [];
  };
  for (const ln of lines) {
    const isHead = headingRe.test(ln);
    if (isHead) { if (buf.join('').trim() || curTitle) flush(); curTitle = ln.trim(); }
    else buf.push(ln);
  }
  flush();
  chapters = chapters.filter(c => c.text.trim().length > 0 || chapters.length === 1);
  if (chapters.length === 0) chapters = [{ title: 'Capítulo 1', text }];
  const out = [];
  for (const c of chapters) {
    if (c.text.length > 9000) splitByLength(c.text, 7000).forEach((p, i, arr) => out.push({ title: c.title + (arr.length > 1 ? ` (${i + 1})` : ''), text: p }));
    else out.push(c);
  }
  return out;
}
function splitByLength(text, max) {
  const paras = text.split(/\n{2,}/); const out = []; let cur = '';
  for (const p of paras) {
    if (cur.length + p.length > max && cur) { out.push(cur.trim()); cur = ''; }
    cur += (cur ? '\n\n' : '') + p;
  }
  if (cur.trim()) out.push(cur.trim());
  return out.length ? out : [text];
}

/* ---------------- reader ---------------- */
let saveProgressTimer = null;
async function openBook(id) {
  const b = state.books.find(x => x.id === id); if (!b) return;
  state.currentBook = b;
  state.currentChapter = clamp((b.progress && b.progress.ci) || 0, 0, b.chapters.length - 1);
  $('#reader').classList.remove('hidden');
  renderChapter();
}
function renderChapter() {
  const b = state.currentBook; if (!b) return;
  const ch = b.chapters[state.currentChapter] || { title: 'Capítulo', text: '' };
  $('#rdTitle').textContent = b.title;
  $('#rdChapter').textContent = `${ch.title} · ${state.currentChapter + 1}/${b.chapters.length}`;
  const paras = (ch.text || '').split(/\n{2,}/).map(p => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
  const c = $('#rdContent');
  c.innerHTML = `<h2>${esc(ch.title)}</h2>` + paras;
  c.scrollTop = 0;
  updateProgressUI();
  c.onscroll = () => { updateProgressUI(); scheduleProgressSave(); };
  $('#rdPrev').disabled = state.currentChapter === 0;
  $('#rdNext').disabled = state.currentChapter >= b.chapters.length - 1;
}
function updateProgressUI() {
  const c = $('#rdContent');
  const max = c.scrollHeight - c.clientHeight;
  const pct = max > 4 ? (c.scrollTop / max) * 100 : 100;
  $('#rdProgress').value = pct;
  state.currentChapterPct = pct;
}
function scheduleProgressSave() {
  clearTimeout(saveProgressTimer);
  saveProgressTimer = setTimeout(saveProgress, 350);
}
async function saveProgress() {
  const b = state.currentBook; if (!b) return;
  const chapterPct = state.currentChapterPct || 0;
  const total = b.chapters.length;
  const pct = total > 1 ? ((state.currentChapter + chapterPct / 100) / total) * 100 : chapterPct;
  b.progress = { ci: state.currentChapter, pct };
  b.updatedAt = Date.now();
  const i = state.books.findIndex(x => x.id === b.id); if (i >= 0) state.books[i] = b;
  await dbPut('books', b);
}
async function navChapter(dir) {
  const b = state.currentBook; if (!b) return;
  await saveProgress();
  state.currentChapter = clamp(state.currentChapter + dir, 0, b.chapters.length - 1);
  renderChapter();
}
async function closeReader() {
  await saveProgress();
  $('#reader').classList.add('hidden');
  state.currentBook = null;
  await refresh();
}

/* ---------------- writer ---------------- */
function renderWrite() {
  const works = state.books.filter(b => b.type === 'work');
  let html = `<div class="lib-head"><div><div class="greet">Suas <span>obras</span></div>
    <div class="tiny">Escreva ou continue de onde parou</div></div></div>
    <div class="toolbar"><button class="btn primary" data-act="new">＋ Nova obra</button></div>`;
  if (works.length === 0) {
    html += `<div class="empty"><span class="big">✎</span>Nenhuma obra ainda.<br>Crie uma e comece a escrever.</div>`;
  } else {
    html += works.map(b => `<div class="work-row">
      <div class="mini-cover" style="background:${b.color}">${esc(b.title).slice(0, 18)}</div>
      <div class="wr-body">
        <div class="bt">${esc(b.title)}</div>
        <div class="ba">${b.chapters.length} cap. · ${b.published ? 'publicada' : 'rascunho'} · ${fmtDate(b.updatedAt)}</div>
        <div class="row" style="margin-top:9px">
          <button class="btn sm primary" data-edit="${b.id}">Escrever</button>
          <button class="btn sm ghost" data-read="${b.id}">Ler</button>
        </div>
      </div>
    </div>`).join('');
  }
  $('#view').innerHTML = html;
  const n = $('#view [data-act=new]'); if (n) n.onclick = newWorkSheet;
  $$('#view [data-edit]').forEach(b => b.onclick = () => openEditor(b.dataset.edit));
  $$('#view [data-read]').forEach(b => b.onclick = () => openBook(b.dataset.read));
}
function newWorkSheet() {
  const html = `
    <div class="field"><label>Título da obra</label><input id="nwTitle" type="text" placeholder="Ex.: Crônicas da Maré" /></div>
    <div class="field"><label>Autor(a)</label><input id="nwAuthor" type="text" value="${esc(state.settings.profile.name)}" /></div>
    <button class="btn primary block" id="nwSave">Começar a escrever</button>`;
  openSheet('Nova obra', html, d => {
    $('#nwSave', d).onclick = async () => {
      const title = $('#nwTitle', d).value.trim(); if (!title) return toast('Dê um título à obra');
      const author = $('#nwAuthor', d).value.trim() || state.settings.profile.name;
      const book = { id: uid(), title, author, type: 'work', published: false, color: pickColor(), createdAt: Date.now(), updatedAt: Date.now(), progress: { ci: 0, pct: 0 }, chapters: [{ title: 'Capítulo 1', text: '' }] };
      await dbPut('books', book); d.close(); await refresh(false);
      state.editor = { bookId: book.id, ci: 0 }; renderEditor();
    };
  });
}
function openEditor(id) { state.editor = { bookId: id, ci: 0 }; renderEditor(); }
function renderEditor() {
  const b = state.books.find(x => x.id === state.editor.bookId);
  if (!b) { state.editor = null; return renderWrite(); }
  const ci = clamp(state.editor.ci, 0, b.chapters.length - 1);
  state.editor.ci = ci;
  const ch = b.chapters[ci];
  const chips = b.chapters.map((c, i) => `<button class="chip ${i === ci ? 'on' : ''}" data-ci="${i}">${i + 1}. ${esc(c.title).slice(0, 22)}</button>`).join('');
  $('#view').innerHTML = `
    <div class="row" style="margin:6px 0 14px">
      <button class="icon-btn" data-back>←</button>
      <div style="flex:1"><div class="badge">Modo escritor</div><div class="greet" style="font-size:19px">${esc(b.title)}</div></div>
      <button class="icon-btn" data-publish title="${b.published ? 'Despublicar' : 'Publicar'}">${b.published ? '✓' : '⇪'}</button>
    </div>
    <div class="field"><label>Título da obra</label><input id="edTitle" type="text" value="${esc(b.title)}" /></div>
    <div class="section-title">Capítulos</div>
    <div class="chip-list" style="margin-bottom:14px">${chips}<button class="chip" data-addcap>＋</button></div>
    <div class="field"><label>Título do capítulo</label><input id="edCapTitle" type="text" value="${esc(ch.title)}" /></div>
    <div class="field"><label>Texto</label><textarea id="edBody" style="min-height:46vh">${esc(ch.text)}</textarea></div>
    <div class="row" style="margin-bottom:10px">
      <button class="btn primary" data-save>Salvar</button>
      <button class="btn ghost" data-read>Ler no leitor</button>
    </div>
    <div class="row">
      <button class="btn ghost sm" data-delcap>Apagar capítulo</button>
      <button class="btn ghost sm" data-delwork style="color:#c25a55">Apagar obra</button>
    </div>`;
  const view = $('#view');
  $('[data-back]', view).onclick = async () => { await saveEditorSilent(); state.editor = null; await refresh(false); renderWrite(); };
  $('[data-save]', view).onclick = () => saveEditor(false);
  $('[data-read]', view).onclick = async () => { await saveEditorSilent(); openBook(b.id); };
  $$('[data-ci]', view).forEach(el => el.onclick = async () => { await saveEditorSilent(); state.editor.ci = +el.dataset.ci; renderEditor(); });
  $('[data-addcap]', view).onclick = async () => {
    await saveEditorSilent();
    b.chapters.push({ title: 'Capítulo ' + (b.chapters.length + 1), text: '' });
    state.editor.ci = b.chapters.length - 1; await dbPut('books', b); renderEditor();
  };
  $('[data-delcap]', view).onclick = async () => {
    if (b.chapters.length === 1) return toast('A obra precisa de ao menos um capítulo');
    if (!confirm('Apagar este capítulo?')) return;
    b.chapters.splice(ci, 1); state.editor.ci = Math.max(0, ci - 1);
    await dbPut('books', b); toast('Capítulo apagado'); renderEditor();
  };
  $('[data-publish]', view).onclick = async () => {
    await saveEditorSilent();
    b.published = !b.published; await dbPut('books', b);
    toast(b.published ? 'Obra publicada no seu perfil' : 'Obra marcada como rascunho');
    renderEditor();
  };
  $('[data-delwork]', view).onclick = async () => {
    if (!confirm('Apagar a obra inteira? Isso não pode ser desfeito.')) return;
    await dbDel('books', b.id); state.editor = null; await refresh(false); renderWrite(); toast('Obra apagada');
  };
}
async function saveEditorSilent() {
  if (!state.editor) return;
  const b = state.books.find(x => x.id === state.editor.bookId); if (!b) return;
  const titleEl = $('#edTitle'), capEl = $('#edCapTitle'), bodyEl = $('#edBody');
  if (titleEl) b.title = titleEl.value.trim() || b.title;
  const ci = clamp(state.editor.ci, 0, b.chapters.length - 1);
  if (capEl) b.chapters[ci].title = capEl.value.trim() || ('Capítulo ' + (ci + 1));
  if (bodyEl) b.chapters[ci].text = bodyEl.value;
  b.updatedAt = Date.now();
  await dbPut('books', b);
  const i = state.books.findIndex(x => x.id === b.id); if (i >= 0) state.books[i] = b;
}
async function saveEditor(showToast = true) {
  await saveEditorSilent();
  if (showToast) toast('Salvo ✓');
}

/* ---------------- social / profile ---------------- */
function renderSocial() {
  const p = state.settings.profile;
  const myWorks = state.books.filter(b => b.type === 'work' && b.published);
  const initials = (p.name || '?').trim().charAt(0).toUpperCase();
  let html = `
    <div class="profile-hero">
      <div class="banner" style="${p.banner ? `background-image:url('${p.banner}')` : ''}">
        <button class="banner-btn" data-editbanner>Trocar capa</button>
      </div>
      <div class="pf-row">
        <div class="avatar" style="${p.avatar ? `background-image:url('${p.avatar}')` : ''}">${p.avatar ? '' : esc(initials)}</div>
        <div style="padding-bottom:6px">
          <div class="pf-name">${esc(p.name)}</div>
          <div class="pf-handle">${esc(p.handle)}</div>
        </div>
      </div>
      <div class="pf-bio">${esc(p.bio)}</div>
      <div class="stats">
        <div class="stat"><b>${p.following | 0}</b><span>Seguindo</span></div>
        <div class="stat"><b>${p.followers | 0}</b><span>Seguidores</span></div>
        <div class="stat"><b>${myWorks.length}</b><span>Publicações</span></div>
      </div>
      <div class="pf-actions">
        <button class="btn primary" data-editprofile>Editar perfil</button>
        <button class="btn" data-follow>${state._following ? 'Seguindo ✓' : 'Seguir'}</button>
      </div>
    </div>
    <div class="section-title">Postar</div>
    <div class="field"><textarea id="newPost" placeholder="Compartilhe uma ideia, um trecho…" style="min-height:80px"></textarea></div>
    <button class="btn primary block" id="publishPost">Publicar post</button>
    <div class="section-title">Posts</div>`;

  if (state.posts.length === 0) {
    html += `<div class="empty"><span class="big">◍</span>Sem posts ainda.</div>`;
  } else {
    html += `<div class="posts">` + state.posts.map(postCard).join('') + `</div>`;
  }
  $('#view').innerHTML = html;
  $('[data-editprofile]').onclick = editProfileSheet;
  $('[data-editbanner]').onclick = editProfileSheet;
  $('[data-follow]').onclick = async () => {
    state._following = !state._following;
    p.followers = Math.max(0, (p.followers | 0) + (state._following ? 1 : -1));
    await saveSettings(); renderSocial(); toast(state._following ? 'Seguindo' : 'Deixou de seguir');
  };
  $('#publishPost').onclick = async () => {
    const ta = $('#newPost'); const text = ta.value.trim(); if (!text) return toast('Escreva algo primeiro');
    await dbPut('posts', { id: uid(), text, createdAt: Date.now(), likes: 0, liked: false });
    ta.value = ''; await refresh();
  };
  $$('#view [data-like]').forEach(el => el.onclick = async () => {
    const post = state.posts.find(x => x.id === el.dataset.like); if (!post) return;
    post.liked = !post.liked; post.likes = Math.max(0, (post.likes || 0) + (post.liked ? 1 : -1));
    await dbPut('posts', post); renderSocial();
  });
}
function postCard(p) {
  return `<div class="post">
    <div class="pt">${esc(p.text)}</div>
    <div class="pm"><span>${fmtDate(p.createdAt)}</span>
      <button class="like" data-like="${p.id}">${p.liked ? '♥' : '♡'} ${p.likes || 0}</button>
    </div>
  </div>`;
}
function editProfileSheet() {
  const p = state.settings.profile;
  const html = `
    <div class="field"><label>Nome</label><input id="pfName" type="text" value="${esc(p.name)}" /></div>
    <div class="field"><label>@usuário</label><input id="pfHandle" type="text" value="${esc(p.handle)}" /></div>
    <div class="field"><label>Bio</label><textarea id="pfBio" style="min-height:70px">${esc(p.bio)}</textarea></div>
    <div class="row">
      <div class="field" style="flex:1"><label>Foto de perfil</label><input id="pfAvatar" type="file" accept="image/*" /></div>
      <div class="field" style="flex:1"><label>Banner</label><input id="pfBanner" type="file" accept="image/*" /></div>
    </div>
    <div class="row">
      <div class="field" style="flex:1"><label>Seguindo</label><input id="pfFollowing" type="text" inputmode="numeric" value="${p.following | 0}" /></div>
      <div class="field" style="flex:1"><label>Seguidores</label><input id="pfFollowers" type="text" inputmode="numeric" value="${p.followers | 0}" /></div>
    </div>
    <button class="btn primary block" id="pfSave">Salvar perfil</button>`;
  openSheet('Editar perfil', html, d => {
    $('#pfSave', d).onclick = async () => {
      p.name = $('#pfName', d).value.trim() || 'Leitor';
      p.handle = $('#pfHandle', d).value.trim() || '@leitor';
      if (!p.handle.startsWith('@')) p.handle = '@' + p.handle;
      p.bio = $('#pfBio', d).value.trim();
      p.following = Math.max(0, parseInt($('#pfFollowing', d).value) || 0);
      p.followers = Math.max(0, parseInt($('#pfFollowers', d).value) || 0);
      const av = $('#pfAvatar', d).files[0]; if (av) p.avatar = await readImageResized(av, 320);
      const bn = $('#pfBanner', d).files[0]; if (bn) p.banner = await readImageResized(bn, 900);
      state.settings.profile = p; await saveSettings(); d.close(); renderSocial(); toast('Perfil salvo');
    };
  });
}

/* ---------------- settings / github ---------------- */
function renderSettings() {
  if (state.gh.open) return renderGitHub();
  const g = state.settings.github;
  const works = state.books;
  $('#view').innerHTML = `
    <div class="lib-head"><div><div class="greet">Ajustes</div><div class="tiny">Preferências e sincronização</div></div></div>

    <div class="section-title">Aparência</div>
    <div class="row" style="margin-bottom:6px">
      <button class="btn ${state.settings.theme === 'light' ? 'primary' : ''}" data-theme="light">Claro</button>
      <button class="btn ${state.settings.theme === 'dark' ? 'primary' : ''}" data-theme="dark">Escuro</button>
    </div>
    <p class="tiny">Tema ${state.settings.theme === 'dark' ? 'escuro' : 'claro'} ativo. Fonte do leitor: ${Math.round(state.settings.readerScale * 100)}%.</p>

    <div class="divider"></div>
    <div class="section-title">GitHub — biblioteca compartilhada</div>
    <button class="gh-card" data-gh-open>
      <div class="gh-ico">
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 2.5a9.5 9.5 0 0 0-3 18.5c.5.1.7-.2.7-.5v-1.8c-2.6.5-3.2-1.1-3.2-1.1-.4-1-.9-1.3-.9-1.3-.8-.5.1-.5.1-.5.9.1 1.3.9 1.3.9.8 1.3 2 .9 2.5.7.1-.6.3-1 .6-1.2-2.1-.2-4.2-1-4.2-4.6 0-1 .4-1.9 1-2.5-.1-.2-.4-1.2.1-2.4 0 0 .8-.3 2.6 1a9 9 0 0 1 4.8 0c1.8-1.3 2.6-1 2.6-1 .5 1.2.2 2.2.1 2.4.6.6 1 1.5 1 2.5 0 3.6-2.1 4.4-4.2 4.6.3.3.6.9.6 1.8v2.7c0 .3.2.6.7.5A9.5 9.5 0 0 0 12 2.5z" fill="currentColor"/></svg>
      </div>
      <div class="gh-body">
        <div class="bt">${g.user && g.repo ? esc(g.user + '/' + g.repo) : 'Conectar repositório'}</div>
        <div class="ba">${g.user && g.repo ? ('branch ' + esc(g.branch) + (g.token ? ' · token salvo' : ' · só leitura')) : 'Importe e envie livros pelo GitHub'}</div>
      </div>
      <div class="chev">›</div>
    </button>

    <div class="divider"></div>
    <div class="section-title">Sobre</div>
    <p class="tiny">Fólio <b>v6</b> · protótipo offline-first. Seus livros e posts ficam salvos no próprio aparelho (IndexedDB). O GitHub só é acessado quando você importa ou envia.</p>`;
  $$('#view [data-theme]').forEach(el => el.onclick = async () => { state.settings.theme = el.dataset.theme; applyTheme(); await saveSettings(); renderSettings(); });
  const open = $('#view [data-gh-open]');
  if (open) open.onclick = () => { state.gh.open = true; state.gh.status = ''; renderGitHub(); };
}
function ghHeaders(g) {
  const h = { 'Accept': 'application/vnd.github+json' };
  if (g.token) h['Authorization'] = 'Bearer ' + g.token;
  return h;
}
async function ghFetch(url, opts = {}) {
  const g = state.settings.github;
  return fetch(url, Object.assign({}, opts, { headers: Object.assign(ghHeaders(g), opts.headers || {}) }));
}
function ghStatusView(msg) { state.gh.status = msg; const el = $('#ghStatus'); if (el) el.textContent = msg; }
function ghCollect() {
  const v = id => { const el = $('#' + id); return el ? el.value.trim() : null; };
  const g = state.settings.github;
  state.settings.github = {
    user: v('ghUser') !== null ? v('ghUser') : g.user,
    repo: v('ghRepo') !== null ? v('ghRepo') : g.repo,
    branch: (v('ghBranch') || '').replace(/^\/+|\/+$/g, '') || 'main',
    path: (v('ghPath') || '').replace(/^\/+|\/+$/g, ''),
    token: v('ghToken') !== null ? v('ghToken') : g.token
  };
  return state.settings.github;
}

function renderGitHub() {
  const g = state.settings.github;
  const files = state.gh.files;
  const imported = new Set(state.books.filter(b => b.gh).map(b => b.gh));
  const conn = state.gh.conn;
  let html = `
    <div class="row" style="margin:6px 0 18px">
      <button class="icon-btn" data-gh-back aria-label="Voltar">
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
      </button>
      <div style="flex:1"><div class="badge">Sincronização</div><div class="greet" style="font-size:21px">GitHub</div></div>
      <button class="icon-btn" id="ghTest" aria-label="Testar conexão">
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M20 6L9 17l-5-5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>
      </button>
    </div>

    <div class="gh-conn ${conn === 'ok' ? 'ok' : conn === 'err' ? 'err' : ''}">
      <span class="dot"></span>
      ${conn === 'ok' ? 'Conectado' : conn === 'err' ? 'Falha na conexão' : 'Conexão não verificada'}
    </div>
    <p class="tiny" style="margin-top:8px">Importe livros (.txt/.md) de um repositório e envie suas obras de volta. Para enviar, informe um token com permissão de conteúdo.</p>

    <div class="field"><label>Usuário / organização</label><input id="ghUser" type="text" placeholder="seu-usuario" value="${esc(g.user)}" /></div>
    <div class="field"><label>Repositório</label><input id="ghRepo" type="text" placeholder="meus-livros" value="${esc(g.repo)}" /></div>
    <div class="row">
      <div class="field" style="flex:1"><label>Branch</label><input id="ghBranch" type="text" value="${esc(g.branch)}" /></div>
      <div class="field" style="flex:1"><label>Pasta</label><input id="ghPath" type="text" value="${esc(g.path)}" placeholder="livros" /></div>
    </div>
    <div class="field"><label>Token (opcional, só para enviar)</label><input id="ghToken" type="password" placeholder="ghp_…" value="${esc(g.token)}" /></div>
    <div class="row" style="margin-bottom:6px">
      <button class="btn" id="ghSave">Salvar dados</button>
      <button class="btn" id="ghList">${state.gh.loading ? 'Carregando…' : '↧ Carregar livros'}</button>
    </div>

    <div class="section-title">Livros no repositório${files ? `<span class="more">${files.length}</span>` : ''}</div>`;

  if (!g.user || !g.repo) {
    html += `<p class="tiny">Preencha usuário e repositório acima para listar os livros.</p>`;
  } else if (files === null) {
    html += `<p class="tiny">Toque em “Carregar livros” para buscar os arquivos .txt/.md do repositório.</p>`;
  } else if (files.length === 0) {
    html += `<p class="tiny">Nenhum arquivo .txt/.md encontrado nessa pasta.</p>`;
  } else {
    html += files.map(f => {
      const done = imported.has(f.path);
      return `<div class="gh-file">
        <div class="gf-ico">${/\.md$/i.test(f.name) ? 'MD' : 'TXT'}</div>
        <div class="gf-body">
          <div class="bt">${esc(f.name.replace(/\.(txt|md)$/i, ''))}</div>
          <div class="ba">${(f.size / 1024).toFixed(0)} KB · ${esc(f.path)}</div>
        </div>
        <button class="btn sm ${done ? 'ghost' : 'primary'}" data-gh-get="${esc(f.path)}" ${done ? 'disabled' : ''}>${done ? 'Na estante' : 'Baixar'}</button>
      </div>`;
    }).join('');
    const newCount = files.filter(f => !imported.has(f.path)).length;
    if (newCount) html += `<button class="btn block" id="ghImportAll" style="margin-top:10px">Importar todos os novos (${newCount})</button>`;
  }

  html += `
    <div class="section-title">Enviar do Fólio</div>
    <div class="field"><label>Obra</label>
      <select id="ghSend">${state.books.map(b => `<option value="${b.id}">${esc(b.title)}</option>`).join('') || '<option value="">— nenhuma obra —</option>'}</select>
    </div>
    <button class="btn primary block" id="ghUpload">↥ Enviar como .txt para o GitHub</button>
    <p class="tiny" id="ghStatus" style="margin-top:12px;min-height:18px">${esc(state.gh.status)}</p>`;

  $('#view').innerHTML = html;

  $('[data-gh-back]').onclick = () => { state.gh.open = false; renderSettings(); };
  $('#ghSave').onclick = async () => { ghCollect(); await saveSettings(); toast('Dados do GitHub salvos'); renderGitHub(); };
  $('#ghTest').onclick = ghTest;
  $('#ghList').onclick = ghListRepo;
  $('#ghUpload').onclick = async () => { ghCollect(); await saveSettings(); uploadToGitHub($('#ghSend').value); };
  $$('#view [data-gh-get]').forEach(el => el.onclick = () => {
    const item = (state.gh.files || []).find(f => f.path === el.dataset.ghGet);
    if (item) ghImport(item);
  });
  const all = $('#ghImportAll');
  if (all) all.onclick = ghImportAll;
}

async function ghTest() {
  const g = ghCollect(); await saveSettings();
  if (!g.user || !g.repo) return ghStatusView('Preencha usuário e repositório.');
  ghStatusView('Testando conexão…');
  try {
    const r = await ghFetch(`https://api.github.com/repos/${encodeURIComponent(g.user)}/${encodeURIComponent(g.repo)}`);
    if (!r.ok) throw new Error(r.status === 404 ? 'repositório não encontrado (ou privado sem token)' : 'HTTP ' + r.status);
    const j = await r.json();
    state.gh.conn = 'ok';
    state.gh.status = `✓ Conectado a ${j.full_name} · ${j.private ? 'privado' : 'público'} · branch padrão ${j.default_branch}`;
    renderGitHub();
  } catch (e) {
    state.gh.conn = 'err';
    state.gh.status = 'Erro: ' + e.message;
    renderGitHub();
  }
}

async function ghListRepo() {
  const g = ghCollect(); await saveSettings();
  if (!g.user || !g.repo) return toast('Preencha usuário e repositório');
  state.gh.loading = true; ghStatusView('Carregando lista…'); renderGitHub();
  try {
    const base = `https://api.github.com/repos/${encodeURIComponent(g.user)}/${encodeURIComponent(g.repo)}/contents`;
    const out = [];
    const walk = async (dir) => {
      const url = `${base}/${dir.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(g.branch)}`;
      const r = await ghFetch(url);
      if (!r.ok) throw new Error(r.status === 404 ? 'pasta/branch não encontrado' : 'HTTP ' + r.status);
      const items = await r.json();
      for (const it of Array.isArray(items) ? items : [items]) {
        if (it.type === 'dir') await walk(it.path);
        else if (it.type === 'file' && /\.(txt|md)$/i.test(it.name)) out.push({ name: it.name, path: it.path, size: it.size || 0, sha: it.sha, download_url: it.download_url });
      }
    };
    await walk(g.path || '');
    state.gh.files = out;
    state.gh.conn = 'ok';
    state.gh.status = out.length ? `${out.length} livro(s) encontrado(s).` : 'Nenhum .txt/.md encontrado.';
  } catch (e) {
    state.gh.files = null;
    state.gh.conn = 'err';
    state.gh.status = 'Erro: ' + e.message;
  }
  state.gh.loading = false; renderGitHub();
}

async function ghImport(item) {
  const g = state.settings.github;
  ghStatusView('Baixando ' + item.name + '…');
  try {
    const r = await fetch(item.download_url);
    if (!r.ok) throw new Error('download HTTP ' + r.status);
    const txt = await r.text();
    const title = item.name.replace(/\.(txt|md)$/i, '');
    const book = {
      id: uid(), title, author: g.user, type: 'book', gh: item.path,
      chapters: splitChapters(txt), progress: { ci: 0, pct: 0 }, color: pickColor(),
      createdAt: Date.now(), updatedAt: Date.now()
    };
    await dbPut('books', book);
    await refresh(false);
    state.gh.status = `✓ “${title}” importado.`;
  } catch (e) { state.gh.status = 'Erro: ' + e.message; }
  renderGitHub();
}

async function ghImportAll() {
  const imported = new Set(state.books.filter(b => b.gh).map(b => b.gh));
  const todo = (state.gh.files || []).filter(f => !imported.has(f.path));
  let ok = 0;
  for (const f of todo) {
    ghStatusView(`Baixando ${f.name}… (${ok + 1}/${todo.length})`);
    try {
      const r = await fetch(f.download_url);
      if (!r.ok) continue;
      const txt = await r.text();
      await dbPut('books', {
        id: uid(), title: f.name.replace(/\.(txt|md)$/i, ''), author: state.settings.github.user, type: 'book', gh: f.path,
        chapters: splitChapters(txt), progress: { ci: 0, pct: 0 }, color: pickColor(),
        createdAt: Date.now(), updatedAt: Date.now()
      });
      ok++;
    } catch (_) { }
  }
  await refresh(false);
  state.gh.status = `✓ ${ok} de ${todo.length} livro(s) importado(s).`;
  renderGitHub();
}

async function uploadToGitHub(id) {
  const g = ghCollect(); await saveSettings();
  const book = state.books.find(b => b.id === id);
  if (!g.user || !g.repo) return ghStatusView('Preencha usuário e repositório.');
  if (!g.token) return ghStatusView('Para enviar, informe um token do GitHub.');
  if (!book) return ghStatusView('Escolha uma obra.');
  const fileName = (book.title.replace(/[^\w\-. ]+/g, '').trim().replace(/\s+/g, '-') || 'obra') + '.txt';
  const path = (g.path ? g.path + '/' : '') + fileName;
  const content = book.chapters.map(c => c.title + '\n\n' + c.text).join('\n\n');
  ghStatusView('Enviando ' + fileName + '…');
  try {
    const api = `https://api.github.com/repos/${encodeURIComponent(g.user)}/${encodeURIComponent(g.repo)}/contents/${path.split('/').map(encodeURIComponent).join('/')}`;
    let sha;
    const get = await ghFetch(api + '?ref=' + encodeURIComponent(g.branch));
    if (get.ok) { const j = await get.json(); sha = j.sha; }
    const body = { message: 'Adiciona ' + fileName + ' pelo Fólio', content: b64utf8(content), branch: g.branch };
    if (sha) body.sha = sha;
    const put = await ghFetch(api, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!put.ok) { const j = await put.json().catch(() => ({})); throw new Error(j.message || ('HTTP ' + put.status)); }
    book.gh = path; await dbPut('books', book);
    state.gh.status = '✓ Enviado: ' + path;
    if (state.gh.open) renderGitHub();
  } catch (e) { castGhErr(e); }
}
function castGhErr(e) { if (state.gh.open) { state.gh.status = 'Erro: ' + e.message; renderGitHub(); } else toast('Erro: ' + e.message); }

function b64utf8(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = ''; const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  return btoa(bin);
}

/* ---------------- sheet ---------------- */
function openSheet(title, inner, after) {
  const d = $('#sheet');
  d.innerHTML = `<div class="grab"></div><div class="sheet-inner">
    <div class="sheet-head"><h3>${esc(title)}</h3><button class="icon-btn" data-close>✕</button></div>${inner}</div>`;
  $$('[data-close]', d).forEach(b => b.onclick = () => d.close());
  d.onclose = () => { d.innerHTML = ''; };
  d.showModal();
  if (after) after(d);
}

/* ---------------- go ---------------- */
init().catch(e => { console.error(e); document.body.innerHTML = '<pre style="padding:20px;color:#c25a55">Erro ao iniciar: ' + esc(e.message) + '</pre>'; });
