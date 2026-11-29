# T58 : scanner et identifier mes roms

**Branche** : `claude/project-thread-tyfiqg` - **Version** : 0.58.0
**Demandé par** : Hicham (2026-11-29), plan validé (« oui ») : sur « Mes fichiers », un bouton « Scanner mes roms » qui ouvre le sélecteur de dossier (racine et sous-dossiers), avec repli sur le choix de plusieurs fichiers si le navigateur ne sait pas choisir un dossier (cas visé : navigateur d'une box Android, roms dans sa mémoire interne). Identification par extension, puis par le nom du dossier pour les cas ambigus ; BIOS connus repérés à part ; aperçu avant import ; import à plat, jamais d'écrasement ; puis recherche des pochettes et des logos existante. Aucune source de téléchargement ajoutée.

## Réalisation
- `js/rom-scan.js` (pur) : identification de chaque fichier choisi, sans le lire.
  1. Fichiers cachés (`.DS_Store`, `._x`, `__MACOSX`) ignorés sans être comptés.
  2. BIOS : nom d'un BIOS déclaré dans systems.json (même casse différente, n'importe où), ou fichier rangé dans un dossier `bios` (à toute profondeur) : va dans `bios/` sous son nom exact ; un nom inattendu est gardé et signalé.
  3. Machine du dossier : le dossier le plus proche du fichier dont le nom désigne une machine (id, nom, ou `folderAliases` de systems.json ; sans casse, espaces, tirets ni accents : « Mega Drive », « Genesis », « SNES », « Game Boy Advance »…) et qui accepte cette extension.
  4. Sinon l'extension, si une seule machine l'accepte (`.nes`, `.sfc`, `.gba`, `.adf`, `.pce`, `.iso`…).
  5. Pistes d'un CD (`.bin`, `.wav`…) à côté d'un `.cue` reconnu : même machine que le `.cue`.
  6. Le reste est « non reconnu », avec la raison : extension partagée par plusieurs machines (`.zip`, `.bin`, `.cue`, `.chd` sans dossier de machine) ou format inconnu.
- Profondeur libre ; import À PLAT dans `roms/<machine>/` (règle de T27). Même destination deux fois : le premier est gardé, les autres sont des doublons signalés. Déjà dans « Mes fichiers » sous le même nom : jamais remplacé (« déjà présent » si même taille, « nom déjà pris » sinon).
- `js/ui/scan-preview.js` : aperçu dans la rubrique « Importer un dossier » : une case par machine trouvée (et une pour les BIOS) avec le nombre de fichiers, cochée par défaut ; déjà présents, noms déjà pris, doublons et non reconnus listés à part (20 noms au plus par liste) ; boutons « Importer (N fichiers) » et « Annuler ». Cases et boutons `data-nav` (clavier, manette, tactile).
- « Mes fichiers », rubrique « Importer un dossier » : sous « Choisir le dossier des jeux » (T38, inchangé), « Scanner mes roms » (sélecteur de dossier, si le navigateur le permet) et « Choisir des fichiers » (toujours : repli pour les navigateurs sans choix de dossier).
- Après l'import : message de fin de T38 et recherche des pochettes et des logos (T40, T42), comme après tout ajout de jeux.
- systems.json : champ facultatif `folderAliases` (noms de dossier courants d'une machine). Aucune liste de machines ailleurs (règle 2).
- Rien n'est envoyé (règle 5, hors la recherche des pochettes déjà autorisée), rien n'est mis en cache par le service worker (règle 6).

## Critères d'acceptation
1. Un fichier dont l'extension n'appartient qu'à une machine est reconnu, à toute profondeur, sans dossier de machine.
2. Une extension partagée (`.zip`, `.bin`, `.cue`, `.chd`) est reconnue par le nom du dossier (id, nom, alias, sans casse ni espaces) ; sans dossier, elle est « non reconnue » avec les machines possibles.
3. Le dossier l'emporte sur l'extension quand sa machine accepte l'extension ; sinon l'extension décide.
4. Les BIOS déclarés (neogeo.zip, kick40068.A1200…) et les fichiers d'un dossier `bios` vont dans `bios/` sous le nom exact ; jamais comme jeu.
5. Pistes d'un `.cue` reconnues avec lui.
6. Aperçu avant import : compteurs par machine, BIOS, non reconnus, doublons, déjà présents ; cases à cocher ; rien n'est copié avant « Importer ».
7. Import à plat, jamais d'écrasement d'un fichier de « Mes fichiers ».
8. Repli : « Choisir des fichiers » fonctionne sans choix de dossier (identification par extension et nom de BIOS).
9. Après l'import, message de fin et recherche des pochettes existante.
10. Navigable au clavier et à la manette ; boutons désactivés pendant la copie.

## Tests
`tests/rom-scan.test.mjs`, `tests/scan-preview.test.mjs`. Recette `tests/recette/scanner-roms.mjs` (Chromium, ordinateur et Pixel 7, vrai sélecteur de dossier et de fichiers, IndexedDB, fichiers factices).

## Limites
- Un `.zip` (ou `.bin`, `.cue`, `.chd`) hors d'un dossier nommé comme une machine n'est pas deviné : le contenu n'est pas lu (une archive d'arcade, de Neo Geo et de NES ont la même extension). Il est listé dans les non reconnus ; on peut l'ajouter par « Ajouter des jeux ».
- Les fichiers sont copiés dans le navigateur : la place de l'appareil limite les gros dossiers.
- Non essayé sur une vraie box Android.

## Vérification manuelle (Hicham)
Sur la box Android (ou le téléphone, ou le Mac dans Chrome) : Clone90, Mes fichiers, Importer un dossier, Scanner mes roms, choisis le dossier des roms (sinon « Choisir des fichiers » et sélectionne-les). Lis l'aperçu, décoche une machine pour voir, puis « Importer ». Reviens aux machines : chaque machine montre ses jeux.
