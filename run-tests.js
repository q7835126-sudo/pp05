/*
 * Тесты клиентского приложения KiberOne (без внешних зависимостей).
 * Запуск: node tests/run-tests.js
 */
'use strict';

var assert = require('assert');
var path = require('path');
var DB = require(path.join(__dirname, '..', 'js', 'db.js'));
var BIZ = require(path.join(__dirname, '..', 'js', 'business.js'));

var Database = DB.Database;
var memoryStorage = DB.memoryStorage;

var results = [];
var passed = 0, failed = 0;

function test(id, title, fn) {
  try {
    fn();
    passed++;
    results.push({ id: id, title: title, status: 'ПРОЙДЕН', note: '' });
  } catch (err) {
    failed++;
    results.push({ id: id, title: title, status: 'ОШИБКА', note: err.message });
  }
}

function freshDb(storage) {
  var db = new Database({ storage: storage || memoryStorage(), now: function () { return '2026-12-24T12:00:00.000Z'; } });
  db.reset();
  db.seed();
  return db;
}

function throwsCode(fn, code) {
  try { fn(); } catch (err) {
    assert.strictEqual(err.code, code, 'ожидался код ' + code + ', получен ' + err.code);
    return;
  }
  throw new Error('ожидалась ошибка ' + code);
}

// ---- 1. Имитация БД --------------------------------------------------------
test('DB-01', 'Загрузка начальных тестовых данных', function () {
  var db = freshDb();
  assert.strictEqual(db.table('products').all().length, 4);
  assert.strictEqual(db.table('clients').all().length, 3);
  assert.strictEqual(db.table('orders').all().length, 3);
});

test('DB-02', 'Повторный seed не дублирует данные', function () {
  var db = freshDb();
  assert.strictEqual(db.seed(), false);
  assert.strictEqual(db.table('products').all().length, 4);
});

test('DB-03', 'Генерация уникальных id (автоинкремент по таблицам)', function () {
  var db = freshDb();
  var ids = db.table('clients').all().map(function (c) { return c.id; });
  assert.deepStrictEqual(ids, [1, 2, 3]);
  var added = db.table('clients').insert({ name: 'Тест Тестов', email: 't@t.ru', phone: '+79000000000', company: null });
  assert.strictEqual(added.id, 4);
});

test('DB-04', 'Создание записи', function () {
  var db = freshDb();
  var p = db.table('products').insert({ title: 'Тестовая программа', vendor: 'V', category: 'C', price: 100, seats: 1, term_months: 1 });
  assert.ok(p.id > 0);
  assert.strictEqual(db.table('products').get(p.id).title, 'Тестовая программа');
});

test('DB-05', 'Чтение записи и выборка по условию', function () {
  var db = freshDb();
  assert.strictEqual(db.table('clients').get(999), null);
  var found = db.table('orders').find(function (o) { return o.status === 'new'; });
  assert.strictEqual(found.length, 1);
});

test('DB-06', 'Изменение записи; id не меняется', function () {
  var db = freshDb();
  var updated = db.table('products').update(1, { price: 999, id: 777 });
  assert.strictEqual(updated.price, 999);
  assert.strictEqual(updated.id, 1);
});

test('DB-07', 'Удаление записи', function () {
  var db = freshDb();
  db.table('clients').insert({ name: 'Новый Клиент', email: 'n@n.ru', phone: '+79000000001', company: null });
  assert.strictEqual(db.table('clients').remove(4), true);
  assert.strictEqual(db.table('clients').get(4), null);
});

test('DB-08', 'Ошибка при изменении и удалении несуществующей записи', function () {
  var db = freshDb();
  throwsCode(function () { db.table('clients').update(500, { name: 'X' }); }, 'NOT_FOUND');
  throwsCode(function () { db.table('clients').remove(500); }, 'NOT_FOUND');
});

test('DB-09', 'Связи: нельзя создать заказ на несуществующего клиента', function () {
  var db = freshDb();
  throwsCode(function () {
    db.table('orders').insert({ client_id: 999, product_id: 1, quantity: 1, status: 'new' });
  }, 'FK_NOT_FOUND');
});

test('DB-10', 'Связи: нельзя удалить клиента, у которого есть заказы', function () {
  var db = freshDb();
  throwsCode(function () { db.table('clients').remove(1); }, 'FK_IN_USE');
  assert.ok(db.table('clients').get(1));
});

test('DB-11', 'Сохранение данных между сеансами (перезапуск)', function () {
  var storage = memoryStorage();
  var db1 = freshDb(storage);
  db1.table('clients').insert({ name: 'Сохранённый Клиент', email: 's@s.ru', phone: '+79000000002', company: null });
  // Имитация перезапуска приложения: новый объект БД на том же хранилище
  var db2 = new Database({ storage: storage });
  var names = db2.table('clients').all().map(function (c) { return c.name; });
  assert.ok(names.indexOf('Сохранённый Клиент') !== -1);
  assert.strictEqual(db2.state.meta.seeded, true);
});

