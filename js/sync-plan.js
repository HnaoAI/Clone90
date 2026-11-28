// Synchronisation Mac -> téléphone par le Wi-Fi (T43) : règles PURES partagées par le serveur de partage du Mac (scripts/sync-server.mjs)
// et par le téléphone (js/sync-client.js) : fichiers partagés et leur chemin sur le téléphone, adresse du Mac, mot de passe,
// liste reçue du Mac, plan de copie (ce qu'il faut copier, remplacer ou retirer) et message de fin.
// T51 : mot de passe du partage (remplace le code à 6 chiffres) et adresses où le téléphone cherche le Mac (`discoveryCandidates`).
// T44 : envoi téléphone -> Mac (jeux et pochettes ; T53 : et BIOS ; jamais les logos) : chemins acceptés par le Mac (`uploadTargetPath`),
// taille permise (`maxUploadBytes`), plan d'envoi (`planUpload`), message.
// T53 : BIOS dans les deux sens, rangés sur le téléphone sous leur nom déclaré dans bios/ (règles dans sync-bios.js).
// Dépend de config.js (ROMS_DIR, BIOS_DIR), logo-source.js (LOGOS_DIR) et sync-bios.js. Aucun accès réseau ni disque ici.
// INVARIANT : le téléphone ne retire QUE des fichiers venus du Mac par cette synchronisation (liste `synced`) ; un fichier importé à la main
//   (« Mes fichiers », dossier, page web, pochette cherchée par le téléphone) n'est jamais remplacé ni effacé.
import { ROMS_DIR, BIOS_DIR } from './config.js';
import { LOGOS_DIR } from './logo-source.js';
import { biosTargetPath, isBiosPath, declaredBiosFiles } from './sync-bios.js';

export { declaredBiosFiles, biosIndex, isBiosPath } from './sync-bios.js';

/** Port du serveur de partage du Mac (HTTPS), distinct du serveur de Clone90 (8080, limité au Mac). */
export const SYNC_PORT = 8443;
/** T57 : forme du code d'association du QR code (128 bits en hexadécimal, usage unique, créé par le Mac). */
export const PAIRING_CODE_FORMAT = /^[0-9a-f]{32}$/;
/** Adresses du serveur de partage, relatives à `https://<Mac>:<port>/`. */
export const SYNC_ROUTES = Object.freeze({ hello: '/sync/hello', pair: '/sync/pair', manifest: '/sync/manifest', file: '/sync/file', upload: '/sync/upload', ca: '/clone90-ca.crt' });
/** T44 : taille maximale d'un jeu envoyé par le téléphone (comme un fichier téléchargé depuis une page web, T34). */
export const MAX_UPLOAD_BYTES = 1024 * 1024 * 1024;
/** T44 : taille maximale d'une pochette envoyée par le téléphone. */
export const MAX_COVER_UPLOAD_BYTES = 10 * 1024 * 1024;
/** T51 : longueur du mot de passe du partage, choisi une fois sur le Mac (en caractères). */
export const PASSWORD_MIN_LENGTH = 6;
export const PASSWORD_MAX_LENGTH = 128;
/** T51 : mauvais mots de passe permis avant blocage, et durée du blocage (contre l'essai de mots de passe en série depuis le Wi-Fi). */
export const PASSWORD_MAX_TRIES = 5;
export const PASSWORD_LOCK_MS = 15 * 60 * 1000;
/** T51 : réseaux balayés quand le Mac n'est pas à son adresse connue (les plus courants des box françaises), adresses .1 à .254. */
export const SCAN_SUBNETS = Object.freeze(['192.168.1', '192.168.0']);
/** Nombre maximal de fichiers dans la liste du Mac (au-delà, la liste est refusée par le téléphone). */
export const MAX_MANIFEST_FILES = 50000;

const NAME_OK = (s) => typeof s === 'string' && s.length > 0 && s.length <= 255 && !s.startsWith('.') && !/[\u0000-\u001f\u007f\\]/.test(s);

