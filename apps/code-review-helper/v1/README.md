# Code Review Helper

Review a branch of the active Dev Tools repo: all changes at once or commit by commit, marking files finished as you go. Part of [Dev Tools](../../../README.md), at http://127.0.0.1:5190/code-review-helper/.

It only runs **read-only git commands** on the repo (`GIT_OPTIONAL_LOCKS=0`, so not even the index is refreshed): it never stages, commits, checks out or fetches. The only programs it starts are the IDE and browser you pick in settings, when you ask it to open something. Its own state lives in `DevTools/apps/code-review-helper/data/`: a SQLite database `app.db` (tables `settings`, `reviews`, `file_marks`, `block_marks`, `notes`) and the `snapshots/` folder with the reviewed file versions.

## Step 1 (done)

- Compare **base** with **compare** (default: master vs the checked-out branch). Any local branch, `origin/*` branch (as of your last fetch, shown in the summary), tag or commit sha. Swap button.
- **PR-style** (what the branch added since it split, default) or **direct** (tip to tip).
- **All changes**: files of the whole range, as a folder tree. **Hide committed** (on by default, only for the checked-out branch) shows only your uncommitted work (diff from the last commit); unchecked, the whole branch, and "include uncommitted" adds working-tree changes to it.
- **Commits**: oldest first (setting), each with a progress ring; an **Uncommitted changes** entry on top (files labelled staged / unstaged / new). Previous / next commit, mark the whole commit finished.
- **Finished** marks per file, separate for All changes and for each commit. Bulk: the circle on a **folder** finishes every file in it, the ring on a **commit row** finishes the whole commit without opening it, **Finish all** (summary bar) finishes every file shown (asks first above 10). A mark remembers the exact version you reviewed (a snapshot is kept); if the file changes later, refresh shows it as **changed since review**, and **since my review** shows only what changed since you marked it.
- Side by side / unified (setting + per-file switch; added and deleted files default to one column), full-file view, open hidden unchanged lines, syntax colours, context lines, ignore whitespace, large and binary files.
- **Long lines** scroll sideways by default; the setting switches to wrapping, and each file has its own wrap button (`w`). Unified: the whole diff scrolls, line numbers stay pinned on the left. Side by side: both halves always stay on screen (50 / 50); each has a scrollbar pinned at the bottom of the file, and shift + wheel or a touchpad over a half scrolls it. The two halves **scroll together** by default so the same columns stay lined up (setting "Scroll both sides together" to unlink them).
- **Folding**: a ▾ next to the first line of everything that can be folded (classes, methods, functions, closures, `if` / loop blocks, multi-line arrays and calls, doc comments); click it, or the "⋯ N lines folded" pill, to fold / unfold. The file header button (or `z`) folds all methods, functions and doc comments at once, and unfolds everything.
- **Reviewed blocks**: next to each fold arrow there is a review tick: mark any foldable block (class, method, function, closure, `if` / loop, array, doc comment) reviewed. Its lines get a green edge and it folds away (setting "Fold reviewed blocks"). The mark remembers the block's content: if it changes later, the tick turns amber with "changed since reviewed". Marks are per view (All changes / each commit) and follow the block when lines move.
- **One file in full screen**: the file header button (or `shift + F`) shows only that file, nothing else; `j` / `k` move to the next / previous file, `Esc` leaves. The file stays open when you finish it, and a bar offers **Next: <file>** (the next file still to review, in reading order); the header has **Next to review** too (`shift + N`). A **sections panel** slides in when the mouse reaches the right edge and lists the file's classes (sections) and their methods (sub-sections) with *new* / *changed* tags, a review tick on each, "n/m reviewed", a "changed / new only" filter and the section you are reading highlighted; click a name to jump there. Removed methods are listed at the bottom.
- **Mini map** (one file in full screen, on by default: setting "Mini map", `m` shows / hides it): a small picture of the whole file at the right, with added / removed lines in green / red, hunks, notes (amber), flagged lines, reviewed blocks (green edge) and a box for what is on screen. Click or drag it to move through the file.
- **Themes**: 22 themes + Auto (system), picked from previews in settings: GitHub Light / Dark / Dimmed, One Dark / Light, Dracula, Monokai, Nord, Tokyo Night / Light, Night Owl, Palenight, Catppuccin Mocha / Latte, Gruvbox Dark / Light, Solarized Dark / Light, Panda, Sepia, High Contrast Dark / Light. Each sets the page, diff and code colours.
- Progress bar + "next unreviewed", filter, hide finished, reviews list (open / rename / archive), settings saved on the server.
- Refresh in place: ↻ button, `F5` or `Ctrl R` (nothing updates by itself). Every file header has its own ↻ too, so you can refresh in focus mode or one-file full screen without leaving it; it tells you whether that file changed.

