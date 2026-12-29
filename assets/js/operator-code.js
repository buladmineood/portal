// Втора стъпка за операторите без код от телефона в общия вход: код по служебния имейл.
import { api, h, showError, showFieldErrors } from './core.js?v=0dedcd02ab';

const form = document.getElementById('mfa-form');
const alert = document.getElementById('mfa-alert');
if (location.hash !== '#mfa') location.replace('/vhod.html');
else form.elements.code.focus();

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  alert.replaceChildren();
  const button = document.getElementById('mfa-submit');
  button.disabled = true;
  try {
    await api('/auth/operator-mfa', { method: 'POST', body: { code: form.elements.code.value.trim() } });
    location.replace('/admin.html');
  } catch (err) {
    showFieldErrors(form, err.fields);
    showError(alert, err.message);
    if (err.status === 401) form.elements.code.disabled = true;
    button.disabled = false;
  }
});

// Шестте цифри изпращат формата сами, без натискане на бутон.
form.elements.code.addEventListener('input', (event) => {
  event.target.value = event.target.value.replace(/\D/g, '').slice(0, 6);
  if (event.target.value.length === 6) form.requestSubmit();
});

document.getElementById('mfa-resend').addEventListener('click', async (event) => {
  alert.replaceChildren();
  event.target.disabled = true;
  try {
    await api('/auth/operator-mfa/resend', { method: 'POST' });
    alert.replaceChildren(h('div', { class: 'alert alert--ok', role: 'status' }, 'Изпратихме нов код. Предишният вече не важи.'));
  } catch (err) {
    showError(alert, err.message);
  }
  setTimeout(() => { event.target.disabled = false; }, 60_000);
});
