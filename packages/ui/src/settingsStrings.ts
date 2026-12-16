import type { UiLang } from "./i18n";

/**
 * The words of the settings page, in both languages of the interface: the tabs, what a tab says
 * when it holds a blocker, and the line under each setting that says what the setting does.
 *
 * The first labels (Langue, Voix, Fournisseur) stay in i18n.ts and are reused through t(). The
 * interface says "tu", with the straight apostrophe.
 */

export const SETTINGS_STRINGS = {
  fr: {
    tabsLabel: "Catégories de réglages",
    tabGeneral: "Général",
    tabAssistant: "Assistant",
    tabVoice: "Voix",
    tabAgents: "Agents",
    tabSkills: "Compétences",
    tabMac: "Contrôle du Mac",
    tabMessages: "Messages",
    tabServices: "Services externes",
    tabProjects: "Projets",
    // Why a tab wears a dot; read aloud, never shown
    attentionKey: "clé API de l'assistant manquante",
    attentionPermission: "autorisation macOS requise",
    attentionAgent: "agent introuvable",
    saveFailed: "Le démon n'a pas gardé ce réglage : il est revenu à sa valeur d'avant.",
    // Général
    langDesc:
      "Langue de la console, de la voix et des réponses de l'assistant. Auto suit la langue de ce Mac.",
    defaultAgentDesc:
      "Agent d'une nouvelle session et d'un nouveau projet quand aucun autre n'est choisi.",
    // Assistant
    groupIdentity: "Identité",
    groupModel: "Modèle et accès",
    groupBehaviour: "Comportement",
    providerDesc: "Qui fournit le modèle qui répond à l'assistant.",
    modelDesc: "Le modèle que l'assistant utilise pour te répondre.",
    modelPresetDesc: "Les modèles connus du fournisseur. Modèle personnalisé pour un identifiant exact.",
    modelExactDesc: "L'identifiant exact du modèle, quand il n'est pas dans la liste.",
    keyKeptDesc:
      "Une clé est enregistrée dans le Trousseau macOS. Laisse le champ vide pour la garder.",
    keyKeptPlaceholder: "Clé enregistrée, laisse vide pour la garder",
    keyMissingAuto:
      "Aucune clé : l'assistant ne discute pas, il ne traite que des commandes. Colle une clé Z.ai ici ; pour un autre fournisseur, donne aussi une URL API.",
    keyMissingProvider:
      "Aucune clé pour {provider} : ni dans l'environnement ({env}), ni dans le Trousseau macOS. L'assistant ne peut pas répondre.",
    keyMissingCompat: "Aucune clé : l'assistant ne peut pas répondre. Colle une clé ici.",
    autonomousDesc:
      "Une demande de cinq mots et plus est proposée comme une mission. Elle part seulement après ton accord.",
    retriesDesc:
      "Nouveaux essais d'une étape de mission en échec, avant que la mission ne se mette en pause.",
    // Voix
    voiceModeDesc:
      "Local garde la voix sur ce Mac : reconnaissance et synthèse du système. Cloud envoie l'audio de tes ordres et le texte des réponses au démon, qui les fait transcrire et synthétiser en ligne.",
    ttsDesc:
      "Laisse l'assistant parler. Éteinte, aucune réponse n'est lue, même avec la lecture des réponses activée.",
    autoSpeakDesc:
      "Chaque réponse de l'assistant est lue dès qu'elle arrive. Demande aussi la sortie vocale.",
    alwaysOnDesc: "Le micro reste armé entre deux ordres : pas de raccourci à presser.",
    hotkeyValue: "Option+Espace",
    hotkeyDesc:
      "Déclenche un ordre. Micro toujours actif : il arrête l'écoute, ou revient au mot de réveil.",
    // Agents
    agentModelDesc: "Modèle d'une nouvelle session avec cet agent, quand le formulaire n'en donne pas.",
    acpCommandDesc: "La commande qui lance l'agent ACP personnalisé. Sans commande, il reste non configuré.",
    compactionDesc:
      "Part de la fenêtre de contexte à partir de laquelle une session est compactée une fois son tour fini. Claude Code et ZCode suivent cette ligne ; Hermes garde la sienne.",
    turnIdleDesc:
      "Durée pendant laquelle un agent peut ne rien écrire avant que son tour soit annulé : un outil bloqué, un réseau arrêté, une question inattendue. Un tour qui continue s'exécute aussi longtemps que son ordre le demande, et un agent qui attend ton accord n'est pas silencieux.",
    // Contrôle du Mac
    computerUseDesc: "Prête ses outils d'écran aux tâches : clics, clavier, applications, captures.",
    requireApprovalDesc: "Chaque action interactive sur l'écran attend ton accord.",
    permissionDesc:
      "Accès que macOS accorde à ThinnyTT. À accorder dans Réglages Système tant qu'il est requis.",
    // Projets : what a project works with, and what is kept about it
    projectsEmpty:
      "Aucun projet pour l'instant. Ajoute-en un depuis la console : son dossier suffit. Tu choisis ici ce qu'il travaille.",
    projectFolder: "Dossier du projet",
    projectSkillsTitle: "Compétences du projet",
    projectSkillsHint:
      "Rien de coché : toute la base, comme pour les autres projets. Les compétences seules passent dans chaque ordre du projet ; le choix automatique ne cherche que dans les dépôts cochés.",
    projectSkillsSingle: "Compétences seules",
    projectSkillsNoSingle: "Aucune pour l'instant. Le choix automatique s'en charge.",
    projectSkillsRemove: "Retirer {name} du projet",
    projectSkillsSearch: "Chercher dans la base",
    projectSkillsSearchPlaceholder: "Un mot, en français ou en anglais",
    projectMemoryTitle: "Mémoire du projet",
    projectMemoryHint:
      "Ce que les agents retiennent pour ce projet et lisent avant chacun de ses ordres. Elle est à part de celle des autres projets et de ce que l'assistant sait de toi.",
    projectMemoryLearn: "Apprendre après chaque ordre",
    projectMemoryLearnDesc:
      "Après chaque ordre lancé dans un projet, le modèle de l'assistant retient ce qui compte pour ce projet : décisions, façons de faire, leçons d'un échec.",
    projectMemoryAddLabel: "Retenir une note pour ce projet",
    projectMemoryAddPlaceholder: "ex. Les tests se lancent avec bun test",
    projectMemoryForgetAll: "Oublier la mémoire de ce projet",
    projectMemoryUnread: "Le démon n'a pas répondu : la mémoire de ce projet n'a pas pu être lue.",
    // Said by a row while the daemon reads what it will show
    reading: "Lecture en cours…",
    // Général : the phone that commands this Mac
    groupPhone: "Depuis le téléphone",
    phoneHint:
      "Relie ton téléphone une fois : ouvre sur lui l'adresse ci-dessous, sur le même réseau, puis entre le code affiché ici. Il donne des ordres, suit les sessions et répond aux validations, comme toi sur ce Mac. Les réglages et les clés restent ici.",
    phoneEnabledLabel: "Accepter les téléphones reliés",
    phoneEnabledDesc: "Une seconde porte du démon, ouverte sur le réseau. Éteinte, rien n'écoute hors de ce Mac.",
    phoneNotListening: "Le démon n'écoute pas : le port est sans doute pris par un autre programme.",
    phoneAddressLabel: "Adresse à ouvrir sur le téléphone",
    phoneAddressDesc:
      "Sur le réseau de ce Mac. Hors de chez toi, passe par un réseau privé comme Tailscale : les mots circulent en clair sinon.",
    phoneNoAddress: "Aucune adresse trouvée pour ce Mac sur le réseau.",
    phonePairLabel: "Code de liaison",
    phonePairDesc: "Six chiffres, valables deux minutes, à entrer une seule fois sur le téléphone.",
    phonePairButton: "Afficher un code",
    phoneCodeValid: "À entrer sur le téléphone dans les deux minutes.",
    phoneDevicesLabel: "Téléphones reliés",
    phoneDevicesEmpty: "Aucun téléphone relié pour l'instant.",
    phoneDeviceLinked: "relié {when}",
    phoneDeviceSeen: "vu {when}",
    phoneDeviceNeverSeen: "pas encore revenu",
    phoneRevokedList: "Téléphones révoqués",
    phoneRevoke: "Révoquer",
    phoneRevoked: "Révoqué",
    phoneUnread: "Le démon n'a pas répondu : l'état des téléphones n'a pas pu être lu.",
    // Agents : the specialists the orders go to
    groupSpecialists: "Spécialistes",
    specialistsHint:
      "Chaque ordre va au spécialiste du domaine demandé. Le premier ordre d'un domaine inconnu l'écrit tout seul ; les ordres suivants du même domaine l'invoquent. Au repos, un spécialiste ne tourne pas et ne coûte rien. Un modèle choisi ici vaut pour l'outil qui le connaît ; avec un autre outil, le niveau décide.",
    specialistAgentsLabel: "Confier chaque ordre à un spécialiste",
    specialistAgentsDesc: "Coupé, les ordres partent sans spécialiste, comme avant.",
    specialistModelLabel: "Choisir le modèle selon la spécialité",
    specialistModelDesc:
      "Un travail mécanique part sur le modèle léger de l'outil, un travail difficile sur le plus fort. Le modèle que tu as fixé pour un outil, ou pour une session, l'emporte toujours.",
    specialistsUnavailable: "Le démon n'a pas donné la liste des spécialistes.",
    specialistsEmpty: "Aucun spécialiste pour l'instant. Le premier ordre d'un domaine écrit le sien.",
    specialistTier: "Niveau",
    specialistModel: "Modèle",
    specialistStateStandby: "En veille",
    specialistStateWorking: "Au travail",
    specialistStateRetired: "Oublié",
    specialistNever: "jamais",
    specialistSkills: "compétences : {count}",
    specialistOrders: "ordres : {count}",
    specialistFailures: "échecs : {count}",
    specialistLastRun: "dernier appel : {when}",
    tierFast: "Rapide",
    tierBalanced: "Courant",
    tierPowerful: "Expert",
    specialistModelAuto: "Selon le niveau",
    specialistForget: "Oublier",
    specialistWake: "Réveiller",
    specialistMoreForgotten: "autres spécialistes oubliés : {count}",
  },
  en: {
    tabsLabel: "Setting categories",
    tabGeneral: "General",
    tabAssistant: "Assistant",
    tabVoice: "Voice",
    tabAgents: "Agents",
    tabSkills: "Skills",
    tabMac: "Mac control",
    tabMessages: "Messages",
    tabServices: "Outside services",
    tabProjects: "Projects",
    attentionKey: "assistant API key missing",
    attentionPermission: "a macOS permission is required",
    attentionAgent: "an agent is missing",
    saveFailed: "The daemon did not keep this setting: it went back to its previous value.",
    langDesc:
      "Language of the console, of the voice and of the assistant's replies. Auto follows the language of this Mac.",
    defaultAgentDesc: "Agent of a new session and of a new project when no other is chosen.",
    groupIdentity: "Identity",
    groupModel: "Model and access",
    groupBehaviour: "Behaviour",
    providerDesc: "Who provides the model that answers to the assistant.",
    modelDesc: "The model the assistant uses to answer you.",
    modelPresetDesc: "The models the provider is known for. Custom model for an exact id.",
    modelExactDesc: "The exact id of the model, when it is not in the list.",
    keyKeptDesc: "A key is saved in the macOS Keychain. Leave the field empty to keep it.",
    keyKeptPlaceholder: "Key saved, leave empty to keep it",
    keyMissingAuto:
      "No key: the assistant does not chat, it only handles commands. Paste a Z.ai key here; for another provider, give an API URL as well.",
    keyMissingProvider:
      "No key for {provider}: neither in the environment ({env}) nor in the macOS Keychain. The assistant cannot answer.",
    keyMissingCompat: "No key: the assistant cannot answer. Paste a key here.",
    autonomousDesc:
      "A request of five words or more is proposed as a mission. It starts only after you agree.",
    retriesDesc: "New tries of a failed mission step, before the mission pauses.",
    voiceModeDesc:
      "Local keeps the voice on this Mac: recognition and synthesis of the system. Cloud sends the audio of your orders and the text of the replies to the daemon, which has them transcribed and synthesized online.",
    ttsDesc: "Lets the assistant speak. Off, no reply is read, even with the reading of the replies on.",
    autoSpeakDesc: "Each reply of the assistant is read as it arrives. Asks for the voice output too.",
    alwaysOnDesc: "The microphone stays armed between orders: no shortcut to press.",
    hotkeyValue: "Option+Space",
    hotkeyDesc:
      "Starts an order. With the microphone always on, it stops the listening, or comes back to the wake word.",
    agentModelDesc: "Model of a new session with this agent, when the form gives none.",
    acpCommandDesc: "The command that launches the custom ACP agent. Without a command, it stays unconfigured.",
    compactionDesc:
      "Share of the context window from which a session is compacted once its turn ended. Claude Code and ZCode follow this line; Hermes keeps its own.",
    turnIdleDesc:
      "How long an agent may write nothing before its turn is cancelled: a hung tool, a stalled network, an unexpected prompt. A turn that keeps writing runs as long as its order needs, and an agent waiting for your approval is not silent.",
    computerUseDesc: "Lends its screen tools to the tasks: clicks, keyboard, apps, captures.",
    requireApprovalDesc: "Each interactive action on the screen waits for your agreement.",
    permissionDesc:
      "An access macOS grants to ThinnyTT. Grant it in System Settings while it is required.",
    // Projects: what a project works with, and what is kept about it
    projectsEmpty:
      "No project yet. Add one from the console: its folder is enough. You choose here what it works with.",
    projectFolder: "Project folder",
    projectSkillsTitle: "Skills of the project",
    projectSkillsHint:
      "Nothing ticked: the whole base, as for the other projects. Single skills go with every order of the project; the automatic choice looks only in the ticked sources.",
    projectSkillsSingle: "Single skills",
    projectSkillsNoSingle: "None yet. The automatic choice handles them.",
    projectSkillsRemove: "Remove {name} from the project",
    projectSkillsSearch: "Search the base",
    projectSkillsSearchPlaceholder: "A word, in French or in English",
    projectMemoryTitle: "Memory of the project",
    projectMemoryHint:
      "What the agents keep for this project and read before each of its orders. It stands apart from the other projects and from what the assistant knows about you.",
    projectMemoryLearn: "Learn after each order",
    projectMemoryLearnDesc:
      "After each order run in a project, the model of the assistant keeps what matters for that project: decisions, ways of doing, lessons of a failure.",
    projectMemoryAddLabel: "Keep a note for this project",
    projectMemoryAddPlaceholder: "e.g. Tests run with bun test",
    projectMemoryForgetAll: "Forget the memory of this project",
    projectMemoryUnread: "The daemon did not answer: the memory of this project could not be read.",
    reading: "Reading…",
    // Général: the phone that commands this Mac
    groupPhone: "From your phone",
    phoneHint:
      "Link your phone once: open the address below on it, on the same network, then enter the code shown here. It gives orders, follows the sessions and answers the approvals, as you do on this Mac. The settings and the keys stay here.",
    phoneEnabledLabel: "Accept linked phones",
    phoneEnabledDesc: "A second door of the daemon, open on the network. Off, nothing listens outside this Mac.",
    phoneNotListening: "The daemon does not listen: the port is most likely taken by another program.",
    phoneAddressLabel: "Address to open on the phone",
    phoneAddressDesc:
      "On the network of this Mac. Away from home, go through a private network such as Tailscale: the words travel in clear otherwise.",
    phoneNoAddress: "No address found for this Mac on the network.",
    phonePairLabel: "Linking code",
    phonePairDesc: "Six digits, valid for two minutes, to enter once on the phone.",
    phonePairButton: "Show a code",
    phoneCodeValid: "To enter on the phone within two minutes.",
    phoneDevicesLabel: "Linked phones",
    phoneDevicesEmpty: "No phone linked yet.",
    phoneDeviceLinked: "linked {when}",
    phoneDeviceSeen: "seen {when}",
    phoneDeviceNeverSeen: "not back yet",
    phoneRevokedList: "Revoked phones",
    phoneRevoke: "Revoke",
    phoneRevoked: "Revoked",
    phoneUnread: "The daemon did not answer: the state of the phones could not be read.",
    // Agents: the specialists the orders go to
    groupSpecialists: "Specialists",
    specialistsHint:
      "Each order goes to the specialist of the domain it asks for. The first order of an unknown domain writes it on its own; the next orders of that domain invoke it. At rest, a specialist runs nothing and costs nothing. A model chosen here holds for the tool that knows it; with another tool, the tier decides.",
    specialistAgentsLabel: "Hand each order to a specialist",
    specialistAgentsDesc: "Off, orders go without a specialist, as before.",
    specialistModelLabel: "Choose the model by specialty",
    specialistModelDesc:
      "Mechanical work goes to the light model of the tool, hard work to its strongest. The model you fixed for a tool, or for a session, always wins.",
    specialistsUnavailable: "The daemon did not give the list of the specialists.",
    specialistsEmpty: "No specialist yet. The first order of a domain writes its own.",
    specialistTier: "Tier",
    specialistModel: "Model",
    specialistStateStandby: "Standby",
    specialistStateWorking: "Working",
    specialistStateRetired: "Forgotten",
    specialistNever: "never",
    specialistSkills: "skills: {count}",
    specialistOrders: "orders: {count}",
    specialistFailures: "failed: {count}",
    specialistLastRun: "last call: {when}",
    tierFast: "Fast",
    tierBalanced: "Balanced",
    tierPowerful: "Expert",
    specialistModelAuto: "By tier",
    specialistForget: "Forget",
    specialistWake: "Wake",
    specialistMoreForgotten: "other forgotten specialists: {count}",
  },
} as const;

export type SettingsStringKey = keyof typeof SETTINGS_STRINGS.fr;

export function str(lang: UiLang, key: SettingsStringKey, vars?: Record<string, string | number>): string {
  const table = SETTINGS_STRINGS[lang] ?? SETTINGS_STRINGS.fr;
  let text: string = table[key] ?? SETTINGS_STRINGS.fr[key] ?? key;
  if (vars) {
    for (const [name, value] of Object.entries(vars)) {
      text = text.split(`{${name}}`).join(String(value));
    }
  }
  return text;
}
