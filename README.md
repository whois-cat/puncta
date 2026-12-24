<div align="center">
  <img src="public/icons/icon128.png" width="76" height="76" alt="Puncta icon" />
  <h1>Puncta</h1>
  <p><strong>Close the 47 mental tabs.</strong><br/>
  A calm, 100% offline Chrome New Tab for brain dumps, zero-guilt daily routines, Pomodoro sprints, tidy bookmarks, and 1-click Obsidian export.</p>

  <p>
    <img src="https://img.shields.io/badge/Manifest-V3-16161a?style=flat-square" alt="Manifest V3" />
    <img src="https://img.shields.io/badge/Network-connect--src%20'none'-F5C518?style=flat-square&labelColor=16161a" alt="Zero network CSP" />
    <img src="https://img.shields.io/badge/Obsidian-1--Click%20.md%20Export-7c3aed?style=flat-square" alt="Obsidian Export" />
    <img src="https://img.shields.io/badge/TypeScript-Strict-3178c6?style=flat-square" alt="TypeScript Strict" />
    <img src="https://img.shields.io/badge/Tests-52%2F52%20Passing-16a34a?style=flat-square" alt="52 Tests Passing" />
    <img src="https://img.shields.io/badge/License-MIT-52525b?style=flat-square" alt="MIT License" />
  </p>

  <p>
    <a href="#why-this-exists">Why this exists</a> ·
    <a href="#built-for-scattered-brains-adhd-friendly">ADHD Flow</a> ·
    <a href="#obsidian--local-folder-export">Obsidian</a> ·
    <a href="#architecture--engineering-notes">Architecture</a> ·
    <a href="#install--build-from-source">Build from Source</a>
  </p>
</div>

<br/>

<div align="center">
  <img src="docs/media/demo-workflow.gif" alt="Puncta workflow demo" width="880" />
</div>

---

## Why this exists

Opening a new tab shouldn't feel like walking into Times Square.

Most New Tab extensions want your email, ping third-party favicon servers, ship 40 MB of stock wallpapers, and shove weather widgets, crypto tickers, and AI chat sidebars in your face before you even remember why you opened the tab.

**Puncta does the opposite.** You open a tab, dump whatever is burning mental RAM into Markdown, launch a 25-minute sprint, or grab a bookmark from a board that doesn't look like a 2009 crime scene. Zero accounts. Zero servers. Zero tracking — enforced at the browser level with `connect-src 'none'`.

---

## Built for scattered brains (ADHD-friendly)

Designed around how real, distracted brains actually use a browser:

- **Zero-friction `Inbox`:** A stray thought hits mid-task? Open a tab, dump it in 2 seconds, get right back to work. Your brain is for thinking, not hoarding reminders.
- **Zero-guilt `Routine` (`Daily` auto-reset):** Mark any sheet as `Daily`. Every morning, checked circles quietly reset to open — no red "OVERDUE" badges, no manual recreating, no guilt spiral. Your completed dots stay banked in your heatmap.
- **Short `Today` + separate `Ideas`:** Keep today's list to 1–3 real things. Park random side-project sparks and code snippets one tab away so they stop hijacking your focus.
- **One-click focus mode (`• Hide all` / `⌘.`):** Wipe the screen clean into a customizable **Pomodoro timer** (backed by `chrome.alarms`, so it survives closing the tab) + a circular GitHub-style dot heatmap that actually gives you visual dopamine for finishing small steps.

<div align="center">
  <img src="docs/media/demo-adhd-focus.gif" alt="Inbox brain dump to Pomodoro focus demo" width="880" />
</div>

---

## Obsidian & Local Folder Export

Love browser scratchpads, but keep your real knowledge base in **Obsidian** (or plain local `.md` files)? Same.

- **1-click Vault Export:** Go to **Settings → Data → Obsidian / Local Folder** and pick any folder inside your Obsidian Vault (e.g., `MyVault/Puncta/`).
- **Clean, standard Markdown:** Puncta writes one `.md` file per sheet (`Today.md`, `Routine.md`, `Inbox.md`, `Ideas.md`) with standard `- [ ]` / `- [x]` checkboxes, quotes, fenced code blocks, and `<details>` toggles.
- **Strictly non-destructive:** Uses Chrome's native **File System Access API** — zero extra permissions in `manifest.json`, zero cloud middlemen, and **never deletes** existing files in your vault.
- **Portable anytime:** Also supports 1-click `.md` download, clipboard copy, and full `.json` backup/restore.

---

## Screenshots

<table>
  <tr>
    <td align="center" width="50%">
      <strong>Notes — Light (Ceramic + Moment Yellow)</strong><br/><br/>
      <img src="docs/media/notes-light.png" alt="Notes in Light mode" />
    </td>
    <td align="center" width="50%">
      <strong>Notes — Dark</strong><br/><br/>
      <img src="docs/media/notes-dark.png" alt="Notes in Dark mode" />
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <strong>Bookmarks — Hover Side-Rail, Pages & Compact Folders</strong><br/><br/>
      <img src="docs/media/bookmarks-light.png" alt="Bookmarks board" />
    </td>
    <td align="center" width="50%">
      <strong>Hide all — Pomodoro Timer & Circular Dot Heatmap</strong><br/><br/>
      <img src="docs/media/hide-all-focus.png" alt="Hide all focus timer and dot heatmap" />
    </td>
  </tr>
