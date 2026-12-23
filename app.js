const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const COLS = { todo: 'To do', doing: 'In progress', done: 'Done' };
let token = sessionStorage.getItem('token'), me, socket, current, board, openTask, registering = false, timer;

function toast(msg) {
  // a modal dialog covers the page, so show the message inside it when open
  ($('#modal').open ? $('#modal') : document.body).append($('#toast'));
  $('#toast').textContent = msg;
  clearTimeout(timer); timer = setTimeout(() => $('#toast').textContent = '', 3000);
}
async function api(url, method = 'GET', body) {
  const res = await fetch('/api' + url, { method, body: body && JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token } });
  const data = await res.json();
  if (!res.ok) {
    toast(data.error);
    if (res.status === 401 && me) signOut();
    throw new Error(data.error);
  }
  return data;
}
const values = form => Object.fromEntries(new FormData(form));
function signOut() { sessionStorage.clear(); location.reload(); }

$('#swap').onclick = () => {
  registering = !registering;
  const name = $('#authForm [name=name]');
  name.hidden = !registering; name.required = registering;
  $('#authBtn').textContent = registering ? 'Create account' : 'Log in';
  $('#swap').textContent = registering ? 'Have an account? Log in' : 'New here? Create an account';
};
$('#authForm').onsubmit = async e => {
  e.preventDefault();
  const data = await api(registering ? '/register' : '/login', 'POST', values(e.target));
  token = data.token; sessionStorage.setItem('token', token); start();
};

async function start() {
  try { me = await api('/me'); } catch { $('#auth').hidden = false; return; }
  $('#auth').hidden = true; $('#app').hidden = false;
  $('#me').textContent = 'Hi, ' + me.name;
  socket = io({ auth: { token } });
  socket.on('change', async pid => {
    await loadProjects();
    if (pid !== current) return;
    await loadBoard();
    if (openTask && !board.tasks.some(t => t.id === openTask)) $('#modal').close();
    else if (openTask) loadComments();
  });
  socket.on('note', msg => { toast(msg); loadNotes(); });
  await loadProjects(); loadNotes();
}

async function loadProjects() {
  const list = await api('/projects');
  if (!current && list[0]) { current = list[0].id; loadBoard(); }
  $('#projects').innerHTML = list.map(p => `<button data-id="${p.id}" class="${p.id === current ? 'on' : ''}">${esc(p.name)}</button>`).join('');
  if (!list.length) $('#board').innerHTML = '<div class="panel"><h2>Create your first project</h2><p>Type a name in the box and select Create project.</p></div>';
}
$('#projects').onclick = e => {
  if (!e.target.dataset.id) return;
  current = e.target.dataset.id; loadProjects(); loadBoard();
};
$('#projectForm').onsubmit = async e => {
  e.preventDefault();
  const p = await api('/projects', 'POST', values(e.target));
  e.target.reset(); current = p.id; loadProjects(); loadBoard();
};

const who = uid => board.members.find(m => m.id === uid)?.name || 'Unassigned';
async function loadBoard() {
  board = await api('/projects/' + current);
  const typed = [...document.querySelectorAll('#board input')].map(i => i.value);
  $('#board').innerHTML = `
    <div class="bar"><h2>${esc(board.name)}</h2>${board.members.map(m => `<span class="chip" title="${esc(m.email)}">${esc(m.name)}</span>`).join('')}</div>
    <div class="bar">
      <form id="taskForm" class="row"><input name="title" placeholder="New task" required><button>Add task</button></form>
      <form id="memberForm" class="row"><input name="email" type="email" placeholder="Teammate's email" required><button>Add member</button></form>
    </div>
    <div class="cols">${Object.entries(COLS).map(([key, label]) => `
      <div class="col ${key}" data-status="${key}"><h3>${label} (${board.tasks.filter(t => t.status === key).length})</h3>
      ${board.tasks.filter(t => t.status === key).map(t => `
        <button class="card ${t.priority}" draggable="true" data-id="${t.id}"><strong>${esc(t.title)}</strong>
        <small>${esc(who(t.assignee))}, ${t.priority} priority, ${t.count} comments</small></button>`).join('')}</div>`).join('')}</div>`;
  document.querySelectorAll('#board input').forEach((i, n) => i.value = typed[n] || '');
  $('#taskForm').onsubmit = async e => { e.preventDefault(); await api(`/projects/${current}/tasks`, 'POST', values(e.target)); e.target.reset(); };
  $('#memberForm').onsubmit = async e => { e.preventDefault(); await api(`/projects/${current}/members`, 'POST', values(e.target)); e.target.reset(); toast('Member added'); };
}

