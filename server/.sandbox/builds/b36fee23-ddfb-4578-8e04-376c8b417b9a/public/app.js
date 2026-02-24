const $ = (selector) => document.querySelector(selector);

const statusEl = $('#status');
const resultEl = $('#result');
const whoamiBtn = $('#whoami');
let token = localStorage.getItem('token') || '';

const setStatus = (message, data) => {
  statusEl.textContent = `상태: ${message}`;
  resultEl.textContent = data ? JSON.stringify(data, null, 2) : '';
};

const syncButton = () => {
  whoamiBtn.disabled = !token;
};

syncButton();

document.getElementById('login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const formData = new FormData(event.currentTarget);
  const email = formData.get('email');
  const password = formData.get('password');

  try {
    const response = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const data = await response.json();
    if (!response.ok || !data.ok) {
      throw new Error(data.message || '로그인 실패');
    }
    token = data.token;
    localStorage.setItem('token', token);
    syncButton();
    setStatus(`로그인 성공 (${data.user.name})`, data);
  } catch (error) {
    token = '';
    localStorage.removeItem('token');
    syncButton();
    setStatus('로그인 실패', { error: String(error) });
  }
});

whoamiBtn.addEventListener('click', async () => {
  if (!token) return;
  try {
    const response = await fetch('/api/me', {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    const data = await response.json();
    if (!response.ok || !data.ok) {
      throw new Error(data.message || '조회 실패');
    }
    setStatus('조회 성공', data);
  } catch (error) {
    setStatus('조회 실패', { error: String(error) });
  }
});
