/*!
 * AfterglowLightboxTouch —— “余温”灯箱大图触控手势（缩放 / 平移 / 滑动切图 / 下拉关闭）
 * 纯原生 Pointer Events，无依赖；不改动现有灯箱 DOM、按钮与 scrim 的点击逻辑。
 *
 * 能力清单：
 *   - 双击（鼠标 / 触控轻点两次）：在 1x 与 2.2x 之间切换，以点击位置为锚点并收敛到可视边界内
 *   - 双指捏合：1x–4x，按两指距离比例缩放并跟随两指中点平移；松手后低于 1.05x 自动回弹复位
 *   - 放大态单指拖动：仅在边界内平移，不触发切图 / 关闭
 *   - 原始比例单指横滑：跟手阻尼（最大可视位移不超过屏宽 30%），松手超过阈值触发 onNext / onPrev
 *   - 原始比例单指下滑：跟手阻尼，松手下拉超过阈值触发 onClose；向上滑不处理
 *   - Ctrl/⌘ + 滚轮：桌面端缩放（可选增强）
 *
 * 用法：
 *   var ctl = AfterglowLightboxTouch.attach(lightboxEl, imgEl, {
 *     onPrev: fn, onNext: fn, onClose: fn
 *   });
 *   ctl.reset();    // 切图 / 关闭灯箱时调用：清零缩放与位移，取消进行中的手势
 *   ctl.destroy();  // 解绑全部监听
 *   ctl.isZoomed(); // 当前是否处于放大状态（scale > 1.05）
 *
 * 约定：调用方在 CSS 中为大图设置 `touch-action: none`。
 */
