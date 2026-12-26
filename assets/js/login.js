import { api, autoLogin } from './core.js?v=9f837cfe01';

// Влиза се само през общия вход id.buladmin.eu. Страницата се показва само след изход или при грешка;
// във всички други случаи човекът отива направо там.
const START = '/api/auth/buladmin/start';
const ERRORS = {
  mfa: 'Не успяхме да изпратим кода за вход. Опитайте отново след малко.',
  inactive: 'Служебният достъп на този профил е спрян. Обърнете се към администратора на портала.',
  exists: 'Имейлът Ви е записан към данни в портала, които не можем да отворим автоматично. Пишете на call@buladmin.eu и ще ги свържем с профила Ви.',
};
const params = new URLSearchParams(location.search);
const error = params.get('error');

function show() {
  document.getElementById('main').hidden = false;
  if (!error) return;
  const box = document.getElementById('login-error');
  if (ERRORS[error]) box.textContent = ERRORS[error];
  box.hidden = false;
}

async function init() {
  const me = await api('/me');
  if (me.authenticated) return location.replace(me.operator ? '/admin.html' : me.client ? '/account.html' : '/register.html');
  if (error || autoLogin.isOff()) return show();
  // Който вече е влязъл в id.buladmin.eu, влиза без въпроси. Връщането с ?sso= спира втори опит.
  location.replace(!params.has('sso') && autoLogin.wanted() ? `${START}?silent=1` : START);
}

init().catch(show);