test('DB-12', 'Сохранение id-счётчика после перезапуска', function () {
  var storage = memoryStorage();
  freshDb(storage);
  var db2 = new Database({ storage: storage });
  var added = db2.table('clients').insert({ name: 'После Перезапуска', email: 'p@p.ru', phone: '+79000000003', company: null });
  assert.strictEqual(added.id, 4);
});

test('DB-13', 'Повреждённые данные в хранилище не роняют приложение', function () {
  var storage = memoryStorage();
  storage.setItem(DB.DEFAULT_KEY, '{не json');
  var db = new Database({ storage: storage });
  assert.strictEqual(db.table('clients').all().length, 0);
});

// ---- 2. Валидация ----------------------------------------------------------
test('VAL-01', 'Клиент: корректные данные проходят проверку', function () {
  var v = BIZ.validateClient({ name: 'Иван Иванов', email: 'ivan@mail.ru', phone: '+7 (903) 555-01-01', company: '' });
  assert.ok(v.ok);
  assert.strictEqual(v.value.phone, '+79035550101');
  assert.strictEqual(v.value.company, null);
});

test('VAL-02', 'Клиент: ошибки в ФИО, e-mail и телефоне подсвечиваются по полям', function () {
  var v = BIZ.validateClient({ name: '1', email: 'не-почта', phone: '123' });
  assert.ok(!v.ok);
  assert.ok(v.errors.name && v.errors.email && v.errors.phone);
});

test('VAL-03', 'Программа: цена, устройства и срок', function () {
  var v = BIZ.validateProduct({ title: 'Ок', price: -5, seats: 0, term_months: 1.5 });
  assert.ok(v.errors.price && v.errors.seats && v.errors.term_months);
  assert.ok(!v.errors.title);
});

test('VAL-04', 'Заказ: количество должно быть целым от 1', function () {
  assert.ok(BIZ.validateOrder({ client_id: 1, product_id: 1, quantity: 0 }).errors.quantity);
  assert.ok(BIZ.validateOrder({ client_id: 1, product_id: 1, quantity: 2.5 }).errors.quantity);
  assert.ok(BIZ.validateOrder({ client_id: 1, product_id: 1, quantity: 3 }).ok);
});

test('VAL-05', 'Заказ: не выбраны клиент и программа', function () {
  var v = BIZ.validateOrder({ quantity: 1 });
  assert.ok(v.errors.client_id && v.errors.product_id);
});

// ---- 3. Бизнес-логика, роли, статусы ---------------------------------------
test('BIZ-01', 'Менеджер создаёт заказ; статус по умолчанию «Новый»', function () {
  var db = freshDb();
  var o = BIZ.createOrder(db, 'manager', { client_id: 2, product_id: 3, quantity: 2, comment: 'тест' });
  assert.strictEqual(o.status, 'new');
  assert.strictEqual(o.created_at, '2026-12-24T12:00:00.000Z');
});

test('BIZ-02', 'Гость не может создавать заказы', function () {
  var db = freshDb();
  throwsCode(function () { BIZ.createOrder(db, 'viewer', { client_id: 2, product_id: 3, quantity: 1 }); }, 'FORBIDDEN');
});

test('BIZ-03', 'Создание заказа с ошибками возвращает поля с ошибками', function () {
  var db = freshDb();
  try {
    BIZ.createOrder(db, 'manager', { client_id: 2, product_id: 3, quantity: 0 });
    throw new Error('не выброшено');
  } catch (err) {
    assert.strictEqual(err.code, 'VALIDATION');
    assert.ok(err.fields.quantity);
  }
});

test('BIZ-04', 'Заказ на несуществующую программу отклоняется', function () {
  var db = freshDb();
  throwsCode(function () { BIZ.createOrder(db, 'manager', { client_id: 1, product_id: 999, quantity: 1 }); }, 'NOT_FOUND');
});

test('BIZ-05', 'Допустимый переход статуса: Новый → Подтверждён → Оплачен → Активирован', function () {
  var db = freshDb();
  var o = BIZ.createOrder(db, 'manager', { client_id: 1, product_id: 1, quantity: 1 });
  BIZ.changeOrderStatus(db, 'manager', o.id, 'approved');
  BIZ.changeOrderStatus(db, 'manager', o.id, 'paid');
  var fin = BIZ.changeOrderStatus(db, 'manager', o.id, 'activated');
  assert.strictEqual(fin.status, 'activated');
});

