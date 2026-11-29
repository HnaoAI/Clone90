// « Scanner mes roms » (T58) : identification des fichiers choisis sur l'appareil (dossier entier ou plusieurs fichiers), sans les lire,
// puis aperçu (groupes par machine, BIOS, doublons, déjà présents, non reconnus) et import de la sélection À PLAT dans « Mes fichiers ».
// Fonctions PURES. Dépend de local-library.js (noms sûrs, nom exact des BIOS), games-builder.js (extensions), folder-scan.js (T38 : fichiers
// cachés, pistes de .cue). INVARIANT : aucune liste de machines ni d'alias ici, tout vient de systems.json (CLAUDE.md règle 2, `folderAliases`).
import { sanitizeFileName, biosStoragePath } from './local-library.js';
import { extOf, IMAGE_EXTENSIONS } from './games-builder.js';
import { CUE_TRACK_EXTENSIONS, isHiddenSegment } from './folder-scan.js';
import { ROMS_DIR, BIOS_DIR } from './config.js';

/** Id du groupe des BIOS dans l'aperçu (jamais un id de machine : les ids de systems.json sont des dossiers de roms/). */
export const BIOS_GROUP = BIOS_DIR;
/** Fichiers rangés avec un jeu de la machine du dossier (comme T38) : jaquettes, listes de disquettes. */
const COMPANION_EXTENSIONS = [...IMAGE_EXTENSIONS, 'm3u', 'bios'];

/**
 * Nom de dossier comparable : minuscules, sans accents, sans espace ni ponctuation (« Mega Drive », « mega-drive », « MÉGA_DRIVE » -> « megadrive »).
 * @param {string} name @returns {string}
 */
