# Mesures : le mouvement qui explique (2026-12-19)

## La paire

- Avant : l'interface en service depuis le 19 décembre à 11 h 17 (`index-BrTVVJ9j.js`, `index-fTQfP0vO.css`), servie par un démon d'essai isolé sur le port 47412.
- Après : la même plus le mouvement, construite le même jour après les deux corrections de la sonde (`index-CcJt-QdX.js`, `index-xxW0VrlB.css`), servie par un second démon d'essai isolé sur le port 47411.
- Les deux démons d'essai : jetons jetables, dossiers d'accueil vides, aucune instance d'agent détectée, mêmes données de démonstration (le script `demo-seed.ts`, exécuté sous le démon qui tourne), mêmes réglages (Expert, tableau Simple, thème sombre, français), fenêtre de 1240 × 852 à l'échelle 2.
- Trois lectures : dans la page à vitesse réelle (une lecture par image, `requestAnimationFrame`, Chromium) ; dans le moteur de la fenêtre (sonde WKWebView, `webkit-probe.m`) ; sur film (recordeuse de Playwright, 25 images par seconde).
- Une seconde paire, l'après-midi : le mode Expert a été fermé par un drapeau (`1134743`, une autre session, mise en service à 15 h 21), et l'interface en service a changé deux fois pendant la ronde (15 h 19 puis 16 h 03, commit `ef2adf9`, `index-BB1QGI77.js`, `index-7uVcMXJG.css`). Les lectures du mode Expert ci-dessous ont été prises avant sa fermeture, sur l'interface en service à 11 h 17 ; elles restent vraies pour les composants. La seconde paire lit l'espace Simple, le seul ouvert des deux côtés : avant, l'interface en service depuis 16 h 03 ; après, le commit `ef2adf9` plus les fichiers de la ronde, construit dans un export propre (`index-CDLTtVTn.js`, `index-B_QoSej_.css`). Les réglages d'essai sont alors le Simple, le thème sombre et le français.

## Au repos

Neuf vues capturées avant et après : tableau sombre, tableau clair, tableau Avancé (19 fiches), budget, page d'une session avec sa carte d'accord, réglages, Jarvis en mode Simple clair, fenêtre minimale 900 × 600, tâches. Huit identiques au pixel près (0 pixel différent), la neuvième (tableau sombre) à un pixel près. Les deux corrections faites après ces captures ne touchent rien au repos.

