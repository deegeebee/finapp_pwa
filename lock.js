// ── Sperrbildschirm, Einrichtung und automatisches Sperren ─────────────────
// Ablauf beim Start:
//   • Tresor vorhanden → Sperrbildschirm (Fingerabdruck oder Passwort).
//   • Kein Tresor      → Einrichtung: Passwort festlegen; vorhandene
//                         unverschlüsselte Daten werden dabei verschlüsselt.
// Nach 2 Minuten ohne Benutzung (auch im Hintergrund) wird gesperrt: Schlüssel
// und Daten verschwinden aus dem Speicher, die Seite lädt neu.

const LOCK_AFTER_MS = 2 * 60 * 1000;
const MIN_PASSPHRASE = 8;

const lockScreenEl = document.getElementById('lockScreen');
const lockMsgEl    = document.getElementById('lockMsg');
const viewUnlock   = document.getElementById('lockUnlock');
const viewSetup    = document.getElementById('lockSetup');
const viewBioOffer = document.getElementById('lockBioOffer');

function showLockView(view) {
  [viewUnlock, viewSetup, viewBioOffer].forEach(v => { v.hidden = v !== view; });
  lockScreenEl.hidden = false;
  document.body.classList.add('locked');
}

function setLockMsg(text, isError = false) {
  lockMsgEl.textContent = text || '';
  lockMsgEl.classList.toggle('error', isError);
}

function setBusy(form, busy) {
  form.querySelectorAll('button, input').forEach(el => { el.disabled = busy; });
}

/** Nach erfolgreichem Entsperren/Einrichten: App anzeigen und starten. */
function enterApp() {
  lockScreenEl.hidden = true;
  document.body.classList.remove('locked');
  setLockMsg('');
  document.getElementById('unlockPw').value = '';
  lastActive = Date.now();
  startApp();
  renderSecurityCard();
}

/** Sperren: Speicher leeren und neu laden – so bleibt garantiert nichts Entschlüsseltes übrig. */
async function lockNow() {
  if (!Vault.isUnlocked()) return;
  await Vault.lock();
  document.body.classList.add('locked');   // sofort verbergen, noch vor dem Neuladen
  window.location.reload();
}

// ── Entsperren ──

function bioErrorText(err) {
  if (!err) return '';
  if (err.name === 'NotAllowedError') return 'Fingerabdruck abgebrochen. Erneut versuchen oder Passwort nutzen.';
  if (err.name === 'InvalidStateError' || err.name === 'NotFoundError') return 'Passkey nicht gefunden. Bitte mit Passwort entsperren.';
  return err.message || String(err);
}

let bioRunning = false;
async function tryBioUnlock() {
  if (bioRunning || Vault.isUnlocked()) return;
  bioRunning = true;
  setLockMsg('');
  try {
    await Vault.unlockWithBio();
    enterApp();
  } catch (err) {
    console.warn('[finapp] Fingerabdruck-Entsperren fehlgeschlagen:', err);
    setLockMsg(bioErrorText(err), err.name !== 'NotAllowedError');
  } finally {
    bioRunning = false;
  }
}

document.getElementById('bioUnlockBtn').addEventListener('click', tryBioUnlock);

document.getElementById('pwUnlockForm').addEventListener('submit', async ev => {
  ev.preventDefault();
  const form = ev.currentTarget;
  const pw = document.getElementById('unlockPw').value;
  if (!pw) return;
  setBusy(form, true);
  setLockMsg('Entsperre …');
  try {
    await Vault.unlockWithPassphrase(pw);
    enterApp();
  } catch (err) {
    setLockMsg(err.code === 'WRONG_PASSWORD' ? 'Falsches Passwort.' : 'Fehler: ' + err.message, true);
    document.getElementById('unlockPw').select();
  } finally {
    setBusy(form, false);
  }
});

// ── Einrichtung (erstes Mal bzw. Umstellung bestehender Daten) ──

/** Bisherige unverschlüsselte Daten dieser App aus localStorage. */
function plainAppData() {
  const map = new Map();
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(KEY_PREFIX) && !Vault.PLAIN_KEYS.has(k) && k !== Vault.VAULT_KEY) map.set(k, localStorage.getItem(k));
  }
  return map;
}