test('BIZ-06', 'Запрещённый переход статуса отклоняется', function () {
  var db = freshDb();
  var o = BIZ.createOrder(db, 'manager', { client_id: 1, product_id: 1, quantity: 1 });
  throwsCode(function () { BIZ.changeOrderStatus(db, 'manager', o.id, 'paid'); }, 'BAD_TRANSITION');
});

test('BIZ-07', 'Из статуса «Активирован» и «Отменён» переходов нет', function () {
  assert.deepStrictEqual(BIZ.allowedNextStatuses('activated'), []);
  assert.deepStrictEqual(BIZ.allowedNextStatuses('cancelled'), []);
});

test('BIZ-08', 'Отмена заказа возможна из статуса «Новый»', function () {
  var db = freshDb();
  var o = BIZ.createOrder(db, 'manager', { client_id: 1, product_id: 1, quantity: 1 });
  assert.strictEqual(BIZ.changeOrderStatus(db, 'manager', o.id, 'cancelled').status, 'cancelled');
});

test('BIZ-09', 'Разграничение прав по ролям', function () {
  assert.strictEqual(BIZ.can('viewer', 'product.write'), false);
  assert.strictEqual(BIZ.can('manager', 'product.write'), false);
  assert.strictEqual(BIZ.can('manager', 'order.status'), true);
  assert.strictEqual(BIZ.can('admin', 'delete'), true);
  assert.strictEqual(BIZ.can('manager', 'delete'), false);
});

test('BIZ-10', 'Менеджер не может удалять записи', function () {
  var db = freshDb();
  throwsCode(function () { BIZ.deleteRecord(db, 'manager', 'orders', 1); }, 'FORBIDDEN');
  assert.ok(db.table('orders').get(1));
});

test('BIZ-11', 'Администратор удаляет заказ; связанные данные не страдают', function () {
  var db = freshDb();
  BIZ.deleteRecord(db, 'admin', 'orders', 1);
  assert.strictEqual(db.table('orders').get(1), null);
  assert.ok(db.table('clients').get(1));
});

test('BIZ-12', 'Сохранение клиента: создание и изменение', function () {
  var db = freshDb();
  var c = BIZ.saveClient(db, 'manager', { name: 'Новый Клиент', email: 'new@x.ru', phone: '+79000000009' });
  assert.ok(c.id);
  var c2 = BIZ.saveClient(db, 'manager', { name: 'Изменённый Клиент', email: 'new@x.ru', phone: '+79000000009' }, c.id);
  assert.strictEqual(c2.name, 'Изменённый Клиент');
});

test('BIZ-13', 'Программа может редактировать только администратор', function () {
  var db = freshDb();
  throwsCode(function () { BIZ.saveProduct(db, 'manager', { title: 'Тест', price: 1, seats: 1, term_months: 1 }); }, 'FORBIDDEN');
  var p = BIZ.saveProduct(db, 'admin', { title: 'Тест', price: 1, seats: 1, term_months: 1 });
  assert.ok(p.id);
});

// ---- 4. Поиск, фильтрация, сортировка, отчёты -----------------------------
test('UI-01', 'Поиск по имени клиента', function () {
  var db = freshDb();
  var rows = BIZ.filterAndSort(BIZ.orderRows(db), { query: 'смирнова' });
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].client, 'Смирнова Анна Олеговна');
});

test('UI-02', 'Фильтр по статусу', function () {
  var db = freshDb();
  var rows = BIZ.filterAndSort(BIZ.orderRows(db), { status: 'new' });
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(BIZ.filterAndSort(BIZ.orderRows(db), { status: 'all' }).length, 3);
});

test('UI-03', 'Сортировка по сумме по убыванию', function () {
  var db = freshDb();
  var rows = BIZ.filterAndSort(BIZ.orderRows(db), { sortKey: 'sum', sortDir: 'desc' });
  for (var i = 1; i < rows.length; i++) {
    assert.ok(rows[i - 1].sum >= rows[i].sum, 'нарушен порядок сортировки');
  }
});

test('UI-04', 'Сумма заказа = цена × количество', function () {
  var db = freshDb();
  var rows = BIZ.orderRows(db);
  var smirnova = rows.filter(function (r) { return r.client.indexOf('Смирнова') === 0; })[0];
  assert.strictEqual(smirnova.sum, 8900 * 2);
});

test('REP-01', 'Отчёт: выручка только по оплаченным и активированным заказам', function () {
  var db = freshDb();
  var rep = BIZ.report(db);
  // Оплачен: 8900*2 = 17800; Активирован: 2490*1 = 2490; Новый не учитывается
  assert.strictEqual(rep.revenue, 17800 + 2490);
  assert.strictEqual(rep.totalOrders, 3);
});

