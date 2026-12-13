# Plan : base de compétences ECC dans ThinnyTT

Demande : « tu peux tous les intégrer dans ThinnyTT pour qu'il a une base de skills ? et en fonction des demandes ça appels les skills ? »

## 1. Objectif

Donner à ThinnyTT une base de compétences embarquée, et appeler celles qui répondent à chaque ordre. Rien n'est ajouté aux dossiers `~/.claude/skills` ou `~/.zcode/skills` : la base vit dans le dépôt et dans le bundle, et le démon la propose à l'agent.

## 2. Source

- Dépôt : <https://github.com/affaan-m/ECC> (Everything Claude Code, affaan-m), licence MIT.
- Version figée : tag `v2.2.3`, commit `c05b2d6614f62f6db0047669aa4eefb223d478f9`, 293 compétences sous `skills/` (le README en annonce 314), 4,4 Mo, 585 fichiers.
- 20 compétences contiennent des scripts (`.py`, `.sh`, `.js`...) que l'agent peut être amené à lancer.
- Le code a été importé en bloc, à une version figée, et non relu ligne par ligne. Un balayage de motifs limité (téléchargement envoyé à un shell, suppression de la racine, `sudo`, `chmod 777`, `/dev/tcp`, chaînes ressemblant à un secret) n'a rien trouvé ; ce n'est pas un audit complet.
- Aucun adaptateur ZCode n'existe dans ECC.

## 3. Conception retenue

Un mélange de choix déterministe et de jugement de l'agent :

1. **La base** est copiée dans `skills/ecc/` avec sa licence et un fichier `SOURCE.json` (dépôt, licence, version, tag, commit, date, nombre). `bun scripts/sync-skill-sources.mjs ecc <checkout ECC>` la remplace (le script `sync-ecc-skills.mjs` prévu ici a cédé la place au script multi-sources de `2026-12-03-plugin-sources.md`). `scripts/build-app.sh` la copie dans `Contents/Resources/skills`.
2. **Le démon** lit l'en-tête de chaque `SKILL.md` (nom, description, présence de scripts) et indexe la base une fois (`packages/daemon/src/skill-base.ts`, `skill-match.ts`).
3. **À chaque ordre**, un filtre lexical pur choisit une à trois compétences (`selectSkills`) :
   - repli des accents et des symboles, singulier grossier, lexique français vers anglais (120 mots), mots vides, expressions ;
   - chaque mot de l'ordre vaut une fois, pour la rareté du moins rare de ses synonymes ; la rareté est `ln(1 + N / df)` ;
   - une compétence gardée repose sur au moins deux mots de l'ordre, ou sur un mot rare porté par son nom ; elle doit couvrir 30 % au moins du vocabulaire de l'ordre ; ne sont gardées que celles à 40 % ou plus de la meilleure, en score et en couverture ;
   - un mot de l'ordre porté par le nom compte double ; un nom entièrement trouvé dans l'ordre est compté une deuxième fois ; les mots rares du nom absents de l'ordre pénalisent (`laravel-security` perd plus que `security-review`) ;
   - **une compétence nommée en toutes lettres dans l'ordre passe en tête**, quoi qu'il dise d'autre ;
   - un ordre réduit à un seul mot ne sélectionne qu'une compétence nommée avec un mot que presque personne ne tient.
4. **L'annonce** (`buildSkillsBrief`) est placée devant l'ordre : numérotés, nom, description et chemin du `SKILL.md` de chaque candidate, la consigne de lire en entier celles qui conviennent (la première au moins, sauf description manifestement hors sujet) et de les suivre, et « l'ordre garde le dernier mot ». L'ordre tapé est stocké tel quel dans le transcript ; une note système `Skills offered: a, b` est ajoutée après le message.
5. **Épinglage** : `sessions.pinned_skills` (colonne ajoutée par migration additive), cinq au plus par session. Une compétence épinglée part avec chaque ordre, en tête, même appel automatique coupé. Les rondes de continuation d'un objectif ne renvoient que les épinglées.
6. **Interface** : une ligne « Compétences » au-dessus du champ d'ordre montre ce qui sera annoncé (une requête `/api/skills/match` par brouillon, avec 200 ms de battement) ; la croix écarte une compétence proposée pour cet ordre (barrée, rétablissable) ou désépingle une compétence épinglée ; « Épingler » ouvre un sélecteur qui cherche dans la base à travers le démon. Les réglages montrent la base, sa provenance, une recherche et la case d'appel automatique.
7. **Commande** `/skill <nom>`, `/skill off <nom>`, `/skill` (liste), sans tour de modèle.
8. **Routes** : `GET /api/skills/base?q=`, `GET /api/skills/match?q=`, `PATCH /api/sessions/:id/skills` ; `skipSkills` accepté par la route des messages.
9. **Réglage** `skillAutoSelect` (vrai par défaut) ; `THINNY_SKILLS_DIR` force le dossier de la base ; sinon `<démon>/skills`, `<démon>/../Resources/skills`, `<dossier courant>/skills`, `<dépôt>/skills`. La base est facultative : sans elle, rien ne change (les tests du démon restent hermétiques).

## 4. Étapes