document.getElementById('setupPlainBackupBtn').addEventListener('click', async () => {
  const backup = { format: BACKUP_FORMAT, version: 1, createdAt: new Date().toISOString(), data: Object.fromEntries(plainAppData()) };
  await shareOrDownloadFile(JSON.stringify(backup, null, 2),
    'finapp-sicherung-unverschluesselt-' + toDateStr(new Date()) + '.json', 'application/json', 'Ausgaben-Tracker Sicherung');
});

viewSetup.addEventListener('submit', async ev => {
  ev.preventDefault();
  const pw1 = document.getElementById('setupPw').value;
  const pw2 = document.getElementById('setupPw2').value;
  if (pw1.length < MIN_PASSPHRASE) { setLockMsg('Bitte mindestens ' + MIN_PASSPHRASE + ' Zeichen.', true); return; }
  if (pw1 !== pw2)                 { setLockMsg('Die beiden Passwörter sind nicht gleich.', true); return; }
  if (!document.getElementById('setupAck').checked) { setLockMsg('Bitte den Hinweis zum vergessenen Passwort bestätigen.', true); return; }

  setBusy(viewSetup, true);
  setLockMsg('Verschlüssele …');
  try {
    const plain = plainAppData();
    await Vault.create(pw1, plain);
    // Erst jetzt, nach erfolgreicher Kontrolle, die unverschlüsselten Kopien löschen.
    plain.forEach((_, k) => localStorage.removeItem(k));
    document.getElementById('setupPw').value = '';
    document.getElementById('setupPw2').value = '';
    setLockMsg(plain.size ? 'Deine Daten sind jetzt verschlüsselt.' : 'Verschlüsselung eingerichtet.');
    if (Vault.bioAvailable()) showLockView(viewBioOffer);
    else enterApp();
  } catch (err) {
    console.error('[finapp] Einrichtung fehlgeschlagen:', err);
    setLockMsg('Einrichtung fehlgeschlagen, es wurde nichts gelöscht: ' + err.message, true);
  } finally {
    setBusy(viewSetup, false);
  }
});

/** Verständliche Meldung für Fehler beim Einrichten des Fingerabdrucks. */
function bioSetupErrorText(err) {
  if (err.code === 'NO_PRF') {
    return 'Der gewählte Passkey-Speicher kann daraus keinen Schlüssel ableiten (WebAuthn-PRF fehlt). ' +
      'Das ist z. B. bei manchen Passwort-Managern wie Proton Pass der Fall. ' +
      'Bitte erneut versuchen und beim Speichern des Passkeys „Google Passwortmanager“ wählen.';
  }
  if (err.name === 'NotAllowedError') {
    return 'Abgebrochen oder vom Gerät abgelehnt (NotAllowedError). Ist eine Displaysperre mit Fingerabdruck eingerichtet? ' +
      'Falls ein anderer Passwort-Manager angeboten wurde: „Google Passwortmanager“ wählen.';
  }
  if (err.name === 'NotReadableError') {
    return 'Android konnte den Passkey nicht speichern (NotReadableError, Fehler im Credential Manager). ' +
      'Bitte in den Android-Einstellungen unter „Passwörter, Passkeys & Konten“ (bzw. „Passwort-Manager/Autofill-Dienste“) ' +
      'Google als Anbieter aktivieren und erneut versuchen.';
  }
  if (err.name === 'InvalidStateError') return 'Für diese App gibt es auf dem Gerät schon einen Passkey (InvalidStateError).';
  if (err.name === 'NotSupportedError') return 'Dieses Gerät unterstützt solche Passkeys nicht (NotSupportedError).';
  if (err.name === 'SecurityError') return 'Sicherheitsfehler: Die App muss über https geöffnet sein (SecurityError).';
  return (err.message || String(err)) + (err.name && err.name !== 'Error' ? ' (' + err.name + ')' : '');
}

