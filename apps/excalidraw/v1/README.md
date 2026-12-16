# Excalidraw

A hand-drawn whiteboard inside Dev Tools: sketch flows, ideas and architecture. Your drawings are kept on the Dev Tools server, not in the browser, so every browser sees the same ones.

Open http://127.0.0.1:5190/excalidraw/ (or the Excalidraw tile on the home page).

## Gallery

- **My drawings**: a card per drawing with its preview, name, when it was last edited and how many shapes it has. Hover a card to **rename**, **duplicate**, **download** (`.excalidraw`) or **move it to the trash** (with Undo).
- **Folders**: group your drawings the way you like. **New folder** (button or `f`) asks for its name right away. A folder card shows up to 4 previews of what is in it, how many drawings and when one was last edited; click it to open it (`?folder=<id>`, the path at the top goes back). Hover a folder to **rename** or **delete** it; deleting a folder never deletes its drawings, they go back outside any folder.
- **Put a drawing in a folder**: the **Move to a folder** button on its card (a list of your folders, *No folder*, or *New folder…*), or drag the card onto a folder. Inside a folder, drag a card onto **My drawings** in the path to take it out. Every move has Undo. A new or imported drawing goes into the folder that is open. **← Drawings** in the editor goes back to the drawing's folder.
- **Folders / All drawings** switch: *Folders* shows the folders, then the drawings outside any folder; *All drawings* shows every drawing in one list, each with a tag of its folder. Searching from the folders page looks in every folder.
- **Sort**: *Last edited* (the default), *Edited longest ago*, *Newest created*, *Oldest created*, *Name A → Z*, *Name Z → A*, *Most shapes*. Folders sort the same way (by their newest drawing, their name, or how many drawings they have). The view and the sort are remembered in this browser.
- **Right-click** shows what you can do with what is under the mouse: a drawing (open, open in a new tab, show its folder, rename, move to a folder, duplicate, download, move to the trash), a folder (open, open in a new tab, new drawing in it, rename, delete), a drawing in the trash (put back, delete for good), a repo file (open, open in a new tab), or empty space (new drawing, new folder, import, folders / all drawings, rename this folder). `Shift + right-click` gives the browser's own menu.
- **New drawing** (button, the first card, or `n`). **Import** opens `.excalidraw` files from your computer as new drawings; you can also drop them on the page.
- **In this repo**: the `.excalidraw` files of the active repo (repo switcher in the header). They open **read only**; **Save a copy** turns one into a drawing of yours. Nothing is ever written inside a repo.
- **Trash**: put a drawing back, or delete it for good.
- Search box (`/`) filters by name; light / dark follows the Dev Tools home page.

## Editor

- The full Excalidraw editor: shapes, arrows that stick to shapes, text, free draw, images, the shape library, export to PNG / SVG / clipboard, dark mode, Mermaid to Excalidraw (in the extra tools menu), and all of Excalidraw's shortcuts.
- **Save as** (top right) downloads the whole drawing as a **PNG** image (2x, sharp when zoomed), an **SVG** image or a **PDF** document (one page the size of the drawing), always on a light background. It also works on the repo's read-only files. The PDF library (jsPDF) loads from unpkg the first time you use it.
- **Saves by itself** shortly after every change; the top right shows *Saved* / *Saving…* / *Not saved yet*. `Ctrl + S` saves at once. Rename the drawing in the box next to it; **← Drawings** goes back.
- Opened in two tabs: if one tab saves after the other opened it, the other shows **Changed in another tab** with **Load theirs** or **Keep mine**, instead of overwriting.
- **Shape library**: what you add to the library (or install from libraries.excalidraw.com) is saved on the server and shared by all your drawings.
- The editor's light / dark choice is remembered in this browser.

## Typing language (English / العربية)

Switching the system keyboard layout while writing a text (alt + shift, super + space) can take the focus away from the page for a moment, which used to end the text you were writing.

- **Language button** at the top right shows the language you are typing in (**EN** / **ع**) and opens a menu: **System keyboard** (use the system layout; the menu shows which one it is on), **English** or **العربية** (type that language whatever the system layout is, so you never need the system shortcut while writing). A small dot on the button means the language is set here, not by the system.
- `alt + L` switches between English and Arabic, inside the page.
- The button and the menu never take the focus: the text you are writing stays open and keeps the cursor.
- While you write a text, a short focus loss of the whole window (the system layout switcher popping up) no longer ends it; the cursor comes back when the window does. Clicking elsewhere, `Esc` or `Ctrl + Enter` still finish the text as usual.
- English uses the US layout and Arabic the standard Arabic (101) layout, by physical key. The choice is remembered in this browser.

## From the Markdown Reader

Every Mermaid diagram in the reader has an **✎ Excalidraw** button: it creates a new drawing named after the doc and its section, and opens it with the diagram turned into real Excalidraw shapes you can move and edit. The doc itself is not changed.

## Files

| Path | What |
|---|---|
| `api.py` | Drawings, trash, library, the repo's `.excalidraw` files (read only) |
| `public/` | Gallery + editor (`index.html`, `app.js`, `app.css`) |
| `data/app.db` | SQLite: drawings (name, dates, folder, trash state), folders and your shape library. Tables come from `migrations/` |
| `data/drawings/<id>.excalidraw` + `.svg` | Each drawing (standard Excalidraw JSON) and its preview |
| `data/trash/` | Drawings in the trash |

Excalidraw 0.17.6 with React 18 loads from unpkg when the editor opens (it needs internet the first time; the browser caches it). The Mermaid conversion uses `@excalidraw/mermaid-to-excalidraw` from esm.sh.
