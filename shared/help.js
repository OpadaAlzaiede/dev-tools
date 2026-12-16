/* Dev Tools help panel: a short "how to use" for the page.

   <link rel="stylesheet" href="/shared/help.css">
   <button class="icon-btn dt-help-btn" data-help title="How to use (F1)">?</button>
   <template id="dt-help" data-title="Services"> ...the guide (HTML)... </template>
   <script src="/shared/help.js"></script>

   Any [data-help] button or F1 opens it; Esc, ✕ or a click outside closes it.
*/
(() => {
  'use strict';
  let backdrop = null;

  function close() {
    if (backdrop) backdrop.remove();
    backdrop = null;
  }

  function open() {
    const tpl = document.getElementById('dt-help');
    if (!tpl || backdrop) return;
    backdrop = document.createElement('div');
    backdrop.className = 'dt-help-backdrop';
    backdrop.innerHTML = `<div class="dt-help" role="dialog" aria-modal="true">
      <div class="dt-help-head"><h2></h2><button type="button" class="dt-help-close" title="Close (Esc)">✕</button></div>
      <div class="dt-help-body"></div>
      <p class="dt-help-foot">More in this app's README.md. Your data stays in its git-ignored <code>data/</code> folder.</p>
    </div>`;
    backdrop.querySelector('h2').textContent = `How to use ${tpl.dataset.title || ''}`.trim();
    backdrop.querySelector('.dt-help-body').append(tpl.content.cloneNode(true));
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop || e.target.closest('.dt-help-close')) close(); });
    document.body.append(backdrop);
  }

  document.addEventListener('click', (e) => { if (e.target.closest('[data-help]')) open(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'F1') { e.preventDefault(); open(); }
    else if (e.key === 'Escape' && backdrop) { e.stopPropagation(); close(); }
  }, true);
  window.DevToolsHelp = { open, close };
})();
