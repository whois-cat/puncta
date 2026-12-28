<div align="center">
  <img src="public/icons/icon128.png" width="76" height="76" alt="Puncta icon" />
  <h1>Puncta</h1>
  <p><strong>Close your mental tabs.</strong><br/>
  A quiet new tab for loud brains. I have ADHD and built it for my own impulses first.</p>
  <p>Free and open source. No account, no ads, no tracking.</p>

  <p>
    <a href="https://github.com/whois-cat/puncta/actions/workflows/ci.yml"><img src="https://github.com/whois-cat/puncta/actions/workflows/ci.yml/badge.svg" alt="CI status" /></a>
    <img src="https://img.shields.io/badge/Manifest-V3-16161a?style=flat-square" alt="Manifest V3" />
    <img src="https://img.shields.io/badge/connect--src-'none'-F5C518?style=flat-square&labelColor=16161a" alt="Network requests blocked by CSP" />
    <img src="https://img.shields.io/badge/License-MIT-52525b?style=flat-square" alt="MIT License" />
  </p>

  <p>
    <a href="#why-it-exists">why</a> ·
    <a href="#what-you-get">what you get</a> ·
    <a href="#install">install</a> ·
    <a href="#where-your-data-lives">your data</a> ·
    <a href="#maybe-not-for-you">maybe not for you</a> ·
    <a href="#under-the-hood">under the hood</a>
  </p>
</div>

<br/>

<div align="center">
  <img src="docs/media/demo-workflow.gif" alt="checking off a task, opening bookmarks, then hiding everything" width="880" />
</div>

---

## Why it exists

You open a new tab to do one thing. Three seconds later you're reading about octopuses.

I have ADHD, and the new tab is where my impulses win. So I put something calm there: a spot to drop the thought, a timer, and nothing to scroll.

It won't fix your brain. It just makes the way back shorter.

## What you get

**Brain dump, zero steps.** Open a tab, type, close it. Saved. No "where do I put this", no save button.

**Routines that don't shame you.** Mark a sheet as `daily` and its checkboxes clear themselves overnight. Missed a day? Nothing turns red, nothing says "overdue". It's just a fresh list.

**A panic button for clutter.** `⌘.` and everything's gone except a timer and your dots. Close the tab, the timer keeps going.

**Dots, not streaks.** Every finished task is a yellow dot, and a year of them fits on one screen. Skip a week and you lose nothing. The old dots stay.

**Bookmarks you'll actually find again.** Search, pin, group and tidy what you already have in your browser. Optional, off until you allow it.

**Notes you can take with you.** Export to obsidian or any folder as plain `.md`. If you edited a file there yourself, puncta won't touch it and saves a copy next to it.

<div align="center">
  <img src="docs/media/demo-adhd-focus.gif" alt="a stray thought goes to the inbox, then a focus session starts" width="880" />
</div>

<div align="center">
  <img src="docs/media/demo-focus.gif" alt="focus timer and dots by day, week, month and year" width="880" />
</div>

### The impulse → where it goes

| The impulse | The sheet |
| --- | --- |
| "I'll do all 14 things today" | `today`. One to three tasks. That's it. |
| "Wait, did I take my meds?" | `routine`. Same list every day, clears itself. |
| "OMG I need to google that right now" | `inbox`. Write it down, go back, sort it later. |
| "New side project!!!" | `ideas`. It'll still be there tomorrow. |

These four are there from the start. Rename them, delete them, add your own. Seven sheets max, on purpose: an eighth one is just procrastination.

<table>
  <tr>
    <td align="center" width="50%"><img src="docs/media/notes-light.png" alt="notes, light theme" /><br/><sub>Notes</sub></td>
    <td align="center" width="50%"><img src="docs/media/notes-dark.png" alt="notes, dark theme" /><br/><sub>Same notes at 2am</sub></td>
  </tr>
  <tr>
    <td align="center" width="50%"><img src="docs/media/bookmarks-light.png" alt="bookmarks board" /><br/><sub>Bookmarks</sub></td>
    <td align="center" width="50%"><img src="docs/media/hide-all-focus.png" alt="focus timer and a year of dots" /><br/><sub>Hide all, with sample dots</sub></td>
  </tr>
</table>

## Install

