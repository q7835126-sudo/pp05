/*
 * Страница покупки ПО: список лицензий из общей базы и отправка заявки
 * в учёт заказов (app.html). Использует KiberDB и KiberBiz.
 */
(function () {
  'use strict';

  var DB = window.KiberDB;
  var BIZ = window.KiberBiz;
  if (!DB || !BIZ) return;

  var db = new DB.Database();
  db.seed(); // если посетитель открыл сайт раньше приложения, товары уже есть

  function esc(v) {
    return String(v === null || v === undefined ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // Список лицензий в поле «Программа»
  function fillPrograms() {
    var select = document.getElementById('program');
    if (!select) return;
    var current = select.value;
    var products = db.table('products').all().sort(function (a, b) {
      return a.title.localeCompare(b.title, 'ru');
    });
    select.innerHTML = '<option value="">Выберите лицензию</option>' + products.map(function (p) {
      var label = p.title + ' — ' + BIZ.formatRub(p.price) +
        ' · ' + p.seats + ' устр. · ' + p.term_months + ' мес.';
      return '<option value="' + p.id + '">' + esc(label) + '</option>';
    }).join('');
    if (current) select.value = current;
  }

  // Заявка из формы: возвращает созданный заказ или бросает BizError с полями
  function placeOrder(form) {
    var el = form.elements;
    return BIZ.createSiteOrder(db, {
      program: el.program.value,
      devices: el.devices.value,
      term: el.term.value,
      name: el.name.value,
      contact: el.contact.value
    });
  }

  window.KiberShop = { placeOrder: placeOrder, refresh: fillPrograms };
  fillPrograms();
})();
