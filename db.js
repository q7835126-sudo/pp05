/*
 * Клиентская имитация базы данных KiberOne.
 * Работает полностью в браузере: данные хранятся в localStorage и
 * сохраняются между сеансами. В Node.js (для тестов) storage можно
 * передать объектом с методами getItem / setItem / removeItem.
 */
(function (root) {
  'use strict';

  var DEFAULT_KEY = 'kiberone_db_v1';

  // Схема таблиц: внешние ключи и правила удаления
  var SCHEMA = {
    products: { fields: ['title', 'vendor', 'category', 'price', 'seats', 'term_months'], fks: {} },
    clients:  { fields: ['name', 'email', 'phone', 'company'], fks: {} },
    orders:   {
      fields: ['client_id', 'product_id', 'quantity', 'status', 'comment', 'created_at'],
      fks: { client_id: 'clients', product_id: 'products' }
    }
  };

  function DBError(message, code) {
    var e = new Error(message);
    e.name = 'DBError';
    e.code = code || 'DB_ERROR';
    return e;
  }

  function memoryStorage() {
    var data = {};
    return {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null; },
      setItem: function (k, v) { data[k] = String(v); },
      removeItem: function (k) { delete data[k]; }
    };
  }

  function defaultStorage() {
    try {
      var ls = root.localStorage;
      var probe = '__probe__';
      ls.setItem(probe, '1');
      ls.removeItem(probe);
      return ls;
    } catch (err) {
      return memoryStorage();
    }
  }

  function Database(options) {
    options = options || {};
    this.storage = options.storage || defaultStorage();
    this.key = options.key || DEFAULT_KEY;
    this.now = options.now || function () { return new Date().toISOString(); };
    this.state = { meta: { version: 1, seeded: false }, seq: {}, tables: {} };
    Object.keys(SCHEMA).forEach(function (t) {
      this.state.tables[t] = [];
      this.state.seq[t] = 0;
    }, this);
    this.load();
  }

  // ---- Хранение между сеансами ----------------------------------------------

  Database.prototype.load = function () {
    var raw = null;
    try { raw = this.storage.getItem(this.key); } catch (err) { raw = null; }
    if (!raw) return false;
    try {
      var parsed = JSON.parse(raw);
      if (!parsed || !parsed.tables) throw new Error('bad shape');
      this.state = parsed;
      return true;
    } catch (err) {
      // Повреждённые данные не должны ронять приложение: начинаем с чистой базы
      this.state = { meta: { version: 1, seeded: false }, seq: {}, tables: {} };
      Object.keys(SCHEMA).forEach(function (t) {
        this.state.tables[t] = [];
        this.state.seq[t] = 0;
      }, this);
      return false;
    }
  };

  Database.prototype.save = function () {
    try {
      this.storage.setItem(this.key, JSON.stringify(this.state));
    } catch (err) {
      throw DBError('Не удалось сохранить данные: ' + err.message, 'STORAGE_FULL');
    }
  };

  Database.prototype.reset = function () {
    this.storage.removeItem(this.key);
    this.state = { meta: { version: 1, seeded: false }, seq: {}, tables: {} };
    Object.keys(SCHEMA).forEach(function (t) {
      this.state.tables[t] = [];
      this.state.seq[t] = 0;
    }, this);
  };

  // ---- Таблицы ---------------------------------------------------------------

  Database.prototype.table = function (name) {
    if (!SCHEMA[name]) throw DBError('Нет таблицы: ' + name, 'NO_TABLE');
    return new Table(this, name);
  };

  function Table(db, name) {
    this.db = db;
    this.name = name;
    this.schema = SCHEMA[name];
  }

  Table.prototype._rows = function () { return this.db.state.tables[this.name]; };

  // Генерация идентификаторов: автоинкремент на каждую таблицу
  Table.prototype._nextId = function () {
    this.db.state.seq[this.name] += 1;
    return this.db.state.seq[this.name];
  };

  Table.prototype._checkFks = function (record) {
    var fks = this.schema.fks;
    Object.keys(fks).forEach(function (field) {
      var refTable = fks[field];
      var value = record[field];
      if (value === undefined || value === null) return;
      var exists = this.db.state.tables[refTable].some(function (r) { return r.id === value; });
      if (!exists) {
        throw DBError('Связанная запись не найдена: ' + refTable + ' #' + value, 'FK_NOT_FOUND');
      }
    }, this);
  };

  Table.prototype.insert = function (data) {
    var record = {};
    this.schema.fields.forEach(function (f) {
      record[f] = data[f] === undefined ? null : data[f];
    });
    record.id = this._nextId();
    this._checkFks(record);
    this._rows().push(record);
    this.db.save();
    return clone(record);
  };

  Table.prototype.get = function (id) {
    var row = this._rows().find(function (r) { return r.id === id; });
    return row ? clone(row) : null;
  };

  Table.prototype.all = function () {
    return this._rows().map(clone);
  };

  Table.prototype.find = function (predicate) {
    return this._rows().filter(predicate).map(clone);
  };

  Table.prototype.update = function (id, patch) {
    var rows = this._rows();
    var idx = rows.findIndex(function (r) { return r.id === id; });
    if (idx === -1) throw DBError('Запись не найдена: ' + this.name + ' #' + id, 'NOT_FOUND');
    var next = clone(rows[idx]);
    Object.keys(patch).forEach(function (k) {
      if (k === 'id') return; // id менять нельзя
      if (this.schema.fields.indexOf(k) === -1) return;
      next[k] = patch[k];
    }, this);
    this._checkFks(next);
    rows[idx] = next;
    this.db.save();
    return clone(next);
  };

  Table.prototype.remove = function (id) {
    var rows = this._rows();
    var idx = rows.findIndex(function (r) { return r.id === id; });
    if (idx === -1) throw DBError('Запись не найдена: ' + this.name + ' #' + id, 'NOT_FOUND');
    // Ссылочная целостность: нельзя удалить запись, на которую ссылаются другие таблицы
    var self = this;
    Object.keys(SCHEMA).forEach(function (t) {
      var fks = SCHEMA[t].fks;
      Object.keys(fks).forEach(function (field) {
        if (fks[field] !== self.name) return;
        var linked = self.db.state.tables[t].some(function (r) { return r[field] === id; });
        if (linked) {
          throw DBError('Нельзя удалить: есть связанные записи в таблице ' + t, 'FK_IN_USE');
        }
      });
    });
    rows.splice(idx, 1);
    this.db.save();
    return true;
  };

  // ---- Начальные тестовые данные --------------------------------------------

  Database.prototype.seed = function () {
    if (this.state.meta.seeded) return false;
    var products = this.table('products');
    var clients = this.table('clients');
    var orders = this.table('orders');

    var p1 = products.insert({ title: 'Windows 11 Pro', vendor: 'Microsoft', category: 'Операционные системы', price: 12900, seats: 1, term_months: 12 });
    var p2 = products.insert({ title: 'Microsoft Office 365 Business', vendor: 'Microsoft', category: 'Офисные программы', price: 8900, seats: 5, term_months: 12 });
    var p3 = products.insert({ title: 'Антивирус Kaspersky Standard', vendor: 'Kaspersky', category: 'Защита устройств', price: 2490, seats: 3, term_months: 12 });
    var p4 = products.insert({ title: 'Adobe Creative Cloud (учебный)', vendor: 'Adobe', category: 'Графика и дизайн', price: 4990, seats: 1, term_months: 6 });

    var c1 = clients.insert({ name: 'Смирнова Анна Олеговна', email: 'anna.smirnova@example.com', phone: '+79035550101', company: 'Студия «Линия»' });
    var c2 = clients.insert({ name: 'Белов Игорь Павлович', email: 'i.belov@example.com', phone: '+79055550202', company: 'ИП Белов' });
    var c3 = clients.insert({ name: 'Кузнецова Мария Сергеевна', email: 'm.kuznetsova@example.com', phone: '+79145550303', company: null });

    orders.insert({ client_id: c1.id, product_id: p2.id, quantity: 2, status: 'paid', comment: 'Для отдела продаж', created_at: this.now() });
    orders.insert({ client_id: c2.id, product_id: p1.id, quantity: 1, status: 'new', comment: '', created_at: this.now() });
    orders.insert({ client_id: c3.id, product_id: p3.id, quantity: 1, status: 'activated', comment: 'Домашний ПК', created_at: this.now() });

    this.state.meta.seeded = true;
    this.save();
    return true;
  };

  function clone(obj) { return JSON.parse(JSON.stringify(obj)); }

  Database.SCHEMA = SCHEMA;
  Database.DBError = DBError;

  var api = { Database: Database, SCHEMA: SCHEMA, DBError: DBError, DEFAULT_KEY: DEFAULT_KEY, memoryStorage: memoryStorage };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.KiberDB = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