1. Relever la source et la copier (`skills/ecc`, `SOURCE.json`, `scripts/sync-ecc-skills.mjs` depuis remplacé par `scripts/sync-skill-sources.mjs`, `build-app.sh`).
2. Types partagés (`BaseSkill`, `SkillBaseInfo`, `pinnedSkills`, `skillAutoSelect`).
3. Sélecteur lexical et annonce (`skill-match.ts`, `skill-base.ts`).
4. Démon : colonne, migration, `sendMessageToSession`, `pinSessionSkills`, `matchSkills`, commande `/skill`, routes.
5. Interface : `SkillBar`, compositeur, inspecteur, réglages, note du transcript, i18n FR/EN, CSS.
6. Tests, vérification sur démon isolé et dans un navigateur, un tour réel, test de bout en bout sur le bundle, documentation.

## 5. Contraintes

- Les 16 règles d'interface de `~/.zcode/AGENTS.md` (pas de Lucide, pas de dégradé, pas de flou, bordures neutres, 200 ms au plus, aucun tiret cadratin, boutons visibles au repos, aucun soulèvement au survol).
- Règles Mimosa : pas d'identifiant en dur, uniquement `http/https` et refus des adresses locales pour les requêtes du démon (aucune nouvelle requête sortante ici).
- Aucun commit (la porte Mimosa refuse toujours le premier commit du dépôt).
- L'agent tourne en accès complet : les compétences qui contiennent des scripts peuvent les lancer.

## 6. Écart entre le plan et la réalisation

- **Pondération reprise en cours de vérification.** La première version additionnait les synonymes d'un même mot et triplait le poids d'un mot rare trouvé dans un nom. Deux défauts vus en essai : « revue de sécurité, puis corrige » proposait `django-security` et `laravel-security` à la place de `security-review` ; « fix the failing test in the checkout flow » proposait des compétences « flow ». Un mot compte maintenant une fois, et un mot porté par un nom compte double au lieu de triple.
- **Compétence nommée.** Le tour réel a montré que « applique la compétence tdd-workflow » proposait `django-tdd`, `laravel-tdd`, `quarkus-tdd` : l'agent avait dû chercher la compétence lui-même avec `find`. Une compétence nommée en toutes lettres passe désormais en tête.
- **Voyage.** « réserve un billet de train » appelait `ito-training` (« train » replié avec « training »). Des expressions retirent « train » du vocabulaire dans ce contexte (billet de train, en train, train de).
- **Mise en page.** Dans l'inspecteur de 320 px, le bouton « Épingler une compétence » recouvrait la croix de la puce. Le conteneur des puces ne descend plus sous la largeur de son contenu, le bouton dit « Épingler » et passe à la ligne quand il manque de place.
- **Clavier.** Le sélecteur ne réagissait qu'à la souris et Entrée dans son champ envoyait l'ordre. Entrée épingle maintenant le premier résultat, Échap ferme, le focus revient au champ d'ordre.
- Pas d'adaptateur ZCode pour ECC, pas d'installation dans les dossiers de compétences de la machine : la base est proposée par le prompt, ce qui vaut pour tous les agents.

## 7. Limites assumées

- Le filtre est lexical. Il a été réglé sur sa propre table d'ordres (35 ordres), qui n'est donc pas une mesure sans biais. Sur une trentaine d'ordres jamais vus, il propose la bonne compétence ou rien dans la plupart des cas ; il propose encore des candidates discutables sur certains ordres (« écris un test pour la fonction de connexion » donne `laravel-tdd`, `fastapi-patterns`, `browser-qa` ; « revue du design de la page » met `frontend-design-direction` en troisième).
- L'agent tranche entre les candidates. Le tour réel l'a montré : mal conseillé, il a trouvé la bonne compétence seul. Bien conseillé, il lit le `SKILL.md` et le suit.
- Les compétences sont celles d'ECC, écrites pour Claude Code. Les descriptions sont en anglais ; les annonces à l'agent sont en anglais.
- Une compétence proposée coûte à l'agent la lecture d'un `SKILL.md` (plus les fichiers de son dossier).

## 8. Vérification (2026-12-03)

- `bun run typecheck` : propre sur les trois paquets.
- `bun test packages/daemon/tests packages/shared/tests packages/ui/tests` : 134 tests, 0 échec (dont 21 sur les compétences côté démon, 4 côté interface). La table d'ordres : 35/35.
- `bun test ./tests/e2e-bundle.test.ts` : 7 tests, 0 échec. Le démon du bundle est lancé hors du dépôt ; la base est servie depuis `Contents/Resources/skills`, une commande en français trouve `security-review`, une compétence nommée passe en tête, un ordre de voyage ne propose rien, l'épinglage et `/skill` répondent sans tour de modèle.
- Démon isolé (port 47399, base de données temporaire) et navigateur : réglages (provenance, liste plafonnée à 60 avec le compte, recherche « sécurité » 22 résultats et « dépendances » 16, « aucune compétence ne correspond »), barre du compositeur (suggestion automatique, écartement puis rétablissement, épinglage au sélecteur par Entrée, appel automatique coupé depuis les réglages), commande `/skill`.
- Un tour réel avec Claude Code : ordre « applique la compétence tdd-workflow..., sans modifier aucun fichier ». Le transcript montre la note `Compétences proposées`, un appel `find` puis un appel Lecture de `skills/ecc/tdd-workflow/SKILL.md`, et une réponse en trois lignes (RED, GREEN, REFACTOR). Aucun fichier modifié. Ce tour a servi à trouver le défaut de la compétence nommée (voir 6).
- `impeccable detect` sur les fichiers d'interface modifiés : deux avis, tous deux sur des rayons de bordure déjà présents (`console.css` lignes 1240 et 1924), rien dans le code ajouté.
- Non vérifié : le comportement des agents autres que Claude Code devant l'annonce (ZCode, Hermes, ACP), et le lancement effectif des scripts d'une compétence.
