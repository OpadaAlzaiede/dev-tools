/* Dev Tools themes, shared by the apps.

   <script src="/shared/themes.js"></script>
   const t = DevToolsThemes.get(id);          // 'auto' follows the system (GitHub light / dark)
   const p = DevToolsThemes.palette(t);       // { bg, soft, elev, border, text, muted, faint, accent, add, del, dark,
                                              //   h1, h2, h3, h4, strongText, code }  (reading colours)
   DevToolsThemes.hljsUrl(t)                  // matching highlight.js stylesheet
   DevToolsThemes.swatch(t, selected, label)  // a small preview card (button[data-theme-id])

   Each app maps the palette onto its own CSS variables.
   c: bg, soft (sidebar / headers), elev (cards), border, text, muted, faint, accent, add + del (rgb of diff colours).
   a: reading colours from the theme's own palette: h1, h2, h3, h4, bold text, inline code.
*/
(() => {
  'use strict';
  const THEMES = [
    { a: ['#0550ae', '#8250df', '#1a7f37', '#bc4c00', '#cf222e', '#953800'], id: 'light', label: 'GitHub Light', dark: false, hljs: 'github' },
    { a: ['#79c0ff', '#d2a8ff', '#7ee787', '#ffa657', '#ff7b72', '#ffa657'], id: 'dark', label: 'GitHub Dark', dark: true, hljs: 'github-dark' },
    { a: ['#6cb6ff', '#dcbdfb', '#8ddb8c', '#f69d50', '#f47067', '#f69d50'], id: 'dimmed', label: 'GitHub Dimmed', dark: true, hljs: 'github-dark-dimmed', c: ['#22272e', '#2d333b', '#2d333b', '#444c56', '#adbac7', '#909dab', '#768390', '#539bf5', '87,171,90', '229,83,75'] },
    { a: ['#61afef', '#c678dd', '#98c379', '#e5c07b', '#e06c75', '#d19a66'], id: 'one-dark', label: 'One Dark', dark: true, hljs: 'atom-one-dark', c: ['#282c34', '#21252b', '#2c313a', '#3e4451', '#abb2bf', '#9da5b4', '#5c6370', '#61afef', '152,195,121', '224,108,117'] },
    { a: ['#4078f2', '#a626a4', '#50a14f', '#c18401', '#e45649', '#986801'], id: 'one-light', label: 'One Light', dark: false, hljs: 'atom-one-light', c: ['#fafafa', '#f0f0f1', '#ffffff', '#e0e0e2', '#383a42', '#696c77', '#a0a1a7', '#4078f2', '80,161,79', '228,86,73'] },
    { a: ['#ff79c6', '#bd93f9', '#8be9fd', '#50fa7b', '#ffb86c', '#f1fa8c'], id: 'dracula', label: 'Dracula', dark: true, hljs: 'base16/dracula', c: ['#282a36', '#21222c', '#2f3241', '#44475a', '#f8f8f2', '#c9c9c3', '#6272a4', '#bd93f9', '80,250,123', '255,85,85'] },
    { a: ['#f92672', '#a6e22e', '#66d9ef', '#fd971f', '#e6db74', '#ae81ff'], id: 'monokai', label: 'Monokai', dark: true, hljs: 'monokai', c: ['#272822', '#1e1f1c', '#2f302a', '#49483e', '#f8f8f2', '#cfcfc2', '#75715e', '#66d9ef', '166,226,46', '249,38,114'] },
    { a: ['#88c0d0', '#81a1c1', '#a3be8c', '#ebcb8b', '#bf616a', '#b48ead'], id: 'nord', label: 'Nord', dark: true, hljs: 'nord', c: ['#2e3440', '#272c36', '#3b4252', '#434c5e', '#eceff4', '#d8dee9', '#7b88a1', '#88c0d0', '163,190,140', '191,97,106'] },
    { a: ['#7aa2f7', '#bb9af7', '#7dcfff', '#9ece6a', '#ff9e64', '#e0af68'], id: 'tokyo-night', label: 'Tokyo Night', dark: true, hljs: 'tokyo-night-dark', c: ['#1a1b26', '#16161e', '#1f2335', '#292e42', '#c0caf5', '#a9b1d6', '#565f89', '#7aa2f7', '158,206,106', '247,118,142'] },
    { a: ['#34548a', '#5a4a78', '#166775', '#485e30', '#965027', '#8f5e15'], id: 'tokyo-light', label: 'Tokyo Light', dark: false, hljs: 'tokyo-night-light', c: ['#e6e7ed', '#dcdee3', '#f0f1f4', '#c4c8da', '#343b58', '#4c505e', '#9699a3', '#34548a', '72,94,48', '140,67,81'] },
    { a: ['#82aaff', '#c792ea', '#7fdbca', '#addb67', '#f78c6c', '#ecc48d'], id: 'night-owl', label: 'Night Owl', dark: true, hljs: 'night-owl', c: ['#011627', '#01111d', '#0b2942', '#1d3b53', '#d6deeb', '#a7b5c8', '#637777', '#82aaff', '173,219,103', '239,83,80'] },
    { a: ['#82aaff', '#c792ea', '#89ddff', '#c3e88d', '#f78c6c', '#ffcb6b'], id: 'palenight', label: 'Palenight', dark: true, hljs: 'base16/material-palenight', c: ['#292d3e', '#232635', '#32374d', '#444267', '#d0d3e5', '#a6accd', '#676e95', '#82aaff', '195,232,141', '240,113,120'] },
    { a: ['#89b4fa', '#cba6f7', '#94e2d5', '#a6e3a1', '#fab387', '#f9e2af'], id: 'catppuccin-mocha', label: 'Catppuccin Mocha', dark: true, hljs: 'atom-one-dark', c: ['#1e1e2e', '#181825', '#313244', '#45475a', '#cdd6f4', '#bac2de', '#6c7086', '#89b4fa', '166,227,161', '243,139,168'] },
    { a: ['#1e66f5', '#8839ef', '#179299', '#40a02b', '#fe640b', '#df8e1d'], id: 'catppuccin-latte', label: 'Catppuccin Latte', dark: false, hljs: 'atom-one-light', c: ['#eff1f5', '#e6e9ef', '#ffffff', '#ccd0da', '#4c4f69', '#5c5f77', '#9ca0b0', '#1e66f5', '64,160,43', '210,15,57'] },
    { a: ['#fabd2f', '#83a598', '#b8bb26', '#fe8019', '#fb4934', '#d3869b'], id: 'gruvbox-dark', label: 'Gruvbox Dark', dark: true, hljs: 'base16/gruvbox-dark-medium', c: ['#282828', '#1d2021', '#32302f', '#504945', '#ebdbb2', '#d5c4a1', '#928374', '#83a598', '184,187,38', '251,73,52'] },
    { a: ['#b57614', '#076678', '#79740e', '#af3a03', '#9d0006', '#8f3f71'], id: 'gruvbox-light', label: 'Gruvbox Light', dark: false, hljs: 'base16/gruvbox-light-medium', c: ['#fbf1c7', '#f2e5bc', '#f9f5d7', '#d5c4a1', '#3c3836', '#504945', '#928374', '#076678', '121,116,14', '157,0,6'] },
    { a: ['#268bd2', '#6c71c4', '#2aa198', '#859900', '#cb4b16', '#b58900'], id: 'solarized-dark', label: 'Solarized Dark', dark: true, hljs: 'base16/solarized-dark', c: ['#002b36', '#00252f', '#073642', '#0e4a59', '#93a1a1', '#839496', '#586e75', '#268bd2', '133,153,0', '220,50,47'] },
    { a: ['#268bd2', '#6c71c4', '#2aa198', '#859900', '#cb4b16', '#b58900'], id: 'solarized-light', label: 'Solarized Light', dark: false, hljs: 'base16/solarized-light', c: ['#fdf6e3', '#eee8d5', '#fffbf0', '#e3dcc6', '#586e75', '#657b83', '#93a1a1', '#268bd2', '133,153,0', '220,50,47'] },
    { a: ['#19f9d8', '#ff75b5', '#45a9f9', '#ffb86c', '#ff4b82', '#b084eb'], id: 'panda', label: 'Panda', dark: true, hljs: 'panda-syntax-dark', c: ['#292a2b', '#242526', '#313233', '#45474a', '#e6e6e6', '#bbbbbb', '#757575', '#19f9d8', '25,249,216', '255,75,130'] },
    { a: ['#8b3a1a', '#6b4f2a', '#2f6b4f', '#8a5a00', '#a0522d', '#7a3e1d'], id: 'sepia', label: 'Sepia', dark: false, hljs: 'github', c: ['#f6efe0', '#ede3cf', '#fbf6ea', '#dccfb4', '#43342a', '#6b5a49', '#9c8a70', '#a0522d', '70,130,40', '190,60,40'] },
    { a: ['#71b7ff', '#dbb7ff', '#72f088', '#ffb757', '#ff9492', '#ffb757'], id: 'contrast-dark', label: 'High Contrast Dark', dark: true, hljs: 'github-dark', strong: true, c: ['#000000', '#0a0c10', '#111318', '#7a828e', '#ffffff', '#e6e6e6', '#b6bcc6', '#71b7ff', '46,160,67', '248,81,73'] },
    { a: ['#0349b4', '#622cbc', '#055d20', '#702c00', '#a0111f', '#702c00'], id: 'contrast-light', label: 'High Contrast Light', dark: false, hljs: 'github', strong: true, c: ['#ffffff', '#f0f0f0', '#ffffff', '#20252c', '#0e1116', '#20252c', '#4b535d', '#0349b4', '5,95,30', '160,17,31'] },
  ];
  // GitHub Light / Dark have no palette: the apps' own base colours are those.
  const BASE = {
    light: ['#ffffff', '#f6f8fa', '#ffffff', '#d8dee4', '#1f2328', '#59636e', '#8b949e', '#2f6feb', '26,127,55', '207,34,46'],
    dark: ['#0d1117', '#151b23', '#1b222c', '#30363d', '#e6edf3', '#a6b0bb', '#6e7781', '#58a6ff', '46,160,67', '248,81,73'],
  };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).join(',');

  function get(id) {
    if (!id || id === 'auto') return THEMES[matchMedia('(prefers-color-scheme: dark)').matches ? 1 : 0];
    return THEMES.find((t) => t.id === id) || THEMES[0];
  }

  function palette(t) {
    const [bg, soft, elev, border, text, muted, faint, accent, add, del] = t.c || BASE[t.dark ? 'dark' : 'light'];
    const [h1, h2, h3, h4, strongText, code] = t.a || [accent, accent, accent, accent, text, accent];
    return { bg, soft, elev, border, text, muted, faint, accent, add, del, dark: t.dark, strong: !!t.strong, custom: !!t.c,
      h1, h2, h3, h4, strongText, code };
  }

  function swatch(t, selected, label = t.label) {
    const p = palette(t);
    return `<button type="button" class="theme-card${selected ? ' active' : ''}" data-theme-id="${t.id}" title="${esc(label)}" style="background:${p.bg};border-color:${selected ? p.accent : p.border};color:${p.text}">
      <span class="tc-bar" style="background:${p.soft};border-color:${p.border}"><i style="background:${p.accent}"></i></span>
      <span class="tc-line" style="background:rgba(${p.del},.22)"><i style="background:rgb(${p.del})"></i></span>
      <span class="tc-line" style="background:rgba(${p.add},.22)"><i style="background:rgb(${p.add})"></i></span>
      <span class="tc-line"><i style="background:${p.faint}"></i></span>
      <span class="tc-name">${esc(label)}</span></button>`;
  }

  window.DevToolsThemes = {
    list: THEMES, get, palette, swatch, hexRgb,
    hljsUrl: (t) => `https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/styles/${t.hljs}.min.css`,
  };
})();
