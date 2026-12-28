import { afterEach, describe, expect, it, vi } from 'vitest';
import chromeManifest from '../public/manifest.json';
import { extractBookmarkWorkspace, resolvePairedRootId } from '../src/bookmarks/chromeBookmarks';
import { letterIconFor } from '../src/bookmarks/letterIcon';
import { toFirefoxManifest } from '../scripts/firefox-manifest.mjs';

type Node = chrome.bookmarks.BookmarkTreeNode;

/** The shape Firefox returns: fixed root ids, the menu first, separators, no folderType. */
function firefoxTree(): Node[] {
  const folder = (id: string, parentId: string, title: string, children: unknown[] = []) => ({
    id, parentId, title, type: 'folder', children,
  });
  const page = (id: string, parentId: string, url: string) => ({
    id, parentId, title: id, url, type: 'bookmark',
  });
  const separator = (id: string, parentId: string) => ({
    id, parentId, title: '', url: 'data:', type: 'separator',
  });
  return [
    {
      id: 'root________',
      title: '',
      children: [
        folder('menu________', 'root________', 'Bookmarks Menu', [
          folder('recipes', 'menu________', 'Recipes', [
            page('soup', 'recipes', 'https://soup.example/'),
            separator('sep1', 'recipes'),
          ]),
          separator('sep2', 'menu________'),
        ]),
        folder('toolbar_____', 'root________', 'Bookmarks Toolbar', [
          page('mail', 'toolbar_____', 'https://mail.example/'),
        ]),
        folder('unfiled_____', 'root________', 'Other Bookmarks'),
        folder('mobile______', 'root________', 'Mobile Bookmarks'),
      ],
    },
  ] as unknown as Node[];
}

describe('Firefox bookmarks', () => {
  it('finds the toolbar and Other Bookmarks by id, whatever the order', () => {
    const ws = extractBookmarkWorkspace(firefoxTree());
    expect(ws.bookmarksBarId).toBe('toolbar_____');
    expect(ws.otherBookmarksId).toBe('unfiled_____');
    expect(ws.quickSites.map((s) => [s.id, s.onBookmarksBar])).toEqual([['mail', true]]);
    expect(ws.folders.map((f) => [f.id, f.onBookmarksBar])).toEqual([['recipes', false]]);
  });

  it('does not show separators as folders or count them as hidden pages', () => {
    const [recipes] = extractBookmarkWorkspace(firefoxTree()).folders;
    expect(recipes.links.map((l) => l.id)).toEqual(['soup']);
    expect(recipes.hiddenLinkCount).toBe(0);
  });

  it('moves pages between the toolbar and Other Bookmarks, never into the menu', () => {
    const roots = firefoxTree()[0].children ?? [];
    expect(resolvePairedRootId(roots, 'toolbar_____', 'other')).toBe('unfiled_____');
    expect(resolvePairedRootId(roots, 'menu________', 'bar')).toBe('toolbar_____');
  });
});

describe('Firefox build', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('asks only for permissions Firefox knows, and has no favicon address', async () => {
    vi.stubEnv('MODE', 'firefox');
    vi.resetModules();
    const request = vi.fn((_perms: unknown, done: (granted: boolean) => void) => done(true));
    vi.stubGlobal('chrome', {
      runtime: { id: 'puncta', getURL: (path: string) => path },
      permissions: { request },
    });
    const bookmarks = await import('../src/bookmarks/chromeBookmarks');

    expect(await bookmarks.requestBookmarksPermission()).toBe(true);
    expect(request.mock.calls[0][0]).toEqual({ permissions: ['bookmarks'] });
    expect(bookmarks.getLocalFaviconUrl('https://example.com')).toBeNull();
  });

  it('adapts the manifest and keeps the version, permissions and CSP', () => {
    const manifest = toFirefoxManifest(chromeManifest);
    expect(manifest.background).toEqual({ scripts: ['background.js'] });
    expect(manifest.optional_permissions).toEqual(['bookmarks', 'notifications']);
    expect(manifest).not.toHaveProperty('minimum_chrome_version');
    expect(manifest.version).toBe(chromeManifest.version);
    expect(manifest.permissions).toEqual(chromeManifest.permissions);
    expect(manifest.content_security_policy).toEqual(chromeManifest.content_security_policy);
    // Changing the id would cut existing users off from updates and synced notes
    expect(manifest.browser_specific_settings.gecko.id).toBe('puncta@whois-cat');
  });
});

describe('letter icons', () => {
  it('takes the letter from the title, not from the address', () => {
    expect(letterIconFor('https://mail.google.com/', 'Gmail').letter).toBe('G');
    expect(letterIconFor('https://open.spotify.com/', ' spotify').letter).toBe('S');
    expect(letterIconFor('https://mail.example/', '«Почта»').letter).toBe('П');
  });

  it('falls back to the site, then to a question mark', () => {
    expect(letterIconFor('https://www.wikipedia.org/', '').letter).toBe('W');
    expect(letterIconFor('not a url', '...').letter).toBe('?');
  });

  it('gives one site one color, whatever the page', () => {
    expect(letterIconFor('https://www.wikipedia.org/a', 'Cats').color).toBe(
      letterIconFor('https://wikipedia.org/b', 'Dogs').color
    );
  });
});
