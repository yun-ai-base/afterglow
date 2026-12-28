(function () {
  'use strict';

  /* ========================================================================
     余温 Afterglow · 场景音乐
     浏览器实时合成的氛围配乐，不下载任何音频文件：
     - 暖色合成器铺底（缓慢换和弦）+ FM 电钢 / 八音盒式单音 + 一点空气声
     - 跟随视图（门厅 / 时间镜头 / 年表 / 单日显影 / 工作台）与主题（夜航 / 晨雾）
     - 首次开启必须来自用户手势；之后记住偏好，并在下一次手势时自动恢复
     ======================================================================== */

  var STORE_KEY = 'afterglow-music-v1';
  var AudioCtor = window.AudioContext || window.webkitAudioContext;
  var SUPPORTED = !!AudioCtor;

  var SCENE_LABEL = { gate: '门厅', lens: '时间镜头', index: '年表', detail: '单日显影', studio: '工作台' };
  var THEME_LABEL = { night: '夜航', dawn: '晨雾' };

  /* 每个主题一套调式与和弦循环；单音只用调内音 / 和弦音，避免不协和。 */
  var THEMES = {
    night: {
      /* A 小调五声：A C D E G */
      tempo: 1.14, padCutoff: 560, padLfo: 80, bellCutoff: 3000,
      padGain: 0.3, bellGain: 0.32, lowGain: 0.24, airFreq: 230, airGain: 0.12,
      wet: 0.6, delay: 0.24,
      progressions: [
        { pad: [45, 52, 60, 64, 71], notes: [57, 60, 62, 64, 67, 69, 72, 74, 76, 79, 81, 84] }, /* Am9 */
        { pad: [41, 48, 57, 60, 64], notes: [65, 69, 72, 74, 76, 77, 81, 84, 86] },             /* Fmaj7 */
        { pad: [36, 43, 52, 55, 59, 64], notes: [60, 62, 64, 67, 69, 72, 74, 76, 79, 81, 84] }, /* Cmaj7 */
        { pad: [43, 50, 55, 59, 64], notes: [55, 59, 62, 64, 67, 69, 71, 74, 76, 79, 81] }      /* G6 */
      ]
    },
    dawn: {
      /* D 大调五声：D E F# A B */
      tempo: 0.92, padCutoff: 1080, padLfo: 150, bellCutoff: 3800,
      padGain: 0.27, bellGain: 0.28, lowGain: 0.2, airFreq: 340, airGain: 0.1,
      wet: 0.52, delay: 0.19,
      progressions: [
        { pad: [38, 45, 57, 61, 64, 66], notes: [62, 66, 69, 71, 74, 76, 78, 81, 83, 86] },     /* Dmaj9 */
        { pad: [47, 54, 59, 62, 66], notes: [59, 62, 66, 69, 71, 74, 76, 78, 81, 83] },         /* Bm7 */
        { pad: [43, 50, 55, 59, 62, 66], notes: [62, 67, 69, 71, 74, 76, 79, 81, 83, 86] },     /* Gmaj7 */
        { pad: [45, 52, 57, 61, 66], notes: [59, 61, 64, 66, 69, 71, 73, 76, 78, 81, 83] }      /* A6/9 */
      ]
    }
  };

  /* 每个视图一种语气：门厅空、年表静、显影近、工作台轻快。 */
  var SCENES = {
    gate:   { gain: 0.84, bellMin: 4.2, bellMax: 7.8, chordMin: 19, chordMax: 28, rest: 0.2, lowEvery: 5, pad: 1.0,  wetMul: 1.18, delayMul: 1.5,  airMul: 1.15, high: false },
    lens:   { gain: 1.0,  bellMin: 1.6, bellMax: 3.6, chordMin: 12, chordMax: 18, rest: 0.08, lowEvery: 6, pad: 1.0,  wetMul: 1.0,  delayMul: 1.0,  airMul: 1.0,  high: false },
    index:  { gain: 0.9,  bellMin: 2.1, bellMax: 4.4, chordMin: 14, chordMax: 21, rest: 0.13, lowEvery: 6, pad: 0.94, wetMul: 0.95, delayMul: 1.05, airMul: 1.0,  high: false },
    detail: { gain: 0.86, bellMin: 2.8, bellMax: 5.6, chordMin: 16, chordMax: 24, rest: 0.18, lowEvery: 7, pad: 0.9,  wetMul: 1.15, delayMul: 1.3,  airMul: 0.9,  high: true },
    studio: { gain: 0.88, bellMin: 1.2, bellMax: 2.7, chordMin: 11, chordMax: 16, rest: 0.05, lowEvery: 8, pad: 0.95, wetMul: 0.82, delayMul: 0.7,  airMul: 0.9,  high: false }
  };

  var settings = { on: false, volume: 0.6, follow: true };
  var currentScene = 'gate';   /* 当前视图场景 */
  var currentTheme = 'night';

  var ctx = null, master = null, comp = null, analyser = null, dry = null;
  var padBus = null, bellBus = null, lowBus = null, airBus = null;
  var convolver = null, wetGain = null, delay = null, delaySend = null, delayFb = null, delayWet = null;
  var air = null;              /* { src, filter, gain } */
  var chords = [];             /* 活跃的铺底和弦 */
  var currentProg = null;
  var progIndex = 0;
  var lastMidi = null;
  var bellCount = 0;

  var running = false;
  var armed = false;
  var timer = 0, nextBellAt = 0, nextChordAt = 0;
  var lastRms = 0;
  var rafId = 0;
  var fadeToken = 0;
  var timeBytes = null;
  var hudTimer = 0;

  var prefersReduced = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

  function byId(id) { return document.getElementById(id); }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function rand(a, b) { return a + Math.random() * (b - a); }
  function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
  function midiToFreq(m) { return 440 * Math.pow(2, (m - 69) / 12); }

  /* ---------- 偏好 ---------- */

  function loadSettings() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (!raw) return;
      var obj = JSON.parse(raw);
      if (!obj || typeof obj !== 'object') return;
      if (typeof obj.on === 'boolean') settings.on = obj.on;
      if (typeof obj.volume === 'number' && isFinite(obj.volume)) settings.volume = clamp(obj.volume, 0, 1);
      if (typeof obj.follow === 'boolean') settings.follow = obj.follow;
    } catch (err) {}
  }

  function saveSettings() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({
        on: settings.on,
        volume: Math.round(settings.volume * 100) / 100,
        follow: settings.follow
      }));
    } catch (err) {}
  }

  /* ---------- 场景与增益 ---------- */

  function playScene() { return settings.follow ? currentScene : 'lens'; }
  function sceneConf() { return SCENES[playScene()] || SCENES.lens; }
  function themeConf() { return THEMES[currentTheme] || THEMES.night; }

  function targetMaster() {
    var sc = sceneConf();
    return Math.max(0.0001, Math.pow(clamp(settings.volume, 0, 1), 1.35) * 1.45 * sc.gain);
  }

  function rampMaster(ramp) {
    if (!master || !ctx) return;
    var now = ctx.currentTime;
    var p = master.gain;
    try { p.cancelScheduledValues(now); } catch (err) {}
    try { p.setValueAtTime(Math.max(0.0001, p.value), now); } catch (err) {}
    try { p.linearRampToValueAtTime(targetMaster(), now + Math.max(0.05, ramp || 0.4)); } catch (err) {}
  }

  /* ---------- 音色 ---------- */

  function makeImpulse(seconds, decay) {
    var rate = ctx.sampleRate;
    var len = Math.max(1, Math.floor(rate * seconds));
    var buf = ctx.createBuffer(2, len, rate);
    for (var ch = 0; ch < 2; ch++) {
      var d = buf.getChannelData(ch), lp = 0;
      for (var i = 0; i < len; i++) {
        var t = i / len;
        var n = Math.random() * 2 - 1;
        lp += 0.42 * (n - lp);                     /* 温和低通，让尾音更暖 */
        var onset = Math.min(1, i / (rate * 0.02));
        d[i] = lp * Math.pow(1 - t, decay) * onset;
      }
    }
    return buf;
  }

  function makeNoiseBuffer(seconds) {
    var rate = ctx.sampleRate;
    var len = Math.max(1, Math.floor(rate * seconds));
    var buf = ctx.createBuffer(2, len, rate);
    var fade = Math.floor(rate * 0.7);
    for (var ch = 0; ch < 2; ch++) {
      var d = buf.getChannelData(ch), last = 0;
      for (var i = 0; i < len; i++) {
        var white = Math.random() * 2 - 1;
        last = (last + 0.02 * white) / 1.02;       /* 棕噪：低沉的空气感 */
        d[i] = last * 3.2;
      }
      /* 首尾交叉混合，循环点不出现接缝 */
      for (var j = 0; j < fade && j < len; j++) {
        var k = j / fade;
        d[j] = d[j] * k + d[len - fade + j] * (1 - k);
      }
    }
    return buf;
  }

  function buildGraph() {
    ctx = new AudioCtor();
    master = ctx.createGain(); master.gain.value = 0.0001;
    comp = ctx.createDynamicsCompressor();
    if (comp.threshold) {
      comp.threshold.value = -18; comp.knee.value = 20; comp.ratio.value = 3;
      comp.attack.value = 0.02; comp.release.value = 0.4;
    }
    analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.78;
    timeBytes = new Uint8Array(analyser.fftSize);

    dry = ctx.createGain(); dry.gain.value = 1;
    padBus = ctx.createGain(); bellBus = ctx.createGain(); lowBus = ctx.createGain(); airBus = ctx.createGain();

    convolver = ctx.createConvolver();
    convolver.buffer = makeImpulse(3.2, 2.7);
    wetGain = ctx.createGain(); wetGain.gain.value = 0.0001;

    delay = ctx.createDelay(1);
    delay.delayTime.value = 0.36;
    delaySend = ctx.createGain(); delaySend.gain.value = 1;
    delayFb = ctx.createGain(); delayFb.gain.value = 0.32;
    delayWet = ctx.createGain(); delayWet.gain.value = 0.0001;

    /* 干声 */
    padBus.connect(dry); bellBus.connect(dry); lowBus.connect(dry); airBus.connect(dry);
    /* 混响 */
    padBus.connect(convolver); bellBus.connect(convolver); lowBus.connect(convolver); airBus.connect(convolver);
    convolver.connect(wetGain); wetGain.connect(master);
    /* 远山回声：只给单音一点延迟 */
    bellBus.connect(delaySend); delaySend.connect(delay);
    delay.connect(delayWet); delayWet.connect(master);
    delay.connect(delayFb); delayFb.connect(delay);
    /* 总输出 */
    dry.connect(master);
    master.connect(comp); comp.connect(analyser); analyser.connect(ctx.destination);
  }

  function ensureAir(now) {
    if (air || !ctx) return;
    var th = themeConf(), sc = sceneConf();
    var src = ctx.createBufferSource();
    src.buffer = makeNoiseBuffer(4.2);
    src.loop = true;
    var bp = ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = th.airFreq; bp.Q.value = 0.45;
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(Math.max(0.0001, th.airGain * sc.airMul), now + 2.4);
    src.connect(bp); bp.connect(g); g.connect(airBus);
    src.start(now);
    air = { src: src, filter: bp, gain: g };
  }

  function dropAir() {
    if (!air) return;
    try { air.src.stop(); } catch (err) {}
    try { air.src.disconnect(); air.filter.disconnect(); air.gain.disconnect(); } catch (err) {}
    air = null;
  }

  /* 铺底和弦：两路微失谐的锯齿波 + 一路三角波，经过低通，非常轻的呼吸感 */
  function spawnChord(prog, now, fadeIn) {
    var th = themeConf(), sc = sceneConf();
    var gain = ctx.createGain();
    var peak = Math.max(0.0001, th.padGain * sc.pad);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + fadeIn);

    var filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.4;
    filter.frequency.setValueAtTime(Math.max(120, th.padCutoff), now);

    var lfo = ctx.createOscillator(); lfo.frequency.value = rand(0.03, 0.06);
    var lfoDepth = ctx.createGain(); lfoDepth.gain.value = th.padLfo;
    lfo.connect(lfoDepth); lfoDepth.connect(filter.frequency);
    lfo.start(now);

    var sources = [lfo];
    var n = prog.pad.length || 1;
    prog.pad.forEach(function (midi, idx) {
      var f = midiToFreq(midi);
      var vg = ctx.createGain();
      vg.gain.value = 1 / (n * 2.5);
      [-1, 1].forEach(function (side) {
        var o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = f;
        o.detune.value = side * 6 + rand(-1.2, 1.2);
        if (ctx.createStereoPanner) {
          var p = ctx.createStereoPanner();
          p.pan.value = side * 0.34;
          o.connect(p); p.connect(vg);
        } else {
          o.connect(vg);
        }
        o.start(now + idx * 0.07 + (side < 0 ? 0 : 0.04));
        sources.push(o);
      });
      var body = ctx.createOscillator();
      body.type = 'triangle';
      body.frequency.value = f;
      var bodyG = ctx.createGain(); bodyG.gain.value = 0.5;
      body.connect(bodyG); bodyG.connect(vg);
      body.start(now);
      sources.push(body);
    });

    filter.connect(gain); gain.connect(padBus);
    var chord = { gain: gain, filter: filter, sources: sources, dead: false };
    chords.push(chord);
    return chord;
  }

  function disposeChord(c) {
    if (!c) return;
    c.sources.forEach(function (s) { try { s.stop(); } catch (err) {} try { s.disconnect(); } catch (err) {} });
    try { c.filter.disconnect(); } catch (err) {}
    try { c.gain.disconnect(); } catch (err) {}
    var idx = chords.indexOf(c);
    if (idx >= 0) chords.splice(idx, 1);
  }

  function releaseChord(c, now, fade) {
    if (!c || c.dead) return;
    c.dead = true;
    var p = c.gain.gain;
    try {
      if (p.cancelAndHoldAtTime) p.cancelAndHoldAtTime(now);
      else { p.cancelScheduledValues(now); p.setValueAtTime(p.value, now); }
    } catch (err) {}
    try { p.linearRampToValueAtTime(0.0001, now + fade); } catch (err) {}
    window.setTimeout(function () { disposeChord(c); }, (fade + 0.25) * 1000);
  }

  /* 单音：FM 电钢 + 一点八音盒的"叮"，越低的音尾音越长 */
  function voiceBell(freq, t, vel) {
    var th = themeConf();
    var peak = th.bellGain * clamp(vel, 0.2, 1);
    var dur = clamp(3.3 + 54 / freq, 2.2, 6.6);

    var amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, t);
    amp.gain.linearRampToValueAtTime(peak, t + 0.014);
    amp.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak * 0.32), t + 0.5);
    amp.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    var lp = ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = th.bellCutoff; lp.Q.value = 0.25;

    var mix = ctx.createGain(); mix.gain.value = 1;

    /* 基音：正弦为主，三角波给一点木质感 */
    var car = ctx.createOscillator(); car.type = 'sine'; car.frequency.value = freq;
    var body = ctx.createOscillator(); body.type = 'triangle'; body.frequency.value = freq;
    var bodyG = ctx.createGain(); bodyG.gain.value = 0.22;
    car.connect(mix); body.connect(bodyG); bodyG.connect(mix);

    /* 整数倍泛音：越高越轻、消失越快，像被敲响之后的"叮" */
    var oscs = [car, body];
    var nodes = [amp, lp, mix, bodyG];
    [[2, 0.34, 0.55, 0.05], [3, 0.16, 0.32, 0.03], [4.02, 0.08, 0.16, 0.012]].forEach(function (p) {
      var o = ctx.createOscillator(); o.type = 'sine';
      o.frequency.value = freq * p[0] + 0.3;
      var g = ctx.createGain();
      g.gain.setValueAtTime(p[1], t);
      g.gain.exponentialRampToValueAtTime(p[3], t + p[2]);
      o.connect(g); g.connect(mix);
      oscs.push(o); nodes.push(g);
    });

    /* 一点 FM：高八度调制波快速衰减，留下击弦的"木"感 */
    var mod = ctx.createOscillator(); mod.type = 'sine'; mod.frequency.value = freq * 2 + 0.4;
    var modG = ctx.createGain();
    modG.gain.setValueAtTime(freq * 0.38, t);
    modG.gain.exponentialRampToValueAtTime(Math.max(1, freq * 0.01), t + 0.14);
    mod.connect(modG); modG.connect(car.frequency);
    oscs.push(mod); nodes.push(modG);

    mix.connect(lp); lp.connect(amp); amp.connect(bellBus);

    oscs.forEach(function (o) { o.start(t); o.stop(t + dur + 0.05); });

    window.setTimeout(function () {
      oscs.concat(nodes).forEach(function (n) {
        try { n.disconnect(); } catch (err) {}
      });
    }, (dur + 0.35) * 1000);
  }

  /* 铺底的低音根音，每几拍轻轻托一下 */
  function playLow(midi, t) {
    var th = themeConf(), sc = sceneConf();
    var f = midiToFreq(midi);
    var dur = 4.6;
    var peak = Math.max(0.0001, th.lowGain * sc.pad);

    var o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f;
    var o2 = ctx.createOscillator(); o2.type = 'triangle'; o2.frequency.value = f * 2;
    var g2 = ctx.createGain(); g2.gain.value = 0.12;
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.09);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak * 0.3), t + 1.2);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    o.connect(g); o2.connect(g2); g2.connect(g); g.connect(lowBus);
    o.start(t); o2.start(t); o.stop(t + dur + 0.1); o2.stop(t + dur + 0.1);
    window.setTimeout(function () {
      [o, o2, g, g2].forEach(function (n) { try { n.disconnect(); } catch (err) {} });
    }, (dur + 0.4) * 1000);
  }

  /* ---------- 音序 ---------- */

  function chooseNote(prog, sc) {
    var pool = sc.high ? prog.notes.filter(function (m) { return m >= 67; }) : prog.notes.slice();
    if (!pool.length) pool = prog.notes.slice();
    if (lastMidi != null) {
      var noRepeat = pool.filter(function (m) { return m !== lastMidi; });
      if (noRepeat.length) pool = noRepeat;
    }
    var midi;
    if (lastMidi != null && Math.random() < 0.68) {
      var near = pool.filter(function (m) { var d = Math.abs(m - lastMidi); return d >= 2 && d <= 7; });
      midi = near.length ? pick(near) : pick(pool);
    } else {
      midi = pick(pool);
    }
    lastMidi = midi;
    return midi;
  }

  function nextGap() {
    var sc = sceneConf();
    return rand(sc.bellMin, sc.bellMax) * themeConf().tempo;
  }

  function advanceChord(now, fadeIn) {
    var progs = themeConf().progressions;
    progIndex = (progIndex + 1) % progs.length;
    var prog = progs[progIndex];
    currentProg = prog;
    chords.slice().forEach(function (c) { releaseChord(c, now, Math.max(1.6, (fadeIn || 3.2) - 0.4)); });
    spawnChord(prog, now, fadeIn || 3.2);
  }

  function fireBell(t) {
    if (!currentProg) return;
    var sc = sceneConf();
    bellCount++;
    if (bellCount % sc.lowEvery === 0) playLow(currentProg.pad[0], t + 0.04);
    if (bellCount > 1 && Math.random() < sc.rest) return;
    var midi = chooseNote(currentProg, sc);
    var vel = rand(0.55, 1);
    voiceBell(midiToFreq(midi), t, vel);
    if (Math.random() < 0.12) {
      var second = currentProg.notes.filter(function (m) { var d = Math.abs(m - midi); return d >= 3 && d <= 9; });
      if (second.length) voiceBell(midiToFreq(pick(second)), t + 0.07, vel * 0.55);
    }
  }

  function tick() {
    timer = 0;
    if (!running || !ctx) return;
    var now = ctx.currentTime;
    if (now >= nextChordAt) {
      advanceChord(now, 3.2);
      var sc = sceneConf();
      nextChordAt = now + rand(sc.chordMin, sc.chordMax) * (currentTheme === 'night' ? 1.08 : 0.95);
    }
    if (now >= nextBellAt) {
      fireBell(now + 0.02);
      nextBellAt = now + nextGap();
    }
    timer = window.setTimeout(tick, 120);
  }

  /* ---------- 参数随场景 / 主题变化 ---------- */

  function applyParams(now, ramp) {
    var th = themeConf(), sc = sceneConf();
    var tau = Math.max(0.1, (ramp || 1) / 3);
    if (wetGain) wetGain.gain.setTargetAtTime(clamp(th.wet * sc.wetMul, 0, 1), now, tau);
    if (delayWet) delayWet.gain.setTargetAtTime(clamp(th.delay * sc.delayMul, 0, 0.8), now, tau);
    if (delay) delay.delayTime.setTargetAtTime(currentTheme === 'dawn' ? 0.3 : 0.38, now, tau);
    if (air) {
      air.filter.frequency.setTargetAtTime(th.airFreq, now, tau);
      air.gain.gain.setTargetAtTime(Math.max(0.0001, th.airGain * sc.airMul), now, tau);
    }
    rampMaster(ramp || 0.6);
  }

  function switchSceneAudio(ramp) {
    if (!ctx || !running) return;
    var now = ctx.currentTime;
    applyParams(now, ramp);
    if (currentProg) {
      chords.slice().forEach(function (c) { releaseChord(c, now, ramp + 0.6); });
      spawnChord(currentProg, now, ramp + 0.8);
    }
    nextBellAt = Math.min(nextBellAt, now + 0.55);
    nextChordAt = now + rand(5.5, 8.5);
  }

  /* ---------- 启动 / 停止 ---------- */

  function startEngine() {
    if (!ctx || running) return;
    var now = ctx.currentTime;
    running = true;
    fadeToken++;
    lastRms = 0;
    lastMidi = null;
    bellCount = 0;
    chords.slice().forEach(function (c) { disposeChord(c); });
    ensureAir(now);
    progIndex = Math.floor(Math.random() * themeConf().progressions.length) - 1;
    advanceChord(now, 3.0);
    var sc = sceneConf();
    nextChordAt = now + rand(sc.chordMin * 0.7, sc.chordMax * 0.8);
    nextBellAt = now + rand(0.35, 1.0);

    var p = master.gain;
    try { p.cancelScheduledValues(now); } catch (err) {}
    try { p.setValueAtTime(0.0001, now); } catch (err) {}
    try { p.linearRampToValueAtTime(targetMaster(), now + 1.9); } catch (err) {}

    applyParams(now, 1.2);
    window.clearTimeout(timer);
    timer = window.setTimeout(tick, 160);
    if (!prefersReduced.matches) {
      window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(levelLoop);
    }
  }

  function stopEngine(fade, suspend) {
    window.clearTimeout(timer); timer = 0;
    running = false;
    var token = ++fadeToken;
    if (ctx) {
      var now = ctx.currentTime;
      var p = master.gain;
      try { p.cancelScheduledValues(now); } catch (err) {}
      try { p.setValueAtTime(Math.max(0.0001, p.value), now); } catch (err) {}
      try { p.linearRampToValueAtTime(0.0001, now + fade); } catch (err) {}
    }
    window.cancelAnimationFrame(rafId); rafId = 0;
    window.setTimeout(function () {
      if (token !== fadeToken || running) return;
      chords.slice().forEach(disposeChord);
      dropAir();
      if (suspend && ctx && ctx.state === 'running') {
        try { var pr = ctx.suspend(); if (pr && pr.catch) pr.catch(function () {}); } catch (err) {}
      }
    }, (fade + 0.08) * 1000);
  }

  /* armed = 记住了偏好、正等第一次用户手势；此时界面显示为「未开启」，避免点开关时语义打架 */
  function uiOn() { return settings.on && !armed; }

  function enable() {
    if (!SUPPORTED) return;
    disarmGesture();
    settings.on = true;
    saveSettings();
    updateUI();
    fadeToken++;
    if (!ctx) buildGraph();
    var go = function () { if (settings.on && ctx) startEngine(); };
    if (ctx.state === 'running') { go(); return; }
    var p = null;
    try { p = ctx.resume(); } catch (err) { p = null; }
    if (p && p.then) {
      /* resume 返回 Promise；即便返回 undefined（老浏览器）也直接尝试 */
      p.then(go).catch(function () { armGestureResume(); });
    } else {
      go();
    }
  }

  function disable() {
    disarmGesture();
    settings.on = false;
    saveSettings();
    updateUI();
    if (running) stopEngine(0.55, true);
    resetBars();
    lastRms = 0;
  }

  function toggle() {
    if (!SUPPORTED) return;
    if (uiOn()) disable(); else enable();
    showHud();
  }

  /* 浏览器不允许无手势自动出声：记住偏好后，等第一次触碰页面再恢复 */
  function gestureHandler() {
    if (!armed) return;
    if (settings.on) enable(); else disarmGesture();
  }

  function armGestureResume() {
    if (armed) return;
    armed = true;
    window.addEventListener('pointerdown', gestureHandler, true);
    window.addEventListener('keydown', gestureHandler, true);
    window.addEventListener('touchstart', gestureHandler, true);
  }

  function disarmGesture() {
    if (!armed) return;
    armed = false;
    window.removeEventListener('pointerdown', gestureHandler, true);
    window.removeEventListener('keydown', gestureHandler, true);
    window.removeEventListener('touchstart', gestureHandler, true);
  }

  function onVisibilityChange() {
    if (!settings.on || !ctx) return;
    if (document.hidden) {
      if (running) stopEngine(0.3, true);
    } else if (!running) {
      enable();
    }
  }

  /* ---------- 电平（顶栏三根小柱） ---------- */

  function readLevel() {
    if (!analyser) return 0;
    if (!timeBytes) timeBytes = new Uint8Array(analyser.fftSize);
    analyser.getByteTimeDomainData(timeBytes);
    var sum = 0, n = timeBytes.length;
    for (var i = 0; i < n; i++) {
      var v = (timeBytes[i] - 128) / 128;
      sum += v * v;
    }
    return Math.sqrt(sum / n);
  }

  function paintBars() {
    var bars = document.querySelectorAll('.music-bars');
    if (!bars.length) return;
    var t = Date.now() / 1000;
    var base = clamp(Math.pow(lastRms * 12, 0.62), 0, 1);
    var heights = [
      clamp(base * (0.74 + 0.26 * Math.abs(Math.sin(t * 3.1))), 0.16, 1),
      clamp(base * 1.12 * (0.78 + 0.22 * Math.abs(Math.sin(t * 2.2 + 1.3))), 0.16, 1),
      clamp(base * (0.68 + 0.32 * Math.abs(Math.sin(t * 4.0 + 2.1))), 0.16, 1)
    ];
    for (var b = 0; b < bars.length; b++) {
      var items = bars[b].children;
      for (var i = 0; i < items.length; i++) items[i].style.transform = 'scaleY(' + heights[i % 3].toFixed(3) + ')';
    }
  }

  function resetBars() {
    var bars = document.querySelectorAll('.music-bars');
    for (var b = 0; b < bars.length; b++) {
      var items = bars[b].children;
      for (var i = 0; i < items.length; i++) items[i].style.transform = '';
    }
  }

  function levelLoop() {
    rafId = 0;
    if (!running) return;
    lastRms = lastRms * 0.72 + readLevel() * 0.28;
    paintBars();
    rafId = window.requestAnimationFrame(levelLoop);
  }

  /* ---------- 界面 ---------- */

  function sceneSummary() {
    var name = SCENE_LABEL[playScene()] || playScene();
    return (settings.follow ? '' : '固定 · ') + name + ' · ' + (THEME_LABEL[currentTheme] || '');
  }

  function updateUI() {
    var on = uiOn();
    var topBtn = byId('musicBtn'), gateBtn = byId('gateMusicBtn');
    [topBtn, gateBtn].forEach(function (b) {
      if (!b) return;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      var label = on ? '场景音乐已开启，点击关闭' : '开启场景音乐';
      b.setAttribute('aria-label', label);
      if (b.hasAttribute('title')) b.setAttribute('title', on ? '场景音乐 · 已开启（点击关闭）' : '场景音乐 · 已关闭（点击开启）');
    });

    var summary = sceneSummary();
    var hudState = byId('musicHudState');
    if (hudState) {
      var stateText = on ? '场景音乐 · 已开启' : '场景音乐 · 已关闭';
      if (hudState.textContent !== stateText) hudState.textContent = stateText;
      hudState.classList.toggle('is-on', on);
    }
    var hudScene = byId('musicHudScene');
    if (hudScene && hudScene.textContent !== summary) hudScene.textContent = summary;

    var pct = Math.round(settings.volume * 100);
    var volHud = byId('musicVol'), volSet = byId('setMusicVol');
    [volHud, volSet].forEach(function (el) {
      if (!el) return;
      if (Number(el.value) !== pct) el.value = String(pct);
      el.style.setProperty('--fill', pct + '%');
    });
    var volVal = byId('musicVolVal'); if (volVal) volVal.textContent = String(pct);
    var volVal2 = byId('setMusicVolVal'); if (volVal2) volVal2.textContent = String(pct);

    var onSet = byId('setMusicOn'); if (onSet) onSet.checked = on;
    var onTxt = byId('setMusicOnText'); if (onTxt) onTxt.textContent = on ? '已开启' : '已关闭';
    var followSet = byId('setMusicFollow'); if (followSet) followSet.checked = settings.follow;
    var nowTxt = byId('setMusicNow'); if (nowTxt) nowTxt.textContent = '此刻 · ' + summary;
  }

  function showHud() {
    var hud = byId('musicHud');
    if (!hud) return;
    updateUI();
    hud.hidden = false;
    scheduleHudHide(4800);
  }

  function scheduleHudHide(ms) {
    window.clearTimeout(hudTimer);
    hudTimer = window.setTimeout(hideHud, ms);
  }

  function holdHud() { window.clearTimeout(hudTimer); }

  function hideHud() {
    window.clearTimeout(hudTimer);
    var hud = byId('musicHud');
    if (hud) hud.hidden = true;
  }

  function setVolume(v) {
    settings.volume = clamp(Number(v) || 0, 0, 1);
    saveSettings();
    updateUI();
    if (running) rampMaster(0.25);
  }

  function setFollow(v) {
    v = !!v;
    if (settings.follow === v) { updateUI(); return; }
    settings.follow = v;
    saveSettings();
    updateUI();
    if (running) switchSceneAudio(1.4);
  }

  function setScene(name) {
    if (!SCENE_LABEL[name] || currentScene === name) return;
    var before = playScene();
    currentScene = name;
    updateUI();
    if (running && before !== playScene()) switchSceneAudio(1.6);
  }

  function setTheme(name) {
    if (name !== 'night' && name !== 'dawn') return;
    if (currentTheme === name) return;
    currentTheme = name;
    updateUI();
    if (!running || !ctx) return;
    var now = ctx.currentTime;
    applyParams(now, 1.6);
    chords.slice().forEach(function (c) { releaseChord(c, now, 2.8); });
    lastMidi = null;
    advanceChord(now, 3.0);
    var sc = sceneConf();
    nextChordAt = now + rand(sc.chordMin * 0.7, sc.chordMax * 0.8);
  }

  /* ---------- 事件 ---------- */

  function bindUI() {
    var topBtn = byId('musicBtn'), gateBtn = byId('gateMusicBtn');
    if (topBtn) topBtn.addEventListener('click', toggle);
    if (gateBtn) gateBtn.addEventListener('click', toggle);

    var volHud = byId('musicVol');
    if (volHud) volHud.addEventListener('input', function () { setVolume(Number(volHud.value) / 100); holdHud(); });
    var volSet = byId('setMusicVol');
    if (volSet) volSet.addEventListener('input', function () { setVolume(Number(volSet.value) / 100); });
    var onSet = byId('setMusicOn');
    if (onSet) onSet.addEventListener('change', function () {
      if (onSet.checked) enable(); else disable();
      showHud();
    });
    var followSet = byId('setMusicFollow');
    if (followSet) followSet.addEventListener('change', function () { setFollow(followSet.checked); });

    var hud = byId('musicHud');
    if (hud) {
      hud.addEventListener('mouseenter', holdHud);
      hud.addEventListener('mouseleave', function () { scheduleHudHide(1000); });
      hud.addEventListener('focusin', holdHud);
      hud.addEventListener('focusout', function () { scheduleHudHide(1000); });
      hud.addEventListener('keydown', function (e) { if (e.key === 'Escape') hideHud(); });
    }
    document.addEventListener('pointerdown', function (e) {
      if (!hud || hud.hidden) return;
      if (hud.contains(e.target)) return;
      if (e.target.closest && e.target.closest('#musicBtn, #gateMusicBtn')) return;
      hideHud();
    }, true);
  }

  /* ---------- 初始化 ---------- */

  function init() {
    var htmlTheme = document.documentElement.getAttribute('data-theme');
    currentTheme = htmlTheme === 'dawn' ? 'dawn' : 'night';
    currentScene = document.body && document.body.classList.contains('is-locked') ? 'gate' : 'lens';
    loadSettings();
    if (!SUPPORTED) {
      var top = byId('musicBtn'), gate = byId('gateMusicBtn');
      if (top) top.hidden = true;
      if (gate) gate.hidden = true;
      return;
    }
    bindUI();
    if (settings.on) armGestureResume();
    updateUI();
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  init();

  window.AfterglowMusic = {
    setScene: setScene,
    setTheme: setTheme,
    toggle: toggle,
    enable: enable,
    disable: disable,
    setVolume: setVolume,
    setFollow: setFollow,
    measure: function () { return readLevel(); },
    measureBands: function () {
      if (!analyser) return null;
      var arr = new Uint8Array(analyser.frequencyBinCount);
      analyser.getByteFrequencyData(arr);
      var hz = ctx.sampleRate / analyser.fftSize;
      var edges = [40, 160, 400, 1000, 2500, 6000, 12000];
      var out = [];
      for (var b = 0; b < edges.length - 1; b++) {
        var lo = Math.max(0, Math.floor(edges[b] / hz));
        var hi = Math.min(arr.length - 1, Math.ceil(edges[b + 1] / hz));
        var sum = 0, n = 0;
        for (var i = lo; i <= hi; i++) { sum += arr[i]; n++; }
        out.push(Math.round(sum / Math.max(1, n)));
      }
      return out;
    },
    getState: function () {
      return {
        supported: SUPPORTED,
        on: settings.on,
        armed: armed,
        uiOn: uiOn(),
        volume: settings.volume,
        follow: settings.follow,
        scene: playScene(),
        viewScene: currentScene,
        theme: currentTheme,
        running: running,
        ctxState: ctx ? ctx.state : 'none',
        level: Math.round(lastRms * 10000) / 10000
      };
    }
  };
})();
