(() => {
  'use strict';
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const STORE = 'services.selected';

  let services = [];
  let selected = null;
  try { selected = localStorage.getItem(STORE); } catch (e) {}
  let tab = 'run';
  let raw = '';          // log text of the selected service (Output tab)
  let offset = -1;
  let openMenu = null;

  // ---------------------------------------------------------------- api
  async function api(name, body) {
    const opts = body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {};
    const r = await fetch(`api/${name}`, opts);
    const data = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
    if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
    return data;
  }

  function toast(msg, err) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = `toast show${err ? ' err' : ''}`;
    clearTimeout(toast.t);
    toast.t = setTimeout(() => { t.className = 'toast'; }, err ? 5000 : 2200);
  }

  // ---------------------------------------------------------------- list
  const LABEL = { running: 'Running', starting: 'Starting…', busy: 'Working…', stopped: 'Stopped', failed: 'Failed', unknown: 'No status check' };
  const ICON = {
    play: '<svg viewBox="0 0 24 24"><path d="M7 5l12 7-12 7z"/></svg>',
    stop: '<svg viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>',
    restart: '<svg viewBox="0 0 24 24"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6"/></svg>',
    open: '<svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v5H5V6h5"/></svg>',
    bolt: '<svg viewBox="0 0 24 24"><path d="M13 3L5 14h6l-1 7 8-11h-6z"/></svg>',
    edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>',
    up: '<svg viewBox="0 0 24 24"><path d="M6 15l6-6 6 6"/></svg>',
    down: '<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>',
    folder: '<svg viewBox="0 0 24 24" style="width:13px;height:13px"><path d="M3 6h6l2 2h10v11H3z"/></svg>',
    plug: '<svg viewBox="0 0 24 24" style="width:13px;height:13px"><path d="M9 3v5M15 3v5M6 8h12v4a6 6 0 0 1-12 0zM12 18v3"/></svg>',
  };

  function card(s, i) {
    const up = s.status === 'running' || s.status === 'starting';
    const busy = !!s.job && s.job !== 'start';
    const short = (s.cwd || '').split('/').slice(-2).join('/');
    return `<article class="svc st-${s.status}${s.id === selected ? ' sel' : ''}" data-id="${esc(s.id)}">
      <div class="svc-head">
        <span class="dot${s.status === 'starting' || s.status === 'busy' ? ' pulse' : ''}"></span>
        <span class="svc-name">${esc(s.name)}</span>
        <span class="badge">${LABEL[s.status] || s.status}${s.job && s.job !== 'start' ? ` · ${esc(s.job)}` : ''}</span>
        <span class="spacer"></span>
        <button class="icon-btn" data-do="move" data-dir="up" title="Move up"${i === 0 ? ' disabled' : ''}>${ICON.up}</button>
        <button class="icon-btn" data-do="move" data-dir="down" title="Move down"${i === services.length - 1 ? ' disabled' : ''}>${ICON.down}</button>
      </div>
      <div class="svc-meta">
        <span title="${esc(s.cwd)}">${ICON.folder}<span class="path">${esc(short)}</span></span>
        ${s.port ? `<span>${ICON.plug}:${esc(s.port)}${s.port_open ? '' : ' (closed)'}</span>` : ''}
        <span>${s.kind === 'process' ? 'process' : 'detached'}${s.pid ? ` · pid ${s.pid}` : ''}</span>
      </div>
      <div class="svc-buttons">
        ${up
          ? `<button class="btn small stop" data-do="stop"${busy ? ' disabled' : ''}>${ICON.stop}Stop</button>`
          : `<button class="btn small go" data-do="start"${busy || !s.start ? ' disabled' : ''}>${ICON.play}Start</button>`}
        <button class="btn small" data-do="restart" title="Stop, then start"${busy || !s.start ? ' disabled' : ''}>${ICON.restart}Restart</button>
        ${s.url ? `<a class="btn small" href="${esc(s.url)}" target="_blank" rel="noopener"${s.status === 'running' ? '' : ' title="Not running"'}>${ICON.open}Open</a>` : ''}
        ${s.actions?.length ? `<span class="menu-wrap"><button class="btn small" data-do="menu">${ICON.bolt}Actions</button>${openMenu === s.id ? `<div class="menu">${s.actions.map((a, j) => `<button data-do="action" data-index="${j}">${esc(a.name)}<small>${esc(a.cmd)}</small></button>`).join('')}</div>` : ''}</span>` : ''}
        <span class="spacer"></span>
        <button class="icon-btn" data-do="edit" title="Edit">${ICON.edit}</button>
      </div>
    </article>`;
  }

  function renderList() {
    $('#list').innerHTML = services.length
      ? services.map(card).join('')
      : '<p class="empty">No service yet. Add one with <b>Add service</b>.</p>';
    renderHead();
  }

  async function loadList() {
    try {
      services = (await api('list')).services;
      if (!services.some((s) => s.id === selected)) select(services[0]?.id || null, true);
      renderList();
    } catch (e) {
      $('#list').innerHTML = `<p class="empty">Cannot reach the Dev Tools server: ${esc(e.message)}</p>`;
    }
  }

  // ---------------------------------------------------------------- actions
  $('#list').addEventListener('click', async (e) => {
    const el = e.target.closest('[data-do]');
    const article = e.target.closest('.svc');
    if (!article) return;
    const id = article.dataset.id;
    if (!el) { if (id !== selected) select(id); return; }
    if (el.tagName === 'A') return;
    e.stopPropagation();
    const s = services.find((x) => x.id === id);
    const what = el.dataset.do;
    if (what === 'menu') { openMenu = openMenu === id ? null : id; renderList(); return; }
    if (what === 'edit') { openEditor(s); return; }
    openMenu = null;
    if (id !== selected) select(id);
    try {
      if (what === 'move') await api('move', { id, dir: el.dataset.dir });
      else if (what === 'action') {
        await api('action', { id, index: Number(el.dataset.index) });
        setTab('run');
      } else {
        el.disabled = true;
        await api(what, { id });
        setTab('run');
        if (what !== 'move') toast(`${s.name}: ${what === 'stop' ? 'stopping' : what === 'start' ? 'starting' : 'restarting'}…`);
      }
    } catch (err) { toast(err.message, true); }
    loadList();
    pollLog();
  });
  document.addEventListener('click', (e) => {
    if (openMenu && !e.target.closest('.menu-wrap')) { openMenu = null; renderList(); }
  });

  // ---------------------------------------------------------------- console
  function select(id, quiet) {
    selected = id;
    try { if (id) localStorage.setItem(STORE, id); } catch (e) {}
    raw = ''; offset = -1;
    $('#out').innerHTML = '';
    if (tab === 'logs' && !current()?.logs) tab = 'run';
    setTab(tab, true);
    if (!quiet) renderList();
    pollLog();
  }
  const current = () => services.find((s) => s.id === selected);

  function renderHead() {
    const s = current();
    $('#c-name').textContent = s ? s.name : 'Pick a service';
    $('#c-sub').textContent = s ? (tab === 'run' ? '· commands run from Dev Tools' : `· ${s.logs}`) : '';
    $('#c-dot').className = `dot st-${s?.status || 'unknown'}`;
    $('#tab-logs').disabled = !s?.logs;
    $('#tab-logs').title = s?.logs ? `Run: ${s.logs}` : 'This service has no logs command (edit it to add one)';
  }

  function setTab(t, keep) {
    const changed = t !== tab;
    tab = t;
    document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === t));
    $('#refresh-logs').hidden = t !== 'logs';
    $('#clear').hidden = t !== 'run';
    renderHead();
    if (t === 'logs' && (changed || !keep)) loadServiceLogs();
    if (t === 'run' && changed) { raw = ''; offset = -1; pollLog(); }
  }
  document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
  $('#refresh-logs').addEventListener('click', loadServiceLogs);
  $('#clear').addEventListener('click', async () => {
    if (!selected) return;
    try { await api('clear-log', { id: selected }); raw = ''; offset = -1; draw(); } catch (e) { toast(e.message, true); }
  });

  async function loadServiceLogs() {
    const s = current();
    if (!s?.logs) return;
    $('#out').innerHTML = '<span class="ph">Running the logs command…</span>';
    try {
      const d = await api(`logs?id=${encodeURIComponent(s.id)}`);
      if (tab !== 'logs' || selected !== s.id) return;
      paint(d.text || '(no output)');
    } catch (e) { $('#out').innerHTML = `<span class="ph">${esc(e.message)}</span>`; }
  }

  let polling = false;
  async function pollLog() {
    if (!selected || tab !== 'run' || polling) return;
    polling = true;
    const id = selected;
    try {
      const d = await api(`log?id=${encodeURIComponent(id)}&offset=${offset}`);
      if (id === selected && tab === 'run') {
        if (d.size < offset) raw = '';            // cleared elsewhere
        if (offset < 0 || d.text) {
          raw = (raw + d.text).slice(-400000);
          offset = d.offset;
          draw();
        }
        offset = d.offset;
      }
    } catch (e) { /* the list shows the error */ }
    polling = false;
  }

  function draw() {
    if (!raw.trim()) {
      $('#out').innerHTML = '<span class="ph">No output yet. Start the service or run an action: what its commands print shows up here.</span>';
      return;
    }
    paint(raw.replace(/^\n+/, ''));
  }

  function paint(text) {
    const out = $('#out');
    const atBottom = out.scrollHeight - out.scrollTop - out.clientHeight < 40;
    out.innerHTML = ansi(text);
    if ($('#follow').checked || atBottom) out.scrollTop = out.scrollHeight;
  }

  // ANSI colours to HTML; cursor moves and other escapes are dropped, \r keeps the last rewrite of a line.
  const COLORS = ['#6e7781', '#ff7b72', '#3fb950', '#d29922', '#58a6ff', '#d2a8ff', '#39c5cf', '#d6dde6'];
  const BRIGHT = ['#8b949e', '#ffa198', '#56d364', '#e3b341', '#79c0ff', '#e2c5ff', '#56d4dd', '#ffffff'];
  function ansi(text) {
    text = text.split('\n').map((l) => { const parts = l.replace(/\r$/, '').split('\r'); return parts[parts.length - 1]; }).join('\n');
    let html = '', open = false, style = {};
    const re = /\x1b\[([0-9;?]*)([A-Za-z])|\x1b[()][A-Z0-9]|\x1b[=>]/g;
    let last = 0, m;
    const flush = (s) => { html += esc(s); };
    while ((m = re.exec(text))) {
      flush(text.slice(last, m.index));
      last = re.lastIndex;
      if (m[2] !== 'm') continue;
      for (const c of (m[1] || '0').split(';').map(Number)) {
        if (c === 0) style = {};
        else if (c === 1) style.b = true;
        else if (c === 2) style.d = true;
        else if (c === 22) { style.b = false; style.d = false; }
        else if (c >= 30 && c <= 37) style.c = COLORS[c - 30];
        else if (c >= 90 && c <= 97) style.c = BRIGHT[c - 90];
        else if (c === 39) delete style.c;
      }
      if (open) { html += '</span>'; open = false; }
      const css = [style.c && `color:${style.c}`, style.b && 'font-weight:600', style.d && 'opacity:.6'].filter(Boolean).join(';');
      if (css) { html += `<span style="${css}">`; open = true; }
    }
    flush(text.slice(last));
    if (open) html += '</span>';
    return html;
  }

  // ---------------------------------------------------------------- editor
  const dlg = $('#edit'), form = $('#edit-form');
  let editing = null;
  const KIND_HINT = {
    detached: 'The start command starts something in the background and exits (docker compose up -d). Stop runs the stop command; the port tells whether it runs.',
    process: 'The start command keeps running (npm run dev, php artisan queue:work). Dev Tools keeps it; Stop kills it. Its output streams into the Output tab.',
  };

  function actionRow(a = {}) {
    const row = document.createElement('div');
    row.className = 'action-row';
    row.innerHTML = `<input placeholder="Name" value="${esc(a.name)}"><input class="mono" placeholder="php artisan config:clear" value="${esc(a.cmd)}">
      <button type="button" class="icon-btn" title="Remove"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>`;
    row.querySelector('button').addEventListener('click', () => row.remove());
    $('#actions').append(row);
  }

  function openEditor(s) {
    editing = s || null;
    form.reset();
    $('#edit-title').textContent = s ? `Edit ${s.name}` : 'Add service';
    $('#delete').hidden = !s;
    $('#edit-error').textContent = '';
    $('#actions').innerHTML = '';
    const v = s || { kind: 'detached', cwd: '' };
    for (const k of ['name', 'kind', 'cwd', 'start', 'stop', 'logs', 'port', 'url']) form.elements[k].value = v[k] ?? '';
    (v.actions || []).forEach(actionRow);
    $('#kind-hint').textContent = KIND_HINT[form.elements.kind.value];
    dlg.showModal();
    form.elements.name.focus();
  }

  form.elements.kind.addEventListener('change', () => { $('#kind-hint').textContent = KIND_HINT[form.elements.kind.value]; });
  $('#add-action').addEventListener('click', () => actionRow());
  $('#add').addEventListener('click', () => openEditor(null));
  $('#cancel').addEventListener('click', () => dlg.close());

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const service = Object.fromEntries(['name', 'kind', 'cwd', 'start', 'stop', 'logs', 'port', 'url'].map((k) => [k, form.elements[k].value]));
    service.actions = [...document.querySelectorAll('.action-row')].map((r) => ({ name: r.children[0].value, cmd: r.children[1].value }));
    if (editing) service.id = editing.id;
    try {
      const saved = await api('save', { service });
      dlg.close();
      toast(`${saved.name} saved`);
      await loadList();
      select(saved.id);
    } catch (err) { $('#edit-error').textContent = err.message; }
  });

  $('#delete').addEventListener('click', async () => {
    if (!editing || !confirm(`Delete the service "${editing.name}"? Only its entry here and its output are removed, not the project.`)) return;
    try {
      await api('delete', { id: editing.id });
      dlg.close();
      toast(`${editing.name} deleted`);
      loadList();
    } catch (err) { $('#edit-error').textContent = err.message; }
  });

  // ---------------------------------------------------------------- theme + loop
  $('#theme').addEventListener('click', () => {
    const root = document.documentElement;
    const dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    root.dataset.theme = dark ? 'light' : 'dark';
    try { localStorage.setItem('devtools.theme', root.dataset.theme); } catch (e) {}
  });

  loadList().then(() => select(selected));
  setInterval(() => { if (!document.hidden && !dlg.open && !openMenu) loadList(); }, 2000);
  setInterval(() => { if (!document.hidden) pollLog(); }, 1000);
})();
