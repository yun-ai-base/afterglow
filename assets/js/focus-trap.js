/*
 * focus-trap.js —— 浮层焦点陷阱（余温 Afterglow）
 *
 * 用于顶层浮层（document.body 的直接子元素，如 #searchLayer、#cloudModal 等）：
 *   - 打开时把其余 body 子元素置为 inert / aria-hidden，避免焦点与读屏逃逸到背景；
 *   - Tab / Shift+Tab 在浮层内的可聚焦元素之间循环；
 *   - 关闭时恢复背景原状，并把焦点还给打开前的元素。
 *
 * 暴露：window.AfterglowTrap
 *   open(container, options)  options: { initialFocus: Element|string, returnFocus: Element }
 *   close(container)
 *   isOpen(container) -> boolean
 *   refresh(container) -> Element[]（按当前 DOM 重新计算可聚焦元素，无状态查询）
 *
 * 不拦截 Escape；不依赖任何其他文件。
 */
(function () {
  'use strict';

  // 可聚焦元素选择器（与需求约定一致）
  var FOCUSABLE_SELECTOR = [
    'a[href]',
    'button:not([disabled])',
    'input:not([disabled]):not([type="hidden"])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])'
  ].join(', ');

  var supportsInert = typeof HTMLElement !== 'undefined' && 'inert' in HTMLElement.prototype;

  // 已打开的浮层：container -> state
  var states = new Map();
  // 打开顺序栈，末尾为当前最顶层（只有它响应 Tab 循环）
  var stack = [];
  // 当前被本模块置为 inert 的 body 子元素：el -> { prevInert, prevAriaHidden }
  // 只有真正被本模块改成 inert 的元素才在这里，恢复时精确回到它“第一次被改动前”的状态。
  var inerted = new Map();
  var listening = false;

  /* ---------------- inert / aria-hidden 读写 ---------------- */

  function readInert(el) {
    if (supportsInert) return !!el.inert;
    return el.hasAttribute('inert');
  }

  function setInert(el, on) {
    if (supportsInert) {
      try { el.inert = !!on; } catch (e) { /* 忽略：属性兜底 */ }
    }
    if (on) el.setAttribute('inert', '');
    else el.removeAttribute('inert');
  }

  /* ---------------- 可见性 / 可聚焦判断 ---------------- */

  function getStyle(el) {
    var view = (el.ownerDocument && el.ownerDocument.defaultView) || window;
    if (!view || typeof view.getComputedStyle !== 'function') return null;
    try { return view.getComputedStyle(el); } catch (e) { return null; }
  }

  function isVisible(el) {
    if (el.hidden) return false;
    if (el.isConnected === false) return false;
    // 用 getClientRects().length 判断 display:none / 脱离布局，比 offsetParent 更稳
    if (typeof el.getClientRects === 'function' && el.getClientRects().length === 0) return false;
    var cs = getStyle(el);
    if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse')) return false;
    return true;
  }

  function isInertNode(node) {
    if (!node || node.nodeType !== 1) return false;
    if (node.inert === true) return true;
    return typeof node.hasAttribute === 'function' && node.hasAttribute('inert');
  }

  // 元素自身可见、未被禁用，且到 container（不含）之间的祖先链上没有 hidden / inert / display:none
  function isEligible(el, container) {
    if (!el || el.nodeType !== 1) return false;
    if (el.disabled) return false;
    if (!isVisible(el)) return false;
    var node = el;
    while (node && node !== container && node.nodeType === 1) {
      if (node.hidden || isInertNode(node)) return false;
      var cs = getStyle(node);
      if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse')) return false;
      node = node.parentElement;
    }
    return true;
  }

  // 无状态查询：按当前 DOM 计算 container 内所有可聚焦元素（DOM 顺序）
  function getFocusable(container) {
    var out = [];
    if (!container || typeof container.querySelectorAll !== 'function') return out;
    var nodes;
    try { nodes = container.querySelectorAll(FOCUSABLE_SELECTOR); } catch (e) { return out; }
    for (var i = 0; i < nodes.length; i++) {
      if (isEligible(nodes[i], container)) out.push(nodes[i]);
    }
    return out;
  }

  function tryFocus(el) {
    if (!el || typeof el.focus !== 'function') return false;
    try {
      el.focus({ preventScroll: true });
    } catch (e) {
      try { el.focus(); } catch (e2) { return false; }
    }
    var doc = el.ownerDocument || document;
    return doc.activeElement === el;
  }

  function ensureTabindex(container, st) {
    if (typeof container.hasAttribute === 'function' && container.hasAttribute('tabindex')) return;
    if (st) st.addedTabIndex = true;
    container.setAttribute('tabindex', '-1');
  }

  /* ---------------- 背景 inert 同步 ---------------- */

  // 只有 container / .toast / .idle-warn / SCRIPT 以外的 body 直接子元素会被 inert
  // （闲置上锁警告条必须始终可点、可被读屏播报，否则用户点不到「继续留在余温」）
  function isIgnoredSibling(el) {
    if (!el || el.nodeType !== 1) return true;
    if (el.tagName === 'SCRIPT') return true;
    if (el.classList && (el.classList.contains('toast') || el.classList.contains('idle-warn'))) return true;
    return false;
  }

  function releaseElement(el) {
    var rec = inerted.get(el);
    if (!rec) return;
    inerted.delete(el);
    setInert(el, rec.prevInert);
    if (rec.prevAriaHidden === null) el.removeAttribute('aria-hidden');
    else el.setAttribute('aria-hidden', rec.prevAriaHidden);
  }

  /*
   * 以“当前栈顶浮层”为准，把 body 直接子元素同步到目标状态：
   *   - 栈为空：所有被本模块改过的元素恢复到第一次被改动前的 inert / aria-hidden；
   *   - 栈非空：除栈顶浮层（以及包裹它的祖先）以外的 body 子元素都应为 inert。
   * 这样无论嵌套打开/关闭的顺序如何（含非 LIFO 关闭），每个元素只会：
   *   第一次进入 inert 集合时记录原始状态 → 离开集合时精确还原。
   */
  function syncInert() {
    var body = document && document.body;
    var top = stack.length ? stack[stack.length - 1] : null;
    var desired = new Set();

    if (top && body && body.children) {
      var kids = body.children;
      for (var i = 0; i < kids.length; i++) {
        var el = kids[i];
        if (el === top) continue;
        if (isIgnoredSibling(el)) continue;
        // 栈顶浮层若被包在某个 body 子元素里，该祖先也不应 inert
        if (typeof el.contains === 'function' && el.contains(top)) continue;
        desired.add(el);
      }
    }

    // 1) 先还原不再需要 inert 的元素（例如刚成为栈顶的浮层、或栈清空后的全部元素）
    var stale = [];
    inerted.forEach(function (rec, el) {
      if (!desired.has(el)) stale.push(el);
    });
    for (var s = 0; s < stale.length; s++) releaseElement(stale[s]);

    // 2) 再对新纳入的元素记录原始状态并置为 inert
    desired.forEach(function (el) {
      if (inerted.has(el)) return;
      var rec = {
        prevInert: readInert(el),
        prevAriaHidden: el.getAttribute('aria-hidden')
      };
      inerted.set(el, rec);
      setInert(el, true);
      el.setAttribute('aria-hidden', 'true');
    });
  }

  /* ---------------- 键盘 Tab 循环 ---------------- */

  function onKeydown(e) {
    if (!e) return;
    if (e.key !== 'Tab' && e.keyCode !== 9) return;
    // 带修饰键的 Tab（Ctrl+Tab 切标签页、Alt+Tab 切窗口等）不接管
    if (e.altKey || e.ctrlKey || e.metaKey) return;

    var top = stack.length ? stack[stack.length - 1] : null;
    if (!top || !states.has(top)) return;

    var list = getFocusable(top);
    if (!list.length) {
      // 没有任何可聚焦元素：拦住 Tab，并让焦点落在容器本身（tabindex="-1"）
      e.preventDefault();
      ensureTabindex(top, states.get(top));
      tryFocus(top);
      return;
    }

    var doc = top.ownerDocument || document;
    var active = doc.activeElement;
    var first = list[0];
    var last = list[list.length - 1];
    // 焦点不在容器内（或以容器本身为焦点）时，统一视为“在列表之外”
    var inside = !!(active && active !== top && typeof top.contains === 'function' && top.contains(active));
    var idx = inside ? list.indexOf(active) : -1;

    if (!inside) {
      e.preventDefault();
      tryFocus(e.shiftKey ? last : first);
      return;
    }

    if (e.shiftKey) {
      // 在第一个元素上 Shift+Tab（或焦点落在容器内非列表元素上）→ 回到最后一个
      if (idx <= 0) {
        e.preventDefault();
        tryFocus(last);
      }
    } else {
      // 在最后一个元素上 Tab（或焦点落在容器内非列表元素上）→ 回到第一个
      if (idx === -1 || idx === list.length - 1) {
        e.preventDefault();
        tryFocus(first);
      }
    }
  }

  function attachKeydown() {
    if (listening) return;
    listening = true;
    document.addEventListener('keydown', onKeydown, true);
  }

  function detachKeydown() {
    if (!listening) return;
    listening = false;
    document.removeEventListener('keydown', onKeydown, true);
  }

  /* ---------------- 初始聚焦 ---------------- */

  function resolveInitial(st) {
    var opt = st.initialFocus;
    if (!opt) return null;
    if (typeof opt === 'string') {
      try { return st.container.querySelector(opt); } catch (e) { return null; }
    }
    if (opt.nodeType === 1) return opt;
    return null;
  }

  // 返回是否成功把焦点放进了容器（含容器自身）
  function focusInitial(st) {
    var container = st.container;
    var target = resolveInitial(st);
    if (target && tryFocus(target)) return true;

    var list = getFocusable(container);
    for (var i = 0; i < list.length; i++) {
      if (tryFocus(list[i])) return true;
    }

    if (!list.length) {
      // 容器内没有任何可聚焦元素：给容器加 tabindex="-1" 后聚焦它
      ensureTabindex(container, st);
      return tryFocus(container);
    }
    return false;
  }

  // 同步聚焦失败（例如浮层此刻仍在 display:none 的过渡里）时，下一帧再试一次
  function scheduleRetry(st) {
    var raf = (typeof window !== 'undefined' && window.requestAnimationFrame) ||
      function (fn) { return setTimeout(fn, 16); };
    raf(function () {
      if (states.get(st.container) !== st) return; // 期间已关闭
      focusInitial(st);
    });
  }

  /* ---------------- 对外 API ---------------- */

  function open(container, options) {
    if (!container || container.nodeType !== 1) return;
    options = options || {};

    // 重复打开同一个容器：不重复计入/不覆盖 opener，只重新尝试聚焦
    if (states.has(container)) {
      focusInitial(states.get(container));
      return;
    }

    var doc = container.ownerDocument || document;
    var active = doc.activeElement;

    var opener = options.returnFocus || null;
    if (typeof opener === 'string') {
      try { opener = doc.querySelector(opener); } catch (e) { opener = null; }
    }
    if (!opener) {
      opener = (active && active !== doc.body && active !== doc.documentElement) ? active : null;
    }

    var st = {
      container: container,
      opener: opener,
      initialFocus: options.initialFocus || null,
      addedTabIndex: false
    };

    states.set(container, st);
    var oldIdx = stack.indexOf(container);
    if (oldIdx !== -1) stack.splice(oldIdx, 1);
    stack.push(container);

    attachKeydown();
    syncInert();

    // 在 open() 内同步执行第一次聚焦尝试
    if (!focusInitial(st)) scheduleRetry(st);
  }

  function close(container) {
    if (!container || !states.has(container)) return; // 未打开：安全无副作用
    var st = states.get(container);
    states.delete(container);

    var idx = stack.indexOf(container);
    if (idx !== -1) stack.splice(idx, 1);
    if (!stack.length) detachKeydown();

    // 先还原背景，再把焦点还给 opener（opener 可能刚被解除 inert）
    syncInert();

    if (st.addedTabIndex) {
      container.removeAttribute('tabindex');
      st.addedTabIndex = false;
    }

    var opener = st.opener;
    if (opener && typeof opener.focus === 'function' && opener.isConnected !== false) {
      try {
        opener.focus({ preventScroll: true });
      } catch (e) {
        try { opener.focus(); } catch (e2) { /* 失败静默 */ }
      }
    }
  }

  function isOpen(container) {
    return !!(container && states.has(container));
  }

  // 无状态查询：返回 container 内当前可聚焦元素列表
  function refresh(container) {
    if (!container || container.nodeType !== 1) return [];
    return getFocusable(container);
  }

  window.AfterglowTrap = {
    open: open,
    close: close,
    isOpen: isOpen,
    refresh: refresh
  };
})();
