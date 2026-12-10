import test from 'node:test';
import assert from 'node:assert/strict';
import { createBoard, freshCache, validCache, winningLines } from '../public/game-core.mjs';
import { seedSet } from '../seed.mjs';

const game = { version: 'version-a', set: { id: 'set-a', ...seedSet } };

test('boards sample 24 distinct phrases without mutating the set and keep Free at the center', () => {
  const original = [...game.set.phrases];
  const layouts = new Set();
  for (let attempt = 0; attempt < 30; attempt++) {
    const board = createBoard(game.set.phrases);
    assert.equal(board.length, 25);
    assert.equal(board[12], 'Free');
    const phrases = board.filter((_, index) => index !== 12);
    assert.equal(new Set(phrases).size, 24);
    assert(phrases.every(phrase => original.includes(phrase)));
    layouts.add(JSON.stringify(board));
  }
  assert.equal(layouts.size, 30);
  assert.deepEqual(game.set.phrases, original);
  assert.throws(() => createBoard(original.slice(0, 23)));
});

test('a serialized browser cache restores the exact layout and marks only for the current version', () => {
  const cache = freshCache(game);
  cache.selected[3] = true;
  const restored = JSON.parse(JSON.stringify(cache));
  assert(validCache(restored, game));
  assert.deepEqual(restored.board, cache.board);
  assert.deepEqual(restored.selected, cache.selected);
  assert(!validCache(restored, { ...game, version: 'version-b' }));
  assert(!validCache(restored, { ...game, set: { ...game.set, id: 'set-b' } }));
});

test('corrupt browser caches cannot become playable boards', () => {
  for (const corrupt of [null, {}, { schema: 1 }, { ...freshCache(game), selected: [] },
    { ...freshCache(game), board: Array(25).fill('Free') }]) assert(!validCache(corrupt));
  const cache = freshCache(game);
  cache.board[0] = 'Removed phrase';
  assert(!validCache(cache, game));
  cache.board[0] = cache.board[1];
  assert(!validCache(cache, game));
  const unmarkedFree = freshCache(game);
  unmarkedFree.selected[12] = false;
  assert(!validCache(unmarkedFree));
});

test('Bingo detects every row, column, and diagonal, and removes deselected wins', () => {
  const all = Array(25).fill(true);
  assert.equal(winningLines(all).length, 12);
  for (const line of winningLines(all)) {
    const selected = Array.from({ length: 25 }, (_, index) => index === 12 || line.includes(index));
    assert(winningLines(selected).some(winner => JSON.stringify(winner) === JSON.stringify(line)));
    selected[line.find(index => index !== 12)] = false;
    assert.equal(winningLines(selected).length, 0);
  }
  assert.equal(winningLines(freshCache(game).selected).length, 0);
});
