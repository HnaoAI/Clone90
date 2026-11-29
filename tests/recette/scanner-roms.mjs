// Recette T58 « Scanner mes roms » : vrai navigateur, vrai sélecteur de dossier (webkitdirectory) et de fichiers, vraie bibliothèque IndexedDB.
// Montage autonome comme scan-dossier.mjs (T38) : copie de l'application SANS roms/, bios/ ni games.json, et une « mémoire interne » d'appareil
// où les roms sont EN VRAC (Download/, Jeux/…, sans un dossier par machine). Fichiers factices : on vérifie l'identification, l'aperçu,
// la sélection, le rangement à plat, l'absence d'écrasement et les compteurs de l'accueil, pas l'émulation. GitHub (pochettes) est coupé.
// Le dossier de l'appareil est nommé sans accent : dans ce conteneur, fileChooser.setFiles d'un dossier accentué n'aboutit pas (limite de Playwright, pas de l'application).
// Usage : node tests/recette/scanner-roms.mjs [dossier de captures]   (PLAYWRIGHT_PATH si Playwright n'est pas trouvé)
import { cp, mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pw, verdict, results } from './lib.mjs';
import { PROJECT_ROOT } from '../../scripts/project-root.mjs';
import { createStaticServer } from '../../scripts/serve.mjs';

const captures = process.argv[2];
const root = await mkdtemp(join(tmpdir(), 'clone90-recette-t58-'));
for (const f of ['index.html', 'player.html', 'manifest.webmanifest', 'sw.js', 'systems.json', 'css', 'js', 'data', 'assets']) {
  await cp(join(PROJECT_ROOT, f), join(root, f), { recursive: true });
}
const device = await mkdtemp(join(tmpdir(), 'clone90-box-'));
const memory = join(device, 'Memoire interne');
const deviceFiles = {
  'Download/Zelda.sfc': 'SFC', 'Download/Zelda.png': 'PNG', 'Download/inconnu.zip': 'ZIP', 'Download/Sonic.bin': 'BIN', 'Download/notice.txt': 'TXT',
  'Jeux/vrac/Mario.nes': 'NES', 'Jeux/Metroid.gba': 'GBA', 'Jeux/Neo Geo/mslug.zip': 'MSLUG', 'Jeux/Neo Geo/neogeo.zip': 'BIOSNEOGEO',
  'Jeux/Genesis/Streets.zip': 'MD', 'Jeux/A/Tetris.nes': 'TETRIS-A', 'Jeux/B/Tetris.nes': 'TETRIS-B', 'Jeux/.DS_Store': 'X',
};
for (const [rel, content] of Object.entries(deviceFiles)) {
  await mkdir(dirname(join(memory, rel)), { recursive: true });
  await writeFile(join(memory, rel), content);
}
const loose = join(device, 'Fichiers');
await mkdir(loose, { recursive: true });
await writeFile(join(loose, 'Sonic.md'), 'SONIC');
await writeFile(join(loose, 'GBA_BIOS.BIN'), 'GBABIOS');

const server = createStaticServer({ root });
const port = await new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port)));
const BASE = `http://localhost:${port}`;
const browser = await pw.chromium.launch();
const shot = async (p, name) => { if (captures) await p.screenshot({ path: join(captures, `${name}.png`), fullPage: true }); };

