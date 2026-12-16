/* Excalidraw app: a gallery of your drawings (kept on the Dev Tools server) and the Excalidraw editor.

   ./               gallery: My drawings (folders, or all drawings in one list) · In this repo (read only) · Trash
   ./?folder=<id>   the drawings of one folder
   ./?id=<id>       edit a drawing; it saves by itself (ctrl + S saves now)
   ./?repo=<path>   view an .excalidraw file of the active repo, read only ("Save a copy" makes it yours)

   Excalidraw 0.17 (React 18, UMD builds) loads from unpkg only when the editor opens.
*/
(() => {
  'use strict';
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const EXCALIDRAW = 'https://unpkg.com/@excalidraw/excalidraw@0.17.6/dist/';
  const SCRIPTS = [
    'https://unpkg.com/react@18.3.1/umd/react.production.min.js',
    'https://unpkg.com/react-dom@18.3.1/umd/react-dom.production.min.js',
    EXCALIDRAW + 'excalidraw.production.min.js',
  ];
  const MERMAID_LIB = 'https://esm.sh/@excalidraw/mermaid-to-excalidraw@1.1.2';
  const JSPDF = 'https://unpkg.com/jspdf@2.5.2/dist/jspdf.umd.min.js';   // loads the first time you save as PDF
  const SAVE_DELAY = 800;

  const ICON = {
    back: '<svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg>',
    edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/></svg>',
    copy: '<svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/></svg>',
    trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
    restore: '<svg viewBox="0 0 24 24"><path d="M4 12a8 8 0 1 0 2.3-5.7"/><path d="M4 4v5h5"/></svg>',
    download: '<svg viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5"/><path d="M5 19h14"/></svg>',
    plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
    file: '<svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M8.5 15.5c1.5-2 3-2 4.5 0s2.5 1 3-1"/></svg>',
    pen: '<svg viewBox="0 0 24 24"><path d="M14.5 20l6-6.2-2.6-2.5-6.1 6.3-.6 3z"/><path d="M4.5 6.2c2.6-.5 5.4-.4 8 .1M4.2 6.4c-.3 2.2-.2 4.3.2 6.4"/></svg>',
    folder: '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
    move: '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M10 13h5M13 10.5l2.5 2.5-2.5 2.5"/></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  };

  async function api(path, body) {
    const res = await fetch('api/' + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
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
    toastTimer = setTimeout(() => { t.hidden = true; }, action ? 7000 : 3000);
  }

  function ago(ts) {
    const s = Math.max(0, Date.now() / 1000 - ts);
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.floor(s / 60)} min ago`;
    if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
    if (s < 86400 * 7) return `${Math.floor(s / 86400)} d ago`;
    return new Date(ts * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  }
  const basename = (p) => p.split('/').pop().replace(/\.excalidraw(\.json)?$/i, '');
  const newName = () => `Drawing ${new Date().toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`;
  const darkPreferred = () => {
    const t = document.documentElement.dataset.theme;
    return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  };

  // Per-browser choices of the gallery (view, sort).
  function pref(key, fallback, allowed) {
    let v = null;
    try { v = localStorage.getItem('devtools.excalidraw.' + key); } catch (e) { /* private window */ }
    return allowed.includes(v) ? v : fallback;
  }
  function savePref(key, value) { try { localStorage.setItem('devtools.excalidraw.' + key, value); } catch (e) { /* ignore */ } }

  const params = new URLSearchParams(location.search);
  if (params.get('id') || params.get('repo')) startEditor(); else startGallery();

  // ================================================================ gallery
  function startGallery() {
    const g = {
      tab: ['repo', 'trash'].includes(params.get('tab')) ? params.get('tab') : 'mine', drawings: [], folders: [], trash: [], repo: null, renaming: null,
      folder: params.get('folder') || null,   // the open folder (Folders view)
      view: pref('view', 'folders', ['folders', 'all']),
      sort: pref('sort', 'updated-desc', $$('#sort option').map((o) => o.value)),
    };
    $('#sort').value = g.sort;
    if (g.folder) g.view = 'folders';
    DevToolsRepos.mount($('#repo-switcher'), { onChange() { g.repo = null; if (g.tab === 'repo') loadRepo(); else countRepo(); } });

    $('#theme').addEventListener('click', () => {
      const root = document.documentElement;
      root.dataset.theme = darkPreferred() ? 'light' : 'dark';
      try { localStorage.setItem('devtools.theme', root.dataset.theme); } catch (e) {}
    });

    async function load() {
      try {
        const d = await api('list');
        g.drawings = d.drawings;
        g.folders = d.folders || [];
        if (g.folder && !folderOf(g.folder)) openFolder(null, true);   // deleted meanwhile
        $('#count-mine').textContent = d.drawings.length || '';
        $('#count-trash').textContent = d.trash || '';
      } catch (e) { $('#list').innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
      if (g.tab === 'mine') render();
    }
    async function loadTrash() {
      g.trash = (await api('trash')).drawings;
      $('#count-trash').textContent = g.trash.length || '';
      if (g.tab === 'trash') render();
    }
    async function loadRepo() {
      $('#list').innerHTML = '<div class="empty">Looking for .excalidraw files…</div>';
      try { g.repo = await api('repo-files'); } catch (e) { g.repo = { files: [], error: e.message }; }
      $('#count-repo').textContent = g.repo.files.length || '';
      if (g.tab === 'repo') render();
    }
    async function countRepo() {
      try { g.repo = await api('repo-files'); $('#count-repo').textContent = g.repo.files.length || ''; } catch (e) { /* shown when the tab opens */ }
    }

    const matches = (name) => name.toLowerCase().includes($('#q').value.trim().toLowerCase());
    const query = () => $('#q').value.trim();
    const thumb = (d, trash) => d.thumb
      ? `<img loading="lazy" alt="" src="api/${trash ? 'trash-thumb' : 'thumb'}?id=${d.id}&v=${Math.round(d.updated)}">`
      : `<span class="blank">${ICON.pen}${d.mermaid ? 'Diagram, converted when you open it' : 'Empty drawing'}</span>`;
    const folderOf = (id) => g.folders.find((f) => f.id === id);
    const inFolder = (id) => g.drawings.filter((d) => (d.folder || null) === id);
    const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

    // Sorting: drawings by their own dates / name / size; a folder by its newest drawing (or when it was made).
    const folderUpdated = (f) => { const items = inFolder(f.id); return items.length ? Math.max(...items.map((d) => d.updated)) : f.created || 0; };
    const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
    function sorted(items, isFolder) {
      const [key, dir] = g.sort.split('-');
      const val = (x) => (key === 'name' ? x.name
        : key === 'created' ? x.created || 0
        : key === 'size' ? (isFolder ? inFolder(x.id).length : x.elements || 0)
        : isFolder ? folderUpdated(x) : x.updated);
      const sign = dir === 'asc' ? 1 : -1;
      return [...items].sort((a, b) => sign * (key === 'name' ? collator.compare(val(a), val(b)) : val(a) - val(b)) || collator.compare(a.name, b.name));
    }

    function drawingCard(d, showFolder) {
      const f = showFolder && d.folder && folderOf(d.folder);
      return `
        <a class="card" href="?id=${d.id}" data-id="${d.id}" draggable="true">
          <span class="thumb">${thumb(d)}</span>
          <span class="meta">
            <span class="name" title="${esc(d.name)}">${g.renaming === d.id ? `<input value="${esc(d.name)}" data-rename-input>` : esc(d.name)}</span>
            <span class="sub">Edited ${ago(d.updated)}${d.elements ? ` · ${plural(d.elements, 'shape')}` : ''}</span>
            ${f ? `<span class="in-folder" title="In the folder ${esc(f.name)}">${ICON.folder}${esc(f.name)}</span>` : ''}
          </span>
          <span class="actions">
            <button type="button" data-act="rename" title="Rename">${ICON.edit}</button>
            <button type="button" data-act="move" title="Move to a folder">${ICON.move}</button>
            <button type="button" data-act="duplicate" title="Duplicate">${ICON.copy}</button>
            <button type="button" data-act="download" title="Download as .excalidraw">${ICON.download}</button>
            <button type="button" data-act="delete" class="danger" title="Move to the trash">${ICON.trash}</button>
          </span>
        </a>`;
    }

    function folderCard(f) {
      const items = sorted(inFolder(f.id), false);
      const previews = items.filter((d) => d.thumb).slice(0, 4);
      return `
        <a class="card folder" href="?folder=${f.id}" data-folder="${f.id}">
          <span class="thumb">${previews.length
            ? `<span class="mosaic n${previews.length}">${previews.map((d) => `<img loading="lazy" alt="" src="api/thumb?id=${d.id}&v=${Math.round(d.updated)}">`).join('')}</span>`
            : `<span class="blank">${ICON.folder}${items.length ? '' : 'Empty folder'}</span>`}</span>
          <span class="meta">
            <span class="name" title="${esc(f.name)}">${ICON.folder}${g.renaming === f.id ? `<input value="${esc(f.name)}" data-rename-input>` : esc(f.name)}</span>
            <span class="sub">${plural(items.length, 'drawing')}${items.length ? ` · edited ${ago(folderUpdated(f))}` : ''}</span>
          </span>
          <span class="actions">
            <button type="button" data-act="rename" title="Rename the folder">${ICON.edit}</button>
            <button type="button" data-act="delete-folder" class="danger" title="Delete the folder (its drawings stay)">${ICON.trash}</button>
          </span>
        </a>`;
    }

    function renderCrumbs() {
      const crumbs = $('#crumbs');
      const f = g.tab === 'mine' && g.view === 'folders' && g.folder && folderOf(g.folder);
      crumbs.hidden = !f;
      if (!f) return;
      crumbs.innerHTML = `
        <a href="./" data-root title="Back to all folders (drop a drawing here to take it out of the folder)">${ICON.back}My drawings</a>
        <span class="sep">/</span>
        <span class="here">${ICON.folder}${esc(f.name)}</span>
        <span class="count">${plural(inFolder(f.id).length, 'drawing')}</span>
        <button type="button" class="btn small" data-act="rename-open" title="Rename the folder">${ICON.edit} Rename</button>
        <button type="button" class="btn small danger" data-act="delete-open" title="Delete the folder (its drawings stay, outside any folder)">${ICON.trash} Delete folder</button>`;
    }

    function render() {
      const list = $('#list');
      $('#gallery').dataset.tab = g.tab;
      $$('#view button').forEach((b) => b.classList.toggle('active', b.dataset.view === g.view));
      renderCrumbs();
      if (g.tab === 'mine') {
        const newCard = `<button type="button" class="card new" data-new>${ICON.plus}New drawing${g.view === 'folders' && g.folder ? ' here' : ''}</button>`;
        let html;
        if (g.view === 'all') {
          const items = sorted(g.drawings.filter((d) => matches(d.name)), false);
          html = (query() ? '' : newCard) + items.map((d) => drawingCard(d, true)).join('')
            + (g.drawings.length && !items.length ? '<div class="empty">No drawing matches.</div>' : '');
        } else if (g.folder) {
          const items = sorted(inFolder(g.folder).filter((d) => matches(d.name)), false);
          html = (query() ? '' : newCard) + items.map((d) => drawingCard(d)).join('')
            + (!items.length ? `<div class="empty">${query() ? 'No drawing in this folder matches.' : 'This folder is empty. Create a drawing here, or drag drawings onto the folder.'}</div>` : '');
        } else if (query()) {
          // Searching from the folders page looks in every folder.
          const folders = sorted(g.folders.filter((f) => matches(f.name)), true);
          const items = sorted(g.drawings.filter((d) => matches(d.name)), false);
          html = folders.map(folderCard).join('') + items.map((d) => drawingCard(d, true)).join('')
            + (!folders.length && !items.length ? '<div class="empty">No folder or drawing matches.</div>' : '');
        } else {
          const folders = sorted(g.folders, true);
          const loose = sorted(inFolder(null), false);
          html = (folders.length ? `<div class="section">Folders</div>` + folders.map(folderCard).join('') + `<div class="section">Drawings outside a folder</div>` : '')
            + newCard + loose.map((d) => drawingCard(d)).join('');
        }
        list.innerHTML = html;
        const input = $('[data-rename-input]', list) || $('[data-rename-input]');
        if (input) { input.focus(); input.select(); }
      } else if (g.tab === 'trash') {
        const items = g.trash.filter((d) => matches(d.name));
        list.innerHTML = items.length
          ? `<div class="trash-note">Drawings stay here until you delete them for good.</div>` + items.map((d) => `
            <div class="card" data-id="${d.id}">
              <span class="thumb">${thumb(d, true)}</span>
              <span class="meta"><span class="name">${esc(d.name)}</span><span class="sub">Moved here ${ago(d.deleted || d.updated)}</span></span>
              <span class="actions" style="opacity:1">
                <button type="button" data-act="restore" title="Put it back">${ICON.restore}</button>
                <button type="button" data-act="purge" class="danger" title="Delete for good">${ICON.trash}</button>
              </span>
            </div>`).join('')
          : '<div class="empty">The trash is empty.</div>';
      } else {
        const r = g.repo;
        if (!r) return loadRepo();
        const items = r.files.filter((f) => matches(f.path));
        list.innerHTML = r.error ? `<div class="empty">${esc(r.error)}</div>`
          : items.length ? items.map((f) => `
            <a class="card" href="?repo=${encodeURIComponent(f.path)}">
              <span class="thumb"><span class="blank">${ICON.file}Read only</span></span>
              <span class="meta"><span class="name" title="${esc(f.path)}">${esc(basename(f.path))}</span><span class="sub" title="${esc(f.path)}">${esc(f.path)}</span></span>
            </a>`).join('')
          : `<div class="empty">No <code>.excalidraw</code> files in <b>${esc(r.repo || 'this repo')}</b>${r.files.length ? ' match' : ''}.<br>Files you keep in the repo show here, read only; "Save a copy" turns one into a drawing of yours.</div>`;
      }
    }

    // ---- folders: open, create, rename, delete, move drawings in and out
    function syncUrl(replace) {
      const q = new URLSearchParams();
      if (g.tab !== 'mine') q.set('tab', g.tab);
      else if (g.view === 'folders' && g.folder) q.set('folder', g.folder);
      const url = './' + (q.toString() ? '?' + q : '');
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
      const p = new URLSearchParams(location.search);
      g.folder = p.get('folder') || null;
      if (g.folder) g.view = 'folders';
      const tab = ['repo', 'trash'].includes(p.get('tab')) ? p.get('tab') : 'mine';
      if (tab !== g.tab) setTab(tab, true); else render();
    });

    async function newFolder() {
      try {
        const f = await api('folder-create', { name: 'New folder' });
        g.folders.push(f);
        if (g.tab !== 'mine') setTab('mine');
        g.view = 'folders';
        savePref('view', g.view);
        $('#q').value = '';
        openFolder(null);
        g.renaming = f.id;   // name it right away
        render();
      } catch (e) { toast('Could not create the folder: ' + e.message); }
    }

    async function deleteFolder(id) {
      const f = folderOf(id);
      if (!f) return;
      const n = inFolder(id).length;
      if (!confirm(`Delete the folder "${f.name}"?${n ? `\n\nIts ${plural(n, 'drawing')} stay, outside any folder.` : ''}`)) return;
      try {
        await api('folder-delete', { id });
        if (g.folder === id) openFolder(null, true);
        await load();
        toast(`Folder "${f.name}" deleted`);
      } catch (e) { toast(e.message); }
    }

    async function moveTo(ids, folder) {
      const before = ids.map((id) => [id, (g.drawings.find((d) => d.id === id) || {}).folder || '']);
      if (before.every(([, f]) => f === (folder || ''))) return;
      try {
        await api('move', { ids, folder: folder || '' });
        await load();
        const f = folder && folderOf(folder);
        const what = ids.length === 1 ? `"${(g.drawings.find((d) => d.id === ids[0]) || {}).name || 'Drawing'}"` : plural(ids.length, 'drawing');
        toast(f ? `${what} moved to ${f.name}` : `${what} taken out of the folder`, {
          label: 'Undo',
          run: async () => {
            for (const [id, old] of before) await api('move', { ids: [id], folder: old });
            load();
          },
        });
      } catch (e) { toast('Could not move it: ' + e.message); }
    }

    // A small menu next to a button (the "Move to a folder" list).
    function closeMenu() { $('#menu').hidden = true; }
    // Shows the menu with `html`, at (x, y) (its top left corner), kept inside the window.
    function showMenu(html, id, x, y) {
      const m = $('#menu');
      m.innerHTML = html;
      m.dataset.id = id || '';
      m.hidden = false;
      const w = m.offsetWidth, h = m.offsetHeight;
      m.style.left = `${Math.max(8, Math.min(x, innerWidth - w - 8))}px`;
      m.style.top = `${Math.max(8, y + h > innerHeight - 8 ? y - h : y)}px`;
    }
    function moveMenuHtml(id) {
      const d = g.drawings.find((x) => x.id === id);
      const cur = (d && d.folder) || '';
      const item = (folder, label, icon) => `<button type="button" data-move-to="${folder}" class="${cur === folder ? 'on' : ''}">${icon}<span>${esc(label)}</span>${cur === folder ? ICON.check : ''}</button>`;
      return `<div class="menu-head">Move to</div>`
        + item('', 'No folder (My drawings)', ICON.pen)
        + [...g.folders].sort((a, b) => collator.compare(a.name, b.name)).map((f) => item(f.id, f.name, ICON.folder)).join('')
        + `<button type="button" data-move-new>${ICON.plus}<span>New folder…</span></button>`;
    }
    function moveMenu(btn, id) {
      const r = btn.getBoundingClientRect();
      showMenu(moveMenuHtml(id), id, r.right - 230, r.bottom + 6);
    }

    // ---- right-click menu: what you can do with the thing under the mouse (shift + right-click: the browser's menu)
    const mi = (ctx, icon, label, extra = '') => `<button type="button" data-ctx="${ctx}"${extra}>${icon}<span>${esc(label)}</span></button>`;
    const sep = '<hr>';
    function contextMenuHtml(target) {
      const card = target.closest('.card');
      if (card && card.dataset.folder) {
        const f = folderOf(card.dataset.folder);
        return `<div class="menu-head">${esc(f ? f.name : 'Folder')}</div>`
          + mi('open', ICON.folder, 'Open') + mi('newtab', ICON.copy, 'Open in a new tab') + sep
          + mi('new-in', ICON.plus, 'New drawing in this folder') + mi('rename', ICON.edit, 'Rename') + sep
          + mi('delete-folder', ICON.trash, 'Delete folder (keeps its drawings)', ' class="danger"');
      }
      if (card && card.dataset.id && g.tab === 'trash') {
        return mi('restore', ICON.restore, 'Put back') + sep + mi('purge', ICON.trash, 'Delete for good', ' class="danger"');
      }
      if (card && card.dataset.id) {
        const d = g.drawings.find((x) => x.id === card.dataset.id);
        const showFolder = d && d.folder && folderOf(d.folder) && !(g.view === 'folders' && g.folder === d.folder);
        return `<div class="menu-head">${esc(d ? d.name : 'Drawing')}</div>`
          + mi('open', ICON.pen, 'Open') + mi('newtab', ICON.copy, 'Open in a new tab')
          + (showFolder ? mi('show-folder', ICON.folder, `Show in ${folderOf(d.folder).name}`) : '') + sep
          + mi('rename', ICON.edit, 'Rename') + mi('move', ICON.move, 'Move to a folder…') + mi('duplicate', ICON.copy, 'Duplicate')
          + mi('download', ICON.download, 'Download .excalidraw') + sep
          + mi('delete', ICON.trash, 'Move to the trash', ' class="danger"');
      }
      if (card && card.getAttribute('href')) {   // a file of the repo
        return mi('open', ICON.file, 'Open (read only)') + mi('newtab', ICON.copy, 'Open in a new tab');
      }
      if (g.tab !== 'mine') return '';
      const inFolderNow = g.view === 'folders' && g.folder;
      return mi('new', ICON.plus, inFolderNow ? 'New drawing here' : 'New drawing') + mi('new-folder', ICON.folder, 'New folder')
        + mi('import', ICON.download, 'Import .excalidraw files…') + sep
        + mi('view-folders', g.view === 'folders' ? ICON.check : ICON.folder, 'Show folders')
        + mi('view-all', g.view === 'all' ? ICON.check : ICON.pen, 'Show all drawings')
        + (inFolderNow ? sep + mi('rename-open', ICON.edit, 'Rename this folder') + mi('root', ICON.back, 'Back to all folders') : '');
    }
    $('#gallery').addEventListener('contextmenu', (e) => {
      if (e.shiftKey || e.target.closest('input, textarea, select, .topbar')) return;
      const html = contextMenuHtml(e.target);
      if (!html) return;
      e.preventDefault();
      const card = e.target.closest('.card');
      showMenu(html, card ? card.dataset.id || card.dataset.folder || card.getAttribute('href') : '', e.clientX, e.clientY);
    });
    async function runContext(ctx, id) {
      const href = id && (id.startsWith('?') ? id : folderOf(id) ? `?folder=${id}` : `?id=${id}`);
      if (ctx === 'open') return folderOf(id) ? openFolder(id) : (location.href = href);
      if (ctx === 'newtab') return window.open(href, '_blank');
      if (ctx === 'show-folder') { g.view = 'folders'; savePref('view', g.view); $('#q').value = ''; return openFolder(g.drawings.find((x) => x.id === id).folder); }
      if (ctx === 'new-in') return createDrawing({ name: newName(), folder: id });
      if (ctx === 'new') return createDrawing({ name: newName() });
      if (ctx === 'new-folder') return newFolder();
      if (ctx === 'import') return $('#file').click();
      if (ctx === 'view-folders' || ctx === 'view-all') return $(`#view [data-view="${ctx === 'view-all' ? 'all' : 'folders'}"]`).click();
      if (ctx === 'rename-open') { g.renaming = g.folder; return render(); }
      if (ctx === 'root') return openFolder(null);
      return runAct(ctx, id);
    }

    $('#menu').addEventListener('click', async (e) => {
      const m = $('#menu');
      const id = m.dataset.id;
      const ctx = e.target.closest('[data-ctx]');
      if (ctx && ctx.dataset.ctx === 'move') {   // the folder list, in the same place
        const r = m.getBoundingClientRect();
        return showMenu(moveMenuHtml(id), id, r.left, r.top);
      }
      if (ctx) { closeMenu(); return runContext(ctx.dataset.ctx, id); }
      const to = e.target.closest('[data-move-to]');
      if (to) { closeMenu(); return moveTo([id], to.dataset.moveTo); }
      if (e.target.closest('[data-move-new]')) {
        closeMenu();
        const name = prompt('Name of the new folder', 'New folder');
        if (!name || !name.trim()) return;
        try {
          const f = await api('folder-create', { name });
          g.folders.push(f);
          moveTo([id], f.id);
        } catch (err) { toast(err.message); }
      }
    });
    document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#menu, [data-act="move"]')) closeMenu(); });
    document.addEventListener('contextmenu', (e) => { if (!e.defaultPrevented) closeMenu(); });
    window.addEventListener('scroll', closeMenu, { passive: true });
    window.addEventListener('resize', closeMenu);

    // Drag a drawing card onto a folder card (or onto "My drawings" in the path, to take it out).
    const DRAG = 'application/x-devtools-drawing';
    $('#gallery').addEventListener('dragstart', (e) => {
      const card = e.target.closest && e.target.closest('.card[data-id]');
      if (!card || g.tab !== 'mine') return;
      e.dataTransfer.setData(DRAG, card.dataset.id);
      e.dataTransfer.effectAllowed = 'move';
      document.body.classList.add('moving');
      closeMenu();
    });
    $('#gallery').addEventListener('dragend', endFileDrag);
    const dropTarget = (e) => e.dataTransfer.types.includes(DRAG) && e.target.closest('.card.folder, [data-root]');
    $('#gallery').addEventListener('dragover', (e) => {
      const t = dropTarget(e);
      if (!t) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      $$('.drop-on').forEach((x) => x !== t && x.classList.remove('drop-on'));
      t.classList.add('drop-on');
    });
    $('#gallery').addEventListener('dragleave', (e) => {
      const t = e.target.closest && e.target.closest('.drop-on');
      if (t && !t.contains(e.relatedTarget)) t.classList.remove('drop-on');
    });
    $('#gallery').addEventListener('drop', (e) => {
      const t = dropTarget(e);
      if (!t) return;
      e.preventDefault();
      e.stopPropagation();
      endFileDrag();
      moveTo([e.dataTransfer.getData(DRAG)], t.dataset.folder || '');
    });

    function setTab(tab, fromHistory) {
      g.tab = tab;
      closeMenu();
      if (!fromHistory) syncUrl();
      $$('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
      if (tab === 'trash') loadTrash();
      if (tab === 'repo' && !g.repo) return loadRepo();
      render();
    }

    async function createDrawing(body) {
      try {
        const folder = 'folder' in body ? body.folder : g.tab === 'mine' && g.view === 'folders' ? g.folder : null;
        const d = await api('create', { ...body, folder: folder || '' });
        location.href = `?id=${d.id}`;
      } catch (e) { toast('Could not create it: ' + e.message); }
    }

    async function importFiles(files) {
      let done = 0;
      for (const file of files) {
        try {
          const scene = JSON.parse(await file.text());
          if (scene.type !== 'excalidraw' || !Array.isArray(scene.elements)) throw new Error('not an Excalidraw drawing');
          await api('create', { name: basename(file.name), scene, ...(g.tab === 'mine' && g.view === 'folders' && g.folder ? { folder: g.folder } : {}) });
          done++;
        } catch (e) { toast(`${file.name}: ${e.message}`); }
      }
      if (done) { toast(`Imported ${plural(done, 'drawing')}`); if (g.tab !== 'mine') setTab('mine'); load(); }
    }

    async function finishRename(input, save) {
      const id = g.renaming;
      g.renaming = null;
      const d = g.drawings.find((x) => x.id === id);
      const f = !d && folderOf(id);
      const name = input.value.trim();
      if (save && (d || f) && name && name !== (d || f).name) {
        try { Object.assign(d || f, await api(d ? 'rename' : 'folder-rename', { id, name })); } catch (e) { toast('Could not rename: ' + e.message); }
      }
      render();
    }

    $('.tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) setTab(b.dataset.tab); });
    $('#q').addEventListener('input', render);
    $('#new').addEventListener('click', () => createDrawing({ name: newName() }));
    $('#new-folder').addEventListener('click', newFolder);
    $('#view').addEventListener('click', (e) => {
      const b = e.target.closest('[data-view]');
      if (!b) return;
      g.view = b.dataset.view;
      savePref('view', g.view);
      if (g.tab !== 'mine') setTab('mine');
      openFolder(g.folder, true);
    });
    $('#sort').addEventListener('change', (e) => { g.sort = e.target.value; savePref('sort', g.sort); render(); });
    $('#crumbs').addEventListener('click', (e) => {
      if (e.target.closest('[data-root]')) { e.preventDefault(); return openFolder(null); }
      const act = e.target.closest('[data-act]');
      if (act && act.dataset.act === 'rename-open') { g.renaming = g.folder; render(); }
      if (act && act.dataset.act === 'delete-open') deleteFolder(g.folder);
    });
    $('#import').addEventListener('click', () => $('#file').click());
    $('#file').addEventListener('change', (e) => { importFiles([...e.target.files]); e.target.value = ''; });

    $('#list').addEventListener('click', async (e) => {
      if (e.target.closest('[data-new]')) return createDrawing({ name: newName() });
      if (e.target.closest('[data-rename-input]')) return e.preventDefault();
      const btn = e.target.closest('[data-act]');
      const folderCardEl = e.target.closest('.card[data-folder]');
      if (!btn) {
        if (folderCardEl && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) { e.preventDefault(); openFolder(folderCardEl.dataset.folder); }
        return;
      }
      e.preventDefault();
      const id = (btn.closest('[data-id]') || folderCardEl).dataset[folderCardEl ? 'folder' : 'id'];
      const act = btn.dataset.act;
      if (act === 'move') { const m = $('#menu'); if (!m.hidden && m.dataset.id === id) closeMenu(); else moveMenu(btn, id); return; }
      runAct(act, id);
    });

    // The actions of a card (its hover buttons and its right-click menu).
    async function runAct(act, id) {
      try {
        if (act === 'rename') { g.renaming = id; render(); }
        if (act === 'delete-folder') deleteFolder(id);
        if (act === 'duplicate') { await api('duplicate', { id }); toast('Duplicated'); load(); }
        if (act === 'download') {
          const d = await api('drawing?id=' + id);
          const a = document.createElement('a');
          a.href = URL.createObjectURL(new Blob([JSON.stringify(d.scene, null, 2)], { type: 'application/json' }));
          a.download = `${d.name.replace(/[\\/:*?"<>|]+/g, '-')}.excalidraw`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        }
        if (act === 'delete') {
          const d = g.drawings.find((x) => x.id === id);
          await api('delete', { id });
          load();
          toast(`"${d ? d.name : 'Drawing'}" moved to the trash`, { label: 'Undo', run: async () => { await api('restore', { id }); load(); } });
        }
        if (act === 'restore') { await api('restore', { id }); toast('Put back in My drawings'); loadTrash(); load(); }
        if (act === 'purge') {
          const d = g.trash.find((x) => x.id === id);
          if (!confirm(`Delete "${d ? d.name : 'this drawing'}" for good? This cannot be undone.`)) return;
          await api('purge', { id });
          loadTrash();
        }
      } catch (err) { toast(err.message); }
    }
    $('#gallery').addEventListener('keydown', (e) => {
      const input = e.target.closest('[data-rename-input]');
      if (!input) return;
      if (e.key === 'Enter') { e.preventDefault(); finishRename(input, true); }
      if (e.key === 'Escape') finishRename(input, false);
    });
    $('#gallery').addEventListener('focusout', (e) => { const input = e.target.closest('[data-rename-input]'); if (input && g.renaming) finishRename(input, true); });

    // Drop .excalidraw files anywhere on the page to import them.
    // A dragged card carries its preview image, which Chrome reports as a file too: only real files from outside count.
    let depth = 0;
    const fromOutside = (e) => e.dataTransfer.types.includes('Files') && !e.dataTransfer.types.includes(DRAG);
    function endFileDrag() {
      depth = 0;
      document.body.classList.remove('dragging', 'moving');
      $$('.drop-on').forEach((x) => x.classList.remove('drop-on'));
    }
    document.addEventListener('dragenter', (e) => { if (fromOutside(e)) { depth++; document.body.classList.add('dragging'); } });
    document.addEventListener('dragleave', (e) => { if (fromOutside(e) && --depth <= 0) endFileDrag(); });
    document.addEventListener('dragover', (e) => e.preventDefault());
    document.addEventListener('drop', (e) => {
      e.preventDefault();
      const files = fromOutside(e) ? [...e.dataTransfer.files] : [];
      endFileDrag();
      if (files.length) importFiles(files);
    });

    document.addEventListener('keydown', (e) => {
      if (/^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === 'KeyN') { e.preventDefault(); createDrawing({ name: newName() }); }
      if (e.code === 'KeyF') { e.preventDefault(); newFolder(); }
      if (e.key === 'Escape') closeMenu();
      if (e.code === 'Slash') { e.preventDefault(); $('#q').focus(); }
    });
    // Coming back from the editor (browser back): show fresh previews.
    window.addEventListener('pageshow', (e) => { if (e.persisted) load(); });

    load();
    if (g.tab === 'mine') countRepo(); else setTab(g.tab);
  }

  // ================================================================ editor
  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error('could not load ' + src.split('/').slice(2, 5).join('/')));
      document.head.appendChild(s);
    });
  }

  // ================================================================ typing language (editor)
  // Switching the system keyboard layout (e.g. alt + shift, super + space) can take the focus away from the page for a
  // moment, which ends Excalidraw's text editing. Two fixes:
  //  1. While you type a text, a short focus loss of the whole window does not end it.
  //  2. A language menu in the page (and alt + L) types English or Arabic whatever the system layout is, so you never
  //     need the system shortcut while writing. It also shows the language you are typing in.
  // Physical key (e.code) -> [normal, shift]. English = US layout, Arabic = the standard Arabic (101) layout.
  const KEYMAP = {
    en: {
      Backquote: ['`', '~'], Digit1: ['1', '!'], Digit2: ['2', '@'], Digit3: ['3', '#'], Digit4: ['4', '$'], Digit5: ['5', '%'], Digit6: ['6', '^'],
      Digit7: ['7', '&'], Digit8: ['8', '*'], Digit9: ['9', '('], Digit0: ['0', ')'], Minus: ['-', '_'], Equal: ['=', '+'],
      KeyQ: ['q', 'Q'], KeyW: ['w', 'W'], KeyE: ['e', 'E'], KeyR: ['r', 'R'], KeyT: ['t', 'T'], KeyY: ['y', 'Y'], KeyU: ['u', 'U'], KeyI: ['i', 'I'],
      KeyO: ['o', 'O'], KeyP: ['p', 'P'], BracketLeft: ['[', '{'], BracketRight: [']', '}'], Backslash: ['\\', '|'],
      KeyA: ['a', 'A'], KeyS: ['s', 'S'], KeyD: ['d', 'D'], KeyF: ['f', 'F'], KeyG: ['g', 'G'], KeyH: ['h', 'H'], KeyJ: ['j', 'J'], KeyK: ['k', 'K'],
      KeyL: ['l', 'L'], Semicolon: [';', ':'], Quote: ["'", '"'],
      KeyZ: ['z', 'Z'], KeyX: ['x', 'X'], KeyC: ['c', 'C'], KeyV: ['v', 'V'], KeyB: ['b', 'B'], KeyN: ['n', 'N'], KeyM: ['m', 'M'],
      Comma: [',', '<'], Period: ['.', '>'], Slash: ['/', '?'],
    },
    ar: {
      Backquote: ['ذ', 'ّ'], Digit1: ['1', '!'], Digit2: ['2', '@'], Digit3: ['3', '#'], Digit4: ['4', '$'], Digit5: ['5', '%'], Digit6: ['6', '^'],
      Digit7: ['7', '&'], Digit8: ['8', '*'], Digit9: ['9', ')'], Digit0: ['0', '('], Minus: ['-', '_'], Equal: ['=', '+'],
      KeyQ: ['ض', 'َ'], KeyW: ['ص', 'ً'], KeyE: ['ث', 'ُ'], KeyR: ['ق', 'ٌ'], KeyT: ['ف', 'لإ'], KeyY: ['غ', 'إ'], KeyU: ['ع', '‘'], KeyI: ['ه', '÷'],
      KeyO: ['خ', '×'], KeyP: ['ح', '؛'], BracketLeft: ['ج', '<'], BracketRight: ['د', '>'], Backslash: ['\\', '|'],
      KeyA: ['ش', 'ِ'], KeyS: ['س', 'ٍ'], KeyD: ['ي', ']'], KeyF: ['ب', '['], KeyG: ['ل', 'لأ'], KeyH: ['ا', 'أ'], KeyJ: ['ت', 'ـ'], KeyK: ['ن', '،'],
      KeyL: ['م', '/'], Semicolon: ['ك', ':'], Quote: ['ط', '"'],
      KeyZ: ['ئ', '~'], KeyX: ['ء', 'ْ'], KeyC: ['ؤ', '}'], KeyV: ['ر', '{'], KeyB: ['لا', 'لآ'], KeyN: ['ى', 'آ'], KeyM: ['ة', "'"],
      Comma: ['و', ','], Period: ['ز', '.'], Slash: ['ظ', '؟'],
    },
  };
  const LANGS = { system: 'System keyboard', en: 'English', ar: 'العربية' };
  const SHORT = { en: 'EN', ar: 'ع' };
  const typingTarget = (el) => el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && /^(text|search|url|)$/.test(el.type))) && !el.readOnly;
  const editingText = () => !!document.querySelector('textarea.excalidraw-wysiwyg');

  function setupKeyboard() {
    const kb = { mode: 'system', detected: null, listeners: new Set() };
    try { kb.mode = localStorage.getItem('devtools.excalidraw.keyboard') || 'system'; } catch (e) { /* private window */ }
    if (!LANGS[kb.mode]) kb.mode = 'system';
    const emit = () => kb.listeners.forEach((fn) => fn());
    kb.set = (mode) => {
      kb.mode = mode;
      try { localStorage.setItem('devtools.excalidraw.keyboard', mode); } catch (e) { /* ignore */ }
      emit();
    };
    // The language actually typed: the menu's choice, or the system layout.
    kb.current = () => (kb.mode === 'system' ? kb.detected : kb.mode);
    kb.cycle = () => kb.set(kb.current() === 'ar' ? 'en' : 'ar');

    // Which layout the system is on: from the keyboard map (Chrome) and from every letter typed.
    const readLayout = () => {
      if (!navigator.keyboard || !navigator.keyboard.getLayoutMap) return;
      navigator.keyboard.getLayoutMap().then((m) => {
        const q = m.get('KeyQ');
        const lang = /[؀-ۿ]/.test(q || '') ? 'ar' : /[a-z]/i.test(q || '') ? 'en' : null;
        if (lang && lang !== kb.detected) { kb.detected = lang; emit(); }
      }).catch(() => {});
    };
    readLayout();
    window.addEventListener('focus', readLayout);

    window.addEventListener('keydown', (e) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyL') {   // alt + L: switch language, in the page
        e.preventDefault();
        e.stopImmediatePropagation();
        kb.cycle();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      if (e.key.length === 1) {
        const lang = /[؀-ۿ]/.test(e.key) ? 'ar' : /[a-z]/i.test(e.key) ? 'en' : null;
        if (lang && lang !== kb.detected) { kb.detected = lang; if (kb.mode === 'system') emit(); }
      }
      // English / Arabic picked in the menu: type that language whatever the system layout is.
      const map = kb.mode !== 'system' && KEYMAP[kb.mode][e.code];
      if (!map || !typingTarget(document.activeElement) || !document.activeElement.closest('#editor')) return;
      const ch = map[e.shiftKey ? 1 : 0];
      if (ch === e.key) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      document.execCommand('insertText', false, ch);   // keeps undo, and Excalidraw / React see a normal input
    }, true);

    // While typing a text: a focus loss of the whole window (the system layout switcher) must not end the editing.
    document.addEventListener('blur', (e) => {
      if (e.target instanceof HTMLTextAreaElement && e.target.classList.contains('excalidraw-wysiwyg') && !document.hasFocus()) {
        e.stopImmediatePropagation();
        const box = e.target;
        window.addEventListener('focus', () => { if (box.isConnected) box.focus(); }, { once: true });
      }
    }, true);
    window.addEventListener('blur', (e) => { if (e.target === window && editingText()) e.stopImmediatePropagation(); }, true);
    return kb;
  }

  async function startEditor() {
    const id = params.get('id');
    const repoPath = params.get('repo');
    const status = $('#editor-loading');
    DevToolsRepos.mount(document.createElement('div'), { onChange() { if (repoPath) location.href = './?tab=repo'; } });
    let doc;
    try {
      [doc] = await Promise.all([
        id ? api('drawing?id=' + encodeURIComponent(id)) : api('repo-file?path=' + encodeURIComponent(repoPath)),
        (async () => {
          window.EXCALIDRAW_ASSET_PATH = EXCALIDRAW;
          for (const src of SCRIPTS) await loadScript(src);
        })(),
      ]);
    } catch (e) {
      status.innerHTML = `<div style="text-align:center">${esc(e.message)}<br><br><a href="./">← Back to the drawings</a></div>`;
      return;
    }
    document.title = `${id ? doc.name : basename(repoPath)} · Excalidraw`;
    mountEditor(doc, { id, repoPath });
  }

  function mountEditor(doc, { id, repoPath }) {
    const React = window.React;
    const h = React.createElement;
    const X = window.ExcalidrawLib;
    const readOnly = !id;
    const kb = setupKeyboard();   // before Excalidraw mounts: its listeners must come after these

    // Small store for the bar at the top right: save status + name.
    const bar = { status: 'saved', name: id ? doc.name : basename(repoPath), listeners: new Set() };
    const setBar = (patch) => { Object.assign(bar, patch); bar.listeners.forEach((fn) => fn()); };
    const useBar = () => React.useSyncExternalStore((fn) => { bar.listeners.add(fn); return () => bar.listeners.delete(fn); }, () => bar.status + '|' + bar.name);

    const scene = doc.scene || {};
    let theme;
    try { theme = localStorage.getItem('devtools.excalidraw.theme'); } catch (e) { /* private window */ }
    if (!theme) theme = darkPreferred() ? 'dark' : 'light';
    const initialData = X.restore
      ? { ...X.restore(scene, null, null), scrollToContent: true }
      : { elements: scene.elements || [], appState: scene.appState || {}, files: scene.files || {}, scrollToContent: true };
    initialData.appState = { ...initialData.appState, theme, name: bar.name };

    let excalidraw = null;
    let lastSaved = null;
    let timer = 0;
    let saving = null;
    let pendingAgain = false;
    let base = doc.updated;
    let force = false;
    let lastTheme = theme;

    // Cheap fingerprint of what gets saved: the scene version changes on every edit of a shape.
    const keyOf = (elements, appState, files) => `${X.getSceneVersion(elements)}|${appState.viewBackgroundColor}|${appState.gridSize}|${Object.keys(files || {}).length}`;
    let lastKey = null;

    function current() {
      const elements = excalidraw.getSceneElementsIncludingDeleted();
      const appState = excalidraw.getAppState();
      const files = excalidraw.getFiles();
      return { elements, appState, files, json: X.serializeAsJSON(elements, appState, files, 'local') };
    }

    async function thumbnail(elements, appState) {
      const visible = elements.filter((el) => !el.isDeleted);
      if (!visible.length) return '';
      try {
        const svg = await X.exportToSvg({
          elements: visible,
          appState: { ...appState, exportBackground: true, exportWithDarkMode: appState.theme === 'dark', exportEmbedScene: false },
          files: excalidraw.getFiles(),
          exportPadding: 16,
        });
        const out = svg.outerHTML;
        return out.length < 4_000_000 ? out : '';   // very large images: keep the old preview
      } catch (e) { return ''; }
    }

    async function save() {
      clearTimeout(timer);
      if (readOnly || !excalidraw) return;
      if (saving) { pendingAgain = true; return saving; }
      const cur = current();
      if (cur.json === lastSaved && !bar.nameChanged) { setBar({ status: bar.status === 'conflict' ? 'conflict' : 'saved' }); return; }
      if (bar.status === 'conflict' && !force) return;
      setBar({ status: 'saving' });
      saving = (async () => {
        try {
          const svg = await thumbnail(cur.elements, cur.appState);
          const meta = await api('save', { id, scene: JSON.parse(cur.json), svg, name: bar.name, base, force });
          base = meta.updated;
          force = false;
          lastSaved = cur.json;
          lastKey = keyOf(cur.elements, cur.appState, cur.files);
          bar.nameChanged = false;
          setBar({ status: current().json === cur.json ? 'saved' : 'dirty' });
        } catch (e) {
          if (e.status === 409) setBar({ status: 'conflict' });
          else { setBar({ status: 'error' }); toast('Could not save: ' + e.message); }
        } finally {
          saving = null;
        }
      })();
      await saving;
      if (pendingAgain) { pendingAgain = false; return save(); }
    }
    const schedule = () => { if (readOnly) return; clearTimeout(timer); timer = setTimeout(save, SAVE_DELAY); };

    function onChange(elements, appState, files) {
      if (appState.theme !== lastTheme) {
        lastTheme = appState.theme;
        try { localStorage.setItem('devtools.excalidraw.theme', appState.theme); } catch (e) { /* ignore */ }
      }
      if (readOnly || !excalidraw || lastSaved === null) return;
      if (bar.status === 'saved' || bar.status === 'error') {
        // Selecting or panning also calls onChange: only real changes mark it unsaved.
        if (keyOf(elements, appState, files) === lastKey) return;
        setBar({ status: 'dirty' });
      }
      schedule();
    }

    async function back() {
      if (!readOnly) await save();
      location.href = doc.folder ? `./?folder=${doc.folder}` : repoPath ? './?tab=repo' : './';
    }

    async function saveCopy() {
      const cur = current();
      try {
        const d = await api('create', { name: bar.name, scene: JSON.parse(cur.json) });
        location.href = `?id=${d.id}`;
      } catch (e) { toast('Could not save a copy: ' + e.message); }
    }

    async function reloadFromServer() {
      const d = await api('drawing?id=' + encodeURIComponent(id));
      base = d.updated;
      const restored = X.restore ? X.restore(d.scene, null, null) : d.scene;
      excalidraw.updateScene({ elements: restored.elements, appState: { viewBackgroundColor: restored.appState.viewBackgroundColor } });
      if (restored.files) excalidraw.addFiles(Object.values(restored.files));
      const cur = current();
      lastSaved = cur.json;
      lastKey = keyOf(cur.elements, cur.appState, cur.files);
      setBar({ name: d.name, status: 'saved' });
    }

    const STATUS = {
      saved: 'Saved', saving: 'Saving…', dirty: 'Unsaved', error: 'Not saved',
    };

    // Keyboard language menu. Buttons keep the focus where it is (mousedown is cancelled), so the text you are
    // writing stays open while you switch.
    function LangMenu() {
      const [open, setOpen] = React.useState(false);
      React.useSyncExternalStore((fn) => { kb.listeners.add(fn); return () => kb.listeners.delete(fn); }, () => kb.mode + '|' + kb.detected);
      React.useEffect(() => {
        if (!open) return;
        const close = (e) => { if (!e.target.closest('.dx-lang')) setOpen(false); };
        window.addEventListener('pointerdown', close, true);
        return () => window.removeEventListener('pointerdown', close, true);
      }, [open]);
      const cur = kb.current();
      const keep = (e) => e.preventDefault();
      const label = cur ? SHORT[cur] : '⌨';
      return h('div', { className: 'dx-lang' },
        h('button', {
          className: `dx-btn dx-lang-btn ${cur || ''}`, onMouseDown: keep, onClick: () => setOpen(!open),
          title: `Typing in: ${cur ? LANGS[cur] : 'unknown yet'}${kb.mode === 'system' ? ' (system keyboard)' : ' (set here)'} · alt + L switches`,
        }, h('span', { className: 'dx-lang-code' }, label), kb.mode === 'system' ? null : h('span', { className: 'dx-lang-pin' }, '•'), h('span', { className: 'dx-caret' }, '▾')),
        open && h('div', { className: 'dx-lang-menu', onMouseDown: keep },
          h('div', { className: 'dx-lang-head' }, 'Typing language'),
          Object.entries(LANGS).map(([k, l]) => h('button', {
            key: k, className: `dx-lang-item${kb.mode === k ? ' on' : ''}`, onMouseDown: keep,
            onClick: () => { kb.set(k); setOpen(false); },
          }, h('span', { className: 'dx-check' }, kb.mode === k ? '✓' : ''), h('span', { dir: 'auto' }, l),
          k === 'system' ? h('small', null, kb.detected ? `now ${LANGS[kb.detected]}` : '') : h('small', null, SHORT[k]))),
          h('div', { className: 'dx-lang-note' }, 'English / العربية type that language whatever your system keyboard is, so you never switch it while writing. ', h('kbd', null, 'alt + L'), ' switches between them.')));
    }

    // "Save as": downloads the whole drawing as PNG, SVG or PDF, on a light background whatever the editor theme.
    const EXPORTS = { png: 'PNG image', svg: 'SVG image', pdf: 'PDF document' };
    const EXPORT_SCALE = 2;   // PNG / PDF pixels per drawing unit: sharp when zoomed or printed

    function download(blob, fileName) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    }

    async function exportAs(kind) {
      const elements = excalidraw.getSceneElements();
      if (!elements.length) { toast('Nothing to save: the drawing is empty'); return; }
      const appState = { ...excalidraw.getAppState(), exportBackground: true, exportWithDarkMode: false, exportEmbedScene: false };
      const files = excalidraw.getFiles();
      const opts = { elements, appState, files, exportPadding: 24 };
      const scaled = (width, height) => ({ width: width * EXPORT_SCALE, height: height * EXPORT_SCALE, scale: EXPORT_SCALE });
      const fileName = `${(bar.name || 'drawing').replace(/[\\/:*?"<>|]+/g, '-').trim() || 'drawing'}.${kind}`;
      if (kind === 'svg') {
        const svg = await X.exportToSvg(opts);
        download(new Blob([svg.outerHTML], { type: 'image/svg+xml' }), fileName);
      } else if (kind === 'png') {
        download(await X.exportToBlob({ ...opts, mimeType: 'image/png', getDimensions: scaled }), fileName);
      } else {
        const canvas = await X.exportToCanvas({ ...opts, getDimensions: scaled });
        if (!window.jspdf) await loadScript(JSPDF);
        // One page the size of the drawing (1 drawing unit = 1 pt), shrunk to fit PDF's 14400 pt page limit.
        const k = Math.min(1, 14400 / (Math.max(canvas.width, canvas.height) / EXPORT_SCALE));
        const w = (canvas.width / EXPORT_SCALE) * k, ht = (canvas.height / EXPORT_SCALE) * k;
        const pdf = new window.jspdf.jsPDF({ orientation: w > ht ? 'l' : 'p', unit: 'pt', format: [w, ht], compress: true });
        pdf.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, w, ht);
        download(pdf.output('blob'), fileName);
      }
      toast(`Saved ${fileName}`);
    }

    function ExportMenu() {
      const [open, setOpen] = React.useState(false);
      const [busy, setBusy] = React.useState(false);
      React.useEffect(() => {
        if (!open) return;
        const close = (e) => { if (!e.target.closest('.dx-export')) setOpen(false); };
        window.addEventListener('pointerdown', close, true);
        return () => window.removeEventListener('pointerdown', close, true);
      }, [open]);
      const run = async (kind) => {
        setOpen(false);
        setBusy(true);
        try { await exportAs(kind); } catch (e) { toast(`Could not save as ${kind.toUpperCase()}: ${e.message}`); } finally { setBusy(false); }
      };
      return h('div', { className: 'dx-lang dx-export' },
        h('button', { className: 'dx-btn', onClick: () => setOpen(!open), disabled: busy, title: 'Download the drawing as PNG, SVG or PDF' },
          h('span', { dangerouslySetInnerHTML: { __html: ICON.download } }), busy ? 'Saving…' : 'Save as', h('span', { className: 'dx-caret' }, '▾')),
        open && h('div', { className: 'dx-lang-menu dx-export-menu' },
          h('div', { className: 'dx-lang-head' }, 'Save as'),
          Object.entries(EXPORTS).map(([k, l]) => h('button', { key: k, className: 'dx-lang-item', onClick: () => run(k) },
            h('span', null, l), h('small', null, `.${k}`)))));
    }

    function TopBar() {
      useBar();
      if (readOnly) {
        return h('div', { className: 'dx-bar' },
          h('button', { className: 'dx-btn', onClick: back, title: 'Back to the drawings' }, h('span', { dangerouslySetInnerHTML: { __html: ICON.back } }), 'Drawings'),
          h('span', { className: 'dx-status dx-ro', title: repoPath }, `Read only · ${repoPath}`),
          h(ExportMenu),
          h('button', { className: 'dx-btn primary', onClick: saveCopy, title: 'Copy it into My drawings and edit the copy' }, 'Save a copy'));
      }
      if (bar.status === 'conflict') {
        return h('div', { className: 'dx-bar' },
          h('span', { className: 'dx-status error', title: 'Saved from another tab after you opened it here' }, h('i'), 'Changed in another tab'),
          h('button', { className: 'dx-btn', onClick: () => reloadFromServer().catch((e) => toast(e.message)), title: 'Throw away your changes here and load the other version' }, 'Load theirs'),
          h('button', { className: 'dx-btn primary', onClick: () => { force = true; setBar({ status: 'dirty' }); save(); }, title: 'Overwrite the other version with what you see here' }, 'Keep mine'));
      }
      return h('div', { className: 'dx-bar' },
        h(LangMenu),
        h(ExportMenu),
        h('span', { className: `dx-status ${bar.status}`, title: 'Your drawing saves by itself (ctrl + S saves now)' }, h('i'), STATUS[bar.status]),
        h('input', {
          className: 'dx-name', value: bar.name, spellCheck: false, title: 'Name of the drawing',
          onChange: (e) => { setBar({ name: e.target.value }); bar.nameChanged = true; document.title = `${e.target.value || 'Untitled'} · Excalidraw`; schedule(); },
          onKeyDown: (e) => { if (e.key === 'Enter' || e.key === 'Escape') e.target.blur(); e.stopPropagation(); },
        }),
        h('button', { className: 'dx-btn', onClick: back, title: 'Back to the drawings' }, h('span', { dangerouslySetInnerHTML: { __html: ICON.back } }), 'Drawings'));
    }

    function App() {
      const [apiRef, setApi] = React.useState(null);
      X.useHandleLibrary({ excalidrawAPI: apiRef });   // "Add to Excalidraw" links from libraries.excalidraw.com
      React.useEffect(() => {
        if (!apiRef) return;
        excalidraw = apiRef;
        // Wait a frame so the restored scene is in place, then remember it as saved.
        setTimeout(async () => {
          const cur = current();
          lastSaved = cur.json;
          lastKey = keyOf(cur.elements, cur.appState, cur.files);
          if (doc.mermaid && !readOnly) await convertMermaid(doc.mermaid);
        }, 50);
      }, [apiRef]);
      return h(X.Excalidraw, {
        excalidrawAPI: setApi,
        initialData: initialWithLibrary,
        onChange,
        onLibraryChange: saveLibrary,
        viewModeEnabled: readOnly,
        name: bar.name,
        libraryReturnUrl: location.href,
        renderTopRightUI: () => h(TopBar),
        UIOptions: { canvasActions: { loadScene: !readOnly } },
      });
    }

    // Excalidraw reports the library as changed when it opens (it re-measures the text in it): save only real changes.
    const libraryKey = (items) => JSON.stringify(items, (k, v) => (k === 'baseline' || k === 'version' || k === 'versionNonce' || k === 'updated' ? undefined : v));
    let savedLibrary = null;
    const initialWithLibrary = api('library').then((d) => d.items, () => []).then((libraryItems) => {
      savedLibrary = libraryKey(libraryItems);
      return { ...initialData, libraryItems };
    });
    function saveLibrary(items) {
      const key = libraryKey(items);
      if (key === savedLibrary) return;
      savedLibrary = key;
      api('library', { items }).catch(() => toast('Could not save the library'));
    }

    // A Mermaid diagram sent from the Markdown Reader: turn it into shapes you can move and edit.
    async function convertMermaid(source) {
      toast('Turning the diagram into shapes…');
      try {
        // Text is measured while converting: the hand-drawn font must be there first.
        await document.fonts.load('20px Virgil').catch(() => {});
        const { parseMermaidToExcalidraw } = await import(MERMAID_LIB);
        const { elements, files } = await parseMermaidToExcalidraw(source, { themeVariables: { fontSize: '20px' } });
        const shapes = X.convertToExcalidrawElements(elements, { regenerateIds: true });
        excalidraw.updateScene({ elements: shapes });
        if (files) excalidraw.addFiles(Object.values(files));
        excalidraw.scrollToContent(shapes, { fitToContent: true });
        toast('Diagram ready: every box and arrow can be edited');
        lastSaved = '';   // force the first save
        lastKey = '';
        save();
      } catch (e) {
        toast('Could not convert the diagram: ' + e.message);
      }
    }

    // ctrl + S saves now (instead of Excalidraw's "save to file" dialog).
    window.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.code === 'KeyS' && !readOnly) {
        e.preventDefault();
        e.stopPropagation();
        save().then(() => { if (bar.status === 'saved') toast('Saved'); });
      }
    }, true);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') save(); });
    window.addEventListener('beforeunload', (e) => {
      if (!readOnly && (bar.status === 'dirty' || bar.status === 'saving' || bar.status === 'error')) { save(); e.preventDefault(); e.returnValue = ''; }
    });

    const root = $('#editor');
    root.innerHTML = '';
    ReactDOM.createRoot(root).render(h(App));
  }
})();
