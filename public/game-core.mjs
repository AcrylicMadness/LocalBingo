export const CACHE_KEY = 'local-bingo.board.v1';

export function createBoard(phrases, random = Math.random) {
  if (phrases.length < 24 || new Set(phrases).size !== phrases.length) throw new Error('At least 24 unique phrases are required.');
  const shuffled = [...phrases];
  for (let index = shuffled.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [shuffled[index], shuffled[other]] = [shuffled[other], shuffled[index]];
  }
  const board = shuffled.slice(0, 24);
  board.splice(12, 0, 'Free');
  return board;
}

export function winningLines(selected) {
  const lines = [];
  for (let n = 0; n < 5; n++) {
    lines.push(Array.from({ length: 5 }, (_, i) => n * 5 + i));
    lines.push(Array.from({ length: 5 }, (_, i) => i * 5 + n));
  }
  lines.push([0, 6, 12, 18, 24], [4, 8, 12, 16, 20]);
  return lines.filter(line => line.every(index => selected[index]));
}

export function validCache(value, game = value?.game) {
  if (!game || typeof game.version !== 'string' || typeof game.set?.id !== 'string' ||
      typeof game.set.name !== 'string' || !Array.isArray(game.set.phrases) ||
      !game.set.phrases.every(phrase => typeof phrase === 'string') ||
      value?.schema !== 1 || value.game?.version !== game.version || value.game?.set?.id !== game.set.id ||
      !Array.isArray(value.board) || value.board.length !== 25 || value.board[12] !== 'Free' ||
      !Array.isArray(value.selected) || value.selected.length !== 25 ||
      !value.selected.every(mark => typeof mark === 'boolean') || !value.selected[12]) return false;
  const phrases = value.board.filter((_, index) => index !== 12);
  return new Set(phrases).size === 24 && phrases.every(phrase => game.set.phrases.includes(phrase));
}

export function freshCache(game) {
  return { schema: 1, game, board: createBoard(game.set.phrases),
    selected: Array.from({ length: 25 }, (_, index) => index === 12) };
}
