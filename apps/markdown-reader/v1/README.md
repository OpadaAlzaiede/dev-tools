# Markdown Reader

Read-only browser for every Markdown file in the active repo. One app of [Dev Tools](../../../README.md) (vendor, node_modules, .git and storage are skipped).

```bash
python3 DevTools/server.py 5190
```

Then open http://127.0.0.1:5190/markdown-reader/ (or start `dev-tools` from `.claude/launch.json`). The ⊞ button in the header goes back to the Dev Tools home page.
The API (`api.py`) never writes anything.

## Features

- File tree with live filter, folder counts, expand / collapse, README first
- `Ctrl K` fuzzy file search, `Ctrl Shift F` full-text search across all docs (matches highlighted in the page)
- Pretty rendering: GitHub-flavored Markdown, syntax highlighting, copy / wrap buttons on code, Mermaid diagrams, GitHub callouts (`> [!NOTE]`), task lists, scrollable tables, YAML front matter card, right-to-left Arabic blocks
- Table of contents with scroll spy, heading anchors, reading progress bar, reading time and word count
- Relative links between docs open in the reader (broken links are struck through); relative images load from the repo
- 22 themes + Auto (system), picked from previews in the Aa settings, `t` cycles them: GitHub Light / Dark / Dimmed, One Dark / Light, Dracula, Monokai, Nord, Tokyo Night / Light, Night Owl, Palenight, Catppuccin Mocha / Latte, Gruvbox Dark / Light, Solarized Dark / Light, Panda, Sepia, High Contrast Dark / Light (the same list as the Code Review Helper, from `/shared/themes.js`). Sans / serif / mono font, text size, line width, line spacing (saved per browser)
- **Colourful reading style** (default; Aa → Style → Plain for calm text): every theme brings its own reading colours from its palette: H1, H2, H3 and H4 each in their own colour, bold text and inline code coloured, list markers, quotes and table headers matching. Each H2 section is a softly tinted card with its colour on the edge, H3 sub-sections get their own edge.
- **Spotlight** (Aa → Spotlight): the section you are reading stays bright, the others fade (hover to peek at one).
- **Foldable sections**: ▾ next to every heading folds everything under it (sub-sections too), with a "⋯ N blocks folded" pill to open it again; Fold all / Unfold all next to the doc info, or `z`. Folds are remembered per doc; the outline, links and search open the sections they lead into.
- **Diagram viewer** on every Mermaid diagram: zoom − / + (or ctrl + wheel), Fit (or double-click), 1:1, drag to pan, **full screen** (wheel zooms there, `Esc` leaves), download as SVG, copy the Mermaid source, and **✎ Excalidraw** (opens it in the Excalidraw app as a new drawing of editable shapes; the doc is not changed)
- Focus mode (`f`): full screen, file tree, outline and toolbar hidden; mouse at the top edge shows the toolbar, at the right edge slides in the outline (sections and sub-sections), `o` pins the outline open, 25% larger text with more spacing, progress %, Esc to exit
- Refresh in place (↻ button, `F5`, `Ctrl R` or `u`): re-reads the open doc and the file list without reloading the page, so focus mode, full screen, raw view and scroll position stay. `Ctrl Shift R` is still a full reload
- Bookmarks, recent files, previous / next doc, raw Markdown view, deep links (`?file=doc/README.md#section`)

Shortcuts: `/` filter, `[` `]` prev / next, `b` tree, `f` focus, `r` raw, `s` bookmark, `t` next theme, `z` fold / unfold all sections, `+` `-` size, `Esc` clear.

## API

| Endpoint | Returns |
|---|---|
| `GET /markdown-reader/api/tree` | all Markdown files with title, size, mtime |
| `GET /markdown-reader/api/file?path=` | raw content of one file |
| `GET /markdown-reader/api/raw?path=` | an image file referenced by a doc |
| `GET /markdown-reader/api/search?q=` | files + line snippets containing the text |

Paths are relative to the repo; anything resolving outside it is refused.
