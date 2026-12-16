# Workflows

Design agent workflows as nested flowcharts: steps, groups inside groups, gates, and shared blocks. Each workflow is one Markdown file ([FORMAT.md](FORMAT.md)), so exporting and importing is copying a file, and any agent can read it as it is.

Open http://127.0.0.1:5190/workflows/ (or the Workflows tile on the home page).

## Gallery

- A card per workflow: title, description, file name, number of boxes, last change. Hover a card to **move it to a folder**, **export** (`.md`), **duplicate** or **delete** it (with Undo).
- **Folders**: group your workflows the way you like. **New folder** (button or `f`) asks for its name right away. A folder card shows the first workflows in it, how many there are and when one was last edited; click it to open it (`?folder=<id>`, the path at the top goes back, and has **Rename** / **Delete folder**). Deleting a folder never deletes its workflows: they go back outside any folder.
- **Put a workflow in a folder**: the move button on its card (your folders, *No folder*, or *New folder…*), or drag the card onto a folder; inside a folder, drag a card onto **Workflows** in the path to take it out. Every move has Undo. A new or imported workflow goes into the folder that is open, and the editor's ⊞ button goes back to the workflow's folder.
- **Rename a workflow** from its card (the pencil button, or *Rename* in the right click menu): it changes the title (front matter and top heading), with Undo; the file name and id stay, so links and arrows keep working.
- Folders only group the cards: the `.md` files stay in `data/`, so a workflow's path, id and links never change.
- **Folders / All workflows** switch: *Folders* shows the folders, then the workflows outside any folder; *All workflows* shows every workflow in one list, each with a tag of its folder. **Sort**: *Last edited* (the default), *Edited longest ago*, *Name A → Z*, *Name Z → A*, *Most boxes*; folders sort the same way. The view and the sort are remembered in this browser.
- **Right click** a workflow (open, open in a new tab, show its folder, move to a folder, duplicate, export, delete), a folder (open, open in a new tab, new workflow in it, rename, delete) or empty space (new workflow, new folder, import, folders / all workflows, rename this folder). `Shift + right-click` gives the browser's own menu.
- **New workflow** (button or `n`). **Import .md** opens workflow files from your computer; you can also drop them on the page. A file without front matter gets its id from the file name.
- Search box (`/`) filters by title, description and id; from the folders page it looks in every folder.

## Editor

Three panes: the **box tree** (left), the **flowchart** (middle), the selected box's **properties** (right).

