(function () {
  'use strict';

  var LAYOUTS = [
    { id: 'window', name: '窗景', en: 'WINDOW', blurb: '一张主图，几张随行' },
    { id: 'mosaic', name: '错落', en: 'MOSAIC', blurb: '两列流动，大小不一' },
    { id: 'contact', name: '印样', en: 'CONTACT', blurb: '等大网格，像胶片印样' },
    { id: 'film', name: '长卷', en: 'SCROLL', blurb: '横向缓卷，一张张看' }
  ];
  var VALID = { window: true, mosaic: true, contact: true, film: true };

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      if (ch === '&') return '&amp;';
      if (ch === '<') return '&lt;';
      if (ch === '>') return '&gt;';
      if (ch === '"') return '&quot;';
      return '&#39;';
    });
  }

  function pad2(n) { return n < 10 ? '0' + n : String(n); }

  function resolve(layout, count) {
    if (VALID[layout]) return layout;
    if (count <= 2) return 'window';
    if (count <= 6) return 'mosaic';
    return 'contact';
  }

  function layoutName(layout, count) {
    var id = resolve(layout, count);
    for (var i = 0; i < LAYOUTS.length; i++) if (LAYOUTS[i].id === id) return LAYOUTS[i];
    return LAYOUTS[0];
  }

  function tile(photo, index, count, opts, cls) {
    var preview = !!opts.preview;
    var src = preview && photo.previewSrc ? photo.previewSrc : photo.src;
    if (!src && photo.thumb) src = photo.thumb;
    var alt = photo.alt || photo.caption || ('第 ' + (index + 1) + ' 张照片');
    var fx = Number(photo.focusX), fy = Number(photo.focusY), fz = Number(photo.cropZoom);
    if (!isFinite(fx)) fx = 50; if (!isFinite(fy)) fy = 50; if (!isFinite(fz)) fz = 1;
    fx = Math.max(0, Math.min(100, fx)); fy = Math.max(0, Math.min(100, fy)); fz = Math.max(1, Math.min(3, fz));
    var focusStyle = ' style="--fx:' + fx + '%;--fy:' + fy + '%;--fz:' + fz + '"';
    var caption = photo.caption ? '<span class="photo-tile-caption">' + esc(photo.caption) + '</span>' : '';
    return '<figure class="photo-tile ' + (cls || '') + '">' +
      '<button class="photo-open" type="button" data-photo-index="' + index + '" aria-label="查看大图 ' + (index + 1) + ' / ' + count + (photo.caption ? '：' + esc(photo.caption) : '') + '">' +
        '<img src="' + esc(src) + '" alt="' + esc(alt) + '" loading="' + (index < 3 ? 'eager' : 'lazy') + '" draggable="false"' + focusStyle + '>' +
        '<span class="photo-num" aria-hidden="true">' + pad2(index + 1) + '</span>' +
        caption +
      '</button>' +
    '</figure>';
  }

  function windowHTML(photos, opts) {
    var n = photos.length;
    if (n === 1) {
      return '<div class="gw-single">' + tile(photos[0], 0, n, opts, 'gw-hero') + '</div>';
    }
    if (n === 2) {
      return '<div class="gw-pair">' + tile(photos[0], 0, n, opts, 'gw-hero') + tile(photos[1], 1, n, opts, 'gw-polaroid') + '</div>';
    }
    var side = '';
    for (var i = 1; i < Math.min(3, n); i++) side += tile(photos[i], i, n, opts, 'gw-side-tile');
    var more = '';
    if (n > 3) {
      var extras = photos.slice(3);
      var moreCls = extras.length === 1 ? ' gw-more--one' : extras.length === 2 ? ' gw-more--two' : '';
      more = '<div class="gw-more' + moreCls + '">';
      for (var j = 3; j < n; j++) more += tile(photos[j], j, n, opts, 'gw-more-tile');
      more += '</div>';
    }
    return '<div class="gw-multi"><div class="gw-lead">' +
      tile(photos[0], 0, n, opts, 'gw-hero') +
      '<div class="gw-side">' + side + '</div>' +
      '</div>' + more + '</div>';
  }

  function mosaicHTML(photos, opts) {
    var out = '<div class="gm-grid">';
    for (var i = 0; i < photos.length; i++) out += tile(photos[i], i, photos.length, opts, 'gm-item');
    out += '</div>';
    return out;
  }

  function contactHTML(photos, opts) {
    var cols = Math.min(3, photos.length);
    var out = '<div class="gc-grid" style="--cols:' + cols + '">';
    for (var i = 0; i < photos.length; i++) out += tile(photos[i], i, photos.length, opts, 'gc-item');
    out += '</div>';
    return out;
  }

  function filmHTML(photos, opts) {
    var out = '<div class="gf-wrap">';
    out += '<button class="gallery-arrow gf-prev" type="button" data-gallery-scroll="-1" aria-label="向左看前面的照片">←</button>';
    out += '<div class="gf-track" tabindex="0" aria-label="照片长卷，可横向滚动">';
    for (var i = 0; i < photos.length; i++) out += tile(photos[i], i, photos.length, opts, 'gf-item');
    out += '</div>';
    out += '<button class="gallery-arrow gf-next" type="button" data-gallery-scroll="1" aria-label="向右看后面的照片">→</button>';
    out += '</div>';
    return out;
  }

  function render(memory, opts) {
    opts = opts || {};
    var photos = (memory && memory.photos) || [];
    if (!photos.length) return '';
    var layout = resolve(memory.layout, photos.length);
    var inner = '';
    if (layout === 'window') inner = windowHTML(photos, opts);
    else if (layout === 'mosaic') inner = mosaicHTML(photos, opts);
    else if (layout === 'contact') inner = contactHTML(photos, opts);
    else if (layout === 'film') inner = filmHTML(photos, opts);
    return '<div class="photo-gallery photo-gallery--' + layout + ' photo-gallery--count-' + photos.length + '" data-layout="' + layout + '">' + inner + '</div>';
  }

  window.AfterglowGallery = {
    layouts: LAYOUTS,
    isValid: function (id) { return !!VALID[id]; },
    resolve: resolve,
    layoutName: layoutName,
    render: render
  };
})();
