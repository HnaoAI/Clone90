// Tests de T58 (scanner mes roms) : identification des fichiers choisis (extension, dossier, BIOS, pistes de CD), doublons,
// déjà présents, jamais d'écrasement, sélection par machine et message de fin. Logique pure de js/rom-scan.js, avec le vrai systems.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROJECT_ROOT } from '../scripts/project-root.mjs';
import { scanRoms, identifyFile, folderSystem, normalizeFolderName, importItems, summarizeScan, describeUnknownReason } from '../js/rom-scan.js';
import { describeFolderImport } from '../js/folder-scan.js';

const SYSTEMS = JSON.parse(readFileSync(join(PROJECT_ROOT, 'systems.json'), 'utf8')).systems;
/** Fichier d'un sélecteur de dossier (`webkitRelativePath`) ou, sans dossier (`flat`), d'un sélecteur de fichiers (nom seul). */
const file = (relativePath, size = 10) => ({ webkitRelativePath: relativePath, name: relativePath.split('/').pop(), size });
const loose = (name, size = 10) => ({ webkitRelativePath: '', name, size });
const paths = (scan) => scan.groups.flatMap((g) => g.items.map((i) => i.path));
const group = (scan, id) => scan.groups.find((g) => g.id === id);

test('T58 critère 1 : une extension propre à une machine est reconnue à toute profondeur, sans dossier de machine', () => {
  const scan = scanRoms([
    file('Mémoire interne/Download/Zelda.sfc'), file('Jeux/vrac/a/b/c/Mario.nes'), file('Jeux/Metroid.gba'), file('Gods.adf'),
    file('x/Bonk.pce'), file('x/Sonic.md'), file('x/Columns.gg'), file('x/Alex.sms'), file('x/Pokemon.gbc'), file('x/Sonic CD.iso'),
  ], SYSTEMS);
  assert.deepEqual(paths(scan).sort(), ['roms/amiga/Gods.adf', 'roms/gameboycolor/Pokemon.gbc', 'roms/gamegear/Columns.gg', 'roms/gba/Metroid.gba',
    'roms/mastersystem/Alex.sms', 'roms/megacd/Sonic CD.iso', 'roms/megadrive/Sonic.md', 'roms/nes/Mario.nes', 'roms/pcengine/Bonk.pce', 'roms/snes/Zelda.sfc']);
  assert.deepEqual(identifyFile('a/b/Zelda.SFC', SYSTEMS), { kind: 'rom', systemId: 'snes', by: 'extension' }, 'extension sans tenir compte de la casse');
});

test('T58 critère 2 : une extension partagée est reconnue par le nom du dossier (id, nom, alias, sans casse, espaces ni accents)', () => {
  const scan = scanRoms([
    file('roms/neogeo/mslug.zip'), file('roms/Neo-Geo/kof98.zip'), file('Jeux/Mega Drive/Sonic.bin'), file('Jeux/Genesis/Streets.zip'),
    file('Jeux/SNES/Zelda.zip'), file('Jeux/Game Boy Advance/Metroid.zip'), file('MAME/pacman.zip'), file('Jeux/Sega 32X/Knuckles.bin'),
    file('Jeux/PC Engine CD/Ys.cue'),
  ], SYSTEMS);
  assert.deepEqual(scan.groups.map((g) => [g.id, g.items.map((i) => i.path.split('/').pop())]), [
    ['neogeo', ['mslug.zip', 'kof98.zip']], ['arcade', ['pacman.zip']], ['megadrive', ['Sonic.bin', 'Streets.zip']], ['32x', ['Knuckles.bin']],
    ['snes', ['Zelda.zip']], ['gba', ['Metroid.zip']], ['pcenginecd', ['Ys.cue']],
  ]);
  assert.equal(normalizeFolderName('  Mégà-Drive_ '), 'megadrive');
  assert.equal(folderSystem('Super Nintendo', SYSTEMS), 'snes');
  assert.equal(folderSystem('BIOS', SYSTEMS), 'bios');
  assert.equal(folderSystem('Download', SYSTEMS), null);
});

test('T58 critère 2 : sans dossier de machine, une extension partagée est « non reconnue » avec les machines possibles', () => {
  const scan = scanRoms([file('Download/mslug.zip'), file('Download/Sonic.bin'), file('Download/Ys.chd')], SYSTEMS);
  assert.equal(scan.groups.length, 0);
  assert.deepEqual(scan.unknown.map((u) => [u.relativePath, u.reason]), [['Download/mslug.zip', 'ambiguous'], ['Download/Sonic.bin', 'ambiguous'], ['Download/Ys.chd', 'ambiguous']]);
  assert.deepEqual(scan.unknown[1].candidates, ['megadrive', '32x']);
  assert.match(describeUnknownReason(scan.unknown[1], SYSTEMS), /Mega Drive ou 32X/);
  assert.match(describeUnknownReason(scan.unknown[1], SYSTEMS), /dossier/);
});

