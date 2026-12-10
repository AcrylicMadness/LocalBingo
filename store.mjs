import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { seedSet } from './seed.mjs';

export class InputError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export function validateSet(input) {
  if (!input || typeof input.name !== 'string' || !Array.isArray(input.phrases)) {
    throw new InputError('Enter a set name and one phrase per line.');
  }
  const name = input.name.trim();
  const phrases = input.phrases.map(phrase => typeof phrase === 'string' ? phrase.trim() : '');
  if (!name || name.length > 80) throw new InputError('The set name must be between 1 and 80 characters.');
  if (phrases.length < 24 || phrases.length > 500) throw new InputError('Use between 24 and 500 phrases.');
  if (phrases.some(phrase => !phrase || phrase.length > 160 || /[\r\n]/.test(phrase))) {
    throw new InputError('Each phrase must be one line, between 1 and 160 characters.');
  }
  if (new Set(phrases.map(phrase => phrase.toLowerCase())).size !== phrases.length) {
    throw new InputError('Remove duplicate phrases so every square is different.');
  }
  if (phrases.some(phrase => phrase.toLowerCase() === 'free')) {
    throw new InputError('“Free” is reserved for the center square.');
  }
  return { name, phrases };
}

export class Store {
  constructor(directory) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.file = join(directory, 'sets.json');
    if (existsSync(this.file)) {
      const state = JSON.parse(readFileSync(this.file, 'utf8'));
      if (state.schema !== 1 || typeof state.revision !== 'string' || typeof state.gameVersion !== 'string' ||
          !Array.isArray(state.sets) || !state.sets.length ||
          !state.sets.some(set => set.id === state.activeSetId) ||
          new Set(state.sets.map(set => set.id)).size !== state.sets.length) {
        throw new Error('Invalid sets.json. Restore the data file from backup before starting.');
      }
      for (const set of state.sets) {
        if (typeof set.id !== 'string') throw new Error('Invalid set ID in sets.json.');
        validateSet(set);
      }
      this.state = state;
    } else {
      const id = randomUUID();
      this.commit({ schema: 1, revision: randomUUID(), gameVersion: randomUUID(), activeSetId: id,
        sets: [{ id, ...validateSet(seedSet) }] });
    }
  }

  commit(next) {
    const temporary = `${this.file}.${randomUUID()}.tmp`;
    const fd = openSync(temporary, 'wx', 0o600);
    try { writeFileSync(fd, `${JSON.stringify(next, null, 2)}\n`); fsyncSync(fd); }
    finally { closeSync(fd); }
    renameSync(temporary, this.file);
    const directory = openSync(dirname(this.file), 'r');
    try { fsyncSync(directory); } finally { closeSync(directory); }
    this.state = next;
  }

  catalog() { return structuredClone(this.state); }
  game() {
    const set = this.state.sets.find(set => set.id === this.state.activeSetId);
    return { version: this.state.gameVersion, set: structuredClone(set) };
  }

  mutate(method, id, input) {
    if (input?.expectedRevision !== this.state.revision) {
      throw new InputError('Sets changed in another control panel. Reload sets before saving your changes.', 409);
    }
    const next = structuredClone(this.state);
    let resetGame = false;
    if (method === 'create') {
      if (next.sets.length >= 100) throw new InputError('You can keep up to 100 sets. Delete an unused set first.');
      const set = { id: randomUUID(), ...validateSet(input) };
      next.sets.push(set);
    } else {
      const index = next.sets.findIndex(set => set.id === id);
      if (index < 0) throw new InputError('This set no longer exists. Reload sets to continue.', 404);
      if (method === 'update') {
        const fields = validateSet(input);
        if (JSON.stringify(fields) === JSON.stringify({ name: next.sets[index].name, phrases: next.sets[index].phrases })) {
          return this.catalog();
        }
        next.sets[index] = { id, ...fields };
        resetGame = id === next.activeSetId;
      } else if (method === 'activate') {
        if (id === next.activeSetId) return this.catalog();
        next.activeSetId = id;
        resetGame = true;
      } else if (method === 'delete') {
        if (id === next.activeSetId) throw new InputError('Switch to another set before deleting the active set.');
        next.sets.splice(index, 1);
      } else throw new Error('Unknown mutation.');
    }
    next.revision = randomUUID();
    if (resetGame) next.gameVersion = randomUUID();
    this.commit(next);
    return this.catalog();
  }
}
