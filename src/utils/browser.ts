/** Set at build time: `vite build --mode firefox` makes the Firefox package. */
export const IS_FIREFOX = import.meta.env.MODE === 'firefox';

export const BROWSER_NAME = IS_FIREFOX ? 'Firefox' : 'Chrome';
export const BOOKMARKS_BAR_NAME = IS_FIREFOX ? 'Firefox bookmarks toolbar' : 'Chrome bookmarks bar';
export const SYNC_NAME = `${BROWSER_NAME} Sync`;
export const SYNC_ACCOUNT = IS_FIREFOX ? 'Mozilla account' : 'Google account';
