const express = require('express'), http = require('http'), fs = require('fs'), path = require('path');
const crypto = require('crypto');
const { Server } = require('socket.io');

const app = express(), server = http.createServer(app), io = new Server(server);
const FILE = path.join(__dirname, 'data.json');
let db = { users: [], sessions: {}, projects: [], tasks: [], comments: [], notes: [] };
if (fs.existsSync(FILE)) db = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const save = () => fs.writeFileSync(FILE, JSON.stringify(db));
const id = () => crypto.randomUUID();
const text = (v, max = 100) => String(v || '').trim().slice(0, max);
const fail = (msg, code = 400) => { throw Object.assign(new Error(msg), { status: code }); };
const hash = (pw, salt) => crypto.scryptSync(pw, salt, 64).toString('hex');
const pub = u => ({ id: u.id, name: u.name, email: u.email });

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

function login(user) {
  const token = crypto.randomBytes(32).toString('hex');
  db.sessions[token] = user.id; save();
  return { token, user: pub(user) };
}
app.post('/api/register', (req, res) => {
  const name = text(req.body.name, 40), email = text(req.body.email).toLowerCase(), pw = String(req.body.password || '');
  if (!name || !email.includes('@') || pw.length < 6) fail('Enter a name, a valid email and a password of 6+ characters');
  if (db.users.some(u => u.email === email)) fail('This email is already registered');
  const salt = crypto.randomBytes(16).toString('hex');
  const user = { id: id(), name, email, salt, hash: hash(pw, salt) };
  db.users.push(user);
  res.json(login(user));
});
app.post('/api/login', (req, res) => {
  const user = db.users.find(u => u.email === text(req.body.email).toLowerCase());
  const pw = String(req.body.password || '');
  if (!user || !crypto.timingSafeEqual(Buffer.from(hash(pw, user.salt)), Buffer.from(user.hash))) fail('Wrong email or password', 401);
  res.json(login(user));
});

// Everything below needs a logged-in user
app.use('/api', (req, res, next) => {
  req.token = (req.headers.authorization || '').replace('Bearer ', '');
  req.user = db.users.find(u => u.id === db.sessions[req.token]);
  req.user ? next() : res.status(401).json({ error: 'Please log in again' });
});

const project = (pid, user) => db.projects.find(p => p.id === pid && p.members.includes(user.id)) || fail('Project not found', 404);
const task = (tid, user) => {
  const t = db.tasks.find(x => x.id === tid) || fail('Task not found', 404);
  project(t.projectId, user);
  return t;
};
const changed = p => { save(); p.members.forEach(m => io.to(m).emit('change', p.id)); };
function notify(userId, from, message) {
  if (!userId || userId === from) return;
  db.notes.push({ id: id(), userId, message, read: false, at: Date.now() });
  save(); io.to(userId).emit('note', message);
}

app.get('/api/me', (req, res) => res.json(pub(req.user)));
app.post('/api/logout', (req, res) => { delete db.sessions[req.token]; save(); res.json({}); });
app.get('/api/projects', (req, res) => res.json(db.projects.filter(p => p.members.includes(req.user.id))));
app.post('/api/projects', (req, res) => {
  const p = { id: id(), name: text(req.body.name, 60) || fail('Project name is required'), owner: req.user.id, members: [req.user.id] };
  db.projects.push(p); changed(p); res.json(p);
});
app.get('/api/projects/:id', (req, res) => {
  const p = project(req.params.id, req.user);
  res.json({ ...p,
    members: db.users.filter(u => p.members.includes(u.id)).map(pub),
    tasks: db.tasks.filter(t => t.projectId === p.id).map(t => ({ ...t, count: db.comments.filter(c => c.taskId === t.id).length })) });
});
app.post('/api/projects/:id/members', (req, res) => {
  const p = project(req.params.id, req.user);
  const u = db.users.find(x => x.email === text(req.body.email).toLowerCase()) || fail('No account with this email. Ask them to register first');
  if (!p.members.includes(u.id)) {
    p.members.push(u.id);
    notify(u.id, req.user.id, `${req.user.name} added you to ${p.name}`);
    changed(p);
  }
  res.json({});
});

function apply(t, body, p, user) {
  const before = t.assignee;
  if ('title' in body) t.title = text(body.title) || fail('Task title is required');
  if ('desc' in body) t.desc = text(body.desc, 1000);
  if (['todo', 'doing', 'done'].includes(body.status)) t.status = body.status;
  if (['Low', 'Medium', 'High'].includes(body.priority)) t.priority = body.priority;
  if ('assignee' in body) t.assignee = p.members.includes(body.assignee) ? body.assignee : '';
  if (t.assignee !== before) notify(t.assignee, user.id, `${user.name} assigned you "${t.title}"`);
}
app.post('/api/projects/:id/tasks', (req, res) => {
  const p = project(req.params.id, req.user);
  if (!text(req.body.title)) fail('Task title is required');
  const t = { id: id(), projectId: p.id, title: '', desc: '', status: 'todo', priority: 'Medium', assignee: '' };
  apply(t, req.body, p, req.user);
  db.tasks.push(t); changed(p); res.json(t);
});
app.patch('/api/tasks/:id', (req, res) => {
  const t = task(req.params.id, req.user), p = project(t.projectId, req.user);
  apply(t, req.body, p, req.user); changed(p); res.json(t);
});
app.delete('/api/tasks/:id', (req, res) => {
  const t = task(req.params.id, req.user), p = project(t.projectId, req.user);
  db.tasks = db.tasks.filter(x => x !== t);
  db.comments = db.comments.filter(c => c.taskId !== t.id);
  changed(p); res.json({});
});
app.get('/api/tasks/:id/comments', (req, res) => {
  task(req.params.id, req.user);
  res.json(db.comments.filter(c => c.taskId === req.params.id));
});
app.post('/api/tasks/:id/comments', (req, res) => {
  const t = task(req.params.id, req.user), p = project(t.projectId, req.user);
  const body = text(req.body.body, 500) || fail('Write a comment first');
  db.comments.push({ id: id(), taskId: t.id, name: req.user.name, body, at: Date.now() });
  // notify all other project members
  p.members.forEach(m => notify(m, req.user.id, `${req.user.name} commented on "${t.title}"`));
  changed(p); res.json({});
});
app.get('/api/notes', (req, res) => res.json(db.notes.filter(n => n.userId === req.user.id).slice(-20).reverse()));
app.post('/api/notes/read', (req, res) => {
  db.notes.forEach(n => { if (n.userId === req.user.id) n.read = true; }); save(); res.json({});
});
app.use((err, req, res, next) => res.status(err.status || 500).json({ error: err.message }));

io.use((socket, next) => {
  socket.userId = db.sessions[socket.handshake.auth.token];
  next(socket.userId ? undefined : new Error('unauthorized'));
});
io.on('connection', s => s.join(s.userId));

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`TaskFlow running at http://localhost:${PORT}`));
