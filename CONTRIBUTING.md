# Contributing to Puncta

Thanks for your interest in Puncta. Before opening a PR, please keep our core design principles in mind:

## Principles (Anti-Bloat)

- **Zero network by design:** Never add external API calls, third-party CDN fonts/icons, or analytics/telemetry. Keep `connect-src 'none'` intact.
- **Minimal dependencies:** Avoid adding heavy UI frameworks or icon packs unless strictly necessary.
- **Calm, focused scope:** Puncta is a local-first Markdown scratchpad, Chrome bookmark organizer, and lightweight Pomodoro + dot stats view — not an all-in-one dashboard (no weather, news, crypto, or cloud accounts).

## Local Development

```bash
npm ci
npm test
npm run dev      # browser preview mode with mock bookmarks
npm run build    # production MV3 bundle in dist/
```

Note: During `npm run build`, Vite may log a benign warning that `/theme-init.js` in `index.html` cannot be bundled because it is a classic non-module script intentionally loaded from `public/` to prevent light/dark flash on New Tab open.

## Pull Requests

1. Run `npm test` and `npm run build` locally before pushing.
2. Add unit tests under `tests/` for any storage, Markdown codec, Pomodoro, or bookmark-grouping logic changes.
3. Keep PRs focused and small.
