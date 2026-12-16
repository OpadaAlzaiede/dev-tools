/* Code Review Helper: review a branch all at once or commit by commit, with finished marks. */
(() => {
  'use strict';

  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const WORKTREE = 'WORKTREE';
  const UNCOMMITTED = 'UNCOMMITTED';
  const LARGE_DIFF = 1500;
  const LARGE_FILE = 400;     // changed lines that make a file "large"
  const LARGE_REVIEW = 1500;  // changed lines that make the whole review "big"

  const ICON = {
    chev: '<svg class="chev" viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>',
    folder: '<svg viewBox="0 0 24 24"><path d="M3 6h6l2 2h10v11H3z"/></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="M5 12l5 5 9-10"/></svg>',
    dot: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3" fill="currentColor"/></svg>',
    split: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/></svg>',
    unified: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9h10M7 13h10M7 17h6"/></svg>',
    file: '<svg viewBox="0 0 24 24"><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/></svg>',
    copy: '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/></svg>',
    history: '<svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/></svg>',
    prev: '<svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg>',
    next: '<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>',
    note: '<svg viewBox="0 0 24 24"><path d="M4 5h16v11H9l-5 4z"/></svg>',
    wrap: '<svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h13a3 3 0 0 1 0 6h-4m0 0l2-2m-2 2l2 2M4 18h5"/></svg>',
    refresh: '<svg viewBox="0 0 24 24"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></svg>',
    fold: '<svg viewBox="0 0 24 24"><path d="M7 4l5 5 5-5M7 20l5-5 5 5"/></svg>',
    unfold: '<svg viewBox="0 0 24 24"><path d="M7 9l5-5 5 5M7 15l5 5 5-5"/></svg>',
    expand: '<svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',
    shrink: '<svg viewBox="0 0 24 24"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>',
    ide: '<svg viewBox="0 0 24 24"><path d="M8 8l-4 4 4 4M16 8l4 4-4 4M14 5l-4 14"/></svg>',
    warn: '<svg viewBox="0 0 24 24"><path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18h.01"/></svg>',
  };

  // ---------------------------------------------------------------- state
  const state = {
    settings: {},
    refs: null,
    cmp: null,             // compare answer: commits + files of "All changes"
    commitData: null,      // the selected commit's files (Commits view)
    view: 'all',
    commit: null,
    commitFolded: false,
    commitStatus: 'all',   // commit list filter: all | todo | done   // the selected commit's file list is folded in the sidebar
    base: '', head: '', mode: 'pr', includeUncommitted: true, hideCommitted: true,
    collapsed: new Map(),  // card key -> true/false set by you (overrides "collapse finished")
    layout: new Map(),     // path -> split | unified, per-file override
    wrap: new Map(),       // path -> true / false, per-file override of "Long lines"
    full: new Set(),       // card keys showing the whole file
    mdRaw: new Set(),      // .md card keys showing the raw text diff instead of the rendered preview
    since: new Set(),      // card keys showing only what changed since your review
    expanded: new Map(),   // card key -> Set of opened gap indexes
    diffCache: new Map(),
    blobCache: new Map(),
    current: null,         // path of the file in view
    notes: [],             // notes located in the version shown now
    allNotes: [],          // every note of the review
    editor: null,          // the note being written: {k, path, side, line, endLine, type, text, id?}
    moves: new Map(),      // "from|to" -> moved code of that listing
    outlines: new Map(),   // "ref|path|hash" -> classes / methods of a file version
    checks: [],            // automatic flags of All changes (server + file-based ones)
    checksFor: '',         // "from|to" the checks were made for
    checkFilter: null,     // category shown in the Checks tab (null = all)
    tools: null,           // installed editors / browsers
    folds: new Map(),      // card key -> Set of folded region start lines
    foldData: new Map(),   // "to|path|hash" -> foldable regions of the new file
    solo: null,            // path of the file shown alone in full screen
    regionMarks: new Map(), // "track|commit|to" -> reviewed blocks per path
    soloOnlyChanged: false, // sections panel: show only changed / new entries
  };

  // ---------------------------------------------------------------- utils
  async function api(path, body) {
    const res = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || res.statusText);
    return data;
  }
  const qs = (o) => Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');

  function ago(ts) {
    if (!ts) return 'never';
    const s = Date.now() / 1000 - ts;
    if (s < 60) return 'just now';
    const units = [[60, 'min'], [3600, 'h'], [86400, 'd'], [604800, 'w'], [2629800, 'mo'], [31557600, 'y']];
    let u = units[0];
    for (const x of units) if (s >= x[0]) u = x;
    return `${Math.floor(s / u[0])} ${u[1]} ago`;
  }
  const fullDate = (ts) => new Date(ts * 1000).toLocaleString();
  const dirname = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '');
  const basename = (p) => p.slice(p.lastIndexOf('/') + 1);

  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
  }
  async function copy(text, msg) {
    try { await navigator.clipboard.writeText(text); toast(msg || 'Copied'); } catch (e) { toast('Copy failed'); }
  }

  const LANGS = { php: 'php', js: 'javascript', mjs: 'javascript', cjs: 'javascript', ts: 'typescript', tsx: 'typescript', jsx: 'javascript', json: 'json', md: 'markdown', yml: 'yaml', yaml: 'yaml', sql: 'sql', sh: 'bash', bash: 'bash', css: 'css', scss: 'scss', less: 'less', html: 'xml', vue: 'xml', xml: 'xml', svg: 'xml', env: 'ini', ini: 'ini', py: 'python', go: 'go', java: 'java', rb: 'ruby', dockerfile: 'dockerfile' };
  function langOf(path) {
    const name = basename(path).toLowerCase();
    if (name.startsWith('.env')) return 'ini';
    if (name === 'dockerfile') return 'dockerfile';
    const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : '';
    const lang = LANGS[ext];
    return lang && window.hljs && hljs.getLanguage(lang) ? lang : null;
  }
  function hl(text, lang) {
    if (!lang || !text) return esc(text);
    try { return hljs.highlight(text, { language: lang, ignoreIllegals: true }).value; } catch (e) { return esc(text); }
  }

  // Word-level diff: the tokens that differ between a removed line and the added line it became.
  const tokenize = (str) => str.match(/[A-Za-z0-9_$]+|\s+|[^A-Za-z0-9_$\s]/g) || [];
  function wordRanges(a, b) {
    const A = tokenize(a), B = tokenize(b);
    if (!A.length || !B.length || A.length * B.length > 60000) return null;
    const n = A.length, m = B.length;
    const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    const keepA = new Set(), keepB = new Set();
    for (let i = 0, j = 0; i < n && j < m;) {
      if (A[i] === B[j]) { keepA.add(i); keepB.add(j); i++; j++; } else if (dp[i + 1][j] >= dp[i][j + 1]) i++; else j++;
    }
    const common = [...keepA].reduce((x, i) => x + A[i].trim().length, 0);
    if (common < 0.35 * Math.max(a.trim().length, b.trim().length)) return null; // lines too different: no word marks
    const ranges = (T, keep) => {
      const out = []; let pos = 0;
      T.forEach((t, i) => {
        if (!keep.has(i) && t.trim()) { const last = out[out.length - 1]; if (last && last[1] >= pos - 1 && /^\s*$/.test(T.slice(0, i).join('').slice(last[1], pos))) last[1] = pos + t.length; else out.push([pos, pos + t.length]); }
        pos += t.length;
      });
      return out;
    };
    return [ranges(A, keepA), ranges(B, keepB)];
  }
  // Wrap character ranges of highlighted HTML in <mark>, closing and reopening around tags so nesting stays valid.
  function markHtml(html, ranges, cls) {
    if (!ranges || !ranges.length) return html;
    let out = '', pos = 0, ri = 0, open = false;
    for (let i = 0; i < html.length;) {
      if (html[i] === '<') {
        const j = html.indexOf('>', i);
        out += (open ? '</mark>' : '') + html.slice(i, j + 1) + (open ? `<mark class="${cls}">` : '');
        i = j + 1; continue;
      }
      let ch;
      if (html[i] === '&') { const j = html.indexOf(';', i); ch = html.slice(i, j + 1); i = j + 1; } else { ch = html[i]; i++; }
      while (ri < ranges.length && pos >= ranges[ri][1]) ri++;
      const want = ri < ranges.length && pos >= ranges[ri][0];
      if (want !== open) { out += want ? `<mark class="${cls}">` : '</mark>'; open = want; }
      out += ch; pos++;
    }
    return out + (open ? '</mark>' : '');
  }
  // Pair each run of removed lines with the added lines after it and store their word ranges on the lines.
  function pairWords(hunk) {
    if (hunk.paired) return;
    const L = hunk.lines;
    for (let i = 0; i < L.length;) {
      if (L[i].t !== '-') { i++; continue; }
      const dels = [], adds = [];
      while (i < L.length && L[i].t === '-') dels.push(L[i++]);
      while (i < L.length && L[i].t === '+') adds.push(L[i++]);
      for (let j = 0; j < Math.min(dels.length, adds.length); j++) {
        const r = wordRanges(dels[j].s, adds[j].s);
        if (r) { dels[j].wr = r[0]; adds[j].wr = r[1]; }
      }
    }
    hunk.paired = true;
  }

  // ---------------------------------------------------------------- settings
  // Themes: page colours + diff colours + a matching code style. "auto" follows the system (GitHub light / dark).
  // c: bg, soft (sidebar / headers), elev (cards), border, text, muted, faint, accent, add + del (rgb of the diff colours).
  const THEMES = [
    { id: 'light', label: 'GitHub Light', dark: false, hljs: 'github' },
    { id: 'dark', label: 'GitHub Dark', dark: true, hljs: 'github-dark' },
    { id: 'dimmed', label: 'GitHub Dimmed', dark: true, hljs: 'github-dark-dimmed', c: ['#22272e', '#2d333b', '#2d333b', '#444c56', '#adbac7', '#909dab', '#768390', '#539bf5', '87,171,90', '229,83,75'] },
    { id: 'one-dark', label: 'One Dark', dark: true, hljs: 'atom-one-dark', c: ['#282c34', '#21252b', '#2c313a', '#3e4451', '#abb2bf', '#9da5b4', '#5c6370', '#61afef', '152,195,121', '224,108,117'] },
    { id: 'one-light', label: 'One Light', dark: false, hljs: 'atom-one-light', c: ['#fafafa', '#f0f0f1', '#ffffff', '#e0e0e2', '#383a42', '#696c77', '#a0a1a7', '#4078f2', '80,161,79', '228,86,73'] },
    { id: 'dracula', label: 'Dracula', dark: true, hljs: 'base16/dracula', c: ['#282a36', '#21222c', '#2f3241', '#44475a', '#f8f8f2', '#c9c9c3', '#6272a4', '#bd93f9', '80,250,123', '255,85,85'] },
    { id: 'monokai', label: 'Monokai', dark: true, hljs: 'monokai', c: ['#272822', '#1e1f1c', '#2f302a', '#49483e', '#f8f8f2', '#cfcfc2', '#75715e', '#66d9ef', '166,226,46', '249,38,114'] },
    { id: 'nord', label: 'Nord', dark: true, hljs: 'nord', c: ['#2e3440', '#272c36', '#3b4252', '#434c5e', '#eceff4', '#d8dee9', '#7b88a1', '#88c0d0', '163,190,140', '191,97,106'] },
    { id: 'tokyo-night', label: 'Tokyo Night', dark: true, hljs: 'tokyo-night-dark', c: ['#1a1b26', '#16161e', '#1f2335', '#292e42', '#c0caf5', '#a9b1d6', '#565f89', '#7aa2f7', '158,206,106', '247,118,142'] },
    { id: 'tokyo-light', label: 'Tokyo Light', dark: false, hljs: 'tokyo-night-light', c: ['#e6e7ed', '#dcdee3', '#f0f1f4', '#c4c8da', '#343b58', '#4c505e', '#9699a3', '#34548a', '72,94,48', '140,67,81'] },
    { id: 'night-owl', label: 'Night Owl', dark: true, hljs: 'night-owl', c: ['#011627', '#01111d', '#0b2942', '#1d3b53', '#d6deeb', '#a7b5c8', '#637777', '#82aaff', '173,219,103', '239,83,80'] },
    { id: 'palenight', label: 'Palenight', dark: true, hljs: 'base16/material-palenight', c: ['#292d3e', '#232635', '#32374d', '#444267', '#d0d3e5', '#a6accd', '#676e95', '#82aaff', '195,232,141', '240,113,120'] },
    { id: 'catppuccin-mocha', label: 'Catppuccin Mocha', dark: true, hljs: 'atom-one-dark', c: ['#1e1e2e', '#181825', '#313244', '#45475a', '#cdd6f4', '#bac2de', '#6c7086', '#89b4fa', '166,227,161', '243,139,168'] },
    { id: 'catppuccin-latte', label: 'Catppuccin Latte', dark: false, hljs: 'atom-one-light', c: ['#eff1f5', '#e6e9ef', '#ffffff', '#ccd0da', '#4c4f69', '#5c5f77', '#9ca0b0', '#1e66f5', '64,160,43', '210,15,57'] },
    { id: 'gruvbox-dark', label: 'Gruvbox Dark', dark: true, hljs: 'base16/gruvbox-dark-medium', c: ['#282828', '#1d2021', '#32302f', '#504945', '#ebdbb2', '#d5c4a1', '#928374', '#83a598', '184,187,38', '251,73,52'] },
    { id: 'gruvbox-light', label: 'Gruvbox Light', dark: false, hljs: 'base16/gruvbox-light-medium', c: ['#fbf1c7', '#f2e5bc', '#f9f5d7', '#d5c4a1', '#3c3836', '#504945', '#928374', '#076678', '121,116,14', '157,0,6'] },
    { id: 'solarized-dark', label: 'Solarized Dark', dark: true, hljs: 'base16/solarized-dark', c: ['#002b36', '#00252f', '#073642', '#0e4a59', '#93a1a1', '#839496', '#586e75', '#268bd2', '133,153,0', '220,50,47'] },
    { id: 'solarized-light', label: 'Solarized Light', dark: false, hljs: 'base16/solarized-light', c: ['#fdf6e3', '#eee8d5', '#fffbf0', '#e3dcc6', '#586e75', '#657b83', '#93a1a1', '#268bd2', '133,153,0', '220,50,47'] },
    { id: 'panda', label: 'Panda', dark: true, hljs: 'panda-syntax-dark', c: ['#292a2b', '#242526', '#313233', '#45474a', '#e6e6e6', '#bbbbbb', '#757575', '#19f9d8', '25,249,216', '255,75,130'] },
    { id: 'sepia', label: 'Sepia', dark: false, hljs: 'github', c: ['#f6efe0', '#ede3cf', '#fbf6ea', '#dccfb4', '#43342a', '#6b5a49', '#9c8a70', '#a0522d', '70,130,40', '190,60,40'] },
    { id: 'contrast-dark', label: 'High Contrast Dark', dark: true, hljs: 'github-dark', c: ['#000000', '#0a0c10', '#111318', '#7a828e', '#ffffff', '#e6e6e6', '#b6bcc6', '#71b7ff', '46,160,67', '248,81,73'], strong: true },
    { id: 'contrast-light', label: 'High Contrast Light', dark: false, hljs: 'github', c: ['#ffffff', '#f0f0f0', '#ffffff', '#20252c', '#0e1116', '#20252c', '#4b535d', '#0349b4', '5,95,30', '160,17,31'], strong: true },
  ];
  const THEME_VARS = ['--bg', '--bg-soft', '--bg-elev', '--border', '--border-soft', '--text', '--text-soft', '--text-faint', '--accent', '--accent-soft',
    '--add-bg', '--add-ln', '--add-word', '--add-fg', '--del-bg', '--del-ln', '--del-word', '--del-fg', '--hunk-bg', '--gap-bg'];

  function themeOf(id) {
    if (!id || id === 'auto') return THEMES[matchMedia('(prefers-color-scheme: dark)').matches ? 1 : 0];
    return THEMES.find((t) => t.id === id) || THEMES[0];
  }

  function applySettings() {
    const s = state.settings;
    const t = themeOf(s.theme);
    const root = document.documentElement;
    root.dataset.theme = t.dark ? 'dark' : 'light';   // base tokens from app.css
    THEME_VARS.forEach((v) => root.style.removeProperty(v));
    if (t.c) {
      const [bg, soft, elev, border, text, muted, faint, accent, add, del] = t.c;
      const a = t.dark ? (t.strong ? 0.3 : 0.15) : (t.strong ? 0.22 : 0.14);
      const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).join(',');
      const set = {
        '--bg': bg, '--bg-soft': soft, '--bg-elev': elev, '--border': border, '--border-soft': `rgba(${hex(border)},.55)`,
        '--text': text, '--text-soft': muted, '--text-faint': faint, '--accent': accent, '--accent-soft': `rgba(${hex(accent)},.16)`,
        '--add-bg': `rgba(${add},${a})`, '--add-ln': `rgba(${add},${a * 2})`, '--add-word': `rgba(${add},${a * 2.6})`, '--add-fg': `rgb(${add})`,
        '--del-bg': `rgba(${del},${a})`, '--del-ln': `rgba(${del},${a * 2})`, '--del-word': `rgba(${del},${a * 2.6})`, '--del-fg': `rgb(${del})`,
        '--hunk-bg': `rgba(${hex(accent)},.12)`, '--gap-bg': soft,
      };
      Object.entries(set).forEach(([k, v]) => root.style.setProperty(k, v));
    }
    $('#hljs-theme').href = `https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/styles/${t.hljs}.min.css`;
    root.style.setProperty('--code-size', (s.fontSize || 13) + 'px');
    updateMinimap();
  }

  // A small preview card per theme for the settings picker.
  function themeSwatch(t, selected, label = t.label) {
    const [bg, soft, , border, text, , faint, accent, add, del] = t.c || (t.dark
      ? ['#0d1117', '#151b23', '', '#30363d', '#e6edf3', '', '#6e7781', '#58a6ff', '46,160,67', '248,81,73']
      : ['#ffffff', '#f6f8fa', '', '#d8dee4', '#1f2328', '', '#8b949e', '#2f6feb', '26,127,55', '207,34,46']);
    return `<button type="button" class="theme-card${selected ? ' active' : ''}" data-theme-id="${t.id}" title="${esc(label)}" style="background:${bg};border-color:${selected ? accent : border};color:${text}">
      <span class="tc-bar" style="background:${soft};border-color:${border}"><i style="background:${accent}"></i></span>
      <span class="tc-line" style="background:rgba(${del},.22)"><i style="background:rgb(${del})"></i></span>
      <span class="tc-line" style="background:rgba(${add},.22)"><i style="background:rgb(${add})"></i></span>
      <span class="tc-line"><i style="background:${faint}"></i></span>
      <span class="tc-name">${esc(label)}</span></button>`;
  }

  const SETTING_FIELDS = [
    { key: 'theme', label: 'Theme', hint: 'Page, diff and code colours', type: 'theme' },
    { key: 'layout', label: 'Diff layout', hint: 'Auto = side by side on wide screens', type: 'seg', options: [['split', 'Side by side'], ['unified', 'Unified'], ['auto', 'Auto']] },
    { key: 'fontSize', label: 'Code size', type: 'number', min: 10, max: 20 },
    { key: 'context', label: 'Context lines', hint: 'Unchanged lines around each change', type: 'select', options: [[0, '0'], [1, '1'], [3, '3'], [5, '5'], [10, '10'], [20, '20']] },
    { key: 'longLines', label: 'Long lines', hint: 'Scroll the diff sideways (shift + wheel), or wrap them', type: 'seg', options: [['scroll', 'Scroll sideways'], ['wrap', 'Wrap']] },
    { key: 'foldReviewed', label: 'Fold reviewed blocks', hint: 'Marking a method / block reviewed also folds it', type: 'check' },
    { key: 'minimap', label: 'Mini map', hint: 'One file in full screen: a small map of the whole file at the right (m)', type: 'check' },
    { key: 'syncSides', label: 'Scroll both sides together', hint: 'Side by side: the old and new halves move sideways as one, to compare the same columns', type: 'check' },
    { key: 'ignoreWhitespace', label: 'Ignore whitespace', hint: 'Hide changes that are only spaces or indentation', type: 'check' },
    { key: 'mode', label: 'Default compare', type: 'select', options: [['pr', 'PR-style (since they split)'], ['direct', 'Direct (tip to tip)']] },
    { key: 'hideCommitted', label: 'Hide committed', hint: 'All changes shows only uncommitted work, by default', type: 'check' },
    { key: 'includeUncommitted', label: 'Include uncommitted', hint: 'In All changes, when committed changes are shown', type: 'check' },
    { key: 'hideMerges', label: 'Hide merge commits', type: 'check' },
    { key: 'commitOrder', label: 'Commit order', type: 'seg', options: [['newest', 'Newest first'], ['oldest', 'Oldest first']] },
    { key: 'collapseFinished', label: 'Collapse finished files', type: 'check' },
    { key: 'grouping', label: 'Group files', hint: 'Laravel layers in review order, or folders', type: 'seg', options: [['layers', 'Layers'], ['tree', 'Folders']] },
    { key: 'reviewOrder', label: 'Review order', hint: 'The order layers are shown and read in', type: 'order' },
    { key: 'showSymbols', label: 'Changed classes & methods', hint: 'Listed on each file', type: 'check' },
    { key: 'wordDiff', label: 'Word-level highlight', hint: 'The exact words that changed in a line', type: 'check' },
    { key: 'showMoves', label: 'Show moved code', hint: 'Code moved elsewhere instead of deleted + added', type: 'check' },
    { key: 'jiraUrl', label: 'Jira link', hint: 'Ticket keys are appended to this', type: 'text' },
    { type: 'heading', label: 'Open in' },
    { key: 'ide', label: 'IDE', hint: 'Open a file at the line (o, or alt-click a line number)', type: 'tool', tool: 'editors' },
    { key: 'ideCommand', label: 'Custom IDE command', hint: 'Used when IDE = custom; {file} and {line} are replaced', type: 'text' },
    { key: 'browser', label: 'Browser', hint: 'For Jira, task docs and other links', type: 'tool', tool: 'browsers' },
    { key: 'browserCommand', label: 'Custom browser command', hint: 'Used when Browser = custom; {url} is replaced', type: 'text' },
    { type: 'heading', label: 'Checks' },
    { key: 'checkDebug', label: 'Debug code left in', hint: 'dd(), dump(), var_dump, ray(), console.log …', type: 'check' },
    { key: 'checkTodo', label: 'New TODO / FIXME', type: 'check' },
    { key: 'checkMigrations', label: 'Migrations', hint: 'Not-run reminder, destructive steps, raw SQL', type: 'check' },
    { key: 'checkRules', label: 'Your CLAUDE.md rules', hint: 'array params, commit message, branch name, co-author lines', type: 'check' },
    { key: 'checkTranslations', label: 'Missing translations', hint: 'Keys used in the change but missing in a locale', type: 'check' },
    { key: 'checkSensitive', label: 'Sensitive files', hint: 'Routes, config, .env, composer, middleware, policies, providers', type: 'check' },
    { key: 'hideNoise', label: 'Hide noise', hint: 'Lock, minified, generated and map files start collapsed', type: 'check' },
    { key: 'checkSize', label: 'Size warnings', hint: 'Very large files and reviews', type: 'check' },
    { key: 'checkTests', label: 'Missing tests hint', type: 'check' },
  ];

  // Laravel layers, first matching rule wins. Ids match the server's reviewOrder setting.
  const LAYERS = [
    ['migrations', 'Migrations', /^database\/migrations\//],
    ['seeds', 'Seeders & factories', /^database\/(seeders|factories)\//],
    ['tests', 'Tests', /^tests\/|Test\.php$/],
    ['models', 'Models', /(^|\/)Models\//],
    ['enums', 'Enums', /(^|\/)Enums?\//],
    ['dtos', 'DTOs', /(^|\/)(DTOs?|Dtos?|Data)\/|Dto(Collection)?\.php$/],
    ['queries', 'Queries & repositories', /(^|\/)(QueryBuilders|Queries|Repositories|Scopes)\//],
    ['services', 'Services & actions', /(^|\/)(Services|Actions|Support|Helpers)\//],
    ['jobs', 'Jobs, events & mail', /(^|\/)(Jobs|Events|Listeners|Notifications|Mail|Observers|Console|RabbitMQ)\//],
    ['auth', 'Auth & middleware', /(^|\/)(Policies|Middleware|Security|Guards)\//],
    ['requests', 'Requests', /(^|\/)Requests\//],
    ['controllers', 'Controllers', /(^|\/)Controllers\//],
    ['resources', 'API resources', /(^|\/)(Resources|Transformers)\/(?!views|lang|js|css)/],
    ['routes', 'Routes', /^routes\//],
    ['config', 'Config & dependencies', /^(config\/|bootstrap\/|\.env|composer\.|package\.json|phpunit|docker|\.github\/)/],
    ['lang', 'Translations', /^(lang|resources\/lang)\//],
    ['views', 'Views', /^resources\/views\//],
    ['frontend', 'Frontend & assets', /^(resources\/(js|css|sass)|public)\//],
    ['docs', 'Docs', /\.md$|^docs?\/|^storage\/api-docs\//],
    ['other', 'Other', /.*/],
  ];
  const layerOf = (path) => LAYERS.find(([, , re]) => re.test(path))[0];
  const layerLabel = (id) => (LAYERS.find((l) => l[0] === id) || [id, id])[1];
  function layerRank() {
    const order = state.settings.reviewOrder || [];
    const rank = new Map(order.map((id, i) => [id, i]));
    return (id) => (rank.has(id) ? rank.get(id) : 1000);
  }
  // Files in the order they are read: by layer in review order, then by path; or by path for folders.
  function sortForReview(files) {
    if (state.settings.grouping !== 'layers') return files;
    const rank = layerRank();
    return [...files].sort((a, b) => rank(layerOf(a.path)) - rank(layerOf(b.path)) || a.path.localeCompare(b.path));
  }

  function renderSettings() {
    const s = state.settings;
    $('#settings-form').innerHTML = SETTING_FIELDS.map((f) => {
      if (f.type === 'heading') return `<h4 class="settings-heading">${f.label}</h4>`;
      if (f.type === 'theme') {
        const auto = { ...themeOf('auto'), id: 'auto' };
        return `<div class="row theme-row"><span>${f.label}<small>${f.hint}</small></span><div class="theme-grid">
          ${themeSwatch(auto, (s.theme || 'auto') === 'auto', 'Auto (system)')}${THEMES.map((t) => themeSwatch(t, s.theme === t.id)).join('')}</div></div>`;
      }
      let input = '';
      if (f.type === 'tool') {
        const list = (state.tools && state.tools[f.tool]) || [];
        const opts = [[null, 'Not picked yet'], ...(f.tool === 'browsers' ? [['this', 'This browser (new tab)']] : []),
          ...list.map((t) => [t.id, `${t.label}${t.available ? '' : ' (not found)'}`]), ['custom', 'Custom command']];
        input = `<select name="${f.key}">${opts.map(([v, l]) => `<option value="${v ?? ''}" ${String(s[f.key] ?? '') === String(v ?? '') ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
      }
      if (f.type === 'seg') input = `<div class="seg" data-key="${f.key}">${f.options.map(([v, l]) => `<button type="button" data-val="${v}" class="${s[f.key] === v ? 'active' : ''}">${l}</button>`).join('')}</div>`;
      if (f.type === 'select') input = `<select name="${f.key}">${f.options.map(([v, l]) => `<option value="${v}" ${String(s[f.key]) === String(v) ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
      if (f.type === 'number') input = `<input type="number" name="${f.key}" min="${f.min}" max="${f.max}" value="${s[f.key]}">`;
      if (f.type === 'check') input = `<label class="check"><input type="checkbox" name="${f.key}" ${s[f.key] ? 'checked' : ''}> on</label>`;
      if (f.type === 'text') input = `<input type="text" name="${f.key}" value="${esc(s[f.key] || '')}" spellcheck="false">`;
      if (f.type === 'order') input = `<ol class="order-list">${(s.reviewOrder || []).map((id, i, a) => `<li><span>${esc(layerLabel(id))}</span><button type="button" data-order-move="${i}:-1" ${i ? '' : 'disabled'}>↑</button><button type="button" data-order-move="${i}:1" ${i < a.length - 1 ? '' : 'disabled'}>↓</button></li>`).join('')}</ol>`;
      return `<div class="row"><span>${f.label}${f.hint ? `<small>${f.hint}</small>` : ''}</span><div>${input}</div></div>`;
    }).join('');
  }

  async function saveSetting(key, value) {
    const before = { ...state.settings };
    state.settings[key] = value;
    applySettings();
    renderSettings();
    try { state.settings = await api('api/settings', { [key]: value }); } catch (e) { toast('Could not save: ' + e.message); }
    if (['context', 'ignoreWhitespace'].includes(key)) { state.diffCache.clear(); renderMain(); }
    else if (['layout', 'longLines', 'syncSides', 'fontSize', 'collapseFinished'].includes(key)) renderMain();
    else if (key === 'commitOrder') { syncCommitTools(); renderSide(); }
    else if (['grouping', 'reviewOrder'].includes(key)) { syncGroupingSwitch(); renderSide(); renderMain(); }
    else if (['showSymbols', 'wordDiff', 'showMoves'].includes(key)) renderMain();
    else if (key === 'jiraUrl') renderSummary();
    else if (key.startsWith('check') || key === 'hideNoise') { state.checksFor = ''; await loadChecks(); render(); }
    else if (key === 'hideMerges' && before.hideMerges !== value) loadCompare();
  }

  // ---------------------------------------------------------------- refs + compare
  function refNames() {
    const r = state.refs;
    return new Set([...r.branches, ...r.remotes, ...r.tags].map((x) => x.name).concat(['HEAD']));
  }

  function fillRefs() {
    const r = state.refs;
    const opt = (name, hint) => `<option value="${esc(name)}">${esc(hint)}</option>`;
    $('#refs-list').innerHTML = [
      ...r.branches.map((b) => opt(b.name, `${b.name === r.current ? '● current · ' : ''}${ago(b.date)} · ${b.subject}`)),
      ...r.remotes.map((b) => opt(b.name, `remote · ${ago(b.date)} · ${b.subject}`)),
      ...r.tags.map((b) => opt(b.name, `tag · ${ago(b.date)}`)),
    ].join('');
  }

  function syncUrl(push = false) {
    const url = '?' + qs({ base: state.base, head: state.head, mode: state.mode, view: state.view, commit: state.view === 'commits' ? state.commit : '' });
    history[push ? 'pushState' : 'replaceState'](null, '', url);
  }

  async function loadRefs() {
    state.refs = await api('api/refs');
    fillRefs();
  }

  async function loadCompare({ keepScroll = false, quiet = false } = {}) {
    const y = window.scrollY;
    if (!quiet) $('#main').innerHTML = '<div class="loading">Comparing…</div>';
    $('#base').value = state.base; $('#head').value = state.head; $('#mode').value = state.mode;
    syncUrl();
    const before = state.cmp;
    try {
      state.cmp = await api('api/compare?' + qs({ base: state.base, head: state.head, mode: state.mode, uncommitted: state.includeUncommitted ? 1 : 0, committed: state.hideCommitted ? 0 : 1 }));
      tagFiles(state.cmp.files);
    } catch (e) {
      state.cmp = null;
      $('#summary').innerHTML = `<span class="err">${esc(e.message)}</span>`;
      $('#main').innerHTML = `<div class="error-box">${esc(e.message)}</div>`;
      $('#side-body').innerHTML = '';
      return;
    }
    if (state.view === 'commits') {
      const ids = new Set(state.cmp.commits.map((c) => c.sha));
      if (state.cmp.uncommitted) ids.add(UNCOMMITTED);
      if (!state.commit || !ids.has(state.commit)) state.commit = defaultCommit();
      if (state.commit) await loadCommit(state.commit, { quiet: true });
      else state.commitData = null;
    }
    await Promise.all([loadNotes(), loadChecks()]);
    render();
    if (keepScroll) window.scrollTo(0, y);
    return before;
  }

  function orderedCommits() {
    const list = [...state.cmp.commits];
    return state.settings.commitOrder === 'newest' ? list : list.reverse();
  }

  function defaultCommit() {
    const c = orderedCommits().find((x) => x.finishedFiles < x.files);
    if (c) return c.sha;
    if (state.cmp.uncommitted && state.cmp.uncommitted.files) return UNCOMMITTED;
    return orderedCommits()[0]?.sha || (state.cmp.uncommitted ? UNCOMMITTED : null);
  }

  async function loadCommit(sha, { quiet = false } = {}) {
    if (sha !== state.commit) state.commitFolded = false;
    state.commit = sha;
    syncUrl();
    if (!quiet) $('#main').innerHTML = '<div class="loading">Loading commit…</div>';
    try {
      state.commitData = await api('api/commit?' + qs({ sha, head: state.head }));
      tagFiles(state.commitData.files);
    } catch (e) {
      state.commitData = null;
      $('#main').innerHTML = `<div class="error-box">${esc(e.message)}</div>`;
      return;
    }
    if (!quiet) { await loadNotes(); render(); window.scrollTo(0, 0); }
  }

  // The list being reviewed right now: All changes, or the selected commit.
  function listing() {
    if (state.view === 'notes' || state.view === 'checks') return null;
    if (state.view === 'all') {
      const c = state.cmp;
      return c ? { track: 'all', commit: null, from: c.from, to: c.to, files: c.files } : null;
    }
    const d = state.commitData;
    return d ? { track: 'commit', commit: d.sha, from: d.from, to: d.to, files: d.files } : null;
  }

  function visibleFiles(lst) {
    const q = $('#filter').value.trim().toLowerCase();
    const hide = $('#hide-finished').checked;
    // The file shown in one-file full screen always stays, so finishing it never makes it vanish.
    return sortForReview(lst.files).filter((f) => f.path === state.solo
      || ((!q || f.path.toLowerCase().includes(q) || (f.oldPath || '').toLowerCase().includes(q)) && !(hide && f.state === 'finished')));
  }

  // ---------------------------------------------------------------- render
  function render() {
    renderSummary();
    renderSide();
    renderMain();
  }

  function renderSummary() {
    const c = state.cmp;
    if (!c) return;
    const lst = listing();
    const adds = c.files.reduce((n, f) => n + (f.additions || 0), 0);
    const dels = c.files.reduce((n, f) => n + (f.deletions || 0), 0);
    const r = state.refs;
    const usesRemote = [c.base, c.head].some((x) => x.startsWith('origin/'));
    const parts = [
      `<span><b>${c.commits.length}${c.truncatedCommits ? '+' : ''}</b> commit${c.commits.length === 1 ? '' : 's'}</span>`,
      `<span><b>${c.files.length}</b> file${c.files.length === 1 ? '' : 's'} <span class="add">+${adds}</span> <span class="del">−${dels}</span></span>`,
      c.mode === 'pr'
        ? (c.mergeBase ? `<span title="Diff starts where the branches split">from split point <span class="sha">${c.mergeBase.slice(0, 9)}</span></span>` : '<span class="warn">no common history: tip to tip</span>')
        : `<span>tip to tip from <span class="sha">${c.baseSha.slice(0, 9)}</span></span>`,
    ];
    if (c.onlyUncommitted) parts.push('<span class="warn" title="Hide committed is on: All changes shows only work that is not committed yet">uncommitted only</span>');
    else if (c.includeUncommitted) parts.push('<span class="warn" title="All changes includes work that is not committed yet">+ uncommitted</span>');
    else if (!c.onWorktree) parts.push('<span title="Uncommitted changes exist only for the checked-out branch">not checked out</span>');
    if (usesRemote || r.remotes.length) parts.push(`<span title="The helper never fetches; run git fetch yourself">origin fetched ${ago(r.lastFetch)}</span>`);
    const warnN = state.checks.filter((x) => x.severity === 'warn').length;
    if (state.checks.length) parts.push(`<button class="checks-btn${warnN ? ' warn' : ''}" data-view-go="checks" title="Open the Checks tab">${ICON.warn} ${warnN ? `${warnN} warning${warnN === 1 ? '' : 's'}` : `${state.checks.length} check note${state.checks.length === 1 ? '' : 's'}`}</button>`);
    if (c.jira && c.jira.length) parts.push(`<span class="ctx">${c.jira.map((k) => `<a class="jira" href="${esc((state.settings.jiraUrl || '') + k)}" target="_blank" rel="noopener" title="Open ${k} in Jira">${k} ↗</a>`).join(' ')}</span>`);
    if (c.taskDocs && c.taskDocs.length) parts.push(`<details class="docs-menu"><summary title="The task's docs, opened in the Markdown Reader">Task docs (${c.taskDocs.length})</summary><div class="docs-list">${c.taskDocs.map((d) => `<a href="/markdown-reader/?file=${encodeURIComponent(d)}" target="_blank" rel="noopener">${esc(basename(d).replace(/\.md$/, ''))}</a>`).join('')}</div></details>`);
    if (lst) {
      const total = lst.files.length;
      const done = lst.files.filter((f) => f.state === 'finished').length;
      const changed = lst.files.filter((f) => f.state === 'changed').length;
      const label = state.view === 'all' ? 'All changes' : state.commit === UNCOMMITTED ? 'Uncommitted' : 'This commit';
      parts.push(`<span class="progress" title="${label}: ${done} finished, ${changed} changed since you reviewed, ${total - done - changed} to review">
        ${label}: <b>${done}/${total}</b> finished${changed ? ` · <span class="warn">${changed} changed</span>` : ''}
        <span class="bar"><i style="width:${total ? (done / total) * 100 : 0}%"></i><i class="changed" style="width:${total ? (changed / total) * 100 : 0}%"></i></span>
        <button class="next-btn" id="next-unreviewed" ${done === total ? 'disabled' : ''}>Next unreviewed ↓</button>
        <button class="next-btn" id="finish-all" ${total ? '' : 'disabled'} title="${done === total ? 'Unmark every file shown here' : 'Mark every file shown here finished'}">${done === total && total ? 'Unfinish all' : 'Finish all'}</button></span>`);
    }
    $('#summary').innerHTML = parts.join('');
    $('#count-all').textContent = c.files.length;
    $('#count-commits').textContent = c.commits.length + (c.uncommitted && c.uncommitted.files ? ' + 1' : '');
    const openNotes = (state.allNotes || []).filter((n) => !n.resolved).length;
    $('#count-notes').textContent = openNotes || '';
    const warns = state.checks.filter((x) => x.severity === 'warn').length;
    $('#count-checks').textContent = warns || (state.checks.length ? '' : '');
    $('#count-checks').classList.toggle('warn-count', warns > 0);
    $('.side-tools').hidden = state.view === 'notes' || state.view === 'checks';
    syncGroupingSwitch();
    syncCommitTools();
    $('#committed-toggle').hidden = state.view !== 'all' || !c.onWorktree;
    $('#hide-committed').checked = state.hideCommitted;
    $('#uncommitted-toggle').hidden = state.view !== 'all' || !c.onWorktree || state.hideCommitted;
    $('#include-uncommitted').checked = state.includeUncommitted;
    $$('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.view === state.view));
  }

  function markButton(f, cls = 'mark') {
    const title = f.state === 'finished' ? 'Finished: click to unmark' : f.state === 'changed' ? 'Changed since you reviewed it: click to mark finished again' : 'Mark finished';
    return `<button class="${cls} ${f.state}" data-mark="${esc(f.path)}" title="${title}">${f.state === 'changed' ? ICON.dot : ICON.check}</button>`;
  }

  function statLabel(f) {
    if (f.binary) return '<span class="stat">bin</span>';
    return `<span class="stat"><span class="add-t">+${f.additions}</span> <span class="del-t">−${f.deletions}</span></span>`;
  }

  // Folder tree with single-child folder chains compressed ("app/Http/Broker/v3").
  function fileRow(f, showDir) {
    return `<div class="frow state-${f.state}${f.path === state.current ? ' current' : ''}" data-path="${esc(f.path)}" title="${esc(f.oldPath ? `${f.oldPath} → ${f.path}` : f.path)}">
      ${markButton(f)}<span class="status ${f.status}">${f.status}</span><span class="fname">${showDir && dirname(f.path) ? `<span class="fdir">${esc(shortDir(f.path))}</span>` : ''}${esc(basename(f.path))}</span>${treeNoteCount(f)}${treeCheckCount(f)}${statLabel(f)}</div>`;
  }
  // "app/Http/Broker/v3/Controllers/" -> "…/v3/Controllers/": enough to tell files apart in a layer.
  function shortDir(path) {
    const parts = dirname(path).split('/').filter(Boolean);
    return (parts.length > 2 ? '…/' : '') + parts.slice(-2).join('/') + '/';
  }

  function sideFiles(files) {
    return state.settings.grouping === 'layers' ? layerList(files) : fileTree(files);
  }

  function layerList(files) {
    const groups = new Map();
    for (const f of files) {
      const id = layerOf(f.path);
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push(f);
    }
    const rank = layerRank();
    return `<div class="tree layers">${[...groups.entries()].sort((a, b) => rank(a[0]) - rank(b[0])).map(([id, fs], i) => {
      const add = fs.reduce((n, f) => n + (f.additions || 0), 0), del = fs.reduce((n, f) => n + (f.deletions || 0), 0);
      return `<div class="layer"><div class="layer-head">${layerMark(fs, id)}<span class="layer-no">${i + 1}</span><b>${esc(layerLabel(id))}</b><span class="layer-count">${fs.length}</span><span class="spacer"></span><span class="stat"><span class="add-t">+${add}</span> <span class="del-t">−${del}</span></span></div>
        ${fs.map((f) => fileRow(f, true)).join('')}</div>`;
    }).join('')}</div>`;
  }

  function layerMark(files, id) {
    const done = files.filter((f) => f.state === 'finished').length;
    const st = done === files.length ? 'finished' : files.some((f) => f.state === 'changed') ? 'changed' : done ? 'partial' : 'none';
    return `<button class="mark ${st}" data-layer-mark="${id}" title="${done === files.length ? 'All finished: click to unmark' : `Mark all ${files.length} ${esc(layerLabel(id).toLowerCase())} finished (${done} done)`}">${st === 'changed' ? ICON.dot : ICON.check}</button>`;
  }

  function fileTree(files) {
    const root = { dirs: new Map(), files: [] };
    for (const f of files) {
      const parts = f.path.split('/');
      let node = root;
      for (const p of parts.slice(0, -1)) {
        if (!node.dirs.has(p)) node.dirs.set(p, { dirs: new Map(), files: [] });
        node = node.dirs.get(p);
      }
      node.files.push(f);
    }
    const renderNode = (node, prefix) => {
      let html = '<ul>';
      for (const [name, child] of [...node.dirs.entries()].sort()) {
        let label = name, n = child, path = prefix + name;
        while (n.files.length === 0 && n.dirs.size === 1) {
          const [k, v] = [...n.dirs.entries()][0];
          label += '/' + k; path += '/' + k; n = v;
        }
        html += `<li><div class="dir-row">${folderMark(files, path)}<button class="dir" data-dir="${esc(path)}">${ICON.chev}${ICON.folder}<span class="name">${esc(label)}</span></button></div>${renderNode(n, path + '/')}</li>`;
      }
      for (const f of node.files) {
        html += `<li>${fileRow(f, false)}</li>`;
      }
      return html + '</ul>';
    };
    return `<div class="tree">${renderNode(root, '')}</div>`;
  }

  function treeNoteCount(f) {
    const lst = listing();
    const n = lst ? openNotesCount(lst, f) : 0;
    return n ? `<span class="ncount" title="${n} open note${n === 1 ? '' : 's'}">${ICON.note}${n}</span>` : '';
  }

  function filesUnder(files, dir) { return files.filter((f) => f.path.startsWith(dir + '/')); }
  function folderMark(files, dir) {
    const inside = filesUnder(files, dir);
    const done = inside.filter((f) => f.state === 'finished').length;
    const state_ = done === inside.length ? 'finished' : inside.some((f) => f.state === 'changed') ? 'changed' : done ? 'partial' : 'none';
    const title = done === inside.length ? `All ${inside.length} files finished: click to unmark them` : `Mark all ${inside.length} files in this folder finished (${done} done)`;
    return `<button class="mark ${state_}" data-dir-mark="${esc(dir)}" title="${title}">${state_ === 'changed' ? ICON.dot : ICON.check}</button>`;
  }

  function ring(done, total, changed = 0) {
    const r = 10, c = 2 * Math.PI * r;
    const pct = total ? done / total : 0;
    const color = changed ? 'var(--warn)' : pct >= 1 ? 'var(--ok)' : 'var(--accent)';
    return `<svg class="ring" viewBox="0 0 26 26" title="${done}/${total}"><circle cx="13" cy="13" r="${r}" stroke="var(--border)" stroke-width="3" fill="none"/>
      <circle cx="13" cy="13" r="${r}" stroke="${color}" stroke-width="3" fill="none" stroke-dasharray="${c * pct} ${c}" transform="rotate(-90 13 13)" stroke-linecap="round"/>
      ${pct >= 1 && !changed ? '<path d="M9 13l3 3 5-6" stroke="var(--ok)" stroke-width="2" fill="none"/>' : ''}</svg>`;
  }

  function renderSide() {
    const c = state.cmp;
    if (!c) return;
    if (state.view === 'notes') return renderNotesSide();
    if (state.view === 'checks') return renderChecksSide();
    const body = $('#side-body');
    if (state.view === 'all') {
      const files = visibleFiles(listing());
      body.innerHTML = files.length ? sideFiles(files) : '<p class="empty">No files.</p>';
      return;
    }
    const newest = state.settings.commitOrder !== 'oldest';
    const q = $('#commit-filter').value.trim().toLowerCase();
    const st = state.commitStatus;
    const keep = (done, ...text) => (st === 'all' || (st === 'done') === done) && (!q || text.some((t) => String(t || '').toLowerCase().includes(q)));
    const filesOf = (sha) => state.commit === sha && state.commitData && !state.commitFolded ? `<div class="commit-files">${sideFiles(visibleFiles(listing()))}</div>` : '';
    const rowCls = (sha, extra = '') => `commit-row${extra}${state.commit === sha ? ' current' : ''}${state.commit === sha && state.commitFolded ? ' folded' : ''}`;
    const rows = [];
    const u = c.uncommitted;
    if (u && u.files && keep(u.finishedFiles >= u.files && !u.changedFiles, 'uncommitted changes')) {
      rows.push(`<div class="${rowCls(UNCOMMITTED, ' uncommitted')}" data-commit="${UNCOMMITTED}">
        ${commitMark(UNCOMMITTED, u.finishedFiles, u.files, u.changedFiles)}
        <div class="c-main"><div class="c-subject">${foldChev(UNCOMMITTED)}Uncommitted changes</div>
        <div class="c-meta"><span>${u.files} files</span><span class="add-t">+${u.additions}</span><span class="del-t">−${u.deletions}</span>${u.changedFiles ? `<span class="add-t" style="color:var(--warn)">${u.changedFiles} changed since review</span>` : ''}</div></div></div>${filesOf(UNCOMMITTED)}`);
    }
    const latest = c.commits[0]?.sha; // git log lists the newest commit first
    for (const cm of c.commits) {
      const done = cm.finishedFiles >= cm.files && cm.files > 0;
      if (!keep(done, cm.subject, cm.sha, cm.author)) continue;
      rows.push(`<div class="${rowCls(cm.sha, done ? ' done' : '')}" data-commit="${cm.sha}">
        ${commitMark(cm.sha, cm.finishedFiles, cm.files)}
        <div class="c-main"><div class="c-subject" title="${esc(cm.subject)}">${foldChev(cm.sha)}${esc(cm.subject)}</div>
        <div class="c-meta">${cm.sha === latest ? '<span class="latest-tag" title="The newest commit of the branch">latest</span>' : ''}<span class="mono">${cm.short}</span><span>${esc(cm.author)}</span><span title="${fullDate(cm.date)}">${ago(cm.date)}</span><span class="add-t">+${cm.additions}</span><span class="del-t">−${cm.deletions}</span></div></div></div>${filesOf(cm.sha)}`);
    }
    if (!newest) rows.reverse(); // oldest at the top, uncommitted work last
    const now = '<div class="tl-now"><svg viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6"/></svg>now</div>';
    const html = rows.length
      ? `<div class="commit-timeline ${newest ? 'newest' : 'oldest'}">${newest ? now : ''}${rows.join('')}${newest ? '' : now}</div>`
      : (c.commits.length ? '<p class="empty">No commits match the filter.</p>' : '');
    body.innerHTML = html || '<p class="empty">No commits between these branches.</p>';
  }

  function syncCommitTools() {
    $('#commit-tools').hidden = state.view !== 'commits';
    $$('#commit-order button').forEach((b) => b.classList.toggle('active', b.dataset.val === (state.settings.commitOrder === 'oldest' ? 'oldest' : 'newest')));
    $$('#commit-status button').forEach((b) => b.classList.toggle('active', b.dataset.val === state.commitStatus));
  }

  // The selected commit shows a chevron: click its row to fold / unfold its files.
  function foldChev(sha) {
    return state.commit === sha ? `<span class="c-fold" title="Fold / unfold the files">${ICON.chev}</span>` : '';
  }

  // The progress ring doubles as the commit's finish button.
  function commitMark(sha, done, total, changed = 0) {
    const all = total > 0 && done >= total && !changed;
    return `<button class="ring-btn" data-commit-mark="${sha}" data-finished="${all ? 0 : 1}" title="${all ? 'Finished: click to unmark the whole commit' : `Mark the whole commit finished (${done}/${total} files done)`}">${ring(done, total, changed)}</button>`;
  }

  function commitHeader() {
    const d = state.commitData;
    if (!d) return '';
    const order = orderedCommits().map((c) => c.sha);
    if (state.cmp.uncommitted && state.cmp.uncommitted.files) state.settings.commitOrder === 'oldest' ? order.push(UNCOMMITTED) : order.unshift(UNCOMMITTED);
    const i = order.indexOf(d.sha);
    const allDone = d.files.length && d.files.every((f) => f.state === 'finished');
    const nav = `<div class="nav">
      <button class="btn" data-goto="${order[i - 1] || ''}" ${i > 0 ? '' : 'disabled'}>${ICON.prev} Previous</button>
      <button class="btn" data-goto="${order[i + 1] || ''}" ${i >= 0 && i < order.length - 1 ? '' : 'disabled'}>Next ${ICON.next}</button>
      <span class="spacer"></span>
      <button class="btn ${allDone ? '' : 'primary'}" id="mark-commit" data-finished="${allDone ? 0 : 1}">${allDone ? 'Unmark whole commit' : `${ICON.check} Mark whole commit finished`}</button>
    </div>`;
    if (d.sha === UNCOMMITTED) {
      return `<div class="commit-head"><h2>Uncommitted changes</h2>
        <div class="meta"><span>Staged, unstaged and new files of the working tree, compared with the last commit</span></div>${nav}</div>`;
    }
    const [subject, ...rest] = d.message.split('\n');
    return `<div class="commit-head"><h2>${esc(subject)}</h2>
      <div class="meta"><span class="mono">${d.sha.slice(0, 12)}</span><span>${esc(d.author)} &lt;${esc(d.email)}&gt;</span><span title="${fullDate(d.date)}">${ago(d.date)}</span>
      ${d.parents.length > 1 ? '<span class="label">merge: diff against first parent</span>' : ''}
      <button class="tool" data-copy="${d.sha}">${ICON.copy} sha</button></div>
      ${rest.join('\n').trim() ? `<pre>${esc(rest.join('\n').trim())}</pre>` : ''}${nav}</div>`;
  }

  function cardKey(lst, f) { return `${lst.track}|${lst.commit || ''}|${f.path}`; }
  function isCollapsed(lst, f) {
    const k = cardKey(lst, f);
    if (state.solo === f.path) return false;  // the file shown alone stays open, even when finished
    if (state.collapsed.has(k)) return state.collapsed.get(k);
    if (f.noise && state.settings.hideNoise) return true;
    return f.state === 'finished' && state.settings.collapseFinished;
  }

  function fileHeader(lst, f) {
    const k = cardKey(lst, f);
    const layout = layoutFor(f);
    const labels = (f.labels || []).map((l) => `<span class="label">${l}</span>`).join('');
    return `<div class="file-head">
      <button class="toggle" data-act="toggle" title="Collapse / expand">${ICON.chev}</button>
      <span class="status ${f.status}" title="${{ A: 'added', M: 'modified', D: 'deleted', R: 'renamed', C: 'copied' }[f.status] || f.status}">${f.status}</span>
      <span class="path" title="${esc(f.path)}">${f.oldPath ? `<span class="from">${esc(f.oldPath)}</span> → ` : ''}<span class="dirname">${esc(dirname(f.path))}</span><b>${esc(basename(f.path))}</b></span>
      ${labels}${f.untracked && !labels ? '<span class="label">new</span>' : ''}
      ${f.status === 'R' ? `<span class="label" title="git matched the old and new file by content">renamed${f.similarity ? ` · ${f.similarity}% same` : ''}</span>` : ''}
      ${f.state === 'changed' ? `<span class="label changed" title="Marked finished ${fullDate(f.reviewedAt)}; changed since">changed since review</span>` : ''}
      ${statLabel(f)}
      ${openNotesCount(lst, f) ? `<span class="ncount" title="Open notes on this file">${ICON.note}${openNotesCount(lst, f)}</span>` : ''}
      ${fileCheckChip(lst, f)}
      ${f.noise ? '<span class="label" title="Lock, minified or generated file: collapsed by default">noise</span>' : ''}
      ${state.settings.checkSize && (f.additions || 0) + (f.deletions || 0) > LARGE_FILE ? `<span class="label warn-label" title="More than ${LARGE_FILE} changed lines: hard to review in one go">large change</span>` : ''}
      ${f.state === 'changed' ? `<button class="tool ${state.since.has(k) ? 'on' : ''}" data-act="since" title="Show only what changed since you marked it finished">${ICON.history} since my review</button>` : ''}
      <button class="tool" data-act="layout" title="Switch side by side / unified for this file">${layout === 'split' ? ICON.unified : ICON.split}</button>
      <button class="tool ${wrapFor(f) ? 'on' : ''}" data-act="wrap" title="${wrapFor(f) ? 'Long lines wrap: click to scroll sideways' : 'Long lines scroll sideways: click to wrap'} (w)">${ICON.wrap}</button>
      ${isMd(f) && !f.binary ? `<button class="tool ${mdPreview(k) ? 'on' : ''}" data-act="md" title="${mdPreview(k) ? 'Rendered Markdown with changes: click for the raw text diff' : 'Raw text diff: click for the rendered Markdown'}">${ICON.file} ${mdPreview(k) ? 'preview' : 'raw'}</button>` : ''}
      <button class="tool ${state.full.has(k) ? 'on' : ''}" data-act="full" title="Show the whole file">${ICON.file} full</button>
      <button class="tool" data-act="refresh-file" title="Refresh in place (F5): reload this file's changes without leaving focus / full screen">${ICON.refresh}</button>
      <button class="tool" data-act="fold-all" title="${(state.folds.get(k) || new Set()).size ? 'Unfold everything in this file' : 'Fold all methods, functions and doc comments'} (z)">${(state.folds.get(k) || new Set()).size ? ICON.unfold : ICON.fold}</button>
      ${state.solo === f.path ? `<button class="tool next-review" data-act="next-review" title="Open the next file that still needs review (shift + N)">Next to review ${ICON.next}</button>` : ''}
      <button class="tool ${state.solo === f.path ? 'on' : ''}" data-act="solo" title="${state.solo === f.path ? 'Leave full screen (Esc)' : 'Full screen: only this file (shift + F)'}">${state.solo === f.path ? ICON.shrink : ICON.expand}</button>
      <button class="tool" data-act="copy-path" title="Copy path">${ICON.copy}</button>
      ${f.status !== 'D' ? `<button class="tool" data-act="ide" title="Open in your IDE (o)">${ICON.ide}</button>` : ''}
      <button class="finish ${f.state}" data-act="mark"><span class="box">${ICON.check}</span>${f.state === 'finished' ? 'Finished' : f.state === 'changed' ? 'Re-check' : 'Finish'}</button>
    </div>`;
  }

  let observer;
  function renderMain() {
    const lst = listing();
    const main = $('#main');
    if (!state.cmp) return;
    if (state.view === 'notes') return renderSummaryPage();
    if (state.view === 'checks') return renderChecksPage();
    if (!lst) {
      main.innerHTML = state.view === 'commits' ? '<div class="empty"><h3>No commits</h3>Nothing between these two branches.</div>' : '';
      return;
    }
    const files = visibleFiles(lst);
    let html = state.view === 'commits' ? commitHeader() : '';
    if (!lst.files.length) {
      html += `<div class="empty"><h3>No changes</h3>${state.view !== 'all' ? 'This commit changes no files.' : state.cmp.onlyUncommitted ? 'Nothing uncommitted. Uncheck <b>hide committed</b> to review the whole branch.' : 'These two refs have the same content.'}</div>`;
    } else if (!files.length) {
      html += '<div class="empty">No file matches the filter.</div>';
    }
    html += files.map((f, i) => {
      const collapsed = isCollapsed(lst, f);
      return `<section class="file state-${f.state}${collapsed ? ' collapsed' : ''}" data-i="${lst.files.indexOf(f)}" data-path="${esc(f.path)}">
        ${fileHeader(lst, f)}<div class="banner-slot"></div><div class="symbols-slot"></div><div class="file-body"><div class="file-msg">Loading diff…</div></div></section>`;
    }).join('');
    main.innerHTML = html;
    if (state.solo) {
      const sec = sectionFor(state.solo);
      if (sec) sec.classList.add('solo-file'); else { state.solo = null; document.body.classList.remove('solo'); }
    }

    if (observer) observer.disconnect();
    observer = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting) { observer.unobserve(e.target); loadCard(e.target); }
      }
    }, { rootMargin: '800px 0px' });
    $$('section.file', main).forEach((s) => {
      if (s.classList.contains('collapsed')) return;
      const f = lst.files[+s.dataset.i];
      if (state.diffCache.has(diffKey(lst, f))) loadCard(s); // instant from cache, keeps scroll steady on refresh
      else observer.observe(s);
    });
    trackCurrent();
  }

  // Side by side without wrapping: both halves stay on screen (50 / 50) and scroll sideways with a scrollbar
  // under each half (pinned at the bottom of the file while it is in view), shift + wheel or a touchpad.
  // By default the two halves move together, so the same columns stay lined up for comparing.
  function setupSplitScroll(section) {
    const body = $('.file-body', section);
    const table = $('table.diff.split:not(.wrap)', body);
    if (!table) return;
    const sync = state.settings.syncSides !== false;
    const cells = { l: $$('td.code.split-l:not(.empty) .cx', table), r: $$('td.code:not(.split-l):not(.empty) .cx', table) };
    const cellW = { l: $('td.code.split-l', table)?.clientWidth || 0, r: $('td.code:not(.split-l)', table)?.clientWidth || 0 };
    const over = {};
    for (const side of ['l', 'r']) over[side] = Math.max(0, Math.max(0, ...cells[side].map((el) => el.scrollWidth)) - cellW[side] + 16);
    if (over.l <= 16 && over.r <= 16) return;
    if (sync) over.l = over.r = Math.max(over.l, over.r);  // same range on both, so they can stay in step
    const bar = document.createElement('div');
    bar.className = 'hscroll';
    bar.innerHTML = ['l', 'r'].map((side) => `<span></span><div class="hs" data-side="${side}">${over[side] > 16 ? `<div style="width:${cellW[side] + over[side]}px"></div>` : ''}</div>`).join('');
    body.append(bar);
    const scroller = { l: $('.hs[data-side="l"]', bar), r: $('.hs[data-side="r"]', bar) };
    // Move one half (and, when linked, the other one to the same spot): code and scrollbars together.
    const move = (side, x) => {
      x = Math.max(0, Math.min(over[side], x));
      for (const sd of sync ? ['l', 'r'] : [side]) {
        if (over[sd] <= 16) continue;
        table.style.setProperty(`--sx-${sd}`, x + 'px');
        if (scroller[sd].scrollLeft !== x) scroller[sd].scrollLeft = x;
      }
    };
    for (const side of ['l', 'r']) {
      scroller[side].addEventListener('scroll', () => move(side, scroller[side].scrollLeft), { passive: true });
    }
    table.addEventListener('wheel', (e) => {
      const dx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.shiftKey ? e.deltaY : 0;
      if (!dx) return;
      const td = e.target.closest('td');
      if (!td) return;
      const side = td.classList.contains('split-l') || (td.classList.contains('ln') && !td.previousElementSibling) ? 'l' : 'r';
      if (over[side] <= 16) return;
      e.preventDefault();
      move(side, (parseFloat(table.style.getPropertyValue(`--sx-${side}`)) || 0) + dx);
    }, { passive: false });
  }

  // The Layers / Folders switch in the sidebar shows the current grouping.
  function syncGroupingSwitch() {
    $$('#grouping button').forEach((b) => b.classList.toggle('active', b.dataset.val === (state.settings.grouping || 'layers')));
  }

  // Long lines: the setting, unless switched for this file with its wrap button.
  function wrapFor(f) {
    return state.wrap.has(f.path) ? state.wrap.get(f.path) : state.settings.longLines === 'wrap';
  }

  // Added or deleted files have only one side: one column reads better.
  function layoutFor(f) {
    return state.layout.get(f.path) || (f.status === 'A' || f.status === 'D' ? 'unified' : effectiveLayout());
  }

  function effectiveLayout() {
    const l = state.settings.layout;
    if (l === 'auto') return $('#main').clientWidth >= 1100 ? 'split' : 'unified';
    return l || 'split';
  }

  // ---------------------------------------------------------------- diffs
  function diffKey(lst, f) {
    const k = cardKey(lst, f);
    const ctx = state.full.has(k) ? 'full' : state.settings.context;
    return [lst.from, lst.to, f.path, f.hash, ctx, state.settings.ignoreWhitespace ? 1 : 0, state.since.has(k) ? 'since' : ''].join('|');
  }

  function sectionFor(path) { return $$('#main section.file').find((s) => s.dataset.path === path); }

  async function loadCard(section) {
    const lst = listing();
    if (!lst) return;
    const f = lst.files[+section.dataset.i];
    if (!f) return;
    const k = cardKey(lst, f);
    const body = $('.file-body', section);
    const banner = $('.banner-slot', section);
    const sinceMode = state.since.has(k) && f.state === 'changed';
    banner.innerHTML = sinceMode
      ? `<div class="banner">Showing only what changed since you marked it finished (${ago(f.reviewedAt)}).<span class="spacer"></span><button class="btn" data-act="since">Show full diff</button><button class="btn primary" data-act="mark">${ICON.check} Mark finished again</button></div>`
      : f.state === 'changed' ? `<div class="banner">This file changed after you marked it finished (${ago(f.reviewedAt)}).<span class="spacer"></span><button class="btn" data-act="since">${ICON.history} Show only what changed since</button></div>` : '';
    if (state.solo === f.path && f.state === 'finished') banner.innerHTML = soloNextBanner(lst, f);

    if (f.binary) { body.innerHTML = '<div class="file-msg">Binary file, not shown.</div>'; return; }
    const size = (f.additions || 0) + (f.deletions || 0);
    if (size > LARGE_DIFF && !section.dataset.forceLoad && !sinceMode) {
      body.innerHTML = `<div class="file-msg">Large diff (${size} lines). <button class="btn" data-act="load-large">Load diff</button></div>`;
      return;
    }
    if (isMd(f) && mdPreview(k) && !sinceMode) return renderMdDiff(section, lst, f);
    const key = diffKey(lst, f);
    let parsed = state.diffCache.get(key);
    if (!parsed) {
      body.innerHTML = '<div class="file-msg">Loading diff…</div>';
      try {
        const ctx = state.full.has(k) ? 'full' : state.settings.context;
        const data = sinceMode
          ? await api('api/since?' + qs({ head: state.head, track: lst.track, commit: lst.commit, path: f.path, to: lst.to, context: ctx }))
          : await api('api/diff?' + qs({ from: lst.from, to: lst.to, path: f.path, old: f.oldPath, untracked: f.untracked ? 1 : '', context: ctx, ws: state.settings.ignoreWhitespace ? 1 : '' }));
        parsed = parseDiff(data.diff);
        state.diffCache.set(key, parsed);
      } catch (e) {
        body.innerHTML = `<div class="file-msg error-box">${esc(e.message)}</div>`;
        return;
      }
      if (!section.isConnected) return;
    }
    if (parsed.binary) { body.innerHTML = '<div class="file-msg">Binary file, not shown.</div>'; return; }
    if (!parsed.hunks.length) {
      body.innerHTML = `<div class="file-msg">${sinceMode ? 'Same content as the version you reviewed.' : state.settings.ignoreWhitespace ? 'Only whitespace changed (hidden by your settings).' : f.status === 'R' ? 'Renamed without changes.' : 'No content changes.'}</div>`;
      return;
    }
    if (!sinceMode && state.settings.showMoves) await ensureMoves(lst);
    if (!section.isConnected) return;
    body.innerHTML = renderDiff(parsed, f, lst, k, { noteable: !sinceMode });
    setupSplitScroll(section);
    if (!sinceMode && f.status !== 'D') await decorateFolds(section, lst, f, k);
    if (state.solo === f.path && section.isConnected) renderSoloOutline(section, lst, f, parsed);
    if (state.editor && state.editor.k === k) focusEditor(section);
    if (!sinceMode && state.settings.showSymbols) renderSymbols(section, lst, f, parsed);
    else $('.symbols-slot', section).innerHTML = '';
  }

  // ---------------------------------------------------------------- markdown preview
  // .md files open rendered: unchanged blocks plain, removed blocks red, added blocks green.
  // A changed Mermaid diagram is drawn twice, the old one in red and the new one in green.
  const isMd = (f) => /\.(md|markdown)$/i.test(f.path);
  const mdPreview = (k) => !state.mdRaw.has(k);
  const MD_LIBS = [
    'https://cdnjs.cloudflare.com/ajax/libs/marked/12.0.2/marked.min.js',
    'https://cdnjs.cloudflare.com/ajax/libs/dompurify/3.1.6/purify.min.js',
    'https://cdn.jsdelivr.net/npm/mermaid@10.9.1/dist/mermaid.min.js',
  ];
  let mdLibs = null;
  function loadMdLibs() {
    mdLibs ||= Promise.all(MD_LIBS.map((src) => new Promise((ok, fail) => {
      const el = document.createElement('script');
      el.src = src; el.onload = ok; el.onerror = () => fail(new Error('Could not load ' + src));
      document.head.append(el);
    }))).then(() => marked.use({ gfm: true, breaks: false }));
    return mdLibs;
  }

  // One block per top-level token; lists are split per item so one changed item does not mark the whole list.
  function mdBlocks(text) {
    const out = [];
    for (const t of marked.lexer(text || '')) {
      if (t.type === 'space') continue;
      if (t.type === 'list') {
        t.items.forEach((it, i) => {
          const start = t.ordered ? (t.start === '' ? 1 : +t.start) + i : 0;
          const body = it.raw.replace(/^\s*([-*+]|\d+[.)])\s+/, '').trimEnd();
          out.push({ type: 'item', key: 'li:' + body.trim(), md: t.ordered ? `${start}. ${body}` : `- ${body}` });
        });
        continue;
      }
      const raw = t.raw.trimEnd();
      if (t.type === 'code' && t.lang === 'mermaid') out.push({ type: 'mermaid', key: 'mmd:' + t.text.trim(), src: t.text });
      else out.push({ type: t.type, key: t.type + ':' + raw.trim().replace(/\s+/g, ' '), md: raw, tok: t });
    }
    return out;
  }

  // Longest common subsequence of block keys: a list of ['=' | '-' | '+', block].
  function diffBlocks(a, b) {
    const n = a.length, m = b.length;
    const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[i].key === b[j].key ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    const ops = [];
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (a[i].key === b[j].key) { ops.push(['=', b[j]]); i++; j++; }
      else if (L[i + 1][j] >= L[i][j + 1]) ops.push(['-', a[i++]]);
      else ops.push(['+', b[j++]]);
    }
    while (i < n) ops.push(['-', a[i++]]);
    while (j < m) ops.push(['+', b[j++]]);
    return ops;
  }

  const mdHtml = (md) => DOMPurify.sanitize(marked.parse(md));

  async function renderMdDiff(section, lst, f) {
    const body = $('.file-body', section);
    body.innerHTML = '<div class="file-msg">Loading preview…</div>';
    let oldText = '', newText = '';
    try {
      await loadMdLibs();
      const [o, n] = await Promise.all([
        f.status === 'A' || f.untracked ? { content: '' } : api('api/blob?' + qs({ ref: lst.from, path: f.oldPath || f.path })),
        f.status === 'D' ? { content: '' } : api('api/blob?' + qs({ ref: lst.to, path: f.path })),
      ]);
      oldText = o.content; newText = n.content;
    } catch (e) {
      body.innerHTML = `<div class="file-msg error-box">${esc(e.message)}</div>`;
      return;
    }
    if (!section.isConnected) return;
    const ops = diffBlocks(mdBlocks(oldText), mdBlocks(newText));
    const full = state.full.has(cardKey(lst, f));
    const changed = ops.map((op) => op[0] !== '=');
    const near = (i) => full || changed.slice(Math.max(0, i - 2), i + 3).some(Boolean); // keep 2 blocks of context
    const mermaids = [];
    const mmd = (src, kind) => { mermaids.push({ src, kind }); return `<div class="md-mermaid ${kind}" data-mmd="${mermaids.length - 1}"><span class="md-tag">${{ old: 'old diagram', new: 'new diagram', same: 'diagram' }[kind]}</span><div class="mmd-svg">Drawing…</div></div>`; };
    let html = '', hidden = 0;
    const used = new Set(); // added tables already shown inside a row-level table diff
    const flush = () => { if (hidden) html += `<div class="md-gap">${hidden} unchanged block${hidden === 1 ? '' : 's'} (turn on <b>full</b> to show them)</div>`; hidden = 0; };
    for (let i = 0; i < ops.length; i++) {
      const [op, b] = ops[i];
      if (used.has(i)) continue;
      if (op === '=' && !near(i)) { hidden++; continue; }
      flush();
      // A changed table (removed, then added in the same run of changes, same columns): one table with only the changed rows.
      if (op === '-' && b.type === 'table') {
        let j = i + 1;
        while (j < ops.length && ops[j][0] !== '=' && !(ops[j][0] === '+' && ops[j][1].type === 'table')) j++;
        if (j < ops.length && ops[j][0] === '+' && sameColumns(b.tok, ops[j][1].tok)) {
          html += tableDiff(b.tok, ops[j][1].tok, full);
          used.add(j); continue;
        }
      }
      // A removed diagram right before an added one: old and new side by side.
      if (op === '-' && b.type === 'mermaid' && ops[i + 1]?.[0] === '+' && ops[i + 1][1].type === 'mermaid') {
        html += `<div class="md-pair">${mmd(b.src, 'old')}${mmd(ops[i + 1][1].src, 'new')}</div>`;
        i++; continue;
      }
      const cls = { '=': 'same', '-': 'del', '+': 'add' }[op];
      if (b.type === 'mermaid') html += mmd(b.src, { '=': 'same', '-': 'old', '+': 'new' }[op]);
      else html += `<div class="md-block ${cls}">${mdHtml(b.md)}</div>`;
    }
    flush();
    body.innerHTML = `<div class="md-preview markdown">${html || '<p class="md-gap">No content changes.</p>'}</div>`;
    $$('.md-preview pre code', body).forEach((c) => { try { hljs.highlightElement(c); } catch { /* unknown language */ } });
    $$('.md-block.del', body).forEach((d) => { const a = d.nextElementSibling; if (a && a.matches('.md-block.add')) markChangedWords(d, a); });
    $$('.md-table-diff tr.del', body).forEach((d) => {
      // Pair a run of removed rows with the run of added rows right after it, one by one.
      if (d.previousElementSibling?.matches('tr.del')) return;
      const dels = [], adds = [];
      let r = d;
      for (; r && r.matches('tr.del'); r = r.nextElementSibling) dels.push(r);
      for (; r && r.matches('tr.add'); r = r.nextElementSibling) adds.push(r);
      dels.forEach((x, k) => { if (adds[k]) markChangedWords(x, adds[k]); });
    });
    await drawMermaids(body, mermaids);
  }

  const cellText = (c) => c.text.trim().replace(/\s+/g, ' ');
  const sameColumns = (a, b) => a.header.length === b.header.length && a.header.every((c, i) => cellText(c) === cellText(b.header[i]));

  // Header + changed rows only (removed red, added green), 1 unchanged row of context, the rest folded.
  function tableDiff(oldT, newT, full) {
    const key = (row) => row.map(cellText).join(' | ');
    const ops = diffBlocks(oldT.rows.map((r) => ({ key: key(r), r })), newT.rows.map((r) => ({ key: key(r), r })));
    const align = (i) => (newT.align[i] ? ` style="text-align:${newT.align[i]}"` : '');
    const cells = (row, tag) => row.map((c, i) => `<${tag}${align(i)}>${DOMPurify.sanitize(marked.parseInline(c.text))}</${tag}>`).join('');
    const cols = newT.header.length + 1;
    const changed = ops.map((op) => op[0] !== '=');
    const near = (i) => full || changed.slice(Math.max(0, i - 1), i + 2).some(Boolean);
    let rows = '', hidden = 0;
    const flush = () => { if (hidden) rows += `<tr class="gap"><td colspan="${cols}">⋯ ${hidden} unchanged row${hidden === 1 ? '' : 's'}</td></tr>`; hidden = 0; };
    ops.forEach(([op, x], i) => {
      if (op === '=' && !near(i)) { hidden++; return; }
      flush();
      rows += `<tr class="${{ '=': 'same', '-': 'del', '+': 'add' }[op]}"><td class="sign">${op === '=' ? '' : op === '-' ? '−' : '+'}</td>${cells(x.r, 'td')}</tr>`;
    });
    flush();
    const nDel = ops.filter((o) => o[0] === '-').length, nAdd = ops.filter((o) => o[0] === '+').length;
    return `<div class="md-block table-diff"><div class="md-table-note">Table: ${nAdd ? `<span class="add-t">+${nAdd}</span> ` : ''}${nDel ? `<span class="del-t">−${nDel}</span> ` : ''}row${nAdd + nDel === 1 ? '' : 's'} changed, of ${newT.rows.length}</div>
      <table class="md-table-diff"><thead><tr><th class="sign"></th>${cells(newT.header, 'th')}</tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  // A removed block followed by an added one: highlight only the words that differ.
  function markChangedWords(oldEl, newEl) {
    const words = (el) => {
      const out = [];
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n; (n = walk.nextNode());) if (!n.parentElement.closest('.sign')) n.textContent.split(/(\s+)/).forEach((w) => { if (w && !/^\s+$/.test(w)) out.push({ n, w }); });
      return out;
    };
    const a = words(oldEl), b = words(newEl);
    if (!a.length || !b.length || a.length * b.length > 400000) return;
    const L = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
    for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) L[i][j] = a[i].w === b[j].w ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    if (L[0][0] < Math.min(a.length, b.length) / 3) return; // mostly rewritten: the block colours say enough
    const keepA = new Set(), keepB = new Set();
    for (let i = 0, j = 0; i < a.length && j < b.length;) {
      if (a[i].w === b[j].w) { keepA.add(i++); keepB.add(j++); } else if (L[i + 1][j] >= L[i][j + 1]) i++; else j++;
    }
    const wrap = (list, keep, cls) => {
      // Rebuild each text node, wrapping its changed words (in order) in a mark.
      const idx = new Map();
      list.forEach((x, i) => { if (!idx.has(x.n)) idx.set(x.n, []); idx.get(x.n).push(!keep.has(i)); });
      for (const [n, flags] of idx) {
        if (!flags.some(Boolean)) continue;
        const frag = document.createDocumentFragment();
        let k = 0;
        for (const part of n.textContent.split(/(\s+)/)) {
          if (!part) continue;
          if (/^\s+$/.test(part)) { frag.append(part); continue; }
          if (flags[k++]) { const m = document.createElement('mark'); m.className = cls; m.textContent = part; frag.append(m); } else frag.append(part);
        }
        n.replaceWith(frag);
      }
    };
    wrap(a, keepA, 'w-del');
    wrap(b, keepB, 'w-add');
  }

  // Old diagrams in red, new in green, unchanged in the normal theme colours.
  const MMD_COLORS = {
    old: { primaryColor: '#ffebe9', primaryBorderColor: '#cf222e', primaryTextColor: '#5c0a0f', secondaryColor: '#ffd7d5', tertiaryColor: '#fff5f4', lineColor: '#cf222e', textColor: '#5c0a0f', clusterBkg: '#fff5f4', clusterBorder: '#cf222e', noteBkgColor: '#ffebe9', noteBorderColor: '#cf222e', actorBorder: '#cf222e', actorBkg: '#ffebe9', signalColor: '#cf222e', signalTextColor: '#5c0a0f' },
    new: { primaryColor: '#e6ffec', primaryBorderColor: '#1a7f37', primaryTextColor: '#0a3d1a', secondaryColor: '#ccffd8', tertiaryColor: '#f3fff5', lineColor: '#1a7f37', textColor: '#0a3d1a', clusterBkg: '#f3fff5', clusterBorder: '#1a7f37', noteBkgColor: '#e6ffec', noteBorderColor: '#1a7f37', actorBorder: '#1a7f37', actorBkg: '#e6ffec', signalColor: '#1a7f37', signalTextColor: '#0a3d1a' },
  };
  let mmdSeq = 0;
  async function drawMermaids(root, list) {
    const dark = themeOf(state.settings.theme).dark;
    for (const box of $$('[data-mmd]', root)) {
      const { src, kind } = list[+box.dataset.mmd];
      const vars = MMD_COLORS[kind];
      mermaid.initialize(vars
        ? { startOnLoad: false, securityLevel: 'strict', theme: 'base', themeVariables: { ...vars, fontFamily: 'Inter, sans-serif' } }
        : { startOnLoad: false, securityLevel: 'strict', theme: dark ? 'dark' : 'default', fontFamily: 'Inter, sans-serif' });
      try {
        const { svg } = await mermaid.render(`crh-mmd-${++mmdSeq}`, src);
        $('.mmd-svg', box).innerHTML = svg;
      } catch (e) {
        $('.mmd-svg', box).innerHTML = `<div class="error-box">Mermaid error: ${esc(e.message || String(e))}</div><pre>${esc(src)}</pre>`;
      }
    }
  }

  // ---------------------------------------------------------------- moved code
  const movesKey = (lst) => `${lst.from}|${lst.to}`;
  async function ensureMoves(lst) {
    const key = movesKey(lst);
    if (!state.moves.has(key)) {
      state.moves.set(key, api('api/moves?' + qs({ from: lst.from, to: lst.to })).then((d) => d.files).catch(() => ({})));
    }
    const v = state.moves.get(key);
    if (v instanceof Promise) state.moves.set(key, await v);
  }
  function movesFor(lst, f) {
    const files = state.moves.get(movesKey(lst));
    if (!files || files instanceof Promise) return null;
    const o = files[f.oldPath || f.path], n = files[f.path];
    return o || n ? { old: (o || {}).old || [], new: (n || {}).new || [] } : null;
  }

  // ---------------------------------------------------------------- changed classes & methods
  const OUTLINE_EXT = /\.(php|js|mjs|cjs|ts|tsx|jsx|vue)$/i;
  async function outlineOf(ref, path, hash) {
    const key = `${ref}|${path}|${hash}`;
    if (!state.outlines.has(key)) state.outlines.set(key, api('api/outline?' + qs({ ref, path })).then((d) => d.symbols).catch(() => []));
    return state.outlines.get(key);
  }

  async function renderSymbols(section, lst, f, parsed) {
    const slot = $('.symbols-slot', section);
    if (!OUTLINE_EXT.test(f.path) || /\.blade\.php$/.test(f.path) || f.binary) { slot.innerHTML = ''; return; }
    const added = [], removed = [];
    // Blank lines added or removed between declarations change nothing worth naming.
    for (const h of parsed.hunks) for (const l of h.lines) { if (!l.s.trim()) continue; if (l.t === '+') added.push(l.n); if (l.t === '-') removed.push(l.o); }
    const [newSyms, oldSyms] = await Promise.all([
      f.status === 'D' ? [] : outlineOf(lst.to, f.path, f.hash),
      f.status === 'A' ? [] : outlineOf(lst.from, f.oldPath || f.path, 'from'),
    ]);
    if (!section.isConnected) return;
    // The smallest declaration around a line, its doc comment included.
    const innermost = (syms, line) => syms.filter((x) => (x.start || x.line) <= line && line <= x.end).sort((a, b) => (a.end - a.line) - (b.end - b.line))[0];
    const oldNames = new Set(oldSyms.map((x) => x.full)), newNames = new Set(newSyms.map((x) => x.full));
    const touched = new Set();
    added.forEach((n) => { const x = innermost(newSyms, n); if (x) touched.add(x.full); });
    removed.forEach((o) => { const x = innermost(oldSyms, o); if (x) touched.add(x.full); });
    const groups = {
      changed: newSyms.filter((x) => oldNames.has(x.full) && touched.has(x.full)),
      added: newSyms.filter((x) => !oldNames.has(x.full)),
      removed: oldSyms.filter((x) => !newNames.has(x.full)),
    };
    // A new class lists its methods as new too: keep the class only, unless there are few.
    if (f.status === 'A' && groups.added.length > 8) groups.added = groups.added.filter((x) => x.kind !== 'method');
    const chip = (x, side, cls) => `<span class="sym ${cls}" title="${esc(x.full)} · ${x.kind} · line ${x.line}">
      <button class="sym-name" data-sym-side="${side}" data-sym-line="${x.line}">${x.kind === 'method' || x.kind === 'function' ? `${esc(x.name)}()` : `<i>${esc(x.kind)}</i> ${esc(x.name)}`}</button>
      ${x.name === 'anonymous' ? '' : `<button class="sym-uses" data-sym-uses="${esc(x.name)}" data-sym-ref="${side === 'old' ? esc(lst.from) : esc(lst.to)}" title="Where is ${esc(x.name)} used?">uses</button>`}</span>`;
    const part = (label, list, side, cls) => list.length ? `<span class="sym-group"><span class="sym-label ${cls}">${label}</span>${list.map((x) => chip(x, side, cls)).join('')}</span>` : '';
    const html = part('Changed', groups.changed, 'new', 'changed') + part('New', groups.added, 'new', 'added') + part('Removed', groups.removed, 'old', 'removed');
    slot.innerHTML = html ? `<div class="symbols">${html}</div>` : '';
  }

  // Scroll to a line of a file in the current view, opening hidden lines when needed.
  async function goToLine(path, side, line) {
    const section = sectionFor(path);
    if (!section) return toast(`${basename(path)} is not in this view`);
    const lst = listing();
    const f = lst.files[+section.dataset.i];
    const k = cardKey(lst, f);
    state.collapsed.set(k, false);
    section.classList.remove('collapsed');
    await loadCard(section);
    const find = () => $(`td.ln[data-side="${side}"][data-line="${line}"]`, section) || $(`td.ln[data-line="${line}"]`, section);
    let cell = find();
    if (!cell) { state.full.add(k); await loadCard(section); cell = find(); }
    if (!cell) return section.scrollIntoView({ block: 'start' });
    const row = cell.closest('tr');
    row.scrollIntoView({ block: 'center' });
    row.classList.remove('flash-row'); void row.offsetWidth; row.classList.add('flash-row');
  }

  // ---------------------------------------------------------------- history / usages pop-ups
  function openInfo(title, html) {
    $('#info-title').innerHTML = title;
    $('#info-body').innerHTML = html;
    $('#info-modal').hidden = false;
  }

  async function showHistory(section, hunkIndex) {
    const lst = listing();
    const f = lst.files[+section.dataset.i];
    const parsed = state.diffCache.get(diffKey(lst, f));
    const h = parsed.hunks[hunkIndex];
    const oldPath = f.oldPath || f.path;
    const hasOld = f.status !== 'A' && h.oldNext > h.oldFirst && lst.from !== '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
    openInfo(`History · <span class="mono">${esc(basename(f.path))}</span>`, '<div class="loading">Asking git…</div>');
    let data;
    try {
      data = await api('api/blame?' + qs(hasOld
        ? { ref: lst.from, path: oldPath, start: h.oldFirst, end: h.oldNext - 1 }
        : { ref: lst.to === WORKTREE ? WORKTREE : lst.to, path: f.path, start: 0, end: 0 }));
    } catch (e) { return openInfo('History', `<div class="error-box">${esc(e.message)}</div>`); }
    const inRange = new Set(state.cmp.commits.map((c) => c.sha));
    const commitLink = (sha, short) => inRange.has(sha)
      ? `<button class="link mono" data-open-commit="${sha}" title="Open this commit in the review">${short}</button>`
      : `<button class="link mono" data-copy="${sha}" title="Copy the sha">${short}</button>`;
    const blameHtml = hasOld
      ? `<h4>Before this change, lines ${h.oldFirst}–${h.oldNext - 1} were last changed in</h4>
        <div class="hist-list">${data.blame.map((b) => `<div class="hist-row">
          ${b.uncommitted ? '<span class="mono">not committed</span>' : commitLink(b.sha, b.sha.slice(0, 9))}
          <span class="hist-lines">line${b.start === b.end ? ` ${b.start}` : `s ${b.start}–${b.end}`}</span>
          <span class="hist-subject">${esc(b.summary)}</span><span class="hist-meta">${esc(b.author)} · ${ago(b.date)}</span></div>`).join('') || '<p class="empty">No history for these lines.</p>'}</div>`
      : '<p class="hist-note">These lines are new: they have no history yet.</p>';
    openInfo(`History · <span class="mono">${esc(f.path)}</span>`, `${blameHtml}
      <h4>Recent commits on this file</h4>
      <div class="hist-list">${data.history.map((c) => `<div class="hist-row">${commitLink(c.sha, c.short)}<span class="hist-subject">${esc(c.subject)}</span><span class="hist-meta">${esc(c.author)} · ${ago(c.date)}</span></div>`).join('') || '<p class="empty">No commits yet.</p>'}</div>`);
  }

  async function showUsages(name, ref) {
    openInfo(`Where is <span class="mono">${esc(name)}</span> used?`, '<div class="loading">Searching…</div>');
    let data;
    try { data = await api('api/usages?' + qs({ ref, name })); } catch (e) { return openInfo('Usages', `<div class="error-box">${esc(e.message)}</div>`); }
    const lst = listing();
    const inView = new Set((lst?.files || []).map((x) => x.path));
    const byFile = new Map();
    for (const m of data.matches) { if (!byFile.has(m.path)) byFile.set(m.path, []); byFile.get(m.path).push(m); }
    const re = new RegExp(`\\b${name.replace(/[$]/g, '\\$')}\\b`, 'g');
    openInfo(`Where is <span class="mono">${esc(name)}</span> used? <small>${data.total} match${data.total === 1 ? '' : 'es'} in ${byFile.size} file${byFile.size === 1 ? '' : 's'}${ref === WORKTREE ? ', working tree' : ''}</small>`,
      [...byFile.entries()].map(([path, ms]) => `<div class="use-file"><div class="use-path"><span class="dirname">${esc(dirname(path))}</span><b>${esc(basename(path))}</b>${inView.has(path) ? '<span class="label">in this review</span>' : ''}</div>
        ${ms.map((m) => `<div class="use-row${inView.has(path) ? ' clickable' : ''}" ${inView.has(path) ? `data-goto-line="${esc(path)}:${m.line}"` : ''}><span class="use-ln">${m.line}</span><code>${esc(m.text).replace(re, (x) => `<mark>${x}</mark>`)}</code></div>`).join('')}</div>`).join('')
      + (data.total > data.matches.length ? `<p class="hist-note">Showing the first ${data.matches.length}.</p>` : '') || '<p class="empty">Not used anywhere else.</p>');
  }

  function parseDiff(text) {
    const hunks = [];
    let h = null, binary = false;
    for (const line of (text || '').split('\n')) {
      if (line.startsWith('@@')) {
        const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/.exec(line);
        if (!m) continue;
        const oldLines = m[2] === undefined ? 1 : +m[2];
        const newLines = m[4] === undefined ? 1 : +m[4];
        // With a count of 0 git gives the line *before* the hunk, so the first line is one later.
        h = { oldFirst: oldLines ? +m[1] : +m[1] + 1, newFirst: newLines ? +m[3] : +m[3] + 1, section: m[5], lines: [] };
        hunks.push(h);
        continue;
      }
      if (!h) { if (line.startsWith('Binary files') || line.startsWith('GIT binary patch')) binary = true; continue; }
      const c = line[0];
      if (c === ' ' || c === '-' || c === '+') h.lines.push({ t: c, s: line.slice(1) });
      else if (c === '\\' && h.lines.length) h.lines[h.lines.length - 1].nonl = true;
    }
    for (const hk of hunks) {
      let o = hk.oldFirst, n = hk.newFirst;
      for (const l of hk.lines) {
        if (l.t !== '+') l.o = o++;
        if (l.t !== '-') l.n = n++;
      }
      hk.oldNext = o; hk.newNext = n;
    }
    return { hunks, binary };
  }

  // Unchanged lines hidden between hunks; opened from the file content on click.
  function gaps(parsed, f, content) {
    const hs = parsed.hunks, out = [];
    if (f.status === 'D' || f.status === 'A') return out;
    const first = hs[0];
    if (first.newFirst > 1) out.push({ at: 0, newFrom: 1, newTo: first.newFirst - 1, offset: first.oldFirst - first.newFirst });
    for (let i = 1; i < hs.length; i++) {
      const a = hs[i - 1], b = hs[i];
      if (b.newFirst > a.newNext) out.push({ at: i, newFrom: a.newNext, newTo: b.newFirst - 1, offset: a.oldNext - a.newNext });
    }
    const last = hs[hs.length - 1];
    const total = content ? content.length : null;
    if (total === null || total >= last.newNext) out.push({ at: hs.length, newFrom: last.newNext, newTo: total, offset: last.oldNext - last.newNext, tail: true });
    return out.filter((g) => g.newTo === null || g.newTo >= g.newFrom);
  }

  function renderDiff(parsed, f, lst, k, { noteable = true } = {}) {
    const layout = layoutFor(f);
    const words = state.settings.wordDiff;
    if (words) parsed.hunks.forEach(pairWords);
    const mv = noteable && state.settings.showMoves ? movesFor(lst, f) : null;
    const lineFlags = noteable ? checkLinesFor(lst, f) : null;
    const movedBlock = (side, line) => mv && (mv[side] || []).find(([a, b]) => line >= a && line <= b);
    const moveTag = (side, line) => {
      const b = movedBlock(side, line);
      if (!b || b[0] !== line) return '';
      const other = b[2];
      const label = side === 'old' ? 'moved to' : 'moved from';
      return other ? `<span class="move-tag" data-move-path="${esc(other.path)}" data-move-line="${other.line}" data-move-side="${side === 'old' ? 'new' : 'old'}" title="${label} ${esc(other.path)}:${other.line}">⇄ ${label} ${esc(other.path === f.path ? 'line' : basename(other.path) + ':')}${other.path === f.path ? ' ' : ''}${other.line}</span>`
        : `<span class="move-tag">⇄ ${label} elsewhere</span>`;
    };
    const cols = layout === 'split' ? 4 : 3;
    const lang = langOf(f.path);
    const lineCount = parsed.hunks.reduce((n, h) => n + h.lines.length, 0);
    const useLang = lineCount < 5000 ? lang : null;
    const content = state.blobCache.get(blobKey(lst, f));
    const contentLines = content ? content.split('\n') : null;
    if (contentLines && contentLines[contentLines.length - 1] === '') contentLines.pop();
    const opened = state.expanded.get(k) || new Set();
    const gapList = gaps(parsed, f, contentLines);
    const gapAt = new Map(gapList.map((g) => [g.at, g]));
    const rows = [];

    // Notes of this file, and the note being written, attach under the row of their last line.
    const fileNotes = noteable ? notesForFile(lst, f) : [];
    const ed = noteable && state.editor && state.editor.k === k ? state.editor : null;
    const placed = new Set();
    const inSel = (side, line) => ed && ed.side === side && line >= Math.min(ed.line, ed.endLine) && line <= Math.max(ed.line, ed.endLine);
    const afterRow = (keys) => {
      for (const [side, line] of keys) {
        for (const n of fileNotes) {
          if (n.at && n.side === side && n.at.endLine === line && !placed.has(n.id)) {
            placed.add(n.id);
            rows.push(`<tr class="note-row"><td colspan="${cols}">${noteCard(n)}</td></tr>`);
          }
        }
        if (ed && ed.side === side && Math.max(ed.line, ed.endLine) === line) {
          rows.push(`<tr class="note-row"><td colspan="${cols}">${noteEditor(ed)}</td></tr>`);
        }
      }
    };
    const selCls = (keys) => (keys.some(([side, line]) => inSel(side, line)) ? ' sel' : '');

    // A code cell: syntax colours, changed words marked, moved code tinted and labelled.
    const code = (s, cls = '', sign = '', l = null) => {
      let html = hl(s, useLang);
      let extra = '';
      if (l && words && l.wr) html = markHtml(html, l.wr, sign === '-' ? 'wd-del' : 'wd-add');
      if (l && (sign === '-' || sign === '+')) {
        const side = sign === '-' ? 'old' : 'new', line = sign === '-' ? l.o : l.n;
        if (movedBlock(side, line)) { cls += sign === '-' ? ' moved-del' : ' moved-add'; extra = moveTag(side, line); }
      }
      if (l && sign === '+' && lineFlags && lineFlags.has(l.n)) {
        const fl = lineFlags.get(l.n);
        cls += fl.some((x) => x.severity === 'warn') ? ' flagged' : ' flagged-info';
        extra = `<span class="flag" title="${esc(fl.map((x) => x.title).join('\n'))}">${ICON.warn}</span>` + extra;
      }
      return `<td class="code ${cls}"><div class="cx"><span class="sign">${sign}</span>${extra}${html}</div></td>`;
    };
    // A line number cell; clicking it starts a note on that line (side = new or old file).
    const ln = (n, cls = '', side = null, line = null) =>
      `<td class="ln ${cls}"${noteable && side && line ? ` data-side="${side}" data-line="${line}" title="Add a note on line ${line} (shift-click to extend)"` : ''}>${n ?? ''}</td>`;

    const gapRows = (g) => {
      if (!opened.has(g.at) || !contentLines) {
        const count = g.newTo === null ? null : g.newTo - g.newFrom + 1;
        const label = count === null ? 'Show the rest of the file' : `Show ${count} unchanged line${count === 1 ? '' : 's'}`;
        rows.push(`<tr class="gap"><td colspan="${cols}"><button data-gap="${g.at}">⋯ ${label}</button></td></tr>`);
        return;
      }
      for (let n = g.newFrom; n <= g.newTo; n++) {
        const s = contentLines[n - 1] ?? '';
        const o = n + g.offset;
        const keys = [['new', n]];
        rows.push(layout === 'split'
          ? `<tr class="${selCls(keys)}">${ln(o, '', 'new', n)}${code(s, 'split-l')}${ln(n, '', 'new', n)}${code(s)}</tr>`
          : `<tr class="${selCls(keys)}">${ln(o, '', 'new', n)}${ln(n, '', 'new', n)}${code(s, '', ' ')}</tr>`);
        afterRow(keys);
      }
    };

    parsed.hunks.forEach((h, i) => {
      if (gapAt.has(i)) gapRows(gapAt.get(i));
      if (!opened.has(i) || !gapAt.has(i)) {
        rows.push(`<tr class="hunk"><td colspan="${cols}">@@ −${h.oldFirst} +${h.newFirst} @@ ${esc(h.section)}${noteable ? `<button class="hunk-btn" data-history="${i}" title="Who last changed these lines, and the file's history">${ICON.history} History</button>` : ''}</td></tr>`);
      }
      if (layout === 'unified') {
        for (const l of h.lines) {
          const cls = l.t === '+' ? 'add' : l.t === '-' ? 'del' : '';
          const keys = l.t === '-' ? [['old', l.o]] : [['new', l.n]];
          const [side, line] = keys[0];
          rows.push(`<tr class="${cls}${selCls(keys)}">${ln(l.o, '', side, line)}${ln(l.n, '', side, line)}${code(l.s, '', l.t === ' ' ? ' ' : l.t, l)}</tr>`);
          afterRow(keys);
        }
      } else {
        let i2 = 0;
        const L = h.lines;
        while (i2 < L.length) {
          if (L[i2].t === ' ') {
            const l = L[i2++];
            const keys = [['new', l.n]];
            rows.push(`<tr class="${selCls(keys)}">${ln(l.o, '', 'new', l.n)}${code(l.s, 'split-l')}${ln(l.n, '', 'new', l.n)}${code(l.s)}</tr>`);
            afterRow(keys);
            continue;
          }
          const dels = [], adds = [];
          while (i2 < L.length && L[i2].t === '-') dels.push(L[i2++]);
          while (i2 < L.length && L[i2].t === '+') adds.push(L[i2++]);
          for (let j = 0; j < Math.max(dels.length, adds.length); j++) {
            const d = dels[j], a = adds[j];
            const keys = [...(d ? [['old', d.o]] : []), ...(a ? [['new', a.n]] : [])];
            rows.push(`<tr class="${selCls(keys)}">${d ? ln(d.o, 'del', 'old', d.o) + code(d.s, 'del split-l', '-', d) : ln('', 'empty') + '<td class="code empty split-l"></td>'}${a ? ln(a.n, 'add', 'new', a.n) + code(a.s, 'add', '+', a) : ln('', 'empty') + '<td class="code empty"></td>'}</tr>`);
            afterRow(keys);
          }
        }
      }
    });
    const tail = gapAt.get(parsed.hunks.length);
    if (tail) gapRows(tail);

    // Notes that are not on a visible line: outdated (their code changed) or in hidden unchanged lines.
    const loose = fileNotes.filter((n) => !placed.has(n.id));
    const looseHtml = loose.length ? `<div class="loose-notes">${loose.map((n) => noteCard(n, { loose: true })).join('')}</div>` : '';

    const colgroup = layout === 'split'
      ? '<colgroup><col class="ln-col"><col><col class="ln-col"><col></colgroup>'
      : '<colgroup><col class="ln-col"><col class="ln-col"><col></colgroup>';
    return `${looseHtml}<table class="diff ${layout}${wrapFor(f) ? ' wrap' : ''}">${colgroup}<tbody>${rows.join('')}</tbody></table>`;
  }

  function blobKey(lst, f) { return `${lst.to}|${f.path}|${f.hash}`; }

  async function openGap(section, at) {
    const lst = listing();
    const f = lst.files[+section.dataset.i];
    const k = cardKey(lst, f);
    const bk = blobKey(lst, f);
    if (!state.blobCache.has(bk)) {
      try {
        const data = await api('api/blob?' + qs({ ref: lst.to, path: f.path }));
        state.blobCache.set(bk, data.binary ? '' : data.content);
      } catch (e) { return toast(e.message); }
    }
    if (!state.expanded.has(k)) state.expanded.set(k, new Set());
    state.expanded.get(k).add(at);
    loadCard(section);
  }

  // ---------------------------------------------------------------- notes
  const NOTE_TYPES = [['question', 'Question'], ['issue', 'Issue'], ['suggestion', 'Suggestion'], ['nit', 'Nit']];
  const typeLabel = (t) => (NOTE_TYPES.find((x) => x[0] === t) || [t, t])[1];

  // Notes located in the version shown now (state.notes), and all notes of the review (state.allNotes).
  async function loadNotes() {
    const lst = listing();
    try {
      const [located, all] = await Promise.all([
        lst ? api('api/notes?' + qs({ head: state.head, from: lst.from, to: lst.to })) : Promise.resolve({ notes: [] }),
        api('api/notes?' + qs({ head: state.head })),
      ]);
      state.notes = located.notes;
      state.allNotes = all.notes;
    } catch (e) {
      state.notes = []; state.allNotes = [];
      toast('Could not load notes: ' + e.message);
    }
  }

  const sameTrack = (n, lst) => n.track === lst.track && (n.commit || null) === (lst.commit || null);
  // A note shows where its code is found; an outdated one only in the view it was written in.
  function notesForFile(lst, f) {
    return (state.notes || []).filter((n) => n.path === f.path && (n.at || sameTrack(n, lst)));
  }
  function openNotesCount(lst, f) {
    return notesForFile(lst, f).filter((n) => !n.resolved).length;
  }

  function noteText(text) {
    // Plain text, with `code` and line breaks.
    return esc(text).replace(/`([^`\n]+)`/g, '<code>$1</code>').replace(/\n/g, '<br>');
  }

  function lineLabel(n, at = n.at) {
    const a = at ? at.line : n.line, b = at ? at.endLine : n.endLine;
    return `${n.side === 'old' ? 'old ' : ''}line${a === b ? ` ${a}` : `s ${a}–${b}`}`;
  }

  function noteCard(n, { loose = false, summary = false } = {}) {
    const where = n.outdated ? 'outdated: the code it was written on changed' : !n.at && !summary ? '' : lineLabel(n);
    const snippet = (loose || summary) && n.anchor.lines.length
      ? `<pre class="note-snippet">${n.anchor.lines.slice(0, 12).map((l) => hl(l, langOf(n.path))).join('\n')}${n.anchor.lines.length > 12 ? '\n…' : ''}</pre>` : '';
    return `<div class="note-card type-${n.type}${n.resolved ? ' resolved' : ''}${n.outdated ? ' outdated' : ''}" data-note-id="${n.id}">
      <div class="note-head">
        <span class="note-type">${typeLabel(n.type)}</span>
        ${summary ? `<span class="mono note-where">${esc(n.path)}</span>` : ''}
        <span class="note-where">${esc(where)}${loose && n.at ? ' (in hidden lines)' : ''}</span>
        ${n.resolved ? '<span class="label">resolved</span>' : ''}
        <span class="spacer"></span>
        <span class="note-time" title="${fullDate(n.created)}">${ago(n.created)}</span>
        ${summary ? `<button class="tool" data-note-act="goto">Go to</button>` : ''}
        ${loose && n.at ? `<button class="tool" data-note-act="show">Show</button>` : ''}
        <button class="tool" data-note-act="resolve">${n.resolved ? 'Reopen' : `${ICON.check} Resolve`}</button>
        ${summary ? '' : '<button class="tool" data-note-act="edit">Edit</button>'}
        <button class="tool danger" data-note-act="delete">Delete</button>
      </div>
      ${snippet}
      <div class="note-body">${noteText(n.text)}</div>
    </div>`;
  }

  function noteEditor(ed) {
    return `<div class="note-editor" data-editor>
      <div class="note-head">
        <div class="seg note-types">${NOTE_TYPES.map(([v, l]) => `<button type="button" data-note-type="${v}" class="${ed.type === v ? 'active' : ''}">${l}</button>`).join('')}</div>
        <span class="note-where">${lineLabel({ side: ed.side, line: Math.min(ed.line, ed.endLine), endLine: Math.max(ed.line, ed.endLine) }, null)} · shift-click another line number to extend</span>
      </div>
      <textarea placeholder="Write your note…  (\`code\` works · Ctrl+Enter to save · Esc to cancel)">${esc(ed.text || '')}</textarea>
      <div class="note-actions">
        <button class="btn" data-note-act="cancel">Cancel</button>
        <button class="btn primary" data-note-act="save">${ed.id ? 'Save' : 'Add note'}</button>
      </div>
    </div>`;
  }

  function focusEditor(section) {
    const ta = $('[data-editor] textarea', section);
    if (!ta) return;
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
    if (state.editor.scroll) { ta.closest('.note-row').scrollIntoView({ block: 'nearest' }); state.editor.scroll = false; }
  }

  function openEditor(section, side, line, extend) {
    const lst = listing();
    const f = lst.files[+section.dataset.i];
    const k = cardKey(lst, f);
    const ed = state.editor;
    if (extend && ed && ed.k === k && ed.side === side && !ed.id) {
      ed.endLine = line;
    } else {
      if (ed && ed.text && ed.text.trim() && !confirm('Discard the note you are writing?')) return;
      state.editor = { k, path: f.path, side, line, endLine: line, type: ed?.type && !ed.id ? ed.type : 'issue', text: '', scroll: true };
    }
    loadCard(section);
  }

  async function saveEditor(section) {
    const ed = state.editor;
    const lst = listing();
    const text = $('[data-editor] textarea', section).value;
    if (!text.trim()) return toast('Write something first');
    try {
      if (ed.id) {
        await api('api/note-update', { head: state.head, id: ed.id, text, type: ed.type });
      } else {
        await api('api/note', {
          head: state.head, track: lst.track, commit: lst.commit, path: ed.path, side: ed.side,
          line: Math.min(ed.line, ed.endLine), endLine: Math.max(ed.line, ed.endLine),
          ref: ed.side === 'new' ? lst.to : lst.from, type: ed.type, text,
        });
      }
    } catch (e) { return toast('Could not save the note: ' + e.message); }
    state.editor = null;
    await afterNotesChanged(section);
    toast(ed.id ? 'Note saved' : 'Note added');
  }

  async function afterNotesChanged(section) {
    await loadNotes();
    renderSummary();
    if (state.view === 'notes') { renderSide(); renderMain(); return; }
    renderSide();
    if (section && section.isConnected) {
      const lst = listing();
      const f = lst.files[+section.dataset.i];
      const fresh = document.createElement('div');
      fresh.innerHTML = fileHeader(lst, f);
      $('.file-head', section).replaceWith(fresh.firstElementChild);
      loadCard(section);
    }
  }

  async function noteAction(el, act) {
    const card = el.closest('[data-note-id]');
    const n = [...(state.notes || []), ...(state.allNotes || [])].find((x) => x.id === card?.dataset.noteId);
    const section = el.closest('section.file');
    if (act === 'resolve') {
      try { await api('api/note-update', { head: state.head, id: n.id, resolved: !n.resolved }); } catch (e) { return toast(e.message); }
      return afterNotesChanged(section);
    }
    if (act === 'delete') {
      if (!confirm('Delete this note?')) return;
      try { await api('api/note-delete', { head: state.head, id: n.id }); } catch (e) { return toast(e.message); }
      return afterNotesChanged(section);
    }
    if (act === 'edit') {
      const lst = listing();
      const f = lst.files[+section.dataset.i];
      state.editor = { k: cardKey(lst, f), path: f.path, side: n.side, line: n.at ? n.at.line : n.line, endLine: n.at ? n.at.endLine : n.endLine, type: n.type, text: n.text, id: n.id, scroll: true };
      return loadCard(section);
    }
    if (act === 'show') {
      // A note in hidden unchanged lines: show the whole file, then the note.
      const lst = listing();
      const f = lst.files[+section.dataset.i];
      state.full.add(cardKey(lst, f));
      await afterNotesChanged(section);
      return revealNote(section, n.id);
    }
    if (act === 'goto') return goToNote(n);
  }

  async function revealNote(section, id) {
    await loadCard(section);
    const el = $(`[data-note-id="${id}"]`, section);
    if (!el) return;
    el.scrollIntoView({ block: 'center' });
    el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
  }

  async function goToNote(n) {
    if (n.track === 'commit') {
      const inRange = n.commit === UNCOMMITTED ? !!state.cmp.uncommitted : state.cmp.commits.some((c) => c.sha === n.commit);
      if (!inRange) return toast('That commit is not between the branches compared now');
      state.view = 'commits';
      await loadCommit(n.commit, { quiet: true });
    } else {
      state.view = 'all';
    }
    await loadNotes();
    syncUrl();
    render();
    const section = sectionFor(n.path);
    if (!section) return toast(state.view === 'all' && state.hideCommitted ? 'That file is not in this view: uncheck "hide committed"' : 'That file is not in this view');
    const lst = listing();
    const f = lst.files[+section.dataset.i];
    state.collapsed.set(cardKey(lst, f), false);
    section.classList.remove('collapsed');
    const located = state.notes.find((x) => x.id === n.id);
    if (located && located.at) {
      // Make sure the note's line is visible even if it sits in hidden unchanged lines.
      await loadCard(section);
      if (!$(`tr.note-row [data-note-id="${n.id}"]`, section)) state.full.add(cardKey(lst, f));
    }
    revealNote(section, n.id);
  }

  // ---------------------------------------------------------------- notes view: summary + export
  const noteFilter = { status: 'open', types: new Set(NOTE_TYPES.map((t) => t[0])) };

  function filteredNotes() {
    return (state.allNotes || []).filter((n) =>
      (noteFilter.status === 'all' || (noteFilter.status === 'open' ? !n.resolved : n.resolved)) && noteFilter.types.has(n.type));
  }

  function renderNotesSide() {
    const all = state.allNotes || [];
    const count = (st) => all.filter((n) => (st === 'all' ? true : st === 'open' ? !n.resolved : n.resolved)).length;
    const list = filteredNotes();
    const byFile = new Map();
    for (const n of list) { if (!byFile.has(n.path)) byFile.set(n.path, []); byFile.get(n.path).push(n); }
    $('#side-body').innerHTML = `
      <div class="note-filters">
        <div class="seg">${['open', 'resolved', 'all'].map((st) => `<button data-note-status="${st}" class="${noteFilter.status === st ? 'active' : ''}">${st[0].toUpperCase() + st.slice(1)} ${count(st)}</button>`).join('')}</div>
        <div class="type-chips">${NOTE_TYPES.map(([v, l]) => `<button class="chip type-${v}${noteFilter.types.has(v) ? ' on' : ''}" data-note-typefilter="${v}">${l} ${all.filter((n) => n.type === v).length}</button>`).join('')}</div>
      </div>
      ${list.length ? [...byFile.entries()].map(([path, ns]) => `
        <div class="note-group"><div class="note-group-path" title="${esc(path)}"><span class="dirname">${esc(dirname(path))}</span><b>${esc(basename(path))}</b></div>
        ${ns.map((n) => `<div class="note-item type-${n.type}${n.resolved ? ' resolved' : ''}" data-goto-note="${n.id}">
          <span class="note-type">${typeLabel(n.type)}</span><span class="note-where">${lineLabel(n, null)}</span>
          <div class="note-item-text">${esc(n.text.split('\n')[0])}</div></div>`).join('')}</div>`).join('')
        : `<p class="empty">${all.length ? 'No notes match.' : 'No notes yet. Click a line number in a diff to add one.'}</p>`}`;
  }

  function reviewStats() {
    const c = state.cmp;
    const files = c.files;
    const commitsDone = c.commits.filter((x) => x.files > 0 && x.finishedFiles >= x.files).length;
    const notes = state.allNotes || [];
    return {
      filesDone: files.filter((f) => f.state === 'finished').length, filesTotal: files.length,
      changed: files.filter((f) => f.state === 'changed'),
      commitsDone, commitsTotal: c.commits.length,
      uncommitted: c.uncommitted,
      open: notes.filter((n) => !n.resolved).length, resolved: notes.filter((n) => n.resolved).length,
      byType: NOTE_TYPES.map(([v, l]) => [v, l, notes.filter((n) => n.type === v && !n.resolved).length]),
    };
  }

  function renderSummaryPage() {
    const c = state.cmp;
    const st = reviewStats();
    const list = filteredNotes();
    const statCard = (label, value, sub = '', cls = '') => `<div class="stat-card ${cls}"><div class="stat-label">${label}</div><div class="stat-value">${value}</div><div class="stat-sub">${sub}</div></div>`;
    $('#main').innerHTML = `<div class="summary-page">
      <div class="sp-head">
        <div><h1>${esc(c.reviewName)}</h1>
        <p class="sp-meta">${esc(state.refs.repo.name)} · <span class="mono">${esc(c.head)}</span> compared with <span class="mono">${esc(c.base)}</span> · ${c.mode === 'pr' ? 'PR-style' : 'tip to tip'}</p></div>
        <span class="spacer"></span>
        <button class="btn" data-export="rename">Rename</button>
      </div>
      <div class="export-bar">
        <button class="btn primary" data-export="copy">${ICON.copy} Copy as Markdown</button>
        <button class="btn" data-export="save">${ICON.file} Save as .md</button>
        <button class="btn" data-export="claude" title="Copies a prompt you can paste in a Claude session; the notes are read from the Dev Tools data file">Copy prompt for Claude</button>
        <button class="btn" disabled title="Posting notes as Azure DevOps PR comments is coming later">Post to Azure DevOps <span class="soon">Soon</span></button>
      </div>
      <div class="stat-cards">
        ${statCard(c.onlyUncommitted ? 'All changes (uncommitted only)' : 'All changes', `${st.filesDone}/${st.filesTotal}`, 'files finished', st.filesTotal && st.filesDone === st.filesTotal ? 'ok' : '')}
        ${statCard('Commits', `${st.commitsDone}/${st.commitsTotal}`, 'commits finished', st.commitsTotal && st.commitsDone === st.commitsTotal ? 'ok' : '')}
        ${st.uncommitted ? statCard('Uncommitted', `${st.uncommitted.finishedFiles}/${st.uncommitted.files}`, 'files finished') : ''}
        ${statCard('Open notes', st.open, st.byType.filter((t) => t[2]).map((t) => `${t[2]} ${t[1].toLowerCase()}`).join(' · ') || 'none', st.open ? 'warn' : '')}
        ${statCard('Resolved notes', st.resolved)}
      </div>
      ${st.changed.length ? `<h2>Changed since you reviewed</h2><div class="attention">${st.changed.map((f) => `<div class="att-row" data-goto-file="${esc(f.path)}"><span class="status ${f.status}">${f.status}</span><span class="mono">${esc(f.path)}</span><span class="spacer"></span><span class="label changed">changed ${ago(f.reviewedAt)} after review</span></div>`).join('')}</div>` : ''}
      <h2>Notes <small>${noteFilter.status} · ${list.length}</small></h2>
      ${list.length ? list.map((n) => noteCard(n, { summary: true })).join('') : `<p class="empty">${(state.allNotes || []).length ? 'No notes match the filters on the left.' : 'No notes yet. Click a line number in a diff to add one.'}</p>`}
    </div>`;
  }

  function exportMarkdown() {
    const c = state.cmp;
    const st = reviewStats();
    const notes = state.allNotes || [];
    const fence = (n) => {
      const ext = n.path.includes('.') ? n.path.slice(n.path.lastIndexOf('.') + 1) : '';
      const longest = Math.max(3, ...n.anchor.lines.map((l) => (l.match(/`+/g) || ['']).reduce((a, b) => Math.max(a, b.length), 0) + 1));
      const f = '`'.repeat(longest);
      return `${f}${ext}\n${n.anchor.lines.join('\n')}\n${f}`;
    };
    const out = [
      `# Code review: ${c.reviewName}`, '',
      `- Repo: ${state.refs.repo.name} · branch \`${c.head}\` compared with \`${c.base}\` (${c.mode === 'pr' ? 'PR-style' : 'tip to tip'})`,
      `- Exported: ${new Date().toLocaleString()}`,
      `- Progress: ${st.filesDone}/${st.filesTotal} files finished in All changes${c.onlyUncommitted ? ' (uncommitted only)' : ''} · ${st.commitsDone}/${st.commitsTotal} commits finished`,
      `- Notes: ${st.open} open, ${st.resolved} resolved`,
    ];
    if (st.changed.length) out.push('', '## Changed since reviewed', '', ...st.changed.map((f) => `- \`${f.path}\``));
    const byFile = new Map();
    for (const n of notes) { if (!byFile.has(n.path)) byFile.set(n.path, []); byFile.get(n.path).push(n); }
    if (byFile.size) {
      out.push('', '## Notes');
      for (const [path, ns] of byFile) {
        out.push('', `### \`${path}\``);
        for (const n of ns) {
          out.push('', `**${typeLabel(n.type)}** · ${lineLabel(n, null)} · ${n.resolved ? 'resolved' : 'open'}`, '', fence(n), '', n.text);
        }
      }
    }
    return out.join('\n') + '\n';
  }

  async function exportAction(act) {
    const c = state.cmp;
    if (act === 'copy') return copy(exportMarkdown(), 'Review copied as Markdown');
    if (act === 'save') {
      const blob = new Blob([exportMarkdown()], { type: 'text/markdown' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `review-${c.head.replace(/[^\w.-]+/g, '_')}-${new Date().toISOString().slice(0, 10)}.md`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      return;
    }
    if (act === 'claude') {
      return copy(`Go through the open notes of my code review "${c.reviewName}" (repo ${state.refs.repo.name}, branch ${c.head} compared with ${c.base}). They are in the SQLite database DevTools/apps/code-review-helper/data/app.db, table "notes", rows with review_key = "${c.reviewKey}" and resolved = 0 (columns: path, side, line, end_line, type, text, anchor = JSON whose "lines" is the code the note is on). Fix each open note in the code, or tell me why not.`, 'Prompt copied: paste it in a Claude session');
    }
    if (act === 'rename') {
      const name = prompt('Review name', c.reviewName);
      if (name === null) return;
      try { await api('api/review', { key: c.reviewKey, name }); } catch (e) { return toast(e.message); }
      c.reviewName = name.trim() || c.head;
      renderMain();
    }
  }

  // ---------------------------------------------------------------- checks
  const CHECK_CATEGORIES = [
    ['debug', 'Debug code'], ['migrations', 'Migrations'], ['rules', 'Your rules'], ['translations', 'Translations'],
    ['sensitive', 'Sensitive files'], ['size', 'Size'], ['tests', 'Tests'], ['todo', 'TODOs'], ['noise', 'Hidden noise'],
  ];
  const categoryLabel = (c) => (CHECK_CATEGORIES.find((x) => x[0] === c) || [c, c])[1];
  const NOISE_RE = /(^|\/)(composer\.lock|package-lock\.json|yarn\.lock|pnpm-lock\.yaml|Gemfile\.lock|Cargo\.lock)$|\.min\.(js|css)$|\.map$|^public\/(build|vendor)\/|^storage\/api-docs\/|_ide_helper|\.snap$/;
  const SENSITIVE = [
    [/^routes\//, 'routes'], [/^config\//, 'config'], [/^bootstrap\//, 'bootstrap'], [/(^|\/)\.env/, 'environment'],
    [/^composer\.json$/, 'PHP dependencies'], [/^package\.json$/, 'JS dependencies'], [/(^|\/)Middleware\//, 'middleware'],
    [/(^|\/)Policies\//, 'policies'], [/(^|\/)Providers\//, 'service providers'], [/(^|\/)Kernel\.php$/, 'kernel'],
    [/[Pp]ermission/, 'permissions'], [/(^|\/)Guards?\//, 'auth guards'],
  ];

  // File flags known from the path alone: noise (lock / generated files).
  function tagFiles(files) {
    for (const f of files || []) f.noise = NOISE_RE.test(f.path);
    return files;
  }

  function derivedChecks(files) {
    const st = state.settings, out = [];
    if (st.checkSensitive) {
      for (const f of files) {
        const hit = SENSITIVE.find(([re]) => re.test(f.path));
        if (hit) out.push({ category: 'sensitive', severity: 'info', title: `Sensitive file changed (${hit[1]})`, path: f.path });
      }
    }
    if (st.checkSize) {
      for (const f of files) {
        const n = (f.additions || 0) + (f.deletions || 0);
        if (n > LARGE_FILE && !f.noise) out.push({ category: 'size', severity: 'warn', title: `Large change: ${n} lines in one file`, path: f.path });
      }
      const total = files.filter((f) => !f.noise).reduce((n, f) => n + (f.additions || 0) + (f.deletions || 0), 0);
      if (total > LARGE_REVIEW) out.push({ category: 'size', severity: 'info', title: `Big review: ${total} changed lines in ${files.length} files. Consider reviewing commit by commit` });
    }
    if (st.checkTests) {
      const code = files.filter((f) => ['services', 'controllers', 'requests', 'models', 'jobs', 'queries', 'dtos'].includes(layerOf(f.path)));
      if (code.length && !files.some((f) => layerOf(f.path) === 'tests')) {
        out.push({ category: 'tests', severity: 'info', title: `${code.length} code file${code.length === 1 ? '' : 's'} changed (services, controllers, requests, models…) but no test changed` });
      }
    }
    if (st.hideNoise) {
      for (const f of files.filter((x) => x.noise)) out.push({ category: 'noise', severity: 'info', title: 'Lock / generated file: collapsed', path: f.path });
    }
    return out;
  }

  async function loadChecks() {
    const c = state.cmp;
    if (!c) return;
    const key = `${c.from}|${c.to}`;
    if (state.checksFor === key) return;
    let server = [];
    try {
      server = (await api('api/checks?' + qs({ from: c.from, to: c.to, head: c.head, logFrom: c.mergeBase || c.baseSha, logTo: c.headSha }))).checks;
    } catch (e) { toast('Checks failed: ' + e.message); }
    state.checks = [...server, ...derivedChecks(c.files)];
    state.checksFor = key;
  }

  function checksOfFile(f) { return state.checks.filter((x) => x.path === f.path && x.category !== 'noise'); }
  function fileCheckChip(lst, f) {
    if (lst.track !== 'all') return '';
    const list = checksOfFile(f);
    if (!list.length) return '';
    const warn = list.some((x) => x.severity === 'warn');
    return `<span class="check-chip${warn ? ' warn' : ''}" title="${esc(list.map((x) => x.title + (x.line ? ` (line ${x.line})` : '')).join('\n'))}">${ICON.warn}${list.length}</span>`;
  }
  function treeCheckCount(f) {
    if (state.view !== 'all') return '';
    const list = checksOfFile(f);
    if (!list.length) return '';
    return `<span class="check-chip small${list.some((x) => x.severity === 'warn') ? ' warn' : ''}" title="${list.length} check${list.length === 1 ? '' : 's'}">${ICON.warn}${list.length}</span>`;
  }
  function checkLinesFor(lst, f) {
    if (lst.track !== 'all' || state.checksFor !== `${lst.from}|${lst.to}`) return null;
    const map = new Map();
    for (const x of state.checks) if (x.path === f.path && x.line) { if (!map.has(x.line)) map.set(x.line, []); map.get(x.line).push(x); }
    return map.size ? map : null;
  }

  function renderChecksSide() {
    const counts = new Map(CHECK_CATEGORIES.map(([c]) => [c, state.checks.filter((x) => x.category === c)]));
    $('#side-body').innerHTML = `<div class="check-cats">
      <button class="check-cat${state.checkFilter ? '' : ' on'}" data-check-cat=""><b>All checks</b><span>${state.checks.length}</span></button>
      ${CHECK_CATEGORIES.map(([c, label]) => {
        const list = counts.get(c);
        if (!list.length) return '';
        const warn = list.filter((x) => x.severity === 'warn').length;
        return `<button class="check-cat${state.checkFilter === c ? ' on' : ''}" data-check-cat="${c}">${esc(label)}<span class="${warn ? 'warn-count' : ''}">${list.length}</span></button>`;
      }).join('')}
      </div>
      <p class="side-note">Checks look at <b>All changes</b>${state.cmp.onlyUncommitted ? ' (uncommitted only now)' : ''}; switch them on or off in settings.</p>`;
  }

  function renderChecksPage() {
    const list = state.checks.filter((x) => !state.checkFilter || x.category === state.checkFilter);
    const groups = CHECK_CATEGORIES.map(([c, label]) => [c, label, list.filter((x) => x.category === c)]).filter((g) => g[2].length);
    $('#main').innerHTML = `<div class="summary-page">
      <div class="sp-head"><div><h1>Checks</h1><p class="sp-meta">${state.checks.filter((x) => x.severity === 'warn').length} warnings · ${state.checks.filter((x) => x.severity !== 'warn').length} notes · on All changes${state.cmp.onlyUncommitted ? ' (uncommitted only)' : ''}</p></div></div>
      ${groups.length ? groups.map(([c, label, items]) => `<h2>${esc(label)} <small>${items.length}</small></h2>
        <div class="check-list">${items.map((x) => `<div class="check-row ${x.severity}"${x.path ? ` data-check-goto="${esc(x.path)}:${x.line || 0}"` : x.commit ? ` data-open-commit-check="${x.commit}"` : ''}>
          <span class="check-ic">${x.severity === 'warn' ? ICON.warn : 'i'}</span>
          <div class="check-main"><div class="check-title">${esc(x.title)}</div>
          ${x.path ? `<div class="check-where mono">${esc(x.path)}${x.line ? `:${x.line}` : ''}</div>` : ''}
          ${x.text ? `<code class="check-text">${esc(x.text)}</code>` : ''}</div></div>`).join('')}</div>`).join('')
        : '<div class="empty"><h3>All clear</h3>No check found anything in these changes.</div>'}
    </div>`;
  }

  async function goToCheck(path, line) {
    state.view = 'all';
    syncUrl();
    render();
    if (line) return goToLine(path, 'new', line);
    scrollToFile(path);
  }

  // ---------------------------------------------------------------- open in IDE / browser
  async function loadTools() {
    if (!state.tools) state.tools = await api('api/tools').catch(() => ({ editors: [], browsers: [] }));
  }

  function firstChangedLine(f) {
    const lst = listing();
    const parsed = lst && state.diffCache.get(diffKey(lst, f));
    if (!parsed) return 1;
    for (const h of parsed.hunks) for (const l of h.lines) if (l.t === '+') return l.n;
    return parsed.hunks[0]?.newFirst || 1;
  }

  async function openInIde(path, line) {
    try {
      await api('api/open-file', { path, line });
      toast(`Opening ${basename(path)}:${line} in your IDE`);
    } catch (e) {
      toast(e.message);
      if (/settings/.test(e.message)) openSettings('ide');
    }
  }

  async function openLink(url) {
    const b = state.settings.browser;
    if (!b) { toast('Pick your browser in settings first'); return openSettings('browser'); }
    if (b === 'this') return window.open(url, '_blank', 'noopener');
    try { await api('api/open-url', { url }); toast('Opened in your browser'); } catch (e) { toast(e.message); if (/settings/.test(e.message)) openSettings('browser'); }
  }

  async function openSettings(focusKey) {
    await loadTools();
    renderSettings();
    $('#settings-modal').hidden = false;
    if (focusKey) {
      const el = $(`#settings-form [name="${focusKey}"]`);
      if (el) { el.scrollIntoView({ block: 'center' }); el.focus(); el.classList.add('attention'); setTimeout(() => el.classList.remove('attention'), 2000); }
    }
  }

  // ---------------------------------------------------------------- search in the changes
  let searchSide = 'both';
  function openSearch() {
    openInfo('Search the changes', `<div class="search-box">
      <input id="diff-search" type="search" placeholder="Text in added or removed lines…" spellcheck="false" autocomplete="off">
      <div class="seg small" id="search-side">${[['both', 'Both'], ['added', 'Added'], ['removed', 'Removed']].map(([v, l]) => `<button type="button" data-val="${v}" class="${searchSide === v ? 'active' : ''}">${l}</button>`).join('')}</div>
    </div><div id="search-results"><p class="hist-note">Searches every changed line of ${state.view === 'commits' && state.commitData ? 'this commit' : 'All changes'}. Enter to search.</p></div>`);
    setTimeout(() => $('#diff-search')?.focus(), 30);
  }

  async function runSearch() {
    const q = $('#diff-search').value.trim();
    const lst = listing() || { from: state.cmp.from, to: state.cmp.to, files: state.cmp.files };
    if (q.length < 2) return;
    $('#search-results').innerHTML = '<div class="loading">Searching…</div>';
    let data;
    try { data = await api('api/search?' + qs({ from: lst.from, to: lst.to, q, side: searchSide })); } catch (e) { $('#search-results').innerHTML = `<div class="error-box">${esc(e.message)}</div>`; return; }
    const byFile = new Map();
    for (const r of data.results) { if (!byFile.has(r.path)) byFile.set(r.path, []); byFile.get(r.path).push(r); }
    const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    $('#search-results').innerHTML = `<p class="hist-note">${data.total} line${data.total === 1 ? '' : 's'} in ${byFile.size} file${byFile.size === 1 ? '' : 's'}${data.total > data.results.length ? ` (first ${data.results.length})` : ''}</p>`
      + [...byFile.entries()].map(([path, rs]) => `<div class="use-file"><div class="use-path"><span class="dirname">${esc(dirname(path))}</span><b>${esc(basename(path))}</b></div>
        ${rs.map((r) => `<div class="use-row clickable ${r.side === 'new' ? 'is-add' : 'is-del'}" data-goto-line="${esc(path)}:${r.line}:${r.side}"><span class="use-ln">${r.side === 'new' ? '+' : '−'}${r.line}</span><code>${esc(r.text).replace(re, (x) => `<mark>${x}</mark>`)}</code></div>`).join('')}</div>`).join('');
  }

  // ---------------------------------------------------------------- keyboard + focus mode
  function currentFileObj() {
    const lst = listing();
    if (!lst) return null;
    return lst.files.find((f) => f.path === state.current) || visibleFiles(lst)[0] || null;
  }

  function stepFile(d) {
    const lst = listing();
    if (!lst) return;
    const files = visibleFiles(lst);
    const i = files.findIndex((f) => f.path === state.current);
    const next = files[Math.max(0, Math.min(files.length - 1, i + d))];
    if (next && state.solo) return setSolo(next.path);
    if (next) scrollToFile(next.path);
  }

  function stepHunk(d) {
    const top = (document.body.classList.contains('focus') ? 20 : $('.topbar').offsetHeight + $('#summary').offsetHeight) + 46;
    const rows = $$('#main tr.hunk').map((r) => [r, r.getBoundingClientRect().top]);
    const target = d > 0 ? rows.find(([, t]) => t > top + 4) : [...rows].reverse().find(([, t]) => t < top - 4);
    if (!target) return toast(d > 0 ? 'No more changes below' : 'No more changes above');
    window.scrollBy(0, target[1] - top);
  }

  function noteAtView() {
    const top = $('.topbar').offsetHeight + $('#summary').offsetHeight + 40;
    const cell = $$('#main tr.add td.ln[data-line], #main tr.del td.ln[data-line], #main td.ln.add[data-line], #main td.ln.del[data-line]').find((c) => c.getBoundingClientRect().top > top);
    if (!cell) return toast('No changed line in view');
    openEditor(cell.closest('section.file'), cell.dataset.side, +cell.dataset.line, false);
  }

  function showShortcuts() {
    const keys = [
      ['j / k', 'Next / previous file'], ['n / p', 'Next / previous change block'], ['x', 'Mark the current file finished (again to unmark)'],
      ['c', 'Add a note on the first changed line in view'], ['o', 'Open the current file in your IDE'], ['alt + click a line number', 'Open that line in your IDE'],
      ['u', 'Switch side by side / unified for the current file'], ['w', 'Wrap / scroll long lines of the current file'],
      ['z', 'Fold / unfold all methods of the current file (click ▾ next to a line to fold one block)'], ['shift + F', 'Full screen: only the current file (j / k move to the next file)'], ['shift + N', 'Next file that still needs review'], ['m', 'Full screen: show / hide the mini map'], ['/', 'Filter files'], ['s', 'Search the changes'],
      ['1 2 3 4', 'All changes · Commits · Notes · Checks'], ['f', 'Focus mode (top edge: toolbar, left edge: files)'], ['F5 / Ctrl R', 'Refresh in place'],
      ['ctrl + click a name', 'Go to its definition (hold ctrl and hover to see what is clickable)'], ['alt + ←', 'Back to where you were before the jump'],
      ['?', 'This list'], ['Esc', 'Close / cancel / leave focus mode'],
    ];
    const guide = `<div class="guide">
      <p>Review a branch before it is merged: every change at once or commit by commit, with notes and a finished mark per file. It only reads git, it never changes the repo.</p>
      <ul>
        <li>Pick the repo in the switcher, then the <b>base</b> (what you compare against, e.g. master) and the <b>compare</b> branch.</li>
        <li><b>All changes</b> shows the whole diff, <b>Commits</b> one commit at a time, <b>Notes</b> your comments, <b>Checks</b> the problems found (debug code, TODOs, missing tests, ...).</li>
        <li>Click a line number to add a note; mark files finished as you go. Your progress is kept per branch.</li>
        <li>Export the notes as Markdown, or copy a prompt that points Claude at them.</li>
        <li><b>Settings</b>: review order, checks, your IDE and browser, the Jira link.</li>
      </ul></div><h4>Keyboard shortcuts <small>work on any keyboard layout</small></h4>`;
    openInfo('How to use Code Review', guide + `<div class="keys">${keys.map(([k, d]) => `<span class="k">${k.split(' / ').map((x) => `<kbd>${esc(x)}</kbd>`).join(' / ')}</span><span>${esc(d)}</span>`).join('')}</div>`);
  }

  function setFocus(on) {
    document.body.classList.toggle('focus', on);
    document.body.classList.remove('show-header', 'show-side');
    $('#focus-btn').classList.toggle('on', on);
    const fs = document.fullscreenElement;
    if (on && !fs && document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {});
    if (!on && fs) document.exitFullscreen().catch(() => {});
    if (on) toast('Focus mode · top edge: toolbar · left edge: files · f or Esc to leave');
  }
  const inFocus = () => document.body.classList.contains('focus');
  function onFocusMouse(e) {
    if (state.solo) {
      // One file in full screen: the sections panel slides in at the right edge, and away when you leave it.
      const b = document.body, right = document.documentElement.clientWidth, w = $('#solo-outline').offsetWidth;
      if (e.clientX >= right - 20) b.classList.add('show-outline');
      else if (b.classList.contains('show-outline') && e.clientX < right - w - 10) b.classList.remove('show-outline');
      return;
    }
    if (!inFocus()) return;
    const b = document.body, edge = 20;
    const headH = $('.topbar').offsetHeight + $('#summary').offsetHeight;
    const sideW = $('.sidebar').offsetWidth;
    if (e.clientY <= edge) b.classList.add('show-header');
    else if (b.classList.contains('show-header') && e.clientY > headH + 10 && !e.target.closest('.dt-repos-menu, datalist')) b.classList.remove('show-header');
    if (e.clientX <= edge && e.clientY > edge) b.classList.add('show-side');
    else if (b.classList.contains('show-side') && e.clientX > sideW + 10) b.classList.remove('show-side');
  }

  // ---------------------------------------------------------------- folding
  async function decorateFolds(section, lst, f, k) {
    const key = `${lst.to}|${f.path}|${f.hash}`;
    if (!state.foldData.has(key)) state.foldData.set(key, api('api/folds?' + qs({ ref: lst.to, path: f.path })).then((d) => d.folds).catch(() => []));
    const regions = await state.foldData.get(key);
    if (!section.isConnected || !regions.length) return;
    const table = $('table.diff', section);
    if (!table) return;
    const rowOf = (line) => $(`td.ln[data-side="new"][data-line="${line}"]`, table)?.closest('tr');
    const newLine = (tr) => +($('td.ln[data-side="new"][data-line]', tr)?.dataset.line || 0);
    const codeCell = (tr) => $('td.code:not(.split-l)', tr) || $('td.code', tr);
    const folded = state.folds.get(k) || new Set();
    const marks = await regionMarksFor(lst, f.path);
    if (!section.isConnected) return;
    const markAt = new Map(marks.filter((m) => m.start).map((m) => [m.start, m]));
    // Reviewed / changed blocks: tint their lines.
    for (const m of markAt.values()) {
      for (const td of $$('td.ln[data-side="new"][data-line]', table)) {
        const n = +td.dataset.line;
        if (n >= m.start && n <= m.end) td.closest('tr').classList.add(m.state === 'reviewed' ? 'blk-reviewed' : 'blk-changed');
      }
    }
    // A fold arrow and a review tick on the first line of every region shown.
    for (const r of regions) {
      const tr = rowOf(r.start);
      const cell = tr && codeCell(tr);
      if (!cell || $('.fold-btn', cell)) continue;
      const m = markAt.get(r.start);
      const st = m ? m.state : 'none';
      const tip = st === 'reviewed' ? `Reviewed ${ago(m.at)}: click to unmark` : st === 'changed' ? `Changed since you reviewed it (${ago(m.at)}): click to mark reviewed again` : `Mark lines ${r.start}–${r.end} reviewed (${r.kind})`;
      cell.insertAdjacentHTML('afterbegin', `<button class="fold-btn${folded.has(r.start) ? ' folded' : ''}" data-fold="${r.start}" title="${folded.has(r.start) ? 'Unfold' : 'Fold'} lines ${r.start}–${r.end} (${r.kind})">${folded.has(r.start) ? '▸' : '▾'}</button>`
        + `<button class="rev-btn ${st}" data-rev="${r.start}" data-rev-state="${st}" title="${esc(tip)}">${st === 'changed' ? '!' : '✓'}</button>`);
      if (m && m.state === 'changed') {
        ($('.cx', cell) || cell).insertAdjacentHTML('beforeend', ' <span class="rev-pill changed" title="This block changed after you marked it reviewed">changed since reviewed</span>');
      }
    }
    // Hide the rows inside each folded region (its closing line stays), outer folds first.
    for (const r of regions.filter((x) => folded.has(x.start))) {
      const tr = rowOf(r.start);
      if (!tr || tr.classList.contains('fold-hidden')) continue;
      const hide = [];
      for (let row = tr.nextElementSibling; row; row = row.nextElementSibling) {
        const n = newLine(row);
        if (n && n >= r.end) break;
        hide.push(row);
      }
      // Change-block headers and "show unchanged lines" rows of the next block stay visible.
      while (hide.length && hide[hide.length - 1].matches('tr.hunk, tr.gap')) hide.pop();
      hide.forEach((row) => row.classList.add('fold-hidden'));
      const count = hide.filter((row) => !row.matches('tr.hunk, tr.gap, tr.note-row')).length;
      const cx = $('.cx', codeCell(tr)) || codeCell(tr);
      cx.insertAdjacentHTML('beforeend', ` <span class="fold-ph" data-unfold="${r.start}" title="Unfold">⋯ ${count} line${count === 1 ? '' : 's'} folded</span>`);
    }
  }

  function toggleFold(section, start) {
    const lst = listing();
    const f = lst.files[+section.dataset.i];
    const k = cardKey(lst, f);
    if (!state.folds.has(k)) state.folds.set(k, new Set());
    const set = state.folds.get(k);
    set.has(start) ? set.delete(start) : set.add(start);
    refreshCardHeader(section, lst, f);
    loadCard(section);
  }

  async function toggleFoldAll(section) {
    const lst = listing();
    const f = lst.files[+section.dataset.i];
    const k = cardKey(lst, f);
    const set = state.folds.get(k);
    if (set && set.size) {
      state.folds.delete(k);
    } else {
      const regions = await (state.foldData.get(`${lst.to}|${f.path}|${f.hash}`) || Promise.resolve([]));
      const starts = regions.filter((r) => r.kind === 'function' || r.kind === 'doc').map((r) => r.start);
      if (!starts.length) return toast('Nothing to fold in what is shown');
      state.folds.set(k, new Set(starts));
    }
    refreshCardHeader(section, lst, f);
    loadCard(section);
  }

  function refreshCardHeader(section, lst, f) {
    const fresh = document.createElement('div');
    fresh.innerHTML = fileHeader(lst, f);
    $('.file-head', section).replaceWith(fresh.firstElementChild);
  }

  // ---------------------------------------------------------------- reviewed blocks
  const marksKey = (lst) => `${lst.track}|${lst.commit || ''}|${lst.to}`;
  async function regionMarksFor(lst, path) {
    const key = marksKey(lst);
    if (!state.regionMarks.has(key)) {
      state.regionMarks.set(key, api('api/region-marks?' + qs({ head: state.head, track: lst.track, commit: lst.commit, ref: lst.to }))
        .then((d) => d.marks).catch(() => ({})));
    }
    const all = await state.regionMarks.get(key);
    return all[path] || [];
  }

  async function toggleRegionReview(section, start, reviewed) {
    const lst = listing();
    const f = lst.files[+section.dataset.i];
    try {
      await api('api/region-mark', { head: state.head, track: lst.track, commit: lst.commit, path: f.path, ref: lst.to, start, reviewed });
    } catch (e) { return toast(e.message); }
    state.regionMarks.delete(marksKey(lst));
    const k = cardKey(lst, f);
    if (reviewed && state.settings.foldReviewed !== false) {
      if (!state.folds.has(k)) state.folds.set(k, new Set());
      state.folds.get(k).add(start);
    }
    refreshCardHeader(section, lst, f);
    await loadCard(section);
  }

  // Which declarations a diff touches: full name -> changed | added (removed ones listed separately).
  function symbolChanges(newSyms, oldSyms, parsed, f) {
    const added = [], removed = [];
    for (const h of parsed.hunks) for (const l of h.lines) { if (!l.s.trim()) continue; if (l.t === '+') added.push(l.n); if (l.t === '-') removed.push(l.o); }
    const innermost = (syms, line) => syms.filter((x) => (x.start || x.line) <= line && line <= x.end).sort((a, b) => (a.end - a.line) - (b.end - b.line))[0];
    const oldNames = new Set(oldSyms.map((x) => x.full)), newNames = new Set(newSyms.map((x) => x.full));
    const touched = new Set();
    added.forEach((n) => { const x = innermost(newSyms, n); if (x) touched.add(x.full); });
    removed.forEach((o) => { const x = innermost(oldSyms, o); if (x) touched.add(x.full); });
    const status = new Map();
    for (const x of newSyms) {
      if (!oldNames.has(x.full) && f.status !== 'A') status.set(x.full, 'added');
      else if (f.status === 'A') status.set(x.full, 'added');
      else if (touched.has(x.full)) status.set(x.full, 'changed');
    }
    return { status, removed: oldSyms.filter((x) => !newNames.has(x.full)) };
  }

  // ---------------------------------------------------------------- sections panel (one file in full screen)
  const KIND_BADGE = { class: 'C', interface: 'I', trait: 'T', enum: 'E', method: 'm', function: 'ƒ' };

  async function renderSoloOutline(section, lst, f, parsed) {
    const panel = $('#solo-outline');
    if (!OUTLINE_EXT.test(f.path) || f.status === 'D') {
      panel.innerHTML = `<div class="so-head"><b>${esc(basename(f.path))}</b></div><p class="side-note">No classes or methods to list for this kind of file.</p>`;
      return;
    }
    const [newSyms, oldSyms, marks, regions] = await Promise.all([
      outlineOf(lst.to, f.path, f.hash),
      f.status === 'A' ? [] : outlineOf(lst.from, f.oldPath || f.path, 'from'),
      regionMarksFor(lst, f.path),
      state.foldData.get(`${lst.to}|${f.path}|${f.hash}`) || Promise.resolve([]),
    ]);
    if (state.solo !== f.path) return;
    const { status, removed } = symbolChanges(newSyms, oldSyms, parsed, f);
    const markAt = new Map(marks.filter((m) => m.start).map((m) => [m.start, m]));
    const regionStarts = new Set(regions.map((r) => r.start));
    const top = newSyms.filter((x) => x.kind !== 'method');
    const children = (x) => newSyms.filter((c) => c.kind === 'method' && c.parent === x.name && c.line > x.line && c.end <= x.end);
    const reviewable = newSyms.filter((x) => regionStarts.has(x.line));
    const done = reviewable.filter((x) => markAt.get(x.line)?.state === 'reviewed').length;
    const item = (x, depth) => {
      const st = status.get(x.full) || '';
      const m = markAt.get(x.line);
      const rs = m ? m.state : 'none';
      if (state.soloOnlyChanged && !st && depth > 0) return '';
      const canReview = regionStarts.has(x.line);
      return `<div class="so-item d${depth} ${st} rev-${rs}" data-so-line="${x.line}">
        ${canReview ? `<button class="rev-btn ${rs}" data-so-rev="${x.line}" data-rev-state="${rs}" title="${rs === 'reviewed' ? 'Reviewed: click to unmark' : rs === 'changed' ? 'Changed since you reviewed it: click to mark again' : 'Mark reviewed'}">${rs === 'changed' ? '!' : '✓'}</button>` : '<span class="rev-space"></span>'}
        <span class="so-kind k-${x.kind}">${KIND_BADGE[x.kind] || '·'}</span>
        <button class="so-name" data-so-goto="${x.line}" title="${esc(x.full)} · line ${x.line}">${esc(x.name)}${x.kind === 'method' || x.kind === 'function' ? '()' : ''}</button>
        ${st ? `<span class="so-tag ${st}">${st === 'added' ? 'new' : 'changed'}</span>` : ''}
      </div>`;
    };
    const html = top.map((x) => item(x, 0) + children(x).map((c) => item(c, 1)).join('')).join('');
    panel.innerHTML = `<div class="so-head"><b title="${esc(f.path)}">${esc(basename(f.path))}</b>
        <span class="so-progress" title="Methods / classes marked reviewed">${done}/${reviewable.length} reviewed</span></div>
      <label class="check so-filter"><input type="checkbox" id="so-only-changed" ${state.soloOnlyChanged ? 'checked' : ''}> changed / new only</label>
      <div class="so-list">${html || '<p class="side-note">No classes or methods found.</p>'}</div>
      ${removed.length ? `<div class="so-removed"><span class="sym-label removed">Removed</span>${removed.map((x) => `<span class="so-gone">${esc(x.name)}${x.kind === 'method' || x.kind === 'function' ? '()' : ''}</span>`).join('')}</div>` : ''}`;
    soloSpy();
  }

  // Highlight the section being read.
  function soloSpy() {
    if (!state.solo) return;
    const section = sectionFor(state.solo);
    const items = $$('#solo-outline .so-item');
    if (!section || !items.length) return;
    let current = null;
    for (const it of items) {
      const cell = $(`td.ln[data-side="new"][data-line="${it.dataset.soLine}"]`, section);
      const tr = cell && cell.closest('tr');
      if (tr && !tr.classList.contains('fold-hidden') && tr.getBoundingClientRect().top < 140) current = it;
    }
    items.forEach((it) => it.classList.toggle('current', it === current));
  }

  // The next file that still needs review, after this one (wrapping around), in reading order.
  function nextToReview(path) {
    const lst = listing();
    if (!lst) return null;
    const files = visibleFiles(lst);
    const i = files.findIndex((x) => x.path === path);
    return [...files.slice(i + 1), ...files.slice(0, Math.max(0, i))].find((x) => x.state !== 'finished') || null;
  }

  function openNextToReview(path) {
    const next = nextToReview(path);
    if (!next) return toast('Every file here is finished');
    if (state.solo) return setSolo(next.path);
    scrollToFile(next.path);
  }

  function soloNextBanner(lst, f) {
    const next = nextToReview(f.path);
    const left = visibleFiles(lst).filter((x) => x.state !== 'finished').length;
    return next
      ? `<div class="banner done-banner">${ICON.check} Finished. ${left} file${left === 1 ? '' : 's'} left to review.<span class="spacer"></span>
          <button class="btn primary" data-act="next-review" title="shift + N">Next: ${esc(basename(next.path))} ${ICON.next}</button></div>`
      : `<div class="banner done-banner">${ICON.check} Finished, and so is every other file here.<span class="spacer"></span>
          <button class="btn" data-act="leave-solo">Leave full screen</button></div>`;
  }

  // ---------------------------------------------------------------- ctrl + click: go to definition
  const KEYWORDS = new Set(('if else elseif for foreach while do switch case default break continue return function fn class interface trait enum '
    + 'extends implements new public private protected static abstract final readonly const var let use namespace try catch finally throw '
    + 'true false null array string int float bool void mixed self parent this echo print isset empty unset list match yield async await of in instanceof typeof').split(' '));
  const navStack = [];

  // The identifier under the mouse in a code cell, with a Range over it (for the underline).
  function wordAt(x, y) {
    let node, offset;
    if (document.caretRangeFromPoint) { const r = document.caretRangeFromPoint(x, y); if (!r) return null; node = r.startContainer; offset = r.startOffset; }
    else if (document.caretPositionFromPoint) { const p = document.caretPositionFromPoint(x, y); if (!p) return null; node = p.offsetNode; offset = p.offset; }
    if (!node || node.nodeType !== 3 || !node.parentElement?.closest('#main td.code')) return null;
    const text = node.nodeValue;
    let a = offset, b = offset;
    while (a > 0 && /[A-Za-z0-9_]/.test(text[a - 1])) a--;
    while (b < text.length && /[A-Za-z0-9_]/.test(text[b])) b++;
    const word = text.slice(a, b);
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(word) || KEYWORDS.has(word.toLowerCase())) return null;
    const range = document.createRange();
    range.setStart(node, a); range.setEnd(node, b);
    // What comes right before it on the line: "$this->", "self::", "Foo::" ...
    const cell = node.parentElement.closest('td.code');
    const lineText = ($('.cx', cell) || cell).textContent.replace(/^[+\- ]/, '');
    const pre = document.createRange();
    pre.setStart($('.cx', cell) || cell, 0); pre.setEnd(node, a);
    const before = pre.toString();
    return { word, range, before, lineText };
  }

  let navUnderline = null;
  function showNavHover(e) {
    const hit = (e.ctrlKey || e.metaKey) ? wordAt(e.clientX, e.clientY) : null;
    if (!hit) { if (navUnderline) navUnderline.hidden = true; document.body.classList.remove('nav-hover'); return; }
    if (!navUnderline) { navUnderline = document.createElement('div'); navUnderline.className = 'nav-underline'; document.body.append(navUnderline); }
    const r = hit.range.getBoundingClientRect();
    Object.assign(navUnderline.style, { left: r.left + 'px', top: (r.bottom - 2) + 'px', width: r.width + 'px' });
    navUnderline.hidden = false;
    navUnderline.title = `Go to ${hit.word}`;
    document.body.classList.add('nav-hover');
  }

  function rankDefinitions(defs, hit, section, lst) {
    const here = section?.dataset.path;
    const qualifier = (hit.before.match(/([A-Za-z_][A-Za-z0-9_]*)::$/) || [])[1];
    const selfish = /(\$this->|self::|static::|parent::)$/.test(hit.before) || /\bfunction\s+$/.test(hit.before);
    const inView = new Set((lst?.files || []).map((f) => f.path));
    // "use App\Http\Requests\Foo;" in this file -> app/Http/Requests/Foo.php
    const content = lst && here ? state.blobCache.get(blobKey(lst, lst.files.find((f) => f.path === here) || {})) : null;
    const imports = new Set();
    for (const m of (content || '').matchAll(/^use\s+([\w\\]+?)(?:\s+as\s+\w+)?;/gm)) {
      const parts = m[1].split('\\');
      if (parts[parts.length - 1] === hit.word || parts[parts.length - 1] === qualifier) imports.add(parts.map((p, i) => (i === 0 && p === 'App' ? 'app' : p)).join('/') + '.php');
    }
    const score = (d) => {
      let sc = 0;
      if (d.path === here && (selfish || !qualifier)) sc += 100;
      if (qualifier && basename(d.path) === qualifier + '.php') sc += 90;
      if (imports.has(d.path)) sc += 80;
      if (inView.has(d.path)) sc += 20;
      if (d.kind === 'class' && /^[A-Z]/.test(hit.word)) sc += 5;
      return sc;
    };
    const ranked = defs.map((d) => ({ ...d, score: score(d), inView: inView.has(d.path) })).sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
    const sure = ranked.length === 1 || (ranked[0].score >= 80 && (ranked[1]?.score ?? -1) < ranked[0].score);
    return { ranked, sure };
  }

  async function goToDefinition(hit, section) {
    const lst = listing();
    const ref = lst ? lst.to : state.cmp.to;
    let data;
    try { data = await api('api/definition?' + qs({ ref, name: hit.word })); } catch (e) { return toast(e.message); }
    if (!data.definitions.length) return toast(`No definition of ${hit.word} found in the repo`);
    // The current file's text, for its "use" imports (fetched once, then cached).
    const f = lst && section && lst.files[+section.dataset.i];
    if (f && f.status !== 'D' && !state.blobCache.has(blobKey(lst, f))) {
      const b = await api('api/blob?' + qs({ ref: lst.to, path: f.path })).catch(() => null);
      if (b && !b.binary) state.blobCache.set(blobKey(lst, f), b.content);
    }
    const { ranked, sure } = rankDefinitions(data.definitions, hit, section, lst);
    if (sure) return openDefinition(ranked[0]);
    openInfo(`Where is <span class="mono">${esc(hit.word)}</span> defined? <small>${ranked.length} place${ranked.length === 1 ? '' : 's'}</small>`,
      `<div class="def-list">${ranked.slice(0, 40).map((d, i) => `<div class="use-row clickable def-row" data-def="${i}">
        <span class="label">${esc(d.kind)}</span><span class="mono def-path"><span class="dirname">${esc(dirname(d.path))}</span><b>${esc(basename(d.path))}</b>:${d.line}</span>
        ${d.inView ? '<span class="label">in this review</span>' : ''}<code>${esc(d.text)}</code></div>`).join('')}</div>`);
    $('#info-body').onclick = (e) => {
      const row = e.target.closest('[data-def]');
      if (row) { $('#info-modal').hidden = true; $('#info-body').onclick = null; openDefinition(ranked[+row.dataset.def]); }
    };
  }

  function pushNav() {
    navStack.push({ y: window.scrollY, solo: state.solo, view: state.view, commit: state.commit });
    if (navStack.length > 50) navStack.shift();
    $('#nav-back').hidden = false;
  }

  async function navBack() {
    const p = navStack.pop();
    if (!p) return;
    if (p.view === state.view && p.commit === state.commit) {
      if ((p.solo || null) !== (state.solo || null)) setSolo(p.solo || null);
      window.scrollTo(0, p.y);
    }
    $('#nav-back').hidden = !navStack.length;
  }

  async function openDefinition(d) {
    const lst = listing();
    if (lst && lst.files.some((f) => f.path === d.path)) {
      pushNav();
      if (state.solo && state.solo !== d.path) setSolo(d.path);
      return goToLine(d.path, 'new', d.line);
    }
    // Not part of the review: peek at it.
    const ref = lst ? lst.to : state.cmp.to;
    openInfo(`<span class="mono">${esc(d.path)}</span><small>line ${d.line} · not changed in this review</small>`, '<div class="loading">Reading…</div>');
    let blob, regions = [];
    try {
      [blob, regions] = await Promise.all([
        api('api/blob?' + qs({ ref, path: d.path })),
        api('api/folds?' + qs({ ref, path: d.path })).then((x) => x.folds).catch(() => []),
      ]);
    } catch (e) { return openInfo('Definition', `<div class="error-box">${esc(e.message)}</div>`); }
    const lines = (blob.content || '').split('\n');
    const region = regions.find((r) => r.start === d.line);
    const start = Math.max(1, d.line - 3);
    const end = Math.min(lines.length, region ? Math.min(region.end, d.line + 120) : d.line + 30);
    const lang = langOf(d.path);
    $('#info-body').innerHTML = `<div class="peek-actions"><button class="btn" data-peek-ide="${esc(d.path)}:${d.line}">${ICON.ide} Open in IDE</button>
      <button class="btn" data-copy="${esc(d.path)}:${d.line}">${ICON.copy} Copy path:line</button></div>
      <pre class="peek">${lines.slice(start - 1, end).map((l, i) => `<span class="peek-line${start + i === d.line ? ' hit' : ''}"><span class="peek-ln">${start + i}</span>${hl(l, lang)}</span>`).join('\n')}</pre>`;
  }

  // ---------------------------------------------------------------- one file in full screen
  function setSolo(path) {
    const prev = state.solo;
    state.solo = path;
    $$('#main section.file').forEach((s) => s.classList.toggle('solo-file', s.dataset.path === path));
    document.body.classList.toggle('solo', !!path);
    if (!path) document.body.classList.remove('show-outline');
    updateMinimap();
    const lst = listing();
    for (const p of [prev, path]) {
      const sec = p && sectionFor(p);
      if (sec && lst) refreshCardHeader(sec, lst, lst.files[+sec.dataset.i]);
    }
    if (path) {
      const sec = sectionFor(path);
      if (!sec) { state.solo = null; document.body.classList.remove('solo'); return; }
      const f = lst.files[+sec.dataset.i];
      state.collapsed.set(cardKey(lst, f), false);
      sec.classList.remove('collapsed');
      loadCard(sec);
      setCurrent(path);
      window.scrollTo(0, 0);
      $('#solo-outline').innerHTML = '<div class="loading">Reading the file…</div>';
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {});
      if (!prev) toast('Only this file · j / k: next / previous file · Esc to leave');
    } else {
      if (document.fullscreenElement && !inFocus()) document.exitFullscreen().catch(() => {});
      const sec = prev && sectionFor(prev);
      if (sec) sec.scrollIntoView({ block: 'start' });
    }
  }

  // ---------------------------------------------------------------- mini map (one file in full screen)
  // A small picture of the whole diff at the right: changed lines, notes, flags and reviewed blocks,
  // with a box for what is on screen. Click or drag it to move; it redraws when the file changes.
  const mm = { observer: null, timer: 0, section: null, scale: 1, top: 0 };
  const minimapOn = () => !!(state.solo && state.settings.minimap !== false);

  function updateMinimap() {
    const on = minimapOn();
    document.body.classList.toggle('has-minimap', on);
    const section = on ? sectionFor(state.solo) : null;
    if (mm.section !== section) {
      if (mm.observer) mm.observer.disconnect();
      mm.section = section;
      if (section) {
        mm.observer = new MutationObserver(() => scheduleMinimap());
        mm.observer.observe(section, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
      }
    }
    if (on) scheduleMinimap();
  }

  function scheduleMinimap() {
    clearTimeout(mm.timer);
    mm.timer = setTimeout(drawMinimap, 80);
  }

  async function toggleMinimap() {
    state.settings.minimap = state.settings.minimap === false;
    updateMinimap();
    toast(state.settings.minimap ? 'Mini map on' : 'Mini map off');
    try { await api('api/settings', { minimap: state.settings.minimap }); } catch (e) { toast('Could not save: ' + e.message); }
  }

  function drawMinimap() {
    const box = $('#minimap');
    const section = mm.section;
    if (!minimapOn() || !section || !section.isConnected) return;
    const canvas = $('canvas', box);
    const W = box.clientWidth, H = box.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);

    const secTop = section.getBoundingClientRect().top + window.scrollY;
    const total = Math.max(1, section.offsetHeight);
    // Long files are squeezed to fit; short ones are not stretched past a readable size.
    mm.scale = Math.min(H / total, 0.18);
    mm.top = secTop;
    const css = getComputedStyle(document.documentElement);
    const v = (n) => css.getPropertyValue(n).trim();
    const C = { add: v('--add-fg'), del: v('--del-fg'), text: v('--text-faint'), accent: v('--accent'), warn: v('--warn'), ok: v('--ok'), hunk: v('--hunk-bg'), gap: v('--gap-bg') };

    const pad = 6, mark = 4;
    const bar = (cell, x, w, y, h, color) => {
      if (h < 1.2 || !cell) return;
      const t = cell.textContent.replace(/\s+$/, '');
      const indent = t.length - t.trimStart().length;
      const cw = w / 110;
      const len = Math.min(t.trimStart().length, 110 - indent);
      if (len <= 0) return;
      g.globalAlpha = 0.55;
      g.fillStyle = color;
      g.fillRect(x + indent * cw, y + h * 0.2, Math.max(1, len * cw), Math.max(0.8, h * 0.6));
      g.globalAlpha = 1;
    };
    const tint = (x, w, y, h, color, a) => { g.globalAlpha = a; g.fillStyle = color; g.fillRect(x, y, w, Math.max(h, 0.6)); g.globalAlpha = 1; };

    for (const tr of $$('table.diff tr', section)) {
      const r = tr.getBoundingClientRect();
      if (!r.height) continue;   // folded away
      const y = (r.top + window.scrollY - secTop) * mm.scale;
      const h = r.height * mm.scale;
      if (y > H) break;
      if (tr.classList.contains('hunk')) { tint(pad, W - pad * 2, y, h, C.accent, 0.35); continue; }
      if (tr.classList.contains('gap')) { tint(pad, W - pad * 2, y, h, C.text, 0.15); continue; }
      if (tr.classList.contains('note-row')) { tint(0, W, y, Math.max(h, 2), C.warn, 0.7); continue; }
      const cells = $$('td.code', tr);
      const split = cells.length > 1;
      const inner = W - pad * 2;
      cells.forEach((cell, i) => {
        const x = pad + (split ? i * (inner / 2 + 1) : 0);
        const w = split ? inner / 2 - 1 : inner;
        const kind = cell.classList.contains('add') || tr.classList.contains('add') ? 'add'
          : cell.classList.contains('del') || tr.classList.contains('del') ? 'del' : '';
        if (cell.classList.contains('empty')) return tint(x, w, y, h, C.text, 0.06);
        if (kind) tint(x, w, y, h, C[kind], 0.28);
        bar(cell, x, w, y, h, kind ? C[kind] : C.text);
        if (cell.classList.contains('flagged')) tint(W - mark, mark, y, Math.max(h, 2), C.warn, 1);
      });
      // Left edge: reviewed (green) or changed since reviewed (amber) blocks.
      if (tr.classList.contains('blk-reviewed')) tint(0, 3, y, h, C.ok, 0.9);
      else if (tr.classList.contains('blk-changed')) tint(0, 3, y, h, C.warn, 0.9);
    }
    positionMinimapView();
  }

  function positionMinimapView() {
    if (!minimapOn() || !mm.section) return;
    const view = $('#minimap .mm-view');
    view.style.top = Math.max(0, (window.scrollY - mm.top) * mm.scale) + 'px';
    view.style.height = Math.max(12, window.innerHeight * mm.scale) + 'px';
  }

  function bindMinimap() {
    const box = $('#minimap');
    const jump = (e) => {
      const y = e.clientY - box.getBoundingClientRect().top;
      window.scrollTo(0, mm.top + y / mm.scale - window.innerHeight / 2);
      positionMinimapView();
    };
    box.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      box.setPointerCapture(e.pointerId);
      box.classList.add('dragging');
      jump(e);
    });
    box.addEventListener('pointermove', (e) => { if (box.classList.contains('dragging')) jump(e); });
    const stop = () => box.classList.remove('dragging');
    box.addEventListener('pointerup', stop);
    box.addEventListener('pointercancel', stop);
    window.addEventListener('scroll', () => { if (state.solo) positionMinimapView(); }, { passive: true });
    window.addEventListener('resize', () => { if (state.solo) scheduleMinimap(); });
  }

  // ---------------------------------------------------------------- marks
  async function setMark(lst, f, finished) {
    try {
      await api('api/mark', { head: state.head, track: lst.track, commit: lst.commit, path: f.path, ref: lst.to, finished });
    } catch (e) { return toast('Could not save: ' + e.message); }
    const k = cardKey(lst, f);
    f.state = finished ? 'finished' : 'none';
    f.reviewedAt = finished ? Date.now() / 1000 : null;
    state.since.delete(k);
    state.collapsed.delete(k);
    if (lst.track === 'commit') updateCommitCounts();
    afterMarkChange(lst, f);
  }

  function updateCommitCounts() {
    const d = state.commitData;
    const done = d.files.filter((f) => f.state === 'finished').length;
    if (d.sha === UNCOMMITTED && state.cmp.uncommitted) {
      state.cmp.uncommitted.finishedFiles = done;
      state.cmp.uncommitted.changedFiles = d.files.filter((f) => f.state === 'changed').length;
    } else {
      const c = state.cmp.commits.find((x) => x.sha === d.sha);
      if (c) c.finishedFiles = done;
    }
  }

  function afterMarkChange(lst, f) {
    renderSummary();
    renderSide();
    const section = sectionFor(f.path);
    if (!section) return;
    const fresh = document.createElement('div');
    const collapsed = isCollapsed(lst, f);
    // Keep "solo-file": without it, one-file full screen would hide this file too and show nothing.
    section.className = `file state-${f.state}${collapsed ? ' collapsed' : ''}${state.solo === f.path ? ' solo-file' : ''}`;
    fresh.innerHTML = fileHeader(lst, f);
    $('.file-head', section).replaceWith(fresh.firstElementChild);
    if (!collapsed) loadCard(section);
    // Finishing a file collapses it: keep its header where your eyes are.
    if (collapsed && section.getBoundingClientRect().top < 0) section.scrollIntoView({ block: 'start' });
  }

  async function markWholeCommit(finished) {
    const d = state.commitData;
    try {
      await api('api/mark-many', { head: state.head, track: 'commit', commit: d.sha, finished, files: d.files.map((f) => ({ path: f.path, ref: d.to })) });
    } catch (e) { return toast('Could not save: ' + e.message); }
    d.files.forEach((f) => { f.state = finished ? 'finished' : 'none'; f.reviewedAt = finished ? Date.now() / 1000 : null; });
    updateCommitCounts();
    toast(finished ? 'Commit marked finished' : 'Commit unmarked');
    render();
  }

  // Several files at once: a folder, or everything shown.
  async function markFiles(lst, files, finished) {
    if (!files.length) return;
    try {
      await api('api/mark-many', { head: state.head, track: lst.track, commit: lst.commit, finished, files: files.map((f) => ({ path: f.path, ref: lst.to })) });
    } catch (e) { return toast('Could not save: ' + e.message); }
    for (const f of files) {
      f.state = finished ? 'finished' : 'none';
      f.reviewedAt = finished ? Date.now() / 1000 : null;
      state.since.delete(cardKey(lst, f));
      state.collapsed.delete(cardKey(lst, f));
    }
    if (lst.track === 'commit') updateCommitCounts();
    toast(`${files.length} file${files.length === 1 ? '' : 's'} ${finished ? 'marked finished' : 'unmarked'}`);
    const y = window.scrollY;
    render();
    window.scrollTo(0, y);
  }

  // A whole commit straight from the commit list, without opening it.
  async function markCommitFromList(sha, finished) {
    try {
      await api('api/mark-many', { head: state.head, track: 'commit', commit: sha, finished });
    } catch (e) { return toast('Could not save: ' + e.message); }
    toast(finished ? 'Commit marked finished' : 'Commit unmarked');
    await loadCompare({ keepScroll: true, quiet: true });
  }

  // ---------------------------------------------------------------- navigation
  function scrollToFile(path) {
    const s = sectionFor(path);
    if (!s) return;
    const lst = listing();
    const f = lst.files[+s.dataset.i];
    if (s.classList.contains('collapsed')) {
      state.collapsed.set(cardKey(lst, f), false);
      s.classList.remove('collapsed');
      loadCard(s);
    }
    s.scrollIntoView({ block: 'start' });
    setCurrent(path);
  }

  function nextUnreviewed() {
    const lst = listing();
    const files = visibleFiles(lst);
    const start = Math.max(0, files.findIndex((f) => f.path === state.current));
    const order = [...files.slice(start + 1), ...files.slice(0, start + 1)];
    const f = order.find((x) => x.state !== 'finished');
    if (f) scrollToFile(f.path); else toast('Everything here is finished');
  }

  function setCurrent(path) {
    if (state.current === path) return;
    state.current = path;
    $$('.frow').forEach((r) => r.classList.toggle('current', r.dataset.path === path));
    const row = $$('.frow').find((r) => r.dataset.path === path);
    if (row) row.scrollIntoView({ block: 'nearest' });
  }

  let scrollRaf;
  function trackCurrent() {
    cancelAnimationFrame(scrollRaf);
    scrollRaf = requestAnimationFrame(() => {
      const top = 130;
      let cur = null;
      for (const s of $$('#main section.file')) {
        if (s.getBoundingClientRect().top <= top) cur = s.dataset.path; else break;
      }
      if (!cur) cur = $('#main section.file')?.dataset.path || null;
      if (cur) setCurrent(cur);
    });
  }

  function setView(view) {
    if (state.view === view) return;
    state.view = view;
    state.current = null;
    state.editor = null;
    if (view === 'notes' || view === 'checks') {
      syncUrl();
      return loadNotes().then(() => { render(); window.scrollTo(0, 0); });
    }
    if (view === 'all') return loadNotes().then(() => { syncUrl(); render(); window.scrollTo(0, 0); });
    if (view === 'commits') {
      if (!state.commit) state.commit = defaultCommit();
      if (state.commit) return loadCommit(state.commit).then(() => window.scrollTo(0, 0));
    }
    syncUrl();
    render();
    window.scrollTo(0, 0);
  }

  // ---------------------------------------------------------------- refresh
  let refreshing = false;
  // Refresh in place. With a path (the file's own ↻ button), the message is about that file.
  async function refresh(path = null) {
    if (refreshing || !state.base) return;
    refreshing = true;
    $('#refresh').classList.add('spinning');
    $$('[data-act="refresh-file"]').forEach((b) => b.classList.add('spinning'));
    const changedBefore = new Set(listing()?.files.filter((f) => f.state === 'changed').map((f) => f.path) || []);
    const before = path && listing()?.files.find((f) => f.path === path);
    const hashBefore = before ? before.hash : null;
    state.moves.clear();
    state.outlines.clear();
    state.checksFor = '';
    state.regionMarks.clear();
    state.foldData.clear();
    try {
      await loadRefs();
      await loadCompare({ keepScroll: true, quiet: true });
      const lst = listing();
      const nowChanged = (lst?.files || []).filter((f) => f.state === 'changed' && !changedBefore.has(f.path));
      if (path) {
        const after = lst?.files.find((f) => f.path === path);
        const name = basename(path);
        toast(!after ? `${name} is no longer part of these changes` : after.hash !== hashBefore ? `${name} changed: diff updated` : `${name}: no changes`);
      } else {
        toast(nowChanged.length ? `${nowChanged.length} finished file${nowChanged.length === 1 ? '' : 's'} changed since you reviewed` : 'Refreshed');
      }
    } catch (e) {
      toast('Refresh failed: ' + e.message);
    } finally {
      refreshing = false;
      $('#refresh').classList.remove('spinning');
      $$('[data-act="refresh-file"]').forEach((b) => b.classList.remove('spinning'));
    }
  }

  // ---------------------------------------------------------------- reviews
  async function openReviews() {
    $('#reviews-modal').hidden = false;
    $('#reviews-list').innerHTML = '<div class="loading">Loading…</div>';
    let data;
    try { data = await api('api/reviews'); } catch (e) { $('#reviews-list').innerHTML = `<div class="error-box">${esc(e.message)}</div>`; return; }
    const showArchived = $('#show-archived').checked;
    const rows = data.reviews.filter((r) => showArchived || !r.archived);
    const currentKey = state.cmp?.reviewKey;
    $('#reviews-list').innerHTML = rows.length ? rows.map((r) => `
      <div class="review-row${r.key === currentKey ? ' current' : ''}${r.archived ? ' archived' : ''}" data-key="${esc(r.key)}" data-repo="${esc(r.repo)}" data-head="${esc(r.head)}">
        <div class="r-main"><div class="r-name">${esc(r.name)}</div>
        <div class="r-meta">${esc(r.repoName)} · <span class="mono">${esc(r.head)}</span> · ${r.finishedFiles} files finished in All changes · ${r.finishedCommitFiles} in commits · ${r.notes ? `${r.openNotes} open / ${r.notes} notes · ` : ''}updated ${ago(r.updated)}</div></div>
        <button class="btn" data-review="open">Open</button>
        <button class="btn" data-review="rename">Rename</button>
        <button class="btn" data-review="archive">${r.archived ? 'Unarchive' : 'Archive'}</button>
      </div>`).join('') : '<p class="empty">No reviews yet. Marking a file finished starts one for that branch.</p>';
    $('#reviews-list').dataset.activeRepo = data.activeRepo;
  }

  async function reviewAction(row, act) {
    const key = row.dataset.key;
    if (act === 'open') {
      if (row.dataset.repo !== $('#reviews-list').dataset.activeRepo) {
        try { await api('/api/repos/active', { id: row.dataset.repo }); } catch (e) { return toast(e.message); }
        location.href = './?' + qs({ head: row.dataset.head });
        return;
      }
      $('#reviews-modal').hidden = true;
      state.head = row.dataset.head;
      return loadCompare();
    }
    if (act === 'rename') {
      const name = prompt('Review name', $('.r-name', row).textContent);
      if (name === null) return;
      await api('api/review', { key, name }).catch((e) => toast(e.message));
    }
    if (act === 'archive') {
      await api('api/review', { key, archived: $('[data-review="archive"]', row).textContent.trim() === 'Archive' }).catch((e) => toast(e.message));
    }
    openReviews();
  }

  // ---------------------------------------------------------------- events
  function bind() {
    $('#compare').addEventListener('submit', (e) => e.preventDefault());
    const refChanged = (input, key) => {
      const v = input.value.trim();
      if (!v || v === state[key]) return;
      // Branches, tags, shas, and git notation on them (master~3, HEAD^, abc123~1); the server has the last word.
      const known = refNames().has(v) || /^[0-9a-f]{7,40}$/i.test(v) || /^[\w./@{}+-]+([~^]\d*)+$/.test(v);
      input.classList.toggle('invalid', !known);
      if (!known) return toast(`Unknown branch or commit: ${v}`);
      state[key] = v;
      state.commit = null;
      state.collapsed.clear(); state.since.clear(); state.full.clear(); state.expanded.clear();
      loadCompare();
    };
    $('#base').addEventListener('change', (e) => refChanged(e.target, 'base'));
    $('#head').addEventListener('change', (e) => refChanged(e.target, 'head'));
    $$('#base, #head').forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); i.blur(); } }));
    $('#swap').addEventListener('click', () => {
      [state.base, state.head] = [state.head, state.base];
      state.commit = null;
      loadCompare();
    });
    $('#mode').addEventListener('change', (e) => { state.mode = e.target.value; loadCompare(); });
    $('#refresh').addEventListener('click', () => refresh());

    $$('.tabs button').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
    $('#filter').addEventListener('input', () => { renderSide(); renderMain(); });
    $('#hide-finished').addEventListener('change', () => { renderSide(); renderMain(); });
    $('#include-uncommitted').addEventListener('change', (e) => { state.includeUncommitted = e.target.checked; loadCompare(); });
    $('#hide-committed').addEventListener('change', (e) => { state.hideCommitted = e.target.checked; loadCompare(); });
    $('#commit-filter').addEventListener('input', () => renderSide());
    $('#commit-order').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-val]');
      if (b && b.dataset.val !== state.settings.commitOrder) { state.settings.commitOrder = b.dataset.val; syncCommitTools(); saveSetting('commitOrder', b.dataset.val); }
    });
    $('#commit-status').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-val]');
      if (b) { state.commitStatus = b.dataset.val; syncCommitTools(); renderSide(); }
    });
    $('#grouping').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-val]');
      if (b && b.dataset.val !== state.settings.grouping) { state.settings.grouping = b.dataset.val; syncGroupingSwitch(); saveSetting('grouping', b.dataset.val); }
    });

    $('#summary').addEventListener('click', (e) => {
      const vg = e.target.closest('[data-view-go]');
      if (vg) return setView(vg.dataset.viewGo);
      if (e.target.closest('#next-unreviewed')) nextUnreviewed();
      if (e.target.closest('#finish-all')) {
        const lst = listing();
        const shown = visibleFiles(lst);
        const allDone = shown.every((f) => f.state === 'finished');
        const todo = allDone ? shown : shown.filter((f) => f.state !== 'finished');
        if (todo.length > 10 && !confirm(`${allDone ? 'Unmark' : 'Mark finished'} ${todo.length} files?`)) return;
        markFiles(lst, todo, !allDone);
      }
    });

    $('#side-body').addEventListener('click', (e) => {
      const cat = e.target.closest('[data-check-cat]');
      if (cat) { state.checkFilter = cat.dataset.checkCat || null; renderSide(); renderMain(); return; }
      const st = e.target.closest('[data-note-status]');
      if (st) { noteFilter.status = st.dataset.noteStatus; renderSide(); renderMain(); return; }
      const tf = e.target.closest('[data-note-typefilter]');
      if (tf) {
        const t = tf.dataset.noteTypefilter;
        noteFilter.types.has(t) ? noteFilter.types.delete(t) : noteFilter.types.add(t);
        if (!noteFilter.types.size) NOTE_TYPES.forEach(([v]) => noteFilter.types.add(v)); // never filter everything out
        renderSide(); renderMain(); return;
      }
      const gn = e.target.closest('[data-goto-note]');
      if (gn) return goToNote(state.allNotes.find((n) => n.id === gn.dataset.gotoNote));
      const lst = listing();
      const commitMarkBtn = e.target.closest('[data-commit-mark]');
      if (commitMarkBtn) return markCommitFromList(commitMarkBtn.dataset.commitMark, commitMarkBtn.dataset.finished === '1');
      const layerMarkBtn = e.target.closest('[data-layer-mark]');
      if (layerMarkBtn) {
        const inside = lst.files.filter((f) => layerOf(f.path) === layerMarkBtn.dataset.layerMark);
        const allDone = inside.every((f) => f.state === 'finished');
        return markFiles(lst, allDone ? inside : inside.filter((f) => f.state !== 'finished'), !allDone);
      }
      const dirMark = e.target.closest('[data-dir-mark]');
      if (dirMark) {
        const inside = filesUnder(lst.files, dirMark.dataset.dirMark);
        const allDone = inside.every((f) => f.state === 'finished');
        return markFiles(lst, allDone ? inside : inside.filter((f) => f.state !== 'finished'), !allDone);
      }
      const markBtn = e.target.closest('[data-mark]');
      if (markBtn) {
        const f = lst.files.find((x) => x.path === markBtn.dataset.mark);
        return setMark(lst, f, f.state !== 'finished');
      }
      const dir = e.target.closest('.dir');
      if (dir) return dir.closest('li').classList.toggle('collapsed');
      const row = e.target.closest('.frow');
      if (row) return scrollToFile(row.dataset.path);
      const c = e.target.closest('.commit-row');
      if (!c) return;
      if (c.dataset.commit === state.commit) { state.commitFolded = !state.commitFolded; return renderSide(); }
      loadCommit(c.dataset.commit);
    });

    $('#main').addEventListener('click', (e) => {
      const cg = e.target.closest('[data-check-goto]');
      if (cg) { const i = cg.dataset.checkGoto.lastIndexOf(':'); return goToCheck(cg.dataset.checkGoto.slice(0, i), +cg.dataset.checkGoto.slice(i + 1)); }
      const occ = e.target.closest('[data-open-commit-check]');
      if (occ) { state.view = 'commits'; return loadCommit(occ.dataset.openCommitCheck); }
      if (e.altKey) {
        const lc = e.target.closest('td.ln[data-line]');
        if (lc) { e.preventDefault(); return lc.dataset.side === 'new' ? openInIde(lc.closest('section.file').dataset.path, +lc.dataset.line) : toast('That line was removed: it is not in the file anymore'); }
      }
      const ex = e.target.closest('[data-export]');
      if (ex) return exportAction(ex.dataset.export);
      const gf = e.target.closest('[data-goto-file]');
      if (gf) { state.view = 'all'; syncUrl(); render(); return scrollToFile(gf.dataset.gotoFile); }
      const nt = e.target.closest('[data-note-type]');
      if (nt && state.editor) {
        state.editor.type = nt.dataset.noteType;
        $$('[data-note-type]', nt.parentElement).forEach((b) => b.classList.toggle('active', b === nt));
        $('[data-editor] textarea').focus();
        return;
      }
      const na = e.target.closest('[data-note-act]');
      if (na) {
        const act = na.dataset.noteAct;
        if (act === 'save') return saveEditor(na.closest('section.file'));
        if (act === 'cancel') { const sec = na.closest('section.file'); state.editor = null; return loadCard(sec); }
        return noteAction(na, act);
      }
      const revBtn = e.target.closest('[data-rev]');
      if (revBtn) return toggleRegionReview(revBtn.closest('section.file'), +revBtn.dataset.rev, revBtn.dataset.revState !== 'reviewed');
      const foldBtn = e.target.closest('[data-fold], [data-unfold]');
      if (foldBtn) { const sec = foldBtn.closest('section.file'); return toggleFold(sec, +(foldBtn.dataset.fold || foldBtn.dataset.unfold)); }
      const moveTag = e.target.closest('[data-move-path]');
      if (moveTag) return goToLine(moveTag.dataset.movePath, moveTag.dataset.moveSide, +moveTag.dataset.moveLine);
      const hist = e.target.closest('[data-history]');
      if (hist) return showHistory(hist.closest('section.file'), +hist.dataset.history);
      const uses = e.target.closest('[data-sym-uses]');
      if (uses) return showUsages(uses.dataset.symUses, uses.dataset.symRef);
      const sym = e.target.closest('[data-sym-line]');
      if (sym) return goToLine(sym.closest('section.file').dataset.path, sym.dataset.symSide, +sym.dataset.symLine);
      const lnCell = e.target.closest('td.ln[data-line]');
      if (lnCell) return openEditor(lnCell.closest('section.file'), lnCell.dataset.side, +lnCell.dataset.line, e.shiftKey);
      const goto = e.target.closest('[data-goto]');
      if (goto && goto.dataset.goto) return loadCommit(goto.dataset.goto);
      if (e.target.closest('#mark-commit')) return markWholeCommit(e.target.closest('#mark-commit').dataset.finished === '1');
      const cp = e.target.closest('[data-copy]');
      if (cp) return copy(cp.dataset.copy, 'Copied');
      const section = e.target.closest('section.file');
      if (!section) return;
      const lst = listing();
      const f = lst.files[+section.dataset.i];
      const k = cardKey(lst, f);
      const gap = e.target.closest('[data-gap]');
      if (gap) return openGap(section, +gap.dataset.gap);
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (!act) return;
      if (act === 'toggle') {
        const collapsed = !section.classList.contains('collapsed');
        state.collapsed.set(k, collapsed);
        section.classList.toggle('collapsed', collapsed);
        if (!collapsed) loadCard(section);
      }
      if (act === 'mark') setMark(lst, f, f.state !== 'finished');
      if (act === 'since') { state.since.has(k) ? state.since.delete(k) : state.since.add(k); state.collapsed.set(k, false); afterMarkChange(lst, f); }
      if (act === 'md') { state.mdRaw.has(k) ? state.mdRaw.delete(k) : state.mdRaw.add(k); afterMarkChange(lst, f); }
      if (act === 'full') { state.full.has(k) ? state.full.delete(k) : state.full.add(k); afterMarkChange(lst, f); }
      if (act === 'layout') { state.layout.set(f.path, layoutFor(f) === 'split' ? 'unified' : 'split'); afterMarkChange(lst, f); }
      if (act === 'copy-path') copy(f.path, 'Path copied');
      if (act === 'ide') openInIde(f.path, firstChangedLine(f));
      if (act === 'fold-all') toggleFoldAll(section);
      if (act === 'solo') setSolo(state.solo === f.path ? null : f.path);
      if (act === 'next-review') openNextToReview(f.path);
      if (act === 'refresh-file') refresh(f.path);
      if (act === 'leave-solo') setSolo(null);
      if (act === 'wrap') { state.wrap.set(f.path, !wrapFor(f)); afterMarkChange(lst, f); }
      if (act === 'load-large') { section.dataset.forceLoad = '1'; loadCard(section); }
    });

    $('#main').addEventListener('input', (e) => {
      if (e.target.matches('[data-editor] textarea') && state.editor) state.editor.text = e.target.value;
    });
    $('#main').addEventListener('keydown', (e) => {
      if (!e.target.matches('[data-editor] textarea')) return;
      const section = e.target.closest('section.file');
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); saveEditor(section); }
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (e.target.value.trim() && !confirm('Discard this note?')) return;
        state.editor = null;
        loadCard(section);
      }
    });

    window.addEventListener('scroll', trackCurrent, { passive: true });
    // Ctrl (cmd) + hover underlines a name; ctrl (cmd) + click goes to its definition.
    document.addEventListener('mousemove', showNavHover, { passive: true });
    document.addEventListener('keyup', (e) => { if (e.key === 'Control' || e.key === 'Meta') showNavHover({}); });
    window.addEventListener('scroll', () => { if (navUnderline) navUnderline.hidden = true; }, { passive: true });
    $('#main').addEventListener('click', (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      const hit = wordAt(e.clientX, e.clientY);
      if (!hit) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      showNavHover({});
      goToDefinition(hit, e.target.closest('section.file'));
    }, true);
    $('#nav-back').addEventListener('click', navBack);
    $('#info-body').addEventListener('click', (e) => {
      const pi = e.target.closest('[data-peek-ide]');
      if (pi) { const i = pi.dataset.peekIde.lastIndexOf(':'); openInIde(pi.dataset.peekIde.slice(0, i), +pi.dataset.peekIde.slice(i + 1)); }
    });
    window.addEventListener('scroll', () => { if (state.solo) requestAnimationFrame(soloSpy); }, { passive: true });
    bindMinimap();
    $('#solo-outline').addEventListener('click', (e) => {
      const section = state.solo && sectionFor(state.solo);
      if (!section) return;
      const rev = e.target.closest('[data-so-rev]');
      if (rev) return toggleRegionReview(section, +rev.dataset.soRev, rev.dataset.revState !== 'reviewed');
      const go = e.target.closest('[data-so-goto]');
      if (go) return goToLine(state.solo, 'new', +go.dataset.soGoto);
    });
    $('#solo-outline').addEventListener('change', (e) => {
      if (e.target.id !== 'so-only-changed') return;
      state.soloOnlyChanged = e.target.checked;
      const section = sectionFor(state.solo);
      if (section) loadCard(section);
    });

    // Settings + reviews modals.
    $('#open-settings').addEventListener('click', () => openSettings());
    $('#open-search').addEventListener('click', openSearch);
    $('#focus-btn').addEventListener('click', () => setFocus(!inFocus()));
    document.addEventListener('mousemove', onFocusMouse, { passive: true });
    document.addEventListener('fullscreenchange', () => {
      if (document.fullscreenElement) return;
      if (state.solo) setSolo(null);
      else if (inFocus()) setFocus(false);
    });
    // Links (Jira, task docs) open in the browser picked in settings.
    document.addEventListener('click', (e) => {
      const a = e.target.closest('a.jira, .docs-list a');
      if (!a || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      openLink(new URL(a.getAttribute('href'), location.href).href);
    });
    $('#info-body').addEventListener('keydown', (e) => { if (e.target.id === 'diff-search' && e.key === 'Enter') runSearch(); });
    $('#info-body').addEventListener('click', (e) => {
      const b = e.target.closest('#search-side button');
      if (!b) return;
      searchSide = b.dataset.val;
      $$('#search-side button').forEach((x) => x.classList.toggle('active', x === b));
      if ($('#diff-search').value.trim().length > 1) runSearch();
    });
    $('#open-reviews').addEventListener('click', openReviews);
    $('#info-body').addEventListener('click', (e) => {
      const oc = e.target.closest('[data-open-commit]');
      if (oc) { $('#info-modal').hidden = true; state.view = 'commits'; return loadCommit(oc.dataset.openCommit); }
      const cp = e.target.closest('[data-copy]');
      if (cp) return copy(cp.dataset.copy, 'sha copied');
      const gl = e.target.closest('[data-goto-line]');
      if (gl) {
        $('#info-modal').hidden = true;
        const m = /^(.*):(\d+)(?::(new|old))?$/.exec(gl.dataset.gotoLine);
        if (!listing()) { state.view = 'all'; syncUrl(); render(); }
        return goToLine(m[1], m[3] || 'new', +m[2]);
      }
    });
    $('#show-archived').addEventListener('change', openReviews);
    $('#reviews-list').addEventListener('click', (e) => {
      const b = e.target.closest('[data-review]');
      if (b) reviewAction(b.closest('.review-row'), b.dataset.review);
    });
    $$('.modal-backdrop').forEach((m) => m.addEventListener('click', (e) => {
      if (e.target === m || e.target.closest('[data-close]')) m.hidden = true;
    }));
    $('#settings-form').addEventListener('click', (e) => {
      const tc = e.target.closest('[data-theme-id]');
      if (tc) return saveSetting('theme', tc.dataset.themeId);
      const mv = e.target.closest('[data-order-move]');
      if (mv) {
        const [i, d] = mv.dataset.orderMove.split(':').map(Number);
        const order = [...state.settings.reviewOrder];
        [order[i], order[i + d]] = [order[i + d], order[i]];
        return saveSetting('reviewOrder', order);
      }
      const b = e.target.closest('.seg button');
      if (b) saveSetting(b.parentElement.dataset.key, b.dataset.val);
    });
    $('#settings-form').addEventListener('change', (e) => {
      const el = e.target;
      if (!el.name) return;
      let val = el.type === 'checkbox' ? el.checked : el.type === 'number' ? +el.value : (el.name === 'context' ? +el.value : el.value);
      if ((el.name === 'ide' || el.name === 'browser') && val === '') val = null;
      saveSetting(el.name, val);
    });
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applySettings);

    document.addEventListener('keydown', (e) => {
      // Physical keys (e.code), so this works on any keyboard layout.
      if (e.key === 'F5' || ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.code === 'KeyR')) { e.preventDefault(); return refresh(); }
      if (e.key === 'Escape') {
        const open = $$('.modal-backdrop').filter((m) => !m.hidden);
        if (open.length) open.forEach((m) => { m.hidden = true; });
        else if (state.solo) setSolo(null);
        else if (inFocus()) setFocus(false);
        return;
      }
      if (e.altKey && e.key === 'ArrowLeft' && navStack.length) { e.preventDefault(); return navBack(); }
      const el = document.activeElement;
      const typing = /^(TEXTAREA|SELECT)$/.test(el.tagName) || (el.tagName === 'INPUT' && !/^(checkbox|radio|range|button)$/.test(el.type));
      if (typing || e.ctrlKey || e.metaKey || e.altKey || $$('.modal-backdrop').some((m) => !m.hidden)) return;
      const k = e.code.startsWith('Key') ? e.code.slice(3).toLowerCase() : e.code.startsWith('Digit') ? e.code.slice(5) : e.code === 'Slash' ? (e.shiftKey ? '?' : '/') : '';
      const f = currentFileObj();
      const lst = listing();
      const act = {
        j: () => stepFile(1), k: () => stepFile(-1), n: () => (e.shiftKey ? f && openNextToReview(f.path) : stepHunk(1)), p: () => stepHunk(-1),
        x: () => f && lst && setMark(lst, f, f.state !== 'finished'),
        c: () => noteAtView(),
        o: () => f && openInIde(f.path, firstChangedLine(f)),
        u: () => { if (f && lst) { state.layout.set(f.path, layoutFor(f) === 'split' ? 'unified' : 'split'); afterMarkChange(lst, f); } },
        w: () => { if (f && lst) { state.wrap.set(f.path, !wrapFor(f)); afterMarkChange(lst, f); } },
        z: () => { const sec = f && sectionFor(f.path); if (sec) toggleFoldAll(sec); },
        m: () => { if (state.solo) toggleMinimap(); },
        '/': () => { if (inFocus()) document.body.classList.add('show-side'); $('#filter').focus(); },
        s: () => openSearch(), '?': () => showShortcuts(),
        f: () => (e.shiftKey ? f && setSolo(state.solo ? null : f.path) : setFocus(!inFocus())),
        1: () => setView('all'), 2: () => setView('commits'), 3: () => setView('notes'), 4: () => setView('checks'),
      }[k];
      if (act) { e.preventDefault(); act(); }
    });
    window.addEventListener('popstate', () => { readUrl(); loadCompare(); });
  }

  function readUrl() {
    const p = new URLSearchParams(location.search);
    state.base = p.get('base') || state.refs.defaultBase || '';
    state.head = p.get('head') || state.refs.current || 'HEAD';
    state.mode = p.get('mode') || state.settings.mode || 'pr';
    state.view = ['commits', 'notes', 'checks'].includes(p.get('view')) ? p.get('view') : 'all';
    state.commit = p.get('commit') || null;
  }

  // ---------------------------------------------------------------- boot
  async function init() {
    bind();
    // Switching repo: branches belong to the old repo, so start over with the new repo's defaults.
    DevToolsRepos.mount($('#repo-switcher'), { onChange() { location.href = './'; } });
    try {
      state.settings = await api('api/settings');
      applySettings();
      state.includeUncommitted = state.settings.includeUncommitted;
      state.hideCommitted = state.settings.hideCommitted;
      await loadRefs();
    } catch (e) {
      $('#main').innerHTML = `<div class="error-box">${esc(e.message)}</div>`;
      return;
    }
    readUrl();
    if (!state.base) {
      $('#main').innerHTML = '<div class="empty"><h3>Pick a base branch</h3>No master or main branch found in this repo.</div>';
      return;
    }
    loadCompare();
  }

  init();
})();