test('REP-02', 'Отчёт: количество заказов по статусам', function () {
  var db = freshDb();
  var rep = BIZ.report(db);
  assert.strictEqual(rep.byStatus.new, 1);
  assert.strictEqual(rep.byStatus.paid, 1);
  assert.strictEqual(rep.byStatus.activated, 1);
  assert.strictEqual(rep.byStatus.cancelled, 0);
});

test('REP-03', 'Отчёт: продажи по программам, отсортированы по сумме', function () {
  var db = freshDb();
  var byProduct = BIZ.report(db).byProduct;
  assert.strictEqual(byProduct[0].product, 'Microsoft Office 365 Business');
  assert.strictEqual(byProduct[0].count, 2);
});

test('REP-04', 'Денежный формат', function () {
  assert.ok(BIZ.formatRub(12900).indexOf('₽') !== -1);
});

// ---- 5. Заявка с сайта (kupka.html → app.html) -----------------------------
test('SITE-01', 'Заявка с сайта создаёт заказ со статусом «Новый»', function () {
  var storage = memoryStorage();
  var db = freshDb(storage);
  var before = db.table('orders').all().length;
  var r = BIZ.createSiteOrder(db, { program: 2, devices: '3', term: '12 мес.', name: 'Петров Пётр', contact: 'petrov@mail.ru' });
  assert.strictEqual(r.order.status, 'new');
  assert.strictEqual(r.order.quantity, 3);
  assert.strictEqual(r.order.product_id, 2);
  assert.strictEqual(db.table('orders').all().length, before + 1);
});

test('SITE-02', 'Заявка видна в приложении после перезапуска (общее хранилище)', function () {
  var storage = memoryStorage();
  var site = freshDb(storage);
  BIZ.createSiteOrder(site, { program: 1, devices: '1', name: 'Новый Гость', contact: '+79001112233' });
  // Приложение открывается с тем же хранилищем
  var app = new Database({ storage: storage });
  var rows = BIZ.orderRows(app);
  assert.ok(rows.some(function (r) { return r.client === 'Новый Гость' && r.status === 'new'; }));
});

test('SITE-03', 'Клиент с тем же e-mail не дублируется', function () {
  var db = freshDb();
  var before = db.table('clients').all().length;
  var r = BIZ.createSiteOrder(db, { program: 1, devices: '1', name: 'Смирнова Анна Олеговна', contact: 'ANNA.SMIRNOVA@example.com' });
  assert.strictEqual(r.client.id, 1);
  assert.strictEqual(db.table('clients').all().length, before);
});

test('SITE-04', 'Клиент по телефону создаётся без e-mail', function () {
  var db = freshDb();
  var r = BIZ.createSiteOrder(db, { program: 1, devices: '1', name: 'Телефонный Клиент', contact: '+7 (900) 111-22-33' });
  assert.strictEqual(r.client.phone, '+79001112233');
  assert.strictEqual(r.client.email, null);
});

test('SITE-05', 'Без выбранной лицензии заявка не создаётся', function () {
  var db = freshDb();
  var before = db.table('orders').all().length;
  try {
    BIZ.createSiteOrder(db, { program: '', devices: '1', name: 'Имя', contact: 'a@b.ru' });
    throw new Error('не выброшено');
  } catch (err) {
    assert.strictEqual(err.code, 'VALIDATION');
    assert.ok(err.fields.program);
  }
  assert.strictEqual(db.table('orders').all().length, before);
});

test('SITE-06', 'Ошибки полей: количество устройств, имя, контакт', function () {
  var db = freshDb();
  try {
    BIZ.createSiteOrder(db, { program: 1, devices: '0', name: 'А', contact: 'не контакт' });
    throw new Error('не выброшено');
  } catch (err) {
    assert.ok(err.fields.devices && err.fields.name && err.fields.contact);
  }
});

test('SITE-07', 'Несуществующая лицензия отклоняется', function () {
  var db = freshDb();
  try {
    BIZ.createSiteOrder(db, { program: 999, devices: '1', name: 'Имя', contact: 'a@b.ru' });
    throw new Error('не выброшено');
  } catch (err) {
    assert.strictEqual(err.code, 'VALIDATION');
    assert.ok(err.fields.program);
  }
});

// ---- Итог ------------------------------------------------------------------
var lines = [];
lines.push('ID\tТест\tРезультат\tКомментарий');
results.forEach(function (r) {
  lines.push(r.id + '\t' + r.title + '\t' + r.status + '\t' + r.note);
});
lines.push('');
lines.push('Итого: ' + (passed + failed) + ' тестов, пройдено ' + passed + ', ошибок ' + failed);
console.log(lines.join('\n'));
process.exitCode = failed ? 1 : 0;
