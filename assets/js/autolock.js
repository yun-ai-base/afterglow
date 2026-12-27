/*
 * autolock.js —— 自动上锁计时（余温 Afterglow）
 *
 * 暴露：window.AfterglowAutolock
 *   var ctl = AfterglowAutolock.create({
 *     idleMs: 15 * 60 * 1000,   // 无操作多久后自动上锁（<= 0 视为禁用）
 *     hiddenMs: 5 * 60 * 1000,  // 页面切到后台累计多久后上锁（<= 0 视为禁用）
 *     warnMs: 30000,            // 上锁前多少毫秒开始警告（0 表示不警告；大于 idleMs 时按 idleMs 截断）
 *     onWarn: function (secondsLeft) {},  // 警告开始 / 倒计时每秒一次，参数为剩余秒数
 *     onCancel: function () {},           // 警告期间用户有操作（或被 reset / 回前台）取消警告
 *     onLock: function (reason) {}        // reason: 'idle' | 'hidden'，只触发一次
 *   });
 *   ctl.start(); ctl.stop(); ctl.reset();
 *   ctl.setOptions({ idleMs: ..., hiddenMs: ... });  // 动态更新（也接受 warnMs / 三个回调），运行中会按新配置重置计时
 *   ctl.getConfig()  -> { idleMs, hiddenMs }
 *   ctl.isWarning()  -> boolean
 *
 * 说明：
 *   - 上锁触发后进入 locked 状态并清空全部 timer，onLock 只会调用一次；
 *     之后需 reset() / start() 或用户再次操作（通常发生在解锁时）才会重新计时。
 *   - 不依赖其他文件，不访问存储。
 */
