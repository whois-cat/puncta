# Changelog

## 1.1.1

Mostly about one thing: your notes stay yours, on every device.

### Fixed

- A new device no longer replaces synced notes with the starter ones.
- Turning Chrome Sync back on merges with the cloud copy instead of overwriting it.
- The morning reset of a `Daily` sheet no longer wins over newer edits from another device.
- A restored backup stays restored, even with other tabs or devices open.
- Folder export never overwrites a file Puncta didn't write.
- Backslashes, asterisks and brackets stay exactly as you typed them. Combined styles, styled links and code blocks inside lists survive a reload too.
- Deleting a bookmark folder always asks first and mentions links Puncta doesn't show.
- **Clear done** keeps completed tasks that still have open subtasks.
- Switching sheets in one tab no longer switches them in the others.
- Pinned bookmarks stay on their device, because Chrome gives bookmarks different ids on each one.

### Changed

- On first launch Puncta explains Chrome Sync and lets you keep notes on this device. Nothing syncs until you answer.
- Bookmarks update as soon as they change in Chrome.
- Importing Markdown, restoring a backup and clearing the Chrome bar ask before replacing or moving things.
- Settings explain why syncing is paused.
- Privacy policy and README describe Chrome Sync properly.
- Requires Chrome 116 or newer.

## 1.1.0

First public version.
