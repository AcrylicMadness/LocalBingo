import { CACHE_KEY, freshCache, validCache, winningLines } from './game-core.mjs';

const board = document.querySelector('#board');
const title = document.querySelector('#set-name');
const notice = document.querySelector('#notice');
const saveStatus = document.querySelector('#save-status');
const newBoard = document.querySelector('#new-board');
const dialog = document.querySelector('#new-board-dialog');
let state = null;
let syncing = false;
let storageWorks = true;
let connected = false;

function readCache() {
  try { return JSON.parse(localStorage.getItem(CACHE_KEY)); }
  catch { return null; }
}

function announce(message, error = false) {
  notice.textContent = message;
  notice.classList.toggle('error', error);
  notice.hidden = !message;
}

function persist() {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(state)); storageWorks = true; }
  catch { storageWorks = false; }
  saveStatus.textContent = storageWorks ? 'Saved in this browser.' : 'Browser storage is unavailable. Keep this tab open to keep your board.';
}

function render() {
  if (!state) return;
  title.textContent = state.game.set.name;
  document.title = `${state.game.set.name} · Local Bingo`;
  board.replaceChildren(...state.board.map((phrase, index) => {
    const square = document.createElement('button');
    square.type = 'button';
    square.className = 'square';
    square.dataset.index = index;
    square.setAttribute('aria-pressed', String(state.selected[index]));
    if (index === 12) {
      square.classList.add('free');
      square.disabled = true;
      square.setAttribute('aria-label', 'Free, always marked');
      const star = document.createElement('span');
      star.className = 'free-star';
      star.setAttribute('aria-hidden', 'true');
      star.textContent = '✦';
      square.append(star, document.createTextNode('Free'));
    } else square.textContent = phrase;
    return square;
  }));
  board.setAttribute('aria-busy', 'false');
  newBoard.disabled = false;
  updateMarks();
}

function updateMarks() {
  const lines = winningLines(state.selected);
  const winning = new Set(lines.flat());
  for (const [index, square] of [...board.children].entries()) {
    square.setAttribute('aria-pressed', String(state.selected[index]));
    square.classList.toggle('winning', winning.has(index));
  }
  const marked = state.selected.filter(Boolean).length - 1;
  document.querySelector('#progress').textContent = `${marked} of 24 marked + Free`;
  document.querySelector('#bingo-status').textContent = lines.length ? `Bingo! ${lines.length} completed ${lines.length === 1 ? 'line' : 'lines'}` : '';
}

board.addEventListener('click', event => {
  const square = event.target.closest('button[data-index]');
  if (!square || !state) return;
  const index = Number(square.dataset.index);
  if (index === 12) return;
  // Read the latest marks first, so two open tabs don't overwrite one another.
  const latest = readCache();
  if (validCache(latest, state.game) && JSON.stringify(latest.board) === JSON.stringify(state.board)) state = latest;
  else if (validCache(latest) && latest.game.version !== state.game.version) {
    state = latest;
    render();
    announce('The active set changed. Your new board is ready.');
    void sync();
    return;
  } else if (validCache(latest, state.game)) {
    state = latest;
    render();
    announce('A new board was dealt in another tab.');
    return;
  }
  state.selected[index] = !state.selected[index];
  persist();
  updateMarks();
});

newBoard.addEventListener('click', () => dialog.showModal());
dialog.addEventListener('close', () => {
  if (dialog.returnValue !== 'confirm' || !state) return;
  state = freshCache(state.game);
  persist();
  render();
  if (connected) announce('A fresh board, just for you.');
});

async function sync() {
  if (syncing) return;
  syncing = true;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);
  try {
    const response = await fetch('/api/game', { cache: 'no-store', signal: controller.signal });
    if (!response.ok) throw new Error('Could not load the active set.');
    const game = await response.json();
    const previousVersion = state?.game.version;
    const latest = readCache();
    const wasDisconnected = !connected;
    connected = true;
    if (!state || state.game.version !== game.version) {
      state = validCache(latest, game) ? { ...latest, game } : freshCache(game);
      persist();
      render();
      if (previousVersion && previousVersion !== game.version) announce('The active set was changed or updated. Here’s your fresh board.');
      else announce('');
    } else if (wasDisconnected) announce('Connected. Your board is up to date.');
  } catch {
    connected = false;
    if (state) announce('Connection lost. Keep playing; set changes will sync when the server is back.', true);
    else {
      title.textContent = 'Your board is on its way';
      announce('Cannot reach the Bingo server. Check your connection; we’ll keep trying.', true);
    }
  } finally { clearTimeout(timeout); syncing = false; }
}

window.addEventListener('storage', event => {
  if (event.key !== CACHE_KEY) return;
  const latest = readCache();
  if (validCache(latest)) {
    const changed = state?.game.version !== latest.game.version;
    state = latest;
    render();
    saveStatus.textContent = 'Saved in this browser.';
    if (changed) announce('The active set changed. Your new board is ready.');
  }
});
window.addEventListener('focus', () => void sync());
window.addEventListener('online', () => void sync());
document.addEventListener('visibilitychange', () => { if (!document.hidden) void sync(); });
setInterval(() => { if (!document.hidden) void sync(); }, 5000);

const saved = readCache();
if (validCache(saved)) { state = saved; render(); saveStatus.textContent = 'Saved board restored.'; }
void sync();