/**
 * Chemin sur le téléphone d'un fichier partagé par le Mac, ou null s'il n'est pas partagé.
 * Partagés : `roms/<machine>/<fichier>` (un niveau de sous-dossier est lu, comme le générateur, et rangé À PLAT comme « Choisir le dossier
 * des jeux », T38), `roms/clone90-logos/<id>.svg` (logos, T29), `bios/<fichier>` et (T53) `bios/<sous-dossier>/<fichier>` (samples).
 * Jamais de fichier caché, de `..` ni de machine inconnue.
 * T53 : avec `bios` (biosIndex(systems), côté téléphone), un BIOS déclaré va dans `bios/<nom déclaré>`, même rangé avec les jeux sur le Mac
 * ou écrit avec une autre casse (voir biosTargetPath).
 * @param {string} path chemin relatif sur le Mac, séparateur `/`
 * @param {Iterable<string>} systemIds ids de systems.json
 * @param {{names: Map<string, string>, files: Set<string>}|null} [bios] biosIndex(systems)
 * @returns {string|null}
 */
export function syncTargetPath(path, systemIds, bios = null) {
  if (typeof path !== 'string' || path.length > 1024) return null;
  const parts = path.split('/');
  if (!parts.every(NAME_OK)) return null;
  const ids = new Set(systemIds);
  if (parts[0] === BIOS_DIR) return biosTargetPath(parts, bios);
  if (parts[0] !== ROMS_DIR || parts.length < 3 || parts.length > 4) return null;
  if (parts[1] === LOGOS_DIR) return parts.length === 3 && /^[a-z0-9]+\.svg$/.test(parts[2]) ? path : null;
  if (!ids.has(parts[1])) return null;
  return biosTargetPath(parts, bios) ?? `${ROMS_DIR}/${parts[1]}/${parts[parts.length - 1]}`;
}

const PRIVATE_V4 = [/^10\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./];
const isIPv4 = (h) => /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.test(h) && h.split('.').every((n) => Number(n) <= 255);

/**
 * Adresse du Mac saisie sur le téléphone -> origine HTTPS du serveur de partage.
 * Acceptées : une adresse IPv4 PRIVÉE (192.168.x.x, 10.x.x.x, 172.16-31.x.x) ou un nom `<nom>.local`, avec ou sans `https://` et port.
 * Refusées : `http://`, adresse publique, chemin, identifiants : le téléphone ne parle qu'à un Mac de son réseau, en HTTPS.
 * @param {string} text @returns {string|null} ex. `https://192.168.1.20:8443`
 */
export function normalizeMacAddress(text) {
  if (typeof text !== 'string') return null;
  let raw = text.trim().toLowerCase();
  if (!raw || raw.length > 255) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//.test(raw)) {
    if (!raw.startsWith('https://')) return null;
    raw = raw.slice('https://'.length);
  }
  raw = raw.replace(/\/+$/, '');
  const m = /^([a-z0-9.-]+)(?::(\d{1,5}))?$/.exec(raw);
  if (!m) return null;
  const [, host, portText] = m;
  const port = portText === undefined ? SYNC_PORT : Number(portText);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return null;
  const okHost = isIPv4(host) ? PRIVATE_V4.some((r) => r.test(host)) : /^[a-z0-9]([a-z0-9-]{0,62})\.local$/.test(host);
  return okHost ? `https://${host}:${port}` : null;
}

/**
 * T51 : vrai pour un mot de passe du partage acceptable : 6 à 128 caractères, sans caractère de contrôle.
 * @param {unknown} text @returns {boolean}
 */
export function isSyncPassword(text) {
  if (typeof text !== 'string') return false;
  const length = [...text].length;
  return length >= PASSWORD_MIN_LENGTH && length <= PASSWORD_MAX_LENGTH && !/[\u0000-\u001f\u007f]/.test(text);
}

/**
 * T51 : nom `<nom>.local` du Mac (tel qu'il l'annonce) -> origine HTTPS du partage, ou null.
 * @param {unknown} name @returns {string|null}
 */
export function macNameUrl(name) {
  return typeof name === 'string' && /\.local$/.test(name) ? normalizeMacAddress(name) : null;
}

/**
 * T51 : où chercher le Mac, dans l'ordre. `priority` : adresse saisie (seule si elle est donnée), dernière adresse connue, nom .local du Mac ;
 * `scan` : balayage du réseau local (réseau /24 de la dernière adresse connue, puis SCAN_SUBNETS), sans doublon.
 * INVARIANT : seulement des adresses privées ou .local, en HTTPS sur le port du partage (normalizeMacAddress).
 * @param {{manual?: string, saved?: string|null, name?: string|null}} [input]
 * @returns {{priority: string[], scan: string[]}|null} null si l'adresse saisie est invalide
 */
