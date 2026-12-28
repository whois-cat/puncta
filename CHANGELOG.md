# Changelog

## 1.2.0

### Added

- Puncta for Firefox 140 and newer. Same notes, routines, timer and bookmarks, synced through your Mozilla account if you agree to it.
- In Firefox, sites get a colored letter instead of an icon: Firefox doesn't share site icons with extensions. Folder export isn't available there either, but single `.md` files and backups are.

### Fixed

- Coming back to a tab after editing the same sheet in another one keeps your cursor in place. New text used to land at the end of the sheet.

## 1.1.3

### Fixed

- A pinned page stays pinned after you save or move it into a folder.
- Pins find their pages again when Chrome gives bookmarks new ids, for example after you sign in.
- Restoring a backup without pins keeps the pins you have.
- Bookmarks refresh when you come back to a tab.

### Changed

- New starter notes for a first launch, with more jokes and examples of formatting. Your own notes stay as they are.
- Shorter extension description.
- Added OpenClaw, Hermes, Mistral, NotebookLM (AI) and LeetCode (Dev) to offline starter bookmark groups.

## 1.1.2

### Fixed

- Two devices, or two tabs, saving different sheets at the same moment keep both edits.
- An older copy of a sheet never replaces a newer one that is still arriving from Chrome Sync, no matter how long it takes.
- An open tab repairs a sheet in Chrome Sync that a late, older save from another device damaged.
- Finished-task dots added on two devices at the same moment are all counted.
- Turning on Local-only mode also cancels a retry after a failed sync.
- Unchecking a task takes its dot back even if it was checked on another device.
- The timer alert shows up even when Chrome's own alarm is late, for example after sleep.
- Years of finished-task dots from many devices no longer stop Chrome Sync.
- Settings keep keyboard focus inside while open and return it when closed.

## 1.1.1

Mostly about one thing: your notes stay yours, on every device.

### Fixed

- A new device no longer replaces synced notes with the starter ones.
- Turning Chrome Sync back on merges with the cloud copy instead of overwriting it.
- The morning reset of a `Daily` sheet no longer wins over newer edits from another device, and tasks checked today stay checked everywhere.
- Notes that are still arriving from Chrome Sync no longer show up half-old or get replaced by an older copy.
- Renaming a sheet on one device and editing it on another keeps both changes.
- Turning on Local-only mode also stops a sync that was about to start.
- A full Chrome Sync no longer damages the cloud copy.
- If Chrome can't save or read your notes, Puncta says so instead of failing silently.
- A restored backup stays restored, sheet names and `Daily` switches included, even with other tabs or devices open.
- Folder export never overwrites a file Puncta didn't write.
- Backslashes, asterisks and brackets stay exactly as you typed them. Combined styles, styled links and code blocks inside lists survive a reload too.
- Deleting a bookmark folder always asks first and mentions links Puncta doesn't show.
- **Clear done** keeps completed tasks that still have open subtasks.
- Switching sheets in one tab no longer switches them in the others.
- Unchecking a task takes its dot back with Chrome Sync on, and dots from different devices add up.
- The timer alert no longer gets lost if you open a tab right as the timer ends.
- The menu for pinned bookmarks no longer hides behind folders.
- Pinned bookmarks stay on their device, because Chrome gives bookmarks different ids on each one.

### Changed

- `Daily` sheets now reset at 04:00 instead of midnight. Pick another hour in Settings → **Day starts at**.
- A tab left open overnight offers **New day · Reset** instead of clearing checkboxes while you work.
- Moving a bookmark folder between your Google account and this device asks first.
- On first launch Puncta explains Chrome Sync and lets you keep notes on this device. Nothing syncs until you answer.
- Bookmarks update as soon as they change in Chrome.
- Importing Markdown, restoring a backup and clearing the Chrome bar ask before replacing or moving things.
- Settings explain why syncing is paused.
- Privacy policy and README describe Chrome Sync properly.
- Requires Chrome 116 or newer.

## 1.1.0

First public version.
