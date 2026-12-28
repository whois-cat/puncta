# Contributing

Thanks for stopping by! Bug reports, small fixes and good questions are all useful.

## Getting started

```bash
npm ci
npm run dev      # preview in a normal tab, with sample bookmarks
npm test
npm run build    # unpacked extension in dist/
```

## Firefox

Both browsers share one codebase. The differences live in `src/utils/browser.ts` and `scripts/firefox-manifest.mjs`.

```bash
npm ci
npm run build:firefox    # unpacked extension in dist-firefox/
npm run zip:firefox      # puncta-firefox-v<version>.zip, the file sent to addons.mozilla.org
```

To try it, open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on** and pick `dist-firefox/manifest.json`.

You'll need Node.js 22.12 or newer. Vite warns that `theme-init.js` can't be bundled. That's expected: it runs before the page renders, so the theme doesn't flash.

## Before you write a feature

Open an issue first. Puncta says no to a lot of things, and it's better to find out before you spend a weekend on it.

- **No network.** `connect-src 'none'` stays. No remote fonts, icons or analytics.
- **Few dependencies.** If it takes 30 lines, write the 30 lines.
- **Small scope.** Notes, routines, focus, bookmarks. No weather, news or accounts.

## Pull requests

1. Keep it to one thing.
2. Add a test if you touch storage, sync, the Markdown codec, export or the timer. A lost note is the worst bug we can ship.
3. Run `npm test` and `npm run build`.

## Good places to start

- `src/bookmarks/BookmarksBoard.tsx` is too big and would love to be split up.
- Keyboard and screen reader testing is always welcome.
