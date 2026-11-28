// Panneau « Partager avec le téléphone » du Mac (T43) : activer ou arrêter le partage par le Wi-Fi, afficher l'adresse du Mac, oublier les
// téléphones associés ; T44 : accepter ou non les jeux envoyés par les téléphones (éteint par défaut) ; T51 : choisir ou changer le mot de passe
// des téléphones (remplace le code à 6 chiffres) et signaler qu'un appareil du Wi-Fi a refusé le certificat du Mac.
// T57 (demande de Hicham du 2026-11-28 : « Ce n'est pas clair, il faut ajouter un bouton ON/Off ») : interrupteur en haut, état « En marche » /
// « Arrêté » ; adresse, mot de passe, étapes numérotées et options seulement en marche ; certificat (une seule fois, Android) dans un encadré.
// Ouvert depuis le panneau « Dossiers des jeux ». Client de l'API locale `api/sync` (sync-api.mjs).
// Dépend de ui/dialog.js et ui/dom.js. `fetchFn` injectable (tests). Textes en français.
// INVARIANT : comme toute boîte (dialog.js), le panneau ne lit jamais clavier ni manette ; l'hôte lui transmet les actions. Le champ du mot de
//   passe est un vrai champ (saisie au clavier du Mac) ; le bouton « Choisir le mot de passe » lit sa valeur.
import { el, clear } from './dom.js';
import { createDialog } from './dialog.js';
import { createPasswordToggle } from './password-toggle.js';
import { encodeQr, qrSvg } from '../qr-code.js';

const UNREACHABLE = 'Impossible de joindre Clone90. Le serveur est-il toujours lancé ?';
/** Ce qui est ouvert au réseau, dit avant le premier clic (sécurité, décision de Hicham du 2026-11-15). T57 : texte raccourci. */
export const SYNC_INFO = 'Le partage ouvre ce Mac au Wi-Fi de la maison, en lecture seule : seul un téléphone qui connaît le mot de passe peut copier vos jeux, '
  + 'pochettes, logos et BIOS. Rien n\'est modifié ni effacé sur le Mac. Avec « Accepter les jeux du téléphone », un téléphone associé peut aussi AJOUTER ses jeux, '
  + 'BIOS et pochettes sur ce Mac, sans jamais remplacer un fichier. Le partage reste allumé aux prochains lancements de Clone90, jusqu\'à ce que vous l\'éteigniez.';
/** Libellés des boutons, dans l'ordre. T57 : `share` = interrupteur ON/OFF (role="switch"). */
export const SYNC_BUTTONS = { share: 'Partage avec le téléphone', password: 'Choisir le mot de passe', changePassword: 'Changer le mot de passe',
  uploadsOn: 'Accepter les jeux du téléphone', uploadsOff: 'Ne plus accepter les jeux du téléphone', forget: 'Oublier les téléphones associés',
  forgetConfirm: 'Oui, oublier les téléphones', forgetCancel: 'Annuler', close: 'Fermer' };
/** T57 : ce que fait « Oublier les téléphones associés », demandé avant (Hicham l'avait touché par erreur le 2026-11-28, sans pouvoir annuler). */
export const FORGET_CONFIRM_TEXT = 'Oublier les téléphones associés ? Ils ne pourront plus se synchroniser : sur chaque téléphone, il faudra « Rechercher le Mac » '
  + 'et ressaisir le mot de passe. Les jeux déjà copiés restent sur les téléphones. Rien n\'est effacé sur ce Mac.';
/** T57 : état de l'interrupteur. */
export const SYNC_STATE_LABELS = Object.freeze({ on: 'En marche', off: 'Arrêté' });
/** T51 : id du champ du mot de passe. */
export const SYNC_PASSWORD_ID = 'sync-password';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStatus = (b) => isObject(b) && typeof b.enabled === 'boolean' && typeof b.running === 'boolean' && Array.isArray(b.addresses);

/** État du partage (GET api/sync). @returns {Promise<object|null>} null si l'API ne répond pas (GitHub Pages, téléphone) */
export async function fetchSyncStatus(fetchFn = globalThis.fetch) {
  try {
    const res = await fetchFn('api/sync', { cache: 'no-store' });
    const body = res.ok ? await res.json() : null;
    return isStatus(body) ? body : null;
  } catch {
    return null;
  }
}

