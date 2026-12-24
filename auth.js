/*
 * Вход по роли. Сессия хранится в sessionStorage: действует в текущей вкладке
 * до её закрытия. Модуль работает и на главной (окно входа), и в app.html
 * (чтение роли и выход).
 */
(function () {
  'use strict';

  var KEY = 'kiberone_session';
  var ROLES = ['viewer', 'manager', 'admin'];
  var ROLE_LABELS = { viewer: 'Гость', manager: 'Менеджер', admin: 'Администратор' };

  function getSession() {
    try {
      var raw = window.sessionStorage.getItem(KEY);
      if (!raw) return null;
      var s = JSON.parse(raw);
      return s && ROLES.indexOf(s.role) !== -1 ? s : null;
    } catch (err) {
      return null;
    }
  }

  function login(role) {
    if (ROLES.indexOf(role) === -1) throw new Error('Неизвестная роль: ' + role);
    window.sessionStorage.setItem(KEY, JSON.stringify({ role: role, at: new Date().toISOString() }));
    return getSession();
  }

  function logout() {
    window.sessionStorage.removeItem(KEY);
  }

  var api = { KEY: KEY, ROLES: ROLES, ROLE_LABELS: ROLE_LABELS, getSession: getSession, login: login, logout: logout };
  window.KiberAuth = api;

  // ---- Логика главной страницы -------------------------------------------
  var dialog = document.getElementById('authDialog');
  if (!dialog) return; // мы в app.html

  var form = document.getElementById('authForm');
  var errorBox = document.getElementById('authError');
  var loginBtn = document.querySelector('[data-open-auth]');
  var appBtns = document.querySelectorAll('[data-open-app]');
  var pendingTarget = null; // куда перейти после входа

  function refreshHeader() {
    var s = getSession();
    if (!loginBtn) return;
    loginBtn.textContent = s ? 'Выйти' : 'Войти';
    loginBtn.setAttribute('data-logged-in', s ? 'true' : 'false');
  }

  function openDialog(target) {
    pendingTarget = target || null;
    errorBox.textContent = '';
    var s = getSession();
    if (s) {
      var radio = form.querySelector('input[name="role"][value="' + s.role + '"]');
      if (radio) radio.checked = true;
    }
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }

  function closeDialog() {
    if (typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
  }

  if (loginBtn) {
    loginBtn.addEventListener('click', function () {
      if (getSession()) {
        // Кнопка работает как «Выйти», если вход уже выполнен
        logout();
        refreshHeader();
        return;
      }
      openDialog('app.html');
    });
  }

  Array.prototype.forEach.call(appBtns, function (btn) {
    btn.addEventListener('click', function () {
      if (getSession()) {
        window.location.href = 'app.html';
      } else {
        openDialog('app.html');
      }
    });
  });

  document.getElementById('authClose').addEventListener('click', closeDialog);
  dialog.addEventListener('click', function (e) {
    // Клик по фону (вне содержимого диалога) закрывает окно
    if (e.target === dialog) closeDialog();
  });

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var checked = form.querySelector('input[name="role"]:checked');
    if (!checked || ROLES.indexOf(checked.value) === -1) {
      errorBox.textContent = 'Выберите роль для входа';
      return;
    }
    login(checked.value);
    closeDialog();
    refreshHeader();
    window.location.href = pendingTarget || 'app.html';
  });

  refreshHeader();
})();