export function normalizeFolderName(name) {
  return String(name ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Index des noms de dossier : nom comparable -> id de machine (id, nom, `folderAliases`). Le premier déclaré gagne. */
function folderIndex(systems) {
  const index = new Map();
  for (const s of systems) {
    for (const name of [s.id, s.name, ...(Array.isArray(s.folderAliases) ? s.folderAliases : [])]) {
      const key = normalizeFolderName(name);
      if (key && !index.has(key)) index.set(key, s.id);
    }
  }
  return index;
}

const contextCache = new WeakMap();
/** Index calculés une fois par liste de machines : dossiers, extensions -> machines, BIOS déclarés. */
function contextFor(systems) {
  if (!Array.isArray(systems)) throw new TypeError('rom-scan : la liste des machines (systems.json) est attendue');
  let ctx = contextCache.get(systems);
  if (ctx) return ctx;
  const byExt = new Map();
  for (const s of systems) for (const e of s.extensions ?? []) {
    const ext = String(e).toLowerCase();
    if (!byExt.has(ext)) byExt.set(ext, []);
    if (!byExt.get(ext).includes(s.id)) byExt.get(ext).push(s.id);
  }
  const declaredBios = new Set(systems.flatMap((s) => s.bios ?? []).map((b) => b.file).filter((f) => typeof f === 'string').map((f) => f.toLowerCase()));
  ctx = { folders: folderIndex(systems), byExt, declaredBios, byId: new Map(systems.map((s) => [s.id, s])) };
  contextCache.set(systems, ctx);
  return ctx;
}

/**
 * Machine désignée par un nom de dossier.
 * @param {string} name nom d'un dossier du chemin @param {object[]} systems
 * @returns {string|null} id de machine, `'bios'` pour un dossier des BIOS, null sinon
 */
export function folderSystem(name, systems) {
  const key = normalizeFolderName(name);
  if (key === BIOS_DIR) return BIOS_GROUP;
  return contextFor(systems).folders.get(key) ?? null;
}

/** Vrai si la machine accepte ce fichier rangé dans son dossier (extension, jaquette, .m3u, piste d'un .cue ; règle de T38). */
function folderAccepts(system, ext) {
  const accepted = (system.extensions ?? []).map((e) => String(e).toLowerCase());
  return accepted.includes(ext) || COMPANION_EXTENSIONS.includes(ext) || (accepted.includes('cue') && CUE_TRACK_EXTENSIONS.includes(ext));
}

/**
 * Identifie UN fichier d'après son chemin relatif (aucune lecture du contenu). Ordre des règles (ticket T58) :
 * caché ; nom de BIOS déclaré (n'importe où) ; fichier d'un dossier `bios` ; dossier de machine le plus proche qui accepte l'extension ;
 * extension acceptée par une seule machine ; sinon non reconnu (`ambiguous` : plusieurs machines possibles, `format`, `name` : nom illisible).
 * @param {string} relativePath « Jeux/Mega Drive/Sonic.bin » (ou le nom seul, sans dossier)
 * @param {object[]} systems machines de systems.json
 * @returns {{kind: 'hidden'} | {kind: 'bios', path: string, known: boolean} | {kind: 'rom', systemId: string, by: 'folder'|'extension'}
 *   | {kind: 'unknown', reason: 'ambiguous'|'format'|'name', candidates: string[]}}
 */
export function identifyFile(relativePath, systems) {
  const ctx = contextFor(systems);
  const segments = String(relativePath ?? '').split(/[\\/]/).filter(Boolean);
  if (segments.some(isHiddenSegment)) return { kind: 'hidden' };
  const name = sanitizeFileName(segments.at(-1) ?? '');
  if (!name) return { kind: 'unknown', reason: 'name', candidates: [] };
  const dirs = segments.slice(0, -1).reverse(); // le plus proche du fichier d'abord
  if (ctx.declaredBios.has(name.toLowerCase()) || dirs.some((d) => normalizeFolderName(d) === BIOS_DIR)) {
    return { kind: 'bios', ...biosStoragePath(name, systems) };
  }
  const ext = extOf(name);
  for (const dir of dirs) {
    const id = ctx.folders.get(normalizeFolderName(dir));
    if (id && folderAccepts(ctx.byId.get(id), ext)) return { kind: 'rom', systemId: id, by: 'folder' };
  }
  const candidates = ctx.byExt.get(ext) ?? [];
  if (candidates.length === 1) return { kind: 'rom', systemId: candidates[0], by: 'extension' };
  return { kind: 'unknown', reason: candidates.length ? 'ambiguous' : 'format', candidates: [...candidates] };
}

const baseName = (name) => name.replace(/\.[^.]*$/, '').toLowerCase();

/**
 * Analyse d'un choix de fichiers : ce qui serait copié, et tout ce qui ne le serait pas, avec la raison.
 * Une jaquette ou une liste .m3u hors d'un dossier de machine suit le jeu reconnu du même dossier qui a le même nom (Zelda.png -> Zelda.sfc).
 * Rangement À PLAT `roms/<machine>/<nom>` (règle T27). Même destination deux fois : le premier est gardé (`duplicates`). Destination déjà
 * dans « Mes fichiers » : JAMAIS remplacée (`already` si même taille, `taken` sinon).
 * @param {{webkitRelativePath?: string, name: string, size: number}[]} files fichiers du sélecteur (File), dans l'ordre
 * @param {object[]} systems machines de systems.json
 * @param {{path: string, size: number}[]} [existing] contenu actuel de la bibliothèque
 * @returns {{groups: {id: string, name: string, items: {index: number, path: string, size: number, relativePath: string, known?: boolean}[]}[],
 *   already: {relativePath: string, path: string}[], taken: {relativePath: string, path: string}[], duplicates: {relativePath: string, path: string}[],
 *   unknown: {relativePath: string, reason: string, candidates: string[]}[], hidden: number, total: number, flat: boolean}}
 *   groupes dans l'ordre des machines (`order` de systems.json), BIOS en dernier, groupes vides absents ; `total` : fichiers vus hors cachés
 * @throws {TypeError} si `files` ou `systems` n'est pas une liste
 */
export function scanRoms(files, systems, existing = []) {
  if (!Array.isArray(files)) throw new TypeError('scanRoms : une liste de fichiers est attendue');
  contextFor(systems);
  const scan = { groups: [], already: [], taken: [], duplicates: [], unknown: [], hidden: 0, total: 0, flat: files.every((f) => !f?.webkitRelativePath) };
  const seen = files.map((f, index) => {
    const relativePath = String(f?.webkitRelativePath || f?.name || '');
    const dir = relativePath.split(/[\\/]/).slice(0, -1).join('/');
    return { index, relativePath, dir, size: f?.size ?? 0, id: identifyFile(relativePath, systems) };
  });
  // Jaquettes et .m3u isolés : même machine que le jeu de même nom du même dossier.
  const romsByDir = new Map();
  for (const e of seen) if (e.id.kind === 'rom') romsByDir.set(`${e.dir}\n${baseName(e.relativePath.split(/[\\/]/).pop())}`, e.id.systemId);
  for (const e of seen) {
    if (e.id.kind !== 'unknown' || e.id.reason === 'name') continue;
    const name = e.relativePath.split(/[\\/]/).pop();
    if (!COMPANION_EXTENSIONS.includes(extOf(name))) continue;
    const systemId = romsByDir.get(`${e.dir}\n${baseName(name)}`);
    if (systemId) e.id = { kind: 'rom', systemId, by: 'companion' };
  }
  const sizes = new Map(existing.map((x) => [x.path, x.size]));
  const targets = new Set();
  const groups = new Map();
  for (const e of seen) {
    if (e.id.kind === 'hidden') { scan.hidden += 1; continue; }
    scan.total += 1;
    if (e.id.kind === 'unknown') { scan.unknown.push({ relativePath: e.relativePath, reason: e.id.reason, candidates: e.id.candidates }); continue; }
    const groupId = e.id.kind === 'bios' ? BIOS_GROUP : e.id.systemId;
    const path = e.id.kind === 'bios' ? e.id.path : `${ROMS_DIR}/${groupId}/${sanitizeFileName(e.relativePath.split(/[\\/]/).pop())}`;
    const where = { relativePath: e.relativePath, path };
    if (targets.has(path)) { scan.duplicates.push(where); continue; }
    targets.add(path);
    if (sizes.has(path)) { (sizes.get(path) === e.size ? scan.already : scan.taken).push(where); continue; }
    const item = { index: e.index, path, size: e.size, relativePath: e.relativePath };
    if (e.id.kind === 'bios') item.known = e.id.known;
    if (!groups.has(groupId)) groups.set(groupId, []);
    groups.get(groupId).push(item);
  }
  const rank = new Map(systems.map((s, i) => [s.id, [Number.isFinite(s.order) ? s.order : Infinity, i]]));
  scan.groups = systems.filter((s) => groups.has(s.id))
    .sort((a, b) => rank.get(a.id)[0] - rank.get(b.id)[0] || rank.get(a.id)[1] - rank.get(b.id)[1])
    .map((s) => ({ id: s.id, name: s.name, items: groups.get(s.id) }));
  if (groups.has(BIOS_GROUP)) scan.groups.push({ id: BIOS_GROUP, name: 'BIOS', items: groups.get(BIOS_GROUP) });
  return scan;
}

/**
 * Fichiers à copier pour les groupes cochés.
 * @param {ReturnType<typeof scanRoms>} scan @param {string[]} selected ids des groupes cochés
 * @returns {{index: number, path: string, size: number, relativePath: string, known?: boolean}[]}
 */
export function importItems(scan, selected) {
  const keep = new Set(selected);
  return scan.groups.filter((g) => keep.has(g.id)).flatMap((g) => g.items);
}

/**
 * Chiffres du message de fin, au format de `describeFolderImport` (T38) : seuls les groupes cochés comptent.
 * @param {ReturnType<typeof scanRoms>} scan @param {string[]} selected
 * @returns {{machines: {systemId: string, name: string, count: number}[], bios: number, unknownBios: string[], already: number, taken: number,
 *   skipped: number, flat: false, total: number}} `skipped` : non reconnus ; `flat` toujours faux (un choix de fichiers est identifié aussi)
 */
export function summarizeScan(scan, selected) {
  const keep = new Set(selected);
  const chosen = scan.groups.filter((g) => keep.has(g.id));
  const bios = chosen.find((g) => g.id === BIOS_GROUP)?.items ?? [];
  return {
    machines: chosen.filter((g) => g.id !== BIOS_GROUP).map((g) => ({ systemId: g.id, name: g.name, count: g.items.length })),
    bios: bios.length,
    unknownBios: bios.filter((i) => i.known === false).map((i) => i.path.slice(BIOS_DIR.length + 1)),
    already: scan.already.length, taken: scan.taken.length, skipped: scan.unknown.length, flat: false,
    total: chosen.reduce((n, g) => n + g.items.length, 0),
  };
}

/**
 * Raison lisible d'un fichier non reconnu (aperçu).
 * @param {{reason: string, candidates?: string[]}} entry @param {object[]} systems
 * @returns {string}
 */
export function describeUnknownReason({ reason, candidates = [] }, systems) {
  if (reason === 'name') return 'nom de fichier illisible';
  if (reason === 'format') return 'format non pris en charge';
  const names = candidates.map((id) => systems.find((s) => s.id === id)?.name ?? id);
  const who = names.length > 3 ? 'extension commune à plusieurs machines' : `${names.slice(0, -1).join(', ')} ou ${names.at(-1)}`;
  return `${who} : rangez-le dans un dossier au nom de sa machine, ou ajoutez-le par « Ajouter des jeux »`;
}
