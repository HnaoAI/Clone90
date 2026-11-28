// Rubrique « Synchroniser avec le Mac » de l'écran « Mes fichiers » (T43, téléphone). T57 : étapes numérotées, une action par bouton :
// « Rechercher le Mac » (adresse facultative en secours, résultat affiché : trouvé, ou cause probable), puis mot de passe et « Associer » (T51),
// puis « Synchroniser maintenant », « Envoyer mes jeux au Mac » (T44) et « Oublier ce Mac ». Guide « Première fois » pour le certificat. Les actions sont fournies par app.js (js/sync-client.js) ;
// aucun réseau ici. Dépend de ui/dom.js. INVARIANT : chaque champ et bouton est `data-nav` (clavier et manette via js/input/).
import { el } from './dom.js';
import { createPasswordToggle } from './password-toggle.js';

/** data-nav-id des éléments de la rubrique. T57 : `search` = « Rechercher le Mac ». */
export const SYNC_NAV = Object.freeze({ search: 'sync-search', password: 'sync-password', showPassword: 'sync-show-password', address: 'sync-address', pair: 'sync-pair',
  pairQr: 'sync-pair-qr', now: 'sync-now', send: 'sync-send', forget: 'sync-forget' });
/** T57 : libellé du bouton de recherche. */
export const SEARCH_LABEL = 'Rechercher le Mac';
/** T44 : ce que fait « Envoyer mes jeux au Mac ». */
export const SEND_INFO = '« Envoyer mes jeux au Mac » copie sur le Mac les jeux, BIOS et pochettes ajoutés sur ce téléphone qu\'il n\'a pas encore, sans jamais remplacer un fichier du Mac. '
  + 'Ensuite, ils suivent le Mac : supprimés sur le Mac, ils sont retirés de ce téléphone.';
/** Ce que fait la synchronisation, dit avant l'association. */
export const SYNC_SECTION_INFO = 'Copiez sur ce téléphone les jeux, pochettes, logos et BIOS de votre Mac, par le Wi-Fi de la maison. Rien ne quitte votre réseau.';
/** T57 : étapes, dans l'ordre. */
export const SYNC_STEPS = Object.freeze({
  search: '1. Sur le Mac, allumez le partage (« Dossiers », « Partager avec le téléphone »). Scannez son QR code avec l\'appareil photo, ou touchez « Rechercher le Mac ».',
  password: '2. Saisissez le mot de passe choisi sur le Mac, puis touchez « Associer ».',
  sync: '3. Touchez « Synchroniser maintenant ». Ensuite, ce téléphone se met à jour tout seul à chaque ouverture de Clone90, quand le Mac est allumé.',
});
/** T51 : guide d'installation du certificat du Mac (une seule fois par téléphone), affiché avant l'association. */
export const CERT_GUIDE = [
  'Sur le Mac, ouvrez « Dossiers », « Partager avec le téléphone » : notez l\'adresse affichée (par exemple https://192.168.1.20:8443).',
  'Sur ce téléphone, ouvrez cette adresse dans Chrome. Si Chrome affiche « Votre connexion n\'est pas privée », touchez « Paramètres avancés », puis « Continuer ».',
  'Touchez « Télécharger le certificat ».',
  'Ouvrez les Paramètres d\'Android, cherchez « certificat », choisissez « Certificat CA », touchez « Installer quand même », puis choisissez clone90-ca.crt.',
  'Vérifiez : rouvrez l\'adresse du Mac dans Chrome ; sans avertissement, c\'est bon. Revenez ici et touchez « Rechercher le Mac ».',
];

/** Date lisible de la dernière synchronisation. @param {number|null} time @returns {string} */
export function describeLastSync(time) {
  if (!Number.isFinite(time)) return 'Pas encore synchronisé.';
  const d = new Date(time);
  return `Dernière synchronisation : ${d.toLocaleDateString('fr-FR')} à ${d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}.`;
}

