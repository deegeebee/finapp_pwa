// ── CSV als verschlüsselte ZIP-Datei (AES-256) ─────────────────────────────
// Nutzt zip.js (zip.min.js, lokal eingebunden, funktioniert offline).
// Verschlüsselung: WinZip-AES mit 256 Bit (nicht das unsichere „ZipCrypto“).
// Öffnen mit 7-Zip, Windows-Explorer ab Windows 11 23H2, unter Linux mit
// „7z x datei.zip“ oder dem Archivmanager (File Roller/Ark mit p7zip).
// Die CSV darin ist unverändert: Semikolon, Dezimalkomma, UTF-8 mit BOM.

const ZIP_MIN_PASSWORD = 8;
const zipToggleEl  = document.getElementById('exportZip');
const zipDialog    = document.getElementById('zipPwDialog');

/** Fragt zweimal nach dem ZIP-Passwort. Ergebnis: Passwort oder null (abgebrochen). */
function askZipPassword() {
  return new Promise(resolve => {
    const pw1 = document.getElementById('zipPw1');
    const pw2 = document.getElementById('zipPw2');
    const msg = document.getElementById('zipPwMsg');
    pw1.value = ''; pw2.value = ''; msg.textContent = '';
    const finish = val => {
      zipDialog.removeEventListener('cancel', onCancel);
      document.getElementById('zipPwForm').onsubmit = null;
      document.getElementById('zipPwCancel').onclick = null;
      if (zipDialog.open) zipDialog.close();
      pw1.value = ''; pw2.value = '';
      resolve(val);
    };
    const onCancel = ev => { ev.preventDefault(); finish(null); };
    zipDialog.addEventListener('cancel', onCancel);
    document.getElementById('zipPwCancel').onclick = () => finish(null);
    document.getElementById('zipPwForm').onsubmit = ev => {
      ev.preventDefault();
      if (pw1.value.length < ZIP_MIN_PASSWORD) { msg.textContent = 'Bitte mindestens ' + ZIP_MIN_PASSWORD + ' Zeichen.'; return; }
      if (pw1.value !== pw2.value)             { msg.textContent = 'Die beiden Passwörter sind nicht gleich.'; return; }
      finish(pw1.value);
    };
    zipDialog.showModal();
    pw1.focus();
  });
}

/** Packt die CSV (mit BOM) AES-256-verschlüsselt in eine ZIP-Datei. */
async function buildEncryptedZip(csv, csvFilename, password) {
  zip.configure({ useWebWorkers: false });
  const writer = new zip.ZipWriter(new zip.BlobWriter('application/zip'), {
    password,
    encryptionStrength: 3,   // 3 = AES-256
    zipCrypto: false,
  });
  await writer.add(csvFilename, new zip.TextReader('﻿' + csv));
  return writer.close();
}

const zipName = csvName => csvName.replace(/\.csv$/i, '') + '.zip';

/**
 * Exportiert die CSV – je nach Schalter als verschlüsselte ZIP oder wie bisher
 * als reine CSV. share=true: Teilen-Menü (Banner), sonst Download.
 * Ergebnis: true = exportiert, false = abgebrochen.
 */
async function exportCsvMaybeZip(csv, csvFilename, { share = false, title = '' } = {}) {
  if (!zipToggleEl.checked) {
    if (share) return shareOrDownloadCsv(csv, csvFilename, title);
    downloadCsv(csv, csvFilename);
    return true;
  }
  const password = await askZipPassword();
  if (password === null) return false;
  let blob;
  try {
    blob = await buildEncryptedZip(csv, csvFilename, password);
  } catch (err) {
    console.error('[finapp] ZIP-Verschlüsselung fehlgeschlagen:', err);
    toast('Verschlüsselte ZIP konnte nicht erstellt werden.', { error: true });
    return false;
  }
  if (share) return shareOrDownloadFile(blob, zipName(csvFilename), 'application/zip', title);
  downloadFile(blob, zipName(csvFilename), 'application/zip');
  return true;
}

function updateZipHint() {
  document.getElementById('exportZipHint').hidden = !zipToggleEl.checked;
  document.getElementById('exportConfirmBtn').textContent = zipToggleEl.checked ? '🔒 Verschlüsselt exportieren' : 'Exportieren';
}
zipToggleEl.addEventListener('change', updateZipHint);
updateZipHint();
