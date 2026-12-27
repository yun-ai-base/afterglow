(function () {
  'use strict';

  /* 余温 Afterglow · 未保存草稿的加密本地暂存（window.AfterglowDraft）
     ------------------------------------------------------------------
     - 多图工作台里“还没保存的记忆”用资料库密钥 vaultKey（AES-256-GCM，256 位）加密后
       写进独立的 IndexedDB：数据库 afterglow_draft_v1，版本 1，object store：draft（显式 key）。
     - 明文标题、正文、日期、标签、语音与图片字节一律不落盘；落盘记录只有密文形式
       { iv: Uint8Array(12), data: ArrayBuffer }（iv 每次随机，AES-GCM，无附加数据）。
     - 记录拆分，避免单条超大记录与 base64 膨胀：
         'header'            加密后的 JSON 头（snapshot 去掉所有二进制字段；带 savedAt / bytes）
         'voice'             语音字节（snapshot.voice.bytes）
         'p:<uid>:d'         照片展示图字节（photos[i].displayBytes）
         'p:<uid>:t'         照片缩略图字节（photos[i].thumbBytes）
     - 解密任何一步失败（例如 vaultKey 已轮换、密文损坏）时 load() 返回 null，不抛错。
     - 不访问 localStorage、不发网络请求、不向控制台输出任何内容。 */

  var DB_NAME = 'afterglow_draft_v1';
  var DB_VERSION = 1;
  var STORE = 'draft';
  var KEY_HEADER = 'header';
  var KEY_VOICE = 'voice';
  var IV_BYTES = 12;
  var encoder = new TextEncoder();
  var decoder = new TextDecoder();
  var dbPromise = null;   // 模块级缓存的连接 Promise；onversionchange / 打开失败时清空

  /* ---------------- 基础工具 ---------------- */

  function available() {
    return !!(window.crypto && window.crypto.subtle &&
      typeof window.crypto.subtle.encrypt === 'function' &&
      typeof window.crypto.subtle.decrypt === 'function' &&
      window.indexedDB && typeof window.indexedDB.open === 'function');
  }

  function makeError(code) {
    var err = new Error(code);
    err.code = code;
    return err;
  }

  function toUint8(value) {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (value && ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    throw new TypeError('Expected binary data');
  }

  function randomHex(n) {
    var bytes = new Uint8Array(n);
    window.crypto.getRandomValues(bytes);
    var out = '';
    for (var i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
    return out;
  }

  function isAesGcmKey(key) {
    return !!(key && typeof key === 'object' && key.algorithm && key.algorithm.name === 'AES-GCM');
  }

  /* ---------------- IndexedDB 连接 ---------------- */

  function openDB() {
    if (dbPromise) return dbPromise;
    var p = new Promise(function (resolve, reject) {
      if (!available()) { reject(makeError('DRAFT_UNAVAILABLE')); return; }
      var req;
      try {
        req = window.indexedDB.open(DB_NAME, DB_VERSION);
      } catch (e) {
        reject(makeError('DRAFT_UNAVAILABLE'));
        return;
      }
      req.onupgradeneeded = function () {
        try {
          var db = req.result;
          if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
        } catch (e) { /* 升级失败会以 request error 结束，这里不吞掉后续流程 */ }
      };
      req.onsuccess = function () {
        var db = req.result;
        /* 其他标签页要升级或删除这个库时立刻让路，并丢弃缓存的连接 */
        db.onversionchange = function () {
          try { db.close(); } catch (e) {}
          if (dbPromise === p) dbPromise = null;
        };
        db.onclose = function () {
          if (dbPromise === p) dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = function () { reject(makeError('DRAFT_UNAVAILABLE')); };
      req.onblocked = function () { reject(makeError('DRAFT_UNAVAILABLE')); };
    });
    dbPromise = p;
    /* 打开失败（例如无痕模式禁用 IndexedDB）时清掉缓存，下一次操作还能重新尝试 */
    p.catch(function () { if (dbPromise === p) dbPromise = null; });
    return p;
  }

  function txDone(tx) {
    return new Promise(function (resolve, reject) {
      tx.oncomplete = function () { resolve(); };
      tx.onerror = function () { reject(tx.error || makeError('DRAFT_TX_FAILED')); };
      tx.onabort = function () { reject(tx.error || makeError('DRAFT_TX_ABORTED')); };
    });
  }

  /* ---------------- 加解密（与 vault.js 的 encryptBytes / decryptBytes 同算法） ---------------- */

  function randomIv() {
    var iv = new Uint8Array(IV_BYTES);
    window.crypto.getRandomValues(iv);
    return iv;
  }

  async function encryptBytes(vaultKey, bytes) {
    var iv = randomIv();
    var data = await window.crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, vaultKey, bytes);
    return { iv: iv, data: data };
  }

  async function decryptRecord(vaultKey, record) {
    if (!record || record.iv == null || record.data == null) throw makeError('DRAFT_RECORD_INVALID');
    return window.crypto.subtle.decrypt({ name: 'AES-GCM', iv: toUint8(record.iv) }, vaultKey, toUint8(record.data));
  }

  async function decryptJSON(vaultKey, record) {
    var plain = await decryptRecord(vaultKey, record);
    return JSON.parse(decoder.decode(plain));
  }

  /* ---------------- 保存 ---------------- */

  /* save(vaultKey, snapshot) -> Promise<{ savedAt, bytes }>
     - snapshot 由调用方构造，这里“原样存取”：头里保留除二进制外的全部字段；
       savedAt 由 save 用 Date.now() 覆盖为当前时间；
       bytes 为本次写入的全部加密记录 data.byteLength 之和（含 header 自身）。 */
  async function save(vaultKey, snapshot) {
    if (!available()) throw makeError('DRAFT_UNAVAILABLE');
    if (!isAesGcmKey(vaultKey)) throw makeError('DRAFT_INVALID_KEY');
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) throw makeError('DRAFT_INVALID_SNAPSHOT');

    try {
      var savedAt = Date.now();
      var photos = Array.isArray(snapshot.photos) ? snapshot.photos : [];
      var voice = snapshot.voice && typeof snapshot.voice === 'object' ? snapshot.voice : null;

      /* 1) 整理“头”的明文元数据：去掉一切二进制字段，图片 / 语音字节绝不进入 JSON */
      var header = {};
      Object.keys(snapshot).forEach(function (k) { header[k] = snapshot[k]; });
      header.v = snapshot.v == null ? 1 : snapshot.v;
      header.savedAt = savedAt;
      header.voice = null;
      header.photos = [];

      var jobs = [];                      // 待加密的 blob 列表：{ key, bytes }
      var seen = Object.create(null);     // 校验 uid 不重复，避免后一张覆盖前一张
      var i;

      for (i = 0; i < photos.length; i++) {
        var photo = photos[i];
        if (!photo || typeof photo !== 'object') throw makeError('DRAFT_INVALID_SNAPSHOT');
        var meta = {};
        Object.keys(photo).forEach(function (k) {
          if (k === 'displayBytes' || k === 'thumbBytes') return;
          meta[k] = photo[k];
        });
        var uid = typeof meta.uid === 'string' && meta.uid ? meta.uid : '';
        if (!uid) { uid = 'u' + randomHex(8); meta.uid = uid; }
        if (seen[uid]) throw makeError('DRAFT_INVALID_SNAPSHOT');
        seen[uid] = true;
        if (photo.displayBytes != null) jobs.push({ key: 'p:' + uid + ':d', bytes: toUint8(photo.displayBytes) });
        if (photo.thumbBytes != null) jobs.push({ key: 'p:' + uid + ':t', bytes: toUint8(photo.thumbBytes) });
        header.photos.push(meta);
      }

      if (voice) {
        var voiceMeta = {};
        Object.keys(voice).forEach(function (k) { if (k !== 'bytes') voiceMeta[k] = voice[k]; });
        header.voice = voiceMeta;
        if (voice.bytes != null) jobs.push({ key: KEY_VOICE, bytes: toUint8(voice.bytes) });
      }

      /* 2) 必须在开事务之前把所有记录加密完：
            IndexedDB 事务一旦在 await 上让出就会自动提交，之后再 put 会报 TransactionInactiveError。
            各 blob 用 Promise.all 并行加密（同一份密文只保留一份，写完即随事务结束释放）。 */
      var encrypted = await Promise.all(jobs.map(function (job) {
        return encryptBytes(vaultKey, job.bytes).then(function (rec) {
          return { key: job.key, value: rec };
        });
      }));

      var blobTotal = 0;
      for (i = 0; i < encrypted.length; i++) blobTotal += encrypted[i].value.data.byteLength;

      /* 3) 头里要带 bytes（全部密文记录长度之和，含头自身）：
            先加密量出真实长度，再回填 bytes 重新加密，直到数字与实测一致（通常 2~3 轮即收敛）。 */
      var total = blobTotal;
      var headerRecord = null;
      for (var round = 0; round < 8; round++) {
        header.bytes = total;
        headerRecord = await encryptBytes(vaultKey, encoder.encode(JSON.stringify(header)));
        var actual = blobTotal + headerRecord.data.byteLength;
        if (actual === total) break;
        total = actual;
      }
      total = blobTotal + headerRecord.data.byteLength;

      var records = [{ key: KEY_HEADER, value: headerRecord }].concat(encrypted);

      /* 4) 单个 readwrite 事务：先清空旧草稿，再写入全部新记录；事务真正 complete 才 resolve */
      var db = await openDB();
      await new Promise(function (resolve, reject) {
        var tx;
        try {
          tx = db.transaction(STORE, 'readwrite');
        } catch (e) {
          reject(e || makeError('DRAFT_TX_FAILED'));
          return;
        }
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { reject(tx.error || makeError('DRAFT_TX_FAILED')); };
        tx.onabort = function () { reject(tx.error || makeError('DRAFT_TX_ABORTED')); };
        try {
          var store = tx.objectStore(STORE);
          store.clear();
          for (var r = 0; r < records.length; r++) store.put(records[r].value, records[r].key);
        } catch (e) {
          try { tx.abort(); } catch (ignore) {}
          reject(e || makeError('DRAFT_TX_FAILED'));
        }
      });

      return { savedAt: savedAt, bytes: total };
    } catch (e) {
      if (e && e.code === 'DRAFT_UNAVAILABLE') throw makeError('DRAFT_UNAVAILABLE');
      throw e;
    }
  }

  /* saveHeader(vaultKey, snapshot)：只重新加密并写入头记录，照片 / 语音密文块原样保留。
     用于只改了文字、标题、图说、焦点、日期等元数据时，省掉整份 8–10MB 重加密与重写。
     要求草稿里已有 header；没有旧头时 reject DRAFT_NO_HEADER（调用方退回 save）。 */
  async function saveHeader(vaultKey, snapshot) {
    if (!available()) throw makeError('DRAFT_UNAVAILABLE');
    if (!isAesGcmKey(vaultKey)) throw makeError('DRAFT_INVALID_KEY');
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) throw makeError('DRAFT_INVALID_SNAPSHOT');
    var db = await openDB();
    var existing = await new Promise(function (resolve, reject) {
      var tx;
      try { tx = db.transaction(STORE, 'readonly'); } catch (e) { reject(e); return; }
      var req = tx.objectStore(STORE).get(KEY_HEADER);
      req.onsuccess = function () { resolve(req.result || null); };
      req.onerror = function () { reject(req.error || makeError('DRAFT_REQUEST_FAILED')); };
    });
    if (!existing || !existing.data) throw makeError('DRAFT_NO_HEADER');

    var oldHeader;
    try { oldHeader = await decryptJSON(vaultKey, existing); }
    catch (e) { throw makeError('DRAFT_NO_HEADER'); }
    var oldHeaderLen = toUint8(existing.data).byteLength;
    var blobTotal = Math.max(0, (Number(oldHeader && oldHeader.bytes) || 0) - oldHeaderLen);

    var savedAt = Date.now();
    var header = {};
    Object.keys(snapshot).forEach(function (k) { header[k] = snapshot[k]; });
    header.v = snapshot.v == null ? 1 : snapshot.v;
    header.savedAt = savedAt;
    header.voice = null;
    header.photos = [];
    var photos = Array.isArray(snapshot.photos) ? snapshot.photos : [];
    for (var i = 0; i < photos.length; i++) {
      var photo = photos[i] || {};
      var meta = {};
      Object.keys(photo).forEach(function (k) { if (k !== 'displayBytes' && k !== 'thumbBytes') meta[k] = photo[k]; });
      header.photos.push(meta);
    }
    if (snapshot.voice && typeof snapshot.voice === 'object') {
      var vm = {};
      Object.keys(snapshot.voice).forEach(function (k) { if (k !== 'bytes') vm[k] = snapshot.voice[k]; });
      header.voice = vm;
    }

    var total = blobTotal;
    var headerRecord = null;
    for (var round = 0; round < 8; round++) {
      header.bytes = total;
      headerRecord = await encryptBytes(vaultKey, encoder.encode(JSON.stringify(header)));
      var actual = blobTotal + headerRecord.data.byteLength;
      if (actual === total) break;
      total = actual;
    }
    total = blobTotal + headerRecord.data.byteLength;

    await new Promise(function (resolve, reject) {
      var tx;
      try { tx = db.transaction(STORE, 'readwrite'); } catch (e) { reject(e); return; }
      tx.oncomplete = function () { resolve(); };
      tx.onerror = function () { reject(tx.error || makeError('DRAFT_TX_FAILED')); };
      tx.onabort = function () { reject(tx.error || makeError('DRAFT_TX_ABORTED')); };
      try { tx.objectStore(STORE).put(headerRecord, KEY_HEADER); }
      catch (e) { try { tx.abort(); } catch (ignore) {} reject(e || makeError('DRAFT_TX_FAILED')); }
    });
    return { savedAt: savedAt, bytes: total };
  }

  /* ---------------- 读取 ---------------- */

  /* load(vaultKey) -> Promise<snapshot|null>
     - 没有任何记录、IndexedDB / WebCrypto 不可用、密钥不匹配、任一条密文解密失败 → 一律 null；
     - 解密成功但某条 blob 记录缺失时，对应字段（voice.bytes / photos[i].displayBytes / thumbBytes）置 null；
     - 返回对象与 snapshot 同结构，并保留头里的 savedAt、bytes 供调用方展示。 */
  async function load(vaultKey) {
    if (!available() || !isAesGcmKey(vaultKey)) return null;
    try {
      var db = await openDB();

      /* readonly 事务里一次取回全部 key 与 value（getAllKeys 与 getAll 顺序一致，均按 key 升序） */
      var rows = await new Promise(function (resolve, reject) {
        var tx;
        try {
          tx = db.transaction(STORE, 'readonly');
        } catch (e) {
          reject(e || makeError('DRAFT_TX_FAILED'));
          return;
        }
        var store = tx.objectStore(STORE);
        var keysReq = store.getAllKeys();
        var valuesReq = store.getAll();
        tx.oncomplete = function () { resolve({ keys: keysReq.result || [], values: valuesReq.result || [] }); };
        tx.onerror = function () { reject(tx.error || makeError('DRAFT_TX_FAILED')); };
        tx.onabort = function () { reject(tx.error || makeError('DRAFT_TX_ABORTED')); };
      });

      var map = Object.create(null);
      var keys = rows.keys;
      var values = rows.values;
      var i;
      for (i = 0; i < keys.length; i++) map[String(keys[i])] = values[i];

      var headerRecord = map[KEY_HEADER];
      if (!headerRecord) return null;                                  // 没有草稿
      var header = await decryptJSON(vaultKey, headerRecord);          // 密钥不对 / 损坏 → 抛错 → null
      if (!header || typeof header !== 'object' || Array.isArray(header)) return null;

      /* 以头为骨架重建 snapshot，再逐条解密二进制 */
      var snapshot = {};
      Object.keys(header).forEach(function (k) { snapshot[k] = header[k]; });
      snapshot.voice = null;
      snapshot.photos = [];

      var voiceMeta = header.voice && typeof header.voice === 'object' ? header.voice : null;
      if (voiceMeta) {
        var voice = {};
        Object.keys(voiceMeta).forEach(function (k) { if (k !== 'bytes') voice[k] = voiceMeta[k]; });
        voice.bytes = map[KEY_VOICE] ? await decryptRecord(vaultKey, map[KEY_VOICE]) : null;
        snapshot.voice = voice;
      }

      var photos = Array.isArray(header.photos) ? header.photos : [];
      for (i = 0; i < photos.length; i++) {
        var pm = photos[i] && typeof photos[i] === 'object' ? photos[i] : {};
        var photoOut = {};
        Object.keys(pm).forEach(function (k) {
          if (k === 'displayBytes' || k === 'thumbBytes') return;
          photoOut[k] = pm[k];
        });
        photoOut.displayBytes = null;
        photoOut.thumbBytes = null;
        var uid = typeof pm.uid === 'string' ? pm.uid : '';
        if (uid) {
          var dRec = map['p:' + uid + ':d'];
          var tRec = map['p:' + uid + ':t'];
          if (dRec) photoOut.displayBytes = await decryptRecord(vaultKey, dRec);
          if (tRec) photoOut.thumbBytes = await decryptRecord(vaultKey, tRec);
        }
        snapshot.photos.push(photoOut);
      }

      return snapshot;
    } catch (e) {
      /* 没有记录、密钥已轮换、记录损坏、IndexedDB 不可用…… 统一当作“没有可用草稿”，不向外抛错 */
      return null;
    }
  }

  /* ---------------- 清除 / 探测 ---------------- */

  /* clear() -> Promise<void>：删除草稿的全部记录；数据库不存在、IndexedDB 不可用都安全 resolve */
  async function clear() {
    if (!available()) return;
    try {
      var db = await openDB();
      var tx;
      try {
        tx = db.transaction(STORE, 'readwrite');
      } catch (e) {
        return;
      }
      tx.objectStore(STORE).clear();
      await txDone(tx);
    } catch (e) {
      /* 草稿只是临时暂存，清理失败不向调用方抛错 */
    }
  }

  /* has() -> Promise<boolean>：只看 'header' 记录在不在，不解密、不校验密钥 */
  async function has() {
    if (!available()) return false;
    try {
      var db = await openDB();
      var value = await new Promise(function (resolve, reject) {
        var tx;
        try {
          tx = db.transaction(STORE, 'readonly');
        } catch (e) {
          reject(e || makeError('DRAFT_TX_FAILED'));
          return;
        }
        var req = tx.objectStore(STORE).get(KEY_HEADER);
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { reject(req.error || makeError('DRAFT_REQUEST_FAILED')); };
        tx.onabort = function () { reject(tx.error || makeError('DRAFT_TX_ABORTED')); };
      });
      return value != null;
    } catch (e) {
      return false;
    }
  }

  window.AfterglowDraft = {
    DB_NAME: DB_NAME,
    available: available,
    save: save,
    saveHeader: saveHeader,
    load: load,
    clear: clear,
    has: has
  };
})();
