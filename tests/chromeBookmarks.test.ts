import { describe, expect, it } from 'vitest';
import {
  extractBookmarkWorkspace,
  resolvePairedRootId,
} from '../src/bookmarks/chromeBookmarks';

function makeNode(
  partial: Omit<chrome.bookmarks.BookmarkTreeNode, 'syncing'> & { syncing?: boolean }
): chrome.bookmarks.BookmarkTreeNode {
  return { syncing: false, ...partial };
}

describe('chromeBookmarks Chrome 134+ dual-root support', () => {
  it('detects bookmarks on both Account and Local Bookmarks Bars and pairs matching Other roots', () => {
    const accountBar = makeNode({
      id: '10',
      title: 'Bookmarks bar',
      folderType: 'bookmarks-bar',
      syncing: true,
      children: [
        makeNode({
          id: '11',
          parentId: '10',
          title: 'AWS',
          syncing: true,
          children: [
            makeNode({
              id: '12',
              parentId: '11',
              title: 'Console',
              url: 'https://console.aws.amazon.com/',
              syncing: true,
            }),
          ],
        }),
        makeNode({
          id: '13',
          parentId: '10',
          title: 'GitHub',
          url: 'https://github.com/',
          syncing: true,
        }),
      ],
    });
    const accountOther = makeNode({
      id: '20',
      title: 'Other bookmarks',
      folderType: 'other',
      syncing: true,
      children: [],
    });
    const localBar = makeNode({
      id: '1',
      title: 'Bookmarks bar',
      folderType: 'bookmarks-bar',
      syncing: false,
      children: [
        makeNode({ id: '2', parentId: '1', title: 'English', children: [] }),
        makeNode({
          id: '3',
          parentId: '1',
          title: 'Fresh',
          url: 'https://www.amazon.com/alm/storefront',
        }),
      ],
    });
    const localOther = makeNode({
      id: '2',
      title: 'Other bookmarks',
      folderType: 'other',
      syncing: false,
      children: [],
    });

    const tree = [makeNode({ id: '0', title: '', children: [accountBar, accountOther, localBar, localOther] })];
    const ws = extractBookmarkWorkspace(tree);

    expect(ws.folders.every((f) => f.onBookmarksBar)).toBe(true);
    expect(ws.quickSites.every((s) => s.onBookmarksBar)).toBe(true);
    expect(resolvePairedRootId(tree[0].children!, '10', 'other')).toBe('20');
    expect(resolvePairedRootId(tree[0].children!, '1', 'other')).toBe('2');
    expect(resolvePairedRootId(tree[0].children!, '20', 'bar')).toBe('10');
    expect(resolvePairedRootId(tree[0].children!, '2', 'bar')).toBe('1');
  });

  it('handles classic Chrome tree without folderType metadata', () => {
    const tree = [
      makeNode({
        id: '0',
        title: '',
        children: [
          makeNode({
            id: '1',
            title: 'Панель закладок',
            children: [makeNode({ id: '101', parentId: '1', title: 'P L A N S', children: [] })],
          }),
          makeNode({
            id: '2',
            title: 'Другие закладки',
            children: [makeNode({ id: '102', parentId: '2', title: 'H E A L T H', children: [] })],
          }),
        ],
      }),
    ];
    const ws = extractBookmarkWorkspace(tree);
    expect(ws.folders.find((f) => f.title === 'P L A N S')?.onBookmarksBar).toBe(true);
    expect(ws.folders.find((f) => f.title === 'H E A L T H')?.onBookmarksBar).toBe(false);
    expect(resolvePairedRootId(tree[0].children!, '1', 'other')).toBe('2');
  });

  it('never crosses Chrome storage scope (Local vs Account Sync) in resolvePairedRootId', () => {
    const accountOther = makeNode({
      id: '20',
      title: 'Other bookmarks',
      folderType: 'other',
      syncing: true,
      children: [],
    });
    const localBar = makeNode({
      id: '1',
      title: 'Bookmarks bar',
      folderType: 'bookmarks-bar',
      syncing: false,
      children: [],
    });

    // Local bar (syncing: false) must NOT fall back to Account Other (syncing: true)
    expect(resolvePairedRootId([localBar, accountOther], '1', 'other')).toBeNull();
    // Explicit sourceSyncing param from a nested node also refuses cross-scope fallback
    expect(resolvePairedRootId([localBar, accountOther], 'nested-folder-id', 'other', false)).toBeNull();
    expect(resolvePairedRootId([localBar, accountOther], 'nested-folder-id', 'other', true)).toBe('20');
    expect(resolvePairedRootId([localBar, accountOther], 'nested-folder-id', 'bar', true)).toBeNull();
    expect(resolvePairedRootId([localBar, accountOther], 'nested-folder-id', 'bar', false)).toBe('1');
  });

  it('skips managed and unmodifiable policy bookmarks/folders in extractBookmarkWorkspace', () => {
    const managedRoot = makeNode({
      id: '99',
      title: 'Managed bookmarks',
      folderType: 'managed',
      unmodifiable: 'managed',
      children: [
        makeNode({
          id: '100',
          parentId: '99',
          title: 'Corp Intranet',
          url: 'https://intranet.corp.example/',
          unmodifiable: 'managed',
        }),
      ],
    });
    const localBar = makeNode({
      id: '1',
      title: 'Bookmarks bar',
      folderType: 'bookmarks-bar',
      syncing: false,
      children: [
        makeNode({
          id: '101',
          parentId: '1',
          title: 'Policy Link',
          url: 'https://policy.example/',
          unmodifiable: 'managed',
        }),
        makeNode({
          id: '102',
          parentId: '1',
          title: 'User Link',
          url: 'https://github.com/',
        }),
      ],
    });

    const tree = [makeNode({ id: '0', title: '', children: [managedRoot, localBar] })];
    const ws = extractBookmarkWorkspace(tree);
    expect(ws.quickSites.map((s) => s.title)).toEqual(['User Link']);
    expect(ws.folders).toEqual([]);
  });

  it('counts links it does not show, so a folder of bookmarklets never looks empty', () => {
    const link = (id: string, url: string) => makeNode({ id, title: id, url });
    const tree = [
      makeNode({
        id: '0',
        title: '',
        children: [
          makeNode({
            id: '1',
            title: 'Bar',
            folderType: 'bookmarks-bar',
            children: [
              makeNode({
                id: '9',
                title: 'Tools',
                children: [
                  link('10', 'javascript:alert(1)'),
                  makeNode({ id: '11', title: 'Sub', children: [link('12', 'file:///a.pdf')] }),
                ],
              }),
            ],
          }),
        ],
      }),
    ];
    expect(extractBookmarkWorkspace(tree).folders[0].hiddenLinkCount).toBe(2);
  });
});
