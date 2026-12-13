/*
 * Mejora progresiva del kiosco. ES2017 como máximo (Safari 12): sin `?.`, `??`,
 * módulos, `Promise.finally` ni eventos de puntero. Sin este script todo sigue
 * funcionando con enlaces y formularios normales.
 */
(function () {
  'use strict';

  var REFRESH_MS = 5 * 60 * 1000;
  var RETRY_MS = 60 * 1000;
  var IDLE_MS = 30 * 1000;
  var TYPING_IDLE_MS = 2 * 60 * 1000;
  var POP_MS = 450;
  var ARMED_MS = 4000;
  var SCROLLERS = '.challenge-list, .page-body, .scroll, .wx-home';
  // Caja que avisa de que hay más y lista que se desplaza dentro de ella.
  var OVERFLOWS = [['.page', '.page-body'], ['.kid', '.challenge-list'], ['.view', '.scroll']];
  var TIME_ZONE = 'Europe/Madrid';
  var CONFETTI = ['#6236d9', '#e8a317', '#258a4d', '#d93a42', '#3b7fd9'];

  var body = document.body;
  var locale = body.getAttribute('data-locale') || 'es-ES';
  var section = body.getAttribute('data-section') || 'calendar';
  var week = parseInt(body.getAttribute('data-week'), 10) || 0;
  var lastTouch = Date.now();
  var lastRefresh = Date.now();
  var nextDelay = REFRESH_MS;
  // Sólo se aplica la última petición: un toque invalida las que estén en vuelo.
  var latest = 0;
  var mode = null;

  var timeFormat = new Intl.DateTimeFormat(locale, { timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit', hour12: false });
  var dateFormat = new Intl.DateTimeFormat(locale, { timeZone: TIME_ZONE, weekday: 'long', day: 'numeric', month: 'long' });
  var clockFormat = new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit', hour12: false });

  function all(selector, root) {
    return (root || document).querySelectorAll(selector);
  }

  /* ---------- puente con la app nativa ---------- */
  function bridge() {
    return window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.avyraKiosk;
  }
  function post(message) {
    try {
      var handler = bridge();
      if (handler) handler.postMessage(message);
    } catch (e) {
      /* en Safari no hay puente: nada que hacer */
    }
  }

  /** La app 0.2.0 se anuncia: sólo entonces un toque puede deshacer el «Me voy». */
  function markNative() {
    body.classList.toggle('can-away', Boolean(bridge()) && window.avyraKioskNative >= 2);
  }

  /** Lo llama la app cuando un toque enciende la pantalla tras un «Me voy». */
  window.avyraKioskWake = function () {
    body.removeAttribute('data-away');
    lastTouch = Date.now();
    showSaver();
    tick();
  };

  /* ---------- reloj, noche y animación ---------- */
  /** La app tapa la web en el horario de apagado y fuera de casa: ahí no se anima nada. */
  function screenIsBlack(minute) {
    if (!bridge()) return false;
    var override = body.getAttribute('data-override');
    if (override === 'on') return false;
    if (override === 'off' || body.getAttribute('data-away') === '1') return true;
    var start = parseInt(body.getAttribute('data-off-start'), 10);
    var end = parseInt(body.getAttribute('data-off-end'), 10);
    if (isNaN(start) || isNaN(end) || start === end) return false;
    return start < end ? minute >= start && minute < end : minute >= start || minute < end;
  }

  function tick() {
    var now = new Date();
    var time = timeFormat.format(now);
    var date = dateFormat.format(now);
    date = date.charAt(0).toUpperCase() + date.slice(1);
    all('[data-clock]').forEach(function (el) { el.textContent = time; });
    all('[data-date]').forEach(function (el) { el.textContent = date; });

    var clock = clockFormat.format(now).split(':');
    var hour = parseInt(clock[0], 10) % 24;
    var next = hour >= 22 || hour < 7 ? 'night' : 'day';
    body.classList.toggle('night', next === 'night');
    body.classList.toggle('still', screenIsBlack(hour * 60 + parseInt(clock[1], 10)));
    if (next !== mode) {
      mode = next;
      post({ type: 'mode', mode: next, version: 1 });
    }
  }

  function scheduleMinute() {
    setTimeout(function () {
      tick();
      scheduleMinute();
    }, 60 * 1000 - (Date.now() % (60 * 1000)) + 50);
  }

  /* ---------- avisos ---------- */
  function show(id, visible) {
    var el = document.getElementById(id);
    if (el) el.hidden = !visible;
    // El aviso encoge el contenido: puede haber cambiado qué cabe.
    markOverflow();
  }

  var errorTimer = null;
  function flashError() {
    show('kiosk-error', true);
    clearTimeout(errorTimer);
    errorTimer = setTimeout(function () { show('kiosk-error', false); }, 4000);
  }

  var savedTimer = null;
  function flashSaved() {
    show('kiosk-saved', true);
    clearTimeout(savedTimer);
    savedTimer = setTimeout(function () { show('kiosk-saved', false); }, 2500);
  }

  /* ---------- formularios para añadir ---------- */
  function formOpen() {
    return Boolean(document.querySelector('.sheet-toggle:checked'));
  }

  function resetSheet(sheet) {
    var form = sheet.querySelector('form');
    form.reset();
    form.querySelector('.sheet-error').hidden = true;
  }

  function closeSheets() {
    all('.sheet-toggle:checked').forEach(function (toggle) {
      toggle.checked = false;
      resetSheet(toggle.parentNode.querySelector('.sheet'));
    });
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  }

  /** Tocar un día de la semana abre el evento nuevo en ese día. */
  function addOn(day) {
    var toggle = document.getElementById('add-event');
    if (!toggle) return;
    var sheet = toggle.parentNode.querySelector('.sheet');
    resetSheet(sheet);
    var radio = sheet.querySelector('input[name="day"][value="' + day + '"]');
    if (radio) radio.checked = true;
    toggle.checked = true;
  }

  /** Una opción quita la contraria: día suelto o de la semana; hoy/mañana o días fijos. */
  function exclusive(input) {
    var form = input.form;
    var other = { day: 'date', date: 'day', when: 'wd', wd: 'when' }[input.name];
    if (!form || !other) return;
    form.querySelectorAll('input[name="' + other + '"]').forEach(function (el) {
      if (el.type === 'date') el.value = '';
      else el.checked = false;
    });
  }

  /* ---------- secciones y menú ---------- */
  function closeMenu() {
    var toggle = document.getElementById('rail-open');
    if (toggle) toggle.checked = false;
  }

  /** «Hay más» en lo que no cabe: hojas de la semana, retos y listas. */
  function markOverflow() {
    OVERFLOWS.forEach(function (pair) {
      all(pair[0]).forEach(function (box) {
        var list = box.querySelector(pair[1]);
        if (list) box.classList.toggle('more', list.scrollHeight - list.scrollTop - list.clientHeight > 4);
      });
    });
  }

  function applySection() {
    body.setAttribute('data-section', section);
    all('.view').forEach(function (view) {
      view.classList.toggle('on', view.getAttribute('data-view') === section);
    });
    all('[data-goto]').forEach(function (link) {
      link.classList.toggle('on', link.getAttribute('data-goto') === section);
    });
    markOverflow();
  }

  /* ---------- salvapantallas ---------- */
  function saving() {
    return body.classList.contains('saving');
  }

  function showSaver() {
    closeMenu();
    closeSheets();
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    body.classList.add('saving');
    section = 'calendar';
    applySection();
    if (week !== 0) {
      week = 0;
      refresh();
    }
  }

  function hideSaver() {
    body.classList.remove('saving');
    lastTouch = Date.now();
    markOverflow();
  }

  function pendingText() {
    var active = document.activeElement;
    return Boolean(active && active.tagName === 'INPUT' && active.type === 'text' && active.value);
  }

  function checkIdle() {
    if (saving()) return;
    if (Date.now() - lastTouch >= (pendingText() || formOpen() ? TYPING_IDLE_MS : IDLE_MS)) showSaver();
  }

  /* ---------- refresco ---------- */
  function copySaver(doc) {
    var mine = document.getElementById('kiosk-saver');
    var fresh = doc.getElementById('kiosk-saver');
    if (!mine || !fresh) return;
    // Sólo lo que cambia con el tiempo: rehacer el cielo entero reiniciaría la animación.
    mine.className = fresh.className;
    mine.querySelector('.saver-temps').innerHTML = fresh.querySelector('.saver-temps').innerHTML;
    var orb = mine.querySelector('.orb');
    var next = fresh.querySelector('.orb');
    if (orb && next) {
      orb.className = next.className;
      orb.setAttribute('style', next.getAttribute('style'));
    }
  }

  function wonKids() {
    var out = {};
    all('.kid.is-won').forEach(function (kid) { out[kid.getAttribute('data-kid')] = true; });
    return out;
  }

  async function refresh() {
    var mine = ++latest;
    try {
      var url = window.location.pathname + '?s=' + section + '&w=' + week;
      var response = await fetch(url, { cache: 'no-store', credentials: 'same-origin' });
      if (!response.ok) throw new Error('status ' + response.status);
      var parsed = new DOMParser().parseFromString(await response.text(), 'text/html');
      var fresh = parsed.getElementById('kiosk-root');
      if (!fresh) throw new Error('no root');
      // Con un formulario abierto no se repinta: se llevaría lo que se está escribiendo.
      if (mine !== latest || formOpen()) return;
      // Repintar no puede devolver al principio la lista que se estaba usando.
      var sameWeek = parsed.body.getAttribute('data-week') === body.getAttribute('data-week');
      var tops = Array.prototype.map.call(all(SCROLLERS), function (el) { return el.scrollTop; });
      document.getElementById('kiosk-root').innerHTML = fresh.innerHTML;
      ['data-week', 'data-away', 'data-override', 'data-off-start', 'data-off-end'].forEach(function (name) {
        var value = parsed.body.getAttribute(name);
        if (value === null) body.removeAttribute(name);
        else body.setAttribute(name, value);
      });
      copySaver(parsed);
      show('kiosk-offline', false);
      nextDelay = REFRESH_MS;
      applySection();
      if (sameWeek) {
        all(SCROLLERS).forEach(function (el, i) { el.scrollTop = tops[i] || 0; });
        markOverflow();
      }
      tick();
    } catch (e) {
      // Se queda lo que había en pantalla; una recarga dejaría la página de error de Safari.
      if (mine !== latest) return;
      show('kiosk-offline', true);
      nextDelay = RETRY_MS;
    }
    lastRefresh = Date.now();
  }

  function maybeRefresh() {
    var using = !saving() && (pendingText() || formOpen() || Date.now() - lastTouch < IDLE_MS);
    if (Date.now() - lastRefresh >= nextDelay && !using) refresh();
  }

  /* ---------- formularios ---------- */
  function encode(form) {
    var parts = [];
    for (var i = 0; i < form.elements.length; i++) {
      var el = form.elements[i];
      if (!el.name || ((el.type === 'radio' || el.type === 'checkbox') && !el.checked)) continue;
      parts.push(encodeURIComponent(el.name) + '=' + encodeURIComponent(el.value));
    }
    return parts.join('&');
  }

  function setChecked(form, checked) {
    var button = form.querySelector('.check');
    var done = form.elements.namedItem('done');
    if (button) {
      button.classList.toggle('done', checked);
      button.setAttribute('aria-pressed', checked ? 'true' : 'false');
    }
    // El campo oculto lleva lo que se pedirá en el siguiente toque.
    if (done) done.value = checked ? '0' : '1';
  }

  /** Marca la carita pulsada (o ninguna) en las tres de un reto. */
  function setFace(faces, level) {
    faces.querySelectorAll('form').forEach(function (form) {
      var button = form.querySelector('.face-btn');
      var own = button.getAttribute('data-level');
      var on = own === level;
      button.classList.toggle('on', on);
      button.classList.toggle('pop', on);
      button.setAttribute('aria-pressed', on ? 'true' : 'false');
      form.elements.namedItem('level').value = on ? 'none' : own;
    });
  }

  function currentFace(faces) {
    var on = faces.querySelector('.face-btn.on');
    return on ? on.getAttribute('data-level') : 'none';
  }

  function confetti(kid) {
    for (var i = 0; i < 28; i++) {
      var piece = document.createElement('i');
      piece.className = 'confetti';
      piece.style.background = CONFETTI[i % CONFETTI.length];
      piece.style.left = 8 + ((i * 37) % 84) + '%';
      piece.style.top = 70 + (i % 4) * 14 + 'px';
      piece.style.animationDelay = (i % 7) * 0.05 + 's';
      piece.style.setProperty('--dx', ((i % 9) - 4) * 14 + 'px');
      piece.style.setProperty('--turn', (i % 2 ? 260 : -220) + 'deg');
      kid.appendChild(piece);
    }
    setTimeout(function () {
      kid.querySelectorAll('.confetti').forEach(function (piece) { piece.parentNode.removeChild(piece); });
    }, 1900);
  }

  async function send(form, payload) {
    var response = await fetch(form.getAttribute('action'), {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: payload,
    });
    if (!response.ok) throw new Error('status ' + response.status);
    return response.json();
  }

  /**
   * «¿Seguro?» en el propio botón, tocando dos veces: dentro de la app no hay
   * diálogos del navegador (`confirm` devuelve siempre que no).
   */
  function confirmed(form) {
    var question = form.getAttribute('data-confirm');
    if (!question) return true;
    var button = form.querySelector('button');
    if (button.classList.contains('armed')) return true;
    button.classList.add('armed');
    button.setAttribute('data-question', question);
    setTimeout(function () { button.classList.remove('armed'); }, ARMED_MS);
    return false;
  }

  async function submit(form) {
    var kind = form.getAttribute('data-kiosk');
    var faces = kind === 'challenge.mark' ? form.parentNode : null;
    var lock = faces || form;
    if (lock.getAttribute('data-sending')) return;
    if (!confirmed(form)) return;
    var adding = kind === 'event.add' || kind === 'task.add';
    if (adding) {
      var title = form.elements.namedItem('title');
      if (!title.value.trim()) {
        form.querySelector('.sheet-error').hidden = false;
        title.focus();
        return;
      }
    }

    var payload = encode(form);
    var isToggle = kind === 'task.toggle' || kind === 'shopping.toggle';
    var wanted = isToggle && form.elements.namedItem('done').value === '1';
    var before = faces ? currentFace(faces) : null;
    var won = faces ? wonKids() : null;
    var button = form.querySelector('button');
    var tapped = Date.now();

    latest++;
    if (isToggle) setChecked(form, wanted);
    if (faces) setFace(faces, form.elements.namedItem('level').value);
    if (kind === 'calendar.refresh') button.classList.add('is-busy');
    lock.setAttribute('data-sending', '1');
    try {
      var result = await send(form, payload);
      if (kind === 'screen.brightness') {
        all('[data-brightness]').forEach(function (el) { el.textContent = result.brightness + '%'; });
        post({ type: 'sync', version: 1 });
      } else if (adding) {
        closeSheets();
        await refresh();
        flashSaved();
      } else if (kind === 'screen.away') {
        // La app pregunta ya a Avyra y apaga; debajo queda el salvapantallas.
        post({ type: 'sync', version: 1 });
        body.setAttribute('data-away', '1');
        showSaver();
        tick();
      } else if (faces) {
        // Que la carita termine de saltar antes de repintar.
        await new Promise(function (resolve) { setTimeout(resolve, Math.max(0, POP_MS - (Date.now() - tapped))); });
        await refresh();
        all('.kid.is-won').forEach(function (kid) {
          if (!won[kid.getAttribute('data-kid')]) confetti(kid);
        });
      } else if (!isToggle) {
        if (kind !== 'calendar.refresh') {
          form.reset();
          if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
        }
        await refresh();
      }
    } catch (e) {
      if (isToggle) setChecked(form, !wanted);
      if (faces) setFace(faces, before);
      flashError();
    }
    if (kind === 'calendar.refresh') button.classList.remove('is-busy');
    lock.removeAttribute('data-sending');
  }

  /* ---------- eventos ---------- */
  document.addEventListener('submit', function (event) {
    var form = event.target;
    if (!form.getAttribute || !form.getAttribute('data-kiosk')) return;
    event.preventDefault();
    submit(form);
  });

  document.addEventListener('change', function (event) {
    var input = event.target;
    if (input.classList.contains('sheet-toggle')) {
      if (!input.checked) resetSheet(input.parentNode.querySelector('.sheet'));
      return;
    }
    exclusive(input);
  });

  document.addEventListener('click', function (event) {
    var link = event.target.closest ? event.target.closest('a') : null;
    if (!link) {
      var page = event.target.closest ? event.target.closest('.page[data-day]') : null;
      if (page && !event.target.closest('form')) addOn(page.getAttribute('data-day'));
      return;
    }
    if (link.id === 'kiosk-saver') {
      // El primer toque sólo quita el salvapantallas.
      event.preventDefault();
      hideSaver();
    } else if (link.hasAttribute('data-goto')) {
      event.preventDefault();
      section = link.getAttribute('data-goto');
      closeMenu();
      applySection();
    } else if (link.hasAttribute('data-rest')) {
      event.preventDefault();
      showSaver();
    } else if (link.hasAttribute('data-week')) {
      event.preventDefault();
      week = parseInt(link.getAttribute('data-week'), 10) || 0;
      refresh();
    }
  });

  ['touchstart', 'touchmove', 'mousedown', 'wheel', 'keydown', 'input', 'scroll'].forEach(function (name) {
    // En captura: el desplazamiento de una lista no sube hasta el documento.
    document.addEventListener(name, function () { lastTouch = Date.now(); }, { capture: true, passive: true });
  });
  document.addEventListener('scroll', markOverflow, { capture: true, passive: true });
  window.addEventListener('resize', markOverflow);
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Tab') body.classList.add('kbd');
  });

  markNative();
  tick();
  markOverflow();
  // Con la fuente puesta cambian las alturas.
  if (document.fonts) document.fonts.ready.then(markOverflow);
  scheduleMinute();
  setInterval(tick, 15 * 1000);
  setInterval(checkIdle, 1000);
  setInterval(maybeRefresh, 15 * 1000);
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) {
      tick();
      maybeRefresh();
    }
  });
  post({ type: 'ready', version: 1 });
})();