/** Nom lisible du Mac : `macbook-pro-de-hicham.local` -> `macbook-pro-de-hicham`, sinon l'adresse. */
const macLabel = (pairing) => (pairing.name ? pairing.name.replace(/\.local$/, '') : pairing.url);

/**
 * T57 : résultat de « Rechercher le Mac » (searchMac, js/sync-search.js), affiché sous le bouton.
 * @param {object|null} search @param {Document} doc @returns {HTMLElement[]}
 */
function searchResult(search, doc, paired = false) {
  if (!search) return [];
  if (search.status === 'found' && paired && !search.paired) {
    return [el('p', { class: 'sync-result is-error', attrs: { role: 'status' } }, ['✗ Un Mac Clone90 répond (', el('code', { text: macLabel(search.mac) }, [], doc),
      '), mais il ne reconnaît pas ce téléphone : touchez « Oublier ce Mac », puis associez-vous de nouveau.'], doc)];
  }
  if (search.status === 'found') {
    return [el('p', { class: 'sync-result is-found', attrs: { role: 'status' } }, ['✓ Mac trouvé : ', el('code', { text: macLabel(search.mac) }, [], doc),
      search.mac.name ? ` (${search.mac.url})` : ''], doc)];
  }
  return [el('div', { class: 'sync-result is-error', attrs: { role: 'status' } }, [
    el('p', { text: `✗ ${search.title}` }, [], doc),
    el('ol', { class: 'sync-causes' }, search.causes.map((c) => el('li', { text: c }, [], doc)), doc)], doc)];
}

/**
 * Rubrique complète. T57 : trois états, une étape à la fois.
 * - non associé : « Rechercher le Mac » (adresse facultative), résultat de la recherche, guide du certificat ;
 * - Mac trouvé (`search.status === 'found'`), non associé : mot de passe et « Associer » ; ouvert par le QR code du Mac (`qr`) :
 *   « Associer avec le QR code » (`onPairQr`), sans mot de passe ;
 * - associé : « Synchroniser maintenant », « Envoyer mes jeux au Mac », « Rechercher le Mac », « Oublier ce Mac ».
 * @param {{pairing: {url: string, name?: string|null, token?: string|null, lastSync: number|null}|null, search?: object|null, disabled?: boolean,
 *   message?: string|null, onSearch: (address: string) => void, onPair: (password: string) => void, onSyncNow: () => void, onSend?: () => void,
 *   onForget: () => void}} model
 *   `heading` (T55) : false quand la rubrique est dans « Mes fichiers » repliable (son bouton porte déjà le titre)
 *   `onSend` (T44) : « Envoyer mes jeux au Mac » ; `pairing.token` null (T51) : le Mac a refusé le jeton, il faut se réassocier
 * @param {Document} [doc]
 * @returns {HTMLElement[]}
 */