## Step 2 (done)

- **Line notes**: click a line number in a diff (shift-click another to make it a range), pick **question / issue / suggestion / nit**, write, `Ctrl+Enter` to save, `Esc` to cancel. `code` in backticks is shown as code. Notes on deleted lines are kept on the old side.
- Each note remembers its lines and a few lines around them, so it **follows its code** when lines move (and picks the right copy when the same line appears twice). When that code is changed or gone, the note shows as **outdated** with its original snippet, only in the view it was written in. Notes on lines hidden as unchanged context are listed at the top of the file with **Show**.
- Resolve / reopen, edit, delete. Open-note counts on file headers, in the file tree and on the **Notes** tab.
- **Notes** tab: the notes list (open / resolved / all, filter by type, click to jump to the note) and the **review summary**: progress for All changes, commits and uncommitted work, files changed since you reviewed them, open notes by type, every note with its code snippet.
- **Export**: copy as Markdown, save as `.md`, **copy prompt for Claude** (points a Claude session at the notes in the `notes` table of `DevTools/apps/code-review-helper/data/app.db`), Post to Azure DevOps (shown as **Soon**).

## Step 3 (done)

- **Laravel layers** (sidebar switch Layers / Folders, default Layers): migrations, models, enums, DTOs, queries, services, jobs & events, auth & middleware, requests, controllers, API resources, routes, config, translations, views, frontend, tests, seeders, docs, other. Each layer shows its file count, +/− and a circle to finish the whole layer. Files (sidebar and diffs) follow the **review order**, editable in settings (↑ ↓).
- **Changed classes & methods** under each PHP / JS / TS file header: *Changed*, *New*, *Removed* (doc comments and attributes count with their method; blank lines don't count). Click one to jump to it, **uses** to see where it is used.
- **Ctrl + click (⌘ on Mac) a name** to go to its definition: hold ctrl and hover to see the name underlined. Methods, functions, classes, interfaces, traits, enums, enum cases and constants are found with `git grep` (Laravel / package classes in `vendor/` too). The best match is picked from the code around the click (`$this->` / `self::` → this file, `Foo::` → `Foo.php`, the file's `use` imports, files in the review); when it is not clear, a short list lets you choose. A file in the review scrolls there; any other file opens in a peek window (with Open in IDE). **← Back** / `alt + ←` returns to where you were.
- **Where is it used?**: `git grep` of that name (whole word) in the compared version or the working tree; results in files of the review are clickable.
- **Word-level highlight**: in a changed line, the words that changed are marked.
- **Moved code**: code moved elsewhere (same file or another, git's own move detection) is tinted purple / blue instead of red / green, with a "moved to / moved from" label that jumps to the other place. Renamed files show how similar they are.
- **History** on each change block: who last changed those lines before this change (blame), and the file's recent commits; a commit inside the review opens it.
- **Jira** keys found in the branch name and commit messages link to the ticket (base URL in settings); the task's docs folder (`doc/dev-tasks/<date>_<name>/`, matched to the branch name) is listed as **Task docs**, opened in the Markdown Reader.
- Base / compare also accept git notation like `abc1234~1` or `master^`.

## Step 4 (done)

**Checks** (each one can be switched off in settings), on All changes: a **Checks** tab (by category, click to jump to the line or commit), a warning count in the summary bar, a ⚠ count on file headers and in the file tree, and a coloured edge + ⚠ on each flagged line.

- **Debug code**: `dd(`, `dump(`, `var_dump`, `print_r`, `ray(`, `die(`, `->dump()`, `console.log`, `debugger`, `Log::debug` in added lines.
- **TODOs**: new `TODO` / `FIXME` / `XXX` / `HACK`.
- **Migrations**: "written, not run" reminder per migration; destructive steps in `up()` (drop / rename / change / truncate, `DROP` / `DELETE FROM` SQL); raw `DB::statement` to check. `down()` is not flagged (dropping is what a rollback does).
- **Your rules** (CLAUDE.md): `array` parameters / properties for structured data, branch name `<improve|feature|fix-bug>/<date>_<description>`, commit messages `<improve|feature|fix-bug> || <area> || <description>`, `Co-Authored-By` / "Generated with Claude" lines.
- **Translations**: `__()`, `trans()`, `@lang()`, `trans_choice()`, `Lang::get()` keys of the change that are missing in a locale of `lang/` or `resources/lang/` (keys built at runtime are skipped).
- **Sensitive files**: routes, config, bootstrap, `.env`, composer / package.json, middleware, policies, providers, kernel, permissions, guards.
- **Noise**: lock, minified, map and generated files (e.g. `storage/api-docs/`) start collapsed.
- **Size**: files over 400 changed lines, reviews over 1500. **Tests**: code changed but no test changed.

**Productivity**

- **Keyboard** (any layout; `?` lists them): `j`/`k` file, `n`/`p` change block, `x` finish, `c` note, `o` open in IDE, `u` layout, `/` filter, `s` search, `1`–`4` tabs, `f` focus mode, `F5` refresh, `Esc`.
- **Open in IDE** (file header button, `o`, or alt-click a line number) and **open links in your browser** (Jira, task docs): pick the IDE and the browser once in settings (installed ones are detected; a custom command works too). Until picked, the helper asks you to pick. These two are the only programs it ever starts.
- **Search the changes** (`s` or 🔍): text in added, removed or both kinds of lines, across the files of the view; click a result to jump there.
- **Focus mode** (`f` or ⛶): full screen, toolbar and files hidden; the top edge shows the toolbar, the left edge the files; `Esc` leaves.

## API

| Endpoint | What |
|---|---|
| `GET api/refs` | branches, remotes, tags, current branch, default base, last fetch |
| `GET api/compare?base&head&mode&uncommitted` | commits + All changes files with review state |
| `GET api/commit?sha&head` | one commit's files (`sha=UNCOMMITTED` for the working tree) |
| `GET api/diff?from&to&path[&old][&untracked][&context][&ws]` | unified diff of one file (`to` = sha or `WORKTREE`) |
| `GET api/blob?ref&path` | a whole file version |
| `GET api/since?head&track&commit&path&to` | diff from your reviewed version to now |
| `POST api/mark`, `POST api/mark-many` | finished marks (one file / several files or a whole commit) |
| `GET api/reviews`, `POST api/review` | reviews list, rename / archive |
| `GET api/notes?head[&from&to]` | notes of a review; with from/to each one located in that version (`at`, `outdated`) |
| `POST api/note`, `api/note-update`, `api/note-delete` | add (anchored to the code), edit / resolve, delete a note |
| `GET api/outline?ref&path` | classes / functions / methods of a PHP or JS file version, with line ranges |
| `GET api/usages?ref&name` | `git grep -w` of a name |
| `GET api/definition?ref&name` | where a name is declared (functions, methods, classes, consts, enum cases; vendor classes as a fallback) |
| `GET api/blame?ref&path&start&end` | blame of a line range + the file's recent commits |
| `GET api/moves?from&to` | moved code blocks per file, paired with where they went |
| `GET api/folds?ref&path` | regions of a file version that can be folded (start, end, kind) |
| `GET api/region-marks?head&track&commit&ref`, `POST api/region-mark` | blocks marked reviewed (located in that version: reviewed / changed / gone); mark / unmark one |
| `GET api/checks?from&to&head&logFrom&logTo` | automatic checks on the changed lines + commit / branch rules |
| `GET api/search?from&to&q&side` | search the changed lines |
| `GET api/tools`, `POST api/open-file`, `POST api/open-url` | installed editors / browsers; open a file or a link with the ones picked in settings |
| `GET/POST api/settings` | settings |
