(function () {
  'use strict';

  /* ========================================================================
     余温 Afterglow · 高保真交互原型
     数据结构与正式方案「DayPage」一致，但这里的前端数据是明文演示数据。
     加密、配对和设备令牌属于下一阶段的接入工作，本文件不伪装成安全实现。
     ======================================================================== */

  var DATA = Array.isArray(window.AFTERGLOW_DATA) ? window.AFTERGLOW_DATA : [];
  var DAY = 86400000;
  var TODAY_STR = '2026-12-27';
  var TODAY = parseDay(TODAY_STR);
  var DOMAIN_START = parseDay('2023-01-01');
  var DOMAIN_END = TODAY;
  var MIN_SPAN = 10 * DAY;
  var MAX_SPAN = 1600 * DAY;
  var INITIAL_CENTER = parseDay('2026-08-20');
  var INITIAL_SPAN = 410 * DAY;
  var SCALE_TARGETS = { year: 410 * DAY, month: 45 * DAY, day: 12 * DAY };
  var WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
  var MONTHS_CN = ['一月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月'];
  var MONTHS_EN = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  var TILTS = [-1.6, 1.25, -0.95, 1.65, -1.15, 1.5, -1.35, 1.1, -1.8, 1.4, -1.05, 1.75];
  var TAU = Math.PI * 2;

  function parseDay(str) {
    var p = String(str).split('-').map(Number);
    return Date.UTC(p[0], p[1] - 1, p[2], 12);
  }

  function parts(ms) {
    var d = new Date(ms);
    return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), w: d.getUTCDay() };
  }

  function pad2(n) { return n < 10 ? '0' + n : String(n); }
  function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      if (ch === '&') return '&amp;';
      if (ch === '<') return '&lt;';
      if (ch === '>') return '&gt;';
      if (ch === '"') return '&quot;';
      return '&#39;';
    });
  }

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function byId(id) { return document.getElementById(id); }

  /* ---------- 演示数据整理 ---------- */

  var memories = DATA.map(function (item) {
    var ms = parseDay(item.date);
    return Object.assign({}, item, { ms: ms, weekday: WEEKDAYS[new Date(ms).getUTCDay()] });
  }).sort(function (a, b) { return a.ms - b.ms; });

  memories.forEach(function (m, i) {
    m.order = i + 1;
    m.tilt = TILTS[i % TILTS.length];
  });

  var memoriesById = Object.create(null);
  memories.forEach(function (m) { memoriesById[m.id] = m; });

  var todayParts = parts(TODAY);
  var echo = memories.filter(function (m) {
    var p = parts(m.ms);
    return p.m === todayParts.m && p.d === todayParts.d && p.y < todayParts.y;
  }).sort(function (a, b) { return b.ms - a.ms; })[0] || memories[memories.length - 1] || null;

  var echoLabel = '';
  if (echo) {
    var diffYears = todayParts.y - parts(echo.ms).y;
    echoLabel = diffYears === 1 ? '去年今日' : diffYears + ' 年前';
  }

  function thumbOf(m) { return 'assets/img/' + m.image + '-thumb.webp'; }
  function imageOf(m) { return 'assets/img/' + m.image + '.webp'; }
  function secondImageOf(m) { return m.secondImage ? 'assets/img/' + m.secondImage + '.webp' : ''; }
  function dotOf(ms) { var p = parts(ms); return pad2(p.m) + '.' + pad2(p.d); }
  function dotSlash(ms) { var p = parts(ms); return p.m + '.' + p.d; }

  /* ---------- DOM 句柄 ---------- */

  var el = {
    html: document.documentElement,
    body: document.body,
    gate: byId('gate'),
    unlockForm: byId('unlockForm'),
    passphrase: byId('passphrase'),
    passToggle: byId('passToggle'),
    demoEnter: byId('demoEnter'),
    gateError: byId('gateError'),
    app: byId('app'),
    brandHome: byId('brandHome'),
    themeToggle: byId('themeToggle'),
    lockBtn: byId('lockBtn'),
    mobileEchoBtn: byId('mobileEchoBtn'),
    mobileIndexBtn: byId('mobileIndexBtn'),
    viewLens: byId('viewLens'),
    viewIndex: byId('viewIndex'),
    viewDetail: byId('viewDetail'),
    lens: byId('lens'),
    lensYear: byId('lensYear'),
    lensRail: byId('lensRail'),
    lensTicks: byId('lensTicks'),
    lensDots: byId('lensDots'),
    lensToday: byId('lensToday'),
    lensFuture: byId('lensFuture'),
    lensEmpty: byId('lensEmpty'),
    previewCard: byId('previewCard'),
    readoutMonth: byId('readoutMonth'),
    readoutYear: byId('readoutYear'),
    zoomOut: byId('zoomOut'),
    zoomIn: byId('zoomIn'),
    todayBtn: byId('todayBtn'),
    timeDial: byId('timeDial'),
    dialHand: byId('dialHand'),
    dialMonth: byId('dialMonth'),
    dialYear: byId('dialYear'),
    mobileToday: byId('mobileToday'),
    lensLive: byId('lensLive'),
    echoTicket: byId('echoTicket'),
    indexCount: byId('indexCount'),
    indexList: byId('indexList'),
    detailGallery: byId('detailGallery'),
    detailCopy: byId('detailCopy'),
    toast: byId('toast'),
    dust: byId('dust')
  };

  var navLinks = $$('.nav-link');
  var scaleButtons = $$('.scale-btn');
  var dotButtons = Object.create(null);

  /* ---------- 全局状态 ---------- */

  var state = {
    unlocked: false,
    hydrated: false,
    view: 'lens',
    detailId: null,
    detailReturn: 'lens',
    indexScroll: 0,
    pendingIndexScroll: null,
    hoverId: null,
    featuredId: null,
    theme: 'night',
    lens: { center: INITIAL_CENTER, span: INITIAL_SPAN },
    metrics: { W: 0, H: 0, pad: 24, usable: 0, railY: 0, isMobile: false },
    lastCardId: null,
    lastLiveText: ''
  };

  var prefersReduced = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

  /* ---------- 主题 ---------- */

  function applyTheme(theme, persist, announce) {
    state.theme = theme;
    el.html.setAttribute('data-theme', theme);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'night' ? '#071310' : '#eee5d3');
    var nextName = theme === 'night' ? '晨雾' : '夜航';
    el.themeToggle.setAttribute('aria-label', '切换到' + nextName + '主题');
    el.themeToggle.setAttribute('title', '切换到' + nextName + '主题');
    if (persist) {
      try { localStorage.setItem('afterglow-theme', theme); } catch (err) {}
    }
    if (prefersReduced.matches) drawDust(0);
    if (state.view === 'lens' && state.unlocked) requestLensRender();
    if (announce) showToast('已切换到「' + (theme === 'night' ? '夜航' : '晨雾') + '」主题', 1700);
  }

  function initTheme() {
    var params = new URLSearchParams(location.search);
    var param = params.get('theme');
    var saved = null;
    try { saved = localStorage.getItem('afterglow-theme'); } catch (err) {}
    var theme = (param === 'night' || param === 'dawn') ? param : saved;
    if (theme !== 'night' && theme !== 'dawn') {
      var hour = new Date().getHours();
      theme = (hour >= 7 && hour < 19) ? 'dawn' : 'night';
    }
    applyTheme(theme, false, false);
  }

  /* ---------- 轻提示 ---------- */

  var toastTimer = 0;
  function showToast(text, duration) {
    el.toast.textContent = text;
    el.toast.classList.add('is-visible');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () {
      el.toast.classList.remove('is-visible');
    }, duration || 2200);
  }

  /* ---------- 背景浮尘 ---------- */

  var dust = { ctx: null, W: 0, H: 0, particles: [], raf: 0 };

  function resizeDust() {
    var w = window.innerWidth;
    var h = window.innerHeight;
    var dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    el.dust.width = Math.round(w * dpr);
    el.dust.height = Math.round(h * dpr);
    el.dust.style.width = w + 'px';
    el.dust.style.height = h + 'px';
    dust.ctx = el.dust.getContext('2d');
    dust.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    dust.W = w;
    dust.H = h;
    var count = w <= 760 ? 22 : 52;
    var arr = [];
    for (var i = 0; i < count; i++) {
      arr.push({
        x: Math.random() * w,
        y: Math.random() * h,
        r: 0.35 + Math.random() * 1.25,
        alpha: 0.09 + Math.random() * 0.26,
        speed: 0.025 + Math.random() * 0.12,
        drift: (Math.random() - 0.5) * 0.09,
        phase: Math.random() * TAU
      });
    }
    dust.particles = arr;
  }

  function drawDust(time) {
    if (!dust.ctx) return;
    dust.raf = 0;
    var ctx = dust.ctx;
    var rgb = state.theme === 'night' ? '240,202,145' : '105,83,54';
    var strength = state.theme === 'night' ? 1 : 0.48;
    ctx.clearRect(0, 0, dust.W, dust.H);
    for (var i = 0; i < dust.particles.length; i++) {
      var p = dust.particles[i];
      p.y -= p.speed;
      p.x += p.drift;
      if (p.y < -4) p.y = dust.H + 4;
      if (p.x < -4) p.x = dust.W + 4;
      if (p.x > dust.W + 4) p.x = -4;
      var alpha = p.alpha * strength * (0.62 + 0.38 * Math.sin(time * 0.00055 + p.phase));
      if (alpha <= 0) continue;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, TAU);
      ctx.fillStyle = 'rgba(' + rgb + ',' + alpha.toFixed(3) + ')';
      ctx.fill();
    }
    if (!prefersReduced.matches) dust.raf = window.requestAnimationFrame(drawDust);
  }

  function kickDust() {
    if (dust.raf) window.cancelAnimationFrame(dust.raf);
    dust.raf = 0;
    if (prefersReduced.matches) drawDust(0);
    else dust.raf = window.requestAnimationFrame(drawDust);
  }

  /* ---------- 镜头视野与动画 ---------- */

  var lensRAF = 0;
  var cameraRAF = 0;
  var liveTimer = 0;
  var hoverTimer = 0;

  function requestLensRender() {
    if (lensRAF) return;
    lensRAF = window.requestAnimationFrame(function () {
      lensRAF = 0;
      if (state.unlocked && state.view === 'lens') renderLens();
    });
  }

  function stopCameraAnimation() {
    if (cameraRAF) {
      window.cancelAnimationFrame(cameraRAF);
      cameraRAF = 0;
    }
  }

  function clampSpan(value) { return clamp(value, MIN_SPAN, MAX_SPAN); }

  function clampCenter(center, span) {
    var margin = span * 0.02;
    var lo = DOMAIN_START + margin;
    var hi = DOMAIN_END - margin;
    if (lo > hi) lo = hi = (DOMAIN_START + DOMAIN_END) / 2;
    return clamp(center, lo, hi);
  }

  function nearestMemory(center) {
    var best = null;
    var bestDist = Infinity;
    for (var i = 0; i < memories.length; i++) {
      var d = Math.abs(memories[i].ms - center);
      if (d < bestDist) { bestDist = d; best = memories[i]; }
    }
    return best;
  }

  function setCameraImmediate(center, span) {
    stopCameraAnimation();
    state.lens.span = clampSpan(span);
    state.lens.center = clampCenter(center, state.lens.span);
    requestLensRender();
  }

  function animateCamera(center, span, duration) {
    var toSpan = clampSpan(span);
    var toCenter = clampCenter(center, toSpan);
    stopCameraAnimation();
    if (prefersReduced.matches || !duration) {
      state.lens.span = toSpan;
      state.lens.center = toCenter;
      requestLensRender();
      return;
    }
    var fromC = state.lens.center;
    var fromS = state.lens.span;
    var startTime = 0;

    function step(now) {
      if (!state.unlocked || state.view !== 'lens') { cameraRAF = 0; return; }
      if (!startTime) startTime = now;
      var t = clamp((now - startTime) / duration, 0, 1);
      var e = 1 - Math.pow(1 - t, 3);
      var s = fromS * Math.pow(toSpan / fromS, e);
      var c = clampCenter(fromC + (toCenter - fromC) * e, s);
      state.lens.span = s;
      state.lens.center = c;
      renderLens();
      if (t < 1) cameraRAF = window.requestAnimationFrame(step);
      else {
        cameraRAF = 0;
        state.lens.span = toSpan;
        state.lens.center = toCenter;
        renderLens();
      }
    }

    cameraRAF = window.requestAnimationFrame(step);
  }

  function markInteracted() {
    if (!el.lens.classList.contains('has-interacted')) el.lens.classList.add('has-interacted');
  }

  function zoomAt(clientX, factor) {
    var m = state.metrics;
    if (!m.W) return;
    var oldSpan = state.lens.span;
    var newSpan = clampSpan(oldSpan * factor);
    if (Math.abs(newSpan - oldSpan) < 1) return;
    var relX = clientX - el.lens.getBoundingClientRect().left;
    var offset = (relX - m.W / 2) / m.usable;
    var anchorTime = state.lens.center + offset * oldSpan;
    var newCenter = anchorTime - offset * newSpan;
    stopCameraAnimation();
    state.lens.span = newSpan;
    state.lens.center = clampCenter(newCenter, newSpan);
    requestLensRender();
  }

  function zoomFromCenter(factor) {
    var newSpan = clampSpan(state.lens.span * factor);
    animateCamera(state.lens.center, newSpan, 380);
    markInteracted();
  }

  function goScale(name) {
    var target = SCALE_TARGETS[name];
    if (!target) return;
    var center = state.lens.center;
    var near = nearestMemory(center);
    if (near && Math.abs(near.ms - center) > target * 0.46) center = near.ms;
    animateCamera(center, target, 460);
    markInteracted();
  }

  function goToday() {
    var target = SCALE_TARGETS.month;
    var center = TODAY - target * 0.2;
    animateCamera(center, target, 560);
    markInteracted();
  }

  function activeScale(span) {
    var days = span / DAY;
    if (days >= 140) return 'year';
    if (days >= 28) return 'month';
    return 'day';
  }



  /* ---------- 时间光轨的刻度 ---------- */

  function tickHtml(x, label, cls) {
    var lab = label ? '<span class="tick-label">' + esc(label) + '</span>' : '';
    return '<div class="lens-tick ' + cls + '" style="transform:translate3d(' + x.toFixed(1) + 'px,0,0)"><span class="tick-stem"></span>' + lab + '</div>';
  }

  function renderTicks(center, span, timeToX, W, pad, usable) {
    var spanDays = span / DAY;
    var pxPerDay = usable / spanDays;
    var start = center - span / 2 - DAY;
    var end = center + span / 2 + DAY;
    var out = [];
    var lastLabelX = -99999;

    function add(ms, label, cls) {
      var x = timeToX(ms);
      if (x < pad - 30 || x > W - pad + 30) return;
      out.push(tickHtml(x, label, cls));
      if (label) lastLabelX = x;
    }

    if (spanDays <= 120) {
      var f = parts(start);
      var cursor = Date.UTC(f.y, f.m - 1, f.d, 12);
      var step = pxPerDay >= 50 ? 1 : pxPerDay >= 24 ? 2 : pxPerDay >= 13 ? 5 : 7;
      var idx = 0;
      for (; cursor <= end; cursor += DAY, idx++) {
        var x = timeToX(cursor);
        if (x < pad - 26 || x > W - pad + 26) continue;
        var p = parts(cursor);
        var label = null;
        var cls = 'lens-tick';
        if (p.d === 1) {
          label = p.m + '月';
          cls += ' lens-tick--major';
          if (x - lastLabelX < 22) label = null;
        } else if (idx % step === 0) {
          label = p.m + '.' + p.d;
          cls += ' lens-tick--day';
          if (x - lastLabelX < 30) label = null;
        }
        add(cursor, label, cls);
      }
    } else {
      var s0 = parts(start);
      var monthCursor = Date.UTC(s0.y, s0.m - 1, 1, 12);
      while (monthCursor <= end) {
        var p2 = parts(monthCursor);
        var x2 = timeToX(monthCursor);
        var nextCursor = Date.UTC(p2.y, p2.m, 1, 12);
        var nextX = timeToX(nextCursor);
        var label2 = null;
        var cls2 = 'lens-tick';
        if (x2 >= pad - 28 && x2 <= W - pad + 28) {
          var gapNeeded = p2.m === 1 ? 40 : 38;
          var nearNewYear = p2.m === 12 && nextX - x2 < 46 && nextCursor <= end;
          var fitsLabel = x2 > pad + 12 && x2 < W - pad - 12;
          if (!nearNewYear && fitsLabel && x2 - lastLabelX >= gapNeeded) {
            if (p2.m === 1) {
              label2 = String(p2.y);
              cls2 += ' lens-tick--major lens-tick--year';
            } else {
              label2 = MONTHS_CN[p2.m - 1];
              cls2 += ' lens-tick--major';
            }
          }
          add(monthCursor, label2, cls2);
          var mid = Date.UTC(p2.y, p2.m - 1, 16, 12);
          var mx = timeToX(mid);
          if (mx > pad - 20 && mx < W - pad + 20) {
            out.push(tickHtml(mx, null, 'lens-tick lens-tick--minor'));
          }
        }
        monthCursor = nextCursor;
      }
    }
    el.lensTicks.innerHTML = out.join('');
  }

  /* ---------- 光点 ---------- */

  function clearHoverTimer() {
    if (hoverTimer) { window.clearTimeout(hoverTimer); hoverTimer = 0; }
  }

  function scheduleClearHover() {
    clearHoverTimer();
    hoverTimer = window.setTimeout(function () {
      hoverTimer = 0;
      state.hoverId = null;
      requestLensRender();
    }, 170);
  }

  function createDots() {
    var frag = document.createDocumentFragment();
    memories.forEach(function (m) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'lens-dot';
      b.dataset.mem = m.id;
      b.setAttribute('aria-label', '显影：' + m.date.replace(/-/g, '.') + ' ' + m.title);
      b.innerHTML = '<span class="dot-tip">' + esc(m.title) + '</span>';
      b.addEventListener('pointerenter', function (e) {
        if (e.pointerType === 'mouse') { clearHoverTimer(); state.hoverId = m.id; requestLensRender(); }
      });
      b.addEventListener('pointerleave', function (e) {
        if (e.pointerType === 'mouse') scheduleClearHover();
      });
      b.addEventListener('focus', function () { state.hoverId = m.id; requestLensRender(); });
      b.addEventListener('blur', function () {
        if (state.hoverId === m.id) { state.hoverId = null; requestLensRender(); }
      });
      b.addEventListener('click', function (e) {
        e.preventDefault();
        openFromLens(m.id);
      });
      dotButtons[m.id] = b;
      frag.appendChild(b);
    });
    el.lensDots.appendChild(frag);
  }

  function syncDots(visible, kept, featured, railY) {
    var visX = Object.create(null);
    var keptSet = Object.create(null);
    for (var i = 0; i < visible.length; i++) visX[visible[i].m.id] = visible[i].x;
    for (var j = 0; j < kept.length; j++) keptSet[kept[j].m.id] = true;
    memories.forEach(function (m) {
      var b = dotButtons[m.id];
      if (!b) return;
      if (!(m.id in visX) || !keptSet[m.id]) {
        if (b.style.display !== 'none') b.style.display = 'none';
        b.classList.remove('is-featured');
        return;
      }
      b.style.display = 'grid';
      b.style.transform = 'translate3d(' + visX[m.id].toFixed(1) + 'px,' + railY + 'px,0) translate(-50%,-50%)';
      b.classList.toggle('is-featured', !!(featured && featured.id === m.id));
      b.style.setProperty('--dot', state.theme === 'night' ? m.palette[0] : m.palette[1]);
    });
  }

  /* ---------- 预览相片卡 ---------- */

  function previewCardHTML(m) {
    return [
      '<span class="preview-tape" aria-hidden="true"></span>',
      '<span class="preview-media">',
      '<img src="' + thumbOf(m) + '" alt="" width="760" height="570" decoding="async">',
      '<span class="preview-badge">' + esc(m.chapter) + '</span>',
      '<span class="preview-num">' + pad2(m.order) + ' <span aria-hidden="true">/</span> ' + pad2(memories.length) + '</span>',
      '</span>',
      '<span class="preview-body">',
      '<span class="preview-date"><span>' + m.date.replace(/-/g, '.') + '</span><i></i><span>' + esc(m.weekday) + '</span></span>',
      '<span class="preview-title">' + esc(m.title) + '</span>',
      '<span class="preview-excerpt">' + esc(m.lede) + '</span>',
      '<span class="preview-cta"><span>显影这一天</span><span class="arrow" aria-hidden="true">→</span></span>',
      '</span>'
    ].join('');
  }

  function updatePreviewCard(entry, W, railY, isMobile) {
    var card = el.previewCard;
    if (!entry) {
      card.hidden = true;
      state.lastCardId = null;
      return;
    }
    var m = entry.m;
    card.hidden = false;
    if (state.lastCardId !== m.id) {
      card.innerHTML = previewCardHTML(m);
      card.style.setProperty('--tilt', m.tilt + 'deg');
      card.setAttribute('aria-label', '显影这段记忆：' + m.title);
      card.dataset.mem = m.id;
      card.classList.remove('swap');
      void card.offsetWidth;
      card.classList.add('swap');
      state.lastCardId = m.id;
    }
    var cw = card.offsetWidth;
    var ch = card.offsetHeight;
    var left = clamp(entry.x - cw / 2, 10, Math.max(10, W - cw - 10));
    var top = railY - ch - (isMobile ? 34 : 50);
    if (top < 4) top = 4;
    card.style.left = left.toFixed(1) + 'px';
    card.style.top = Math.round(top) + 'px';
  }

  function updateTodayMarker(timeToX, W, pad, railY) {
    var x = timeToX(TODAY);
    var visible = x >= pad - 12 && x <= W - pad + 12;
    el.lensToday.hidden = !visible;
    el.lensFuture.hidden = true;
    if (!visible) return;
    el.lensToday.style.left = x.toFixed(1) + 'px';
    el.lensToday.classList.toggle('is-right', x > W - 70);
    var fl = x + 16;
    if (fl + 155 < W - 8) {
      el.lensFuture.hidden = false;
      el.lensFuture.style.left = fl.toFixed(1) + 'px';
      el.lensFuture.style.top = Math.round(railY - 27) + 'px';
    }
  }

  /* ---------- 渲染时间镜头 ---------- */

  function renderLens() {
    if (!state.unlocked || state.view !== 'lens') return;
    var W = el.lens.clientWidth;
    var H = el.lens.clientHeight;
    if (W < 20 || H < 20) return;
    var isMobile = window.innerWidth <= 760;
    var pad = isMobile ? 14 : Math.max(18, Math.round(W * 0.014));
    var usable = Math.max(10, W - pad * 2);
    var railY = Math.round(H - (isMobile ? 42 : 44));
    var center = state.lens.center;
    var span = state.lens.span;
    state.metrics = { W: W, H: H, pad: pad, usable: usable, railY: railY, isMobile: isMobile };
    el.lens.style.setProperty('--rail-y', railY + 'px');
    var timeToX = function (ms) { return W / 2 + ((ms - center) / span) * usable; };

    var cp = parts(center);
    var yearStr = String(cp.y);
    if (el.lensYear.textContent !== yearStr) el.lensYear.textContent = yearStr;
    el.readoutMonth.textContent = MONTHS_CN[cp.m - 1];
    el.readoutYear.textContent = yearStr;
    el.dialMonth.textContent = MONTHS_CN[cp.m - 1];
    el.dialYear.textContent = yearStr;

    var yearStart = Date.UTC(cp.y, 0, 1, 12);
    var nextYear = Date.UTC(cp.y + 1, 0, 1, 12);
    var angle = ((center - yearStart) / (nextYear - yearStart)) * 360;
    el.dialHand.style.setProperty('--dial-angle', angle.toFixed(1) + 'deg');
    el.timeDial.setAttribute('aria-valuenow', String(Math.round(clamp((center - DOMAIN_START) / (DOMAIN_END - DOMAIN_START), 0, 1) * 100)));
    el.timeDial.setAttribute('aria-valuetext', yearStr + '年' + cp.m + '月');

    el.lensRail.style.left = pad + 'px';
    el.lensRail.style.width = usable + 'px';
    renderTicks(center, span, timeToX, W, pad, usable);

    var visible = [];
    for (var i = 0; i < memories.length; i++) {
      var mm = memories[i];
      var x = timeToX(mm.ms);
      if (x >= pad - 18 && x <= W - pad + 18) visible.push({ m: mm, x: x });
    }

    var featuredEntry = null;
    if (state.hoverId) {
      for (var h = 0; h < visible.length; h++) {
        if (visible[h].m.id === state.hoverId) { featuredEntry = visible[h]; break; }
      }
    }
    if (!featuredEntry && visible.length) {
      for (var v = 0; v < visible.length; v++) {
        if (!featuredEntry || Math.abs(visible[v].x - W / 2) < Math.abs(featuredEntry.x - W / 2)) featuredEntry = visible[v];
      }
    }

    var kept = [];
    if (featuredEntry) kept.push(featuredEntry);
    var rest = visible.filter(function (o) { return o !== featuredEntry; }).sort(function (a, b) {
      return Math.abs(a.x - W / 2) - Math.abs(b.x - W / 2);
    });
    var minGap = isMobile ? 38 : 45;
    rest.forEach(function (o) {
      for (var k = 0; k < kept.length; k++) {
        if (Math.abs(kept[k].x - o.x) < minGap) return;
      }
      kept.push(o);
    });

    state.featuredId = featuredEntry ? featuredEntry.m.id : null;
    syncDots(visible, kept, featuredEntry ? featuredEntry.m : null, railY);
    updateTodayMarker(timeToX, W, pad, railY);
    updatePreviewCard(featuredEntry, W, railY, isMobile);
    el.lensEmpty.hidden = visible.length > 0;

    var active = activeScale(span);
    for (var s = 0; s < scaleButtons.length; s++) {
      var on = scaleButtons[s].getAttribute('data-scale') === active;
      scaleButtons[s].classList.toggle('is-active', on);
      scaleButtons[s].setAttribute('aria-pressed', on ? 'true' : 'false');
    }

    var liveText = yearStr + '年' + cp.m + '月，' + (featuredEntry ? '最近的记忆是《' + featuredEntry.m.title + '》' : '这段视野里还没有记忆');
    if (liveText !== state.lastLiveText) {
      window.clearTimeout(liveTimer);
      liveTimer = window.setTimeout(function () {
        if (liveText !== state.lastLiveText) {
          state.lastLiveText = liveText;
          el.lensLive.textContent = liveText;
        }
      }, 480);
    }
  }

  /* ---------- 镜头：滚轮、拖拽、双指缩放 ---------- */

  var lensPointers = new Map();
  var lensGesture = null;

  function lensPointerDown(e) {
    if (state.view !== 'lens' || !state.unlocked) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.target && e.target.closest && e.target.closest('button')) return;
    try { el.lens.focus({ preventScroll: true }); } catch (err) {}
    try { el.lens.setPointerCapture(e.pointerId); } catch (err) {}
    lensPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    stopCameraAnimation();
    markInteracted();
    if (lensPointers.size === 1) {
      lensGesture = { type: 'pan', startX: e.clientX, startCenter: state.lens.center, moved: false };
    } else if (lensPointers.size === 2) {
      var pts = Array.from(lensPointers.values());
      var dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
      var r = el.lens.getBoundingClientRect();
      var mid = (pts[0].x + pts[1].x) / 2 - r.left;
      lensGesture = {
        type: 'pinch',
        startDist: dist,
        startSpan: state.lens.span,
        startCenter: state.lens.center,
        anchorTime: state.lens.center + ((mid - state.metrics.W / 2) / state.metrics.usable) * state.lens.span
      };
    }
    el.lens.classList.add('is-dragging');
  }

  function lensPointerMove(e) {
    if (!lensPointers.has(e.pointerId)) return;
    var pt = lensPointers.get(e.pointerId);
    pt.x = e.clientX;
    pt.y = e.clientY;
    if (!lensGesture) return;

    if (lensGesture.type === 'pan') {
      var dx = e.clientX - lensGesture.startX;
      if (!lensGesture.moved && Math.abs(dx) < 4) return;
      lensGesture.moved = true;
      var newCenter = lensGesture.startCenter - (dx / state.metrics.usable) * state.lens.span;
      state.lens.center = clampCenter(newCenter, state.lens.span);
      requestLensRender();
    } else if (lensGesture.type === 'pinch') {
      if (lensPointers.size < 2) return;
      var pts = Array.from(lensPointers.values());
      var dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
      var nextSpan = clampSpan(lensGesture.startSpan * (lensGesture.startDist / dist));
      var r = el.lens.getBoundingClientRect();
      var mid = (pts[0].x + pts[1].x) / 2 - r.left;
      var offset = (mid - state.metrics.W / 2) / state.metrics.usable;
      var nextCenter = lensGesture.anchorTime - offset * nextSpan;
      state.lens.span = nextSpan;
      state.lens.center = clampCenter(nextCenter, nextSpan);
      requestLensRender();
    }
  }

  function lensPointerEnd(e) {
    if (!lensPointers.has(e.pointerId)) return;
    lensPointers.delete(e.pointerId);
    try { el.lens.releasePointerCapture(e.pointerId); } catch (err) {}
    if (lensPointers.size === 0) {
      lensGesture = null;
      el.lens.classList.remove('is-dragging');
    } else if (lensPointers.size === 1) {
      var p = Array.from(lensPointers.values())[0];
      lensGesture = { type: 'pan', startX: p.x, startCenter: state.lens.center, moved: true };
    }
  }

  function onWheel(e) {
    if (state.view !== 'lens' || !state.unlocked) return;
    e.preventDefault();
    try { el.lens.focus({ preventScroll: true }); } catch (err) {}
    var dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 16;
    else if (e.deltaMode === 2) dy *= state.metrics.H || window.innerHeight;
    dy = clamp(dy, -220, 220);
    var speed = e.ctrlKey ? 0.01 : 0.0018;
    zoomAt(e.clientX, Math.exp(dy * speed));
    markInteracted();
  }

  el.lens.addEventListener('pointerdown', lensPointerDown);
  el.lens.addEventListener('pointermove', lensPointerMove);
  el.lens.addEventListener('pointerup', lensPointerEnd);
  el.lens.addEventListener('pointercancel', lensPointerEnd);
  el.lens.addEventListener('lostpointercapture', lensPointerEnd);
  el.lens.addEventListener('wheel', onWheel, { passive: false });
  el.lens.addEventListener('dragstart', function (e) { e.preventDefault(); });

  el.previewCard.addEventListener('pointerenter', function (e) { if (e.pointerType === 'mouse') clearHoverTimer(); });
  el.previewCard.addEventListener('pointerleave', function (e) { if (e.pointerType === 'mouse') scheduleClearHover(); });
  el.previewCard.addEventListener('click', function () {
    if (state.featuredId) openFromLens(state.featuredId);
  });

  /* ---------- 时间罗盘（移动端） ---------- */

  var dialDrag = null;

  el.timeDial.addEventListener('pointerdown', function (e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    stopCameraAnimation();
    dialDrag = { id: e.pointerId, startX: e.clientX, startCenter: state.lens.center };
    try { el.timeDial.setPointerCapture(e.pointerId); } catch (err) {}
    el.timeDial.classList.add('is-dragging');
    markInteracted();
    e.preventDefault();
  });
  el.timeDial.addEventListener('pointermove', function (e) {
    if (!dialDrag || e.pointerId !== dialDrag.id) return;
    var dx = e.clientX - dialDrag.startX;
    var c = dialDrag.startCenter - dx * (state.lens.span / 120);
    state.lens.center = clampCenter(c, state.lens.span);
    requestLensRender();
  });
  function endDialDrag(e) {
    if (!dialDrag || e.pointerId !== dialDrag.id) return;
    dialDrag = null;
    el.timeDial.classList.remove('is-dragging');
    try { el.timeDial.releasePointerCapture(e.pointerId); } catch (err) {}
  }
  el.timeDial.addEventListener('pointerup', endDialDrag);
  el.timeDial.addEventListener('pointercancel', endDialDrag);

  el.timeDial.addEventListener('keydown', function (e) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Home') animateCamera(DOMAIN_START + state.lens.span * 0.2, state.lens.span, 300);
    else if (e.key === 'End') animateCamera(DOMAIN_END - state.lens.span * 0.2, state.lens.span, 300);
    else {
      var dir = e.key === 'ArrowRight' ? 1 : -1;
      animateCamera(state.lens.center + dir * state.lens.span * 0.08, state.lens.span, 250);
    }
    markInteracted();
  });

  /* ---------- 路由：时间镜头 / 年表 / 单日显影 ---------- */

  function parseRoute() {
    var h = location.hash.replace(/^#\/?/, '');
    if (h === 'index') return { name: 'index' };
    if (h.indexOf('day/') === 0) return { name: 'detail', id: decodeURIComponent(h.slice(4)) };
    return { name: 'lens' };
  }

  function navigate(route) {
    var target = '#' + route;
    if (location.hash === target) applyRoute();
    else location.hash = target;
  }

  function goLens() {
    state.detailReturn = 'lens';
    navigate('/lens');
  }

  function goIndex() {
    state.pendingIndexScroll = null;
    navigate('/index');
  }

  function hideViews() {
    el.viewLens.hidden = true;
    el.viewIndex.hidden = true;
    el.viewDetail.hidden = true;
  }

  function setActiveNav(name) {
    for (var i = 0; i < navLinks.length; i++) {
      var match = navLinks[i].getAttribute('data-nav') === name;
      navLinks[i].classList.toggle('is-active', match);
      if (match) navLinks[i].setAttribute('aria-current', 'page');
      else navLinks[i].removeAttribute('aria-current');
    }
  }

  function scrollToTop() {
    try { window.scrollTo({ top: 0, left: 0, behavior: 'instant' }); }
    catch (err) { window.scrollTo(0, 0); }
  }

  function showLensView() {
    stopCameraAnimation();
    hideViews();
    el.viewLens.hidden = false;
    state.view = 'lens';
    state.detailId = null;
    el.body.setAttribute('data-view', 'lens');
    setActiveNav('lens');
    document.title = '余温 Afterglow · 把某一天留成一束光';
    scrollToTop();
    requestLensRender();
    window.setTimeout(requestLensRender, 80);
  }

  function showIndexView() {
    stopCameraAnimation();
    hideViews();
    el.viewIndex.hidden = false;
    state.view = 'index';
    state.detailId = null;
    el.body.setAttribute('data-view', 'index');
    setActiveNav('index');
    document.title = '年表 · 余温 Afterglow';
    if (state.pendingIndexScroll != null) {
      var restoreY = state.pendingIndexScroll;
      state.pendingIndexScroll = null;
      window.scrollTo(0, restoreY);
    } else {
      scrollToTop();
    }
  }

  function showDetailView(m) {
    stopCameraAnimation();
    hideViews();
    el.viewDetail.hidden = false;
    state.view = 'detail';
    state.detailId = m.id;
    el.body.setAttribute('data-view', 'detail');
    setActiveNav(state.detailReturn === 'index' ? 'index' : 'lens');
    populateDetail(m);
    document.title = m.title + ' · 余温 Afterglow';
    scrollToTop();
    el.viewDetail.classList.remove('is-developing');
    void el.viewDetail.offsetWidth;
    el.viewDetail.classList.add('is-developing');
    window.requestAnimationFrame(function () {
      window.requestAnimationFrame(function () {
        el.viewDetail.classList.remove('is-developing');
      });
    });
  }

  function applyRoute() {
    if (!state.unlocked) return;
    var route = parseRoute();
    if (route.name === 'detail') {
      var m = memoriesById[route.id];
      if (!m) {
        try { history.replaceState(null, '', '#/lens'); } catch (err) {}
        showLensView();
        return;
      }
      showDetailView(m);
    } else if (route.name === 'index') {
      showIndexView();
    } else {
      showLensView();
    }
  }

  function openFromLens(id) {
    var m = memoriesById[id];
    if (!m) return;
    state.hoverId = null;
    stopCameraAnimation();
    state.lens.center = clampCenter(m.ms, state.lens.span);
    state.detailReturn = 'lens';
    navigate('/day/' + encodeURIComponent(id));
  }

  function openEcho() {
    if (!echo) return;
    if (state.view === 'index') state.detailReturn = 'index';
    else if (state.view === 'lens') state.detailReturn = 'lens';
    navigate('/day/' + encodeURIComponent(echo.id));
  }

  function goBackFromDetail() {
    if (state.detailReturn === 'index') {
      state.pendingIndexScroll = state.indexScroll;
      navigate('/index');
    }
    else goLens();
  }

  /* ---------- 单日显影 ---------- */

  function populateDetail(m) {
    var p = parts(m.ms);
    var prev = memories[m.order - 2] || null;
    var next = memories[m.order] || null;
    var totalPhotos = m.secondImage ? 2 : 1;
    el.viewDetail.style.setProperty('--tint', m.palette[0]);

    var gallery = '';
    gallery += '<figure class="photo-main">';
    gallery += '<img src="' + imageOf(m) + '" alt="' + esc(m.title + '：' + m.photoCaption) + '" width="1600" height="1200" fetchpriority="high">';
    gallery += '<figcaption class="photo-caption"><span class="photo-caption-text"><span class="photo-caption-kicker">' + esc(m.photoMeta) + '</span><span class="photo-caption-title">' + esc(m.photoCaption) + '</span></span><span class="photo-count">01 <em>/</em> ' + pad2(totalPhotos) + '</span></figcaption>';
    gallery += '</figure>';
    if (m.secondImage) {
      gallery += '<figure class="photo-second">';
      gallery += '<img src="' + secondImageOf(m) + '" alt="' + esc(m.secondCaption) + '" width="1000" height="1200" loading="lazy">';
      gallery += '<figcaption><span class="second-meta">' + esc(m.secondMeta) + '</span><span class="second-title">' + esc(m.secondCaption) + '</span></figcaption>';
      gallery += '</figure>';
    }
    el.detailGallery.innerHTML = gallery;
    el.detailGallery.classList.toggle('no-second', !m.secondImage);

    var backLabel = state.detailReturn === 'index' ? '回到年表' : '回到时间镜头';
    var copy = '';
    copy += '<button class="detail-back" type="button" data-action="detail-back"><span aria-hidden="true">←</span>' + backLabel + '</button>';
    copy += '<div class="eyebrow detail-eyebrow"><span class="eyebrow-line"></span><span>MEMORY ' + pad2(m.order) + ' / ' + pad2(memories.length) + '</span><span class="detail-chapter">' + esc(m.chapter) + '</span></div>';
    copy += '<div class="date-lockup"><span class="date-day">' + pad2(p.d) + '</span><span class="date-rest"><span class="date-month">' + MONTHS_EN[p.m - 1] + ' <b>/</b> ' + p.y + '</span><span class="date-week">' + esc(m.weekday) + '</span></span></div>';
    copy += '<h1 class="detail-title">' + esc(m.title) + '</h1>';
    copy += '<p class="detail-lede">' + esc(m.lede) + '</p>';
    copy += '<div class="detail-prose">' + m.body.map(function (par) { return '<p>' + esc(par) + '</p>'; }).join('') + '</div>';
    copy += '<blockquote class="detail-quote">“' + esc(m.quote) + '”</blockquote>';
    copy += '<section class="detail-notes" aria-label="那天的小事"><header class="notes-head"><span class="notes-title">那天的小事</span><span class="notes-en">THREE LITTLE THINGS</span></header><ol class="notes-list">';
    copy += m.notes.map(function (n) { return '<li><time class="note-time">' + esc(n.time) + '</time><span class="note-text">' + esc(n.text) + '</span></li>'; }).join('');
    copy += '</ol></section>';
    copy += '<div class="detail-foot"><div class="detail-tags">' + m.tags.map(function (t) { return '<span class="detail-tag"># ' + esc(t) + '</span>'; }).join('') + '</div>';
    copy += '<div class="detail-palette" aria-label="那天的颜色"><span class="palette-label">那天的颜色</span>' + m.palette.map(function (c) { return '<span class="swatch" style="--c:' + c + '"></span>'; }).join('') + '</div></div>';
    copy += '<nav class="detail-nav" aria-label="相邻记忆">';
    copy += '<button class="detail-neighbor prev" type="button" data-neighbor="' + (prev ? prev.id : '') + '"' + (prev ? '' : ' disabled') + '><span>← 上一段</span><strong>' + (prev ? esc(prev.title) : '已经是起点') + '</strong></button>';
    copy += '<button class="detail-neighbor next" type="button" data-neighbor="' + (next ? next.id : '') + '"' + (next ? '' : ' disabled') + '><span>下一段 →</span><strong>' + (next ? esc(next.title) : '最近的记忆') + '</strong></button>';
    copy += '</nav>';
    copy += '<p class="detail-endnote">AFTERGLOW · PRIVATE TIME ARCHIVE</p>';
    el.detailCopy.innerHTML = copy;
  }

  /* ---------- 年表 ---------- */

  function renderIndex() {
    el.indexCount.textContent = String(memories.length);
    var groups = [];
    var current = null;
    for (var i = memories.length - 1; i >= 0; i--) {
      var m = memories[i];
      var y = parts(m.ms).y;
      if (!current || current.year !== y) {
        current = { year: y, items: [] };
        groups.push(current);
      }
      current.items.push(m);
    }

    var html = '';
    groups.forEach(function (g) {
      html += '<section class="year-group" aria-label="' + g.year + ' 年">';
      html += '<aside class="year-aside"><div class="year-sticky"><span class="year-number">' + g.year + '</span><span class="year-count">' + g.items.length + ' 段记忆</span><span class="year-dot" aria-hidden="true"></span></div></aside>';
      html += '<div class="index-rows">';
      g.items.forEach(function (m) {
        var mp = parts(m.ms);
        html += '<button class="index-row" type="button" data-index-mem="' + m.id + '" aria-label="显影：' + esc(m.date.replace(/-/g, '.')) + ' ' + esc(m.title) + '">';
        html += '<span class="index-datebox"><span class="index-day">' + pad2(mp.d) + '</span><span class="index-month"><span class="im-en">' + MONTHS_EN[mp.m - 1] + ' · </span><span class="im-cn">' + MONTHS_CN[mp.m - 1] + '</span></span></span>';
        html += '<span class="index-thumb"><img src="' + thumbOf(m) + '" alt="" width="760" height="570" loading="lazy" decoding="async"></span>';
        html += '<span class="index-copy"><span class="index-title">' + esc(m.title) + '</span><span class="index-excerpt">' + esc(m.lede) + '</span>';
        html += '<span class="index-tags">' + m.tags.map(function (t) { return '<span># ' + esc(t) + '</span>'; }).join('') + '</span></span>';
        html += '<span class="index-arrow" aria-hidden="true">↗</span>';
        html += '</button>';
      });
      html += '</div></section>';
    });
    html += '<p class="index-end"><i aria-hidden="true"></i><span>故事还在继续</span><i aria-hidden="true"></i></p>';
    el.indexList.innerHTML = html;
  }

  /* ---------- 今日回声与私有 UI 初始化 ---------- */

  function renderEchoUI() {
    if (!echo) {
      el.echoTicket.hidden = true;
      el.mobileEchoBtn.hidden = true;
      return;
    }
    el.echoTicket.innerHTML = '<span class="echo-thumb"><img src="' + thumbOf(echo) + '" alt="" width="760" height="570" decoding="async"></span>' +
      '<span class="echo-copy"><span class="echo-kicker">今日回声<i></i>' + dotSlash(echo.ms) + '</span><span class="echo-title">' + esc(echo.title) + '</span><span class="echo-sub">' + echoLabel + ' · 点开这段记忆</span></span>' +
      '<span class="echo-arrow" aria-hidden="true">↗</span>';
  }

  function preloadThumbs() {
    memories.forEach(function (m) {
      var im = new Image();
      im.decoding = 'async';
      im.src = thumbOf(m);
    });
  }

  function hydratePrivateUI() {
    if (state.hydrated) return;
    state.hydrated = true;
    createDots();
    renderIndex();
    renderEchoUI();
    window.setTimeout(preloadThumbs, 100);
  }

  /* ---------- 门厅：解锁与锁定 ---------- */

  function unlockApp(options) {
    options = options || {};
    if (state.unlocked) return;
    state.unlocked = true;
    try { sessionStorage.setItem('afterglow-unlocked', '1'); } catch (err) {}
    el.body.classList.remove('is-locked');
    el.app.inert = false;
    el.app.removeAttribute('inert');
    el.app.setAttribute('aria-hidden', 'false');
    if (options.immediate) {
      el.gate.hidden = true;
      el.gate.classList.remove('is-leaving');
    } else {
      el.gate.classList.add('is-leaving');
      window.setTimeout(function () { if (state.unlocked) el.gate.hidden = true; }, 760);
    }
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    applyRoute();
    if (!options.quiet) showToast(options.toast || '已在本机解锁 · 演示模式', 2200);
  }

  function lockApp() {
    if (!state.unlocked) return;
    state.unlocked = false;
    stopCameraAnimation();
    try { sessionStorage.removeItem('afterglow-unlocked'); } catch (err) {}
    el.gate.hidden = false;
    el.gate.classList.remove('is-leaving');
    el.app.inert = true;
    el.app.setAttribute('inert', '');
    el.app.setAttribute('aria-hidden', 'true');
    el.body.classList.add('is-locked');
    el.passphrase.value = '';
    el.passphrase.type = 'password';
    el.passToggle.textContent = '显示';
    el.passToggle.setAttribute('aria-label', '显示主口令');
    el.gateError.textContent = '';
    window.setTimeout(function () { try { el.passphrase.focus({ preventScroll: true }); } catch (err) {} }, 60);
  }

  function clearGateError() {
    if (el.gateError.textContent) el.gateError.textContent = '';
  }

  el.unlockForm.addEventListener('submit', function (e) {
    e.preventDefault();
    var value = el.passphrase.value.trim();
    if (!value) {
      el.gateError.textContent = '先写下主口令，才能回到你的时间。';
      el.passphrase.focus();
      return;
    }
    clearGateError();
    unlockApp({ quiet: false, toast: '已在本机解锁 · 演示模式' });
  });

  el.passphrase.addEventListener('input', clearGateError);
  el.passToggle.addEventListener('click', function () {
    var isText = el.passphrase.type === 'text';
    el.passphrase.type = isText ? 'password' : 'text';
    el.passToggle.textContent = isText ? '显示' : '隐藏';
    el.passToggle.setAttribute('aria-label', isText ? '显示主口令' : '隐藏主口令');
    try { el.passphrase.focus({ preventScroll: true }); } catch (err) {}
  });
  el.demoEnter.addEventListener('click', function () {
    clearGateError();
    unlockApp({ quiet: false, toast: '已用演示密钥解锁 · 开始漫游' });
  });

  /* ---------- 顶栏、控件与导航事件 ---------- */

  el.brandHome.addEventListener('click', goLens);
  el.lockBtn.addEventListener('click', lockApp);
  el.themeToggle.addEventListener('click', function () {
    applyTheme(state.theme === 'night' ? 'dawn' : 'night', true, true);
  });

  for (var nl = 0; nl < navLinks.length; nl++) {
    (function (link) {
      link.addEventListener('click', function () {
        if (link.getAttribute('data-action') === 'echo') openEcho();
        else if (link.getAttribute('data-nav') === 'index') goIndex();
        else goLens();
      });
    })(navLinks[nl]);
  }

  el.mobileEchoBtn.addEventListener('click', openEcho);
  el.mobileIndexBtn.addEventListener('click', goIndex);
  el.echoTicket.addEventListener('click', openEcho);

  for (var sb = 0; sb < scaleButtons.length; sb++) {
    (function (btn) {
      btn.addEventListener('click', function () { goScale(btn.getAttribute('data-scale')); });
    })(scaleButtons[sb]);
  }

  el.zoomIn.addEventListener('click', function () { zoomFromCenter(0.72); });
  el.zoomOut.addEventListener('click', function () { zoomFromCenter(1.38); });
  el.todayBtn.addEventListener('click', goToday);
  el.mobileToday.addEventListener('click', goToday);

  el.indexList.addEventListener('click', function (e) {
    var row = e.target.closest ? e.target.closest('[data-index-mem]') : null;
    if (!row) return;
    state.indexScroll = window.scrollY;
    state.detailReturn = 'index';
    navigate('/day/' + encodeURIComponent(row.getAttribute('data-index-mem')));
  });

  el.viewDetail.addEventListener('click', function (e) {
    var back = e.target.closest ? e.target.closest('[data-action="detail-back"]') : null;
    if (back) { goBackFromDetail(); return; }
    var neighbor = e.target.closest ? e.target.closest('[data-neighbor]') : null;
    if (neighbor && !neighbor.disabled) {
      var id = neighbor.getAttribute('data-neighbor');
      if (id) navigate('/day/' + encodeURIComponent(id));
    }
  });

  window.addEventListener('hashchange', function () {
    if (state.unlocked) applyRoute();
  });

  window.addEventListener('keydown', function (e) {
    if (!state.unlocked) return;
    if (e.key === 'Escape' && state.view === 'detail') {
      e.preventDefault();
      goBackFromDetail();
      return;
    }
    if (state.view !== 'lens') return;
    if (e.target && e.target.closest && e.target.closest('input, textarea, select, button, a, [contenteditable="true"]')) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      animateCamera(state.lens.center + (e.key === 'ArrowRight' ? 1 : -1) * state.lens.span * 0.08, state.lens.span, 260);
      markInteracted();
    } else if (e.key === 'ArrowUp' || e.key === '+' || e.key === '=') {
      e.preventDefault();
      zoomFromCenter(0.78);
    } else if (e.key === 'ArrowDown' || e.key === '-' || e.key === '_') {
      e.preventDefault();
      zoomFromCenter(1.28);
    }
  });

  window.addEventListener('resize', function () {
    resizeDust();
    if (prefersReduced.matches) drawDust(0);
    if (state.unlocked && state.view === 'lens') requestLensRender();
  });

  /* ---------- 启动 ---------- */

  /* 原型调试入口：仅用于本地验收，不参与页面渲染 */
  window.AFTERGLOW_DEBUG = {
    snapshot: function () {
      return { center: new Date(state.lens.center).toISOString(), span: state.lens.span, hoverId: state.hoverId, featuredId: state.featuredId, view: state.view, pointers: lensPointers.size, gesture: lensGesture && lensGesture.type };
    }
  };

  function init() {
    initTheme();
    resizeDust();
    kickDust();
    hydratePrivateUI();

    var params = new URLSearchParams(location.search);
    var autoDemo = params.get('demo') === '1';
    var remembered = false;
    try { remembered = sessionStorage.getItem('afterglow-unlocked') === '1'; } catch (err) {}

    if (!location.hash) {
      try { history.replaceState(null, '', '#/lens'); } catch (err) {}
    }

    if (autoDemo || remembered) {
      unlockApp({ immediate: true, quiet: true });
    }
  }

  init();
})();
