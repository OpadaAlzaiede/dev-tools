/* Dev Tools repo switcher: one active repo for every app.

   <link rel="stylesheet" href="/shared/repo-switcher.css">
   <div id="repo-switcher"></div>
   <script src="/shared/repo-switcher.js"></script>
   DevToolsRepos.mount(document.getElementById('repo-switcher'), { onChange(repo) { ... } });

   onChange runs after you switch repo here, and when the tab comes back into view and another tab
   switched it meanwhile. Without onChange the page reloads. DevToolsRepos.ready resolves to the
   active repo once loaded.
*/
(() => {
  'use strict';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ICON = {
    repo: '<svg viewBox="0 0 24 24"><path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h11"/></svg>',
    tree: '<svg viewBox="0 0 24 24"><circle cx="6" cy="6" r="2"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="8" r="2"/><path d="M6 8v8M18 10c0 4-6 3-10 6"/></svg>',
    chev: '<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="M5 12l5 5 9-10"/></svg>',
    branch: '<svg viewBox="0 0 24 24"><circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="7" r="2"/><path d="M6 7v10M18 9a6 6 0 0 1-6 6H6"/></svg>',
    x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  };

  async function call(url, body) {
    const res = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || res.statusText);
    return data;
  }

  let resolveReady;
  const api = {
    data: null,
    active: null,
    ready: new Promise((r) => { resolveReady = r; }),
    mount,
  };
  window.DevToolsRepos = api;

  function mount(el, opts = {}) {
    const onChange = opts.onChange || (() => location.reload());
    el.classList.add('dt-repos');
    el.innerHTML = `<button type="button" class="dt-repos-btn" aria-haspopup="true"></button><div class="dt-repos-menu" hidden></div>`;
    const btn = el.querySelector('.dt-repos-btn');
    const menu = el.querySelector('.dt-repos-menu');

    function renderButton() {
      const a = api.active;
      btn.title = a ? `Active repo: ${a.path}` : 'Pick a repo';
      btn.innerHTML = a
        ? `${a.parent ? ICON.tree : ICON.repo}<span class="dt-name">${esc(a.parent ? `${parentName(a)} · ${a.name}` : a.name)}</span>${a.branch ? `<span class="dt-branch">${ICON.branch}${esc(a.branch)}</span>` : ''}${ICON.chev}`
        : `${ICON.repo}<span class="dt-name">Pick a repo</span>${ICON.chev}`;
    }
    const parentName = (r) => (api.data.repos.find((p) => p.id === r.parent) || {}).name || '';

    function renderMenu(error = '') {
      const rows = api.data.repos.map((r) => `
        <div class="dt-row${r.id === api.data.active ? ' active' : ''}${r.parent ? ' wt' : ''}${r.exists ? '' : ' missing'}" data-id="${esc(r.id)}" title="${esc(r.path)}">
          <span class="dt-ic">${r.id === api.data.active ? ICON.check : r.parent ? ICON.tree : ICON.repo}</span>
          <span class="dt-main"><span class="dt-title">${esc(r.name)}</span><span class="dt-sub">${r.exists ? esc(r.branch || (r.detached ? 'detached HEAD' : '')) : 'folder missing'}</span></span>
          ${r.parent ? '' : `<button type="button" class="dt-remove" data-remove="${esc(r.id)}" title="Remove from the list (the folder is not touched)">${ICON.x}</button>`}
        </div>`).join('');
      menu.innerHTML = `
        <div class="dt-head">Active repo <small>every Dev Tools app reads from it</small></div>
        <div class="dt-list">${rows || '<div class="dt-empty">No repo yet: add one below.</div>'}</div>
        <form class="dt-add">
          <div class="dt-head">Add a repo</div>
          <input name="path" placeholder="Folder path, e.g. /home/me/code/shop" autocomplete="off" required>
          <div class="dt-add-row"><input name="name" placeholder="Name (optional)" autocomplete="off"><button type="submit">Add</button></div>
          <div class="dt-error">${esc(error)}</div>
        </form>`;
    }

    async function load() {
      api.data = await call('/api/repos');
      api.active = api.data.repos.find((r) => r.id === api.data.active) || null;
      renderButton();
      return api.active;
    }

    function open(show) {
      menu.hidden = !show;
      btn.classList.toggle('open', show);
      if (show) renderMenu();
    }

    btn.addEventListener('click', () => open(menu.hidden));
    document.addEventListener('click', (e) => { if (!el.contains(e.target)) open(false); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) open(false); });

    menu.addEventListener('click', async (e) => {
      const rm = e.target.closest('[data-remove]');
      if (rm) {
        e.stopPropagation();
        const r = api.data.repos.find((x) => x.id === rm.dataset.remove);
        if (!confirm(`Remove "${r.name}" from the Dev Tools list?\n\nThe folder itself is not touched.`)) return;
        try { await call('/api/repos/remove', { id: r.id }); } catch (err) { return renderMenu(err.message); }
        const before = api.active && api.active.id;
        await load(); renderMenu();
        if ((api.active && api.active.id) !== before) { open(false); onChange(api.active); }
        return;
      }
      const row = e.target.closest('.dt-row');
      if (!row || row.classList.contains('missing') || row.dataset.id === api.data.active) return;
      try { await call('/api/repos/active', { id: row.dataset.id }); } catch (err) { return renderMenu(err.message); }
      await load();
      open(false);
      onChange(api.active);
    });

    menu.addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target;
      const btnAdd = f.querySelector('button');
      btnAdd.disabled = true;
      try {
        await call('/api/repos/add', { path: f.path.value, name: f.name.value });
      } catch (err) {
        btnAdd.disabled = false;
        return renderMenu(err.message);
      }
      await load();
      open(false);
      onChange(api.active);
    });

    // Another tab may have switched the repo while this one was hidden.
    document.addEventListener('visibilitychange', async () => {
      if (document.visibilityState !== 'visible' || !api.active) return;
      const before = api.active.id;
      try { await load(); } catch (e) { return; }
      if (api.active.id !== before) onChange(api.active);
    });

    load().then(resolveReady).catch((e) => {
      btn.innerHTML = `${ICON.repo}<span class="dt-name">Repos unavailable</span>`;
      btn.title = e.message;
      resolveReady(null);
    });
    return api;
  }
})();
