# T57 : synchro Mac / téléphone plus claire

**Branche** : `claude/project-thread-nanob6` - **Version** : 0.57.0
**Demandé par** : Hicham (2026-11-28) : « il va falloir changer l'UI. Ce n'est pas clair, il faut ajouter un bouton ON/Off. Et un bouton rechercher l'appareil à distance, pour être sûr que l'on lance l'action. » Plan validé (« Oui, lance »). Ajout du 2026-11-28 : « sans faire exprès j'ai appuyé sur oublier le téléphone. Et je n'arrive pas à arrêter cette action. »

Aujourd'hui (T51), le panneau du Mac est un long texte avec plusieurs boutons sans état net, et le téléphone balaie le réseau dès « Associer » ou « Synchroniser maintenant », sans dire s'il a trouvé le Mac ni pourquoi il échoue.

## Critères d'acceptation
1. Mac : en haut du panneau « Partager avec le téléphone », un interrupteur « Partage avec le téléphone » (ON/OFF, `role="switch"`) et son état « En marche » / « Arrêté ». Le même interrupteur allume et éteint.
2. Mac : arrêté, seuls l'interrupteur, une phrase courte, la note de sécurité et « Fermer » sont visibles (ni adresse, ni mot de passe, ni options) ; clavier et manette sautent les boutons cachés.
3. Mac : en marche, l'adresse du Mac, le mot de passe (champ + bouton), 3 étapes numérotées courtes, l'encadré « Une seule fois, sur Android : installer le certificat du Mac », puis les options (accepter les jeux, oublier les téléphones).
4. Mac : « Oublier les téléphones associés » demande une confirmation qui explique ce qu'il fait ; focus sur « Annuler » ; Annuler (ou tout autre bouton) n'envoie rien ; seul un 2e appui sur « Oui, oublier les téléphones » oublie.
5. Téléphone : non associé, la rubrique montre les étapes numérotées et un bouton « Rechercher le Mac » (adresse facultative) ; pas de champ mot de passe avant un Mac trouvé.
6. Téléphone : « Rechercher le Mac » est le seul déclencheur du balayage du réseau local ; le résultat est affiché : « ✓ Mac trouvé : nom (adresse) », ou « ✗ » avec les causes probables (adresse saisie ou connue : refus immédiat = certificat non installé, partage arrêté, Chrome ; pas de réponse = autre Wi-Fi, veille, pare-feu, partage arrêté ; rien de connu : toutes les causes).
7. Téléphone : Mac trouvé, mot de passe puis « Associer » : association au Mac trouvé seulement (aucune nouvelle recherche), sans synchroniser ; la personne touche « Synchroniser maintenant ».
8. Téléphone associé : « Synchroniser maintenant » et « Envoyer mes jeux au Mac » n'essaient que l'adresse connue et le nom .local ; introuvable : « Touchez Rechercher le Mac ». « Rechercher le Mac » reste disponible et garde une nouvelle adresse seulement si ce Mac accepte le jeton.
9. Synchro automatique à l'ouverture inchangée : téléphone déjà associé seulement, sans balayage, silencieuse si le Mac ne répond pas.
10. Sécurité inchangée : adresses privées ou .local en HTTPS, pas de cookie ni de référent, jeton envoyé seulement au Mac trouvé, serveur en lecture seule sauf T44/T53.

11. QR code (ajout validé par Hicham le 2026-11-28 : « je valide le QR code ») : en marche, le Mac affiche un QR code ; il contient `https://hnaoai.github.io/Clone90/#/fichiers?mac=<adresse>&code=<code>` (code de 128 bits, 10 min, usage unique, gardé en mémoire ; arrêter le partage l'efface). Scanné, Clone90 s'ouvre sur « Mes fichiers », retire le code de l'adresse, vérifie que le Mac répond et propose « Associer avec le QR code », sans mot de passe. Code mal formé : refusé ; faux : compté comme un mauvais mot de passe ; déjà utilisé ou périmé : message « scannez le nouveau QR code ».

## Vérification manuelle (Hicham)
1. Sur le Mac : « Dossiers », « Partager avec le téléphone » : l'interrupteur dit « Arrêté » ; allumez-le : « En marche », adresse et mot de passe apparaissent.
2. Touchez « Oublier les téléphones associés » : une confirmation apparaît, « Annuler » ne fait rien.
3. Sur le téléphone : « Mes fichiers », « Synchroniser avec le Mac », « Rechercher le Mac » : le résultat s'affiche (trouvé, ou les causes probables). Si introuvable, saisissez l'adresse affichée sur le Mac et recherchez de nouveau pour une cause plus précise.
4. Mac trouvé : mot de passe, « Associer », puis « Synchroniser maintenant ».
5. QR code : partage en marche, scannez le QR code du Mac avec l'appareil photo du téléphone : Clone90 s'ouvre, « Associer avec le QR code », puis « Synchroniser maintenant ». (Le QR code n'a été relu que par un décodeur écrit dans les tests : c'est le premier vrai scan.)
