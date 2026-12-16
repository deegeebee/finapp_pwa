// ── Verschlüsselter Datentresor ────────────────────────────────────────────
// Alle Daten der App liegen verschlüsselt in EINEM localStorage-Key
// (VAULT_KEY). Entschlüsselt existieren sie nur im Arbeitsspeicher, solange
// die App entsperrt ist.
//
// Aufbau:
//   • Datenschlüssel (DEK): zufälliger AES-256-GCM-Schlüssel, verschlüsselt
//     die eigentlichen Daten.
//   • Der DEK wird „eingepackt“ (verschlüsselt) abgelegt:
//       – mit einem Schlüssel aus dem Passwort (PBKDF2-SHA256, 600 000
//         Runden, zufälliges Salz) → funktioniert immer;
//       – optional mit einem Schlüssel aus dem Fingerabdruck-Passkey
//         (WebAuthn-Erweiterung „PRF“ + HKDF).
//       – Ersatz, wenn der Passkey-Anbieter kein PRF kann („Fingerabdruck-
//         Sperre“): mit einem nicht exportierbaren Geräteschlüssel in
//         IndexedDB; den gibt die App erst nach erfolgreicher Android-
//         Fingerabdruckprüfung (WebAuthn, userVerification) frei. Schwächer:
//         Wer die Browserdaten des Handys auslesen kann (Root/USB-Debugging),
//         braucht kein Passwort.
//   • Passwort ändern oder Fingerabdruck an/aus packt nur den DEK neu ein,
//     die Daten selbst bleiben unverändert.
//
// Ohne Passwort UND ohne Passkey sind die Daten nicht wiederherstellbar.

