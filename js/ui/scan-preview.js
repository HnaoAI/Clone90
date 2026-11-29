// Aperçu de « Scanner mes roms » (T58) dans la rubrique « Importer un dossier » de « Mes fichiers » : une case par machine trouvée (et une pour
// les BIOS), cochée par défaut, puis les fichiers qui ne seront pas copiés (déjà présents, noms déjà pris, doublons, non reconnus) et les boutons
// « Importer (N fichiers) » / « Annuler ». Rien n'est copié avant « Importer » : la copie est faite par app.js avec la sélection transmise.
// Dépend de ui/dom.js et rom-scan.js (describeUnknownReason). INVARIANT : cases et boutons sont des <button data-nav> (clavier, manette via js/input/,
// tactile) ; les cases sont `role="checkbox"` avec `aria-checked`. Aucune liste de machines ici.
import { el } from './dom.js';
import { describeUnknownReason } from '../rom-scan.js';

/** data-nav-id des boutons de l'aperçu (tous commencent par `scan-` : library-sections.js les range dans la rubrique « folder »). */
export const SCAN_IMPORT_NAV_ID = 'scan-import';
export const SCAN_CANCEL_NAV_ID = 'scan-cancel';
/** data-nav-id de la case d'un groupe (id de machine, ou `bios`). @param {string} id */
export const scanChoiceNavId = (id) => `scan-pick-${id}`;
/** Nombre de noms affichés au plus par liste (un dossier de box peut contenir des milliers de fichiers). */
export const PREVIEW_LIST_LIMIT = 20;

const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;

/** Une liste à part (titre avec le nombre, explication, noms, « … et N autres »). Rien si la liste est vide. */
function detailList(title, note, entries, describe, doc) {
  if (!entries.length) return null;
  const shown = entries.slice(0, PREVIEW_LIST_LIMIT);
  return el('div', { class: 'scan-detail' }, [
    el('h4', { class: 'library-group-title', text: `${title} : ${entries.length}` }, [], doc),
    el('p', { class: 'muted', text: note }, [], doc),
    el('ul', { class: 'scan-detail-list muted' }, [
      ...shown.map((e) => el('li', { text: describe(e) }, [], doc)),
      entries.length > shown.length && el('li', { text: `… et ${entries.length - shown.length} autres` }, [], doc),
    ], doc),
  ], doc);
}

/**
 * Aperçu du scan.
 * @param {{scan: ReturnType<typeof import('../rom-scan.js').scanRoms>, systems: object[], onImport: (selected: string[]) => void,
 *   onCancel: () => void, disabled?: boolean}} model `disabled` : copie en cours ou navigateur sans bibliothèque
 * @param {Document} [doc]
 * @returns {HTMLElement}
 */
export function renderScanPreview({ scan, systems, onImport, onCancel, disabled = false }, doc = globalThis.document) {
  const selected = new Set(scan.groups.map((g) => g.id));
  const count = () => scan.groups.filter((g) => selected.has(g.id)).reduce((n, g) => n + g.items.length, 0);
  const found = scan.groups.reduce((n, g) => n + g.items.length, 0);
  const importButton = scan.groups.length ? el('button', {
    class: 'button', attrs: { type: 'button' }, dataset: { nav: '', navId: SCAN_IMPORT_NAV_ID },
    on: { click: () => { if (count()) onImport(scan.groups.filter((g) => selected.has(g.id)).map((g) => g.id)); } },
  }, [], doc) : null;
  const refresh = () => {
    if (!importButton) return;
    const n = count();
    importButton.textContent = `Importer (${n} fichier${n > 1 ? 's' : ''})`;
    if (disabled || n === 0) importButton.setAttribute('disabled', ''); else importButton.removeAttribute('disabled');
  };
  const choices = scan.groups.map((g) => {
    const box = el('button', {
      class: 'back-button scan-choice', text: `${g.name} : ${plural(g.items.length, 'fichier')}`,
      attrs: { type: 'button', role: 'checkbox', 'aria-checked': 'true' }, dataset: { nav: '', navId: scanChoiceNavId(g.id) },
    }, [], doc);
    box.addEventListener('click', () => {
      if (selected.has(g.id)) selected.delete(g.id); else selected.add(g.id);
      box.setAttribute('aria-checked', String(selected.has(g.id)));
      refresh();
    });
    if (disabled) box.setAttribute('disabled', '');
    return el('li', {}, [box], doc);
  });
  const cancel = el('button', {
    class: 'back-button', text: scan.groups.length ? 'Annuler' : 'Fermer', attrs: { type: 'button' },
    dataset: { nav: '', navId: SCAN_CANCEL_NAV_ID }, on: { click: () => onCancel() },
  }, [], doc);
  if (disabled) cancel.setAttribute('disabled', '');
  refresh();
  const headline = scan.total === 0
    ? 'Aucun fichier dans ce choix.'
    : `${plural(scan.total, 'fichier')} ${scan.total > 1 ? 'lus' : 'lu'} : ${found} à copier${scan.unknown.length ? `, ${scan.unknown.length} non ${scan.unknown.length > 1 ? 'reconnus' : 'reconnu'}` : ''}. `
      + (scan.groups.length ? 'Décochez ce que vous ne voulez pas, puis « Importer ». Rien n\'est remplacé.' : 'Rien à copier.');
  const where = (e) => e.relativePath;
  return el('div', { class: 'scan-preview', attrs: { role: 'region', 'aria-label': 'Aperçu du scan' } }, [
    el('h3', { class: 'library-heading', text: 'Aperçu du scan' }, [], doc),
    el('p', { class: 'muted', text: headline }, [], doc),
    choices.length > 0 && el('ul', { class: 'library-machines scan-choices' }, choices, doc),
    detailList('Déjà présents', 'Déjà dans Mes fichiers : pas recopiés.', scan.already, where, doc),
    detailList('Noms déjà pris', 'Un fichier de même nom, d\'une autre taille, est déjà dans Mes fichiers : il n\'est pas remplacé.', scan.taken, where, doc),
    detailList('Doublons', 'Même nom de fichier deux fois pour une machine : seul le premier est copié.', scan.duplicates, where, doc),
    detailList('Non reconnus', 'Pas copiés.', scan.unknown, (e) => `${e.relativePath} : ${describeUnknownReason(e, systems)}`, doc),
    el('div', { class: 'scan-actions' }, [importButton, cancel], doc),
  ], doc);
}
