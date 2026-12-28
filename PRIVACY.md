# Privacy Policy

**Last updated:** December 28, 2026

The short version: Puncta has no server. We don't receive your data, so we can't read, sell or share it.

This policy covers Puncta for Chrome and for Firefox. In Firefox, "Chrome Sync" below means Firefox Sync; the differences are listed under [Firefox](#firefox).

## What Puncta stores

| Data | Where |
| --- | --- |
| Notes, settings, daily counts of finished tasks | `chrome.storage.local` on your device, plus Chrome Sync if you agree to it |
| Pinned bookmarks and their groups, Local-only mode, your answer about syncing | `chrome.storage.local` on your device |
| Focus timer | `chrome.storage.local` on your device |
| A random device ID, so finished-task counts from several devices add up correctly | `localStorage` on your device, plus Chrome Sync with the counts if you agree to it |
| Theme, accent, font size, last open view and sheet | `localStorage` on your device, so a new tab opens without a flash |
| Export folder and the text last exported there | IndexedDB on your device, only if you use folder export |

Puncta has no analytics, ads or third-party trackers.

## Chrome Sync

Puncta asks about Chrome Sync on first launch. **Until you answer, nothing is sent.** If Puncta data from another of your devices is already in Chrome Sync, you've agreed before, so it doesn't ask again. If you updated from 1.1.0, your current setting stays as it was.

With syncing on, if you're signed in to Chrome with sync enabled, Google copies your notes, settings and task counts (labelled with the random device ID) between your own devices through your Google account. [Google's Privacy Policy](https://policies.google.com/privacy) covers that copy. We have no access to it.

To keep everything on one device, choose **Keep on this device**, or turn on **Local-only mode** in Settings → Data later. From then on Puncta neither reads nor writes Chrome Sync. Data synced earlier stays in your Google account until you delete it in your [Chrome Sync settings](https://chrome.google.com/sync).

Chrome Sync holds up to 100 KB. If your notes outgrow it, Puncta keeps saving on your device and pauses syncing.

## Firefox

With syncing on, if you're signed in to Firefox with add-on sync enabled, Mozilla copies the same data between your own devices through your Mozilla account. [Mozilla's Privacy Policy](https://www.mozilla.org/privacy/firefox/) covers that copy. We have no access to it. Puncta asks first in Firefox too, and Local-only mode works the same way.

Firefox has no `favicon` permission. Puncta draws a letter for each site and loads no icons. Folder export isn't available in Firefox.

## Permissions

- **`storage`** saves the data listed above.
- **`alarms`** ends the focus timer on time, even when the tab is closed.
- **`bookmarks`** (optional) lets you view, search, open, add, edit, move and delete your browser bookmarks inside Puncta. We ask only when you open that view. Puncta doesn't send them anywhere. If you turn a bookmark into a task, it becomes part of your notes.
- **`favicon`** (optional, Chrome only) shows site icons from Chrome's local cache. We ask for it together with `bookmarks`.
- **`notifications`** (optional) tells you when a timer ends. We ask only when you turn alerts on.

## Network

Puncta's pages run under a Content Security Policy with `connect-src 'none'`, which blocks network requests from its code. Links you click open like any other link.

## Exports

Exports and backups happen only when you click the button. The files go where you choose, and from there they're yours.

## Deleting your data

Removing Puncta from the browser deletes what it stored on that device. Exported files stay where you saved them. For the synced copy, see Chrome Sync above.

## Limited use

Puncta uses your data only for the features described here. Its use of information complies with the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq/), including the Limited Use requirements.

## Questions

Open an [issue](https://github.com/whois-cat/puncta/issues). Issues are public, so please don't include personal data. Puncta is open source, so you can check all of this in the [code](https://github.com/whois-cat/puncta).
