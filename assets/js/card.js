/* 余温 Afterglow · 余温纪念卡
 * 把一条记忆渲染成一张 1200×1600（3:4 竖版）的"余温纪念卡"PNG，供详情页下载分享。
 * 纯 Canvas 2D 手绘，无第三方依赖，不向页面写入 DOM（只用离屏 canvas 与临时 <a download>）。
 *
 * 对外 API（window.AfterglowCard）：
 *   render(card)          -> Promise<HTMLCanvasElement>     只渲染，不下载
 *   toBlob(card)          -> Promise<Blob>                  PNG Blob
 *   export(card, options) -> Promise<{ filename, bytes }>   渲染并触发浏览器下载
 *
 * card 输入：
 *   {
 *     title, dateText, weekday, chapter, lede, place, weather,
 *     photoSrc,                  // 可为 blob: / data: / https: / 空（空则无图版式）
 *     focusX, focusY,            // 0–100 封面取景焦点
 *     palette: [主色, 辅色, 深底色] // 均可空
 *   }
 * options：{ filename?: string, download?: boolean }，download 默认 true。
 *
 * 版式坐标摘要（W=1200, H=1600, 左右边距 M=90）：
 *   · 内描边：距边 34px，1px 米色 12%
 *   · 品牌标记 (90, 92) 48×48；"余温" 基线 y=122；"AFTERGLOW" 基线 y=146；chapter 右对齐基线 y=132，右边线 x=1110
 *   · 日期：Instrument Serif 92px，左 x=88，基线 y=306（有图）/ 322（无图）；weekday 紧随其右
 *   · 发丝线：y=352（有图）/ 368（无图），左端 56px 主色短线 + 小圆点
 *   · 图片区：x=90, y=430, w=1020, h=680, r=28（cover 裁切 + focusX/focusY 焦点）
 *   · 正文块：有图 → 在 y∈[1138, 1394] 内垂直居中（标题 64px / 行高 80，摘要 28px / 行高 42）
 *            无图 → 标题顶 y=452（标题 72px / 行高 92，摘要 30px / 行高 46），下方绘时间徽记 (600, 1076)
 *   · 页脚：分割线 y=1412；place · weather 与"把某一天，留成一束光。"基线 y=1462；底注 y=1547
 */
