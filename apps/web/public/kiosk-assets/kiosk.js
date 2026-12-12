/*
 * Mejora progresiva del kiosco. ES2017 como máximo (Safari 12): sin `?.`, `??`,
 * módulos ni `Promise.finally`. Sin este script todo sigue funcionando con
 * formularios normales.
 */
(function () {
  'use strict';

  var REFRESH_MS = 5 * 60 * 1000;
  var RETRY_MS = 60 * 1000;
  var IDLE_MS = 60 * 1000;
  var TIME_ZONE = 'Europe/Madrid';

  var body = document.body;
  var locale = body.getAttribute('data-locale') || 'es-ES';
  var lastTouch = 0;
  var lastRefresh = Date.now();
  var nextDelay = REFRESH_MS;
  var refreshing = false;
  var mode = null;

  var timeFormat = new Intl.DateTimeFormat(locale, { timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit', hour12: false });
  var dateFormat = new Intl.DateTimeFormat(locale, { timeZone: TIME_ZONE, weekday: 'long', day: 'numeric', month: 'long' });
  var hourFormat = new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, hour: '2-digit', hour12: false });

  /* ---------- puente con la app nativa (fase 2) ---------- */
  function post(message) {
    try {
      var handler = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.avyraKiosk;
      if (handler) handler.postMessage(message);
    } catch (e) {
      /* en Safari no hay puente: nada que hacer */
    }
  }

  /* ---------- reloj y modo noche ---------- */
  function tick() {
    var now = new Date();
    var clock = document.querySelector('[data-clock]');
    var date = document.querySelector('[data-date]');
    if (clock) clock.textContent = timeFormat.format(now);
    if (date) date.textContent = dateFormat.format(now);

    var hour = parseInt(hourFormat.format(now), 10) % 24;
    var next = hour >= 22 || hour < 7 ? 'night' : 'day';
    body.classList.toggle('night', next === 'night');
    if (next !== mode) {
      mode = next;
      post({ type: 'mode', mode: next, version: 1 });
    }
  }

  /* ---------- avisos ---------- */
  function show(id, visible) {
    var el = document.getElementById(id);
    if (el) el.hidden = !visible;
  }

  var errorTimer = null;
  function flashError() {
    show('kiosk-error', true);
    clearTimeout(errorTimer);
    errorTimer = setTimeout(function () { show('kiosk-error', false); }, 4000);
  }

  /* ---------- refresco ---------- */
  function busy() {
    var active = document.activeElement;
    var typing = active && active.tagName === 'INPUT' && active.type === 'text';
    return typing || Date.now() - lastTouch < IDLE_MS;
  }

  async function refresh() {
    if (refreshing) return;
    refreshing = true;
    try {
      var response = await fetch(window.location.pathname, { cache: 'no-store', credentials: 'same-origin' });
      if (!response.ok) throw new Error('status ' + response.status);
      var parsed = new DOMParser().parseFromString(await response.text(), 'text/html');
      var fresh = parsed.getElementById('kiosk-root');
      if (!fresh) throw new Error('no root');
      document.getElementById('kiosk-root').innerHTML = fresh.innerHTML;
      show('kiosk-offline', false);
      nextDelay = REFRESH_MS;
      tick();
    } catch (e) {
      // Se queda lo que había en pantalla; una recarga dejaría la página de error de Safari.
      show('kiosk-offline', true);
      nextDelay = RETRY_MS;
    }
    lastRefresh = Date.now();
    refreshing = false;
  }

  function maybeRefresh() {
    if (Date.now() - lastRefresh >= nextDelay && !busy()) refresh();
  }

  /* ---------- formularios ---------- */
  function encode(form) {
    var parts = [];
    for (var i = 0; i < form.elements.length; i++) {
      var el = form.elements[i];
      if (!el.name || (el.type === 'radio' && !el.checked)) continue;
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

  async function submit(form) {
    if (form.getAttribute('data-sending')) return;
    var kind = form.getAttribute('data-kiosk');
    var isToggle = kind === 'task.toggle' || kind === 'shopping.toggle';
    var question = form.getAttribute('data-confirm');
    if (question && !window.confirm(question)) return;

    var payload = encode(form);
    var wanted = isToggle && form.elements.namedItem('done').value === '1';
    if (isToggle) setChecked(form, wanted);
    form.setAttribute('data-sending', '1');
    try {
      var response = await fetch(form.getAttribute('action'), {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: payload,
      });
      if (!response.ok) throw new Error('status ' + response.status);
      if (!isToggle) {
        form.reset();
        if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
        await refresh();
      }
    } catch (e) {
      if (isToggle) setChecked(form, !wanted);
      flashError();
    }
    form.removeAttribute('data-sending');
  }

  document.addEventListener('submit', function (event) {
    var form = event.target;
    if (!form.getAttribute || !form.getAttribute('data-kiosk')) return;
    event.preventDefault();
    submit(form);
  });

  ['touchstart', 'mousedown', 'keydown', 'input'].forEach(function (name) {
    document.addEventListener(name, function () { lastTouch = Date.now(); }, { passive: true });
  });

  tick();
  setInterval(tick, 15 * 1000);
  setInterval(maybeRefresh, 15 * 1000);
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) {
      tick();
      maybeRefresh();
    }
  });
  post({ type: 'ready', version: 1 });
})();
