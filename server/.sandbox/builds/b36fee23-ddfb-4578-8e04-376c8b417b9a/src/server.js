const express = require('express');
const cors = require('cors');
const path = require('path');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3002;

app.use(cors());
app.use(express.json());

const publicDir = path.join(__dirname, '..', 'public');
app.use(express.static(publicDir));

const users = [{
  email: 'admin@example.com',
  password: 'admin123',
  name: '관리자'
}];

const sessions = new Map();

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'login-demo', time: new Date().toISOString() });
});

app.post('/api/login', (req, res) => {
  const { email, password } = req.body || {};
  const user = users.find((u) => u.email === email && u.password === password);
  if (!user) {
    return res.status(401).json({ ok: false, message: '인증 실패' });
  }

  const token = crypto.randomBytes(16).toString('hex');
  sessions.set(token, { email: user.email, name: user.name, createdAt: Date.now() });
  res.json({ ok: true, token, user: { email: user.email, name: user.name } });
});

app.get('/api/me', (req, res) => {
  const auth = String(req.headers.authorization || '');
  const token = auth.startsWith('Bearer ') ? auth.substring(7) : '';
  const session = sessions.get(token);
  if (!session) {
    return res.status(401).json({ ok: false, message: '유효하지 않은 토큰' });
  }

  res.json({ ok: true, user: { email: session.email, name: session.name } });
});

app.post('/api/logout', (req, res) => {
  const auth = String(req.headers.authorization || '');
  const token = auth.startsWith('Bearer ') ? auth.substring(7) : '';
  if (token) sessions.delete(token);
  res.json({ ok: true, message: '로그아웃' });
});

app.get('*', (_req, res) => {
  res.sendFile(path.join(publicDir, 'index.html'));
});

app.listen(PORT, () => {
  console.log(`server listening on http://localhost:${PORT}`);
});
