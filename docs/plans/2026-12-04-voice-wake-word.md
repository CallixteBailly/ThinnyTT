# Plan : voix sans les mains (mot de réveil, nom modifiable, double lecture)

Demande : « declenchement deux fois lorsqu'il me repond / le nom de l'assistant peux etre changer et je peux declencher directement le la discussion lorsque je fais hello suivi du nom ou le nouveau nom donc tu dois donner les acces micro tout le temps ». Plan approuvé, mis en œuvre le 4 décembre 2026.

## 1. Diagnostic

- **Double lecture.** La réponse arrive au synthétiseur par deux chemins : le shell natif la lit sur l'événement `assistant.speak` (avec une déduplication sur `speakId`), et la page web, qui reçoit le même événement, renvoie au shell un ordre « parle » qui passe outre cette déduplication. Le shell coupe alors la réponse et la relance depuis le début. L'historique de la matinée le confirme : « Météo Paris » à la voix a produit un seul ordre et une seule réponse.
- **Nom en dur.** Le nom par défaut de l'assistant était écrit en dur dans 18 textes de l'interface, 10 des tables natives, 2 prompts du démon et l'indice de reconnaissance.
- **Micro toujours actif.** Le mode existait, sans mot de réveil : chaque phrase était un ordre. Sa reconnaissance ne redémarrait pas quand elle s'arrêtait d'elle-même (silence, environ une minute d'audio).
- **Fait mesuré sur le Mac** (macOS 26.3.1) : `supportsOnDeviceRecognition` n'est vrai que pour `en-US`. Le français passe par les serveurs d'Apple.

## 2. Conception

1. **Une seule lecture.** Dans le shell, la page ne lit plus rien : `voice-speak.ts` décide (`webSpeaksAssistantReplies`), la lecture sur la réponse HTTP est retirée. Dans un navigateur seul, la page lit sur l'événement.
2. **Nom** (`assistantName`, 24 caractères, lettres, chiffres, apostrophes, tirets, points). Réglage `assistantName` dans les réglages, passé en paramètre des textes (`{name}`) dans l'interface et les tables natives ; prompts et titres de session du démon ; indice de reconnaissance. « Comment tu t'appelles », « quel est ton nom », « who are you » sont répondus par le nom, sans modèle.
3. **Mot de réveil** (`wakeWordEnabled`, activé par défaut, n'agit que sous « Micro toujours actif »). Trois états vocaux s'ajoutent à la machine : `standby` (veille), l'ordre après réveil, la relance.
   - Veille : reconnaissance `en-US` sur l'appareil quand le modèle y est (`requiresOnDeviceRecognition`), sinon celle de la langue réglée. Elle est renouvelée toutes les 120 s ou dès qu'elle s'arrête, avec un délai qui croît, et abandonne après 6 échecs d'affilée.
   - Comparateur (`WakePhrase.m`, pur Foundation) : salutations hello, bonjour, salut, hey, ok (et variantes), puis le nom ; accent et casse ignorés ; un mot de remplissage toléré ; une lettre ajoutée, perdue ou un nom coupé tolérés ; seuls les dix derniers mots sont regardés ; le nom seul ne réveille pas.
   - Réveil : son de deux notes, puis la reconnaissance de l'ordre prend le relais avec les 1,5 s d'audio gardées avant le réveil. L'ordre part après 1,8 s de silence. La phrase de réveil est retirée de l'ordre ; un nom appelé sans ordre répond « Oui ? ».
   - Après une réponse : 350 ms de garde, puis une relance sans mot de réveil pendant 20 s, puis retour en veille. Après un réveil sans parole : 12 s, puis retour en veille.
   - `Option+Space` prend un ordre sans mot de réveil ; pendant une écoute, il revient en veille sans envoyer.
4. **Interfaces.** Champ « Nom de l'assistant » et case « Réveiller par « hello {name} » » dans les réglages ; humeur « En veille » ; entrée « Mot de réveil : hello {nom} » dans le menu ; le tiroir du shell montre « En veille - Dites « hello {nom} » ». Le Slime en veille est statique comme au repos (aucune horloge), seul son bleu change.
5. **Auto-test.** `thinnytt://wake-test` dit « hello <nom> » une fois et rend son résultat comme texte du Slime : entendu (avec ce que la veille en a compris), non entendu, veille non démarrée (micro ou reconnaissance refusée), ou mode éteint.
6. **Journal.** `~/.thinnytt/logs/voice.log` : changements d'état, permissions, erreurs, étapes du mot de réveil et de l'auto-test. Jamais ce que le micro a entendu.

## 3. Écarts par rapport au plan approuvé

- **Pas de ligne sous le Slime en veille.** Le plan prévoyait de montrer la phrase à dire comme sous-titre. Ce sous-titre aurait caché en permanence ce qui demande attention (validation, session active) et serait resté affiché des heures. La phrase est dans le tiroir ; le sous-titre reste libre.
- **Retour du micro armé.** Une réponse non lue (voix coupée), une requête en échec ou une capture du tableau de bord laissaient le micro éteint alors que le mode « toujours actif » était coché. Il revient une seconde après, sauf après une erreur de reconnaissance (dite une fois, pour ne pas répéter l'échec en boucle).
- **Délai réellement appliqué.** Quatre `dispatch_after` du shell (garde après parole, délai de reprise, attente de l'auto-test) passaient des secondes là où l'API attend des nanosecondes : les délais expiraient aussitôt. Corrigé.
- **Auto-test.** Le synthétiseur qui rendait la phrase était libéré avant la fin : aucun résultat ne venait. Le rendu garde maintenant son synthétiseur, s'arrête sur un buffer vide, sur le délégué ou au bout de 8 s, et ne rend son résultat qu'une fois. La phrase est jouée 0,6 s après l'armement, pour que la veille entende la première syllabe.
- **Deux constructions** au lieu d'une : la deuxième porte le journal et la correction de l'auto-test.

## 4. Vérification

- Typecheck des trois paquets : rien à signaler.
- Tests unitaires : 108 (partagé et démon) + 42 (interface) + 6 (comparateur natif, compilé par `clang` dans le test).
- Bundle puis ses 7 tests de bout en bout, avec les réglages `assistantName` et `wakeWordEnabled` et l'état vocal `standby` (accepté, un état inconnu est refusé).
- Détection des 16 règles d'interface sur les fichiers modifiés : rien.
- Shell natif compilé sans avertissement.
- **Sur la machine, à la relance** : les réglages sont pris (`always-on=1 wake=1`), la veille tente de s'armer et demande les autorisations. Le journal lit `permissions mic=0 speech=0` : macOS n'a plus de consentement pour l'app reconstruite. La veille s'arme dès que Microphone et Reconnaissance vocale sont rendus à ThinnyTT.

## 5. Ce qui reste à faire sur la machine

Les étapes ci-dessous demandent la voix et les haut-parleurs, et les autorisations ci-dessus.

1. Dire « hello Thinny » puis un ordre, et vérifier que la réponse n'est lue qu'une fois.
2. `open "thinnytt://wake-test"` et lire le résultat.
3. Changer le nom dans les réglages et réessayer avec un nom francisé.
4. Mesurer la mémoire au repos en veille.

## 6. Limites

- Le point orange du microphone reste allumé en permanence dans ce mode.
- Toute voix qui dit « hello <nom> » dans la pièce ou dans une vidéo réveille l'assistant.
- L'ordre (et les 1,5 s avant le réveil, donc la phrase elle-même) part chez Apple pour être reconnu en français, sauf modèle français installé sur l'appareil.
- Pendant les 20 s qui suivent une réponse, le micro est ouvert sans mot de réveil.
- La fiabilité du réveil avec un nom francisé et un accent français n'a pas pu être mesurée : le comparateur tolère une lettre d'écart, pas plus.
- L'auto-test dépend du retour acoustique des haut-parleurs vers le micro : au casque, il dit « non entendu » alors que la voix réelle fonctionne.
- Après chaque reconstruction de l'app (signature refaite), macOS retire à ThinnyTT ses autorisations : Microphone, Reconnaissance vocale, Accessibilité, Enregistrement de l'écran.
- Aucun commit (la porte Mimosa refuse toujours le premier commit du dépôt).