let lastBioError = '';
/** Rückfrage, bevor die schwächere Fingerabdruck-Sperre eingerichtet wird. */
async function confirmGateMode() {
  return confirm(
    'Dein Passkey kann keinen Schlüssel liefern. Stattdessen die einfache Fingerabdruck-Sperre einrichten?\n\n' +
    'Entsperren: App öffnen, Finger auflegen – fertig.\n\n' +
    'Aber schwächer: Der Entsperr-Schlüssel liegt dann in den Browserdaten auf diesem Handy. ' +
    'Andere Apps kommen nicht heran, aber wer die Daten des Handys auslesen kann (Root, USB-Debugging), ' +
    'braucht dein Passwort nicht. Das Passwort funktioniert weiterhin.');
}

async function setupBio() {
  try {
    const mode = await Vault.enableBio({ allowGate: confirmGateMode });
    lastBioError = '';
    return { ok: true, mode };
  } catch (err) {
    console.warn('[finapp] Fingerabdruck einrichten fehlgeschlagen:', err);
    lastBioError = 'Fingerabdruck nicht eingerichtet: ' + bioSetupErrorText(err) +
      (err.attempts && err.attempts.length ? ' [Details: ' + err.attempts.join(', ') + ']' : '');
    return { ok: false, msg: bioSetupErrorText(err) };
  }
}

document.getElementById('bioOfferYes').addEventListener('click', async ev => {
  const btn = ev.currentTarget;
  btn.disabled = true;
  const res = await setupBio();
  btn.disabled = false;
  if (res.ok) { enterApp(); toast('Fingerabdruck eingerichtet.'); }
  else setLockMsg(lastBioError + ' Du kannst es später in den Einstellungen erneut versuchen.', true);
});
document.getElementById('bioOfferNo').addEventListener('click', enterApp);

// ── Einstellungen: Sicherheit ──

function renderSecurityCard() {
  const has = Vault.hasBio();
  document.getElementById('bioStatus').textContent = !Vault.bioAvailable()
    ? 'Fingerabdruck: in diesem Browser nicht verfügbar.'
    : !has ? 'Fingerabdruck: nicht eingerichtet.'
    : Vault.bioMode() === 'gate'
      ? 'Fingerabdruck: eingerichtet (einfache Fingerabdruck-Sperre, Schlüssel liegt auf dem Gerät).'
      : 'Fingerabdruck: eingerichtet (Schlüssel aus dem Passkey).';
  document.getElementById('bioEnableBtn').hidden  = has || !Vault.bioAvailable();
  document.getElementById('bioDisableBtn').hidden = !has;
  // Fehler bleibt stehen (statt nur kurz als Hinweis), damit man ihn lesen kann.
  const errEl = document.getElementById('bioError');
  errEl.textContent = has ? '' : lastBioError;
  errEl.hidden = has || !lastBioError;
}

document.getElementById('bioEnableBtn').addEventListener('click', async ev => {
  const btn = ev.currentTarget;
  btn.disabled = true;
  const res = await setupBio();
  btn.disabled = false;
  renderSecurityCard();
  if (res.ok) toast('Fingerabdruck eingerichtet.');
  else toast('Fingerabdruck nicht eingerichtet, Details unter „Sicherheit“.', { error: true, duration: 5000 });
});

document.getElementById('bioDisableBtn').addEventListener('click', () => {
  Vault.disableBio();
  renderSecurityCard();
  toast('Fingerabdruck entfernt. Entsperren nur noch mit Passwort.', { duration: 5000 });
});

document.getElementById('changePwBtn').addEventListener('click', async () => {
  const oldPw = await askPassphrase('Passwort ändern', 'Bisheriges Passwort:');
  if (oldPw === null) return;
  const newPw = await askPassphrase('Passwort ändern', 'Neues Passwort (mindestens ' + MIN_PASSPHRASE + ' Zeichen):', { isNew: true });
  if (newPw === null) return;
  if (newPw.length < MIN_PASSPHRASE) { toast('Zu kurz: mindestens ' + MIN_PASSPHRASE + ' Zeichen.', { error: true }); return; }
  const newPw2 = await askPassphrase('Passwort ändern', 'Neues Passwort wiederholen:', { isNew: true });
  if (newPw2 === null) return;
  if (newPw !== newPw2) { toast('Die neuen Passwörter sind nicht gleich.', { error: true }); return; }
  try {
    await Vault.changePassphrase(oldPw, newPw);
    toast('Passwort geändert. Ältere Sicherungen brauchen weiterhin das alte Passwort.', { duration: 7000 });
  } catch (err) {
    toast(err.message, { error: true });
  }
});

