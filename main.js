/* KiberOne: мобильное меню, валидация формы заявки, плавная прокрутка. */
(function () {
  'use strict';

  // Мобильное меню
  var toggle = document.getElementById('menuToggle');
  var nav = document.getElementById('nav');
  if (toggle && nav) {
    toggle.addEventListener('click', function () {
      var open = nav.classList.toggle('is-open');
      toggle.setAttribute('aria-expanded', String(open));
      toggle.setAttribute('aria-label', open ? 'Закрыть меню' : 'Открыть меню');
    });
    // закрываем меню после выбора пункта
    nav.addEventListener('click', function (e) {
      if (e.target.tagName === 'A') {
        nav.classList.remove('is-open');
        toggle.setAttribute('aria-expanded', 'false');
      }
    });
  }

  // Валидация формы заявки (страница покупки ПО)
  var form = document.getElementById('orderForm');
  if (form) {
    var success = document.getElementById('formSuccess');

    var rules = {
      program: function (v) { return v ? '' : 'Выберите лицензию из списка'; },
      devices: function (v) { return /^\d+$/.test(v.trim()) && +v >= 1 && +v <= 999 ? '' : 'Введите целое число от 1 до 999'; },
      name: function (v) { return v.trim().length >= 2 ? '' : 'Укажите, как к вам обращаться'; },
      contact: function (v) {
        var t = v.trim();
        var email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t);
        var phone = /^\+?[\d\s()\-]{10,}$/.test(t);
        return email || phone ? '' : 'Укажите e-mail или телефон';
      },
      consent: function (checked) { return checked ? '' : 'Нужно согласие на обработку данных'; }
    };

    function showError(input, message) {
      var wrap = input.closest('.form-field');
      var error = wrap ? wrap.querySelector('.field-error') : null;
      if (wrap) wrap.classList.toggle('has-error', !!message);
      input.classList.toggle('is-invalid', !!message);
      input.setAttribute('aria-invalid', message ? 'true' : 'false');
      if (error) error.textContent = message;
      return !message;
    }

    function validateField(name) {
      var input = form.elements[name];
      if (!input) return true;
      var value = input.type === 'checkbox' ? input.checked : input.value;
      return showError(input, rules[name](value));
    }

    Object.keys(rules).forEach(function (name) {
      var input = form.elements[name];
      if (input) input.addEventListener('blur', function () { validateField(name); });
    });

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var ok = true;
      Object.keys(rules).forEach(function (name) {
        if (!validateField(name)) ok = false;
      });
      if (!ok) {
        var firstInvalid = form.querySelector('.is-invalid');
        if (firstInvalid) firstInvalid.focus();
        return;
      }
      var message = 'Заявка отправлена. Мы свяжемся с вами для уточнения стоимости.';
      if (window.KiberShop) {
        try {
          var result = window.KiberShop.placeOrder(form);
          message = 'Заявка №' + result.order.id + ' принята. Мы свяжемся с вами для уточнения стоимости.';
        } catch (err) {
          // Серверных ошибок тут нет: это проверки данных из учёта заказов
          if (err && err.fields) {
            Object.keys(err.fields).forEach(function (name) {
              if (form.elements[name]) showError(form.elements[name], err.fields[name]);
            });
            var firstBad = form.querySelector('.is-invalid');
            if (firstBad) firstBad.focus();
          } else if (success) {
            success.textContent = 'Не удалось отправить заявку. Попробуйте ещё раз.';
            success.classList.add('is-visible');
          }
          return;
        }
      }
      if (success) {
        success.classList.add('is-visible');
        success.textContent = message;
      }
      form.reset();
      if (window.KiberShop) window.KiberShop.refresh();
    });
  }

  // Окно записи на занятие (index.html)
  var dialog = document.getElementById('trialDialog');
  var trialForm = document.getElementById('trialForm');
  if (dialog && trialForm && typeof dialog.showModal === 'function') {
    var trialSuccess = document.getElementById('trialSuccess');
    var closeBtn = document.getElementById('trialClose');
    var lastOpener = null;

    var today = new Date();
    var pad = function (n) { return n < 10 ? '0' + n : '' + n; };
    trialForm.elements.date.min = today.getFullYear() + '-' + pad(today.getMonth() + 1) + '-' + pad(today.getDate());

    var trialRules = {
      child: function (v) {
        var t = v.trim();
        return /^[A-Za-zА-Яа-яЁё][A-Za-zА-Яа-яЁё\s-]{1,49}$/.test(t) ? '' : 'Введите имя: 2–50 букв';
      },
      age: function (v) {
        var t = v.trim();
        if (!/^\d{1,2}$/.test(t)) return 'Введите возраст числом';
        var n = +t;
        return n >= 5 && n <= 18 ? '' : 'Курсы для детей от 5 до 18 лет';
      },
      course: function (v) { return v ? '' : 'Выберите курс'; },
      date: function (v) {
        if (!v) return 'Выберите дату';
        if (trialForm.elements.date.min && v < trialForm.elements.date.min) return 'Дата не может быть в прошлом';
        return '';
      },
      phone: function (v) {
        var t = v.trim();
        var digits = t.replace(/\D/g, '');
        return /^\+?[\d\s()\-]+$/.test(t) && digits.length >= 10 && digits.length <= 15
          ? '' : 'Введите телефон, например +7 900 000-00-00';
      },
      email: function (v) {
        var t = v.trim();
        if (!t) return '';
        return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(t) ? '' : 'Проверьте адрес e-mail';
      },
      consent: function (checked) { return checked ? '' : 'Нужно согласие на обработку данных'; }
    };

    function trialShowError(input, message) {
      var wrap = input.closest('.form-field');
      var error = wrap ? wrap.querySelector('.field-error') : null;
      if (wrap) wrap.classList.toggle('has-error', !!message);
      input.classList.toggle('is-invalid', !!message);
      input.setAttribute('aria-invalid', message ? 'true' : 'false');
      if (error) error.textContent = message;
      return !message;
    }

    function trialValidate(name) {
      var input = trialForm.elements[name];
      var value = input.type === 'checkbox' ? input.checked : input.value;
      return trialShowError(input, trialRules[name](value));
    }

    Object.keys(trialRules).forEach(function (name) {
      var input = trialForm.elements[name];
      if (input) input.addEventListener('blur', function () { trialValidate(name); });
      if (input && input.tagName === 'SELECT') input.addEventListener('change', function () { trialValidate(name); });
    });

    function openTrial(opener) {
      lastOpener = opener || null;
      trialSuccess.classList.remove('is-visible');
      trialSuccess.textContent = '';
      dialog.showModal();
      var first = trialForm.elements.child;
      if (first) first.focus();
    }

    function closeTrial() {
      dialog.close();
    }

    document.querySelectorAll('[data-open-trial]').forEach(function (btn) {
      btn.addEventListener('click', function () { openTrial(btn); });
    });

    if (closeBtn) closeBtn.addEventListener('click', closeTrial);

    // клик по подложке закрывает окно
    dialog.addEventListener('click', function (e) {
      if (e.target === dialog) closeTrial();
    });

    dialog.addEventListener('close', function () {
      if (lastOpener) lastOpener.focus();
      lastOpener = null;
    });

    trialForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var ok = true;
      Object.keys(trialRules).forEach(function (name) {
        if (!trialValidate(name)) ok = false;
      });
      if (!ok) {
        var firstInvalid = trialForm.querySelector('.is-invalid');
        if (firstInvalid) firstInvalid.focus();
        return;
      }
      trialSuccess.textContent = 'Спасибо! Заявка принята, мы перезвоним для подтверждения времени.';
      trialSuccess.classList.add('is-visible');
      trialForm.reset();
      trialForm.querySelectorAll('.is-invalid').forEach(function (el) { el.classList.remove('is-invalid'); });
      trialForm.querySelectorAll('.has-error').forEach(function (el) { el.classList.remove('has-error'); });
    });
  }
})();