const storedKeys = (page) => page.evaluate(() => new Promise((resolve) => {
  const req = indexedDB.open('clone90-local', 1);
  req.onsuccess = () => { const all = req.result.transaction('files').objectStore('files').getAllKeys(); all.onsuccess = () => resolve(all.result.filter((k) => !k.includes('clone90-logos')).sort()); };
}));
const storedText = (page, path) => page.evaluate((p) => new Promise((resolve) => {
  const req = indexedDB.open('clone90-local', 1);
  req.onsuccess = () => { const g = req.result.transaction('files').objectStore('files').get(p); g.onsuccess = () => g.result.blob.text().then(resolve); };
}), path);
/** Fichier déjà dans « Mes fichiers » avant le scan, de même nom qu'une rom de l'appareil mais d'une autre taille : il ne doit pas être remplacé. */
const seed = (page) => page.evaluate(() => new Promise((resolve) => {
  const req = indexedDB.open('clone90-local', 1);
  req.onupgradeneeded = () => req.result.createObjectStore('files', { keyPath: 'path' });
  req.onsuccess = () => {
    const blob = new Blob(['ANCIEN']);
    const tx = req.result.transaction('files', 'readwrite');
    tx.objectStore('files').put({ path: 'roms/nes/Mario.nes', blob, size: blob.size, addedAt: Date.now() });
    tx.oncomplete = () => resolve();
  };
}));
const activeNav = (page) => page.evaluate(() => document.activeElement?.dataset?.navId ?? null);

