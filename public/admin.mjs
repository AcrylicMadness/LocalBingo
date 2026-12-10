const $ = selector => document.querySelector(selector);
const nameField = $('#set-title');
const phrasesField = $('#phrases');
const form = $('#set-form');
const status = $('#admin-status');
const confirmation = $('#confirmation');
let catalog = null;
let editingId = null;
let baseline = '';
let busy = false;

function phrases() { return phrasesField.value.split(/\r?\n/).map(line => line.trim()).filter(Boolean); }
function values() { return { name: nameField.value.trim(), phrases: phrases() }; }
function dirty() { return JSON.stringify(values()) !== baseline; }
function notify(message, error = false) {
  status.textContent = message;
  status.hidden = !message;
  status.classList.toggle('error', error);
}

function confirmAction(title, message, action) {
  $('#confirmation-title').textContent = title;
  $('#confirmation-message').textContent = message;
  $('#confirmation-action').textContent = action;
  confirmation.showModal();
  return new Promise(resolve => confirmation.addEventListener('close', () => resolve(confirmation.returnValue === 'confirm'), { once: true }));
}

async function mayDiscard() {
  return !dirty() || await confirmAction('Discard unsaved changes?', 'Your edits have not been saved.', 'Discard changes');
}

function validation() {
  const input = values();
  const unique = new Set(input.phrases.map(phrase => phrase.toLowerCase()));
  $('#phrase-count').textContent = `${unique.size} unique / 24 minimum`;
  let error = '';
  if (!input.name) error = 'Give this set a name.';
  else if (input.phrases.some(phrase => phrase.length > 160)) error = 'Keep every phrase to 160 characters or fewer.';
  else if (unique.has('free')) error = 'Remove “Free”; the center square is included automatically.';
  else if (unique.size !== input.phrases.length) error = 'Remove duplicate phrases.';
  else if (input.phrases.length < 24) error = `Add ${24 - input.phrases.length} more ${input.phrases.length === 23 ? 'phrase' : 'phrases'} to fill a board.`;
  else if (input.phrases.length > 500) error = 'Keep this set to 500 phrases or fewer.';
  $('#validation').textContent = error;
  $('#save').disabled = busy || !catalog || Boolean(error) || !dirty();
  $('#activate').disabled = busy || dirty();
  $('#delete').disabled = busy;
  return !error;
}

function renderList() {
  $('#set-list').replaceChildren(...catalog.sets.map(set => {
    const button = document.createElement('button');
    button.className = 'set-option';
    button.type = 'button';
    button.disabled = busy;
    button.setAttribute('aria-pressed', String(set.id === editingId));
    const name = document.createElement('span');
    name.className = 'set-option-name';
    name.textContent = set.name;
    const detail = document.createElement('span');
    detail.className = `set-option-detail${set.id === catalog.activeSetId ? ' active' : ''}`;
    detail.textContent = `${set.phrases.length} phrases${set.id === catalog.activeSetId ? ' · Active' : ''}`;
    button.append(name, detail);
    button.addEventListener('click', async () => {
      if (set.id === editingId || busy || !(await mayDiscard())) return;
      openEditor(set.id);
      notify('');
    });
    return button;
  }));
}

function openEditor(id) {
  editingId = id;
  const set = catalog.sets.find(set => set.id === id);
  const active = Boolean(set && id === catalog.activeSetId);
  nameField.value = set?.name || '';
  phrasesField.value = set?.phrases.join('\n') || '';
  nameField.disabled = false;
  phrasesField.disabled = false;
  baseline = JSON.stringify(values());
  $('#editor-title').textContent = set ? 'Edit set' : 'Create a set';
  $('#active-badge').hidden = !active;
  $('#editor-help').textContent = active ? 'Saving changes here will reset everyone’s board.' : set ? 'Save your edits before making this set active.' : 'Create your set, then make it active when you’re ready.';
  $('#save').textContent = set ? 'Save changes' : 'Create set';
  $('#activate').hidden = !set || active;
  $('#delete').hidden = !set || active;
  $('#create-set').disabled = false;
  renderList();
  validation();
}

function setBusy(value) {
  busy = value;
  nameField.disabled = value || !catalog;
  phrasesField.disabled = value || !catalog;
  $('#create-set').disabled = value || !catalog;
  $('#reload').disabled = value;
  if (catalog) renderList();
  validation();
}

async function request(path, method = 'GET', body) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(path, { method, cache: 'no-store', signal: controller.signal,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify({ ...body, expectedRevision: catalog?.revision }) : undefined });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'The server could not save this change.');
    return data;
  } finally { clearTimeout(timeout); }
}

function reportError(error) {
  notify(error.name === 'AbortError' || error instanceof TypeError ? 'Cannot reach the server. Your edits are still here. Try again when connected.' : error.message, true);
}

async function load(initial = false) {
  if (busy || (!initial && !(await mayDiscard()))) return;
  setBusy(true);
  try {
    catalog = await request('/api/sets');
    const id = catalog.sets.some(set => set.id === editingId) ? editingId : catalog.activeSetId;
    openEditor(id);
    notify(initial ? '' : 'Sets reloaded.');
  } catch (error) { reportError(error); }
  finally { setBusy(false); }
}

form.addEventListener('input', validation);
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (busy || !catalog || !validation() || !dirty()) return;
  if (editingId === catalog.activeSetId && !(await confirmAction('Update the active set?', 'Saving these changes will replace every player’s board and clear their marks.', 'Save and reset boards'))) return;
  const input = values();
  const existing = new Set(catalog.sets.map(set => set.id));
  const creating = !editingId;
  setBusy(true);
  try {
    catalog = await request(creating ? '/api/sets' : `/api/sets/${editingId}`, creating ? 'POST' : 'PATCH', input);
    const id = creating ? catalog.sets.find(set => !existing.has(set.id)).id : editingId;
    const wasActive = id === catalog.activeSetId;
    openEditor(id);
    notify(creating ? 'Set created. Choose “Make active” to start playing it.' : wasActive ? 'Changes saved. Everyone will get a fresh board.' : 'Changes saved.');
  } catch (error) { reportError(error); }
  finally { setBusy(false); }
});

$('#activate').addEventListener('click', async () => {
  if (busy || !catalog || !editingId || dirty()) return;
  const set = catalog.sets.find(set => set.id === editingId);
  if (!(await confirmAction('Switch the active set?', `“${set.name}” will be active for everyone. All players will get a fresh board.`, 'Switch set'))) return;
  setBusy(true);
  try {
    catalog = await request('/api/active', 'POST', { setId: editingId });
    openEditor(editingId);
    notify('Active set switched. Everyone will get a fresh board.');
  } catch (error) { reportError(error); }
  finally { setBusy(false); }
});

$('#delete').addEventListener('click', async () => {
  if (busy || !catalog || !editingId) return;
  const set = catalog.sets.find(set => set.id === editingId);
  if (!(await confirmAction('Delete this set?', `“${set.name}” and its saved phrases will be deleted.`, 'Delete set'))) return;
  setBusy(true);
  try {
    catalog = await request(`/api/sets/${editingId}`, 'DELETE', {});
    openEditor(catalog.activeSetId);
    notify('Set deleted.');
  } catch (error) { reportError(error); }
  finally { setBusy(false); }
});

$('#create-set').addEventListener('click', async () => {
  if (busy || !(await mayDiscard())) return;
  openEditor(null);
  notify('');
  nameField.focus();
});
$('#reload').addEventListener('click', () => void load());
window.addEventListener('beforeunload', event => { if (catalog && dirty()) { event.preventDefault(); event.returnValue = ''; } });
void load(true);
