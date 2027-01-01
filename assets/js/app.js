(function () {
  'use strict';

  /* ========================================================================
     余温 Afterglow · V2
     - ?demo=1：打开公开演示，使用 data.js 里的明文样例（只读浏览）。
     - 普通入口：在本机创建 / 解锁真实加密的密文库（vault.js + IndexedDB）。
       上传工作台（studio.js）把多张照片去 EXIF、缩放，再与文字一起 AES-GCM 加密。
     ======================================================================== */

  var DATA = Array.isArray(window.AFTERGLOW_DATA) ? window.AFTERGLOW_DATA : [];
  var DEMO_MODE = new URLSearchParams(location.search).get('demo') === '1';
  var DAY = 86400000;
  var NOW_DATE = new Date();
  var TODAY_STR = NOW_DATE.getFullYear() + '-' + pad2(NOW_DATE.getMonth() + 1) + '-' + pad2(NOW_DATE.getDate());
  var TODAY = parseDay(TODAY_STR);
  var BASE_DOMAIN_START = parseDay('2023-01-01');
  var DOMAIN_START = BASE_DOMAIN_START;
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
  var CLOUD_OWNER = 'yun-ai-base';
  var CLOUD_REPO = 'afterglow-vault';
  var CLOUD_FILE = 'vault.json';
  var CLOUD_BRANCH = 'main';
  var CLOUD_API = 'https://api.github.com';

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

  /* ---------- 记忆数据（演示模式或本机密文库） ---------- */

  var memories = [];
  var memoriesById = Object.create(null);
  var trashedMemories = [];
  var capsuleMemories = [];
  var echo = null;
  var echoLabel = '';
  var echoMatches = [];

  function rebuildMemories(rawList) {
    memories = (rawList || []).map(function (item) {
      var ms = parseDay(item.date);
      var m = Object.assign({}, item, { ms: ms, weekday: WEEKDAYS[new Date(ms).getUTCDay()] });
      if (!m.palette || !m.palette.length) m.palette = ['#e8ae64', '#7f9e90', '#203a33'];
      if (!m.tags) m.tags = [];
      if (!m.notes) m.notes = [];
      if (!m.body) m.body = [];
      return m;
    }).sort(function (a, b) { return a.ms - b.ms; });

    memories.forEach(function (m, i) {
      m.order = i + 1;
      m.tilt = TILTS[i % TILTS.length];
    });

    memoriesById = Object.create(null);
    memories.forEach(function (m) { memoriesById[m.id] = m; });

    DOMAIN_START = BASE_DOMAIN_START;
    DOMAIN_END = TODAY;
    if (memories.length) {
      DOMAIN_START = Math.min(DOMAIN_START, memories[0].ms - 180 * DAY);
      /* 若收下了未来日期的日子（不是时间胶囊），让时间镜头也能滑到它，而不是把它留在域外看不见 */
      var latestMs = memories[memories.length - 1].ms;
      if (latestMs > TODAY) DOMAIN_END = latestMs + 5 * DAY;
    }

    var tparts = parts(TODAY);
    echoMatches = memories.filter(function (m) {
      var p = parts(m.ms);
      return p.m === tparts.m && p.d === tparts.d && p.y < tparts.y;
    }).sort(function (a, b) { return b.ms - a.ms; });
    var onThisDay = echoMatches[0] || null;

    echoLabel = '';
    if (onThisDay) {
      echo = onThisDay;
      var diffYears = tparts.y - parts(echo.ms).y;
      echoLabel = diffYears === 1 ? '去年今日' : diffYears + ' 年前';
    } else if (memories.length) {
      echo = memories[memories.length - 1];
      echoLabel = '最近收下的一段';
    } else {
      echo = null;
    }
  }

  rebuildMemories(DEMO_MODE ? DATA : []);

  function thumbOf(m) { return m.coverThumb || ('assets/img/' + m.image + '-thumb.webp'); }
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
    dust: byId('dust'),
    unlockTitle: byId('unlockTitle'),
    unlockDesc: byId('unlockDesc'),
    gateStateText: byId('gateStateText'),
    passLabel: byId('passLabel'),
    passphraseConfirm: byId('passphraseConfirm'),
    confirmWrap: byId('confirmWrap'),
    gateHint: byId('gateHint'),
    unlockSubmit: byId('unlockSubmit'),
    unlockSubmitLabel: byId('unlockSubmitLabel'),
    recoverLink: byId('recoverLink'),
    prototypeNote: byId('prototypeNote'),
    viewStudio: byId('viewStudio'),
    studioBtn: byId('studioBtn'),
    cloudBtn: byId('cloudBtn'),
    cloudModal: byId('cloudModal'),
    cloudClose: byId('cloudClose'),
    cloudToken: byId('cloudToken'),
    cloudConnect: byId('cloudConnect'),
    cloudUnconnected: byId('cloudUnconnected'),
    cloudConnected: byId('cloudConnected'),
    cloudStateLabel: byId('cloudStateLabel'),
    cloudAccountLine: byId('cloudAccountLine'),
    cloudLastSync: byId('cloudLastSync'),
    cloudBackup: byId('cloudBackup'),
    cloudRestore: byId('cloudRestore'),
    cloudDisconnect: byId('cloudDisconnect'),
    cloudStatus: byId('cloudStatus'),
    cloudExportFile: byId('cloudExportFile'),
    cloudImportFile: byId('cloudImportFile'),
    cloudImportInput: byId('cloudImportInput'),
    cloudRestoreLink: byId('cloudRestoreLink'),
    trashModal: byId('trashModal'),
    trashClose: byId('trashClose'),
    trashList: byId('trashList'),
    trashEmpty: byId('trashEmpty'),
    trashBtn: byId('trashBtn'),
    trashCount: byId('trashCount'),
    bookBtn: byId('bookBtn'),
    capsuleBtn: byId('capsuleBtn'),
    capsuleCount: byId('capsuleCount'),
    capsuleModal: byId('capsuleModal'),
    capsuleClose: byId('capsuleClose'),
    capsuleList: byId('capsuleList'),
    capsuleEmpty: byId('capsuleEmpty'),
    echoModal: byId('echoModal'),
    echoClose: byId('echoClose'),
    echoList: byId('echoList'),
    echoSummary: byId('echoSummary'),
    echoRandom: byId('echoRandom'),
    bookModal: byId('bookModal'),
    bookClose: byId('bookClose'),
    bookYear: byId('bookYear'),
    bookPlay: byId('bookPlay'),
    bookPrint: byId('bookPrint'),
    bookPages: byId('bookPages'),
    searchBtn: byId('searchBtn'),
    searchLayer: byId('searchLayer'),
    searchClose: byId('searchClose'),
    searchInput: byId('searchInput'),
    searchSummary: byId('searchSummary'),
    searchResults: byId('searchResults'),
    searchPanel: $('.search-panel'),
    lightbox: byId('lightbox'),
    lbClose: byId('lbClose'),
    lbPrev: byId('lbPrev'),
    lbNext: byId('lbNext'),
    lbImage: byId('lbImage'),
    lbCaption: byId('lbCaption'),
    lbCounter: byId('lbCounter'),
    recoveryModal: byId('recoveryModal'),
    recoveryKeyText: byId('recoveryKeyText'),
    recoveryCopy: byId('recoveryCopy'),
    recoveryDownload: byId('recoveryDownload'),
    recoverySaved: byId('recoverySaved'),
    recoveryContinue: byId('recoveryContinue'),
    settingsBtn: byId('settingsBtn'),
    settingsModal: byId('settingsModal'),
    settingsClose: byId('settingsClose'),
    settingsCard: byId('settingsModal') ? byId('settingsModal').querySelector('.settings-card') : null,
    setIdle: byId('setIdle'),
    setHidden: byId('setHidden'),
    setPassForm: byId('setPassForm'),
    setOldPass: byId('setOldPass'),
    setNewPass: byId('setNewPass'),
    setNewConfirm: byId('setNewConfirm'),
    setStrength: byId('setStrength'),
    setPassStatus: byId('setPassStatus'),
    setPassSubmit: byId('setPassSubmit'),
    setNewRecovery: byId('setNewRecovery'),
    setRecoveryKey: byId('setRecoveryKey'),
    setRecoveryCopy: byId('setRecoveryCopy'),
    setRecoveryDownload: byId('setRecoveryDownload'),
    setRecoveryAck: byId('setRecoveryAck'),
    setRecoveryDone: byId('setRecoveryDone'),
    setStorageText: byId('setStorageText'),
    setPersistBtn: byId('setPersistBtn'),
    setPersistStatus: byId('setPersistStatus'),
    setBackupText: byId('setBackupText'),
    setPlainPass: byId('setPlainPass'),
    setPlainExport: byId('setPlainExport'),
    setPlainStatus: byId('setPlainStatus'),
    idleWarn: byId('idleWarn'),
    idleWarnText: byId('idleWarnText'),
    idleCancel: byId('idleCancel'),
    searchFilters: byId('searchFilters'),
    indexFilterBar: byId('indexFilterBar'),
    indexBackupHint: byId('indexBackupHint'),
    gateStrength: byId('gateStrength'),
    cloudConflict: byId('cloudConflict'),
    cloudConflictText: byId('cloudConflictText'),
    cloudConflictRestore: byId('cloudConflictRestore'),
    cloudConflictOverwrite: byId('cloudConflictOverwrite')
  };

  var navLinks = $$('.nav-link');
  var scaleButtons = $$('.scale-btn');
  var dotButtons = Object.create(null);

  /* ---------- 全局状态 ---------- */

  var state = {
    unlocked: false,
    hydrated: false,
    mode: DEMO_MODE ? 'demo' : 'vault',
    vaultKey: null,
    vaultConfig: null,
    vaultBusy: false,
    vaultLoaded: false,
    gateMode: 'unlock',
    pendingVault: null,
    pendingRecoveryKey: null,
    pendingRekey: null,
    searchOpen: false,
    searchReturnFocus: null,
    studioReturn: '/lens',
    pendingStudioEdit: null,
    trashOpen: false,
    trashReturnFocus: null,
    capsuleOpen: false,
    capsuleReturnFocus: null,
    echoOpen: false,
    echoReturnFocus: null,
    bookOpen: false,
    bookReturnFocus: null,
    pendingSharedFiles: null,
    lastStudioWasEdit: false,
    cloud: null,
    cloudOpen: false,
    cloudBusy: false,
    cloudReturnFocus: null,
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
    lastLiveText: '',
    settingsOpen: false,
    settingsReturnFocus: null,
    settingsNewRecoveryKey: '',
    settingsRecoveryPending: false,
    settingsPassBusy: false,
    plainExportBusy: false,
    cloudConflict: false,
    searchFilter: { year: '', tag: '', weather: '' },
    indexSort: 'desc',
    indexTag: '',
    locking: false
  };

  var prefersReduced = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

  /* ---------- 主题 ---------- */

  /* 场景音乐：跟随当前视图切换语气（music.js 未加载时静默跳过） */
  function syncMusicScene(name) {
    if (window.AfterglowMusic) {
      try { window.AfterglowMusic.setScene(name); } catch (err) {}
    }
  }

  function applyTheme(theme, persist, announce) {
    state.theme = theme;
    el.html.setAttribute('data-theme', theme);
    if (window.AfterglowMusic) {
      try { window.AfterglowMusic.setTheme(theme); } catch (err) {}
    }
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
      '<img src="' + esc(thumbOf(m)) + '" alt="" width="760" height="570" decoding="async">',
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
    if (h === 'studio') return { name: 'studio' };
    if (h.indexOf('day/') === 0) return { name: 'detail', id: decodeURIComponent(h.slice(4)) };
    return { name: 'lens' };
  }

  async function navigate(route) {
    if (state.view === 'studio' && route !== '/studio' && window.AfterglowStudio) {
      if (window.AfterglowStudio.hasUnsaved()) {
        if (!window.confirm('工作台里的内容还没有保存成记忆。离开后会保留为加密草稿，之后回到工作台可以继续。确定离开吗？')) return;
        try { await window.AfterglowStudio.preserveDraft(); } catch (err) {}
      }
      window.AfterglowStudio.close({ keepDraft: true });
    }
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
    if (el.viewStudio) el.viewStudio.hidden = true;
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
    syncMusicScene('lens');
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
    syncMusicScene('index');
    setActiveNav('index');
    document.title = '年表 · 余温 Afterglow';
    if (typeof updateBackupHint === 'function') updateBackupHint();
    if (state.pendingIndexScroll != null) {
      var restoreY = state.pendingIndexScroll;
      state.pendingIndexScroll = null;
      window.scrollTo(0, restoreY);
    } else {
      scrollToTop();
    }
  }

  function showStudioView() {
    if (DEMO_MODE || !state.vaultKey) {
      showToast('公开演示是只读的。回到门厅创建自己的密文库后，就可以上传照片。', 3200);
      try { history.replaceState(null, '', '#/lens'); } catch (err) {}
      showLensView();
      return;
    }
    stopCameraAnimation();
    hideViews();
    el.viewStudio.hidden = false;
    state.view = 'studio';
    state.detailId = null;
    el.body.setAttribute('data-view', 'studio');
    syncMusicScene('studio');
    setActiveNav('');
    document.title = '工作台 · 余温 Afterglow';
    scrollToTop();
    if (window.AfterglowStudio) {
      if (state.pendingStudioEdit) {
        var pendingEdit = state.pendingStudioEdit;
        state.pendingStudioEdit = null;
        window.AfterglowStudio.openEdit(pendingEdit);
      } else {
        window.AfterglowStudio.open();
      }
      if (state.pendingSharedFiles && state.pendingSharedFiles.length) {
        var sharedFiles = state.pendingSharedFiles;
        state.pendingSharedFiles = null;
        window.setTimeout(function () { if (window.AfterglowStudio.addFiles) window.AfterglowStudio.addFiles(sharedFiles); }, 180);
      }
    }
  }

  function showDetailView(m) {
    stopCameraAnimation();
    hideViews();
    el.viewDetail.hidden = false;
    state.view = 'detail';
    state.detailId = m.id;
    el.body.setAttribute('data-view', 'detail');
    syncMusicScene('detail');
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

  async function applyRoute() {
    if (!state.unlocked) return;
    var route = parseRoute();
    if (route.name !== 'studio' && window.AfterglowStudio && window.AfterglowStudio.isActive && window.AfterglowStudio.isActive()) {
      /* 浏览器前进/后退等绕过 navigate() 的离开路径：同样先落加密草稿再收工作台。 */
      if (window.AfterglowStudio.hasUnsaved && window.AfterglowStudio.hasUnsaved()) {
        try { await window.AfterglowStudio.preserveDraft(); } catch (err) {}
      }
      if (!state.unlocked) return;
      window.AfterglowStudio.close({ keepDraft: true });
    }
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
    } else if (route.name === 'studio') {
      showStudioView();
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

  function renderEchoList() {
    var tp = parts(TODAY);
    el.echoSummary.textContent = echoMatches.length
      ? ('今天是 ' + tp.m + ' 月 ' + tp.d + ' 日，以前的这一天留下过 ' + echoMatches.length + ' 次回声。')
      : '今天没有旧日的回声。可以随机回到任何一天，再看看它。';
    var html = '';
    echoMatches.forEach(function (m) {
      var y = parts(m.ms).y;
      html += '<button class="echo-result" type="button" data-echo-id="' + esc(m.id) + '"><span class="echo-year">' + y + '</span><span class="echo-copy"><strong>' + esc(m.title) + '</strong><small>' + y + ' · ' + esc(m.chapter || '日常 · 某一页') + ' · ' + esc(m.lede || '') + '</small></span><span class="echo-arrow" aria-hidden="true">↗</span></button>';
    });
    if (!html) html = '<p class="echo-none">还没有旧日的回声。也许可以从随机的一天开始重游。</p>';
    el.echoList.innerHTML = html;
  }

  function openEcho() {
    if (!state.unlocked) return;
    if (state.view === 'studio') { showToast('先保存或取消这一天的编辑，再打开今日回声。', 2400); return; }
    state.echoOpen = true;
    state.echoReturnFocus = document.activeElement;
    el.echoModal.hidden = false;
    el.body.classList.add('is-echo-open');
    renderEchoList();
    openLayer(el.echoModal, { initialFocus: el.echoModal.querySelector('.echo-card') });
    window.setTimeout(function () { try { el.echoRandom.focus(); } catch (err) {} }, 40);
  }

  function closeEcho() {
    closeLayer(el.echoModal);
    if (!state.echoOpen) { el.echoModal.hidden = true; el.body.classList.remove('is-echo-open'); return; }
    state.echoOpen = false;
    el.echoModal.hidden = true;
    el.body.classList.remove('is-echo-open');
    var back = state.echoReturnFocus; state.echoReturnFocus = null;
    if (back && back.focus) { try { back.focus({ preventScroll: true }); } catch (err) {} }
  }

  function openRandomMemory() {
    if (!memories.length) return;
    var m = memories[Math.floor(Math.random() * memories.length)];
    state.detailReturn = state.view === 'index' ? 'index' : 'lens';
    closeEcho();
    navigate('/day/' + encodeURIComponent(m.id));
  }

  function renderBook(year) {
    var list = memories.filter(function (m) { return parts(m.ms).y === Number(year); }).sort(function (a, b) { return a.ms - b.ms; });
    var photoCount = 0;
    list.forEach(function (m) { photoCount += m.photos ? m.photos.length : (m.secondImage ? 2 : 1); });
    var tagCounts = {};
    var monthCounts = {};
    var placeCounts = {};
    var weatherCounts = {};
    list.forEach(function (m) {
      (m.tags || []).forEach(function (tag) { tagCounts[tag] = (tagCounts[tag] || 0) + 1; });
      var mp = parts(m.ms);
      monthCounts[mp.m] = (monthCounts[mp.m] || 0) + 1;
      if (m.place) { var pl = String(m.place).trim(); if (pl) placeCounts[pl] = (placeCounts[pl] || 0) + 1; }
      if (m.weather) weatherCounts[m.weather] = (weatherCounts[m.weather] || 0) + 1;
    });
    var topTags = Object.keys(tagCounts).sort(function (a, b) { return tagCounts[b] - tagCounts[a]; }).slice(0, 4);
    var topMonths = Object.keys(monthCounts).sort(function (a, b) { return monthCounts[b] - monthCounts[a]; }).slice(0, 2);
    var topPlaces = Object.keys(placeCounts).sort(function (a, b) { return placeCounts[b] - placeCounts[a]; }).slice(0, 3);
    var topWeather = Object.keys(weatherCounts).sort(function (a, b) { return weatherCounts[b] - weatherCounts[a]; }).slice(0, 2);
    var monthLabel = topMonths.map(function (k) { return MONTHS_CN[Number(k) - 1]; }).join('、') || '—';
    var placeLabel = topPlaces.map(function (k) { return k + ' ×' + placeCounts[k]; }).join(' · ') || '—';
    var weatherLabel = topWeather.map(function (k) { return (window.AfterglowMood ? AfterglowMood.label(k) : k) + ' ×' + weatherCounts[k]; }).join(' · ') || '—';
    var statsHtml = '<div class="book-stats" aria-label="' + year + ' 年回顾">' +
      '<div class="book-stat"><span class="book-stat-num">' + list.length + '</span><span class="book-stat-cap">记下的日子</span></div>' +
      '<div class="book-stat"><span class="book-stat-num">' + photoCount + '</span><span class="book-stat-cap">收下的照片</span></div>' +
      '<div class="book-stat"><span class="book-stat-num book-stat-num--text">' + esc(monthLabel) + '</span><span class="book-stat-cap">最常出现的月份</span></div>' +
      '<div class="book-stat"><span class="book-stat-num book-stat-num--text">' + esc(placeLabel) + '</span><span class="book-stat-cap">去过的地方</span></div>' +
      '<div class="book-stat book-stat--wide"><span class="book-stat-num book-stat-num--text">' + esc(weatherLabel) + '</span><span class="book-stat-cap">那年的天气</span></div>' +
      '</div>';
    var html = '<div class="book-cover"><div class="eyebrow"><span class="eyebrow-line"></span>AFTERGLOW · YEAR BOOK</div><h3>' + year + ' · 余温小书</h3><p>有些日子已经走远，但光还留在这里。</p><div class="book-meta"><span>' + list.length + ' 段记忆</span><span>' + photoCount + ' 张照片</span><span>把这一天，留成一束光。</span></div></div>' + statsHtml;
    list.forEach(function (m) {
      var p = parts(m.ms);
      html += '<article class="book-page"><div class="book-page-date">' + p.y + ' · ' + pad2(p.m) + ' · ' + pad2(p.d) + '　' + esc(m.chapter || '日常 · 某一页') + '</div><h3>' + esc(m.title) + '</h3>';
      if (m.lede) html += '<p class="book-page-lede">' + esc(m.lede) + '</p>';
      var imgs = '';
      if (m.photos && m.photos.length) {
        m.photos.slice(0, 6).forEach(function (ph) { if (ph.src) imgs += '<img src="' + esc(ph.src) + '" alt="' + esc(ph.caption || m.title) + '">'; });
      } else if (m.image) {
        imgs += '<img src="' + esc(imageOf(m)) + '" alt="">';
        if (m.secondImage) imgs += '<img src="' + esc(secondImageOf(m)) + '" alt="">';
      }
      if (imgs) html += '<div class="book-page-photos">' + imgs + '</div>';
      html += '</article>';
    });
    if (topTags.length) html += '<p class="book-end">这一年常常写：' + topTags.map(function (x) { return '#' + esc(x); }).join('　') + '<br>故事还在继续。</p>';
    else html += '<p class="book-end">故事还在继续。</p>';
    el.bookPages.innerHTML = html;
  }

  function openBook() {
    if (!state.unlocked) return;
    if (!memories.length) { showToast('年表还是空的，先收下一段记忆吧。', 2300); return; }
    state.bookOpen = true;
    state.bookReturnFocus = document.activeElement;
    var years = [];
    memories.forEach(function (m) { var y = parts(m.ms).y; if (years.indexOf(y) < 0) years.push(y); });
    years.sort(function (a, b) { return b - a; });
    el.bookYear.innerHTML = years.map(function (y) { return '<option value="' + y + '">' + y + '</option>'; }).join('');
    el.bookYear.value = String(years[0]);
    el.bookModal.hidden = false;
    el.body.classList.add('is-book-open');
    renderBook(years[0]);
    openLayer(el.bookModal, { initialFocus: el.bookModal.querySelector('.book-card') });
    window.setTimeout(function () { try { el.bookYear.focus(); } catch (err) {} }, 40);
  }

  function closeBook() {
    closeLayer(el.bookModal);
    if (state.bookOpen) {
      state.bookOpen = false;
      var back = state.bookReturnFocus; state.bookReturnFocus = null;
      el.bookModal.hidden = true;
      el.body.classList.remove('is-book-open');
      if (back && back.focus) { try { back.focus({ preventScroll: true }); } catch (err) {} }
    } else {
      el.bookModal.hidden = true;
      el.body.classList.remove('is-book-open');
    }
  }

  function playBook() {
    var year = Number(el.bookYear.value);
    var photos = [];
    memories.forEach(function (m) {
      if (parts(m.ms).y !== year) return;
      if (m.photos && m.photos.length) {
        m.photos.forEach(function (p, i) { if (p.src) photos.push({ src: p.src, thumb: p.thumb, caption: p.caption || m.title, alt: p.alt || (m.title + ' · 第 ' + (i + 1) + ' 张') }); });
      } else if (m.image) {
        photos.push({ src: imageOf(m), caption: m.title, alt: m.title });
        if (m.secondImage) photos.push({ src: secondImageOf(m), caption: m.caption || m.title, alt: m.title });
      }
    });
    if (!photos.length) { showToast('这一年还没有照片可以放映。', 2200); return; }
    startSlideshow(photos, 0);
  }

  function readShareInbox() {
    return new Promise(function (resolve) {
      try {
        var req = window.indexedDB.open('afterglow_share_inbox', 1);
        req.onupgradeneeded = function () { if (!req.result.objectStoreNames.contains('inbox')) req.result.createObjectStore('inbox'); };
        req.onerror = function () { resolve([]); };
        req.onsuccess = function () {
          var db = req.result;
          if (!db.objectStoreNames.contains('inbox')) { db.close(); resolve([]); return; }
          try {
            var tx = db.transaction('inbox', 'readwrite');
            var store = tx.objectStore('inbox');
            var get = store.get('pending');
            get.onsuccess = function () { var v = get.result; store.delete('pending'); };
            tx.oncomplete = function () { db.close(); resolve(get.result && get.result.files ? Array.prototype.slice.call(get.result.files) : []); };
            tx.onerror = function () { db.close(); resolve([]); };
          } catch (err) { db.close(); resolve([]); }
        };
      } catch (err) { resolve([]); }
    });
  }

  async function maybeHandleShareInbox() {
    if (DEMO_MODE || !state.unlocked || state.view === 'studio') return;
    var files = await readShareInbox();
    if (!files.length) return;
    state.studioReturn = '/lens';
    state.pendingSharedFiles = files;
    navigate('/studio');
  }

  function goBackFromDetail() {
    if (state.detailReturn === 'index') {
      state.pendingIndexScroll = state.indexScroll;
      navigate('/index');
    }
    else goLens();
  }

  /* ---------- 单日显影 ---------- */

  function updateGalleryArrows(root) {
    if (!root) return;
    var wraps = root.querySelectorAll('.gf-wrap');
    for (var i = 0; i < wraps.length; i++) {
      var wrap = wraps[i];
      var track = wrap.querySelector('.gf-track');
      var prev = wrap.querySelector('.gf-prev');
      var next = wrap.querySelector('.gf-next');
      if (!track) continue;
      if (prev) prev.disabled = track.scrollLeft <= 2;
      if (next) next.disabled = track.scrollLeft + track.clientWidth >= track.scrollWidth - 2;
    }
  }

  function populateDetailV2(m) {
    var p = parts(m.ms);
    var prev = memories[m.order - 2] || null;
    var next = memories[m.order] || null;
    var photos = m.photos || [];
    var count = photos.length;
    el.viewDetail.style.setProperty('--tint', (m.palette && m.palette[0]) || '#e8ae64');
    el.detailGallery.classList.add('has-gallery');
    el.detailGallery.classList.add('no-second');
    var info = window.AfterglowGallery.layoutName(m.layout, count);
    var gallery = '<div class="gallery-meta"><span><b>' + pad2(count) + '</b> 张照片</span><span>' + esc(info.name) + ' · ' + esc(info.en) + '</span></div>';
    gallery += window.AfterglowGallery.render(m, { preview: false });
    el.detailGallery.innerHTML = gallery;
    window.requestAnimationFrame(function () { updateGalleryArrows(el.detailGallery); });

    var backLabel = state.detailReturn === 'index' ? '回到年表' : '回到时间镜头';
    var copy = '';
    copy += '<button class="detail-back" type="button" data-action="detail-back"><span aria-hidden="true">←</span>' + backLabel + '</button>';
    copy += '<div class="eyebrow detail-eyebrow"><span class="eyebrow-line"></span><span>MEMORY ' + pad2(m.order) + ' / ' + pad2(memories.length) + '</span><span class="detail-chapter">' + esc(m.chapter || '日常 · 某一页') + '</span></div>';
    copy += '<div class="date-lockup"><span class="date-day">' + pad2(p.d) + '</span><span class="date-rest"><span class="date-month">' + MONTHS_EN[p.m - 1] + ' <b>/</b> ' + p.y + '</span><span class="date-week">' + esc(m.weekday) + '</span></span></div>';
    copy += '<h1 class="detail-title">' + esc(m.title) + '</h1>';
    if (m.lede) copy += '<p class="detail-lede">' + esc(m.lede) + '</p>';
    if (m.weather || m.place) {
      copy += '<div class="detail-atmosphere">';
      if (m.weather && window.AfterglowMood && window.AfterglowMood.get(m.weather)) copy += '<span class="detail-weather">' + window.AfterglowMood.svg(m.weather, 'weather-icon') + esc(window.AfterglowMood.label(m.weather)) + '</span>';
      if (m.place) copy += '<span class="detail-place"><svg class="place-pin" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s7-6.3 7-12a7 7 0 1 0-14 0c0 5.7 7 12 7 12Z"/><circle cx="12" cy="9" r="2.3"/></svg>' + esc(m.place) + '</span>';
      copy += '</div>';
    }
    if (m.body && m.body.length) copy += '<div class="detail-prose">' + m.body.map(function (par) { return '<p>' + esc(par) + '</p>'; }).join('') + '</div>';
    if (m.quote) copy += '<blockquote class="detail-quote">“' + esc(m.quote) + '”</blockquote>';
    if (m.voice && m.voice.src) copy += '<div class="detail-voice"><span class="detail-voice-label">那天的声音</span><audio controls preload="metadata" src="' + esc(m.voice.src) + '"></audio></div>';
    if (m.notes && m.notes.length) {
      copy += '<section class="detail-notes" aria-label="那天的小事"><header class="notes-head"><span class="notes-title">那天的小事</span><span class="notes-en">LITTLE THINGS FROM THAT DAY</span></header><ol class="notes-list">';
      copy += m.notes.map(function (n) { return '<li><time class="note-time">' + esc(n.time || '·') + '</time><span class="note-text">' + esc(n.text) + '</span></li>'; }).join('');
      copy += '</ol></section>';
    }
    copy += '<div class="detail-foot">';
    if (m.tags && m.tags.length) copy += '<div class="detail-tags">' + m.tags.map(function (t) { return '<span class="detail-tag"># ' + esc(t) + '</span>'; }).join('') + '</div>';
    if (m.palette && m.palette.length) copy += '<div class="detail-palette" aria-label="那天的颜色"><span class="palette-label">那天的颜色</span>' + m.palette.map(function (c) { return '<span class="swatch" style="--c:' + esc(c) + '"></span>'; }).join('') + '</div>';
    copy += '</div>';
    copy += '<div class="v2-detail-actions"><span class="v2-owned-chip"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="10" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>本机密文库 · 由你收下</span><div class="v2-detail-buttons"><button class="v2-ghost-btn" type="button" data-action="card-memory">保存纪念卡</button><button class="v2-ghost-btn" type="button" data-action="print-memory">打印 / 存 PDF</button><button class="v2-edit-btn" type="button" data-action="edit-memory">编辑这一天</button><button class="v2-delete-btn" type="button" data-action="delete-memory">移入回收站</button></div></div>';
    copy += '<nav class="detail-nav" aria-label="相邻记忆">';
    copy += '<button class="detail-neighbor prev" type="button" data-neighbor="' + (prev ? esc(prev.id) : '') + '"' + (prev ? '' : ' disabled') + '><span>← 上一段</span><strong>' + (prev ? esc(prev.title) : '已经是起点') + '</strong></button>';
    copy += '<button class="detail-neighbor next" type="button" data-neighbor="' + (next ? esc(next.id) : '') + '"' + (next ? '' : ' disabled') + '><span>下一段 →</span><strong>' + (next ? esc(next.title) : '最近的记忆') + '</strong></button>';
    copy += '</nav>';
    copy += '<p class="detail-endnote">AFTERGLOW · PRIVATE TIME ARCHIVE</p>';
    el.detailCopy.innerHTML = copy;
  }

  function populateDetail(m) {
    if (m.photos && m.photos.length && window.AfterglowGallery) {
      populateDetailV2(m);
      return;
    }
    el.detailGallery.classList.remove('has-gallery');
    var p = parts(m.ms);
    var prev = memories[m.order - 2] || null;
    var next = memories[m.order] || null;
    var totalPhotos = m.secondImage ? 2 : 1;
    el.viewDetail.style.setProperty('--tint', m.palette[0]);

    var gallery = '';
    gallery += '<figure class="photo-main">';
    gallery += '<img src="' + esc(imageOf(m)) + '" alt="' + esc(m.title + '：' + m.photoCaption) + '" width="1600" height="1200" fetchpriority="high">';
    gallery += '<figcaption class="photo-caption"><span class="photo-caption-text"><span class="photo-caption-kicker">' + esc(m.photoMeta) + '</span><span class="photo-caption-title">' + esc(m.photoCaption) + '</span></span><span class="photo-count">01 <em>/</em> ' + pad2(totalPhotos) + '</span></figcaption>';
    gallery += '</figure>';
    if (m.secondImage) {
      gallery += '<figure class="photo-second">';
      gallery += '<img src="' + esc(secondImageOf(m)) + '" alt="' + esc(m.secondCaption) + '" width="1000" height="1200" loading="lazy">';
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
    copy += '<div class="detail-palette" aria-label="那天的颜色"><span class="palette-label">那天的颜色</span>' + m.palette.map(function (c) { return '<span class="swatch" style="--c:' + esc(c) + '"></span>'; }).join('') + '</div></div>';
    copy += '<div class="v2-detail-actions"><div class="v2-detail-buttons"><button class="v2-ghost-btn" type="button" data-action="card-memory">保存纪念卡</button><button class="v2-ghost-btn" type="button" data-action="print-memory">打印 / 存 PDF</button></div></div>';
    copy += '<nav class="detail-nav" aria-label="相邻记忆">';
    copy += '<button class="detail-neighbor prev" type="button" data-neighbor="' + (prev ? esc(prev.id) : '') + '"' + (prev ? '' : ' disabled') + '><span>← 上一段</span><strong>' + (prev ? esc(prev.title) : '已经是起点') + '</strong></button>';
    copy += '<button class="detail-neighbor next" type="button" data-neighbor="' + (next ? esc(next.id) : '') + '"' + (next ? '' : ' disabled') + '><span>下一段 →</span><strong>' + (next ? esc(next.title) : '最近的记忆') + '</strong></button>';
    copy += '</nav>';
    copy += '<p class="detail-endnote">AFTERGLOW · PRIVATE TIME ARCHIVE</p>';
    el.detailCopy.innerHTML = copy;
  }

  /* ---------- 年表 ---------- */

  function renderIndexFilterBar() {
    if (!el.indexFilterBar) return;
    if (!memories.length) { el.indexFilterBar.hidden = true; el.indexFilterBar.innerHTML = ''; return; }
    var counts = {};
    memories.forEach(function (m) { (m.tags || []).forEach(function (t) { counts[t] = (counts[t] || 0) + 1; }); });
    var tags = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; }).slice(0, 10);
    var sort = state.indexSort === 'asc' ? 'asc' : 'desc';
    var html = '<div class="if-row"><span class="if-cap">排序</span><div class="if-sort" role="group" aria-label="排序方式">' +
      '<button type="button" class="if-chip' + (sort === 'desc' ? ' is-active' : '') + '" data-index-sort="desc" aria-pressed="' + (sort === 'desc' ? 'true' : 'false') + '">新 → 旧</button>' +
      '<button type="button" class="if-chip' + (sort === 'asc' ? ' is-active' : '') + '" data-index-sort="asc" aria-pressed="' + (sort === 'asc' ? 'true' : 'false') + '">旧 → 新</button></div></div>';
    if (tags.length) {
      html += '<div class="if-row"><span class="if-cap">标签</span><div class="if-tags">' + tags.map(function (t) {
        var on = state.indexTag === t;
        return '<button type="button" class="if-chip' + (on ? ' is-active' : '') + '" data-index-tag="' + esc(t) + '" aria-pressed="' + (on ? 'true' : 'false') + '"># ' + esc(t) + '<i>' + counts[t] + '</i></button>';
      }).join('') + (state.indexTag ? '<button type="button" class="if-clear" data-action="clear-index-filter">清除筛选</button>' : '') + '</div></div>';
    } else if (state.indexTag) {
      /* 当前筛选的标签已不在任何记忆里时，仍然要留下「清除筛选」出口 */
      html += '<div class="if-row"><span class="if-cap">标签</span><div class="if-tags"><button type="button" class="if-clear" data-action="clear-index-filter">清除筛选（# ' + esc(state.indexTag) + '）</button></div></div>';
    }
    el.indexFilterBar.innerHTML = html;
    el.indexFilterBar.hidden = false;
  }

  function renderIndex() {
    el.indexCount.textContent = String(memories.length);
    if (!memories.length) {
      if (el.indexFilterBar) { el.indexFilterBar.hidden = true; el.indexFilterBar.innerHTML = ''; }
      el.indexList.innerHTML = '<div class="index-empty"><div class="index-empty-mark" aria-hidden="true"><span></span></div><h3>年表还在等第一张照片。</h3><p>去工作台收下多张照片、写几句话，它们会按日期出现在这里，也会出现在时间光轨上。</p><button class="index-empty-cta" type="button" data-action="open-studio">打开多图工作台 <span aria-hidden="true">→</span></button></div>';
      return;
    }
    renderIndexFilterBar();
    var tag = state.indexTag;
    var asc = state.indexSort === 'asc';
    var list = memories.filter(function (m) { return !tag || (m.tags || []).indexOf(tag) >= 0; });
    list = list.slice().sort(function (a, b) { return asc ? (a.ms - b.ms) : (b.ms - a.ms); });
    if (!list.length) {
      el.indexList.innerHTML = '<div class="index-empty"><div class="index-empty-mark" aria-hidden="true"><span></span></div><h3>没有带 # ' + esc(tag) + ' 的日子。</h3><p>点上面「清除筛选」回到全部年表。</p></div>';
      return;
    }
    var groups = [];
    var current = null;
    list.forEach(function (m) {
      var y = parts(m.ms).y;
      if (!current || current.year !== y) {
        current = { year: y, items: [] };
        groups.push(current);
      }
      current.items.push(m);
    });

    var html = '';
    groups.forEach(function (g) {
      html += '<section class="year-group" aria-label="' + g.year + ' 年">';
      html += '<aside class="year-aside"><div class="year-sticky"><span class="year-number">' + g.year + '</span><span class="year-count">' + g.items.length + ' 段记忆</span><span class="year-dot" aria-hidden="true"></span></div></aside>';
      html += '<div class="index-rows">';
      var showMonths = g.items.length >= 4;
      var lastMonth = '';
      g.items.forEach(function (m) {
        var mp = parts(m.ms);
        if (showMonths && mp.m !== lastMonth) {
          html += '<div class="index-month-sep" aria-hidden="true"><span>' + MONTHS_CN[mp.m - 1] + ' · ' + MONTHS_EN[mp.m - 1] + '</span></div>';
          lastMonth = mp.m;
        }
        html += '<button class="index-row" type="button" data-index-mem="' + esc(m.id) + '" aria-label="显影：' + esc(m.date.replace(/-/g, '.')) + ' ' + esc(m.title) + '">';
        html += '<span class="index-datebox"><span class="index-day">' + pad2(mp.d) + '</span><span class="index-month"><span class="im-en">' + MONTHS_EN[mp.m - 1] + ' · </span><span class="im-cn">' + MONTHS_CN[mp.m - 1] + '</span></span></span>';
        html += '<span class="index-thumb"><img src="' + esc(thumbOf(m)) + '" alt="" width="760" height="570" loading="lazy" decoding="async"></span>';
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
    el.echoTicket.hidden = false;
    el.mobileEchoBtn.hidden = false;
    el.echoTicket.innerHTML = '<span class="echo-thumb"><img src="' + esc(thumbOf(echo)) + '" alt="" width="760" height="570" decoding="async"></span>' +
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
    state.hydrated = true;
    el.lensDots.innerHTML = '';
    for (var key in dotButtons) delete dotButtons[key];
    createDots();
    renderIndex();
    renderEchoUI();
    window.setTimeout(preloadThumbs, 100);
    requestLensRender();
  }

  /* ---------- 门厅：真实的本地密文库 ---------- */

  function gateIdleLabel() {
    if (state.gateMode === 'setup') return '创建并进入我的时光';
    if (state.gateMode === 'recover') return '用恢复密钥解锁';
    if (state.gateMode === 'reset') return '保存新口令并进入';
    return '用主口令解锁';
  }

  function passStrength(pw) {
    var s = String(pw || '');
    if (!s) return { level: -1, label: '', advice: '' };
    var classes = 0;
    if (/[a-z]/.test(s)) classes++;
    if (/[A-Z]/.test(s)) classes++;
    if (/[0-9]/.test(s)) classes++;
    if (/[^A-Za-z0-9]/.test(s)) classes++;
    var score = 0;
    if (s.length >= 8) score++;
    if (s.length >= 12) score++;
    if (s.length >= 16) score++;
    if (classes >= 2) score++;
    if (classes >= 3) score++;
    if (/^(.)\1+$/.test(s)) score = 0;
    else if (/^(?:0123|1234|2345|abcd|qwer|asdf|password|1111|0000|8888)/i.test(s) || (/^\d+$/.test(s) && s.length < 12)) score = Math.min(score, 1);
    var level = score <= 1 ? 0 : score === 2 ? 1 : score === 3 ? 2 : score >= 4 ? 3 : 1;
    var labels = ['偏弱', '一般', '不错', '很强'];
    var advice = '';
    if (level === 0) advice = '建议写到 12 个字符以上，或写成一句只有你懂的话。';
    else if (level === 1) advice = '再加长一点会更稳。';
    return { level: level, label: labels[level], advice: advice };
  }

  function paintStrength(box, pw) {
    if (!box) return;
    var r = passStrength(pw);
    if (r.level < 0) { box.hidden = true; box.removeAttribute('data-level'); return; }
    box.hidden = false;
    box.setAttribute('data-level', String(r.level));
    var bar = box.querySelector('.strength-bar i');
    if (bar) bar.style.width = [22, 48, 74, 100][r.level] + '%';
    var text = box.querySelector('.strength-text');
    if (text) text.textContent = '强度：' + r.label + (r.advice ? ' · ' + r.advice : '');
  }

  function updateGateStrength() {
    if (!el.gateStrength) return;
    if (state.gateMode !== 'setup' && state.gateMode !== 'reset') { el.gateStrength.hidden = true; return; }
    paintStrength(el.gateStrength, el.passphrase.value);
  }

  function setGateMode(mode) {
    state.gateMode = mode;
    var setup = mode === 'setup';
    var recover = mode === 'recover';
    var reset = mode === 'reset';
    var newPass = setup || reset;
    el.gate.dataset.mode = mode;
    el.unlockTitle.textContent = setup ? '创建你的密文库' : recover ? '用恢复密钥回来' : reset ? '设一句新的主口令' : '回到你的时间';
    el.unlockDesc.textContent = setup
      ? '先设一句主口令。它会在这台设备上派生出密钥，把之后的照片与文字加密收好。'
      : recover ? '输入创建密文库时保存的 20 位恢复密钥。'
      : reset ? '恢复密钥已经把密文库解开。现在给未来的自己设一句新的主口令。'
      : '输入主口令。解锁与解密都只在这台设备上发生。';
    el.gateStateText.textContent = setup ? '还没有密文库' : recover ? '恢复入口' : reset ? '恢复成功' : '门已上锁';
    el.passLabel.textContent = setup ? '设置主口令' : recover ? '恢复密钥' : reset ? '新主口令' : '主口令';
    el.passphrase.value = '';
    el.passphrase.type = recover ? 'text' : 'password';
    el.passphrase.placeholder = recover ? 'XXXX-XXXX-XXXX-XXXX-XXXX' : newPass ? '至少 8 个字符，建议写成一句话' : '写下只有你知道的那句话';
    el.passphrase.setAttribute('autocomplete', newPass ? 'new-password' : 'current-password');
    el.passToggle.hidden = recover;
    el.passToggle.textContent = '显示';
    el.passToggle.setAttribute('aria-label', '显示主口令');
    el.passphraseConfirm.value = '';
    el.passphraseConfirm.type = 'password';
    el.confirmWrap.hidden = !newPass;
    el.gateHint.hidden = !newPass;
    el.gateHint.textContent = setup ? '至少 8 个字符。忘记后只能用恢复密钥找回。' : reset ? '新的主口令至少 8 个字符，保存后旧的恢复密钥仍然有效。' : '';
    if (el.gateStrength) { el.gateStrength.hidden = true; el.gateStrength.removeAttribute('data-level'); }
    el.recoverLink.hidden = newPass;
    el.recoverLink.textContent = recover ? '← 改用主口令' : '忘记主口令？用恢复密钥 →';
    el.recoverLink.disabled = false;
    el.cloudRestoreLink.hidden = reset;
    el.demoEnter.hidden = reset;
    el.demoEnter.disabled = false;
    el.demoEnter.innerHTML = '先看公开演示 <span>→</span>';
    el.unlockSubmit.disabled = false;
    el.passphrase.disabled = false;
    el.passphraseConfirm.disabled = false;
    el.unlockSubmitLabel.textContent = gateIdleLabel();
    el.gateError.textContent = '';
    state.vaultBusy = false;
  }

  function setGateBusy(busy, text) {
    state.vaultBusy = busy;
    el.unlockSubmit.disabled = busy;
    el.passphrase.disabled = busy;
    el.passphraseConfirm.disabled = busy;
    el.recoverLink.disabled = busy;
    el.demoEnter.disabled = busy;
    el.unlockSubmitLabel.textContent = busy ? (text || '正在处理…') : gateIdleLabel();
  }

  function clearGateError() {
    if (el.gateError.textContent) el.gateError.textContent = '';
  }

  function gateFail(message, focusEl) {
    el.gateError.textContent = message;
    if (focusEl) { try { focusEl.focus(); } catch (err) {} }
  }

  function updateModeChrome() {
    var chip = document.querySelector('.device-chip');
    if (chip) {
      var label = chip.querySelector('span');
      if (label) label.textContent = DEMO_MODE ? '公开演示' : '本机已解锁';
      chip.setAttribute('title', DEMO_MODE ? '公开演示 · 样例内容不写入密文库' : '本机密文库已解锁 · 页面关闭后自动上锁');
    }
    if (DEMO_MODE) {
      el.lockBtn.setAttribute('aria-label', '退出公开演示');
      el.lockBtn.setAttribute('title', '退出公开演示');
    } else {
      el.lockBtn.setAttribute('aria-label', '锁定密文库');
      el.lockBtn.setAttribute('title', '锁定密文库');
    }
  }

  function revealAppNow(options) {
    options = options || {};
    if (state.unlocked) return;
    state.unlocked = true;
    el.body.classList.remove('is-locked');
    el.app.inert = false;
    el.app.removeAttribute('inert');
    el.app.setAttribute('aria-hidden', 'false');
    if (options.immediate) {
      el.gate.hidden = true;
      el.gate.inert = true;
      el.gate.classList.remove('is-leaving');
    } else {
      el.gate.classList.add('is-leaving');
      el.gate.inert = true;
      window.setTimeout(function () { if (state.unlocked) { el.gate.hidden = true; } }, 760);
    }
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    updateModeChrome();
    if (autolock) { try { autolock.reset(); autolock.start(); } catch (err) {} }
    ensurePersist();
    applyRoute();
    if (typeof updateCloudUI === 'function') updateCloudUI();
    if (state.settingsRecoveryPending && state.settingsNewRecoveryKey) {
      /* 上锁前没能确认收好的新恢复密钥：解锁后重新弹出设置让用户收好。 */
      window.setTimeout(function () { if (state.unlocked && !state.settingsOpen) openSettings(); }, 900);
    }
    if (location.search.indexOf('share=1') >= 0) window.setTimeout(function () { maybeHandleShareInbox(); }, 350);
    if (!options.quiet) showToast(options.toast || '已在本机解锁', 2200);
  }

  async function initVaultGate() {
    if (!window.AfterglowVault || !window.AfterglowVault.available()) {
      setGateMode('setup');
      gateFail('这台浏览器暂时不能使用本机加密（需要 Web Crypto 与 IndexedDB）。请换用较新的 Chrome / Edge / Safari。');
      el.unlockSubmit.disabled = true;
      return;
    }
    try {
      state.vaultConfig = await AfterglowVault.getConfig();
    } catch (err) {
      setGateMode('setup');
      gateFail('没能读取本机密文库：' + (err && err.message ? err.message : '未知错误'));
      el.unlockSubmit.disabled = true;
      return;
    }
    setGateMode(state.vaultConfig ? 'unlock' : 'setup');
  }

  async function finishVaultUnlock(key, config, options) {
    options = options || {};
    state.vaultKey = key;
    state.vaultConfig = config;
    try {
      await loadVaultData(true);
    } catch (err) {
      state.vaultKey = null;
      setGateBusy(false);
      gateFail('密文库已解开，但读取内容时出了问题：' + (err && err.message ? err.message : '未知错误'), el.passphrase);
      if (state.vaultConfig) setGateMode('unlock');
      return;
    }
    setGateBusy(false);
    el.passphrase.value = '';
    el.passphraseConfirm.value = '';
    revealAppNow({ quiet: !!options.quiet, toast: options.toast });
    if (options.created) {
      state.detailReturn = 'lens';
      state.studioReturn = '/lens';
      navigate('/studio');
    }
  }

  function showRecoveryModal(keyText, purpose) {
    var rekey = purpose === 'rekey';
    var title = byId('recoveryTitle');
    var lead = document.querySelector('.recovery-lead');
    var foot = document.querySelector('.recovery-foot');
    if (title) title.textContent = rekey ? '新的主口令，也配一把新的恢复密钥。' : '先把这把备用钥匙收好。';
    if (lead) lead.textContent = rekey
      ? '旧主口令和旧恢复密钥从此刻起不能再解开新数据。新恢复密钥只显示这一次，请照旧收好。'
      : '如果忘了主口令，恢复密钥是唯一能带你回来的东西。它只显示这一次；我们不会把它保存在服务器上。';
    if (foot) foot.textContent = rekey ? '旧的已上传快照不会因此被删除，但新的密钥无法解开新数据。' : '主口令与恢复密钥都丢失后，没有任何办法恢复内容。';
    el.recoveryContinue.innerHTML = (rekey ? '收好了，用新口令进入' : '收好了，进入我的时光') + ' <span aria-hidden="true">→</span>';
    el.recoveryKeyText.textContent = keyText;
    el.recoverySaved.checked = false;
    el.recoveryContinue.disabled = true;
    el.recoveryCopy.textContent = '复制恢复密钥';
    el.recoveryModal.hidden = false;
    el.gate.inert = true;
    openLayer(el.recoveryModal, { initialFocus: el.recoveryCopy });
    window.setTimeout(function () { try { el.recoveryCopy.focus(); } catch (err) {} }, 70);
  }

  function hideRecoveryModal() {
    closeLayer(el.recoveryModal);
    el.recoveryModal.hidden = true;
    if (!el.gate.hidden) el.gate.inert = false;
  }

  async function handleGateSubmit(e) {
    e.preventDefault();
    if (state.vaultBusy) return;
    clearGateError();
    var mode = state.gateMode;
    var pass = el.passphrase.value;
    if (mode === 'setup' || mode === 'reset') {
      if (pass.trim().length < 8) {
        gateFail('主口令至少要有 8 个字符。', el.passphrase);
        return;
      }
      if (pass !== el.passphraseConfirm.value) {
        gateFail('两次写下的主口令不一样。', el.passphraseConfirm);
        return;
      }
      if (mode === 'setup') {
        setGateBusy(true, '正在生成你的密文库…');
        try {
          var created = await AfterglowVault.createVault(pass, { persist: false });
          state.pendingVault = created;
          setGateBusy(false);
          showRecoveryModal(created.recoveryKey);
        } catch (err) {
          setGateBusy(false);
          gateFail('没能创建密文库：' + (err && err.message ? err.message : '未知错误'));
        }
        return;
      }
      if (!state.pendingRecoveryKey) {
        setGateMode('unlock');
        gateFail('先用恢复密钥验证一次，再设新的主口令。', el.passphrase);
        return;
      }
      setGateBusy(true, '正在用新密钥重新加密密文库…');
      try {
        var prepared = await AfterglowVault.prepareRekey(state.pendingRecoveryKey, pass);
        state.pendingRekey = prepared;
        state.pendingRecoveryKey = null;
        setGateBusy(false);
        showRecoveryModal(prepared.recoveryKey, 'rekey');
      } catch (err) {
        setGateBusy(false);
        gateFail('没能重新加密密文库（原密文库没有被改动）：' + (err && err.message ? err.message : '未知错误'));
      }
      return;
    }
    if (!pass) {
      gateFail(mode === 'recover' ? '先把恢复密钥写进来。' : '先写下主口令，才能回到你的时间。', el.passphrase);
      return;
    }
    if (mode === 'unlock') {
      setGateBusy(true, '正在解开密文库…');
      try {
        var unlocked = await AfterglowVault.unlockVault(pass);
        await finishVaultUnlock(unlocked.key, unlocked.config, { quiet: false, toast: '密文库已在本机解锁' });
      } catch (err) {
        setGateBusy(false);
        if (err && (err.code === 'INVALID_PASSPHRASE' || err.message === 'INVALID_PASSPHRASE')) gateFail('主口令不对，再试一次。', el.passphrase);
        else gateFail('没能解锁：' + (err && err.message ? err.message : '未知错误'), el.passphrase);
      }
    } else if (mode === 'recover') {
      setGateBusy(true, '正在用恢复密钥解封…');
      try {
        var recovered = await AfterglowVault.unlockWithRecovery(pass);
        state.pendingRecoveryKey = recovered.key;
        setGateMode('reset');
        try { el.passphrase.focus(); } catch (err) {}
      } catch (err) {
        setGateBusy(false);
        gateFail('恢复密钥不对。请检查每一组字母与数字。', el.passphrase);
      }
    }
  }

  async function lockApp(options) {
    options = options || {};
    var auto = !!options.auto;
    if (DEMO_MODE) {
      location.href = location.pathname + '?theme=' + state.theme + '#/lens';
      return;
    }
    if (!state.unlocked) return;
    if (state.locking) return;
    if (state.view === 'studio' && window.AfterglowStudio && AfterglowStudio.isBusy && AfterglowStudio.isBusy()) {
      showToast('正在处理照片或保存，请稍等片刻再锁定。', 2200);
      return;
    }
    state.locking = true;
    try {
      if (state.view === 'studio' && window.AfterglowStudio && window.AfterglowStudio.hasUnsaved && window.AfterglowStudio.hasUnsaved()) {
        if (!auto && !window.confirm('工作台里的内容还没有保存成记忆。锁定后会保留为加密草稿，解锁后可以继续。确定要锁定吗？')) return;
        var draftSaved = true;
        try { draftSaved = await window.AfterglowStudio.preserveDraft(); } catch (err) { draftSaved = false; }
        if (!draftSaved && window.AfterglowStudio.hasUnsaved()) {
          if (!auto) { showToast('草稿还没能暂存成功，先不锁定；请稍等片刻再试。', 2600); return; }
          /* 自动上锁：隐私优先，照常上锁；草稿通常在 1.8 秒防抖内已落盘 */
        }
      }
    } finally {
      state.locking = false;
    }
    if (autolock) { try { autolock.stop(); } catch (err) {} }
    hideIdleWarn();
    if (state.settingsOpen) { state.settingsOpen = false; el.settingsModal.hidden = true; el.body.classList.remove('is-settings-open'); closeLayer(el.settingsModal); }
    scrubSettingsSecrets();
    state.unlocked = false;
    state.vaultKey = null;
    syncMusicScene('gate');
    stopCameraAnimation();
    if (window.AfterglowStudio) window.AfterglowStudio.close({ keepDraft: true });
    closeSearch();
    closeLightbox();
    closeCloudModal();
    closeTrashModal();
    closeCapsuleModal();
    closeEcho();
    closeBook();
    revokeMemoryPhotoUrls(trashedMemories);
    trashedMemories = [];
    revokeMemoryPhotoUrls(capsuleMemories);
    capsuleMemories = [];
    revokeMemoryPhotoUrls(memories);
    rebuildMemories([]);
    hydratePrivateUI();
    el.detailGallery.innerHTML = '';
    el.detailCopy.innerHTML = '';
    state.detailId = null;
    el.gate.hidden = false;
    el.gate.inert = false;
    el.gate.classList.remove('is-leaving');
    el.app.inert = true;
    el.app.setAttribute('inert', '');
    el.app.setAttribute('aria-hidden', 'true');
    el.body.classList.add('is-locked');
    setGateMode('unlock');
    window.setTimeout(function () { try { el.passphrase.focus({ preventScroll: true }); } catch (err) {} }, 70);
  }

  function toggleGatePassword() {
    var isText = el.passphrase.type === 'text';
    el.passphrase.type = isText ? 'password' : 'text';
    el.passphraseConfirm.type = isText ? 'password' : 'text';
    el.passToggle.textContent = isText ? '显示' : '隐藏';
    el.passToggle.setAttribute('aria-label', isText ? '显示主口令' : '隐藏主口令');
    try { el.passphrase.focus({ preventScroll: true }); } catch (err) {}
  }

  el.unlockForm.addEventListener('submit', handleGateSubmit);
  el.passphrase.addEventListener('input', function () { clearGateError(); updateGateStrength(); });
  el.passphraseConfirm.addEventListener('input', clearGateError);
  el.passToggle.addEventListener('click', toggleGatePassword);
  el.recoverLink.addEventListener('click', function () {
    if (state.vaultBusy) return;
    setGateMode(state.gateMode === 'recover' ? 'unlock' : 'recover');
    try { el.passphrase.focus(); } catch (err) {}
  });
  el.demoEnter.addEventListener('click', function () {
    clearGateError();
    location.href = location.pathname + '?demo=1&theme=' + state.theme + '#/lens';
  });
  el.recoverySaved.addEventListener('change', function () {
    el.recoveryContinue.disabled = !el.recoverySaved.checked;
  });
  el.recoveryCopy.addEventListener('click', async function () {
    var text = el.recoveryKeyText.textContent;
    try {
      await navigator.clipboard.writeText(text);
      el.recoveryCopy.textContent = '已复制 ✓';
      showToast('恢复密钥已复制。请粘贴保存到安全的地方，然后清空剪贴板。', 2600);
    } catch (err) {
      showToast('浏览器没有允许剪贴板，请手动抄下来。', 2500);
    }
  });
  el.recoveryDownload.addEventListener('click', function () {
    var text = el.recoveryKeyText.textContent;
    var content = '余温 Afterglow · 恢复密钥\n\n' + text + '\n\n这串密钥只用于在忘记主口令时解封你的本机密文库。\n请离线保存，不要发给任何人。\n生成时间：' + new Date().toLocaleString() + '\n';
    var blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'afterglow-recovery-key.txt';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(function () { URL.revokeObjectURL(a.href); }, 1500);
    showToast('恢复密钥已保存为文本文件。', 1900);
  });
  el.recoveryContinue.addEventListener('click', async function () {
    if (!el.recoverySaved.checked || (!state.pendingVault && !state.pendingRekey)) return;
    el.recoveryContinue.disabled = true;
    var pending = state.pendingVault;
    var rekey = state.pendingRekey;
    try {
      if (pending) {
        await AfterglowVault.saveConfig(pending.config);
        state.vaultConfig = pending.config;
        state.pendingVault = null;
        hideRecoveryModal();
        await finishVaultUnlock(pending.key, pending.config, { quiet: false, toast: '密文库建好了 · 从第一组照片开始', created: true });
        return;
      }
      await AfterglowVault.commitRekey(rekey);
      state.pendingRekey = null;
      state.vaultConfig = rekey.config;
      hideRecoveryModal();
      await finishVaultUnlock(rekey.key, rekey.config, { quiet: false, toast: '主口令与恢复密钥已更新 · 欢迎回来' });
      scheduleCloudBackup();
    } catch (err) {
      el.recoveryContinue.disabled = false;
      showToast('没能保存新的密文库：' + (err && err.message ? err.message : '未知错误'), 3000);
    }
  });

  /* ---------- V2 密文库数据、工作台与搜索/灯箱 ---------- */

  function revokeMemoryPhotoUrls(list) {
    (list || []).forEach(function (m) {
      if (m.voice && m.voice.src && m.voice.src.indexOf('blob:') === 0) { try { URL.revokeObjectURL(m.voice.src); } catch (err) {} }
      if (!m.photos) return;
      m.photos.forEach(function (p) {
        ['src', 'thumb'].forEach(function (k) {
          if (p[k] && p[k].indexOf('blob:') === 0) {
            try { URL.revokeObjectURL(p[k]); } catch (err) {}
          }
        });
      });
    });
  }

  var vaultLoadSeq = 0;

  async function hydrateVaultEntries(entries) {
    var key = state.vaultKey;
    for (var i = 0; i < entries.length; i++) {
      var m = entries[i];
      if (!m.photos) m.photos = [];
      for (var j = 0; j < m.photos.length; j++) {
        var p = m.photos[j];
        if (!p.displayId || !p.thumbId) continue;
        try {
          var db = await AfterglowVault.readBlob(key, p.displayId);
          var tb = await AfterglowVault.readBlob(key, p.thumbId);
          var mime = p.mime || 'image/webp';
          p.src = URL.createObjectURL(new Blob([db], { type: mime }));
          p.thumb = URL.createObjectURL(new Blob([tb], { type: mime }));
          p.previewSrc = p.thumb;
        } catch (err) { /* 缺失的密文块不阻塞其他照片 */ }
      }
      if (m.voice && m.voice.blobId) {
        try { var vbytes = await AfterglowVault.readBlob(key, m.voice.blobId); m.voice.src = URL.createObjectURL(new Blob([vbytes], { type: m.voice.mime || 'audio/webm' })); } catch (err) {}
      }
      if (m.photos.length) m.coverThumb = m.photos[0].thumb;
      m.kind = 'vault';
      m.owned = true;
    }
    return entries;
  }

  async function loadVaultData(initial) {
    if (!state.vaultKey) return false;
    var seq = ++vaultLoadSeq;
    var entries = await AfterglowVault.loadEntries(state.vaultKey);
    entries = await hydrateVaultEntries(entries);
    if (seq !== vaultLoadSeq) {
      revokeMemoryPhotoUrls(entries);
      return false;
    }
    var activeEntries = [];
    var trashedNow = [];
    var capsuleNow = [];
    entries.forEach(function (m) { if (m.trashAt) trashedNow.push(m); else if (m.capsuleUntil && m.capsuleUntil > TODAY_STR) capsuleNow.push(m); else activeEntries.push(m); });
    var purgeRes = await purgeExpiredTrash(trashedNow);
    trashedNow = purgeRes.keep;
    revokeMemoryPhotoUrls(trashedMemories);
    trashedMemories = trashedNow;
    if (purgeRes.purged > 0) {
      /* 到期的回收站条目已从本机彻底清除：解锁完成后把这次删除也同步到私密仓（若已连接） */
      window.setTimeout(function () {
        if (state.unlocked && state.vaultKey) scheduleCloudBackup();
      }, 900);
    }
    revokeMemoryPhotoUrls(capsuleMemories);
    capsuleMemories = capsuleNow;
    revokeMemoryPhotoUrls(memories);
    rebuildMemories(activeEntries);
    state.lastCardId = null;
    state.hoverId = null;
    state.featuredId = null;
    state.lastLiveText = '';
    state.vaultLoaded = true;
    if (initial) {
      if (memories.length) {
        state.lens.span = INITIAL_SPAN;
        state.lens.center = clampCenter(memories[memories.length - 1].ms, state.lens.span);
      } else {
        state.lens.span = INITIAL_SPAN;
        state.lens.center = clampCenter(TODAY, state.lens.span);
      }
    }
    hydratePrivateUI();
    updateTrashUI();
    updateCapsuleUI();
    if (typeof updateBackupHint === 'function') updateBackupHint();
    return true;
  }

  function cleanStoredMemory(m) {
    var out = {
      id: m.id, kind: 'vault', createdAt: m.createdAt, updatedAt: m.updatedAt,
      date: m.date, title: m.title, chapter: m.chapter, lede: m.lede,
      body: m.body || [], notes: m.notes || [], quote: m.quote || '',
      tags: m.tags || [], layout: m.layout || 'auto', palette: m.palette || [],
      place: m.place || '', weather: m.weather || '',
      photos: (m.photos || []).map(function (p) {
        return { id: p.id, displayId: p.displayId, thumbId: p.thumbId, width: p.width, height: p.height, mime: p.mime || 'image/webp', caption: p.caption || '', alt: p.alt || '', palette: p.palette || null, focusX: p.focusX == null ? 50 : p.focusX, focusY: p.focusY == null ? 50 : p.focusY, cropZoom: p.cropZoom || 1 };
      })
    };
    if (m.capsuleUntil) out.capsuleUntil = m.capsuleUntil;
    if (m.voice) out.voice = { blobId: m.voice.blobId, mime: m.voice.mime || 'audio/webm', name: m.voice.name || '语音小记', duration: m.voice.duration || 0 };
    if (m.trashAt) out.trashAt = m.trashAt;
    return out;
  }

  async function saveStudioDraft(draft) {
    if (!state.vaultKey) throw new Error('密文库未解锁');
    var editing = draft.id ? memoriesById[draft.id] : null;
    if (editing && editing.kind !== 'vault') throw new Error('只能编辑本机密文库里的记忆');
    var oldPhotos = {};
    if (editing) (editing.photos || []).forEach(function (p) { oldPhotos[p.id] = p; });
    var id = editing ? editing.id : AfterglowVault.randomId('m_');
    var photos = [];
    for (var i = 0; i < draft.photos.length; i++) {
      var p = draft.photos[i];
      var old = p.id && oldPhotos[p.id] ? oldPhotos[p.id] : null;
      if (old) {
        photos.push({
          id: old.id, displayId: old.displayId, thumbId: old.thumbId,
          width: old.width, height: old.height, mime: old.mime || 'image/webp',
          caption: p.caption || '', alt: p.caption || draft.title,
          palette: p.palette || old.palette || draft.palette,
          focusX: p.focusX == null ? (old.focusX == null ? 50 : old.focusX) : p.focusX,
          focusY: p.focusY == null ? (old.focusY == null ? 50 : old.focusY) : p.focusY,
          cropZoom: p.cropZoom || old.cropZoom || 1
        });
        continue;
      }
      var displayBytes = await p.displayBlob.arrayBuffer();
      var thumbBytes = await p.thumbBlob.arrayBuffer();
      var displayId = await AfterglowVault.putBlob(state.vaultKey, displayBytes);
      var thumbId = await AfterglowVault.putBlob(state.vaultKey, thumbBytes);
      photos.push({
        id: AfterglowVault.randomId('p_'), displayId: displayId, thumbId: thumbId,
        width: p.width, height: p.height, mime: p.displayBlob.type || 'image/webp',
        caption: p.caption || '', alt: p.caption || draft.title,
        palette: p.palette || draft.palette,
        focusX: p.focusX == null ? 50 : p.focusX, focusY: p.focusY == null ? 50 : p.focusY, cropZoom: p.cropZoom || 1
      });
    }
    var voice = null;
    if (draft.voice) {
      if (editing && editing.voice && draft.voice.id && draft.voice.id === editing.voice.blobId) {
        voice = { blobId: editing.voice.blobId, mime: editing.voice.mime || draft.voice.mime, name: draft.voice.name || editing.voice.name || '语音小记', duration: editing.voice.duration || draft.voice.duration || 0 };
      } else if (draft.voice.blob) {
        var voiceBytes = await draft.voice.blob.arrayBuffer();
        var voiceBlobId = await AfterglowVault.putBlob(state.vaultKey, voiceBytes);
        voice = { blobId: voiceBlobId, mime: draft.voice.mime || draft.voice.blob.type || 'audio/webm', name: draft.voice.name || '语音小记', duration: draft.voice.duration || 0 };
      }
    }
    var now = Date.now();
    var memory = {
      id: id, kind: 'vault', createdAt: editing ? editing.createdAt || now : now, updatedAt: now,
      date: draft.date, title: draft.title, chapter: draft.chapter,
      lede: draft.lede, body: draft.body, notes: draft.notes,
      quote: draft.quote || '', tags: draft.tags, layout: draft.layout,
      place: draft.place || '', weather: draft.weather || '',
      palette: draft.palette, photos: photos
    };
    if (draft.capsuleUntil) memory.capsuleUntil = draft.capsuleUntil;
    if (voice) memory.voice = voice;
    await AfterglowVault.saveEntry(state.vaultKey, memory);
    if (editing) {
      var nowIds = {};
      photos.forEach(function (p) { nowIds[p.id] = true; });
      for (var oi = 0; oi < (editing.photos || []).length; oi++) {
        var op = editing.photos[oi];
        if (!nowIds[op.id]) {
          try { if (op.displayId) await AfterglowVault.deleteBlob(op.displayId); } catch (err) {}
          try { if (op.thumbId) await AfterglowVault.deleteBlob(op.thumbId); } catch (err) {}
        }
      }
      if (editing.voice && (!voice || voice.blobId !== editing.voice.blobId)) {
        try { await AfterglowVault.deleteBlob(editing.voice.blobId); } catch (err) {}
      }
    }
    state.lastStudioWasEdit = !!editing;
    await loadVaultData(false);
    scheduleCloudBackup();
    return id;
  }

  function handleStudioSaved(id) {
    var m = memoriesById[id];
    state.detailReturn = 'lens';
    if (m) {
      stopCameraAnimation();
      state.lens.center = clampCenter(m.ms, state.lens.span);
    }
    navigate('/day/' + encodeURIComponent(id));
    showToast(state.lastStudioWasEdit ? '这一天已修改并重新加密收好' : '这一天已在本机加密收好', 2200);
    state.lastStudioWasEdit = false;
  }

  function openStudio() {
    if (DEMO_MODE) {
      showToast('公开演示是只读的。回到门厅创建自己的密文库后，就可以上传照片。', 3200);
      return;
    }
    if (!state.unlocked || !state.vaultKey) return;
    if (state.view === 'studio') return;
    state.pendingStudioEdit = null;
    state.studioReturn = state.view === 'index' ? '/index' : '/lens';
    navigate('/studio');
  }

  async function openStudioEdit(id) {
    if (DEMO_MODE || !state.unlocked || !state.vaultKey) return;
    var m = memoriesById[id];
    if (!m || m.kind !== 'vault') return;
    var photos = [];
    for (var i = 0; i < (m.photos || []).length; i++) {
      var p = m.photos[i];
      if (!p.src || !p.thumb) continue;
      try {
        var displayBlob = await (await fetch(p.src)).blob();
        var thumbBlob = await (await fetch(p.thumb)).blob();
        photos.push({ id: p.id, name: p.fileName || '已收下的照片', width: p.width, height: p.height, caption: p.caption || '', palette: p.palette || null, focusX: p.focusX == null ? 50 : p.focusX, focusY: p.focusY == null ? 50 : p.focusY, cropZoom: p.cropZoom || 1, displayBlob: displayBlob, thumbBlob: thumbBlob });
      } catch (err) {}
    }
    if (!photos.length) { showToast('这一天没有可编辑的照片。', 2400); return; }
    var voiceData = null;
    if (m.voice && m.voice.src) {
      try { voiceData = { id: m.voice.blobId, blob: await (await fetch(m.voice.src)).blob(), name: m.voice.name || '语音小记' }; } catch (err) {}
    }
    state.studioReturn = '/day/' + encodeURIComponent(id);
    state.pendingStudioEdit = {
      id: id,
      photos: photos,
      voice: voiceData,
      fields: {
        date: m.date, chapter: m.chapter || '', title: m.title || '', lede: m.lede || '',
        body: (m.body || []).join('\n\n'),
        notes: (m.notes || []).map(function (n) { return (n.time ? n.time + '  ' : '') + n.text; }).join('\n'),
        quote: m.quote || '', tags: (m.tags || []).join('、'), layout: m.layout || 'auto',
        capsuleUntil: m.capsuleUntil || '', place: m.place || '', weather: m.weather || '', palette: m.palette || null
      }
    };
    navigate('/studio');
  }

  async function cancelStudio() {
    if (window.AfterglowStudio && window.AfterglowStudio.hasUnsaved()) {
      if (!window.confirm('工作台里的内容还没有保存成记忆。要离开吗？（内容会先保留为加密草稿，下次回到工作台可以继续，也可以丢弃草稿。）')) return;
      try { await window.AfterglowStudio.preserveDraft(); } catch (err) {}
    }
    if (window.AfterglowStudio) window.AfterglowStudio.close({ keepDraft: true });
    var back = state.studioReturn || '/lens';
    navigate(back);
  }

  async function deleteCurrentMemory(id) {
    if (!state.vaultKey) return;
    var m = memoriesById[id];
    if (!m || m.kind !== 'vault') return;
    if (!window.confirm('把《' + m.title + '》移入回收站？\n它会保留 30 天，到期后自动清除，并更新云端快照。')) return;
    try {
      m.trashAt = new Date().toISOString();
      await AfterglowVault.saveEntry(state.vaultKey, cleanStoredMemory(m));
      state.detailReturn = 'lens';
      await loadVaultData(false);
      if (state.detailId === id) navigate('/lens');
      showToast('已移入回收站 · 30 天内可以恢复', 2400);
      scheduleCloudBackup();
    } catch (err) {
      showToast('没能移入回收站：' + (err && err.message ? err.message : '请稍后再试'), 2800);
    }
  }

  async function purgeExpiredTrash(list) {
    var keep = [];
    var purged = 0;
    for (var i = 0; i < list.length; i++) {
      var m = list[i];
      var ts = Date.parse(m.trashAt || '');
      if (isNaN(ts) || Date.now() - ts < 30 * DAY) { keep.push(m); continue; }
      try {
        for (var j = 0; j < (m.photos || []).length; j++) {
          if (m.photos[j].displayId) await AfterglowVault.deleteBlob(m.photos[j].displayId);
          if (m.photos[j].thumbId) await AfterglowVault.deleteBlob(m.photos[j].thumbId);
        }
        if (m.voice && m.voice.blobId) await AfterglowVault.deleteBlob(m.voice.blobId);
        await AfterglowVault.deleteEntry(m.id);
        revokeMemoryPhotoUrls([m]);
        purged++;
      } catch (err) { keep.push(m); }
    }
    return { keep: keep, purged: purged };
  }

  function updateCapsuleUI() {
    var n = capsuleMemories.length;
    if (el.capsuleCount) el.capsuleCount.textContent = String(n);
    if (el.capsuleBtn) el.capsuleBtn.hidden = n === 0;
    if (state.capsuleOpen) renderCapsuleList();
  }

  function renderCapsuleList() {
    if (!el.capsuleList) return;
    var list = capsuleMemories.slice().sort(function (a, b) { return (a.capsuleUntil || '').localeCompare(b.capsuleUntil || ''); });
    el.capsuleEmpty.hidden = list.length > 0;
    el.capsuleList.innerHTML = list.map(function (m) {
      var until = Date.parse(m.capsuleUntil + 'T12:00:00');
      var left = Math.max(0, Math.ceil((until - Date.now()) / DAY));
      return '<article class="trash-item"><div class="trash-item-copy"><span class="trash-date">封存到 ' + esc(m.capsuleUntil) + '</span><h3>' + esc(m.title) + '</h3><p>还有 ' + left + ' 天可以打开。</p></div></article>';
    }).join('');
  }

  function openCapsuleModal() {
    if (!state.unlocked) return;
    state.capsuleOpen = true;
    state.capsuleReturnFocus = document.activeElement;
    el.capsuleModal.hidden = false;
    el.body.classList.add('is-trash-open');
    renderCapsuleList();
    openLayer(el.capsuleModal, { initialFocus: el.capsuleModal.querySelector('.trash-card') });
    window.setTimeout(function () { try { el.capsuleModal.querySelector('.trash-card').focus(); } catch (err) {} }, 40);
  }

  function closeCapsuleModal() {
    closeLayer(el.capsuleModal);
    if (state.capsuleOpen) {
      state.capsuleOpen = false;
      var back = state.capsuleReturnFocus; state.capsuleReturnFocus = null;
      el.capsuleModal.hidden = true;
      el.body.classList.remove('is-trash-open');
      if (back && back.focus) { try { back.focus({ preventScroll: true }); } catch (err) {} }
    } else { el.capsuleModal.hidden = true; el.body.classList.remove('is-trash-open'); }
  }

  function updateTrashUI() {
    var n = trashedMemories.length;
    if (el.trashCount) el.trashCount.textContent = String(n);
    if (el.trashBtn) el.trashBtn.hidden = n === 0;
    if (state.trashOpen) renderTrashList();
  }

  function renderTrashList() {
    if (!el.trashList) return;
    var items = trashedMemories.slice().sort(function (a, b) { return (b.ms || 0) - (a.ms || 0); });
    el.trashEmpty.hidden = items.length > 0;
    el.trashList.innerHTML = items.map(function (m) {
      var p = parts(m.ms || parseDay(m.date));
      var ts = Date.parse(m.trashAt || '');
      var left = Math.max(0, Math.ceil((ts + 30 * DAY - Date.now()) / DAY));
      return '<article class="trash-item"><div class="trash-item-copy"><span class="trash-date">' + p.y + '.' + pad2(p.m) + '.' + pad2(p.d) + '</span><h3>' + esc(m.title) + '</h3><p>' + esc(m.lede || '') + '</p><small>还有 ' + left + ' 天清除</small></div><div class="trash-item-actions"><button type="button" class="trash-restore" data-trash-restore="' + esc(m.id) + '">恢复这一天</button><button type="button" class="trash-purge" data-trash-purge="' + esc(m.id) + '">彻底删除</button></div></article>';
    }).join('');
  }

  function openTrashModal() {
    if (!state.unlocked) return;
    state.trashReturnFocus = document.activeElement;
    state.trashOpen = true;
    el.trashModal.hidden = false;
    el.body.classList.add('is-trash-open');
    renderTrashList();
    openLayer(el.trashModal, { initialFocus: el.trashModal.querySelector('.trash-card') });
    window.setTimeout(function () { try { el.trashModal.querySelector('.trash-card').focus(); } catch (err) {} }, 50);
  }

  function closeTrashModal() {
    closeLayer(el.trashModal);
    if (state.trashOpen) {
      state.trashOpen = false;
      var back = state.trashReturnFocus; state.trashReturnFocus = null;
      el.trashModal.hidden = true;
      el.body.classList.remove('is-trash-open');
      if (back && back.focus) { try { back.focus({ preventScroll: true }); } catch (err) {} }
    } else {
      el.trashModal.hidden = true;
      el.body.classList.remove('is-trash-open');
    }
  }

  async function restoreTrashMemory(id) {
    var m = null;
    for (var i = 0; i < trashedMemories.length; i++) if (trashedMemories[i].id === id) m = trashedMemories[i];
    if (!m) return;
    try {
      delete m.trashAt;
      await AfterglowVault.saveEntry(state.vaultKey, cleanStoredMemory(m));
      await loadVaultData(false);
      updateTrashUI();
      showToast('已把这一天放回时间镜头', 2000);
      scheduleCloudBackup();
    } catch (err) { showToast('没能恢复：' + (err && err.message ? err.message : '请再试一次'), 2600); }
  }

  async function purgeTrashMemory(id) {
    var m = null;
    for (var i = 0; i < trashedMemories.length; i++) if (trashedMemories[i].id === id) m = trashedMemories[i];
    if (!m) return;
    if (!window.confirm('彻底删除《' + m.title + '》？\n它的照片和文字会从本机密文库里清除，不能恢复。')) return;
    try {
      for (var j = 0; j < (m.photos || []).length; j++) {
        if (m.photos[j].displayId) await AfterglowVault.deleteBlob(m.photos[j].displayId);
        if (m.photos[j].thumbId) await AfterglowVault.deleteBlob(m.photos[j].thumbId);
      }
      if (m.voice && m.voice.blobId) await AfterglowVault.deleteBlob(m.voice.blobId);
      await AfterglowVault.deleteEntry(id);
      await loadVaultData(false);
      updateTrashUI();
      showToast('已彻底删除', 2000);
      scheduleCloudBackup();
    } catch (err) { showToast('没能彻底删除：' + (err && err.message ? err.message : '请再试一次'), 2600); }
  }


  /* ---------- V3 私密云备份：浏览器直连 GitHub 私密仓（只上传密文） ---------- */

  var cloudEncoder = new TextEncoder();
  var cloudDecoder = new TextDecoder();
  var cloudBackupQueued = false;
  var cloudRetryTimer = null;
  var cloudRetryUsed = false;

  function cloudTokenPresent() { return !!(state.cloud && state.cloud.token); }

  function cloudTime(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    try { return d.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch (err) { return d.toISOString().slice(0, 16).replace('T', ' '); }
  }

  function cloudSetStatus(text, tone) {
    if (!el.cloudStatus) return;
    el.cloudStatus.textContent = text || '';
    if (tone) el.cloudStatus.dataset.state = tone; else delete el.cloudStatus.dataset.state;
  }

  function updateCloudUI() {
    if (!el.cloudStateLabel) return;
    var connected = cloudTokenPresent();
    el.cloudUnconnected.hidden = connected;
    el.cloudConnected.hidden = !connected;
    el.cloudStateLabel.textContent = connected ? '已连接' : '尚未连接';
    el.cloudStateLabel.dataset.on = connected ? 'true' : 'false';
    el.cloudBtn.classList.toggle('is-connected', connected);
    el.cloudBtn.setAttribute('aria-label', connected ? '私密云备份（已连接）' : '私密云备份');
    el.cloudBtn.title = connected ? '私密云备份 · 已连接' : '私密云备份 · GitHub 密文仓';
    if (connected) {
      el.cloudAccountLine.textContent = '已连接 · ' + (state.cloud.login || CLOUD_OWNER) + ' / ' + CLOUD_REPO;
      el.cloudLastSync.textContent = state.cloud.lastSyncAt
        ? ('上次备份 · ' + cloudTime(state.cloud.lastSyncAt) + ' · ' + (state.cloud.lastCount || 0) + ' 段')
        : (state.cloud.remotePresent ? '私密仓已有快照 · 本机还没有上传' : '还没有备份');
    }
    el.cloudConnect.disabled = state.cloudBusy;
    el.cloudToken.disabled = state.cloudBusy;
    el.cloudBackup.disabled = state.cloudBusy || !state.unlocked;
    el.cloudRestore.disabled = state.cloudBusy;
    el.cloudDisconnect.disabled = state.cloudBusy;
    el.cloudConnect.textContent = state.cloudBusy ? '正在和私密仓通话…' : '验证并连接私密仓';
    if (el.cloudConflict) {
      var showConflict = connected && state.cloudConflict;
      el.cloudConflict.hidden = !showConflict;
      if (showConflict) {
        el.cloudConflictText.textContent = '云端有一份比这台设备上次同步更新的版本（可能来自另一台设备）。为免覆盖对方的修改，自动备份已暂停。请选择从云端恢复，或用本机覆盖云端。';
      }
      el.cloudBtn.classList.toggle('is-conflict', !!showConflict);
    }
    if (typeof updateBackupHint === 'function') updateBackupHint();
  }

  function setCloudBusy(busy) { state.cloudBusy = busy; updateCloudUI(); }

  async function loadCloudSettings() {
    try {
      var s = await AfterglowVault.getSetting('github_sync');
      state.cloud = s && s.token ? s : null;
    } catch (err) { state.cloud = null; }
    updateCloudUI();
  }

  function openCloudModal() {
    if (DEMO_MODE) { showToast('公开演示不连接私密仓。', 1900); return; }
    if (state.cloudOpen) return;
    state.cloudOpen = true;
    state.cloudReturnFocus = document.activeElement;
    el.cloudToken.value = '';
    cloudSetStatus('');
    updateCloudUI();
    el.cloudModal.hidden = false;
    el.body.classList.add('is-cloud-open');
    var cloudFocusTarget = cloudTokenPresent() && state.unlocked ? el.cloudBackup : (cloudTokenPresent() ? el.cloudRestore : el.cloudToken);
    openLayer(el.cloudModal, { initialFocus: cloudFocusTarget });
    window.setTimeout(function () {
      try { cloudFocusTarget.focus(); } catch (err) {}
    }, 50);
    if (state.gateMode === 'setup' && !state.vaultConfig && state.cloud && state.cloud.remotePresent) {
      window.setTimeout(function () { if (state.cloudOpen) restoreCloud(true); }, 300);
    }
  }

  function closeCloudModal() {
    closeLayer(el.cloudModal);
    if (state.cloudOpen) {
      state.cloudOpen = false;
      var back = state.cloudReturnFocus; state.cloudReturnFocus = null;
      el.cloudModal.hidden = true;
      el.body.classList.remove('is-cloud-open');
      if (back && back.focus && !window.AfterglowTrap) { try { back.focus({ preventScroll: true }); } catch (err) {} }
    } else {
      el.cloudModal.hidden = true;
      el.body.classList.remove('is-cloud-open');
    }
    if (typeof updateCloudUI === 'function') updateCloudUI();
  }

  async function ghApi(path, options, token) {
    var headers = {
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Authorization': 'Bearer ' + token
    };
    if (options && options.headers) for (var k in options.headers) headers[k] = options.headers[k];
    var req = Object.assign({}, options || {}, { headers: headers });
    var res;
    try { res = await fetch(CLOUD_API + path, req); }
    catch (netErr) { var ne = new Error('无法连接 GitHub。请检查网络后再试。'); ne.code = 'CLOUD_NETWORK'; throw ne; }
    var text = await res.text();
    var data = null;
    if (text) { try { data = JSON.parse(text); } catch (e) { data = null; } }
    if (!res.ok) {
      var err = new Error((data && data.message) || ('GitHub API HTTP ' + res.status));
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function cloudErrorMessage(err) {
    if (!err) return '云备份出了点问题。';
    if (err.code === 'CLOUD_NETWORK') return err.message;
    if (err.status === 401) return 'token 无效或已过期。请重新创建一个 Fine-grained token。';
    if (err.status === 403) return '这个 token 没有 afterglow-vault 的 Contents 读写权限，或 GitHub 暂时限制了请求。';
    if (err.status === 404) return '找不到私密仓库或密文库文件。请确认 token 已授权给 afterglow-vault。';
    if (err.status === 409) return '私密仓刚刚被另一台设备更新。这次没有覆盖，请重新打开后再试。';
    if (err.status === 422) return 'GitHub 拒绝了这份快照（内容可能过大，或文件版本已变）。';
    if (err.message === 'INVALID_SNAPSHOT') return '私密仓里的快照格式不对，本机密文库没有被改动。';
    if (err instanceof SyntaxError) return '私密仓里的快照无法解析，本机密文库没有被改动。';
    return '云备份出错：' + (err.message || '未知错误');
  }

  function cloudBase64FromBytes(bytes) {
    var chunks = [];
    for (var i = 0; i < bytes.length; i += 0x4000) {
      chunks.push(String.fromCharCode.apply(null, bytes.subarray(i, i + 0x4000)));
    }
    return btoa(chunks.join(''));
  }

  function cloudDecodeBase64Utf8(text) {
    var clean = String(text || '').replace(/\s+/g, '');
    var bin = atob(clean);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return cloudDecoder.decode(bytes);
  }

  async function connectCloud() {
    if (state.cloudBusy) return;
    var token = el.cloudToken.value.trim();
    if (!token) {
      cloudSetStatus('先把 Fine-grained token 粘贴进来，再连接。', 'err');
      try { el.cloudToken.focus(); } catch (err) {}
      return;
    }
    setCloudBusy(true);
    cloudSetStatus('正在验证 token 与私密仓的读写权限…');
    try {
      var repo = await ghApi('/repos/' + CLOUD_OWNER + '/' + CLOUD_REPO, { method: 'GET' }, token);
      if (!repo.private) throw new Error('这个仓库不是私密的。请使用 afterglow-vault 私有仓。');
      if (!repo.permissions || !repo.permissions.push) throw new Error('这个 token 能读取，但没有 Contents 写权限。请把 Contents 设为 Read and write。');
      var remoteFile = null;
      try { remoteFile = await ghApi('/repos/' + CLOUD_OWNER + '/' + CLOUD_REPO + '/contents/' + CLOUD_FILE + '?ref=' + CLOUD_BRANCH, { method: 'GET' }, token); }
      catch (fileErr) { if (fileErr.status !== 404) throw fileErr; }
      var previous = state.cloud;
      var same = previous && previous.token === token;
      var remoteShaNow = remoteFile ? remoteFile.sha : null;
      /* remoteSha 的语义始终是「本机上次同步时看到的远端 manifest sha」：
         - 同 token 重连：保留旧基线；远端若已变化，立刻标出冲突，不静默覆盖；
         - 旧连接记录没有基线：以刚读到的远端 sha 作为基线；
         - 新连接且远端已有快照、本机也有密文库（无论是否已解锁）：标出冲突，让用户明确选择恢复或覆盖。 */
      var hadBaseline = same && previous.remoteSha ? previous.remoteSha : null;
      var baselineSha = remoteShaNow ? (hadBaseline || remoteShaNow) : null;
      var conflictNow = !!(remoteShaNow && hadBaseline && remoteShaNow !== hadBaseline);
      if (!same && remoteShaNow && (state.vaultConfig || state.unlocked)) conflictNow = true;
      /* manifest 的 sha 变了、但内容摘要与本机上次同步时一致 → 只是清单被重写过（比如对方重复上传了同一份内容），不算冲突 */
      if (conflictNow && same && previous.contentDigest) {
        try {
          var mfNow = await cloudRemoteManifest(token, remoteShaNow);
          if (mfNow.manifest && mfNow.manifest.digest && mfNow.manifest.digest === previous.contentDigest) {
            conflictNow = false;
            baselineSha = remoteShaNow;
          }
        } catch (mfErr) {}
      }
      state.cloud = {
        token: token,
        login: (repo.owner && repo.owner.login) || CLOUD_OWNER,
        connectedAt: new Date().toISOString(),
        lastSyncAt: same ? previous.lastSyncAt || null : null,
        lastCommitSha: same ? previous.lastCommitSha || null : null,
        lastCount: same ? previous.lastCount || 0 : 0,
        remotePresent: !!remoteFile,
        remoteSha: baselineSha,
        contentDigest: same ? (previous.contentDigest || null) : null
      };
      await AfterglowVault.putSetting('github_sync', state.cloud);
      el.cloudToken.value = '';
      setCloudBusy(false);
      state.cloudConflict = conflictNow;
      updateCloudUI();
      if (remoteFile) {
        if (!state.vaultConfig && !state.unlocked) {
          cloudSetStatus('已连接。正在把这台设备恢复到私密仓里的密文库…', 'ok');
          window.setTimeout(function () { restoreCloud(true); }, 300);
        } else if (conflictNow) {
          cloudSetStatus('已连接。私密仓里已有一份密文快照，本机也有密文库：请先在上面选择「从云端恢复」或「用本机覆盖云端」。', 'ok');
        } else {
          cloudSetStatus('已连接。私密仓里已有一份密文快照：可以「从私密仓恢复」本机，或「立即加密备份」用本机覆盖云端。', 'ok');
        }
      }
      else {
        cloudSetStatus(state.unlocked ? '已连接。正在第一次加密备份…' : '已连接。私密仓目前是空的。', 'ok');
        if (state.unlocked) scheduleCloudBackup();
      }
      showToast('已连接 GitHub 私密仓', 1700);
    } catch (err) {
      setCloudBusy(false);
      cloudSetStatus(cloudErrorMessage(err), 'err');
    }
  }

  async function disconnectCloud() {
    if (state.cloudBusy || !state.cloud) return;
    if (!window.confirm('断开云备份连接？这只会删除这个浏览器里保存的 token，不会删除私密仓里的密文。')) return;
    try { await AfterglowVault.putSetting('github_sync', null); } catch (err) {}
    state.cloud = null;
    el.cloudToken.value = '';
    updateCloudUI();
    cloudSetStatus('已断开。私密仓里的密文没有被删除。', 'ok');
  }

  function scheduleCloudBackup() {
    if (!cloudTokenPresent() || !state.vaultKey || !state.unlocked) return;
    cloudRetryUsed = false;
    window.setTimeout(function () { backupCloudNow(true); }, 240);
  }

  async function cloudGitBlobSha(bytes) {
    var prefix = cloudEncoder.encode('blob ' + bytes.length + '\0');
    var both = new Uint8Array(prefix.length + bytes.length);
    both.set(prefix, 0); both.set(bytes, prefix.length);
    var hash = await window.crypto.subtle.digest('SHA-1', both);
    var arr = new Uint8Array(hash), out = '';
    for (var i = 0; i < arr.length; i++) out += arr[i].toString(16).padStart(2, '0');
    return out;
  }

  async function cloudSha256Hex(bytes) {
    var hash = await window.crypto.subtle.digest('SHA-256', bytes);
    var arr = new Uint8Array(hash), out = '';
    for (var i = 0; i < arr.length; i++) out += arr[i].toString(16).padStart(2, '0');
    return out;
  }

  /* 内容摘要：只由「每条密文记录的文件路径 + 内容 blob sha」和 config 决定，与导出时间无关。
     两边摘要相同 = 两边的密文库内容完全一致（用来判断「已是最新」/「云端是否真的变过」）。 */
  async function cloudContentDigest(records, config) {
    var lines = records.slice().sort(function (a, b) { return a.path < b.path ? -1 : (a.path > b.path ? 1 : 0); })
      .map(function (r) { return r.path + ':' + r.sha + '\n'; });
    var configHash = 'none';
    try { configHash = await cloudSha256Hex(cloudEncoder.encode(JSON.stringify(config || null))); } catch (err) {}
    return cloudSha256Hex(cloudEncoder.encode(lines.join('') + 'config:' + configHash + '\n'));
  }

  /* 读远端 vault.json（manifest）：返回 { sha, manifest }；manifest 只在是 v2 index 格式时给出。
     已知 sha 时不再重复查 Contents API；manifest 超过 1MB 时 Contents 的 content 为空，所以直接按 sha 读 git/blob。 */
  async function cloudRemoteManifest(token, knownSha) {
    var sha = knownSha || null;
    if (!sha) {
      var meta = await cloudRemoteMeta(token);
      sha = meta && meta.sha ? meta.sha : null;
    }
    if (!sha) return { sha: null, manifest: null };
    try {
      var blob = await ghApi('/repos/' + CLOUD_OWNER + '/' + CLOUD_REPO + '/git/blobs/' + sha, { method: 'GET' }, token);
      var text = blob && blob.content ? cloudDecodeBase64Utf8(blob.content) : '';
      var parsed = text ? JSON.parse(text) : null;
      if (parsed && parsed.format === 'afterglow-vault-index' && parsed.version === 2) return { sha: sha, manifest: parsed };
    } catch (err) {}
    return { sha: sha, manifest: null };
  }

  /* 立即 / 自动加密备份：
     1) 先算本机内容摘要，并读远端 manifest 的摘要——相同就是「已是最新」，不发任何写请求、不生成新提交；
     2) 不同时判断云端自上次同步以来是否真的变过（优先按内容摘要，旧快照退回 manifest sha）；
        变过（或本机没有基线）→ 视为冲突，停下来让用户选恢复 / 覆盖；
     3) 云端没变 → 逐条记录按 blob sha 比对做增量上传（相同的不传，远端多出来的记录删除）；
     4) 强制更新 main 之前再读一次 HEAD，若期间被别的设备推进则放弃（不静默覆盖）。 */
  async function backupCloudNow(auto, force) {
    if (!cloudTokenPresent()) { if (!auto) cloudSetStatus('先连接私密仓才能备份。', 'err'); return false; }
    if (state.cloudBusy) {
      if (auto) cloudBackupQueued = true;
      else cloudSetStatus('正在处理上一个云备份请求，稍等一下。');
      return false;
    }
    if (!state.vaultKey || !state.unlocked) { if (!auto) cloudSetStatus('先解锁这台设备的密文库，才能备份。', 'err'); return false; }
    var token = state.cloud.token;
    setCloudBusy(true);
    cloudSetStatus('正在比对这台设备与云端的密文库…');
    try {
      var snap = await AfterglowVault.exportRawState();
      var limitBytes = cloudEncoder.encode(JSON.stringify(snap));
      if (limitBytes.length > 72 * 1024 * 1024) throw new Error('密文库快照超过 72 MB，这次没有上传。');

      /* 本机每条密文记录：编码一次、算出 git blob sha（后面摘要与逐文件比对共用）。
         sha 计算是纯本地异步摘要，按每批 16 条并行，记录多时明显更快。 */
      var records = [];
      var pendingRecords = [];
      for (var ei = 0; ei < snap.entries.length; ei++) {
        pendingRecords.push({ path: 'records/e_' + snap.entries[ei].id + '.json', bytes: cloudEncoder.encode(JSON.stringify(snap.entries[ei])) });
      }
      for (var bi = 0; bi < snap.blobs.length; bi++) {
        pendingRecords.push({ path: 'records/b_' + snap.blobs[bi].id + '.json', bytes: cloudEncoder.encode(JSON.stringify(snap.blobs[bi])) });
      }
      for (var qi = 0; qi < pendingRecords.length; qi += 16) {
        var batchRecs = pendingRecords.slice(qi, qi + 16);
        var batchShas = await Promise.all(batchRecs.map(function (item) { return cloudGitBlobSha(item.bytes); }));
        for (var qj = 0; qj < batchRecs.length; qj++) {
          records.push({ path: batchRecs[qj].path, bytes: batchRecs[qj].bytes, sha: batchShas[qj] });
        }
      }
      pendingRecords = null;
      var localDigest = await cloudContentDigest(records, snap.config);

      /* 远端当前 manifest 与内容摘要 */
      var remote = await cloudRemoteManifest(token);
      var remoteDigest = remote.manifest && typeof remote.manifest.digest === 'string' ? remote.manifest.digest : null;
      var baseDigest = state.cloud.contentDigest || null;
      var baseSha = state.cloud.remoteSha || null;
      var hasBaseline = !!(baseDigest || baseSha);

      /* 1) 云端内容与本机完全一致 → 已是最新：不写任何东西，顺手把基线校准到云端（也能清掉误报的冲突标记） */
      if (remote.sha && remoteDigest && remoteDigest === localDigest) {
        state.cloud.remoteSha = remote.sha;
        state.cloud.contentDigest = localDigest;
        state.cloud.remotePresent = true;
        state.cloud.lastSyncAt = (remote.manifest && remote.manifest.exportedAt) || state.cloud.lastSyncAt || new Date().toISOString();
        state.cloud.lastCount = snap.entries.length;
        state.cloud.lastBlobCount = snap.blobs.length;
        state.cloudConflict = false;
        try { await AfterglowVault.putSetting('github_sync', state.cloud); } catch (putErr) {}
        updateCloudUI();
        cloudSetStatus('云端已是最新：内容与这台设备的密文库一致，没有重复上传，也没有生成新提交。', 'ok');
        if (!auto) showToast('云端已是最新，无需重复备份', 1900);
        return true;
      }

      /* 2) 覆盖前先判断能不能覆盖 */
      if (!force) {
        if (state.cloudConflict) {
          cloudSetStatus('云端有一份这台设备没见过的内容。这次没有上传；请选择「从云端恢复」或「用本机覆盖云端」。', 'err');
          return false;
        }
        if (remote.sha) {
          /* 云端自上次同步以来是否变过：优先按内容摘要判断；旧快照（没有 digest）退回 manifest sha */
          var remoteIsMine = remoteDigest && baseDigest ? (remoteDigest === baseDigest) : (!!baseSha && remote.sha === baseSha);
          if (!hasBaseline || !remoteIsMine) {
            setCloudConflict(true);
            var detail = remote.manifest && remote.manifest.entries
              ? ('云端现有 ' + remote.manifest.entries.length + ' 段记忆，本机有 ' + snap.entries.length + ' 段。')
              : '';
            cloudSetStatus((hasBaseline
              ? '云端内容与上次同步时不一样了（可能来自另一台设备）。'
              : '云端已有密文快照，但本机没有与它同步过的记录。') + detail + '为避免覆盖，这次没有上传；请选择「从云端恢复」或「用本机覆盖云端」。', 'err');
            return false;
          }
        }
      }
      var repoBase = '/repos/' + CLOUD_OWNER + '/' + CLOUD_REPO;
      var postJson = function (path, body) { return ghApi(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, token); };
      var headRef = await ghApi(repoBase + '/git/ref/heads/' + CLOUD_BRANCH, { method: 'GET' }, token);
      var headSha = headRef && headRef.object && headRef.object.sha;
      if (!headSha) throw new Error('没能读取私密仓的 main 分支。');
      var headCommit = await ghApi(repoBase + '/git/commits/' + headSha, { method: 'GET' }, token);
      var baseTree = headCommit && headCommit.tree && headCommit.tree.sha;
      if (!baseTree) throw new Error('没能读取私密仓的树。');
      var treeData = await ghApi(repoBase + '/git/trees/' + baseTree + '?recursive=1', { method: 'GET' }, token);
      var remoteMap = {};
      (treeData.tree || []).forEach(function (x) { if (x.type === 'blob') remoteMap[x.path] = x.sha; });
      var changes = [];
      var newPaths = {};
      var stats = { added: 0, updated: 0, removed: 0, unchanged: 0 };
      for (var ri = 0; ri < records.length; ri++) {
        var rec = records[ri];
        newPaths[rec.path] = true;
        if (remoteMap[rec.path] === rec.sha) { stats.unchanged++; continue; }
        var rb = await postJson(repoBase + '/git/blobs', { content: cloudBase64FromBytes(rec.bytes), encoding: 'base64' });
        changes.push({ path: rec.path, mode: '100644', type: 'blob', sha: rb.sha });
        if (remoteMap[rec.path]) stats.updated++; else stats.added++;
      }
      Object.keys(remoteMap).forEach(function (path) {
        if (path.indexOf('records/') === 0 && !newPaths[path]) {
          changes.push({ path: path, mode: '100644', type: 'blob', sha: null });
          stats.removed++;
        }
      });

      var snapNow = new Date().toISOString();
      var manifest = { format: 'afterglow-vault-index', version: 2, exportedAt: snapNow, digest: localDigest, config: snap.config, entries: snap.entries.map(function (e) { return e.id; }), blobs: snap.blobs.map(function (b) { return b.id; }) };
      var manifestBytes = cloudEncoder.encode(JSON.stringify(manifest));
      var mblob = await postJson(repoBase + '/git/blobs', { content: cloudBase64FromBytes(manifestBytes), encoding: 'base64' });
      changes.push({ path: CLOUD_FILE, mode: '100644', type: 'blob', sha: mblob.sha });

      var tree = await postJson(repoBase + '/git/trees', { base_tree: baseTree, tree: changes });
      var rootCommit = await postJson(repoBase + '/git/commits', {
        message: 'vault: encrypted snapshot ' + snapNow,
        tree: tree.sha,
        parents: [],
        author: { name: 'Afterglow', email: 'afterglow@local', date: snapNow },
        committer: { name: 'Afterglow', email: 'afterglow@local', date: snapNow }
      });

      /* 覆盖之前再看一眼 main：准备快照期间若被另一台设备推进，就放弃，避免这次 force 更新把它悄悄抹掉 */
      var recheck = await ghApi(repoBase + '/git/ref/heads/' + CLOUD_BRANCH, { method: 'GET' }, token);
      var headNow = recheck && recheck.object && recheck.object.sha;
      if (headNow && headNow !== headSha) {
        var raceErr = new Error('main moved during backup');
        raceErr.status = 409;
        throw raceErr;
      }

      await ghApi(repoBase + '/git/refs/heads/' + CLOUD_BRANCH, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sha: rootCommit.sha, force: true })
      }, token);
      state.cloud.lastSyncAt = snapNow;
      state.cloud.lastCommitSha = rootCommit.sha;
      state.cloud.remotePresent = true;
      state.cloud.remoteSha = mblob.sha;
      state.cloud.contentDigest = localDigest;
      state.cloud.lastCount = snap.entries.length;
      state.cloud.lastBlobCount = snap.blobs.length;
      await AfterglowVault.putSetting('github_sync', state.cloud);
      cloudRetryUsed = false;
      state.cloudConflict = false;
      if (cloudRetryTimer) { window.clearTimeout(cloudRetryTimer); cloudRetryTimer = null; }
      updateCloudUI();
      var wrote = stats.added + stats.updated;
      var changeText = wrote === 0 && stats.removed === 0
        ? ('内容记录没有变化（未变化 ' + stats.unchanged + ' 条），只更新了清单与内容摘要。')
        : ('本次写入 ' + wrote + ' 条记录（新增 ' + stats.added + ' · 更新 ' + stats.updated + ' · 删除 ' + stats.removed + ' · 未变化 ' + stats.unchanged + '）。');
      cloudSetStatus('已增量加密上传 · ' + snap.entries.length + ' 段记忆，' + snap.blobs.length + ' 个密文图片块 · ' + changeText, 'ok');
      if (auto) { if (state.unlocked) showToast('已加密备份到 GitHub 私密仓', 1800); }
      else showToast('已加密上传私密仓', 1800);
      return true;
    } catch (err) {
      if (err && err.status === 409) setCloudConflict(true);
      cloudSetStatus(cloudErrorMessage(err), 'err');
      var willRetry = !!(auto && err && err.code === 'CLOUD_NETWORK' && !cloudRetryUsed);
      if (auto) { if (state.unlocked) showToast(willRetry ? '云端备份网络中断 · 5 秒后自动重试一次' : '云端备份失败：' + cloudErrorMessage(err), 3200); }
      if (willRetry) {
        cloudRetryUsed = true;
        if (cloudRetryTimer) window.clearTimeout(cloudRetryTimer);
        cloudRetryTimer = window.setTimeout(function () { cloudRetryTimer = null; if (state.unlocked && cloudTokenPresent() && !state.cloudBusy) backupCloudNow(true); }, 5000);
      }
      return false;
    } finally {
      setCloudBusy(false);
      if (cloudBackupQueued) { cloudBackupQueued = false; window.setTimeout(function () { backupCloudNow(true); }, 120); }
    }
  }

  async function restoreCloud(skipConfirm) {
    if (state.cloudBusy || !cloudTokenPresent()) { if (!cloudTokenPresent()) cloudSetStatus('先连接私密仓。', 'err'); return; }
    var hasLocal = false;
    try { hasLocal = !!(await AfterglowVault.getConfig()); } catch (err) {}
    var warning = hasLocal
      ? '从私密仓恢复会用云端快照覆盖这台设备当前的密文库（包括本机的照片与文字）。\n\n确定要恢复吗？'
      : '从私密仓恢复会把这台设备变成云端密文库的副本。\n\n确定要恢复吗？';
    if (!skipConfirm && !window.confirm(warning)) return;
    setCloudBusy(true);
    cloudSetStatus('正在读取私密仓里的密文快照…');
    try {
      var token = state.cloud.token;
      var res = await fetch(CLOUD_API + '/repos/' + CLOUD_OWNER + '/' + CLOUD_REPO + '/contents/' + CLOUD_FILE + '?ref=' + CLOUD_BRANCH, {
        headers: { 'Authorization': 'Bearer ' + token, 'Accept': 'application/vnd.github.raw+json', 'X-GitHub-Api-Version': '2022-11-28' }
      });
      if (!res.ok) { var e = new Error('GitHub API HTTP ' + res.status); e.status = res.status; throw e; }
      var text = await res.text();
      var snapshot = null;
      try { snapshot = JSON.parse(text); } catch (parseErr) { snapshot = null; }
      function snapshotLooksOk(s) { return !!(s && (s.format === 'afterglow-vault-snapshot' || s.format === 'afterglow-vault-index')); }
      if (!snapshotLooksOk(snapshot)) {
        // 有些手机内置浏览器会忽略 raw Accept，返回 Contents API 的 metadata（含 base64 content）。先解码这个包装。
        var wrapper = snapshot;
        if (wrapper && typeof wrapper.content === 'string' && wrapper.content.length) {
          try { var inner = JSON.parse(cloudDecodeBase64Utf8(wrapper.content)); if (snapshotLooksOk(inner)) snapshot = inner; } catch (decodeErr) {}
        }
        // 文件大于 1MB 时 metadata.content 会为空：改用相同 sha 的 Git Blob API（始终返回 base64）。
        if (!snapshotLooksOk(snapshot) && wrapper && wrapper.sha) {
          var blobData = await ghApi('/repos/' + CLOUD_OWNER + '/' + CLOUD_REPO + '/git/blobs/' + wrapper.sha, { method: 'GET' }, token);
          if (blobData && blobData.content) {
            try { var inner2 = JSON.parse(cloudDecodeBase64Utf8(blobData.content)); if (snapshotLooksOk(inner2)) snapshot = inner2; } catch (decodeErr2) {}
          }
        }
      }
      if (!snapshotLooksOk(snapshot)) throw new Error('INVALID_SNAPSHOT');
      if (snapshot.format === 'afterglow-vault-index') {
        if (snapshot.version !== 2 || !Array.isArray(snapshot.entries) || !Array.isArray(snapshot.blobs)) throw new Error('INVALID_SNAPSHOT');
        var rbBase = '/repos/' + CLOUD_OWNER + '/' + CLOUD_REPO;
        var rref = await ghApi(rbBase + '/git/ref/heads/' + CLOUD_BRANCH, { method: 'GET' }, token);
        var rcommit = await ghApi(rbBase + '/git/commits/' + rref.object.sha, { method: 'GET' }, token);
        var rtree = await ghApi(rbBase + '/git/trees/' + rcommit.tree.sha + '?recursive=1', { method: 'GET' }, token);
        var rmap = {};
        (rtree.tree || []).forEach(function (x) { if (x.type === 'blob') rmap[x.path] = x.sha; });
        cloudSetStatus('正在读取 ' + snapshot.entries.length + ' 条密文记录…');
        async function readRecordSet(ids, prefix) {
          if (ids.length > 5000) throw new Error('INVALID_SNAPSHOT');
          var out = [];
          for (var i = 0; i < ids.length; i += 8) {
            var chunk = await Promise.all(ids.slice(i, i + 8).map(async function (id) {
              if (!/^[A-Za-z0-9_-]{1,120}$/.test(String(id))) throw new Error('INVALID_SNAPSHOT');
              var sha = rmap['records/' + prefix + id + '.json'];
              if (!sha) throw new Error('INVALID_SNAPSHOT');
              var blobObj = await ghApi(rbBase + '/git/blobs/' + sha, { method: 'GET' }, token);
              if (!blobObj || !blobObj.content) throw new Error('INVALID_SNAPSHOT');
              return JSON.parse(cloudDecodeBase64Utf8(blobObj.content));
            }));
            for (var j = 0; j < chunk.length; j++) out.push(chunk[j]);
          }
          return out;
        }
        var allEntries = await readRecordSet(snapshot.entries, 'e_');
        var allBlobs = await readRecordSet(snapshot.blobs, 'b_');
        snapshot = { format: 'afterglow-vault-snapshot', version: 1, exportedAt: snapshot.exportedAt, config: snapshot.config, entries: allEntries, blobs: allBlobs };
      }
      var counts = await AfterglowVault.importRawState(snapshot);
      state.cloud.lastSyncAt = snapshot.exportedAt || new Date().toISOString();
      state.cloud.remotePresent = true;
      state.cloud.lastCount = counts.entries;
      state.cloudConflict = false;
      try {
        var restoredMeta = await cloudRemoteManifest(state.cloud.token);
        state.cloud.remoteSha = restoredMeta && restoredMeta.sha ? restoredMeta.sha : null;
        state.cloud.contentDigest = restoredMeta && restoredMeta.manifest && typeof restoredMeta.manifest.digest === 'string' ? restoredMeta.manifest.digest : null;
      } catch (metaErr) { state.cloud.remoteSha = null; state.cloud.contentDigest = null; }
      await AfterglowVault.putSetting('github_sync', state.cloud);
      try { sessionStorage.setItem('afterglow-cloud-flash', '已从 GitHub 私密仓恢复 ' + counts.entries + ' 段记忆 · 用主口令解锁'); } catch (flashErr) {}
      closeCloudModal();
      showToast('已从私密仓恢复 · 即将重新上锁', 2200);
      window.setTimeout(function () { location.reload(); }, 700);
    } catch (err) {
      setCloudBusy(false);
      cloudSetStatus(cloudErrorMessage(err), 'err');
    }
  }

  function exportVaultFile() {
    if (!state.unlocked || !state.vaultKey) { cloudSetStatus('先解锁密文库，再导出加密文件。', 'err'); return; }
    if (state.cloudBusy) return;
    setCloudBusy(true);
    cloudSetStatus('正在准备加密文件…');
    AfterglowVault.exportRawState().then(function (snapshot) {
      var data = JSON.stringify(snapshot);
      var blob = new Blob([data], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'afterglow-' + TODAY_STR + '.afterglow';
      document.body.appendChild(a); a.click(); a.remove();
      window.setTimeout(function () { URL.revokeObjectURL(a.href); }, 1500);
      cloudSetStatus('已导出加密文件 · ' + snapshot.entries.length + ' 段记忆。恢复时需要原主口令。', 'ok');
      showToast('已导出加密 .afterglow 文件', 1900);
      setCloudBusy(false);
    }).catch(function (err) {
      setCloudBusy(false);
      cloudSetStatus('没能导出：' + (err && err.message ? err.message : '未知错误'), 'err');
    });
  }

  async function importVaultFile(file) {
    if (!file) return;
    if (state.cloudBusy) return;
    cloudSetStatus('正在检查这份 .afterglow 加密文件…');
    try {
      if (file.size > 80 * 1024 * 1024) throw new Error('文件超过 80 MB。');
      var text = await file.text();
      var snapshot = null;
      try { snapshot = JSON.parse(text); } catch (err) { throw new Error('INVALID_SNAPSHOT'); }
      if (!snapshot || snapshot.format !== 'afterglow-vault-snapshot' || snapshot.version !== 1) throw new Error('INVALID_SNAPSHOT');
      var hasLocal = false;
      try { hasLocal = !!(await AfterglowVault.getConfig()); } catch (err) {}
      if (hasLocal && !window.confirm('导入会用这份加密文件覆盖这台设备当前的密文库（包括本机的照片与文字）。确定要导入吗？')) { el.cloudImportInput.value = ''; return; }
      setCloudBusy(true);
      var counts = await AfterglowVault.importRawState(snapshot);
      try { sessionStorage.setItem('afterglow-cloud-flash', '已从 .afterglow 文件导入 ' + counts.entries + ' 段记忆 · 用原主口令解锁'); } catch (err) {}
      closeCloudModal();
      showToast('已导入加密文件 · 即将重新上锁', 2200);
      window.setTimeout(function () { location.reload(); }, 600);
    } catch (err) {
      setCloudBusy(false);
      cloudSetStatus(cloudErrorMessage(err), 'err');
    } finally {
      el.cloudImportInput.value = '';
    }
  }

  /* ---------- V2 全文搜索 ---------- */

  function searchTokens(query) {
    return String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  }

  function highlightText(text, tokens) {
    text = String(text || '');
    if (!tokens || !tokens.length) return esc(text);
    var lower = text.toLowerCase();
    var ranges = [];
    tokens.forEach(function (t) {
      if (!t) return;
      var from = 0, at;
      while ((at = lower.indexOf(t, from)) >= 0 && ranges.length < 24) {
        ranges.push([at, at + t.length]);
        from = at + t.length;
      }
    });
    if (!ranges.length) return esc(text);
    ranges.sort(function (a, b) { return a[0] - b[0]; });
    var merged = [];
    ranges.forEach(function (r) {
      if (merged.length && r[0] <= merged[merged.length - 1][1]) merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], r[1]);
      else merged.push([r[0], r[1]]);
    });
    var out = '', pos = 0;
    merged.forEach(function (r) {
      out += esc(text.slice(pos, r[0])) + '<mark>' + esc(text.slice(r[0], r[1])) + '</mark>';
      pos = r[1];
    });
    out += esc(text.slice(pos));
    return out;
  }

  function searchSnippet(m, tokens) {
    var parts = [];
    if (m.lede) parts.push(m.lede);
    (m.body || []).forEach(function (p) { parts.push(p); });
    if (m.quote) parts.push(m.quote);
    (m.notes || []).forEach(function (n) { parts.push(n.text); });
    if (m.tags && m.tags.length) parts.push(m.tags.map(function (t) { return '# ' + t; }).join(' '));
    var hit = parts.filter(function (p) { var low = String(p).toLowerCase(); return tokens.some(function (t) { return low.indexOf(t) >= 0; }); })[0] || parts[0] || m.title || '';
    hit = String(hit);
    if (hit.length > 120) {
      var idx = 0;
      for (var i = 0; i < tokens.length; i++) { var at = hit.toLowerCase().indexOf(tokens[i]); if (at >= 0) { idx = at; break; } }
      var start = Math.max(0, idx - 36);
      hit = (start > 0 ? '…' : '') + hit.slice(start, start + 116) + (start + 116 < hit.length ? '…' : '');
    }
    return hit;
  }

  function searchFilterActive() {
    var f = state.searchFilter || {};
    return !!(f.year || f.tag || f.weather);
  }

  function searchMemories(tokens) {
    var f = state.searchFilter || {};
    var out = [];
    memories.forEach(function (m) {
      var mp = parts(m.ms);
      if (f.year && String(mp.y) !== String(f.year)) return;
      if (f.tag && (m.tags || []).indexOf(f.tag) < 0) return;
      if (f.weather && m.weather !== f.weather) return;
      var hay = [m.title || '', m.lede || '', (m.body || []).join(' '), m.quote || '', (m.notes || []).map(function (n) { return n.text; }).join(' '), (m.tags || []).join(' '), m.chapter || '', m.date.replace(/-/g, '.'), m.date, m.place || '', (window.AfterglowMood ? window.AfterglowMood.label(m.weather) : '')].join('\n').toLowerCase();
      if (tokens.length && !tokens.every(function (t) { return hay.indexOf(t) >= 0; })) return;
      var score = tokens.length ? 0 : m.ms;
      tokens.forEach(function (t) {
        if ((m.title || '').toLowerCase().indexOf(t) >= 0) score += 50;
        if ((m.tags || []).join(' ').toLowerCase().indexOf(t) >= 0) score += 20;
        if ((m.lede || '').toLowerCase().indexOf(t) >= 0) score += 10;
        if ((m.body || []).join(' ').toLowerCase().indexOf(t) >= 0) score += 5;
      });
      out.push({ m: m, score: score });
    });
    out.sort(function (a, b) { return (b.score - a.score) || (b.m.ms - a.m.ms); });
    return out.map(function (r) { return r.m; });
  }

  function renderSearchFilters() {
    if (!el.searchFilters) return;
    if (!memories.length) { el.searchFilters.hidden = true; el.searchFilters.innerHTML = ''; return; }
    var f = state.searchFilter;
    var years = {}, tags = {}, weathers = {};
    memories.forEach(function (m) {
      var y = String(parts(m.ms).y); years[y] = (years[y] || 0) + 1;
      (m.tags || []).forEach(function (t) { tags[t] = (tags[t] || 0) + 1; });
      if (m.weather && window.AfterglowMood && AfterglowMood.get(m.weather)) weathers[m.weather] = (weathers[m.weather] || 0) + 1;
    });
    var yearList = Object.keys(years).sort(function (a, b) { return Number(b) - Number(a); });
    var tagList = Object.keys(tags).sort(function (a, b) { return tags[b] - tags[a]; }).slice(0, 8);
    var weatherList = Object.keys(weathers);
    function chip(kind, value, label, active, count) {
      return '<button type="button" class="s-filter-chip' + (active ? ' is-active' : '') + '" data-sfilter="' + kind + '" data-value="' + esc(value) + '" aria-pressed="' + (active ? 'true' : 'false') + '">' + esc(label) + '<i>' + count + '</i></button>';
    }
    var html = '';
    if (yearList.length > 1 || f.year) {
      html += '<div class="s-filter-row"><span class="s-filter-cap">年份</span>' + yearList.map(function (y) { return chip('year', y, y, f.year === y, years[y]); }).join('') + '</div>';
    }
    if (tagList.length) {
      html += '<div class="s-filter-row"><span class="s-filter-cap">标签</span>' + tagList.map(function (t) { return chip('tag', t, '# ' + t, f.tag === t, tags[t]); }).join('') + '</div>';
    }
    if (weatherList.length) {
      html += '<div class="s-filter-row"><span class="s-filter-cap">天气</span>' + weatherList.map(function (w) { return chip('weather', w, AfterglowMood.label(w), f.weather === w, weathers[w]); }).join('') + '</div>';
    }
    if (searchFilterActive()) html += '<div class="s-filter-row s-filter-row--clear"><button type="button" class="s-filter-clear" data-sfilter="clear">清除筛选</button></div>';
    el.searchFilters.innerHTML = html;
    el.searchFilters.hidden = !html;
  }

  function renderSearch(query) {
    var q = String(query || '').trim();
    var tokens = searchTokens(q);
    renderSearchFilters();
    var active = searchFilterActive();
    if (!tokens.length && !active) {
      el.searchSummary.textContent = '在标题、正文、小记事与标签里寻找，也可以按年份、标签或天气缩小范围。';
      var tagCount = Object.create(null);
      memories.forEach(function (m) { (m.tags || []).forEach(function (t) { tagCount[t] = (tagCount[t] || 0) + 1; }); });
      var hints = Object.keys(tagCount).sort(function (a, b) { return tagCount[b] - tagCount[a]; }).slice(0, 6);
      var empty = '<div class="search-empty"><span class="se-mark" aria-hidden="true">✦</span><p>' + (memories.length ? '想找哪一天？写一个词，或从这些标签开始。' : '密文库还是空的，搜索会在你上传第一组照片之后醒来。') + '</p>';
      if (hints.length) empty += '<div class="search-hints">' + hints.map(function (t) { return '<button type="button" data-search-hint="' + esc(t) + '">' + esc(t) + '</button>'; }).join('') + '</div>';
      empty += '</div>';
      el.searchResults.innerHTML = empty;
      return;
    }
    var matches = searchMemories(tokens);
    if (!matches.length) {
      el.searchSummary.textContent = active ? '没有符合这些筛选条件的日子。' : '没有找到包含这些词的日子。';
      el.searchResults.innerHTML = '<div class="search-empty"><span class="se-mark" aria-hidden="true">∅</span><p>' + (active ? '换个筛选条件，或点「清除筛选」再试。' : '试试更短一点的词，或者少一个条件。') + '</p></div>';
      return;
    }
    var shown = matches.slice(0, 60);
    el.searchSummary.textContent = '找到 ' + matches.length + ' 段' + (q ? ('与「' + q + '」有关') : '符合筛选条件') + '的记忆' + (matches.length > shown.length ? '（显示前 ' + shown.length + ' 段，可再加筛选条件缩小范围）' : '');
    var html = '';
    shown.forEach(function (m) {
      html += '<button class="search-result" type="button" data-search-id="' + esc(m.id) + '">' +
        '<span class="search-thumb"><img src="' + esc(thumbOf(m)) + '" alt="" loading="lazy"></span>' +
        '<span class="search-result-copy"><span class="search-result-date">' + m.date.replace(/-/g, '.') + ' · ' + esc(m.weekday) + '</span><span class="search-result-title">' + highlightText(m.title, tokens) + '</span><span class="search-result-snippet">' + highlightText(searchSnippet(m, tokens), tokens) + '</span></span>' +
        '<span class="search-result-arrow" aria-hidden="true">↗</span>' +
      '</button>';
    });
    el.searchResults.innerHTML = html;
  }

  function openSearch() {
    if (!state.unlocked) return;
    if (state.view === 'studio') { showToast('先保存或取消这一天的编辑，再开始搜索。', 2400); return; }
    state.searchReturnFocus = document.activeElement;
    state.searchOpen = true;
    el.searchLayer.hidden = false;
    el.body.classList.add('is-search-open');
    el.searchInput.value = '';
    state.searchFilter = { year: '', tag: '', weather: '' };
    renderSearch('');
    openLayer(el.searchLayer, { initialFocus: el.searchInput });
    window.setTimeout(function () { try { el.searchInput.focus(); } catch (err) {} }, 40);
  }

  function closeSearch() {
    closeLayer(el.searchLayer);
    if (state.searchOpen) {
      state.searchOpen = false;
      el.searchLayer.hidden = true;
      el.body.classList.remove('is-search-open');
      var back = state.searchReturnFocus;
      state.searchReturnFocus = null;
      if (back && back.focus) { try { back.focus({ preventScroll: true }); } catch (err) {} }
    } else {
      el.searchLayer.hidden = true;
      el.body.classList.remove('is-search-open');
    }
  }

  function chooseSearchResult(id) {
    var m = memoriesById[id];
    if (!m) return;
    state.detailReturn = state.view === 'index' ? 'index' : 'lens';
    if (state.view === 'index') state.indexScroll = window.scrollY;
    closeSearch();
    navigate('/day/' + encodeURIComponent(id));
  }

  el.searchBtn.addEventListener('click', openSearch);
  el.searchClose.addEventListener('click', closeSearch);
  el.searchLayer.addEventListener('click', function (e) {
    if (e.target.closest && e.target.closest('[data-action="search-close"]')) { closeSearch(); return; }
    var hint = e.target.closest ? e.target.closest('[data-search-hint]') : null;
    if (hint) { el.searchInput.value = hint.getAttribute('data-search-hint'); renderSearch(el.searchInput.value); return; }
    var res = e.target.closest ? e.target.closest('[data-search-id]') : null;
    if (res) chooseSearchResult(res.getAttribute('data-search-id'));
  });
  el.searchInput.addEventListener('input', function () { renderSearch(el.searchInput.value); });

  /* ---------- V2 照片灯箱 ---------- */

  var lb = { open: false, photos: [], index: 0, opener: null, timer: null };
  var lbCtl = null;

  function renderLightbox() {
    var p = lb.photos[lb.index];
    if (!p) return;
    if (lbCtl) { try { lbCtl.reset(); } catch (err) {} }
    el.lbImage.src = p.src;
    el.lbImage.alt = p.alt || p.caption || '照片';
    el.lbCaption.textContent = p.caption || '';
    el.lbCaption.hidden = !p.caption;
    el.lbCounter.textContent = pad2(lb.index + 1) + ' / ' + pad2(lb.photos.length);
    var multi = lb.photos.length > 1;
    el.lbPrev.hidden = !multi;
    el.lbNext.hidden = !multi;
  }

  function openLightbox(photos, index) {
    if (!photos || !photos.length) return;
    if (lb.timer) { window.clearInterval(lb.timer); lb.timer = null; }
    lb.photos = photos;
    lb.index = clamp(Number(index) || 0, 0, photos.length - 1);
    lb.opener = document.activeElement;
    lb.open = true;
    el.lightbox.hidden = false;
    el.body.classList.add('is-lightbox-open');
    renderLightbox();
    openLayer(el.lightbox, { initialFocus: el.lbClose });
    window.setTimeout(function () { try { el.lbClose.focus(); } catch (err) {} }, 40);
  }

  function closeLightbox() {
    closeLayer(el.lightbox);
    if (lbCtl) { try { lbCtl.reset(); } catch (err) {} }
    if (lb.timer) { window.clearInterval(lb.timer); lb.timer = null; }
    if (!lb.open) { el.lightbox.hidden = true; el.body.classList.remove('is-lightbox-open'); return; }
    lb.open = false;
    el.lightbox.hidden = true;
    el.body.classList.remove('is-lightbox-open');
    el.lbImage.removeAttribute('src');
    var back = lb.opener; lb.opener = null;
    if (back && back.focus) { try { back.focus({ preventScroll: true }); } catch (err) {} }
  }

  function stepLightbox(dir) {
    if (!lb.open) return;
    lb.index = (lb.index + dir + lb.photos.length) % lb.photos.length;
    renderLightbox();
  }

  function startSlideshow(photos, index) {
    openLightbox(photos, index || 0);
    lb.timer = window.setInterval(function () { if (lb.open) stepLightbox(1); }, 3600);
  }

  function openLightboxForMemory(m, index) {
    if (!m || !m.photos) return;
    var photos = m.photos.map(function (p, i) {
      return { src: p.src || p.displayUrl, thumb: p.thumb || p.thumbUrl, caption: p.caption || '', alt: p.alt || p.caption || (m.title + ' · 第 ' + (i + 1) + ' 张') };
    });
    openLightbox(photos, index);
  }

  el.lbClose.addEventListener('click', closeLightbox);
  el.lbPrev.addEventListener('click', function () { stepLightbox(-1); });
  el.lbNext.addEventListener('click', function () { stepLightbox(1); });
  el.lightbox.addEventListener('click', function (e) {
    if (e.target.closest && e.target.closest('[data-action="lightbox-close"]')) closeLightbox();
  });

  /* =====================================================================
     V4 · 安全默认值、设置、筛选、导出与回顾增强
     ===================================================================== */

  /* ---------- 浮层：焦点陷阱与背景 inert ---------- */
  function openLayer(layer, options) {
    if (!layer) return;
    if (window.AfterglowTrap) { try { AfterglowTrap.open(layer, options || {}); } catch (err) {} }
  }
  function closeLayer(layer) {
    if (!layer) return;
    if (window.AfterglowTrap) { try { AfterglowTrap.close(layer); } catch (err) {} }
  }

  /* ---------- 自动上锁 ---------- */
  var AUTOLOCK_KEY = 'afterglow-autolock-v1';
  var autolock = null;

  function loadAutoLockConfig() {
    var def = { idleMs: 15 * 60000, hiddenMs: 5 * 60000 };
    try {
      var raw = JSON.parse(localStorage.getItem(AUTOLOCK_KEY) || 'null');
      if (raw && typeof raw.idleMs === 'number' && raw.idleMs >= 0 && typeof raw.hiddenMs === 'number' && raw.hiddenMs >= 0) return { idleMs: raw.idleMs, hiddenMs: raw.hiddenMs };
    } catch (err) {}
    return def;
  }
  function saveAutoLockConfig(cfg) {
    try { localStorage.setItem(AUTOLOCK_KEY, JSON.stringify(cfg)); } catch (err) {}
  }
  function hideIdleWarn() { if (el.idleWarn) el.idleWarn.hidden = true; }
  function showIdleWarn(seconds) {
    if (!el.idleWarn) return;
    el.idleWarn.hidden = false;
    el.idleWarnText.innerHTML = '闲置太久，密文库将在 <b>' + Math.max(0, Math.ceil(seconds)) + '</b> 秒后自动上锁。';
  }
  async function autoLockNow(reason) {
    hideIdleWarn();
    if (!state.unlocked) return;
    /* 正在重新加密密文库、压缩/保存照片或跑云请求时先不锁，等这一刻忙完再重新计时。 */
    if (state.settingsPassBusy) { if (autolock) { try { autolock.reset(); } catch (err) {} } return; }
    if (state.view === 'studio' && window.AfterglowStudio && AfterglowStudio.isBusy && AfterglowStudio.isBusy()) {
      if (autolock) { try { autolock.reset(); } catch (err) {} }
      return;
    }
    if (state.cloudBusy) { if (autolock) { try { autolock.reset(); } catch (err) {} } return; }
    await lockApp({ auto: true, reason: reason });
  }
  function initAutolock() {
    if (DEMO_MODE || !window.AfterglowAutolock) return;
    var cfg = loadAutoLockConfig();
    autolock = window.AfterglowAutolock.create({
      idleMs: cfg.idleMs, hiddenMs: cfg.hiddenMs, warnMs: 30000,
      onWarn: function (sec) { showIdleWarn(sec); },
      onCancel: function () { hideIdleWarn(); },
      onLock: function (reason) { autoLockNow(reason); }
    });
  }
  function applyAutolockConfig(cfg) {
    saveAutoLockConfig(cfg);
    if (autolock && autolock.setOptions) {
      try { autolock.setOptions(cfg); if (state.unlocked) autolock.reset(); } catch (err) {}
    }
  }
  /* 上锁时清掉设置面板里可能残留的敏感字段与新恢复密钥文本（待确认的恢复密钥仍留在内存状态里）。 */
  function scrubSettingsSecrets() {
    if (el.setOldPass) el.setOldPass.value = '';
    if (el.setNewPass) el.setNewPass.value = '';
    if (el.setNewConfirm) el.setNewConfirm.value = '';
    if (el.setPlainPass) el.setPlainPass.value = '';
    if (el.setRecoveryKey) el.setRecoveryKey.textContent = '';
    if (el.setPassStatus) el.setPassStatus.textContent = '';
    if (el.setPlainStatus) el.setPlainStatus.textContent = '';
    if (el.setPersistStatus) el.setPersistStatus.textContent = '';
    if (el.setNewRecovery) el.setNewRecovery.hidden = true;
    if (el.setPassForm) el.setPassForm.hidden = false;
    if (el.setStrength) { el.setStrength.hidden = true; el.setStrength.removeAttribute('data-level'); }
  }

  /* ---------- 持久化存储与备份提醒 ---------- */
  var persistAsked = false;
  async function ensurePersist() {
    if (DEMO_MODE || persistAsked || !window.AfterglowVault || !AfterglowVault.requestPersist) return;
    persistAsked = true;
    try { await AfterglowVault.requestPersist(); } catch (err) {}
  }

  var BACKUP_HINT_KEY = 'afterglow-backup-hint-dismissed';
  function backupHintDismissed() {
    try {
      var t = Number(localStorage.getItem(BACKUP_HINT_KEY) || 0);
      return !!t && (Date.now() - t) < 3 * DAY;
    } catch (err) { return false; }
  }
  function updateBackupHint() {
    if (!el.indexBackupHint) return;
    if (DEMO_MODE || !state.unlocked || !memories.length || backupHintDismissed()) { el.indexBackupHint.hidden = true; return; }
    var connected = cloudTokenPresent();
    var last = state.cloud && state.cloud.lastSyncAt ? Date.parse(state.cloud.lastSyncAt) : 0;
    var ageDays = last ? Math.floor((Date.now() - last) / DAY) : -1;
    var html = '';
    if (!connected) {
      html = '<span class="index-hint-dot" aria-hidden="true"></span><span>这个密文库目前只在这台设备上：清除站点数据会全部丢失。可以连上 GitHub 私密仓，把密文自动备份一份。</span><button type="button" class="index-hint-cta" data-action="open-cloud">去云备份 →</button><button type="button" class="index-hint-x" data-action="dismiss-backup-hint" aria-label="最近三天不再提醒">×</button>';
    } else if (!last || ageDays >= 7) {
      html = '<span class="index-hint-dot" aria-hidden="true"></span><span>' + (last ? ('上次加密备份已经是 ' + ageDays + ' 天前了。') : '私密仓还没有收到这台设备的备份。') + '</span><button type="button" class="index-hint-cta" data-action="open-cloud">去云备份 →</button><button type="button" class="index-hint-x" data-action="dismiss-backup-hint" aria-label="最近三天不再提醒">×</button>';
    }
    if (!html) { el.indexBackupHint.hidden = true; el.indexBackupHint.innerHTML = ''; return; }
    el.indexBackupHint.innerHTML = html;
    el.indexBackupHint.hidden = false;
  }

  /* ---------- 设置：自动上锁 / 修改主口令 / 存储 / 明文导出 ---------- */
  function fmtBytes(n) {
    if (!n) return '0 KB';
    if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
    return Math.max(1, Math.round(n / 1024)) + ' KB';
  }
  function settingsPassStatus(text, tone) {
    if (!el.setPassStatus) return;
    el.setPassStatus.textContent = text || '';
    if (tone) el.setPassStatus.setAttribute('data-tone', tone); else el.setPassStatus.removeAttribute('data-tone');
  }
  function clearStrengthError() {
    if (el.setPassStatus && el.setPassStatus.getAttribute('data-tone') === 'err') settingsPassStatus('');
  }
  async function refreshSettingsStorage() {
    if (!window.AfterglowVault || !AfterglowVault.storageStatus) return;
    try {
      var st = await AfterglowVault.storageStatus();
      if (el.setStorageText) {
        var bits = [];
        bits.push('本机站点占用约 ' + fmtBytes(st.usage) + (st.quota ? '（浏览器给的额度约 ' + fmtBytes(st.quota) + '）' : ''));
        bits.push('持久化存储：' + (st.persisted ? '已开启，浏览器不会在磁盘紧张时自动清掉它' : '未开启，磁盘紧张时浏览器可能清掉站点数据'));
        el.setStorageText.textContent = bits.join(' · ');
      }
      if (el.setPersistBtn) {
        el.setPersistBtn.disabled = !!st.persisted;
        el.setPersistBtn.textContent = st.persisted ? '持久化存储已开启' : '申请持久化存储';
      }
    } catch (err) {}
    if (el.setBackupText) {
      if (cloudTokenPresent()) {
        el.setBackupText.textContent = state.cloud.lastSyncAt
          ? ('云备份已连接 · 上次备份 ' + cloudTime(state.cloud.lastSyncAt) + '。每次保存都会自动上传新的密文记录。')
          : '云备份已连接，但还没有成功备份过；可以到「云备份」里点「立即加密备份」。';
      } else {
        el.setBackupText.textContent = '还没有连接云备份。没有云端副本时，清除站点数据或换设备都会丢失密文库；连接 GitHub 私密仓后只上传密文。';
      }
    }
  }
  function openSettings() {
    if (DEMO_MODE || !state.unlocked) { showToast('公开演示不打开设置。', 1800); return; }
    if (state.settingsOpen) return;
    state.settingsOpen = true;
    state.settingsReturnFocus = document.activeElement;
    el.settingsModal.hidden = false;
    el.body.classList.add('is-settings-open');
    if (el.settingsCard) el.settingsCard.scrollTop = 0;
    var cfg = loadAutoLockConfig();
    if (el.setIdle) el.setIdle.value = String(cfg.idleMs);
    if (el.setHidden) el.setHidden.value = String(cfg.hiddenMs);
    if (el.setPassForm) el.setPassForm.hidden = false;
    if (el.setNewRecovery) el.setNewRecovery.hidden = true;
    [el.setOldPass, el.setNewPass, el.setNewConfirm].forEach(function (i) { if (i) i.value = ''; });
    if (el.setPassSubmit) el.setPassSubmit.disabled = false;
    settingsPassStatus('');
    paintStrength(el.setStrength, '');
    if (el.setPersistStatus) el.setPersistStatus.textContent = '';
    if (el.setPlainStatus) el.setPlainStatus.textContent = '';
    if (el.setPlainPass) el.setPlainPass.value = '';
    refreshSettingsStorage();
    if (state.settingsRecoveryPending && state.settingsNewRecoveryKey) {
      /* 新恢复密钥还没被确认收好（例如期间被自动上锁）：重新展示它，而不是直接回到修改表单。 */
      el.setPassForm.hidden = true;
      el.setNewRecovery.hidden = false;
      el.setRecoveryKey.textContent = state.settingsNewRecoveryKey;
      el.setRecoveryAck.checked = false;
      el.setRecoveryDone.disabled = true;
      el.setRecoveryCopy.textContent = '复制恢复密钥';
      settingsPassStatus('请先把这把新的恢复密钥收好并勾选确认。它只再显示这一次。', 'ok');
    }
    openLayer(el.settingsModal, { initialFocus: el.settingsCard });
  }
  function closeSettings() {
    if (state.settingsPassBusy) { showToast('正在重新加密密文库，请稍等片刻…', 2200); return; }
    if (!state.settingsOpen) { el.settingsModal.hidden = true; el.body.classList.remove('is-settings-open'); return; }
    state.settingsOpen = false;
    el.settingsModal.hidden = true;
    el.body.classList.remove('is-settings-open');
    closeLayer(el.settingsModal);
  }
  async function submitPassphraseChange(e) {
    if (e) e.preventDefault();
    if (state.settingsPassBusy) return;
    var oldPass = el.setOldPass.value;
    var newPass = el.setNewPass.value;
    var confirmPass = el.setNewConfirm.value;
    if (!oldPass) { settingsPassStatus('先写下现在的主口令。', 'err'); el.setOldPass.focus(); return; }
    if (newPass.trim().length < 8) { settingsPassStatus('新的主口令至少要有 8 个字符。', 'err'); el.setNewPass.focus(); return; }
    if (newPass !== confirmPass) { settingsPassStatus('两次写下的新主口令不一样。', 'err'); el.setNewConfirm.focus(); return; }
    if (newPass === oldPass) { settingsPassStatus('新的主口令和现在的一样，没有变化。', 'err'); el.setNewPass.focus(); return; }
    if (!state.vaultKey) { settingsPassStatus('密文库未解锁，先回到时间镜头再试。', 'err'); return; }
    state.settingsPassBusy = true;
    if (el.setPassSubmit) el.setPassSubmit.disabled = true;
    try {
      settingsPassStatus('正在验证现在的主口令…');
      var ok = await AfterglowVault.verifyPassphrase(oldPass);
      if (!state.unlocked) return;
      if (!ok) {
        settingsPassStatus('现在的主口令不对，没有任何改动。', 'err');
        el.setOldPass.focus();
        return;
      }
      settingsPassStatus('旧口令正确。正在生成新密钥并重新加密全部记忆与照片，这一步可能要几十秒…');
      var prepared = await AfterglowVault.prepareRekey(state.vaultKey, newPass);
      if (!state.unlocked) return; /* 准备期间已上锁：不提交，原密文库保持原样 */
      await AfterglowVault.commitRekey(prepared);
      state.vaultConfig = prepared.config;
      if (!state.unlocked) return; /* 提交后立刻上锁：新口令/新恢复密钥已落盘，解锁时需用新口令 */
      state.vaultKey = prepared.key;
      state.settingsNewRecoveryKey = prepared.recoveryKey;
      state.settingsRecoveryPending = true;
      [el.setOldPass, el.setNewPass, el.setNewConfirm].forEach(function (i) { i.value = ''; });
      if (window.AfterglowDraft && AfterglowDraft.clear) { try { AfterglowDraft.clear(); } catch (err) {} }
      try { await loadVaultData(false); } catch (err) {}
      if (state.view !== 'studio') { try { applyRoute(); } catch (err) {} }
      el.setPassForm.hidden = true;
      el.setNewRecovery.hidden = false;
      el.setRecoveryKey.textContent = prepared.recoveryKey;
      el.setRecoveryAck.checked = false;
      el.setRecoveryDone.disabled = true;
      el.setRecoveryCopy.textContent = '复制恢复密钥';
      settingsPassStatus('');
      scheduleCloudBackup();
    } catch (err) {
      settingsPassStatus('没能修改主口令（原密文库没有被改动）：' + (err && err.message ? err.message : '未知错误'), 'err');
    } finally {
      state.settingsPassBusy = false;
      if (el.setPassSubmit) el.setPassSubmit.disabled = false;
    }
  }
  function finishSettingsRecovery() {
    if (!el.setRecoveryAck.checked) return;
    el.setNewRecovery.hidden = true;
    el.setPassForm.hidden = false;
    state.settingsNewRecoveryKey = '';
    state.settingsRecoveryPending = false;
    settingsPassStatus('主口令和恢复密钥已更新，旧的已经失效。', 'ok');
    refreshSettingsStorage();
    showToast('主口令与恢复密钥已更新', 2200);
  }
  async function persistNow() {
    if (!window.AfterglowVault || !AfterglowVault.requestPersist) return;
    if (el.setPersistBtn) el.setPersistBtn.disabled = true;
    if (el.setPersistStatus) el.setPersistStatus.textContent = '正在向浏览器申请…';
    try {
      var r = await AfterglowVault.requestPersist();
      if (el.setPersistStatus) el.setPersistStatus.textContent = r.persisted ? '已开启持久化存储。' : (r.supported ? '浏览器这次没有同意持久化（安装为 PWA 或经常访问后再试）。' : '这个浏览器不支持持久化存储。');
    } catch (err) {
      if (el.setPersistStatus) el.setPersistStatus.textContent = '申请失败，请稍后再试。';
    }
    refreshSettingsStorage();
  }
  async function exportPlainBackup() {
    if (state.plainExportBusy) return;
    var pass = el.setPlainPass.value;
    if (!pass) {
      el.setPlainStatus.textContent = '先输入主口令确认。';
      el.setPlainStatus.setAttribute('data-tone', 'err');
      el.setPlainPass.focus();
      return;
    }
    state.plainExportBusy = true;
    if (el.setPlainExport) el.setPlainExport.disabled = true;
    el.setPlainStatus.textContent = '正在验证主口令…';
    el.setPlainStatus.removeAttribute('data-tone');
    try {
      var ok = await AfterglowVault.verifyPassphrase(pass);
      if (!ok) {
        el.setPlainStatus.textContent = '主口令不对，没有导出任何内容。';
        el.setPlainStatus.setAttribute('data-tone', 'err');
        return;
      }
      el.setPlainStatus.textContent = '正在解密并打包全部记忆、照片与语音…';
      var data = await AfterglowVault.exportPlainData(state.vaultKey);
      var blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'afterglow-plain-' + TODAY_STR + '.json';
      document.body.appendChild(a); a.click(); a.remove();
      window.setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
      el.setPlainPass.value = '';
      el.setPlainStatus.textContent = '已导出 ' + data.entries.length + ' 段记忆（约 ' + fmtBytes(blob.size) + '）。这是未加密文件，请妥善保管、用完即删。';
      el.setPlainStatus.setAttribute('data-tone', 'ok');
      showToast('已导出明文备份，请妥善保管', 2400);
    } catch (err) {
      el.setPlainStatus.textContent = '没能导出：' + (err && err.message ? err.message : '未知错误');
      el.setPlainStatus.setAttribute('data-tone', 'err');
    } finally {
      state.plainExportBusy = false;
      if (el.setPlainExport) el.setPlainExport.disabled = false;
    }
  }

  /* ---------- 云同步：远端版本冲突检测 ---------- */
  async function cloudRemoteMeta(token) {
    try {
      var meta = await ghApi('/repos/' + CLOUD_OWNER + '/' + CLOUD_REPO + '/contents/' + CLOUD_FILE + '?ref=' + CLOUD_BRANCH, { method: 'GET' }, token);
      return meta && meta.sha ? { sha: meta.sha } : null;
    } catch (err) {
      if (err && err.status === 404) return null;
      throw err;
    }
  }
  function setCloudConflict(on) {
    var was = state.cloudConflict;
    state.cloudConflict = !!on;
    updateCloudUI();
    if (state.cloudConflict && !was) showToast('云端有另一台设备的更新，本机没有覆盖它。打开「云备份」处理。', 3600);
  }

  /* ---------- 单日：打印 / 存 PDF 与纪念卡 ---------- */
  function printDetail() {
    if (state.view !== 'detail') return;
    document.body.classList.add('is-printing-detail');
    window.setTimeout(function () {
      try { window.print(); } catch (err) {}
      window.setTimeout(function () { document.body.classList.remove('is-printing-detail'); }, 800);
    }, 60);
  }
  async function exportMemoryCard(m) {
    if (!m) return;
    if (!window.AfterglowCard) { showToast('纪念卡模块没有加载成功。', 2400); return; }
    var first = (m.photos && m.photos[0]) || null;
    var src = first ? (first.src || first.previewSrc || first.thumb || '') : (m.image ? imageOf(m) : '');
    var mood = window.AfterglowMood && m.weather ? window.AfterglowMood.label(m.weather) : '';
    try {
      showToast('正在生成纪念卡…', 1500);
      var res = await AfterglowCard.export({
        title: m.title, dateText: String(m.date || '').replace(/-/g, '.'), weekday: m.weekday || '',
        chapter: m.chapter || '', lede: m.lede || '', place: m.place || '', weather: mood || '',
        photoSrc: src || '',
        focusX: first ? (first.focusX == null ? 50 : first.focusX) : 50,
        focusY: first ? (first.focusY == null ? 50 : first.focusY) : 50,
        palette: m.palette || []
      }, { filename: 'afterglow-' + String(m.date || TODAY_STR).replace(/-/g, '') + '.png' });
      showToast('纪念卡已保存为 PNG' + (res && res.bytes ? ' · ' + fmtBytes(res.bytes) : ''), 2200);
    } catch (err) {
      showToast('没能生成纪念卡：' + (err && err.message ? err.message : '请再试一次'), 2800);
    }
  }

  /* ---------- 顶栏、控件与导航事件 ---------- */

  el.brandHome.addEventListener('click', goLens);
  el.lockBtn.addEventListener('click', function () { lockApp(); });
  el.themeToggle.addEventListener('click', function () {
    applyTheme(state.theme === 'night' ? 'dawn' : 'night', true, true);
  });
  el.studioBtn.addEventListener('click', openStudio);

  el.cloudBtn.addEventListener('click', openCloudModal);
  el.cloudRestoreLink.addEventListener('click', openCloudModal);
  el.trashBtn.addEventListener('click', openTrashModal);
  el.capsuleBtn.addEventListener('click', openCapsuleModal);
  el.capsuleClose.addEventListener('click', closeCapsuleModal);
  el.capsuleModal.addEventListener('click', function (e) { if (e.target.closest && e.target.closest('[data-action="capsule-close"]')) closeCapsuleModal(); });
  el.trashClose.addEventListener('click', closeTrashModal);
  el.trashModal.addEventListener('click', function (e) {
    if (e.target.closest && e.target.closest('[data-action="trash-close"]')) { closeTrashModal(); return; }
    var rr = e.target.closest ? e.target.closest('[data-trash-restore]') : null;
    if (rr) { restoreTrashMemory(rr.getAttribute('data-trash-restore')); return; }
    var pp = e.target.closest ? e.target.closest('[data-trash-purge]') : null;
    if (pp) purgeTrashMemory(pp.getAttribute('data-trash-purge'));
  });
  el.cloudClose.addEventListener('click', closeCloudModal);
  el.cloudModal.addEventListener('click', function (e) {
    if (e.target.closest && e.target.closest('[data-action="cloud-close"]')) closeCloudModal();
  });
  el.cloudConnect.addEventListener('click', connectCloud);
  el.cloudBackup.addEventListener('click', function () { backupCloudNow(false); });
  el.cloudRestore.addEventListener('click', function () { restoreCloud(false); });
  el.cloudExportFile.addEventListener('click', exportVaultFile);
  el.cloudImportFile.addEventListener('click', function () { el.cloudImportInput.click(); });
  el.cloudImportInput.addEventListener('change', function () { importVaultFile(el.cloudImportInput.files[0]); });
  el.cloudDisconnect.addEventListener('click', disconnectCloud);
  el.cloudToken.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); connectCloud(); }
  });

  el.echoModal.addEventListener('click', function (e) {
    if (e.target.closest && e.target.closest('[data-action="echo-close"]')) { closeEcho(); return; }
    var row = e.target.closest ? e.target.closest('[data-echo-id]') : null;
    if (row) {
      var id = row.getAttribute('data-echo-id');
      state.detailReturn = state.view === 'index' ? 'index' : 'lens';
      closeEcho();
      navigate('/day/' + encodeURIComponent(id));
    }
  });
  el.echoClose.addEventListener('click', closeEcho);
  el.echoRandom.addEventListener('click', openRandomMemory);
  el.bookBtn.addEventListener('click', openBook);
  el.bookClose.addEventListener('click', closeBook);
  el.bookModal.addEventListener('click', function (e) {
    if (e.target.closest && e.target.closest('[data-action="book-close"]')) closeBook();
  });
  el.bookYear.addEventListener('change', function () { renderBook(el.bookYear.value); });
  el.bookPlay.addEventListener('click', playBook);
  el.bookPrint.addEventListener('click', function () { window.print(); });

  el.lensEmpty.addEventListener('click', function (e) {
    if (e.target.closest && e.target.closest('[data-action="open-studio"]')) openStudio();
  });
  if (el.viewStudio) {
    el.viewStudio.addEventListener('click', function (e) {
      if (e.target.closest && e.target.closest('[data-action="studio-cancel"]')) cancelStudio();
    });
  }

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
    if (e.target.closest && e.target.closest('[data-action="open-studio"]')) { openStudio(); return; }
    var row = e.target.closest ? e.target.closest('[data-index-mem]') : null;
    if (!row) return;
    state.indexScroll = window.scrollY;
    state.detailReturn = 'index';
    navigate('/day/' + encodeURIComponent(row.getAttribute('data-index-mem')));
  });

  el.viewDetail.addEventListener('click', function (e) {
    var photoBtn = e.target.closest ? e.target.closest('.photo-open[data-photo-index]') : null;
    if (photoBtn) {
      var pm = memoriesById[state.detailId];
      if (pm) openLightboxForMemory(pm, Number(photoBtn.getAttribute('data-photo-index')) || 0);
      return;
    }
    var gscroll = e.target.closest ? e.target.closest('[data-gallery-scroll]') : null;
    if (gscroll) {
      var wrap = gscroll.closest('.gf-wrap');
      var track = wrap ? wrap.querySelector('.gf-track') : null;
      if (track) {
        var dir = Number(gscroll.getAttribute('data-gallery-scroll')) || 1;
        track.scrollBy({ left: dir * Math.max(220, track.clientWidth * 0.72), behavior: prefersReduced.matches ? 'auto' : 'smooth' });
      }
      return;
    }
    var ed = e.target.closest ? e.target.closest('[data-action="edit-memory"]') : null;
    if (ed) { openStudioEdit(state.detailId); return; }
    var del = e.target.closest ? e.target.closest('[data-action="delete-memory"]') : null;
    if (del) { deleteCurrentMemory(state.detailId); return; }
    var cardBtn = e.target.closest ? e.target.closest('[data-action="card-memory"]') : null;
    if (cardBtn) { exportMemoryCard(memoriesById[state.detailId]); return; }
    var printBtn = e.target.closest ? e.target.closest('[data-action="print-memory"]') : null;
    if (printBtn) { printDetail(); return; }
    var back = e.target.closest ? e.target.closest('[data-action="detail-back"]') : null;
    if (back) { goBackFromDetail(); return; }
    var neighbor = e.target.closest ? e.target.closest('[data-neighbor]') : null;
    if (neighbor && !neighbor.disabled) {
      var id = neighbor.getAttribute('data-neighbor');
      if (id) navigate('/day/' + encodeURIComponent(id));
    }
  });

  el.viewDetail.addEventListener('scroll', function (e) {
    var t = e.target;
    if (t && t.classList && t.classList.contains('gf-track')) updateGalleryArrows(t.closest('.gf-wrap').parentElement);
  }, true);

  if (window.AfterglowStudio) {
    window.AfterglowStudio.init({ today: TODAY_STR, onSave: saveStudioDraft, onSaved: handleStudioSaved, getKey: function () { return state.vaultKey; } });
  }

  if (window.AfterglowLightboxTouch && el.lightbox && el.lbImage) {
    try {
      lbCtl = AfterglowLightboxTouch.attach(el.lightbox, el.lbImage, {
        onPrev: function () { stepLightbox(-1); },
        onNext: function () { stepLightbox(1); },
        onClose: function () { closeLightbox(); }
      });
    } catch (err) { lbCtl = null; }
  }

  /* ---------- 设置、自动上锁、筛选与导出事件 ---------- */
  if (el.settingsBtn) el.settingsBtn.addEventListener('click', openSettings);
  if (el.settingsClose) el.settingsClose.addEventListener('click', closeSettings);
  if (el.settingsModal) el.settingsModal.addEventListener('click', function (e) {
    if (e.target.closest && e.target.closest('[data-action="settings-close"]')) closeSettings();
  });
  if (el.setIdle) el.setIdle.addEventListener('change', function () {
    var cfg = { idleMs: Number(el.setIdle.value) || 0, hiddenMs: Number(el.setHidden.value) || 0 };
    applyAutolockConfig(cfg);
    showToast(cfg.idleMs === 0 ? '空闲自动上锁已关闭' : '空闲自动上锁已更新', 1800);
  });
  if (el.setHidden) el.setHidden.addEventListener('change', function () {
    var cfg = { idleMs: Number(el.setIdle.value) || 0, hiddenMs: Number(el.setHidden.value) || 0 };
    applyAutolockConfig(cfg);
    showToast(cfg.hiddenMs === 0 ? '后台自动上锁已关闭' : '后台自动上锁已更新', 1800);
  });
  if (el.setPassForm) el.setPassForm.addEventListener('submit', submitPassphraseChange);
  if (el.setNewPass) el.setNewPass.addEventListener('input', function () { paintStrength(el.setStrength, el.setNewPass.value); });
  if (el.setNewConfirm) el.setNewConfirm.addEventListener('input', clearStrengthError);
  if (el.setOldPass) el.setOldPass.addEventListener('input', clearStrengthError);
  if (el.setRecoveryAck) el.setRecoveryAck.addEventListener('change', function () { el.setRecoveryDone.disabled = !el.setRecoveryAck.checked; });
  if (el.setRecoveryDone) el.setRecoveryDone.addEventListener('click', finishSettingsRecovery);
  if (el.setRecoveryCopy) el.setRecoveryCopy.addEventListener('click', async function () {
    var text = el.setRecoveryKey.textContent;
    try {
      await navigator.clipboard.writeText(text);
      el.setRecoveryCopy.textContent = '已复制 ✓';
      showToast('恢复密钥已复制。请粘贴保存到安全的地方，然后清空剪贴板。', 2600);
    } catch (err) { showToast('浏览器没有允许剪贴板，请手动抄下来。', 2500); }
  });
  if (el.setRecoveryDownload) el.setRecoveryDownload.addEventListener('click', function () {
    var text = el.setRecoveryKey.textContent;
    var content = '余温 Afterglow · 恢复密钥\n\n' + text + '\n\n这串密钥只用于在忘记主口令时解封你的本机密文库。\n请离线保存，不要发给任何人。\n生成时间：' + new Date().toLocaleString() + '\n';
    var blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'afterglow-recovery-key.txt';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(function () { URL.revokeObjectURL(a.href); }, 1500);
    showToast('恢复密钥已保存为文本文件。', 1900);
  });
  if (el.setPersistBtn) el.setPersistBtn.addEventListener('click', persistNow);
  if (el.setPlainExport) el.setPlainExport.addEventListener('click', exportPlainBackup);
  if (el.setPlainPass) el.setPlainPass.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); exportPlainBackup(); }
  });
  if (el.idleCancel) el.idleCancel.addEventListener('click', function () {
    hideIdleWarn();
    if (autolock) { try { autolock.reset(); } catch (err) {} }
  });
  if (el.indexFilterBar) el.indexFilterBar.addEventListener('click', function (e) {
    var sortBtn = e.target.closest ? e.target.closest('[data-index-sort]') : null;
    if (sortBtn) { state.indexSort = sortBtn.getAttribute('data-index-sort') === 'asc' ? 'asc' : 'desc'; renderIndex(); return; }
    var tagBtn = e.target.closest ? e.target.closest('[data-index-tag]') : null;
    if (tagBtn) { var t = tagBtn.getAttribute('data-index-tag'); state.indexTag = state.indexTag === t ? '' : t; renderIndex(); return; }
    var clearBtn = e.target.closest ? e.target.closest('[data-action="clear-index-filter"]') : null;
    if (clearBtn) { state.indexTag = ''; renderIndex(); }
  });
  if (el.indexBackupHint) el.indexBackupHint.addEventListener('click', function (e) {
    var openBtn = e.target.closest ? e.target.closest('[data-action="open-cloud"]') : null;
    if (openBtn) { openCloudModal(); return; }
    var dismissBtn = e.target.closest ? e.target.closest('[data-action="dismiss-backup-hint"]') : null;
    if (dismissBtn) {
      try { localStorage.setItem(BACKUP_HINT_KEY, String(Date.now())); } catch (err) {}
      updateBackupHint();
    }
  });
  if (el.searchFilters) el.searchFilters.addEventListener('click', function (e) {
    var btn = e.target.closest ? e.target.closest('[data-sfilter]') : null;
    if (!btn) return;
    var kind = btn.getAttribute('data-sfilter');
    var val = btn.getAttribute('data-value') || '';
    if (kind === 'clear') state.searchFilter = { year: '', tag: '', weather: '' };
    else if (kind === 'year' || kind === 'tag' || kind === 'weather') {
      state.searchFilter[kind] = state.searchFilter[kind] === val ? '' : val;
    }
    renderSearch(el.searchInput.value);
    if (kind !== 'clear') {
      var again = null;
      var chips = el.searchFilters.querySelectorAll('[data-sfilter]');
      for (var ci = 0; ci < chips.length; ci++) {
        if (chips[ci].getAttribute('data-sfilter') === kind && chips[ci].getAttribute('data-value') === val) { again = chips[ci]; break; }
      }
      if (again) { try { again.focus({ preventScroll: true }); } catch (err) {} }
    }
  });
  if (el.cloudConflictRestore) el.cloudConflictRestore.addEventListener('click', function () { restoreCloud(false); });
  if (el.cloudConflictOverwrite) el.cloudConflictOverwrite.addEventListener('click', function () {
    if (!window.confirm('用本机当前密文库覆盖云端较新的版本？\n云端另一台设备的修改会丢失，且无法找回。')) return;
    backupCloudNow(false, true);
  });

  window.addEventListener('hashchange', function () {
    if (state.unlocked) applyRoute();
  });

  window.addEventListener('keydown', function (e) {
    if (state.settingsOpen) {
      if (e.key === 'Escape') { e.preventDefault(); closeSettings(); }
      return;
    }
    if (state.capsuleOpen) {
      if (e.key === 'Escape') { e.preventDefault(); closeCapsuleModal(); }
      return;
    }
    if (state.echoOpen) {
      if (e.key === 'Escape') { e.preventDefault(); closeEcho(); }
      return;
    }
    if (state.trashOpen) {
      if (e.key === 'Escape') { e.preventDefault(); closeTrashModal(); }
      return;
    }
    if (state.cloudOpen) {
      if (e.key === 'Escape') { e.preventDefault(); closeCloudModal(); }
      return;
    }
    if (lb.open) {
      if (e.key === 'Escape') { e.preventDefault(); closeLightbox(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); stepLightbox(-1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); stepLightbox(1); }
      return;
    }
    if (state.bookOpen) {
      if (e.key === 'Escape') { e.preventDefault(); closeBook(); }
      return;
    }
    if (state.searchOpen) {
      if (e.key === 'Escape') { e.preventDefault(); closeSearch(); }
      return;
    }
    if (!state.unlocked) return;
    if (e.key === '/' && !(e.target && e.target.closest && e.target.closest('input, textarea, select, [contenteditable="true"]'))) {
      e.preventDefault();
      openSearch();
      return;
    }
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
      return { center: new Date(state.lens.center).toISOString(), span: state.lens.span, hoverId: state.hoverId, featuredId: state.featuredId, view: state.view, pointers: lensPointers.size, gesture: lensGesture && lensGesture.type, mode: state.mode, unlocked: state.unlocked, gateMode: state.gateMode, memories: memories.length, memoryList: memories.map(function (m) { return { id: m.id, date: m.date, title: m.title, layout: m.layout || 'legacy', photos: m.photos ? m.photos.length : 0 }; }) };
    }
  };

  async function init() {
    initTheme();
    initAutolock();
    if ('serviceWorker' in navigator) { try { navigator.serviceWorker.register('sw.js').catch(function () {}); } catch (err) {} }
    resizeDust();
    kickDust();

    try { sessionStorage.removeItem('afterglow-unlocked'); } catch (err) {}

    if (!location.hash) {
      try { history.replaceState(null, '', '#/lens'); } catch (err) {}
    }

    if (DEMO_MODE) {
      state.mode = 'demo';
      el.cloudBtn.hidden = true;
      if (el.settingsBtn) el.settingsBtn.hidden = true;
      /* 演示数据只在 ?demo=1 时按需加载，常规入口不再下载 data.js */
      if (!Array.isArray(window.AFTERGLOW_DATA)) {
        await new Promise(function (resolve) {
          var s = document.createElement('script');
          s.src = 'assets/js/data.js?v=20261227i';
          s.onload = resolve;
          s.onerror = resolve;
          document.head.appendChild(s);
        });
      }
      rebuildMemories(Array.isArray(window.AFTERGLOW_DATA) ? window.AFTERGLOW_DATA : []);
      hydratePrivateUI();
      revealAppNow({ immediate: true, quiet: true });
      return;
    }

    state.mode = 'vault';
    await loadCloudSettings();
    await initVaultGate();
    var cloudFlash = null;
    try { cloudFlash = sessionStorage.getItem('afterglow-cloud-flash'); if (cloudFlash) sessionStorage.removeItem('afterglow-cloud-flash'); } catch (err) {}
    if (cloudFlash) window.setTimeout(function () { showToast(cloudFlash, 2800); }, 350);
  }

  init();
})();