(function () {
  'use strict';

  var DEFAULTS = {
    idleMs: 15 * 60 * 1000,
    hiddenMs: 5 * 60 * 1000,
    warnMs: 30 * 1000,
    onWarn: null,
    onCancel: null,
    onLock: null
  };

  var ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'mousemove', 'wheel', 'touchstart', 'scroll'];
  var MOVE_THROTTLE_MS = 1000; // mousemove 最多每 1 秒处理一次
  var LISTENER_OPTS = { capture: true, passive: true };

  function now() {
    return Date.now();
  }

  function toMs(value, fallback) {
    if (typeof value === 'number' && isFinite(value)) return value;
    if (typeof value === 'string' && value.trim() !== '') {
      var n = Number(value);
      if (isFinite(n)) return n;
    }
    return fallback;
  }

  // 回调抛错不影响计时器；错误打印出来便于排查
  function safeCall(fn, arg) {
    if (typeof fn !== 'function') return;
    try {
      fn(arg);
    } catch (err) {
      if (typeof console !== 'undefined' && console && typeof console.error === 'function') {
        console.error('[AfterglowAutolock] 回调执行出错：', err);
      }
    }
  }

  function applyPatch(opts, patch) {
    if (!patch || typeof patch !== 'object') return;
    if (patch.idleMs !== undefined) opts.idleMs = toMs(patch.idleMs, opts.idleMs);
    if (patch.hiddenMs !== undefined) opts.hiddenMs = toMs(patch.hiddenMs, opts.hiddenMs);
    if (patch.warnMs !== undefined) opts.warnMs = Math.max(0, toMs(patch.warnMs, opts.warnMs));
    if (patch.onWarn !== undefined) opts.onWarn = typeof patch.onWarn === 'function' ? patch.onWarn : null;
    if (patch.onCancel !== undefined) opts.onCancel = typeof patch.onCancel === 'function' ? patch.onCancel : null;
    if (patch.onLock !== undefined) opts.onLock = typeof patch.onLock === 'function' ? patch.onLock : null;
  }

  function create(options) {
    var opts = {
      idleMs: DEFAULTS.idleMs,
      hiddenMs: DEFAULTS.hiddenMs,
      warnMs: DEFAULTS.warnMs,
      onWarn: null,
      onCancel: null,
      onLock: null
    };
    applyPatch(opts, options);

    // ---- 运行时状态 ----
    var running = false;      // start() 之后为 true
    var locked = false;       // 已触发上锁：计时停止，直到 reset()/start()/用户操作
    var warning = false;      // 是否处于警告倒计时
    var warningEndAt = 0;     // 警告结束（即上锁）的时间戳
    var warnEmitted = -1;     // 上一次 onWarn 报出的秒数，避免重复
    var warnStartTimer = null; // 进入警告（或无需警告时直接上锁）的 timeout
    var lockTimer = null;      // 警告结束时精确上锁的 timeout
    var ticker = null;         // 警告倒计时的 1 秒 interval
    var hiddenTimer = null;    // 后台兜底 timeout
    var hiddenAt = null;       // 进入后台的时间戳（null 表示当前不在后台计时）
    var lastMoveAt = 0;        // mousemove 节流用

    /* ---------------- timer 管理 ---------------- */

    function clearIdleTimers() {
      if (warnStartTimer !== null) { clearTimeout(warnStartTimer); warnStartTimer = null; }
      if (lockTimer !== null) { clearTimeout(lockTimer); lockTimer = null; }
      if (ticker !== null) { clearInterval(ticker); ticker = null; }
    }

    function clearHiddenTimer() {
      if (hiddenTimer !== null) { clearTimeout(hiddenTimer); hiddenTimer = null; }
    }

    // 实际生效的警告时长（0 表示不警告）
    function effectiveWarnMs() {
      if (!(opts.warnMs > 0) || !(opts.idleMs > 0)) return 0;
      return Math.min(opts.warnMs, opts.idleMs);
    }

    /* ---------------- 空闲 / 警告 / 上锁 ---------------- */

    function emitWarn() {
      var secs = Math.max(0, Math.ceil((warningEndAt - now()) / 1000));
      if (secs === warnEmitted) return;
      warnEmitted = secs;
      safeCall(opts.onWarn, secs);
    }

    function tickWarning() {
      if (!running || locked || !warning) return;
      if (warningEndAt - now() <= 0) {
        triggerLock('idle');
        return;
      }
      emitWarn();
    }

    function enterWarning() {
      warnStartTimer = null;
      if (!running || locked) return;
      var warnMs = effectiveWarnMs();
      if (!(warnMs > 0)) {
        triggerLock('idle');
        return;
      }
      warning = true;
      warningEndAt = now() + warnMs;
      warnEmitted = -1;

      emitWarn();
      // onWarn 回调里可能调用了 stop()/reset()，这里要再检查一次
      if (!running || locked || !warning) return;

      ticker = setInterval(tickWarning, 1000);
      lockTimer = setTimeout(function () {
        lockTimer = null;
        if (running && !locked && warning) triggerLock('idle');
      }, warnMs);
    }

    // 重新开始空闲计时（先清掉旧的警告/上锁 timer）
    function armIdle() {
      clearIdleTimers();
      if (!running || locked) return;
      var idleMs = opts.idleMs;
      if (!(idleMs > 0)) return; // 非正数视为禁用空闲上锁

      var warnMs = effectiveWarnMs();
      if (warnMs > 0) {
        warnStartTimer = setTimeout(enterWarning, Math.max(0, idleMs - warnMs));
      } else {
        // 不警告：到点直接上锁
        warnStartTimer = setTimeout(function () {
          warnStartTimer = null;
          triggerLock('idle');
        }, idleMs);
      }
    }

    // 取消正在进行的警告（不重新计时）
    function cancelWarning() {
      clearIdleTimers();
      var was = warning;
      warning = false;
      warningEndAt = 0;
      warnEmitted = -1;
      if (was) safeCall(opts.onCancel);
    }

    // 取消当前警告（如有）并按当前配置重新开始空闲计时
    function resetInternal(notifyCancel) {
      clearIdleTimers();
      var was = warning;
      warning = false;
      warningEndAt = 0;
      warnEmitted = -1;
      if (notifyCancel && was) safeCall(opts.onCancel);
      if (!running || locked) return;
      armIdle();
    }

    // 上锁：唯一入口，保证只触发一次并清空所有 timer
    function triggerLock(reason) {
      if (!running || locked) return;
      locked = true;
      warning = false;
      warningEndAt = 0;
      warnEmitted = -1;
      clearIdleTimers();
      clearHiddenTimer();
      hiddenAt = null;
      safeCall(opts.onLock, reason);
    }

    /* ---------------- 切后台 ---------------- */

    function hiddenTick() {
      hiddenTimer = null;
      if (!running || locked || hiddenAt === null) return;
      if (!document.hidden) return; // 已回到前台：交给 visibilitychange 处理
      if (!(opts.hiddenMs > 0)) return;
      if (now() - hiddenAt >= opts.hiddenMs) {
        triggerLock('hidden');
        return;
      }
      scheduleHidden(); // timer 提前一点点触发时，按剩余时间重排
    }

    function scheduleHidden() {
      clearHiddenTimer();
      if (!running || locked || hiddenAt === null || !(opts.hiddenMs > 0)) return;
      var remaining = opts.hiddenMs - (now() - hiddenAt);
      if (remaining <= 0) {
        triggerLock('hidden');
        return;
      }
      hiddenTimer = setTimeout(hiddenTick, remaining);
    }

    function beginHidden() {
      if (!running || locked) return;
      if (!(opts.hiddenMs > 0)) return;
      if (hiddenAt !== null) return; // 已在后台计时中
      hiddenAt = now();
      scheduleHidden();
    }

    function endHidden() {
      clearHiddenTimer();
      var at = hiddenAt;
      hiddenAt = null;
      if (!running || locked) return;
      // 后台定时器可能被浏览器节流甚至不执行，回到前台时用时间戳兜底判断
      if (at !== null && opts.hiddenMs > 0 && (now() - at) >= opts.hiddenMs) {
        triggerLock('hidden');
        return;
      }
      // 后台时长不足：重置空闲计时继续计时（若正在警告则视为取消）
      resetInternal(true);
    }

    /* ---------------- 事件处理 ---------------- */

    function handleActivity(e) {
      if (!running) return;
      var t = now();

      // mousemove 节流：最多每 1 秒处理一次，避免频繁重置
      if (e && e.type === 'mousemove') {
        if (t - lastMoveAt < MOVE_THROTTLE_MS) return;
        lastMoveAt = t;
      }

      if (locked) {
        // 上锁后用户再次操作（通常是解锁回来）：重新开始计时
        locked = false;
        resetInternal(false);
        return;
      }

      if (warning) {
        cancelWarning();
        armIdle();
        return;
      }

      // 普通活动：清空空闲计时重新开始
      armIdle();
    }

    function handleVisibility() {
      if (!running) return;
      if (document.hidden) beginHidden();
      else endHidden();
    }

    /* ---------------- 对外方法 ---------------- */

    function start() {
      if (running) return; // 幂等
      running = true;
      locked = false;
      resetInternal(false);
      if (document.hidden) beginHidden();
    }

    function stop() {
      running = false;
      locked = false;
      warning = false;
      warningEndAt = 0;
      warnEmitted = -1;
      clearIdleTimers();
      clearHiddenTimer();
      hiddenAt = null;
    }

    function reset() {
      locked = false;
      resetInternal(true);
      // 若仍处于后台且此前因上锁清掉了后台起点，则重新开始后台计时
      if (running && document.hidden && opts.hiddenMs > 0 && hiddenAt === null) beginHidden();
    }

    function setOptions(patch) {
      applyPatch(opts, patch);
      if (!running) return;
      if (locked) return; // 已上锁不自动解锁，等待 reset()/start()/用户操作
      resetInternal(true); // 按新配置重置空闲计时
      if (document.hidden) {
        if (!(opts.hiddenMs > 0)) {
          clearHiddenTimer();
          hiddenAt = null;
        } else if (hiddenAt === null) {
          beginHidden();
        } else {
          scheduleHidden();
        }
      } else {
        clearHiddenTimer();
        hiddenAt = null;
      }
    }

    function getConfig() {
      return { idleMs: opts.idleMs, hiddenMs: opts.hiddenMs };
    }

    function isWarning() {
      return warning;
    }

    /* ---------------- 绑定全局监听（创建一次，stop 后靠 running 门控） ---------------- */

    for (var i = 0; i < ACTIVITY_EVENTS.length; i++) {
      document.addEventListener(ACTIVITY_EVENTS[i], handleActivity, LISTENER_OPTS);
    }
    document.addEventListener('visibilitychange', handleVisibility, false);

    return {
      start: start,
      stop: stop,
      reset: reset,
      setOptions: setOptions,
      getConfig: getConfig,
      isWarning: isWarning
    };
  }

  window.AfterglowAutolock = {
    create: create,
    defaults: { idleMs: DEFAULTS.idleMs, hiddenMs: DEFAULTS.hiddenMs, warnMs: DEFAULTS.warnMs }
  };
})();
