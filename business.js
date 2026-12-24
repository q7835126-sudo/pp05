/*
 * Бизнес-логика KiberOne: роли, проверка вводимых значений,
 * состояния заказа, поиск/фильтрация/сортировка и отчёты.
 * Не зависит от DOM, поэтому тестируется в Node.js.
 */
(function (root) {
  'use strict';

  // ---- Роли и права ----------------------------------------------------------
  var ROLES = {
    viewer:  { label: 'Гость (только просмотр)', can: ['view'] },
    manager: { label: 'Менеджер', can: ['view', 'client.write', 'order.create', 'order.status'] },
    admin:   { label: 'Администратор', can: ['view', 'client.write', 'order.create', 'order.status', 'product.write', 'delete'] }
  };

  function can(role, action) {
    var r = ROLES[role];
    return !!r && r.can.indexOf(action) !== -1;
  }

  // ---- Состояния заказа ------------------------------------------------------
  var STATUSES = {
    new:       { label: 'Новый',       next: ['approved', 'cancelled'] },
    approved:  { label: 'Подтверждён', next: ['paid', 'cancelled'] },
    paid:      { label: 'Оплачен',     next: ['activated'] },
    activated: { label: 'Активирован', next: [] },
    cancelled: { label: 'Отменён',     next: [] }
  };

  function allowedNextStatuses(status) {
    return (STATUSES[status] && STATUSES[status].next) || [];
  }

  // ---- Ошибки ----------------------------------------------------------------
  function BizError(message, code, fields) {
    var e = new Error(message);
    e.name = 'BizError';
    e.code = code;
    e.fields = fields || {};
    return e;
  }

  // ---- Проверка вводимых значений -------------------------------------------
  var RX = {
    name: /^[A-Za-zА-Яа-яЁё][A-Za-zА-Яа-яЁё\s\-.]{1,99}$/,
    email: /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/,
    phone: /^\+?\d{10,15}$/
  };

  function cleanPhone(v) { return String(v || '').replace(/[\s()\-]/g, ''); }

  function validateClient(data) {
    var errors = {};
    var name = String(data.name || '').trim();
    var email = String(data.email || '').trim();
    var phone = cleanPhone(data.phone);
    if (!RX.name.test(name)) errors.name = 'Укажите ФИО (от 2 символов, только буквы)';
    if (!RX.email.test(email)) errors.email = 'Некорректный e-mail';
    if (!RX.phone.test(phone)) errors.phone = 'Телефон: 10–15 цифр, можно с +';
    return finish(errors, {
      name: name, email: email, phone: phone,
      company: String(data.company || '').trim() || null
    });
  }

  function validateProduct(data) {
    var errors = {};
    var title = String(data.title || '').trim();
    var price = Number(data.price);
    var seats = Number(data.seats);
    var term = Number(data.term_months);
    if (title.length < 2 || title.length > 120) errors.title = 'Название: от 2 до 120 символов';
    if (!isFinite(price) || price <= 0) errors.price = 'Цена должна быть больше 0';
    if (!Number.isInteger(seats) || seats < 1 || seats > 999) errors.seats = 'Количество устройств: целое от 1 до 999';
    if (!Number.isInteger(term) || term < 1 || term > 60) errors.term_months = 'Срок: целое от 1 до 60 месяцев';
    return finish(errors, {
      title: title,
      vendor: String(data.vendor || '').trim(),
      category: String(data.category || '').trim(),
      price: price, seats: seats, term_months: term
    });
  }

  function validateOrder(data) {
    var errors = {};
    var qty = Number(data.quantity);
    if (!Number.isInteger(qty) || qty < 1 || qty > 999) errors.quantity = 'Количество: целое от 1 до 999';
    if (!data.client_id) errors.client_id = 'Выберите клиента';
    if (!data.product_id) errors.product_id = 'Выберите программу';
    return finish(errors, {
      client_id: Number(data.client_id) || null,
      product_id: Number(data.product_id) || null,
      quantity: qty,
      comment: String(data.comment || '').trim().slice(0, 500),
      status: data.status || 'new'
    });
  }

  function finish(errors, value) {
    var ok = Object.keys(errors).length === 0;
    return { ok: ok, errors: errors, value: value };
  }

  // ---- Действия с данными (с проверкой ролей и правил) ----------------------
  function requireRight(role, action) {
    if (!can(role, action)) {
      throw BizError('Недостаточно прав для действия: ' + action, 'FORBIDDEN');
    }
  }

  function wrapDb(fn) {
    try { return fn(); } catch (err) {
      if (err && err.name === 'DBError') {
        throw BizError(err.message, err.code);
      }
      throw err;
    }
  }

  function createOrder(db, role, data) {
    requireRight(role, 'order.create');
    var v = validateOrder(data);
    if (!v.ok) throw BizError('Проверьте поля заказа', 'VALIDATION', v.errors);
    var product = db.table('products').get(v.value.product_id);
    if (!product) throw BizError('Программа не найдена', 'NOT_FOUND', { product_id: 'Программа не найдена' });
    v.value.status = 'new';
    v.value.created_at = db.now();
    return wrapDb(function () { return db.table('orders').insert(v.value); });
  }

  function changeOrderStatus(db, role, orderId, newStatus) {
    requireRight(role, 'order.status');
    var orders = db.table('orders');
    var order = orders.get(orderId);
    if (!order) throw BizError('Заказ не найден', 'NOT_FOUND');
    if (allowedNextStatuses(order.status).indexOf(newStatus) === -1) {
      throw BizError('Переход из статуса «' + STATUSES[order.status].label + '» в «' +
        (STATUSES[newStatus] ? STATUSES[newStatus].label : newStatus) + '» запрещён', 'BAD_TRANSITION');
    }
    return wrapDb(function () { return orders.update(orderId, { status: newStatus }); });
  }

  function saveClient(db, role, data, id) {
    requireRight(role, 'client.write');
    var v = validateClient(data);
    if (!v.ok) throw BizError('Проверьте поля клиента', 'VALIDATION', v.errors);
    var t = db.table('clients');
    return wrapDb(function () { return id ? t.update(id, v.value) : t.insert(v.value); });
  }

  function saveProduct(db, role, data, id) {
    requireRight(role, 'product.write');
    var v = validateProduct(data);
    if (!v.ok) throw BizError('Проверьте поля программы', 'VALIDATION', v.errors);
    var t = db.table('products');
    return wrapDb(function () { return id ? t.update(id, v.value) : t.insert(v.value); });
  }

  function deleteRecord(db, role, table, id) {
    requireRight(role, 'delete');
    return wrapDb(function () { return db.table(table).remove(id); });
  }

  // ---- Заявка с сайта (страница покупки ПО) ----------------------------------
  // Посетитель без входа: создаётся заказ со статусом «Новый».
  // Клиент ищется по e-mail или телефону, при отсутствии создаётся новый.
  function createSiteOrder(db, data) {
    db.load(); // берём свежие данные, если app.html уже что-то записал
    var errors = {};

    var productId = Number(data.program);
    var product = productId ? db.table('products').get(productId) : null;
    if (!product) errors.program = 'Выберите лицензию из списка';

    var devices = String(data.devices || '').trim();
    var qty = Number(devices);
    if (!/^\d+$/.test(devices) || qty < 1 || qty > 999) errors.devices = 'Введите целое число от 1 до 999';

    var name = String(data.name || '').trim();
    if (name.length < 2) errors.name = 'Укажите, как к вам обращаться';

    var contact = String(data.contact || '').trim();
    var isEmail = RX.email.test(contact);
    var phone = cleanPhone(contact);
    var isPhone = !isEmail && RX.phone.test(phone);
    if (!isEmail && !isPhone) errors.contact = 'Укажите e-mail или телефон';

    if (Object.keys(errors).length) throw BizError('Проверьте поля заявки', 'VALIDATION', errors);

    return wrapDb(function () {
      var clients = db.table('clients');
      var client = clients.find(function (c) {
        return isEmail
          ? (c.email || '').toLowerCase() === contact.toLowerCase()
          : c.phone === phone;
      })[0];
      if (!client) {
        client = clients.insert({
          name: name,
          email: isEmail ? contact : null,
          phone: isPhone ? phone : null,
          company: null
        });
      }
      var term = String(data.term || '').trim();
      var order = db.table('orders').insert({
        client_id: client.id,
        product_id: product.id,
        quantity: qty,
        status: 'new',
        comment: 'Заявка с сайта. Срок: ' + (term || 'уточнить'),
        created_at: db.now()
      });
      return { order: order, client: client, product: product };
    });
  }

  // ---- Поиск, фильтрация, сортировка -----------------------------------------
  // Заказы с именами клиента и программы для отображения
  function orderRows(db) {
    var clients = {}, products = {};
    db.table('clients').all().forEach(function (c) { clients[c.id] = c; });
    db.table('products').all().forEach(function (p) { products[p.id] = p; });
    return db.table('orders').all().map(function (o) {
      var c = clients[o.client_id] || {};
      var p = products[o.product_id] || {};
      return {
        id: o.id,
        status: o.status,
        statusLabel: STATUSES[o.status] ? STATUSES[o.status].label : o.status,
        client: c.name || '—',
        product: p.title || '—',
        quantity: o.quantity,
        sum: (p.price || 0) * o.quantity,
        comment: o.comment || '',
        created_at: o.created_at
      };
    });
  }

  function filterAndSort(rows, opts) {
    opts = opts || {};
    var q = String(opts.query || '').trim().toLowerCase();
    var out = rows.filter(function (r) {
      if (opts.status && opts.status !== 'all' && r.status !== opts.status) return false;
      if (q) {
        var hay = (r.client + ' ' + r.product + ' ' + r.comment + ' ' + r.id).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
    var key = opts.sortKey || 'id';
    var dir = opts.sortDir === 'desc' ? -1 : 1;
    out.sort(function (a, b) {
      var x = a[key], y = b[key];
      if (typeof x === 'string') x = x.toLowerCase();
      if (typeof y === 'string') y = y.toLowerCase();
      if (x < y) return -1 * dir;
      if (x > y) return 1 * dir;
      return 0;
    });
    return out;
  }

  // ---- Отчёты ----------------------------------------------------------------
  // Выручка учитывается только для оплаченных и активированных заказов
  var REVENUE_STATUSES = ['paid', 'activated'];

  function report(db) {
    var rows = orderRows(db);
    var byStatus = {};
    Object.keys(STATUSES).forEach(function (s) { byStatus[s] = 0; });
    var byProduct = {};
    var revenue = 0;
    rows.forEach(function (r) {
      byStatus[r.status] = (byStatus[r.status] || 0) + 1;
      if (REVENUE_STATUSES.indexOf(r.status) !== -1) {
        revenue += r.sum;
        byProduct[r.product] = byProduct[r.product] || { product: r.product, count: 0, sum: 0 };
        byProduct[r.product].count += r.quantity;
        byProduct[r.product].sum += r.sum;
      }
    });
    return {
      totalOrders: rows.length,
      revenue: revenue,
      byStatus: byStatus,
      byProduct: Object.keys(byProduct).map(function (k) { return byProduct[k]; })
        .sort(function (a, b) { return b.sum - a.sum; })
    };
  }

  function formatRub(n) {
    return Number(n || 0).toLocaleString('ru-RU') + ' ₽';
  }

  var api = {
    ROLES: ROLES, STATUSES: STATUSES, RX: RX,
    can: can, allowedNextStatuses: allowedNextStatuses,
    BizError: BizError,
    validateClient: validateClient, validateProduct: validateProduct, validateOrder: validateOrder,
    createOrder: createOrder, changeOrderStatus: changeOrderStatus,
    saveClient: saveClient, saveProduct: saveProduct, deleteRecord: deleteRecord,
    orderRows: orderRows, filterAndSort: filterAndSort,
    report: report, formatRub: formatRub,
    createSiteOrder: createSiteOrder
  };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.KiberBiz = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
