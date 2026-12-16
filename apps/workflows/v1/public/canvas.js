/* Workflow canvas: lays the box tree out as a flowchart and draws it in SVG.

   const c = WFCanvas.create(svg, { onSelect(id), onMove(id, {x, y}), onToggle(id), onEnter(id), onUp(), readOnly });
   c.render(wf, { selected, problems: Map id -> [problem], refs: Map workflowId -> summary })
   c.fit()  c.zoomBy(f)  c.reveal(id)
   c.exportSvg() -> standalone SVG text (current colours)

   Layout: a sequence group stacks its boxes top to bottom, a parallel group puts them side by side, every
   group wraps its boxes. A box you dragged keeps its spot (wf.layout.pinned[id], relative to its group).
   Arrows: sequence (solid), "Go to" (dashed, with its condition), repeat (loop on the group's left side).
   A question is a diamond. The boxes inside it are its branches (`option: <label>`): one lane per option, side
   by side, each labelled with its option; an option with no branch is an empty lane. The lanes join below.

   Style (WFCanvas.setStyle, kept by the app per browser): arrow shape (curved, square corners, rounded corners),
   whether arrows go around boxes (an orthogonal route on a grid made from the boxes' edges), line width, spacing.
*/
(() => {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const LEAF_W = 236, PAD = 18, HEAD = 42, PILL_H = 30;
  const DIA_W = 300, DIA_H = 132; // a question is a diamond; its branches hang below it
  let GAP_Y = 40, GAP_X = 30, LANE_GAP = 64, JOIN_GAP = 34; // set by the spacing style

  // ---------------------------------------------------------------- style
  const STYLE_DEFAULT = { arrows: 'rounded', avoid: true, width: 'normal', spacing: 'normal' };
  const STYLE_VALUES = { arrows: ['rounded', 'square', 'curved'], avoid: [true, false], width: ['thin', 'normal', 'bold'], spacing: ['compact', 'normal', 'roomy'] };
  let STYLE = { ...STYLE_DEFAULT };
  function setStyle(st) {
    STYLE = { ...STYLE_DEFAULT };
    for (const k of Object.keys(STYLE_VALUES)) if (st && STYLE_VALUES[k].includes(st[k])) STYLE[k] = st[k];
    const f = { compact: 0.7, normal: 1, roomy: 1.4 }[STYLE.spacing];
    GAP_Y = Math.round(40 * f); GAP_X = Math.round(30 * f); LANE_GAP = Math.round(64 * f); JOIN_GAP = Math.round(34 * f);
    return { ...STYLE };
  }
  const lineW = (base = 1.5) => base * { thin: 0.75, normal: 1, bold: 1.5 }[STYLE.width];

  // an orthogonal polyline as a path: square corners, or rounded with radius r (kept within half of each segment)
  function polyPath(pts, r) {
    const p = pts.filter((q, i) => i === 0 || Math.abs(q.x - pts[i - 1].x) > 0.5 || Math.abs(q.y - pts[i - 1].y) > 0.5);
    let d = `M${p[0].x} ${p[0].y}`;
    for (let i = 1; i < p.length - 1; i++) {
      const a = p[i - 1], c = p[i], b = p[i + 1];
      const l1 = Math.hypot(c.x - a.x, c.y - a.y), l2 = Math.hypot(b.x - c.x, b.y - c.y);
      const rr = Math.min(r, l1 / 2, l2 / 2);
      if (rr < 0.5) { d += `L${c.x} ${c.y}`; continue; }
      d += `L${c.x + (a.x - c.x) / l1 * rr} ${c.y + (a.y - c.y) / l1 * rr}Q${c.x} ${c.y} ${c.x + (b.x - c.x) / l2 * rr} ${c.y + (b.y - c.y) / l2 * rr}`;
    }
    const z = p[p.length - 1];
    return d + `L${z.x} ${z.y}`;
  }
  const cornerR = () => (STYLE.arrows === 'square' ? 0 : STYLE.arrows === 'curved' ? 22 : 8);

  // Arrows around boxes: obstacles are rectangles (padded); the route runs on a grid of their edges and the
  // gaps between them, A* with a cost for every bend and for sharing a stretch with an earlier route.
  function makeRouter(rects, bounds) {
    const M = 10; // clearance around a box
    const P = rects.map((r) => ({ x1: r.x - M, y1: r.y - M, x2: r.x + r.w + M, y2: r.y + r.h + M, owner: r.owner }));
    const used = new Map();
    const inside = (x, y, skip) => P.some((q) => !skip.has(q.owner) && x > q.x1 + 0.01 && x < q.x2 - 0.01 && y > q.y1 + 0.01 && y < q.y2 - 0.01);
    const segHits = (a, b, skip) => P.some((q) => !skip.has(q.owner)
      && Math.max(a.x, b.x) > q.x1 + 0.01 && Math.min(a.x, b.x) < q.x2 - 0.01 && Math.max(a.y, b.y) > q.y1 + 0.01 && Math.min(a.y, b.y) < q.y2 - 0.01);
    const lines = (vals) => {
      const v = [...new Set(vals.map((x) => Math.round(x)))].sort((a, b) => a - b);
      const out = [];
      for (let i = 0; i < v.length; i++) { out.push(v[i]); if (i + 1 < v.length && v[i + 1] - v[i] > 24) out.push(Math.round((v[i] + v[i + 1]) / 2)); }
      return out;
    };
    function route(s, t, skip, sDir, tDir) {
      const xs = lines([...P.flatMap((q) => [q.x1, q.x2]), s.x, t.x, bounds.x1, bounds.x2]);
      const ys = lines([...P.flatMap((q) => [q.y1, q.y2]), s.y, t.y, bounds.y1, bounds.y2]);
      const W = xs.length, H = ys.length;
      const si = xs.indexOf(Math.round(s.x)), sj = ys.indexOf(Math.round(s.y)), ti = xs.indexOf(Math.round(t.x)), tj = ys.indexOf(Math.round(t.y));
      if (si < 0 || sj < 0 || ti < 0 || tj < 0) return null;
      const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1]; // right, down, left, up
      const BEND = 60, SHARE = 40;
      const key = (i, j, d) => (j * W + i) * 4 + d;
      const g = new Float64Array(W * H * 4).fill(Infinity), prev = new Int32Array(W * H * 4).fill(-1);
      const heap = [];
      const push = (f, k) => { heap.push([f, k]); let i = heap.length - 1; while (i > 0) { const pa = (i - 1) >> 1; if (heap[pa][0] <= heap[i][0]) break; [heap[pa], heap[i]] = [heap[i], heap[pa]]; i = pa; } };
      const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
      const h = (i, j) => Math.abs(xs[i] - xs[ti]) + Math.abs(ys[j] - ys[tj]);
      const k0 = key(si, sj, sDir);
      g[k0] = 0; push(h(si, sj), k0);
      let end = -1;
      while (heap.length) {
        const [, k] = pop();
        const d = k % 4, cell = (k - d) / 4, i = cell % W, j = (cell - i) / W;
        if (i === ti && j === tj) { end = k; break; }
        for (let nd = 0; nd < 4; nd++) {
          if (nd === (d + 2) % 4) continue; // no U-turn in place
          const ni = i + DX[nd], nj = j + DY[nd];
          if (ni < 0 || nj < 0 || ni >= W || nj >= H) continue;
          const mx = (xs[i] + xs[ni]) / 2, my = (ys[j] + ys[nj]) / 2;
          if (inside(mx, my, skip) || inside(xs[ni], ys[nj], skip)) continue;
          const len = Math.abs(xs[ni] - xs[i]) + Math.abs(ys[nj] - ys[j]);
          const ek = Math.min(j * W + i, nj * W + ni) + ':' + Math.max(j * W + i, nj * W + ni);
          let cost = g[k] + len + (nd !== d ? BEND : 0) + (used.get(ek) || 0) * SHARE;
          if (ni === ti && nj === tj && tDir != null && nd === (tDir + 2) % 4) cost += 3 * BEND; // never arrive backwards
          const nk = key(ni, nj, nd);
          if (cost < g[nk]) { g[nk] = cost; prev[nk] = k; push(cost + h(ni, nj), nk); }
        }
      }
      if (end < 0) return null;
      const pts = [];
      const cells = [];
      for (let k = end; k >= 0; k = prev[k]) { const d = k % 4, cell = (k - d) / 4; cells.push(cell); pts.push({ x: xs[cell % W], y: ys[(cell - cell % W) / W] }); }
      for (let n = 1; n < cells.length; n++) { const ek = Math.min(cells[n], cells[n - 1]) + ':' + Math.max(cells[n], cells[n - 1]); used.set(ek, (used.get(ek) || 0) + 1); }
      pts.reverse();
      return pts.filter((q, n) => n === 0 || n === pts.length - 1 || !((pts[n - 1].x === q.x && q.x === pts[n + 1].x) || (pts[n - 1].y === q.y && q.y === pts[n + 1].y)));
    }
    return { route, segHits, clear: (pts, skip) => pts.every((q, n) => n === 0 || !segHits(pts[n - 1], q, skip)) };
  }
  const FONT = '"Inter", system-ui, sans-serif';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const ctx = document.createElement('canvas').getContext('2d');
  function textW(s, size = 13, weight = 600) { ctx.font = `${weight} ${size}px ${FONT}`; return ctx.measureText(s).width; }
  function wrap(s, maxW, maxLines, size = 13, weight = 600) {
    const words = String(s || 'Untitled').split(/\s+/);
    const lines = [];
    let cur = '';
    for (const w of words) {
      const t = cur ? cur + ' ' + w : w;
      if (textW(t, size, weight) <= maxW || !cur) cur = t; else { lines.push(cur); cur = w; }
    }
    if (cur) lines.push(cur);
    if (lines.length > maxLines) {
      const keep = lines.slice(0, maxLines);
      let last = keep[maxLines - 1] + ' ' + lines.slice(maxLines).join(' ');
      while (last.length > 1 && textW(last + '…', size, weight) > maxW) last = last.slice(0, -1);
      keep[maxLines - 1] = last.trimEnd() + '…';
      return keep;
    }
    return lines.map((l) => { let x = l; while (x.length > 1 && textW(x, size, weight) > maxW) x = x.slice(0, -1); return x === l ? l : x + '…'; });
  }
  const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

  function colors() {
    const cs = getComputedStyle(document.documentElement);
    const v = (n, d) => cs.getPropertyValue(n).trim() || d;
    return {
      bg: v('--bg', '#f3f5f9'), card: v('--card', '#fff'), border: v('--border', '#dde3ec'), text: v('--text', '#1f2328'),
      soft: v('--text-soft', '#59636e'), faint: v('--text-faint', '#8b949e'), accent: v('--accent', '#0f8b8d'),
      accentSoft: v('--accent-soft', 'rgba(15,139,141,.12)'), group: v('--group-bg', 'rgba(0,0,0,.025)'), head: v('--group-head', 'rgba(0,0,0,.04)'),
      gate: v('--gate', '#c4790a'), gateSoft: v('--gate-soft', 'rgba(196,121,10,.12)'), goto: v('--goto', '#d9480f'),
      ref: v('--ref', '#7048e8'), question: v('--question', '#1f6feb'), decision: v('--decision', '#0a7f86'), read: v('--read', '#1a7f37'), output: v('--output', '#bf3989'), danger: v('--danger', '#cf222e'), chip: v('--chip', 'rgba(0,0,0,.05)'),
    };
  }

  // ---------------------------------------------------------------- layout
  const inFlow = (b) => b.type !== 'team'; // the team is the workflow's agents, not a step of the flow

  function layout(wf, pinnedOverride, focus) {
    const collapsed = new Set(wf.layout.collapsed || []);
    const pinned = { ...(wf.layout.pinned || {}), ...(pinnedOverride || {}) };
    const idx = WF.index(wf);
    // focus: draw only what is inside that group, as if it were the whole workflow
    const top = (focus && idx.get(focus) && idx.get(focus).box.type === 'group' && idx.get(focus).box) || wf.root;
    const nodes = new Map();

    function chipsFor(box) {
      const eff = WF.effective(wf, box.id, idx);
      const chips = [];
      if (box.type === 'gate') {
        const cs = WF.checks(box);
        if (!cs.length) chips.push({ t: 'no check', k: 'gate' });
        for (const c of cs) chips.push({ t: { auto: '⚙ auto', subagent: '◎ agent check', human: '✋ you' }[c] || c, k: 'gate' });
      }
      if (box.type === 'ref') chips.push({ t: '↗ ' + (box.meta.use || '?'), k: 'ref' });
      if (box.type === 'read') chips.push({ t: box.sources.length ? `${box.sources.length} source${box.sources.length > 1 ? 's' : ''}` : 'no sources', k: 'read' }, { t: 'read only', k: 'read' });
      if (box.type === 'output') chips.push({ t: 'tells you', k: 'output' }, { t: 'no stop', k: 'output' });
      if (box.type === 'question') {
        chips.push({ t: box.options.length ? `${box.options.length} option${box.options.length > 1 ? 's' : ''}` : 'free answer', k: 'question' }, { t: '✋ user answer', k: 'question' });
        if (box.meta.multiple === 'yes') chips.push({ t: 'pick many', k: 'question' });
        if (box.meta.skippable === 'yes') chips.push({ t: 'can skip', k: 'question' });
      }
      if (box.type === 'decision') chips.push({ t: `${box.options.length} outcome${box.options.length === 1 ? '' : 's'}`, k: 'decision' }, { t: '⚙ agent answer', k: 'decision' });
      const ag = eff.agent || 'main';
      const def = eff.agentBox; // the team's agent, when the workflow has a team
      const isMain = def ? def.meta.role === 'main' : ag === 'main';
      if (!isMain) chips.push({ t: '⧉ ' + (def ? def.title : ag.replace(/^subagent\s*/, '') || 'subagent') + (eff.model ? ' · ' + eff.model : ''), k: 'agent' });
      else if (box.meta.model) chips.push({ t: box.meta.model, k: 'agent' });
      if (box.rules.length) chips.push({ t: '§ ' + box.rules.length, k: 'rule' });
      if (box.cancel.length) chips.push({ t: '⊘ ' + box.cancel.map((c) => c.id).join(','), k: 'rule' });
      if (!chips.length) chips.push({ t: box.type === 'group' ? 'group' : 'action', k: 'type' });
      return { chips, strict: eff.strictness !== 'guide', agentId: def ? def.id : (isMain ? 'main' : ag) };
    }

    function size(box, depth) {
      const isGroup = box.type === 'group';
      const folded = isGroup && collapsed.has(box.id) && box.children.length;
      const { chips, strict, agentId } = chipsFor(box);
      const n = { box, depth, kids: [], folded, strict, chips, agentId, x: 0, y: 0 };
      nodes.set(box.id, n);
      if (WF.isChoice(box.type)) {
        n.dia = true;
        n.lines = wrap(box.title, DIA_W * 0.52, 3);
        const kids = box.children.filter(inFlow);
        if (!kids.length) { n.w = DIA_W; n.h = DIA_H; return n; }
        // one lane per option, in the options' order; a branch naming no known option gets a lane of its own
        const lanes = box.options.map((o) => ({ label: o.label, kid: null }));
        for (const c of kids) {
          const l = lanes.find((x) => !x.kid && x.label.toLowerCase() === String(c.meta.option || '').toLowerCase());
          if (l) l.kid = c; else lanes.push({ label: c.meta.option || '?', kid: c });
        }
        for (const l of lanes) {
          if (l.kid) { l.n = size(l.kid, depth + 1); n.kids.push(l.n); }
          l.w = Math.max(l.n ? l.n.w : 0, textW(clip(l.label, 30), 11, 600) + 26, l.n ? 0 : 120);
        }
        const total = lanes.reduce((s, l) => s + l.w, 0) + GAP_X * (lanes.length - 1);
        n.w = Math.max(DIA_W, total);
        const laneH = Math.max(...lanes.map((l) => (l.n ? l.n.h : 0)), 30);
        let x = (n.w - total) / 2;
        for (const l of lanes) {
          l.x = x; l.cx = x + l.w / 2;
          if (l.n) { l.n.x = x + (l.w - l.n.w) / 2; l.n.y = DIA_H + LANE_GAP; }
          x += l.w + GAP_X;
        }
        n.lanes = lanes;
        n.laneTop = DIA_H + LANE_GAP;
        n.h = n.laneTop + laneH + JOIN_GAP;
        return n;
      }
      if (!isGroup || folded) {
        n.lines = wrap(box.title, LEAF_W - 28, 2);
        n.w = LEAF_W;
        n.h = 12 + n.lines.length * 18 + 8 + 20 + 12;
        return n;
      }
      n.kids = box.children.filter(inFlow).map((c) => size(c, depth + 1));
      const parallel = box.meta.mode === 'parallel';
      const repeat = WF.parseRepeat(box.meta.repeat);
      n.badges = [];
      if (parallel) n.badges.push('∥ parallel');
      if (repeat) n.badges.push(`↻ for each #${repeat.box}${repeat.output ? '.' + repeat.output : ''}`);
      else if (box.meta.repeat) n.badges.push('↻ ' + box.meta.repeat);
      const headW = textW(box.title, 13.5, 700) + n.badges.reduce((s, b) => s + textW(b, 11, 600) + 18, 0) + 70;
      if (!n.kids.length) { n.w = Math.max(LEAF_W + 2 * PAD, headW); n.h = HEAD + 50; n.empty = true; return n; }
      if (parallel) {
        let x = PAD;
        for (const k of n.kids) { k.x = x; k.y = HEAD + PAD; x += k.w + GAP_X; }
        n.w = Math.max(x - GAP_X + PAD, headW);
        n.h = HEAD + PAD + Math.max(...n.kids.map((k) => k.h)) + PAD;
      } else {
        const inner = Math.max(...n.kids.map((k) => k.w), headW - 2 * PAD);
        let y = HEAD + PAD;
        for (const k of n.kids) { k.x = PAD + (inner - k.w) / 2; k.y = y; y += k.h + GAP_Y; }
        n.w = inner + 2 * PAD;
        n.h = y - GAP_Y + PAD;
      }
      applyPins(n, PAD, HEAD + 6);
      return n;
    }

    function applyPins(n, minX, minY) {
      let pinnedAny = false;
      for (const k of n.kids) {
        const p = pinned[k.box.id];
        if (p && isFinite(p.x) && isFinite(p.y)) { k.x = Math.max(minX, p.x); k.y = Math.max(minY, p.y); k.pinned = true; pinnedAny = true; }
      }
      if (pinnedAny) {
        n.w = Math.max(n.w, ...n.kids.map((k) => k.x + k.w + PAD));
        n.h = Math.max(n.h, ...n.kids.map((k) => k.y + k.h + PAD));
      }
    }

    // the top (the workflow, or the group in focus): its boxes between a Start and an End pill, no frame.
    // Folded, the whole top is one box between the pills.
    const topFolded = collapsed.has(top.id) && top.children.some(inFlow);
    const foldedTop = topFolded ? size(top, 1) : null; // drawn like a folded group
    const root = { box: top, depth: 0, kids: topFolded ? [foldedTop] : top.children.filter(inFlow).map((c) => size(c, 1)), x: 0, y: 0, isRoot: true, folded: topFolded };
    nodes.set(top.id, root);
    if (foldedTop) nodes.set(top.id + ' (folded)', foldedTop); // kept for the bounds; clicks reach the top by its id
    root.parallel = top !== wf.root && top.meta.mode === 'parallel';
    let inner, y = PILL_H + GAP_Y;
    if (root.parallel && root.kids.length) {
      let x = 0;
      for (const k of root.kids) { k.x = x; k.y = y; x += k.w + GAP_X; }
      inner = Math.max(LEAF_W, x - GAP_X);
      const off = (inner - (x - GAP_X)) / 2;
      for (const k of root.kids) k.x += off;
      y += Math.max(...root.kids.map((k) => k.h)) + GAP_Y;
    } else {
      inner = Math.max(LEAF_W, ...root.kids.map((k) => k.w));
      for (const k of root.kids) { k.x = (inner - k.w) / 2; k.y = y; y += k.h + GAP_Y; }
    }
    root.w = inner;
    root.h = y + PILL_H;
    applyPins(root, -10000, PILL_H + 10);
    root.endY = Math.max(y, ...root.kids.map((k) => k.y + k.h + GAP_Y));
    root.h = root.endY + PILL_H;
    root.start = { x: inner / 2, y: 0 };
    root.end = { x: inner / 2, y: root.endY };

    // absolute positions
    (function abs(n, ox, oy) {
      n.ax = ox + n.x; n.ay = oy + n.y;
      for (const k of n.kids) abs(k, n.ax, n.ay);
    })(root, 0, 0);

    // the box that is drawn for an id (a box inside a folded group is drawn as that group)
    const visible = (id) => {
      const e = idx.get(id);
      if (!e) return null;
      for (const a of [...e.path, e.box]) { const n = nodes.get(a.id); if (n && n.folded) return n; }
      return nodes.get(id) || null;
    };

    // bounds
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of nodes.values()) {
      if (n.isRoot) continue;
      minX = Math.min(minX, n.ax); minY = Math.min(minY, n.ay); maxX = Math.max(maxX, n.ax + n.w); maxY = Math.max(maxY, n.ay + n.h);
    }
    const rep = top !== wf.root && WF.parseRepeat(top.meta.repeat);
    const startLabel = '▶ ' + clip(top.title, 50) + (rep ? `  ↻ for each #${rep.box}${rep.output ? '.' + rep.output : ''}` : '') + (root.parallel ? '  ∥' : '');
    const pillW = Math.max(120, textW(startLabel, 12.5, 700) + 40);
    minX = Math.min(minX, root.start.x - pillW / 2); maxX = Math.max(maxX, root.start.x + pillW / 2);
    minY = Math.min(minY, 0); maxY = Math.max(maxY, root.endY + PILL_H);
    return { root, top, nodes, visible, idx, pillW, startLabel, bounds: { x: minX - 90, y: minY - 30, w: maxX - minX + 260, h: maxY - minY + 60 } };
  }

  // ---------------------------------------------------------------- drawing
  function arrow(c, id, color) {
    return `<marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="${color}"/></marker>`;
  }

  function scene(wf, L, opts = {}) {
    const C = colors();
    const sel = opts.selected;
    const problems = opts.problems || new Map();
    const refs = opts.refs || new Map();
    const out = [];
    const defs = `<defs>${arrow(C, 'wf-a', C.faint)}${arrow(C, 'wf-g', C.goto)}${arrow(C, 'wf-r', C.accent)}${arrow(C, 'wf-q', C.question)}${arrow(C, 'wf-d', C.decision)}</defs>`;

    // groups and boxes, parents first so inner boxes sit on top
    const nodeSvg = (n) => {
      const b = n.box;
      const isSel = b.id === sel;
      const probs = problems.get(b.id) || [];
      const err = probs.some((p) => p.level === 'error');
      const dash = n.strict ? '' : ' stroke-dasharray="5 4"';
      const x = n.ax, y = n.ay;
      const dim = opts.agent && b.type !== 'group' && n.agentId !== opts.agent;
      let s = `<g class="wf-node" data-id="${esc(b.id)}"${dim ? ' opacity=".28"' : ''}>`;
      if (b.type === 'group' && !n.folded) {
        s += `<rect x="${x}" y="${y}" width="${n.w}" height="${n.h}" rx="14" fill="${C.group}" stroke="${isSel ? C.accent : C.border}" stroke-width="${isSel ? 2 : 1.2}"${dash}/>`;
        s += `<path d="M${x} ${y + 14}a14 14 0 0 1 14-14h${n.w - 28}a14 14 0 0 1 14 14v${HEAD - 14}h-${n.w}z" fill="${C.head}"/>`;
        s += `<g class="wf-toggle" data-toggle="${esc(b.id)}"><rect x="${x + 8}" y="${y + 9}" width="24" height="24" rx="6" fill="transparent"/><path d="M${x + 15} ${y + 18}l5 5 5-5" fill="none" stroke="${C.soft}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></g>`;
        s += `<text x="${x + 38}" y="${y + 26}" font-size="13.5" font-weight="700" fill="${C.text}">${esc(clip(b.title, 60))}</text>`;
        let bx = x + 38 + textW(clip(b.title, 60), 13.5, 700) + 10;
        for (const t of n.badges) {
          const w = textW(t, 11, 600) + 14;
          s += `<rect x="${bx}" y="${y + 12}" width="${w}" height="19" rx="9.5" fill="${C.accentSoft}"/><text x="${bx + 7}" y="${y + 25.5}" font-size="11" font-weight="600" fill="${C.accent}">${esc(t)}</text>`;
          bx += w + 6;
        }
        const own = [];
        if (b.rules.length) own.push('§ ' + b.rules.length);
        if (b.cancel.length) own.push('⊘ ' + b.cancel.length);
        if (b.meta.agent && b.meta.agent !== 'main') own.push('⧉ ' + (b.meta.agent.replace(/^subagent\s*/, '') || 'subagent'));
        let rx = x + n.w - 12;
        for (const t of own.reverse()) {
          const w = textW(t, 11, 600) + 14;
          rx -= w;
          s += `<rect x="${rx}" y="${y + 12}" width="${w}" height="19" rx="9.5" fill="${C.chip}"/><text x="${rx + 7}" y="${y + 25.5}" font-size="11" font-weight="600" fill="${C.soft}">${esc(t)}</text>`;
          rx -= 6;
        }
        if (n.empty) s += `<text x="${x + n.w / 2}" y="${y + HEAD + 30}" text-anchor="middle" font-size="12" fill="${C.faint}">Empty group: add boxes from the tree</text>`;
      } else if (n.dia) {
        // a question (asks you) or a decision (the agent picks): a diamond, its branches in lanes below, joining at the bottom
        const dx = x + (n.w - DIA_W) / 2, cx = x + n.w / 2;
        const QC = b.type === 'decision' ? C.decision : C.question, mark = b.type === 'decision' ? 'wf-d' : 'wf-q';
        const stroke = isSel ? C.accent : QC;
        if (n.lanes) {
          const top = y + n.laneTop, join = { x: cx, y: y + n.h };
          for (const l of n.lanes) {
            const lx = x + l.cx;
            const yb = y + DIA_H, hy = yb + Math.min(16, LANE_GAP * 0.25);
            const down = STYLE.arrows === 'curved'
              ? `M${cx} ${yb}C${cx} ${yb + LANE_GAP * 0.55} ${lx} ${top - LANE_GAP * 0.65} ${lx} ${top - 1}`
              : polyPath([{ x: cx, y: yb }, { x: cx, y: hy }, { x: lx, y: hy }, { x: lx, y: top - 1 }], cornerR());
            s += `<path d="${down}" fill="none" stroke="${QC}" stroke-width="${lineW()}"${l.n ? ` marker-end="url(#${mark})"` : ''}/>`;
            const bottom = l.n ? l.n.ay + l.n.h : top;
            const d = Math.max(10, (join.y - bottom) / 2), jy = join.y - Math.min(12, JOIN_GAP * 0.4);
            const up = STYLE.arrows === 'curved'
              ? `M${lx} ${bottom}${l.n ? '' : `V${bottom + 8}`}C${lx} ${bottom + d} ${join.x} ${join.y - d} ${join.x} ${join.y}`
              : polyPath([{ x: lx, y: bottom }, { x: lx, y: jy }, { x: join.x, y: jy }, { x: join.x, y: join.y }], cornerR());
            s += `<path d="${up}" fill="none" stroke="${C.faint}" stroke-width="${lineW()}"${l.n ? '' : ' stroke-dasharray="4 4"'}/>`;
            const t = clip(l.label, 30), w = textW(t, 11, 600) + 16, ly = top - LANE_GAP * 0.5 - 10;
            s += `<rect x="${lx - w / 2}" y="${ly}" width="${w}" height="20" rx="10" fill="${C.card}" stroke="${QC}" stroke-opacity=".6"/><text x="${lx}" y="${ly + 14}" text-anchor="middle" font-size="11" font-weight="600" fill="${QC}">${esc(t)}</text>`;
          }
          s += `<circle cx="${join.x}" cy="${join.y}" r="4" fill="${C.faint}"/>`;
        }
        s += `<path d="M${cx} ${y}L${dx + DIA_W} ${y + DIA_H / 2}L${cx} ${y + DIA_H}L${dx} ${y + DIA_H / 2}z" fill="color-mix(in srgb, ${QC} 8%, ${C.card})" stroke="${stroke}" stroke-width="${isSel ? 2.2 : 1.6}" stroke-linejoin="round"${dash}/>`;
        const chips = n.chips.filter((c) => c.k !== 'type');
        const lh = 17, textH = n.lines.length * lh + (chips.length ? 24 : 0);
        let ty = y + DIA_H / 2 - textH / 2 + 12;
        n.lines.forEach((l, i) => { s += `<text x="${cx}" y="${ty + i * lh}" text-anchor="middle" font-size="12.5" font-weight="600" fill="${C.text}">${esc(l)}</text>`; });
        if (chips.length) {
          const row = [];
          let tw = 0;
          for (const ch of chips) { const w = textW(ch.t, 10.5, 600) + 12; if (tw + w > DIA_W * 0.62) break; row.push([ch, w]); tw += w + 4; }
          let chx = cx - (tw - 4) / 2;
          const chy = ty + n.lines.length * lh - 6;
          for (const [ch, w] of row) {
            const col = ch.k === 'agent' ? C.accent : ch.k === 'rule' ? C.soft : QC;
            s += `<rect x="${chx}" y="${chy}" width="${w}" height="18" rx="9" fill="color-mix(in srgb, ${col} 13%, transparent)"/><text x="${chx + 6}" y="${chy + 12.5}" font-size="10.5" font-weight="600" fill="${col}">${esc(ch.t)}</text>`;
            chx += w + 4;
          }
        }
        if (probs.length) s += `<circle cx="${cx + 16}" cy="${y + 10}" r="7" fill="${err ? C.danger : C.gate}"/><text x="${cx + 16}" y="${y + 14}" text-anchor="middle" font-size="10" font-weight="700" fill="#fff">${probs.length}</text>`;
        return s + '</g>';
      } else {
        const gate = b.type === 'gate', ref = b.type === 'ref', ask = b.type === 'question', read = b.type === 'read', out = b.type === 'output', folded = n.folded;
        const stroke = isSel ? C.accent : gate ? C.gate : ref ? C.ref : ask ? C.question : read ? C.read : out ? C.output : C.border;
        const fill = gate ? `color-mix(in srgb, ${C.gate} 7%, ${C.card})` : ask ? `color-mix(in srgb, ${C.question} 7%, ${C.card})` : read ? `color-mix(in srgb, ${C.read} 6%, ${C.card})` : out ? `color-mix(in srgb, ${C.output} 6%, ${C.card})` : C.card;
        s += `<rect x="${x}" y="${y}" width="${n.w}" height="${n.h}" rx="${gate ? 6 : 11}" fill="${fill}" stroke="${stroke}" stroke-width="${isSel ? 2.2 : gate ? 1.6 : 1.2}"${dash}/>`;
        if (ref) s += `<rect x="${x + 4}" y="${y + 4}" width="${n.w - 8}" height="${n.h - 8}" rx="8" fill="none" stroke="${C.ref}" stroke-opacity=".45"${dash}/>`;
        if (folded) s += `<rect x="${x + 5}" y="${y + n.h}" width="${n.w - 10}" height="5" rx="2" fill="${C.border}"/><rect x="${x + 10}" y="${y + n.h + 5}" width="${n.w - 20}" height="4" rx="2" fill="${C.border}" opacity=".6"/>`;
        let tx = x + 14;
        if (gate) { s += `<path d="M${x + 20} ${y + 13}l7 7-7 7-7-7z" fill="${C.gate}"/>`; tx = x + 34; }
        if (read) { s += `<path d="M${x + 12} ${y + 15}q4-2.5 8 0v10q-4-2.5-8 0zM${x + 20} ${y + 15}q4-2.5 8 0v10q-4-2.5-8 0z" fill="${C.read}"/>`; tx = x + 34; }
        if (out) { s += `<path d="M${x + 12} ${y + 13}h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-9l-5 4v-4h-2a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2z" fill="${C.output}"/>`; tx = x + 36; }
        if (ask) { s += `<circle cx="${x + 20}" cy="${y + 20}" r="8" fill="${C.question}"/><text x="${x + 20}" y="${y + 24}" text-anchor="middle" font-size="11" font-weight="800" fill="#fff">?</text>`; tx = x + 34; }
        if (folded) s += `<g class="wf-toggle" data-toggle="${esc(b.id)}"><rect x="${x + n.w - 30}" y="${y + 8}" width="22" height="22" rx="6" fill="transparent"/><path d="M${x + n.w - 22} ${y + 14}l5 5-5 5" fill="none" stroke="${C.soft}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></g>`;
        n.lines.forEach((l, i) => { s += `<text x="${tx}" y="${y + 12 + 13 + i * 18}" font-size="13" font-weight="600" fill="${C.text}">${esc(l)}</text>`; });
        let cx = x + 12;
        const cy = y + n.h - 12 - 20;
        let chips = n.chips;
        if (folded) chips = [{ t: `▸ ${countBoxes(b)} boxes inside`, k: 'type' }, ...chips];
        if (ref && refs.get((b.meta.use || '').split('#')[0])) chips = [...chips, { t: refs.get((b.meta.use || '').split('#')[0]).boxes + ' boxes', k: 'type' }];
        for (const ch of chips) {
          const w = textW(ch.t, 11, 600) + 14;
          if (cx + w > x + n.w - 10) break;
          const col = ch.k === 'gate' ? C.gate : ch.k === 'ref' ? C.ref : ch.k === 'question' ? C.question : ch.k === 'decision' ? C.decision : ch.k === 'read' ? C.read : ch.k === 'output' ? C.output : ch.k === 'agent' ? C.accent : C.soft;
          s += `<rect x="${cx}" y="${cy}" width="${w}" height="20" rx="10" fill="color-mix(in srgb, ${col} 12%, transparent)"/><text x="${cx + 7}" y="${cy + 14}" font-size="11" font-weight="600" fill="${col}">${esc(ch.t)}</text>`;
          cx += w + 5;
        }
      }
      if (probs.length) s += `<circle cx="${x + n.w - 2}" cy="${y + 2}" r="7" fill="${err ? C.danger : C.gate}"/><text x="${x + n.w - 2}" y="${y + 6}" text-anchor="middle" font-size="10" font-weight="700" fill="#fff">${probs.length}</text>`;
      return s + '</g>';
    };
    const countBoxes = (b) => { let c = 0; WF.walk(b, (x) => { if (x.type !== 'team' && x.type !== 'agent') c++; }); return c - 1; };

    const groups = [], leaves = [];
    (function collect(n) {
      for (const k of n.kids) { (k.box.type === 'group' && !k.folded ? groups : leaves).push(k); if (!k.folded) collect(k); }
    })(L.root);

    // what arrows go around: every box, diamond, group title bar and the start / end pills
    const rects = [];
    for (const n of L.nodes.values()) {
      if (n.isRoot) continue;
      if (n.box.type === 'group' && !n.folded) rects.push({ x: n.ax, y: n.ay, w: n.w, h: HEAD, owner: n });
      else if (n.dia) rects.push({ x: n.ax + (n.w - DIA_W) / 2, y: n.ay, w: DIA_W, h: DIA_H, owner: n });
      else rects.push({ x: n.ax, y: n.ay, w: n.w, h: n.h + (n.folded ? 9 : 0), owner: n });
    }
    const R = L.root;
    const start = { ax: R.start.x - L.pillW / 2, ay: R.start.y, w: L.pillW, h: PILL_H };
    const endW = L.top === wf.root ? 100 : Math.max(100, textW('■ End of ' + clip(L.top.title, 30), 12.5, 700) + 36);
    const end = { ax: R.end.x - endW / 2, ay: R.end.y, w: endW, h: PILL_H };
    rects.push({ x: start.ax, y: start.ay, w: start.w, h: PILL_H, owner: start }, { x: end.ax, y: end.ay, w: end.w, h: PILL_H, owner: end });
    const B = L.bounds;
    const router = STYLE.avoid ? makeRouter(rects, { x1: B.x - 40, y1: B.y - 20, x2: B.x + B.w + 160, y2: B.y + B.h + 20 }) : null;
    const curved = STYLE.arrows === 'curved';
    // a route around the boxes, or null when it is not needed / not possible
    const detour = (pts, skip, sDir, tDir, stubS, stubT) => {
      if (!router || router.clear(pts, skip)) return null;
      // the stubs are outside every box, so the route can avoid the two ends too; ignore them only when it must
      const r = router.route(stubS, stubT, new Set(), sDir, tDir) || router.route(stubS, stubT, skip, sDir, tDir);
      return r && [pts[0], ...r, pts[pts.length - 1]];
    };

    // sequence arrows
    const edges = [];
    const seq = (a, b) => {
      const x1 = a.ax + a.w / 2, y1 = a.ay + a.h + (a.folded ? 9 : 0), x2 = b.ax + b.w / 2, y2 = b.ay;
      const skip = new Set([a, b]);
      const mid = y1 + (y2 - y1) / 2;
      const simple = Math.abs(x1 - x2) < 1 ? [{ x: x1, y: y1 }, { x: x2, y: y2 - 1 }] : [{ x: x1, y: y1 }, { x: x1, y: mid }, { x: x2, y: mid }, { x: x2, y: y2 - 1 }];
      // a box placed above the one before it: the arrow leaves downwards and comes back up around the boxes
      const upward = y2 < y1 + 8;
      const stub = upward ? 14 : Math.min(14, Math.max(4, (y2 - y1) / 3));
      const around = upward || y2 > y1 + 2 * stub ? detour(simple, skip, 1, 1, { x: x1, y: y1 + stub }, { x: x2, y: y2 - stub }) : null;
      let d;
      if (around) d = polyPath(around, cornerR());
      else if (curved) { const k = Math.max(14, (y2 - y1) / 2); d = `M${x1} ${y1}C${x1} ${y1 + k} ${x2} ${y2 - k} ${x2} ${y2 - 1}`; }
      else d = polyPath(simple, cornerR());
      edges.push(`<path d="${d}" fill="none" stroke="${C.faint}" stroke-width="${lineW()}" marker-end="url(#wf-a)"/>`);
    };
    (function seqs(n) {
      const par = (n.box.meta.mode === 'parallel' && !n.isRoot) || n.dia;
      if (!par) for (let i = 1; i < n.kids.length; i++) seq(n.kids[i - 1], n.kids[i]);
      for (const k of n.kids) if (!k.folded) seqs(k);
    })(L.root);
    if (!R.kids.length) seq(start, end);
    else if (R.parallel) for (const k of R.kids) { seq(start, k); seq(k, end); }
    else { seq(start, R.kids[0]); seq(R.kids[R.kids.length - 1], end); }
    if (L.top !== wf.root && L.top.meta.repeat) { // the group in focus repeats: loop from End back to Start
      const x = Math.min(start.ax, end.ax, ...R.kids.map((k) => k.ax)) - 24, y1 = end.ay + PILL_H / 2, y2 = start.ay + PILL_H / 2;
      const d = curved ? `M${end.ax} ${y1}C${x - 30} ${y1} ${x - 30} ${y2} ${start.ax - 2} ${y2}` : polyPath([{ x: end.ax, y: y1 }, { x: x - 22, y: y1 }, { x: x - 22, y: y2 }, { x: start.ax - 2, y: y2 }], cornerR());
      edges.push(`<path d="${d}" fill="none" stroke="${C.accent}" stroke-width="${lineW(1.6)}" stroke-dasharray="4 3" marker-end="url(#wf-r)"/>`);
    }

    // repeat loops: an arrow up the group's left side
    for (const g of groups) {
      if (!g.box.meta.repeat) continue;
      const x = g.ax, y1 = g.ay + g.h - 16, y2 = g.ay + HEAD + 8;
      const d = curved ? `M${x + 2} ${y1}C${x - 34} ${y1} ${x - 34} ${y2} ${x + 2} ${y2}` : polyPath([{ x: x + 2, y: y1 }, { x: x - 22, y: y1 }, { x: x - 22, y: y2 }, { x: x + 2, y: y2 }], cornerR());
      edges.push(`<path d="${d}" fill="none" stroke="${C.accent}" stroke-width="${lineW(1.6)}" stroke-dasharray="4 3" marker-end="url(#wf-r)"/>`);
      edges.push(`<text x="${x - 30}" y="${(y1 + y2) / 2 + 5}" text-anchor="middle" font-size="15" fill="${C.accent}">↻</text>`);
    }

    // "Go to" arrows, out to the right
    const gotos = [];
    const port = (n) => (n.dia ? { x: n.ax + (n.w + DIA_W) / 2, y: n.ay + DIA_H / 2 } : { x: n.ax + n.w, y: n.ay + Math.min(n.h / 2, 30) });
    for (const n of L.nodes.values()) {
      for (const g of n.box.goto || []) {
        const a = L.visible(n.box.id), b = L.visible(g.target);
        if (a && !a.isRoot && (!b || b.isRoot)) { // the target is outside the group in focus: a short arrow out
          const t = L.idx.get(g.target);
          if (!t) continue;
          const { x: x1, y: y1 } = port(a);
          const label = clip('↗ ' + t.box.title + (g.when ? ' · ' + g.when : ''), 40), w = textW(label, 11, 500) + 12;
          gotos.push(`<path d="M${x1} ${y1}h34" fill="none" stroke="${C.goto}" stroke-width="${lineW()}" stroke-dasharray="6 4" marker-end="url(#wf-g)"/>`);
          gotos.push(`<g><rect x="${x1 + 40}" y="${y1 - 10}" width="${w}" height="20" rx="6" fill="${C.card}" stroke="${C.goto}" stroke-opacity=".5"/><text x="${x1 + 46}" y="${y1 + 4}" font-size="11" font-weight="500" fill="${C.goto}">${esc(label)}</text></g>`);
          continue;
        }
        if (!a || !b || a === b || a.isRoot || b.isRoot) continue;
        const { x: x1, y: y1 } = port(a), { x: x2, y: y2 } = port(b);
        const bx = Math.max(x1, x2) + 46 + Math.min(120, Math.abs(y2 - y1) * 0.12);
        const simple = [{ x: x1, y: y1 }, { x: bx, y: y1 }, { x: bx, y: y2 }, { x: x2 + 2, y: y2 }];
        const pts = (router && (router.route({ x: x1 + 16, y: y1 }, { x: x2 + 16, y: y2 }, new Set(), 0, 2) || router.route({ x: x1 + 16, y: y1 }, { x: x2 + 16, y: y2 }, new Set([a, b]), 0, 2))) || null;
        const path = pts ? [{ x: x1, y: y1 }, ...pts, { x: x2 + 2, y: y2 }] : simple;
        const d = !pts && curved ? `M${x1} ${y1}C${bx} ${y1} ${bx} ${y2} ${x2 + 2} ${y2}` : polyPath(path, cornerR());
        gotos.push(`<path d="${d}" fill="none" stroke="${C.goto}" stroke-width="${lineW()}" stroke-dasharray="6 4" marker-end="url(#wf-g)"/>`);
        if (g.when) {
          // the label sits on the longest vertical stretch of the arrow
          let mx = bx - 10, my = (y1 + y2) / 2;
          if (pts) {
            let best = -1;
            for (let i = 1; i < path.length; i++) {
              const p0 = path[i - 1], p1 = path[i], len = Math.abs(p1.y - p0.y);
              if (p0.x === p1.x && len > best) { best = len; mx = p0.x; my = (p0.y + p1.y) / 2; }
            }
          }
          const t = clip(g.when, 34), w = textW(t, 11, 500) + 12;
          gotos.push(`<g><rect x="${mx - w / 2}" y="${my - 10}" width="${w}" height="20" rx="6" fill="${C.card}" stroke="${C.goto}" stroke-opacity=".5"/><text x="${mx}" y="${my + 4}" text-anchor="middle" font-size="11" font-weight="500" fill="${C.goto}">${esc(t)}</text></g>`);
        }
      }
    }

    // start / end pills
    const pill = (p, label, id) => `<g class="wf-node" data-id="${esc(id)}"><rect x="${p.ax}" y="${p.ay}" width="${p.w}" height="${p.h}" rx="${p.h / 2}" fill="${sel === id ? C.accent : C.text}" /><text x="${p.ax + p.w / 2}" y="${p.ay + 19.5}" text-anchor="middle" font-size="12.5" font-weight="700" fill="${C.bg}">${esc(clip(label, 90))}</text></g>`;

    out.push(defs);
    out.push(pill(start, L.startLabel, L.top.id), pill(end, L.top === wf.root ? '■ End' : '■ End of ' + clip(L.top.title, 30), L.top.id));
    for (const g of groups) out.push(nodeSvg(g));
    out.push(edges.join(''));
    for (const n of leaves) out.push(nodeSvg(n));
    out.push(gotos.join(''));
    return out.join('');
  }

  // ---------------------------------------------------------------- the live view
  function create(svg, cb) {
    const view = { x: 0, y: 0, k: 1 };
    let wf = null, opts = {}, L = null, fitted = false, drag = null, livePins = null;
    svg.innerHTML = '<g class="wf-viewport"></g>';
    const vp = svg.firstChild;
    const apply = () => vp.setAttribute('transform', `translate(${view.x} ${view.y}) scale(${view.k})`);

    let shownFocus = null;
    function render(w, o) {
      wf = w; opts = o || opts;
      L = layout(wf, livePins, opts.focus);
      vp.innerHTML = scene(wf, L, opts);
      if (L.top.id !== shownFocus) { shownFocus = L.top.id; fitted = false; }
      if (!fitted) { start(); fitted = true; }
      apply();
    }

    function fit() {
      if (!L) return;
      const r = svg.getBoundingClientRect();
      const b = L.bounds;
      view.k = Math.min(1.1, Math.max(0.15, Math.min(r.width / b.w, r.height / b.h)));
      view.x = (r.width - b.w * view.k) / 2 - b.x * view.k;
      view.y = Math.max(10, (r.height - b.h * view.k) / 2) - b.y * view.k;
      apply();
    }
    // first view: the top of the workflow at a readable size (fit() shows all of it)
    function start() {
      const r = svg.getBoundingClientRect();
      const b = L.bounds;
      view.k = Math.min(1, Math.max(0.6, r.width / b.w));
      if (b.h * view.k <= r.height) return fit();
      view.x = (r.width - b.w * view.k) / 2 - b.x * view.k;
      view.y = 16 - b.y * view.k;
      apply();
    }
    function zoomAt(f, px, py) {
      const k = Math.min(2.5, Math.max(0.12, view.k * f));
      view.x = px - (px - view.x) * (k / view.k);
      view.y = py - (py - view.y) * (k / view.k);
      view.k = k;
      apply();
    }
    function zoomBy(f) { const r = svg.getBoundingClientRect(); zoomAt(f, r.width / 2, r.height / 2); }
    function reveal(id) {
      const n = L && L.visible(id);
      if (!n || n.isRoot) return;
      const r = svg.getBoundingClientRect();
      const sx = n.ax * view.k + view.x, sy = n.ay * view.k + view.y, sw = n.w * view.k, sh = n.h * view.k;
      if (sx >= 0 && sy >= 0 && sx + Math.min(sw, r.width) <= r.width && sy + Math.min(sh, r.height) <= r.height) return;
      view.x = r.width / 2 - (n.ax + n.w / 2) * view.k;
      view.y = Math.min(r.height / 2 - (n.ay + n.h / 2) * view.k, 40 - n.ay * view.k);
      apply();
    }

    svg.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = svg.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.0022), e.clientX - r.left, e.clientY - r.top);
      else if (e.shiftKey && !e.deltaX) { view.x -= e.deltaY; apply(); } // Shift + wheel scrolls sideways
      else { view.x -= e.deltaX; view.y -= e.deltaY; apply(); }
    }, { passive: false });

    svg.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const tog = e.target.closest('[data-toggle]');
      if (tog) { cb.onToggle(tog.dataset.toggle); return; }
      const g = e.target.closest('.wf-node');
      const id = g && g.dataset.id;
      const n = id && L.nodes.get(id);
      drag = { sx: e.clientX, sy: e.clientY, id, n, moved: false, vx: view.x, vy: view.y };
      try { svg.setPointerCapture(e.pointerId); } catch (er) { /* not a live pointer */ }
    });
    svg.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
      if (!drag.moved && Math.hypot(dx, dy) < 4) return;
      drag.moved = true;
      if (!drag.n || drag.n.isRoot || cb.readOnly) { view.x = drag.vx + dx; view.y = drag.vy + dy; apply(); svg.classList.add('panning'); return; } // read only: dragging a box pans
      svg.classList.add('dragging');
      livePins = { [drag.id]: { x: Math.round(drag.n.x + dx / view.k), y: Math.round(drag.n.y + dy / view.k) } };
      L = layout(wf, livePins, opts.focus);
      vp.innerHTML = scene(wf, L, opts);
    });
    // double click is counted here: pointer capture sends the browser's own dblclick to the svg, not the box
    let lastClick = { id: null, t: 0 };
    const up = () => {
      if (!drag) return;
      const d = drag; drag = null;
      svg.classList.remove('panning', 'dragging');
      if (!d.moved) {
        const now = Date.now(), twice = d.id && lastClick.id === d.id && now - lastClick.t < 450;
        lastClick = twice ? { id: null, t: 0 } : { id: d.id, t: now };
        if (twice) {
          const n = L.nodes.get(d.id);
          if (n && n.isRoot && L.root.folded) cb.onToggle(d.id); // the folded workflow: unfold it
          else if (n && n.isRoot) cb.onUp();
          else if (n) cb.onEnter(d.id); // a group: its boxes; any other box: its settings
          return;
        }
        cb.onSelect(d.id || null);
        return;
      }
      if (d.n && !d.n.isRoot && livePins) { const p = livePins[d.id]; livePins = null; cb.onMove(d.id, p); }
    };
    svg.addEventListener('pointerup', up);
    svg.addEventListener('pointercancel', () => { drag = null; livePins = null; });

    function exportSvg() {
      const Lx = layout(wf, null, opts.focus);
      const b = Lx.bounds;
      const C = colors();
      return `<svg xmlns="${NS}" viewBox="${b.x} ${b.y} ${b.w} ${b.h}" width="${Math.round(b.w)}" height="${Math.round(b.h)}" font-family='${FONT}'>`
        + `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="${C.bg}"/>`
        + scene(wf, Lx, { refs: opts.refs })
          .replace(/<g class="wf-toggle"[^>]*>[\s\S]*?<\/g>/g, '') // no fold buttons in a file
          .replace(/color-mix\([^)]*\)\)?/g, (m) => resolveMix(m))
        + '</svg>';
    }
    // color-mix() is not understood by every SVG viewer: resolve it to a plain colour for files
    function resolveMix(expr) {
      const el = document.createElement('div');
      el.style.color = expr;
      document.body.appendChild(el);
      const c = getComputedStyle(el).color;
      el.remove();
      return c || expr;
    }

    return { render, fit, zoomBy, reveal, exportSvg, get zoom() { return view.k; } };
  }

  window.WFCanvas = { create, setStyle, STYLE_DEFAULT, STYLE_VALUES, get style() { return { ...STYLE }; } };
})();