export function discoveryCandidates({ manual = '', saved = null, name = null } = {}) {
  if (typeof manual === 'string' && manual.trim()) {
    const url = normalizeMacAddress(manual);
    return url ? { priority: [url], scan: [] } : null;
  }
  const priority = [...new Set([normalizeMacAddress(saved ?? ''), macNameUrl(name)].filter(Boolean))];
  const own = /^https:\/\/(\d+\.\d+\.\d+)\.\d+:/.exec(priority[0] ?? '')?.[1];
  const subnets = [...new Set([own, ...SCAN_SUBNETS].filter(Boolean))];
  const scan = subnets.flatMap((net) => Array.from({ length: 254 }, (_, i) => `https://${net}.${i + 1}:${SYNC_PORT}`)).filter((u) => !priority.includes(u));
  return { priority, scan };
}

/**
 * T51 : réponse de `GET /sync/hello` (sans jeton) contrôlée : `{app: 'clone90', name}`.
 * @param {unknown} body @returns {{name: string|null}|null} null si ce n'est pas un Mac Clone90
 */
export function readHello(body) {
  if (!body || typeof body !== 'object' || body.app !== 'clone90') return null;
  return { name: macNameUrl(body.name) ? body.name : null };
}

/**
 * Liste reçue du Mac (`{files: [{path, size, mtime}]}`), contrôlée : entrées mal formées ou non partagées ignorées, doublons de chemin
 * sur le téléphone gardés une fois (premier vu : la liste du Mac est triée, donc bios/neogeo.zip passe avant roms/neogeo/neogeo.zip).
 * @param {unknown} body @param {Iterable<string>} systemIds @param {{names: Map<string, string>, files: Set<string>}|null} [bios] T53 : biosIndex(systems)
 * @returns {{path: string, target: string, size: number, mtime: number}[]|null} null si la réponse n'a pas la forme attendue
 */
export function readManifest(body, systemIds, bios = null) {
  if (!body || typeof body !== 'object' || !Array.isArray(body.files) || body.files.length > MAX_MANIFEST_FILES) return null;
  const ids = [...systemIds];
  const seen = new Set();
  const out = [];
  for (const f of body.files) {
    if (!f || typeof f !== 'object' || !Number.isSafeInteger(f.size) || f.size < 0 || !Number.isFinite(f.mtime)) continue;
    const target = syncTargetPath(f.path, ids, bios);
    if (!target || seen.has(target)) continue;
    seen.add(target);
    out.push({ path: f.path, target, size: f.size, mtime: f.mtime });
  }
  return out;
}

/** Ordre de copie : logos, images (pochettes), BIOS, puis les jeux du plus petit au plus gros (le plus de jeux possible si la place manque). */
function copyRank(entry) {
  if (entry.target.startsWith(`${ROMS_DIR}/${LOGOS_DIR}/`)) return 0;
  if (/\.(png|jpe?g|webp)$/i.test(entry.target)) return 1;
  if (entry.target.startsWith(`${BIOS_DIR}/`)) return 2;
  return 3;
}

/**
 * Plan de synchronisation (rien n'est fait ici).
 * @param {{remote: {path: string, target: string, size: number, mtime: number}[], local: {path: string, size: number}[],
 *   synced: Record<string, {size: number, mtime: number}>}} input
 *   `remote` : liste du Mac (readManifest) ; `local` : fichiers de la bibliothèque du téléphone ; `synced` : fichiers venus du Mac lors des
 *   synchronisations précédentes (chemin sur le téléphone -> taille et date du Mac) ; `systemIds` (T49) : machines de systems.json
 * @returns {{copy: object[], replace: object[], remove: string[], kept: number}} `copy` : absents du téléphone ; `replace` : venus du Mac et changés
 *   sur le Mac ; `remove` : venus du Mac et retirés du Mac ; `kept` : fichiers du téléphone de même chemin, gardés tels quels
 */