</table>

<details>
<summary><strong>Preview: Day / Week / Month / Year dot heatmap switching</strong></summary>
<br/>
<div align="center">
  <img src="docs/media/demo-focus.gif" alt="Focus timer and dot heatmap scales demo" width="820" />
</div>
</details>

---

## Architecture & Engineering Notes

Puncta is built with **strict TypeScript**, **only 2 runtime dependency families** (`react` + `@tiptap`), **52 unit tests**, and **byte-for-byte deterministic builds**.

```mermaid
flowchart LR
  UI["New Tab UI<br/>(React 18 + Lazy TipTap)"] --> Storage["HybridStorageManager<br/>(Unicode Chunking + Per-Note Merge)"]
  UI --> BM["Native Chrome Bookmarks<br/>(Direct CRUD + 5s Undo + Scope Safety)"]
  UI --> Pomo["Pomodoro Engine<br/>(chrome.alarms Background Worker)"]
  Storage --> Local["chrome.storage.local<br/>(Always Primary)"]
  Storage -. "Optional (Off in Local-Only)" .-> Sync["chrome.storage.sync<br/>(8 KB/item · 100 KB cap)"]
  UI -. "1-Click Export" .-> Vault["Obsidian / Local Folder<br/>(File System Access API)"]
```

### Security & Reliability Highlights

- **Provable zero-network isolation:** Manifest V3 CSP locks down `connect-src 'none'; script-src 'self'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'; img-src 'self'`.
- **Local-only favicons:** Reads site icons strictly from Chrome's built-in `/_favicon/` cache — zero outbound favicon requests.
- **Resilient sync engine (`src/storage/hybridStorage.ts`):** Unicode-safe code-point chunking (`syncChunker.ts`), write-before-cleanup ordering, corrupt-chunk protection, per-note timestamp merge across tabs, and automatic fallback to `chrome.storage.local` if Chrome Sync hits its 100 KB / 8 KB-per-item limits.
- **Hardened Markdown & URLs:** Strict AST parsing (`markdownCodec.ts`) with depth-capped `<details>` nesting, prototype-pollution guards (`FORBIDDEN_KEYS`), and URL sanitization (`http:`, `https:`, `mailto:` only).
- **Chrome 134+ Bookmark Scope Safety:** Respects Account vs. Local bookmark roots when decluttering or moving folders so nothing crosses sync boundaries silently.
- **Code-split New Tab startup:** Heavy modules (`PunctaEditor`, `ZenOverlay`, `SettingsModal`, `CommandSearch`) are lazy-loaded via `React.lazy` so opening a new tab stays snappy.
- **Reproducible CI Releases:** GitHub Actions runs `npm ci && npm test && npm run build` on every push and attaches reproducible `.zip` + `SHA-256` checksums on tagged releases.

---

## Permissions & Privacy

| Permission | Scope | Why it's here |
| --- | --- | --- |
| `storage` | Required | Stores your notes, settings, dot stats, and timer state locally (and optionally via Chrome Sync). |
| `alarms` | Required | Keeps the Pomodoro timer ticking in the background even if you close the New Tab. Zero install warning. |
| `bookmarks` | Optional (opt-in) | Reads and organizes your Chrome bookmarks only if you turn on the Bookmarks tab. |
| `favicon` | Optional (opt-in) | Pulls site icons from Chrome's local `/_favicon/` cache without touching the network. |
| `notifications` | Optional (opt-in) | Fires a static local OS notification when a Pomodoro session ends (only if enabled in Settings). |

Read the full [Privacy Policy](PRIVACY.md) and [Security Policy](SECURITY.md).

---

## Keyboard Shortcuts

*(Bound to physical `KeyboardEvent.code` keys — works seamlessly on non-Latin keyboard layouts.)*

| Shortcut | Action |
| --- | --- |
| `⌘K` / `Ctrl+K` | Quick search across sheets, tasks, and bookmarks |
| `⌘.` / `Ctrl+.` | Toggle **Hide all** (Pomodoro timer & dot stats) |
| `Alt+B` | Switch between **Notes** and **Bookmarks** |
| `Alt+1` – `Alt+7` | Jump directly to a note sheet |
| `/` | Insert block (divider, toggle, quote, code block) on an empty line |
| `Esc` | Close modals or exit **Hide all** |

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
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and select `dist/`.

### Build a Chrome Web Store `.zip`

```bash
npm run zip
```

Builds `dist/`, strips macOS metadata (`.DS_Store` and extra file attributes), and outputs a reproducible `puncta-v<version>.zip` ready for Chrome Web Store upload or `sha256sum` verification against GitHub Releases.

---

## Anti-Bloat Pledge

Puncta will stay a fast, offline personal scratchpad and bookmark workspace. No cloud accounts, no AI sidebars, no news/weather/crypto widgets, and no telemetry. Ever.

## License

[MIT](LICENSE)
