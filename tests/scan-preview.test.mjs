// Tests de T58 (écran) : boutons « Scanner mes roms » et « Choisir des fichiers » de « Mes fichiers », aperçu avant import
// (js/ui/scan-preview.js) : cases par machine, listes à part, import de la sélection seulement, navigable. Faux DOM minimal ;
// le vrai navigateur (sélecteurs, IndexedDB) est vérifié par tests/recette/scanner-roms.mjs.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROJECT_ROOT } from '../scripts/project-root.mjs';
import { scanRoms } from '../js/rom-scan.js';
import { renderScanPreview, scanChoiceNavId, SCAN_IMPORT_NAV_ID, SCAN_CANCEL_NAV_ID, PREVIEW_LIST_LIMIT } from '../js/ui/scan-preview.js';
import { renderLibrary, SCAN_FOLDER_NAV_ID, SCAN_ROMS_NAV_ID, PICK_ROMS_NAV_ID } from '../js/ui/library-screen.js';
import { sectionForNavId, resetLibrarySections } from '../js/ui/library-sections.js';

const SYSTEMS = JSON.parse(readFileSync(join(PROJECT_ROOT, 'systems.json'), 'utf8')).systems;
class FakeNode {
  constructor(tag) { this.tag = tag; this.children = []; this.attrs = {}; this.dataset = {}; this.listeners = {}; this.textContent = ''; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  removeAttribute(k) { delete this.attrs[k]; }
  append(...items) { this.children.push(...items); }
  addEventListener(t, f) { this.listeners[t] = f; }
  walk(fn) { fn(this); this.children.forEach((c) => c.walk?.(fn)); }
}
const doc = { createElement: (t) => new FakeNode(t), createTextNode: (s) => ({ text: s }) };
const find = (root, pred) => { const out = []; root.walk((n) => pred(n) && out.push(n)); return out; };
const byNav = (root, id) => find(root, (n) => n.dataset?.navId === id)[0];
const allText = (root) => { const out = []; root.walk((n) => { if (n.textContent) out.push(n.textContent); n.children.forEach((c) => c.text && out.push(c.text)); }); return out.join(' | '); };
const file = (relativePath, size = 10) => ({ webkitRelativePath: relativePath, name: relativePath.split('/').pop(), size });
const noop = () => {};
const base = { systems: SYSTEMS, entries: [], supported: true, folderPicking: true, onAddGames: noop, onAddBios: noop, onRemove: noop };

beforeEach(() => resetLibrarySections());

const sample = () => scanRoms([
  file('x/Zelda.sfc'), file('x/Mario.nes'), file('x/Luigi.nes'), file('x/neogeo.zip'), file('x/mslug.zip'), file('y/Mario.nes'), file('x/notice.pdf'),
], SYSTEMS, [{ path: 'roms/snes/Zelda.sfc', size: 10 }]);

test('T58 critère 6 : aperçu : une case cochée par machine et pour les BIOS, avec le nombre de fichiers ; listes à part', () => {
  const root = renderScanPreview({ scan: sample(), systems: SYSTEMS, onImport: noop, onCancel: noop }, doc);
  const boxes = find(root, (n) => n.attrs.role === 'checkbox');
  assert.deepEqual(boxes.map((b) => [b.dataset.navId, b.attrs['aria-checked'], b.textContent]), [
    [scanChoiceNavId('nes'), 'true', 'NES : 2 fichiers'], [scanChoiceNavId('bios'), 'true', 'BIOS : 1 fichier'],
  ]);
  for (const b of boxes) { assert.equal(b.tag, 'button'); assert.equal(b.dataset.nav, ''); assert.equal(b.attrs.type, 'button'); }
  const text = allText(root);
  assert.match(text, /Déjà présents? : 1/);
  assert.match(text, /Doublons? : 1/);
  assert.match(text, /y\/Mario\.nes/);
  assert.match(text, /Non reconnus? : 2/);
  assert.match(text, /x\/mslug\.zip/);
  assert.match(text, /x\/notice\.pdf/);
  assert.equal(byNav(root, SCAN_IMPORT_NAV_ID).textContent, 'Importer (3 fichiers)');
});

test('T58 critère 6 : décocher une machine retire ses fichiers ; « Importer » ne transmet que la sélection ; rien n\'est copié avant', () => {
  const calls = [];
  const root = renderScanPreview({ scan: sample(), systems: SYSTEMS, onImport: (ids) => calls.push(ids), onCancel: () => calls.push('annuler') }, doc);
  assert.deepEqual(calls, []);
  const nes = byNav(root, scanChoiceNavId('nes'));
  nes.listeners.click();
  assert.equal(nes.attrs['aria-checked'], 'false');
  const importButton = byNav(root, SCAN_IMPORT_NAV_ID);
  assert.equal(importButton.textContent, 'Importer (1 fichier)');
  importButton.listeners.click();
  assert.deepEqual(calls, [['bios']]);
  byNav(root, scanChoiceNavId('bios')).listeners.click();
  assert.equal(importButton.textContent, 'Importer (0 fichier)');
  assert.ok('disabled' in importButton.attrs, 'rien à importer : désactivé');
  nes.listeners.click();
  assert.ok(!('disabled' in importButton.attrs));
  byNav(root, SCAN_CANCEL_NAV_ID).listeners.click();
  assert.equal(calls.at(-1), 'annuler');
});

test('T58 critère 6 : rien de reconnu : pas de case, pas d\'import, « Fermer » ; listes longues coupées', () => {
  const many = Array.from({ length: PREVIEW_LIST_LIMIT + 5 }, (_, i) => file(`Download/jeu${i}.zip`));
  const root = renderScanPreview({ scan: scanRoms(many, SYSTEMS), systems: SYSTEMS, onImport: noop, onCancel: noop }, doc);
  assert.equal(find(root, (n) => n.attrs.role === 'checkbox').length, 0);
  assert.equal(byNav(root, SCAN_IMPORT_NAV_ID), undefined);
  assert.equal(byNav(root, SCAN_CANCEL_NAV_ID).textContent, 'Fermer');
  const text = allText(root);
  assert.match(text, /et 5 autres/);
  assert.match(text, /plusieurs machines/);
});

test('T58 critère 10 : copie en cours : cases et boutons désactivés', () => {
  const root = renderScanPreview({ scan: sample(), systems: SYSTEMS, onImport: noop, onCancel: noop, disabled: true }, doc);
  for (const n of find(root, (x) => x.tag === 'button')) assert.ok('disabled' in n.attrs, n.dataset.navId);
});

test('T58 « Mes fichiers » : « Scanner mes roms » et « Choisir des fichiers » dans « Importer un dossier », sous le bouton de T38', () => {
  const calls = [];
  const root = renderLibrary({ ...base, onScanRoms: () => calls.push('dossier'), onPickRoms: () => calls.push('fichiers') }, doc);
  const panel = find(root, (n) => n.attrs.id === 'library-panel-folder')[0];
  const buttons = find(panel, (n) => n.tag === 'button').map((b) => b.dataset.navId);
  assert.deepEqual(buttons, [SCAN_FOLDER_NAV_ID, SCAN_ROMS_NAV_ID, PICK_ROMS_NAV_ID]);
  assert.equal(byNav(root, SCAN_ROMS_NAV_ID).textContent, 'Scanner mes roms');
  assert.equal(byNav(root, PICK_ROMS_NAV_ID).textContent, 'Choisir des fichiers');
  byNav(root, SCAN_ROMS_NAV_ID).listeners.click();
  byNav(root, PICK_ROMS_NAV_ID).listeners.click();
  assert.deepEqual(calls, ['dossier', 'fichiers']);
  for (const id of [SCAN_ROMS_NAV_ID, PICK_ROMS_NAV_ID, SCAN_IMPORT_NAV_ID, SCAN_CANCEL_NAV_ID, scanChoiceNavId('nes')]) assert.equal(sectionForNavId(id), 'folder', id);
});

test('T58 critère 8 : sans choix de dossier, « Choisir des fichiers » reste proposé (repli, box Android)', () => {
  const root = renderLibrary({ ...base, folderPicking: false, onScanRoms: noop, onPickRoms: noop }, doc);
  assert.equal(byNav(root, SCAN_ROMS_NAV_ID), undefined);
  assert.ok(byNav(root, PICK_ROMS_NAV_ID));
  const busy = renderLibrary({ ...base, busy: true, onScanRoms: noop, onPickRoms: noop }, doc);
  assert.ok('disabled' in byNav(busy, SCAN_ROMS_NAV_ID).attrs);
  assert.ok('disabled' in byNav(busy, PICK_ROMS_NAV_ID).attrs);
});

test('T58 « Mes fichiers » : l\'aperçu remplace les boutons de scan dans la rubrique, ouverte d\'office', () => {
  const root = renderLibrary({ ...base, onScanRoms: noop, onPickRoms: noop, focus: SCAN_IMPORT_NAV_ID,
    scanPreview: { scan: sample(), onImport: noop, onCancel: noop } }, doc);
  const panel = find(root, (n) => n.attrs.id === 'library-panel-folder')[0];
  assert.equal(panel.hidden, false);
  assert.ok(byNav(panel, SCAN_IMPORT_NAV_ID));
  assert.equal(byNav(root, SCAN_ROMS_NAV_ID), undefined);
});