export function planSync({ remote, local, synced = {}, systemIds = null }) {
  const localPaths = new Set(local.map((e) => e.path));
  const remoteTargets = new Set(remote.map((e) => e.target));
  const copy = [];
  const replace = [];
  let kept = 0;
  for (const entry of remote) {
    const previous = Object.hasOwn(synced, entry.target) ? synced[entry.target] : null;
    if (!localPaths.has(entry.target)) copy.push(entry);
    else if (!previous) kept += 1; // fichier mis par la personne sur le téléphone : jamais remplacé
    else if (previous.size !== entry.size || previous.mtime !== entry.mtime) replace.push(entry);
  }
  // T49 : une machine retirée de systems.json (Game Boy) disparaît aussi de la liste du Mac ; ses jeux venus du Mac ne sont pas « supprimés sur
  // le Mac » : on les garde (invisibles) au lieu de les effacer. INVARIANT : seul un fichier encore partagé (syncTargetPath) peut être retiré.
  const stillShared = (t) => systemIds === null || syncTargetPath(t, systemIds) !== null;
  const remove = Object.keys(synced).filter((t) => !remoteTargets.has(t) && localPaths.has(t) && stillShared(t)).sort();
  const order = (a, b) => copyRank(a) - copyRank(b) || a.size - b.size || (a.target < b.target ? -1 : 1);
  return { copy: copy.sort(order), replace: replace.sort(order), remove, kept };
}

/**
 * Message de fin d'une synchronisation.
 * @param {{copied?: number, replaced?: number, removed?: number, failed?: number, noSpace?: number, quiet?: boolean}} result
 *   `noSpace` : fichiers non copiés faute de place ; `quiet` (synchronisation automatique) : null si rien n'a changé ni échoué
 * @returns {string|null}
 */
export function describeSyncResult({ copied = 0, replaced = 0, removed = 0, failed = 0, noSpace = 0, quiet = false }) {
  const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;
  const parts = [];
  if (copied) parts.push(`${plural(copied, 'fichier copié', 'fichiers copiés')} depuis le Mac`);
  if (replaced) parts.push(plural(replaced, 'fichier mis à jour', 'fichiers mis à jour'));
  if (removed) parts.push(plural(removed, 'fichier retiré (supprimé sur le Mac)', 'fichiers retirés (supprimés sur le Mac)'));
  if (noSpace) parts.push(`${plural(noSpace, 'fichier non copié', 'fichiers non copiés')} : plus assez de place sur ce téléphone`);
  if (failed) parts.push(plural(failed, 'fichier en échec', 'fichiers en échec'));
  if (!parts.length) return quiet ? null : 'Synchronisation : ce téléphone a déjà tous les fichiers du Mac.';
  return `Synchronisation : ${parts.join(' ; ')}.`;
}

/** T44 : extensions des pochettes (mêmes que IMAGE_EXTENSIONS de games-builder.js, qui les reconnaît à côté du jeu). */
const COVER_EXT = /\.(png|jpe?g|webp)$/i;

/** T44 : vrai pour une pochette (image rangée à côté des jeux d'une machine). @param {string} path */
export const isCoverPath = (path) => typeof path === 'string' && COVER_EXT.test(path);

/**
 * T44 : chemin d'un jeu, d'une pochette ou (T53) d'un BIOS que le Mac accepte de recevoir du téléphone, ou null.
 * Accepté : `roms/<machine de systems.json>/<fichier>` exactement (bibliothèque du téléphone rangée à plat, T38) ; une image
 * (png, jpg, webp) est une pochette (décision de Hicham du 2026-11-15 : « Il faut synchroniser les pochettes aussi ») ;
 * T53 (décision de Hicham du 2026-11-22, remplace « tout sauf le BIOS » de T44) : `bios/<fichier>` et `bios/<sous-dossier>/<fichier>` (samples).
 * Refusés : logos, fichier caché, `..`, sous-dossier de roms/, machine inconnue.
 * T52 : `biosFiles` (declaredBiosFiles) refuse un BIOS déclaré rangé avec les JEUX de sa machine : ce n'est pas un jeu (sa place est bios/).
 * @param {string} path @param {Iterable<string>} systemIds @param {Set<string>} [biosFiles] @returns {string|null}
 */
