# Services

Start, stop and watch the projects of the workspace (an app, its database, a queue worker, ...) from one page, instead of a terminal tab per project. One app of [Dev Tools](../../../README.md).

Open http://127.0.0.1:5190/services/ (or the Services tile on the home page).

## What a service is

A shell command run in a folder, with an optional port to tell whether it is up. There are two kinds:

| Kind | Start command | Stop | Status from |
|---|---|---|---|
| **Detached** | starts something in the background and exits (`docker compose up -d`) | runs the stop command (`docker compose stop`) | the port |
| **Process** | keeps running (`npm run dev`, `php artisan queue:work`) | Dev Tools kills its process group (then runs the stop command, if any) | the process (and the port, if set) |

The list starts empty: add your services with **Add service**. They are saved in `apps/services/data/app.db` (SQLite, git-ignored).

## The page

- **A card per service**: status (*Running*, *Starting…*, *Working…*, *Stopped*, *Failed*, or *No status check* without a port), its folder, its port (and whether it is open), its kind and, for a process, its pid.
- **Start / Stop**, **Restart** (stop, wait, start), **Open** (the service's URL in a new tab) and **Actions**: the service's extra one-off commands (`config:clear`, `docker compose ps`, ...). The ↑ ↓ buttons change the order.
- **Output** tab: everything the commands run from Dev Tools printed (start, stop, actions), with a line before and after each command (time, exit code). It updates every second; **Follow** keeps it at the end, the bin clears it.
- **Service logs** tab: runs the service's logs command (`docker compose logs --tail 300`) and shows the result; ↻ runs it again.
- **Add service** / the pencil on a card: name, kind, folder (absolute, or relative to the workspace), start / stop / logs commands, port, URL and actions. **Delete** removes only the entry and its output, never the project.
- The list refreshes every 2 seconds. Light / dark follows the Dev Tools home page.

## Good to know

- Commands run with `bash -lc` in the service folder, in their own process group, so Stop also ends their children.
- A process service keeps running when Dev Tools restarts: its pid is saved in the database, so the page still shows it and Stop still works.
- The logs command must exit (use `--tail`, not `-f`); it is stopped after 20 s.
- Only Dev Tools pages can run commands: the API takes a JSON body only and refuses requests from another origin.

## API

| Route | What |
|---|---|
| `GET list` | services with their status (`running`, `starting`, `busy`, `stopped`, `failed`, `unknown`) |
| `GET log?id&offset` | new output since `offset` (bytes), for polling |
| `GET logs?id` | result of the service's logs command |
| `POST start` / `stop` / `restart` `{id}` | run the service |
| `POST action {id, index}` | run one of its actions |
| `POST clear-log {id}` | empty its output |
| `POST save {service}` | add (no `id`) or update a service |
| `POST delete {id}` / `POST move {id, dir}` | remove a stopped service / move it up or down |

## Files

| Path | What |
|---|---|
| `api.py` | Services, processes, status, output |
| `public/` | The page (`index.html`, `app.js`, `app.css`) |
| `migrations/` | The database schema (`services`, `actions`, `processes`) and the import of the old JSON files |
| `data/app.db` | Your services and the pids of the running process services (git-ignored) |
| `data/logs/<id>.log` | Output of each service |
