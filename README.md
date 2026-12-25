<div align="center">
  <img src="public/icons/icon128.png" width="76" height="76" alt="Puncta icon" />
  <h1>Puncta</h1>
  <p><strong>Close the 47 mental tabs.</strong><br/>
  A calm new tab for Chrome. Notes, routines, a focus timer and your bookmarks, all in one quiet place.</p>

  <p>
    <a href="https://github.com/whois-cat/puncta/actions/workflows/ci.yml"><img src="https://github.com/whois-cat/puncta/actions/workflows/ci.yml/badge.svg" alt="CI status" /></a>
    <img src="https://img.shields.io/badge/Manifest-V3-16161a?style=flat-square" alt="Manifest V3" />
    <img src="https://img.shields.io/badge/connect--src-'none'-F5C518?style=flat-square&labelColor=16161a" alt="Network requests blocked by CSP" />
    <img src="https://img.shields.io/badge/License-MIT-52525b?style=flat-square" alt="MIT License" />
  </p>

  <p>
    <a href="#what-you-get">What you get</a> ·
    <a href="#install">Install</a> ·
    <a href="#where-your-data-lives">Your data</a> ·
    <a href="#under-the-hood">Under the hood</a> ·
    <a href="#contributing">Contributing</a>
  </p>
</div>

<br/>

<div align="center">
  <img src="docs/media/demo-workflow.gif" alt="Puncta workflow demo" width="880" />
</div>

---

You open a new tab about a hundred times a day. Most new tab extensions fill it with wallpapers, weather and a signup form.

Puncta gives you a blank page that remembers things. Dump the thought, start a timer, grab a bookmark, get back to work. No account. No ads. No tracking.

## What you get

**A place for stray thoughts.** Open a tab, type, close it. It's saved. Write in Markdown or just write.

**Routines without the guilt.** Mark a sheet as `Daily` and its checkboxes clear themselves every morning, at 04:00 unless you pick another hour. No red badges, no "overdue". Your finished dots stay on the heatmap.

**One button to hide everything.** `⌘.` leaves you with a Pomodoro timer and a year of dots. The timer keeps running even if you close the tab.

**Bookmarks you can actually find.** Search, pin, group and tidy the bookmarks you already have in Chrome. This part is optional and stays off until you allow it.

**Your notes are just files.** Export to an Obsidian vault or any folder as plain `.md`. If a file with that name is already there and Puncta didn't write it, Puncta leaves it alone and saves a copy next to it.

<div align="center">
  <img src="docs/media/demo-adhd-focus.gif" alt="From a quick note to a focus session" width="880" />
</div>

<div align="center">
  <img src="docs/media/demo-focus.gif" alt="Focus timer and the dot heatmap by day, week, month and year" width="880" />
</div>

### A setup that works well for busy brains

| Sheet | What goes in |
| --- | --- |
| `Today` | One to three real tasks. That's it. |
| `Routine` | Things you do every day. Resets each morning. |
| `Inbox` | Everything that pops up mid-task. Sort it later. |
| `Ideas` | Side projects, so they stop hijacking your afternoon. |

These four are there from the start. Rename them, delete them, add your own. Seven tabs is the limit, on purpose.

<table>
  <tr>
    <td align="center" width="50%"><img src="docs/media/notes-light.png" alt="Notes, light theme" /><br/><sub>Notes</sub></td>
    <td align="center" width="50%"><img src="docs/media/notes-dark.png" alt="Notes, dark theme" /><br/><sub>Same notes, after sunset</sub></td>
  </tr>
  <tr>
    <td align="center" width="50%"><img src="docs/media/bookmarks-light.png" alt="Bookmarks board" /><br/><sub>Bookmarks</sub></td>
    <td align="center" width="50%"><img src="docs/media/hide-all-focus.png" alt="Focus timer and dot heatmap" /><br/><sub>Hide all</sub></td>
  </tr>
</table>

## Install

1. Download the `.zip` from the [latest release](https://github.com/whois-cat/puncta/releases/latest) and unpack it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and pick the folder.

Needs Chrome 116 or newer.

<details>
<summary>Build it yourself</summary>

You'll need Node.js 22.12 or newer.

```bash
git clone https://github.com/whois-cat/puncta.git
cd puncta
npm ci
npm test
npm run build    # unpacked extension in dist/
npm run zip      # the archive that goes to the store
```

</details>

## Shortcuts

| Keys | What happens |
| --- | --- |
| `⌘K` / `Ctrl+K` | Search sheets, tasks and bookmarks |
| `⌘.` / `Ctrl+.` | Hide all |
| `Alt+B` | Notes ↔ Bookmarks |
| `Alt+1` … `Alt+7` | Jump to a sheet |
| `/` | Insert a task, toggle, quote, code block or divider |

They work on any keyboard layout.

## Where your data lives

In your browser. Puncta has no server, so there is nothing for us to collect or leak.

Chrome Sync can carry your notes between your own devices, the same way it carries bookmarks. That copy goes through your Google account, not through us. Puncta tells you this on first launch and sends nothing until you answer. Changed your mind? Flip **Local-only mode** in Settings → Data.

| Permission | When | Why |
| --- | --- | --- |
| `storage` | Always | Saves notes, settings and stats |
| `alarms` | Always | Ends the timer on time, even with the tab closed |
| `bookmarks`, `favicon` | If you open Bookmarks | Shows and edits your bookmarks, with icons from Chrome's own cache |
| `notifications` | If you turn on alerts | Tells you the timer is done |

More in the [Privacy Policy](PRIVACY.md).

## Under the hood

Small codebase, strict TypeScript. At runtime it's just React and the TipTap editor.

```mermaid
flowchart LR
  UI["New tab UI"] --> Storage["Storage manager"]
  UI --> BM["Chrome bookmarks"]
  UI --> Pomo["Pomodoro + service worker"]
  Storage --> Local["storage.local<br/>source of truth"]
  Storage -. "optional" .-> Sync["storage.sync"]
  UI -. "on click" .-> Vault["Obsidian / any folder"]
```

A few things worth a look if you like reading code:

- **The network is off, not just unused.** The CSP sets `connect-src 'none'`, so the browser itself blocks requests from the extension's pages.
- **Sync that doesn't eat notes.** Read, merge, then write. Edits are compared per sheet, deletions leave tombstones, and a daily reset never counts as an edit. The two-device cases live in [`tests/hybridStorage.test.ts`](tests/hybridStorage.test.ts).
- **100 KB is enough, until it isn't.** Notes are split into chunks to fit Chrome Sync limits. Go over, and everything keeps saving locally.
- **Markdown survives the round trip.** The codec is tested against thousands of random mixes of styles and punctuation. `C:\Users` stays `C:\Users`.
- **Builds you can check.** `npm run zip` gives the same archive for the same commit and toolchain. Releases ship with a SHA-256.

If two devices edit the same sheet while offline, the later edit wins. There's no line-by-line merge yet.

## Contributing

Bug reports, ideas and small PRs are all welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md).

One promise shapes every decision here: Puncta stays small. No accounts, no feeds, no widgets, no telemetry.

If it makes your day a bit quieter, a ⭐ helps other people find it.

## License

[MIT](LICENSE)