export function uploadTargetPath(path, systemIds, biosFiles = new Set()) {
  if (typeof path !== 'string' || path.length > 1024) return null;
  const parts = path.split('/');
  if (!parts.every(NAME_OK)) return null;
  if (parts[0] === BIOS_DIR) return parts.length === 2 || parts.length === 3 ? path : null;
  if (parts.length !== 3 || parts[0] !== ROMS_DIR) return null;
  if (parts[1] === LOGOS_DIR || !new Set(systemIds).has(parts[1])) return null;
  if (biosFiles.has(`${parts[1]}/${parts[2].toLowerCase()}`)) return null;
  return path;
}

/** T44 : taille maximale permise pour un fichier envoyé (pochette : 10 Mo, jeu et BIOS (T53) : 1 Go). @param {string} path */
export const maxUploadBytes = (path) => (isCoverPath(path) && !isBiosPath(path) ? MAX_COVER_UPLOAD_BYTES : MAX_UPLOAD_BYTES);

/**
 * T44 : plan d'envoi des jeux, BIOS (T53) et pochettes du téléphone vers le Mac (rien n'est fait ici).
 * Envoyés : les fichiers mis par la personne sur le téléphone (pas ceux venus du Mac, liste `synced`) que le Mac n'a pas au même chemin
 * (T53 : pour un BIOS, sans tenir compte de la casse) ; les jeux d'abord, puis les BIOS, puis les pochettes (chacun du plus petit au plus gros).
 * @param {{remote: {target: string}[], local: {path: string, size: number}[], synced: Record<string, unknown>, systemIds: Iterable<string>,
 *   biosFiles?: Set<string>}} input `biosFiles` (T52) : declaredBiosFiles(systems), jamais envoyés
 *   `remote` : liste du Mac (readManifest), `local` : bibliothèque du téléphone
 * @returns {{send: {path: string, size: number, cover: boolean, bios: boolean}[], already: number, tooBig: number}} `already` : JEU de même nom
 *   déjà sur le Mac (jamais remplacé, signalé ; une pochette ou un BIOS déjà sur le Mac est simplement gardé, sans message) ; `tooBig` : au-delà de maxUploadBytes
 */
export function planUpload({ remote, local, synced = {}, systemIds, biosFiles }) {
  const ids = [...systemIds];
  const onMac = new Set(remote.map((e) => e.target));
  const biosOnMac = new Set(remote.map((e) => e.target).filter(isBiosPath).map((t) => t.toLowerCase()));
  const send = [];
  let already = 0;
  let tooBig = 0;
  for (const entry of local) {
    if (!uploadTargetPath(entry.path, ids, biosFiles) || Object.hasOwn(synced, entry.path)) continue;
    const bios = isBiosPath(entry.path);
    const cover = !bios && isCoverPath(entry.path);
    if (bios ? biosOnMac.has(entry.path.toLowerCase()) : onMac.has(entry.path)) { if (!cover && !bios) already += 1; }
    else if (!Number.isSafeInteger(entry.size) || entry.size > maxUploadBytes(entry.path)) tooBig += 1;
    else send.push({ path: entry.path, size: entry.size, cover, bios });
  }
  const rank = (e) => (e.cover ? 2 : e.bios ? 1 : 0);
  send.sort((a, b) => rank(a) - rank(b) || a.size - b.size || (a.path < b.path ? -1 : 1));
  return { send, already, tooBig };
}

/**
 * T44 : message de fin d'un envoi vers le Mac.
 * @param {{sent?: number, bios?: number, covers?: number, already?: number, tooBig?: number, noSpace?: number, failed?: number, interrupted?: number, busy?: number}} result
 *   T52 : `interrupted` : fichiers abandonnés après deux essais sans progression ; `busy` : Mac toujours occupé par un autre envoi
 *   `sent` : jeux envoyés, `bios` (T53) : BIOS envoyés, `covers` : pochettes envoyées ; les autres comptes valent pour les jeux et les pochettes
 * @returns {string}
 */