- **Boxes**: `action` (something the agent does), `read` (reads files, folders, docs, URLs or skills and changes nothing; its findings are the output `notes`), `output` (the agent explains something to you and goes on, no stop), `group` (holds boxes, up to 5 levels deep), `gate` (a check before the run goes on), `question` (the run stops and asks you: options with a recommended ★ one, *can skip*, *pick more than one*, *allow another answer*; every question with options also offers *I didn't understand the question*, which makes the agent explain it more with examples and ask again); a question is drawn as a diamond, and the boxes inside it are its **branches**: one per option, side by side below it, joining again after; add them from the question's *Branches* section, `ref` (another workflow used as a shared block).
- **Add** with `+ Action / Read / Output / Group / Gate / Ask / Ref`: after the selected box, or inside it when it is a group.
- **Move** by dragging rows in the tree (before, after, or into a group), or with the tree buttons / `Alt + ↑ ↓ ← →` (up, down, out of the group, into the box above). `Ctrl + D` duplicates, `Delete` deletes (with Undo).
- **Flowchart**: a sequence group stacks its boxes top to bottom, a parallel group puts them side by side, a repeat group has a ↻ loop on its left side, "Go to" arrows are dashed and show their condition. Dashed borders mark `guide` boxes (tracked, not enforced). Drag a box to place it by hand (it keeps that spot, relative to its group); **Auto layout** forgets every hand position, *Back to automatic layout* in the properties forgets one. Drag the background or use the wheel to pan (`Shift + wheel` sideways), `Ctrl + wheel` to zoom, `f` to fit; the chevron on a group folds it.
- **Properties**: title, id (renaming it updates every arrow that points at it), type; who runs it (main agent or a subagent of any type, model as free text, effort), strictness (inherit / strict / guide; the workflow sets the default); gate checks (automatic, reviewer subagent, you; any or none); group mode (in order / in parallel) and repeat (for each output of another box); shared block (pick the workflow, open it, or **Unlink** to replace the ref with a local copy). Then instructions (Markdown), strict rules (inherited by every inner box, with *Cancel here* per inherited rule), extra notes, done when, inputs, outputs, references, go to. Inherited values show where they come from.
- **Go inside a group** (double click it, `Enter`, the → button on its tree row, or *Go inside* in the right click menu): the flowchart and the tree show only that group, between its own Start and End; a path at the top (and *Back to …* in the tree) goes back up, `Esc` goes up one level. The URL keeps it (`&focus=<id>`), so a reload stays inside. "Go to" arrows that leave the group end in a label naming their target.
- **Settings page**: go inside a box that is not a group (double click, `Enter`, the → button in the tree, *Open its settings* in the right click menu, or **⤢ Focus** in the sidebar) to edit it in the middle with room: big title, its key facts (agent, model, effort, strictness, checks), instructions with **Write / Preview** (Markdown), and every field as a card in two columns. **← / →** (or `Alt + PageUp / PageDown`) go to the box before / after it; clicking a box in the tree opens its page; `Esc` goes back to the flowchart with that box selected. A group has a **Boxes / Settings** switch next to its path. The URL keeps it (`&focus=<id>`, `&view=settings` for a group).
- **Copy link** (🔗 in the properties header and on the settings page, or *Copy link* in the right click menu): one line with the box's URL, file, id and line. Paste it to your agent to have that box edited.
- **Team** (workflow settings → *Create the team*, or *Manage*): one **main agent** that runs the workflow, talks to you and manages the **subagents**. Each agent has a role, model + effort (defaults for its boxes), permissions (read / write / run), its prompt, tools, and a hand-off (what it returns); the main agent also has delegation rules, max parallel and *check the work*. Boxes pick their agent from the team in *Who runs it*; an agent's page lists the boxes it runs. Creating the team turns the subagents the boxes already named (`subagent explorer`) into team agents. **Highlight** an agent in the canvas toolbar to dim every box it does not run. The checks catch a box run by an agent not on the team, a question given to a subagent, and missing permissions.
- **Style** (sliders button in the canvas toolbar, saved per browser for every workflow): arrows with rounded corners, square corners or curved; arrows that go around boxes or straight through; line width (thin / normal / bold); spacing (compact / normal / roomy). The exported read-only page keeps the style you had.
- **Fold the whole workflow** into one box: the fold button in the canvas toolbar, the chevron on the workflow's row in the tree, or *Fold the whole workflow* in the right click menu. Double click the box (or its arrow) to unfold it.
- **Workflow settings**: right click the background (or the Start pill) → *Workflow settings*, `Enter` with the workflow selected, or **⤢ Focus** in its sidebar: the workflow's own settings page (title, description, default strictness, who runs it, workflow rules, inputs, outputs, notes, references). `Esc` goes back.
- **Right click** a box (flowchart or tree) for its actions: add after / inside, change type, move, go inside, fold, back to automatic layout, open / unlink a block, duplicate, copy id, delete. Right click the background for fold all, fit and auto layout.
- **Hide a side pane** with the close button in its own header (or `[` and `]`); a tab on the edge of the canvas opens it again. The choice is remembered in this browser.
- **Problems** (header button, dots in the tree, badges on the chart): missing arrow targets, duplicate rule ids, cancelled rules nobody defines, unknown shared blocks, boxes too deep.
- **Saves by itself** shortly after every change (`Ctrl + S` saves now); `Ctrl + Z` / `Ctrl + Shift + Z` undo / redo. Opened in two tabs: the second save shows **Load theirs** / **Keep mine** instead of overwriting.
- **.md** shows the Markdown file; **Export**: Markdown, **Read-only page (.html)**, SVG, PNG, PDF (print). In the read-only page, the two buttons in its top bar (or `[` and `]`) hide and show the box tree and the details pane; the page remembers the choice in that browser.
- **Read-only page**: one `.html` file that opens in any browser, no Dev Tools server needed. Box tree, the flowchart (pan, zoom, fold; double click a group to go inside, any other box for its full details page, `Esc` back), and every detail of the selected box: instructions (Markdown), options, sources, rules with the inherited ones, done when, inputs and outputs, notes, references, go to. `#box` mentions are links. Nothing can be edited. Markdown is rendered with marked from cdnjs when online, a simple fallback offline.

## Files

| Path | What |
|---|---|
| `FORMAT.md` | The workflow file format |
| `examples/start-task.md` | The `start-task` skill as a workflow; copied into the data folder on a fresh install (migration `0003_seed_examples.py`) |
| `api.py` | List, read, create, import, save (with conflict check), duplicate, delete / restore, folders and moving workflows between them |
| `public/format.js` | Parse ⇄ write the Markdown, inheritance (agent, model, strictness, rules), checks |
| `public/canvas.js` | Flowchart layout and SVG drawing, pan / zoom / drag, SVG export |
| `public/app.js` | Gallery and editor (tree, properties, undo, autosave, export) |
| `public/viewer.js` + `viewer.css` | The read-only page inlined into Export → Read-only page |
| `data/<id>.md` | Your workflows (the file name is the workflow id) |
| `data/.trash/` | Deleted workflows (Undo puts them back) |
| `data/app.db` | Your folders and which workflow is in which (SQLite: tables `folders`, `workflow_folders`; the schema is in `migrations/`). An old `folders.json` is imported once and renamed `folders.json.imported` |

Next: an MCP server so an agent can pick a workflow, turn it into a detailed plan for a task, and report each step's progress back here.
