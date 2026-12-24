# Privacy Policy — Puncta

**Last updated:** December 23, 2026

Puncta is built to be **100% local-first, private, and offline-capable**.

## What Data Puncta Collects

**None.** Puncta does not collect, transmit, sell, or share any personal data, notes, bookmarks, browsing history, usage telemetry, or analytics. Puncta operates with **zero external servers** and zero third-party SDKs.

## Local Chrome API Access vs. External Servers

Puncta interacts strictly with built-in Google Chrome extension APIs inside your browser:

- **`storage` (required):** Stores your Markdown notes, preferences, daily task dot counts, and Pomodoro timer state locally in `chrome.storage.local`, and optionally mirrors notes, settings, and task stats across your own signed-in Chrome profiles via `chrome.storage.sync`. Small display preferences (theme, canvas tone, font size, accent color, and last active view) are also cached locally in `localStorage` to prevent a flash of unstyled content on New Tab open — strictly inside your browser with zero network activity.
- **`alarms` (required):** Schedules a purely local browser alarm for the built-in Pomodoro focus/break timer so an active session can complete even when the New Tab page is closed, and reconciles running timers on browser startup. It triggers zero network activity and carries no install warning.
- **`bookmarks` (optional, opt-in):** Requested only if you explicitly enable the Bookmarks view. Used exclusively to read, display, search, and organize your Chrome bookmarks locally inside the extension. Bookmark data never leaves your browser.
- **`favicon` (optional, opt-in):** Requested alongside `bookmarks` to read Chrome's local built-in favicon cache (`/_favicon/`). Site icons are loaded locally from Chrome without making any external network requests.
- **`notifications` (optional, opt-in):** Requested only when you explicitly enable Pomodoro system alerts in Settings. Displays a local OS notification when a focus or break phase finishes. Notifications are generated on your device from local timer state; no external servers are involved and no data is sent anywhere.

## Chrome Sync vs. Local-Only Mode

- **Chrome Sync (default):** Your notes, settings, and completion stats are stored locally in `chrome.storage.local` and mirrored to `chrome.storage.sync`, which is managed directly by your Google Chrome account (subject to Chrome's 100 KB total sync quota, 8 KB per-item limit, and 512-item cap; if any limit is reached, your data remains safely stored in `chrome.storage.local` without overwriting local edits). Pomodoro timer state always stays strictly local in `chrome.storage.local`.
- **Local-only mode (optional):** You can enable **Local-only mode** at any time in Puncta Settings. When enabled, Puncta stores all data exclusively in `chrome.storage.local` on your device and stops reading from or writing to `chrome.storage.sync`. Please note that switching to Local-only mode does not automatically erase data that was previously synced to your Google Chrome account; if you want to remove prior synced data, clear extension sync data in your Chrome settings or uninstall/reinstall the extension.

## Network Isolation & Backups

- Puncta enforces a strict Manifest V3 Content Security Policy (`default-src 'self'; script-src 'self'; object-src 'none'; connect-src 'none'; img-src 'self'; style-src 'self' 'unsafe-inline'; frame-src 'none'; base-uri 'none'; form-action 'none'`). The extension cannot make outbound network requests.
- Exporting notes (`.md`) or full backups (`.json`) generates files locally in your browser with no server involvement.

## Data Retention & Deletion

Because Puncta does not operate any servers, all data resides solely in your browser. You can delete all Puncta data at any time by clearing the extension's storage or uninstalling Puncta from Chrome.

## Open Source & Developer Contact

- **Source code:** [https://github.com/whois-cat/puncta](https://github.com/whois-cat/puncta)
- **Privacy questions & support:** Please open an issue at [https://github.com/whois-cat/puncta/issues](https://github.com/whois-cat/puncta/issues) or use the developer contact information listed on the Puncta Chrome Web Store page.
