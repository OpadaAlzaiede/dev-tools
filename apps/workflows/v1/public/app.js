/* Workflows app: design agent workflows as nested flowcharts, kept as Markdown files (../FORMAT.md).

   ./            gallery: folders (or all workflows in one list), sorting, new, import .md (button or drop), export,
                 duplicate, delete (Undo), move to a folder (menu or drag), right-click menu
   ./?folder=<id> the workflows of one folder
   ./?id=<id>    editor: box tree (left) · flowchart (middle) · the selected box's properties (right)
                 saves by itself; Ctrl + S saves now; Ctrl + Z / Ctrl + Shift + Z undo / redo

   format.js reads and writes the Markdown, canvas.js lays out and draws the flowchart.
*/
(() => {
  'use strict';
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const SAVE_DELAY = 700;
  const ICON = {
    download: '<svg viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5"/><path d="M5 19h14"/></svg>',
    copy: '<svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/></svg>',
    trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
    x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    chev: '<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>',
  };
  const TYPE_ICON = { team: '⚇', agent: '◉', action: '●', read: '☰', output: '❝', group: '▣', gate: '◆', question: '?', decision: '⬦', ref: '↗', root: '▶' };

  async function api(path, body, opts = {}) {
    const res = await fetch('api/' + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), keepalive: !!opts.keepalive } : {});
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(data.error || res.statusText); e.status = res.status; throw e; }
    return data;
  }

  let toastTimer;
  function toast(msg, action) {
    const t = $('#toast');
    t.innerHTML = `<span>${esc(msg)}</span>${action ? `<button type="button">${esc(action.label)}</button>` : ''}`;
    t.hidden = false;
    if (action) $('button', t).onclick = () => { t.hidden = true; action.run(); };
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, action ? 7000 : 3200);
  }
  function ago(ts) {
    const s = Math.max(0, Date.now() / 1000 - ts);
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.floor(s / 60)} min ago`;
    if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
    if (s < 86400 * 7) return `${Math.floor(s / 86400)} d ago`;
    return new Date(ts * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  }
  function download(name, data, type) {
    const blob = data instanceof Blob ? data : new Blob([data], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  const darkPreferred = () => {
    const t = document.documentElement.dataset.theme;
    return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  };
  const onTheme = [];
  $$('.theme-btn').forEach((b) => b.addEventListener('click', () => {
    const root = document.documentElement;
    root.dataset.theme = darkPreferred() ? 'light' : 'dark';
    try { localStorage.setItem('devtools.theme', root.dataset.theme); } catch (e) { /* private window */ }
    onTheme.forEach((f) => f());
  }));
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => onTheme.forEach((f) => f()));
  const typing = (e) => e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable]');

  const params = new URLSearchParams(location.search);
  if (params.get('id')) startEditor(params.get('id')); else startGallery();

  // ================================================================ gallery
  // Folders only group the workflows in the page (data/folders.json): the .md files never move, so their paths and links stay.
  function pref(key, fallback, allowed) {
    let v = null;
    try { v = localStorage.getItem('devtools.workflows.' + key); } catch (e) { /* private window */ }
    return allowed.includes(v) ? v : fallback;
  }
  function savePref(key, value) { try { localStorage.setItem('devtools.workflows.' + key, value); } catch (e) { /* ignore */ } }

  function startGallery() {
    const FICON = {
      folder: '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
      move: '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M10 13h5M13 10.5l2.5 2.5-2.5 2.5"/></svg>',
      edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/></svg>',
      plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
      back: '<svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg>',
      check: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
      flow: '<svg viewBox="0 0 24 24"><rect x="4" y="3" width="8" height="5" rx="1.5"/><rect x="12" y="16" width="8" height="5" rx="1.5"/><path d="M8 8v5h8v3"/></svg>',
      open: '<svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v5H5V6h5"/></svg>',
      upload: '<svg viewBox="0 0 24 24"><path d="M12 15V4M7 9l5-5 5 5"/><path d="M5 15v4h14v-4"/></svg>',
    };
    const g = {
      items: [], folders: [], renaming: null,
      folder: params.get('folder') || null,
      view: pref('view', 'folders', ['folders', 'all']),
      sort: pref('sort', 'updated-desc', $$('#sort option').map((o) => o.value)),
    };
    if (g.folder) g.view = 'folders';
    $('#sort').value = g.sort;

    const folderOf = (id) => g.folders.find((f) => f.id === id);
    const inFolder = (id) => g.items.filter((w) => (w.folder || null) === id);
    const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
    const query = () => $('#q').value.trim().toLowerCase();
    const matchW = (w) => !query() || (w.title + ' ' + w.description + ' ' + w.id).toLowerCase().includes(query());
    const matchF = (f) => !query() || f.name.toLowerCase().includes(query());
    const openFolderHere = () => (g.view === 'folders' ? g.folder : null);

    // Sorting: a folder by its newest workflow (or when it was made), its name or how many workflows it has.
    const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
    const folderUpdated = (f) => { const w = inFolder(f.id); return w.length ? Math.max(...w.map((x) => x.updated)) : f.created || 0; };
    function sorted(list, isFolder) {
      const [key, dir] = g.sort.split('-');
      const name = (x) => (isFolder ? x.name : x.title);
      const val = (x) => (key === 'size' ? (isFolder ? inFolder(x.id).length : x.boxes || 0) : isFolder ? folderUpdated(x) : x.updated);
      const sign = dir === 'asc' ? 1 : -1;
      return [...list].sort((a, b) => sign * (key === 'name' ? collator.compare(name(a), name(b)) : val(a) - val(b)) || collator.compare(name(a), name(b)));
    }

    async function load() {
      try {
        const d = await api('list');
        g.items = d.workflows;
        g.folders = d.folders || [];
      } catch (e) { $('#list').innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
      $('#count').textContent = g.items.length || '';
      if (g.folder && !folderOf(g.folder)) openFolder(null, true);   // deleted meanwhile
      render();
    }

    function workflowCard(w, showFolder) {
      const f = showFolder && w.folder && folderOf(w.folder);
      return `
        <a class="card" href="./?id=${encodeURIComponent(w.id)}" data-id="${esc(w.id)}" draggable="${g.renaming === w.id ? 'false' : 'true'}">
          <div class="name">${g.renaming === w.id ? `<input value="${esc(w.title)}" data-rename-input>` : esc(w.title)}</div>
          <div class="desc">${esc(w.description || 'No description')}</div>
          <div class="sub"><code>${esc(w.id)}.md</code><span>${w.boxes} boxes</span><span>${ago(w.updated)}</span></div>
          ${f ? `<span class="in-folder" title="In the folder ${esc(f.name)}">${FICON.folder}${esc(f.name)}</span>` : ''}
          <div class="actions">
            <button type="button" data-act="rename" title="Rename (the title; the file name stays)">${FICON.edit}</button>
            <button type="button" data-act="move" title="Move to a folder">${FICON.move}</button>
            <button type="button" data-act="export" title="Export as .md">${ICON.download}</button>
            <button type="button" data-act="duplicate" title="Duplicate">${ICON.copy}</button>
            <button type="button" data-act="delete" class="danger" title="Delete">${ICON.trash}</button>
          </div>
        </a>`;
    }
    function folderCard(f) {
      const list = sorted(inFolder(f.id), false);
      return `
        <a class="card folder" href="./?folder=${f.id}" data-folder="${f.id}">
          <div class="name">${FICON.folder}${g.renaming === f.id ? `<input value="${esc(f.name)}" data-rename-input>` : `<span>${esc(f.name)}</span>`}</div>
          <ul class="peek">${list.slice(0, 3).map((w) => `<li>${FICON.flow}<span>${esc(w.title)}</span></li>`).join('')}${list.length > 3 ? `<li class="more">+ ${list.length - 3} more</li>` : ''}${list.length ? '' : '<li class="more">Empty folder</li>'}</ul>
          <div class="sub"><span>${plural(list.length, 'workflow')}</span>${list.length ? `<span>edited ${ago(folderUpdated(f))}</span>` : ''}</div>
          <div class="actions">
            <button type="button" data-act="rename" title="Rename the folder">${FICON.edit}</button>
            <button type="button" data-act="delete-folder" class="danger" title="Delete the folder (its workflows stay)">${ICON.trash}</button>
          </div>
        </a>`;
    }
    function renderCrumbs() {
      const f = g.view === 'folders' && g.folder && folderOf(g.folder);
      const c = $('#crumbs');
      c.hidden = !f;
      if (!f) return;
      c.innerHTML = `
        <a href="./" data-root title="Back to all folders (drop a workflow here to take it out of the folder)">${FICON.back}Workflows</a>
        <span class="sep">/</span>
        <span class="here">${FICON.folder}${g.renaming === f.id ? `<input value="${esc(f.name)}" data-rename-input>` : esc(f.name)}</span>
        <span class="count">${plural(inFolder(f.id).length, 'workflow')}</span>
        <button type="button" class="btn small" data-act="rename-open">${FICON.edit} Rename</button>
        <button type="button" class="btn small bad" data-act="delete-open">${ICON.trash} Delete folder</button>`;
    }
    function render() {
      $$('#view button').forEach((b) => b.classList.toggle('active', b.dataset.view === g.view));
      renderCrumbs();
      const list = $('#list');
      if (!g.items.length && !g.folders.length) { list.innerHTML = '<div class="empty">No workflows yet. Make a new one, or import a <code>.md</code> workflow file.</div>'; return; }
      let html;
      if (g.view === 'all') {
        const ws = sorted(g.items.filter(matchW), false);
        html = ws.map((w) => workflowCard(w, true)).join('') || '<div class="empty">Nothing matches your search.</div>';
      } else if (g.folder) {
        const ws = sorted(inFolder(g.folder).filter(matchW), false);
        html = ws.map((w) => workflowCard(w)).join('')
          || `<div class="empty">${query() ? 'Nothing in this folder matches your search.' : 'This folder is empty. Make a new workflow here, or drag workflows onto the folder.'}</div>`;
      } else if (query()) {   // searching from the folders page looks in every folder
        const fs = sorted(g.folders.filter(matchF), true);
        const ws = sorted(g.items.filter(matchW), false);
        html = fs.map(folderCard).join('') + ws.map((w) => workflowCard(w, true)).join('') || '<div class="empty">Nothing matches your search.</div>';
      } else {
        const fs = sorted(g.folders, true);
        const loose = sorted(inFolder(null), false);
        html = (fs.length ? '<div class="section">Folders</div>' + fs.map(folderCard).join('') + (loose.length ? '<div class="section">Workflows outside a folder</div>' : '') : '')
          + loose.map((w) => workflowCard(w)).join('');
      }
      list.innerHTML = html;
      const input = $('[data-rename-input]');
      if (input) { input.focus(); input.select(); }
    }

    // ---- folders
    function syncUrl(replace) {
      const url = g.view === 'folders' && g.folder ? `./?folder=${g.folder}` : './';
      if (url !== './' + location.search) history[replace ? 'replaceState' : 'pushState'](null, '', url);
    }
    function openFolder(id, replace) {
      g.folder = id;
      g.renaming = null;
      closeMenu();
      syncUrl(replace);
      render();
      window.scrollTo(0, 0);
    }
    window.addEventListener('popstate', () => {
      g.folder = new URLSearchParams(location.search).get('folder') || null;
      if (g.folder) g.view = 'folders';
      render();
    });
    async function newFolder() {
      try {
        const f = await api('folder-create', { name: 'New folder' });
        g.folders.push(f);
        g.view = 'folders';
        savePref('view', g.view);
        $('#q').value = '';
        openFolder(null);
        g.renaming = f.id;   // name it right away
        render();
      } catch (e) { toast('Could not create the folder: ' + e.message); }
    }
    // g.renaming: a folder's id or a workflow's id (a workflow's rename changes its title, never its file name / id)
    async function finishRename(input, keep) {
      const id = g.renaming;
      g.renaming = null;
      const f = folderOf(id), w = !f && g.items.find((x) => x.id === id);
      const name = input.value.replace(/\s+/g, ' ').trim();
      if (keep && f && name && name !== f.name) {
        try { Object.assign(f, await api('folder-rename', { id, name })); } catch (e) { toast('Could not rename: ' + e.message); }
      }
      if (keep && w && name && name !== w.title) {
        try {
          const d = await api('get?id=' + encodeURIComponent(id));
          const wf = WF.parse(d.content);
          const old = wf.root.title;
          wf.root.title = name;
          WF.setFront(wf, 'title', name);
          await api('save', { id, content: WF.serialize(wf), base: d.updated });
          w.title = name;
          toast(`Renamed to "${name}"`, { label: 'Undo', run: async () => {
            try {
              const d2 = await api('get?id=' + encodeURIComponent(id));
              const wf2 = WF.parse(d2.content);
              wf2.root.title = old; WF.setFront(wf2, 'title', old);
              await api('save', { id, content: WF.serialize(wf2), base: d2.updated });
            } catch (er) { toast('Could not undo: ' + er.message); }
            load();
          } });
        } catch (e) { toast('Could not rename: ' + e.message); }
      }
      render();
    }
    async function deleteFolder(id) {
      const f = folderOf(id);
      if (!f) return;
      const n = inFolder(id).length;
      if (!confirm(`Delete the folder "${f.name}"?${n ? `\n\nIts ${plural(n, 'workflow')} stay, outside any folder.` : ''}`)) return;
      try {
        await api('folder-delete', { id });
        if (g.folder === id) openFolder(null, true);
        await load();
        toast(`Folder "${f.name}" deleted`);
      } catch (e) { toast(e.message); }
    }
    async function moveTo(ids, folder) {
      const before = ids.map((id) => [id, (g.items.find((w) => w.id === id) || {}).folder || '']);
      if (before.every(([, f]) => f === (folder || ''))) return;
      try {
        await api('move', { ids, folder: folder || '' });
        await load();
        const f = folder && folderOf(folder);
        const what = ids.length === 1 ? `"${(g.items.find((w) => w.id === ids[0]) || {}).title || ids[0]}"` : plural(ids.length, 'workflow');
        toast(f ? `${what} moved to ${f.name}` : `${what} taken out of the folder`, {
          label: 'Undo',
          run: async () => { for (const [id, old] of before) await api('move', { ids: [id], folder: old }); load(); },
        });
      } catch (e) { toast('Could not move it: ' + e.message); }
    }

    // ---- workflow actions (hover buttons and right-click menu)
    async function create(folder = openFolderHere()) {
      try { const d = await api('create', { title: 'New workflow', folder: folder || '' }); location.href = './?id=' + encodeURIComponent(d.id) + '&new=1'; } catch (e) { toast(e.message); }
    }
    async function importFiles(files) {
      let last = null, n = 0;
      for (const f of files) {
        if (!/\.(md|markdown)$/i.test(f.name)) { toast(`${f.name} is not a .md file`); continue; }
        try { last = (await api('import', { name: f.name, content: await f.text(), folder: openFolderHere() || '' })).id; n++; } catch (e) { toast(`${f.name}: ${e.message}`); }
      }
      if (n === 1) location.href = './?id=' + encodeURIComponent(last);
      else if (n) { toast(`Imported ${n} workflows`); load(); }
    }
    async function runAct(act, id) {
      try {
        if (act === 'export') { const d = await api('get?id=' + encodeURIComponent(id)); download(id + '.md', d.content, 'text/markdown'); }
        if (act === 'duplicate') { await api('duplicate', { id }); toast('Duplicated'); load(); }
        if (act === 'delete') {
          await api('delete', { id });
          load();
          toast(`Deleted "${id}"`, { label: 'Undo', run: async () => { await api('restore', { id }).catch((er) => toast(er.message)); load(); } });
        }
        if (act === 'rename') { g.renaming = id; render(); }
        if (act === 'delete-folder') deleteFolder(id);
      } catch (er) { toast(er.message); }
    }
    $('#list').addEventListener('click', (e) => {
      if (e.target.closest('[data-rename-input]')) return e.preventDefault();
      const b = e.target.closest('[data-act]');
      const fcard = e.target.closest('.card[data-folder]');
      if (!b) {
        if (fcard && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) { e.preventDefault(); openFolder(fcard.dataset.folder); }
        return;
      }
      e.preventDefault();
      const id = fcard ? fcard.dataset.folder : b.closest('.card').dataset.id;
      if (b.dataset.act === 'move') { const m = $('#fmenu'); if (!m.hidden && m.dataset.id === id) closeMenu(); else { const r = b.getBoundingClientRect(); showMenu(moveMenuHtml(id), id, r.right - 230, r.bottom + 6); } return; }
      runAct(b.dataset.act, id);
    });
    $('#crumbs').addEventListener('click', (e) => {
      if (e.target.closest('[data-rename-input]')) return;
      if (e.target.closest('[data-root]')) { e.preventDefault(); return openFolder(null); }
      const a = e.target.closest('[data-act]');
      if (a && a.dataset.act === 'rename-open') { g.renaming = g.folder; render(); }
      if (a && a.dataset.act === 'delete-open') deleteFolder(g.folder);
    });
    $('#gallery').addEventListener('keydown', (e) => {
      const input = e.target.closest('[data-rename-input]');
      if (!input) return;
      if (e.key === 'Enter') { e.preventDefault(); finishRename(input, true); }
      if (e.key === 'Escape') finishRename(input, false);
    });
    $('#gallery').addEventListener('focusout', (e) => { const input = e.target.closest('[data-rename-input]'); if (input && g.renaming) finishRename(input, true); });

    // ---- menus: "Move to a folder" and right-click (shift + right-click: the browser's menu)
    function closeMenu() { $('#fmenu').hidden = true; }
    function showMenu(html, id, x, y) {
      const m = $('#fmenu');
      m.innerHTML = html;
      m.dataset.id = id || '';
      m.hidden = false;
      const w = m.offsetWidth, h = m.offsetHeight;
      m.style.left = `${Math.max(8, Math.min(x, innerWidth - w - 8))}px`;
      m.style.top = `${Math.max(8, y + h > innerHeight - 8 ? y - h : y)}px`;
    }
    function moveMenuHtml(id) {
      const cur = (g.items.find((w) => w.id === id) || {}).folder || '';
      const item = (folder, label, icon) => `<button type="button" data-move-to="${folder}" class="${cur === folder ? 'on' : ''}">${icon}<span>${esc(label)}</span>${cur === folder ? FICON.check : ''}</button>`;
      return '<div class="fmenu-head">Move to</div>' + item('', 'No folder', FICON.flow)
        + [...g.folders].sort((a, b) => collator.compare(a.name, b.name)).map((f) => item(f.id, f.name, FICON.folder)).join('')
        + `<button type="button" data-move-new>${FICON.plus}<span>New folder…</span></button>`;
    }
    const mi = (ctx, icon, label, cls = '') => `<button type="button" data-ctx="${ctx}"${cls ? ` class="${cls}"` : ''}>${icon}<span>${esc(label)}</span></button>`;
    function contextMenuHtml(target) {
      const card = target.closest('.card');
      if (card && card.dataset.folder) {
        const f = folderOf(card.dataset.folder);
        return `<div class="fmenu-head">${esc(f ? f.name : 'Folder')}</div>`
          + mi('open', FICON.folder, 'Open') + mi('newtab', FICON.open, 'Open in a new tab') + '<hr>'
          + mi('new-in', FICON.plus, 'New workflow in this folder') + mi('rename', FICON.edit, 'Rename') + '<hr>'
          + mi('delete-folder', ICON.trash, 'Delete folder (keeps its workflows)', 'danger');
      }
      if (card && card.dataset.id) {
        const w = g.items.find((x) => x.id === card.dataset.id);
        const showIn = w && w.folder && folderOf(w.folder) && !(g.view === 'folders' && g.folder === w.folder);
        return `<div class="fmenu-head">${esc(w ? w.title : card.dataset.id)}</div>`
          + mi('open', FICON.flow, 'Open') + mi('newtab', FICON.open, 'Open in a new tab')
          + (showIn ? mi('show-folder', FICON.folder, `Show in ${folderOf(w.folder).name}`) : '') + '<hr>'
          + mi('rename', FICON.edit, 'Rename') + mi('move', FICON.move, 'Move to a folder…') + mi('duplicate', ICON.copy, 'Duplicate') + mi('export', ICON.download, 'Export as .md') + '<hr>'
          + mi('delete', ICON.trash, 'Delete', 'danger');
      }
      const here = openFolderHere();
      return mi('new', FICON.plus, here ? 'New workflow here' : 'New workflow') + mi('new-folder', FICON.folder, 'New folder')
        + mi('import', FICON.upload, 'Import .md files…') + '<hr>'
        + mi('view-folders', g.view === 'folders' ? FICON.check : FICON.folder, 'Show folders')
        + mi('view-all', g.view === 'all' ? FICON.check : FICON.flow, 'Show all workflows')
        + (here ? '<hr>' + mi('rename-open', FICON.edit, 'Rename this folder') + mi('root', FICON.back, 'Back to all folders') : '');
    }
    $('#gallery').addEventListener('contextmenu', (e) => {
      if (e.shiftKey || e.target.closest('input, textarea, select, .topbar')) return;
      e.preventDefault();
      const card = e.target.closest('.card');
      showMenu(contextMenuHtml(e.target), card ? card.dataset.id || card.dataset.folder : '', e.clientX, e.clientY);
    });
    function setView(view) {
      g.view = view;
      savePref('view', view);
      openFolder(g.folder, true);
    }
    async function runContext(ctx, id) {
      const isFolder = !!folderOf(id);
      const href = isFolder ? `./?folder=${id}` : `./?id=${encodeURIComponent(id)}`;
      if (ctx === 'open') return isFolder ? openFolder(id) : (location.href = href);
      if (ctx === 'newtab') return window.open(href, '_blank');
      if (ctx === 'show-folder') { g.view = 'folders'; savePref('view', 'folders'); $('#q').value = ''; return openFolder(g.items.find((w) => w.id === id).folder); }
      if (ctx === 'new-in') return create(id);
      if (ctx === 'new') return create();
      if (ctx === 'new-folder') return newFolder();
      if (ctx === 'import') return $('#file').click();
      if (ctx === 'view-folders') return setView('folders');
      if (ctx === 'view-all') return setView('all');
      if (ctx === 'rename-open') { g.renaming = g.folder; return render(); }
      if (ctx === 'root') return openFolder(null);
      return runAct(ctx, id);
    }
    $('#fmenu').addEventListener('click', async (e) => {
      const m = $('#fmenu');
      const id = m.dataset.id;
      const ctx = e.target.closest('[data-ctx]');
      if (ctx && ctx.dataset.ctx === 'move') { const r = m.getBoundingClientRect(); return showMenu(moveMenuHtml(id), id, r.left, r.top); }
      if (ctx) { closeMenu(); return runContext(ctx.dataset.ctx, id); }
      const to = e.target.closest('[data-move-to]');
      if (to) { closeMenu(); return moveTo([id], to.dataset.moveTo); }
      if (e.target.closest('[data-move-new]')) {
        closeMenu();
        const name = prompt('Name of the new folder', 'New folder');
        if (!name || !name.trim()) return;
        try { const f = await api('folder-create', { name }); g.folders.push(f); moveTo([id], f.id); } catch (er) { toast(er.message); }
      }
    });
    document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#fmenu, [data-act="move"]')) closeMenu(); });
    document.addEventListener('contextmenu', (e) => { if (!e.defaultPrevented) closeMenu(); });
    window.addEventListener('scroll', closeMenu, { passive: true });
    window.addEventListener('resize', closeMenu);

    // ---- drag a workflow card onto a folder (or onto "Workflows" in the path, to take it out);
    //      drop .md files from your computer anywhere to import them
    const DRAG = 'application/x-devtools-workflow';
    let depth = 0;
    const fromOutside = (e) => e.dataTransfer.types.includes('Files') && !e.dataTransfer.types.includes(DRAG);
    function endDrag() {
      depth = 0;
      document.body.classList.remove('dragging-file', 'moving');
      $$('.drop-on').forEach((x) => x.classList.remove('drop-on'));
    }
    $('#gallery').addEventListener('dragstart', (e) => {
      const card = e.target.closest && e.target.closest('.card[data-id]');
      if (!card) return;
      e.dataTransfer.setData(DRAG, card.dataset.id);
      e.dataTransfer.effectAllowed = 'move';
      document.body.classList.add('moving');
      closeMenu();
    });
    $('#gallery').addEventListener('dragend', endDrag);
    const dropTarget = (e) => e.dataTransfer.types.includes(DRAG) && e.target.closest('.card.folder, [data-root]');
    document.addEventListener('dragenter', (e) => { if (fromOutside(e)) { depth++; document.body.classList.add('dragging-file'); } });
    document.addEventListener('dragleave', (e) => {
      if (fromOutside(e) && --depth <= 0) endDrag();
      const t = e.target.closest && e.target.closest('.drop-on');
      if (t && !t.contains(e.relatedTarget)) t.classList.remove('drop-on');
    });
    document.addEventListener('dragover', (e) => {
      e.preventDefault();
      const t = dropTarget(e);
      if (!t) return;
      e.dataTransfer.dropEffect = 'move';
      $$('.drop-on').forEach((x) => x !== t && x.classList.remove('drop-on'));
      t.classList.add('drop-on');
    });
    document.addEventListener('drop', (e) => {
      e.preventDefault();
      const t = dropTarget(e);
      const files = fromOutside(e) ? [...e.dataTransfer.files] : [];
      const id = e.dataTransfer.getData(DRAG);
      endDrag();
      if (t && id) moveTo([id], t.dataset.folder || '');
      else if (files.length) importFiles(files);
    });

    $('#new').addEventListener('click', () => create());
    $('#new-folder').addEventListener('click', newFolder);
    $('#import').addEventListener('click', () => $('#file').click());
    $('#file').addEventListener('change', (e) => { importFiles([...e.target.files]); e.target.value = ''; });
    $('#q').addEventListener('input', render);
    $('#view').addEventListener('click', (e) => { const b = e.target.closest('[data-view]'); if (b) setView(b.dataset.view); });
    $('#sort').addEventListener('change', (e) => { g.sort = e.target.value; savePref('sort', g.sort); render(); });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeMenu();
      if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'n') { e.preventDefault(); create(); }
      if (e.key === 'f') { e.preventDefault(); newFolder(); }
      if (e.key === '/') { e.preventDefault(); $('#q').focus(); }
    });
    window.addEventListener('pageshow', (e) => { if (e.persisted) load(); });
    load();
  }

  // ================================================================ editor
  async function startEditor(id) {
    const S = { id, wf: null, base: 0, sel: null, undo: [], redo: [], lastKey: null, lastTime: 0, timer: null, saving: false, again: false, dirty: false, known: new Map(), problems: [], byId: new Map(), parseProblems: [] };
    let canvas;

    try {
      const [doc, list] = await Promise.all([api('get?id=' + encodeURIComponent(id)), api('list').catch(() => ({ workflows: [] }))]);
      for (const w of list.workflows) S.known.set(w.id, w);
      S.wf = WF.parse(doc.content);
      S.parseProblems = S.wf.problems; delete S.wf.problems;
      S.base = doc.updated;
      S.path = doc.path;
      if (doc.folder) $$('#editor a[href="./"]').forEach((l) => { l.href = `./?folder=${doc.folder}`; });   // back to its folder
    } catch (e) {
      document.documentElement.classList.remove('editing');
      $('#list').innerHTML = `<div class="empty">Cannot open "${esc(id)}": ${esc(e.message)}<br><a href="./">Back to the workflows</a></div>`;
      return;
    }
    S.sel = S.wf.root.id;
    S.focus = params.get('focus') || null;
    S.view = params.get('view') === 'settings' ? 'settings' : 'flow';
    S.rootPage = S.view === 'settings' && !S.focus; // the whole workflow's settings page
    S.mdTab = 'write';
    document.title = `${S.wf.root.title} · Workflows`;
    $('#wf-id').textContent = id + '.md';

    // the flowchart's style (arrows, line width, spacing): one per browser, for every workflow
    const loadStyle = () => { try { return JSON.parse(localStorage.getItem('devtools.workflows.style') || 'null'); } catch (e) { return null; } };
    WFCanvas.setStyle(loadStyle());
    canvas = WFCanvas.create($('#canvas'), {
      onSelect: (bid) => select(bid || topBox().id, { reveal: false }),
      onMove: (bid, pos) => { S.sel = bid; commit(() => { S.wf.layout.pinned = { ...S.wf.layout.pinned, [bid]: pos }; }); },
      onToggle: (bid) => toggleFold(bid),
      onOpen: (bid) => openRef(bid),
      onEnter: (bid) => enter(bid),
      onUp: () => up(),
    });
    onTheme.push(() => renderCanvas());

    // ---------------------------------------------------------------- state changes
    const idx = () => WF.index(S.wf);
    const cur = () => idx().get(S.sel) || idx().get(S.wf.root.id);
    const isRoot = (b) => b === S.wf.root;

    // ---------------------------------------------------------------- focus (inside one box)
    // S.focus: a group (its boxes on the flowchart, or its settings page) or any other box (its settings page)
    const focusEntry = () => (S.focus ? idx().get(S.focus) : null);
    const settingsMode = () => { if (S.rootPage) return true; const f = focusEntry(); return !!f && (f.box.type !== 'group' || S.view === 'settings'); };
    // the group the flowchart and the tree show: the focused group, or the group around the focused box
    const topBox = () => { const f = focusEntry(); if (!f) return S.wf.root; return f.box.type === 'group' ? f.box : f.parent; };
    const inFocus = (bid) => { const e = idx().get(bid), top = topBox(); return !!e && (bid === top.id || e.path.includes(top)); };
    function fixFocus() {
      const f = focusEntry();
      if (S.focus && (!f || isRoot(f.box))) S.focus = null;
      if (settingsMode()) S.sel = S.focus || S.wf.root.id;
      else if (S.focus && !inFocus(S.sel)) S.focus = null;
      if (!idx().has(S.sel)) S.sel = S.wf.root.id;
      applyMode();
    }
    function applyMode() {
      $('.workspace').classList.toggle('settings-mode', settingsMode());
      $('#detail').hidden = !settingsMode();
      const u = new URL(location.href);
      if (S.focus) u.searchParams.set('focus', S.focus); else u.searchParams.delete('focus');
      if (settingsMode() && (S.rootPage || focusEntry().box.type === 'group')) u.searchParams.set('view', 'settings'); else u.searchParams.delete('view');
      if (u.href !== location.href) history.replaceState(null, '', u);
    }
    function setFocus(bid, sel, view = 'flow') {
      S.rootPage = false;
      S.focus = bid && bid !== S.wf.root.id ? bid : null;
      S.view = view;
      S.sel = settingsMode() ? S.focus : (sel && inFocus(sel) ? sel : topBox().id);
      applyMode();
      renderTree(); renderCanvas(); renderProps(); renderCrumbs();
      if (!settingsMode() && sel) canvas.reveal(sel);
    }
    function enter(bid) {
      const b = idx().get(bid)?.box;
      if (!b || isRoot(b)) return;
      if (b.type !== 'group') return setFocus(bid, bid, 'settings');
      if ((S.wf.layout.collapsed || []).includes(bid)) { S.wf.layout.collapsed = S.wf.layout.collapsed.filter((c) => c !== bid); scheduleSave(); }
      setFocus(bid, null, 'flow');
    }
    function openSettings(bid) {
      if (!isRoot(idx().get(bid)?.box)) return setFocus(bid, bid, 'settings');
      // the whole workflow's settings
      S.focus = null; S.rootPage = true; S.sel = S.wf.root.id;
      applyMode();
      renderTree(); renderCanvas(); renderProps(); renderCrumbs();
    }
    function up() {
      if (S.rootPage) return setFocus(null, S.wf.root.id);
      const f = focusEntry();
      if (!f) return;
      if (f.box.type === 'group' && S.view === 'settings') return setFocus(f.box.id, null, 'flow');
      setFocus(isRoot(f.parent) ? null : f.parent.id, f.box.id, 'flow');
    }
    function renderCrumbs() {
      const el = $('#crumbs');
      const f = focusEntry();
      if (S.rootPage) {
        el.innerHTML = `<button type="button" class="up" data-crumb-up title="Back to the flowchart (Esc)">↑</button><strong>⌂ ${esc(S.wf.root.title)}</strong><span class="sep-c">›</span><strong>Workflow settings</strong>`;
        el.hidden = false;
        return;
      }
      if (!f) { el.hidden = true; return; }
      const chain = [...f.path, f.box];
      el.innerHTML = `<button type="button" class="up" data-crumb-up title="Up one level (Esc)">↑</button>`
        + chain.map((b, i) => (i ? '<span class="sep-c">›</span>' : '') + (b === f.box
          ? `<strong>${esc(b.title || 'Untitled')}</strong>`
          : `<button type="button" data-crumb="${esc(b.id)}">${isRoot(b) ? '⌂ ' : ''}${esc(b.title || 'Untitled')}</button>`)).join('')
        + (f.box.type === 'group' ? `<span class="crumb-view">${seg('view', [['flow', 'Boxes'], ['settings', 'Settings']], S.view)}</span>` : '');
      el.hidden = false;
    }
    $('#crumbs').addEventListener('click', (e) => {
      if (e.target.closest('[data-crumb-up]')) return up();
      const v = e.target.closest('[data-seg="view"] [data-v]');
      if (v) return setFocus(S.focus, S.focus, v.dataset.v);
      const c = e.target.closest('[data-crumb]');
      if (!c) return;
      const f = focusEntry(), chain = [...f.path, f.box];
      const i = chain.findIndex((b) => b.id === c.dataset.crumb);
      setFocus(c.dataset.crumb, chain[i + 1]?.id); // keep the box you came from selected
    });

    function commit(fn, o = {}) {
      const now = Date.now();
      if (!(o.key && o.key === S.lastKey && now - S.lastTime < 1500)) {
        S.undo.push(JSON.stringify(S.wf));
        if (S.undo.length > 300) S.undo.shift();
        S.redo = [];
      }
      S.lastKey = o.key || null; S.lastTime = now;
      fn();
      changed(o.props !== false);
    }
    function changed(props = true) {
      fixFocus();
      renderCrumbs();
      recheck();
      renderTree(); renderCanvas(); renderHeader();
      if (props) renderProps(); else renderBoxProblems();
      scheduleSave();
    }
    function restore(from, to) {
      if (!from.length) return;
      to.push(JSON.stringify(S.wf));
      S.wf = JSON.parse(from.pop());
      S.lastKey = null;
      if (!idx().has(S.sel)) S.sel = S.wf.root.id;
      changed(true);
    }
    function recheck() {
      S.problems = WF.check(S.wf, new Set(S.known.keys()));
      S.byId = new Map();
      for (const p of S.problems) { if (!S.byId.has(p.id)) S.byId.set(p.id, []); S.byId.get(p.id).push(p); }
    }
    function select(bid, o = {}) {
      const e = idx().get(bid);
      if (!e) return;
      if (S.rootPage && isRoot(e.box)) return; // already on the workflow's page
      if (settingsMode() && bid !== S.focus) return isRoot(e.box) ? openSettings(bid) : setFocus(bid, bid, 'settings');
      S.sel = bid;
      if (!inFocus(bid)) { setFocus(null, bid); }
      if (o.unfold) {
        const folded = new Set(S.wf.layout.collapsed);
        if (e.path.some((a) => folded.has(a.id))) { S.wf.layout.collapsed = S.wf.layout.collapsed.filter((c) => !e.path.some((a) => a.id === c)); scheduleSave(); }
      }
      renderTree(); renderCanvas(); renderProps();
      if (o.reveal !== false) canvas.reveal(bid);
      const row = $(`.row[data-id="${CSS.escape(bid)}"]`);
      if (row) row.scrollIntoView({ block: 'nearest' });
    }
    function toggleFold(bid, value) {
      const set = new Set(S.wf.layout.collapsed || []);
      const fold = value ?? !set.has(bid);
      if (fold) set.add(bid); else set.delete(bid);
      S.wf.layout.collapsed = [...set];
      if (fold) { const e = idx().get(S.sel); if (e && e.path.some((a) => a.id === bid)) S.sel = bid; }
      renderTree(); renderCanvas(); renderProps();
      scheduleSave();
    }

    // ---------------------------------------------------------------- saving
    function setStatus(kind, text) {
      const s = $('#status');
      s.className = 'status ' + kind;
      $('span', s).textContent = text;
    }
    function content() {
      WF.setFront(S.wf, 'updated', new Date().toISOString().replace(/\.\d+Z$/, 'Z'));
      return WF.serialize(S.wf);
    }
    function scheduleSave() {
      S.dirty = true;
      setStatus('dirty', 'Not saved yet');
      clearTimeout(S.timer);
      S.timer = setTimeout(save, SAVE_DELAY);
    }
    async function save(force) {
      clearTimeout(S.timer);
      if (S.saving) { S.again = true; return; }
      S.saving = true; S.dirty = false;
      setStatus('saving', 'Saving…');
      try {
        const r = await api('save', { id: S.id, content: content(), base: S.base, force: !!force });
        S.base = r.updated;
        $('#conflict').hidden = true;
        setStatus('saved', 'Saved');
      } catch (e) {
        S.dirty = true;
        if (e.status === 409) { $('#conflict').hidden = false; setStatus('error', 'Not saved'); } else setStatus('error', 'Not saved: ' + e.message);
      } finally {
        S.saving = false;
        if (S.again) { S.again = false; save(); }
      }
    }
    $('#keep-mine').addEventListener('click', () => save(true));
    $('#load-theirs').addEventListener('click', () => { S.dirty = false; location.reload(); });
    window.addEventListener('pagehide', () => {
      if (S.dirty && $('#conflict').hidden) api('save', { id: S.id, content: content(), base: S.base }, { keepalive: true }).catch(() => {});
    });
    window.addEventListener('beforeunload', (e) => { if (S.saving || (S.dirty && !$('#conflict').hidden)) e.preventDefault(); });

    // ---------------------------------------------------------------- header
    function renderHeader() {
      const t = $('#wf-title');
      if (document.activeElement !== t) t.value = S.wf.root.title;
      document.title = `${S.wf.root.title} · Workflows`;
      $('#undo').disabled = !S.undo.length;
      $('#redo').disabled = !S.redo.length;
      const errs = S.problems.filter((p) => p.level === 'error').length, warns = S.problems.length - errs;
      const pb = $('#problems-btn');
      pb.hidden = !S.problems.length;
      pb.className = 'btn small ' + (errs ? 'bad' : 'warn');
      pb.textContent = [errs && `${errs} error${errs > 1 ? 's' : ''}`, warns && `${warns} warning${warns > 1 ? 's' : ''}`].filter(Boolean).join(' · ');
    }
    $('#wf-title').addEventListener('input', (e) => commit(() => { S.wf.root.title = e.target.value; WF.setFront(S.wf, 'title', e.target.value); }, { key: 'wf-title', props: !isRootSel() }));
    const isRootSel = () => S.sel === S.wf.root.id;
    $('#undo').addEventListener('click', () => restore(S.undo, S.redo));
    $('#redo').addEventListener('click', () => restore(S.redo, S.undo));
    $('#problems-btn').addEventListener('click', () => {
      $('#problems-list').innerHTML = S.problems.map((p) => problemHtml(p, true)).join('') || '<div class="none">No problems.</div>';
      $('#problems-dialog').showModal();
    });
    $('#problems-dialog').addEventListener('click', (e) => {
      const a = e.target.closest('[data-goto]');
      if (a) { $('#problems-dialog').close(); select(a.dataset.goto, { unfold: true }); }
      if (e.target.closest('[data-close]') || e.target === e.currentTarget) $('#problems-dialog').close();
    });
    function problemHtml(p, withBox) {
      const e = idx().get(p.id);
      const where = withBox && e ? ` <a data-goto="${esc(p.id)}">${esc(e.box.title)}</a>:` : '';
      return `<div class="problem ${p.level}"><b>${p.level === 'error' ? '✕' : '!'}</b><span>${where} ${esc(p.msg)}</span></div>`;
    }

    // markdown view and export
    $('#show-md').addEventListener('click', () => {
      $('#md-title').textContent = S.id + '.md';
      $('#md-text').textContent = WF.serialize(S.wf);
      $('#md-dialog').showModal();
    });
    $('#md-close').addEventListener('click', () => $('#md-dialog').close());
    $('#md-dialog').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
    $('#md-copy').addEventListener('click', async () => { await navigator.clipboard.writeText($('#md-text').textContent); toast('Copied'); });
    $('#export-btn').addEventListener('click', (e) => { e.stopPropagation(); $('#export-menu').hidden = !$('#export-menu').hidden; });
    document.addEventListener('click', () => { $('#export-menu').hidden = true; });
    $('#export-menu').addEventListener('click', (e) => {
      const b = e.target.closest('[data-export]');
      if (b) exportAs(b.dataset.export);
    });
    async function exportAs(kind) {
      if (kind === 'md') return download(S.id + '.md', content(), 'text/markdown');
      if (kind === 'html') return download(S.id + '.html', await readOnlyPage(), 'text/html');
      const svg = canvas.exportSvg();
      if (kind === 'svg') return download(S.id + '.svg', svg, 'image/svg+xml');
      if (kind === 'png') {
        const img = new Image();
        img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
        await img.decode();
        const c = document.createElement('canvas');
        c.width = img.width * 2; c.height = img.height * 2;
        const g = c.getContext('2d');
        g.scale(2, 2); g.drawImage(img, 0, 0);
        c.toBlob((blob) => download(S.id + '.png', blob));
        return;
      }
      if (kind === 'pdf') {
        const w = window.open('', '_blank');
        if (!w) return toast('The browser blocked the print window');
        w.document.write(`<!doctype html><title>${esc(S.wf.root.title)}</title><style>@page{margin:10mm}html,body{margin:0}svg{width:100%;height:auto;display:block}</style>${svg}`);
        w.document.close();
        w.onload = () => { w.focus(); w.print(); };
        setTimeout(() => { try { w.focus(); w.print(); } catch (e) { /* closed */ } }, 400);
      }
    }

    // one standalone, read-only page: the viewer, the code it needs and this workflow, all inlined
    async function readOnlyPage() {
      const files = await Promise.all(['format.js', 'canvas.js', 'viewer.js', 'viewer.css'].map((f) => fetch(f, { cache: 'no-store' }).then((r) => r.text())));
      const [fmt, cnv, view, css] = files;
      const script = (code) => `<script>${code.replace(/<\/script/gi, '<\\/script')}</script>`;
      const payload = JSON.stringify({ md: WF.serialize(S.wf), id: S.id, exported: new Date().toISOString() }).replace(/</g, '\\u003c');
      return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(S.wf.root.title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>${css}</style>
</head>
<body>
<noscript>This page needs JavaScript to show the workflow.</noscript>
${script('window.WF_DATA = ' + payload + ';')}
${script(fmt)}
${script(cnv)}
${script('WFCanvas.setStyle(' + JSON.stringify(WFCanvas.style) + ');')}
${script(view)}
</body>
</html>
`;
    }

    // ---------------------------------------------------------------- canvas
    function renderCanvas() {
      if (settingsMode()) return; // the settings page covers the flowchart
      // highlight one agent's boxes (only with a team)
      const list = WF.agents(S.wf), hl = $('#agent-hl');
      if (!list.some((a) => a.id === S.highlight)) S.highlight = '';
      hl.hidden = !list.length;
      const optsHtml = `<option value="">All agents</option>${list.map((a) => `<option value="${esc(a.id)}"${a.id === S.highlight ? ' selected' : ''}>${esc(a.title)}</option>`).join('')}`;
      if (hl.innerHTML !== optsHtml) hl.innerHTML = optsHtml;
      canvas.render(S.wf, { selected: S.sel, problems: S.byId, refs: S.known, focus: isRoot(topBox()) ? null : topBox().id, agent: S.highlight || null });
    }
    $('#agent-hl').addEventListener('change', (e) => { S.highlight = e.target.value; renderCanvas(); });
    $$('.canvas-tools [data-zoom]').forEach((b) => b.addEventListener('click', () => {
      const z = b.dataset.zoom;
      if (z === 'in') canvas.zoomBy(1.2);
      if (z === 'out') canvas.zoomBy(1 / 1.2);
      if (z === 'fit') canvas.fit();
      if (z === 'fold-root') { toggleFold(S.wf.root.id); setTimeout(() => canvas.fit(), 0); }
      if (z === 'style') showStylePop($('#style-pop').hidden);
      if (z === 'auto') {
        if (!Object.keys(S.wf.layout.pinned || {}).length) return toast('Nothing was placed by hand');
        commit(() => { S.wf.layout.pinned = {}; });
        toast('Every box is back on the automatic layout');
      }
    }));

    function showStylePop(open) {
      $('#style-pop').hidden = !open;
      $('#style-btn').setAttribute('aria-expanded', String(open));
      if (open) paintStylePop();
    }
    function paintStylePop() {
      const st = WFCanvas.style;
      $$('#style-pop [data-style]').forEach((g) => $$('button', g).forEach((b) => b.classList.toggle('on', b.dataset.v === String(st[g.dataset.style]))));
    }
    function applyStyle(st) {
      const saved = WFCanvas.setStyle(st);
      try { localStorage.setItem('devtools.workflows.style', JSON.stringify(saved)); } catch (e) { /* private window */ }
      paintStylePop();
      renderCanvas();
    }
    $('#style-pop').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.hasAttribute('data-style-reset')) return applyStyle(WFCanvas.STYLE_DEFAULT);
      const g = b.closest('[data-style]');
      if (!g) return;
      const k = g.dataset.style, v = k === 'avoid' ? b.dataset.v === 'true' : b.dataset.v;
      applyStyle({ ...WFCanvas.style, [k]: v });
    });
    document.addEventListener('mousedown', (e) => { if (!$('#style-pop').hidden && !e.target.closest('#style-pop, #style-btn')) showStylePop(false); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#style-pop').hidden) { showStylePop(false); e.stopPropagation(); } }, true);

    // ---------------------------------------------------------------- tree
    function renderTree() {
      const folded = new Set(S.wf.layout.collapsed || []);
      const top = topBox();
      const row = (b, depth) => {
        const type = isRoot(b) ? 'root' : b.type;
        const probs = S.byId.get(b.id) || [];
        const kids = b.children.length && (b !== top || isRoot(b));
        const eff = b.meta.strictness === 'guide';
        const enterBtn = b !== top && !isRoot(b) ? `<button class="enter" data-enter="${esc(b.id)}" tabindex="-1" title="${b.type === 'group' ? 'Go inside' : 'Open its settings'} (Enter)">→</button>` : '';
        return `<div class="row${b.id === S.sel ? ' sel' : ''}${b === top ? ' top' : ''}" data-id="${esc(b.id)}" draggable="${b !== top}" style="padding-left:${2}px">
          ${kids ? `<button class="chev${folded.has(b.id) ? ' folded' : ''}" data-fold="${esc(b.id)}" tabindex="-1">${ICON.chev}</button>` : '<span class="chev"></span>'}
          <span class="ico ${type}">${TYPE_ICON[type]}</span>
          <span class="t">${esc(b.title || 'Untitled')}</span>
          ${eff ? '<span class="guide" title="guide: tracked, not enforced">guide</span>' : ''}
          ${probs.length ? `<span class="dot${probs.some((p) => p.level === 'error') ? ' error' : ''}" title="${esc(probs.map((p) => p.msg).join('\n'))}"></span>` : ''}
          ${enterBtn}
        </div>`;
      };
      const rec = (b, depth) => {
        let s = `<li>${row(b, depth)}`;
        if (b.children.length && ((b === top && !isRoot(b)) || !folded.has(b.id))) s += `<ul>${b.children.map((c) => rec(c, depth + 1)).join('')}</ul>`;
        return s + '</li>';
      };
      const back = S.focus ? `<div class="row back" data-up title="Up one level (Esc)"><span class="chev"></span><span class="ico">↑</span><span class="t">Back to ${esc(settingsMode() && focusEntry().box.type === 'group' ? focusEntry().box.title + ' (boxes)' : focusEntry().parent.title)}</span></div>` : '';
      $('#tree').innerHTML = `${back}<ul>${rec(top, 0)}</ul>`;
      // the root's boxes are not indented under it
      const topList = $('#tree > ul > li > ul');
      if (topList) { topList.style.marginLeft = '0'; topList.style.borderLeft = '0'; }
      updateTools();
    }
    function disabledActs() {
      const e = cur();
      const root = isRoot(e.box), fixed = root || e.box === topBox() || e.box.type === 'team'; // the focus top and the team do not move
      const sib = root ? [] : e.parent.children, i = sib.indexOf(e.box);
      const prev = sib[i - 1];
      return {
        up: fixed || i <= 0 || (sib[i - 1] && sib[i - 1].type === 'team'), down: fixed || i >= sib.length - 1, outdent: fixed || e.box.type === 'agent' || isRoot(e.parent) || e.parent === topBox(),
        indent: fixed || e.box.type === 'agent' || !prev || !['action', 'group'].includes(prev.type) || e.depth + WF.height(e.box) + 1 > WF.MAX_DEPTH,
        duplicate: root, delete: root,
      };
    }
    function updateTools() {
      const dis = disabledActs();
      $$('.tree-tools [data-act]').forEach((b) => { if (b.dataset.act in dis) b.disabled = dis[b.dataset.act]; });
    }
    $('#tree').addEventListener('click', (e) => {
      const f = e.target.closest('[data-fold]');
      if (f) { toggleFold(f.dataset.fold); return; }
      if (e.target.closest('[data-up]')) { up(); return; }
      const en = e.target.closest('[data-enter]');
      if (en) { enter(en.dataset.enter); return; }
      const r = e.target.closest('.row');
      if (!r) return;
      // double click, counted here: the first click redraws the tree, so the browser's dblclick never arrives
      const now = Date.now(), twice = treeClick.id === r.dataset.id && now - treeClick.t < 450;
      treeClick = twice ? { id: null, t: 0 } : { id: r.dataset.id, t: now };
      if (!twice) return select(r.dataset.id);
      const b = idx().get(r.dataset.id)?.box;
      if (b === topBox() && S.focus) up(); // the top row of a focus: back up
      else if (b) enter(b.id); // a group: its boxes; any other box: its settings page
    });
    let treeClick = { id: null, t: 0 };

    // drag and drop in the tree
    let dragId = null;
    $('#tree').addEventListener('dragstart', (e) => {
      const r = e.target.closest('.row');
      if (!r || r.getAttribute('draggable') !== 'true') return;
      dragId = r.dataset.id;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', dragId);
      setTimeout(() => r.classList.add('dragging-row'), 0);
    });
    $('#tree').addEventListener('dragend', () => { dragId = null; clearDrop(); renderTree(); });
    const clearDrop = () => $$('#tree .drop-before, #tree .drop-after, #tree .drop-inside').forEach((r) => r.classList.remove('drop-before', 'drop-after', 'drop-inside'));
    function dropZone(e) {
      const r = e.target.closest('.row');
      if (!r || !dragId) return null;
      const I = idx();
      const target = I.get(r.dataset.id), moving = I.get(dragId);
      if (!target || !moving || target.box === moving.box || target.path.includes(moving.box)) return null;
      // agents stay in the team, flow boxes stay out of it, the team itself does not move
      const inTeam = (x) => x.box.type === 'team' || x.box.type === 'agent';
      if (moving.box.type === 'team') return null;
      if (moving.box.type === 'agent' !== inTeam(target)) return null;
      const rect = r.getBoundingClientRect(), y = (e.clientY - rect.top) / rect.height;
      const canInside = target.box.type === 'group' || WF.isChoice(target.box.type) || isRoot(target.box);
      let zone = target.box.type === 'team' ? 'inside' : moving.box.type === 'agent' ? (y < 0.5 ? 'before' : 'after') : target.box === topBox() ? 'inside' : y < 0.3 ? 'before' : y > 0.7 ? 'after' : canInside ? 'inside' : y < 0.5 ? 'before' : 'after';
      const depth = zone === 'inside' ? target.depth + 1 : target.depth;
      if (depth + WF.height(moving.box) > WF.MAX_DEPTH) return null;
      return { r, zone, target };
    }
    $('#tree').addEventListener('dragover', (e) => {
      const z = dropZone(e);
      clearDrop();
      if (!z) return;
      e.preventDefault();
      z.r.classList.add('drop-' + z.zone);
    });
    $('#tree').addEventListener('drop', (e) => {
      const z = dropZone(e);
      clearDrop();
      if (!z) return;
      e.preventDefault();
      const id = dragId;
      commit(() => {
        const I = idx();
        const box = detach(I.get(id));
        const t = idx().get(z.target.box.id);
        if (z.zone === 'inside') t.box.children.push(box);
        else { const arr = t.parent.children; arr.splice(arr.indexOf(t.box) + (z.zone === 'after' ? 1 : 0), 0, box); }
        unpin(box.id);
      });
      select(id);
    });

    // ---------------------------------------------------------------- structure edits
    function detach(e) { const arr = e.parent.children; arr.splice(arr.indexOf(e.box), 1); return e.box; }
    function unpin(bid) { if (S.wf.layout.pinned && S.wf.layout.pinned[bid]) { const p = { ...S.wf.layout.pinned }; delete p[bid]; S.wf.layout.pinned = p; } }

    function addBox(type) {
      const e = cur();
      if (['team', 'agent'].includes(e.box.type) || type === 'agent') {
        const team = WF.teamOf(S.wf);
        if (!team) return toast('Create the team first, in the workflow settings');
        const a = WF.newBox('New subagent', 'agent');
        a.id = WF.uniqueId(S.wf, 'new-subagent');
        a.meta = { role: 'subagent', can: 'read' };
        commit(() => { team.children.push(a); });
        return openSettings(a.id);
      }
      const titles = { action: 'New action', read: 'Read', output: 'Explain', group: 'New group', gate: 'New gate', question: 'New question', decision: 'New decision', ref: 'Shared block' };
      const box = WF.newBox(titles[type], type);
      box.id = WF.uniqueId(S.wf, titles[type]);
      if (type === 'gate') box.meta.check = 'human';
      const folded = new Set(S.wf.layout.collapsed);
      const inside = (isRoot(e.box) || (e.box.type === 'group' && !folded.has(e.box.id))) && e.depth + 1 <= WF.MAX_DEPTH;
      commit(() => {
        if (type === 'group') {
          const child = WF.newBox('New action', 'action');
          S.wf.root.children.push(box); // so uniqueId sees the group's id
          child.id = WF.uniqueId(S.wf, 'New action');
          S.wf.root.children.pop();
          box.children.push(child);
        }
        if (inside) e.box.children.push(box);
        else { const arr = e.parent.children; arr.splice(arr.indexOf(e.box) + 1, 0, box); }
      });
      select(box.id);
      const t = $('#props [data-f="title"]');
      if (t) { t.focus(); t.select(); }
    }
    $$('[data-add]').forEach((b) => b.addEventListener('click', () => addBox(b.dataset.add)));

    function act(name) {
      const e = cur();
      if (isRoot(e.box) && !['fold-all', 'unfold-all'].includes(name)) return;
      if (e.box === topBox() && ['up', 'down', 'outdent', 'indent'].includes(name)) return;
      const off = disabledActs();
      if (name in off && off[name]) return;
      const sib = e.parent ? e.parent.children : [], i = sib.indexOf(e.box);
      if (name === 'up' && i > 0) commit(() => { [sib[i - 1], sib[i]] = [sib[i], sib[i - 1]]; unpin(e.box.id); });
      if (name === 'down' && i < sib.length - 1) commit(() => { [sib[i + 1], sib[i]] = [sib[i], sib[i + 1]]; unpin(e.box.id); });
      if (name === 'outdent' && !isRoot(e.parent) && e.parent !== topBox()) {
        commit(() => {
          const gp = idx().get(e.parent.id).parent;
          detach(e);
          gp.children.splice(gp.children.indexOf(e.parent) + 1, 0, e.box);
          unpin(e.box.id);
        });
      }
      if (name === 'indent') {
        const prev = sib[i - 1];
        if (!prev || prev.type === 'ref' || prev.type === 'gate' || e.depth + WF.height(e.box) + 1 > WF.MAX_DEPTH) return;
        commit(() => {
          detach(e);
          if (prev.type === 'action') prev.type = 'group';
          prev.children.push(e.box);
          S.wf.layout.collapsed = (S.wf.layout.collapsed || []).filter((c) => c !== prev.id);
          unpin(e.box.id);
        });
      }
      if (name === 'duplicate') {
        const copy = cloneWithNewIds(e.box);
        commit(() => { sib.splice(i + 1, 0, copy); });
        select(copy.id);
        return;
      }
      if (name === 'delete') {
        const n = (() => { let c = 0; WF.walk(e.box, () => c++); return c; })();
        commit(() => {
          detach(e);
          const gone = new Set(); WF.walk(e.box, (b) => gone.add(b.id));
          const p = { ...S.wf.layout.pinned }; for (const k of gone) delete p[k];
          S.wf.layout.pinned = p;
          S.wf.layout.collapsed = (S.wf.layout.collapsed || []).filter((c) => !gone.has(c));
          S.sel = (sib[i] || sib[i - 1] || e.parent).id;
        });
        toast(`Deleted "${e.box.title}"${n > 1 ? ` and ${n - 1} boxes inside it` : ''}`, { label: 'Undo', run: () => restore(S.undo, S.redo) });
        return;
      }
      if (name === 'fold-all' || name === 'unfold-all') {
        const all = []; WF.walk(topBox(), (b) => { if (b !== topBox() && b.type === 'group' && b.children.length) all.push(b.id); });
        S.wf.layout.collapsed = name === 'fold-all' ? all : [];
        const sel = idx().get(S.sel);
        if (name === 'fold-all' && sel && sel.depth > 1) S.sel = sel.path[1].id;
        renderTree(); renderCanvas(); renderProps(); scheduleSave();
        if (name === 'fold-all' || name === 'unfold-all') setTimeout(() => canvas.fit(), 0);
        return;
      }
      if (['up', 'down', 'outdent', 'indent'].includes(name)) canvas.reveal(e.box.id);
    }
    $$('.tree-tools [data-act]').forEach((b) => b.addEventListener('click', () => act(b.dataset.act)));

    function cloneWithNewIds(box) {
      const copy = JSON.parse(JSON.stringify(box));
      const map = new Map(), rmap = new Map();
      const taken = new Set(idx().keys());
      let nextRule = +WF.nextRuleId(S.wf).slice(1);
      WF.walk(copy, (b) => {
        let base = b.id.replace(/-copy(-\d+)?$/, '') + '-copy', id = base, n = 2;
        while (taken.has(id)) id = `${base}-${n++}`;
        taken.add(id); map.set(b.id, id); b.id = id;
        for (const r of b.rules) if (r.id) { const nid = 'R' + nextRule++; rmap.set(r.id, nid); r.id = nid; }
      });
      if (copy.title && !/\(copy\)$/.test(copy.title)) copy.title += ' (copy)';
      WF.walk(copy, (b) => { if (b.type === 'agent' && b.meta.role === 'main') b.meta.role = 'subagent'; }); // one main agent
      remap(copy, map, rmap);
      return copy;
    }
    // point Go to / repeat / cancels inside a copied subtree at the copied boxes and rules
    function remap(top, map, rmap) {
      WF.walk(top, (b) => {
        for (const g of b.goto) if (map.has(g.target)) g.target = map.get(g.target);
        for (const c of b.cancel) if (rmap.has(c.id)) c.id = rmap.get(c.id);
        const r = WF.parseRepeat(b.meta.repeat);
        if (r && map.has(r.box)) b.meta.repeat = `for each #${map.get(r.box)}${r.output ? '.' + r.output : ''}`;
      });
    }

    function renameId(box, next) {
      next = next.trim();
      if (next === box.id) return true;
      if (!/^[a-z0-9][a-z0-9-]*$/.test(next)) { toast('An id uses a-z, 0-9 and -, and starts with a letter or digit'); return false; }
      if (idx().has(next)) { toast(`#${next} is already used`); return false; }
      const old = box.id;
      commit(() => {
        WF.walk(S.wf.root, (b) => {
          for (const g of b.goto) if (g.target === old) g.target = next;
          const r = WF.parseRepeat(b.meta.repeat);
          if (r && r.box === old) b.meta.repeat = `for each #${next}${r.output ? '.' + r.output : ''}`;
        });
        const p = { ...S.wf.layout.pinned };
        if (p[old]) { p[next] = p[old]; delete p[old]; }
        S.wf.layout.pinned = p;
        S.wf.layout.collapsed = (S.wf.layout.collapsed || []).map((c) => (c === old ? next : c));
        box.id = next;
        S.sel = next;
      });
      return true;
    }

    // a link to one box, to paste to an agent: the app URL (opens the box) + where it is in the file
    async function copyLink(bid) {
      const b = idx().get(bid)?.box;
      if (!b) return;
      const u = new URL(location.origin + location.pathname);
      u.searchParams.set('id', S.id);
      if (!isRoot(b)) u.searchParams.set('focus', bid);
      if (S.dirty || S.saving) await save(); // the line number is the saved file's
      const lines = WF.serialize(S.wf).split('\n');
      const at = lines.findIndex((l) => /^#{1,6}\s/.test(l) && l.endsWith(`{#${bid}}`)) + 1;
      const where = isRoot(b) ? `workflow "${b.title}" in ${S.path}` : `box {#${bid}} "${b.title}" in ${S.path}${at ? `, line ${at}` : ''}`;
      const text = `${u.href} (${where})`;
      try { await navigator.clipboard.writeText(text); toast('Link copied: paste it to your agent to have this box edited'); } catch (e) { window.prompt('Copy this link', text); }
    }

    // shared blocks
    function openRef(bid) {
      const b = idx().get(bid)?.box;
      const use = (b?.meta.use || '').split('#')[0];
      if (!use) return toast('Pick the shared block first');
      if (!S.known.has(use)) return toast(`"${use}" does not exist`);
      window.open('./?id=' + encodeURIComponent(use), '_blank');
    }
    async function unlinkRef(bid) {
      const e = idx().get(bid);
      const [use, part] = (e.box.meta.use || '').split('#');
      if (!use) return toast('Pick the shared block first');
      let src;
      try { src = WF.parse((await api('get?id=' + encodeURIComponent(use))).content); } catch (er) { return toast(er.message); }
      const from = part ? WF.index(src).get(part)?.box : src.root;
      if (!from) return toast(`"${use}" has no box #${part}`);
      commit(() => {
        const box = e.box;
        const block = JSON.parse(JSON.stringify(from));
        // ids that clash with this workflow get the ref's id as a prefix; rule ids that clash are renumbered
        const taken = new Set(idx().keys()), ruleTaken = new Set(WF.ruleIds(S.wf));
        const map = new Map(), rmap = new Map();
        let nextRule = +WF.nextRuleId(S.wf).slice(1);
        WF.walk(block, (b) => {
          if (b === block) return;
          let id = b.id;
          if (taken.has(id)) { id = `${box.id}-${b.id}`; let n = 2; while (taken.has(id)) id = `${box.id}-${b.id}-${n++}`; }
          taken.add(id); map.set(b.id, id); b.id = id;
        });
        WF.walk(block, (b) => { for (const r of b.rules) if (r.id && ruleTaken.has(r.id)) { const nid = 'R' + nextRule++; rmap.set(r.id, nid); r.id = nid; } });
        remap(block, map, rmap);
        const own = { ...box.meta }; delete own.use;
        box.type = block.children.length || from === src.root ? 'group' : (block.type === 'ref' ? 'action' : block.type);
        box.meta = { ...block.meta, ...own };
        if (from === src.root && WF.frontValue(src, 'strictness') && !own.strictness) box.meta.strictness = WF.frontValue(src, 'strictness');
        for (const k of ['rules', 'cancel', 'done', 'inputs', 'outputs', 'notes', 'refs', 'goto']) box[k] = [...block[k], ...box[k]];
        box.text = [block.text, box.text].filter((t) => t && t.trim()).join('\n\n');
        box.children = block.children;
        if (box.type === 'group' && !box.children.length) box.type = 'action';
      });
      toast(`"${use}" is now a local copy`);
    }

    // ---------------------------------------------------------------- properties
    const opt = (v, label, selV) => `<option value="${esc(v)}"${String(v) === String(selV) ? ' selected' : ''}>${esc(label)}</option>`;
    const seg = (f, options, value) => `<div class="seg" data-seg="${f}">${options.map(([v, l]) => `<button type="button" data-v="${esc(v)}" class="${v === value ? 'on' : ''}">${esc(l)}</button>`).join('')}</div>`;
    const fromNote = (eff, k) => {
      if (!eff.from[k]) return 'default';
      const b = idx().get(eff.from[k]).box;
      return isRoot(b) ? 'the workflow' : `“${b.title}”`;
    };
    const xBtn = (list, i) => `<button type="button" class="x" data-del="${list}" data-i="${i}" title="Remove">${ICON.x}</button>`;

    function listSection(box, key, title, help, add) {
      const items = box[key];
      let rows = '';
      items.forEach((it, i) => {
        if (key === 'tools') rows += `<div class="item"><select class="in k wide" data-list="tools" data-i="${i}" data-c="kind">${['skill', 'mcp', 'command', 'tool', 'other'].map((k) => opt(k, k, it.kind)).join('')}</select><input class="in mono" data-list="tools" data-i="${i}" data-c="value" value="${esc(it.value)}" placeholder="name or command">${xBtn(key, i)}</div>`;
        else if (key === 'sources') rows += `<div class="item"><select class="in k wide" data-list="sources" data-i="${i}" data-c="kind">${['file', 'folder', 'doc', 'url', 'skill', 'other'].map((k) => opt(k, k, it.kind)).join('')}</select><input class="in mono" data-list="sources" data-i="${i}" data-c="value" value="${esc(it.value)}" placeholder="path, name or URL">${xBtn(key, i)}</div>`;
        else if (key === 'options') rows += `<div class="item opt"><label class="star" title="Recommended"><input type="checkbox" data-list="options" data-i="${i}" data-c="recommended"${it.recommended ? ' checked' : ''}><span>★</span></label><input class="in k wide" data-list="options" data-i="${i}" data-c="label" value="${esc(it.label)}" placeholder="Label"><textarea class="in" rows="1" data-list="options" data-i="${i}" data-c="desc" placeholder="What it means">${esc(it.desc)}</textarea>${xBtn(key, i)}</div>`;
        else if (key === 'rules') rows += `<div class="item"><input class="in mono k" data-list="rules" data-i="${i}" data-c="id" value="${esc(it.id)}" placeholder="R1"><textarea class="in" rows="1" data-list="rules" data-i="${i}" data-c="text" placeholder="The rule">${esc(it.text)}</textarea>${xBtn(key, i)}</div>`;
        else if (key === 'inputs' || key === 'outputs') rows += `<div class="item"><input class="in mono k wide" data-list="${key}" data-i="${i}" data-c="name" value="${esc(it.name)}" placeholder="name"><textarea class="in" rows="1" data-list="${key}" data-i="${i}" data-c="text" placeholder="What it is">${esc(it.text)}</textarea>${xBtn(key, i)}</div>`;
        else if (key === 'refs') rows += `<div class="item"><select class="in k wide" data-list="refs" data-i="${i}" data-c="kind">${['skill', 'file', 'url', 'workflow', 'other'].map((k) => opt(k, k, it.kind)).join('')}</select><input class="in mono" data-list="refs" data-i="${i}" data-c="value" value="${esc(it.value)}" placeholder="name or path">${xBtn(key, i)}</div>`;
        else if (key === 'goto') {
          const all = []; WF.walk(S.wf.root, (b) => { if (!isRoot(b) && b !== box) all.push(b); });
          rows += `<div class="item"><select class="in k wide" data-list="goto" data-i="${i}" data-c="target">${opt('', '— box —', it.target)}${all.map((b) => opt(b.id, b.title, it.target)).join('')}${it.target && !all.some((b) => b.id === it.target) ? opt(it.target, '#' + it.target + ' (missing)', it.target) : ''}</select><input class="in" data-list="goto" data-i="${i}" data-c="when" value="${esc(it.when)}" placeholder="when …">${xBtn(key, i)}</div>`;
        } else rows += `<div class="item"><textarea class="in" rows="1" data-list="${key}" data-i="${i}" placeholder="…">${esc(it)}</textarea>${xBtn(key, i)}</div>`;
      });
      // every question with options also offers this one: shown locked, never written in the file
      if (key === 'options' && items.length && box.type === 'question') rows += `<div class="item opt builtin" title="Always offered, built in: can not be changed or removed"><span class="star lock">🔒</span><textarea class="in k wide" rows="1" readonly tabindex="-1">${esc(WF.EXPLAIN_OPTION.label)}</textarea><textarea class="in" rows="1" readonly tabindex="-1">${esc(WF.EXPLAIN_OPTION.desc)}</textarea><span class="x-pad"></span></div>`;
      return `<div class="sec"><h3>${esc(title)} <span class="count">${items.length || ''}</span><button type="button" data-addi="${key}">+ ${esc(add)}</button></h3>
        ${help ? `<p class="help">${help}</p>` : ''}<div class="items">${rows || '<span class="none">None</span>'}</div>${key === 'rules' ? inheritedRules(box) : ''}</div>`;
    }

    function inheritedRules(box) {
      const eff = WF.effective(S.wf, box.id);
      const inh = eff.rules.filter((r) => r.from !== box.id);
      if (!inh.length) return '';
      return `<div class="inherited"><div class="label">Inherited from outer boxes (${inh.length})</div>${inh.map((r) => {
        const own = box.cancel.find((c) => c.id === r.id);
        const by = r.cancelled && r.cancelled.by !== box.id ? idx().get(r.cancelled.by)?.box : null;
        const src = idx().get(r.from)?.box;
        return `<div class="irule${r.cancelled ? ' off' : ''}"><span class="rid">${esc(r.id || '?')}</span><span class="txt">${esc(r.text)}</span>
          <span class="from">from ${esc(src && isRoot(src) ? 'the workflow' : src ? src.title : '?')}${by ? ` · cancelled in “${esc(by.title)}”` : ''}</span>
          ${by || !r.id ? '' : `<label class="cancel"><input type="checkbox" data-cancel="${esc(r.id)}"${own ? ' checked' : ''}> Cancel here${own ? `<input class="in" type="text" data-cancel-reason="${esc(r.id)}" value="${esc(own.reason)}" placeholder="why">` : ''}</label>`}</div>`;
      }).join('')}</div>`;
    }

    function propSections(e, page) {
      const b = e.box, root = isRoot(b);
      const eff = WF.effective(S.wf, b.id);
      const sec = {};

      // box
      let h = '<div class="sec"><h3>Box</h3>';
      if (!page) h += `<div class="f"><label>Title</label><input class="in" data-f="title" value="${esc(b.title)}" spellcheck="false"></div>`;
      if (root) {
        h += `<div class="f"><label>Description</label><input class="in" data-f="description" value="${esc(WF.frontValue(S.wf, 'description'))}"></div>`;
        h += `<div class="f"><label>File</label><span class="mono none">${esc(S.id)}.md</span></div>`;
      } else {
        h += `<div class="f"><label>Id</label><input class="in mono" data-f="id" value="${esc(b.id)}" spellcheck="false"><span class="hint">Go to, repeat and runs point at this id</span></div>`;
        h += `<div class="f"><label>Type</label>${seg('type', [['action', 'Action'], ['read', 'Read'], ['output', 'Output'], ['group', 'Group'], ['gate', 'Gate'], ['question', 'Question'], ['decision', 'Decision'], ['ref', 'Ref']], b.type)}</div>`;
        if (e.parent && WF.isChoice(e.parent.type)) {
          const labels = e.parent.options.map((o) => o.label);
          h += `<div class="f"><label>Branch of</label><select class="in" data-f="option">${opt('', '— pick an option —', b.meta.option || '')}${labels.map((l) => opt(l, l, b.meta.option || '')).join('')}${b.meta.option && !labels.includes(b.meta.option) ? opt(b.meta.option, b.meta.option + ' (not an option)', b.meta.option) : ''}</select><span class="hint">Runs when “${esc(e.parent.title)}” ${e.parent.type === 'decision' ? 'ends in this outcome' : 'gets this answer'}, then the run goes on after the ${e.parent.type}</span></div>`;
        }
      }
      const pinned = S.wf.layout.pinned && S.wf.layout.pinned[b.id];
      if (pinned) h += `<div class="f"><label>Position</label><span><button type="button" class="btn small" data-btn="unpin">Back to automatic layout</button></span></div>`;
      sec.box = h + '</div>';

      // who runs it
      const ag = b.meta.agent || '';
      const agKind = !ag ? '' : ag === 'main' ? 'main' : 'subagent';
      const team = WF.agents(S.wf);
      h = '<div class="sec"><h3>Who runs it</h3>';
      if (team.length) {
        const inh = WF.agentOf(S.wf, eff.agent);
        h += `<div class="f"><label>Agent</label><select class="in" data-f="agent-pick">${opt('', `Inherit (${inh ? inh.title : eff.agent})`, ag)}${team.map((a) => opt(a.id, `${a.title}${a.meta.role === 'main' ? ' (main)' : ''}`, WF.agentOf(S.wf, ag)?.id || ag)).join('')}${ag && !WF.agentOf(S.wf, ag) ? opt(ag, ag + ' (not on the team)', ag) : ''}</select>${ag ? '' : `<span class="hint">from ${esc(fromNote(eff, 'agent'))}</span>`}</div>`;
      } else h += `<div class="f"><label>Agent</label><div class="two"><select class="in" data-f="agent-kind">${opt('', `Inherit (${eff.agent})`, agKind)}${opt('main', 'Main agent', agKind)}${opt('subagent', 'Subagent', agKind)}</select>${agKind === 'subagent' ? `<input class="in mono" data-f="agent-type" list="dl-subagents" value="${esc(ag.replace(/^subagent\s*/, ''))}" placeholder="type, e.g. reviewer">` : ''}</div>${agKind ? '' : `<span class="hint">from ${esc(fromNote(eff, 'agent'))}</span>`}</div>`;
      h += `<div class="f"><label>Model</label><input class="in mono" data-f="model" list="dl-models" value="${esc(b.meta.model || '')}" placeholder="${esc(eff.model ? `inherit (${eff.model})` : 'inherit')}" spellcheck="false"><span class="hint">${eff.from.model && idx().get(eff.from.model)?.box.type === 'agent' && !b.meta.model ? `The agent's own model; set one here to override it` : 'Any model name your agent understands'}</span></div>`;
      h += `<div class="f"><label>Effort</label><select class="in" data-f="effort">${opt('', `Inherit${eff.effort ? ` (${eff.effort})` : ''}`, b.meta.effort || '')}${['low', 'medium', 'high', 'max'].map((m) => opt(m, m, b.meta.effort || '')).join('')}</select></div>`;
      if (root) h += `<div class="f"><label>Strictness</label>${seg('wf-strictness', [['strict', 'Strict'], ['guide', 'Guide']], WF.frontValue(S.wf, 'strictness') || 'guide')}<span class="hint">Default for every box; a run can change it when it starts</span></div>`;
      else h += `<div class="f"><label>Strictness</label>${seg('strictness', [['', 'Inherit'], ['strict', 'Strict'], ['guide', 'Guide']], b.meta.strictness || '')}<span class="hint">${b.meta.strictness ? (b.meta.strictness === 'strict' ? 'The MCP will not let the agent skip it' : 'Tracked only, never blocks') : `${eff.strictness}, from ${esc(fromNote(eff, 'strictness'))}`}</span></div>`;
      sec.who = h + '</div>';

      // type specific
      sec.kind = '';
      if (b.type === 'gate') {
        const cs = WF.checks(b);
        sec.kind = `<div class="sec"><h3>Gate check</h3><p class="help">What has to pass before the run goes on. Pick any, or none.</p><div class="checks">
          ${[['auto', 'Automatic (tests, commands)'], ['subagent', 'Reviewer subagent'], ['human', 'You approve']].map(([v, l]) => `<label><input type="checkbox" data-check="${v}"${cs.includes(v) ? ' checked' : ''}> ${l}</label>`).join('')}</div></div>`;
      }
      if (b.type === 'group' && !root) {
        const rep = WF.parseRepeat(b.meta.repeat) || { box: '', output: '' };
        const withOut = []; WF.walk(S.wf.root, (x) => { if (x.outputs.length && x !== b) withOut.push(x); });
        const src = idx().get(rep.box)?.box;
        sec.kind = `<div class="sec"><h3>Group</h3>
          <div class="f"><label>Runs boxes</label>${seg('mode', [['sequence', 'In order'], ['parallel', 'In parallel']], b.meta.mode || 'sequence')}</div>
          <div class="f"><label>Repeat</label><select class="in" data-f="repeat-box">${opt('', 'Once', rep.box)}${withOut.map((x) => opt(x.id, `For each output of “${x.title}”`, rep.box)).join('')}${rep.box && !withOut.some((x) => x.id === rep.box) ? opt(rep.box, '#' + rep.box + ' (no outputs)', rep.box) : ''}</select></div>
          ${rep.box ? `<div class="f"><label>Output</label><select class="in" data-f="repeat-out">${opt('', '—', rep.output)}${(src ? src.outputs : []).map((o) => opt(o.name, o.name, rep.output)).join('')}</select><span class="hint">One pass of this group per item of #${esc(rep.box)}${rep.output ? '.' + esc(rep.output) : ''}</span></div>` : ''}
          ${page ? `<div class="f"><label>Inside</label><span><button type="button" class="btn small" data-btn="show-boxes">${b.children.length} boxes: show them →</button></span></div>` : ''}
        </div>`;
      }
      if (b.type === 'read') {
        sec.kind = `<div class="sec"><h3>Read</h3><p class="help">Read only: the agent reads these sources and changes nothing. What it finds is this box's output <code>#${esc(b.id)}.notes</code>, so later boxes use it instead of reading again.</p></div>`
          + listSection(b, 'sources', 'Sources', 'Files, folders, docs, URLs or skills to read.', 'Source');
      }
      if (b.type === 'output') {
        sec.kind = `<div class="sec"><h3>Output</h3><p class="help">The agent tells you something here and goes on: it does not stop, ask or change files. The instructions say what to explain (e.g. what the next step contains), the main agent writes it.</p></div>`;
      }
      if (b.type === 'question') {
        const flag = (k, label, hint) => `<label title="${esc(hint)}"><input type="checkbox" data-flag="${k}"${b.meta[k] === 'yes' ? ' checked' : ''}> ${label}</label>`;
        sec.kind = `<div class="sec"><h3>Question</h3><p class="help">The run stops and asks you this. The title is the question; the details below add context. The answer is this box's output <code>#${esc(b.id)}.answer</code>.</p>
          <div class="checks">${flag('skippable', 'Can skip', 'You may skip it; the run goes on without an answer')}${flag('multiple', 'Pick more than one', 'Several options can be picked')}${flag('other', 'Allow another answer', 'You can type an answer that is not in the list')}</div></div>`
          + listSection(b, 'options', 'Options', 'Tick ★ on the recommended one. No options: a free text answer.', 'Option')
          + (b.options.length ? `<div class="sec"><h3>Branches</h3><p class="help">What runs after each answer, drawn below the diamond. All branches join again and the run goes on to the box after the question. An option with no branch goes straight on.</p><div class="branches">${b.options.map((o, i) => {
            const br = b.children.find((c) => (c.meta.option || '').toLowerCase() === o.label.toLowerCase());
            return `<div class="branch"><span class="opt-l">${esc(o.label || '(no label)')}</span><span class="arr">→</span>${br ? `<button type="button" class="btn small" data-goto-box="${esc(br.id)}">${esc(br.title)}</button>` : `<span class="none">goes straight on</span><button type="button" class="btn small" data-btn="add-branch" data-opt="${i}"${o.label ? '' : ' disabled'}>+ Branch</button>`}</div>`;
          }).join('')}</div></div>` : '');
      }
      if (b.type === 'decision') {
        sec.kind = `<div class="sec"><h3>Decision</h3><p class="help">The agent decides this on its own, without stopping to ask you: the title is what it decides, the instructions say how to tell the outcomes apart. The outcome is this box's output <code>#${esc(b.id)}.outcome</code>.</p></div>`
          + listSection(b, 'options', 'Outcomes', 'The possible results, at least two. Tick ★ on the usual one.', 'Outcome')
          + (b.options.length ? `<div class="sec"><h3>Branches</h3><p class="help">What runs after each outcome, drawn below the diamond. All branches join again and the run goes on to the box after the decision. An outcome with no branch goes straight on.</p><div class="branches">${b.options.map((o, i) => {
            const br = b.children.find((c) => (c.meta.option || '').toLowerCase() === o.label.toLowerCase());
            return `<div class="branch"><span class="opt-l">${esc(o.label || '(no label)')}</span><span class="arr">→</span>${br ? `<button type="button" class="btn small" data-goto-box="${esc(br.id)}">${esc(br.title)}</button>` : `<span class="none">goes straight on</span><button type="button" class="btn small" data-btn="add-branch" data-opt="${i}"${o.label ? '' : ' disabled'}>+ Branch</button>`}</div>`;
          }).join('')}</div></div>` : '');
      }
      if (b.type === 'ref') {
        const [use, part] = (b.meta.use || '').split('#');
        sec.kind = `<div class="sec"><h3>Shared block</h3><p class="help">Another workflow used here by reference: change it once, it changes everywhere. Unlink to get a local copy you can change.</p>
          <div class="f"><label>Workflow</label><select class="in" data-f="use">${opt('', '— pick one —', use)}${[...S.known.values()].filter((w) => w.id !== S.id).map((w) => opt(w.id, w.title, use)).join('')}${use && !S.known.has(use) ? opt(use, use + ' (missing)', use) : ''}</select></div>
          <div class="f"><label>Only box</label><input class="in mono" data-f="use-box" value="${esc(part || '')}" placeholder="(the whole workflow)"></div>
          <div class="f"><label></label><div class="two"><button type="button" class="btn small" data-btn="open-ref">Open block ↗</button><button type="button" class="btn small" data-btn="unlink" title="Replace this ref with a local copy of the block">Unlink</button></div></div></div>`;
      }

      // instructions (on the page: write / preview)
      sec.text = page
        ? `<div class="sec text-sec"><h3>${b.type === 'question' ? 'Question details' : b.type === 'decision' ? 'How to decide' : b.type === 'output' ? 'What to tell you' : 'Instructions'} ${seg('md-tab', [['write', 'Write'], ['preview', 'Preview']], S.mdTab)}</h3>
            <textarea class="in big" data-f="text" placeholder="What the agent does here (Markdown)"${S.mdTab === 'preview' ? ' hidden' : ''}>${esc(b.text)}</textarea>
            <div class="md-preview"${S.mdTab === 'preview' ? '' : ' hidden'}></div></div>`
        : `<div class="sec"><h3>Instructions</h3><textarea class="in" data-f="text" rows="7" placeholder="What the agent does here (Markdown)">${esc(b.text)}</textarea></div>`;
      sec.rules = listSection(b, 'rules', 'Strict rules', 'Apply to this box and every box inside it. An inner box can cancel one.', 'Rule');
      sec.notes = listSection(b, 'notes', 'Extra notes', 'Soft guidance and context; not enforced, not inherited.', 'Note');
      sec.done = listSection(b, 'done', 'Done when', 'The Definition of Done for this box.', 'Criterion');
      sec.inputs = listSection(b, 'inputs', 'Inputs', 'What this box needs, by name.', 'Input');
      sec.outputs = listSection(b, 'outputs', 'Outputs', 'What it hands on. Others read it as <code>#' + esc(b.id) + '.name</code>.', 'Output');
      sec.refs = listSection(b, 'refs', 'References', 'Skills and files the agent reads or uses here.', 'Reference');
      sec.goto = root ? '' : listSection(b, 'goto', 'Go to', 'Conditional arrows: where the run jumps, and when.', 'Arrow');
      sec.extra = b.extra.length || b.metaExtra.length
        ? `<div class="sec"><h3>Kept as is</h3><div class="unknown">Unknown parts of the file, written back unchanged:<pre>${esc([...b.metaExtra.map(([k, v]) => `> ${k}: ${v}`), ...b.extra.map((f) => `**${f.name}**\n${f.items.map((i) => '- ' + i).join('\n')}`)].join('\n'))}</pre></div></div>` : '';
      sec.parse = root && S.parseProblems.length ? `<div class="sec"><h3>When the file was opened</h3>${S.parseProblems.map((p) => problemHtml(p, false)).join('')}</div>` : '';
      return sec;
    }

    // suggestions for the typed fields: what this workflow already uses
    function fillSuggestions() {
      const models = new Set(), subs = new Set();
      WF.walk(S.wf.root, (x) => {
        if (x.meta.model) models.add(x.meta.model);
        if (/^subagent\s+\S/.test(x.meta.agent || '')) subs.add(x.meta.agent.replace(/^subagent\s*/, ''));
      });
      $('#dl-models').innerHTML = [...models].sort().map((m) => `<option value="${esc(m)}">`).join('');
      $('#dl-subagents').innerHTML = [...subs].sort().map((m) => `<option value="${esc(m)}">`).join('');
    }

    // the settings of an agent, of the team, and the team card on the workflow's page
    function agentSections(e, page, sec) {
      const b = e.box;
      const used = (a) => { const out = []; WF.walk(S.wf.root, (x) => { if (WF.FLOW_TYPES.includes(x.type) && !isRoot(x) && WF.effective(S.wf, x.id).agentBox === a) out.push(x); }); return out; };
      const card = (a) => { const n = used(a).length; return `<button type="button" class="agent-card${a.meta.role === 'main' ? ' main' : ''}" data-goto-box="${esc(a.id)}"><strong>${esc(a.title)}</strong><span>${a.meta.role === 'main' ? 'main agent' : 'subagent'}${a.meta.model ? ' · ' + esc(a.meta.model) : ''}${a.meta.effort ? ' · ' + esc(a.meta.effort) : ''}</span><span>${esc(WF.can(a).join(', ') || 'no permissions set')} · ${n} box${n === 1 ? '' : 'es'}</span></button>`; };
      ['who', 'kind', 'done', 'inputs', 'outputs', 'refs', 'goto', 'tools', 'delegation', 'handoff', 'team'].forEach((k) => { sec[k] = ''; });
      if (b.type === 'team') {
        const list = WF.agents(S.wf);
        sec.team = `<div class="sec"><h3>Agents <span class="count">${list.length}</span><button type="button" data-btn="add-agent">+ Subagent</button></h3><p class="help">One main agent runs the workflow, talks to the user and hands boxes to the subagents. Boxes pick their agent from this list.</p><div class="agent-cards">${list.map(card).join('')}</div></div>`;
        sec.box = `<div class="sec"><h3>Box</h3><div class="f"><label>Id</label><span class="mono none">#${esc(b.id)}</span></div></div>`;
        sec.text = sec.text.replace(/>Instructions(?=[ <])/, '>About the team');
        return sec;
      }
      const main = b.meta.role === 'main';
      const perms = WF.can(b);
      let h = `<div class="sec"><h3>Agent</h3>`;
      h += `<div class="f"><label>Role</label>${seg('role', [['main', 'Main'], ['subagent', 'Subagent']], main ? 'main' : 'subagent')}<span class="hint">${main ? 'Runs the workflow, talks to the user, manages the subagents' : 'Gets boxes from the main agent and reports back to it'}</span></div>`;
      h += `<div class="f"><label>Model</label><input class="in mono" data-f="model" list="dl-models" value="${esc(b.meta.model || '')}" placeholder="the agent's default" spellcheck="false"><span class="hint">Default for every box it runs; a box can override it</span></div>`;
      h += `<div class="f"><label>Effort</label><select class="in" data-f="effort">${opt('', '—', b.meta.effort || '')}${['low', 'medium', 'high', 'max'].map((m) => opt(m, m, b.meta.effort || '')).join('')}</select></div>`;
      h += `<div class="f"><label>May</label><div class="checks">${[['read', 'Read'], ['write', 'Write files'], ['run', 'Run commands']].map(([v, l]) => `<label><input type="checkbox" data-can="${v}"${perms.includes(v) ? ' checked' : ''}> ${l}</label>`).join('')}</div></div>`;
      if (main) {
        h += `<div class="f"><label>Max parallel</label><input class="in" type="number" min="1" data-f="parallel" value="${esc(b.meta.parallel || '')}" placeholder="no limit"><span class="hint">Subagents running at the same time</span></div>`;
        h += `<div class="f"><label>Check the work</label><label class="inline"><input type="checkbox" data-flag="verify"${b.meta.verify === 'yes' ? ' checked' : ''}> Check each subagent's result against the box's <em>Done when</em> before going on</label></div>`;
      }
      sec.who = h + '</div>';
      const runs = used(b);
      sec.kind = `<div class="sec"><h3>Boxes it runs <span class="count">${runs.length}</span></h3>${runs.length ? `<div class="runs">${runs.map((x) => `<button type="button" class="run" data-goto-box="${esc(x.id)}"><span class="ico ${x.type}">${TYPE_ICON[x.type]}</span>${esc(x.title)}</button>`).join('')}</div>` : '<span class="none">None yet: pick it in a box\'s “Who runs it”.</span>'}</div>`;
      sec.text = sec.text.replace(/>Instructions(?=[ <])/, '>Instructions (its prompt)').replace('What the agent does here (Markdown)', 'Who this agent is, how it works, what it returns (Markdown)');
      sec.tools = listSection(b, 'tools', 'Tools', 'Skills, MCP tools or commands it may use.', 'Tool');
      if (main) sec.delegation = listSection(b, 'delegation', 'Delegation', 'How the main agent hands out work, e.g. “give every read box to #explorer”.', 'Rule');
      sec.handoff = listSection(b, 'handoff', 'Hand-off', main ? 'What every subagent sends back, so the main agent can check it.' : 'What this agent sends back to the main agent (adds to the main agent\'s list).', 'Item');
      return sec;
    }
    function teamSection() {
      const team = WF.teamOf(S.wf);
      if (!team) {
        const legacy = new Set(); WF.walk(S.wf.root, (x) => { if (/^subagent\s+\S/.test(x.meta.agent || '')) legacy.add(x.meta.agent.replace(/^subagent\s*/, '')); });
        return `<div class="sec"><h3>Team</h3><p class="help">No team yet: boxes name their agent as free text. A team gives the workflow one main agent that manages its subagents, and every box picks from it.</p><button type="button" class="btn small" data-btn="create-team">Create the team${legacy.size ? ` (main + ${legacy.size} subagent${legacy.size > 1 ? 's' : ''} found in the boxes)` : ''}</button></div>`;
      }
      const list = WF.agents(S.wf);
      return `<div class="sec"><h3>Team <span class="count">${list.length}</span><button type="button" data-btn="open-team">Manage →</button></h3><div class="agent-cards">${list.map((a) => `<button type="button" class="agent-card${a.meta.role === 'main' ? ' main' : ''}" data-goto-box="${esc(a.id)}"><strong>${esc(a.title)}</strong><span>${a.meta.role === 'main' ? 'main agent' : 'subagent'}${a.meta.model ? ' · ' + esc(a.meta.model) : ''}</span></button>`).join('')}</div></div>`;
    }
    // a team with one main agent; agents named in the boxes ("subagent explorer") join it and the boxes point at them
    function createTeam() {
      commit(() => {
        const team = WF.newBox('Team', 'team');
        team.id = WF.uniqueId(S.wf, 'team');
        S.wf.root.children.unshift(team);
        const main = WF.newBox('Main agent', 'agent');
        main.id = idx().has('main') ? WF.uniqueId(S.wf, 'main-agent') : 'main';
        main.meta = { role: 'main', can: 'read, write, run', verify: 'yes' };
        main.text = 'Runs the workflow box by box, talks to the user, and hands boxes to the subagents. Asks the user on behalf of a subagent when one needs an answer.';
        main.handoff = ['A short summary of what was done', 'The files changed', 'Anything left open or uncertain'];
        team.children.push(main);
        const legacy = new Map(); // type -> boxes
        WF.walk(S.wf.root, (x) => { const m = (x.meta.agent || '').match(/^subagent\s+(\S.*)$/); if (m) { if (!legacy.has(m[1])) legacy.set(m[1], []); legacy.get(m[1]).push(x); } });
        for (const [type, boxes] of legacy) {
          const a = WF.newBox(type[0].toUpperCase() + type.slice(1), 'agent');
          a.id = WF.uniqueId(S.wf, type);
          a.meta = { role: 'subagent', can: boxes.every((x) => x.type === 'read') ? 'read' : 'read, write, run' };
          team.children.push(a);
          for (const x of boxes) x.meta.agent = a.id;
        }
        WF.walk(S.wf.root, (x) => { if (x.meta.agent === 'main' && main.id !== 'main') x.meta.agent = main.id; });
        S.sel = team.id;
      });
      openSettings(WF.teamOf(S.wf).id);
      toast('Team created: the boxes that named a subagent now point at it');
    }

    function renderProps() {
      fillSuggestions();
      const e = cur();
      const b = e.box, root = isRoot(b);
      const kind = root ? 'workflow' : b.type;
      const page = settingsMode();
      const host = page ? $('#detail') : $('#props');
      let sec = propSections(e, page);
      if (b.type === 'agent' || b.type === 'team') sec = agentSections(e, page, sec);
      else { ['tools', 'delegation', 'handoff', 'team'].forEach((k) => { sec[k] = ''; }); if (root) sec.team = teamSection(); }
      let h;
      if (!page) {
        const path = e.path.slice(1).map((a) => a.title).join(' › ');
        h = `<div class="p-head"><span class="kind ${kind}">${kind}</span><span class="path">${esc(path || (root ? S.id + '.md' : 'top level'))}</span>`
          + `<span class="spacer"></span><button type="button" class="btn small link-btn" data-btn="copy-link" title="Copy a link to this box: paste it to your agent to have it edited">🔗 Link</button>`
          + `<button type="button" class="btn small focus-btn" data-btn="open-page" title="Open these settings in the middle, with more room (Enter)">⤢ Focus</button>`
          + `<button type="button" class="pane-close" data-btn="close-right" title="Hide the properties (])"><svg viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M14.5 4.5v15M8 9.5l2.5 2.5L8 14.5"/></svg></button></div>`;
        h += '<div id="box-problems"></div>';
        h += [sec.box, sec.team, sec.who, sec.kind, sec.text, sec.tools, sec.delegation, sec.handoff, sec.rules, sec.notes, sec.done, sec.inputs, sec.outputs, sec.refs, sec.goto, sec.extra, sec.parse].join('');
        $('#detail').innerHTML = '';
      } else {
        // the settings page: previous / next box, big title, then two columns
        const sib = e.parent ? e.parent.children : [b], i = sib.indexOf(b);
        const nav = (x, dir) => x ? `<button type="button" class="btn small" data-goto-box="${esc(x.id)}" title="${dir === 'prev' ? 'Previous box (Alt + PageUp)' : 'Next box (Alt + PageDown)'}">${dir === 'prev' ? '← ' : ''}<span>${esc(clipText(x.title, 28))}</span>${dir === 'next' ? ' →' : ''}</button>` : '';
        const eff = WF.effective(S.wf, b.id);
        const agentName = eff.agentBox ? (eff.agentBox.meta.role === 'main' ? 'main agent' : '⧉ ' + eff.agentBox.title) : eff.agent !== 'main' ? `⧉ ${eff.agent.replace(/^subagent\s*/, 'subagent ')}` : 'main agent';
        const facts = b.type === 'team' ? [`${WF.agents(S.wf).length} agents`] : b.type === 'agent' ? [b.meta.role === 'main' ? 'main agent' : 'subagent', b.meta.model, b.meta.effort && `effort ${b.meta.effort}`, WF.can(b).length ? 'may ' + WF.can(b).join(', ') : '', b.meta.parallel && `max ${b.meta.parallel} at once`, b.meta.verify === 'yes' && 'checks the work'].filter(Boolean) : [
          agentName,
          eff.model, eff.effort && `effort ${eff.effort}`, eff.strictness,
          b.type === 'gate' && (WF.checks(b).join(' + ') || 'no check'),
          b.type === 'read' && `${b.sources.length} source${b.sources.length === 1 ? '' : 's'}`,
          b.type === 'read' && 'read only',
          b.type === 'output' && 'tells you, no stop',
          b.type === 'question' && (b.options.length ? `${b.options.length} options` : 'free answer'),
          b.type === 'question' && 'user answer',
          b.type === 'question' && b.meta.multiple === 'yes' && 'pick many',
          b.type === 'question' && b.meta.skippable === 'yes' && 'can skip',
          b.type === 'decision' && `${b.options.length} outcomes`,
          b.type === 'decision' && 'agent answer',
          b.type === 'group' && `${b.children.length} boxes${b.meta.mode === 'parallel' ? ', in parallel' : ''}${b.meta.repeat ? ', repeats' : ''}`,
        ].filter(Boolean);
        h = `<div class="page">
          <div class="page-head">
            <div class="page-nav">${nav(sib[i - 1], 'prev')}<span class="spacer"></span>${nav(sib[i + 1], 'next')}</div>
            <div class="page-kind"><span class="kind ${kind}">${kind}</span><span class="pos">${e.parent ? `${i + 1} of ${sib.length} in “${esc(e.parent.title)}”` : `the whole workflow · ${esc(S.id)}.md`}</span><span class="spacer"></span><button type="button" class="btn small" data-btn="copy-link" title="Copy a link to this box: paste it to your agent to have it edited">🔗 Copy link</button></div>
            <input class="page-title" data-f="title" value="${esc(b.title)}" spellcheck="false" placeholder="Title">
            <div class="facts">${facts.map((f) => `<span>${esc(f)}</span>`).join('')}</div>
          </div>
          <div id="box-problems"></div>
          <div class="page-grid">
            <div class="col">${sec.team}${sec.text}${['question', 'decision', 'read', 'output'].includes(b.type) ? sec.kind : ''}${sec.tools}${sec.delegation}${sec.handoff}${sec.done}${sec.inputs}${sec.outputs}${sec.goto}</div>
            <div class="col">${sec.who}${['question', 'decision', 'read', 'output'].includes(b.type) ? '' : sec.kind}${sec.rules}${sec.notes}${sec.refs}${sec.box}${sec.extra}</div>
          </div>
        </div>`;
        $('#props').innerHTML = '';
      }
      const scroll = S.propsFor === b.id + page ? host.scrollTop : 0;
      S.propsFor = b.id + page;
      host.innerHTML = h;
      host.scrollTop = scroll;
      renderBoxProblems();
      $$('textarea[rows="1"]', host).forEach(autosize);
      if (page && S.mdTab === 'preview') renderPreview();
      updateTools();
    }
    const clipText = (t, n) => (t.length > n ? t.slice(0, n - 1) + '…' : t);

    // Markdown preview of the instructions (marked + DOMPurify, loaded the first time)
    let mdLib = null;
    function loadScript(src) { return new Promise((ok, fail) => { const sc = document.createElement('script'); sc.src = src; sc.onload = ok; sc.onerror = () => fail(new Error('Could not load ' + src)); document.head.appendChild(sc); }); }
    async function renderPreview() {
      const el = $('#detail .md-preview');
      if (!el) return;
      const text = cur().box.text || '';
      if (!text.trim()) { el.innerHTML = '<p class="none">No instructions yet.</p>'; return; }
      try {
        mdLib = mdLib || Promise.all([
          loadScript('https://cdnjs.cloudflare.com/ajax/libs/marked/12.0.2/marked.min.js'),
          loadScript('https://cdnjs.cloudflare.com/ajax/libs/dompurify/3.1.6/purify.min.js'),
        ]);
        await mdLib;
        el.innerHTML = DOMPurify.sanitize(marked.parse(text));
      } catch (er) { mdLib = null; el.innerHTML = `<pre>${esc(text)}</pre>`; }
    }

    function renderBoxProblems() {
      const el = $('#box-problems');
      if (!el) return;
      const ps = S.byId.get(cur().box.id) || [];
      el.innerHTML = ps.length ? `<div class="sec">${ps.map((p) => problemHtml(p, false)).join('')}</div>` : '';
    }
    function autosize(t) { t.style.height = 'auto'; t.style.height = Math.min(220, t.scrollHeight + 2) + 'px'; }

    // the sidebar and the settings page share one set of form handlers
    const props = { addEventListener: (type, fn) => { $('#props').addEventListener(type, fn); $('#detail').addEventListener(type, fn); } };
    props.addEventListener('input', (ev) => {
      const t = ev.target, e = cur(), b = e.box;
      if (t.matches('textarea[rows="1"]')) autosize(t);
      const f = t.dataset.f;
      if (f === 'title') return commit(() => { b.title = t.value; if (isRoot(b)) WF.setFront(S.wf, 'title', t.value); }, { key: 'title:' + b.id, props: false });
      if (f === 'description') return commit(() => WF.setFront(S.wf, 'description', t.value.replace(/\n/g, ' ')), { key: 'desc', props: false });
      if (f === 'text') return commit(() => { b.text = t.value; }, { key: 'text:' + b.id, props: false });
      if (f === 'agent-type') return commit(() => { b.meta.agent = ('subagent ' + t.value.trim()).trim(); }, { key: 'agent:' + b.id, props: false });
      if (f === 'model') return commit(() => { if (t.value.trim()) b.meta.model = t.value.trim(); else delete b.meta.model; }, { key: 'model:' + b.id, props: false });
      if (f === 'parallel') return commit(() => { if (t.value.trim()) b.meta.parallel = t.value.trim(); else delete b.meta.parallel; }, { key: 'parallel:' + b.id, props: false });
      if (f === 'use-box') return commit(() => { const use = (b.meta.use || '').split('#')[0]; b.meta.use = use + (t.value.trim() ? '#' + t.value.trim().replace(/^#/, '') : ''); }, { key: 'use:' + b.id, props: false });
      if (t.dataset.list && t.type !== 'checkbox') {
        const key = t.dataset.list, i = +t.dataset.i, c = t.dataset.c;
        return commit(() => {
          if (c) b[key][i] = { ...b[key][i], [c]: key === 'rules' && c === 'id' ? t.value.trim() : t.value };
          else b[key][i] = t.value;
        }, { key: `${key}:${b.id}:${i}:${c || ''}`, props: false });
      }
      if (t.dataset.cancelReason) {
        return commit(() => { const c = b.cancel.find((x) => x.id === t.dataset.cancelReason); if (c) c.reason = t.value; }, { key: 'cr:' + b.id, props: false });
      }
    });
    props.addEventListener('change', (ev) => {
      const t = ev.target, b = cur().box;
      const f = t.dataset.f;
      const setMeta = (k, v) => commit(() => { if (v) b.meta[k] = v; else delete b.meta[k]; });
      if (f === 'id') { if (!renameId(b, t.value)) t.value = b.id; return; }
      if (f === 'agent-kind') return setMeta('agent', t.value);
      if (f === 'agent-pick') return setMeta('agent', t.value);
      if (t.dataset.can) {
        const cs = new Set(WF.can(b));
        if (t.checked) cs.add(t.dataset.can); else cs.delete(t.dataset.can);
        return setMeta('can', ['read', 'write', 'run'].filter((c) => cs.has(c)).join(', '));
      }
      if (f === 'effort' || f === 'option') return setMeta(f, t.value);
      if (f === 'repeat-box') return setMeta('repeat', t.value ? `for each #${t.value}${(idx().get(t.value)?.box.outputs.length === 1) ? '.' + idx().get(t.value).box.outputs[0].name : ''}` : '');
      if (f === 'repeat-out') { const r = WF.parseRepeat(b.meta.repeat); return setMeta('repeat', `for each #${r.box}${t.value ? '.' + t.value : ''}`); }
      if (f === 'use') {
        const part = (b.meta.use || '').split('#')[1];
        return commit(() => {
          if (t.value) b.meta.use = t.value + (part ? '#' + part : ''); else delete b.meta.use;
          if (t.value && /^(Shared block|Untitled)?$/.test(b.title) && S.known.get(t.value)) b.title = S.known.get(t.value).title;
        });
      }
      if (t.dataset.check) {
        const cs = new Set(WF.checks(b));
        if (t.checked) cs.add(t.dataset.check); else cs.delete(t.dataset.check);
        return setMeta('check', ['auto', 'subagent', 'human'].filter((c) => cs.has(c)).join(', '));
      }
      if (t.dataset.flag) return setMeta(t.dataset.flag, t.checked ? 'yes' : '');
      if (t.dataset.list === 'options' && t.dataset.c === 'recommended') {
        const i = +t.dataset.i;
        return commit(() => {
          if (t.checked && b.meta.multiple !== 'yes') b.options.forEach((o) => { o.recommended = false; }); // one pick: one recommendation
          b.options[i] = { ...b.options[i], recommended: t.checked };
        });
      }
      if (t.dataset.cancel) {
        const rid = t.dataset.cancel;
        return commit(() => { if (t.checked) b.cancel.push({ id: rid, reason: '' }); else b.cancel = b.cancel.filter((c) => c.id !== rid); });
      }
      if (['refs', 'goto', 'sources'].includes(t.dataset.list)) { renderTree(); renderCanvas(); }
      if (t.dataset.list === 'outputs' && t.dataset.c === 'name') renderProps();
    });
    props.addEventListener('click', (ev) => {
      const t = ev.target.closest('button');
      if (!t) return;
      const e = cur(), b = e.box;
      if (t.dataset.gotoBox) return openSettings(t.dataset.gotoBox);
      if (t.dataset.btn === 'open-page') return openSettings(b.id);
      if (t.dataset.btn === 'copy-link') return copyLink(b.id);
      if (t.dataset.btn === 'create-team') return createTeam();
      if (t.dataset.btn === 'open-team') return openSettings(WF.teamOf(S.wf).id);
      if (t.dataset.btn === 'add-agent') return addBox('agent');
      if (t.dataset.btn === 'close-right') return setPane('right', false);
      if (t.dataset.btn === 'show-boxes') return setFocus(b.id, null, 'flow');
      if (t.dataset.btn === 'add-branch') {
        const o = b.options[+t.dataset.opt];
        if (!o || e.depth + 1 > WF.MAX_DEPTH) return toast('Too deep for one more level');
        const nb = WF.newBox(o.label, 'action');
        nb.id = WF.uniqueId(S.wf, o.label);
        nb.meta.option = o.label;
        commit(() => { b.children.push(nb); });
        return select(nb.id);
      }
      if (t.closest('[data-seg]')) {
        const f = t.closest('[data-seg]').dataset.seg, v = t.dataset.v;
        if (f === 'md-tab') {
          S.mdTab = v;
          $$('[data-seg="md-tab"] button', $('#detail')).forEach((x) => x.classList.toggle('on', x.dataset.v === v));
          $('#detail textarea[data-f="text"]').hidden = v === 'preview';
          $('#detail .md-preview').hidden = v !== 'preview';
          if (v === 'preview') renderPreview(); else $('#detail textarea[data-f="text"]').focus();
          return;
        }
        if (f === 'type') return setType(b, v);
        if (f === 'wf-strictness') return commit(() => WF.setFront(S.wf, 'strictness', v));
        if (f === 'role') return commit(() => {
          if (v === 'main') { for (const a of WF.agents(S.wf)) if (a !== b && a.meta.role === 'main') a.meta.role = 'subagent'; b.meta.role = 'main'; } // one main agent
          else { b.meta.role = 'subagent'; delete b.meta.parallel; delete b.meta.verify; b.delegation = []; }
        });
        if (f === 'mode') return commit(() => { if (v === 'sequence') delete b.meta.mode; else b.meta.mode = v; });
        if (f === 'strictness') return commit(() => { if (v) b.meta.strictness = v; else delete b.meta.strictness; });
        return;
      }
      if (t.dataset.addi) {
        const key = t.dataset.addi;
        const blank = { tools: { kind: 'skill', value: '' }, sources: { kind: 'file', value: '' }, options: { label: '', desc: '', recommended: false }, rules: { id: WF.nextRuleId(S.wf), text: '' }, inputs: { name: '', text: '' }, outputs: { name: '', text: '' }, refs: { kind: 'skill', value: '' }, goto: { target: '', when: '' } }[key] ?? '';
        commit(() => { b[key].push(blank); });
        const rows = $$(`#props [data-list="${key}"]`);
        const last = rows.filter((r) => r.dataset.c !== 'id' && r.dataset.c !== 'kind').pop() || rows.pop();
        if (last) last.focus();
        return;
      }
      if (t.dataset.del) { const key = t.dataset.del, i = +t.dataset.i; return commit(() => { b[key].splice(i, 1); }); }
      if (t.dataset.btn === 'unpin') return commit(() => unpin(b.id));
      if (t.dataset.btn === 'open-ref') return openRef(b.id);
      if (t.dataset.btn === 'unlink') return unlinkRef(b.id);
    });

    // ---------------------------------------------------------------- keyboard
    document.addEventListener('keydown', (e) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); save(); return; }
      if (e.key === 'Escape' && typing(e) && settingsMode()) { e.target.blur(); return; } // a second Esc goes up
      if (typing(e) || $('dialog[open]')) return;
      if (e.altKey && settingsMode() && (e.key === 'PageUp' || e.key === 'PageDown')) {
        const f = focusEntry(), sib = f.parent.children, x = sib[sib.indexOf(f.box) + (e.key === 'PageUp' ? -1 : 1)];
        e.preventDefault();
        if (x) openSettings(x.id);
        return;
      }
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); restore(e.shiftKey ? S.redo : S.undo, e.shiftKey ? S.undo : S.redo); return; }
      if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); restore(S.redo, S.undo); return; }
      if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); act('duplicate'); return; }
      if (e.altKey) {
        const a = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'outdent', ArrowRight: 'indent' }[e.key];
        if (a) { e.preventDefault(); act(a); }
        return;
      }
      if (mod) return;
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); act('delete'); }
      if (e.key === 'f') canvas.fit();
      if (e.key === 'Enter' && !settingsMode() && isRoot(cur().box)) { e.preventDefault(); openSettings(S.sel); }
      else if (e.key === 'Enter' && !settingsMode() && cur().box !== topBox()) { e.preventDefault(); enter(S.sel); }
      if (e.key === 'Escape' && (S.focus || S.rootPage)) { e.preventDefault(); up(); }
      if (e.key === '[') setPane('left', ws.classList.contains('left-closed'));
      if (e.key === ']') setPane('right', ws.classList.contains('right-closed'));
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        const rows = $$('#tree .row').map((r) => r.dataset.id);
        const i = rows.indexOf(S.sel) + (e.key === 'ArrowUp' ? -1 : 1);
        if (rows[i]) { e.preventDefault(); select(rows[i]); }
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const b = cur().box;
        if (b.type === 'group' && b.children.length && !isRoot(b)) { e.preventDefault(); toggleFold(b.id, e.key === 'ArrowLeft'); }
      }
    });

    function setType(b, v) {
      if (v === b.type || isRoot(b)) return;
      if (b.children.length && !['group', 'question', 'decision'].includes(v)) return toast('Move or delete the boxes inside it first');
      commit(() => {
        b.type = v;
        if (v !== 'gate') delete b.meta.check; else if (!b.meta.check) b.meta.check = 'human';
        if (v !== 'group') { delete b.meta.mode; delete b.meta.repeat; }
        if (v !== 'ref') delete b.meta.use;
        if (v !== 'read') b.sources = [];
        if (v !== 'question') { delete b.meta.skippable; delete b.meta.multiple; delete b.meta.other; }
        if (!WF.isChoice(v)) b.options = []; // Undo brings them back
      });
    }

    // ---------------------------------------------------------------- side panes
    const ws = $('.workspace');
    function setPane(side, open) {
      ws.classList.toggle(side + '-closed', !open);
      try { localStorage.setItem('devtools.workflows.' + side, open ? '1' : '0'); } catch (e) { /* private window */ }
      renderCanvas();
    }
    for (const side of ['left', 'right']) {
      let open = true;
      try { open = localStorage.getItem('devtools.workflows.' + side) !== '0'; } catch (e) { /* private window */ }
      ws.classList.toggle(side + '-closed', !open);
      $(`#open-${side}`).addEventListener('click', () => setPane(side, true));
    }
    $('#close-left').addEventListener('click', () => setPane('left', false));

    // ---------------------------------------------------------------- right click menu
    const menu = $('#ctx-menu');
    const closeMenu = () => { menu.hidden = true; };
    function openMenu(bid, x, y) {
      const e = idx().get(bid);
      if (!e) return;
      if (S.sel !== bid) select(bid, { reveal: false });
      const b = e.box, root = isRoot(b), dis = disabledActs();
      const folded = new Set(S.wf.layout.collapsed || []);
      const pinned = S.wf.layout.pinned && S.wf.layout.pinned[bid];
      const item = (cmd, label, key, off) => `<button type="button" data-cmd="${cmd}"${off ? ' disabled' : ''}><span>${label}</span>${key ? `<kbd>${key}</kbd>` : ''}</button>`;
      const where = root || (b.type === 'group' && !folded.has(b.id)) ? 'inside' : 'after';
      let h = `<div class="ctx-title">${esc(root ? 'Workflow' : b.title || 'Untitled')}</div>`;
      if (b.type === 'team' || b.type === 'agent') { // the team's own menu
        h += item('settings-page', b.type === 'team' ? 'Manage the team' : 'Open its settings', 'Enter') + item('add-agent', 'Add a subagent') + '<hr>';
        if (b.type === 'agent') h += item('up', 'Move up', 'Alt ↑', dis.up) + item('down', 'Move down', 'Alt ↓', dis.down) + item('duplicate', 'Duplicate', 'Ctrl D') + item('copy-link', 'Copy link') + '<hr>';
        h += `<button type="button" data-cmd="delete" class="danger"><span>Delete${b.type === 'team' ? ' the team (boxes keep their agent names)' : ''}</span><kbd>Del</kbd></button>`;
        menu.innerHTML = h; menu.dataset.id = bid; menu.hidden = false;
        const r0 = menu.getBoundingClientRect();
        menu.style.left = Math.max(6, Math.min(x, innerWidth - r0.width - 6)) + 'px';
        menu.style.top = Math.max(6, Math.min(y, innerHeight - r0.height - 6)) + 'px';
        return;
      }
      h += `<div class="ctx-label">Add ${where}</div><div class="ctx-row">`
        + ['action', 'read', 'output', 'group', 'gate', 'question', 'decision', 'ref'].map((t) => `<button type="button" data-cmd="add:${t}" title="Add a ${t}">${TYPE_ICON[t]} ${t === 'question' ? 'Ask' : t[0].toUpperCase() + t.slice(1)}</button>`).join('') + '</div>';
      if (!root) {
        h += '<div class="ctx-label">Type</div><div class="ctx-row">'
          + ['action', 'read', 'output', 'group', 'gate', 'question', 'decision', 'ref'].map((t) => `<button type="button" data-cmd="type:${t}" title="${t}" class="${b.type === t ? 'on' : ''}"${b.children.length && !['group', 'question', 'decision'].includes(t) ? ' disabled' : ''}>${t === 'question' ? 'ask' : t}</button>`).join('') + '</div><hr>';
        h += item('up', 'Move up', 'Alt ↑', dis.up) + item('down', 'Move down', 'Alt ↓', dis.down)
          + item('outdent', 'Move out of the group', 'Alt ←', dis.outdent) + item('indent', 'Move into the box above', 'Alt →', dis.indent) + '<hr>';
        if (b === topBox() && S.focus) h += item('up-level', 'Up one level', 'Esc');
        else if (b.type === 'group') h += item('enter', 'Go inside (show only this group)', 'Enter');
        if (b.type !== 'group') h += item('enter', 'Open its settings', 'Enter');
        else h += item('settings', 'Open its settings');
        if (b.type === 'group' && b.children.length && b !== topBox()) h += item('fold', folded.has(b.id) ? 'Unfold' : 'Fold');
        if (pinned) h += item('unpin', 'Back to automatic layout');
        if (b.type === 'ref') h += item('open-ref', 'Open block ↗') + item('unlink', 'Unlink (local copy)');
        h += item('duplicate', 'Duplicate', 'Ctrl D') + item('copy-link', 'Copy link') + item('copy-id', `Copy id <code>#${esc(b.id)}</code>`) + '<hr>';
        h += `<button type="button" data-cmd="delete" class="danger"><span>Delete${b.children.length ? ' with the boxes inside' : ''}</span><kbd>Del</kbd></button>`;
      } else {
        const wfFolded = (S.wf.layout.collapsed || []).includes(S.wf.root.id);
        h += '<hr>' + item('settings', 'Workflow settings', 'Enter')
          + item('fold-root', wfFolded ? 'Unfold the workflow' : 'Fold the whole workflow into one box')
          + item('fold-all', 'Fold every group') + item('unfold-all', 'Unfold every group')
          + item('fit', 'Fit to screen', 'f') + item('auto', 'Auto layout (forget hand positions)', '', !Object.keys(S.wf.layout.pinned || {}).length);
      }
      menu.innerHTML = h;
      menu.dataset.id = bid;
      menu.hidden = false;
      const r = menu.getBoundingClientRect();
      menu.style.left = Math.max(6, Math.min(x, innerWidth - r.width - 6)) + 'px';
      menu.style.top = Math.max(6, Math.min(y, innerHeight - r.height - 6)) + 'px';
    }
    menu.addEventListener('click', async (ev) => {
      const t = ev.target.closest('[data-cmd]');
      if (!t || t.disabled) return;
      const cmd = t.dataset.cmd, bid = menu.dataset.id;
      closeMenu();
      const b = idx().get(bid)?.box;
      if (!b) return;
      if (cmd.startsWith('add:')) return addBox(cmd.slice(4));
      if (cmd.startsWith('type:')) return setType(b, cmd.slice(5));
      if (cmd === 'fold') return toggleFold(bid);
      if (cmd === 'enter') return enter(bid);
      if (cmd === 'settings-page') return openSettings(bid);
      if (cmd === 'add-agent') return addBox('agent');
      if (cmd === 'settings') return openSettings(bid);
      if (cmd === 'fold-root') return toggleFold(S.wf.root.id);
      if (cmd === 'up-level') return up();
      if (cmd === 'whole') return setFocus(null, S.focus);
      if (cmd === 'unpin') return commit(() => unpin(bid));
      if (cmd === 'open-ref') return openRef(bid);
      if (cmd === 'unlink') return unlinkRef(bid);
      if (cmd === 'copy-link') return copyLink(bid);
      if (cmd === 'copy-id') { try { await navigator.clipboard.writeText('#' + bid); toast(`Copied #${bid}`); } catch (e) { toast('#' + bid); } return; }
      if (cmd === 'fit') return canvas.fit();
      if (cmd === 'auto') return commit(() => { S.wf.layout.pinned = {}; });
      act(cmd);
    });
    $('#canvas').addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const g = e.target.closest('.wf-node');
      openMenu(g ? g.dataset.id : topBox().id, e.clientX, e.clientY);
    });
    $('#tree').addEventListener('contextmenu', (e) => {
      const r = e.target.closest('.row');
      if (!r) return;
      e.preventDefault();
      openMenu(r.dataset.id, e.clientX, e.clientY);
    });
    document.addEventListener('pointerdown', (e) => { if (!menu.hidden && !menu.contains(e.target)) closeMenu(); }, true);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { closeMenu(); e.stopPropagation(); } }, true);
    window.addEventListener('blur', closeMenu);
    $('#canvas').addEventListener('wheel', closeMenu, { passive: true });

    // ---------------------------------------------------------------- first paint
    if (S.focus) S.sel = S.focus;
    fixFocus();
    recheck();
    renderHeader(); renderTree(); renderCanvas(); renderProps(); renderCrumbs();
    setStatus('saved', 'Saved');
    if (S.parseProblems.length) toast(`${S.parseProblems.length} thing${S.parseProblems.length > 1 ? 's' : ''} in the file needed fixing when it opened (see the workflow box)`);
    if (params.get('new')) { history.replaceState(null, '', './?id=' + encodeURIComponent(S.id)); const t = $('#wf-title'); t.focus(); t.select(); }
    window.addEventListener('resize', () => renderCanvas());
    // a shared block made in another tab can be picked as soon as you come back
    window.addEventListener('focus', async () => {
      try {
        const list = (await api('list')).workflows;
        const before = [...S.known.keys()].sort().join();
        S.known = new Map(list.map((w) => [w.id, w]));
        if ([...S.known.keys()].sort().join() !== before) { recheck(); renderHeader(); renderTree(); renderCanvas(); if (!typing({ target: document.activeElement })) renderProps(); }
      } catch (e) { /* offline: keep the old list */ }
    });
  }
})();