**Chrome 116 or newer:** [get it from the chrome web store](https://chromewebstore.google.com/detail/puncta-%E2%80%94-minimal-markdown/jipghpbijhaibbemhcoefhnepfoffieg). It updates itself.

**Firefox 140 or newer:** on its way to Mozilla's add-on store. Until it gets there, you can [build it and load it for one session](CONTRIBUTING.md#firefox).

<details>
<summary>Install in chrome by hand</summary>

1. Grab the `.zip` from the [latest release](https://github.com/whois-cat/puncta/releases/latest) and unpack it somewhere you won't delete by accident.
2. Open `chrome://extensions` and turn on **developer mode**.
3. Click **load unpacked** and pick the folder.

**Updating:** save a backup in settings → data, put the new files into the same folder, then hit reload in `chrome://extensions`. Keep the folder where it is: chrome treats a moved one as a new extension, with empty notes.

</details>

<details>
<summary>Build it yourself</summary>

You'll need Node.js 22.12 or newer.

```bash
git clone https://github.com/whois-cat/puncta.git
cd puncta
npm ci
npm test
npm run build    # unpacked extension in dist/
npm run zip      # the release archive

npm run build:firefox    # the same for firefox, in dist-firefox/
```

</details>

## Shortcuts

| Keys | What happens |
| --- | --- |
| `⌘K` / `Ctrl+K` | Search sheets, tasks and bookmarks |
| `⌘.` / `Ctrl+.` | Hide all |
| `Alt+B` | Notes ↔ bookmarks |
| `Alt+1` … `Alt+7` | Jump to a sheet |
| `/` at the start of a line | Add a task, toggle, quote, code block or divider |

Forgot to switch your keyboard language? The combos still work.

## Where your data lives

On your device first. Puncta has no server and no sign-up, so I can't read your notes. It works offline too.

Don't take my word for it: the code is open, and you can build the extension yourself.

Want them on your other devices? That part is optional: your browser's own sync can carry them, through your google account in chrome or your mozilla account in firefox. Puncta asks on first launch and sends nothing until you answer. Changed your mind? Turn on **local-only mode** in settings → data.

| Permission | When | Why |
| --- | --- | --- |
| `storage` | Always | Saves notes, settings and stats |
| `alarms` | Always | Ends the timer on time, even with the tab closed |
| `bookmarks`, `favicon` | If you allow bookmarks | Shows and edits your bookmarks, with icons from chrome's own cache. Firefox has no `favicon`, so you get colored letters there |
| `notifications` | If you turn on alerts | Tells you the timer is done |

The long version: [privacy policy](PRIVACY.md).

## Maybe not for you

Better to know now than after an hour of setting it up:

- **Desktop chrome and firefox only.** No phone app. The two don't sync with each other, but a backup file moves your notes across.
- **Firefox gets a little less.** Letters instead of site icons, and no folder export. Single `.md` files still work.
- **No reminders or due dates.** The only thing that pings you is the timer, and only if you ask it to.
- **No teamwork.** It's your head, not a shared doc.
- **One sheet, two devices, both offline?** The later edit wins. There's no line-by-line merge.
- **Sync holds about 100 KB of text.** Go over and everything keeps saving, just on this device.

## Under the hood

Small codebase, strict TypeScript. At runtime it's just React and the TipTap editor.

```mermaid
flowchart LR
  UI["new tab UI"] --> Storage["storage manager"]
  UI --> BM["browser bookmarks"]
  UI --> Pomo["pomodoro + background script"]
  Storage --> Local["storage.local<br/>source of truth"]
  Storage -. "optional" .-> Sync["storage.sync"]
  UI -. "on click" .-> Vault["obsidian / any folder"]
```

If you like reading code:

- **Local-first.** Your device holds the main copy. Browser sync is an optional extra, and your notes export to plain `.md`.
- **The network is off, not just unused.** The CSP sets `connect-src 'none'`, so the browser itself blocks requests from puncta's code.
- **Sync that doesn't eat notes.** Read, merge, then write. Edits are compared per sheet, and a daily reset never counts as an edit. The two-device horror stories live in [`tests/hybridStorage.test.ts`](tests/hybridStorage.test.ts).
- **Markdown survives the round trip.** Tested on 3,000 random mixes of styles and punctuation. `C:\Users` stays `C:\Users`.
- **Builds you can check.** Same commit, same tools, same archive. Releases ship with a SHA-256.

## Contributing

Bugs, ideas and small PRs are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md).

One promise: puncta stays small. No accounts, no feeds, no widgets, no telemetry.

If it saved you from one rabbit hole, leave a ⭐. It helps other busy brains find it.

## License

[MIT](LICENSE)
