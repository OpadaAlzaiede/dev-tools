/* Read-only workflow viewer: the page inside an exported .html file (Export → HTML).

   The exported file inlines format.js, canvas.js, this file and viewer.css, plus the workflow itself:
     window.WF_DATA = { md, id, exported }
   Nothing here edits or saves: you read the flowchart, go inside groups, and read every box's details.

   Box tree (left) · flowchart (middle) · details of the selected box (right). The top bar buttons (or [ and ])
   hide / show the two side panes; the choice is kept in this browser.
   Double click a group: only its boxes. Double click another box: its details on a full page. Esc: back.
*/
(() => {
  'use strict';
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ICON = { team: '⚇', agent: '◉', action: '●', read: '☰', output: '❝', group: '▣', gate: '◆', question: '?', decision: '⬦', ref: '↗', root: '▶' };
  const KIND = { team: 'team', agent: 'agent', action: 'action', read: 'read', output: 'output', group: 'group', gate: 'gate', question: 'question', decision: 'decision', ref: 'ref' };

  const data = window.WF_DATA || {};
  const wf = WF.parse(data.md || '');
  delete wf.problems;
  const idx = WF.index(wf);
  const isRoot = (b) => b === wf.root;
  const S = { sel: wf.root.id, focus: null, page: null };
  const front = (k) => WF.frontValue(wf, k);

  // ---------------------------------------------------------------- page shell
  document.title = `${wf.root.title} · workflow`;
  document.body.innerHTML = `
    <header class="top">
      <div class="brand"><span class="logo">▣</span><div><strong>${esc(wf.root.title)}</strong><small>${esc(front('description'))}</small></div></div>
      <span class="spacer"></span>
      <span class="badge">Read only</span>
      <span class="meta">${esc(data.id ? data.id + '.md' : '')}${data.exported ? ' · exported ' + esc(new Date(data.exported).toLocaleString()) : ''}</span>
      <button class="icon pane-btn" id="toggle-left" data-pane="left" title="Hide / show the box tree ([)" aria-pressed="true"><svg viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M9.5 4.5v15"/></svg></button>
      <button class="icon pane-btn" id="toggle-right" data-pane="right" title="Hide / show the details ( ] )" aria-pressed="true"><svg viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M14.5 4.5v15"/></svg></button>
      <button class="icon" id="theme" title="Light / dark">◐</button>
    </header>
    <div class="body">
      <aside class="tree-pane"><div class="pane-title">Boxes</div><div class="tree" id="tree"></div></aside>
      <main class="center">
        <svg id="canvas"></svg>
        <nav class="crumbs" id="crumbs" hidden></nav>
        <div class="tools"><button data-z="in" title="Zoom in">+</button><button data-z="out" title="Zoom out">−</button><button data-z="fit" title="Fit (f)">⤢</button></div>
        <div class="legend">
          <span><i class="lg action"></i>action</span><span><i class="lg read"></i>read</span><span><i class="lg gate"></i>gate</span>
          <span><i class="lg output"></i>output</span><span><i class="lg question"></i>question</span><span><i class="lg decision"></i>decision</span><span><i class="lg ref"></i>ref</span><span><i class="lg guide"></i>guide</span><span><i class="lg goto"></i>go to</span>
          <span class="hint">Double click a box to go inside · Esc to come back · drag to pan · Ctrl + wheel to zoom</span>
        </div>
        <div class="page" id="page" hidden></div>
      </main>
      <aside class="side" id="side"></aside>
    </div>`;

  // ---------------------------------------------------------------- side panes (hide / show, kept per browser)
  const paneKey = (side) => 'wf-viewer.' + side;
  const paneOpen = (side) => { try { return localStorage.getItem(paneKey(side)) !== '0'; } catch (e) { return true; } };
  function setPane(side, open) {
    $('.body').classList.toggle('hide-' + side, !open);
    $('#toggle-' + side).setAttribute('aria-pressed', String(open));
    try { localStorage.setItem(paneKey(side), open ? '1' : '0'); } catch (e) { /* private window or a file:// page */ }
  }
  function togglePane(side) {
    setPane(side, $('.body').classList.contains('hide-' + side));
    if (!S.page) { canvas.render(wf, { selected: S.sel, focus: S.focus }); canvas.fit(); }
  }
  setPane('left', paneOpen('left'));
  setPane('right', paneOpen('right'));
  $$('.pane-btn').forEach((b) => { b.onclick = () => togglePane(b.dataset.pane); });

  // ---------------------------------------------------------------- theme
  const darkNow = () => { const t = document.documentElement.dataset.theme; return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches; };
  $('#theme').onclick = () => { document.documentElement.dataset.theme = darkNow() ? 'light' : 'dark'; draw(); };

  // ---------------------------------------------------------------- Markdown (marked + DOMPurify when online, a small fallback offline)
  let md = null;
  const load = (src) => new Promise((ok, fail) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = fail; document.head.appendChild(s); });
  const mdReady = Promise.all([
    load('https://cdnjs.cloudflare.com/ajax/libs/marked/12.0.2/marked.min.js'),
    load('https://cdnjs.cloudflare.com/ajax/libs/dompurify/3.1.6/purify.min.js'),
  ]).then(() => { md = (t) => DOMPurify.sanitize(marked.parse(t)); renderDetails(); }).catch(() => {});
  function inlineMd(t) {
    return esc(t).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  }
  function fallbackMd(t) {
    const out = [];
    let list = false;
    for (const line of t.split('\n')) {
      const li = line.match(/^\s*[-*]\s+(.*)$/);
      if (li) { if (!list) { out.push('<ul>'); list = true; } out.push(`<li>${inlineMd(li[1])}</li>`); continue; }
      if (list) { out.push('</ul>'); list = false; }
      if (line.trim()) out.push(`<p>${inlineMd(line)}</p>`);
    }
    if (list) out.push('</ul>');
    return out.join('');
  }
  const mdHtml = (t) => (md ? md(t) : fallbackMd(t));
  // "#box-id" in text becomes a link to that box
  function linkIds(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) if (/#[a-z0-9][\w-]*/.test(walker.currentNode.nodeValue) && !walker.currentNode.parentElement.closest('a')) nodes.push(walker.currentNode);
    for (const n of nodes) {
      const html = esc(n.nodeValue).replace(/#([a-z0-9][\w-]*)(\.[\w-]+)?/g, (m, id, out) => (idx.has(id) ? `<a href="#" data-box="${id}">#${id}${out || ''}</a>` : m));
      if (html === esc(n.nodeValue)) continue;
      const span = document.createElement('span');
      span.innerHTML = html;
      n.replaceWith(...span.childNodes);
    }
  }

  // ---------------------------------------------------------------- details of one box (read only)
  const kindOf = (b) => (isRoot(b) ? 'workflow' : KIND[b.type] || b.type);
  const boxLink = (id, label) => (idx.has(id) ? `<a href="#" data-box="${esc(id)}">${esc(label || idx.get(id).box.title)}</a>` : `<span class="missing">#${esc(id)}</span>`);
  const section = (title, body, cls = '') => (body ? `<section class="${cls}"><h3>${esc(title)}</h3>${body}</section>` : '');
  const list = (items, fn) => (items.length ? `<ul class="items">${items.map((x) => `<li>${fn(x)}</li>`).join('')}</ul>` : '');

  function facts(b) {
    if (b.type === 'team') return [`${WF.agents(wf).length} agents`];
    if (b.type === 'agent') return [b.meta.role === 'main' ? 'main agent' : 'subagent', b.meta.model, b.meta.effort && `effort ${b.meta.effort}`, WF.can(b).length && 'may ' + WF.can(b).join(', '), b.meta.parallel && `max ${b.meta.parallel} at once`, b.meta.verify === 'yes' && 'checks the work'].filter(Boolean);
    const eff = WF.effective(wf, b.id, idx);
    const f = [];
    const def = eff.agentBox;
    f.push(def ? (def.meta.role === 'main' ? 'main agent' : '⧉ ' + def.title) : eff.agent === 'main' ? 'main agent' : `⧉ ${eff.agent.replace(/^subagent\s*/, 'subagent ').trim()}`);
    if (eff.model) f.push(eff.model);
    if (eff.effort) f.push(`effort ${eff.effort}`);
    f.push(eff.strictness === 'guide' ? 'guide (tracked, not enforced)' : 'strict');
    if (b.type === 'gate') f.push(WF.checks(b).length ? 'check: ' + WF.checks(b).join(' + ') : 'no check');
    if (b.type === 'question') {
      f.push(b.options.length ? `${b.options.length} options` : 'free answer', 'user answer');
      if (b.meta.multiple === 'yes') f.push('pick many');
      if (b.meta.skippable === 'yes') f.push('can skip');
      if (b.meta.other === 'yes') f.push('other answers allowed');
    }
    if (b.type === 'decision') f.push(`${b.options.length} outcomes`, 'agent answer, no stop');
    if (b.type === 'output') f.push('tells you, no stop');
    if (b.type === 'read') f.push(`${b.sources.length} source${b.sources.length === 1 ? '' : 's'}`, 'read only');
    if (b.type === 'group' && !isRoot(b)) {
      f.push(`${b.children.length} boxes`, b.meta.mode === 'parallel' ? 'in parallel' : 'in order');
      if (b.meta.repeat) f.push('↻ ' + b.meta.repeat);
    }
    if (b.type === 'ref') f.push('uses ' + (b.meta.use || '?'));
    return f;
  }

  function detailsHtml(b, page) {
    const e = idx.get(b.id);
    const eff = WF.effective(wf, b.id, idx);
    const path = e.path.slice(1).map((a) => boxLink(a.id)).join(' › ');
    let h = `<div class="d-head"><span class="kind ${kindOf(b)}">${kindOf(b)}</span><span class="path">${path || (isRoot(b) ? esc((data.id || '') + '.md') : 'top level')}</span>`;
    if (!page && !isRoot(b)) h += `<button class="open" data-open="${esc(b.id)}" title="Open on a full page">⤢ Open</button>`;
    h += `</div><h2>${esc(b.title || 'Untitled')}</h2>`;
    if (isRoot(b) && front('description')) h += `<p class="desc">${esc(front('description'))}</p>`;
    h += `<div class="facts">${facts(b).map((x) => `<span>${esc(x)}</span>`).join('')}</div>`;

    const main = [], side = [];
    if (b.text.trim()) main.push(section(b.type === 'question' ? 'Question details' : b.type === 'decision' ? 'How to decide' : b.type === 'output' ? 'What to tell you' : 'Instructions', `<div class="md">${mdHtml(b.text)}</div>`));
    if (b.type === 'question') {
      main.push(section('Options', b.options.length ? `<ol class="options">${b.options.map((o) => `<li class="${o.recommended ? 'rec' : ''}"><strong>${o.recommended ? '★ ' : ''}${esc(o.label)}</strong>${o.desc ? `<span>${inlineMd(o.desc)}</span>` : ''}${o.recommended ? '<em>recommended</em>' : ''}</li>`).join('')}<li class="builtin"><strong>${esc(WF.EXPLAIN_OPTION.label)}</strong><span>${esc(WF.EXPLAIN_OPTION.desc)}</span><em>always offered</em></li></ol>` : '<p class="none">No options: a free text answer.</p>'));
    }
    if (b.type === 'decision') {
      main.push(section('Outcomes', b.options.length ? `<ol class="options">${b.options.map((o) => `<li class="${o.recommended ? 'rec' : ''}"><strong>${o.recommended ? '★ ' : ''}${esc(o.label)}</strong>${o.desc ? `<span>${inlineMd(o.desc)}</span>` : ''}${o.recommended ? '<em>usual</em>' : ''}</li>`).join('')}</ol>` : '<p class="none">No outcomes yet.</p>'));
    }
    if (WF.isChoice(b.type) && b.children.length) {
      main.push(section('Branches', `<ul class="branches">${b.options.map((o) => {
        const br = b.children.find((c) => (c.meta.option || '').toLowerCase() === o.label.toLowerCase());
        return `<li><strong>${esc(o.label)}</strong> → ${br ? boxLink(br.id) : '<span class="none">goes straight on</span>'}</li>`;
      }).join('')}</ul><p class="none">All branches join again; the run goes on after the ${b.type}.</p>`));
    }
    if (e.parent && WF.isChoice(e.parent.type) && b.meta.option) main.push(section('Branch', `<p>Runs when ${boxLink(e.parent.id)} ${e.parent.type === 'decision' ? 'ends in' : 'gets the answer'} <strong>${esc(b.meta.option)}</strong>, then the run goes on after the ${e.parent.type}.</p>`));
    if (b.type === 'read') main.push(section('Sources', list(b.sources, (x) => (x.kind === 'other' ? inlineMd(x.value) : `<span class="tag">${esc(x.kind)}</span> <code>${esc(x.value)}</code>`)) || '<p class="none">None</p>'));
    // the team and its agents
    const runs = (a) => { const out = []; WF.walk(wf.root, (x) => { if (WF.FLOW_TYPES.includes(x.type) && !isRoot(x) && WF.effective(wf, x.id, idx).agentBox === a) out.push(x); }); return out; };
    if (b.type === 'team') main.push(section('Agents', `<ol class="kids">${WF.agents(wf).map((a) => `<li><span class="ico agent">${ICON.agent}</span>${boxLink(a.id)}<small>${a.meta.role === 'main' ? 'main agent' : 'subagent'}${a.meta.model ? ' · ' + esc(a.meta.model) : ''} · ${runs(a).length} boxes</small></li>`).join('')}</ol>`));
    if (b.type === 'agent') {
      main.push(section('Tools', list(b.tools, (x) => (x.kind === 'other' ? inlineMd(x.value) : `<span class="tag">${esc(x.kind)}</span> <code>${esc(x.value)}</code>`))));
      main.push(section('Delegation', list(b.delegation, inlineMd)));
      main.push(section('Hand-off', list(b.handoff, inlineMd)));
      const r = runs(b);
      main.push(section('Boxes it runs', r.length ? `<ol class="kids">${r.map((x) => `<li><span class="ico ${x.type}">${ICON[x.type]}</span>${boxLink(x.id)}<small>${esc(x.type)}</small></li>`).join('')}</ol>` : '<p class="none">None.</p>'));
    }
    if (isRoot(b) && WF.teamOf(wf)) side.push(section('Team', `<ol class="kids">${WF.agents(wf).map((a) => `<li><span class="ico agent">${ICON.agent}</span>${boxLink(a.id)}<small>${a.meta.role === 'main' ? 'main' : 'subagent'}</small></li>`).join('')}</ol>`));
    if (b.type === 'group' && b.children.length) {
      main.push(section(isRoot(b) ? 'Boxes' : 'Inside this group', `<ol class="kids">${b.children.filter((c) => c.type !== 'team').map((c) => `<li><span class="ico ${c.type}">${ICON[c.type]}</span>${boxLink(c.id)}<small>${esc(c.type)}</small></li>`).join('')}</ol>`));
    }
    main.push(section('Done when', list(b.done, inlineMd)));
    main.push(section('Inputs', list(b.inputs, (x) => `<code>${esc(x.name)}</code> ${inlineMd(x.text)}`)));
    const outs = [...b.outputs];
    if (b.type === 'question' && !outs.some((o) => o.name === 'answer')) outs.push({ name: 'answer', text: 'The answer (always there for a question)' });
    if (b.type === 'decision' && !outs.some((o) => o.name === 'outcome')) outs.push({ name: 'outcome', text: 'The outcome picked (always there for a decision)' });
    if (b.type === 'read' && !outs.some((o) => o.name === 'notes')) outs.push({ name: 'notes', text: 'What it found (always there for a read box)' });
    main.push(section('Outputs', list(outs, (x) => `<code>#${esc(b.id)}.${esc(x.name)}</code> ${inlineMd(x.text)}`)));
    main.push(section('Go to', list(b.goto, (g) => `→ ${boxLink(g.target)}${g.when ? ` <span class="when">when ${inlineMd(g.when)}</span>` : ''}`)));

    // rules: own, then inherited (cancelled ones struck through)
    const own = eff.rules.filter((r) => r.from === b.id), inh = eff.rules.filter((r) => r.from !== b.id);
    const rule = (r) => `<li class="${r.cancelled ? 'off' : ''}"><span class="rid">${esc(r.id || '?')}</span><span>${inlineMd(r.text)}${r.from !== b.id ? `<small>from ${boxLink(r.from, isRoot(idx.get(r.from).box) ? 'the workflow' : null)}${r.cancelled ? ` · cancelled in ${boxLink(r.cancelled.by)}${r.cancelled.reason ? ': ' + esc(r.cancelled.reason) : ''}` : ''}</small>` : ''}</span></li>`;
    if (own.length || inh.length) {
      side.push(section('Strict rules', `${own.length ? `<ul class="rules">${own.map(rule).join('')}</ul>` : ''}${inh.length ? `<div class="sub">Inherited (${inh.length})</div><ul class="rules">${inh.map(rule).join('')}</ul>` : ''}`));
    }
    side.push(section('Extra notes', list(b.notes, inlineMd)));
    side.push(section('References', list(b.refs, (x) => (x.kind === 'other' ? inlineMd(x.value) : `<span class="tag">${esc(x.kind)}</span> <code>${esc(x.value)}</code>`))));
    if (b.type === 'ref') side.push(section('Shared block', `<p>Uses the workflow <code>${esc(b.meta.use || '?')}</code>. Its boxes are in that workflow's own file, not in this export.</p>`));
    if (!isRoot(b)) side.push(section('Id', `<code>#${esc(b.id)}</code>`));

    const body = page
      ? `<div class="cols"><div>${main.join('')}</div><div>${side.join('')}</div></div>`
      : main.join('') + side.join('');
    return h + body;
  }

  // ---------------------------------------------------------------- focus and selection
  const topBox = () => (S.focus && idx.get(S.focus)?.box) || wf.root;
  const inTop = (id) => { const e = idx.get(id), t = topBox(); return !!e && (id === t.id || e.path.includes(t)); };
  function select(id, o = {}) {
    if (!idx.has(id)) return;
    if (!inTop(id)) S.focus = null; // outside the group in focus: show the whole workflow
    S.sel = id;
    if (S.page && id !== S.page) S.page = idx.get(id).box === wf.root ? null : id;
    draw();
    if (o.reveal !== false && !S.page) canvas.reveal(id);
    const row = $(`#tree [data-id="${CSS.escape(id)}"]`);
    if (row) row.scrollIntoView({ block: 'nearest' });
  }
  function enter(id) {
    const b = idx.get(id)?.box;
    if (!b || isRoot(b)) return;
    if (b.type === 'group') { S.focus = id; S.sel = id; S.page = null; wf.layout.collapsed = (wf.layout.collapsed || []).filter((c) => c !== id); }
    else { S.page = id; S.sel = id; }
    draw();
  }
  function up() {
    if (S.page) { S.page = null; draw(); canvas.reveal(S.sel); return; }
    if (!S.focus) return;
    const e = idx.get(S.focus);
    S.sel = S.focus;
    S.focus = e.parent && !isRoot(e.parent) ? e.parent.id : null;
    draw();
  }

  // ---------------------------------------------------------------- drawing
  const canvas = WFCanvas.create($('#canvas'), {
    readOnly: true,
    onSelect: (id) => select(id || topBox().id, { reveal: false }),
    onMove: () => {},
    onToggle: (id) => { const s = new Set(wf.layout.collapsed || []); if (s.has(id)) s.delete(id); else s.add(id); wf.layout.collapsed = [...s]; draw(); },
    onEnter: enter,
    onUp: up,
  });

  function renderTree() {
    const folded = new Set(wf.layout.collapsed || []);
    const rec = (b) => {
      const kids = b.children.length && !isRoot(b);
      let s = `<li><div class="row${b.id === S.sel ? ' sel' : ''}" data-id="${esc(b.id)}">`
        + (kids ? `<button class="chev${folded.has(b.id) ? ' folded' : ''}" data-fold="${esc(b.id)}">▾</button>` : '<span class="chev"></span>')
        + `<span class="ico ${isRoot(b) ? 'root' : b.type}">${ICON[isRoot(b) ? 'root' : b.type]}</span><span class="t">${esc(b.title || 'Untitled')}</span></div>`;
      if (b.children.length && (isRoot(b) || !folded.has(b.id))) s += `<ul>${b.children.map(rec).join('')}</ul>`;
      return s + '</li>';
    };
    $('#tree').innerHTML = `<ul class="root">${rec(wf.root)}</ul>`;
  }
  function renderCrumbs() {
    const id = S.page || S.focus;
    const el = $('#crumbs');
    if (!id) { el.hidden = true; return; }
    const e = idx.get(id);
    el.innerHTML = `<button class="up" data-up title="Back (Esc)">↑</button>` + [...e.path, e.box].map((b, i) => (i ? '<span class="sep">›</span>' : '')
      + (b === e.box ? `<strong>${esc(b.title)}</strong>` : `<a href="#" data-crumb="${esc(b.id)}">${isRoot(b) ? '⌂ ' : ''}${esc(b.title)}</a>`)).join('');
    el.hidden = false;
  }
  function renderDetails() {
    const side = $('#side');
    side.innerHTML = detailsHtml(idx.get(S.sel).box, false);
    linkIds(side);
    const page = $('#page');
    page.hidden = !S.page;
    if (S.page) {
      const e = idx.get(S.page), sib = e.parent.children, i = sib.indexOf(e.box);
      const nav = (x, dir) => (x ? `<a href="#" class="nav" data-page="${esc(x.id)}">${dir === 'prev' ? '← ' : ''}${esc(x.title)}${dir === 'next' ? ' →' : ''}</a>` : '<span></span>');
      page.innerHTML = `<div class="page-in"><div class="pnav">${nav(sib[i - 1], 'prev')}<span class="pos">${i + 1} of ${sib.length} in “${esc(e.parent.title)}”</span>${nav(sib[i + 1], 'next')}</div>${detailsHtml(e.box, true)}</div>`;
      linkIds(page);
    }
    document.body.classList.toggle('paging', !!S.page);
  }
  function draw() {
    renderTree(); renderCrumbs(); renderDetails();
    if (!S.page) canvas.render(wf, { selected: S.sel, focus: S.focus });
  }

  // ---------------------------------------------------------------- events
  document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-box], [data-crumb], [data-page], [data-open], [data-up], [data-fold], [data-z]');
    if (!a) return;
    e.preventDefault();
    if (a.dataset.z) return a.dataset.z === 'fit' ? canvas.fit() : canvas.zoomBy(a.dataset.z === 'in' ? 1.2 : 1 / 1.2);
    if (a.dataset.fold) { const s = new Set(wf.layout.collapsed || []); if (s.has(a.dataset.fold)) s.delete(a.dataset.fold); else s.add(a.dataset.fold); wf.layout.collapsed = [...s]; return draw(); }
    if ('up' in a.dataset) return up();
    if (a.dataset.open) return enter(a.dataset.open);
    if (a.dataset.page) { S.page = a.dataset.page; S.sel = a.dataset.page; return draw(); }
    if (a.dataset.crumb) { const b = idx.get(a.dataset.crumb).box; S.page = null; S.focus = isRoot(b) ? null : b.id; S.sel = b.id; return draw(); }
    const b = idx.get(a.dataset.box).box;
    if (S.page && !isRoot(b) && b.type !== 'group') { S.page = b.id; S.sel = b.id; return draw(); }
    S.page = null;
    select(b.id);
  });
  // tree: click selects, double click goes inside (counted here: the click redraws the tree)
  let last = { id: null, t: 0 };
  $('#tree').addEventListener('click', (e) => {
    const r = e.target.closest('.row');
    if (!r || e.target.closest('[data-fold]')) return;
    const now = Date.now(), twice = last.id === r.dataset.id && now - last.t < 450;
    last = twice ? { id: null, t: 0 } : { id: r.dataset.id, t: now };
    if (twice) enter(r.dataset.id); else select(r.dataset.id);
  });
  document.addEventListener('keydown', (e) => {
    if (e.target.closest && e.target.closest('input, textarea')) return;
    if (e.key === 'Escape') up();
    if (e.key === 'f' && !S.page) canvas.fit();
    if (e.key === '[') togglePane('left');
    if (e.key === ']') togglePane('right');
    if (e.key === 'Enter' && S.sel && !isRoot(idx.get(S.sel).box)) enter(S.sel);
  });
  addEventListener('resize', () => { if (!S.page) canvas.render(wf, { selected: S.sel, focus: S.focus }); });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', draw);

  draw();
  mdReady.then(() => {});
})();