/**
 * Demande une action (POST api/sync/<action>, corps `{}`, ou `{password}` pour 'password').
 * @param {'enable'|'disable'|'password'|'forget'|'uploads-on'|'uploads-off'} action
 * @param {typeof fetch} [fetchFn] @param {object} [body] corps JSON (T51 : `{password}`)
 * @returns {Promise<{status?: object, message?: string}>} ne lève jamais
 */
export async function requestSyncAction(action, fetchFn = globalThis.fetch, body = {}) {
  try {
    const res = await fetchFn(`api/sync/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Clone90': '1' }, body: JSON.stringify(body) });
    const answer = await res.json().catch(() => null);
    return { status: isStatus(answer) ? answer : undefined, message: res.ok ? undefined : (answer?.message ?? 'La demande a été refusée.') };
  } catch {
    return { message: UNREACHABLE };
  }
}

/**
 * Textes à afficher pour un état (pur). T57 : interrupteur En marche / Arrêté ; adresse, mot de passe et étapes seulement en marche ;
 * étape du certificat (une seule fois, Android) à part.
 * @param {object|null} status
 * T57 : `qr` = lien du QR code du partage (Clone90 sur le téléphone + adresse du Mac + code à usage unique), en marche seulement.
 * @returns {{on: boolean, stateLabel: string, state: string, addresses: string[], qr: string|null, password: string, certWarning: string|null, devices: string, uploads: string,
 *   error: string|null, steps: string[], certSteps: string[]}}
 */
export function describeSyncStatus(status) {
  const empty = { on: false, stateLabel: SYNC_STATE_LABELS.off, addresses: [], qr: null, password: '', certWarning: null, devices: '', uploads: '', error: null, steps: [], certSteps: [] };
  if (!status) return { ...empty, state: UNREACHABLE };
  if (!status.running) {
    return { ...empty, error: status.error ?? null,
      state: 'Rien n\'est ouvert au réseau. Allumez le partage pour copier les jeux de ce Mac sur votre téléphone Android, par le Wi-Fi.' };
  }
  const n = status.devices ?? 0;
  const first = status.addresses[0] ?? 'l\'adresse ci-dessus';
  return {
    on: true,
    stateLabel: SYNC_STATE_LABELS.on,
    state: 'Le Mac est visible sur le Wi-Fi, pour les téléphones qui ont le mot de passe.',
    addresses: status.addresses,
    qr: typeof status.qr?.link === 'string' ? status.qr.link : null,
    password: status.hasPassword
      ? '✓ Mot de passe choisi. Le changer oublie les téléphones associés.'
      : 'Choisissez un mot de passe (6 caractères au moins) : c\'est la seule chose à saisir sur le téléphone.',
    certWarning: status.certRejected
      ? `Un téléphone (${status.certRejected}) a refusé le certificat de ce Mac : installez-le sur ce téléphone (encadré « Une seule fois » ci-dessous).`
      : null,
    devices: n === 0 ? 'Aucun téléphone associé.' : `${n} téléphone${n > 1 ? 's' : ''} associé${n > 1 ? 's' : ''}.`,
    uploads: status.acceptUploads === true
      ? 'Ce Mac accepte les jeux, BIOS et pochettes envoyés par les téléphones associés (sans jamais remplacer un fichier).'
      : 'Ce Mac n\'accepte pas les jeux des téléphones.',
    error: status.error ?? null,
    steps: [
      `1. Mot de passe : ${status.hasPassword ? 'fait.' : 'à choisir ci-dessous.'}`,
      '2. Sur le téléphone : scannez le QR code avec l\'appareil photo. Ou dans Clone90 : « Mes fichiers », « Synchroniser avec le Mac », « Rechercher le Mac ».',
      '3. Quand le Mac est trouvé : « Associer » (avec le QR code, ou le mot de passe), puis « Synchroniser maintenant ».',
    ],
    certSteps: [
      `Sur le téléphone, ouvrez ${first} dans Chrome. Si Chrome avertit : « Paramètres avancés », puis « Continuer ».`,
      'Touchez « Télécharger le certificat ».',
      'Paramètres d\'Android : cherchez « certificat », choisissez « Certificat CA », puis clone90-ca.crt.',
    ],
  };
}

/**
 * Crée le panneau. @param {{fetchFn?: typeof fetch, initial?: object|null}} [options] @param {Document} [doc]
 * T57 : boutons dans l'ordre de navigation [interrupteur, mot de passe, accepter les jeux, oublier, fermer] ; seuls l'interrupteur et
 * « Fermer » restent quand le partage est arrêté.
 * @returns {ReturnType<typeof createDialog> & {passwordInput: HTMLInputElement}}
 */
export function createSyncPanel({ fetchFn = globalThis.fetch, initial = null } = {}, doc = globalThis.document) {
  let status = initial;
  let busy = false;
  let confirmingForget = false; // T57 : « Oublier les téléphones associés » touché une fois, en attente de confirmation
  const switchHost = el('div', { class: 'sync-switch-row' }, [], doc);
  const stateBadge = el('span', { class: 'sync-state' }, [], doc);
  const body = el('div', { class: 'sync-status', attrs: { role: 'status', 'aria-live': 'polite' } }, [], doc);
  const passwordInput = el('input', { class: 'link-input', attrs: { id: SYNC_PASSWORD_ID, type: 'password', autocomplete: 'new-password', minlength: '6',
    maxlength: '128', spellcheck: 'false', placeholder: '6 caractères au moins' } }, [], doc);
  const passwordHost = el('div', { class: 'link-row' }, [passwordInput, createPasswordToggle(passwordInput, { controls: SYNC_PASSWORD_ID }, doc)], doc);
  const passwordField = el('div', { class: 'link-form sync-password-field' }, [
    el('label', { class: 'link-label', text: 'Mot de passe des téléphones', attrs: { for: SYNC_PASSWORD_ID } }, [], doc), passwordHost], doc);
  const steps = el('div', { class: 'sync-on-only' }, [], doc);
  const options = el('div', { class: 'sync-on-only' }, [], doc);
  const dialog = createDialog({
    title: 'Partager avec le téléphone',
    content: [switchHost, body, passwordField, steps, options, el('p', { class: 'dialog-message muted', text: SYNC_INFO, attrs: { id: 'sync-info' } }, [], doc)],
    buttons: [{ label: SYNC_BUTTONS.share, host: switchHost }, { label: SYNC_BUTTONS.password, host: passwordHost }, { label: SYNC_BUTTONS.uploadsOn, secondary: true },
      { label: SYNC_BUTTONS.forget, secondary: true }, { label: SYNC_BUTTONS.forgetCancel }, { label: SYNC_BUTTONS.close, secondary: true }],
    vertical: true,
    boxClass: 'is-wide',
    describedBy: 'sync-info',
    onPress: (index, { close }) => {
      if (index === 5) { close(true); return; }
      if (busy) return;
      // T57 : « Oublier » demande une confirmation ; tout autre bouton l'annule. Focus sur « Annuler ».
      if (index === 3 && !confirmingForget) { if (status?.devices > 0) { confirmingForget = true; render(); dialog.focusButton(4); } return; }
      const confirmed = index === 3 && confirmingForget;
      const wasConfirming = confirmingForget;
      confirmingForget = false;
      if (index === 4) { render(); dialog.focusButton(3); return; }
      if (wasConfirming && !confirmed) render();
      if (index === 0) act(status?.running ? 'disable' : 'enable');
      else if (index === 1) choosePassword();
      else if (index === 2) { if (status) act(status.acceptUploads ? 'uploads-off' : 'uploads-on'); }
      else if (confirmed) act('forget', {}, 'Téléphones oubliés : chaque téléphone devra ressaisir le mot de passe.');
    },
  }, doc);
  const [shareButton, passwordButton, uploadsButton, forgetButton, cancelButton] = dialog.buttons;
  shareButton.classList?.add?.('sync-switch');
  shareButton.setAttribute('role', 'switch');
  switchHost.append(stateBadge);

  /** T57 : QR code à scanner avec l'appareil photo du téléphone. */
  function renderQr(link) {
    let src = null;
    try { src = `data:image/svg+xml,${encodeURIComponent(qrSvg(encodeQr(link)))}`; } catch { return el('p', { class: 'muted', text: 'QR code indisponible : utilisez « Rechercher le Mac ».' }, [], doc); }
    return el('div', { class: 'sync-qr' }, [
      el('img', { class: 'sync-qr-image', attrs: { src, alt: 'QR code du partage : à scanner avec l\'appareil photo du téléphone', width: '220', height: '220' } }, [], doc),
      el('p', { class: 'dialog-message', text: 'Scannez ce QR code avec l\'appareil photo du téléphone : Clone90 s\'ouvre, trouve ce Mac et s\'associe sans mot de passe.' }, [], doc),
      el('p', { class: 'muted', text: 'Valable 10 minutes, une seule fois. Rouvrez ce panneau pour un nouveau QR code. Le certificat (encadré ci-dessous) reste à installer une fois.' }, [], doc),
    ], doc);
  }

  /** @param {string|null} [message] @param {boolean} [ok] T57 : message d'information (vert) plutôt que d'erreur */
  function render(message = null, ok = false) {
    const d = describeSyncStatus(status);
    clear(body);
    clear(steps);
    clear(options);
    shareButton.setAttribute('aria-checked', String(d.on));
    shareButton.setAttribute('aria-disabled', String(busy || !status));
    stateBadge.textContent = d.stateLabel;
    stateBadge.className = `sync-state${d.on ? ' is-on' : ''}`;
    body.append(
      el('p', { class: 'dialog-message', text: d.state }, [], doc),
      ...d.addresses.map((a) => el('p', { class: 'dialog-message sync-address' }, ['Adresse du Mac : ', el('code', { text: a }, [], doc)], doc)),
      ...(d.certWarning ? [el('p', { class: 'folders-status is-error', text: d.certWarning }, [], doc)] : []),
      ...(d.password ? [el('p', { class: 'dialog-message', text: d.password }, [], doc)] : []),
      ...(d.error ? [el('p', { class: 'folders-status is-error', text: d.error }, [], doc)] : []),
      ...(message ? [el('p', { class: `folders-status ${ok ? 'is-ok' : 'is-error'}`, text: message }, [], doc)] : []),
      ...(confirmingForget ? [el('p', { class: 'folders-status is-error sync-confirm', text: FORGET_CONFIRM_TEXT }, [], doc)] : []),
    );
    if (d.on) {
      if (d.qr) steps.append(renderQr(d.qr));
      steps.append(
        el('ol', { class: 'sync-steps' }, d.steps.map((t) => el('li', { text: t.replace(/^\d+\. /, '') }, [], doc)), doc),
        el('div', { class: 'sync-cert-box' }, [
          el('p', { class: 'dialog-message', text: 'Une seule fois, sur Android : installer le certificat du Mac' }, [], doc),
          el('ol', { class: 'sync-guide' }, d.certSteps.map((t) => el('li', { text: t }, [], doc)), doc),
          el('p', { class: 'muted', text: 'Sans ce certificat, le téléphone ne trouve pas le Mac. La page du Mac guide pas à pas.' }, [], doc)], doc),
      );
      options.append(el('p', { class: 'dialog-message muted', text: `${d.devices} ${d.uploads}` }, [], doc));
    }
    steps.hidden = !d.on;
    options.hidden = !d.on;
    passwordField.hidden = !d.on;
    for (const b of [passwordButton, uploadsButton, forgetButton]) b.hidden = !d.on;
    passwordButton.textContent = status?.hasPassword ? SYNC_BUTTONS.changePassword : SYNC_BUTTONS.password;
    passwordButton.setAttribute('aria-disabled', String(busy || !status));
    forgetButton.setAttribute('aria-disabled', String(busy || !(status?.devices > 0)));
    forgetButton.textContent = confirmingForget ? SYNC_BUTTONS.forgetConfirm : SYNC_BUTTONS.forget;
    forgetButton.classList?.toggle?.('is-danger', confirmingForget);
    cancelButton.hidden = !(d.on && confirmingForget);
    uploadsButton.textContent = status?.acceptUploads ? SYNC_BUTTONS.uploadsOff : SYNC_BUTTONS.uploadsOn;
    uploadsButton.setAttribute('aria-disabled', String(busy || !status));
  }
  /** T51 : envoie le mot de passe saisi ; le champ est vidé après un succès (il n'est jamais réaffiché). */
  async function choosePassword() {
    if (!status) return;
    const password = String(passwordInput.value ?? '');
    if ([...password].length < 6) { render('Saisissez d\'abord le mot de passe dans le champ (6 caractères au moins), puis cliquez de nouveau.'); passwordInput.focus?.(); return; }
    const ok = await act('password', { password });
    if (ok) { passwordInput.value = ''; render('Mot de passe enregistré. Saisissez-le sur le téléphone.', true); }
  }

  /** @param {string} [done] T57 : message affiché après un succès @returns {Promise<boolean>} vrai si le Mac a accepté */
  async function act(action, payload = {}, done = null) {
    busy = true;
    render(action === 'enable' ? 'Préparation du certificat et du partage...' : null, true);
    const result = await requestSyncAction(action, fetchFn, payload);
    if (result.status) status = result.status;
    busy = false;
    render(result.message ?? done, !result.message);
    return !result.message;
  }

  render();
  if (!initial) fetchSyncStatus(fetchFn).then((s) => { status = s; render(); });
  return Object.assign(dialog, { passwordInput });
}