test('T58 critère 3 : le dossier l\'emporte s\'il accepte l\'extension, sinon l\'extension décide ; le dossier le plus proche compte', () => {
  assert.deepEqual(identifyFile('roms/nes/Zelda.sfc', SYSTEMS), { kind: 'rom', systemId: 'snes', by: 'extension' });
  assert.deepEqual(identifyFile('roms/megadrive/Sonic.bin', SYSTEMS), { kind: 'rom', systemId: 'megadrive', by: 'folder' });
  assert.deepEqual(identifyFile('arcade/neogeo/mslug.zip', SYSTEMS), { kind: 'rom', systemId: 'neogeo', by: 'folder' });
  assert.deepEqual(identifyFile('neogeo/Mario.nes', SYSTEMS), { kind: 'rom', systemId: 'nes', by: 'extension' });
});

test('T58 critère 4 : BIOS déclarés (même casse différente, même avec les jeux) et dossier bios vont dans bios/ sous le nom exact, jamais comme jeu', () => {
  const scan = scanRoms([
    file('roms/neogeo/NEOGEO.ZIP'), file('Download/kick40068.a1200'), file('Download/gba_bios.bin'), file('Jeux/BIOS/sous/syscard3.pce'),
    file('Jeux/bios/inconnu.rom'), file('roms/neogeo/mslug.zip'),
  ], SYSTEMS);
  const bios = group(scan, 'bios');
  assert.deepEqual(bios.items.map((i) => [i.path, i.known]), [['bios/neogeo.zip', true], ['bios/kick40068.A1200', true], ['bios/gba_bios.bin', true],
    ['bios/syscard3.pce', true], ['bios/inconnu.rom', false]]);
  assert.deepEqual(group(scan, 'neogeo').items.map((i) => i.path), ['roms/neogeo/mslug.zip'], 'neogeo.zip n\'est pas un jeu');
  assert.equal(scan.groups.at(-1).id, 'bios', 'BIOS à part, en dernier');
});

test('T58 critère 5 : les pistes et la jaquette à côté d\'un jeu reconnu le suivent', () => {
  const scan = scanRoms([
    file('Jeux/Mega-CD/Sonic CD/Sonic CD.cue'), file('Jeux/Mega-CD/Sonic CD/Sonic CD (Track 1).bin'), file('Jeux/Mega-CD/Sonic CD/Track 2.wav'),
    file('Download/Zelda.sfc'), file('Download/Zelda.png'), file('Download/Autre.png'),
  ], SYSTEMS);
  assert.deepEqual(group(scan, 'megacd').items.map((i) => i.path), ['roms/megacd/Sonic CD.cue', 'roms/megacd/Sonic CD (Track 1).bin', 'roms/megacd/Track 2.wav']);
  assert.deepEqual(group(scan, 'snes').items.map((i) => i.path), ['roms/snes/Zelda.sfc', 'roms/snes/Zelda.png']);
  assert.deepEqual(scan.unknown.map((u) => u.relativePath), ['Download/Autre.png']);
});

test('T58 critère 6 : doublons (même destination) signalés, le premier est gardé ; fichiers cachés ignorés sans être comptés', () => {
  const scan = scanRoms([
    file('A/Zelda.sfc'), file('B/Zelda.sfc', 20), file('A/.DS_Store'), file('__MACOSX/A/._Zelda.sfc'), file('A/._Mario.nes'),
  ], SYSTEMS);
  assert.deepEqual(paths(scan), ['roms/snes/Zelda.sfc']);
  assert.equal(group(scan, 'snes').items[0].index, 0);
  assert.deepEqual(scan.duplicates, [{ relativePath: 'B/Zelda.sfc', path: 'roms/snes/Zelda.sfc' }]);
  assert.equal(scan.hidden, 3);
  assert.equal(scan.unknown.length, 0);
});

test('T58 critère 7 : jamais d\'écrasement : même nom déjà dans « Mes fichiers » = déjà présent (même taille) ou nom déjà pris (autre taille)', () => {
  const existing = [{ path: 'roms/snes/Zelda.sfc', size: 10 }, { path: 'roms/nes/Mario.nes', size: 99 }, { path: 'bios/neogeo.zip', size: 5 }];
  const scan = scanRoms([file('x/Zelda.sfc', 10), file('x/Mario.nes', 10), file('x/neogeo.zip', 7), file('x/Metroid.gba')], SYSTEMS, existing);
  assert.deepEqual(paths(scan), ['roms/gba/Metroid.gba']);
  assert.deepEqual(scan.already.map((a) => a.path), ['roms/snes/Zelda.sfc']);
  assert.deepEqual(scan.taken.map((a) => a.path), ['roms/nes/Mario.nes', 'bios/neogeo.zip']);
});

