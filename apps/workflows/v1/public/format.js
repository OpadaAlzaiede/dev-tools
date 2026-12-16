/* Workflow Markdown format (../FORMAT.md): parse ⇄ serialize, inheritance, checks.

   WF.parse(text)        -> workflow { front, preamble, root, layout, problems }
   WF.serialize(wf)      -> Markdown text (canonical order; parse(serialize(wf)) is the same workflow)
   WF.walk(box, fn)      fn(box, parent, depth) for the box and every box inside it
   WF.index(wf)          -> Map id -> { box, parent, depth, path: [ancestors…] }
   WF.effective(wf, id)  -> { agent, model, effort, strictness, rules: [{id, text, from, cancelled}] , …from }
   WF.check(wf, known)   -> [{ id, level: 'error'|'warn', msg }]   (known: Set of workflow ids, for `ref`)

   A box: { id, title, type, meta: {agent, model, …}, metaExtra: [[k, v]], text,
            rules: [{id, text}], cancel: [{id, reason}], done: [str], inputs: [{name, text}], outputs: [{name, text}],
            notes: [str], refs: [{kind, value}], goto: [{target, when}], extra: [{name, items: [str]}], children: [] }
*/
(() => {
  'use strict';

  const TYPES = ['action', 'read', 'output', 'group', 'gate', 'question', 'decision', 'ref', 'team', 'agent'];
  // every question with options also offers this, without writing it in the file
  const EXPLAIN_OPTION = { label: "I didn't understand the question", desc: 'Explain it more and give me more examples, then ask again' };
  const FLOW_TYPES = ['action', 'read', 'output', 'group', 'gate', 'question', 'decision', 'ref']; // what a box in the flow can be; team / agent are the workflow's agents
  const TYPE_ALIASES = { step: 'action' }; // older files
  // a question asks the user; a decision is the agent choosing one outcome on its own. Both have options and branches
  const isChoice = (type) => type === 'question' || type === 'decision';
  const META_KEYS = ['option', 'agent', 'model', 'effort', 'strictness', 'check', 'mode', 'repeat', 'use', 'skippable', 'multiple', 'other', 'role', 'can', 'parallel', 'verify'];
  const INHERITED = ['agent', 'model', 'effort', 'strictness'];
  const MAX_DEPTH = 5; // root is `#`, the deepest box is `######`
  const FIELDS = [ // canonical order in the file
    ['options', 'Options'], ['sources', 'Sources'], ['rules', 'Rules'], ['cancel', 'Cancel rules'], ['done', 'Done when'], ['inputs', 'Inputs'], ['outputs', 'Outputs'],
    ['notes', 'Notes'], ['refs', 'References'], ['goto', 'Go to'],
    ['tools', 'Tools'], ['delegation', 'Delegation'], ['handoff', 'Hand-off'], // agents
  ];
  const FIELD_BY_LABEL = Object.fromEntries(FIELDS.map(([k, l]) => [l.toLowerCase(), k]));
  const LAYOUT_RE = /\n?<!--\s*workflow-layout\s*([\s\S]*?)-->\s*$/;

  const slug = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'box';

  function newBox(title = 'New action', type = 'action') {
    return { id: '', title, type, meta: {}, metaExtra: [], text: '', options: [], sources: [], rules: [], cancel: [], done: [], inputs: [], outputs: [], notes: [], refs: [], goto: [], tools: [], delegation: [], handoff: [], extra: [], children: [] };
  }
  function newLayout() { return { version: 1, direction: 'DOWN', pinned: {}, collapsed: [] }; }

  // ---------------------------------------------------------------- field items ⇄ text
  const ITEM = {
    rules: {
      parse: (s) => { const m = s.match(/^\[([^\]]+)\]\s*([\s\S]*)$/); return m ? { id: m[1].trim(), text: m[2] } : { id: '', text: s }; },
      format: (r) => (r.id ? `[${r.id}] ` : '') + r.text,
    },
    cancel: {
      parse: (s) => { const m = s.match(/^\[?([A-Za-z][\w-]*)\]?\s*([\s\S]*)$/); return m ? { id: m[1], reason: m[2] } : { id: s, reason: '' }; },
      format: (c) => [c.id, c.reason].filter(Boolean).join(' '),
    },
    io: {
      parse: (s) => { const m = s.match(/^`([^`]+)`\s*([\s\S]*)$/); return m ? { name: m[1].trim(), text: m[2] } : { name: '', text: s }; },
      format: (o) => (o.name ? `\`${o.name}\` ` : '') + o.text,
    },
    refs: {
      parse: (s) => { const m = s.match(/^(skill|file|url|workflow)\s*:\s*`?([^`]*)`?\s*$/i); return m ? { kind: m[1].toLowerCase(), value: m[2].trim() } : { kind: 'other', value: s }; },
      format: (r) => (r.kind === 'other' ? r.value : `${r.kind}: \`${r.value}\``),
    },
    goto: {
      parse: (s) => { const m = s.match(/^#([\w-]+)\s*(?:when\s+([\s\S]*))?$/i); return m ? { target: m[1], when: (m[2] || '').trim() } : { target: '', when: s }; },
      format: (g) => `#${g.target}` + (g.when ? ` when ${g.when}` : ''),
    },
    // a question's or decision's option: "[x] Label — description"; [x] marks the recommended one
    options: {
      parse: (s) => {
        const m = s.match(/^\[( |x|X)\]\s*([\s\S]*)$/);
        const rest = m ? m[2] : s;
        const i = rest.indexOf(' — ');
        return { recommended: !!m && m[1] !== ' ', label: (i < 0 ? rest : rest.slice(0, i)).trim(), desc: i < 0 ? '' : rest.slice(i + 3).trim() };
      },
      format: (o) => `[${o.recommended ? 'x' : ' '}] ${o.label}${o.desc ? ' — ' + o.desc : ''}`,
    },
    // what a read box reads: "file: `path`", "folder: `path`", "doc: `name`", "url: `…`", "skill: `name`"
    sources: {
      parse: (s) => { const m = s.match(/^(file|folder|doc|url|skill)\s*:\s*`?([^`]*)`?\s*$/i); return m ? { kind: m[1].toLowerCase(), value: m[2].trim() } : { kind: 'other', value: s }; },
      format: (r) => (r.kind === 'other' ? r.value : `${r.kind}: \`${r.value}\``),
    },
    // what an agent may use: "skill: `name`", "mcp: `server.tool`", "command: `./vendor/bin/pint`"
    tools: {
      parse: (s) => { const m = s.match(/^(skill|mcp|command|tool)\s*:\s*`?([^`]*)`?\s*$/i); return m ? { kind: m[1].toLowerCase(), value: m[2].trim() } : { kind: 'other', value: s }; },
      format: (r) => (r.kind === 'other' ? r.value : `${r.kind}: \`${r.value}\``),
    },
    plain: { parse: (s) => s, format: (s) => s },
  };
  const itemKind = (key) => ({ tools: 'tools', options: 'options', sources: 'sources', rules: 'rules', cancel: 'cancel', inputs: 'io', outputs: 'io', refs: 'refs', goto: 'goto' }[key] || 'plain');

  // ---------------------------------------------------------------- meta line
  function parseMeta(line, box) {
    for (const part of line.split('·')) {
      const i = part.indexOf(':');
      if (i < 0) { if (part.trim()) box.metaExtra.push([part.trim(), '']); continue; }
      const k = part.slice(0, i).trim().toLowerCase(), v = part.slice(i + 1).trim();
      if (META_KEYS.includes(k)) box.meta[k] = v; else box.metaExtra.push([part.slice(0, i).trim(), v]);
    }
  }
  function metaLine(box) {
    const parts = META_KEYS.filter((k) => box.meta[k] != null && box.meta[k] !== '').map((k) => `${k}: ${box.meta[k]}`);
    for (const [k, v] of box.metaExtra) parts.push(v ? `${k}: ${v}` : k);
    return parts.length ? `> ${parts.join(' · ')}` : '';
  }
  const checks = (box) => String(box.meta.check || '').split(',').map((s) => s.trim()).filter(Boolean);

  // ---------------------------------------------------------------- parse
  function parseFront(text) {
    const m = text.match(/^---\n([\s\S]*?)\n---\n?/);
    if (!m) return { front: [], rest: text };
    const front = [];
    for (const line of m[1].split('\n')) {
      const i = line.indexOf(':');
      if (i > 0) front.push([line.slice(0, i).trim(), line.slice(i + 1).trim()]);
    }
    return { front, rest: text.slice(m[0].length) };
  }

  function parseHeading(raw) {
    let s = raw.trim(), id = '', type = '';
    let m = s.match(/\s*\{#([^}\s]+)\}\s*$/);
    if (m) { id = m[1]; s = s.slice(0, m.index); }
    m = s.match(/\s*`(\w+)`\s*$/);
    const t = m && (TYPE_ALIASES[m[1].toLowerCase()] || m[1].toLowerCase());
    if (m && TYPES.includes(t)) { type = t; s = s.slice(0, m.index); }
    return { title: s.trim(), id, type };
  }

  function parseBody(lines, box, problems) {
    let i = 0;
    while (i < lines.length && !lines[i].trim()) i++;
    const meta = [];
    while (i < lines.length && /^>/.test(lines[i])) meta.push(lines[i++].replace(/^>\s?/, ''));
    if (meta.length) parseMeta(meta.join(' · '), box);

    const text = [];
    let field = null, fence = false, item = null;
    const flush = () => { if (item != null && field) field.items.push(item.replace(/\s+$/, '')); item = null; };
    const isLabel = (l) => /^\*\*([^*]+?)\*\*:?\s*$/.exec(l);
    const nextIsList = (j) => { for (j++; j < lines.length; j++) { if (lines[j].trim()) return /^[-*]\s/.test(lines[j]); } return false; };

    for (; i < lines.length; i++) {
      const l = lines[i];
      if (!field && /^\s*(```|~~~)/.test(l)) fence = !fence;
      const lab = !fence && isLabel(l);
      if (lab && (FIELD_BY_LABEL[lab[1].trim().toLowerCase()] || nextIsList(i))) {
        flush();
        field = { label: lab[1].trim(), items: [] };
        const key = FIELD_BY_LABEL[field.label.toLowerCase()];
        if (key) field.key = key; else box.extra.push({ name: field.label, items: field.items });
        if (key) box['_' + key] = field;
        continue;
      }
      if (!field) { text.push(l); continue; }
      const li = l.match(/^[-*]\s+([\s\S]*)$/);
      if (li) { flush(); item = li[1]; continue; }
      if (!l.trim()) { flush(); continue; }
      if (/^\s{2,}/.test(l) && item != null) { item += '\n' + l.replace(/^\s{2}/, ''); continue; }
      flush();
      problems.push({ id: box.id, level: 'warn', msg: `Text after the fields was moved into the instructions: "${l.trim().slice(0, 40)}"` });
      text.push(l);
    }
    flush();
    for (const [key] of FIELDS) {
      const f = box['_' + key];
      delete box['_' + key];
      if (f) box[key] = f.items.map((s) => ITEM[itemKind(key)].parse(s.trim()));
      else box[key] = box[key] || [];
    }
    box.text = text.join('\n').replace(/^\n+|\s+$/g, '');
  }

  function parse(input) {
    let text = String(input || '').replace(/\r\n?/g, '\n');
    const problems = [];
    let layout = newLayout();
    const lm = text.match(LAYOUT_RE);
    if (lm) {
      try { layout = { ...layout, ...JSON.parse(lm[1].trim() || '{}') }; } catch (e) { problems.push({ id: '', level: 'warn', msg: 'The layout block is not valid JSON; hand positions were reset.' }); }
      text = text.slice(0, lm.index);
    }
    const { front, rest } = parseFront(text);
    const lines = rest.split('\n');

    // split into heading sections, ignoring "#" lines inside code fences
    const sections = [];
    let fence = false, cur = { level: 0, head: null, lines: [] };
    for (const l of lines) {
      if (/^\s*(```|~~~)/.test(l)) fence = !fence;
      const h = !fence && l.match(/^(#{1,6})\s+(.+?)\s*$/);
      if (h) { sections.push(cur); cur = { level: h[1].length, head: h[2], lines: [] }; } else cur.lines.push(l);
    }
    sections.push(cur);
    const preamble = sections.shift().lines.join('\n').trim();

    const fm = Object.fromEntries(front.map(([k, v]) => [k.toLowerCase(), v]));
    let root, start = 0;
    if (sections[0] && sections[0].level === 1) {
      const h = parseHeading(sections[0].head);
      root = { ...newBox(h.title, 'group'), id: h.id || fm.workflow || slug(h.title) };
      parseBody(sections[0].lines, root, problems);
      start = 1;
    } else {
      root = { ...newBox(fm.title || fm.workflow || 'Workflow', 'group'), id: fm.workflow || 'workflow' };
    }
    root.type = 'group';

    const stack = [{ box: root, level: 1 }];
    const used = new Set([root.id]);
    for (const sec of sections.slice(start)) {
      const h = parseHeading(sec.head);
      const box = newBox(h.title, h.type || 'action');
      if (sec.level === 1) problems.push({ id: '', level: 'warn', msg: `A second "# ${h.title}" heading was read as a level-1 box.` });
      const level = Math.max(sec.level, 2);
      while (stack.length > 1 && stack[stack.length - 1].level >= level) stack.pop();
      const parent = stack[stack.length - 1];
      if (level > parent.level + 1) problems.push({ id: h.id, level: 'warn', msg: `"${h.title}" skipped a heading level; it was put directly inside "${parent.box.title}".` });
      let id = h.id || slug(h.title);
      if (used.has(id)) {
        if (h.id) problems.push({ id, level: 'error', msg: `The id #${id} is used twice; the second one was renamed.` });
        let n = 2; while (used.has(`${id}-${n}`)) n++; id = `${id}-${n}`;
      }
      used.add(id);
      box.id = id;
      parseBody(sec.lines, box, problems);
      if (!h.type && box.children.length === 0) box.type = 'action';
      parent.box.children.push(box);
      stack.push({ box, level });
    }
    // a box written without a type but holding boxes is a group
    walk(root, (b) => { if (b !== root && b.type === 'action' && b.children.length) b.type = 'group'; });

    if (!fm.workflow) front.unshift(['workflow', root.id]);
    // every workflow file starts with `template: workflow`
    const t = front.findIndex(([k]) => k.toLowerCase() === 'template');
    if (t > 0) front.unshift(front.splice(t, 1)[0]);
    else if (t < 0) front.unshift(['template', 'workflow']);
    return { front, preamble, root, layout, problems };
  }

  // ---------------------------------------------------------------- serialize
  function serializeBox(box, level, out, isRoot) {
    const tag = !isRoot && box.type !== 'action' ? ` \`${box.type}\`` : '';
    out.push(`${'#'.repeat(level)} ${box.title || 'Untitled'}${tag} {#${box.id}}`);
    const m = metaLine(box);
    if (m) out.push(m);
    out.push('');
    if (box.text && box.text.trim()) out.push(box.text.replace(/\s+$/, ''), '');
    const fields = FIELDS.map(([key, label]) => [label, (box[key] || []).map((v) => ITEM[itemKind(key)].format(v))])
      .concat((box.extra || []).map((f) => [f.name, f.items]));
    for (const [label, items] of fields) {
      const clean = items.map((s) => String(s).trim()).filter(Boolean);
      if (!clean.length) continue;
      out.push(`**${label}**`);
      for (const it of clean) out.push('- ' + it.split('\n').join('\n  '));
      out.push('');
    }
    for (const c of box.children) serializeBox(c, level + 1, out, false);
  }

  function serialize(wf) {
    const out = ['---'];
    for (const [k, v] of wf.front) out.push(`${k}: ${v ?? ''}`.trimEnd());
    out.push('---', '');
    if (wf.preamble) out.push(wf.preamble, '');
    serializeBox(wf.root, 1, out, true);
    const layout = { ...newLayout(), ...wf.layout };
    out.push('<!-- workflow-layout', JSON.stringify(layout, null, 2), '-->', '');
    return out.join('\n');
  }

  // ---------------------------------------------------------------- tree helpers
  function walk(box, fn, parent = null, depth = 0) {
    fn(box, parent, depth);
    for (const c of box.children) walk(c, fn, box, depth + 1);
  }
  function index(wf) {
    const map = new Map();
    const rec = (box, parent, depth, path) => {
      map.set(box.id, { box, parent, depth, path });
      for (const c of box.children) rec(c, box, depth + 1, [...path, box]);
    };
    rec(wf.root, null, 0, []);
    return map;
  }
  const height = (box) => box.children.reduce((h, c) => Math.max(h, 1 + height(c)), 0);

  function frontValue(wf, key) { const f = wf.front.find(([k]) => k === key); return f ? f[1] : ''; }
  function setFront(wf, key, value) {
    const f = wf.front.find(([k]) => k === key);
    if (f) f[1] = value; else wf.front.push([key, value]);
  }

  // ---------------------------------------------------------------- inheritance
  function effective(wf, id, idx = index(wf)) {
    const e = idx.get(id);
    if (!e) return null;
    const chain = [...e.path, e.box];
    const out = { from: {} };
    const defaults = { agent: 'main', model: '', effort: '', strictness: frontValue(wf, 'strictness') || 'guide' };
    for (const k of INHERITED) {
      out[k] = defaults[k]; out.from[k] = null;
      for (const b of chain) if (b.meta[k]) { out[k] = b.meta[k]; out.from[k] = b.id; }
    }
    const rules = [];
    for (const b of chain) {
      for (const c of b.cancel) for (const r of rules) if (r.id === c.id && !r.cancelled) r.cancelled = { by: b.id, reason: c.reason };
      for (const r of b.rules) rules.push({ id: r.id, text: r.text, from: b.id, cancelled: null });
    }
    out.rules = rules;
    // the agent's own model and effort, when no box on the way set them
    const def = agentOf(wf, out.agent, idx);
    if (def) {
      for (const k of ['model', 'effort']) if (!out.from[k] && def.meta[k]) { out[k] = def.meta[k]; out.from[k] = def.id; }
      out.agentBox = def;
    }
    return out;
  }

  // ---------------------------------------------------------------- the team
  const teamOf = (wf) => wf.root.children.find((b) => b.type === 'team') || null;
  const agents = (wf) => (teamOf(wf) ? teamOf(wf).children.filter((b) => b.type === 'agent') : []);
  const mainAgent = (wf) => agents(wf).find((a) => a.meta.role === 'main') || null;
  // the agent box an `agent:` value names: "main", an agent id, or the older "subagent <type>"
  function agentOf(wf, name, idx) {
    const list = agents(wf);
    if (!list.length || !name) return null;
    if (name === 'main') return mainAgent(wf);
    const id = String(name).replace(/^subagent\s+/, '');
    return list.find((a) => a.id === id) || null;
  }
  const can = (a) => String(a.meta.can || '').split(',').map((s) => s.trim()).filter(Boolean);

  function ruleIds(wf) {
    const ids = [];
    walk(wf.root, (b) => b.rules.forEach((r) => r.id && ids.push(r.id)));
    return ids;
  }
  function nextRuleId(wf) {
    let n = 0;
    for (const id of ruleIds(wf)) { const m = id.match(/^R(\d+)$/i); if (m) n = Math.max(n, +m[1]); }
    return `R${n + 1}`;
  }
  function uniqueId(wf, base) {
    const idx = index(wf);
    let id = slug(base), n = 2;
    if (!idx.has(id)) return id;
    while (idx.has(`${id}-${n}`)) n++;
    return `${id}-${n}`;
  }
  const parseRepeat = (s) => { const m = String(s || '').match(/^for each\s+#([\w-]+)(?:\.([\w-]+))?\s*$/i); return m ? { box: m[1], output: m[2] || '' } : null; };

  // ---------------------------------------------------------------- checks
  function check(wf, known) {
    const idx = index(wf);
    const out = [];
    const seenRules = new Map();
    walk(wf.root, (b, parent, depth) => {
      const add = (level, msg) => out.push({ id: b.id, level, msg });
      if (!b.title.trim()) add('warn', 'The box has no title.');
      if (depth > MAX_DEPTH) add('error', `Too deep: a box can be at most ${MAX_DEPTH} levels inside the workflow (Markdown has 6 heading levels). Move the inner part to its own workflow and use a ref box.`);
      for (const r of b.rules) {
        if (!r.id) add('warn', `A rule has no id: "${r.text.slice(0, 40)}"`);
        else if (seenRules.has(r.id)) add('error', `Rule ${r.id} is also defined in #${seenRules.get(r.id)}.`);
        else seenRules.set(r.id, b.id);
      }
      const eff = effective(wf, b.id, idx);
      for (const c of b.cancel) if (!eff.rules.some((r) => r.id === c.id && r.from !== b.id)) add('warn', `Cancels ${c.id}, which no outer box defines.`);
      for (const g of b.goto) {
        if (!g.target) add('error', 'A "Go to" arrow has no target.');
        else if (!idx.has(g.target)) add('error', `"Go to" points at #${g.target}, which does not exist.`);
        else if (g.target === b.id) add('warn', '"Go to" points at the box itself.');
      }
      if (b.meta.check && b.type !== 'gate') add('warn', '`check` only means something on a gate.');
      for (const c of checks(b)) if (!['auto', 'subagent', 'human'].includes(c)) add('error', `Unknown check "${c}" (auto, subagent, human).`);
      if (b.meta.strictness && !['strict', 'guide'].includes(b.meta.strictness)) add('error', `Unknown strictness "${b.meta.strictness}" (strict, guide).`);
      if (b.meta.mode && !['sequence', 'parallel'].includes(b.meta.mode)) add('error', `Unknown mode "${b.meta.mode}" (sequence, parallel).`);
      if ((b.meta.mode || b.meta.repeat) && b.type !== 'group') add('warn', '`mode` and `repeat` only mean something on a group.');
      if (b.meta.repeat) {
        const r = parseRepeat(b.meta.repeat);
        if (!r) add('error', 'repeat must look like "for each #box-id.output".');
        else if (!idx.has(r.box)) add('error', `repeat reads #${r.box}, which does not exist.`);
        else if (r.output && !idx.get(r.box).box.outputs.some((o) => o.name === r.output)) add('warn', `#${r.box} has no output named "${r.output}".`);
      }
      const yesNo = (k) => b.meta[k] && !['yes', 'no'].includes(b.meta[k]) && add('error', `${k} must be yes or no.`);
      ['skippable', 'multiple', 'other'].forEach(yesNo);
      if (b.type !== 'question' && (b.meta.skippable || b.meta.multiple || b.meta.other)) add('warn', '`skippable`, `multiple` and `other` only mean something on a question.');
      if (!isChoice(b.type) && b.options.length) add('warn', 'Options only mean something on a question or a decision.');
      if (b.type !== 'read' && b.sources.length) add('warn', 'Sources only mean something on a read box.');
      if (b.type === 'read' && !b.sources.length) add('warn', 'A read box with no sources: add what it reads.');
      if (b.type === 'read' && b.sources.some((x) => !x.value)) add('warn', 'A source is empty.');
      if (b.type === 'output' && !b.text.trim()) add('warn', 'An output box with nothing to tell: write what to explain.');
      if (b.type === 'decision' && b.options.length < 2) add('warn', 'A decision needs at least two outcomes in Options.');
      if (b.type === 'decision' && b.options.filter((o) => o.recommended).length > 1) add('warn', 'More than one outcome is marked as the usual one.');
      if (isChoice(b.type)) {
        const what = b.type;
        if (b.options.some((o) => !o.label)) add('warn', 'An option has no label.');
        const labels = b.options.map((o) => o.label.toLowerCase()).filter(Boolean);
        if (new Set(labels).size !== labels.length) add('warn', 'Two options have the same label.');
        // branches: the boxes inside a question, one per option (`option: <label>`)
        const branchOf = new Map();
        for (const c of b.children) {
          if (!c.meta.option) add('warn', `“${c.title}” is inside the ${what} but names no option: add \`option: <label>\`.`);
          else if (!b.options.some((o) => o.label.toLowerCase() === c.meta.option.toLowerCase())) add('error', `“${c.title}” is the branch of “${c.meta.option}”, which is not an option.`);
          else if (branchOf.has(c.meta.option.toLowerCase())) add('warn', `Two branches for “${c.meta.option}”: put them in one group.`);
          branchOf.set((c.meta.option || '').toLowerCase(), c);
        }
      }
      if (b.type === 'question') {
        if (b.children.length && b.meta.multiple === 'yes') add('warn', 'A question with branches takes one answer; “Pick more than one” is ignored.');
        if (b.meta.multiple !== 'yes' && b.options.filter((o) => o.recommended).length > 1) add('warn', 'More than one option is recommended, but only one can be picked.');
        if (b.options.length === 1 && b.meta.other !== 'yes') add('warn', 'A question with one option has nothing to choose.');
      }
      // the team and its agents
      const team = teamOf(wf);
      if (b.type === 'team' && b !== team) add('error', 'A workflow has one team; this one is ignored.');
      if (b.type === 'team' && parent !== wf.root) add('error', 'The team belongs directly under the workflow.');
      if (b.type === 'team' && b.children.some((c) => c.type !== 'agent')) add('error', 'A team holds agents only.');
      if (b.type === 'agent' && parent?.type !== 'team') add('error', 'An agent belongs in the team.');
      if (b.type === 'agent') {
        for (const c of can(b)) if (!['read', 'write', 'run'].includes(c)) add('error', `Unknown permission "${c}" (read, write, run).`);
        if (b.meta.role && !['main', 'subagent'].includes(b.meta.role)) add('error', `Unknown role "${b.meta.role}" (main, subagent).`);
        if (b.meta.role !== 'main' && (b.meta.parallel || b.meta.verify || b.delegation.length)) add('warn', 'Max parallel, verify and delegation rules belong to the main agent.');
        if (b.meta.parallel && !/^[1-9]\d*$/.test(b.meta.parallel)) add('error', '`parallel` must be a whole number from 1.');
      }
      if (b.type === 'team') {
        const mains = b.children.filter((c) => c.meta.role === 'main');
        if (mains.length !== 1) add('error', mains.length ? 'The team has more than one main agent.' : 'The team needs one main agent (role: main).');
      }
      if (team && FLOW_TYPES.includes(b.type) && b !== wf.root) {
        const eff = effective(wf, b.id, idx);
        const a = agentOf(wf, eff.agent, idx);
        if (!a) add('error', `"${eff.agent}" is not on the team.`);
        else {
          const talks = b.type === 'question' || b.type === 'output' || (b.type === 'gate' && checks(b).includes('human'));
          if (talks && a.meta.role !== 'main') add('error', `Only the main agent talks to the user; "${a.title}" can not run this ${b.type}.`);
          const perms = can(a);
          if (perms.length && b.type === 'action' && !perms.includes('write')) add('warn', `"${a.title}" may not write, but this action box changes things.`);
          if (perms.length && b.type === 'gate' && checks(b).includes('auto') && !perms.includes('run')) add('warn', `"${a.title}" may not run commands, but this gate runs an automatic check.`);
        }
      }
      if (b.type === 'ref') {
        const use = (b.meta.use || '').split('#')[0];
        if (!use) add('error', 'A ref box needs `use: <workflow-id>`.');
        else if (known && !known.has(use)) add('error', `The shared block "${use}" does not exist.`);
        if (b.children.length) add('warn', 'A ref box should not hold boxes of its own; they are ignored when the block is used.');
      }
      if (b.type === 'group' && b !== wf.root && !b.children.length) add('warn', 'Empty group.');
      if (b.meta.option && !isChoice(parent?.type)) add('warn', '`option` only means something on a box inside a question or a decision (its branch).');
    });
    return out;
  }

  window.WF = {
    TYPES, FLOW_TYPES, META_KEYS, INHERITED, MAX_DEPTH, FIELDS, teamOf, agents, mainAgent, agentOf, can,
    parse, serialize, walk, index, height, effective, check, checks, slug, newBox, newLayout,
    EXPLAIN_OPTION, isChoice, uniqueId, nextRuleId, ruleIds, parseRepeat, frontValue, setFront, ITEM, itemKind,
  };
})();