try {
  for (const [label, options] of [['ordinateur', { viewport: { width: 1280, height: 900 } }], ['telephone', { ...pw.devices['Pixel 7'] }]]) {
    const context = await browser.newContext(options);
    await context.route('https://cdn.emulatorjs.org/**', (r) => r.abort());
    await context.route(/github/, (r) => r.abort());
    const page = await context.newPage();
    await page.goto(`${BASE}/index.html`);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await seed(page);

    await page.goto(`${BASE}/index.html#/fichiers`);
    await page.locator('[data-nav-id="section-folder"]').click();
    const scanButton = page.getByRole('button', { name: 'Scanner mes roms' });
    verdict('T58-bouton-scanner', await scanButton.isVisible() && await page.getByRole('button', { name: 'Choisir des fichiers' }).isVisible(), '', label);
    await shot(page, `${label}-1-boutons`);
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), scanButton.click()]);
    verdict('T58-selecteur-dossier', chooser.isMultiple(), '', label);
    await chooser.setFiles(memory);
    await page.locator('.scan-preview').waitFor({ timeout: 10000 });

    // Critère 6 : aperçu avant import, rien n'est copié.
    const choices = await page.locator('.scan-choice').evaluateAll((n) => n.map((b) => `${b.textContent}=${b.getAttribute('aria-checked')}`));
    const expectedChoices = ['Neo Geo : 1 fichier=true', 'Mega Drive : 1 fichier=true', 'NES : 1 fichier=true', 'Super Nintendo : 2 fichiers=true',
      'Game Boy Advance : 1 fichier=true', 'BIOS : 1 fichier=true'];
    verdict('T58-apercu-machines', JSON.stringify(choices) === JSON.stringify(expectedChoices), choices.join(', '), label);
    const preview = await page.locator('.scan-preview').textContent();
    verdict('T58-apercu-listes', /Noms déjà pris : 1/.test(preview) && /Doublons : 1/.test(preview) && /Jeux\/B\/Tetris\.nes/.test(preview)
      && /Non reconnus : 3/.test(preview) && /Download\/inconnu\.zip/.test(preview) && /Download\/Sonic\.bin : Mega Drive ou 32X/.test(preview)
      && !/DS_Store/.test(preview), preview.slice(0, 400), label);
    verdict('T58-rien-avant-import', JSON.stringify(await storedKeys(page)) === JSON.stringify(['roms/nes/Mario.nes']), '', label);
    verdict('T58-focus-importer', await activeNav(page) === 'scan-import', String(await activeNav(page)), label);
    await shot(page, `${label}-2-apercu`);

    // Critère 10 : une case se coche au clavier (Entrée sur la case focalisée), une seule fois.
    await page.locator('[data-nav-id="scan-pick-megadrive"]').focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('[data-nav-id="scan-pick-megadrive"]').getAttribute('aria-checked') === 'false', null, { timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(300); // une seconde bascule (Entrée lue deux fois) se verrait ici
    const md = await page.locator('[data-nav-id="scan-pick-megadrive"]').getAttribute('aria-checked');
    const importLabel = await page.locator('[data-nav-id="scan-import"]').textContent();
    verdict('T58-decocher-clavier', md === 'false' && importLabel === 'Importer (6 fichiers)', `${md} ${importLabel}`, label);
    await shot(page, `${label}-3-decoche`);

    await page.locator('[data-nav-id="scan-import"]').click();
    const notice = page.locator('.library-notice');
    await notice.waitFor({ timeout: 15000 });
    const message = await notice.textContent();
    verdict('T58-message', message.startsWith('Dossier importé : Neo Geo 1 fichier, NES 1 fichier, Super Nintendo 2 fichiers, Game Boy Advance 1 fichier ; 1 BIOS ; '
      + '1 nom déjà pris dans Mes fichiers (rien remplacé) ; 3 fichiers ignorés (format ou dossier non reconnu)'), message, label);
    const stored = await storedKeys(page);
    const expected = ['bios/neogeo.zip', 'roms/gba/Metroid.gba', 'roms/neogeo/mslug.zip', 'roms/nes/Mario.nes', 'roms/nes/Tetris.nes', 'roms/snes/Zelda.png', 'roms/snes/Zelda.sfc'];
    verdict('T58-rangement-a-plat', JSON.stringify(stored) === JSON.stringify(expected), stored.join(', '), label);
    verdict('T58-jamais-ecrase', await storedText(page, 'roms/nes/Mario.nes') === 'ANCIEN' && await storedText(page, 'roms/nes/Tetris.nes') === 'TETRIS-A', '', label);
    await shot(page, `${label}-4-fin`);

    // Critère 8 : repli « Choisir des fichiers » (aucun chemin de dossier) : extension et nom de BIOS (casse différente).
    const [files] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Choisir des fichiers' }).click()]);
    await files.setFiles([join(loose, 'Sonic.md'), join(loose, 'GBA_BIOS.BIN')]);
    await page.locator('.scan-preview').waitFor({ timeout: 10000 });
    const loosePreview = await page.locator('.scan-choice').allTextContents();
    verdict('T58-repli-fichiers', JSON.stringify(loosePreview) === JSON.stringify(['Mega Drive : 1 fichier', 'BIOS : 1 fichier']), loosePreview.join(', '), label);
    await page.locator('[data-nav-id="scan-import"]').click();
    await page.locator('.library-notice').waitFor({ timeout: 15000 });
    const after = await storedKeys(page);
    verdict('T58-repli-range', after.includes('roms/megadrive/Sonic.md') && after.includes('bios/gba_bios.bin'), after.join(', '), label);

    // Annuler : rien n'est copié, les boutons reviennent.
    const [again] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Scanner mes roms' }).click()]);
    await again.setFiles(memory);
    await page.locator('.scan-preview').waitFor({ timeout: 10000 });
    const rescan = await page.locator('.scan-preview').textContent();
    await page.getByRole('button', { name: 'Annuler' }).click();
    await page.locator('.scan-preview').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
    verdict('T58-annuler', await page.locator('.scan-preview').count() === 0 && JSON.stringify(await storedKeys(page)) === JSON.stringify(after)
      && /Déjà présents : 6/.test(rescan), rescan.slice(0, 200), label);

    // Accueil : chaque machine compte ses jeux (jaquette rangée avec Zelda, pas un jeu ; neogeo.zip pas un jeu).
    await page.goto(`${BASE}/index.html#/`);
    await page.locator('.machine-tile').first().waitFor();
    const count = async (id) => (await page.locator(`.machine-tile[data-nav-id="${id}"] .machine-count`).textContent()).trim();
    const counts = { nes: await count('nes'), snes: await count('snes'), gba: await count('gba'), neogeo: await count('neogeo'), megadrive: await count('megadrive') };
    verdict('T58-accueil-compteurs', counts.nes === '2 jeux' && counts.snes === '1 jeu' && counts.gba === '1 jeu' && counts.neogeo === '1 jeu' && counts.megadrive === '1 jeu',
      JSON.stringify(counts), label);
    await shot(page, `${label}-5-accueil`);
    await context.close();
  }
} finally {
  await browser.close();
  server.close();
}
process.exitCode = results.some((r) => r.verdict !== 'PASSE') ? 1 : 0;
