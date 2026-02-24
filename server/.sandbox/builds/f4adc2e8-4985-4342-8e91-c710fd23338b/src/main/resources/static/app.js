const { createApp, reactive } = Vue;

createApp({
  setup() {
    const state = reactive({
      email: 'admin@example.com',
      password: 'admin123',
      token: localStorage.getItem('token') || '',
      message: '미로그인',
      result: '',
    });

    const login = async () => {
      try {
        const { data } = await axios.post('/api/login', {
          email: state.email,
          password: state.password,
        });
        state.token = data.token || '';
        localStorage.setItem('token', state.token);
        state.message = '로그인 성공';
        state.result = JSON.stringify(data, null, 2);
      } catch (error) {
        state.token = '';
        localStorage.removeItem('token');
        state.message = '로그인 실패';
        state.result = error?.response?.data?.message || '로그인 실패';
      }
    };

    const me = async () => {
      try {
        const { data } = await axios.get('/api/me', {
          headers: { Authorization: 'Bearer ' + state.token },
        });
        state.message = '내 정보 조회 성공';
        state.result = JSON.stringify(data, null, 2);
      } catch (error) {
        state.message = '내 정보 조회 실패';
        state.result = error?.response?.data?.message || '인증 실패';
      }
    };

    return { state, login, me };
  },
  template: '<main class="app-wrap">\n' +
    '  <h1>Spring Login Demo</h1>\n' +
    '  <div class="field">\n' +
    '    <label>이메일</label>\n' +
    '    <input v-model="state.email" />\n' +
    '  </div>\n' +
    '  <div class="field">\n' +
    '    <label>비밀번호</label>\n' +
    '    <input type="password" v-model="state.password" />\n' +
    '  </div>\n' +
    '  <div class="actions">\n' +
    '    <button @click="login">로그인</button>\n' +
    '    <button @click="me" :disabled="!state.token">내 정보</button>\n' +
    '  </div>\n' +
    '  <p>{{ state.message }}</p>\n' +
    '  <p>샘플 계정: admin@example.com / admin123</p>\n' +
    '  <pre>{{ state.result }}</pre>\n' +
    '</main>\n',
}).mount('#app');
