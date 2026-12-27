(function () {
  'use strict';

  /* 余温 Afterglow · V2 本机密文库
     - 随机 256-bit 资料库密钥；主口令 / 恢复密钥各自用自己的盐与 PBKDF2 派生密钥来封装它
     - 每条记忆、每张照片的展示图与缩略图都单独用 AES-256-GCM 加密（独立随机 IV）
     - 明文字段、日期、标题、图片内容都不写入 IndexedDB 的明文列
     - 无网络请求：这个文件不联系任何服务器。 */

  var DB_NAME = 'afterglow_vault_v2';
  var DB_VERSION = 1;
  var ITERATIONS = 600000;
  var RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  var encoder = new TextEncoder();
  var decoder = new TextDecoder();
  var dbPromise = null;

  function assertCrypto() {
    if (!window.crypto || !window.crypto.subtle || !window.indexedDB) {
      throw new Error('CRYPTO_UNAVAILABLE');
    }
  }

  function getCrypto() { assertCrypto(); return window.crypto; }

  function toUint8(value) {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    throw new TypeError('Expected binary data');
  }

  function concat(parts) {
    var total = 0;
    var i;
    for (i = 0; i < parts.length; i++) total += parts[i].length;
    var out = new Uint8Array(total);
    var offset = 0;
    for (i = 0; i < parts.length; i++) { out.set(parts[i], offset); offset += parts[i].length; }
    return out;
  }

  function b64(bytes) {
    var u = toUint8(bytes);
    var s = '';
    for (var i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
    return btoa(s);
  }

  function unb64(str) {
    var s = atob(String(str || ''));
    var out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }

  function hex(buf) {
    var u = toUint8(buf);
    var out = '';
    for (var i = 0; i < u.length; i++) out += u[i].toString(16).padStart(2, '0');
    return out;
  }

  function randomBytes(n) {
    var out = new Uint8Array(n);
    getCrypto().getRandomValues(out);
    return out;
  }

  function randomId(prefix) {
    return (prefix || '') + hex(randomBytes(10));
  }

  function normalizeRecovery(input) {
    return String(input || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  function makeRecoveryKey() {
    var bytes = randomBytes(20);
    var chars = [];
    for (var i = 0; i < bytes.length; i++) chars.push(RECOVERY_ALPHABET[bytes[i] % RECOVERY_ALPHABET.length]);
    var s = chars.join('');
    return [s.slice(0, 4), s.slice(4, 8), s.slice(8, 12), s.slice(12, 16), s.slice(16, 20)].join('-');
  }

  async function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      var req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
        if (!db.objectStoreNames.contains('entries')) db.createObjectStore('entries');
        if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs');
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('IDB_OPEN_FAILED')); };
      req.onblocked = function () { reject(new Error('IDB_BLOCKED')); };
    });
    return dbPromise;
  }

  function requestToPromise(req) {
    return new Promise(function (resolve, reject) {
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('IDB_REQUEST_FAILED')); };
    });
  }

  function txDone(tx) {
    return new Promise(function (resolve, reject) {
      tx.oncomplete = function () { resolve(); };
      tx.onerror = function () { reject(tx.error || new Error('IDB_TX_FAILED')); };
      tx.onabort = function () { reject(tx.error || new Error('IDB_TX_ABORTED')); };
    });
  }

  async function getMeta(key) {
    var db = await openDB();
    var tx = db.transaction('meta', 'readonly');
    return requestToPromise(tx.objectStore('meta').get(key));
  }

  async function putMeta(key, value) {
    var db = await openDB();
    var tx = db.transaction('meta', 'readwrite');
    tx.objectStore('meta').put(value, key);
    return txDone(tx);
  }

  async function getConfig() {
    var config = await getMeta('config');
    return config || null;
  }

  async function saveConfig(config) {
    return putMeta('config', config);
  }

  async function deriveKek(secret, salt, iterations) {
    var material = await getCrypto().subtle.importKey('raw', encoder.encode(String(secret).normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
    return getCrypto().subtle.deriveKey({
      name: 'PBKDF2', salt: toUint8(salt), iterations: iterations, hash: 'SHA-256'
    }, material, { name: 'AES-GCM', length: 256 }, false, ['wrapKey', 'unwrapKey']);
  }

  async function wrapVaultKey(vaultKey, secret, iterations) {
    var salt = randomBytes(16);
    var kek = await deriveKek(secret, salt, iterations);
    var raw = await getCrypto().subtle.exportKey('raw', vaultKey);
    var iv = randomBytes(12);
    var wrapped = await getCrypto().subtle.wrapKey('raw', vaultKey, kek, { name: 'AES-GCM', iv: iv });
    return {
      salt: b64(salt),
      iterations: iterations,
      iv: b64(iv),
      data: b64(wrapped)
    };
  }

  async function unwrapVaultKey(wrap, secret) {
    var kek = await deriveKek(secret, unb64(wrap.salt), Number(wrap.iterations) || ITERATIONS);
    var packed = wrap.wrappedKey || wrap;
    return getCrypto().subtle.unwrapKey('raw', unb64(packed.data), kek, { name: 'AES-GCM', iv: unb64(packed.iv) }, 'AES-GCM', true, ['encrypt', 'decrypt']);
  }

  async function createVault(passphrase, options) {
    assertCrypto();
    var existing = await getConfig();
    if (existing) throw new Error('VAULT_EXISTS');
    var vaultKey = await getCrypto().subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
    var recoveryKey = makeRecoveryKey();
    var kdf = await wrapVaultKey(vaultKey, passphrase, ITERATIONS);
    var recovery = await wrapVaultKey(vaultKey, normalizeRecovery(recoveryKey), ITERATIONS);
    var config = {
      version: 2,
      createdAt: new Date().toISOString(),
      kdf: { name: 'PBKDF2-SHA-256', iterations: ITERATIONS, salt: kdf.salt, wrappedKey: { iv: kdf.iv, data: kdf.data } },
      recovery: { salt: recovery.salt, iterations: recovery.iterations, wrappedKey: { iv: recovery.iv, data: recovery.data } }
    };
    if (!options || options.persist !== false) await saveConfig(config);
    return { key: vaultKey, config: config, recoveryKey: recoveryKey };
  }

  async function unlockVault(passphrase) {
    var config = await getConfig();
    if (!config) { var err = new Error('NO_VAULT'); err.code = 'NO_VAULT'; throw err; }
    try {
      var key = await unwrapVaultKey(config.kdf, passphrase);
      return { key: key, config: config };
    } catch (e) {
      var bad = new Error('INVALID_PASSPHRASE'); bad.code = 'INVALID_PASSPHRASE'; throw bad;
    }
  }

  async function unlockWithRecovery(input) {
    var config = await getConfig();
    if (!config) { var err = new Error('NO_VAULT'); err.code = 'NO_VAULT'; throw err; }
    var normalized = normalizeRecovery(input);
    if (normalized.length !== 20) { var shortErr = new Error('INVALID_RECOVERY_KEY'); shortErr.code = 'INVALID_RECOVERY_KEY'; throw shortErr; }
    try {
      return { key: await unwrapVaultKey(config.recovery, normalized), config: config };
    } catch (e) {
      var bad = new Error('INVALID_RECOVERY_KEY'); bad.code = 'INVALID_RECOVERY_KEY'; throw bad;
    }
  }

  /* 恢复流程里的“改主口令”必须换一把新 VK，并把全部密文用新 VK 重新加密；
     只重新封装旧 VK 的话，旧快照里的旧 config 仍然能解出同一把 VK。 */
  async function prepareRekey(oldVaultKey, newPassphrase) {
    assertCrypto();
    var oldConfig = await getConfig();
    if (!oldConfig) throw new Error('NO_VAULT');
    if (String(newPassphrase).trim().length < 8) {
      var weak = new Error('WEAK_PASSPHRASE'); weak.code = 'WEAK_PASSPHRASE'; throw weak;
    }
    var newVaultKey = await getCrypto().subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
    var newRecoveryKey = makeRecoveryKey();
    var kdf = await wrapVaultKey(newVaultKey, newPassphrase, ITERATIONS);
    var recovery = await wrapVaultKey(newVaultKey, normalizeRecovery(newRecoveryKey), ITERATIONS);
    var newConfig = {
      version: 2,
      createdAt: oldConfig.createdAt || new Date().toISOString(),
      rekeyedAt: new Date().toISOString(),
      kdf: { name: 'PBKDF2-SHA-256', iterations: ITERATIONS, salt: kdf.salt, wrappedKey: { iv: kdf.iv, data: kdf.data } },
      recovery: { salt: recovery.salt, iterations: recovery.iterations, wrappedKey: { iv: recovery.iv, data: recovery.data } }
    };
    var db = await openDB();
    var tx = db.transaction(['entries', 'blobs'], 'readonly');
    var oldEntries = await requestToPromise(tx.objectStore('entries').getAll());
    var oldBlobs = await requestToPromise(tx.objectStore('blobs').getAll());
    var newEntries = [];
    var newBlobs = [];
    try {
      for (var i = 0; i < oldEntries.length; i++) {
        var memory = await decryptJSON(oldVaultKey, oldEntries[i]);
        var er = await encryptJSON(newVaultKey, memory);
        newEntries.push({ id: oldEntries[i].id, iv: er.iv, data: er.data });
      }
      for (var j = 0; j < oldBlobs.length; j++) {
        var plain = await decryptBytes(oldVaultKey, oldBlobs[j]);
        var br = await encryptBytes(newVaultKey, plain);
        newBlobs.push({ id: oldBlobs[j].id, iv: br.iv, data: br.data });
      }
    } catch (err) {
      var fail = new Error('REKEY_DECRYPT_FAILED'); fail.code = 'REKEY_DECRYPT_FAILED'; throw fail;
    }
    return { key: newVaultKey, config: newConfig, recoveryKey: newRecoveryKey, entries: newEntries, blobs: newBlobs, counts: { entries: newEntries.length, blobs: newBlobs.length } };
  }

  async function commitRekey(prepared) {
    if (!prepared || !prepared.config || !Array.isArray(prepared.entries) || !Array.isArray(prepared.blobs)) throw new Error('INVALID_REKEY');
    var db = await openDB();
    var tx = db.transaction(['meta', 'entries', 'blobs'], 'readwrite');
    tx.objectStore('entries').clear();
    tx.objectStore('blobs').clear();
    prepared.entries.forEach(function (r) { tx.objectStore('entries').put(r, r.id); });
    prepared.blobs.forEach(function (r) { tx.objectStore('blobs').put(r, r.id); });
    tx.objectStore('meta').put(prepared.config, 'config');
    await txDone(tx);
    return { entries: prepared.entries.length, blobs: prepared.blobs.length };
  }

  async function encryptBytes(vaultKey, bytes) {
    var iv = randomBytes(12);
    var data = await getCrypto().subtle.encrypt({ name: 'AES-GCM', iv: iv }, vaultKey, toUint8(bytes));
    return { iv: iv, data: data };
  }

  async function decryptBytes(vaultKey, record) {
    var plain = await getCrypto().subtle.decrypt({ name: 'AES-GCM', iv: toUint8(record.iv) }, vaultKey, toUint8(record.data));
    return plain;
  }

  async function encryptJSON(vaultKey, value) {
    var bytes = encoder.encode(JSON.stringify(value));
    return encryptBytes(vaultKey, bytes);
  }

  async function decryptJSON(vaultKey, record) {
    var plain = await decryptBytes(vaultKey, record);
    return JSON.parse(decoder.decode(plain));
  }

  async function saveEntry(vaultKey, memory) {
    var db = await openDB();
    var record = await encryptJSON(vaultKey, memory);
    var tx = db.transaction('entries', 'readwrite');
    tx.objectStore('entries').put({ id: memory.id, iv: record.iv, data: record.data }, memory.id);
    return txDone(tx);
  }

  async function loadEntries(vaultKey) {
    var db = await openDB();
    var tx = db.transaction('entries', 'readonly');
    var rows = await requestToPromise(tx.objectStore('entries').getAll());
    var out = [];
    for (var i = 0; i < rows.length; i++) {
      try { out.push(await decryptJSON(vaultKey, rows[i])); }
      catch (e) { /* 损坏或旧密钥记录不参与展示 */ }
    }
    return out;
  }

  async function deleteEntry(id) {
    var db = await openDB();
    var tx = db.transaction('entries', 'readwrite');
    tx.objectStore('entries').delete(id);
    return txDone(tx);
  }

  async function putBlob(vaultKey, bytes, mime) {
    var db = await openDB();
    var record = await encryptBytes(vaultKey, bytes);
    var id = randomId('b_');
    var tx = db.transaction('blobs', 'readwrite');
    tx.objectStore('blobs').put({ id: id, iv: record.iv, data: record.data }, id);
    await txDone(tx);
    return id;
  }

  async function readBlob(vaultKey, id) {
    var db = await openDB();
    var tx = db.transaction('blobs', 'readonly');
    var record = await requestToPromise(tx.objectStore('blobs').get(id));
    if (!record) throw new Error('BLOB_NOT_FOUND');
    return decryptBytes(vaultKey, record);
  }

  async function deleteBlob(id) {
    var db = await openDB();
    var tx = db.transaction('blobs', 'readwrite');
    tx.objectStore('blobs').delete(id);
    return txDone(tx);
  }

  /* 云端快照只搬运已经加密的原始记录；config 里也只有 KDF 盐和被封装过的密钥。 */
  function rawRecord(r) {
    return { id: r.id, iv: b64(r.iv), data: b64(r.data) };
  }

  async function exportRawState() {
    var config = await getConfig();
    if (!config) throw new Error('NO_VAULT');
    var db = await openDB();
    var tx = db.transaction(['entries', 'blobs'], 'readonly');
    var entries = await requestToPromise(tx.objectStore('entries').getAll());
    var blobs = await requestToPromise(tx.objectStore('blobs').getAll());
    return {
      format: 'afterglow-vault-snapshot',
      version: 1,
      exportedAt: new Date().toISOString(),
      config: config,
      entries: entries.map(rawRecord),
      blobs: blobs.map(rawRecord)
    };
  }

  async function importRawState(snapshot) {
    if (!snapshot || snapshot.format !== 'afterglow-vault-snapshot' || snapshot.version !== 1) {
      throw new Error('INVALID_SNAPSHOT');
    }
    var config = snapshot.config;
    if (!config || !config.kdf || !config.kdf.wrappedKey || !config.recovery || !config.recovery.wrappedKey) {
      throw new Error('INVALID_SNAPSHOT');
    }
    if (!Array.isArray(snapshot.entries) || !Array.isArray(snapshot.blobs) || snapshot.entries.length > 5000 || snapshot.blobs.length > 20000) {
      throw new Error('INVALID_SNAPSHOT');
    }
    function parseRecord(r) {
      if (!r || typeof r.id !== 'string' || !/^[A-Za-z0-9_-]{1,120}$/.test(r.id) || typeof r.iv !== 'string' || typeof r.data !== 'string') {
        throw new Error('INVALID_SNAPSHOT');
      }
      try { return { id: r.id, iv: unb64(r.iv), data: unb64(r.data) }; }
      catch (e) { throw new Error('INVALID_SNAPSHOT'); }
    }
    var entries = snapshot.entries.map(parseRecord);
    var blobs = snapshot.blobs.map(parseRecord);
    var db = await openDB();
    var tx = db.transaction(['meta', 'entries', 'blobs'], 'readwrite');
    tx.objectStore('entries').clear();
    tx.objectStore('blobs').clear();
    entries.forEach(function (r) { tx.objectStore('entries').put(r, r.id); });
    blobs.forEach(function (r) { tx.objectStore('blobs').put(r, r.id); });
    tx.objectStore('meta').put(config, 'config');
    await txDone(tx);
    return { entries: entries.length, blobs: blobs.length };
  }

  async function wipeVault() {
    if (dbPromise) {
      try { (await dbPromise).close(); } catch (e) {}
      dbPromise = null;
    }
    await new Promise(function (resolve, reject) {
      var req = window.indexedDB.deleteDatabase(DB_NAME);
      req.onsuccess = function () { resolve(); };
      req.onerror = function () { reject(req.error || new Error('WIPE_FAILED')); };
      req.onblocked = function () { reject(new Error('WIPE_BLOCKED')); };
    });
  }

  async function storageEstimate() {
    if (navigator.storage && navigator.storage.estimate) return navigator.storage.estimate();
    return null;
  }

  /* 只验证主口令能否解开 config（不改变任何状态），用于设置里修改主口令前的旧口令确认。 */
  async function verifyPassphrase(passphrase) {
    var config = await getConfig();
    if (!config) return false;
    if (!passphrase) return false;
    try { await unwrapVaultKey(config.kdf, passphrase); return true; }
    catch (e) { return false; }
  }

  /* 申请持久化存储，尽量降低浏览器在磁盘吃紧时清掉密文库的风险。 */
  async function requestPersist() {
    try {
      if (!navigator.storage) return { supported: false, persisted: false };
      var persisted = navigator.storage.persisted ? await navigator.storage.persisted() : false;
      if (!persisted && navigator.storage.persist) persisted = await navigator.storage.persist();
      return { supported: true, persisted: !!persisted };
    } catch (e) {
      return { supported: false, persisted: false };
    }
  }

  async function storageStatus() {
    var est = null;
    try { est = await storageEstimate(); } catch (e) { est = null; }
    var persisted = false;
    try { persisted = !!(navigator.storage && navigator.storage.persisted && await navigator.storage.persisted()); } catch (e) {}
    return {
      usage: est && typeof est.usage === 'number' ? est.usage : 0,
      quota: est && typeof est.quota === 'number' ? est.quota : 0,
      persisted: persisted
    };
  }

  /* 明文导出（需先解锁拿到 vaultKey）：把所有记忆连同展示图/缩略图/语音解出来，
     返回可直接序列化成 JSON 的结构。只在用户明确确认后由调用方下载；本函数不落盘。 */
  async function exportPlainData(vaultKey) {
    if (!vaultKey) throw new Error('LOCKED');
    var entries = await loadEntries(vaultKey);
    var out = [];
    for (var i = 0; i < entries.length; i++) {
      var m = entries[i];
      var copy = JSON.parse(JSON.stringify(m));
      for (var j = 0; j < (m.photos || []).length; j++) {
        var p = m.photos[j];
        var cp = copy.photos[j];
        if (p.displayId) {
          try { cp.displayBase64 = b64(await readBlob(vaultKey, p.displayId)); cp.displayMime = p.mime || 'image/webp'; }
          catch (e) { cp.displayBase64 = ''; }
        }
        if (p.thumbId) {
          try { cp.thumbBase64 = b64(await readBlob(vaultKey, p.thumbId)); }
          catch (e) { cp.thumbBase64 = ''; }
        }
      }
      if (m.voice && m.voice.blobId) {
        try { copy.voiceBase64 = b64(await readBlob(vaultKey, m.voice.blobId)); copy.voiceMime = m.voice.mime || 'audio/webm'; }
        catch (e) { copy.voiceBase64 = ''; }
      }
      out.push(copy);
    }
    return {
      format: 'afterglow-plain-export',
      version: 1,
      exportedAt: new Date().toISOString(),
      warning: '这是未加密的明文备份，包含全部文字与照片。请妥善保管，用完即删。',
      entries: out
    };
  }

  window.AfterglowVault = {
    ITERATIONS: ITERATIONS,
    available: function () { return !!(window.crypto && window.crypto.subtle && window.indexedDB); },
    createVault: createVault,
    unlockVault: unlockVault,
    unlockWithRecovery: unlockWithRecovery,
    prepareRekey: prepareRekey,
    commitRekey: commitRekey,
    getConfig: getConfig,
    saveConfig: saveConfig,
    saveEntry: saveEntry,
    loadEntries: loadEntries,
    deleteEntry: deleteEntry,
    putBlob: putBlob,
    readBlob: readBlob,
    deleteBlob: deleteBlob,
    getSetting: getMeta,
    putSetting: putMeta,
    exportRawState: exportRawState,
    importRawState: importRawState,
    encryptBytes: encryptBytes,
    decryptBytes: decryptBytes,
    encodeBase64: b64,
    decodeBase64: unb64,
    randomId: randomId,
    normalizeRecovery: normalizeRecovery,
    wipeVault: wipeVault,
    storageEstimate: storageEstimate,
    verifyPassphrase: verifyPassphrase,
    requestPersist: requestPersist,
    storageStatus: storageStatus,
    exportPlainData: exportPlainData
  };
})();