const Vault = (() => {
  const PREFIX     = 'finapp:';
  const VAULT_KEY  = PREFIX + 'vault_v1';
  // Diese Keys bleiben unverschlüsselt: das Theme wird schon vor dem Entsperren
  // gebraucht, die Migrationsmarke enthält keine Daten.
  const PLAIN_KEYS = new Set([PREFIX + 'theme', PREFIX + 'migrated_v1']);
  const PBKDF2_ITERATIONS = 600000;   // Empfehlung OWASP 2023 für PBKDF2-SHA256
  const enc = new TextEncoder();
  const dec = new TextDecoder();

  let dek = null;          // CryptoKey, nur im entsperrten Zustand
  let cache = null;        // Map<string,string> der entschlüsselten Daten
  let writing = null;      // laufender Schreibvorgang (Promise)
  let dirty = false;       // während des Schreibens weitere Änderung?

  // ── Kleine Helfer ──
  const rand = n => crypto.getRandomValues(new Uint8Array(n));
  function b64(buf) {
    const bytes = new Uint8Array(buf);
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s);
  }
  function unb64(str) {
    const s = atob(str);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  const b64url = buf => b64(buf).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

  function readVault() {
    const raw = localStorage.getItem(VAULT_KEY);
    if (!raw) return null;
    try { return JSON.parse(raw); } catch { return null; }
  }
  function writeVault(v) {
    localStorage.setItem(VAULT_KEY, JSON.stringify(v));
  }

  async function aesEncrypt(key, bytes, aad) {
    const iv = rand(12);
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, key, bytes);
    return { iv: b64(iv), ct: b64(ct) };
  }
  async function aesDecrypt(key, box, aad) {
    return new Uint8Array(await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: unb64(box.iv), additionalData: enc.encode(aad) }, key, unb64(box.ct)));
  }

  // ── Schlüsselableitung ──
  async function passphraseKek(passphrase, kdf) {
    const base = await crypto.subtle.importKey('raw', enc.encode(passphrase.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', salt: unb64(kdf.salt), iterations: kdf.iterations },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function prfKek(prfOutput) {
    const base = await crypto.subtle.importKey('raw', prfOutput, 'HKDF', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: enc.encode('finapp-bio-kek-v1') },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  const newKdf = () => ({ alg: 'PBKDF2-SHA256', iterations: PBKDF2_ITERATIONS, salt: b64(rand(16)) });

  // DEK ein-/auspacken. Der DEK bleibt im Speicher exportierbar, damit er für
  // Fingerabdruck/Passwortwechsel neu eingepackt werden kann – er verlässt den
  // Speicher aber nie unverschlüsselt.
  async function wrapDek(kek, key) {
    const raw = await crypto.subtle.exportKey('raw', key);
    return aesEncrypt(kek, raw, 'finapp:dek');
  }
  async function unwrapDek(kek, box) {
    const raw = await aesDecrypt(kek, box, 'finapp:dek');
    return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
  }

  async function encryptMap(key, map) {
    return aesEncrypt(key, enc.encode(JSON.stringify(Object.fromEntries(map))), 'finapp:data');
  }
  async function decryptMap(key, box) {
    const obj = JSON.parse(dec.decode(await aesDecrypt(key, box, 'finapp:data')));
    return new Map(Object.entries(obj));
  }

  // ── Speichern: jede Änderung wird sofort verschlüsselt geschrieben ──
  function persist() {
    if (!dek) return Promise.resolve();
    if (writing) { dirty = true; return writing; }
    writing = (async () => {
      try {
        do {
          dirty = false;
          const box = await encryptMap(dek, cache);
          const v = readVault();
          v.data = box;
          writeVault(v);
        } while (dirty && dek);
      } catch (err) {
        console.error('[finapp] Verschlüsseltes Speichern fehlgeschlagen:', err);
        window.dispatchEvent(new CustomEvent('finapp:persist-error', { detail: err }));
      } finally {
        writing = null;
      }
    })();
    return writing;
  }

  async function finishUnlock(key) {
    const v = readVault();
    cache = await decryptMap(key, v.data);
    dek = key;
  }

  // ── WebAuthn / Fingerabdruck ──
  function bioAvailable() {
    return !!(window.PublicKeyCredential && navigator.credentials && window.isSecureContext);
  }

  /**
   * Fingerabdruck-Abfrage über den Passkey. Ergebnis: { prf, verified }.
   * prf = PRF-Geheimnis oder null; verified = Gerät meldet erfolgreiche
   * Nutzerprüfung (Fingerabdruck/PIN, UV-Bit in authenticatorData).
   */
  async function assertPasskey(credId, prfSalt) {
    const cred = await navigator.credentials.get({
      publicKey: {
        challenge: rand(32),            // ohne Server: Sicherheit kommt aus dem PRF-Geheimnis
        rpId: location.hostname,
        allowCredentials: [{ type: 'public-key', id: unb64(credId), transports: ['internal', 'hybrid'] }],
        userVerification: 'required',
        timeout: 60000,
        ...(prfSalt ? { extensions: { prf: { eval: { first: unb64(prfSalt) } } } } : {}),
      },
    });
    const res = cred.getClientExtensionResults();
    const out = res && res.prf && res.prf.results && res.prf.results.first;
    const authData = new Uint8Array(cred.response.authenticatorData);
    return { prf: out ? new Uint8Array(out) : null, verified: authData.length > 32 && (authData[32] & 0x04) !== 0 };
  }

  async function prfAssert(credId, prfSalt) {
    const { prf } = await assertPasskey(credId, prfSalt);
    if (!prf) throw Object.assign(new Error('Dieses Gerät liefert keinen Schlüssel aus dem Fingerabdruck (PRF wird nicht unterstützt).'), { code: 'NO_PRF' });
    return prf;
  }

  // ── Geräteschlüssel für die Fingerabdruck-Sperre (IndexedDB) ──
  // Nicht exportierbarer CryptoKey: JavaScript kann ihn benutzen, aber nicht auslesen.
  const IDB_NAME = 'finapp-keystore', IDB_STORE = 'keys', GATE_KEY_ID = 'gate-key-v1';
  function idb(mode, fn) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open(IDB_NAME, 1);
      open.onupgradeneeded = () => open.result.createObjectStore(IDB_STORE);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction(IDB_STORE, mode);
        const req = fn(tx.objectStore(IDB_STORE));
        tx.oncomplete = () => { db.close(); resolve(req && req.result); };
        tx.onerror = () => { db.close(); reject(tx.error); };
      };
    });
  }
  const gateKeyGet = () => idb('readonly', st => st.get(GATE_KEY_ID));
  const gateKeyPut = key => idb('readwrite', st => st.put(key, GATE_KEY_ID));
  const gateKeyDel = () => idb('readwrite', st => st.delete(GATE_KEY_ID));

  // ── Öffentliche Schnittstelle ──
  return {
    VAULT_KEY, PLAIN_KEYS,

    exists: () => !!readVault(),
    isUnlocked: () => !!dek,
    hasBio: () => { const v = readVault(); return !!(v && v.bio); },
    /** 'prf' (volle Stärke), 'gate' (Fingerabdruck-Sperre) oder null */
    bioMode: () => { const v = readVault(); return v && v.bio ? (v.bio.mode || 'prf') : null; },
    bioAvailable,

    /** Legt den Tresor an. initialMap: bisherige (unverschlüsselte) Daten. */
    async create(passphrase, initialMap) {
      const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
      const kdf = newKdf();
      const kek = await passphraseKek(passphrase, kdf);
      const v = { v: 1, kdf, pw: await wrapDek(kek, key), bio: null, data: await encryptMap(key, initialMap) };
      writeVault(v);
      // Kontrolle: frisch gelesen mit dem Passwort entschlüsseln und vergleichen,
      // bevor irgendetwas Unverschlüsseltes gelöscht wird.
      const check = await decryptMap(await unwrapDek(await passphraseKek(passphrase, readVault().kdf), readVault().pw), readVault().data);
      const same = check.size === initialMap.size && [...initialMap].every(([k, val]) => check.get(k) === val);
      if (!same) { localStorage.removeItem(VAULT_KEY); throw new Error('Kontrolle der Verschlüsselung fehlgeschlagen.'); }
      dek = key;
      cache = new Map(initialMap);
    },

    async unlockWithPassphrase(passphrase) {
      const v = readVault();
      let key;
      try { key = await unwrapDek(await passphraseKek(passphrase, v.kdf), v.pw); }
      catch { throw Object.assign(new Error('Falsches Passwort.'), { code: 'WRONG_PASSWORD' }); }
      await finishUnlock(key);
    },

    async unlockWithBio() {
      const v = readVault();
      if (!v || !v.bio) throw new Error('Kein Fingerabdruck eingerichtet.');
      if (v.bio.mode === 'gate') {
        const { verified } = await assertPasskey(v.bio.credId, null);
        if (!verified) throw new Error('Fingerabdruck wurde nicht bestätigt.');
        const gateKey = await gateKeyGet();
        if (!gateKey) throw Object.assign(new Error('Geräteschlüssel fehlt. Bitte mit Passwort entsperren und Fingerabdruck neu einrichten.'), { code: 'BIO_MISMATCH' });
        let key;
        try { key = await unwrapDek(gateKey, v.bio); }
        catch { throw Object.assign(new Error('Der Fingerabdruck-Schlüssel passt nicht mehr. Bitte mit Passwort entsperren und Fingerabdruck neu einrichten.'), { code: 'BIO_MISMATCH' }); }
        await finishUnlock(key);
        return;
      }
      const prf = await prfAssert(v.bio.credId, v.bio.prfSalt);
      let key;
      try { key = await unwrapDek(await prfKek(prf), v.bio); }
      catch { throw Object.assign(new Error('Der Fingerabdruck-Schlüssel passt nicht mehr. Bitte mit Passwort entsperren und Fingerabdruck neu einrichten.'), { code: 'BIO_MISMATCH' }); }
      await finishUnlock(key);
    },

    /**
     * Richtet Fingerabdruck-Entsperren ein (zwei Abfragen auf manchen Geräten).
     * allowGate: async () => boolean – wird gefragt, wenn der Passkey kein PRF
     * kann; true = schwächere Fingerabdruck-Sperre einrichten.
     */
    async enableBio({ allowGate } = {}) {
      if (!dek) throw new Error('Gesperrt.');
      if (!bioAvailable()) throw new Error('Dieser Browser unterstützt keine Passkeys.');
      const prfSalt = rand(32);
      // Android-Passkey-Anbieter reagieren unterschiedlich auf die Optionen; bei
      // einem Fehler im Credential Manager (NotReadableError u. ä.) mit
      // einfacheren Optionen erneut versuchen. Abbruch durch den Nutzer
      // (NotAllowedError) wird nicht wiederholt.
      // PRF wird beim Anlegen nur angefragt, nicht ausgewertet – das Ergebnis
      // holt die anschließende Anmeldung (prfAssert); das vertragen mehr Anbieter.
      // Manche Anbieter lehnen schon die bloße PRF-Anfrage ab; deshalb auch ohne
      // Erweiterung versuchen – ob PRF geht, zeigt dann die Anmeldung danach.
      const attempts = [
        { sel: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'required' }, ext: { prf: {} } },
        { sel: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'required' }, ext: {} },
        { sel: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' }, ext: {} },
        { sel: { userVerification: 'required', residentKey: 'discouraged' }, ext: {} },
      ];
      const RETRY = new Set(['NotReadableError', 'UnknownError', 'NotSupportedError', 'ConstraintError']);
      const tried = [];   // Diagnose: welcher Versuch woran scheiterte
      let cred = null, lastErr = null;
      for (const { sel: authenticatorSelection, ext: extensions } of attempts) {
        try {
          cred = await navigator.credentials.create({
            publicKey: {
              rp: { name: 'Ausgaben-Tracker', id: location.hostname },
              user: { id: rand(16), name: 'Ausgaben-Tracker (Entsperren)', displayName: 'Ausgaben-Tracker' },
              challenge: rand(32),
              pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
              authenticatorSelection,
              timeout: 60000,
              extensions,
            },
          });
          break;
        } catch (err) {
          lastErr = err;
          tried.push((tried.length + 1) + ': ' + err.name);
          console.warn('[finapp] Passkey anlegen fehlgeschlagen mit', authenticatorSelection, extensions, err);
          if (!RETRY.has(err.name)) { err.attempts = tried; throw err; }
        }
      }
      if (!cred) { lastErr.attempts = tried; throw lastErr; }
      tried.push((tried.length + 1) + ': angelegt' + (cred.authenticatorAttachment ? ' (' + cred.authenticatorAttachment + ')' : ''));
      const withTried = err => { err.attempts = tried; return err; };
      const credId = b64(cred.rawId);
      const ext = cred.getClientExtensionResults();
      // Passkey wurde angelegt, taugt aber nicht: beim Passwort-Manager wieder abmelden.
      const discard = () => {
        try {
          if (PublicKeyCredential.signalUnknownCredential) {
            PublicKeyCredential.signalUnknownCredential({ rpId: location.hostname, credentialId: b64url(cred.rawId) }).catch(() => {});
          }
        } catch { /* optional */ }
      };
      // Manche Geräte (u. a. Android) liefern das PRF-Ergebnis erst beim Anmelden.
      let prf = ext.prf && ext.prf.results && ext.prf.results.first ? new Uint8Array(ext.prf.results.first) : null;
      let verified = false;
      if (!prf && !(ext.prf && ext.prf.enabled === false)) {
        try { ({ prf, verified } = await assertPasskey(credId, b64(prfSalt))); }
        catch (err) { discard(); throw withTried(err); }
      }
      if (prf) {
        const box = await wrapDek(await prfKek(prf), dek);
        const v = readVault();
        v.bio = { mode: 'prf', credId, prfSalt: b64(prfSalt), iv: box.iv, ct: box.ct, createdAt: new Date().toISOString() };
        writeVault(v);
        return 'prf';
      }

      // Kein PRF: auf Wunsch die Fingerabdruck-Sperre einrichten.
      if (!allowGate || !(await allowGate())) {
        discard();
        throw withTried(Object.assign(new Error('NO_PRF'), { code: 'NO_PRF' }));
      }
      if (!verified) {
        try { ({ verified } = await assertPasskey(credId, null)); }
        catch (err) { discard(); throw withTried(err); }
      }
      if (!verified) { discard(); throw withTried(new Error('Das Gerät hat den Fingerabdruck nicht bestätigt.')); }
      const gateKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      await gateKeyPut(gateKey);
      const box = await wrapDek(gateKey, dek);
      const v = readVault();
      v.bio = { mode: 'gate', credId, iv: box.iv, ct: box.ct, createdAt: new Date().toISOString() };
      writeVault(v);
      return 'gate';
    },

    disableBio() {
      const v = readVault();
      if (!v || !v.bio) return;
      const credId = v.bio.credId;
      const wasGate = v.bio.mode === 'gate';
      v.bio = null;
      writeVault(v);
      if (wasGate) gateKeyDel().catch(() => {});
      // Passwort-Manager bitten, den nicht mehr gebrauchten Passkey zu entfernen (Chrome ≥ 132).
      try {
        if (PublicKeyCredential.signalUnknownCredential) {
          PublicKeyCredential.signalUnknownCredential({ rpId: location.hostname, credentialId: b64url(unb64(credId)) }).catch(() => {});
        }
      } catch { /* optional */ }
    },

    async changePassphrase(oldPass, newPass) {
      const v = readVault();
      try { await unwrapDek(await passphraseKek(oldPass, v.kdf), v.pw); }
      catch { throw Object.assign(new Error('Das bisherige Passwort stimmt nicht.'), { code: 'WRONG_PASSWORD' }); }
      const kdf = newKdf();
      v.kdf = kdf;
      v.pw = await wrapDek(await passphraseKek(newPass, kdf), dek);
      writeVault(v);
    },

    /** Sperrt: Schlüssel und entschlüsselte Daten aus dem Speicher entfernen. */
    async lock() {
      if (writing) await writing;
      dek = null;
      cache = null;
    },

    /** Verschlüsselte Sicherung: gleiche Daten-Verschlüsselung, DEK mit dem Passwort eingepackt. */
    async encryptBackup(dataObj) {
      if (!dek) throw new Error('Gesperrt.');
      const v = readVault();
      return {
        kdf: v.kdf,
        pw: v.pw,
        data: await aesEncrypt(dek, enc.encode(JSON.stringify(dataObj)), 'finapp:backup'),
      };
    },

    async decryptBackup(backup, passphrase) {
      let key;
      try { key = await unwrapDek(await passphraseKek(passphrase, backup.kdf), backup.pw); }
      catch { throw Object.assign(new Error('Falsches Passwort für diese Sicherung.'), { code: 'WRONG_PASSWORD' }); }
      return JSON.parse(dec.decode(await aesDecrypt(key, backup.data, 'finapp:backup')));
    },

    flush: () => writing || Promise.resolve(),

    // Synchroner Zugriff wie localStorage – nur im entsperrten Zustand.
    store: {
      getItem(k) {
        if (PLAIN_KEYS.has(k)) return localStorage.getItem(k);
        if (!cache) throw new Error('[finapp] Zugriff auf Daten im gesperrten Zustand.');
        return cache.has(k) ? cache.get(k) : null;
      },
      setItem(k, val) {
        if (PLAIN_KEYS.has(k)) { localStorage.setItem(k, val); return; }
        if (!cache) throw new Error('[finapp] Zugriff auf Daten im gesperrten Zustand.');
        cache.set(k, String(val));
        persist();
      },
      removeItem(k) {
        if (PLAIN_KEYS.has(k)) { localStorage.removeItem(k); return; }
        if (!cache) throw new Error('[finapp] Zugriff auf Daten im gesperrten Zustand.');
        if (cache.delete(k)) persist();
      },
      /** Alle App-Keys (verschlüsselte + unverschlüsselte, ohne den Tresor selbst). */
      keys() {
        const ks = cache ? [...cache.keys()] : [];
        PLAIN_KEYS.forEach(k => { if (localStorage.getItem(k) !== null) ks.push(k); });
        return ks;
      },
    },
  };
})();

const store = Vault.store;
