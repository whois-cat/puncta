# Puncta

A calm, **100% local-first** Chrome New Tab extension (Manifest V3) that combines a minimalist Markdown scratchpad, a native Chrome Bookmarks organizer, a Pomodoro focus timer, and a circular task-completion dot heatmap.

No accounts. No servers. No telemetry. Zero outbound network requests — enforced by Chrome's Content Security Policy (`connect-src 'none'`).

![Puncta workflow demo](docs/media/demo-workflow.gif)

---

## Screenshots

| Notes (Light) | Notes (Dark) |
| --- | --- |
| ![Notes in Light mode](docs/media/notes-light.png) | ![Notes in Dark mode](docs/media/notes-dark.png) |

| Bookmarks Board (Pinned Side-Rail, Pages & Folders) | Hide all (Pomodoro & Circular Dot Stats) |
| --- | --- |
| ![Bookmarks board](docs/media/bookmarks-light.png) | ![Hide all focus timer and dot heatmap](docs/media/hide-all-focus.png) |

<details>
<summary>Focus & Dot Heatmap demo (Day / Week / Month / Year)</summary>

![Puncta focus timer and dot heatmap demo](docs/media/demo-focus.gif)

</details>

---

## Built for ADHD & Low-Friction Focus

Puncta is intentionally structured around how scattered brains actually work in a browser:

- **Instant `Inbox` brain dump:** Open a new tab and drop stray thoughts, errands, or links in 2 seconds before they derail your current task.
- **Zero-guilt `Routine` (auto-daily reset):** Mark your repeating habits sheet as `Daily` — checked circles quietly uncheck every morning with no overdue red badges or manual copying.
- **Short `Today` + separate `Ideas`:** Keep today's 1–3 priorities calm while parking random sparks and code snippets one tab away.
- **Visual time & dopamine loop (`• Hide all` / `⌘.`):** Hide everything with one click to start a customizable Pomodoro timer (`chrome.alarms`, survives tab closes) and watch your completed circular dots fill a GitHub-style heatmap.

![Inbox brain dump to Pomodoro focus demo](docs/media/demo-adhd-focus.gif)

---

## Why Puncta?

Most New Tab extensions pull remote wallpapers, ping third-party favicon APIs, bundle analytics SDKs, or require cloud accounts. Puncta is built around strict local guarantees:

- **Provable zero-network isolation:** Manifest V3 CSP locks down `connect-src 'none'; script-src 'self'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'; img-src 'self'`.
- **Local-only favicons:** Reads site icons exclusively from Chrome's built-in `/_favicon/` cache — zero third-party favicon pings.
- **Tiny, auditable dependency tree:** Only `react` and `@tiptap` at runtime. Deterministic builds (`npm ci && npm run build`) produce byte-for-byte identical output.
- **Opt-in permissions:** Requires only `storage` and `alarms` (zero install warning). Bookmarks (`bookmarks`, `favicon`) and OS timer alerts (`notifications`) are requested only if you turn them on.
- **True Local-only mode:** Toggle Chrome Sync off anytime to keep 100% of your data in `chrome.storage.local`.

---

## Features

- **Markdown Notes:** Clean GFM scratchpad with circular task checkboxes, headings, dividers, quotes, collapsible `<details>` toggles, fenced code blocks with one-click copy, and slash commands (`/`).
- **Per-sheet Daily Reset:** Mark any sheet (e.g., *Routine*) as `Daily` to automatically uncheck completed tasks every morning while keeping your completion history.
- **Native Chrome Bookmarks Board:** Direct CRUD over your real Chrome bookmarks (with 5-second Undo), Pinned links with hover side-rail grouping, clean 2-column Pages, compact Folder cards with mini-favicon previews, and Chrome 134+ Account/Local sync-scope safety.
- **Focus & Dot Stats (`• Hide all` / `⌘.`):** Distraction-free view with a customizable Pomodoro timer backed by `chrome.alarms` (survives tab closes) and a GitHub-style circular task-completion heatmap (`Day` / `Week` / `Month` / `Year`).
- **Obsidian / Local Folder Export & Backups:** Write one clean `.md` file per sheet directly into your Obsidian Vault (or any local folder) in 1 click via the browser's File System Access API (non-destructive, zero extra permissions), or export `.md` / full `.json` backups anytime.
- **Customizable & Quiet:** System/Light/Dark themes, Ceramic gray or Pure white canvas, 4 font sizes, 6 accent presets + custom hex color, configurable start view (`Notes` / `Bookmarks` / `Last used`), and optional hover-to-switch tabs.

---

## Permissions & Privacy

| Permission | Scope | Purpose |
| --- | --- | --- |
| `storage` | Required | Stores notes, settings, dot stats, and Pomodoro state in `chrome.storage.local` (and optionally `chrome.storage.sync`). |
| `alarms` | Required | Runs the local Pomodoro timer in the background so sessions finish even if the New Tab is closed. |
| `bookmarks` | Optional (opt-in) | Reads and organizes your Chrome bookmarks when you enable the Bookmarks tab. |
| `favicon` | Optional (opt-in) | Reads Chrome's local `/_favicon/` cache for bookmark icons without external network requests. |
| `notifications` | Optional (opt-in) | Shows a local static OS notification when a Pomodoro focus or break session ends. |

Read the full [Privacy Policy](PRIVACY.md) and [Security Policy](SECURITY.md).

---

## Keyboard Shortcuts

- `⌘K` / `Ctrl+K` — Quick search across sheets, tasks, and bookmarks
- `⌘.` / `Ctrl+.` — Toggle **Hide all** (Pomodoro timer & dot stats)
- `Alt+B` — Switch between **Notes** and **Bookmarks**
- `/` — Insert block (divider, toggle, quote, code block) on an empty line in Notes
- `Esc` — Close modals or exit **Hide all**

*(Shortcuts use physical `KeyboardEvent.code` keys, so they work across non-Latin keyboard layouts.)*

---

## Install & Build from Source

Requires **Node.js >= 20**.

```bash
git clone https://github.com/whois-cat/puncta.git
cd puncta
npm ci
npm test
npm run build
```

1. Open `chrome://extensions` in Chrome (or any Chromium browser).
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select the generated `dist/` folder.

### Packaging a Chrome Web Store `.zip`

```bash
npm run zip
```

This runs `tsc --noEmit && vite build`, removes any stale archive, strips macOS metadata (`.DS_Store` and extra attributes), and outputs `puncta-v<version>.zip` ready for Chrome Web Store upload or checksum verification against GitHub Releases.

---

## Anti-Bloat Pledge

Puncta will stay a fast, offline-first personal scratchpad and bookmark workspace. No cloud accounts, no AI chat sidebars, no news/weather/crypto widgets, and no tracking.

## License

[MIT](LICENSE)