document.getElementById('lockBtn').addEventListener('click', lockNow);
document.getElementById('lockNowBtn').addEventListener('click', lockNow);

// ── Passwort-Abfrage (statt prompt(), das das Passwort lesbar anzeigen würde) ──

const pwDialog = document.getElementById('pwDialog');

function askPassphrase(title, text, { isNew = false } = {}) {
  return new Promise(resolve => {
    const input = document.getElementById('pwDialogInput');
    document.getElementById('pwDialogTitle').textContent = title;
    document.getElementById('pwDialogText').textContent = text;
    input.value = '';
    input.autocomplete = isNew ? 'new-password' : 'current-password';
    const done = val => {
      pwDialog.removeEventListener('cancel', onCancel);
      document.getElementById('pwDialogForm').onsubmit = null;
      document.getElementById('pwDialogCancel').onclick = null;
      if (pwDialog.open) pwDialog.close();
      input.value = '';
      resolve(val);
    };
    // Zurück-Taste/Escape. Bewusst nicht das 'close'-Ereignis: das kommt
    // verzögert und würde sonst die nächste Abfrage gleich wieder beenden.
    const onCancel = ev => { ev.preventDefault(); done(null); };
    pwDialog.addEventListener('cancel', onCancel);
    document.getElementById('pwDialogForm').onsubmit = ev => { ev.preventDefault(); done(input.value); };
    document.getElementById('pwDialogCancel').onclick = () => done(null);
    pwDialog.showModal();
    input.focus();
  });
}

// ── Automatisch sperren nach 2 Minuten ohne Benutzung ──

let lastActive = Date.now();
['pointerdown', 'keydown', 'input', 'scroll', 'touchstart'].forEach(type =>
  window.addEventListener(type, () => { lastActive = Date.now(); }, { passive: true, capture: true }));

function checkAutoLock() {
  if (Vault.isUnlocked() && Date.now() - lastActive >= LOCK_AFTER_MS) lockNow();
}
setInterval(checkAutoLock, 5000);

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    // Die 2 Minuten zählen ab dem Verlassen der App.
    if (Vault.isUnlocked()) lastActive = Date.now();
  } else {
    checkAutoLock();
    if (!Vault.isUnlocked() && !viewUnlock.hidden && Vault.hasBio() && !autoBioTried) { autoBioTried = true; tryBioUnlock(); }
  }
});

window.addEventListener('finapp:persist-error', () => {
  toast('Speichern fehlgeschlagen! Bitte eine Sicherung erstellen.', { error: true, duration: 10000 });
});

// ── Start ──

let autoBioTried = false;
(function initLock() {
  if (Vault.exists()) {
    showLockView(viewUnlock);
    document.getElementById('bioUnlockBtn').hidden = !Vault.hasBio();
    document.getElementById('unlockPwLabel').firstChild.textContent = Vault.hasBio() ? 'Oder mit Passwort ' : 'Passwort ';
    // Fingerabdruck-Abfrage gleich anbieten, wenn die App sichtbar ist.
    if (Vault.hasBio() && document.visibilityState === 'visible') { autoBioTried = true; tryBioUnlock(); }
  } else {
    const hasData = plainAppData().size > 0;
    document.getElementById('setupIntro').textContent = hasData
      ? 'Deine bisherigen Daten werden jetzt verschlüsselt. Lege dazu ein Passwort fest.'
      : 'Lege ein Passwort fest. Damit werden alle Daten auf diesem Gerät verschlüsselt.';
    document.getElementById('setupPlainBackupBtn').hidden = !hasData;
    showLockView(viewSetup);
  }
})();
