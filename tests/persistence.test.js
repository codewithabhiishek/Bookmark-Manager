import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  loadVaultBookmarks,
  loadVaultCategories,
  getScopedStorageKey,
} from '../storageService.js';

const DEFAULT_BOOKMARKS = [
  { id: '1', title: 'Gmail', url: 'https://mail.google.com', category: 'personal', pinned: false },
  { id: '2', title: 'GitHub', url: 'https://github.com', category: 'dev', pinned: true },
  { id: '3', title: 'Neal.fun', url: 'https://neal.fun', category: 'fun', pinned: false },
];

const DEFAULT_CATEGORIES = {
  dev: 'Dev-Tools/',
  personal: 'Personal/',
  fun: 'Fun-Websites/',
};

describe('Local Persistence, Deletions & Reload Behavior', () => {
  it('gives a brand-new local user cloned default bookmarks without mutating defaults', () => {
    const loaded = loadVaultBookmarks({ raw: null, hasSyncKey: false, defaults: DEFAULT_BOOKMARKS });
    assert.equal(loaded.length, 3);
    loaded[0].title = 'Changed Gmail';
    assert.equal(DEFAULT_BOOKMARKS[0].title, 'Gmail', 'default seed objects must never be mutated');
  });

  it('keeps partial deletions persisted across reload (does not restore deleted default links)', () => {
    const afterDelete = DEFAULT_BOOKMARKS.filter(b => b.id !== '2' && b.id !== '3');
    const saved = JSON.stringify(afterDelete);

    const reloaded = loadVaultBookmarks({ raw: saved, hasSyncKey: false, defaults: DEFAULT_BOOKMARKS });
    assert.equal(reloaded.length, 1);
    assert.equal(reloaded[0].id, '1');
    assert.equal(reloaded[0].title, 'Gmail');
  });

  it('keeps empty array persisted when user deletes ALL bookmarks (does not reset to defaults)', () => {
    const reloaded = loadVaultBookmarks({ raw: '[]', hasSyncKey: false, defaults: DEFAULT_BOOKMARKS });
    assert.deepEqual(reloaded, []);
  });

  it('keeps user-added mailto/custom links persisted across reload', () => {
    const custom = [
      { id: '100', title: 'My Mail', url: 'mailto:user@example.com', category: 'personal', pinned: true, sortIndex: 0 },
      { id: '101', title: 'My Site', url: 'https://example.com', category: 'dev', pinned: false, sortIndex: 1 },
    ];
    const reloaded = loadVaultBookmarks({ raw: JSON.stringify(custom), hasSyncKey: false, defaults: DEFAULT_BOOKMARKS });
    assert.equal(reloaded.length, 2);
    assert.equal(reloaded[0].url, 'mailto:user@example.com');
    assert.equal(reloaded[1].url, 'https://example.com');
  });

  it('preserves bookmark ordering by sortIndex on reload', () => {
    const unordered = [
      { id: 'b', title: 'Second', url: 'https://b.com', category: 'dev', sortIndex: 1 },
      { id: 'a', title: 'First', url: 'https://a.com', category: 'dev', sortIndex: 0 },
    ];
    const reloaded = loadVaultBookmarks({ raw: JSON.stringify(unordered), hasSyncKey: false, defaults: DEFAULT_BOOKMARKS });
    assert.deepEqual(reloaded.map(b => b.id), ['a', 'b']);
  });

  it('does NOT resurrect deleted default categories on reload', () => {
    const savedCategories = { dev: 'Dev-Tools/' };
    const reloaded = loadVaultCategories({
      raw: JSON.stringify(savedCategories),
      hasSyncKey: false,
      defaults: DEFAULT_CATEGORIES,
    });
    assert.deepEqual(reloaded, { dev: 'Dev-Tools/' });
    assert.equal('fun' in reloaded, false, 'deleted default category "fun" must stay deleted');
    assert.equal('personal' in reloaded, false, 'deleted default category "personal" must stay deleted');
  });

  it('persists renamed and custom categories on reload', () => {
    const savedCategories = { dev: 'My-Code/', custom_123: 'Inbox/' };
    const reloaded = loadVaultCategories({
      raw: JSON.stringify(savedCategories),
      hasSyncKey: false,
      defaults: DEFAULT_CATEGORIES,
    });
    assert.deepEqual(reloaded, savedCategories);
  });

  it('gives a brand-new named cloud vault an empty bookmark list (no leak from defaults or local user)', () => {
    const loaded = loadVaultBookmarks({
      raw: null,
      legacyRaw: JSON.stringify([{ id: 'local-1', title: 'Secret Local', url: 'https://secret.local' }]),
      hasSyncKey: true,
      defaults: DEFAULT_BOOKMARKS,
    });
    assert.deepEqual(loaded, []);
  });

  it('migrates legacy v4 bookmarks and categories only for local users', () => {
    const legacyB = JSON.stringify([{ id: 'leg-1', title: 'Legacy Link', url: 'https://legacy.dev', category: 'dev' }]);
    const legacyC = JSON.stringify({ dev: 'Legacy-Dev/' });

    const localB = loadVaultBookmarks({ raw: null, legacyRaw: legacyB, hasSyncKey: false, defaults: DEFAULT_BOOKMARKS });
    const localC = loadVaultCategories({ raw: null, legacyRaw: legacyC, hasSyncKey: false, defaults: DEFAULT_CATEGORIES });
    assert.equal(localB[0].title, 'Legacy Link');
    assert.deepEqual(localC, { dev: 'Legacy-Dev/' });

    const cloudC = loadVaultCategories({ raw: null, legacyRaw: legacyC, hasSyncKey: true, defaults: DEFAULT_CATEGORIES });
    assert.deepEqual(cloudC, DEFAULT_CATEGORIES);
  });

  it('recovers gracefully from corrupted JSON in localStorage', () => {
    const localB = loadVaultBookmarks({ raw: '{broken json', hasSyncKey: false, defaults: DEFAULT_BOOKMARKS });
    const cloudB = loadVaultBookmarks({ raw: '{broken json', hasSyncKey: true, defaults: DEFAULT_BOOKMARKS });
    const localC = loadVaultCategories({ raw: 'not-json', hasSyncKey: false, defaults: DEFAULT_CATEGORIES });

    assert.equal(localB.length, 3);
    assert.deepEqual(cloudB, []);
    assert.deepEqual(localC, DEFAULT_CATEGORIES);
  });

  it('keeps deletions and additions strictly isolated between two users sharing a browser', () => {
    const store = new Map();
    const userAKey = 'zen-aaaa-1111-2222';
    const userBKey = 'zen-bbbb-3333-4444';

    // User A deletes everything and saves one personal mail link
    store.set(
      getScopedStorageKey('bookmarks', userAKey),
      JSON.stringify([{ id: 'a1', title: 'Alice Mail', url: 'mailto:alice@example.com', category: 'personal', sortIndex: 0 }])
    );
    store.set(getScopedStorageKey('categories', userAKey), JSON.stringify({ personal: 'Personal/' }));

    // User B saves completely different links
    store.set(
      getScopedStorageKey('bookmarks', userBKey),
      JSON.stringify([{ id: 'b1', title: 'Bob Docs', url: 'https://docs.bob.dev', category: 'dev', sortIndex: 0 }])
    );
    store.set(getScopedStorageKey('categories', userBKey), JSON.stringify({ dev: 'Dev-Tools/' }));

    const aliceBookmarks = loadVaultBookmarks({ raw: store.get(getScopedStorageKey('bookmarks', userAKey)), hasSyncKey: true, defaults: DEFAULT_BOOKMARKS });
    const bobBookmarks = loadVaultBookmarks({ raw: store.get(getScopedStorageKey('bookmarks', userBKey)), hasSyncKey: true, defaults: DEFAULT_BOOKMARKS });
    const aliceCategories = loadVaultCategories({ raw: store.get(getScopedStorageKey('categories', userAKey)), hasSyncKey: true, defaults: DEFAULT_CATEGORIES });
    const bobCategories = loadVaultCategories({ raw: store.get(getScopedStorageKey('categories', userBKey)), hasSyncKey: true, defaults: DEFAULT_CATEGORIES });

    assert.deepEqual(aliceBookmarks.map(b => b.title), ['Alice Mail']);
    assert.deepEqual(bobBookmarks.map(b => b.title), ['Bob Docs']);
    assert.deepEqual(aliceCategories, { personal: 'Personal/' });
    assert.deepEqual(bobCategories, { dev: 'Dev-Tools/' });
  });
});