export function renderSyncSection({ pairing, search = null, qr = false, disabled = false, message = null, heading: withHeading = true, onSearch = () => {}, onPair,
  onPairQr = () => {}, onSyncNow, onSend = () => {}, onForget }, doc = globalThis.document) {
  const note = message ? [el('p', { class: 'library-notice', attrs: { role: 'status' }, text: message }, [], doc)] : [];
  const off = (node) => { if (disabled) node.setAttribute('disabled', ''); return node; };
  const button = (text, navId, onClick, cls = 'button', type = 'button') => off(el('button', { class: cls, text, attrs: { type }, dataset: { nav: '', navId },
    ...(onClick && { on: { click: () => onClick() } }) }, [], doc));
  const heading = withHeading && el('h3', { class: 'library-heading', text: 'Synchroniser avec le Mac' }, [], doc); // T55 : sans titre dans la rubrique repliable
  if (pairing && pairing.token !== null) {
    return [heading,
      el('p', { class: 'sync-result is-found' }, ['✓ Associé au Mac ', el('code', { text: macLabel(pairing) }, [], doc), `. ${describeLastSync(pairing.lastSync)}`], doc),
      el('div', { class: 'link-row' }, [
        button('Synchroniser maintenant', SYNC_NAV.now, onSyncNow),
        button('Envoyer mes jeux au Mac', SYNC_NAV.send, onSend),
        button(SEARCH_LABEL, SYNC_NAV.search, () => onSearch(''), 'back-button'),
        button('Oublier ce Mac', SYNC_NAV.forget, onForget, 'back-button'),
      ], doc), ...searchResult(search, doc, true), el('p', { class: 'muted', text: SEND_INFO }, [], doc), ...note].filter(Boolean);
  }
  if (search?.status === 'found' && qr) { // T57 : ouvert par le QR code du Mac : rien à saisir
    return [heading, ...searchResult(search, doc), el('p', { class: 'muted', text: 'Ouvert par le QR code du Mac : pas de mot de passe à saisir.' }, [], doc),
      el('div', { class: 'link-row' }, [button('Associer avec le QR code', SYNC_NAV.pairQr, onPairQr),
        button('Rechercher de nouveau', SYNC_NAV.search, () => onSearch(''), 'back-button')], doc), ...note].filter(Boolean);
  }
  if (search?.status === 'found') {
    const password = off(el('input', { class: 'link-input', attrs: { id: 'sync-password', type: 'password', autocomplete: 'current-password', maxlength: '128',
      autocapitalize: 'off', spellcheck: 'false' }, dataset: { nav: '', navId: SYNC_NAV.password } }, [], doc));
    const form = el('form', { class: 'link-form', on: { submit: (e) => { e.preventDefault(); onPair(password.value); } } }, [
      el('label', { class: 'link-label', text: 'Mot de passe du Mac', attrs: { for: 'sync-password' } }, [], doc),
      el('div', { class: 'link-row' }, [password, createPasswordToggle(password, { navId: SYNC_NAV.showPassword, controls: 'sync-password', disabled }, doc),
        button('Associer', SYNC_NAV.pair, null, 'button', 'submit')], doc),
    ], doc);
    return [heading, ...searchResult(search, doc), el('p', { class: 'muted', text: SYNC_STEPS.password }, [], doc), form, ...note,
      el('div', { class: 'link-row' }, [button('Rechercher de nouveau', SYNC_NAV.search, () => onSearch(''), 'back-button')], doc)].filter(Boolean);
  }
  const address = off(el('input', { class: 'link-input', attrs: { id: 'sync-address', type: 'text', inputmode: 'url', autocomplete: 'off', autocapitalize: 'off',
    spellcheck: 'false', placeholder: '192.168.1.20' }, dataset: { nav: '', navId: SYNC_NAV.address } }, [], doc));
  const form = el('form', { class: 'link-form', on: { submit: (e) => { e.preventDefault(); onSearch(address.value); } } }, [
    el('div', { class: 'link-row' }, [button(SEARCH_LABEL, SYNC_NAV.search, null, 'button', 'submit')], doc),
    el('label', { class: 'link-label', text: 'Adresse du Mac (facultatif : seulement s\'il n\'est pas trouvé, elle est affichée sur le Mac)', attrs: { for: 'sync-address' } }, [], doc),
    el('div', { class: 'link-row' }, [address], doc),
  ], doc);
  const guide = [
    el('h4', { class: 'library-heading', text: 'Première fois : installer le certificat du Mac' }, [], doc),
    el('ol', { class: 'muted sync-guide' }, CERT_GUIDE.map((step) => el('li', { text: step }, [], doc)), doc),
  ];
  return [heading, el('p', { class: 'muted', text: SYNC_SECTION_INFO }, [], doc),
    el('div', { class: 'sync-steps' }, Object.values(SYNC_STEPS).map((t) => el('p', { text: t }, [], doc)), doc), // déjà numérotées
    form, ...searchResult(search, doc), ...note, ...guide].filter(Boolean);
}