test('T58 critère 6 : seule la sélection est importée ; résumé au format du message de fin (T38)', () => {
  const scan = scanRoms([file('x/Zelda.sfc'), file('x/Mario.nes'), file('x/Luigi.nes'), file('x/neogeo.zip'), file('x/a.zip'), file('x/notice.pdf')], SYSTEMS);
  assert.deepEqual(scan.groups.map((g) => [g.id, g.name, g.items.length]), [['nes', 'NES', 2], ['snes', 'Super Nintendo', 1], ['bios', 'BIOS', 1]]);
  assert.deepEqual(importItems(scan, ['nes', 'bios']).map((i) => i.path), ['roms/nes/Mario.nes', 'roms/nes/Luigi.nes', 'bios/neogeo.zip']);
  assert.deepEqual(importItems(scan, []), []);
  const summary = summarizeScan(scan, ['nes', 'bios']);
  assert.deepEqual(summary, { machines: [{ systemId: 'nes', name: 'NES', count: 2 }], bios: 1, unknownBios: [], already: 0, taken: 0, skipped: 2, flat: false, total: 3 });
  assert.equal(describeFolderImport({ ...summary, copied: 3 }), 'Dossier importé : NES 2 fichiers ; 1 BIOS ; 2 fichiers ignorés (format ou dossier non reconnu)');
});

test('T58 critère 8 : sans chemins de dossier (choix de fichiers), identification par extension et nom de BIOS', () => {
  const scan = scanRoms([loose('Zelda.sfc'), loose('neogeo.zip'), loose('mslug.zip'), loose('Metroid.gba')], SYSTEMS);
  assert.equal(scan.flat, true);
  assert.deepEqual(paths(scan), ['roms/snes/Zelda.sfc', 'roms/gba/Metroid.gba', 'bios/neogeo.zip']);
  assert.deepEqual(scan.unknown.map((u) => [u.relativePath, u.reason]), [['mslug.zip', 'ambiguous']]);
});

test('T58 cas limites : liste vide, entrée invalide, nom illisible, format inconnu, ancienne Game Boy, caractères spéciaux', () => {
  const empty = scanRoms([], SYSTEMS);
  assert.deepEqual([empty.groups, empty.unknown, empty.total], [[], [], 0]);
  assert.throws(() => scanRoms(null, SYSTEMS), TypeError);
  const scan = scanRoms([file('x/readme.txt'), file('x/Tetris.gb'), file('x/Été & « jeu » #1 (Fr).nes'), { name: '', size: 1 }], SYSTEMS);
  assert.deepEqual(paths(scan), ['roms/nes/Été & « jeu » #1 (Fr).nes']);
  assert.deepEqual(scan.unknown.map((u) => u.reason), ['format', 'format', 'name']);
  assert.match(describeUnknownReason(scan.unknown[0], SYSTEMS), /format/);
  assert.equal(scan.total, 4);
});

test('T58 grand dossier : 5000 fichiers analysés en moins d\'une seconde', () => {
  const files = Array.from({ length: 5000 }, (_, i) => file(`Jeux/sous${i % 50}/Jeu ${i}.${['nes', 'sfc', 'gba', 'zip'][i % 4]}`));
  const start = Date.now();
  const scan = scanRoms(files, SYSTEMS);
  assert.ok(Date.now() - start < 1000);
  assert.equal(paths(scan).length + scan.unknown.length, 5000);
});

test('T58 règle 2 : les alias de dossier viennent de systems.json (folderAliases : liste de noms, aucun en double entre machines)', () => {
  const seen = new Map();
  for (const s of SYSTEMS) {
    for (const name of [s.id, s.name, ...(s.folderAliases ?? [])]) {
      const key = normalizeFolderName(name);
      assert.ok(!seen.has(key) || seen.get(key) === s.id, `${name} : ${seen.get(key)} et ${s.id}`);
      seen.set(key, s.id);
    }
  }
  assert.ok(SYSTEMS.every((s) => s.folderAliases === undefined || (Array.isArray(s.folderAliases) && s.folderAliases.every((a) => typeof a === 'string' && a))));
  const source = readFileSync(join(PROJECT_ROOT, 'js', 'rom-scan.js'), 'utf8');
  assert.doesNotMatch(source, /'(snes|megadrive|neogeo|gba)'/, 'aucun id de machine écrit dans le module');
});

test('T58 critère 7 : le message de fin dit qu\'un nom déjà pris n\'a rien remplacé', () => {
  const scan = scanRoms([file('x/Mario.nes', 10), file('x/Luigi.nes')], SYSTEMS, [{ path: 'roms/nes/Mario.nes', size: 99 }]);
  const summary = summarizeScan(scan, ['nes']);
  assert.equal(describeFolderImport({ ...summary, copied: 1 }), 'Dossier importé : NES 1 fichier ; 1 nom déjà pris dans Mes fichiers (rien remplacé)');
  const none = scanRoms([file('x/Mario.nes', 10)], SYSTEMS, [{ path: 'roms/nes/Mario.nes', size: 99 }]);
  assert.equal(describeFolderImport({ ...summarizeScan(none, []), copied: 0 }), 'Rien de nouveau ; 1 nom déjà pris dans Mes fichiers (rien remplacé)');
});