export function describeUploadResult({ sent = 0, bios = 0, covers = 0, already = 0, tooBig = 0, noSpace = 0, failed = 0, interrupted = 0, busy = 0 }) {
  const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;
  const parts = [];
  if (sent) parts.push(`${plural(sent, 'jeu envoyé', 'jeux envoyés')} au Mac`);
  if (bios) parts.push(`${bios} BIOS ${bios > 1 ? 'envoyés' : 'envoyé'} au Mac`);
  if (covers) parts.push(`${plural(covers, 'pochette envoyée', 'pochettes envoyées')} au Mac`);
  if (already) parts.push(`${plural(already, 'jeu non envoyé', 'jeux non envoyés')} : un fichier du même nom est déjà sur le Mac`);
  if (tooBig) parts.push(`${plural(tooBig, 'fichier trop gros', 'fichiers trop gros')} (jeu de plus de 1 Go ou pochette de plus de 10 Mo)`);
  if (noSpace) parts.push(`${plural(noSpace, 'fichier non envoyé', 'fichiers non envoyés')} : plus assez de place sur le Mac`);
  if (busy) parts.push(`${plural(busy, 'fichier non envoyé', 'fichiers non envoyés')} : le Mac recevait déjà un autre envoi`);
  if (failed) parts.push(plural(failed, 'fichier en échec', 'fichiers en échec'));
  if (interrupted) {
    parts.push(`${plural(interrupted, 'fichier interrompu', 'fichiers interrompus')} (plus rien ne passait depuis 1 min ; rien n'est gardé à moitié sur le Mac) : `
      + 'relancez l\'envoi pour le reprendre');
  }
  if (!parts.length) return 'Envoi : le Mac a déjà tous les jeux, BIOS et pochettes de ce téléphone.';
  return `Envoi : ${parts.join(' ; ')}.`;
}

/** T52 : délai sans aucune progression après lequel un fichier envoyé au Mac est abandonné (téléphone ET Mac, voir sync-upload.mjs). */
export const UPLOAD_STALL_MS = 60 * 1000;

/** T52 : taille lisible (Ko sous 1 Mo, sinon Mo avec une décimale, virgule française). @param {number} bytes */
export function formatSize(bytes) {
  const n = Math.max(0, Number(bytes) || 0);
  if (n < 1024 * 1024) return `${Math.floor(n / 1024)} Ko`;
  return `${(n / (1024 * 1024)).toFixed(1).replace('.', ',')} Mo`;
}

/**
 * T52 : texte d'avancement de l'envoi au Mac (fichier en cours, octets envoyés, consigne). Chrome Android met l'envoi en pause quand
 * Clone90 passe en arrière-plan ou que l'écran s'éteint : la consigne le dit, et la progression montre que le fichier avance.
 * @param {{done: number, total: number, name?: string, sentBytes?: number, size?: number, retry?: boolean}} p @returns {string}
 */
export function describeUploadProgress({ done, total, name, sentBytes, size, retry = false }) {
  if (!total) return 'Envoi au Mac…';
  if (!name) return 'Envoi au Mac : fin…';
  const bytes = Number.isFinite(size) ? `, ${formatSize(sentBytes)} sur ${formatSize(size)}` : '';
  return `Envoi au Mac : ${Math.min(done + 1, total)} sur ${total} (${name}${bytes}${retry ? ', nouvel essai' : ''})… `
    + 'Gardez Clone90 ouvert et l\'écran allumé jusqu\'à la fin.';
}

/**
 * T57 : lien du QR code du partage : Clone90 sur le téléphone, écran « Mes fichiers », avec l'adresse du Mac et le code d'association,
 * dans le fragment (le site ne les reçoit jamais). @param {string} site adresse de Clone90 (CLONE90_SITE_URL)
 * @param {string} mac origine du partage (`https://192.168.1.93:8443`) @param {string} code @returns {string|null} null si l'adresse ou le code est invalide
 */
export function pairingLink(site, mac, code) {
  const url = normalizeMacAddress(mac ?? '');
  if (!url || !PAIRING_CODE_FORMAT.test(String(code))) return null;
  return `${site}#/fichiers?mac=${encodeURIComponent(url.replace(/^https:\/\//, ''))}&code=${code}`;
}

/**
 * T57 : paramètres d'un lien de QR code reçus par le téléphone (router.js), contrôlés.
 * @param {{mac?: string|null, code?: string|null}} params @returns {{url: string, code: string}|null}
 */
export function readPairingLink({ mac = null, code = null } = {}) {
  const url = normalizeMacAddress(mac ?? '');
  return url && PAIRING_CODE_FORMAT.test(String(code)) ? { url, code } : null;
}