(function () {
  'use strict';

  /* ---------- 常量 ---------- */

  var MIN_SCALE = 1;
  var MAX_SCALE = 4;
  var DOUBLE_TAP_SCALE = 2.2;      // 双击放大的目标倍率
  var ZOOM_EPS = 1.05;             // 超过该倍率视为“已放大”
  var TAP_GAP = 300;               // 两次轻点的最大间隔（ms）
  var TAP_DIST = 30;               // 两次轻点的最大位置偏移（px）
  var LOCK_DIST = 8;               // 首次位移超过该值才锁定主方向 / 进入拖拽
  var SWIPE_DIST = 56;             // 横向切图位移阈值（px）
  var SWIPE_VEL = 0.45;            // 横向切图速度阈值（px/ms）
  var CLOSE_DIST = 110;            // 下拉关闭位移阈值（px）
  var CLOSE_VEL = 0.5;             // 快速下滑速度阈值（px/ms）
  var WHEEL_STEP = 0.0022;         // Ctrl+滚轮缩放灵敏度
  var TRANSITION = 'transform .28s cubic-bezier(.22,.8,.25,1)';
  var PASSIVE_FALSE = { passive: false };

  /* ---------- 小工具 ---------- */

  function clamp(v, min, max) { return v < min ? min : (v > max ? max : v); }
  function fmt(n) { return Math.round(n * 1000) / 1000; }
  function nowMs() {
    return (window.performance && typeof window.performance.now === 'function')
      ? window.performance.now()
      : Date.now();
  }
  function noop() {}

  // 参数不合法 / DOM 不存在时返回的空控制器，调用方无需判空
  function inertController() {
    return { reset: noop, destroy: noop, isZoomed: function () { return false; } };
  }

  // 拖拽阻尼：线性到膝点后指数逼近上限，保证永远不超过 limit
  function rubber(delta, limit) {
    if (!(limit > 0)) return 0;
    var sign = delta < 0 ? -1 : 1;
    var a = Math.abs(delta);
    var knee = limit * 0.6;
    if (a <= knee) return delta;
    var span = limit - knee;
    return sign * (knee + span * (1 - Math.exp(-(a - knee) / span)));
  }

  /* ---------- 主入口 ---------- */

  function attach(lightboxEl, imgEl, handlers) {
    if (!lightboxEl || !imgEl) return inertController();
    if (!imgEl.style || typeof imgEl.addEventListener !== 'function' ||
        typeof imgEl.getBoundingClientRect !== 'function') {
      return inertController();
    }
    // 同一张图片重复 attach 时复用已有控制器，避免重复绑定监听
    if (imgEl.__afterglowLbTouch && typeof imgEl.__afterglowLbTouch.reset === 'function') {
      return imgEl.__afterglowLbTouch;
    }

    handlers = handlers || {};

    /* ---------- 状态 ---------- */

    var pointers = {};        // pointerId -> { x, y }
    var active = [];          // 当前按下的 pointerId（按按下顺序）
    var gesture = null;       // 进行中的手势：单指（single）或捏合（pinch）
    var scale = 1, tx = 0, ty = 0;
    var lastTap = null;       // 上一次轻点 { x, y, t }
    var settleTimer = 0;      // 动画收尾定时器
    var destroyed = false;
    var prevDraggable = imgEl.getAttribute('draggable');

    function fire(name) {
      var fn = handlers[name];
      if (typeof fn !== 'function') return;
      try { fn(); } catch (err) { /* 回调异常不应破坏已经复位的手势状态 */ }
    }

    /* ---------- 变换渲染 ---------- */

    function cancelSettle() {
      if (settleTimer) { window.clearTimeout(settleTimer); settleTimer = 0; }
    }

    function clearStyles() {
      cancelSettle();
      imgEl.style.transition = '';
      imgEl.style.transform = '';
      imgEl.style.transformOrigin = '';
    }

    // animate=true 时临时加过渡用于回弹 / 缩放；手势跟手阶段一律 transition: none
    function apply(animate) {
      cancelSettle();
      imgEl.style.transformOrigin = 'center center';
      imgEl.style.transition = animate ? TRANSITION : 'none';
      imgEl.style.transform = 'translate3d(' + fmt(tx) + 'px, ' + fmt(ty) + 'px, 0) scale(' + fmt(scale) + ')';
      if (animate) {
        settleTimer = window.setTimeout(function () {
          settleTimer = 0;
          if (destroyed || gesture) return;
          if (scale === 1 && tx === 0 && ty === 0) clearStyles();
          else imgEl.style.transition = 'none';
        }, 330);
      }
    }

    // 已回到初始状态且没有待收尾动画时，顺手清掉内联样式，保持 DOM 干净
    function tidyIdentity() {
      if (!settleTimer && scale === 1 && tx === 0 && ty === 0) clearStyles();
    }

    // 缩放以图片中心为原点：单侧最大平移量 = 放大后溢出布局框的一半；scale=1 时为 0
    function maxPan() {
      var grow = Math.max(0, scale - 1) / 2;
      return { x: (imgEl.offsetWidth || 0) * grow, y: (imgEl.offsetHeight || 0) * grow };
    }

    function clampPan() {
      var m = maxPan();
      tx = clamp(tx, -m.x, m.x);
      ty = clamp(ty, -m.y, m.y);
    }

    // 未变换布局下的图片中心（视口坐标）：渲染后的矩形中心 = 布局中心 + (tx, ty)
    function imageCenter() {
      var r = imgEl.getBoundingClientRect();
      return { x: r.left + r.width / 2 - tx, y: r.top + r.height / 2 - ty };
    }

    function animateTo(nextScale, nextX, nextY) {
      scale = clamp(nextScale, MIN_SCALE, MAX_SCALE);
      tx = nextX;
      ty = nextY;
      clampPan();
      apply(true);
    }

    function animateHome() {
      if (scale === 1 && tx === 0 && ty === 0) { tidyIdentity(); return; }
      scale = 1; tx = 0; ty = 0;
      apply(true);
    }

    /* ---------- 双击 / 双轻点 ---------- */

    function toggleZoomAt(x, y) {
      if (scale > ZOOM_EPS) { animateHome(); return; }
      var c = imageCenter();
      var px = x - c.x, py = y - c.y;
      var ns = DOUBLE_TAP_SCALE;
      // 以轻点处为锚点：该点在屏幕上保持不动，再按可视边界收敛
      animateTo(ns, px - px * ns, py - py * ns);
    }

    // 返回 true 表示本次轻点触发了双击切换
    function registerTap(x, y, t) {
      if (lastTap && (t - lastTap.t) < TAP_GAP && Math.hypot(x - lastTap.x, y - lastTap.y) < TAP_DIST) {
        lastTap = null;
        toggleZoomAt(x, y);
        return true;
      }
      lastTap = { x: x, y: y, t: t };
      return false;
    }

    /* ---------- 手势开始 ---------- */

    function startSingle(id, noTap) {
      var p = pointers[id];
      if (!p) return;
      var t = nowMs();
      gesture = {
        mode: 'single',
        id: id,
        startX: p.x, startY: p.y, startTime: t,
        startTx: tx, startTy: ty, startScale: scale,
        pan: scale > ZOOM_EPS,     // 已放大：单指只做平移，不切图 / 不关闭
        dir: null, dragging: false, notTap: !!noTap,
        samples: [{ t: t, x: p.x, y: p.y }]
      };
    }

    function startPinch() {
      if (active.length < 2) return;
      var a = pointers[active[0]], b = pointers[active[1]];
      if (!a || !b) return;
      apply(false);                // 冻结进行中的过渡，保证锚点几何与状态一致
      var c = imageCenter();
      gesture = {
        mode: 'pinch',
        ids: [active[0], active[1]],
        startDist: Math.hypot(b.x - a.x, b.y - a.y),
        startMidX: (a.x + b.x) / 2, startMidY: (a.y + b.y) / 2,
        startScale: scale, startTx: tx, startTy: ty,
        cx: c.x, cy: c.y,
        dragging: false
      };
      lastTap = null;              // 多指操作后不再参与双击判定
    }

    /* ---------- 速度采样（用于快速滑动判定） ---------- */

    function pushSample(g, x, y, t) {
      g.samples.push({ t: t, x: x, y: y });
      if (g.samples.length > 12) g.samples.shift();
    }

    function velocityOf(g, releaseT) {
      var s = g.samples;
      if (s.length < 2) return { vx: 0, vy: 0 };
      var last = s[s.length - 1];
      if (releaseT - last.t > 120) return { vx: 0, vy: 0 };   // 松手前已停住
      var first = s[0];
      for (var i = s.length - 2; i >= 0; i--) {
        first = s[i];
        if (last.t - s[i].t >= 90) break;
      }
      var dt = last.t - first.t;
      if (dt < 8) return { vx: 0, vy: 0 };
      return { vx: (last.x - first.x) / dt, vy: (last.y - first.y) / dt };
    }

    /* ---------- 单指移动 ---------- */

    function swipeLimitX() {
      // 最大可视位移不超过屏宽 30%
      return Math.max(48, (window.innerWidth || lightboxEl.clientWidth || 360) * 0.30);
    }

    function swipeLimitY() {
      var h = window.innerHeight || lightboxEl.clientHeight || 600;
      return Math.max(160, Math.min(420, h * 0.5));
    }

    function moveSingle(e) {
      var g = gesture;
      if (!g || g.mode !== 'single' || g.id !== e.pointerId) return;
      var x = e.clientX, y = e.clientY;
      var dx = x - g.startX, dy = y - g.startY;
      var adx = Math.abs(dx), ady = Math.abs(dy);

      if (g.pan) {
        // 放大态：单指拖动即平移，不参与方向锁定
        if (!g.dragging && (adx > 2 || ady > 2)) { g.dragging = true; lastTap = null; }
        if (!g.dragging) return;
        if (e.cancelable) e.preventDefault();
        var mp = maxPan();
        tx = clamp(g.startTx + dx, -mp.x, mp.x);
        ty = clamp(g.startTy + dy, -mp.y, mp.y);
        apply(false);
        return;
      }

      pushSample(g, x, y, nowMs());

      if (!g.dragging) {
        if (adx <= LOCK_DIST && ady <= LOCK_DIST) return;
        // 首次超过阈值：锁定主方向，避免斜滑误触
        g.dragging = true;
        g.dir = adx >= ady ? 'x' : 'y';
        lastTap = null;            // 一旦开始拖拽，就不再算轻点 / 双击
      }
      if (e.cancelable) e.preventDefault();

      if (g.dir === 'x') {
        tx = rubber(dx, swipeLimitX());   // 横向跟手，带阻尼
        ty = 0;
      } else {
        ty = dy > 0 ? rubber(dy, swipeLimitY()) : 0;   // 仅向下跟手；向上不处理
        tx = 0;
      }
      apply(false);
    }

    /* ---------- 双指捏合 ---------- */

    function movePinch(e) {
      var g = gesture;
      if (!g || g.mode !== 'pinch') return;
      var a = pointers[g.ids[0]], b = pointers[g.ids[1]];
      if (!a || !b) return;
      var dist = Math.hypot(b.x - a.x, b.y - a.y);
      var midX = (a.x + b.x) / 2, midY = (a.y + b.y) / 2;

      if (!g.dragging) {
        // 忽略按下瞬间的微小抖动，真正开始捏合 / 拖动后才接管
        if (Math.abs(dist - g.startDist) < 5 &&
            Math.abs(midX - g.startMidX) < 5 && Math.abs(midY - g.startMidY) < 5) return;
        g.dragging = true;
        lastTap = null;
        apply(false);
      }
      if (e.cancelable) e.preventDefault();

      var ratio = g.startDist > 0 ? dist / g.startDist : 1;
      var ns = clamp(g.startScale * ratio, MIN_SCALE, MAX_SCALE);
      var k = ns / g.startScale;
      // 起始两指中点下的内容点在新倍率下跟随当前中点：t' = (M - C) - (M0 - C - t0) * (s'/s)
      var nx = (midX - g.cx) - (g.startMidX - g.cx - g.startTx) * k;
      var ny = (midY - g.cy) - (g.startMidY - g.cy - g.startTy) * k;
      scale = ns;
      var mp = maxPan();
      tx = clamp(nx, -mp.x, mp.x);
      ty = clamp(ny, -mp.y, mp.y);
      apply(false);
    }

    /* ---------- 单指结束判定 ---------- */

    function finishSingle(g, x, y, cancelled) {
      var t = nowMs();
      var dx = x - g.startX, dy = y - g.startY;
      var adx = Math.abs(dx), ady = Math.abs(dy);

      if (g.pan) {
        // 放大态：只平移，不切图 / 不关闭
        if (cancelled) {
          lastTap = null;
          clampPan();
          apply(false);
          return;
        }
        if (!g.dragging && Math.max(adx, ady) <= LOCK_DIST) {
          clampPan();
          apply(false);
          if (!g.notTap) {
            if (registerTap(x, y, t)) return;   // 已触发复位动画，直接收尾
          }
          return;
        }
        lastTap = null;
        clampPan();
        apply(false);
        return;
      }

      if (!g.dragging) {
        // 轻点（未进入拖拽）：清理 pointerdown 可能留下的恒等变换，参与双击判定
        if (cancelled) { lastTap = null; tidyIdentity(); return; }
        tidyIdentity();
        if (!g.notTap) registerTap(x, y, t);
        return;
      }

      if (cancelled) { lastTap = null; animateHome(); return; }

      var v = velocityOf(g, t);
      lastTap = null;

      if (g.dir === 'x') {
        var next = dx < 0 && (adx > SWIPE_DIST || v.vx < -SWIPE_VEL);
        var prev = dx > 0 && (dx > SWIPE_DIST || v.vx > SWIPE_VEL);
        animateHome();                       // 先复位，再回调调用方切图
        if (next) fire('onNext');
        else if (prev) fire('onPrev');
      } else {
        var downward = dy > 0 && (dy > CLOSE_DIST || (dy > 24 && v.vy > CLOSE_VEL));
        animateHome();                       // 先复位，再回调调用方关闭
        if (downward) fire('onClose');
      }
    }

    /* ---------- Pointer 生命周期 ---------- */

    function releaseCapture(id) {
      try {
        if (typeof imgEl.releasePointerCapture === 'function') imgEl.releasePointerCapture(id);
      } catch (err) { /* 指针已释放 / 未捕获时会抛错，忽略 */ }
    }

    function endPointer(id, x, y, cancelled) {
      var p = pointers[id];
      if (!p) return;
      if (!cancelled && typeof x === 'number' && isFinite(x)) { p.x = x; p.y = y; }
      delete pointers[id];
      for (var i = active.length - 1; i >= 0; i--) {
        if (active[i] === id) active.splice(i, 1);
      }
      releaseCapture(id);

      var g = gesture;
      if (!g) return;

      if (g.mode === 'single') {
        if (g.id !== id) return;
        gesture = null;
        finishSingle(g, p.x, p.y, !!cancelled);
        return;
      }

      // 捏合中：第三指的起落不影响正在进行的捏合
      if (g.ids[0] !== id && g.ids[1] !== id) return;

      gesture = null;
      if (scale < ZOOM_EPS) {
        // 松手后仍接近原始大小：回弹复位到 1（不触发回调）
        animateHome();
      } else {
        // 保留放大结果并收敛到可视边界
        clampPan();
        apply(false);
      }

      // 还有手指按着：按当前状态继续捏合或转为单指
      if (active.length >= 2) startPinch();
      else if (active.length === 1) startSingle(active[0], true);
    }

    function onPointerDown(e) {
      if (destroyed) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;   // 仅响应鼠标左键
      var id = e.pointerId;
      if (pointers[id]) return;
      pointers[id] = { x: e.clientX, y: e.clientY };
      active.push(id);
      try {
        if (typeof imgEl.setPointerCapture === 'function') imgEl.setPointerCapture(id);
      } catch (err) { /* 某些环境不支持捕获，退回事件冒泡处理 */ }
      if (active.length === 1) startSingle(id, false);
      else if (active.length === 2) startPinch();
    }

    function onPointerMove(e) {
      var p = pointers[e.pointerId];
      if (!p || !gesture) return;
      p.x = e.clientX;
      p.y = e.clientY;
      if (gesture.mode === 'pinch') {
        if (gesture.ids[0] === e.pointerId || gesture.ids[1] === e.pointerId) movePinch(e);
      } else if (gesture.id === e.pointerId) {
        moveSingle(e);
      }
    }

    function onPointerUp(e) { endPointer(e.pointerId, e.clientX, e.clientY, false); }
    function onPointerCancel(e) { endPointer(e.pointerId, e.clientX, e.clientY, true); }
    function onWindowPointerUp(e) { endPointer(e.pointerId, e.clientX, e.clientY, false); }
    function onWindowPointerCancel(e) { endPointer(e.pointerId, e.clientX, e.clientY, true); }

    function onPointerLeave(e) {
      var p = pointers[e.pointerId];
      if (!p) return;
      // 未成功捕获时鼠标移出图片：安全中止当前手势（回弹，不触发切图 / 关闭）
      endPointer(e.pointerId, p.x, p.y, true);
    }

    function onDragStart(e) {
      // 阻止浏览器原生拖拽图片，避免打断手势
      if (e.cancelable) e.preventDefault();
    }

    function onWheel(e) {
      if (destroyed) return;
      if (!e.ctrlKey && !e.metaKey) return;    // 仅 Ctrl / ⌘ + 滚轮缩放，不拦截普通滚动
      if (e.cancelable) e.preventDefault();
      var dy = e.deltaY || 0;
      if (e.deltaMode === 1) dy *= 16;
      else if (e.deltaMode === 2) dy *= 120;
      var ns = clamp(scale * Math.exp(-dy * WHEEL_STEP), MIN_SCALE, MAX_SCALE);
      if (Math.abs(ns - scale) < 0.002) return;
      lastTap = null;
      if (ns <= 1.0005) { animateHome(); return; }
      var c = imageCenter();
      var px = e.clientX - c.x, py = e.clientY - c.y;
      var k = ns / scale;
      animateTo(ns, px - (px - tx) * k, py - (py - ty) * k);
    }

    function onWindowBlur() {
      abortPointers();
      lastTap = null;
      animateHome();
    }

    /* ---------- 控制器方法 ---------- */

    // 释放全部指针捕获并丢弃手势状态（不触发任何回调）
    function abortPointers() {
      for (var i = 0; i < active.length; i++) releaseCapture(active[i]);
      pointers = {};
      active = [];
      gesture = null;
    }

    function reset() {
      abortPointers();
      lastTap = null;
      scale = 1;
      tx = 0;
      ty = 0;
      clearStyles();
    }

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      reset();
      imgEl.removeEventListener('pointerdown', onPointerDown, false);
      imgEl.removeEventListener('pointermove', onPointerMove, PASSIVE_FALSE);
      imgEl.removeEventListener('pointerup', onPointerUp, false);
      imgEl.removeEventListener('pointercancel', onPointerCancel, false);
      imgEl.removeEventListener('pointerleave', onPointerLeave, false);
      imgEl.removeEventListener('dragstart', onDragStart, false);
      imgEl.removeEventListener('wheel', onWheel, PASSIVE_FALSE);
      window.removeEventListener('pointerup', onWindowPointerUp, false);
      window.removeEventListener('pointercancel', onWindowPointerCancel, false);
      window.removeEventListener('blur', onWindowBlur, false);
      if (prevDraggable == null) imgEl.removeAttribute('draggable');
      else imgEl.setAttribute('draggable', prevDraggable);
      try { delete imgEl.__afterglowLbTouch; } catch (err) { imgEl.__afterglowLbTouch = null; }
    }

    /* ---------- 绑定 ---------- */

    imgEl.setAttribute('draggable', 'false');
    imgEl.addEventListener('pointerdown', onPointerDown, false);
    imgEl.addEventListener('pointermove', onPointerMove, PASSIVE_FALSE);
    imgEl.addEventListener('pointerup', onPointerUp, false);
    imgEl.addEventListener('pointercancel', onPointerCancel, false);
    imgEl.addEventListener('pointerleave', onPointerLeave, false);
    imgEl.addEventListener('dragstart', onDragStart, false);
    imgEl.addEventListener('wheel', onWheel, PASSIVE_FALSE);
    window.addEventListener('pointerup', onWindowPointerUp, false);
    window.addEventListener('pointercancel', onWindowPointerCancel, false);
    window.addEventListener('blur', onWindowBlur, false);

    var controller = {
      reset: reset,
      destroy: destroy,
      isZoomed: function () { return scale > ZOOM_EPS; }
    };
    try { imgEl.__afterglowLbTouch = controller; } catch (err) {}
    return controller;
  }

  window.AfterglowLightboxTouch = { attach: attach };
})();