(function () {
  'use strict';

  /* ------------------------------ 常量 ------------------------------ */

  var W = 1200;
  var H = 1600;
  var M = 90;              // 左右安全边距
  var R = W - M;           // 右边线 1110
  var PAPER = '#f2ead9';   // 米纸色
  var DEFAULT_ACCENT = '#e8ae64';
  var DEFAULT_SECOND = '#7f9e93';
  var DEFAULT_DEEP = '#0c1f1a';
  var SERIF = '"Afterglow Serif", "Noto Serif SC", "Songti SC", serif';
  var SANS = '"Afterglow Sans", "Noto Sans SC", "PingFang SC", sans-serif';
  var LATIN = '"Instrument Serif", Georgia, serif';

  var PHOTO = { x: M, y: 430, w: W - M * 2, h: 680, r: 28 };
  var FOOTER_LINE_Y = 1412;
  var FOOTER_TEXT_Y = 1462;
  var FOOTNOTE_Y = 1547;
  var TAGLINE = '把某一天，留成一束光。';
  var FOOTNOTE = 'PRIVATE TIME ARCHIVE · MMXXVI';

  var IMAGE_TIMEOUT = 10000;   // 图片加载兜底（毫秒）
  var FONT_TIMEOUT = 2600;     // 字体预载兜底（毫秒）

  /* ------------------------------ 基础工具 ------------------------------ */

  function clamp(n, min, max) {
    n = Number(n);
    if (!isFinite(n)) n = min;
    return n < min ? min : (n > max ? max : n);
  }

  function str(v) {
    return String(v == null ? '' : v).trim();
  }

  function num(v, fallback) {
    var n = parseFloat(v);
    return isFinite(n) ? n : fallback;
  }

  function alphaStr(a) {
    return String(Math.round(clamp(a, 0, 1) * 1000) / 1000);
  }

  /* 颜色：只接受 #rrggbb（以及展开后的 #rgb），其余一律回退默认色 */
  function normalizeHex(v, fallback) {
    var s = str(v);
    if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
    if (/^#[0-9a-fA-F]{3}$/.test(s)) {
      return ('#' + s.charAt(1) + s.charAt(1) + s.charAt(2) + s.charAt(2) + s.charAt(3) + s.charAt(3)).toLowerCase();
    }
    return fallback;
  }

  function hexToRgb(hex) {
    var h = normalizeHex(hex, '#000000').slice(1);
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }

  function rgba(hex, a) {
    var c = hexToRgb(hex);
    return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + alphaStr(a) + ')';
  }

  function mixHex(a, b, t) {
    var ca = hexToRgb(a);
    var cb = hexToRgb(b);
    t = clamp(t, 0, 1);
    var out = '#';
    for (var i = 0; i < 3; i++) {
      var v = Math.round(ca[i] + (cb[i] - ca[i]) * t);
      out += (v < 16 ? '0' : '') + v.toString(16);
    }
    return out;
  }

  function luminance(hex) {
    var c = hexToRgb(hex);
    return (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;
  }

  /* 极端配色兜底：主色过暗提亮、深底过亮压深，保证米色正文可读 */
  function toneGuard(accent, second, deep) {
    var i;
    for (i = 0; i < 3 && luminance(accent) < 0.42; i++) accent = mixHex(accent, PAPER, 0.4);
    for (i = 0; i < 3 && luminance(second) < 0.3; i++) second = mixHex(second, '#a9c3b8', 0.5);
    for (i = 0; i < 3 && luminance(second) > 0.82; i++) second = mixHex(second, DEFAULT_SECOND, 0.5);
    for (i = 0; i < 4 && luminance(deep) > 0.26; i++) deep = mixHex(deep, '#040c0a', 0.62);
    return { accent: accent, second: second, deep: deep };
  }

  /* 固定种子的伪随机（mulberry32），用于颗粒噪点，保证每次出图一致 */
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    var rr = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.arcTo(x + w, y, x + w, y + rr, rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
    ctx.lineTo(x + rr, y + h);
    ctx.arcTo(x, y + h, x, y + h - rr, rr);
    ctx.lineTo(x, y + rr);
    ctx.arcTo(x, y, x + rr, y, rr);
    ctx.closePath();
  }

  /* ------------------------------ 文本工具 ------------------------------ */

  function toChars(s) {
    s = String(s == null ? '' : s);
    if (typeof Array.from === 'function') return Array.from(s);
    return s.split('');
  }

  /* 需要逐字断行的字符：CJK、全角标点、通用标点（— … “ ” · 等） */
  function isBreakable(ch) {
    var c = ch.charCodeAt(0);
    if (c >= 0x2e80 && c <= 0x9fff) return true;
    if (c >= 0xf900 && c <= 0xfaff) return true;
    if (c >= 0xfe30 && c <= 0xfe4f) return true;
    if (c >= 0xff00 && c <= 0xffef) return true;
    if (c >= 0x2000 && c <= 0x206f) return true;
    if (c === 0x00b7) return true;
    return false;
  }

  /* 分词：空白 → 空格 token；中文/标点 → 单字 token；其余连续的拉丁词 → 一个 token；emoji 代理对单独成 token */
  function tokenize(text) {
    var s = str(text).replace(/\s+/g, ' ').trim();
    var tokens = [];
    var i = 0;
    var n = s.length;
    while (i < n) {
      var ch = s.charAt(i);
      var code = s.charCodeAt(i);
      if (ch === ' ') {
        tokens.push(' ');
        i++;
        continue;
      }
      if (isBreakable(ch)) {
        tokens.push(ch);
        i++;
        continue;
      }
      if (code >= 0xd800 && code <= 0xdbff && i + 1 < n) {
        var low = s.charCodeAt(i + 1);
        if (low >= 0xdc00 && low <= 0xdfff) {
          tokens.push(s.substr(i, 2));
          i += 2;
          continue;
        }
      }
      var j = i + 1;
      while (j < n) {
        var c2 = s.charAt(j);
        if (c2 === ' ' || isBreakable(c2)) break;
        var k2 = s.charCodeAt(j);
        if (k2 >= 0xd800 && k2 <= 0xdbff) break;
        j++;
      }
      tokens.push(s.slice(i, j));
      i = j;
    }
    return tokens;
  }

  function measure(ctx, text) {
    return ctx.measureText(String(text == null ? '' : text)).width;
  }

  /* 截断并在末尾加 "…"，保证总宽不超过 maxWidth */
  function ellipsize(ctx, text, maxWidth) {
    var ell = '…';
    var chars = toChars(text);
    while (chars.length && /\s/.test(chars[chars.length - 1])) chars.pop();
    var out = chars.join('');
    if (measure(ctx, out + ell) <= maxWidth) return out + ell;
    while (chars.length) {
      chars.pop();
      while (chars.length && /\s/.test(chars[chars.length - 1])) chars.pop();
      out = chars.join('');
      if (measure(ctx, out + ell) <= maxWidth) break;
    }
    return out + ell;
  }

  function truncateToWidth(ctx, text, maxWidth) {
    var s = str(text);
    if (!s) return '';
    if (measure(ctx, s) <= maxWidth) return s;
    return ellipsize(ctx, s, Math.max(1, maxWidth));
  }

  /* 字距绘制：手动逐字排布（不依赖 ctx.letterSpacing），align: left | center | right */
  function measureTracked(ctx, text, tracking) {
    var chars = toChars(text);
    var total = 0;
    for (var i = 0; i < chars.length; i++) {
      total += measure(ctx, chars[i]) + (i < chars.length - 1 ? tracking : 0);
    }
    return total;
  }

  function drawTracked(ctx, text, x, y, tracking, align) {
    var chars = toChars(text);
    var total = measureTracked(ctx, text, tracking);
    var startX = x;
    if (align === 'right') startX = x - total;
    else if (align === 'center') startX = x - total / 2;
    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    var cx = startX;
    for (var i = 0; i < chars.length; i++) {
      ctx.fillText(chars[i], cx, y);
      cx += measure(ctx, chars[i]) + tracking;
    }
    ctx.restore();
  }

  /* 自动换行：中文逐字、英文按词（超长单词再逐字硬拆）；超过 maxLines 时末行截断加 "…"
   * 调用前请先设置 ctx.font；返回字符串数组。 */
  function wrapText(ctx, text, maxWidth, maxLines) {
    var tokens = tokenize(text);
    var limit = Math.max(1, parseInt(maxLines, 10) || 1);
    var maxW = Math.max(1, Number(maxWidth) || 1);
    var lines = [];
    if (!tokens.length) return lines;

    var spaceW = measure(ctx, ' ');
    var cur = '';
    var curW = 0;
    var overflow = false;

    function flush() {
      lines.push(cur.replace(/\s+$/, ''));
      cur = '';
      curW = 0;
    }

    for (var i = 0; i < tokens.length; i++) {
      var tk = tokens[i];
      if (tk === ' ') {
        if (!cur) continue; // 行首不留空格
        if (curW + spaceW <= maxW) {
          cur += ' ';
          curW += spaceW;
        }
        continue;
      }
      var tkW = measure(ctx, tk);
      if (curW + tkW <= maxW) {
        cur += tk;
        curW += tkW;
        continue;
      }
      // 当前行放不下这个 token
      if (cur) {
        if (lines.length + 1 >= limit) {
          // 当前行已是允许的最后一行：标记溢出，保留 cur 供截断
          overflow = true;
          break;
        }
        flush();
      }
      if (tkW <= maxW) {
        cur = tk;
        curW = tkW;
        continue;
      }
      // 单个 token 比整行还宽：逐字硬拆
      var chars = toChars(tk);
      for (var c = 0; c < chars.length; c++) {
        var ch = chars[c];
        var chW = measure(ctx, ch);
        if (curW + chW > maxW && cur) {
          if (lines.length + 1 >= limit) {
            overflow = true;
            break;
          }
          flush();
        }
        cur += ch;
        curW += chW;
      }
      if (overflow) break;
    }

    if (!overflow && cur) {
      if (lines.length < limit) flush();
      else overflow = true;
    }

    if (overflow) {
      while (lines.length > limit - 1) lines.pop();
      lines.push(ellipsize(ctx, cur, maxW));
    }
    return lines;
  }

  /* ------------------------------ 输入整理 ------------------------------ */

  function cleanData(card) {
    card = card && typeof card === 'object' ? card : {};
    var pal = Array.isArray(card.palette) ? card.palette : [];
    var tones = toneGuard(
      normalizeHex(pal[0], DEFAULT_ACCENT),
      normalizeHex(pal[1], DEFAULT_SECOND),
      normalizeHex(pal[2], DEFAULT_DEEP)
    );
    return {
      title: str(card.title),
      dateText: str(card.dateText),
      weekday: str(card.weekday),
      chapter: str(card.chapter),
      lede: str(card.lede),
      place: str(card.place),
      weather: str(card.weather),
      photoSrc: str(card.photoSrc),
      focusX: clamp(num(card.focusX, 50), 0, 100),
      focusY: clamp(num(card.focusY, 50), 0, 100),
      accent: tones.accent,
      second: tones.second,
      deep: tones.deep
    };
  }

  function defaultFilename(data) {
    var compact = data.dateText.replace(/[.\s\/\\:*?"<>|]+/g, '');
    if (!compact) compact = 'memory';
    return 'afterglow-card-' + compact + '.png';
  }

  /* ------------------------------ 字体与图片 ------------------------------ */

  function withTimeout(promise, ms, fallback) {
    return new Promise(function (resolve) {
      var done = false;
      var timer = setTimeout(function () {
        if (done) return;
        done = true;
        resolve(fallback);
      }, ms);
      Promise.resolve(promise).then(function (v) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(v);
      }, function () {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(fallback);
      });
    });
  }

  function safeFontLoad(fonts, spec, text) {
    try {
      return Promise.resolve(fonts.load(spec, text)).then(function () { return true; }, function () { return false; });
    } catch (e) {
      return Promise.resolve(false);
    }
  }

  /* 预载字体：失败、超时或环境不支持都静默跳过，不影响绘制 */
  function loadFonts(sample) {
    try {
      if (typeof document === 'undefined' || !document.fonts) return Promise.resolve();
      var fonts = document.fonts;
      var cn = sample || '余温 把某一天留成一束光';
      var jobs = [];
      var readyP = fonts.ready && typeof fonts.ready.then === 'function'
        ? Promise.resolve(fonts.ready).then(function () { return true; }, function () { return false; })
        : Promise.resolve(true);
      jobs.push(readyP);
      if (typeof fonts.load === 'function') {
        jobs.push(safeFontLoad(fonts, '600 64px "Afterglow Serif"', cn));
        jobs.push(safeFontLoad(fonts, '500 28px "Afterglow Sans"', cn));
        jobs.push(safeFontLoad(fonts, '400 92px "Instrument Serif"', '0123456789. AFTERGLOW MMXXVI PRIVATE TIME ARCHIVE'));
      }
      return withTimeout(Promise.all(jobs), FONT_TIMEOUT, null).then(function () {}, function () {});
    } catch (e) {
      return Promise.resolve();
    }
  }

  function isRemote(url) {
    return /^(https?:)?\/\//i.test(url);
  }

  /* 探测跨域图片是否污染画布（无 CORS 方式加载的远程图可能污染，需放弃） */
  function isTainted(img) {
    try {
      var c = document.createElement('canvas');
      c.width = 1;
      c.height = 1;
      var x = c.getContext('2d');
      x.drawImage(img, 0, 0, 1, 1);
      c.getImageData(0, 0, 1, 1);
      return false;
    } catch (e) {
      return true;
    }
  }

  /* 图片加载：绝不 reject。远程图先带 crossOrigin 尝试，失败后不带 crossOrigin 重试一次；
   * 10 秒兜底失败返回 null（走无图版式）。 */
  function loadImage(src) {
    return new Promise(function (resolve) {
      var url = str(src);
      if (!url || typeof Image === 'undefined') {
        resolve(null);
        return;
      }
      var settled = false;
      var overall = null;

      function finish(img) {
        if (settled) return;
        settled = true;
        if (overall) {
          clearTimeout(overall);
          overall = null;
        }
        if (img && img.naturalWidth > 0 && img.naturalHeight > 0) resolve(img);
        else resolve(null);
      }

      overall = setTimeout(function () { finish(null); }, IMAGE_TIMEOUT + 500);

      function attempt(useCors) {
        if (settled) return;
        var img = new Image();
        var done = false;
        var timer = null;
        var remote = isRemote(url);

        function cleanup() {
          if (timer) {
            clearTimeout(timer);
            timer = null;
          }
          try {
            img.onload = null;
            img.onerror = null;
          } catch (e) {}
        }

        function failOrRetry() {
          if (done) return;
          done = true;
          cleanup();
          if (useCors && !settled) attempt(false);
          else finish(null);
        }

        try {
          if (useCors) img.crossOrigin = 'anonymous';
          img.decoding = 'async';
        } catch (e) {}

        img.onload = function () {
          if (done) return;
          done = true;
          cleanup();
          if (!useCors && remote && isTainted(img)) {
            finish(null);
            return;
          }
          finish(img);
        };
        img.onerror = function () { failOrRetry(); };
        timer = setTimeout(function () {
          if (done) return;
          done = true;
          cleanup();
          finish(null); // 超时直接放弃，不再重试
        }, IMAGE_TIMEOUT - 2000);

        try {
          img.src = url;
        } catch (e) {
          failOrRetry();
        }
      }

      attempt(isRemote(url));
    });
  }

  /* ------------------------------ 背景与质感 ------------------------------ */

  function drawBackground(ctx, data) {
    var accent = data.accent;
    var deep = data.deep;

    // 深墨绿夜色：从 deep 略微提亮的顶部沉到近黑绿
    var g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, mixHex(deep, '#12302a', 0.32));
    g.addColorStop(0.38, mixHex(deep, '#071612', 0.18));
    g.addColorStop(1, mixHex(deep, '#010604', 0.84));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // 左上暖色光晕
    ctx.save();
    ctx.fillStyle = rgba(accent, 0.05);
    ctx.fillRect(0, 0, W, H);
    var g1 = ctx.createRadialGradient(140, 40, 0, 140, 40, 760);
    g1.addColorStop(0, rgba(accent, 0.26));
    g1.addColorStop(0.4, rgba(accent, 0.09));
    g1.addColorStop(1, rgba(accent, 0));
    ctx.fillStyle = g1;
    ctx.fillRect(0, 0, W, 900);

    // 右上第二道光晕（主色与辅色调和，冷一点）
    var warm2 = mixHex(accent, data.second, 0.45);
    var g2 = ctx.createRadialGradient(1090, 230, 0, 1090, 230, 600);
    g2.addColorStop(0, rgba(warm2, 0.19));
    g2.addColorStop(0.5, rgba(warm2, 0.06));
    g2.addColorStop(1, rgba(warm2, 0));
    ctx.fillStyle = g2;
    ctx.fillRect(300, 0, 900, 900);

    // 四周极轻暗角，把视线收向画面中心
    var vg = ctx.createRadialGradient(W / 2, H * 0.46, Math.min(W, H) * 0.34, W / 2, H * 0.5, Math.max(W, H) * 0.74);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.36)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);

    // 底部冷色沉底
    var g3 = ctx.createLinearGradient(0, H - 460, 0, H);
    g3.addColorStop(0, 'rgba(2,8,6,0)');
    g3.addColorStop(1, 'rgba(2,8,6,0.5)');
    ctx.fillStyle = g3;
    ctx.fillRect(0, H - 460, W, 460);
    ctx.restore();

    // 1px 内描边，距边 34px
    ctx.save();
    ctx.strokeStyle = rgba(PAPER, 0.12);
    ctx.lineWidth = 1;
    ctx.strokeRect(34.5, 34.5, W - 69, H - 69);
    ctx.restore();
  }

  /* 颗粒噪点：固定种子 2000 个 1px 点，亮粒为主、少量暗粒，低透明度 */
  function drawGrain(ctx) {
    var rand = mulberry32(20261129);
    ctx.save();
    for (var i = 0; i < 2000; i++) {
      var x = Math.floor(rand() * W);
      var y = Math.floor(rand() * H);
      var pick = rand();
      var a = 0.02 + rand() * 0.055;
      if (pick > 0.74) {
        ctx.fillStyle = 'rgba(6,12,10,' + alphaStr(a * 0.9) + ')';
      } else {
        ctx.fillStyle = 'rgba(242,234,217,' + alphaStr(a) + ')';
      }
      ctx.fillRect(x, y, 1, 1);
    }
    ctx.restore();
  }

  /* ------------------------------ 品牌与页眉 ------------------------------ */

  /* 品牌标记：细线圆 + 波浪 + 日点（与站内 SVG 标志同构，viewBox 40 等比缩放） */
  function drawBrandMark(ctx, x, y, size, accent) {
    var k = size / 40;
    var cx = x + 20 * k;
    var cy = y + 20 * k;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // 外圈细线
    ctx.strokeStyle = rgba(PAPER, 0.28);
    ctx.lineWidth = Math.max(1.2, 1.6 * k);
    ctx.beginPath();
    ctx.arc(cx, cy, 17.5 * k, 0, Math.PI * 2);
    ctx.stroke();
    // 波浪
    ctx.strokeStyle = accent;
    ctx.lineWidth = Math.max(1.6, 1.7 * k);
    ctx.beginPath();
    ctx.moveTo(x + 6.5 * k, y + 24.8 * k);
    ctx.bezierCurveTo(x + 11.5 * k, y + 20.6 * k, x + 16.3 * k, y + 20.3 * k, x + 20.8 * k, y + 23.0 * k);
    ctx.bezierCurveTo(x + 25.0 * k, y + 25.4 * k, x + 29.0 * k, y + 25.1 * k, x + 33.5 * k, y + 21.9 * k);
    ctx.stroke();
    // 日点
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(x + 20 * k, y + 18 * k, 4.6 * k, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawHeader(ctx, data) {
    ctx.save();
    // 左：品牌标记 + 余温 / AFTERGLOW
    drawBrandMark(ctx, M, 92, 48, data.accent);

    ctx.font = '600 36px ' + SERIF;
    ctx.fillStyle = PAPER;
    drawTracked(ctx, '余温', M + 64, 122, 4, 'left');

    ctx.font = '400 14px ' + LATIN;
    ctx.fillStyle = rgba(PAPER, 0.6);
    drawTracked(ctx, 'AFTERGLOW', M + 65, 146, 4.2, 'left');

    // 右：章节（可空则省略）
    if (data.chapter) {
      ctx.font = '500 22px ' + SANS;
      var txt = truncateToWidth(ctx, data.chapter, 480);
      var tw = measure(ctx, txt);
      var baseY = 132;
      ctx.fillStyle = rgba(data.accent, 0.85);
      ctx.beginPath();
      ctx.arc(R - tw - 18, baseY - 8, 2.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = rgba(PAPER, 0.56);
      ctx.fillText(txt, R - tw, baseY);
    }
    ctx.restore();
  }

  /* ------------------------------ 日期区 ------------------------------ */

  function drawDateArea(ctx, data, baseLine) {
    ctx.save();
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';

    var dateText = data.dateText;
    var dateSize = 92;
    var maxDateW = data.weekday ? 760 : 1020;
    var dateX = M - 2; // 视觉左对齐微调（Instrument Serif 数字左侧留白）
    var dateW = 0;

    function dateFont(s) {
      return '400 ' + s + 'px ' + LATIN;
    }

    if (dateText) {
      ctx.font = dateFont(dateSize);
      dateW = measure(ctx, dateText);
      if (dateW > maxDateW) {
        dateSize = Math.max(40, Math.floor(dateSize * maxDateW / dateW));
        ctx.font = dateFont(dateSize);
        dateW = measure(ctx, dateText);
        if (dateW > maxDateW) {
          dateText = truncateToWidth(ctx, dateText, maxDateW);
          dateW = measure(ctx, dateText);
        }
      }
      ctx.font = dateFont(dateSize);
      ctx.fillStyle = data.accent;
      ctx.fillText(dateText, dateX, baseLine);
    }

    // 星期：紧随日期右侧，若超界则落到下一行
    if (data.weekday) {
      ctx.font = '500 22px ' + SANS;
      var wtext = truncateToWidth(ctx, data.weekday, 300);
      var ww = measure(ctx, wtext);
      var wx;
      var wy;
      if (dateText) {
        wx = dateX + dateW + 28;
        wy = baseLine - Math.round(dateSize * 0.1) - 4;
        if (wx + ww + 2 > R) {
          wx = M + 2;
          wy = baseLine + 38;
        }
      } else {
        wx = M + 2;
        wy = baseLine - 6;
      }
      // 前置细竖线
      ctx.fillStyle = rgba(PAPER, 0.28);
      ctx.fillRect(Math.round(wx - 14) + 0.5, wy - 16, 1, 17);
      ctx.fillStyle = rgba(PAPER, 0.62);
      ctx.fillText(wtext, wx, wy);
    }

    // 发丝线 + 左端主色短线
    var ly = Math.round(baseLine + 46);
    var lg = ctx.createLinearGradient(M, 0, R, 0);
    lg.addColorStop(0, rgba(PAPER, 0.22));
    lg.addColorStop(0.5, rgba(PAPER, 0.1));
    lg.addColorStop(1, rgba(PAPER, 0.04));
    ctx.strokeStyle = lg;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(M, ly + 0.5);
    ctx.lineTo(R, ly + 0.5);
    ctx.stroke();

    ctx.fillStyle = rgba(data.accent, 0.95);
    roundRectPath(ctx, M, ly - 1.5, 56, 3, 1.5);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(M + 68, ly, 2.4, 0, Math.PI * 2);
    ctx.fillStyle = rgba(data.accent, 0.7);
    ctx.fill();
    ctx.restore();
  }

  /* ------------------------------ 图片区 ------------------------------ */

  /* 胶带：顶部正中一小段半透明纸胶带，轻轻压住照片上沿 */
  function drawTape(ctx, cx, cy) {
    var w = 132;
    var h = 32;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-2.2 * Math.PI / 180);
    // 胶带本体 + 投影
    ctx.shadowColor = 'rgba(0,0,0,0.32)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 3;
    ctx.fillStyle = 'rgba(242,234,217,0.13)';
    roundRectPath(ctx, -w / 2, -h / 2, w, h, 3);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    // 细纹
    ctx.strokeStyle = 'rgba(242,234,217,0.075)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (var i = -w / 2 + 11; i < w / 2 - 6; i += 9) {
      ctx.moveTo(i, -h / 2 + 4);
      ctx.lineTo(i - 3, h / 2 - 4);
    }
    ctx.stroke();
    // 边缘高光
    ctx.strokeStyle = 'rgba(242,234,217,0.13)';
    ctx.lineWidth = 1;
    roundRectPath(ctx, -w / 2 + 0.5, -h / 2 + 0.5, w - 1, h - 1, 3);
    ctx.stroke();
    ctx.restore();
  }

  function drawPhoto(ctx, data, img, box) {
    var x = box.x;
    var y = box.y;
    var w = box.w;
    var h = box.h;
    var r = box.r;

    // 照片下方的柔和投影
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 54;
    ctx.shadowOffsetY = 26;
    ctx.fillStyle = mixHex(data.deep, '#000000', 0.5);
    roundRectPath(ctx, x, y, w, h, r);
    ctx.fill();
    ctx.restore();

    // cover 裁切 + 焦点映射（focusX/focusY 使焦点尽量居中，偏移量自动 clamp 在合法范围内）
    var iw = img.naturalWidth;
    var ih = img.naturalHeight;
    var scale = Math.max(w / iw, h / ih);
    var sw = iw * scale;
    var sh = ih * scale;
    var fx = clamp(data.focusX, 0, 100) / 100;
    var fy = clamp(data.focusY, 0, 100) / 100;
    var dx = x - (sw - w) * fx;
    var dy = y - (sh - h) * fy;

    ctx.save();
    roundRectPath(ctx, x, y, w, h, r);
    ctx.clip();
    ctx.fillStyle = mixHex(data.deep, '#000000', 0.35);
    ctx.fillRect(x, y, w, h);
    ctx.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in ctx) {
      try { ctx.imageSmoothingQuality = 'high'; } catch (e) {}
    }
    ctx.drawImage(img, dx, dy, sw, sh);

    // 上下极轻暗角，让照片边缘沉进夜色
    var topG = ctx.createLinearGradient(0, y, 0, y + 150);
    topG.addColorStop(0, 'rgba(3,9,7,0.32)');
    topG.addColorStop(1, 'rgba(3,9,7,0)');
    ctx.fillStyle = topG;
    ctx.fillRect(x, y, w, 150);

    var botG = ctx.createLinearGradient(0, y + h - 200, 0, y + h);
    botG.addColorStop(0, 'rgba(3,9,7,0)');
    botG.addColorStop(1, 'rgba(3,9,7,0.46)');
    ctx.fillStyle = botG;
    ctx.fillRect(x, y + h - 200, w, 200);

    // 主色极淡的暖调罩染，让任意照片都带一点"余温"
    var warmG = ctx.createLinearGradient(x, y, x + w, y + h);
    warmG.addColorStop(0, rgba(data.accent, 0.1));
    warmG.addColorStop(0.45, rgba(data.accent, 0));
    warmG.addColorStop(1, rgba(data.deep, 0.16));
    ctx.fillStyle = warmG;
    ctx.fillRect(x, y, w, h);
    ctx.restore();

    // 细边框
    ctx.save();
    roundRectPath(ctx, x + 0.75, y + 0.75, w - 1.5, h - 1.5, r - 0.75);
    ctx.strokeStyle = rgba(PAPER, 0.18);
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();

    // 顶部胶带
    drawTape(ctx, x + w / 2, y - 2);
  }

  /* ------------------------------ 标题与正文 ------------------------------ */

  function drawTextBlock(ctx, data, opt) {
    var titleSize = opt.size;
    var titleLH = opt.titleLH;
    var ledeSize = opt.ledeSize || 28;
    var ledeLH = opt.ledeLH || 42;
    var gap = opt.gap != null ? opt.gap : 18;
    var maxW = W - M * 2;
    var titleFont = '600 ' + titleSize + 'px ' + SERIF;
    var ledeFont = '400 ' + ledeSize + 'px ' + SANS;

    var titleLines = [];
    if (data.title) {
      ctx.font = titleFont;
      titleLines = wrapText(ctx, data.title, maxW, 2);
    }
    var ledeLines = [];
    if (data.lede) {
      ctx.font = ledeFont;
      ledeLines = wrapText(ctx, data.lede, maxW, 2);
    }
    if (!titleLines.length && !ledeLines.length) return;

    // 近似行盒高度（不含首行上留白与末行下伸部，足够排版使用）
    var hTitle = titleLines.length ? (titleLines.length - 1) * titleLH + titleSize : 0;
    var hLede = ledeLines.length ? (ledeLines.length - 1) * ledeLH + ledeSize * 0.92 : 0;
    var totalH = hTitle + (titleLines.length && ledeLines.length ? gap : 0) + hLede;

    var top = opt.top;
    if (opt.bottom != null) {
      var avail = opt.bottom - opt.top;
      if (totalH < avail) top = opt.top + (avail - totalH) / 2;
    }

    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';

    var y = top;
    if (titleLines.length) {
      ctx.font = titleFont;
      ctx.fillStyle = PAPER;
      var titleAsc = titleSize * 0.86;
      for (var i = 0; i < titleLines.length; i++) {
        ctx.fillText(titleLines[i], M, Math.round(top + titleAsc + i * titleLH));
      }
      y = top + hTitle;
    }
    if (ledeLines.length) {
      if (titleLines.length) y += gap;
      ctx.font = ledeFont;
      ctx.fillStyle = rgba(PAPER, 0.72);
      var ledeAsc = ledeSize * 0.84;
      for (var j = 0; j < ledeLines.length; j++) {
        ctx.fillText(ledeLines[j], M, Math.round(y + ledeAsc + j * ledeLH));
      }
    }
    ctx.restore();
  }

  /* ------------------------------ 无图版式徽记 ------------------------------ */

  /* 无照片时，下半部以放大的品牌徽记 + 时间刻度环 + 暖光收束画面 */
  function drawEmblem(ctx, data, cx, cy) {
    var accent = data.accent;
    ctx.save();

    // 中心暖光
    var g = ctx.createRadialGradient(cx, cy - 10, 0, cx, cy - 10, 380);
    g.addColorStop(0, rgba(accent, 0.2));
    g.addColorStop(0.45, rgba(accent, 0.075));
    g.addColorStop(1, rgba(accent, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy - 10, 380, 0, Math.PI * 2);
    ctx.fill();

    // 时间刻度环：60 格，每 5 格加长，每 15 格用主色
    for (var i = 0; i < 60; i++) {
      var ang = (i / 60) * Math.PI * 2 - Math.PI / 2;
      var major = i % 5 === 0;
      var strong = i % 15 === 0;
      var r0 = major ? 191 : 198;
      var r1 = 206;
      ctx.strokeStyle = strong ? rgba(accent, 0.55) : (major ? rgba(PAPER, 0.3) : rgba(PAPER, 0.15));
      ctx.lineWidth = strong ? 2 : 1.5;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
      ctx.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
      ctx.stroke();
    }

    // 放大版品牌徽记（k=8.4：外环 r≈147，日点 r≈39）
    var k = 8.4;
    ctx.strokeStyle = rgba(PAPER, 0.13);
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(cx, cy, 17.5 * k, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = rgba(data.second, 0.32);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(cx, cy, 12.4 * k, 0, Math.PI * 2);
    ctx.stroke();

    // 波浪
    ctx.strokeStyle = accent;
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx + (6.5 - 20) * k, cy + (24.8 - 20) * k);
    ctx.bezierCurveTo(cx + (11.5 - 20) * k, cy + (20.6 - 20) * k, cx + (16.3 - 20) * k, cy + (20.3 - 20) * k, cx + (20.8 - 20) * k, cy + (23.0 - 20) * k);
    ctx.bezierCurveTo(cx + (25.0 - 20) * k, cy + (25.4 - 20) * k, cx + (29.0 - 20) * k, cy + (25.1 - 20) * k, cx + (33.5 - 20) * k, cy + (21.9 - 20) * k);
    ctx.stroke();

    // 日点 + 柔光 + 高光
    var sx = cx;
    var sy = cy - 2 * k;
    var sr = 4.6 * k;
    var sg = ctx.createRadialGradient(sx, sy, 0, sx, sy, sr * 2.5);
    sg.addColorStop(0, rgba(accent, 0.34));
    sg.addColorStop(1, rgba(accent, 0));
    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.arc(sx, sy, sr * 2.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(sx, sy, sr, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(255,255,255,0.17)';
    ctx.beginPath();
    ctx.arc(sx - sr * 0.28, sy - sr * 0.3, sr * 0.34, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /* ------------------------------ 页脚 ------------------------------ */

  function drawFooter(ctx, data) {
    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';

    // 分割线：从左到右渐隐
    var lg = ctx.createLinearGradient(M, 0, R, 0);
    lg.addColorStop(0, rgba(PAPER, 0.2));
    lg.addColorStop(0.6, rgba(PAPER, 0.12));
    lg.addColorStop(1, rgba(PAPER, 0.07));
    ctx.strokeStyle = lg;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(M, FOOTER_LINE_Y + 0.5);
    ctx.lineTo(R, FOOTER_LINE_Y + 0.5);
    ctx.stroke();

    // 右：品牌短句（serif 22px，55%）
    ctx.font = '500 22px ' + SERIF;
    ctx.fillStyle = rgba(PAPER, 0.55);
    var tagW = measure(ctx, TAGLINE);
    ctx.fillText(TAGLINE, R - tagW, FOOTER_TEXT_Y);

    // 左：place · weather（sans 22px，56%，小圆点分隔）
    var items = [];
    if (data.place) items.push(data.place);
    if (data.weather) items.push(data.weather);
    if (items.length) {
      ctx.font = '500 22px ' + SANS;
      var x = M;
      var limitX = R - tagW - 36;
      for (var i = 0; i < items.length; i++) {
        var remain = limitX - x - (i > 0 ? 26 : 0);
        if (remain < 36) break;
        var label = truncateToWidth(ctx, items[i], remain);
        if (i > 0) {
          ctx.fillStyle = rgba(data.accent, 0.8);
          ctx.beginPath();
          ctx.arc(x + 11, FOOTER_TEXT_Y - 7.5, 2.6, 0, Math.PI * 2);
          ctx.fill();
          x += 26;
        }
        ctx.fillStyle = rgba(PAPER, 0.56);
        ctx.fillText(label, x, FOOTER_TEXT_Y);
        x += measure(ctx, label);
      }
    }

    // 最底部极小说明文字
    ctx.font = '500 13px ' + SANS;
    ctx.fillStyle = rgba(PAPER, 0.3);
    drawTracked(ctx, FOOTNOTE, W / 2, FOOTNOTE_Y, 4.2, 'center');
    ctx.restore();
  }

  /* ------------------------------ 整体绘制 ------------------------------ */

  function paint(ctx, data, img) {
    ctx.save();
    ctx.clearRect(0, 0, W, H);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';

    // 1. 夜色背景、光晕、内描边与颗粒
    drawBackground(ctx, data);
    drawGrain(ctx);

    // 2. 页眉：品牌 + 章节
    drawHeader(ctx, data);

    // 3. 图片区：有图则绘制；任何异常都会向上抛出，由 render 退回无图版式重绘
    var hasPhoto = !!(img && img.naturalWidth > 0 && img.naturalHeight > 0);
    if (hasPhoto) drawPhoto(ctx, data, img, PHOTO);

    // 4. 日期区
    drawDateArea(ctx, data, hasPhoto ? 306 : 322);

    // 5. 正文区
    if (hasPhoto) {
      drawTextBlock(ctx, data, {
        top: 1138,
        bottom: 1396,
        size: 64,
        titleLH: 80,
        ledeSize: 28,
        ledeLH: 42,
        gap: 18
      });
    } else {
      drawTextBlock(ctx, data, {
        top: 452,
        size: 72,
        titleLH: 92,
        ledeSize: 30,
        ledeLH: 46,
        gap: 24
      });
      drawEmblem(ctx, data, W / 2, 1076);
    }

    // 6. 页脚
    drawFooter(ctx, data);

    ctx.restore();
  }

  /* ------------------------------ 对外 API ------------------------------ */

  /* 只渲染，返回 1200×1600 的离屏 canvas（不下载、不挂载到页面） */
  function render(card) {
    var data = cleanData(card);
    var sample = [data.title, data.dateText, data.weekday, data.chapter, data.lede, data.place, data.weather]
      .filter(function (s) { return !!s; })
      .join(' ');

    // 字体预载与图片加载并行；两者均不会 reject
    return Promise.all([loadFonts(sample), loadImage(data.photoSrc)]).then(function (res) {
      var img = res[1];
      var canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      var ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('无法创建 Canvas 2D 上下文');
      try {
        paint(ctx, data, img);
      } catch (e) {
        // 图片相关的任何绘制异常：清空画布，按无图版式重绘
        try {
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.globalAlpha = 1;
          ctx.globalCompositeOperation = 'source-over';
          ctx.clearRect(0, 0, W, H);
        } catch (e2) {}
        paint(ctx, data, null);
      }
      return canvas;
    });
  }

  /* PNG Blob */
  function toBlob(card) {
    return render(card).then(function (canvas) {
      return new Promise(function (resolve, reject) {
        try {
          canvas.toBlob(function (blob) {
            if (blob) resolve(blob);
            else reject(new Error('卡片导出失败：无法生成 PNG'));
          }, 'image/png');
        } catch (e) {
          reject(e);
        }
      });
    });
  }

  /* 渲染 + 触发浏览器下载，返回 { filename, bytes } */
  function exportCard(card, options) {
    options = options || {};
    var data = cleanData(card);

    var filename = '';
    try {
      filename = str(options.filename).replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim();
    } catch (e) {}
    if (!filename) filename = defaultFilename(data);
    if (!/\.png$/i.test(filename)) filename += '.png';

    return toBlob(card).then(function (blob) {
      var wantDownload = options.download !== false;
      var canDownload = wantDownload &&
        typeof document !== 'undefined' && document.body &&
        typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function';

      if (canDownload) {
        var url = null;
        var a = null;
        try {
          url = URL.createObjectURL(blob);
          a = document.createElement('a');
          a.href = url;
          a.download = filename;
          a.rel = 'noopener';
          a.style.display = 'none';
          document.body.appendChild(a);
          a.click();
        } catch (e) {
          // 下载动作失败不影响返回结果
        } finally {
          try {
            if (a && a.parentNode) a.parentNode.removeChild(a);
          } catch (e) {}
          if (url) {
            setTimeout(function () {
              try { URL.revokeObjectURL(url); } catch (e) {}
            }, 1500);
          }
        }
      }

      return { filename: filename, bytes: blob.size };
    });
  }

  var api = {
    render: render,
    toBlob: toBlob,
    export: exportCard
  };

  window.AfterglowCard = api;
})();
