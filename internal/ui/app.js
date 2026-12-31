/* Greenroom portal. Plain JS, hash routing, no build step.
   Visual system designed in Magic Patterns and ported to vanilla CSS. */
(function () {
  'use strict';

  var app = document.getElementById('app');
  var crumbs = document.getElementById('crumbs');
  var me = { actor: '', auth: false, version: '' };
  var timer = null;
  var source = null;
  var envView = null;
  // navSeq counts navigations; a response that arrives after the user has
  // left its page compares against it and is dropped.
  var navSeq = 0;
  var closeModal = null;
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------- theme ----------
  // boot.js picked the theme before the first paint.
  var theme = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  function applyTheme() {
    document.documentElement.setAttribute('data-theme', theme);
    var b = document.getElementById('btn-theme');
    if (b) b.innerHTML = theme === 'dark' ? I.sun : I.moon;
  }

  // ---------- icons ----------
  function svg(inner, size) {
    return '<svg width="' + (size || 15) + '" height="' + (size || 15) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + inner + '</svg>';
  }
  var I = {
    chevron: svg('<path d="m9 18 6-6-6-6"/>', 13),
    refresh: svg('<path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/>', 13),
    logout: svg('<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/>', 13),
    sun: svg('<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>'),
    moon: svg('<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>'),
    x: svg('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'),
    alert: svg('<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>', 16),
    folder: svg('<path d="M12 10v6"/><path d="M9 13h6"/><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>', 19),
    check: svg('<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>'),
    info: svg('<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>'),
    calendar: svg('<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/>', 19),
    xcircle: svg('<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/>'),
    ring: '<svg width="13" height="13" viewBox="0 0 16 16" class="ring" aria-hidden="true"><circle cx="8" cy="8" r="6.4" stroke="currentColor" stroke-width="2" fill="none" opacity="0.25"/><path d="M8 1.6a6.4 6.4 0 0 1 6.4 6.4" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none"/></svg>'
  };
  document.getElementById('btn-reload').innerHTML = I.refresh + '<span>Reload config</span>';
  document.getElementById('btn-logout').innerHTML = I.logout + '<span>Sign out</span>';
  applyTheme();

  // ---------- helpers ----------
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };

  function api(path, opts) {
    opts = opts || {};
    var headers = Object.assign({ 'X-Requested-With': 'greenroom' }, opts.headers || {});
    if (opts.body && typeof opts.body !== 'string') { opts.body = JSON.stringify(opts.body); headers['Content-Type'] = 'application/json'; }
    return fetch(path, Object.assign({}, opts, { headers: headers })).then(function (res) {
      if (res.status === 401) { location.href = '/login' + location.hash; throw new Error('signed out'); }
      return res.text().then(function (text) {
        var data = null;
        try { data = text ? JSON.parse(text) : null; } catch (e) { data = { error: text }; }
        if (!res.ok) throw new Error((data && data.error) || res.statusText);
        return data;
      });
    });
  }

  function toast(title, kind, body) {
    var el = document.createElement('div');
    el.className = 'toast card ' + (kind || 'info');
    if (kind === 'error') el.setAttribute('role', 'alert');
    el.innerHTML = (kind === 'ok' ? I.check : kind === 'error' ? I.xcircle : I.info) +
      '<div style="min-width:0;flex:1"><div class="tt">' + esc(title) + '</div>' + (body ? '<div class="tb">' + esc(body) + '</div>' : '') + '</div>' +
      '<button class="btn icon ghost x" aria-label="Dismiss">' + I.x + '</button>';
    var remove = function () { if (el.classList.contains('leaving')) return; el.classList.add('leaving'); setTimeout(function () { el.remove(); }, 180); };
    el.querySelector('.x').addEventListener('click', remove);
    var box = document.getElementById('toasts');
    if (kind === 'error') {
      // An error stays until it is dismissed: it is often the only
      // explanation. The same error again replaces the one already shown.
      Array.prototype.forEach.call(box.querySelectorAll('.toast.error'), function (t) { if (t.textContent === el.textContent) t.remove(); });
      // A few stay at most, and none stays over an open dialog, whose own
      // controls it would cover.
      var old = box.querySelectorAll('.toast.error');
      if (old.length >= 3) old[0].remove();
      box.appendChild(el);
      if (document.querySelector('.modal')) setTimeout(remove, 8000);
      return;
    }
    box.appendChild(el);
    var left = null;
    var hold = function () { clearTimeout(left); };
    var start = function () { hold(); if (!el.matches(':hover, :focus-within')) left = setTimeout(remove, 5200); };
    el.addEventListener('mouseenter', hold);
    el.addEventListener('focusin', hold);
    el.addEventListener('mouseleave', start);
    el.addEventListener('focusout', function () { setTimeout(start, 0); });
    start();
  }

  function ago(iso) {
    if (!iso) return 'never';
    var t = new Date(iso).getTime();
    if (isNaN(t) || t <= 0 || new Date(iso).getFullYear() < 2000) return 'never';
    var s = Math.max(0, (Date.now() - t) / 1000);
    if (s < 60) return Math.floor(s) + 's ago';
    if (s < 3600) return Math.floor(s / 60) + 'm ago';
    if (s < 86400 * 2) return Math.floor(s / 3600) + 'h ' + Math.floor((s % 3600) / 60) + 'm ago';
    return Math.floor(s / 86400) + 'd ago';
  }
  function when(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime()) || d.getFullYear() < 2000) return '';
    return d.toLocaleString();
  }
  function dur(ns) {
    if (ns == null) return '';
    var ms = ns / 1e6;
    if (ms < 1000) return Math.round(ms) + 'ms';
    if (ms < 60000) return (ms / 1000).toFixed(1) + 's';
    var m = Math.floor(ms / 60000), s = Math.round((ms % 60000) / 1000);
    return m + 'm' + (s ? ' ' + s + 's' : '');
  }
  function pct(v) { return v == null ? '' : (Math.round(v * 100) / 100).toFixed(2) + '%'; }
  function badge(kind, label, o) {
    o = o || {};
    return '<span class="badge ' + esc(kind) + (o.size ? ' ' + o.size : '') + (o.upper ? ' upper' : '') + '">' +
      (o.dot ? '<span class="dot' + (o.pulse === false ? '' : ' pulse') + '"></span>' : '') + esc(label) + '</span>';
  }
  function chip(kind, label) { return '<span class="chip ' + esc(kind) + '">' + esc(label) + '</span>'; }
  function statusBadge(st) {
    var map = { ok: 'green', failed: 'red', running: 'blue', cancelled: 'grey', skipped: 'grey' };
    return badge(map[st] || 'grey', st, { dot: st === 'running' });
  }
  function readinessBadge(r, size) {
    var label = { green: 'GREEN', amber: 'AMBER', red: 'RED' }[r] || String(r || '').toUpperCase();
    return badge(r || 'grey', label, { dot: true, size: size, upper: true });
  }
  function ring(r) {
    var size = 96, rr = size / 2 - 4, c = 2 * Math.PI * rr;
    var frac = { green: 1, amber: 0.62, red: 0.28 }[r] || 0.28;
    var dash = (c * frac).toFixed(2);
    return '<div class="ringwrap"><svg width="' + size + '" height="' + size + '" aria-hidden="true">' +
      '<circle class="track" cx="48" cy="48" r="' + rr + '" fill="none" stroke-width="2"/>' +
      '<circle class="arc ' + esc(r) + '" cx="48" cy="48" r="' + rr + '" fill="none" stroke-width="2.5" style="--gr-dash:' + dash + ';stroke-dasharray:' + dash + ' ' + c.toFixed(2) + '"/>' +
      '</svg>' + readinessBadge(r, 'lg') + '</div>';
  }
  function bucketLabel(i, n, hours) {
    var minutesAgo = Math.round((n - 1 - i) * (hours * 60 / n));
    if (minutesAgo === 0) return 'now';
    var h = Math.floor(minutesAgo / 60), m = minutesAgo % 60;
    if (h === 0) return m + 'm ago';
    return m === 0 ? h + 'h ago' : h + 'h ' + m + 'm ago';
  }
  function spark(points, hours) {
    if (!points || !points.length) return '<span class="muted small">no data</span>';
    var n = points.length;
    return '<span class="spark" role="img" aria-label="uptime sparkline">' + points.map(function (p, i) {
      var cls = p === 1 ? 'ok' : p === 0 ? 'bad' : '';
      var h = p === 1 ? (58 + ((i * 13) % 42)) + '%' : '';
      var word = p === 1 ? 'up' : p === 0 ? 'down' : 'no sample';
      return '<i class="' + cls + '" style="--i:' + i + (h ? ';height:' + h : '') + '" title="' + esc(bucketLabel(i, n, hours || 24) + ': ' + word) + '"></i>';
    }).join('') + '</span>';
  }
  function countUp(container) {
    var els = container.querySelectorAll('[data-count]');
    Array.prototype.forEach.call(els, function (el) {
      var target = parseFloat(el.getAttribute('data-count'));
      var dec = parseInt(el.getAttribute('data-decimals') || '0', 10);
      var suffix = el.getAttribute('data-suffix') || '';
      if (reduceMotion || !isFinite(target)) { el.textContent = target.toFixed(dec) + suffix; return; }
      var start = performance.now(), d = 900;
      var tick = function (now) {
        var t = Math.min(1, (now - start) / d), e = 1 - Math.pow(1 - t, 3);
        el.textContent = (target * e).toFixed(dec) + suffix;
        if (t < 1) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  }
  // setCurrent marks a nav item or tab as the current one, for the eye and for
  // a screen reader.
  function setCurrent(a, on) {
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  function setNav(which) {
    Array.prototype.forEach.call(document.querySelectorAll('#topnav a'), function (a) { setCurrent(a, a.getAttribute('data-nav') === which); });
    // On a narrow bar the nav scrolls; keep the active section in view.
    var nav = document.getElementById('topnav'), act = nav.querySelector('a.active');
    if (act && nav.scrollWidth > nav.clientWidth) {
      var left = act.offsetLeft - nav.offsetLeft, right = left + act.offsetWidth;
      if (left < nav.scrollLeft) nav.scrollLeft = Math.max(0, left - 8);
      else if (right > nav.scrollLeft + nav.clientWidth) nav.scrollLeft = right - nav.clientWidth + 8;
    }
  }
  function setCrumbs(parts) {
    crumbs.innerHTML = parts.map(function (p) {
      return I.chevron + (p.href ? '<a href="' + esc(p.href) + '">' + esc(p.label) + '</a>' : '<span>' + esc(p.label) + '</span>');
    }).join('');
    document.title = parts.map(function (p) { return p.label; }).reverse().concat('Greenroom').join(' | ');
  }
  function stopLive() {
    if (timer) { clearInterval(timer); timer = null; }
    if (source) { source.close(); source = null; }
  }
  function busy(btn, label) {
    btn.disabled = true;
    btn.innerHTML = I.ring + '<span>' + esc(label) + '</span>';
  }
  // idle says a timer may redraw the page: no dialog is open and no button on
  // it is waiting for its request.
  function idle() { return !closeModal && !app.querySelector('.btn .ring'); }
  // focusKey is a selector that finds an element again after a redraw: its id,
  // else its data attributes, else its address.
  function focusKey(el) {
    if (!el || el === app || el === document.body) return '';
    if (el.id) return '#' + CSS.escape(el.id);
    var data = Array.prototype.filter.call(el.attributes, function (a) { return a.name.indexOf('data-') === 0; });
    if (!data.length && el.hasAttribute('href')) data = [el.getAttributeNode('href')];
    return data.length ? el.tagName.toLowerCase() + data.map(function (a) { return '[' + a.name + '="' + CSS.escape(a.value) + '"]'; }).join('') : '';
  }
  // keepPlace runs a redraw of root and puts the keyboard focus and the
  // sideways scroll of its tables back where they were.
  function keepPlace(root, redraw) {
    var had = root.contains(document.activeElement) ? document.activeElement : null, key = focusKey(had);
    var lefts = Array.prototype.map.call(root.querySelectorAll('.scroll'), function (s) { return s.scrollLeft; });
    redraw();
    Array.prototype.forEach.call(root.querySelectorAll('.scroll'), function (s, i) { if (lefts[i]) s.scrollLeft = lefts[i]; });
    var again = key && !document.contains(had) ? root.querySelector(key) : null;
    if (again) again.focus({ preventScroll: true });
  }

  // ---------- modal ----------
  function modal(o, onMount) {
    if (closeModal) closeModal();
    var root = document.getElementById('modal-root');
    var back = document.activeElement, backKey = focusKey(back);
    var behind = document.querySelectorAll('.skip, .topbar, #app'), dirty = false, open = true;
    root.innerHTML = '<div class="modal-layer"><div class="modal-back"></div>' +
      '<div class="modal card" role="dialog" aria-modal="true" aria-labelledby="modal-title" tabindex="-1" style="max-width:' + (o.width || 520) + 'px">' +
      '<div class="m-head"><div class="t" id="modal-title">' + o.title + '</div><button class="btn icon ghost" data-close aria-label="Close dialog">' + I.x + '</button></div>' +
      '<div class="m-body">' + o.body + '</div>' + (o.footer ? '<div class="m-foot">' + o.footer + '</div>' : '') + '</div></div>';
    var box = root.querySelector('.modal'), body = root.querySelector('.m-body');
    var shown = function (list) { return Array.prototype.filter.call(list, function (el) { return !el.disabled && el.tabIndex >= 0 && el.getClientRects().length; }); };
    var onKey = function (e) {
      if (e.key === 'Escape') { close(); return; }
      if (e.key !== 'Tab') return;
      var stops = shown(box.querySelectorAll('a[href], button, input, select, textarea, summary')), at = document.activeElement;
      if (!stops.length) return;
      if (e.shiftKey && (at === stops[0] || at === box)) { e.preventDefault(); stops[stops.length - 1].focus(); }
      else if (!e.shiftKey && at === stops[stops.length - 1]) { e.preventDefault(); stops[0].focus(); }
    };
    var close = function () {
      if (!open) return;
      open = false;
      closeModal = null;
      root.innerHTML = '';
      document.removeEventListener('keydown', onKey);
      Array.prototype.forEach.call(behind, function (el) { el.inert = false; });
      document.body.style.overflow = '';
      document.body.style.paddingRight = '';
      var to = document.contains(back) ? back : backKey && document.querySelector(backKey);
      if (to) to.focus({ preventScroll: true });
    };
    closeModal = close;
    document.addEventListener('keydown', onKey);
    // The page behind can not be reached or scrolled; the padding stands in
    // for the scrollbar that goes away.
    document.body.style.paddingRight = (window.innerWidth - document.documentElement.clientWidth) + 'px';
    document.body.style.overflow = 'hidden';
    Array.prototype.forEach.call(behind, function (el) { el.inert = true; });
    ['input', 'change'].forEach(function (t) { box.addEventListener(t, function () { dirty = true; }); });
    // A stray click beside the dialog must not throw away what was filled in.
    root.querySelector('.modal-back').addEventListener('click', function () { if (!dirty) close(); });
    Array.prototype.forEach.call(root.querySelectorAll('[data-close]'), function (b) { b.addEventListener('click', close); });
    if (onMount) onMount(root, close);
    if (open && !box.contains(document.activeElement)) {
      var first = shown(body.querySelectorAll('input, select, textarea'))[0];
      if (first && first.type === 'radio') first = body.querySelector('input[type=radio]:checked') || first;
      (first || box).focus();
    }
    return close;
  }
  // enterClicks makes Enter in a one-line field press the button pick returns.
  function enterClicks(root, pick) {
    root.querySelector('.modal').addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' || e.target.tagName !== 'INPUT' || e.target.type === 'checkbox' || e.target.type === 'color') return;
      e.preventDefault();
      pick(e.target).click();
    });
  }
  // formError shows why a form was refused, scrolled into view. When the form
  // is gone by then, a toast carries the message instead.
  function formError(el, msg, title) {
    title = title || 'Not saved';
    if (!el || !document.contains(el)) { toast(title, 'error', msg); return; }
    el.innerHTML = '<div class="alert" role="alert">' + I.alert + '<div><b>' + esc(title) + '</b>' + (msg ? '<span class="small">' + esc(msg) + '</span>' : '') + '</div></div>';
    el.scrollIntoView({ block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' });
  }

  // ---------- overview ----------
  function skeletonCard(i) {
    var rows = [68, 84, 56, 62, 74, 70].map(function (w, j) {
      return '<div class="row"><div class="skel" style="width:' + w + 'px;height:10px"></div><div class="skel" style="width:' + (90 - j * 4) + 'px;height:10px"></div></div>';
    }).join('');
    return '<div class="card pad skel-card" style="--i:' + i + '"><div style="display:flex;gap:8px;align-items:center"><div class="skel" style="width:72px;height:20px;border-radius:999px"></div><div class="skel" style="width:150px;height:16px"></div></div>' +
      '<div class="skel" style="width:72%;height:11px;margin-top:12px"></div><div style="margin-top:16px;padding-top:14px;border-top:1px solid var(--gr-border)">' + rows + '</div></div>';
  }
  function renderOverview() {
    stopLive();
    envView = null;
    setCrumbs([{ label: 'Environments' }]);
    app.innerHTML = '<div class="spotlight"></div><div class="page"><header class="rise"><h1>Demo environments</h1><div class="skel" style="width:340px;height:12px;margin-top:10px"></div></header>' +
      '<div class="grid stagger">' + [0, 1, 2].map(skeletonCard).join('') + '</div></div>';
    var first = true, mine = navSeq;
    var draw = function (tick) {
      return Promise.all([api('/api/v1/overview'), api('/api/v1/demos?scope=upcoming&limit=5').catch(function () { return []; })]).then(function (res) {
        if (mine !== navSeq || (tick && !idle())) return;
        var data = res[0], envs = data.environments || [];
        var html = '<div class="spotlight"></div><div class="page' + (first ? '' : ' static') + '">' +
          '<header class="page-head rise"><div><h1>Demo environments</h1><div class="sub">' + envs.length + ' environment' + (envs.length === 1 ? '' : 's') + ' in <span class="mono dim">' + esc(data.environmentsDir) + '</span>, probed every <span class="mono dim">' + esc(data.probeInterval) + '</span></div></div>' +
          '<div class="actions"><button class="btn" id="act-new"><span>From a template</span></button><button class="btn primary" id="act-connect"><span>Connect environment</span></button></div></header>';
        if (data.loadError) html += '<div class="alert rise">' + I.alert + '<div><b>Some environments failed to load</b><span class="small dim mono">' + esc(data.loadError) + '</span></div></div>';
        if (data.debriefsPending > 0) {
          html += '<div class="alert info rise">' + I.info + '<div><b>' + esc(plural(data.debriefsPending, 'demo') + (data.debriefsPending === 1 ? ' needs' : ' need') + ' a debrief') + '</b>' +
            '<a href="#/debriefs" class="small">Open the debrief queue</a></div></div>';
        }
        if (!envs.length) {
          html += '<div id="setup" style="margin-top:24px"></div>';
        } else {
          // The example counts as an environment as soon as its files are
          // written, before its containers run: its note moves above the cards.
          html += (setup.starting || setup.command ? '<div id="su-result"></div>' : '') + demoStrip(res[1]) + '<div class="grid stagger">' + envs.map(envCard).join('') + '</div>';
        }
        keepPlace(app, function () { app.innerHTML = html + '</div>'; drawSetup(); drawExample(); });
        var nb = document.getElementById('act-new');
        if (nb) nb.addEventListener('click', newEnvDialog);
        document.getElementById('act-connect').addEventListener('click', function () { connectDialog(); });
        Array.prototype.forEach.call(app.querySelectorAll('[data-act]'), function (b) { b.addEventListener('click', function () { if (b.getAttribute('data-act') === 'new') newEnvDialog(); else connectDialog(); }); });
        first = false;
      });
    };
    draw().catch(function (e) { if (mine === navSeq) app.innerHTML = '<div class="alert">' + I.alert + '<div><b>Could not load</b>' + esc(e.message) + '</div></div>'; });
    timer = setInterval(function () { if (idle()) draw(true).catch(function () {}); }, 30000);
  }

  function envCard(e, i) {
    var applied = e.applied ? '<b class="mono">' + esc(e.applied.setId) + '</b> <span class="muted">· ' + ago(e.applied.at) + '</span>' : '<span class="muted">never reset</span>';
    var chips = (e.down ? ' ' + chip('red', e.down + ' down') : '') + (e.warn ? ' ' + chip('amber', e.warn + ' warn') : '');
    var name = [e.title, e.readiness, e.summary, e.busy ? 'busy' : '', e.liveDemo ? 'live demo' : ''].filter(Boolean).join(', ');
    return '<a class="card link env-card pad" href="#/env/' + esc(e.name) + '" aria-label="' + esc(name) + '" style="--i:' + i + '">' +
      '<h2>' + readinessBadge(e.readiness) + '<span class="title"><b>' + esc(e.title) + '</b><span>' + esc(e.summary) + '</span></span>' +
      (e.busy ? badge('blue', 'busy', { dot: true }) : '') + (e.liveDemo ? badge('green', 'live demo', { dot: true }) : '') + '</h2>' +
      '<dl>' +
      '<div><dt>Pinned</dt><dd><b class="mono">' + esc(e.pinned || 'none') + '</b></dd></div>' +
      '<div><dt>Applied</dt><dd>' + applied + '</dd></div>' +
      '<div><dt>Dependencies</dt><dd><b class="num">' + e.deps + '</b>' + chips + '</dd></div>' +
      '<div><dt>Stale</dt><dd style="color:' + (e.stale ? 'var(--gr-amber-text)' : 'var(--gr-green-text)') + '">' + (e.stale ? e.stale + ' item' + (e.stale === 1 ? '' : 's') : 'fresh') + '</dd></div>' +
      '<div><dt>Uptime 24h</dt><dd>' + (e.lastProbe ? '<b class="num">' + pct(e.uptime24h) + '</b>' : '<span class="muted">no samples</span>') + '</dd></div>' +
      '<div><dt>Next demo</dt><dd>' + (e.liveDemo ? badge('green', 'live until ' + hm(e.liveDemo.end), { dot: true }) : e.nextDemo ? '<b>' + esc(dayLabel(e.nextDemo.start) + ', ' + hm(e.nextDemo.start)) + '</b>' : '<span class="muted">none booked</span>') + '</dd></div>' +
      '<div><dt>Owner</dt><dd>' + esc(e.owner || '') + '</dd></div>' +
      '</dl>' + templateLine(e.template) + '</a>';
  }

  function templateLine(t) {
    if (!t || !t.name) return '';
    return '<div class="tpl-line"><span class="muted">' + esc(t.productType || t.name) + '</span>' + (t.modules || []).map(function (m) { return chip('green', m); }).join('') + '</div>';
  }

  // ---------- first-run setup ----------
  // starting, resultHtml and command are the state of "Start the example"; they
  // live here so a redraw of the page shows them again.
  var setup = { data: null, sel: null, dockerDone: false, starting: false, resultHtml: '', command: '' };
  function engineRows(st, sel, name) {
    return st.engines.map(function (e, i) {
      return '<label class="check-row cn-row"><input type="radio" name="' + name + '" value="' + i + '" data-engine="' + i + '"' + (e.host === sel ? ' checked' : '') + '><span class="cn-main"><b>' + esc(e.label) + '</b><span class="small muted cn-detail mono">' + esc(e.host) + '</span></span>' +
        (e.ok ? badge('green', e.message, { dot: true, pulse: false }) : badge('grey', 'no answer')) + (e.ok ? '' : '<span class="xs muted setup-why">' + esc(e.message) + '</span>') + '</label>';
    }).join('');
  }
  function engineDefault(st) {
    if (st.dockerHost) return st.dockerHost;
    var up = st.engines.filter(function (e) { return e.ok; })[0];
    return up ? up.host : null;
  }
  function saveEngine(host) {
    return api('/api/v1/setup', { method: 'POST', body: { dockerHost: host } }).then(function (st) { setup.data = st; return st; });
  }
  function engineName(st) {
    var e = st.engines.filter(function (x) { return x.host === st.dockerHost; })[0];
    return e ? e.label : st.dockerHost || 'Not chosen';
  }
  function drawSetup() {
    var el = document.getElementById('setup');
    if (!el) return;
    if (!setup.data) {
      el.innerHTML = '<div class="card pad"><div class="skel" style="width:220px;height:16px"></div><div class="skel" style="height:38px;margin-top:14px"></div><div class="skel" style="height:38px;margin-top:6px"></div></div>';
      api('/api/v1/setup').then(function (st) { setup.data = st; drawSetup(); })
        .catch(function (e) { el.innerHTML = '<div class="alert">' + I.alert + '<div><b>Could not look around</b>' + esc(e.message) + '</div></div>'; });
      return;
    }
    var st = setup.data;
    var one = st.fromProcess || setup.dockerDone;
    if (setup.sel === null) setup.sel = engineDefault(st);
    var step = function (n, title, done, current, body) {
      return '<li class="setup-step' + (done ? ' done' : current ? ' current' : '') + '"><span class="setup-n" aria-hidden="true">' + (done ? I.check : n) + '</span><div class="setup-body"><h3>' + title + '</h3>' + body + '</div></li>';
    };
    var docker = one
      ? '<p class="small muted">' + (st.fromProcess ? 'Set by DOCKER_HOST where Greenroom runs: <span class="mono dim">' + esc(st.dockerHost) + '</span>' : setup.skipped ? 'Skipped. Environments can still watch addresses and databases.' : esc(engineName(st)) + ' <span class="mono dim">' + esc(st.dockerHost) + '</span>') +
        (st.fromProcess ? '' : ' <button class="btn ghost small" id="su-change"><span>Change</span></button>') + '</p>'
      : '<p class="small muted">Containers are found, checked and restarted through this engine.</p><div class="setup-list" role="radiogroup" aria-label="Docker engine">' + engineRows(st, setup.sel, 'su-engine') + '</div>' +
        '<div class="actions" style="margin-top:12px"><button class="btn primary" id="su-docker"' + (setup.sel === null ? ' disabled' : '') + '><span>Use this engine</span></button><button class="btn ghost" id="su-skip"><span>Skip, no Docker</span></button><button class="btn ghost small" id="su-again"><span>Look again</span></button></div>';
    var choice = function (id, title, text) { return '<button type="button" class="tpl-card" id="' + id + '"' + (one ? '' : ' disabled') + '><b>' + title + '</b><span class="small muted">' + text + '</span></button>'; };
    var first = '<div class="tpl-grid">' +
      choice('su-connect', 'Connect what you run', 'A database, site, container or Compose project. Tested before it is saved.') +
      choice('su-example', 'Start the example', 'Postgres, Redis and a web page under Docker Compose, with two seed sets.') +
      choice('su-template', 'From a template', 'A new environment for the product modules a demo will show.') + '</div><div id="su-result"></div>';
    el.innerHTML = '<section class="card setup rise"><div class="setup-head"><h2>Set up Greenroom</h2><span class="mono small muted" title="' + esc(st.workspace) + '">' + esc(st.workspace) + '</span></div>' +
      '<ol class="setup-steps">' + step(1, 'Docker engine', one, !one, docker) + step(2, 'First environment', false, one, first) + '</ol></section>';
    var on = function (id, fn) { var b = document.getElementById(id); if (b) b.addEventListener('click', fn); };
    Array.prototype.forEach.call(el.querySelectorAll('[name=su-engine]'), function (r) {
      r.addEventListener('change', function () { setup.sel = st.engines[+r.value].host; document.getElementById('su-docker').disabled = false; });
    });
    on('su-docker', function () {
      busy(document.getElementById('su-docker'), 'Saving');
      saveEngine(setup.sel).then(function () { setup.dockerDone = true; setup.skipped = false; drawSetup(); })
        .catch(function (e) { toast('Not saved', 'error', e.message); drawSetup(); });
    });
    on('su-skip', function () { setup.dockerDone = true; setup.skipped = true; drawSetup(); });
    on('su-change', function () { setup.dockerDone = false; drawSetup(); });
    on('su-again', function () { setup.data = null; setup.sel = null; drawSetup(); });
    on('su-connect', function () { connectDialog(); });
    on('su-template', newEnvDialog);
    on('su-example', function () {
      setup.starting = true; setup.resultHtml = ''; setup.command = '';
      drawExample();
      api('/api/v1/example', { method: 'POST', body: { start: !setup.skipped } }).then(function (r) {
        setup.starting = false;
        if (r.started) {
          toast('Example started', 'ok', r.name);
          // Someone who went on to another page is left there.
          if (/^#?\/?$/.test(location.hash)) location.hash = '#/env/' + r.name;
          return;
        }
        setup.command = r.command;
        setup.resultHtml = '<div class="alert info" style="margin-top:12px">' + I.info + '<div style="min-width:0;flex:1"><b>The example is added. Start its containers with this command</b>' +
          (r.error ? '<span class="small dim">' + esc(r.error) + '</span>' : '') + '<div class="open-addr" style="margin-top:8px"><span class="mono small">' + esc(r.command) + '</span><button class="btn small" id="su-copy"><span>Copy</span></button></div>' +
          '<a class="small" href="#/env/' + esc(r.name) + '">Open the environment</a></div><button class="btn icon ghost" id="su-dismiss" aria-label="Dismiss">' + I.x + '</button></div>';
        drawExample();
      }).catch(function (e) {
        setup.starting = false;
        setup.resultHtml = '<div class="alert" style="margin-top:12px">' + I.alert + '<div><b>Not added</b>' + esc(e.message) + '</div></div>';
        drawExample();
      });
    });
    drawExample();
  }
  // drawExample shows where "Start the example" stands, in the setup panel or
  // above the environments.
  function drawExample() {
    var out = document.getElementById('su-result'), b = document.getElementById('su-example');
    if (!out) return;
    if (b) b.disabled = setup.starting || !(setup.data.fromProcess || setup.dockerDone);
    out.innerHTML = setup.starting ? '<p class="small muted cn-wait" style="margin-top:12px">' + I.ring + ' Starting the containers. The first time this downloads three images.</p>' : setup.resultHtml;
    var copy = document.getElementById('su-copy'), dismiss = document.getElementById('su-dismiss');
    if (copy) copy.addEventListener('click', function () { navigator.clipboard.writeText(setup.command).then(function () { toast('Copied', 'ok'); }).catch(function (e) { toast('Could not copy', 'error', e.message); }); });
    if (dismiss) dismiss.addEventListener('click', function () { setup.resultHtml = ''; setup.command = ''; drawExample(); });
  }
  function engineDialog(done) {
    api('/api/v1/setup').then(function (st) {
      var sel = engineDefault(st);
      modal({
        width: 560,
        title: '<h2>Docker engine</h2>',
        body: st.fromProcess ? '<p class="lead">Set by DOCKER_HOST where Greenroom runs: <span class="mono dim">' + esc(st.dockerHost) + '</span>. Change it there.</p>'
          : '<p class="lead">Docker targets that name no host use this engine. Saved in greenroom.json.</p><div class="setup-list" role="radiogroup" aria-label="Docker engine">' + engineRows(st, sel, 'ed-engine') + '</div>',
        footer: '<button class="btn ghost" data-close><span>Cancel</span></button>' + (st.fromProcess ? '' : '<button class="btn primary" id="ed-go"' + (sel === null ? ' disabled' : '') + '><span>Use this engine</span></button>')
      }, function (root, close) {
        Array.prototype.forEach.call(root.querySelectorAll('[name=ed-engine]'), function (r) {
          r.addEventListener('change', function () { sel = st.engines[+r.value].host; root.querySelector('#ed-go').disabled = false; });
        });
        var go = root.querySelector('#ed-go');
        if (go) go.addEventListener('click', function () {
          busy(go, 'Saving');
          saveEngine(sel).then(function () { close(); toast('Docker engine saved', 'ok'); if (done) done(); })
            .catch(function (e) { toast('Not saved', 'error', e.message); go.disabled = false; go.innerHTML = '<span>Use this engine</span>'; });
        });
      });
    }).catch(function (e) { toast('Could not look for engines', 'error', e.message); });
  }

  // ---------- connect what already runs ----------
  function hidePassword(s) { return String(s).replace(/^([a-z+:]*\/\/[^:\/@]*:|[^:\/@\s]+:)[^\s]*@/i, '$1•••@').replace(/(password=)\S+/ig, '$1•••'); }
  function depCount(n) { return n + (n === 1 ? ' dependency' : ' dependencies'); }
  function itemKey(it) { return [it.kind, it.address, it.saved, it.engine, it.container, it.project, it.context, it.namespace, it.resource, it.profile, it.region, it.instanceId].join('|'); }
  function plainState(c) { return badge(c.state === 'running' ? 'green' : 'grey', c.state); }

  function connectDialog(env) {
    var picked = [], src = null, edited = false, seq = 0;
    modal({
      width: 860,
      title: '<h2>' + (env ? 'Add a connection to ' + esc(env.title) : 'Connect an environment') + '</h2>',
      body: '<div class="field" style="margin-top:0"><label for="cn-address">Paste an address</label><div class="cn-paste"><input type="text" class="mono" id="cn-address" autocomplete="off" spellcheck="false" placeholder="postgres://user:password@host/db, https://demo.example.com, host:port or user@host"><button class="btn" id="cn-add"><span>Add</span></button></div><div id="cn-address-error" class="small cn-bad" role="alert"></div></div>' +
        '<div class="cn-found"><h4 class="cn-h" id="cn-where">Found on this machine</h4><button class="btn ghost small" id="cn-again" disabled><span>Look again</span></button></div><div id="cn-sources"></div>' +
        '<h4 class="cn-h">Connecting</h4><div id="cn-picked" aria-live="polite"></div>' +
        (env ? '' : '<div class="fields"><div class="field"><label for="cn-title">Title</label><input type="text" id="cn-title" maxlength="80" placeholder="Prospect demo"></div><div class="field"><label for="cn-name">Name</label><input type="text" id="cn-name" maxlength="63" class="mono" placeholder="prospect-demo"></div></div>') +
        '<label class="check-row"><input type="checkbox" id="cn-allow"><span>Let Greenroom heal and reset these<span class="small muted block">Starts stopped containers, restarts containers and deployments, and restores Postgres from a snapshot you take. Off, it only watches.</span></span></label>' +
        '<div id="cn-error"></div>',
      footer: '<span class="small muted foot-note" id="cn-summary"></span><button class="btn ghost" data-close><span>Cancel</span></button><button class="btn primary" id="cn-go" disabled><span>' + (env ? 'Add' : 'Connect') + '</span></button>'
    }, function (root, close) {
      var $ = function (id) { return root.querySelector('#' + id); };
      var alive = function () { return document.body.contains($('cn-go')); };
      var has = function (it) { var k = itemKey(it); return picked.some(function (p) { return itemKey(p.item) === k; }); };
      var request = function (items) {
        var b = { items: items, allowChanges: $('cn-allow').checked };
        if (env) b.env = env.name;
        return b;
      };
      var test = function (p) {
        var mine = ++seq;
        p.seq = mine; p.result = null; p.error = '';
        api('/api/v1/connect/test', { method: 'POST', body: request([p.item]) }).then(function (r) { return { r: r }; }, function (e) { return { e: e.message }; }).then(function (x) {
          if (!alive() || p.seq !== mine) return;
          p.result = x.r || null; p.error = x.e || '';
          drawPicked();
        });
      };
      var add = function (item, label, tool) {
        if (has(item)) return;
        var p = { item: item, label: label, tool: tool || '' };
        picked.push(p);
        test(p);
        suggest();
        drawPicked(); drawSources();
      };
      var remove = function (p) {
        picked = picked.filter(function (x) { return x !== p; });
        suggest(); drawPicked(); drawSources();
      };
      var suggest = function () {
        if (env || edited) return;
        var p = picked[0], t = '';
        if (p) {
          var it = p.item;
          t = it.project || it.container || (it.resource || '').split('/')[1] || it.instanceId || '';
          if (!t && it.address) { var m = it.address.match(/^[a-z+]+:\/\/(?:[^@\/]*@)?([^:\/?]+)(?::\d+)?(?:\/([^?\/]+))?/i); t = m ? (/^(postgres|mysql|maria|jdbc)/i.test(it.address) && m[2]) || m[1] : it.address.replace(/^ssh\s+/, '').split(/[@\s]/).pop(); }
          if (!t) t = p.label;
        }
        $('cn-title').value = t;
        $('cn-name').value = slug(t);
      };

      var drawPicked = function () {
        var deps = 0, down = 0, bad = 0, waiting = 0;
        $('cn-picked').innerHTML = picked.length ? picked.map(function (p, i) {
          var state, rows = '';
          if (p.error) { bad++; state = badge('red', 'not connected'); rows = '<div class="small cn-bad">' + esc(p.error) + '</div>'; }
          else if (!p.result) { waiting++; state = '<span class="small muted cn-wait">' + I.ring + ' testing</span>'; }
          else {
            var res = p.result.results, dn = res.filter(function (r) { return !r.ok; }).length;
            deps += res.length; down += dn;
            state = badge(dn ? 'red' : 'green', dn ? dn + ' down' : res.length > 1 ? 'all ' + res.length + ' up' : 'up', { dot: true, pulse: false });
            rows = '<ul class="cn-results">' + res.map(function (r) { return '<li><span class="cn-dot ' + (r.ok ? 'ok' : 'bad') + '"></span><b>' + esc(r.dep) + '</b><span class="small muted">' + esc(r.message) + '</span></li>'; }).join('') + '</ul>' +
              p.result.notes.map(function (n) { return '<div class="small muted">' + esc(n) + '</div>'; }).join('');
          }
          var pw = p.item.kind === 'saved' && !p.ownPassword ? '<div class="cn-paste cn-pw"><input type="password" autocomplete="off" data-pw="' + i + '" aria-label="Password for ' + esc(p.label) + '" placeholder="Password"><button class="btn small" data-pw-go="' + i + '"><span>Test</span></button></div>' : '';
          return '<div class="cn-item"><div class="cn-item-head"><b class="mono">' + esc(p.label) + '</b>' + (p.tool ? '<span class="small muted">' + esc(p.tool) + '</span>' : '') + state +
            '<button class="btn icon ghost" data-drop="' + i + '" aria-label="Remove ' + esc(p.label) + '">' + I.x + '</button></div>' + pw + rows + '</div>';
        }).join('') : '<p class="small muted" style="margin:6px 0 0">Nothing yet.</p>';
        $('cn-summary').textContent = !picked.length ? 'Pick or paste something to connect' : bad ? 'Remove or fix ' + plural(bad, 'item') + ' that did not connect' : waiting ? 'Testing' : deps ? depCount(deps) + (down ? ', ' + down + ' down' : ', all up') : '';
        $('cn-go').disabled = !picked.length || bad > 0 || waiting > 0;
        Array.prototype.forEach.call(root.querySelectorAll('[data-drop]'), function (b) { b.addEventListener('click', function () { remove(picked[+b.getAttribute('data-drop')]); }); });
        Array.prototype.forEach.call(root.querySelectorAll('[data-pw-go]'), function (b) {
          var p = picked[+b.getAttribute('data-pw-go')], inp = root.querySelector('[data-pw="' + b.getAttribute('data-pw-go') + '"]');
          var go = function () { p.item.password = inp.value; test(p); drawPicked(); };
          b.addEventListener('click', go);
          inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') go(); });
        });
      };

      var rows = [];
      var row = function (item, label, detail, right, tool, extra) {
        rows.push({ item: item, label: label, tool: tool, own: extra && extra.own });
        return '<label class="check-row cn-row' + (extra && extra.off ? ' off' : '') + '"><input type="checkbox" data-src="' + (rows.length - 1) + '"' + (has(item) ? ' checked' : '') + (extra && extra.off ? ' disabled' : '') + '><span class="cn-main"><b>' + esc(label) + '</b><span class="small muted cn-detail">' + esc(detail) + '</span></span>' + (right || '') + '</label>';
      };
      var group = function (key, title, count, body, open) {
        var was = root.querySelector('[data-group="' + key + '"]');
        return '<details class="cn-group" data-group="' + key + '"' + ((was ? was.open : open) ? ' open' : '') + '><summary>' + esc(title) + ' <span class="muted">(' + count + ')</span></summary>' + body + '</details>';
      };
      var browsed = {};
      var browseBox = function (key, body) {
        var b = browsed[key];
        return '<div class="cn-browse"><div class="cn-browse-head">' + body + '<button class="btn small" data-browse="' + esc(key) + '"' + (b && b.busy ? ' disabled' : '') + '><span>' + (b && b.busy ? 'Loading' : 'List') + '</span></button></div>' + (b && b.error ? '<div class="small cn-bad">' + esc(b.error) + '</div>' : '') + (b && b.html ? b.html() : '') + '</div>';
      };
      var drawSources = function () {
        if (src) keepPlace($('cn-sources'), fillSources);
      };
      var fillSources = function () {
        rows = [];
        var html = '';
        src.docker.forEach(function (e, i) {
          if (!e.ok) { html += '<div class="small muted cn-off">' + esc(e.label + ': ' + e.message) + '</div>'; return; }
          var body = e.projects.map(function (p) {
            var up = p.containers.filter(function (c) { return c.state === 'running'; }).length;
            return row({ kind: 'project', engine: e.host, project: p.name }, p.name, 'Compose project: ' + p.containers.map(function (c) { return c.name.replace(p.name + '-', ''); }).join(', '), badge(up ? 'green' : 'grey', up + ' of ' + p.containers.length + ' running'), 'Compose project');
          }).join('') + e.containers.map(function (c) { return row({ kind: 'container', engine: e.host, container: c.name }, c.name, c.image, plainState(c), 'container'); }).join('');
          html += group('docker' + i, e.label, e.projects.length + e.containers.length, body || '<p class="small muted">No containers.</p>', true);
        });
        if (src.saved.length) html += group('saved', 'Saved in your database tools', src.saved.length, src.saved.map(function (s) {
          return row({ kind: 'saved', saved: s.id }, s.name, s.user + (s.user ? '@' : '') + s.host + (s.port ? ':' + s.port : '') + (s.database ? '/' + s.database : ''), '<span class="small muted">' + esc(s.tunnel ? s.tool + ', through SSH' : s.tool) + '</span>', s.tool, { off: s.tunnel, own: s.ownPassword });
        }).join(''), true);
        if (src.kubernetes.length) html += group('kube', 'Kubernetes', src.kubernetes.length, src.kubernetes.map(function (k, i) {
          return browseBox('k' + i, '<b class="mono">' + esc(k.name) + '</b>' + (k.current ? chip('green', 'current') : '') + '<input type="text" class="mono" data-ns="' + i + '" aria-label="Namespace in ' + esc(k.name) + '" value="' + esc((browsed['k' + i] || {}).ns || k.namespace || 'default') + '">');
        }).join(''), false);
        if (src.aws.length) html += group('aws', 'EC2 instances', src.aws.length, src.aws.map(function (a, i) {
          return browseBox('a' + i, '<b class="mono">' + esc(a.name) + '</b><input type="text" class="mono" data-region="' + i + '" aria-label="Region for ' + esc(a.name) + '" placeholder="region" value="' + esc((browsed['a' + i] || {}).region || a.region || '') + '">');
        }).join(''), false);
        if (src.ssh.length) html += group('ssh', 'SSH hosts', src.ssh.length, src.ssh.map(function (h) { return row({ kind: 'address', address: 'ssh://' + h.alias }, h.alias, (h.user ? h.user + '@' : '') + (h.host || h.alias), '', 'SSH'); }).join(''), false);
        if (src.ports.length) html += group('ports', 'Listening on this machine', src.ports.length, src.ports.map(function (p) { return row({ kind: 'address', address: p.address }, p.address, p.label, '', p.label); }).join(''), false);
        $('cn-sources').innerHTML = html || '<p class="small muted">Nothing found. Paste an address above.</p>';
        Array.prototype.forEach.call(root.querySelectorAll('[data-src]'), function (cb) {
          cb.addEventListener('change', function () {
            var r = rows[+cb.getAttribute('data-src')];
            if (cb.checked) { add(r.item, r.label, r.tool); if (r.own) picked[picked.length - 1].ownPassword = true; drawPicked(); }
            else remove(picked.filter(function (p) { return itemKey(p.item) === itemKey(r.item); })[0]);
          });
        });
        Array.prototype.forEach.call(root.querySelectorAll('[data-browse]'), function (b) {
          b.addEventListener('click', function (ev) { ev.preventDefault(); browse(b.getAttribute('data-browse')); });
        });
      };
      var browse = function (key) {
        var i = +key.slice(1), st = browsed[key] = { busy: true }, url;
        if (key[0] === 'k') { st.ns = root.querySelector('[data-ns="' + i + '"]').value.trim(); url = '/api/v1/connect/kubernetes?context=' + encodeURIComponent(src.kubernetes[i].name) + '&namespace=' + encodeURIComponent(st.ns); }
        else { st.region = root.querySelector('[data-region="' + i + '"]').value.trim(); url = '/api/v1/connect/ec2?profile=' + encodeURIComponent(src.aws[i].name) + '&region=' + encodeURIComponent(st.region); }
        drawSources();
        api(url).then(function (r) {
          st.html = key[0] === 'k' ? function () {
            return (r.workloads.length ? r.workloads.map(function (w) { return row({ kind: 'kubernetes', context: src.kubernetes[i].name, namespace: r.namespace, resource: w.kind + '/' + w.name }, w.name, w.kind + ', ' + (w.images || []).join(', '), badge(w.ready >= w.desired && w.desired ? 'green' : 'grey', w.ready + '/' + w.desired + ' ready'), w.kind); }).join('') : '<p class="small muted">No workloads in ' + esc(r.namespace) + '.</p>') +
              (r.namespaces.length > 1 ? '<p class="xs muted">Namespaces: ' + esc(r.namespaces.join(', ')) + '</p>' : '');
          } : function () {
            return r.length ? r.map(function (n) { return row({ kind: 'ec2', profile: src.aws[i].name, region: st.region, instanceId: n.id }, n.name || n.id, n.id + ', ' + n.type, badge(n.state === 'running' ? 'green' : 'grey', n.state), 'EC2'); }).join('') : '<p class="small muted">No instances in this region.</p>';
          };
        }).catch(function (e) { st.error = e.message; }).then(function () { st.busy = false; if (alive()) drawSources(); });
      };

      var addAddress = function () {
        var v = $('cn-address').value.trim();
        if (!v) return;
        $('cn-address').value = '';
        add({ kind: 'address', address: v }, hidePassword(v));
      };
      $('cn-add').addEventListener('click', addAddress);
      $('cn-address').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); addAddress(); } });
      $('cn-allow').addEventListener('change', function () { picked.forEach(test); drawPicked(); });
      if (!env) {
        $('cn-title').addEventListener('input', function () { edited = true; $('cn-name').value = slug($('cn-title').value); });
        $('cn-name').addEventListener('input', function () { edited = true; });
      }
      drawPicked();
      $('cn-address').focus();
      var look = function () {
        $('cn-again').disabled = true;
        $('cn-sources').innerHTML = '<div class="skel" style="height:38px"></div><div class="skel" style="height:38px;margin-top:6px"></div>';
        api('/api/v1/connect/sources').then(function (s) {
          if (!alive()) return;
          src = s;
          $('cn-where').textContent = s.local ? 'Found on this machine' : 'Found where Greenroom runs';
          drawSources();
        }).catch(function (e) { if (alive()) $('cn-sources').innerHTML = '<div class="small cn-bad">' + esc(e.message) + '</div>'; })
          .then(function () { if (alive()) $('cn-again').disabled = false; });
      };
      $('cn-again').addEventListener('click', look);
      look();
      $('cn-go').addEventListener('click', function () {
        var go = $('cn-go'), body = request(picked.map(function (p) { return p.item; }));
        if (!env) { body.title = $('cn-title').value.trim(); body.name = $('cn-name').value.trim() || slug(body.title); }
        $('cn-error').innerHTML = '';
        busy(go, 'Connecting');
        api('/api/v1/connect', { method: 'POST', body: body }).then(function (r) {
          close();
          toast(env ? 'Connection added' : 'Environment connected', 'ok', r.name + ': ' + depCount(r.dependencies.length));
          envView = null;
          if (location.hash === '#/env/' + r.name) route(); else location.hash = '#/env/' + r.name;
        }).catch(function (e) {
          formError($('cn-error'), e.message, 'Not connected');
          go.disabled = false; go.innerHTML = '<span>' + (env ? 'Add' : 'Connect') + '</span>';
        });
      });
    });
  }

  // ---------- open in a desktop tool ----------
  function canOpen(dep, d) {
    if (['postgres', 'mysql', 'docker', 'kubernetes', 'ec2'].indexOf(dep.kind) >= 0) return true;
    return dep.kind === 'command' && d.targets.some(function (t) { return t.name === dep.target && t.kind === 'ssh'; });
  }
  function optionButtons(list) {
    return '<div class="open-list">' + list.map(function (o) {
      return '<button class="open-opt" data-open="' + esc(o.id) + '"><b>' + esc(o.label) + '</b><span class="small muted">' + esc([o.label === o.tool ? '' : o.tool, o.note || ''].filter(Boolean).join(', ')) + '</span></button>';
    }).join('') + '</div>';
  }
  function wireOptions(root, url, done) {
    Array.prototype.forEach.call(root.querySelectorAll('[data-open]'), function (b) {
      b.addEventListener('click', function () {
        b.disabled = true;
        api(url, { method: 'POST', body: { tool: b.getAttribute('data-open') } }).then(function (o) { toast('Opened ' + o.tool, 'ok', o.note || ''); if (done) done(); })
          .catch(function (e) { toast('Could not open it', 'error', e.message); }).then(function () { b.disabled = false; });
      });
    });
  }
  function openDialog(name, dep) {
    var url = '/api/v1/environments/' + encodeURIComponent(name) + '/dependencies/' + encodeURIComponent(dep) + '/open';
    api(url).then(function (w) {
      var kind = ((envView && envView.data && envView.data.dependencies.filter(function (x) { return x.name === dep; })[0]) || {}).kind;
      var client = { postgres: 'Postgres', mysql: 'MySQL', docker: 'Docker', kubernetes: 'Kubernetes', ec2: 'EC2', command: 'SSH' }[kind] || 'suitable';
      modal({
        width: 480,
        title: '<h2>Open ' + esc(dep) + '</h2>',
        body: (w.address ? '<div class="open-addr"><span class="mono small">' + esc(w.address) + '</span><button class="btn small" id="open-copy"><span>Copy</span></button></div>' : '') +
          (w.options.length ? optionButtons(w.options) : '<p class="lead"' + (w.address ? ' style="margin-top:12px"' : '') + '>' + (w.local
            ? 'No ' + esc(client) + ' client found on this machine. ' + (w.address ? 'Copy the address, or see' : 'See') + ' <a href="#/tools" data-close>Tools</a> for what Greenroom can open.'
            : 'No tool to open here. Greenroom starts tools only for a browser on the machine it runs on; <a href="#/tools" data-close>Tools</a> lists what it found there.') + '</p>')
      }, function (root, close) {
        var copy = root.querySelector('#open-copy');
        if (copy) copy.addEventListener('click', function () {
          navigator.clipboard.writeText(w.address).then(function () { toast('Copied', 'ok', 'without the password'); }).catch(function (e) { toast('Could not copy', 'error', e.message); });
        });
        wireOptions(root, url, close);
      });
    }).catch(function (e) { toast('Could not look for tools', 'error', e.message); });
  }

  function renderTools() {
    stopLive();
    envView = null;
    setCrumbs([{ label: 'Tools' }]);
    app.innerHTML = '<div class="spotlight"></div><div class="page"><header class="rise"><h1>Tools</h1></header><div class="skel" style="height:120px;margin-top:24px"></div></div>';
    var mine = navSeq;
    Promise.all([api('/api/v1/tools'), api('/api/v1/setup').catch(function () { return null; })]).then(function (res) {
      if (mine !== navSeq) return;
      var t = res[0], st = res[1];
      var groups = {};
      t.tools.forEach(function (x) { (groups[x.group] = groups[x.group] || []).push(x); });
      var kinds = { postgres: 'Postgres', mysql: 'MySQL', docker: 'containers', kubernetes: 'Kubernetes', ec2: 'EC2', ssh: 'SSH hosts', folder: 'environment files', web: 'web pages' };
      app.innerHTML = '<div class="spotlight"></div><div class="page"><header class="page-head rise"><div><h1>Tools</h1><div class="sub">' + (t.local ? t.tools.length + ' found on this machine' : 'Not available from here') + '</div></div></header>' +
        (!t.local ? '<div class="card empty rise" style="margin-top:24px"><h2>Tools open on the machine Greenroom runs on</h2><p>Use a browser there, with the portal listening on localhost.</p></div>' :
          '<div class="grid stagger">' + Object.keys(groups).map(function (g, i) {
            return '<section class="card pad" style="--i:' + i + '"><h3>' + esc(g) + '</h3><ul class="tool-list">' + groups[g].map(function (x) {
              return '<li><b>' + esc(x.name) + '</b><span class="small muted">' + esc(x.opens.map(function (k) { return kinds[k] || k; }).join(', ')) + '</span><span class="mono xs muted" title="' + esc(x.path) + '">' + esc(x.path) + '</span></li>';
            }).join('') + '</ul></section>';
          }).join('') + '</div>' + (t.missing.length ? '<p class="small muted section">Not installed: ' + esc(t.missing.join(', ')) + '.</p>' : '')) +
        (st ? '<section class="card pad env-files rise"><div style="min-width:0"><h3>Docker engine</h3><span class="small muted">' + esc(st.fromProcess ? 'Set by DOCKER_HOST' : st.dockerHost ? engineName(st) : 'Platform default') + ' <span class="mono">' + esc(st.dockerHost) + '</span></span></div>' + (st.fromProcess ? '' : '<div class="actions"><button class="btn small" id="act-engine"><span>Change</span></button></div>') + '</section>' : '') + '</div>';
      var eb = document.getElementById('act-engine');
      if (eb) eb.addEventListener('click', function () { engineDialog(function () { if (mine === navSeq) renderTools(); }); });
    }).catch(function (e) { if (mine === navSeq) app.innerHTML = '<div class="alert">' + I.alert + '<div><b>Could not look for tools</b>' + esc(e.message) + '</div></div>'; });
  }

  // ---------- new environment from a template ----------
  function slug(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 63); }
  function tplModule(t, name) { return t.modules.filter(function (m) { return m.name === name; })[0]; }
  function resolveModules(t, picked) {
    var want = {};
    t.modules.forEach(function (m) { if (m.required || picked[m.name]) want[m.name] = true; });
    for (var changed = true; changed;) {
      changed = false;
      Object.keys(want).forEach(function (n) {
        (tplModule(t, n).requires || []).forEach(function (r) { if (!want[r]) { want[r] = true; changed = true; } });
      });
    }
    return t.modules.filter(function (m) { return want[m.name]; }).map(function (m) { return m.name; });
  }
  function personasFor(t, mods) {
    return t.personas.filter(function (p) { return p.modules.indexOf('*') >= 0 || p.modules.some(function (m) { return mods.indexOf(m) >= 0; }); });
  }
  // dropModule removes a module and, transitively, every picked module that needs it.
  function dropModule(t, picked, name) {
    delete picked[name];
    Object.keys(picked).forEach(function (k) {
      if (picked[k] && (tplModule(t, k).requires || []).indexOf(name) >= 0) dropModule(t, picked, k);
    });
  }
  function newEnvDialog() {
    api('/api/v1/templates').then(function (data) {
      var list = (data.templates || []).filter(function (t) { return !t.problems.length; });
      if (!list.length) { toast('No usable templates', 'error', data.loadError || 'none found'); return; }
      var defaults = function (t) { var p = {}; t.modules.forEach(function (m) { if (m.default) p[m.name] = true; }); return p; };
      var st = { t: list[0], picked: defaults(list[0]), nameEdited: false };
      var cards = list.map(function (t, i) {
        return '<button type="button" class="tpl-card" data-tpl="' + i + '"><span class="badge blue">' + esc(t.productType || 'template') + '</span><b>' + esc(t.title) + '</b><span class="small muted">' + esc(t.description || '') + '</span>' +
          '<span class="xs muted">' + t.modules.length + ' modules, ' + t.personas.length + ' personas' + (t.source === 'workspace' ? ', from the workspace' : '') + '</span></button>';
      }).join('');
      modal({
        width: 780,
        title: '<h2>New environment</h2>',
        body: '<p class="lead">Pick the product, then the modules this demo will show. Greenroom writes the environment file, one seed set per persona and whatever the template runs next to it.</p>' +
          '<div class="tpl-grid" role="group" aria-label="Template">' + cards + '</div>' +
          '<div id="ne-detail"></div><div id="ne-error"></div>',
        footer: '<span class="small muted foot-note" id="ne-summary"></span><button class="btn ghost" data-close><span>Cancel</span></button><button class="btn primary" id="ne-go"><span>Create environment</span></button>'
      }, function (root, close) {
        var detail = root.querySelector('#ne-detail');
        var drawModules = function () {
          var t = st.t, mods = resolveModules(t, st.picked);
          var pers = personasFor(t, mods);
          var deps = t.baseDependencies + mods.reduce(function (n, m) { return n + tplModule(t, m).dependencies.length; }, 0);
          root.querySelector('#ne-summary').textContent = deps + ' dependencies, ' + pers.length + ' seed set' + (pers.length === 1 ? '' : 's');
          root.querySelector('#ne-modules').innerHTML = t.modules.map(function (m) {
            var on = mods.indexOf(m.name) >= 0;
            var why = m.required ? 'always included' : m.requires.length ? 'needs ' + m.requires.join(', ') : '';
            return '<label class="check-row module-row"><input type="checkbox" data-mod="' + esc(m.name) + '"' + (on ? ' checked' : '') + (m.required ? ' disabled' : '') + '>' +
              '<span><b>' + esc(m.title) + '</b>' + (why ? ' <span class="xs muted">' + esc(why) + '</span>' : '') + '<span class="small muted block">' + esc(m.description || '') + '</span></span></label>';
          }).join('');
          var sel = root.querySelector('#ne-persona'), cur = sel.value;
          sel.innerHTML = pers.map(function (p) { return '<option value="' + esc(p.name) + '"' + (p.name === cur ? ' selected' : '') + '>' + esc(p.title || p.name) + '</option>'; }).join('');
          Array.prototype.forEach.call(root.querySelectorAll('[data-mod]'), function (cb) {
            cb.addEventListener('change', function () {
              var n = cb.getAttribute('data-mod');
              if (cb.checked) st.picked[n] = true; else dropModule(st.t, st.picked, n);
              keepPlace(root.querySelector('#ne-modules'), drawModules);
            });
          });
        };
        var drawDetail = function () {
          var t = st.t;
          Array.prototype.forEach.call(root.querySelectorAll('.tpl-card'), function (c) {
            var on = list[+c.getAttribute('data-tpl')] === t;
            c.classList.toggle('selected', on);
            c.setAttribute('aria-pressed', on ? 'true' : 'false');
          });
          var val = function (id) { var el = root.querySelector(id); return el ? el.value : ''; };
          var keep = { name: val('#ne-name'), title: val('#ne-title'), owner: val('#ne-owner') };
          detail.innerHTML = '<div class="fields" style="margin-top:6px"><div class="field"><label for="ne-title">Title</label><input type="text" id="ne-title" maxlength="80" placeholder="Prospect demo" value="' + esc(keep.title) + '"></div>' +
            '<div class="field"><label for="ne-name">Name</label><input type="text" id="ne-name" maxlength="63" class="mono" placeholder="prospect-demo" value="' + esc(keep.name) + '"></div></div>' +
            '<div class="fields"><div class="field"><label for="ne-persona">Pinned persona</label><select id="ne-persona"></select></div>' +
            '<div class="field"><label for="ne-owner">Owner</label><input type="text" id="ne-owner" maxlength="80" placeholder="sales-engineering" value="' + esc(keep.owner) + '"></div></div>' +
            '<h4 style="margin-top:18px">Modules</h4><div id="ne-modules" class="module-list"></div>' +
            (t.params.length ? '<details class="params"><summary>Template settings <span class="muted">(' + t.params.length + ')</span></summary><div class="fields">' + t.params.map(function (p) {
              return '<div class="field"><label for="ne-p-' + esc(p.name) + '">' + esc(p.title || p.name) + '</label><input type="text" class="mono" id="ne-p-' + esc(p.name) + '" data-param="' + esc(p.name) + '" value="' + esc(p.default || '') + '"></div>';
            }).join('') + '</div></details>' : '');
          var ti = root.querySelector('#ne-title'), ni = root.querySelector('#ne-name');
          ti.addEventListener('input', function () { if (!st.nameEdited) ni.value = slug(ti.value); });
          ni.addEventListener('input', function () { st.nameEdited = ni.value !== ''; });
          drawModules();
        };
        Array.prototype.forEach.call(root.querySelectorAll('.tpl-card'), function (c) {
          c.addEventListener('click', function () { st.t = list[+c.getAttribute('data-tpl')]; st.picked = defaults(st.t); drawDetail(); });
        });
        drawDetail();
        root.addEventListener('input', function () { root.querySelector('#ne-error').innerHTML = ''; });
        root.querySelector('#ne-go').addEventListener('click', function () {
          var go = root.querySelector('#ne-go'), errEl = root.querySelector('#ne-error');
          var params = {};
          Array.prototype.forEach.call(root.querySelectorAll('[data-param]'), function (i) { params[i.getAttribute('data-param')] = i.value.trim(); });
          var name = root.querySelector('#ne-name').value.trim() || slug(root.querySelector('#ne-title').value);
          var body = { template: st.t.name, name: name, title: root.querySelector('#ne-title').value.trim(), owner: root.querySelector('#ne-owner').value.trim(),
            modules: resolveModules(st.t, st.picked), persona: root.querySelector('#ne-persona').value, params: params };
          errEl.innerHTML = '';
          if (!body.title) { formError(errEl, '', 'Title is required'); root.querySelector('#ne-title').focus({ preventScroll: true }); return; }
          busy(go, 'Creating');
          api('/api/v1/environments', { method: 'POST', body: body }).then(function (r) {
            close();
            toast('Environment created', 'ok', r.name + ': ' + r.plan.personas.length + ' seed sets, ' + r.plan.dependencies + ' dependencies');
            location.hash = '#/env/' + r.name;
          }).catch(function (e) {
            formError(errEl, e.message, 'Not created');
            go.disabled = false; go.innerHTML = '<span>Create environment</span>';
          });
        });
      });
    }).catch(function (e) { toast('Could not load templates', 'error', e.message); });
  }

  // ---------- brand kits ----------
  function kitLogo(k, size) {
    var s = size || 40;
    var a = k.assets && (k.assets.logo || k.assets.icon);
    var initial = esc((k.name || k.slug || '?').charAt(0).toUpperCase());
    if (!a) return '<span class="kit-logo empty" style="width:' + s + 'px;height:' + s + 'px">' + initial + '</span>';
    return '<span class="kit-logo" style="width:' + s + 'px;height:' + s + 'px"><img alt="" src="/api/v1/brands/' + encodeURIComponent(k.slug) + '/assets/' + encodeURIComponent(a.name) + '?v=' + esc(a.sha256.slice(0, 8)) + '"></span>';
  }
  function swatch(c, label) {
    if (!c) return '';
    return '<span class="swatch" title="' + esc(label + ' ' + c) + '"><i style="background:' + esc(c) + '"></i><span class="mono xs">' + esc(c) + '</span></span>';
  }
  function kitCard(k, i) {
    var names = Object.keys(k.assets || {}).sort();
    return '<article class="card kit-card pad" style="--i:' + i + '"><div class="kit-head">' + kitLogo(k, 44) +
      '<div style="min-width:0;flex:1"><b class="kit-name">' + esc(k.name) + '</b><div class="small muted mono">' + esc(k.slug) + (k.domain ? ' · ' + esc(k.domain) : '') + '</div></div></div>' +
      (k.tagline ? '<p class="small dim kit-tag">' + esc(k.tagline) + '</p>' : '') +
      '<div class="kit-meta">' + swatch(k.primary, 'primary') + swatch(k.accent, 'accent') + '</div>' +
      '<div class="kit-meta small muted">' + names.length + ' asset' + (names.length === 1 ? '' : 's') + (names.length ? ': ' + esc(names.join(', ')) : '') + ' · updated ' + ago(k.updatedAt) + '</div>' +
      '<div class="actions" style="margin-top:12px"><button class="btn small" data-kit-edit="' + esc(k.slug) + '"><span>Edit</span></button>' +
      (k.url ? '<button class="btn small ghost" data-kit-refresh="' + esc(k.slug) + '"><span>Fetch again</span></button>' : '') +
      '<button class="btn small ghost" data-kit-delete="' + esc(k.slug) + '"><span>Delete</span></button></div></article>';
  }
  function renderBrands() {
    stopLive();
    envView = null;
    setCrumbs([{ label: 'Brand kits' }]);
    var mine = navSeq;
    var draw = function (animate) {
      return api('/api/v1/brands').then(function (list) {
        if (mine !== navSeq) return;
        app.innerHTML = '<div class="spotlight"></div><div class="page' + (animate ? '' : ' static') + '">' +
          '<header class="page-head rise"><div><h1>Brand kits</h1><div class="sub">Paste a prospect\'s link; Greenroom reads their name, colors, logo and icon. A reset can then put them into the demo.</div></div></header>' +
          '<form class="card pad fetch-form rise" id="kit-fetch" autocomplete="off"><div class="field grow"><label for="kf-url">Website</label><input type="text" id="kf-url" class="mono" placeholder="https://www.prospect.example" required></div>' +
          '<div class="field"><label for="kf-name">Name <span class="muted">(optional)</span></label><input type="text" id="kf-name" maxlength="80" placeholder="from the site"></div>' +
          '<div class="field"><label for="kf-slug">Slug <span class="muted">(optional)</span></label><input type="text" id="kf-slug" class="mono" maxlength="63" placeholder="from the domain"></div>' +
          '<button class="btn primary" type="submit" id="kf-go"><span>Fetch brand</span></button><div id="kf-error" style="flex-basis:100%"></div></form>' +
          (list.length ? '<div class="grid kit-grid stagger">' + list.map(kitCard).join('') + '</div>'
            : '<div class="card empty rise" style="margin-top:16px"><span class="icon-tile">' + I.folder + '</span><h2>No brand kits yet</h2><p>Fetch one from a prospect\'s website. Only public sites are reachable unless the workspace allows private ones.</p></div>') +
          '</div>';
        wireBrands(list);
      });
    };
    draw(true).catch(function (e) { if (mine === navSeq) app.innerHTML = '<div class="alert">' + I.alert + '<div><b>Could not load brand kits</b>' + esc(e.message) + '</div></div>'; });
    var wireBrands = function (list) {
      var bySlug = {};
      list.forEach(function (k) { bySlug[k.slug] = k; });
      var form = document.getElementById('kit-fetch');
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var go = document.getElementById('kf-go'), err = document.getElementById('kf-error');
        err.innerHTML = '';
        busy(go, 'Fetching');
        api('/api/v1/brands', { method: 'POST', body: { url: document.getElementById('kf-url').value.trim(), name: document.getElementById('kf-name').value.trim(), slug: document.getElementById('kf-slug').value.trim() } })
          .then(function (k) { toast('Brand kit ready', 'ok', k.name + ' (' + Object.keys(k.assets).length + ' assets)'); return draw(false).then(function () { if (mine === navSeq) editKit(k, draw); }); })
          .catch(function (e) { formError(err, e.message, 'Could not read that site'); go.disabled = false; go.innerHTML = '<span>Fetch brand</span>'; });
      });
      form.addEventListener('input', function () { document.getElementById('kf-error').innerHTML = ''; });
      Array.prototype.forEach.call(app.querySelectorAll('[data-kit-edit]'), function (b) {
        b.addEventListener('click', function () { editKit(bySlug[b.getAttribute('data-kit-edit')], draw); });
      });
      Array.prototype.forEach.call(app.querySelectorAll('[data-kit-refresh]'), function (b) {
        b.addEventListener('click', function () {
          var k = bySlug[b.getAttribute('data-kit-refresh')];
          modal({
            width: 440,
            title: '<h2>Fetch ' + esc(k.name) + ' again</h2>',
            body: '<p class="lead">Name, tagline, colors and assets are replaced with what the site has now. Edits and extra assets are lost.</p><div id="kr-error"></div>',
            footer: '<button class="btn ghost" data-close><span>Cancel</span></button><button class="btn danger" id="kr-go"><span>Fetch again</span></button>'
          }, function (root, close) {
            var go = root.querySelector('#kr-go'), err = root.querySelector('#kr-error');
            go.addEventListener('click', function () {
              err.innerHTML = '';
              busy(go, 'Fetching');
              api('/api/v1/brands', { method: 'POST', body: { url: k.url, slug: k.slug, replace: true } })
                .then(function () { close(); toast('Brand kit refreshed', 'ok', k.name); draw(false); })
                .catch(function (e) { formError(err, e.message, 'Could not read that site'); go.disabled = false; go.innerHTML = '<span>Fetch again</span>'; });
            });
          });
        });
      });
      Array.prototype.forEach.call(app.querySelectorAll('[data-kit-delete]'), function (b) {
        b.addEventListener('click', function () {
          var k = bySlug[b.getAttribute('data-kit-delete')];
          modal({
            width: 440,
            title: '<h2>Delete ' + esc(k.name) + '</h2>',
            body: '<p class="lead">The kit and its ' + Object.keys(k.assets).length + ' stored files are removed for good. Environments personalized with it report the brand as missing until their next reset.</p>',
            footer: '<button class="btn ghost" data-close><span>Cancel</span></button><button class="btn danger" id="kd-go"><span>Delete kit</span></button>'
          }, function (root, close) {
            root.querySelector('#kd-go').addEventListener('click', function () {
              api('/api/v1/brands/' + encodeURIComponent(k.slug), { method: 'DELETE' })
                .then(function () { close(); toast('Brand kit deleted', 'ok', k.slug); draw(false); })
                .catch(function (e) { close(); toast('Delete failed', 'error', e.message); });
            });
          });
        });
      });
    };
  }
  function editKit(k, redraw) {
    var assetsHtml = function (kit) {
      var names = Object.keys(kit.assets || {}).sort();
      if (!names.length) return '<p class="small muted">No assets.</p>';
      return '<ul class="asset-list">' + names.map(function (n) {
        var a = kit.assets[n];
        return '<li><span class="kit-logo" style="width:36px;height:36px"><img alt="" src="/api/v1/brands/' + encodeURIComponent(kit.slug) + '/assets/' + encodeURIComponent(n) + '?v=' + esc(a.sha256.slice(0, 8)) + '"></span>' +
          '<span style="min-width:0;flex:1"><b>' + esc(n) + '</b> <span class="xs muted mono">' + esc(a.file) + ', ' + esc(a.type) + (a.width ? ', ' + a.width + 'x' + a.height : '') + '</span>' +
          (a.source ? '<span class="xs muted mono block ellipsis" title="' + esc(a.source) + '">' + esc(a.source) + '</span>' : '') + '</span>' +
          '<button class="btn small ghost" type="button" data-asset-rm="' + esc(n) + '"><span>Remove</span></button></li>';
      }).join('') + '</ul>';
    };
    var colorField = function (id, label, val) {
      return '<div class="field"><label for="' + id + '">' + label + '</label><div class="color-field"><input type="color" id="' + id + '-pick" value="' + esc(val || '#22c55e') + '" aria-label="' + label + ' picker">' +
        '<input type="text" class="mono" id="' + id + '" value="' + esc(val || '') + '" placeholder="house color" maxlength="7"></div></div>';
    };
    modal({
      width: 640,
      title: kitLogo(k, 32) + '<div><h2>' + esc(k.name) + '</h2><p class="mono">' + esc(k.slug) + (k.domain ? ' · ' + esc(k.domain) : '') + '</p></div>',
      body: '<div class="fields"><div class="field"><label for="ke-name">Name</label><input type="text" id="ke-name" maxlength="80" value="' + esc(k.name) + '"></div>' +
        '<div class="field"><label for="ke-tag">Tagline</label><input type="text" id="ke-tag" maxlength="200" value="' + esc(k.tagline || '') + '"></div></div>' +
        '<div class="fields">' + colorField('ke-primary', 'Primary', k.primary) + colorField('ke-accent', 'Accent', k.accent) + '</div>' +
        '<h4 style="margin-top:18px">Assets</h4><div id="ke-assets">' + assetsHtml(k) + '</div>' +
        '<div class="fields add-asset"><div class="field"><label for="ke-an">Asset name</label><input type="text" id="ke-an" class="mono" maxlength="32" placeholder="hero"></div>' +
        '<div class="field"><label for="ke-au">Image link</label><input type="text" id="ke-au" class="mono" placeholder="https://cdn.prospect.example/hero.png"></div></div>' +
        '<div class="actions" style="margin-top:8px"><button class="btn small" type="button" id="ke-add"><span>Fetch asset</span></button></div><div id="ke-error"></div>' +
        ((k.notes || []).length ? '<details class="params"><summary>Fetch notes <span class="muted">(' + k.notes.length + ')</span></summary><ul class="plain small muted">' + k.notes.map(function (n) { return '<li>' + esc(n) + '</li>'; }).join('') + '</ul></details>' : '') +
        '<p class="small muted" style="margin-top:14px">Seed files use <span class="mono">{{brand.name}}</span>, <span class="mono">{{brand.primary}}</span>, <span class="mono">{{brand.logo}}</span> and the other keys; asset steps copy the logo or any asset by name.</p>',
      footer: '<button class="btn ghost" data-close><span>Close</span></button><button class="btn primary" id="ke-save"><span>Save</span></button>'
    }, function (root, close) {
      ['ke-primary', 'ke-accent'].forEach(function (id) {
        var pick = root.querySelector('#' + id + '-pick'), text = root.querySelector('#' + id);
        pick.addEventListener('input', function () { text.value = pick.value; });
        text.addEventListener('input', function () { if (/^#[0-9a-fA-F]{6}$/.test(text.value)) pick.value = text.value; });
      });
      var err = root.querySelector('#ke-error');
      root.querySelector('.modal').addEventListener('input', function () { err.innerHTML = ''; });
      enterClicks(root, function (at) { return root.querySelector(at.id === 'ke-an' || at.id === 'ke-au' ? '#ke-add' : '#ke-save'); });
      // showAssets redraws the list, unless the dialog was closed meanwhile.
      var showAssets = function (kit) {
        var list = document.getElementById('ke-assets');
        if (list) { list.innerHTML = assetsHtml(kit); wireAssets(kit); }
        redraw(false);
      };
      var wireAssets = function (kit) {
        Array.prototype.forEach.call(root.querySelectorAll('[data-asset-rm]'), function (b) {
          b.addEventListener('click', function () {
            busy(b, 'Removing');
            api('/api/v1/brands/' + encodeURIComponent(kit.slug) + '/assets/' + encodeURIComponent(b.getAttribute('data-asset-rm')), { method: 'DELETE' })
              .then(showAssets)
              .catch(function (e) { toast('Remove failed', 'error', e.message); b.disabled = false; b.innerHTML = '<span>Remove</span>'; });
          });
        });
      };
      wireAssets(k);
      root.querySelector('#ke-add').addEventListener('click', function () {
        var b = root.querySelector('#ke-add'), an = root.querySelector('#ke-an'), au = root.querySelector('#ke-au');
        err.innerHTML = '';
        if (!an.value.trim() || !au.value.trim()) {
          formError(err, 'Give the asset a name and an image link.', 'Asset not added');
          (an.value.trim() ? au : an).focus({ preventScroll: true });
          return;
        }
        busy(b, 'Fetching');
        api('/api/v1/brands/' + encodeURIComponent(k.slug) + '/assets', { method: 'POST', body: { name: an.value.trim(), url: au.value.trim() } })
          .then(function (nk) { an.value = ''; au.value = ''; showAssets(nk); })
          .catch(function (e) { formError(err, e.message, 'Asset not added'); })
          .then(function () { b.disabled = false; b.innerHTML = '<span>Fetch asset</span>'; });
      });
      root.querySelector('#ke-save').addEventListener('click', function () {
        var b = root.querySelector('#ke-save');
        busy(b, 'Saving');
        api('/api/v1/brands/' + encodeURIComponent(k.slug), { method: 'PATCH', body: {
          name: root.querySelector('#ke-name').value, tagline: root.querySelector('#ke-tag').value,
          primary: root.querySelector('#ke-primary').value.trim(), accent: root.querySelector('#ke-accent').value.trim() } })
          .then(function () { close(); toast('Brand kit saved', 'ok', k.slug); redraw(false); })
          .catch(function (e) { toast('Not saved', 'error', e.message); b.disabled = false; b.innerHTML = '<span>Save</span>'; });
      });
    });
  }

  // ---------- demos ----------
  var DEMO_STAGES = ['intro', 'discovery', 'deep-dive', 'poc', 'executive', 'other'];
  var DEMO_OUTCOMES = ['positive', 'neutral', 'negative', 'no-show', 'rescheduled'];
  var DEMO_KINDS = ['note', 'issue', 'question', 'follow-up', 'feedback'];
  var demoScope = 'upcoming', demoEnv = '';
  function demoFinal(st) { return st === 'done' || st === 'missed' || st === 'cancelled'; }
  function demoBadge(st) {
    var map = { scheduled: 'blue', preparing: 'blue', ready: 'green', 'prep-failed': 'red', live: 'green', done: 'grey', missed: 'amber', cancelled: 'grey' };
    return badge(map[st] || 'grey', st, { dot: st === 'preparing' || st === 'live' });
  }
  function outcomeChip(o) {
    if (!o) return '<span class="muted small">none</span>';
    var map = { positive: 'green', neutral: 'grey', negative: 'red', 'no-show': 'amber', rescheduled: 'blue' };
    return chip(map[o] || 'grey', o);
  }
  function kindChip(k) {
    var map = { note: 'blue', issue: 'red', question: 'amber', 'follow-up': 'green', feedback: 'blue', system: 'grey' };
    return chip(map[k] || 'grey', k);
  }
  function hm(iso) { var d = new Date(iso); return isNaN(d.getTime()) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
  function dayLabel(iso) {
    var d = new Date(iso), o = { weekday: 'short', month: 'short', day: 'numeric' };
    if (isNaN(d.getTime())) return '';
    // Another year is named, or a slot next March reads as last March.
    if (d.getFullYear() !== new Date().getFullYear()) o.year = 'numeric';
    return d.toLocaleDateString([], o);
  }
  function timeText(b) {
    var s = hm(b.start);
    if (b.end && new Date(b.end).getTime() > new Date(b.start).getTime()) s += ' to ' + (dayLabel(b.end) === dayLabel(b.start) ? '' : dayLabel(b.end) + ', ') + hm(b.end);
    return s;
  }
  function slotText(b) { return dayLabel(b.start) + ', ' + timeText(b); }
  function span(ms) {
    var m = Math.max(0, Math.round(ms / 60000));
    if (m < 60) return m + 'm';
    var h = Math.floor(m / 60);
    if (h < 48) return h + 'h' + (m % 60 ? ' ' + (m % 60) + 'm' : '');
    return Math.floor(h / 24) + 'd';
  }
  function countdown(b) {
    var now = Date.now(), s = new Date(b.start).getTime(), e = new Date(b.end).getTime();
    if (b.status === 'cancelled') return 'cancelled';
    if (now < s) return 'in ' + span(s - now);
    if (now < e && !demoFinal(b.status)) return 'on now, ends in ' + span(e - now);
    return 'ended ' + span(now - Math.max(e, s)) + ' ago';
  }
  function setChip(b) { return b.persona ? chip('green', b.persona + '@v' + b.version) : ''; }
  function loadKits() {
    return api('/api/v1/brands').then(function (list) { var m = {}; (list || []).forEach(function (k) { m[k.slug] = k; }); return m; }).catch(function () { return {}; });
  }
  function prospectCell(b, kits) {
    var k = b.brand && kits[b.brand];
    var name = b.prospect || (k ? k.name : '');
    return '<span class="prospect-cell">' + (k ? kitLogo(k, 22) : '') + '<span class="ellipsis">' + (name ? esc(name) : '<span class="muted">none</span>') + '</span></span>';
  }
  function prospectText(d, kits) {
    var k = d.brand && kits[d.brand];
    if (!d.prospect || (k && String(k.name).trim().toLowerCase() === String(d.prospect).trim().toLowerCase())) return '';
    return '<span class="dim">' + esc(d.prospect) + '</span>';
  }
  function brandChip(d, kits) {
    var k = d.brand && kits[d.brand];
    if (k) return '<span class="brand-chip">' + kitLogo(k, 18) + '<span>' + esc(k.name) + '</span></span>';
    return d.brand ? chip('blue', d.brand) : chip('grey', 'house brand');
  }
  function demoRows(list, kits, withEnv) {
    return list.map(function (b, i) {
      return '<tr style="--i:' + i + '"><td class="nowrap"><div class="small">' + esc(dayLabel(b.start)) + '</div><div class="small">' + esc(timeText(b)) + '</div><div class="xs muted">' + esc(countdown(b)) + '</div></td>' +
        '<td><a href="#/demos/' + esc(b.id) + '" class="demo-title">' + esc(b.title) + '</a>' + (b.booked ? '' : ' ' + chip('grey', 'logged')) +
        '<div class="xs muted">' + esc(b.stage) + (b.owner ? ', ' + esc(b.owner) : '') + '</div></td>' +
        '<td>' + prospectCell(b, kits) + '</td>' +
        (withEnv ? '<td><a class="mono small" href="#/env/' + esc(b.env) + '">' + esc(b.env) + '</a></td>' : '') +
        '<td>' + setChip(b) + '</td><td>' + demoBadge(b.status) + '</td>' +
        '<td>' + (b.readiness ? readinessBadge(b.readiness) : '<span class="muted small">none</span>') + '</td>' +
        '<td>' + outcomeChip(b.outcome) + '</td><td class="num">' + esc(b.journalCount) + '</td></tr>';
    }).join('');
  }
  function demoTable(list, kits, withEnv) {
    return '<div class="scroll"><table class="demo-table" style="min-width:' + (withEnv ? 1040 : 920) + 'px"><thead><tr><th>When</th><th>Title</th><th>Prospect</th>' + (withEnv ? '<th>Environment</th>' : '') +
      '<th>Seed set</th><th>Status</th><th>Readiness</th><th>Outcome</th><th class="num">Journal</th></tr></thead><tbody>' + demoRows(list, kits, withEnv) + '</tbody></table></div>';
  }
  function demoStrip(list) {
    if (!list || !list.length) return '';
    return '<section class="demo-strip rise"><div class="strip-head"><h3>Upcoming demos</h3><a class="small" href="#/demos">All demos</a></div><div class="strip-list stagger">' + list.map(function (b, i) {
      return '<a class="card link demo-chip" href="#/demos/' + esc(b.id) + '" style="--i:' + i + '"><span class="dc-top">' + demoBadge(b.status) + '<span class="xs muted">' + esc(countdown(b)) + '</span></span>' +
        '<b class="dc-title">' + esc(b.title) + '</b><span class="xs muted dc-when">' + esc(dayLabel(b.start) + ', ' + hm(b.start)) + ' on <span class="mono">' + esc(b.env) + '</span></span></a>';
    }).join('') + '</div></section>';
  }

  function renderDemos() {
    stopLive();
    envView = null;
    setCrumbs([{ label: 'Demos' }]);
    app.innerHTML = '<div class="spotlight"></div><div class="page"><header class="rise"><h1>Demos</h1><div class="skel" style="width:300px;height:12px;margin-top:10px"></div></header></div>';
    var first = true, mine = navSeq;
    var query = function () { return '?scope=' + encodeURIComponent(demoScope) + (demoEnv ? '&env=' + encodeURIComponent(demoEnv) : ''); };
    var draw = function (tick) {
      var q = query();
      return Promise.all([api('/api/v1/demos' + q), api('/api/v1/overview'), loadKits()]).then(function (r) {
        if (mine !== navSeq || q !== query() || (tick && !idle())) return;
        var list = r[0] || [], envs = r[1].environments || [], kits = r[2];
        if (demoEnv && !envs.some(function (e) { return e.name === demoEnv; })) envs.push({ name: demoEnv, title: demoEnv });
        var seg = [['upcoming', 'Upcoming'], ['past', 'Past'], ['all', 'All']].map(function (s) {
          return '<button type="button" class="seg-btn' + (s[0] === demoScope ? ' active' : '') + '" data-scope="' + s[0] + '" aria-pressed="' + (s[0] === demoScope) + '">' + s[1] + '</button>';
        }).join('');
        var envOpts = '<option value="">All environments</option>' + envs.map(function (e) {
          return '<option value="' + esc(e.name) + '"' + (e.name === demoEnv ? ' selected' : '') + '>' + esc(e.title || e.name) + '</option>';
        }).join('');
        var word = { upcoming: 'upcoming', past: 'past', all: '' }[demoScope];
        var html = '<div class="spotlight"></div><div class="page' + (first ? '' : ' static') + '">' +
          '<header class="page-head rise"><div><h1>Demos</h1><div class="sub">' + list.length + (word ? ' ' + word : '') + ' demo' + (list.length === 1 ? '' : 's') + (demoEnv ? ' on <span class="mono dim">' + esc(demoEnv) + '</span>' : '') + '</div></div>' +
          '<div class="actions"><a class="btn ghost" href="/api/v1/demos.ics' + (demoEnv ? '?env=' + encodeURIComponent(demoEnv) : '') + '" download><span>.ics export</span></a>' +
          '<button class="btn" id="act-log"><span>Log a past demo</span></button><button class="btn primary" id="act-book"><span>Book a demo</span></button></div></header>' +
          '<div class="demo-filters rise"><div class="seg" role="group" aria-label="Which demos">' + seg + '</div>' +
          '<label class="sr-only" for="df-env">Environment</label><select id="df-env" class="select">' + envOpts + '</select></div>';
        if (!list.length) {
          html += '<div class="card empty rise" style="margin-top:16px"><span class="icon-tile">' + I.calendar + '</span><h2>' + (demoScope === 'upcoming' ? 'Nothing booked' : 'No demos here yet') + '</h2>' +
            '<p>A booked demo gets its environment reset to the seed set and checked before the call, and held while it is live.</p>' +
            '<div class="actions" style="margin-top:14px;justify-content:center">' + (demoScope === 'upcoming' ? '<button class="btn" id="act-past"><span>See past demos</span></button>' : '') +
            (envs.length ? '<button class="btn primary" id="act-book-empty"><span>Book a demo</span></button>' : '') + '</div></div>';
        } else {
          html += '<div class="stagger" style="margin-top:16px"><section class="card table-wrap" style="--i:0">' + demoTable(list, kits, true) + '</section></div>';
        }
        keepPlace(app, function () { app.innerHTML = html + '</div>'; });
        first = false;
        Array.prototype.forEach.call(app.querySelectorAll('[data-scope]'), function (b) {
          b.addEventListener('click', function () { demoScope = b.getAttribute('data-scope'); draw().catch(function (e) { toast('Could not load demos', 'error', e.message); }); });
        });
        document.getElementById('df-env').addEventListener('change', function (ev) { demoEnv = ev.target.value; draw().catch(function (e) { toast('Could not load demos', 'error', e.message); }); });
        document.getElementById('act-book').addEventListener('click', function () { demoDialog('book', demoEnv); });
        document.getElementById('act-log').addEventListener('click', function () { demoDialog('log', demoEnv); });
        var bookEmpty = document.getElementById('act-book-empty'), past = document.getElementById('act-past');
        if (bookEmpty) bookEmpty.addEventListener('click', function () { demoDialog('book', demoEnv); });
        if (past) past.addEventListener('click', function () { var b = app.querySelector('[data-scope="past"]'); b.focus(); b.click(); });
      });
    };
    draw().catch(function (e) { if (mine === navSeq) app.innerHTML = '<div class="alert">' + I.alert + '<div><b>Could not load demos</b>' + esc(e.message) + '</div></div>'; });
    timer = setInterval(function () { if (idle()) draw(true).catch(function () {}); }, 30000);
  }

  // openAppHtml links to the web pages of the environment a demo runs on.
  function openAppHtml(d, apps) {
    if (d.status !== 'ready' && d.status !== 'live') return '';
    return apps.map(function (a, i) {
      return '<a class="btn' + (i ? '' : ' primary') + '" href="' + esc(a.url) + '" target="_blank" rel="noopener noreferrer"><span>' + esc(apps.length > 1 ? 'Open ' + a.name : 'Open app') + '</span></a>';
    }).join('');
  }
  function demoHeadHtml(d, kits, apps) {
    var runs = [['prepRunId', 'prep run'], ['checkRunId', 'pre-call check'], ['cleanupRunId', 'cleanup run']].filter(function (r) { return d[r[0]]; });
    var prepAt = d.booked && d.status === 'scheduled' ? new Date(new Date(d.start).getTime() - (d.prepLeadMs || 0)) : null;
    return '<div class="titles"><h1><span>' + esc(d.title) + '</span>' + demoBadge(d.status) + (d.booked ? '' : chip('grey', 'logged')) + '</h1>' +
      '<p>' + esc(slotText(d)) + ' <span class="muted">(' + esc(countdown(d)) + ')</span>' + (prepAt ? '<span class="muted">, prep at ' + esc(hm(prepAt.toISOString())) + '</span>' : '') + '</p>' +
      '<div class="tpl-line"><a class="mono" href="#/env/' + esc(d.env) + '">' + esc(d.env) + '</a>' + setChip(d) + brandChip(d, kits) +
      prospectText(d, kits) + (d.readiness ? readinessBadge(d.readiness) : '') + (d.outcome ? outcomeChip(d.outcome) : '') + '</div>' +
      (runs.length ? '<div class="run-links small">' + runs.map(function (r) { return '<a href="#/env/' + esc(d.env) + '/run/' + esc(d[r[0]]) + '">' + esc(r[1]) + '</a>'; }).join('') + '</div>' : '') + '</div>' +
      '<div class="actions">' + openAppHtml(d, apps) + (d.status === 'missed' ? '<button class="btn primary" id="act-held"><span>Log it as held</span></button>' : '') + (d.status === 'done' && !d.debrief ? '<a class="btn primary" href="#/demos/' + esc(d.id) + '/debrief"><span>Debrief</span></a>' : '') +
      (d.booked && d.status === 'scheduled' ? '<button class="btn" id="act-prepare"><span>Prepare now</span></button>' : '') +
      (demoFinal(d.status) ? '' : '<button class="btn ghost" id="act-cancel"><span>Cancel demo</span></button>') + '</div>';
  }
  function demoNoticesHtml(d) {
    var html = '';
    if (d.error) html += '<div class="alert rise">' + I.alert + '<div><b>Preparation problem</b><span class="small">' + esc(d.error) + '</span></div></div>';
    var now = Date.now();
    if (d.booked && (d.status === 'live' || d.status === 'ready' || d.status === 'prep-failed') && now >= new Date(d.start).getTime() && now < new Date(d.end).getTime()) {
      html += '<div class="alert info rise">' + I.info + '<div><b>Live until ' + esc(hm(d.end)) + '</b><span class="small">Resets and snapshots of ' + esc(d.env) + ' are refused unless someone overrides the live demo.</span></div></div>';
    }
    return html;
  }
  function journalHtml(d) {
    var list = (d.journal || []).slice().reverse();
    if (!list.length) return '<li class="muted small">No entries yet.</li>';
    return list.map(function (e, i) {
      var sys = e.kind === 'system';
      return '<li class="entry' + (sys ? ' system' : '') + '" style="--i:' + i + '"><div class="entry-head">' + kindChip(e.kind) + '<span class="small dim">' + esc(e.author) + '</span>' +
        '<span class="xs muted" title="' + esc(when(e.at)) + '">' + esc(ago(e.at)) + '</span>' +
        (e.runId ? '<a class="xs" href="#/env/' + esc(d.env) + '/run/' + esc(e.runId) + '">run</a>' : '') + '<span class="spacer"></span>' +
        (sys ? '' : '<button class="btn small ghost" type="button" data-entry-rm="' + esc(e.id) + '"><span>Delete</span></button>') + '</div>' +
        '<div class="entry-text">' + esc(e.text) + '</div></li>';
    }).join('');
  }
  // The slot can move until the preparation starts; an outcome makes sense
  // once the start has passed.
  function canReschedule(d) { return d.booked && d.status === 'scheduled'; }
  function hasOutcome(d) { return !!d.outcome || Date.now() >= new Date(d.start).getTime(); }
  function demoLength(d) { return new Date(d.end).getTime() - new Date(d.start).getTime(); }
  // lengthOptions renders the lengths of a slot; one that is not in the list
  // is added, so it shows and stays as it is.
  function lengthOptions(ms) {
    var list = [['30m', '30 minutes'], ['45m', '45 minutes'], ['1h', '1 hour'], ['1h30m', '90 minutes'], ['2h', '2 hours']];
    var cur = list.filter(function (o) { return parseGoDuration(o[0]) === ms; })[0];
    if (!cur) { cur = [Math.round(ms / 60000) + 'm', plural(Math.round(ms / 60000), 'minute')]; list.push(cur); }
    return optionList(list, cur[0]);
  }
  // bookingError puts a refused slot in local time and names the demo in the
  // way; other messages are shown as they are.
  function bookingError(e, env, start, lengthMs, self) {
    if (e.message.indexOf('booking conflict') !== 0) return Promise.resolve(e.message);
    var from = new Date(start).getTime();
    return api('/api/v1/demos?scope=upcoming&env=' + encodeURIComponent(env)).then(function (list) {
      var b = (list || []).filter(function (x) { return x.booked && x.id !== self && new Date(x.start).getTime() < from + lengthMs && new Date(x.end).getTime() > from; })[0];
      return b ? 'That time is taken by "' + b.title + '", ' + slotText(b) + '.' : e.message;
    }).catch(function () { return e.message; });
  }
  var FUTURE_ONLY = 'The start has to be in the future.';
  function soon(v) { return new Date(v).getTime() < Date.now() + 60000; }
  function demoEditHtml(d) {
    var opts = function (list, cur, empty) {
      return (empty ? '<option value="">' + esc(empty) + '</option>' : '') + list.map(function (v) { return '<option value="' + esc(v) + '"' + (v === cur ? ' selected' : '') + '>' + esc(v) + '</option>'; }).join('');
    };
    return '<h3>Details</h3>' +
      '<div class="field"><label for="de-title">Title</label><input type="text" id="de-title" maxlength="120" value="' + esc(d.title) + '"></div>' +
      (canReschedule(d) ? '<div class="field"><label for="de-start">Starts</label><input type="datetime-local" id="de-start" value="' + esc(localInput(new Date(d.start))) + '"></div>' +
        '<div class="field"><label for="de-dur">Length</label><select id="de-dur">' + lengthOptions(demoLength(d)) + '</select></div>' : '') +
      '<div class="field"><label for="de-stage">Stage</label><select id="de-stage">' + opts(DEMO_STAGES, d.stage) + '</select></div>' +
      (!hasOutcome(d) ? '' : '<div class="field"><label for="de-outcome">Outcome</label><select id="de-outcome">' + opts(DEMO_OUTCOMES, d.outcome, 'Not yet') + '</select></div>') +
      '<div class="field"><label for="de-next">Next step</label><input type="text" id="de-next" maxlength="500" value="' + esc(d.nextStep || '') + '"></div>' +
      '<div class="field"><label for="de-prospect">Prospect</label><input type="text" id="de-prospect" maxlength="120" value="' + esc(d.prospect || '') + '"></div>' +
      '<div class="field"><label for="de-att">Attendees <span class="muted">(one per line)</span></label><textarea id="de-att" rows="3">' + esc((d.attendees || []).join('\n')) + '</textarea></div>' +
      '<div id="de-error"></div><div class="actions" style="margin-top:12px"><button class="btn primary" type="button" id="de-save"><span>Save</span></button></div>' +
      '<dl class="kv" style="margin-top:16px">' +
      '<div><dt>Owner</dt><dd>' + esc(d.owner || '') + '</dd></div>' +
      (d.booked ? '<div><dt>Prep lead</dt><dd class="mono small">' + esc(String(d.prepLead || '').replace(/([hm])0m0s$|([hm])0s$/, '$1$2')) + '</dd></div><div><dt>After the demo</dt><dd class="small">' + (d.resetAfter ? 'reset to the pin' + (d.cleanup ? ' (' + esc(d.cleanup) + ')' : '') : 'left as is') + '</dd></div>' : '') +
      '<div><dt>Created</dt><dd class="small">' + esc(when(d.createdAt)) + (d.createdBy ? ' by ' + esc(d.createdBy) : '') + '</dd></div>' +
      '<div><dt>Id</dt><dd class="mono small">' + esc(d.id) + '</dd></div></dl>';
  }
  function parseGoDuration(s) {
    var ms = 0, re = /([0-9.]+)(ms|h|m|s)/g, m;
    while ((m = re.exec(String(s || '')))) ms += parseFloat(m[1]) * { h: 3600000, m: 60000, s: 1000, ms: 1 }[m[2]];
    return ms;
  }

  function renderDemo(id) {
    stopLive();
    envView = null;
    setCrumbs([{ label: 'Demos', href: '#/demos' }, { label: id }]);
    app.innerHTML = '<div class="spotlight"></div><div class="page"><div class="skel" style="width:280px;height:22px"></div><div class="skel" style="width:380px;height:12px;margin-top:10px"></div></div>';
    var st = { d: null, kits: {}, dbGaps: {}, apps: [], fields: '', edited: false }, mine = navSeq;
    var url = '/api/v1/demos/' + encodeURIComponent(id);
    var wireJournal = function () {
      Array.prototype.forEach.call(app.querySelectorAll('[data-entry-rm]'), function (b) {
        // The first click asks, the second deletes.
        var left = null;
        var calm = function () { clearTimeout(left); if (!b.disabled) { b.classList.remove('sure'); b.innerHTML = '<span>Delete</span>'; } };
        b.addEventListener('blur', calm);
        b.addEventListener('click', function (ev) {
          if (!b.classList.contains('sure')) {
            b.classList.add('sure');
            b.innerHTML = '<span>Delete for good?</span>';
            left = setTimeout(calm, 4000);
            return;
          }
          if (ev.detail > 1) return; // the second half of a double click
          clearTimeout(left);
          busy(b, 'Deleting');
          api(url + '/journal/' + encodeURIComponent(b.getAttribute('data-entry-rm')), { method: 'DELETE' })
            .then(function (d) { show(d, false); if (mine === navSeq) document.getElementById('je-text').focus({ preventScroll: true }); })
            .catch(function (e) { toast('Not deleted', 'error', e.message); b.disabled = false; calm(); });
        });
      });
    };
    var wireHeadActions = function () {
      var prep = document.getElementById('act-prepare');
      if (prep) prep.addEventListener('click', function () {
        busy(prep, 'Starting');
        api(url + '/prepare', { method: 'POST' }).then(function (r) { toast('Preparation started', 'info', r.demo.persona + '@v' + r.demo.version); show(r.demo, false); })
          .catch(function (e) { toast('Not prepared', 'error', e.message); prep.disabled = false; prep.innerHTML = '<span>Prepare now</span>'; });
      });
      var held = document.getElementById('act-held');
      if (held) held.addEventListener('click', function () {
        // Logged once already, the call is not logged again.
        var d = st.d, at = new Date(d.start).getTime();
        api('/api/v1/demos?scope=past&limit=200&env=' + encodeURIComponent(d.env)).catch(function () { return []; }).then(function (list) {
          if (mine !== navSeq) return;
          var twin = (list || []).filter(function (x) { return x.id !== d.id && x.status !== 'missed' && x.status !== 'cancelled' && new Date(x.start).getTime() === at; })[0];
          if (twin) { toast('Already logged', 'info'); location.hash = '#/demos/' + twin.id; return; }
          demoDialog('log', d.env, d);
        });
      });
      var cancel = document.getElementById('act-cancel');
      if (cancel) cancel.addEventListener('click', function () {
        modal({
          width: 440,
          title: '<h2>Cancel ' + esc(st.d.title) + '</h2>',
          body: '<p class="lead">The demo stays in the tracker with its journal, marked cancelled. Its slot on ' + esc(st.d.env) + ' is freed' + (st.d.status === 'preparing' ? '; the preparation run already started and finishes on its own' : '') + '.</p>',
          footer: '<button class="btn ghost" data-close><span>Keep it</span></button><button class="btn danger" id="dc-go"><span>Cancel demo</span></button>'
        }, function (root, close) {
          root.querySelector('#dc-go').addEventListener('click', function () {
            busy(root.querySelector('#dc-go'), 'Cancelling');
            api(url + '/cancel', { method: 'POST' }).then(function (d) { close(); toast('Demo cancelled', 'ok', d.title); show(d, false); })
              .catch(function (e) { close(); toast('Not cancelled', 'error', e.message); });
          });
        });
      });
    };
    var show = function (d, full) {
      if (mine !== navSeq) return;
      d.prepLeadMs = parseGoDuration(d.prepLead);
      st.d = d;
      setCrumbs([{ label: 'Demos', href: '#/demos' }, { label: d.title }]);
      if (full) {
        app.innerHTML = '<div class="spotlight"></div><div class="page">' +
          '<header class="demo-head rise" id="demo-head">' + demoHeadHtml(d, st.kits, st.apps) + '</header><div id="demo-notices">' + demoNoticesHtml(d) + '</div>' +
          '<div id="demo-debrief">' + debriefCardHtml(d, st.dbGaps) + '</div>' +
          '<div class="demo-grid"><section class="card pad rise" style="animation-delay:40ms"><h3>Journal <span class="muted num small" id="je-total">' + (d.journal || []).length + '</span></h3>' +
          '<form class="entry-form" id="je-form" autocomplete="off"><div class="row"><label class="sr-only" for="je-kind">Kind</label><select id="je-kind" class="select small-select">' +
          DEMO_KINDS.map(function (k) { return '<option value="' + k + '">' + k + '</option>'; }).join('') + '</select><span class="xs muted num" id="je-count">0 / 4000</span></div>' +
          '<label class="sr-only" for="je-text">Entry</label><textarea id="je-text" rows="3" maxlength="4000" placeholder="What they asked, what broke, what to follow up on"></textarea>' +
          '<div class="actions"><button class="btn primary small" type="submit" id="je-go"><span>Add entry</span></button></div></form>' +
          '<ol class="timeline stagger" id="journal">' + journalHtml(d) + '</ol></section>' +
          '<aside class="card pad rise" style="animation-delay:80ms" id="demo-edit"></aside></div></div>';
        var text = document.getElementById('je-text'), count = document.getElementById('je-count');
        text.addEventListener('input', function () { count.textContent = text.value.length + ' / 4000'; });
        document.getElementById('je-form').addEventListener('submit', function (ev) {
          ev.preventDefault();
          var go = document.getElementById('je-go');
          if (!text.value.trim()) { text.focus(); return; }
          busy(go, 'Adding');
          api(url + '/journal', { method: 'POST', body: { kind: document.getElementById('je-kind').value, text: text.value } })
            .then(function (nd) { text.value = ''; count.textContent = '0 / 4000'; show(nd, false); if (mine === navSeq) text.focus({ preventScroll: true }); })
            .catch(function (e) { toast('Entry not added', 'error', e.message); })
            .then(function () { go.disabled = false; go.innerHTML = '<span>Add entry</span>'; });
        });
        ['input', 'change'].forEach(function (t) { document.getElementById('demo-edit').addEventListener(t, function () { st.edited = true; document.getElementById('de-error').innerHTML = ''; }); });
        drawEdit();
      } else {
        // The fields follow the status, but never over something being typed.
        if (st.fields !== editFields() && !st.edited) drawEdit();
        var head = document.getElementById('demo-head');
        if (head) { head.classList.add('static'); head.innerHTML = demoHeadHtml(d, st.kits, st.apps); }
        var notices = document.getElementById('demo-notices');
        if (notices) notices.innerHTML = demoNoticesHtml(d);
        var j = document.getElementById('journal');
        if (j) { j.classList.remove('stagger'); j.innerHTML = journalHtml(d); }
        var total = document.getElementById('je-total');
        if (total) total.textContent = (d.journal || []).length;
      }
      wireHeadActions();
      wireJournal();
    };
    var editFields = function () { return canReschedule(st.d) + ' ' + hasOutcome(st.d); };
    var drawEdit = function () {
      var box = document.getElementById('demo-edit'), d = st.d;
      st.fields = editFields();
      st.edited = false;
      keepPlace(box, function () { box.innerHTML = demoEditHtml(d); });
      var b = document.getElementById('de-save'), err = document.getElementById('de-error');
      var start = document.getElementById('de-start'), len = document.getElementById('de-dur'), outcome = document.getElementById('de-outcome'), title = document.getElementById('de-title');
      var startWas = start && start.value, lenWas = len && len.value;
      var refuse = function (el, title, msg) { formError(err, msg, title); el.focus({ preventScroll: true }); };
      b.addEventListener('click', function () {
        var body = { title: title.value.trim(), stage: document.getElementById('de-stage').value, nextStep: document.getElementById('de-next').value, prospect: document.getElementById('de-prospect').value,
          attendees: document.getElementById('de-att').value.split('\n').map(function (s) { return s.trim(); }).filter(Boolean) };
        err.innerHTML = '';
        if (!body.title) { refuse(title, 'Title is required', ''); return; }
        if (outcome) body.outcome = outcome.value;
        if (start && start.value !== startWas) {
          if (!start.value) { refuse(start, 'Not saved', 'Pick a start time.'); return; }
          if (soon(start.value)) { refuse(start, 'Not saved', FUTURE_ONLY); return; }
          body.start = isoWithOffset(start.value);
        }
        if (len && len.value !== lenWas) body.duration = len.value;
        busy(b, 'Saving');
        api(url, { method: 'PATCH', body: body })
          .then(function (nd) { toast('Demo saved', 'ok'); if (mine !== navSeq) return; st.edited = false; show(nd, false); drawEdit(); })
          .catch(function (e) {
            bookingError(e, d.env, body.start || d.start, len ? parseGoDuration(len.value) : 0, d.id).then(function (msg) { formError(err, msg); });
            b.disabled = false; b.innerHTML = '<span>Save</span>';
          });
      });
    };
    // The environment says what "Open app" opens; without it the button stays away.
    var loadApps = function () {
      if (mine !== navSeq || demoFinal(st.d.status)) return;
      api('/api/v1/environments/' + encodeURIComponent(st.d.env)).catch(function () { return null; }).then(function (env) {
        st.apps = (env ? env.dependencies : []).filter(function (x) { return x.kind === 'http' && /^https?:\/\//i.test(x.url || ''); });
        var head = document.getElementById('demo-head');
        if (mine !== navSeq || !head || !openAppHtml(st.d, st.apps)) return;
        keepPlace(head, function () { head.innerHTML = demoHeadHtml(st.d, st.kits, st.apps); });
        wireHeadActions();
      });
    };
    Promise.all([api(url), loadKits(), api(url + '/debrief').catch(function () { return null; })]).then(function (r) { st.kits = r[1]; st.dbGaps = r[2] ? r[2].gaps : {}; show(r[0], true); loadApps(); })
      .catch(function (e) { if (mine === navSeq) app.innerHTML = '<div class="alert">' + I.alert + '<div><b>Could not load the demo</b>' + esc(e.message) + '</div></div>'; });
    timer = setInterval(function () {
      if (!st.d || !idle() || (demoFinal(st.d.status) && st.d.cleanup !== 'pending')) return;
      api(url).then(function (d) { if (idle()) keepPlace(app, function () { show(d, false); }); }).catch(function () {});
    }, 15000);
  }

  // ---------- book or log a demo ----------
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function localInput(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + 'T' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }
  // isoWithOffset turns a datetime-local value (local time) into RFC 3339
  // with the browser's offset.
  function isoWithOffset(v) {
    var d = new Date(v);
    if (!v || isNaN(d.getTime())) return '';
    var off = -d.getTimezoneOffset(), sign = off >= 0 ? '+' : '-';
    off = Math.abs(off);
    return localInput(d) + ':00' + sign + pad2(Math.floor(off / 60)) + ':' + pad2(off % 60);
  }
  // demoDialog books or logs a demo. from is a demo whose details fill the
  // form: a missed one that took place after all.
  function demoDialog(mode, preEnv, from) {
    var book = mode === 'book';
    from = from || {};
    Promise.all([api('/api/v1/overview'), loadKits()]).then(function (r) {
      var envs = r[0].environments || [], kits = r[1];
      if (!envs.length) { toast('No environments yet', 'error', 'create one first'); return; }
      var envName = envs.some(function (e) { return e.name === preEnv; }) ? preEnv : envs[0].name;
      var start = new Date();
      if (book) { start.setMinutes(0, 0, 0); start.setHours(start.getHours() + 2); } else { start.setSeconds(0, 0); start.setMinutes(start.getMinutes() - 60); }
      if (from.start) start = new Date(from.start);
      var sel = function (id, list, cur) { return '<select id="' + id + '">' + list.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (o[0] === cur ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select>'; };
      var pairs = function (list) { return list.map(function (v) { return [v, v]; }); };
      var kitList = Object.keys(kits).map(function (k) { return kits[k]; }).sort(function (a, b) { return a.name.localeCompare(b.name); });
      modal({
        width: 640,
        title: '<h2>' + (book ? 'Book a demo' : 'Log a past demo') + '</h2>',
        body: '<p class="lead">' + (book ? 'Greenroom resets the environment to the seed set before the start, runs the pre-call check, and holds the environment while the demo is live. Preparation runs while the portal is up.'
          : 'Record a demo that already happened so its outcome and notes sit with the rest.') + '</p>' +
          '<div class="fields"><div class="field"><label for="bd-title">Title</label><input type="text" id="bd-title" maxlength="120" placeholder="Larkspur discovery call" value="' + esc(from.title || '') + '"></div>' +
          '<div class="field"><label for="bd-prospect">Prospect</label><input type="text" id="bd-prospect" maxlength="120" placeholder="Larkspur" value="' + esc(from.prospect || '') + '"></div></div>' +
          '<div class="fields"><div class="field"><label for="bd-env">Environment</label>' + sel('bd-env', envs.map(function (e) { return [e.name, e.title || e.name]; }), envName) + '</div>' +
          '<div class="field"><label for="bd-at">' + (book ? 'Starts' : 'Started') + '</label><input type="datetime-local" id="bd-at" value="' + esc(localInput(start)) + '"></div></div>' +
          '<div class="fields"><div class="field"><label for="bd-dur">Length</label><select id="bd-dur">' + lengthOptions(from.start && demoLength(from) > 0 ? demoLength(from) : 45 * 60000) + '</select></div>' +
          (book ? '<div class="field"><label for="bd-prep">Prepare</label>' + sel('bd-prep', [['15m', '15 minutes before'], ['30m', '30 minutes before'], ['1h', '1 hour before']], '30m') + '</div>'
            : '<div class="field"><label for="bd-outcome">Outcome</label>' + sel('bd-outcome', [['', 'Not yet']].concat(pairs(DEMO_OUTCOMES)), '') + '</div>') + '</div>' +
          '<div class="fields"><div class="field"><label for="bd-persona">Persona</label><select id="bd-persona"></select></div>' +
          '<div class="field"><label for="bd-version">Version</label><select id="bd-version"></select></div></div>' +
          '<div class="fields"><div class="field"><label for="bd-brand">Brand kit</label>' + sel('bd-brand', [['', 'House brand (no prospect)']].concat(kitList.map(function (k) { return [k.slug, k.name + (k.domain ? ' (' + k.domain + ')' : '')]; })), from.brand || '') + '</div>' +
          '<div class="field"><label for="bd-stage">Stage</label>' + sel('bd-stage', pairs(DEMO_STAGES), from.stage || 'discovery') + '</div></div>' +
          (book ? '<label class="check-row"><input type="checkbox" id="bd-after"> Reset to the pin with the house brand when the demo ends</label>' : '') +
          '<div id="bd-error"></div>',
        footer: '<button class="btn ghost" data-close><span>Cancel</span></button><button class="btn primary" id="bd-go"><span>' + (book ? 'Book demo' : 'Log demo') + '</span></button>'
      }, function (root, close) {
        var q = function (s) { return root.querySelector(s); };
        var sets = {};
        var fillVersions = function () {
          var p = q('#bd-persona').value, list = (sets[p] || []).slice().reverse();
          q('#bd-version').innerHTML = list.map(function (s) {
            return '<option value="' + s.version + '"' + (s.pinned ? ' selected' : '') + '>v' + s.version + ', ' + esc(s.title) + (s.pinned ? ' (pinned)' : '') + ((s.problems || []).length ? ' (has problems)' : '') + '</option>';
          }).join('');
        };
        var loadSets = function (name) {
          q('#bd-persona').innerHTML = '<option>loading</option>';
          q('#bd-version').innerHTML = '';
          api('/api/v1/environments/' + encodeURIComponent(name)).then(function (d) {
            if (q('#bd-env').value !== name) return;
            sets = {};
            d.seeds.forEach(function (s) { (sets[s.persona] = sets[s.persona] || []).push(s); });
            var names = Object.keys(sets), pinned = d.pinned ? d.pinned.split('@')[0] : names[0], prior = name === from.env && sets[from.persona];
            if (prior) pinned = from.persona;
            q('#bd-persona').innerHTML = names.length ? names.map(function (p) { return '<option value="' + esc(p) + '"' + (p === pinned ? ' selected' : '') + '>' + esc(p) + '</option>'; }).join('') : '<option value="">no seed sets</option>';
            fillVersions();
            if (prior && prior.some(function (s) { return s.version === from.version; })) q('#bd-version').value = from.version;
          }).catch(function (e) { q('#bd-persona').innerHTML = '<option value="">could not load</option>'; toast('Could not load seed sets', 'error', e.message); });
        };
        q('#bd-env').addEventListener('change', function () { loadSets(q('#bd-env').value); });
        q('#bd-persona').addEventListener('change', fillVersions);
        // The prospect follows the brand until someone types a name of their own.
        var filled = '';
        q('#bd-brand').addEventListener('change', function () {
          var k = kits[q('#bd-brand').value], p = q('#bd-prospect');
          if (!p.value.trim() || p.value === filled) p.value = filled = k ? k.name.slice(0, 120) : '';
        });
        q('.modal').addEventListener('input', function () { q('#bd-error').innerHTML = ''; });
        enterClicks(root, function () { return q('#bd-go'); });
        loadSets(envName);
        q('#bd-title').focus();
        q('#bd-go').addEventListener('click', function () {
          var go = q('#bd-go'), errEl = q('#bd-error');
          var body = { env: q('#bd-env').value, title: q('#bd-title').value.trim(), prospect: q('#bd-prospect').value.trim(), start: isoWithOffset(q('#bd-at').value),
            duration: q('#bd-dur').value, persona: q('#bd-persona').value, version: parseInt(q('#bd-version').value, 10) || 0, brand: q('#bd-brand').value, stage: q('#bd-stage').value };
          if (book) { body.prepLead = q('#bd-prep').value; body.resetAfter = q('#bd-after').checked; } else { body.booked = false; body.outcome = q('#bd-outcome').value; }
          errEl.innerHTML = '';
          if (!body.title) { formError(errEl, '', 'Title is required'); q('#bd-title').focus({ preventScroll: true }); return; }
          var refused = book ? 'Not booked' : 'Not logged';
          var bad = !body.start ? 'Pick a start time.' : book && soon(body.start) ? FUTURE_ONLY + ' For a call that already happened, use Log a past demo.' : '';
          if (bad) { formError(errEl, bad, refused); q('#bd-at').focus({ preventScroll: true }); return; }
          busy(go, book ? 'Booking' : 'Saving');
          api('/api/v1/demos', { method: 'POST', body: body }).then(function (d) {
            close();
            toast(book ? 'Demo booked' : 'Demo logged', 'ok', slotText(d));
            location.hash = '#/demos/' + d.id;
          }).catch(function (e) {
            bookingError(e, body.env, body.start, parseGoDuration(body.duration)).then(function (msg) { formError(errEl, msg, refused); });
            go.disabled = false; go.innerHTML = '<span>' + (book ? 'Book demo' : 'Log demo') + '</span>';
          });
        });
      });
    }).catch(function (e) { toast('Could not open the dialog', 'error', e.message); });
  }

  function demosTab(d) {
    var list = d.demos || [];
    var head = '<div class="table-title"><h3>Demos on this environment</h3>' + (d.seeds.length ? '<button class="btn small primary" id="act-book-tab"><span>Book a demo</span></button>' : '') + '</div>';
    if (!list.length) return '<div class="stagger"><section class="card" style="--i:0">' + head + '<div class="empty" style="padding:36px 24px"><span class="icon-tile">' + I.calendar + '</span><h2>No demos yet</h2><p>Book one and it is prepared, checked and held here.</p></div></section></div>';
    return '<div class="stagger"><section class="card table-wrap" style="--i:0">' + head + demoTable(list, {}, false) + '</section></div>';
  }

  // ---------- debriefs and gaps ----------
  var GAP_KINDS = ['feature', 'data', 'integration', 'environment', 'content', 'performance', 'security', 'other'];
  var GAP_STATUSES = ['open', 'planned', 'in-progress', 'done', 'wont-do'];
  var GAP_SEVERITIES = ['low', 'medium', 'high', 'blocker'];
  var DEBRIEF_TABS = [['queue', 'Queue'], ['debriefs', 'Debriefs'], ['gaps', 'Gaps'], ['insights', 'Insights']];
  var SINCE_CHOICES = [['30d', 'Last 30 days'], ['90d', 'Last 90 days'], ['180d', 'Last 180 days'], ['365d', 'Last year'], ['all', 'All time']];
  var debriefSince = '90d';
  var gapFilter = { kind: '', status: '', env: '', merged: false };
  var gapSort = 'score';
  var debriefView = null;
  var arrowDown = svg('<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>', 11);

  // optionList renders options from values or [value, label] pairs, with an
  // optional empty first option.
  function optionList(list, cur, empty) {
    return (empty != null ? '<option value="">' + esc(empty) + '</option>' : '') + list.map(function (o) {
      var v = Array.isArray(o) ? o[0] : o, l = Array.isArray(o) ? o[1] : o;
      return '<option value="' + esc(v) + '"' + (v === cur ? ' selected' : '') + '>' + esc(l) + '</option>';
    }).join('');
  }
  function plural(n, word) { return n + ' ' + word + (n === 1 ? '' : 's'); }
  function gapStatusBadge(st) {
    var map = { open: 'blue', planned: 'amber', 'in-progress': 'green', done: 'grey', 'wont-do': 'grey' };
    return badge(map[st] || 'grey', st, { dot: st === 'in-progress' });
  }
  function severityChip(s) { return chip({ low: 'grey', medium: 'blue', high: 'amber', blocker: 'red' }[s] || 'grey', s); }
  function gapKindChip(k) { return chip(k === 'environment' ? 'green' : 'grey', k); }
  function ratingDots(n) {
    var html = '<span class="rating" role="img" aria-label="' + esc('rated ' + n + ' of 5') + '">';
    for (var i = 1; i <= 5; i++) html += '<i' + (i <= n ? ' class="on"' : '') + '></i>';
    return html + '<span class="num small dim">' + esc(n) + '/5</span></span>';
  }
  function dateOnly(iso) { var d = new Date(iso); return isNaN(d.getTime()) || d.getFullYear() < 2000 ? '' : d.toLocaleDateString(); }
  // bars draws a list of horizontal CSS bars. Each label is HTML the caller
  // has already escaped.
  function bars(items, cls) {
    if (!items.length) return '<p class="small muted" style="margin-top:10px">Nothing yet.</p>';
    var max = items.reduce(function (m, it) { return Math.max(m, it.value); }, 0) || 1;
    return '<ul class="bars">' + items.map(function (it, i) {
      var w = it.value ? Math.max(2, Math.round(it.value / (it.max || max) * 100)) : 0;
      return '<li><div class="bar-head"><span class="bar-label">' + it.label + '</span><span class="num small">' + esc(it.text != null ? it.text : it.value) + '</span></div>' +
        '<div class="bar-track"><i class="' + esc(cls || '') + '" style="width:' + w + '%;--i:' + i + '"></i></div></li>';
    }).join('') + '</ul>';
  }
  // envModuleFields is the environment and template module pickers of an
  // environment gap.
  function envModuleFields(prefix, env, module, envs, disabled) {
    var e = envs.filter(function (x) { return x.name === env; })[0];
    var mods = (e && e.template && e.template.modules) || [];
    var opts = envs.map(function (x) { return [x.name, x.title || x.name]; });
    if (env && !e) opts.push([env, env + ' (not loaded)']);
    var dis = disabled ? ' disabled' : '';
    return '<div class="fields"><div class="field"><label for="' + esc(prefix) + '-env">Environment</label><select id="' + esc(prefix) + '-env" data-k="env"' + dis + '>' + optionList(opts, env, 'No environment') + '</select></div>' +
      '<div class="field"><label for="' + esc(prefix) + '-module">Module</label><select id="' + esc(prefix) + '-module" data-k="module"' + (mods.length && !disabled ? '' : ' disabled') + '>' +
      (mods.length ? optionList(mods, module, 'Whole environment') : '<option value="">' + esc(env ? 'No template modules' : 'Pick an environment') + '</option>') + '</select></div></div>';
  }

  function debriefCardHtml(d, gm) {
    var db = d.debrief;
    if (!db) return '';
    gm = gm || {};
    var block = function (label, text) { return text ? '<div><h4>' + esc(label) + '</h4><p>' + esc(text) + '</p></div>' : ''; };
    var cols = block('What landed', db.highlights) + block('What fell flat', db.lowlights) + block('Environment', db.environmentNotes) + block('Next steps', db.nextSteps);
    var refs = (db.gaps || []).map(function (r) {
      var g = gm[r.gapId];
      return '<li><div class="ref-head">' + severityChip(r.severity) + '<a href="#/gaps/' + esc(r.gapId) + '">' + esc(g ? g.title : r.gapId) + '</a>' + (g ? gapKindChip(g.kind) + gapStatusBadge(g.status) : '') + '</div>' +
        (r.detail ? '<div class="mention-text">' + esc(r.detail) + '</div>' : '') + (r.quote ? '<blockquote class="quote">' + esc(r.quote) + '</blockquote>' : '') + '</li>';
    }).join('');
    var by = 'by ' + (db.submittedBy || 'unknown') + ', ' + ago(db.submittedAt) + (db.updatedAt && db.updatedAt !== db.submittedAt ? ', updated ' + ago(db.updatedAt) : '');
    return '<section class="card pad debrief-card rise" style="animation-delay:20ms"><div class="db-head"><h3>Debrief</h3>' + ratingDots(db.rating) + (db.outcome ? outcomeChip(db.outcome) : '') +
      '<span class="xs muted">' + esc(by) + '</span><span class="spacer"></span><a class="btn small ghost" href="#/demos/' + esc(d.id) + '/debrief"><span>Edit debrief</span></a></div>' +
      (cols ? '<div class="debrief-cols">' + cols + '</div>' : '') +
      ((db.competitors || []).length ? '<div class="tpl-line"><span class="muted">Competitors</span>' + db.competitors.map(function (c) { return chip('amber', c); }).join('') + '</div>' : '') +
      (refs ? '<h4 style="margin-top:16px">Gaps</h4><ul class="gap-refs">' + refs + '</ul>' : '') + '</section>';
  }

  function gapQuery() {
    var q = [];
    if (gapFilter.status) q.push('status=' + encodeURIComponent(gapFilter.status));
    if (gapFilter.kind) q.push('kind=' + encodeURIComponent(gapFilter.kind));
    if (gapFilter.env) q.push('env=' + encodeURIComponent(gapFilter.env));
    if (gapFilter.merged) q.push('includeMerged=true');
    return q.length ? '?' + q.join('&') : '';
  }
  function debriefSub(v) {
    var d = v.data;
    return esc(d.pending.length + ' waiting, ' + d.submitted.length + ' submitted, ' + (dateOnly(d.since) ? 'demos since ' + dateOnly(d.since) : 'every demo'));
  }
  function debriefTabs(v) {
    var counts = { queue: v.data.pending.length, debriefs: v.data.submitted.length, gaps: v.rows.length };
    return '<div class="tabs"><div class="list">' + DEBRIEF_TABS.map(function (t) {
      return '<a href="#/debriefs/' + t[0] + '" data-tab="' + t[0] + '" class="' + (t[0] === v.tab ? 'active" aria-current="page' : '') + '">' + t[1] +
        (counts[t[0]] != null ? '<span class="count">' + esc(counts[t[0]]) + '</span>' : '') + '</a>';
    }).join('') + '<span class="tab-indicator"></span></div></div>';
  }
  function setTabCount(tab, n) {
    var c = app.querySelector('.tabs a[data-tab="' + tab + '"] .count');
    if (c) c.textContent = n;
  }

  function renderDebriefs(tab) {
    if (!DEBRIEF_TABS.some(function (t) { return t[0] === tab; })) tab = 'queue';
    if (debriefView && debriefView.data && app.querySelector('#db-panel')) {
      debriefView.tab = tab;
      Array.prototype.forEach.call(app.querySelectorAll('.tabs a'), function (a) { setCurrent(a, a.getAttribute('data-tab') === tab); });
      positionIndicator(true);
      renderDebriefPanel(true);
      return;
    }
    stopLive();
    envView = null;
    var v = debriefView = { tab: tab, data: null, rows: [], kits: {}, envs: [], sig: '' };
    setCrumbs([{ label: 'Debriefs' }]);
    app.innerHTML = '<div class="spotlight"></div><div class="page"><header class="rise"><h1>Debriefs</h1><div class="skel" style="width:300px;height:12px;margin-top:10px"></div></header></div>';
    var mine = navSeq;
    loadDebriefs(v, true).catch(function (e) { if (mine === navSeq) app.innerHTML = '<div class="alert">' + I.alert + '<div><b>Could not load debriefs</b>' + esc(e.message) + '</div></div>'; });
    timer = setInterval(function () { if (idle()) loadDebriefs(v, false, true).catch(function () {}); }, 30000);
  }
  function loadDebriefs(v, first, tick) {
    return Promise.all([api('/api/v1/debriefs?since=' + encodeURIComponent(debriefSince)), api('/api/v1/gaps' + gapQuery()), loadKits(),
      api('/api/v1/overview').catch(function () { return { environments: [] }; })]).then(function (r) {
      if (debriefView !== v || location.hash.indexOf('debriefs') < 0 || (tick && !idle())) return;
      var sig = JSON.stringify([r[0], r[1]]);
      if (!first && sig === v.sig && app.querySelector('#db-panel')) return;
      v.sig = sig; v.data = r[0]; v.rows = r[1] || []; v.kits = r[2]; v.envs = r[3].environments || [];
      if (first || !app.querySelector('#db-panel')) {
        app.innerHTML = '<div class="spotlight"></div><div class="page"><header class="page-head rise"><div><h1>Debriefs</h1><div class="sub" id="db-sub">' + debriefSub(v) + '</div></div>' +
          '<div class="actions"><label class="sr-only" for="db-since">Window</label><select id="db-since" class="select">' + optionList(SINCE_CHOICES, debriefSince) + '</select></div></header>' +
          debriefTabs(v) + '<div class="panel" id="db-panel"></div></div>';
        document.getElementById('db-since').addEventListener('change', function (ev) {
          debriefSince = ev.target.value;
          loadDebriefs(v, false).catch(function (e) { toast('Could not load debriefs', 'error', e.message); });
        });
        positionIndicator(false);
        renderDebriefPanel(true);
      } else {
        document.getElementById('db-sub').innerHTML = debriefSub(v);
        setTabCount('queue', v.data.pending.length);
        setTabCount('debriefs', v.data.submitted.length);
        setTabCount('gaps', v.rows.length);
        renderDebriefPanel(false);
      }
    });
  }
  function renderDebriefPanel(animate) {
    var v = debriefView, panel = document.getElementById('db-panel');
    if (!panel || !v || !v.data) return;
    var html = v.tab === 'debriefs' ? submittedPanel(v) : v.tab === 'gaps' ? gapsPanel(v) : v.tab === 'insights' ? insightsPanel(v) : queuePanel(v);
    panel.className = 'panel ' + (animate ? 'rise' : 'static');
    // The gaps are not limited to a window of time.
    document.getElementById('db-since').hidden = v.tab === 'gaps';
    keepPlace(panel, function () { panel.innerHTML = html; });
    if (v.tab === 'insights' && animate) countUp(panel);
    if (v.tab === 'gaps') wireGapsPanel(v);
  }

  function queuePanel(v) {
    var list = v.data.pending;
    if (!list.length) return '<div class="card empty"><span class="icon-tile">' + I.check + '</span><h2>Nothing waiting</h2><p>Every demo that is done in this window has a debrief.</p></div>';
    return '<div class="stagger"><section class="card table-wrap" style="--i:0"><div class="scroll"><table class="demo-table" style="min-width:880px"><thead><tr><th>When</th><th>Demo</th><th>Prospect</th><th>Environment</th><th>Seed set</th><th>Outcome</th><th class="num">Debrief</th></tr></thead><tbody>' +
      list.map(function (b, i) {
        return '<tr style="--i:' + i + '"><td class="nowrap"><div class="small">' + esc(slotText(b)) + '</div><div class="xs muted">' + esc(ago(b.end || b.start)) + '</div></td>' +
          '<td><a href="#/demos/' + esc(b.id) + '" class="demo-title">' + esc(b.title) + '</a>' + (b.booked ? '' : ' ' + chip('grey', 'logged')) +
          '<div class="xs muted">' + esc(b.stage) + (b.owner ? ', ' + esc(b.owner) : '') + '</div></td>' +
          '<td>' + prospectCell(b, v.kits) + '</td><td><a class="mono small" href="#/env/' + esc(b.env) + '">' + esc(b.env) + '</a></td><td>' + setChip(b) + '</td><td>' + outcomeChip(b.outcome) + '</td>' +
          '<td class="num"><a class="btn small primary" href="#/demos/' + esc(b.id) + '/debrief"><span>Debrief</span></a></td></tr>';
      }).join('') + '</tbody></table></div></section></div>';
  }

  function submittedPanel(v) {
    var list = v.data.submitted;
    if (!list.length) return '<div class="card empty"><span class="icon-tile">' + I.folder + '</span><h2>No debriefs yet</h2><p>A debrief opens once a demo is done; the queue lists the ones waiting.</p></div>';
    return '<div class="stagger"><section class="card table-wrap" style="--i:0"><div class="scroll"><table class="demo-table" style="min-width:880px"><thead><tr><th>Submitted</th><th>Demo</th><th>Prospect</th><th>Rating</th><th>Outcome</th><th class="num">Gaps</th><th class="num"></th></tr></thead><tbody>' +
      list.map(function (b, i) {
        return '<tr style="--i:' + i + '"><td class="nowrap"><div class="small" title="' + esc(when(b.submittedAt)) + '">' + esc(ago(b.submittedAt)) + '</div><div class="xs muted">' + esc(b.submittedBy || '') + '</div></td>' +
          '<td><a href="#/demos/' + esc(b.id) + '" class="demo-title">' + esc(b.title) + '</a><div class="xs muted">' + esc(slotText(b)) + ' on ' + esc(b.env) + '</div></td>' +
          '<td>' + prospectCell(b, v.kits) + '</td><td class="nowrap">' + ratingDots(b.rating) + '</td><td>' + outcomeChip(b.outcome) + '</td><td class="num">' + esc(b.gaps) + '</td>' +
          '<td class="num"><a class="btn small ghost" href="#/demos/' + esc(b.id) + '/debrief"><span>Edit</span></a></td></tr>';
      }).join('') + '</tbody></table></div></section></div>';
  }

  function sortedRows(rows) {
    var key = {
      mentions: function (r) { return r.mentions; },
      prospects: function (r) { return r.prospects; },
      last: function (r) { return r.lastMentioned ? new Date(r.lastMentioned).getTime() : 0; }
    }[gapSort] || function (r) { return r.score; };
    return rows.slice().sort(function (a, b) { return key(b) - key(a); });
  }
  function gapsPanel(v) {
    var envs = v.envs.map(function (e) { return [e.name, e.title || e.name]; });
    if (gapFilter.env && !envs.some(function (e) { return e[0] === gapFilter.env; })) envs.push([gapFilter.env, gapFilter.env]);
    var exp = function (fmt) { return '/api/v1/gaps/export?format=' + fmt + (gapFilter.status ? '&status=' + encodeURIComponent(gapFilter.status) : ''); };
    // An export takes the status filter only, so its label says what it holds.
    var part = gapFilter.kind || gapFilter.env;
    var expLink = function (fmt) {
      return '<a class="btn small ghost" href="' + esc(exp(fmt)) + '" download' + (part ? ' title="The kind and environment filters do not apply to an export"' : '') + '><span>' +
        esc('Export ' + (gapFilter.status ? gapFilter.status + ' ' : part ? 'all ' : '') + '.' + fmt) + '</span></a>';
    };
    var html = '<div class="demo-filters" style="margin-top:0">' +
      '<label class="sr-only" for="gf-kind">Kind</label><select id="gf-kind" class="select">' + optionList(GAP_KINDS, gapFilter.kind, 'All kinds') + '</select>' +
      '<label class="sr-only" for="gf-status">Status</label><select id="gf-status" class="select">' + optionList([['active', 'Open, planned, in progress']].concat(GAP_STATUSES), gapFilter.status, 'All statuses') + '</select>' +
      '<label class="sr-only" for="gf-env">Environment</label><select id="gf-env" class="select">' + optionList(envs, gapFilter.env, 'All environments') + '</select>' +
      '<label class="check-row"><input type="checkbox" id="gf-merged"' + (gapFilter.merged ? ' checked' : '') + '> Show merged</label><span class="spacer"></span>' +
      expLink('md') + expLink('csv') + '</div>';
    if (!v.rows.length && (part || gapFilter.status)) {
      return html + '<div class="card empty rise" style="margin-top:16px"><span class="icon-tile">' + I.folder + '</span><h2>No gaps match these filters</h2><div class="actions" style="margin-top:14px"><button class="btn" id="gf-clear"><span>Clear filters</span></button></div></div>';
    }
    if (!v.rows.length) {
      return html + '<div class="card empty rise" style="margin-top:16px"><span class="icon-tile">' + I.folder + '</span><h2>No gaps here</h2><p>Gaps come from debriefs: what a prospect asked for that the product or the demo environment does not have.</p></div>';
    }
    var th = function (k, label) {
      var on = gapSort === k;
      return '<th class="num"' + (on ? ' aria-sort="descending"' : '') + '><button type="button" class="th-sort' + (on ? ' active' : '') + '" data-sort="' + k + '">' + esc(label) + arrowDown + '</button></th>';
    };
    return html + '<div class="stagger" style="margin-top:16px"><section class="card table-wrap" style="--i:0"><div class="scroll"><table class="gap-table" style="min-width:1000px"><thead><tr><th style="width:32%">Gap</th><th>Kind</th><th>Status</th>' +
      th('score', 'Score') + th('prospects', 'Prospects') + th('mentions', 'Mentions') + th('last', 'Last mentioned') + '<th>Environments</th></tr></thead><tbody>' +
      sortedRows(v.rows).map(function (r, i) {
        return '<tr style="--i:' + i + '" data-gap="' + esc(r.id) + '"><td><a class="gap-title" href="#/gaps/' + esc(r.id) + '">' + esc(r.title) + '</a>' +
          '<div class="xs muted"><span class="mono">' + esc(r.id) + '</span>' + (r.owner ? ', ' + esc(r.owner) : '') + (r.mergedInto ? ', merged into <span class="mono">' + esc(r.mergedInto) + '</span>' : '') + '</div></td>' +
          '<td>' + gapKindChip(r.kind) + '</td><td>' + gapStatusBadge(r.status) + '</td>' +
          '<td class="num"><b class="score">' + esc(r.score) + '</b>' + (r.topSeverity ? '<div>' + severityChip(r.topSeverity) + '</div>' : '') + '</td>' +
          '<td class="num">' + esc(r.prospects) + '</td><td class="num">' + esc(r.mentions) + '</td>' +
          '<td class="num nowrap small">' + (r.lastMentioned ? '<span title="' + esc(when(r.lastMentioned)) + '">' + esc(dayLabel(r.lastMentioned)) + '</span>' : '<span class="muted">never</span>') + '</td>' +
          '<td><div class="tpl-line" style="margin-top:0">' + (r.env ? chip('green', r.env + (r.module ? '/' + r.module : '')) : '') +
          (r.environments || []).map(function (e) { return '<span class="mono xs dim">' + esc(e) + '</span>'; }).join('') + '</div></td></tr>';
      }).join('') + '</tbody></table></div></section></div>';
  }
  function wireGapsPanel(v) {
    var panel = document.getElementById('db-panel');
    var reload = function () {
      api('/api/v1/gaps' + gapQuery()).then(function (rows) {
        if (debriefView !== v) return;
        v.rows = rows || [];
        setTabCount('gaps', v.rows.length);
        renderDebriefPanel(false);
      }).catch(function (e) { toast('Could not load gaps', 'error', e.message); });
    };
    ['kind', 'status', 'env'].forEach(function (k) {
      var el = document.getElementById('gf-' + k);
      el.addEventListener('change', function () { gapFilter[k] = el.value; reload(); });
    });
    var clear = document.getElementById('gf-clear');
    if (clear) clear.addEventListener('click', function () { gapFilter.kind = gapFilter.status = gapFilter.env = ''; document.getElementById('gf-kind').focus(); reload(); });
    document.getElementById('gf-merged').addEventListener('change', function (ev) { gapFilter.merged = ev.target.checked; reload(); });
    Array.prototype.forEach.call(panel.querySelectorAll('[data-sort]'), function (b) {
      b.addEventListener('click', function () { gapSort = b.getAttribute('data-sort'); renderDebriefPanel(false); });
    });
    Array.prototype.forEach.call(panel.querySelectorAll('tr[data-gap]'), function (tr) {
      tr.addEventListener('click', function (ev) { if (!ev.target.closest('a, button')) location.hash = '#/gaps/' + tr.getAttribute('data-gap'); });
    });
  }

  function insightsPanel(v) {
    var ins = v.data.insights;
    var card = function (i, title, body) { return '<section class="card pad" style="--i:' + i + '"><h3>' + esc(title) + '</h3>' + body + '</section>'; };
    var stats = '<div class="stats stagger" style="margin-top:0">' +
      stat(0, 'Waiting', '', 'demos without a debrief', ins.pending ? 'amber' : '', { v: ins.pending }) +
      stat(1, 'Debriefs', '', dateOnly(ins.since) ? 'since ' + dateOnly(ins.since) : 'all time', '', { v: ins.submitted }) +
      stat(2, 'Average rating', '', 'out of 5', ins.averageRating >= 4 ? 'green' : '', { v: ins.averageRating, d: 2 }) +
      stat(3, 'Gaps mentioned', '', plural(ins.mentions, 'mention'), '', { v: ins.gapsMentioned }) +
      stat(4, 'Competitors', '', 'named in debriefs', '', { v: ins.competitors.length }) + '</div>';
    var top = ins.topGaps.map(function (r) {
      return { label: '<a href="#/gaps/' + esc(r.id) + '">' + esc(r.title) + '</a>', value: r.score, text: 'score ' + r.score + ', ' + plural(r.prospects, 'prospect') };
    });
    var persona = ins.ratingByPersona.map(function (g) {
      return { label: '<span class="mono">' + esc(g.persona) + '</span> <span class="xs muted">' + esc(plural(g.count, 'debrief')) + '</span>', value: g.average, max: 5, text: g.average.toFixed(2) };
    });
    var outcomes = ins.submitted ? DEMO_OUTCOMES.map(function (o) { return { label: outcomeChip(o), value: ins.outcomes[o] || 0 }; }) : [];
    var kinds = GAP_KINDS.filter(function (k) { return ins.gapsByKind[k]; }).map(function (k) { return { label: gapKindChip(k), value: ins.gapsByKind[k] }; });
    var envg = ins.environmentGaps.map(function (c) {
      return { label: '<a class="mono" href="#/env/' + esc(c.env) + '">' + esc(c.env) + '</a>', value: c.mentions, text: plural(c.gaps, 'gap') + ', ' + plural(c.mentions, 'mention') };
    });
    var comp = ins.competitors.map(function (c) { return { label: esc(c.name), value: c.count }; });
    return stats + '<div class="insight-grid stagger">' + card(0, 'Top gaps by score', bars(top)) + card(1, 'Rating by persona', bars(persona)) +
      card(2, 'Outcomes', bars(outcomes, 'blue')) + card(3, 'Gaps by kind', bars(kinds, 'blue')) + card(4, 'Environment gaps', bars(envg, 'amber')) +
      card(5, 'Competitors mentioned', bars(comp, 'amber')) + '</div>';
  }

  // ---------- gap detail ----------
  function mentionsHtml(list, kits) {
    if (!list.length) return '<p class="small muted" style="margin-top:10px">No debrief mentions this gap yet.</p>';
    return '<ul class="mention-list">' + list.map(function (m) {
      var k = m.brand && kits[m.brand];
      return '<li><div class="mention-head">' + (k ? kitLogo(k, 22) : '') + '<b>' + esc(m.prospect || 'No prospect') + '</b>' + severityChip(m.severity) +
        '<a href="#/demos/' + esc(m.demo) + '">' + esc(m.title) + '</a><span class="xs muted" title="' + esc(when(m.start)) + '">' + esc(dayLabel(m.start)) + '</span>' +
        '<a class="mono xs" href="#/env/' + esc(m.env) + '">' + esc(m.env) + '</a>' + (m.persona ? chip('blue', m.persona) : '') + '</div>' +
        (m.detail ? '<div class="mention-text">' + esc(m.detail) + '</div>' : '') + (m.quote ? '<blockquote class="quote">' + esc(m.quote) + '</blockquote>' : '') + '</li>';
    }).join('') + '</ul>';
  }
  function gapEditHtml(g, envs) {
    var merged = !!g.mergedInto, dis = merged ? ' disabled' : '';
    return '<h3>Details</h3><form id="ge-form" autocomplete="off" novalidate>' +
      '<div class="field"><label for="ge-title">Title</label><input type="text" id="ge-title" maxlength="120" value="' + esc(g.title) + '"' + dis + '></div>' +
      '<div class="fields"><div class="field"><label for="ge-kind">Kind</label><select id="ge-kind"' + dis + '>' + optionList(GAP_KINDS, g.kind) + '</select></div>' +
      '<div class="field"><label for="ge-status">Status</label><select id="ge-status"' + dis + '>' + optionList(GAP_STATUSES, g.status) + '</select></div></div>' +
      '<div id="ge-envs"' + (g.kind === 'environment' ? '' : ' hidden') + '>' + envModuleFields('ge', g.env || '', g.module || '', envs, merged) + '</div>' +
      '<div class="field"><label for="ge-owner">Owner</label><input type="text" id="ge-owner" maxlength="80" value="' + esc(g.owner || '') + '" placeholder="product, solutions, a name"' + dis + '></div>' +
      '<div class="field"><label for="ge-notes">Notes</label><textarea id="ge-notes" rows="5" maxlength="4000"' + dis + '>' + esc(g.notes || '') + '</textarea></div>' +
      '<div id="ge-error"></div>' +
      (merged ? '' : '<div class="actions" style="margin-top:12px"><button class="btn primary" type="submit" id="ge-save"><span>Save</span></button></div>') + '</form>' +
      '<dl class="kv" style="margin-top:16px"><div><dt>Created</dt><dd class="small">' + esc(when(g.createdAt)) + (g.createdBy ? ' by ' + esc(g.createdBy) : '') + '</dd></div>' +
      '<div><dt>Updated</dt><dd class="small">' + esc(ago(g.updatedAt)) + '</dd></div><div><dt>Id</dt><dd class="mono small">' + esc(g.id) + '</dd></div></dl>';
  }

  function renderGap(id) {
    stopLive();
    envView = null;
    setCrumbs([{ label: 'Debriefs', href: '#/debriefs' }, { label: 'Gaps', href: '#/debriefs/gaps' }, { label: id }]);
    app.innerHTML = '<div class="spotlight"></div><div class="page"><div class="skel" style="width:280px;height:22px"></div><div class="skel" style="width:380px;height:12px;margin-top:10px"></div></div>';
    var url = '/api/v1/gaps/' + encodeURIComponent(id);
    var st = { v: null, envs: [], kits: {} }, mine = navSeq;
    var show = function () {
      if (mine !== navSeq) return;
      var v = st.v, g = v.gap, merged = !!g.mergedInto;
      setCrumbs([{ label: 'Debriefs', href: '#/debriefs' }, { label: 'Gaps', href: '#/debriefs/gaps' }, { label: g.title }]);
      var line = 'Score ' + g.score + ' from ' + plural(g.prospects, 'prospect') + ', ' + plural(g.mentions, 'mention') + ', last mentioned ' + (g.lastMentioned ? ago(g.lastMentioned) : 'never');
      app.innerHTML = '<div class="spotlight"></div><div class="page"><header class="demo-head rise"><div class="titles"><h1><span>' + esc(g.title) + '</span>' + gapStatusBadge(g.status) + gapKindChip(g.kind) + '</h1>' +
        '<p>' + esc(line) + '</p><div class="tpl-line"><span class="mono xs muted">' + esc(g.id) + '</span>' +
        (g.env ? '<a class="mono" href="#/env/' + esc(g.env) + '">' + esc(g.env) + '</a>' + (g.module ? chip('green', g.module) : '') : '') +
        (g.personas || []).map(function (p) { return chip('blue', p); }).join('') + '</div></div>' +
        '<div class="actions">' + (merged ? '' : '<button class="btn" id="act-merge"><span>Merge into...</span></button>') + '</div></header>' +
        (merged ? '<div class="alert info rise">' + I.info + '<div><b>Merged into <a href="#/gaps/' + esc(g.mergedInto) + '">' + esc(g.mergedInto) + '</a></b><span class="small">Its mentions count there now; a merged gap can not be edited.</span></div></div>' : '') +
        (v.mergedFrom.length ? '<p class="small muted" style="margin-top:12px">Merged in: ' + v.mergedFrom.map(function (m) { return '<a class="mono" href="#/gaps/' + esc(m) + '">' + esc(m) + '</a>'; }).join(', ') + '</p>' : '') +
        '<div class="stats stagger">' + stat(0, 'Score', '', 'highest severity per prospect', 'green', { v: g.score }) + stat(1, 'Prospects', '', 'distinct', '', { v: g.prospects }) +
        stat(2, 'Mentions', '', 'in debriefs', '', { v: g.mentions }) +
        stat(3, 'Top severity', g.topSeverity ? severityChip(g.topSeverity) : '<span class="muted">none</span>', (g.environments || []).join(', ') || 'not demoed yet') + '</div>' +
        '<div class="demo-grid"><section class="card pad rise" style="animation-delay:40ms"><h3>Mentions <span class="muted num small">' + esc(v.mentions.length) + '</span></h3>' + mentionsHtml(v.mentions, st.kits) + '</section>' +
        '<aside class="card pad rise" style="animation-delay:80ms" id="gap-edit">' + gapEditHtml(g, st.envs) + '</aside></div></div>';
      countUp(app);
      wire();
    };
    var reload = function () { return api(url).then(function (v) { st.v = v; show(); }); };
    var wire = function () {
      var g = st.v.gap, form = document.getElementById('ge-form');
      var kind = document.getElementById('ge-kind'), envs = document.getElementById('ge-envs');
      kind.addEventListener('change', function () { envs.hidden = kind.value !== 'environment'; });
      envs.addEventListener('change', function (ev) {
        if (ev.target.getAttribute('data-k') === 'env') envs.innerHTML = envModuleFields('ge', ev.target.value, '', st.envs, false);
      });
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var go = document.getElementById('ge-save'), err = document.getElementById('ge-error');
        if (!go) return;
        var isEnv = kind.value === 'environment';
        err.innerHTML = '';
        busy(go, 'Saving');
        api(url, { method: 'PATCH', body: { title: document.getElementById('ge-title').value, kind: kind.value, status: document.getElementById('ge-status').value,
          owner: document.getElementById('ge-owner').value, notes: document.getElementById('ge-notes').value,
          env: isEnv ? document.getElementById('ge-env').value : '', module: isEnv ? document.getElementById('ge-module').value : '' } })
          .then(function () { toast('Gap saved', 'ok', g.id); return reload(); })
          .catch(function (e) { formError(err, e.message); go.disabled = false; go.innerHTML = '<span>Save</span>'; });
      });
      var mb = document.getElementById('act-merge');
      if (mb) mb.addEventListener('click', function () { mergeDialog(g, url); });
    };
    Promise.all([api(url), api('/api/v1/overview').catch(function () { return { environments: [] }; }), loadKits()]).then(function (r) {
      st.v = r[0]; st.envs = r[1].environments || []; st.kits = r[2];
      show();
    }).catch(function (e) { if (mine === navSeq) app.innerHTML = '<div class="alert">' + I.alert + '<div><b>Could not load the gap</b>' + esc(e.message) + '</div></div>'; });
  }
  function mergeDialog(g, url) {
    api('/api/v1/gaps').then(function (rows) {
      var others = (rows || []).filter(function (r) { return r.id !== g.id && !r.mergedInto; })
        .sort(function (a, b) { return a.title.localeCompare(b.title); });
      if (!others.length) { toast('No other gap to merge into', 'error'); return; }
      modal({
        width: 520,
        title: '<h2>Merge ' + esc(g.title) + '</h2>',
        body: '<p class="lead">Every debrief that names this gap is rewritten to name the one you pick; where a debrief names both, the higher severity stays. This gap becomes wont-do and leaves the board.</p>' +
          '<div class="field"><label for="gm-into">Merge into</label><select id="gm-into">' + optionList(others.map(function (r) { return [r.id, r.title + ' (' + r.kind + ', score ' + r.score + ')']; }), '', 'Pick a gap') + '</select></div>',
        footer: '<button class="btn ghost" data-close><span>Cancel</span></button><button class="btn danger" id="gm-go" disabled><span>Merge</span></button>'
      }, function (root, close) {
        root.querySelector('#gm-into').addEventListener('change', function (ev) { root.querySelector('#gm-go').disabled = !ev.target.value; });
        root.querySelector('#gm-go').addEventListener('click', function () {
          var into = root.querySelector('#gm-into').value;
          busy(root.querySelector('#gm-go'), 'Merging');
          api(url + '/merge', { method: 'POST', body: { into: into } }).then(function (r) {
            close();
            toast('Gap merged', 'ok', plural(r.demos, 'debrief') + ' rewritten');
            location.hash = '#/gaps/' + into;
          }).catch(function (e) { close(); toast('Not merged', 'error', e.message); });
        });
      });
    }).catch(function (e) { toast('Could not load gaps', 'error', e.message); });
  }

  // ---------- debrief form ----------
  var DRAFT = 'gr-debrief-';
  function renderDebriefForm(id) {
    stopLive();
    envView = null;
    setCrumbs([{ label: 'Demos', href: '#/demos' }, { label: id, href: '#/demos/' + id }, { label: 'Debrief' }]);
    app.innerHTML = '<div class="spotlight"></div><div class="page"><div class="skel" style="width:280px;height:22px"></div><div class="skel" style="width:380px;height:12px;margin-top:10px"></div></div>';
    var url = '/api/v1/demos/' + encodeURIComponent(id) + '/debrief', mine = navSeq;
    Promise.all([api(url), api('/api/v1/overview').catch(function () { return { environments: [] }; }), loadKits()]).then(function (r) {
      if (mine !== navSeq) return;
      debriefForm(url, r[0], r[1].environments || [], r[2]);
    }).catch(function (e) { if (mine === navSeq) app.innerHTML = '<div class="alert">' + I.alert + '<div><b>Could not load the demo</b>' + esc(e.message) + '</div></div>'; });
  }
  function debriefForm(url, view, envs, kits) {
    var d = view.demo, db = view.debrief, seq = 0, mine = navSeq;
    // What is typed is kept in this tab until it is submitted or discarded,
    // so leaving the page or signing in again does not lose it.
    var draftKey = DRAFT + d.id, draft = null, base = db ? db.updatedAt : '';
    try { draft = JSON.parse(sessionStorage.getItem(draftKey)); } catch (e) { /* storage unavailable */ }
    if (d.status !== 'done') draft = null;
    var dropDraft = function () { draft = null; try { sessionStorage.removeItem(draftKey); } catch (e) { /* ignore */ } };
    var st = { rating: draft ? draft.rating : db ? db.rating : 0, rows: [] };
    var newRow = function (o) {
      o = o || {};
      return { key: ++seq, gapId: o.gapId || '', title: o.title || '', kind: o.kind || '', status: o.status || '', newTitle: o.newTitle || '', newKind: o.newKind || 'feature',
        env: o.env != null ? o.env : d.env, module: o.module || '', severity: o.severity || 'medium', detail: o.detail || '', quote: o.quote || '', sugg: [], searched: false, q: 0, timer: null, fresh: !!o.fresh };
    };
    if (draft) draft.rows.forEach(function (r) { st.rows.push(newRow(r)); });
    else if (db) {
      (db.gaps || []).forEach(function (g) {
        var gap = view.gaps[g.gapId] || {};
        st.rows.push(newRow({ gapId: g.gapId, title: gap.title || g.gapId, kind: gap.kind, status: gap.status, severity: g.severity, detail: g.detail, quote: g.quote }));
      });
    }
    setCrumbs([{ label: 'Demos', href: '#/demos' }, { label: d.title, href: '#/demos/' + d.id }, { label: 'Debrief' }]);
    var head = '<header class="demo-head rise"><div class="titles"><h1><span>' + esc((db ? 'Edit debrief: ' : 'Debrief: ') + d.title) + '</span>' + demoBadge(d.status) + '</h1>' +
      '<p>' + esc(slotText(d)) + '</p><div class="tpl-line"><a class="mono" href="#/env/' + esc(d.env) + '">' + esc(d.env) + '</a>' + setChip(d) + brandChip(d, kits) +
      prospectText(d, kits) + '</div></div>' +
      '<div class="actions"><a class="btn ghost" href="#/demos/' + esc(d.id) + '"><span>Back to the demo</span></a></div></header>';
    if (d.status !== 'done') {
      var never = { missed: 'The slot ended before the demo was prepared. If the call went ahead, log it as a past demo and debrief that one.', cancelled: 'This demo was cancelled.' }[d.status];
      app.innerHTML = '<div class="spotlight"></div><div class="page">' + head + '<div class="alert info rise">' + I.info + '<div><b>' + (never ? 'No debrief for this demo' : 'Not done yet') + '</b><span class="small">' +
        esc(never || 'This demo is ' + d.status + '; its debrief opens once it is done.') + '</span></div></div></div>';
      return;
    }
    var val = function (k) { return draft ? draft[k] || '' : db ? db[k] || '' : ''; };
    var ta = function (fid, key, label, ph) {
      return '<div class="field"><label for="' + fid + '">' + esc(label) + '</label><textarea id="' + fid + '" rows="4" maxlength="4000" placeholder="' + esc(ph) + '">' + esc(val(key)) + '</textarea></div>';
    };
    var rateButtons = function () {
      var h = '';
      for (var i = 1; i <= 5; i++) {
        h += '<button type="button" class="rate-btn' + (i <= st.rating ? ' on' : '') + (i === st.rating ? ' current' : '') + '" role="radio" aria-checked="' + (i === st.rating) + '" tabindex="' + (i === (st.rating || 1) ? 0 : -1) + '" data-rate="' + i + '" aria-label="' + i + ' of 5">' + i + '</button>';
      }
      return h;
    };
    app.innerHTML = '<div class="spotlight"></div><div class="page">' + head +
      (draft ? '<div class="alert info rise" id="db-draft">' + I.info + '<div style="flex:1"><b>Unsaved draft restored</b>' + (draft.base !== base ? '<span class="small">The debrief was saved again after this draft was started; submitting the draft replaces that version.</span>' : '') +
        '</div><button class="btn small" type="button" id="db-discard"><span>Discard</span></button></div>' : '') +
      '<form class="card pad debrief-form rise" id="db-form" autocomplete="off" novalidate style="animation-delay:40ms">' +
      '<div class="fields"><div class="field" style="margin-top:0"><span class="label" id="db-rating-label">Rating</span><div class="rate-pick" role="radiogroup" aria-labelledby="db-rating-label" id="db-rating">' + rateButtons() + '</div><div id="db-rating-error"></div></div>' +
      '<div class="field" style="margin-top:0"><label for="db-outcome">Outcome</label><select id="db-outcome">' + optionList(DEMO_OUTCOMES, draft ? draft.outcome : (db && db.outcome) || d.outcome || '', 'Not set') + '</select></div></div>' +
      '<div class="fields">' + ta('db-high', 'highlights', 'What landed', 'The parts that got a reaction') + ta('db-low', 'lowlights', 'What fell flat', 'Where attention dropped') + '</div>' +
      '<div class="fields">' + ta('db-envn', 'environmentNotes', 'What broke or was missing in the environment', 'Slow pages, missing data, errors on stage') + ta('db-next', 'nextSteps', 'Next steps', 'What was agreed') + '</div>' +
      '<div class="field"><label for="db-comp">Competitors <span class="muted">(comma separated)</span></label><input type="text" id="db-comp" maxlength="700" value="' + esc(draft ? draft.competitors : db ? (db.competitors || []).join(', ') : '') + '" placeholder="Quillmark, Brightloom"></div>' +
      '<div class="gaps-head"><h3>Gaps <span class="muted num small" id="db-gap-count"></span></h3><button class="btn small" type="button" id="db-add-gap"><span>Add a gap</span></button></div>' +
      '<p class="small muted" style="margin-top:4px">What they asked for that the product or the demo environment does not have. Type a title and link a similar gap when one shows up.</p>' +
      '<div class="gap-rows" id="db-gaps"></div><div id="db-error"></div>' +
      '<div class="actions form-actions"><a class="btn ghost" id="db-cancel" href="#/demos/' + esc(d.id) + '"><span>Cancel</span></a><button class="btn primary" type="submit" id="db-save"><span>' + (db ? 'Save debrief' : 'Submit debrief') + '</span></button></div></form></div>';

    var rowsEl = document.getElementById('db-gaps'), errEl = document.getElementById('db-error');
    var rowByKey = function (k) { return st.rows.filter(function (r) { return r.key === k; })[0]; };
    var suggHtml = function (r) {
      if (r.gapId || !r.newTitle.trim()) return '';
      if (!r.sugg.length) return r.searched ? '<span class="xs muted">No similar gap yet; this one will be created.</span>' : '';
      return '<span class="xs muted">Similar gaps; link one instead of adding a duplicate:</span>' + r.sugg.map(function (s) {
        return '<button type="button" class="sugg-item" data-link="' + esc(s.id) + '"><b>' + esc(s.title) + '</b>' + gapKindChip(s.kind) + gapStatusBadge(s.status) +
          '<span class="xs muted num">' + esc(Math.round(s.score * 100) + '% match') + '</span></button>';
      }).join('');
    };
    var rowHtml = function (r, i) {
      var p = 'gr-' + r.key;
      var sev = '<div class="field"><label for="' + p + '-sev">Severity</label><select id="' + p + '-sev" data-k="severity">' + optionList(GAP_SEVERITIES, r.severity) + '</select></div>';
      var top = r.gapId
        ? '<div class="gap-linked">' + I.check + '<span><b>' + esc(r.title) + '</b>' + (r.kind ? gapKindChip(r.kind) : '') + (r.status ? gapStatusBadge(r.status) : '') +
          '<a class="xs mono" href="#/gaps/' + esc(r.gapId) + '">' + esc(r.gapId) + '</a></span><button type="button" class="btn small ghost" data-unlink><span>Unlink</span></button></div>' +
          '<div class="fields">' + sev + '<div></div></div>'
        : '<div class="field" style="margin-top:0"><label for="' + p + '-title">Title</label><input type="text" id="' + p + '-title" data-k="newTitle" maxlength="120" value="' + esc(r.newTitle) + '" placeholder="What they asked for, in a few words"></div>' +
          '<div class="sugg" aria-live="polite">' + suggHtml(r) + '</div>' +
          '<div class="fields"><div class="field"><label for="' + p + '-kind">Kind</label><select id="' + p + '-kind" data-k="newKind">' + optionList(GAP_KINDS, r.newKind) + '</select></div>' + sev + '</div>' +
          (r.newKind === 'environment' ? envModuleFields(p, r.env, r.module, envs, false) : '');
      return '<div class="gap-row' + (r.fresh ? ' fresh' : '') + '" data-row="' + r.key + '"><div class="gap-row-head"><span class="xs muted">' + esc((r.gapId ? 'Linked gap ' : 'New gap ') + (i + 1)) + '</span>' +
        '<button type="button" class="btn small ghost" data-remove aria-label="' + esc('Remove gap ' + (i + 1)) + '"><span>Remove</span></button></div>' + top +
        '<div class="fields"><div class="field"><label for="' + p + '-detail">What exactly they asked</label><textarea id="' + p + '-detail" data-k="detail" rows="2" maxlength="1000">' + esc(r.detail) + '</textarea></div>' +
        '<div class="field"><label for="' + p + '-quote">In their words <span class="muted">(optional)</span></label><textarea id="' + p + '-quote" data-k="quote" rows="2" maxlength="1000">' + esc(r.quote) + '</textarea></div></div></div>';
    };
    var drawRows = function () {
      rowsEl.innerHTML = st.rows.length ? st.rows.map(rowHtml).join('') : '<p class="small muted">No gaps recorded.</p>';
      st.rows.forEach(function (r) { r.fresh = false; });
      document.getElementById('db-gap-count').textContent = st.rows.length || '';
    };
    var sync = function () {
      Array.prototype.forEach.call(rowsEl.querySelectorAll('[data-row]'), function (el) {
        var r = rowByKey(+el.getAttribute('data-row'));
        if (!r) return;
        Array.prototype.forEach.call(el.querySelectorAll('[data-k]'), function (inp) { r[inp.getAttribute('data-k')] = inp.value; });
      });
    };
    drawRows();

    var form = document.getElementById('db-form'), rateEl = document.getElementById('db-rating'), rateErr = document.getElementById('db-rating-error');
    var field = function (id) { return document.getElementById(id).value; };
    var dirty = !!draft;
    // touched keeps the draft and takes away an error that may be fixed now.
    var touched = function () {
      sync();
      dirty = true;
      errEl.innerHTML = rateErr.innerHTML = '';
      try {
        sessionStorage.setItem(draftKey, JSON.stringify({ base: draft ? draft.base : base, rating: st.rating, rows: st.rows, outcome: field('db-outcome'), highlights: field('db-high'), lowlights: field('db-low'),
          environmentNotes: field('db-envn'), nextSteps: field('db-next'), competitors: field('db-comp') }));
      } catch (e) { /* storage unavailable or full: the form still works */ }
    };
    form.addEventListener('input', touched);
    form.addEventListener('change', touched);
    var askDiscard = function (then) {
      modal({
        width: 420,
        title: '<h2>Discard this debrief?</h2>',
        body: '<p class="lead">' + (db ? 'Your changes are lost. The saved debrief stays as it is.' : 'What you typed is lost.') + '</p>',
        footer: '<button class="btn ghost" data-close><span>Keep editing</span></button><button class="btn danger" id="dd-go"><span>Discard</span></button>'
      }, function (root, close) {
        root.querySelector('#dd-go').addEventListener('click', function () { dropDraft(); close(); then(); });
      });
    };
    document.getElementById('db-cancel').addEventListener('click', function (ev) {
      if (!dirty) return;
      ev.preventDefault();
      askDiscard(function () { location.hash = '#/demos/' + d.id; });
    });
    var discard = document.getElementById('db-discard');
    if (discard) discard.addEventListener('click', function () { askDiscard(function () { debriefForm(url, view, envs, kits); app.focus({ preventScroll: true }); }); });

    var rate = function (n) {
      st.rating = n;
      rateEl.innerHTML = rateButtons();
      rateEl.querySelector('.current').focus();
      touched();
    };
    rateEl.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-rate]');
      if (b) rate(+b.getAttribute('data-rate'));
    });
    rateEl.addEventListener('keydown', function (ev) {
      var step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[ev.key];
      if (!step) return;
      ev.preventDefault();
      rate(Math.min(5, Math.max(1, st.rating + step)));
    });
    document.getElementById('db-add-gap').addEventListener('click', function () {
      sync();
      st.rows.push(newRow({ fresh: true }));
      drawRows();
      touched();
      var inputs = rowsEl.querySelectorAll('[data-k="newTitle"]');
      if (inputs.length) inputs[inputs.length - 1].focus();
    });
    rowsEl.addEventListener('input', function (ev) {
      var t = ev.target;
      if (t.getAttribute('data-k') !== 'newTitle') return;
      var r = rowByKey(+t.closest('[data-row]').getAttribute('data-row'));
      if (!r) return;
      r.newTitle = t.value;
      clearTimeout(r.timer);
      var q = t.value.trim();
      var box = function () { return rowsEl.querySelector('[data-row="' + r.key + '"] .sugg'); };
      if (!q) { r.sugg = []; r.searched = false; r.q++; if (box()) box().innerHTML = ''; return; }
      r.timer = setTimeout(function () {
        var n = ++r.q;
        api('/api/v1/gaps/suggest?q=' + encodeURIComponent(q)).then(function (list) {
          if (n !== r.q || st.rows.indexOf(r) < 0 || r.gapId) return;
          r.sugg = (list || []).filter(function (s) { return !st.rows.some(function (o) { return o.gapId === s.id; }); });
          r.searched = true;
          if (box()) box().innerHTML = suggHtml(r);
        }).catch(function () {});
      }, 250);
    });
    rowsEl.addEventListener('change', function (ev) {
      var k = ev.target.getAttribute('data-k');
      if (k !== 'newKind' && k !== 'env') return;
      sync();
      if (k === 'env') {
        var r = rowByKey(+ev.target.closest('[data-row]').getAttribute('data-row'));
        if (r) r.module = '';
      }
      keepPlace(rowsEl, drawRows);
    });
    rowsEl.addEventListener('click', function (ev) {
      var b = ev.target.closest('button');
      var el = b && b.closest('[data-row]');
      if (!el) return;
      var r = rowByKey(+el.getAttribute('data-row'));
      if (!r) return;
      sync();
      if (b.hasAttribute('data-remove')) {
        clearTimeout(r.timer);
        st.rows.splice(st.rows.indexOf(r), 1);
        drawRows();
        touched();
        document.getElementById('db-add-gap').focus({ preventScroll: true });
      } else if (b.hasAttribute('data-unlink')) {
        r.newTitle = r.title; r.newKind = r.kind || 'feature'; r.gapId = ''; r.title = ''; r.kind = ''; r.status = ''; r.sugg = []; r.searched = false;
        drawRows();
        touched();
        var t = rowsEl.querySelector('[data-row="' + r.key + '"] [data-k="newTitle"]');
        if (t) t.focus();
      } else if (b.hasAttribute('data-link')) {
        var s = r.sugg.filter(function (x) { return x.id === b.getAttribute('data-link'); })[0];
        if (!s) return;
        if (st.rows.some(function (o) { return o !== r && o.gapId === s.id; })) { formError(errEl, 'That gap is already in this debrief.'); return; }
        clearTimeout(r.timer);
        r.q++;
        r.gapId = s.id; r.title = s.title; r.kind = s.kind; r.status = s.status; r.sugg = [];
        drawRows();
        touched();
      }
    });
    // Enter in a one-line field must not submit the whole debrief.
    form.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' && ev.target.tagName === 'INPUT') ev.preventDefault();
    });
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      sync();
      errEl.innerHTML = rateErr.innerHTML = '';
      if (!st.rating) {
        // The form is long and the rating is at its top: the message goes there.
        formError(rateErr, 'Pick a rating from 1 to 5.');
        rateEl.querySelector('[data-rate]').focus({ preventScroll: true });
        rateEl.scrollIntoView({ block: 'center', behavior: reduceMotion ? 'auto' : 'smooth' });
        return;
      }
      var out = [], problem = '';
      st.rows.forEach(function (r, i) {
        if (problem) return;
        var g = { severity: r.severity, detail: r.detail, quote: r.quote };
        if (r.gapId) { g.gapId = r.gapId; out.push(g); return; }
        if (!r.newTitle.trim()) {
          if (r.detail.trim() || r.quote.trim()) problem = 'Gap ' + (i + 1) + ' needs a title, or a link to an existing gap.';
          return;
        }
        var isEnv = r.newKind === 'environment';
        g['new'] = { title: r.newTitle, kind: r.newKind, env: isEnv ? r.env : '', module: isEnv ? r.module : '' };
        out.push(g);
      });
      if (problem) { formError(errEl, problem); return; }
      var go = document.getElementById('db-save');
      busy(go, 'Saving');
      api(url, { method: 'PUT', body: {
        rating: st.rating, outcome: field('db-outcome'), highlights: field('db-high'), lowlights: field('db-low'),
        environmentNotes: field('db-envn'), nextSteps: field('db-next'),
        competitors: field('db-comp').split(',').map(function (s) { return s.trim(); }).filter(Boolean),
        gaps: out } })
        .then(function () { dropDraft(); toast(db ? 'Debrief updated' : 'Debrief submitted', 'ok', d.title); if (mine === navSeq) location.hash = '#/demos/' + d.id; })
        .catch(function (e) { formError(errEl, e.message); go.disabled = false; go.innerHTML = '<span>' + (db ? 'Save debrief' : 'Submit debrief') + '</span>'; });
    });
  }

  // ---------- environment ----------
  var TABS =[['deps', 'Dependencies'], ['seeds', 'Seed sets'], ['stale', 'Stale'], ['runs', 'Runs'], ['demos', 'Demos'], ['targets', 'Targets']];
  function tabCounts(d) {
    return { deps: d.deps, seeds: d.seeds.length, stale: d.stale ? d.stale.stale : 0, runs: d.runs.length, demos: (d.demos || []).length, targets: d.targets.length };
  }
  function stat(i, label, value, hint, cls, count) {
    var v = count ? '<div class="value ' + (cls || '') + '" data-count="' + count.v + '" data-decimals="' + (count.d || 0) + '" data-suffix="' + esc(count.s || '') + '">' + count.v.toFixed(count.d || 0) + esc(count.s || '') + '</div>'
      : '<div class="value ' + (cls || '') + '">' + value + '</div>';
    return '<div class="card stat" style="--i:' + i + '"><div class="label">' + esc(label) + '</div>' + v + (hint ? '<div class="hint">' + esc(hint) + '</div>' : '') + '</div>';
  }
  function statsHtml(d) {
    var stale = d.stale ? d.stale.stale : 0;
    return stat(0, 'Pinned seed set', '<span class="mono">' + esc(d.pinned || 'none') + '</span>', '', 'mono green') +
      stat(1, 'Applied', '<span class="mono">' + esc(d.applied ? d.applied.setId : 'none') + '</span>', d.applied ? ago(d.applied.at) + (d.applied.brand ? ' for ' + d.applied.brand.name : '') : 'never reset', 'mono') +
      stat(2, 'Dependencies', '', d.down ? d.down + ' down' : d.warn ? d.warn + ' warn' : d.lastProbe ? 'all up' : 'not probed yet', d.down ? 'red' : d.warn ? 'amber' : '', { v: d.deps }) +
      stat(3, 'Uptime 24h', '', d.lastProbe ? 'all dependencies' : 'no samples yet', '', { v: d.lastProbe ? d.uptime24h : 0, d: 2, s: '%' }) +
      stat(4, 'Stale items', '', 'limit ' + d.staleAfter, stale ? 'amber' : '', { v: stale });
  }
  function headHtml(d) {
    return ring(d.readiness) +
      '<div class="titles"><h1>' + esc(d.title) + '</h1><p>' + esc(d.summary) + (d.lastProbe ? ' <span class="muted">(probed ' + ago(d.lastProbe) + ')</span>' : '') + '</p>' +
      (d.description ? '<p class="desc">' + esc(d.description) + '</p>' : '') + templateLine(d.template) + '</div>' +
      '<div class="actions">' + (d.seeds.length ? '<button class="btn ghost" id="act-book"><span>Book a demo</span></button>' : '') + '<button class="btn' + (d.seeds.length ? '' : ' primary') + '" id="act-check"><span>Pre-call check</span></button>' +
      (d.seeds.length ? '<button class="btn primary shimmer" id="act-reset"' + (d.busy ? ' disabled' : '') + '><span>Reset to known good</span></button>' : '') + '</div>';
  }
  // unsavedDeps are the dependencies a reset restores from a snapshot nobody
  // has taken yet.
  function unsavedDeps(d) {
    return d.dependencies.filter(function (x) { return x.reset && x.reset.strategy === 'template' && !x.lastSnapshot; });
  }
  function noticesHtml(d, name) {
    var html = '';
    if (d.liveDemo) html += '<div class="alert info rise">' + I.info + '<div><b>Live demo until ' + esc(hm(d.liveDemo.end)) + ': ' + esc(d.liveDemo.title) + '</b><a href="#/demos/' + esc(d.liveDemo.id) + '" class="small">Resets and snapshots are refused until it ends; open the demo</a></div></div>';
    if (d.busy) html += '<div class="alert info rise">' + I.info + '<div><b>A run is in progress</b><a href="#/env/' + esc(name) + '/run/' + esc(d.busy) + '" class="mono small">' + esc(d.busy) + '</a></div></div>';
    var unsaved = d.seeds.length && !d.busy ? unsavedDeps(d) : [];
    if (unsaved.length) html += '<div class="alert info rise">' + I.info + '<div style="flex:1"><b>Take the first snapshot</b><span class="small dim">A reset restores ' + esc(unsaved.map(function (x) { return x.name; }).join(', ')) + ' from its snapshot, and there is none yet. Take it while the data looks right.</span></div>' + unsaved.map(function (x) { return '<button class="btn small" data-first-snap="' + esc(x.name) + '"><span>Snapshot ' + esc(x.name) + '</span></button>'; }).join('') + '</div>';
    if (d.problems && d.problems.length) html += '<div class="alert rise">' + I.alert + '<div><b>Configuration problems</b>' + d.problems.map(esc).join('<br>') + '</div></div>';
    return html;
  }
  function tabsHtml(name, d, tab) {
    var counts = tabCounts(d);
    return '<div class="tabs"><div class="list">' + TABS.map(function (t) {
      return '<a href="#/env/' + esc(name) + '/' + t[0] + '" data-tab="' + t[0] + '" class="' + (t[0] === tab ? 'active" aria-current="page' : '') + '">' + t[1] + '<span class="count">' + counts[t[0]] + '</span></a>';
    }).join('') + '<span class="tab-indicator"></span></div></div>';
  }
  function positionIndicator(animate) {
    var bar = app.querySelector('.tab-indicator');
    var active = app.querySelector('.tabs a.active');
    if (!bar || !active) return;
    if (!animate) bar.style.transition = 'none';
    bar.style.transform = 'translateX(' + active.offsetLeft + 'px)';
    bar.style.width = active.offsetWidth + 'px';
    if (!animate) requestAnimationFrame(function () { bar.style.transition = ''; });
    // Keep the active tab in view when the strip scrolls on narrow screens.
    var list = active.parentNode;
    if (list && list.scrollWidth > list.clientWidth) {
      var left = active.offsetLeft, right = left + active.offsetWidth;
      if (left < list.scrollLeft) list.scrollLeft = Math.max(0, left - 12);
      else if (right > list.scrollLeft + list.clientWidth) list.scrollLeft = right - list.clientWidth + 12;
    }
  }

  function renderEnv(name, tab) {
    if (!TABS.some(function (t) { return t[0] === tab; })) tab = 'deps';
    if (envView && envView.name === name && envView.data && app.querySelector('#panel')) {
      envView.tab = tab;
      Array.prototype.forEach.call(app.querySelectorAll('.tabs a'), function (a) { setCurrent(a, a.getAttribute('data-tab') === tab); });
      positionIndicator(true);
      renderPanel(true);
      return;
    }
    stopLive();
    envView = { name: name, tab: tab, data: null, drift: false };
    setCrumbs([{ label: 'Environments', href: '#/' }, { label: name }]);
    app.innerHTML = '<div class="spotlight"></div><div class="page"><header class="env-head rise"><div class="ringwrap"><div class="skel" style="width:72px;height:24px;border-radius:999px"></div></div><div class="titles"><div class="skel" style="width:280px;height:22px"></div><div class="skel" style="width:360px;height:12px;margin-top:10px"></div></div></header>' +
      '<div class="stats stagger">' + [0, 1, 2, 3, 4].map(function (i) { return '<div class="card stat" style="--i:' + i + '"><div class="skel" style="width:80px;height:10px"></div><div class="skel" style="width:60px;height:18px;margin-top:8px"></div></div>'; }).join('') + '</div></div>';
    var view = envView;
    var draw = function (first, drift, tick) {
      var v = envView;
      return api('/api/v1/environments/' + encodeURIComponent(name) + (drift ? '?drift=true' : '')).then(function (d) {
        if (envView !== v || (tick && !idle())) return;
        v.data = d;
        v.drift = !!drift;
        setCrumbs([{ label: 'Environments', href: '#/' }, { label: d.title }]);
        if (first) {
          app.innerHTML = '<div class="spotlight"></div><div class="page">' +
            '<header class="env-head rise" id="env-head">' + headHtml(d) + '</header><div id="notices">' + noticesHtml(d, name) + '</div>' +
            '<div class="stats stagger" id="stats">' + statsHtml(d) + '</div>' + tabsHtml(name, d, v.tab) +
            '<div class="panel" id="panel"></div></div>';
          countUp(app);
          positionIndicator(false);
          renderPanel(true);
        } else {
          keepPlace(app, function () {
            var head = document.getElementById('env-head');
            if (head) { head.innerHTML = headHtml(d); head.classList.add('static'); }
            var notices = document.getElementById('notices');
            if (notices) notices.innerHTML = noticesHtml(d, name);
            var stats = document.getElementById('stats');
            if (stats) { stats.classList.add('static'); stats.innerHTML = statsHtml(d); }
            var counts = tabCounts(d);
            Array.prototype.forEach.call(app.querySelectorAll('.tabs a'), function (a) { a.querySelector('.count').textContent = counts[a.getAttribute('data-tab')]; });
            renderPanel(false);
          });
        }
        wireHead(name);
      });
    };
    envView.draw = draw;
    draw(true, false).catch(function (e) { if (envView === view) app.innerHTML = '<div class="alert">' + I.alert + '<div><b>Could not load environment</b>' + esc(e.message) + '</div></div>'; });
    timer = setInterval(function () { if (idle()) draw(false, false, true).catch(function () {}); }, 30000);
  }

  function renderPanel(animate) {
    var v = envView, d = v && v.data, panel = document.getElementById('panel');
    if (!panel || !d) return;
    var html = '';
    switch (v.tab) {
      case 'seeds': html = seedsTab(d); break;
      case 'stale': html = staleTab(d, v.drift); break;
      case 'runs': html = runsTab(d); break;
      case 'demos': html = demosTab(d); break;
      case 'targets': html = '<div id="targets-tab"></div>'; break;
      default: html = depsTab(d);
    }
    panel.className = 'panel ' + (animate ? 'rise' : 'static');
    panel.innerHTML = html;
    wirePanel(v.name);
    if (v.tab === 'targets') { drawTargets(v.name); if (!v.targetStatus && !v.targetError) loadTargets(v.name); }
  }

  // healWord is a heal action as a button label.
  function healWord(h) {
    return { start: 'Start', restart: 'Restart', reboot: 'Reboot', scale: 'Scale', 'rollout-restart': 'Restart', command: 'Run heal command' }[h.action] || h.action;
  }
  function healDialog(name, dep) {
    var h = dep.heal, word = healWord(h), title = dep.title || dep.name;
    var text = h.action === 'start' ? 'It is started if it is stopped.' : h.action === 'scale' ? 'It is scaled to ' + plural(h.replicas || 1, 'replica') + '.'
      : h.action === 'command' ? 'This runs the heal command from the environment file.' : 'Connections to it drop while it restarts.';
    modal({
      width: 440,
      title: '<h2>' + esc(h.action === 'command' ? 'Run the heal command of ' + title : word + ' ' + title) + '?</h2>',
      body: '<p class="lead">' + esc(text) + '</p><div id="heal-error"></div>',
      footer: '<button class="btn ghost" data-close><span>Cancel</span></button><button class="btn primary" id="heal-go"><span>' + esc(word) + '</span></button>'
    }, function (root, close) {
      var go = root.querySelector('#heal-go'), err = root.querySelector('#heal-error');
      go.addEventListener('click', function () {
        err.innerHTML = '';
        busy(go, { Start: 'Starting', Restart: 'Restarting', Reboot: 'Rebooting', Scale: 'Scaling' }[word] || 'Running');
        api('/api/v1/environments/' + encodeURIComponent(name) + '/dependencies/' + encodeURIComponent(dep.name) + '/heal', { method: 'POST' })
          .then(function (r) { if (!document.contains(go)) { toast('Heal started', 'info', title); return; } close(); location.hash = '#/env/' + name + '/run/' + r.runId; })
          .catch(function (e) { formError(err, e.message, 'Heal failed'); go.disabled = false; go.innerHTML = '<span>' + esc(word) + '</span>'; });
      });
    });
  }

  function depsTab(d) {
    if (!d.dependencies.length) return '<div class="card empty"><h2>No dependencies</h2></div>';
    var rows = d.dependencies.map(function (dep, i) {
      var l = dep.latest;
      var st = !l ? badge('grey', 'not probed') : !l.ok ? badge('red', 'down', { dot: true }) : l.warn ? badge('amber', 'warn', { dot: true }) : badge('green', 'up', { dot: true });
      var target = dep.address || dep.url || dep.container || dep.resource || dep.instanceId || dep.dsn || (dep.via ? 'via ' + dep.via.target : '') || (dep.command ? dep.command.join(' ') : '');
      var u = dep.uptime24h, u7 = dep.uptime7d;
      var inc = u.incidents.filter(function (x) { return x.open; }).length;
      var detail = l && l.detail ? Object.keys(l.detail).filter(function (k) { return ['version', 'status', 'image', 'ready', 'desired', 'state', 'daysLeft', 'health', 'privateIp', 'phase'].indexOf(k) >= 0; })
        .map(function (k) { var val = l.detail[k]; return k + '=' + (Array.isArray(val) ? val.join(',') : val); }).join('  ') : '';
      return '<tr style="--i:' + i + '">' +
        '<td><div class="dep-name">' + esc(dep.title || dep.name) + (dep.critical ? chip('red', 'critical') : '') + (dep.autoHeal ? chip('blue', 'auto-heal') : '') + '</div>' +
        '<div class="dep-kind"><span>' + esc(dep.kind) + '</span><span class="mono" title="' + esc(target) + '">' + esc(target) + '</span></div></td>' +
        '<td><div class="status-line">' + st + (l ? '<span>' + esc(l.message) + '</span>' : '') + '</div>' + (detail ? '<div class="detail">' + esc(detail) + '</div>' : '') + '</td>' +
        '<td class="num nowrap">' + (l ? dur(l.latency) : '') + '</td>' +
        '<td>' + spark(u.points, 24) + '<div class="small muted num" style="margin-top:4px">' + (u.total ? pct(u.percent) + ' of ' + u.total + (inc ? ', <span style="color:var(--gr-red)">incident open</span>' : '') : 'no samples') + '</div></td>' +
        '<td class="num nowrap">' + (u7.total ? pct(u7.percent) : '') + '</td>' +
        '<td><div class="cell-actions"><div class="row">' +
        (dep.kind === 'http' && /^https?:/.test(dep.url || '') ? '<a class="btn small" href="' + esc(dep.url) + '" target="_blank" rel="noopener noreferrer"><span>Open</span></a>' : canOpen(dep, d) ? '<button class="btn small" data-open-dep="' + esc(dep.name) + '"><span>Open in</span></button>' : '') +
        (dep.hasHeal ? '<button class="btn small" data-heal="' + esc(dep.name) + '" title="Heal action"><span>' + esc(healWord(dep.heal)) + '</span></button>' : '') +
        (dep.canSnapshot ? '<button class="btn small ghost" data-snap="' + esc(dep.name) + '" title="' + (dep.lastSnapshot ? 'last snapshot ' + esc(ago(dep.lastSnapshot.at)) : 'no snapshot yet') + '"><span>Snapshot</span></button>' : '') +
        '</div>' + (dep.hasReset ? '<span class="xs muted mono">reset: ' + esc(dep.reset.strategy) + '</span>' : '') + '</div></td></tr>';
    }).join('');
    var heals = d.heals.length ? '<section class="card table-wrap section" style="--i:1"><div class="table-title"><h3>Recent heals</h3></div><div class="scroll"><table class="heals" style="min-width:720px"><thead><tr><th>When</th><th>Dependency</th><th>Action</th><th>Trigger</th><th>Result</th></tr></thead><tbody>' +
      d.heals.map(function (h, i) {
        return '<tr style="--i:' + i + '"><td class="mono small muted nowrap">' + esc(when(h.at)) + '</td><td>' + esc(h.dep) + '</td><td class="mono small">' + esc(h.action) + '</td><td>' + chip(h.auto ? 'blue' : 'grey', h.auto ? 'automatic' : 'manual') + '</td><td>' + (h.ok ? badge('green', 'ok') : badge('red', 'failed') + ' <span class="small muted">' + esc(h.error || '') + '</span>') + '</td></tr>';
      }).join('') + '</tbody></table></div></section>' : '';
    return '<div class="stagger"><section class="card table-wrap" style="--i:0"><div class="table-title"><h3>Dependencies</h3><button class="btn small" id="act-add-conn"><span>Add a connection</span></button></div><div class="scroll"><table class="deps" style="min-width:1080px"><thead><tr><th style="width:27%">Dependency</th><th style="width:27%">Status</th><th>Latency</th><th style="width:17%">Uptime 24h</th><th>7d</th><th class="num">Actions</th></tr></thead><tbody>' + rows + '</tbody></table></div></section>' + heals + '</div>';
  }

  function seedsTab(d) {
    if (!d.seeds.length) return '<div class="card empty"><span class="icon-tile">' + I.folder + '</span><h2>No seed sets</h2><p>Add <span class="mono dim">seeds/&lt;persona&gt;/v1/seed.json</span> under the environment directory.</p></div>';
    var personas = {};
    d.seeds.forEach(function (s) {
      s.problems = s.problems || []; s.tags = s.tags || []; s.verify = s.verify || []; s.files = s.files || []; s.steps = s.steps || [];
      (personas[s.persona] = personas[s.persona] || []).push(s);
    });
    return '<div class="stagger">' + Object.keys(personas).map(function (p, gi) {
      var sets = personas[p], prev = {};
      sets.forEach(function (s, k) { if (k > 0) prev[s.id] = sets[k - 1]; });
      return '<section class="persona" style="--i:' + gi + '"><div class="persona-head"><h2>Persona: <span class="mono">' + esc(p) + '</span></h2><span class="small muted num">' + sets.length + ' version' + (sets.length === 1 ? '' : 's') + '</span>' +
        '<button class="btn small ghost" data-bump="' + esc(p) + '"><span>New version</span></button></div>' +
        sets.slice().reverse().map(function (s, i) {
          var before = prev[s.id];
          var stepDetail = function (st) { return st.file || st.url || (st.command ? st.command.join(' ') : '') || (st.sql ? 'inline sql' : '') || (st.script ? 'inline script' : ''); };
          return '<article class="card seed" style="--i:' + i + '"><div class="head"><div style="min-width:0"><div class="id">' + esc(s.id) +
            (s.pinned ? badge('green', 'pinned') : '') + (s.applied ? badge('blue', s.changed ? 'applied, files changed since' : 'applied') : '') + (s.latest ? badge('grey', 'latest') : '') + '</div>' +
            '<div class="title">' + esc(s.title) + '</div></div>' +
            '<div class="acts">' + (before ? '<button class="btn small ghost" data-compare-from="' + esc(before.id) + '" data-compare-to="' + esc(s.id) + '"><span>Compare with v' + esc(before.version) + '</span></button>' : '') +
            '<button class="btn small' + (s.pinned ? ' primary' : '') + '" data-reset-persona="' + esc(s.persona) + '" data-reset-version="' + esc(s.version) + '"><span>Reset to v' + esc(s.version) + '</span></button></div></div>' +
            (s.description ? '<p class="desc">' + esc(s.description) + '</p>' : '') +
            (s.problems.length ? '<div class="alert">' + I.alert + '<div><b>Problems</b>' + s.problems.map(esc).join('<br>') + '</div></div>' : '') +
            '<div class="cols"><div><h4>Steps</h4><ol>' + s.steps.map(function (st, k) {
              return '<li><span class="n">' + (k + 1) + '</span><span style="min-width:0"><b>' + esc(st.name) + '</b> <span class="muted">' + esc(st.kind) + (st.dependency ? ' on ' + esc(st.dependency) : '') + (st.target ? ' via ' + esc(st.target) : '') + '</span><span class="file">' + esc(stepDetail(st)) + '</span></span></li>';
            }).join('') + '</ol></div>' +
            '<div><h4>Verify</h4>' + (s.verify.length ? '<ul>' + s.verify.map(function (c) { return '<li><span style="min-width:0"><b>' + esc(c.name) + '</b> <span class="muted">' + esc(c.kind) + '</span>' + (c.query ? '<span class="file">' + esc(c.query) + '</span>' : c.url ? '<span class="file">' + esc(c.url) + '</span>' : '') + '</span></li>'; }).join('') + '</ul>' : '<p class="small muted" style="margin-top:8px">none</p>') + '</div>' +
            '<div><h4>Files</h4><ul class="files">' + s.files.map(function (f) { return '<li><span class="mono dim" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(f.path) + '</span><span class="xs muted num">' + f.size + ' B</span></li>'; }).join('') + '</ul>' +
            '<div class="hash">hash <span class="mono dim">' + esc(s.hash.slice(0, 16)) + '</span></div></div></div></article>';
        }).join('') + '</section>';
    }).join('') + '</div>';
  }

  function staleTab(d, drift) {
    var s = d.stale;
    var count = s ? s.stale : 0;
    var html = '<div class="stale-grid stagger"><section style="--i:0"><div class="stale-head"><div style="display:flex;align-items:center;gap:10px">' +
      badge(count === 0 ? 'green' : 'red', count === 0 ? 'fresh' : count + ' stale', { dot: true, size: 'md' }) +
      '<span class="small muted">' + (drift ? 'drift queries included' : (s ? s.items : []).some(function (it) { return it.code === 'drift' || it.code === 'drift-error'; }) ? 'drift is from the last check' : 'compared against the applied fingerprints; drift queries not run yet') + '</span></div>' +
      '<button class="btn small" id="act-stale"><span>Check with drift queries</span></button></div>';
    if (!s || !s.items.length) {
      html += '<div class="card empty"><span class="icon-tile">' + I.check + '</span><h2>Nothing stale.</h2><p>' + (s && s.applied ? 'Every fingerprint matches what was recorded when <span class="mono dim">' + esc(s.applied.setId) + '</span> was applied.' : 'The applied seed set matches the pin and the files on disk.') + '</p></div>';
    } else {
      var sev = { stale: 'red', warn: 'amber', info: 'blue' };
      html += '<div class="stagger">' + s.items.map(function (it, i) {
        return '<div class="card stale-item" style="--i:' + i + '">' + badge(sev[it.severity] || 'grey', it.severity) + '<div style="min-width:0"><div>' + (it.dep ? '<b>' + esc(it.dep) + '</b> · ' : '') + esc(it.message) + '</div>' + (it.fix ? '<div class="fix">' + esc(it.fix) + '</div>' : '') + '</div></div>';
      }).join('') + '</div>';
    }
    html += '</section>';
    if (s && s.applied) {
      var a = s.applied;
      html += '<aside class="card pad" style="--i:1;height:max-content"><h3>Applied record</h3><dl class="kv">' +
        '<div><dt>Seed set</dt><dd class="mono" style="color:var(--gr-text)">' + esc(a.setId) + '</dd></div>' +
        '<div><dt>Hash</dt><dd class="mono small">' + esc(a.setHash.slice(0, 24)) + '</dd></div>' +
        '<div><dt>At</dt><dd class="small">' + esc(when(a.at)) + ' <span class="muted">(' + ago(a.at) + ')</span></dd></div>' +
        '<div><dt>Run</dt><dd><a class="mono small" href="#/env/' + esc(d.name) + '/run/' + esc(a.runId) + '">' + esc(a.runId) + '</a></dd></div>' +
        '<div><dt>By</dt><dd class="mono small">' + esc(a.actor || '') + '</dd></div></dl>' +
        '<h4 style="margin-top:16px">Fingerprints</h4><ul class="plain">' + Object.keys(a.fingerprints || {}).map(function (k) { var f = a.fingerprints[k]; return '<li><b style="font-weight:600">' + esc(k) + '</b><span class="mono xs muted" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(f.kind + ' ' + f.value) + '</span></li>'; }).join('') + '</ul>' +
        '<h4 style="margin-top:16px">Baselines</h4><ul class="plain">' + Object.keys(a.baselines || {}).map(function (k) { return Object.keys(a.baselines[k]).map(function (n) { return '<li class="mono small dim">' + esc(k + '.' + n) + ' = <span style="color:var(--gr-text)">' + esc(a.baselines[k][n]) + '</span></li>'; }).join(''); }).join('') + '</ul></aside>';
    }
    return html + '</div>';
  }

  function runsTab(d) {
    if (!d.runs.length) return '<div class="card empty"><h2>No runs yet</h2><p>Runs appear here after a check, reset, heal or snapshot.</p></div>';
    return '<div class="stagger"><section class="card table-wrap" style="--i:0"><div class="scroll"><table style="min-width:920px"><thead><tr><th style="width:20%">Started</th><th>Kind</th><th>Status</th><th style="width:30%">Summary</th><th class="num">Duration</th><th>By</th></tr></thead><tbody>' +
      d.runs.map(function (r, i) {
        return '<tr style="--i:' + i + '"><td class="nowrap"><a class="mono small" href="#/env/' + esc(d.name) + '/run/' + esc(r.id) + '">' + esc(when(r.startedAt)) + '</a><div class="small muted">' + ago(r.startedAt) + '</div></td>' +
          '<td>' + esc(r.kind) + (r.persona ? ' ' + chip('green', r.persona + '@v' + r.version) : '') + (r.brand ? ' ' + chip('blue', r.brand) : '') + '</td><td>' + statusBadge(r.status) + (r.failed ? ' <span class="small muted">' + r.failed + ' failed</span>' : '') + '</td>' +
          '<td>' + esc(r.summary || r.error || '') + '</td><td class="num nowrap">' + dur(r.duration) + '</td><td class="mono small muted nowrap">' + esc(r.actor || '') + '</td></tr>';
      }).join('') + '</tbody></table></div></section></div>';
  }

  function targetsTab(d, status, error) {
    var files = '<section class="card pad env-files" style="--i:1"><div style="min-width:0"><h3>Files</h3><span class="mono small muted">' + esc(d.dir) + '</span></div><div class="actions" id="env-files"></div></section>';
    if (!d.targets.length) return '<div class="card empty"><h2>No targets</h2><p>This environment declares none. Probes that need none (tcp, http, direct SQL) still work.</p></div>' + files;
    return '<div class="stagger"><section class="card table-wrap" style="--i:0"><div class="table-title"><h3>Targets</h3><button class="btn small" id="act-targets"' + (status || error ? '' : ' disabled') + '><span>Check again</span></button></div>' +
      (error ? '<div class="alert" role="alert" style="margin:12px 16px">' + I.alert + '<div><b>Target check failed</b><span class="small">' + esc(error) + '</span></div></div>' : '') +
      '<div class="scroll"><table style="min-width:860px"><thead><tr><th>Target</th><th>Kind</th><th style="width:34%">Endpoint</th><th style="width:34%">Connectivity</th></tr></thead><tbody>' +
      d.targets.map(function (t, i) {
        var s = status && status.filter(function (x) { return x.name === t.name; })[0];
        var conn = error || (status && !s) ? badge('grey', 'not checked') : !status ? '<span class="muted" style="display:inline-flex;align-items:center;gap:6px">' + I.ring + ' checking</span>'
          : s.ok ? badge('green', 'reachable', { dot: true }) + ' <span class="mono xs muted">' + esc(s.message) + ' (' + dur(s.latency) + ')</span>'
          : badge('red', 'unreachable', { dot: true }) + ' <span class="mono xs muted">' + esc(s.message) + '</span>';
        return '<tr style="--i:' + i + '"><td style="color:var(--gr-text);font-weight:500">' + esc(t.name) + '</td><td>' + esc(t.kind) + '</td><td class="mono small">' + esc(t.host || '') + '</td><td>' + conn + '</td></tr>';
      }).join('') + '</tbody></table></div></section>' + files + '</div>';
  }
  // loadFolder offers the environment's files when they are on this machine.
  function loadFolder(name) {
    var el = document.getElementById('env-files'), url = '/api/v1/environments/' + encodeURIComponent(name) + '/open';
    if (!el) return;
    api(url).then(function (w) { el.innerHTML = w.options.map(function (o) { return '<button class="btn small" data-open="' + esc(o.id) + '"><span>' + esc(o.label) + '</span></button>'; }).join(''); wireOptions(el, url); }).catch(function () {});
  }
  function drawTargets(name) {
    var v = envView, el = document.getElementById('targets-tab');
    if (!el) return;
    keepPlace(el, function () { el.innerHTML = targetsTab(v.data, v.targetStatus, v.targetError); });
    var again = document.getElementById('act-targets');
    if (again) again.addEventListener('click', function () {
      v.targetStatus = null; v.targetError = '';
      drawTargets(name);
      loadTargets(name).then(function () {
        var b = document.getElementById('act-targets');
        if (b && document.activeElement === document.body) b.focus({ preventScroll: true });
      });
    });
    loadFolder(name);
  }
  function loadTargets(name) {
    var v = envView;
    if (v.targetCheck) return v.targetCheck;
    v.targetCheck = api('/api/v1/environments/' + encodeURIComponent(name) + '/targets').then(function (st) { v.targetStatus = st || []; }, function (e) { v.targetError = e.message; })
      .then(function () { v.targetCheck = null; if (envView === v) drawTargets(name); });
    return v.targetCheck;
  }

  function wireHead(name) {
    var check = document.getElementById('act-check');
    if (check) check.addEventListener('click', function () {
      busy(check, 'Checking');
      api('/api/v1/environments/' + encodeURIComponent(name) + '/check?record=true&drift=true', { method: 'POST' }).then(function (rep) {
        // On another page, or over another dialog, the result is only a note.
        if (!envView || envView.name !== name || closeModal) { toast('Pre-call check of ' + name + ' finished', 'info', rep.summary); return; }
        // Disabled, the button lost the focus; the dialog hands it back on close.
        check.disabled = false;
        if (document.activeElement === document.body) check.focus({ preventScroll: true });
        showCheck(name, rep);
        if (envView && envView.draw) envView.draw(false, false).catch(function () {});
      }).catch(function (e) { toast('Check failed', 'error', e.message); })
        .then(function () { check.disabled = false; check.innerHTML = '<span>Pre-call check</span>'; });
    });
    var reset = document.getElementById('act-reset');
    if (reset) reset.addEventListener('click', function () { resetDialog(envView.data, name); });
    var bookBtn = document.getElementById('act-book');
    if (bookBtn) bookBtn.addEventListener('click', function () { demoDialog('book', name); });
    Array.prototype.forEach.call(app.querySelectorAll('[data-first-snap]'), function (b) { b.addEventListener('click', function () { snapshotDialog(name, b.getAttribute('data-first-snap')); }); });
  }
  function wirePanel(name) {
    var panel = document.getElementById('panel');
    if (!panel) return;
    var addConn = document.getElementById('act-add-conn');
    if (addConn) addConn.addEventListener('click', function () { connectDialog(envView.data); });
    Array.prototype.forEach.call(panel.querySelectorAll('[data-open-dep]'), function (b) {
      b.addEventListener('click', function () { openDialog(name, b.getAttribute('data-open-dep')); });
    });
    Array.prototype.forEach.call(panel.querySelectorAll('[data-reset-persona]'), function (b) {
      b.addEventListener('click', function () { resetDialog(envView.data, name, b.getAttribute('data-reset-persona'), parseInt(b.getAttribute('data-reset-version'), 10)); });
    });
    Array.prototype.forEach.call(panel.querySelectorAll('[data-compare-from]'), function (b) {
      b.addEventListener('click', function () { compareDialog(name, b.getAttribute('data-compare-from'), b.getAttribute('data-compare-to')); });
    });
    Array.prototype.forEach.call(panel.querySelectorAll('[data-bump]'), function (b) {
      b.addEventListener('click', function () { bumpDialog(name, b.getAttribute('data-bump')); });
    });
    Array.prototype.forEach.call(panel.querySelectorAll('[data-heal]'), function (b) {
      b.addEventListener('click', function () {
        healDialog(name, envView.data.dependencies.filter(function (x) { return x.name === b.getAttribute('data-heal'); })[0]);
      });
    });
    Array.prototype.forEach.call(panel.querySelectorAll('[data-snap]'), function (b) {
      b.addEventListener('click', function () { snapshotDialog(name, b.getAttribute('data-snap')); });
    });
    var bookTab = document.getElementById('act-book-tab');
    if (bookTab) bookTab.addEventListener('click', function () { demoDialog('book', name); });
    var stale = document.getElementById('act-stale');
    if (stale) stale.addEventListener('click', function () {
      busy(stale, 'Running drift queries');
      var back = function () { var b = document.getElementById('act-stale'); if (b && !document.querySelector('.modal')) b.focus({ preventScroll: true }); };
      envView.draw(false, true).then(function () { renderPanel(true); back(); }).catch(function (e) { toast('Stale check failed', 'error', e.message); renderPanel(false); back(); });
    });
  }
  function snapshotDialog(name, dep) {
        var view = envView.data.dependencies.filter(function (x) { return x.name === dep; })[0] || {};
        modal({
          width: 460,
          title: '<h2>Take a new snapshot</h2>',
          body: '<p class="lead">The current state of <b style="color:var(--gr-text)">' + esc(dep) + '</b> becomes the known-good baseline the reset strategy restores. Postgres is cloned into a template database (open sessions are terminated); a Docker container is stopped briefly, committed, and its mounts archived.</p>' +
            '<div class="note">' + (view.kind === 'docker' ? 'target: commit + volume archive' : 'target: ' + esc((view.reset && view.reset.template) || (view.snapshot && view.snapshot.template) || 'template database')) +
            '<div class="muted" style="margin-top:4px">previous: ' + (view.lastSnapshot ? esc(when(view.lastSnapshot.at)) + ' · ' + esc(view.lastSnapshot.ref) : 'none') + '</div></div>' +
            liveWarning(envView.data, 'snap-override') + '<div id="snap-error"></div>',
          footer: '<button class="btn ghost" data-close><span>Cancel</span></button><button class="btn primary" id="snap-go"><span>Snapshot now</span></button>'
        }, function (root, close) {
          root.querySelector('#snap-go').addEventListener('click', function () {
            var go = root.querySelector('#snap-go'), err = root.querySelector('#snap-error');
            err.innerHTML = '';
            busy(go, 'Starting');
            var ov = root.querySelector('#snap-override');
            api('/api/v1/environments/' + encodeURIComponent(name) + '/snapshot', { method: 'POST', body: { dependency: dep, override: !!(ov && ov.checked) } })
              .then(function (r) { close(); location.hash = '#/env/' + name + '/run/' + r.runId; })
              .catch(function (e) { formError(err, e.message, 'Snapshot not started'); go.disabled = false; go.innerHTML = '<span>Snapshot now</span>'; });
          });
        });
  }

  // ---------- seed set versions ----------
  function seedOptions(d, selected) {
    return d.seeds.map(function (s) {
      return '<option value="' + esc(s.id) + '"' + (s.id === selected ? ' selected' : '') + '>' + esc(s.id) + (s.title && s.title !== s.id ? ' · ' + esc(s.title) : '') + '</option>';
    }).join('');
  }
  function diffHtml(r) {
    if (r.identical) {
      return '<div class="card empty cmp-same"><span class="icon-tile">' + I.check + '</span><h2>Identical</h2><p>Every file of <span class="mono dim">' + esc(r.from) + '</span> matches <span class="mono dim">' + esc(r.to) + '</span>.</p></div>';
    }
    var st = r.stat, m = r.manifest, files = r.files || [];
    var kind = { added: 'green', removed: 'red', changed: 'amber', unchanged: 'grey' };
    var size = function (f) {
      if (f.status === 'added') return f.newSize + ' B';
      if (f.status === 'removed') return f.oldSize + ' B';
      if (f.status === 'changed') return f.oldSize + ' &rarr; ' + f.newSize + ' B';
      return f.newSize + ' B';
    };
    var html = '<h4 class="cmp-h">Files</h4><p class="small muted">' + esc(st.added + ' added, ' + st.removed + ' removed, ' + st.changed + ' changed, ' + st.unchanged + ' unchanged') + '</p>' +
      '<ul class="cmp-files">' + files.map(function (f) {
        return '<li>' + badge(kind[f.status] || 'grey', f.status) + '<span class="mono path" title="' + esc(f.path) + '">' + esc(f.path) + '</span>' +
          (f.binary ? chip('grey', 'binary') : '') + '<span class="xs muted num">' + size(f) + '</span></li>';
      }).join('') + '</ul>';
    var rows = [];
    if (m.title) rows.push('<li>' + badge('amber', 'changed') + '<span>title <span class="muted">' + esc(m.title.from || '(none)') + '</span> &rarr; <b>' + esc(m.title.to || '(none)') + '</b></span></li>');
    if (m.description) rows.push('<li>' + badge('amber', 'changed') + '<span>description</span></li>');
    (m.fields || []).forEach(function (f) { rows.push('<li>' + badge('amber', 'changed') + '<span>' + esc(f) + '</span></li>'); });
    [['step', m.steps], ['verify', m.verify]].forEach(function (pair) {
      var label = pair[0], it = pair[1] || {};
      (it.added || []).forEach(function (n) { rows.push('<li>' + badge('green', 'added') + '<span>' + label + ' <b>' + esc(n) + '</b></span></li>'); });
      (it.removed || []).forEach(function (n) { rows.push('<li>' + badge('red', 'removed') + '<span>' + label + ' <b>' + esc(n) + '</b></span></li>'); });
      (it.changed || []).forEach(function (c) { rows.push('<li>' + badge('amber', 'changed') + '<span>' + label + ' <b>' + esc(c.name) + '</b> <span class="mono xs muted">' + esc((c.fields || []).join(', ')) + '</span></span></li>'); });
      if (it.reordered) rows.push('<li>' + badge('blue', 'moved') + '<span>' + label + ' order changed</span></li>');
    });
    html += '<h4 class="cmp-h">Manifest</h4>' + (rows.length ? '<ul class="cmp-man">' + rows.join('') + '</ul>' : '<p class="small muted">Steps, verify checks, title and description are the same.</p>');
    files.filter(function (f) { return f.status === 'changed'; }).forEach(function (f) {
      html += '<div class="cmp-file"><div class="cmp-file-head"><span class="mono">' + esc(f.path) + '</span><span class="xs muted num">' + size(f) + '</span></div>';
      if (f.binary) {
        html += '<p class="small muted">Binary file; hash ' + esc((f.oldHash || '').slice(0, 12)) + ' &rarr; ' + esc((f.newHash || '').slice(0, 12)) + '.</p>';
      } else if (!f.hunks || !f.hunks.length) {
        html += '<p class="small muted">' + esc(f.note || 'No line changes.') + '</p>';
      } else {
        html += '<div class="log diff"><div class="dl">' + f.hunks.map(function (h) {
          return '<div class="l hunk">' + esc(h.header) + '</div>' + h.lines.map(function (l) {
            var c = l.charAt(0) === '+' ? 'add' : l.charAt(0) === '-' ? 'del' : 'ctx';
            return '<div class="l ' + c + '">' + esc(l) + '</div>';
          }).join('');
        }).join('') + '</div></div>' + (f.truncated ? '<p class="xs muted" style="margin-top:6px">Diff truncated: at most 2,000 lines, or the first 256 KiB of each file.</p>' : '');
      }
      html += '</div>';
    });
    return html;
  }
  function compareDialog(name, from, to) {
    var d = envView && envView.data;
    if (!d) return;
    modal({
      width: 980,
      title: '<h2>Compare seed sets</h2>',
      body: '<div class="fields"><div class="field" style="margin-top:0"><label for="cmp-from">From</label><select id="cmp-from">' + seedOptions(d, from) + '</select></div>' +
        '<div class="field" style="margin-top:0"><label for="cmp-to">To</label><select id="cmp-to">' + seedOptions(d, to) + '</select></div></div>' +
        '<div id="cmp-out" class="cmp"></div>',
      footer: '<button class="btn primary" data-close><span>Close</span></button>'
    }, function (root) {
      var fs = root.querySelector('#cmp-from'), ts = root.querySelector('#cmp-to'), out = root.querySelector('#cmp-out');
      var seq = 0;
      var load = function () {
        var mine = ++seq;
        out.innerHTML = '<p class="small muted cmp-wait">' + I.ring + '<span>Comparing</span></p>';
        api('/api/v1/environments/' + encodeURIComponent(name) + '/seeds/diff?from=' + encodeURIComponent(fs.value) + '&to=' + encodeURIComponent(ts.value))
          .then(function (r) { if (mine === seq) out.innerHTML = diffHtml(r); })
          .catch(function (e) { if (mine === seq) out.innerHTML = '<div class="alert">' + I.alert + '<div><b>Could not compare</b>' + esc(e.message) + '</div></div>'; });
      };
      fs.addEventListener('change', load);
      ts.addEventListener('change', load);
      load();
    });
  }
  function bumpDialog(name, persona) {
    var d = envView && envView.data;
    if (!d) return;
    var sets = d.seeds.filter(function (s) { return s.persona === persona; }).reverse();
    if (!sets.length) return;
    var next = sets[0].version + 1;
    var titleOf = function (v) {
      var s = sets.filter(function (x) { return x.version === v; })[0];
      return s && s.title !== s.id ? s.title : '';
    };
    modal({
      width: 480,
      title: '<h2>New version of <span class="mono">' + esc(persona) + '</span></h2>',
      body: '<p class="lead">Copies every file of the chosen version to <span class="mono dim">' + esc(persona + '@v' + next) + '</span> and sets its version in seed.json. Comments and formatting in seed.json are kept.</p>' +
        '<div class="field"><label for="bump-from">Copy from</label><select id="bump-from">' + sets.map(function (s) {
          return '<option value="' + esc(s.version) + '">v' + esc(s.version) + (s.title && s.title !== s.id ? ' · ' + esc(s.title) : '') + (s.pinned ? ' (pinned)' : '') + '</option>';
        }).join('') + '</select></div>' +
        '<div class="field"><label for="bump-title">Title</label><input type="text" id="bump-title" maxlength="200"></div>' +
        '<label class="check-row"><input type="checkbox" id="bump-pin"> Pin the environment to it</label>',
      footer: '<button class="btn ghost" data-close><span>Cancel</span></button><button class="btn primary" id="bump-go"><span>Create v' + esc(next) + '</span></button>'
    }, function (root, close) {
      var fsel = root.querySelector('#bump-from'), tin = root.querySelector('#bump-title'), go = root.querySelector('#bump-go');
      var shown = titleOf(sets[0].version);
      tin.value = shown;
      fsel.addEventListener('change', function () {
        if (tin.value === shown) { shown = titleOf(parseInt(fsel.value, 10)); tin.value = shown; }
      });
      go.addEventListener('click', function () {
        var title = tin.value.trim();
        busy(go, 'Creating');
        api('/api/v1/environments/' + encodeURIComponent(name) + '/seeds/' + encodeURIComponent(persona) + '/bump', { method: 'POST', body: { from: parseInt(fsel.value, 10), title: title === shown ? '' : title, pin: root.querySelector('#bump-pin').checked } })
          .then(function (r) {
            close();
            toast('Created ' + r.id, 'ok', r.pinned ? 'The environment is pinned to it.' : 'Copied from ' + r.from + '.');
            if (r.warning) toast('Not pinned', 'error', r.warning);
            var v = envView;
            if (!v || v.name !== name || !v.draw) return;
            v.draw(false, false).then(function () { if (envView === v) compareDialog(name, r.from, r.id); }).catch(function () {});
          })
          .catch(function (e) { toast('New version failed', 'error', e.message); go.disabled = false; go.innerHTML = '<span>Create v' + esc(next) + '</span>'; });
      });
    });
  }

  function showCheck(name, rep) {
    var rows = rep.results.map(function (r) {
      return '<tr><td><div class="dim">' + esc(r.dep) + '</div><div class="mono xs muted">' + esc(r.kind) + (r.critical ? ' · critical' : '') + '</div></td><td style="width:80px">' + (!r.ok ? badge('red', 'down', { dot: true }) : r.warn ? badge('amber', 'warn', { dot: true }) : badge('green', 'up', { dot: true })) + '</td><td class="num muted small right" style="width:56px">' + dur(r.latency) + '</td></tr>' +
        (!r.ok || r.warn ? '<tr><td colspan="3" class="small muted" style="padding-top:0">' + esc(r.message) + '</td></tr>' : '');
    }).join('');
    var stale = rep.stale && rep.stale.items.length
      ? '<h4 style="margin-top:14px">Stale</h4>' + rep.stale.items.map(function (it) { return '<div class="stale-item" style="padding:8px 0;margin:0;border-bottom:1px solid var(--gr-border)">' + badge(it.severity === 'stale' ? 'red' : it.severity === 'warn' ? 'amber' : 'blue', it.severity) + '<div style="min-width:0">' + (it.dep ? '<b>' + esc(it.dep) + '</b> · ' : '') + esc(it.message) + '</div></div>'; }).join('')
      : '<p style="margin-top:14px;color:var(--gr-green-text)">Nothing stale.</p>';
    modal({
      width: 560,
      title: readinessBadge(rep.readiness, 'md') + '<div><h2>Pre-call check</h2><p>' + esc(rep.summary) + ' (' + dur(rep.duration) + ')</p></div>',
      body: '<table class="mini-table"><tbody>' + rows + '</tbody></table>' + stale,
      footer: '<a class="btn" href="#/env/' + esc(name) + '/run/' + esc(rep.runId) + '" data-close><span>Open run</span></a><button class="btn primary" data-close><span>Close</span></button>'
    });
  }

  // liveWarning is the notice and override checkbox shown in the reset and
  // snapshot dialogs while a booked demo is live on the environment.
  function liveWarning(d, id) {
    if (!d || !d.liveDemo) return '';
    var l = d.liveDemo;
    return '<div class="alert" style="margin-top:14px">' + I.alert + '<div><b>Live demo until ' + esc(hm(l.end)) + ': ' + esc(l.title) + '</b><span class="small">The server refuses this unless you override; the override is written to the demo journal.</span>' +
      '<label class="check-row"><input type="checkbox" id="' + esc(id) + '"> Override the live demo</label></div></div>';
  }
  function resetDialog(d, name, persona, version, brand) {
    var personas = {};
    d.seeds.forEach(function (s) { (personas[s.persona] = personas[s.persona] || []).push(s); });
    var names = Object.keys(personas);
    if (!names.length) { toast('This environment has no seed sets', 'error'); return; }
    var pinnedPersona = persona || (d.pinned ? d.pinned.split('@')[0] : names[0]);
    if (!personas[pinnedPersona]) pinnedPersona = names[0];
    var options = names.map(function (p) { return '<option value="' + esc(p) + '"' + (p === pinnedPersona ? ' selected' : '') + '>' + esc(p) + '</option>'; }).join('');
    var versions = function (p, v) {
      return personas[p].slice().reverse().map(function (s) {
        return '<option value="' + s.version + '"' + ((v ? s.version === v : s.pinned) ? ' selected' : '') + '>v' + s.version + ' · ' + esc(s.title) + (s.pinned ? ' (pinned)' : '') + (s.applied ? ' (applied)' : '') + ((s.problems || []).length ? ' (has problems)' : '') + '</option>';
      }).join('');
    };
    var unsaved = unsavedDeps(d).map(function (x) { return x.name; });
    modal({
      title: '<h2>Reset ' + esc(d.title) + '</h2>',
      body: '<p class="lead">Greenroom runs the reset strategy of every dependency that has one, applies the selected seed set, verifies it, and records fingerprints. Anything demoed since the last reset is discarded.</p>' +
        (unsaved.length ? '<div class="alert" style="margin-top:14px">' + I.alert + '<div><b>' + esc(unsaved.join(', ') + (unsaved.length === 1 ? ' has' : ' have') + ' no snapshot yet') + '</b><span class="small">Take one first, or skip reset strategies.</span></div></div>' : '') +
        '<div class="fields"><div class="field"><label for="rs-persona">Persona</label><select id="rs-persona">' + options + '</select></div>' +
        '<div class="field"><label for="rs-version">Version</label><select id="rs-version">' + versions(pinnedPersona, version) + '</select></div></div>' +
        '<div class="field"><label for="rs-brand">Personalize for</label><select id="rs-brand"><option value="">House brand (no prospect)</option></select></div>' +
        '<label class="check-row"><input type="checkbox" id="rs-force"> Continue even if the preflight finds dependencies down</label>' +
        '<label class="check-row"><input type="checkbox" id="rs-skip"> Skip reset strategies (apply seed steps only)</label>' +
        liveWarning(d, 'rs-override') + '<div id="rs-error"></div>',
      footer: '<button class="btn ghost" data-close><span>Cancel</span></button><button class="btn danger" id="rs-go"><span>Reset now</span></button>'
    }, function (root, close) {
      var ps = root.querySelector('#rs-persona'), vs = root.querySelector('#rs-version'), bs = root.querySelector('#rs-brand');
      ps.addEventListener('change', function () { vs.innerHTML = versions(ps.value, 0); });
      api('/api/v1/brands').then(function (kits) {
        var last = d.applied && d.applied.brand ? d.applied.brand.slug : '';
        kits.forEach(function (k) {
          var o = document.createElement('option');
          o.value = k.slug; o.textContent = k.name + (k.domain ? ' (' + k.domain + ')' : '');
          if (k.slug === (brand || last)) o.selected = true;
          bs.appendChild(o);
        });
      }).catch(function () {});
      root.querySelector('#rs-go').addEventListener('click', function () {
        var go = root.querySelector('#rs-go'), err = root.querySelector('#rs-error');
        err.innerHTML = '';
        busy(go, 'Starting');
        api('/api/v1/environments/' + encodeURIComponent(name) + '/reset', { method: 'POST', body: { persona: ps.value, version: parseInt(vs.value, 10), force: root.querySelector('#rs-force').checked, skipReset: root.querySelector('#rs-skip').checked, brand: bs.value, override: !!(root.querySelector('#rs-override') || {}).checked } })
          .then(function (r) { close(); toast('Reset started', 'info', 'following the run'); location.hash = '#/env/' + name + '/run/' + r.runId; })
          .catch(function (e) { formError(err, e.message, 'Reset refused'); go.disabled = false; go.innerHTML = '<span>Reset now</span>'; });
      });
    });
  }

  // ---------- run viewer ----------
  function stepIcon(status) {
    if (status === 'running') return '<svg class="ico ring" viewBox="0 0 16 16" aria-label="running"><circle cx="8" cy="8" r="6.4" fill="none" stroke="var(--gr-blue)" stroke-width="2" opacity="0.25"/><path d="M8 1.6a6.4 6.4 0 0 1 6.4 6.4" fill="none" stroke="var(--gr-blue)" stroke-width="2" stroke-linecap="round"/></svg>';
    if (status === 'ok') return '<svg class="ico" viewBox="0 0 16 16" aria-label="ok"><circle cx="8" cy="8" r="6.6" fill="none" stroke="var(--gr-green-line)" stroke-width="1.5"/><path class="check" d="M4.8 8.3 7 10.5l4.2-4.6" fill="none" stroke="var(--gr-green)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    if (status === 'failed') return '<svg class="ico" viewBox="0 0 16 16" aria-label="failed"><circle cx="8" cy="8" r="6.6" fill="none" stroke="var(--gr-red-line)" stroke-width="1.5"/><path d="m5.6 5.6 4.8 4.8M10.4 5.6l-4.8 4.8" stroke="var(--gr-red)" stroke-width="1.8" stroke-linecap="round"/></svg>';
    return '<svg class="ico" viewBox="0 0 16 16" aria-label="skipped"><circle cx="8" cy="8" r="6.6" fill="none" stroke="var(--gr-border-strong)" stroke-width="1.5" stroke-dasharray="2.5 2.5"/></svg>';
  }
  function stepHtml(s, i) {
    return '<div class="card step ' + esc(s.status) + '" style="--i:' + i + '">' + stepIcon(s.status) + '<div class="body"><div class="name">' + esc(s.name) + '</div><div class="kind">' + esc(s.kind) + '</div>' +
      (s.error ? '<div class="err">' + esc(s.error) + '</div>' : '') + (s.detail ? '<div class="detail mono small">' + esc(s.detail) + '</div>' : '') + '</div>' +
      '<span class="dur">' + (s.status === 'running' ? '' : dur(s.duration)) + '</span></div>';
  }
  function lineHtml(l) {
    var t = new Date(l.at);
    var ts = isNaN(t.getTime()) ? '' : t.toTimeString().slice(0, 8);
    return '<div class="l"><span class="t">' + ts + '</span>' + (l.step ? '<span class="tag">[' + esc(l.step) + ']</span>' : '') + '<span class="' + esc(l.level) + '">' + esc(l.text) + '</span></div>';
  }
  function renderRun(name, id) {
    stopLive();
    envView = null;
    setCrumbs([{ label: 'Environments', href: '#/' }, { label: name, href: '#/env/' + name }, { label: 'Runs', href: '#/env/' + name + '/runs' }, { label: id }]);
    app.innerHTML = '<div class="spotlight"></div><div class="page"><div class="skel" style="width:260px;height:22px"></div><div class="skel" style="width:420px;height:12px;margin-top:10px"></div></div>';
    // unread is why the result of a run could not be read; its status is then
    // unknown, not ok.
    var run = null, unread = '', mine = navSeq;
    var logEl = function () { return document.getElementById('log'); };
    var lines = function () { return plural(run.log.length, 'line'); };
    var setRun = function (r) { run = r; run.steps = run.steps || []; run.log = run.log || []; };
    var draw = function (animate) {
      var r = run, live = r.status === 'running' && !unread, text = r.summary || r.error || (live ? 'In progress' : '');
      var html = '<div class="spotlight"></div><div class="page' + (animate ? '' : ' static') + '"><header class="run-head rise"><div style="min-width:0"><h1>' + esc(r.kind) + (r.persona ? ' <span class="mono">' + esc(r.persona) + '@v' + r.version + '</span>' : '') + statusBadge(unread ? 'unknown' : r.status) + '</h1>' +
        '<p class="small muted num" style="margin-top:4px"><a href="#/env/' + esc(name) + '/runs">' + esc(name) + '</a>, ' + esc(when(r.startedAt)) + (r.actor ? ' by <span class="mono">' + esc(r.actor) + '</span>' : '') + (live ? ', running' : unread ? '' : ', took ' + dur(r.duration)) + ', run <span class="mono">' + esc(r.id) + '</span></p></div>' +
        '<div class="actions"><a class="btn" href="#/env/' + esc(name) + '"><span>Back to environment</span></a></div></header>' +
        (unread ? '<div class="alert" role="alert">' + I.alert + '<div style="flex:1"><b>Could not read the result of this run</b><span class="small">' + esc(unread) + '</span></div><button class="btn small" id="run-retry"><span>Try again</span></button></div>' : '') +
        (text || r.brand ? '<div class="card run-summary rise" style="animation-delay:60ms">' + (text ? '<span>' + esc(text) + '</span>' : '') + (r.brand ? chip('blue', 'for ' + r.brand) : '') + '</div>' : '') +
        '<div class="run-grid"><section><h2>Steps <span class="muted num" id="step-count">' + r.steps.length + '</span></h2><div class="steps stagger" id="steps">' + r.steps.map(stepHtml).join('') + (r.steps.length ? '' : '<div class="small muted">' + (live ? 'No steps yet.' : unread ? 'No steps were received.' : 'This run has no steps. See the log.') + '</div>') + '</div></section>' +
        '<section style="min-width:0"><h2>Log <span class="muted small num" id="log-count">' + lines() + '</span></h2><div class="log" id="log" role="log" aria-live="polite">' + r.log.map(lineHtml).join('') + (live ? '<div class="stream" id="stream"><i></i>streaming</div>' : '') + '</div></section></div></div>';
      keepPlace(app, function () { app.innerHTML = html; });
      var retry = document.getElementById('run-retry');
      if (retry) retry.addEventListener('click', function () { busy(retry, 'Reading'); load(); });
      var l = logEl(); if (l) l.scrollTop = l.scrollHeight;
    };
    var url = '/api/v1/environments/' + encodeURIComponent(name) + '/runs/' + encodeURIComponent(id);
    var es = new EventSource(url + '/events');
    source = es;
    es.addEventListener('snapshot', function (e) { setRun(JSON.parse(e.data)); draw(true); });
    es.addEventListener('log', function (e) {
      var ev = JSON.parse(e.data); if (!run) return;
      run.log.push(ev.line);
      var total = document.getElementById('log-count');
      if (total) total.textContent = lines();
      var l = logEl(); if (l) { var s = document.getElementById('stream'); if (s) s.insertAdjacentHTML('beforebegin', lineHtml(ev.line)); else l.insertAdjacentHTML('beforeend', lineHtml(ev.line)); l.scrollTop = l.scrollHeight; }
    });
    es.addEventListener('step', function (e) {
      var ev = JSON.parse(e.data); if (!run) return;
      var i = -1;
      run.steps.forEach(function (s, k) { if (s.name === ev.step.name && s.kind === ev.step.kind) i = k; });
      var isNew = i < 0;
      if (isNew) { run.steps.push(ev.step); i = run.steps.length - 1; } else { run.steps[i] = ev.step; }
      var el = document.getElementById('steps');
      if (!el) return;
      el.classList.remove('stagger');
      // Replace only the step that changed so finished checkmarks are not redrawn.
      var tmp = document.createElement('div');
      tmp.innerHTML = stepHtml(ev.step, 0);
      var node = tmp.firstChild;
      if (isNew) {
        var placeholder = el.querySelector('.small.muted');
        if (placeholder) placeholder.remove();
        el.appendChild(node);
      } else if (el.children[i]) {
        el.replaceChild(node, el.children[i]);
      }
      var count = document.getElementById('step-count');
      if (count) count.textContent = run.steps.length;
    });
    es.addEventListener('done', function () {
      es.close(); source = null;
      load();
    });
    // load reads the run without its event stream, and again while it runs.
    var load = function () {
      api(url).then(function (r) {
        if (mine !== navSeq) return;
        unread = '';
        setRun(r);
        draw(false);
        if (run.status === 'running') timer = setTimeout(load, 5000);
      }).catch(function (e) {
        if (mine !== navSeq) return;
        if (run) {
          // A run already known to be over keeps the result it came with.
          if (run.status === 'running') { unread = e.message; draw(false); }
          return;
        }
        app.innerHTML = '<div class="alert">' + I.alert + '<div><b>Could not load this run</b>' + esc(e.message) + '<a class="small block" href="#/env/' + esc(name) + '/runs">All runs of ' + esc(name) + '</a></div></div>';
      });
    };
    es.onerror = function () {
      // The browser reconnects by itself unless the server refused the stream.
      if (run && run.status === 'running' && es.readyState !== 2) return;
      es.close(); source = null;
      if (!run || run.status === 'running') load();
    };
  }

  // ---------- router ----------
  function renderNotFound() {
    stopLive();
    envView = null;
    setNav('');
    setCrumbs([{ label: 'Page not found' }]);
    app.innerHTML = '<div class="spotlight"></div><div class="page"><div class="card empty rise"><h2>Page not found</h2><p>Nothing in the portal has this address.</p><p><a href="#/">All environments</a></p></div></div>';
  }
  // page names what the last address rendered; the tabs of an environment and
  // of the debriefs share one name.
  var page = null;
  function route() {
    if (closeModal) closeModal();
    navSeq++;
    var h = location.hash.replace(/^#\/?/, ''), parts = null;
    try { parts = h.split('/').filter(Boolean).map(decodeURIComponent); } catch (e) { /* a malformed address */ }
    var next = parts && parts[0] === 'env' && !(parts[2] === 'run' && parts[3]) ? 'env/' + parts[1] : parts && parts[0] === 'debriefs' ? 'debriefs' : h;
    // On a new page the keyboard and a screen reader start at its content.
    if (page !== null && next !== page) app.focus({ preventScroll: true });
    page = next;
    if (!parts) return renderNotFound();
    var top = parts[0], isDebriefForm = top === 'demos' && parts[1] && parts[2] === 'debrief';
    setNav(top === 'brands' || top === 'tools' ? top : top === 'debriefs' || top === 'gaps' || isDebriefForm ? 'debriefs' : top === 'demos' ? 'demos' : 'envs');
    var go = function (fn) { try { fn(); } catch (e) { app.innerHTML = '<div class="alert">' + I.alert + '<div><b>Error</b>' + esc(e.message) + '</div></div>'; } };
    // An address with more on the end than the page has is not that page.
    var extra = top === 'brands' || top === 'tools' ? parts.length > 1 : top === 'debriefs' || top === 'gaps' ? parts.length > 2 || (top === 'debriefs' && parts[1] && !DEBRIEF_TABS.some(function (t) { return t[0] === parts[1]; }))
      : top === 'demos' ? parts.length > 3 || (parts[2] && parts[2] !== 'debrief') : top === 'env' ? (parts[2] === 'run' ? parts.length !== 4 : parts.length > 3) : false;
    if (extra) return go(renderNotFound);
    if (top === 'brands') return go(renderBrands);
    if (top === 'tools') return go(renderTools);
    if (top === 'debriefs') return go(function () { renderDebriefs(parts[1]); });
    if (top === 'gaps' && !parts[1]) { location.replace('#/debriefs/gaps'); return; }
    if (top === 'gaps') return go(function () { renderGap(parts[1]); });
    if (isDebriefForm) return go(function () { renderDebriefForm(parts[1]); });
    if (parts[0] === 'demos') return go(parts[1] ? function () { renderDemo(parts[1]); } : renderDemos);
    if (parts[0] === 'env' && parts[1]) {
      if (parts[2] === 'run' && parts[3]) return go(function () { renderRun(parts[1], parts[3]); });
      return go(function () { renderEnv(parts[1], parts[2]); });
    }
    return go(top ? renderNotFound : renderOverview);
  }
  window.addEventListener('hashchange', route);
  window.addEventListener('resize', function () { positionIndicator(false); fadeEdges(); });
  // The web fonts arrive after the first paint and change the tab widths.
  document.fonts.addEventListener('loadingdone', function () { positionIndicator(false); fadeEdges(); });
  // fadeEdges marks the strips and tables that go on beyond their right edge;
  // the stylesheet fades that edge.
  var fading = 0;
  function fadeEdges() {
    if (fading) return;
    fading = requestAnimationFrame(function () {
      fading = 0;
      Array.prototype.forEach.call(document.querySelectorAll('.topnav, .tabs .list, .scroll'), function (el) {
        el.classList.toggle('more', el.scrollWidth - el.clientWidth - el.scrollLeft > 2);
      });
    });
  }
  new MutationObserver(fadeEdges).observe(app, { childList: true, subtree: true });
  document.addEventListener('scroll', fadeEdges, true);
  // The router would take #app for an address.
  document.getElementById('skip').addEventListener('click', function (ev) { ev.preventDefault(); app.focus(); });
  document.getElementById('btn-reload').addEventListener('click', function () {
    var b = document.getElementById('btn-reload');
    busy(b, 'Reloading');
    api('/api/v1/reload', { method: 'POST' }).then(function (r) {
      toast(r.ok ? 'Configuration reloaded' : 'Reload finished with errors', r.ok ? 'ok' : 'error', r.ok ? r.environments + ' environment' + (r.environments === 1 ? '' : 's') : r.error);
      envView = null; debriefView = null; route();
    }).catch(function (e) { toast('Reload failed', 'error', e.message); })
      .then(function () { b.disabled = false; b.innerHTML = I.refresh + '<span>Reload config</span>'; });
  });
  // Signing out also takes the debrief drafts off this browser.
  document.getElementById('logout-form').addEventListener('submit', function () {
    try { Object.keys(sessionStorage).forEach(function (k) { if (k.indexOf(DRAFT) === 0) sessionStorage.removeItem(k); }); } catch (e) { /* ignore */ }
  });
  document.getElementById('btn-theme').addEventListener('click', function () {
    theme = theme === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem('gr-theme', theme); } catch (e) { /* ignore */ }
    applyTheme();
  });
  setInterval(function () { document.getElementById('clock').textContent = new Date().toLocaleTimeString('en-US', { hour12: false }); }, 1000);
  api('/api/v1/me').then(function (m) { me = m; if (m.auth) document.getElementById('logout-form').hidden = false; }).catch(function () {});
  route();
})();
