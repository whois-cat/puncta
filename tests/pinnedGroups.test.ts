import { describe, expect, it } from 'vitest';
import {
  assignPinToGroup,
  buildStarterPinnedGroups,
  createPinnedGroup,
  deletePinnedGroup,
  partitionPinnedSites,
  renamePinnedGroup,
  reorderPinnedGroup,
} from '../src/bookmarks/pinnedGroups';
import type { BookmarkLink } from '../src/bookmarks/chromeBookmarks';

function makeSite(id: string, title: string, url: string): BookmarkLink {
  return { id, title, url, parentId: '1', index: 0, onBookmarksBar: true };
}

describe('pinnedGroups helpers', () => {
  const sites: BookmarkLink[] = [
    makeSite('1', 'ChatGPT', 'https://chatgpt.com/'),
    makeSite('2', 'Claude', 'https://claude.ai/'),
    makeSite('3', 'Gmail', 'https://mail.google.com/'),
    makeSite('4', 'Amazon', 'https://www.amazon.com/'),
    makeSite('5', 'Custom Blog', 'https://example.org/notes'),
  ];

  it('creates, assigns uniquely across groups, renames, reorders, and safely deletes groups', () => {
    const r1 = createPinnedGroup([], '  AI  ', '1');
    expect(r1.created?.name).toBe('AI');
    expect(r1.groups).toHaveLength(1);

    const r2 = createPinnedGroup(r1.groups, 'Mail', '3');
    expect(r2.groups).toHaveLength(2);
    const aiId = r1.created!.id;
    const mailId = r2.created!.id;

    // Moving pin '1' from AI to Mail removes it from AI automatically
    const moved = assignPinToGroup(r2.groups, '1', mailId);
    expect(moved.find((g) => g.id === aiId)?.itemIds).toEqual([]);
    expect(moved.find((g) => g.id === mailId)?.itemIds).toEqual(['3', '1']);

    // Moving pin '1' to null ungroups it
    const ungrouped = assignPinToGroup(moved, '1', null);
    expect(ungrouped.find((g) => g.id === mailId)?.itemIds).toEqual(['3']);

    // Rename & reorder
    const renamed = renamePinnedGroup(ungrouped, aiId, 'AI Tools');
    expect(renamed.find((g) => g.id === aiId)?.name).toBe('AI Tools');

    const reordered = reorderPinnedGroup(renamed, mailId, -1);
    expect(reordered.map((g) => g.id)).toEqual([mailId, aiId]);

    // Delete leaves remaining groups intact
    const deleted = deletePinnedGroup(reordered, aiId);
    expect(deleted.map((g) => g.id)).toEqual([mailId]);
  });

  it('partitions pinned sites cleanly without duplicates and keeps ungrouped trailing', () => {
    const groups = [
      { id: 'g1', name: 'AI', itemIds: ['1', '2', 'stale_id'] },
      { id: 'g2', name: 'Empty', itemIds: [] },
    ];
    const res = partitionPinnedSites(sites, groups, false);
    expect(res.groups).toHaveLength(2);
    expect(res.groups[0].sites.map((s) => s.id)).toEqual(['1', '2']);
    expect(res.groups[1].sites).toEqual([]);
    expect(res.ungrouped.map((s) => s.id)).toEqual(['3', '4', '5']);

    // When filtering (hideEmptyGroups=true), empty groups are hidden
    const filtered = partitionPinnedSites(sites, groups, true);
    expect(filtered.groups.map((g) => g.id)).toEqual(['g1']);
  });

  it('builds offline starter groups accurately without misclassifying Kindle, AWS, LinkedIn, or webmail', () => {
    const extended: BookmarkLink[] = [
      ...sites,
      makeSite('6', 'Send to Kindle', 'https://www.amazon.com/sendtokindle'),
      makeSite('7', 'Mail', 'https://webmail.privateemail.com/'),
      makeSite('8', 'AWS Console', 'https://us-east-1.console.aws.amazon.com/'),
      makeSite('9', 'LinkedIn', 'https://www.linkedin.com/feed/'),
      makeSite('10', 'YouTube', 'https://www.youtube.com/'),
    ];
    const starter = buildStarterPinnedGroups(extended);
    expect(starter.map((g) => g.name)).toEqual(['AI', 'Mail', 'Dev', 'Shop', 'Social', 'Media']);
    expect(starter.find((g) => g.name === 'AI')?.itemIds).toEqual(['1', '2']);
    expect(starter.find((g) => g.name === 'Mail')?.itemIds).toEqual(['3', '7']);
    expect(starter.find((g) => g.name === 'Dev')?.itemIds).toEqual(['8']);
    expect(starter.find((g) => g.name === 'Shop')?.itemIds).toEqual(['4']);
    expect(starter.find((g) => g.name === 'Social')?.itemIds).toEqual(['9']);
    expect(starter.find((g) => g.name === 'Media')?.itemIds).toEqual(['10']);
  });
});
