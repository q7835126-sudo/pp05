/*
 * Интерфейс учёта заказов KiberOne. Использует KiberDB и KiberBiz.
 */
(function () {
  'use strict';

  var DB = window.KiberDB;
  var BIZ = window.KiberBiz;

  var db = new DB.Database();
  db.seed();

  var state = {
    role: null,
    tab: 'orders',
    orderSort: { key: 'id', dir: 'asc' },
    editingClient: null,
    editingProduct: null
  };

  var $ = function (id) { return document.getElementById(id); };
  var $$ = function (sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); };

  function esc(v) {
    return String(v === null || v === undefined ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // ---- Сообщения и ошибки ---------------------------------------------------
  function alertMsg(text, type) {
    var box = $('alertBox');
    box.textContent = text;
    box.className = 'app-alert full ' + (type === 'error' ? 'is-error' : 'is-ok');
    box.hidden = false;
    clearTimeout(alertMsg._t);
    alertMsg._t = setTimeout(function () { box.hidden = true; }, 4000);
  }

  function handle(fn, okText) {
    try {
      var result = fn();
      if (okText) alertMsg(okText, 'ok');
      return result;
    } catch (err) {
      if (err && err.name === 'BizError') {
        alertMsg(err.message, 'error');
      } else if (err && err.name === 'DBError') {
        alertMsg('Ошибка данных: ' + err.message, 'error');
      } else {
        alertMsg('Непредвиденная ошибка: ' + (err && err.message), 'error');
        console.error(err);
      }
      return null;
    }
  }

  function showFieldErrors(form, errors) {
    $$('#' + form.id + ' .form-field').forEach(function (wrap) {
      var field = wrap.getAttribute('data-field');
      var msg = errors && errors[field];
      wrap.classList.toggle('has-error', !!msg);
      wrap.querySelector('.field-error').textContent = msg || '';
    });
  }

  function formValues(form) {
    var out = {};
    $$('#' + form.id + ' [name]').forEach(function (el) { out[el.name] = el.value; });
    return out;
  }

  // ---- Права: скрываем недоступные действия --------------------------------
  function applyRole() {
    $$('[data-need]').forEach(function (el) {
      el.hidden = !BIZ.can(state.role, el.getAttribute('data-need'));
    });
    $$('.app-role-note').forEach(function (n) { n.remove(); });
  }

  function can(action) { return BIZ.can(state.role, action); }

  // ---- Заказы ---------------------------------------------------------------
  function fillOrderSelects() {
    var clients = db.table('clients').all().sort(function (a, b) { return a.name.localeCompare(b.name, 'ru'); });
    var products = db.table('products').all().sort(function (a, b) { return a.title.localeCompare(b.title, 'ru'); });
    $('o-client').innerHTML = '<option value="">— выберите —</option>' + clients.map(function (c) {
      return '<option value="' + c.id + '">' + esc(c.name) + '</option>';
    }).join('');
    $('o-product').innerHTML = '<option value="">— выберите —</option>' + products.map(function (p) {
      return '<option value="' + p.id + '">' + esc(p.title) + ' (' + BIZ.formatRub(p.price) + ')</option>';
    }).join('');
  }

  function actionButtons(order) {
    if (!can('order.status')) return '<span class="app-muted">только просмотр</span>';
    var next = BIZ.allowedNextStatuses(order.status);
    if (!next.length) return '<span class="app-muted">нет действий</span>';
    return next.map(function (s) {
      var label = BIZ.STATUSES[s].label;
      var cls = s === 'cancelled' ? 'btn-soft' : 'btn-dark';
      return '<button class="btn ' + cls + ' app-btn-xs" type="button" data-status="' + s + '" data-order="' + order.id + '">' + esc(label) + '</button>';
    }).join(' ');
  }

  function renderOrders() {
    var q = $('orderSearch').value;
    var status = $('orderStatus').value;
    var rows = BIZ.filterAndSort(BIZ.orderRows(db), {
      query: q, status: status, sortKey: state.orderSort.key, sortDir: state.orderSort.dir
    });
    $('ordersTable').querySelector('tbody').innerHTML = rows.map(function (r) {
      return '<tr>' +
        '<td>' + r.id + '</td>' +
        '<td>' + esc(r.client) + '</td>' +
        '<td>' + esc(r.product) + (r.comment ? '<div class="app-muted">' + esc(r.comment) + '</div>' : '') + '</td>' +
        '<td>' + r.quantity + '</td>' +
        '<td>' + BIZ.formatRub(r.sum) + '</td>' +
        '<td><span class="app-badge app-badge-' + r.status + '">' + esc(r.statusLabel) + '</span></td>' +
        '<td class="app-actions">' + actionButtons(r) + '</td>' +
        '</tr>';
    }).join('');
    $('ordersEmpty').hidden = rows.length > 0;
  }

  function openOrderForm() {
    fillOrderSelects();
    $('orderForm').reset();
    showFieldErrors($('orderForm'), {});
    $('orderForm').hidden = false;
    $('o-client').focus();
  }

  function submitOrder(e) {
    e.preventDefault();
    var form = $('orderForm');
    var values = formValues(form);
    try {
      BIZ.createOrder(db, state.role, values);
      showFieldErrors(form, {});
      form.hidden = true;
      renderAll();
      alertMsg('Заказ создан. Статус: «Новый».', 'ok');
    } catch (err) {
      if (err.name === 'BizError' && err.fields && Object.keys(err.fields).length) {
        showFieldErrors(form, err.fields);
      } else {
        handle(function () { throw err; });
      }
    }
  }

  function onStatusClick(e) {
    var btn = e.target.closest('[data-status]');
    if (!btn) return;
    var id = Number(btn.getAttribute('data-order'));
    var status = btn.getAttribute('data-status');
    if (status === 'cancelled' && !window.confirm('Отменить заказ №' + id + '?')) return;
    handle(function () { BIZ.changeOrderStatus(db, state.role, id, status); }, 'Статус заказа №' + id + ' изменён.');
    renderAll();
  }

  // ---- Клиенты --------------------------------------------------------------
  function renderClients() {
    var q = String($('clientSearch').value || '').trim().toLowerCase();
    var rows = db.table('clients').all().filter(function (c) {
      if (!q) return true;
      return (c.name + ' ' + c.email + ' ' + (c.company || '')).toLowerCase().indexOf(q) !== -1;
    });
    $('clientsTable').querySelector('tbody').innerHTML = rows.map(function (c) {
      var actions = '';
      if (can('client.write')) actions += '<button class="btn btn-soft app-btn-xs" type="button" data-edit-client="' + c.id + '">Изменить</button> ';
      if (can('delete')) actions += '<button class="btn btn-soft app-btn-xs" type="button" data-del="clients" data-id="' + c.id + '">Удалить</button>';
      return '<tr><td>' + c.id + '</td><td>' + esc(c.name) + '</td><td>' + esc(c.email) +
        '</td><td>' + esc(c.phone) + '</td><td>' + esc(c.company || '—') +
        '</td><td class="app-actions">' + (actions || '<span class="app-muted">только просмотр</span>') + '</td></tr>';
    }).join('');
    $('clientsEmpty').hidden = rows.length > 0;
  }

  function openClientForm(id) {
    var form = $('clientForm');
    showFieldErrors(form, {});
    state.editingClient = id || null;
    if (id) {
      var c = db.table('clients').get(id);
      $('clientFormTitle').textContent = 'Изменение клиента №' + id;
      $('c-id').value = id;
      $('c-name').value = c.name;
      $('c-email').value = c.email;
      $('c-phone').value = c.phone;
      $('c-company').value = c.company || '';
    } else {
      form.reset();
      $('clientFormTitle').textContent = 'Новый клиент';
      $('c-id').value = '';
    }
    form.hidden = false;
    $('c-name').focus();
  }

  function submitClient(e) {
    e.preventDefault();
    var form = $('clientForm');
    var values = formValues(form);
    try {
      BIZ.saveClient(db, state.role, values, state.editingClient);
      form.hidden = true;
      state.editingClient = null;
      renderAll();
      alertMsg('Клиент сохранён.', 'ok');
    } catch (err) {
      if (err.name === 'BizError' && err.fields && Object.keys(err.fields).length) {
        showFieldErrors(form, err.fields);
      } else {
        handle(function () { throw err; });
      }
    }
  }

  // ---- Программы ------------------------------------------------------------
  function renderProducts() {
    $('productsTable').querySelector('tbody').innerHTML = db.table('products').all().map(function (p) {
      var actions = can('product.write')
        ? '<button class="btn btn-soft app-btn-xs" type="button" data-edit-product="' + p.id + '">Изменить</button> '
        : '';
      if (can('delete')) actions += '<button class="btn btn-soft app-btn-xs" type="button" data-del="products" data-id="' + p.id + '">Удалить</button>';
      return '<tr><td>' + p.id + '</td><td>' + esc(p.title) + '</td><td>' + esc(p.category) +
        '</td><td>' + BIZ.formatRub(p.price) + '</td><td>' + p.seats + '</td><td>' + p.term_months + ' мес.</td>' +
        '<td class="app-actions">' + (actions || '<span class="app-muted">только просмотр</span>') + '</td></tr>';
    }).join('');
  }

  function openProductForm(id) {
    var form = $('productForm');
    showFieldErrors(form, {});
    state.editingProduct = id || null;
    if (id) {
      var p = db.table('products').get(id);
      $('productFormTitle').textContent = 'Изменение программы №' + id;
      $('p-id').value = id;
      $('p-title').value = p.title;
      $('p-vendor').value = p.vendor;
      $('p-category').value = p.category;
      $('p-price').value = p.price;
      $('p-seats').value = p.seats;
      $('p-term').value = p.term_months;
    } else {
      form.reset();
      $('productFormTitle').textContent = 'Новая программа';
    }
    form.hidden = false;
    $('p-title').focus();
  }

  function submitProduct(e) {
    e.preventDefault();
    var form = $('productForm');
    var values = formValues(form);
    try {
      BIZ.saveProduct(db, state.role, values, state.editingProduct);
      form.hidden = true;
      state.editingProduct = null;
      renderAll();
      alertMsg('Программа сохранена.', 'ok');
    } catch (err) {
      if (err.name === 'BizError' && err.fields && Object.keys(err.fields).length) {
        showFieldErrors(form, err.fields);
      } else {
        handle(function () { throw err; });
      }
    }
  }

  // ---- Удаление (общий обработчик) ------------------------------------------
  function onDeleteClick(e) {
    var btn = e.target.closest('[data-del]');
    if (!btn) return;
    var table = btn.getAttribute('data-del');
    var id = Number(btn.getAttribute('data-id'));
    if (!window.confirm('Удалить запись №' + id + '?')) return;
    handle(function () { BIZ.deleteRecord(db, state.role, table, id); }, 'Запись удалена.');
    renderAll();
  }

  // ---- Отчёт ----------------------------------------------------------------
  function renderReport() {
    var rep = BIZ.report(db);
    $('kpiTotal').textContent = rep.totalOrders;
    $('kpiRevenue').textContent = BIZ.formatRub(rep.revenue);
    $('kpiNew').textContent = rep.byStatus.new || 0;
    $('statusTable').querySelector('tbody').innerHTML = Object.keys(BIZ.STATUSES).map(function (s) {
      return '<tr><td>' + esc(BIZ.STATUSES[s].label) + '</td><td>' + (rep.byStatus[s] || 0) + '</td></tr>';
    }).join('');
    $('productReportTable').querySelector('tbody').innerHTML = rep.byProduct.map(function (r) {
      return '<tr><td>' + esc(r.product) + '</td><td>' + r.count + '</td><td>' + BIZ.formatRub(r.sum) + '</td></tr>';
    }).join('');
    $('productReportEmpty').hidden = rep.byProduct.length > 0;
  }

  // ---- Навигация и общие обработчики ----------------------------------------
  function showTab(name) {
    state.tab = name;
    $$('.app-tab').forEach(function (b) { b.classList.toggle('is-active', b.getAttribute('data-tab') === name); });
    ['orders', 'clients', 'products', 'report'].forEach(function (t) {
      $('tab-' + t).hidden = t !== name;
    });
    renderAll();
  }

  function renderAll() {
    applyRole();
    renderOrders();
    renderClients();
    renderProducts();
    renderReport();
  }

  function bind() {
    $('logoutBtn').addEventListener('click', function () {
      window.KiberAuth.logout();
      window.location.href = 'index.html';
    });

    $$('.app-tab').forEach(function (b) {
      b.addEventListener('click', function () { showTab(b.getAttribute('data-tab')); });
    });

    $('orderSearch').addEventListener('input', renderOrders);
    $('orderStatus').addEventListener('change', renderOrders);
    $('orderSort').addEventListener('change', function (e) {
      state.orderSort.key = e.target.value;
      renderOrders();
    });
    $('orderSortDir').addEventListener('click', function (e) {
      var dir = state.orderSort.dir === 'asc' ? 'desc' : 'asc';
      state.orderSort.dir = dir;
      e.currentTarget.textContent = dir === 'asc' ? '↑ По возрастанию' : '↓ По убыванию';
      renderOrders();
    });

    $('newOrderBtn').addEventListener('click', openOrderForm);
    $('orderForm').addEventListener('submit', submitOrder);
    $('ordersTable').addEventListener('click', onStatusClick);

    $('clientSearch').addEventListener('input', renderClients);
    $('newClientBtn').addEventListener('click', function () { openClientForm(null); });
    $('clientForm').addEventListener('submit', submitClient);
    $('clientsTable').addEventListener('click', function (e) {
      var b = e.target.closest('[data-edit-client]');
      if (b) openClientForm(Number(b.getAttribute('data-edit-client')));
      onDeleteClick(e);
    });

    $('newProductBtn').addEventListener('click', function () { openProductForm(null); });
    $('productForm').addEventListener('submit', submitProduct);
    $('productsTable').addEventListener('click', function (e) {
      var b = e.target.closest('[data-edit-product]');
      if (b) openProductForm(Number(b.getAttribute('data-edit-product')));
      onDeleteClick(e);
    });

    $$('[data-close-form]').forEach(function (b) {
      b.addEventListener('click', function () { $(b.getAttribute('data-close-form')).hidden = true; });
    });

    $('resetData').addEventListener('click', function () {
      if (!window.confirm('Вернуть тестовые данные? Все изменения будут потеряны.')) return;
      db.reset();
      db.seed();
      renderAll();
      alertMsg('Данные восстановлены из тестовой выборки.', 'ok');
    });
  }

  // ---- Запуск: без входа содержимое не показываем -------------------------
  var session = window.KiberAuth && window.KiberAuth.getSession();
  if (!session) {
    $('appGate').hidden = false;
    $('appMain').hidden = true;
    $('resetData').hidden = true;
    return;
  }

  state.role = session.role;
  $('appMain').hidden = false;
  $('logoutBtn').hidden = false;
  $('roleBadge').hidden = false;
  $('roleBadge').textContent = 'Роль: ' + window.KiberAuth.ROLE_LABELS[state.role];

  bind();
  fillOrderSelects();
  renderAll();

  // Заявки с сайта (kupka.html) или другая вкладка приложения: обновляем список
  window.addEventListener('storage', function (e) {
    if (e.key !== DB.DEFAULT_KEY) return;
    db.load();
    fillOrderSelects();
    renderAll();
  });
})();