Dans l'espace Simple, sur la seconde paire : sept vues dans chaque schème (Discuter, Tâches, Projets, Activité et budget, Mémoire et règles, Réglages, retour à Discuter), sombre et clair. Quatre identiques au pixel près dans chaque schème ; les trois autres ne diffèrent que par des données d'essai (l'heure des entrées d'origine, les deux bases ayant été semées à une minute d'écart ; le chemin des projets d'essai, qui contient le nom du dossier d'essai) : 0,006 % à 0,13 % des pixels.

## Dans la page, à vitesse réelle (Chromium, une lecture par image)

### Une ligne change de groupe (une session en cours qui échoue)

Même geste des deux côtés : la ligne « Nettoyage du script de build » quitte « En cours » (502 px) pour « En échec » (240 px), 262 px plus haut, et les lignes qu'elle passe descendent de 56 px.

- Avant : image 1 à 0 ms, la ligne à 502 px ; image 2 à 9 ms, la ligne à 240 px. La tête du groupe « En échec » et les lignes du dessous passent de 372 px à 428 px dans la même image. Aucune image intermédiaire.
- Après : une copie de la ligne porte son nouvel état de 502 px à 240 px en 200 ms : 442,1 px à 18 ms (23 % du chemin), 389,3 à 25 (43 %), 350,6 à 33 (58 %), 322,2 à 42 (69 %), 301,1 à 50 (77 %), 285,8 à 58 (83 %), 274,2 à 67 (87 %), 265,4 à 75 (90 %), 258,9 à 84 (93 %), 254 à 92 (95 %), 250,2 à 100 (96 %), 245,3 à 117 (98 %), 242,5 à 133 (99 %), 241 à 150, 240 à 192 ; la copie disparaît à 209 ms. La ligne elle-même attend, cachée, à sa place.
- Les lignes qu'elle passe glissent au lieu de sauter : la tête « En échec » va de 372 px à 428 px en 160 ms (388 à 18 ms, 400 à 25, 409 à 33, 415 à 42, 419 à 50, 424 à 67, 427 à 92, 428 à 117).
- Première lecture, sur l'ancienne base d'essai (une seule session en cours) : copie de 334 px à 184 px, fin à 200 ms, copie retirée à 216 ms, et la tête du groupe qui se vide s'efface en 120 ms (opacité 1 à 0,05 entre 8 et 124 ms).
- Sur film (25 images par seconde, lu à la place des points rouges le long d'une colonne du tableau) : avant, la ligne est à sa place finale dès l'image qui suit l'ancien état (40 ms) ; après, la copie est à son point de départ à la première image du changement, à 22 % du chemin à la suivante, passe la tête « En cours » à la troisième, est à 88 % à la quatrième, posée à la cinquième. `console/real-travel-strips.png`, `real-travel-before.gif`, `real-travel-after.gif`.
- Comment le geste a été produit : l'état de la session a été changé dans la base du démon d'essai pendant que la page tenait l'ancien état, puis la console a relu l'état par son bouton « Synchroniser » (l'exploration que le démon fait toutes les trente secondes). Le chemin est celui de la console : un état nouveau arrive, le tableau le lit.

### Le segment « Simple | Avancé » du tableau

- Avant : le choix actif passe de Simple à Avancé entre deux images (10 ms).
- Après : la page suit le clic après son aller-retour (9 ms ici, 19 à 22 ms mesurés dans WebKit), puis la copie va de 870,7 px à 928,9 px : 887,7 à 16 ms, 901,2 à 25, 915,4 à 41, 924,6 à 67, 928,1 à 100, 928,9 à 142 ; glissement de 160 ms, fini à 175 ms après le clic, copie effacée à 341 ms.

### Les onglets des réglages (Général vers Assistant)

- Avant : remplacement entre deux images (15 ms).
- Après : la copie part de 368 px (largeur 63,8) et grandit en avançant : 393,4 à 10 ms, 405,7 (71,2), 421,2 (80,5) à 26, 428,9 (86,3) à 51, 435,2 (88,8) à 94, 435,8 (89,2) à 127 ; fini à 169 ms.

### Le marqueur du jour choisi (budget, jour 10 vers jour 13)

- Avant : saut entre deux images.
- Après : 242,3 px à 8 ms, 255,8 à 17, 263,4 à 24, 268,9 à 33, 273,9 à 50, 275,8 à 67, 276,5 à 92, 276,8 à 100 ; transition de 120 ms, finie à 125 ms. Sur film : 30 %, 50 %, 79 %, 100 % du chemin sur quatre images.

### Une session en cours fermée

La copie de la ligne s'efface en 120 ms ; la ligne du dessous et la ligne du pli glissent de 160 ms (578 → 535,2 → 525,2 → 522,5 → 522 px) ; tout est fini en 170 ms environ. Une session annulée (en cours vers inactif) quitte son groupe de la même façon : copie qui s'efface (opacité 1 à 0,05 entre 8 et 125 ms, retirée à 133 ms).

### Un accord refusé (« Ajout du formulaire de contact »)

Sur le tableau (filtre « Tout »), la ligne reste dans son groupe et son point annonce le changement : échelle 1 → 1,141 → 1,205 → 1,230 → 1,242 → 1,250 (58 ms) → 1,016 → 1 (199 ms). Sur un tableau filtré sur « À valider », la ligne quitte le tableau : copie qui s'efface en 124 ms.

### Le point seul (spécimen)

Rien avant ; après : 1 → 1,250 à 70 ms → 1 à 200 ms. `gif/dot-strips.png`.

## Dans l'espace Simple (la seconde paire, une lecture par image dans la page, puis WebKit)

L'espace Simple n'a pas de bouton « Synchroniser » : sa page ne bouge que par les événements du démon. Le changement d'état est donc écrit dans la base d'essai par l'assistant de la boucle locale (`fail-helper.ts`, actions `clear` et `ask`, remises après chaque prise), puis la prise d'événements de la page est fermée depuis la page ; l'application la rouvre après sa seconde de délai et applique l'instantané que le démon lui envoie, comme après une coupure du réseau. Le chemin est celui de React : les sessions changent, les hooks lisent la page.

### Le point d'une carte de la vue Tâches (la dernière attente est levée)

- Avant : à 1315 ms après le début de la lecture, la liste change en un pas (huit cartes, la carte de « Ajout du formulaire de contact » remonte en tête, son point passe du gris au vert) ; aucune image intermédiaire.
- Après : le même pas à 1314 ms, et le point de la carte annonce son changement : échelle 1 (8 ms), 1,135 à 17, 1,203 à 25, 1,229 à 33, 1,242 à 42, 1,247 à 50, 1,25 à 67 ms ; puis 1,24 à 83, 1,208 à 100, 1,16 à 125, 1,112 à 150, 1,064 à 175, 1,016 à 200, 1 à 208 ms. L'anneau (son ombre) va de 0 à 3 px en 67 ms puis 6,74 px à 200 ms, sa part de couleur de 0,55 à 0. `gif/simple/tasks-before-dot.png`, `tasks-after-dot.png`, `tasks-before.gif`, `tasks-after.gif`.

### Le point de la barre des tâches, ancrée au dessus du composeur

- Avant : le point passe du gris au jaune entre deux images (120 et 121 du film, 40 ms) ; le texte passe de « 5 tâches en cours · 2 accords attendus » à « 5 tâches en cours ».
- Après : échelle 1 (8 ms), 1,14 à 16, 1,202 à 24, 1,25 à 66 ms, 1,224 à 91, 1,16 à 124, 1,08 à 166, 1,016 à 199, 1 à 208 ms. `gif/simple/bar-before-dot.png`, `bar-after-dot.png`, `bar-before.gif`, `bar-after.gif`.

### Une carte d'accord arrive dans le fil

Une session en cours demande un accord ; sa carte arrive en tête des cartes d'accord.

- Avant : deux cartes, puis trois à l'image suivante (1313 ms), la nouvelle déjà en place (opacité 1).
- Après : opacité 0 et 4 px plus haut à 8 ms, 0,30 à 16, 0,52 à 25, 0,67 à 33, 0,77 à 41, 0,84 à 49, 0,89 à 58, 0,92 à 66, 0,95 à 74, 0,977 à 91, 0,99 à 108, 1 à 141 ms ; deux transitions en cours jusque 166 ms, repos à 174 ms. `gif/simple/card-before-arriving.png`, `card-after-arriving.png`, `card-before.gif`, `card-after.gif`.

### Le marqueur du jour choisi, par un clic (Activité et budget)

- Avant : 614,6 px puis 687,3 px entre deux images (9 ms).
- Après : 614,6 à 9 ms, 643,7 à 17 (40 % du chemin), 660,5 à 25 (63 %), 670,1 à 33 (76 %), 676,8 à 41 (85 %), 681,2 à 50 (91 %), 683,6 à 58, 685 à 66, 686,1 à 75, 687 à 100, 687,3 à 117 ms ; repos à 134 ms. Sur le film, un disque jaune pâle reste sous le pointeur : c'est la cible du jour survolé, qui s'allume par son remplissage seul (16 %), et le marqueur passe dessus puis s'arrête dessus. `gif/simple/chart-before-zone.png`, `chart-after-zone.png`, `chart-zone-detail.png`, `chart-before.gif`, `chart-after.gif`.

### Dans le moteur de la fenêtre (WebKit, sonde étendue au Simple, les deux côtés)

- Onglets des réglages : après, une copie et un glissement de 40 à 160 ms, six animations en cours à 40 ms, deux à 160, copie retirée à 340 ms ; avant, aucune animation.
- Point d'une carte de la vue Tâches : après, 1 à 10 ms, 1,21 à 21, 1,24 à 33, 1,25 de 43 à 65 ms, 1,2 à 99, 1,1 à 152, 1 à 207 ms ; avant, la page n'a pas d'attribut de session sur ses cartes (le point change, sans annonce, lu dans Chromium).
- Point de la barre : après, 1,23 à 34 ms, 1,25 de 45 à 78 ms, 1 à 211 ms ; avant, 1 d'emblée.
- Carte qui arrive : après, opacité 0 à 11 ms, 0,56 à 21, 0,74 à 33, 0,9 à 55, 0,97 à 78, 1 à 122 ms, deux transitions en cours à 1320 et 1360 ms après le geste ; avant, opacité 1 dès la première lecture.
- Marqueur du graphique : après, 614,6 px jusqu'à 290 ms, 618,3 à 301, 658,4 à 312, 676 à 334, 683,2 à 345, 687 à 379, 687,3 à 401 ms ; avant, 614,6 puis 687,3 entre 283 et 294 ms.
- Images : `console/webkit-simple-before-*.png` et `console/webkit-simple-after-*.png` (les cinq vues rendues par le moteur de la fenêtre).

## Dans le moteur de la fenêtre en mode Expert (WebKit, sonde WKWebView sur la page de la console d'essai, avant la fermeture du mode)

- Segment : avant la correction, la page suit le clic à 22 ms, après l'image où la copie renonçait : saut. Après la correction : aller-retour de 19 ms, glissement de 40 à 160 ms, fini à 200 ms.
- Onglets des réglages : copie présente, glissement de 40 à 120 ms, fini à 200 ms.
- Marqueur du budget : avant la correction, aucune transition au deuxième choix (la clé de l'élément changeait) ; après la correction, transition en cours à 340 et 400 ms, et à 940 ms (deuxième choix).
- Ligne en cours fermée, visible : copie qui s'efface de 40 à 120 ms, décalage de 160 ms, fini à 200 ms ; la page a suivi à 30 ms environ.
- Accord refusé : point du tableau 1,246 à 40 ms, 1,156 à 120, 1 à 260 ms.
- Les minuteries ne sont pas ralenties (une minuterie de 300 ms sonne à 300 ou 302 ms) ; les aller-retour vers le démon prennent 4 à 22 ms.
- Images : `console/webkit-seg.png`, `webkit-tabs.png`, `webkit-board.png`, `webkit-approval.png`, `webkit-chart.png` (page rendue par le moteur de la fenêtre à la fin de chaque scénario).

## Le spécimen (les composants de la console, des données fausses, un geste par page)

- WebKit : `board/fail`, une copie qui se déplace, 8 animations à 40 ms, fini avant 260 ms, le point à 1,245 à 40 ms ; `board/finish`, copie qui s'efface ; `board/new`, 5 animations jusqu'à 160 ms ; `seg`, glissement jusqu'à 200 ms, copie effacée à 340 ms ; `kpi`, les quatre chiffres roulent de 0 à 160 ms (`$0,00|$5,19|$8,47|$6,81` vers `$1,38|$7,63|$12,45|$4,37`) ; `approval`, opacité de la carte 0,847 à 40 ms, 1 à 200 ms ; `list`, point de 200 ms.
- Chromium : les paires de `gif/` (board-fail, board-wait, board-finish, board-new, chart, kpi, approval, choice-seg, choice-tabs, choice-ptabs, dot).
- Réduire les animations (réglage du système) : aucune copie, aucune animation, l'état final d'un bloc.

## Ce qu'un film ne montre pas

- À 25 images par seconde, un glissement de 160 ou 200 ms sur la courbe d'arrivée tient dans une à quatre images intermédiaires : la lecture image par image dans la page, et les rafales, le montrent seuls.
- Les rafales (`console/burst-seg-strips.png`, `console/burst-tabs-strips.png`) : le moteur a joué les animations 40 fois plus lentement, une image capturée toutes les 17 à 25 ms, chacune estampillée de son temps réel depuis le geste (de 1 à 45 ms). Elles montrent le chemin, pas la durée.
- Les films de la recordeuse pendant un geste ralenti ont été écartés : leur horloge ne suit pas le ralenti du moteur.

## Trois défauts trouvés par les prises et corrigés le même jour

1. Le segment du tableau sautait dans le moteur de la fenêtre : la page suit le clic seulement après un aller-retour de 19 à 22 ms, et le glissement renonçait à l'image suivante. Le glissement attend maintenant sa page jusqu'à 200 ms (`awaitingPage`), sans rien montrer de l'attente.
2. Le marqueur du jour choisi ne glissait qu'au premier choix : l'élément changeait de clé entre le premier et le deuxième. Il garde maintenant une seule clé.
3. Dans la vue Tâches, le point d'une carte n'annonçait rien : le hook ne relisait les points qu'au changement des sessions, et la liste est montée à l'ouverture de la vue sans que les sessions changent, donc ses cartes n'avaient jamais été vues avant leur changement. Trouvé par la prise sur la vraie page (un rendu serveur ne peut rien montrer de tel) ; le hook relit maintenant les points après chaque rendu de son composant, et un test tient qu'il ne prend plus de source.

## Ce qui n'est pas vérifié

- Le mouvement à l'œil dans sa propre fenêtre, après la mise en service.
- Le glissement des onglets dans les thèmes clairs autres que Menthe (spécimen).
- Les onglets d'un projet dans WebKit (le scénario du spécimen ne les couvrait pas ; même code que le segment et que les onglets des réglages), et dans l'espace Simple.
- Une ligne qui va d'un groupe vers la liste du dessous ou en revient : mesuré comme un départ et une arrivée, pas comme un déplacement.
- Dans l'espace Simple : le point d'une ligne de la fenêtre qui s'ouvre au dessus de la barre des tâches, et celui d'une carte de mission du fil (les données d'essai n'ont aucune mission en cours) : même hook et même fonction que les deux points mesurés, non filmés.
- Le disque pâle sous le pointeur du graphique dans les thèmes clairs (lu dans le thème sombre seul).
- Le mouvement du mode Expert après sa réouverture : ses composants gardent leur code, lu avant la fermeture.