// drag and drop between columns
$('#board').ondragstart = e => e.dataTransfer.setData('text', e.target.dataset.id);
$('#board').ondragover = e => e.preventDefault();
$('#board').ondrop = e => {
  e.preventDefault();
  const col = e.target.closest('.col'), tid = e.dataTransfer.getData('text');
  if (col && tid) api('/tasks/' + tid, 'PATCH', { status: col.dataset.status });
};
$('#board').onclick = e => {
  const card = e.target.closest('.card');
  if (card) showTask(board.tasks.find(t => t.id === card.dataset.id));
};

function showTask(t) {
  openTask = t.id;
  const opt = (value, label, selected) => `<option value="${value}" ${value === selected ? 'selected' : ''}>${esc(label)}</option>`;
  $('#modal').innerHTML = `
    <form id="edit" class="stack">
      <input name="title" value="${esc(t.title)}" required>
      <textarea name="desc" rows="3" placeholder="Description">${esc(t.desc)}</textarea>
      <div class="row">
        <select name="status">${Object.entries(COLS).map(([k, v]) => opt(k, v, t.status)).join('')}</select>
        <select name="priority">${['Low', 'Medium', 'High'].map(p => opt(p, p, t.priority)).join('')}</select>
        <select name="assignee">${opt('', 'Unassigned', t.assignee)}${board.members.map(m => opt(m.id, m.name, t.assignee)).join('')}</select>
      </div>
      <div class="row"><button>Save task</button><button type="button" id="del" class="danger">Delete task</button><button type="button" id="close">Close</button></div>
    </form>
    <h3>Comments</h3><div id="comments"></div>
    <form id="say" class="row"><input name="body" placeholder="Write a comment" required><button>Send</button></form>`;
  $('#edit').onsubmit = async e => { e.preventDefault(); await api('/tasks/' + t.id, 'PATCH', values(e.target)); toast('Task saved'); };
  $('#say').onsubmit = async e => { e.preventDefault(); await api(`/tasks/${t.id}/comments`, 'POST', values(e.target)); e.target.reset(); };
  $('#del').onclick = async () => {
    if ($('#del').textContent !== 'Confirm delete') return $('#del').textContent = 'Confirm delete';
    await api('/tasks/' + t.id, 'DELETE'); $('#modal').close();
  };
  $('#close').onclick = () => $('#modal').close();
  $('#modal').showModal(); loadComments();
}
$('#modal').onclose = () => { openTask = null; document.body.append($('#toast')); };
async function loadComments() {
  const list = await api(`/tasks/${openTask}/comments`);
  $('#comments').innerHTML = list.map(c => `<p><strong>${esc(c.name)}</strong>: ${esc(c.body)}</p>`).join('') || '<p>No comments yet.</p>';
}

async function loadNotes() {
  const list = await api('/notes');
  $('#badge').textContent = list.filter(n => !n.read).length || '';
  $('#notes').innerHTML = '<h3>Notifications</h3>' + (list.map(n => `<p>${esc(n.message)}<br><small>${new Date(n.at).toLocaleString()}</small></p>`).join('') || '<p>Nothing new.</p>');
}
$('#bell').onclick = async () => {
  $('#notes').hidden = !$('#notes').hidden;
  if (!$('#notes').hidden) { await api('/notes/read', 'POST'); $('#badge').textContent = ''; }
};
$('#logout').onclick = async () => { await api('/logout', 'POST'); signOut(); };
start();
