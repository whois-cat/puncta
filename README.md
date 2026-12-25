<div align="center">
  <img src="public/icons/icon128.png" width="76" height="76" alt="Puncta icon" />
  <h1>puncta</h1>
  <p><strong>close the 47 mental tabs.</strong><br/>
  a quiet new tab for loud brains. i have adhd and built it for my own impulses first.</p>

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

## why it exists

you open a new tab to do one thing. three seconds later you're reading about octopuses.

i have adhd, and the new tab is where my impulses win. so i put something calm there: a spot to drop the thought, a timer, and nothing to scroll.

it won't fix your brain. it just makes the way back shorter.

## what you get

**brain dump, zero steps.** open a tab, type, close it. saved. no "where do i put this", no save button.

**routines that don't shame you.** mark a sheet as `Daily` and its checkboxes clear themselves overnight. missed a day? nothing turns red, nothing says "overdue". it's just a fresh list.

**a panic button for clutter.** `⌘.` and everything's gone except a timer and your dots. close the tab, the timer keeps going.

**dots, not streaks.** every finished task is a yellow dot, and a year of them fits on one screen. skip a week and you lose nothing. the old dots stay.

**bookmarks you'll actually find again.** search, pin, group and tidy what you already have in Chrome. optional, off until you allow it.

**notes you can take with you.** export to Obsidian or any folder as plain `.md`. if you edited a file there yourself, puncta won't touch it and saves a copy next to it.

<div align="center">
  <img src="docs/media/demo-adhd-focus.gif" alt="a stray thought goes to the inbox, then a focus session starts" width="880" />
</div>

<div align="center">
  <img src="docs/media/demo-focus.gif" alt="focus timer and dots by day, week, month and year" width="880" />
</div>

### the impulse → where it goes

| the impulse | the sheet |
| --- | --- |
| "i'll do all 14 things today" | `Today`. one to three tasks. that's it. |
| "wait, did i take my meds?" | `Routine`. same list every day, clears itself. |
| "omg i need to google that right now" | `Inbox`. write it down, go back, sort it later. |
| "new side project!!!" | `Ideas`. it'll still be there tomorrow. |

these four are there from the start. rename them, delete them, add your own. seven sheets max, on purpose: an eighth one is just procrastination.

<table>
  <tr>
    <td align="center" width="50%"><img src="docs/media/notes-light.png" alt="notes, light theme" /><br/><sub>notes</sub></td>
    <td align="center" width="50%"><img src="docs/media/notes-dark.png" alt="notes, dark theme" /><br/><sub>same notes at 2am</sub></td>
  </tr>
  <tr>
    <td align="center" width="50%"><img src="docs/media/bookmarks-light.png" alt="bookmarks board" /><br/><sub>bookmarks (yours will have real site icons)</sub></td>
    <td align="center" width="50%"><img src="docs/media/hide-all-focus.png" alt="focus timer and a year of dots" /><br/><sub>hide all, with sample dots</sub></td>
  </tr>
</table>

## install

1. grab the `.zip` from the [latest release](https://github.com/whois-cat/puncta/releases/latest) and unpack it somewhere you won't delete by accident.
2. open `chrome://extensions` and turn on **Developer mode**.
3. click **Load unpacked** and pick the folder.

needs Chrome 116 or newer.

**updating:** save a backup in Settings → Data, put the new files into the same folder, then hit reload in `chrome://extensions`. keep the folder where it is: Chrome treats a moved one as a new extension, with empty notes.

<details>
<summary>build it yourself</summary>

you'll need Node.js 22.12 or newer.

```bash
git clone https://github.com/whois-cat/puncta.git
cd puncta
npm ci
npm test
npm run build    # unpacked extension in dist/
npm run zip      # the release archive
```

</details>

## shortcuts

| keys | what happens |
| --- | --- |
| `⌘K` / `Ctrl+K` | search sheets, tasks and bookmarks |
| `⌘.` / `Ctrl+.` | hide all |
| `Alt+B` | notes ↔ bookmarks |
| `Alt+1` … `Alt+7` | jump to a sheet |
| `/` at the start of a line | add a task, toggle, quote, code block or divider |

forgot to switch your keyboard language? the combos still work.

## where your data lives

in your browser. puncta has no server, no account, no ads and no tracking. i can't see your notes, and i'd like to keep it that way.

want them on your other devices? Chrome Sync can carry them through your Google account. puncta asks on first launch and sends nothing until you answer. changed your mind? turn on **Local-only mode** in Settings → Data.

| permission | when | why |
| --- | --- | --- |
| `storage` | always | saves notes, settings and stats |
| `alarms` | always | ends the timer on time, even with the tab closed |
| `bookmarks`, `favicon` | if you allow bookmarks | shows and edits your bookmarks, with icons from Chrome's own cache |
| `notifications` | if you turn on alerts | tells you the timer is done |

the long version: [privacy policy](PRIVACY.md).

## maybe not for you

better to know now than after an hour of setting it up:

- **desktop Chrome only.** no phone app.
- **no reminders or due dates.** the only thing that pings you is the timer, and only if you ask it to.
- **no teamwork.** it's your head, not a shared doc.
- **one sheet, two devices, both offline?** the later edit wins. there's no line-by-line merge.
- **sync holds about 100 KB of text.** go over and everything keeps saving, just on this device.

## under the hood

small codebase, strict TypeScript. at runtime it's just React and the TipTap editor.

```mermaid
flowchart LR
  UI["New tab UI"] --> Storage["Storage manager"]
  UI --> BM["Chrome bookmarks"]
  UI --> Pomo["Pomodoro + service worker"]
  Storage --> Local["storage.local<br/>source of truth"]
  Storage -. "optional" .-> Sync["storage.sync"]
  UI -. "on click" .-> Vault["Obsidian / any folder"]
```

if you like reading code:

- **the network is off, not just unused.** the CSP sets `connect-src 'none'`, so the browser itself blocks requests from puncta's code.
- **sync that doesn't eat notes.** read, merge, then write. edits are compared per sheet, and a daily reset never counts as an edit. the two-device horror stories live in [`tests/hybridStorage.test.ts`](tests/hybridStorage.test.ts).
- **markdown survives the round trip.** tested on 3,000 random mixes of styles and punctuation. `C:\Users` stays `C:\Users`.
- **builds you can check.** same commit, same tools, same archive. releases ship with a SHA-256.

## contributing

bugs, ideas and small PRs are welcome. start with [CONTRIBUTING.md](CONTRIBUTING.md).

one promise: puncta stays small. no accounts, no feeds, no widgets, no telemetry.

if it saved you from one rabbit hole, leave a ⭐. it helps other busy brains find it.

## license

[MIT](LICENSE)
