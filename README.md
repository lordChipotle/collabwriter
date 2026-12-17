# CollabWriter

A screenwriting app for writing together in real time. Open the same script in
two browsers and you see each other's cursors and typing as it happens, on
properly formatted, properly paginated screenplay pages.

It runs as one small Node process that you host yourself. Scripts are stored as
files on that machine — there is no database and no outside service.

## What it does

- **Write together, live.** Edits merge as you type (Yjs CRDT), with named,
  coloured cursors and a list of who is in the script. Two people can type in
  the same line without losing a character.
- **Screenplay formatting that takes care of itself.** Scene headings, action,
  character, parenthetical, dialogue, transition, shot and centered text, laid
  out to industry margins in Courier 12pt.
- **Keyboard-first.** `Enter` and `Tab` move to the element you most likely want
  next. Character names, locations, times of day and transitions autocomplete
  from what is already in the script.
- **Real pages.** The page breaks on screen are the page breaks in the PDF:
  about 54 lines a page, scene headings and character cues kept with what
  follows, long dialogue split with `(MORE)` / `(CONT'D)`.
- **Scene list.** Jump to any scene, see its page and length in eighths, and
  drag scenes to reorder them.
- **Import and export.** Final Draft (`.fdx`) and Fountain in and out, plus PDF
  export with a title page.
- **Version history.** Automatic snapshots while you work, named versions when
  you want them, preview and restore.
- **Keeps working offline.** If the connection drops you both keep writing; the
  changes merge when it comes back. Each browser also keeps its own copy.
- Light and dark themes, scene numbers, zoom, and a layout that fits a phone screen.

## Run it

You need [Node.js](https://nodejs.org) 20 or newer.

```bash
npm install
```

```bash
npm run build
```

```bash
APP_PASSWORD="pick-a-password" npm start
```

Then open <http://localhost:3000>. The first time, each person picks a display
name and colour.

### Writing with someone else

Both of you need to reach the same server, so put it somewhere you can both
get to (see *Hosting* below), then:

1. Open the script and press **Share** to copy its link.
2. Send your coworker the link and the password.
3. They open it, enter the password, pick a name, and they are in the script.

Everyone with the password can open every script on the server. It is one
shared writing room, not separate accounts.

### Settings

| Variable       | Default  | What it does                                                        |
| -------------- | -------- | ------------------------------------------------------------------- |
| `APP_PASSWORD` | *(none)* | Password everyone enters to get in. **Set this on any server that is reachable from the internet** — without it, anyone with the address can read and edit. |
| `PORT`         | `3000`   | Port to listen on.                                                  |
| `HOST`         | `0.0.0.0`| Address to listen on.                                               |
| `DATA_DIR`     | `./data` | Folder where scripts and versions are kept.                         |

## Hosting

Any host that can run a long-lived Node process (or a Docker container) with a
disk that survives restarts will do: a small VPS, Fly.io, Render, Railway, a
machine in the office. Two things matter:

- **A persistent disk** for `DATA_DIR`. If the host wipes the disk on each
  deploy, the scripts go with it.
- **HTTPS with WebSocket support.** Put it behind the host's HTTPS proxy (or
  Caddy / nginx). Live editing uses a WebSocket at `/ws/…`, so the proxy must
  pass upgrades through; most do by default.

Run a single instance. Live sessions are held in memory by that one process, so
two copies behind a load balancer would not see each other's edits.

### Docker

```bash
docker build -t collabwriter .
```

```bash
docker run -d --name collabwriter -p 3000:3000 -e APP_PASSWORD="pick-a-password" -v collabwriter-data:/data collabwriter
```

### Your data

Everything lives in `DATA_DIR`:

```
data/
  index.json          list of scripts
  scripts/<id>.bin    each script (Yjs document)
  versions/<id>/      saved versions of that script
  trash/              deleted scripts, kept here in case you want them back
```

To back up, copy that folder. To move servers, copy it across. Exporting a
script to `.fdx` or Fountain from the **⋯** menu gives you a copy that any
other screenwriting app can open.

## Keys

| Key                         | Does                                                   |
| --------------------------- | ------------------------------------------------------ |
| `Enter`                     | Next element (scene → action, character → dialogue, …) |
| `Tab` / `Shift+Tab`         | Change the current line's element                      |
| `Alt+1` … `Alt+8`           | Scene, action, character, parenthetical, dialogue, transition, shot, centered |
| `Shift+Enter`               | Line break inside an element                           |
| `Ctrl/⌘+B`, `I`, `U`        | Bold, italic, underline                                |
| `Ctrl/⌘+Z`, `Ctrl/⌘+Shift+Z`| Undo / redo — your own edits only                      |
| `Ctrl/⌘+P`                  | Export PDF                                             |

Typing `int.` or `ext.` at the start of a line makes it a scene heading, `(` on
an empty dialogue line makes a parenthetical, and a line ending in `TO:` becomes
a transition. The full list is under **⋯ → Keyboard shortcuts**.

## Development

```bash
npm run dev
```

This starts the server on port 3001 and the Vite dev server on
<http://localhost:5173> with hot reload.

```bash
npm test
```

```
server/        Node server: static files, JSON API, WebSocket sync, file store
src/editor/    ProseMirror schema, key handling, autocomplete, pagination
src/collab/    Yjs session (WebSocket + offline copy in IndexedDB)
src/formats/   Fountain, Final Draft and PDF
src/pages/     Script list and the editor screen
tests/         Unit tests for line wrapping, pagination and file formats
```

## Limits worth knowing

- No per-person accounts or per-script permissions — one password for everyone.
- No comments, revision colours or production features (locked pages, breakdowns).
- One server process; not built to scale past a small team.
