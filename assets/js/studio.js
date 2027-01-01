(function () {
  'use strict';

  var MAX_PHOTOS = 24;
  var MAX_FILE_BYTES = 60 * 1024 * 1024;
  var api = null;
  var st = { active: false, editingId: null, focusUid: null, photos: [], layout: 'auto', busy: false, saving: false, dragUid: null, dragArmed: null, date: '', baselineSig: '', voice: null, weather: '', palette: null, paletteDirty: false, recorder: null, recStream: null, recChunks: [], recording: false, ignoreRecStop: false, draftTimer: 0, draftBusy: false, pendingDraft: null, dateTouched: false, autoHintTimer: 0, draftEpoch: 0, sessionSeq: 0, draftFullDone: false, draftFullSig: '' };
  var el = {};

  function $(id) { return document.getElementById(id); }
  function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }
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
  function localDay(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function uid() { return 's_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function kb(bytes) { return bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB'; }

  function cacheElements() {
    el.view = $('viewStudio');
    el.drop = $('studioDrop');
    el.file = $('studioFileInput');
    el.replaceInput = $('studioReplaceInput');
    el.addMore = $('studioAddMore');
    el.uploadHead = $('studioUploadHead');
    el.photoCount = $('studioPhotoCount');
    el.totalSize = $('studioTotalSize');
    el.photos = $('studioPhotos');
    el.photoHelp = $('studioPhotoHelp');
    el.processing = $('studioProcessing');
    el.progressText = $('studioProgressText');
    el.date = $('studioDate');
    el.chapter = $('studioChapter');
    el.title = $('studioTitle');
    el.lede = $('studioLede');
    el.body = $('studioBody');
    el.notes = $('studioNotes');
    el.quote = $('studioQuote');
    el.tags = $('studioTags');
    el.capsule = $('studioCapsule');
    el.place = $('studioPlace');
    el.weathers = $('studioWeathers');
    el.palette = $('studioPalette');
    el.paletteAuto = $('studioPaletteAuto');
    el.voiceBox = $('studioVoiceBox');
    el.voiceInput = $('studioVoiceInput');
    el.voicePick = $('studioVoicePick');
    el.voiceRecord = $('studioVoiceRecord');
    el.voiceAudio = $('studioVoiceAudio');
    el.voiceName = $('studioVoiceName');
    el.voiceRemove = $('studioVoiceRemove');
    el.focusModal = $('focusModal');
    el.focusStage = document.querySelector('#focusModal .focus-stage');
    el.focusImage = $('focusImage');
    el.focusClose = $('focusClose');
    el.focusCenter = $('focusCenter');
    el.focusDone = $('focusDone');
    el.layouts = $('studioLayouts');
    el.layoutNote = $('studioLayoutNote');
    el.previewInfo = $('studioPreviewInfo');
    el.previewDate = $('studioPreviewDate');
    el.previewChapter = $('studioPreviewChapter');
    el.previewTitle = $('studioPreviewTitle');
    el.previewLede = $('studioPreviewLede');
    el.previewGallery = $('studioPreviewGallery');
    el.previewEmpty = $('studioPreviewEmpty');
    el.error = $('studioError');
    el.save = $('studioSave');
    el.saveLabel = $('studioSaveLabel');
    el.cancel = $('studioCancel');
    el.quit = $('studioQuit');
    el.draftBar = $('studioDraftBar');
    el.draftText = $('studioDraftText');
    el.draftResume = $('studioDraftResume');
    el.draftDiscard = $('studioDraftDiscard');
    el.draftStatus = $('studioDraftStatus');
    el.mobilePreview = $('studioMobilePreview');
    el.mobileSave = $('studioMobileSave');
    el.previewClose = $('studioPreviewClose');
    el.autoHint = $('studioAutoHint');
  }

  /* ---------- 草稿：加密暂存与恢复（依赖 window.AfterglowDraft） ---------- */
  function draftKey() { return api && api.getKey ? api.getKey() : null; }
  function draftAvailable() { return !!(window.AfterglowDraft && draftKey()); }

  function snapshotMeta() {
    return {
      v: 1, savedAt: Date.now(),
      editingId: st.editingId || null,
      layout: st.layout,
      fields: {
        date: el.date.value, chapter: el.chapter.value, title: el.title.value, lede: el.lede.value,
        body: el.body.value, notes: el.notes.value, quote: el.quote.value, tags: el.tags.value,
        capsule: el.capsule.value, place: el.place.value, weather: st.weather || '',
        palette: st.palette ? st.palette.slice(0, 3) : null, paletteDirty: !!st.paletteDirty
      },
      voice: st.voice ? { name: st.voice.name || '语音小记', mime: st.voice.mime || 'audio/webm', id: st.voice.id || null } : null,
      photos: st.photos.map(function (p) {
        return {
          uid: p.uid, origId: p.origId || null, name: p.name, width: p.width, height: p.height,
          caption: p.caption || '', palette: p.palette || null,
          focusX: p.focusX == null ? 50 : p.focusX, focusY: p.focusY == null ? 50 : p.focusY, cropZoom: p.cropZoom || 1,
          displayMime: (p.displayBlob && p.displayBlob.type) || 'image/webp',
          thumbMime: (p.thumbBlob && p.thumbBlob.type) || 'image/webp'
        };
      })
    };
  }

  async function snapshotWithBytes() {
    var snap = snapshotMeta();
    for (var i = 0; i < st.photos.length; i++) {
      try {
        snap.photos[i].displayBytes = await st.photos[i].displayBlob.arrayBuffer();
        snap.photos[i].thumbBytes = await st.photos[i].thumbBlob.arrayBuffer();
      } catch (err) {
        snap.photos[i].displayBytes = null;
        snap.photos[i].thumbBytes = null;
      }
    }
    if (snap.voice && st.voice && st.voice.blob) {
      try { snap.voice.bytes = await st.voice.blob.arrayBuffer(); } catch (err) { snap.voice = null; }
    }
    return snap;
  }

  function scheduleDraftSave() {
    if (!st.active || st.saving || !draftAvailable()) return;
    window.clearTimeout(st.draftTimer);
    st.draftTimer = window.setTimeout(function () { st.draftTimer = 0; saveDraftNow(); }, 1800);
  }

  /* 这一组签名只跟“照片/语音的密文块”有关：只改文字或元数据时，草稿只重写加密头，不重加密照片。 */
  function blobSignature() {
    return JSON.stringify({
      photos: st.photos.map(function (p) { return p.uid; }),
      voice: st.voice ? [st.voice.id || '', st.voice.name || '', st.voice.mime || '', st.voice.blob ? st.voice.blob.size : 0] : null
    });
  }

  async function saveDraftNow() {
    if (!st.active || !draftAvailable() || st.saving) return false;
    if (st.busy) { scheduleDraftSave(); return false; }
    if (currentSignature() === st.baselineSig) return false;
    if (st.draftBusy) { scheduleDraftSave(); return false; }
    var epoch = st.draftEpoch;
    st.draftBusy = true;
    var ok = false;
    try {
      var sig = blobSignature();
      var saved = null;
      if (st.draftFullDone && st.draftFullSig === sig && window.AfterglowDraft.saveHeader) {
        try { saved = await AfterglowDraft.saveHeader(draftKey(), snapshotMeta()); } catch (err) { saved = null; }
      }
      if (!saved) {
        var snap = await snapshotWithBytes();
        if (!st.active || st.saving || epoch !== st.draftEpoch) return false;
        saved = await AfterglowDraft.save(draftKey(), snap);
        if (epoch === st.draftEpoch) { st.draftFullDone = true; st.draftFullSig = sig; }
      }
      if (epoch !== st.draftEpoch) {
        /* 会话已被丢弃/清空后这次写入才落地：把旧会话的草稿清掉 */
        if (!st.active) { try { var p = AfterglowDraft.clear(); if (p && p.catch) p.catch(function () {}); } catch (err) {} }
        return false;
      }
      ok = true;
      if (st.active && el.draftStatus) {
        el.draftStatus.hidden = false;
        el.draftStatus.textContent = '已加密暂存草稿 · ' + new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
      }
    } catch (err) {
      ok = false;
    } finally {
      st.draftBusy = false;
    }
    return ok;
  }

  async function preserveDraft() {
    window.clearTimeout(st.draftTimer); st.draftTimer = 0;
    if (!st.active || !draftAvailable()) return false;
    if (st.saving || currentSignature() === st.baselineSig) return false;
    var tries = 0;
    while (st.draftBusy && tries < 60) { await new Promise(function (r) { window.setTimeout(r, 60); }); tries++; }
    try { return await saveDraftNow(); } catch (err) { return false; }
  }

  function clearStoredDraft() {
    window.clearTimeout(st.draftTimer); st.draftTimer = 0;
    st.draftEpoch++;
    st.draftFullDone = false;
    st.draftFullSig = '';
    st.pendingDraft = null;
    hideDraftBar();
    if (el.draftStatus) el.draftStatus.hidden = true;
    if (window.AfterglowDraft && AfterglowDraft.clear) {
      try { var p = AfterglowDraft.clear(); if (p && p.catch) p.catch(function () {}); } catch (err) {}
    }
  }

  function hideDraftBar() { if (el.draftBar) el.draftBar.hidden = true; }
  function showDraftBar(savedAt) {
    if (!el.draftBar) return;
    var when = '';
    try { when = savedAt ? '（' + new Date(savedAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) + '）' : ''; } catch (err) {}
    el.draftText.textContent = '上次还有一份没保存的草稿' + when + '，要继续写吗？';
    el.draftBar.hidden = false;
  }

  async function offerDraft(expectedEditingId) {
    hideDraftBar();
    st.pendingDraft = null;
    if (!draftAvailable()) return;
    var seq = st.sessionSeq;
    var epoch = st.draftEpoch;
    var has = false;
    try { has = await AfterglowDraft.has(); } catch (err) { has = false; }
    if (!has) return;
    var draft = null;
    try { draft = await AfterglowDraft.load(draftKey()); } catch (err) { draft = null; }
    if (!st.active || seq !== st.sessionSeq || epoch !== st.draftEpoch) return;
    if (!draft || !draft.fields) { try { AfterglowDraft.clear(); } catch (err) {} return; }
    if ((draft.editingId || null) !== (expectedEditingId || null)) return;
    if (st.editingId !== (expectedEditingId || null)) return;
    if (currentSignature() !== st.baselineSig) return;
    st.pendingDraft = draft;
    showDraftBar(draft.savedAt);
  }

  function applyDraft(draft) {
    if (!draft || !draft.fields) return;
    var f = draft.fields;
    if (draft.editingId) st.editingId = draft.editingId;
    st.layout = window.AfterglowGallery && window.AfterglowGallery.isValid(draft.layout) ? draft.layout : 'auto';
    setLayoutButton(st.layout);
    el.date.value = f.date || api.today || localDay(new Date());
    el.chapter.value = f.chapter || '';
    el.title.value = f.title || '';
    el.lede.value = f.lede || '';
    el.body.value = f.body || '';
    el.notes.value = f.notes || '';
    el.quote.value = f.quote || '';
    el.tags.value = f.tags || '';
    el.capsule.value = f.capsule || '';
    el.place.value = f.place || '';
    st.dateTouched = true;
    st.weather = window.AfterglowMood && window.AfterglowMood.get(f.weather) ? f.weather : '';
    st.palette = Array.isArray(f.palette) && f.palette.length ? f.palette.slice(0, 3) : null;
    st.paletteDirty = !!f.paletteDirty;
    setWeatherButton();
    renderPaletteEditor();
    revokeAll();
    clearVoice();
    st.photos = (draft.photos || []).filter(function (p) { return p && p.displayBytes && p.thumbBytes; }).map(function (p) {
      var db = new Blob([p.displayBytes], { type: p.displayMime || 'image/webp' });
      var tb = new Blob([p.thumbBytes], { type: p.thumbMime || 'image/webp' });
      return {
        uid: p.uid || uid(), origId: p.origId || null, name: p.name || '草稿照片',
        width: p.width || 1, height: p.height || 1, caption: p.caption || '', palette: p.palette || null,
        focusX: p.focusX == null ? 50 : p.focusX, focusY: p.focusY == null ? 50 : p.focusY, cropZoom: p.cropZoom || 1,
        displayBlob: db, thumbBlob: tb, displayUrl: URL.createObjectURL(db), thumbUrl: URL.createObjectURL(tb)
      };
    });
    if (draft.voice && draft.voice.bytes) {
      var vb = new Blob([draft.voice.bytes], { type: draft.voice.mime || 'audio/webm' });
      setVoice(vb, draft.voice.name || '语音小记', draft.voice.id || null);
    }
    el.saveLabel.textContent = st.editingId ? '保存修改并显影' : '加密保存并显影';
    renderAll();
    updateVoiceUI();
    hideDraftBar();
    st.baselineSig = currentSignature();
    st.draftFullDone = true;
    st.draftFullSig = blobSignature();
    flashAutoHint('已恢复上次未保存的草稿，可以接着写。');
  }

  function flashAutoHint(text) {
    if (!el.autoHint) return;
    window.clearTimeout(st.autoHintTimer);
    el.autoHint.textContent = text;
    el.autoHint.hidden = false;
    st.autoHintTimer = window.setTimeout(function () { if (el.autoHint) el.autoHint.hidden = true; }, 5200);
  }

  function layoutPresets() {
    var list = [{ id: 'auto', name: '自动编排', en: 'AUTO', blurb: '按照片数量自动选择' }];
    if (window.AfterglowGallery && window.AfterglowGallery.layouts) {
      window.AfterglowGallery.layouts.forEach(function (l) { list.push(l); });
    }
    return list;
  }

  function iconHTML(id) {
    return '<span class="layout-icon layout-icon--' + id + '" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i></span>';
  }

  function buildLayouts() {
    if (!el.layouts) return;
    var html = '';
    layoutPresets().forEach(function (l) {
      html += '<button class="layout-option" type="button" data-layout="' + l.id + '" aria-pressed="false">' +
        iconHTML(l.id) +
        '<span class="layout-option-copy"><strong>' + esc(l.name) + '</strong><small>' + esc(l.en) + '</small></span>' +
        '<span class="layout-check" aria-hidden="true">✓</span>' +
      '</button>';
    });
    el.layouts.innerHTML = html;
  }

  function clearError() {
    if (el.error && el.error.textContent) el.error.textContent = '';
  }

  function setError(text) {
    if (el.error) el.error.textContent = text || '';
  }

  function revokePhoto(photo) {
    if (!photo) return;
    if (photo.displayUrl) { try { URL.revokeObjectURL(photo.displayUrl); } catch (e) {} }
    if (photo.thumbUrl) { try { URL.revokeObjectURL(photo.thumbUrl); } catch (e) {} }
  }

  function clearVoice() {
    if (st.voice && st.voice.url) { try { URL.revokeObjectURL(st.voice.url); } catch (e) {} }
    st.voice = null;
    if (el.voiceAudio) { el.voiceAudio.pause(); el.voiceAudio.removeAttribute('src'); el.voiceAudio.hidden = true; }
    if (el.voiceName) el.voiceName.textContent = '还没有语音小记';
    if (el.voiceRemove) el.voiceRemove.hidden = true;
  }

  function updateVoiceUI() {
    if (!el.voiceAudio) return;
    var v = st.voice;
    el.voiceAudio.hidden = !v;
    el.voiceRemove.hidden = !v;
    if (v) { if (el.voiceAudio.getAttribute('src') !== v.url) el.voiceAudio.src = v.url; el.voiceName.textContent = v.name || '语音小记'; }
    else { el.voiceName.textContent = '还没有语音小记'; }
    el.voiceRecord.textContent = st.recording ? '■ 停止录音' : '● 录音';
    el.voiceRecord.setAttribute('aria-pressed', st.recording ? 'true' : 'false');
    scheduleDraftSave();
  }

  function setVoice(blob, name, id) {
    if (st.voice && st.voice.url) { try { URL.revokeObjectURL(st.voice.url); } catch (e) {} }
    st.voice = { blob: blob, mime: blob.type || 'audio/webm', name: name || '语音小记', id: id || null, url: URL.createObjectURL(blob) };
    updateVoiceUI();
  }

  function addVoiceFile(file) {
    if (!file) return;
    if (file.size > 30 * 1024 * 1024) { setError('语音文件不能超过 30MB。'); el.voiceInput.value = ''; return; }
    if (file.type && file.type.indexOf('audio/') !== 0) { setError('请选择音频文件。'); el.voiceInput.value = ''; return; }
    clearError();
    setVoice(file, file.name || '语音小记', null);
    el.voiceInput.value = '';
  }

  async function toggleRecording() {
    if (st.recording) { try { st.recorder.stop(); } catch (e) {} return; }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) { setError('这个浏览器没有麦克风录音能力，可以先点“选择音频”。'); return; }
    try {
      var stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      st.recStream = stream;
      st.recChunks = [];
      st.ignoreRecStop = false;
      var rec = new MediaRecorder(stream);
      st.recorder = rec;
      rec.ondataavailable = function (ev) { if (ev.data && ev.data.size) st.recChunks.push(ev.data); };
      rec.onstop = function () {
        try { stream.getTracks().forEach(function (tr) { tr.stop(); }); } catch (e) {}
        st.recording = false; st.recStream = null;
        if (!st.ignoreRecStop && st.recChunks.length) setVoice(new Blob(st.recChunks, { type: rec.mimeType || 'audio/webm' }), '录音 ' + new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }), null);
        st.recChunks = [];
        updateVoiceUI();
      };
      rec.start();
      st.recording = true;
      clearError();
      updateVoiceUI();
    } catch (err) {
      setError('没能打开麦克风。可以改用“选择音频”。');
      st.recording = false; updateVoiceUI();
    }
  }

  function revokeAll() {
    st.photos.forEach(revokePhoto);
    st.photos = [];
  }

  function resetFields() {
    el.date.value = api.today || localDay(new Date());
    el.chapter.value = '';
    el.title.value = '';
    el.lede.value = '';
    el.body.value = '';
    el.notes.value = '';
    el.quote.value = '';
    el.tags.value = '';
    el.capsule.value = '';
    el.place.value = '';
    st.weather = ''; st.palette = null; st.paletteDirty = false;
    el.file.value = '';
    clearError();
    setWeatherButton();
    renderPaletteEditor();
  }

  function setLayout(layout) {
    st.layout = window.AfterglowGallery && window.AfterglowGallery.isValid(layout) ? layout : 'auto';
    $$('.layout-option', el.layouts).forEach(function (btn) {
      var on = btn.getAttribute('data-layout') === st.layout;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    updatePreview();
  }

  function buildWeathers() {
    if (!el.weathers || !window.AfterglowMood) return;
    el.weathers.innerHTML = window.AfterglowMood.list.map(function (w) {
      return '<button type="button" class="weather-option" data-weather="' + w.id + '" aria-pressed="false" title="' + esc(w.label) + '">' + window.AfterglowMood.svg(w.id) + '<span>' + esc(w.label) + '</span></button>';
    }).join('');
  }

  function setWeatherButton() {
    if (!el.weathers) return;
    $$('.weather-option', el.weathers).forEach(function (b) {
      var on = b.getAttribute('data-weather') === st.weather;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function hexColor(v, fallback) {
    var s = String(v || '').trim();
    if (/^#[0-9a-f]{3}$/i.test(s)) s = '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
    return /^#[0-9a-f]{6}$/i.test(s) ? s.toLowerCase() : (fallback || '#e8ae64');
  }

  function currentPalette() {
    if (st.palette && st.palette.length) return st.palette;
    if (st.photos[0] && st.photos[0].palette && st.photos[0].palette.length) return st.photos[0].palette;
    return ['#e8ae64', '#7fa093', '#243a34'];
  }

  function renderPaletteEditor() {
    if (!el.palette) return;
    var p = currentPalette();
    el.palette.innerHTML = [0, 1, 2].map(function (i) {
      var c = hexColor(p[i], i === 0 ? '#e8ae64' : i === 1 ? '#7fa093' : '#243a34');
      return '<label class="palette-chip" title="选择第 ' + (i + 1) + ' 个颜色"><input type="color" data-palette-index="' + i + '" value="' + c + '" aria-label="第 ' + (i + 1) + ' 个颜色"><span style="background:' + c + '"></span></label>';
    }).join('');
  }

  function syncPaletteAfterPhotos() {
    if (st.paletteDirty) return;
    st.palette = st.photos[0] && st.photos[0].palette ? st.photos[0].palette.slice(0, 3) : null;
    renderPaletteEditor();
  }

  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function currentSignature() {
    return JSON.stringify({
      id: st.editingId, date: el.date.value, chapter: el.chapter.value, title: el.title.value,
      lede: el.lede.value, body: el.body.value, notes: el.notes.value, quote: el.quote.value,
      tags: el.tags.value, layout: st.layout, place: el.place.value, weather: st.weather,
      capsule: el.capsule.value,
      palette: st.palette ? st.palette.join(',') : '', paletteDirty: !!st.paletteDirty,
      voice: st.voice ? [st.voice.id || '', st.voice.name || '', st.voice.mime || '', st.voice.blob ? st.voice.blob.size : 0] : null,
      photos: st.photos.map(function (p) {
        return [p.uid, p.origId || '', p.caption || '', p.focusX == null ? 50 : p.focusX, p.focusY == null ? 50 : p.focusY, p.cropZoom || 1];
      })
    });
  }

  function layoutInfo() {
    var photos = st.photos;
    var resolved = window.AfterglowGallery.resolve(st.layout, photos.length || 1);
    var info = window.AfterglowGallery.layoutName(st.layout, photos.length || 1);
    return { resolved: resolved, info: info };
  }

  function photoView(p) {
    return {
      src: p.displayUrl, previewSrc: p.thumbUrl, thumb: p.thumbUrl,
      width: p.width, height: p.height, caption: p.caption || '',
      focusX: p.focusX == null ? 50 : p.focusX, focusY: p.focusY == null ? 50 : p.focusY, cropZoom: p.cropZoom || 1,
      alt: p.caption || p.name || '新上传的照片'
    };
  }

  function updatePreview() {
    var title = el.title.value.trim() || '未命名的一天';
    var lede = el.lede.value.trim() || '一句话会出现在这里。';
    var date = el.date.value ? el.date.value.replace(/-/g, '.') : '某一天';
    var chapter = el.chapter.value.trim() || '日常 · 某一页';
    el.previewTitle.textContent = title;
    el.previewLede.textContent = lede;
    var moodBits = '';
    if (st.weather && window.AfterglowMood) moodBits += ' · ' + window.AfterglowMood.label(st.weather);
    if (el.place.value.trim()) moodBits += ' · ' + el.place.value.trim();
    el.previewDate.textContent = date + moodBits;
    el.previewChapter.textContent = chapter;
    el.previewEmpty.hidden = st.photos.length > 0;
    el.previewGallery.hidden = st.photos.length === 0;
    el.previewGallery.innerHTML = '';
    var info = layoutInfo();
    if (st.photos.length) {
      el.previewGallery.innerHTML = window.AfterglowGallery.render({ photos: st.photos.map(photoView), layout: st.layout }, { preview: true });
      $$('button', el.previewGallery).forEach(function (b) { b.tabIndex = -1; b.setAttribute('aria-hidden', 'true'); });
    }
    el.previewInfo.textContent = st.layout === 'auto'
      ? '自动编排 → ' + info.info.name + ' · ' + st.photos.length + ' 张'
      : info.info.name + ' · ' + info.info.en + ' · ' + st.photos.length + ' 张';
    var presets = layoutPresets();
    var selected = presets.filter(function (x) { return x.id === st.layout; })[0] || presets[0];
    el.layoutNote.textContent = st.layout === 'auto'
      ? '自动会选择「' + info.info.name + '」：' + info.info.blurb + '。'
      : selected.blurb + '。' + (st.photos.length < 2 ? ' 只选一张照片时，所有排法都会变成单张。' : '');
    el.save.disabled = st.busy || st.saving || st.photos.length === 0;
    if (el.mobileSave) {
      el.mobileSave.disabled = el.save.disabled;
      if (!st.saving) el.mobileSave.innerHTML = (st.editingId ? '保存修改并显影' : '加密保存并显影') + ' <span aria-hidden="true">→</span>';
    }
    scheduleDraftSave();
  }

  function photoCardHTML(p, index) {
    var cover = index === 0;
    var fx = Number(p.focusX == null ? 50 : p.focusX), fy = Number(p.focusY == null ? 50 : p.focusY), fz = Number(p.cropZoom == null ? 1 : p.cropZoom);
    if (!isFinite(fx)) fx = 50; if (!isFinite(fy)) fy = 50; if (!isFinite(fz)) fz = 1;
    return '<article class="upload-item' + (cover ? ' is-cover' : '') + '" data-uid="' + esc(p.uid) + '" draggable="true">' +
      '<div class="upload-image-wrap">' +
        '<img src="' + esc(p.thumbUrl) + '" alt="" draggable="false" style="object-position:' + fx + '% ' + fy + '%;transform:scale(' + fz + ');transform-origin:' + fx + '% ' + fy + '%">' +
        '<span class="upload-index" aria-hidden="true">' + pad2(index + 1) + '</span>' +
        '<span class="upload-grip" title="拖动排序" aria-hidden="true">⋮⋮</span>' +
        '<button class="upload-cover' + (cover ? ' is-cover' : '') + '" type="button" data-upload-action="cover" aria-label="' + (cover ? '封面照片' : '设为封面照片') + '" title="' + (cover ? '封面照片' : '设为封面') + '">' + (cover ? '★' : '☆') + '</button>' +
        '<button class="upload-remove" type="button" data-upload-action="remove" aria-label="移除这张照片" title="移除">×</button>' +
      '</div>' +
      '<div class="upload-item-body">' +
        '<div class="upload-fileline"><span class="upload-name" title="' + esc(p.name) + '">' + esc(p.name) + '</span><span class="upload-dims">' + esc(p.width) + ' × ' + esc(p.height) + ' · ' + kb(p.displayBlob.size) + '</span></div>' +
        '<input class="upload-caption" type="text" maxlength="60" value="' + esc(p.caption) + '" placeholder="给这张照片写一句（可不填）" aria-label="第 ' + (index + 1) + ' 张照片的说明">' +
        '<div class="upload-controls"><button type="button" data-upload-action="left"' + (index === 0 ? ' disabled' : '') + ' aria-label="向前移一张">‹</button><span>' + pad2(index + 1) + ' / ' + pad2(st.photos.length) + '</span><button type="button" data-upload-action="right"' + (index === st.photos.length - 1 ? ' disabled' : '') + ' aria-label="向后移一张">›</button><button type="button" data-upload-action="focus" title="裁切焦点" aria-label="设置裁切焦点">◎</button><button type="button" data-upload-action="replace" title="替换这张照片" aria-label="替换这张照片">↻</button></div>' +
      '</div>' +
    '</article>';
  }

  function renderManager() {
    el.photos.innerHTML = st.photos.map(photoCardHTML).join('');
    el.photoCount.textContent = String(st.photos.length);
    if (el.totalSize) { var ts = 0; st.photos.forEach(function (p) { ts += (p.displayBlob ? p.displayBlob.size : 0) + (p.thumbBlob ? p.thumbBlob.size : 0); }); el.totalSize.textContent = kb(ts); }
    syncPaletteAfterPhotos();
    el.uploadHead.hidden = st.photos.length === 0;
    el.photoHelp.hidden = st.photos.length < 2;
  }

  function renderAll() {
    renderManager();
    updatePreview();
  }

  function openFocus(uidValue) {
    var p = st.photos.filter(function (x) { return x.uid === uidValue; })[0];
    if (!p) return;
    st.focusUid = uidValue;
    el.focusImage.classList.add('crop-preview');
    el.focusImage.src = p.displayUrl || p.thumbUrl;
    var fx = p.focusX == null ? 50 : p.focusX, fy = p.focusY == null ? 50 : p.focusY;
    el.focusImage.style.setProperty('--fx', fx + '%'); el.focusImage.style.setProperty('--fy', fy + '%'); el.focusImage.style.setProperty('--fz', p.cropZoom || 1);
    el.focusStage.style.setProperty('--fx', fx + '%'); el.focusStage.style.setProperty('--fy', fy + '%');
    el.focusModal.hidden = false;
    document.body.classList.add('is-focus-open');
    if (window.AfterglowTrap) { try { AfterglowTrap.open(el.focusModal, { initialFocus: el.focusClose }); } catch (err) {} }
    window.setTimeout(function () { try { el.focusClose.focus(); } catch (err) {} }, 50);
  }

  function closeFocus() {
    st.focusUid = null;
    el.focusModal.hidden = true;
    document.body.classList.remove('is-focus-open');
    if (window.AfterglowTrap) { try { AfterglowTrap.close(el.focusModal); } catch (err) {} }
  }

  function setFocusFromPoint(clientX, clientY) {
    if (!st.focusUid) return;
    var p = st.photos.filter(function (x) { return x.uid === st.focusUid; })[0];
    if (!p) return;
    var rect = el.focusImage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    p.focusX = Math.round(clamp((clientX - rect.left) / rect.width, 0, 1) * 100);
    p.focusY = Math.round(clamp((clientY - rect.top) / rect.height, 0, 1) * 100);
    el.focusImage.style.setProperty('--fx', p.focusX + '%'); el.focusImage.style.setProperty('--fy', p.focusY + '%');
    el.focusStage.style.setProperty('--fx', p.focusX + '%'); el.focusStage.style.setProperty('--fy', p.focusY + '%');
    renderAll();
  }

  function centerFocus() {
    if (!st.focusUid) return;
    var p = st.photos.filter(function (x) { return x.uid === st.focusUid; })[0];
    if (!p) return;
    p.focusX = 50; p.focusY = 50; p.cropZoom = 1;
    el.focusImage.style.setProperty('--fx', '50%'); el.focusImage.style.setProperty('--fy', '50%'); el.focusImage.style.setProperty('--fz', 1);
    el.focusStage.style.setProperty('--fx', '50%'); el.focusStage.style.setProperty('--fy', '50%');
    renderAll();
  }

  async function replaceWithFile(file) {
    if (!file || !st.replaceUid || st.busy || st.saving) return;
    var idx = st.photos.findIndex(function (x) { return x.uid === st.replaceUid; });
    if (idx < 0) return;
    var old = st.photos[idx];
    st.busy = true; el.processing.hidden = false; el.drop.classList.add('is-busy'); el.save.disabled = true;
    try {
      var np = await processFile(file);
      np.caption = old.caption || '';
      np.focusX = old.focusX == null ? 50 : old.focusX; np.focusY = old.focusY == null ? 50 : old.focusY; np.cropZoom = old.cropZoom || 1;
      revokePhoto(old);
      st.photos[idx] = np;
      st.replaceUid = null;
      clearError();
      renderAll();
    } catch (e) { setError('没能替换这张照片：浏览器无法读取这张图片。'); }
    finally { st.busy = false; el.processing.hidden = true; el.drop.classList.remove('is-busy'); el.replaceInput.value = ''; updatePreview(); }
  }

  function clearDragMarks() {
    $$('.upload-item.is-dragging, .upload-item.is-drag-over', el.photos).forEach(function (n) {
      n.classList.remove('is-dragging'); n.classList.remove('is-drag-over');
    });
    st.dragUid = null;
  }

  function reorder(fromUid, toUid) {
    if (!fromUid || !toUid || fromUid === toUid) return;
    var from = st.photos.findIndex(function (p) { return p.uid === fromUid; });
    var to = st.photos.findIndex(function (p) { return p.uid === toUid; });
    if (from < 0 || to < 0) return;
    var moved = st.photos.splice(from, 1)[0];
    st.photos.splice(to, 0, moved);
    renderAll();
  }

  function setCover(uidValue) {
    var i = st.photos.findIndex(function (p) { return p.uid === uidValue; });
    if (i <= 0) return;
    var moved = st.photos.splice(i, 1)[0];
    st.photos.unshift(moved);
    renderAll();
    showHint('已把这张照片设为封面。');
  }

  function moveBy(uidValue, dir) {
    var i = st.photos.findIndex(function (p) { return p.uid === uidValue; });
    if (i < 0) return;
    var j = i + dir;
    if (j < 0 || j >= st.photos.length) return;
    var tmp = st.photos[i]; st.photos[i] = st.photos[j]; st.photos[j] = tmp;
    renderAll();
  }

  function removeBy(uidValue) {
    var i = st.photos.findIndex(function (p) { return p.uid === uidValue; });
    if (i < 0) return;
    revokePhoto(st.photos[i]);
    st.photos.splice(i, 1);
    renderAll();
  }

  var hintTimer = 0;
  function showHint(text) {
    window.clearTimeout(hintTimer);
    el.layoutNote.textContent = text;
    hintTimer = window.setTimeout(function () { updatePreview(); }, 1600);
  }

  function canvasBlob(canvas, quality) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (blob) { if (blob) resolve(blob); else reject(new Error('ENCODE_FAILED')); }, 'image/webp', quality);
    });
  }

  function extractPalette(canvas) {
    try {
      var ctx = canvas.getContext('2d', { willReadFrequently: true });
      var w = canvas.width, h = canvas.height;
      var data = ctx.getImageData(0, 0, w, h).data;
      var bins = {};
      var i, r, g, b, a, mx, mn, sat, key, bin;
      var step = w * h > 100000 ? 2 : 1;
      for (var y = 0; y < h; y += step) {
        for (var x = 0; x < w; x += step) {
          i = (y * w + x) * 4;
          a = data[i + 3]; if (a < 180) continue;
          r = data[i]; g = data[i + 1]; b = data[i + 2];
          mx = Math.max(r, g, b); mn = Math.min(r, g, b);
          if (mx + mn < 36 || mx + mn > 485) continue;
          sat = mx === 0 ? 0 : (mx - mn) / mx;
          key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
          bin = bins[key];
          if (!bin) { bin = bins[key] = { n: 0, r: 0, g: 0, b: 0 }; }
          bin.n++; bin.r += r; bin.g += g; bin.b += b;
        }
      }
      var list = Object.keys(bins).map(function (k) {
        var q = bins[k];
        return { n: q.n, r: q.r / q.n, g: q.g / q.n, b: q.b / q.n };
      }).filter(function (c) { return c.n > 1; }).sort(function (a, b2) {
        var sa = (Math.max(a.r, a.g, a.b) - Math.min(a.r, a.g, a.b)) / Math.max(1, Math.max(a.r, a.g, a.b));
        var sb = (Math.max(b2.r, b2.g, b2.b) - Math.min(b2.r, b2.g, b2.b)) / Math.max(1, Math.max(b2.r, b2.g, b2.b));
        return b2.n * (0.45 + sb) - a.n * (0.45 + sa);
      });
      var chosen = [];
      for (var k = 0; k < list.length && chosen.length < 3; k++) {
        var c = list[k];
        var ok = true;
        for (var j = 0; j < chosen.length; j++) {
          var o = chosen[j];
          if (Math.abs(c.r - o.r) + Math.abs(c.g - o.g) + Math.abs(c.b - o.b) < 64) { ok = false; break; }
        }
        if (ok) chosen.push(c);
      }
      var fallback = [{ r: 232, g: 174, b: 100 }, { r: 107, g: 138, b: 126 }, { r: 31, g: 54, b: 49 }];
      var f = 0;
      while (chosen.length < 3) chosen.push(fallback[f++ % fallback.length]);
      return chosen.map(function (c) { return '#' + [c.r, c.g, c.b].map(function (v) { return clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0'); }).join(''); });
    } catch (e) {
      return ['#e8ae64', '#7fa093', '#243a34'];
    }
  }

  async function decodeFile(file) {
    var bitmap = null;
    try { bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch (e) { bitmap = await createImageBitmap(file); }
    if (!bitmap || !bitmap.width || !bitmap.height) throw new Error('DECODE_FAILED');
    return bitmap;
  }

  /* ---------- EXIF 拍摄时间（只在本地读取用来建议日期，不写入任何存储） ---------- */
  function parseExifDateFromBytes(buffer) {
    try {
      var view = new DataView(buffer);
      var bytes = new Uint8Array(buffer);
      var marker = -1;
      for (var i = 0; i < bytes.length - 6; i++) {
        if (bytes[i] === 0x45 && bytes[i + 1] === 0x78 && bytes[i + 2] === 0x69 && bytes[i + 3] === 0x66 && bytes[i + 4] === 0 && bytes[i + 5] === 0) { marker = i + 6; break; }
      }
      if (marker < 0 || marker + 8 > bytes.length) return '';
      var little = bytes[marker] === 0x49 && bytes[marker + 1] === 0x49;
      var big = bytes[marker] === 0x4D && bytes[marker + 1] === 0x4D;
      if (!little && !big) return '';
      function u16(off) { return view.getUint16(off, little); }
      function u32(off) { return view.getUint32(off, little); }
      if (u16(marker + 2) !== 0x002A) return '';
      var ifd0 = marker + u32(marker + 4);
      if (ifd0 < marker || ifd0 + 2 > bytes.length) return '';
      function findTag(ifdOff, tag) {
        if (!(ifdOff >= marker) || ifdOff + 2 > bytes.length) return null;
        var n = u16(ifdOff);
        if (n > 512) return null;
        var entry = ifdOff + 2;
        for (var k = 0; k < n; k++) {
          var off = entry + k * 12;
          if (off + 12 > bytes.length) break;
          if (u16(off) === tag) return { type: u16(off + 2), count: u32(off + 4), valueOff: off + 8 };
        }
        return null;
      }
      function readAscii(entry) {
        if (!entry) return '';
        var len = entry.count;
        if (len <= 0 || len > 32) return '';
        var start = len > 4 ? marker + u32(entry.valueOff) : entry.valueOff;
        if (!(start >= marker) || start + len > bytes.length) return '';
        var s = '';
        for (var q = 0; q < len; q++) {
          var c = bytes[start + q];
          if (c === 0) break;
          s += String.fromCharCode(c);
        }
        return s;
      }
      var dto = '';
      var exifPtr = findTag(ifd0, 0x8769);
      if (exifPtr) {
        var exifIfd = marker + u32(exifPtr.valueOff);
        dto = readAscii(findTag(exifIfd, 0x9003)) || readAscii(findTag(exifIfd, 0x9004));
      }
      if (!dto) dto = readAscii(findTag(ifd0, 0x0132));
      var m = dto.match(/^(\d{4}):(\d{1,2}):(\d{1,2})[ T](\d{1,2}):(\d{2})/);
      if (!m) return '';
      var y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
      if (y < 1990 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return '';
      return y + '-' + pad2(mo) + '-' + pad2(d);
    } catch (e) { return ''; }
  }

  async function readExifDate(file) {
    try {
      if (!file) return '';
      var isJpegOrWebp = /jpe?g|webp/i.test(file.type || '') || /\.(jpe?g|jfif|webp)$/i.test(file.name || '');
      if (!isJpegOrWebp) return '';
      var head = await file.slice(0, Math.min(file.size, 131072)).arrayBuffer();
      return parseExifDateFromBytes(head);
    } catch (e) { return ''; }
  }

  function applyPhotoDateSuggestion() {
    if (st.dateTouched) return;
    var dates = [];
    st.photos.forEach(function (p) { if (p.takenAt) dates.push(p.takenAt); });
    if (!dates.length) return;
    dates.sort();
    var suggested = dates[0];
    if (!suggested || suggested === el.date.value) return;
    if (api.today && suggested > api.today) return;
    el.date.value = suggested;
    flashAutoHint('已按照片拍摄时间把日期填成 ' + suggested.replace(/-/g, '.') + '，可以随时修改。');
    updatePreview();
  }

  async function processFile(file) {
    if (!file) throw new Error('EMPTY_FILE');
    if (file.size > MAX_FILE_BYTES) throw new Error('FILE_TOO_LARGE');
    if (file.type && file.type.indexOf('image/') !== 0) throw new Error('NOT_IMAGE');
    if (/svg/i.test(file.type) || /\.svg$/i.test(file.name)) throw new Error('SVG_UNSUPPORTED');
    var takenAt = await readExifDate(file);
    var bitmap = await decodeFile(file);
    var w = bitmap.width, h = bitmap.height;
    var scale = Math.min(1, 1600 / Math.max(w, h));
    var dw = Math.max(1, Math.round(w * scale)), dh = Math.max(1, Math.round(h * scale));
    var displayCanvas = document.createElement('canvas');
    displayCanvas.width = dw; displayCanvas.height = dh;
    var dctx = displayCanvas.getContext('2d');
    dctx.imageSmoothingEnabled = true; dctx.imageSmoothingQuality = 'high';
    dctx.drawImage(bitmap, 0, 0, dw, dh);
    var displayBlob = await canvasBlob(displayCanvas, 0.80);
    var dq = 0.80;
    while (displayBlob.size > 360 * 1024 && dq > 0.50) { dq -= 0.06; displayBlob = await canvasBlob(displayCanvas, dq); }
    if (displayBlob.size > 420 * 1024) {
      var scale2 = Math.min(1, 1280 / Math.max(w, h));
      dw = Math.max(1, Math.round(w * scale2)); dh = Math.max(1, Math.round(h * scale2));
      var smallCanvas = document.createElement('canvas'); smallCanvas.width = dw; smallCanvas.height = dh;
      var sctx = smallCanvas.getContext('2d'); sctx.imageSmoothingEnabled = true; sctx.imageSmoothingQuality = 'high';
      sctx.drawImage(bitmap, 0, 0, dw, dh);
      displayCanvas = smallCanvas; displayBlob = await canvasBlob(displayCanvas, 0.72);
      var dq2 = 0.72;
      while (displayBlob.size > 300 * 1024 && dq2 > 0.50) { dq2 -= 0.06; displayBlob = await canvasBlob(displayCanvas, dq2); }
    }

    var tscale = Math.min(1, 480 / Math.max(w, h));
    var tw = Math.max(1, Math.round(w * tscale)), th = Math.max(1, Math.round(h * tscale));
    var thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = tw; thumbCanvas.height = th;
    var tctx = thumbCanvas.getContext('2d', { willReadFrequently: true });
    tctx.imageSmoothingEnabled = true; tctx.imageSmoothingQuality = 'high';
    tctx.drawImage(bitmap, 0, 0, tw, th);
    var thumbBlob = await canvasBlob(thumbCanvas, 0.70);
    var tq = 0.70;
    while (thumbBlob.size > 70 * 1024 && tq > 0.48) { tq -= 0.07; thumbBlob = await canvasBlob(thumbCanvas, tq); }
    var palette = extractPalette(thumbCanvas);
    if (bitmap.close) bitmap.close();

    return {
      uid: uid(), name: file.name || '未命名照片', originalBytes: file.size,
      width: dw, height: dh, takenAt: takenAt || '',
      displayBlob: displayBlob, thumbBlob: thumbBlob,
      displayUrl: URL.createObjectURL(displayBlob), thumbUrl: URL.createObjectURL(thumbBlob),
      caption: '', palette: palette, focusX: 50, focusY: 50, cropZoom: 1
    };
  }

  async function addFiles(fileList) {
    if (st.busy || st.saving) return;
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    clearError();
    var room = MAX_PHOTOS - st.photos.length;
    var skipped = '';
    if (files.length > room) {
      skipped = '一次最多收下 ' + MAX_PHOTOS + ' 张，多出的 ' + (files.length - room) + ' 张已略过。';
      files = files.slice(0, Math.max(0, room));
    }
    if (!files.length) return;
    st.busy = true;
    el.processing.hidden = false;
    el.drop.classList.add('is-busy');
    el.save.disabled = true;
    var failures = [];
    for (var i = 0; i < files.length; i++) {
      el.progressText.textContent = '正在收下第 ' + (i + 1) + ' / ' + files.length + ' 张…';
      try {
        var p = await processFile(files[i]);
        st.photos.push(p);
        renderManager();
      } catch (e) {
        var reason = e.message === 'FILE_TOO_LARGE' ? '文件超过 60MB' :
          e.message === 'SVG_UNSUPPORTED' ? 'SVG 暂不支持' :
          e.message === 'NOT_IMAGE' ? '不是图片文件' : '浏览器无法读取这张图片';
        failures.push(files[i].name + '（' + reason + '）');
      }
    }
    st.busy = false;
    el.processing.hidden = true;
    el.drop.classList.remove('is-busy');
    el.file.value = '';
    renderAll();
    if (failures.length) setError('有 ' + failures.length + ' 张没能收下：' + failures.join('、'));
    else if (skipped) setError(skipped);
    if (st.photos.length && !el.date.value) el.date.value = api.today || localDay(new Date());
    applyPhotoDateSuggestion();
  }

  function parseNotes(raw) {
    return String(raw || '').split(/\r?\n/).map(function (line) { return line.trim(); }).filter(Boolean).map(function (line) {
      var m = line.match(/^(\d{1,2})[:：](\d{2})\s+(.+)$/);
      if (m) return { time: pad2(Number(m[1])) + ':' + m[2], text: m[3] };
      return { time: '', text: line };
    });
  }

  function validate() {
    if (st.busy) return '照片还在处理中，稍等一下。';
    if (!st.photos.length) return '先收下至少一张照片，再保存这一天。';
    if (!el.title.value.trim()) return '给这一天起个名字吧。';
    if (!el.date.value) return '请选择这一天的日期。';
    if (api.today && el.date.value > api.today) return '日期不能晚于今天。';
    if (el.capsule.value && api.today && el.capsule.value <= api.today) return '时间胶囊要封存到未来的一天。';
    return '';
  }

  function collectDraft() {
    var body = el.body.value.split(/\r?\n\s*\r?\n/).map(function (s) { return s.replace(/\s*\r?\n\s*/g, ' ').trim(); }).filter(Boolean);
    var lede = el.lede.value.trim() || (body[0] ? body[0].slice(0, 62) : '只留下几张照片，和一个普通的日子。');
    return {
      date: el.date.value,
      title: el.title.value.trim(),
      chapter: el.chapter.value.trim() || '日常 · 某一页',
      lede: lede,
      body: body,
      notes: parseNotes(el.notes.value),
      quote: el.quote.value.trim(),
      tags: el.tags.value.split(/[,，、]/).map(function (s) { return s.trim(); }).filter(Boolean).slice(0, 10),
      layout: st.layout,
      capsuleUntil: el.capsule.value || '',
      voice: st.voice ? { id: st.voice.id || null, blob: st.voice.blob, mime: st.voice.mime, name: st.voice.name, duration: 0 } : null,
      palette: currentPalette(),
      place: el.place.value.trim(),
      weather: st.weather || '',
      id: st.editingId || null,
      photos: st.photos.map(function (p) {
        return { id: p.origId || null, uid: p.uid, name: p.name, width: p.width, height: p.height, caption: p.caption.trim(), palette: p.palette, focusX: p.focusX == null ? 50 : p.focusX, focusY: p.focusY == null ? 50 : p.focusY, cropZoom: p.cropZoom || 1, displayBlob: p.displayBlob, thumbBlob: p.thumbBlob };
      })
    };
  }

  async function handleSave() {
    if (st.saving) return;
    var problem = validate();
    if (problem) { setError(problem); if (problem.indexOf('名字') >= 0) el.title.focus(); else if (problem.indexOf('日期') >= 0) el.date.focus(); return; }
    clearError();
    st.saving = true;
    el.save.disabled = true;
    if (el.mobileSave) { el.mobileSave.disabled = true; el.mobileSave.textContent = '正在本机加密…'; }
    el.saveLabel.textContent = '正在本机加密…';
    try {
      var id = await api.onSave(collectDraft());
      if (!id) throw new Error('SAVE_FAILED');
      st.saving = false;
      closeWorkspace();
      if (api.onSaved) api.onSaved(id);
    } catch (e) {
      st.saving = false;
      el.saveLabel.textContent = st.editingId ? '保存修改并显影' : '加密保存并显影';
      updatePreview();
      setError('没能保存：' + (e && e.message ? e.message : '请再试一次'));
    }
  }

  function closeWorkspace(options) {
    options = options || {};
    window.clearTimeout(st.draftTimer); st.draftTimer = 0;
    st.sessionSeq++;
    if (el.focusModal && !el.focusModal.hidden) closeFocus();
    document.body.classList.remove('is-studio-preview');
    hideDraftBar();
    st.pendingDraft = null;
    if (el.draftStatus) el.draftStatus.hidden = true;
    if (!options.keepDraft) clearStoredDraft();
    if (st.recorder && st.recording) { st.ignoreRecStop = true; try { st.recorder.stop(); } catch (e) {} }
    st.recording = false;
    st.active = false;
    revokeAll();
    clearVoice();
    st.editingId = null;
    st.baselineSig = '';
    st.busy = false; st.saving = false; st.dragUid = null; st.dragArmed = null;
    st.active = false;
    el.processing.hidden = true;
    el.error.textContent = '';
    if (el.autoHint) el.autoHint.hidden = true;
    el.saveLabel.textContent = '加密保存并显影';
    el.save.disabled = true;
    el.photos.innerHTML = '';
    el.previewGallery.innerHTML = '';
    el.date.value = api.today || localDay(new Date());
    [el.title, el.lede, el.chapter, el.body, el.notes, el.quote, el.tags, el.capsule, el.place].forEach(function (i) { i.value = ''; });
    st.weather = ''; st.palette = null; st.paletteDirty = false;
    setWeatherButton();
    renderPaletteEditor();
    el.save.disabled = true;
    st.layout = 'auto';
    setLayoutButton('auto');
    updatePreview();
  }

  function openWorkspace() {
    closeWorkspace({ keepDraft: true });
    st.draftEpoch++;
    resetFields();
    st.active = true;
    st.dateTouched = false;
    st.layout = 'auto';
    setLayoutButton('auto');
    updatePreview();
    el.date.value = api.today || localDay(new Date());
    el.file.value = '';
    el.voiceInput.value = '';
    clearError();
    updateVoiceUI();
    st.baselineSig = currentSignature();
    offerDraft(null);
  }

  function openEdit(payload) {
    closeWorkspace({ keepDraft: true });
    st.draftEpoch++;
    resetFields();
    st.dateTouched = true;
    var f = payload.fields || {};
    st.active = true;
    st.editingId = payload.id || null;
    el.date.value = f.date || api.today || localDay(new Date());
    el.chapter.value = f.chapter || '';
    el.title.value = f.title || '';
    el.lede.value = f.lede || '';
    el.body.value = f.body || '';
    el.notes.value = f.notes || '';
    el.quote.value = f.quote || '';
    el.tags.value = f.tags || '';
    el.capsule.value = f.capsuleUntil || '';
    el.place.value = f.place || '';
    st.weather = window.AfterglowMood && window.AfterglowMood.get(f.weather) ? f.weather : '';
    st.palette = Array.isArray(f.palette) && f.palette.length ? f.palette.slice(0, 3) : null;
    st.paletteDirty = !!f.palette;
    setWeatherButton();
    renderPaletteEditor();
    st.layout = window.AfterglowGallery && window.AfterglowGallery.isValid(f.layout) ? f.layout : 'auto';
    setLayoutButton(st.layout);
    st.photos = (payload.photos || []).map(function (p) {
      return {
        uid: uid(), origId: p.id || null, name: p.name || '已收下的照片',
        width: p.width, height: p.height, caption: p.caption || '',
        focusX: p.focusX == null ? 50 : p.focusX, focusY: p.focusY == null ? 50 : p.focusY, cropZoom: p.cropZoom || 1,
        palette: p.palette || null, displayBlob: p.displayBlob, thumbBlob: p.thumbBlob,
        displayUrl: URL.createObjectURL(p.displayBlob), thumbUrl: URL.createObjectURL(p.thumbBlob)
      };
    });
    el.saveLabel.textContent = '保存修改并显影';
    el.file.value = '';
    if (payload.voice) setVoice(payload.voice.blob, payload.voice.name, payload.voice.id);
    clearError();
    renderAll();
    st.baselineSig = currentSignature();
    offerDraft(payload.id || null);
  }

  function setLayoutButton(layout) {
    $$('.layout-option', el.layouts).forEach(function (btn) {
      var on = btn.getAttribute('data-layout') === layout;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function initSteps() {
    if (!el.view) return;
    $$('.studio-step .step-head', el.view).forEach(function (head) {
      var step = head.closest ? head.closest('.studio-step') : null;
      if (!step) return;
      head.setAttribute('role', 'button');
      head.setAttribute('tabindex', '0');
      head.setAttribute('aria-expanded', 'true');
      function toggle() {
        var collapsed = step.classList.toggle('is-collapsed');
        head.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
      }
      head.addEventListener('click', toggle);
      head.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
    });
  }

  function bind() {
    el.file.addEventListener('change', function () { addFiles(el.file.files); });
    el.addMore.addEventListener('click', function () { el.file.click(); });
    el.drop.addEventListener('click', function (e) { if (e.target && e.target.closest && e.target.closest('#studioFileInput')) return; el.file.click(); });
    el.drop.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.file.click(); } });
    el.drop.addEventListener('dragover', function (e) { e.preventDefault(); el.drop.classList.add('is-over'); });
    el.drop.addEventListener('dragleave', function (e) { if (e.relatedTarget && el.drop.contains(e.relatedTarget)) return; el.drop.classList.remove('is-over'); });
    el.drop.addEventListener('drop', function (e) {
      e.preventDefault(); el.drop.classList.remove('is-over');
      if (e.dataTransfer && e.dataTransfer.files) addFiles(e.dataTransfer.files);
    });

    el.layouts.addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('.layout-option') : null;
      if (!btn) return;
      setLayout(btn.getAttribute('data-layout'));
    });

    el.photos.addEventListener('click', function (e) {
      var actionBtn = e.target.closest ? e.target.closest('[data-upload-action]') : null;
      if (!actionBtn) return;
      var item = actionBtn.closest('.upload-item');
      if (!item) return;
      var id = item.getAttribute('data-uid');
      var action = actionBtn.getAttribute('data-upload-action');
      if (action === 'cover') setCover(id);
      else if (action === 'remove') removeBy(id);
      else if (action === 'left') moveBy(id, -1);
      else if (action === 'right') moveBy(id, 1);
      else if (action === 'focus') openFocus(id);
      else if (action === 'replace') { st.replaceUid = id; el.replaceInput.value = ''; el.replaceInput.click(); }
    });

    el.photos.addEventListener('input', function (e) {
      var input = e.target.closest ? e.target.closest('.upload-caption') : null;
      if (!input) return;
      var item = input.closest('.upload-item');
      var p = st.photos.filter(function (x) { return x.uid === (item && item.getAttribute('data-uid')); })[0];
      if (p) { p.caption = input.value; updatePreview(); }
    });

    el.photos.addEventListener('pointerdown', function (e) {
      var grip = e.target.closest ? e.target.closest('.upload-grip') : null;
      var item = e.target.closest ? e.target.closest('.upload-item') : null;
      st.dragArmed = grip && item ? item.getAttribute('data-uid') : null;
    });

    el.photos.addEventListener('dragstart', function (e) {
      var item = e.target.closest ? e.target.closest('.upload-item') : null;
      if (!item || !st.dragArmed || item.getAttribute('data-uid') !== st.dragArmed) { e.preventDefault(); return; }
      st.dragUid = item.getAttribute('data-uid');
      try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', st.dragUid); } catch (err) {}
      item.classList.add('is-dragging');
    });
    el.photos.addEventListener('dragover', function (e) {
      if (!st.dragUid) return;
      var item = e.target.closest ? e.target.closest('.upload-item') : null;
      if (!item) return;
      e.preventDefault();
      if (item.getAttribute('data-uid') !== st.dragUid) item.classList.add('is-drag-over');
    });
    el.photos.addEventListener('dragleave', function (e) {
      var item = e.target.closest ? e.target.closest('.upload-item') : null;
      if (item) item.classList.remove('is-drag-over');
    });
    el.photos.addEventListener('drop', function (e) {
      var item = e.target.closest ? e.target.closest('.upload-item') : null;
      if (!item || !st.dragUid) return;
      e.preventDefault();
      var from = st.dragUid;
      var to = item.getAttribute('data-uid');
      st.dragUid = null; st.dragArmed = null;
      reorder(from, to);
    });
    el.photos.addEventListener('dragend', function () { clearDragMarks(); st.dragArmed = null; });

    [el.title, el.lede, el.chapter, el.date].forEach(function (i) { i.addEventListener('input', updatePreview); });
    el.date.addEventListener('change', function () { st.dateTouched = true; updatePreview(); });
    el.view.addEventListener('input', function (e) {
      var t = e.target;
      if (!t || t === el.file || t === el.replaceInput || t === el.voiceInput) return;
      if (t === el.date) st.dateTouched = true;
      scheduleDraftSave();
    });
    if (el.draftResume) el.draftResume.addEventListener('click', function () {
      if (st.pendingDraft) { var d = st.pendingDraft; st.pendingDraft = null; applyDraft(d); }
    });
    if (el.draftDiscard) el.draftDiscard.addEventListener('click', function () {
      st.pendingDraft = null;
      clearStoredDraft();
      flashAutoHint('已丢弃上次的草稿。');
    });
    if (el.mobilePreview) el.mobilePreview.addEventListener('click', function () { document.body.classList.toggle('is-studio-preview'); });
    if (el.previewClose) el.previewClose.addEventListener('click', function () { document.body.classList.remove('is-studio-preview'); });
    if (el.mobileSave) el.mobileSave.addEventListener('click', handleSave);
    initSteps();
    document.addEventListener('keydown', function (e) {
      if (el.focusModal && !el.focusModal.hidden && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFocus(); }
    }, true);

    el.replaceInput.addEventListener('change', function () { replaceWithFile(el.replaceInput.files[0]); });
    el.focusStage.addEventListener('click', function (e) { setFocusFromPoint(e.clientX, e.clientY); });
    el.focusClose.addEventListener('click', closeFocus);
    el.focusDone.addEventListener('click', closeFocus);
    el.focusCenter.addEventListener('click', centerFocus);
    el.focusModal.addEventListener('click', function (e) { if (e.target.closest && e.target.closest('[data-action="focus-close"]')) closeFocus(); });
    el.save.addEventListener('click', handleSave);
    el.voiceInput.addEventListener('change', function () { addVoiceFile(el.voiceInput.files[0]); });
    el.place.addEventListener('input', updatePreview);
    el.weathers.addEventListener('click', function (e) { var wb = e.target.closest ? e.target.closest('[data-weather]') : null; if (!wb) return; var wid = wb.getAttribute('data-weather'); st.weather = st.weather === wid ? '' : wid; setWeatherButton(); updatePreview(); });
    el.palette.addEventListener('input', function (e) { var pc = e.target.closest ? e.target.closest('[data-palette-index]') : null; if (!pc) return; var arr = $$('input[type=color]', el.palette).map(function (i) { return hexColor(i.value); }); st.palette = arr; st.paletteDirty = true; $$('span', el.palette).forEach(function (s, i) { s.style.background = arr[i]; }); });
    el.paletteAuto.addEventListener('click', function () { st.paletteDirty = false; st.palette = null; renderPaletteEditor(); });
    el.voicePick.addEventListener('click', function () { el.voiceInput.click(); });
    el.voiceRecord.addEventListener('click', toggleRecording);
    el.voiceRemove.addEventListener('click', function () { clearVoice(); updateVoiceUI(); });
  }

  function init(opts) {
    api = opts || {};
    cacheElements();
    buildLayouts();
    buildWeathers();
    bind();
    resetFields();
    setLayout('auto');
    updateVoiceUI();
  }

  window.AfterglowStudio = {
    init: init,
    open: openWorkspace,
    openEdit: openEdit,
    addFiles: addFiles,
    close: closeWorkspace,
    hasUnsaved: function () { return !!(st.active && currentSignature() !== st.baselineSig); },
    isActive: function () { return st.active; },
    processFile: processFile,
    preserveDraft: preserveDraft,
    clearDraft: clearStoredDraft,
    closeFocus: closeFocus,
    isBusy: function () { return !!(st.busy || st.saving); },
    parseExifDate: parseExifDateFromBytes
  };
})();
