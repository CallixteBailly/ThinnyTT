import type { UiLang } from "../../i18n";
import { str, type SettingsStringKey } from "../../settingsStrings";

/**
 * The column of the settings: its pages, the groups that hold them, and the words that find a
 * page in its search. The names are those of T3 Code and Paseo where both have the page.
 */

/** A page of the settings. */
export type SettingsTab =
  | "general"
  | "readiness"
  | "appearance"
  | "voice"
  | "notifications"
  | "providers"
  | "assistant"
  | "agents"
  | "skills"
  | "inventory"
  | "marketplace"
  | "automations"
  | "projects"
  | "plugins"
  | "mac"
  | "browser"
  | "vault"
  | "devices"
  | "usage";

/** A group of the column: a heading, then its pages. */
export interface SettingsGroup {
  id: "preferences" | "agents" | "connections" | "more";
  label: SettingsStringKey;
  pages: readonly SettingsTab[];
}

/** The groups in the order the reader comes to them, and the pages of each. */
export const SETTINGS_GROUPS: readonly SettingsGroup[] = [
  {
    id: "preferences",
    label: "groupPreferences",
    pages: ["general", "readiness", "appearance", "voice", "notifications"],
  },
  {
    id: "agents",
    label: "groupAgents",
    pages: ["providers", "assistant", "agents", "skills", "inventory", "marketplace", "automations", "projects"],
  },
  {
    id: "connections",
    label: "groupConnections",
    pages: ["plugins", "mac", "browser", "vault", "devices"],
  },
  { id: "more", label: "groupMore", pages: ["usage"] },
];

/** Every page of the column, in its order. */
export const SETTINGS_TABS: readonly SettingsTab[] = SETTINGS_GROUPS.flatMap((group) => group.pages);

/** The name of each page. */
export const TAB_LABEL: Record<SettingsTab, SettingsStringKey> = {
  general: "tabGeneral",
  readiness: "tabReadiness",
  appearance: "tabAppearance",
  voice: "tabVoice",
  notifications: "tabNotifications",
  providers: "tabProviders",
  assistant: "tabAssistant",
  agents: "tabAgents",
  skills: "tabSkills",
  inventory: "tabInventory",
  marketplace: "tabMarketplace",
  automations: "tabAutomations",
  projects: "tabProjects",
  plugins: "tabPlugins",
  mac: "tabMac",
  browser: "tabBrowser",
  vault: "tabVault",
  devices: "tabDevices",
  usage: "tabUsage",
};

/**
 * What a page holds, in both languages, for the search: a word of the request finds the page
 * when one of these words holds it. The names of the page are read apart.
 */
const WORDS: Record<SettingsTab, readonly string[]> = {
  general: ["langue", "language", "français", "anglais", "French", "English"],
  readiness: [
    "préparation",
    "preparation",
    "readiness",
    "prêt",
    "ready",
    "problème",
    "problem",
    "autorisation",
    "permission",
    "micro",
    "microphone",
    "accessibilité",
    "accessibility",
    "écran",
    "screen",
    "clé",
    "key",
    "réveil",
    "wake",
    "raccourci",
    "hotkey",
    "vérifier",
    "check",
    "Réglages Système",
    "System Settings",
  ],
  appearance: [
    "apparence",
    "appearance",
    "thème",
    "theme",
    "couleurs",
    "colors",
    "clair",
    "light",
    "sombre",
    "dark",
    "auto",
    "sépia",
    "sepia",
    "glacier",
    "menthe",
    "mint",
    "nuit",
    "night",
    "ardoise",
    "slate",
    "forêt",
    "forest",
    "prune",
    "plum",
  ],
  voice: [
    "voix",
    "voice",
    "micro",
    "microphone",
    "TTS",
    "Qwen3-TTS",
    "sortie vocale",
    "lire les réponses",
    "speak",
    "moteur",
    "engine",
    "réveil",
    "wake",
    "hello",
    "bonjour",
    "raccourci",
    "hotkey",
    "Option+Espace",
    "Option+Space",
    "voix du Mac",
    "en ligne",
  ],
  notifications: [
    "Telegram",
    "WhatsApp",
    "récapitulatifs",
    "récaps",
    "recaps",
    "bot",
    "jeton",
    "token",
    "conversations autorisées",
    "numéro",
  ],
  providers: [
    "clé",
    "clés",
    "API",
    "BYOK",
    "routage",
    "routing",
    "modèle",
    "model",
    "OpenAI",
    "Anthropic",
    "Gemini",
    "Google",
    "Mistral",
    "Groq",
    "OpenRouter",
    "xAI",
    "DeepSeek",
    "endpoint",
    "URL",
    "assistant",
    "rapide",
    "fast",
    "raisonnement",
    "reasoning",
    "Z.ai",
    "fournisseur",
    "personnalisé",
    "custom",
    "provider",
    "compatible",
    "Ollama",
    "LM",
    "Studio",
    "passerelle",
    "gateway",
  ],
  assistant: [
    "Jarvis",
    "nom",
    "name",
    "identité",
    "identity",
    "comportement",
    "behaviour",
    "supervision",
    "autonome",
    "autonomous",
    "mission",
    "tentatives",
    "retries",
    "mémoire",
    "memory",
    "faits",
    "facts",
    "consignes",
    "instructions",
    "style d'écriture",
    "writing style",
    "règles",
    "rules",
    "agents",
  ],
  agents: [
    "Claude Code",
    "ZCode",
    "Hermes",
    "ACP",
    "agent par défaut",
    "default agent",
    "modèle",
    "model",
    "emplacement",
    "binaire",
    "binary",
    "chemin",
    "path",
    "détectés",
    "detected",
    "installé",
    "installed",
    "compactage",
    "compaction",
    "contexte",
    "context",
    "tour",
    "turn",
    "silence",
    "reprise",
    "retry",
    "spécialistes",
    "specialists",
  ],
  skills: [
    "compétences",
    "skills",
    "base",
    "automatique",
    "automatic",
    "installées",
    "installed",
    "chercher",
    "search",
  ],
  automations: ["hooks", "commandes", "commands", "automatisations", "automations", "déclencheurs", "triggers"],
  marketplace: ["marketplace", "skills.sh", "plugins", "installer", "install", "compétences", "boutique"],
  inventory: [
    "compétences",
    "skills",
    "sous-agents",
    "subagents",
    "hooks",
    "commandes",
    "commands",
    "plugins",
    "mcp",
    "inventaire",
    "inventory",
  ],
  projects: [
    "projets",
    "projects",
    "dossier",
    "folder",
    "compétences du projet",
    "project skills",
    "mémoire du projet",
    "project memory",
    "notes",
  ],
  plugins: [
    "services",
    "services externes",
    "intégrations",
    "integrations",
    "Linear",
    "Notion",
    "n8n",
    "Composio",
    "OpenConnector",
    "Outlook",
    "Microsoft",
    "Gmail",
    "Google Agenda",
    "Google Calendar",
    "Drive",
    "boîte de réception",
    "inbox",
    "préparation automatique",
    "catalogue",
    "catalog",
    "comptes",
    "accounts",
    "outils prêtés",
    "Clé API",
  ],
  mac: [
    "contrôle du Mac",
    "Computer Use",
    "accessibilité",
    "accessibility",
    "enregistrement d'écran",
    "screen recording",
    "clics",
    "clavier",
    "keyboard",
    "captures",
    "autorisation",
    "permission",
    "confirmation",
  ],
  browser: [
    "navigateur",
    "browser",
    "Chromium",
    "Docker",
    "isolé",
    "isolated",
    "profil",
    "profile",
  ],
  vault: [
    "coffre-fort",
    "secrets",
    "mot de passe",
    "password",
    "identifiant",
    "username",
    "trousseau",
    "keychain",
    "remplir",
    "fill",
  ],
  devices: [
    "appareils",
    "devices",
    "téléphone",
    "phone",
    "mobile",
    "accès distant",
    "remote access",
    "réseau",
    "network",
    "liaison",
    "pairing",
    "code de liaison",
    "révoquer",
    "revoke",
  ],
  usage: [
    "budget",
    "dépenses",
    "spending",
    "coût",
    "cost",
    "limites",
    "limits",
    "pointage",
    "check-in",
    "heures calmes",
    "quiet hours",
    "mois",
    "month",
    "dollar",
  ],
};

/** A word read alike with or without its accents, in either case. */
const fold = (text: string): string =>
  text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** The words of an entry of the search: cut where a space, a hyphen, a dot or a sign stands. */
const wordsOf = (entry: string): string[] => fold(entry).split(/[\s\-.+/]+/).filter(Boolean);

/** A page the search found, with the words of the page that answered the request. */
export interface SearchHit {
  tab: SettingsTab;
  words: string[];
}

/**
 * What a request finds in the column: the pages where every word of the request is the beginning
 * of a word of the page. A page whose name answers comes first; then the order of the column.
 * Null when the request is blank: the whole column shows then. A request is read in both
 * languages whatever the page says.
 */
export function searchSettings(query: string, lang: UiLang): SearchHit[] | null {
  if (!query.trim()) return null;
  const tokens = query.split(/\s+/).filter(Boolean).map(fold);
  const other: UiLang = lang === "fr" ? "en" : "fr";
  const hits: { named: boolean; hit: SearchHit }[] = [];
  for (const tab of SETTINGS_TABS) {
    const names = [str(lang, TAB_LABEL[tab]), str(other, TAB_LABEL[tab])];
    const words = [...names, ...WORDS[tab]];
    const answers = (entry: string, token: string): boolean =>
      wordsOf(entry).some((word) => word.startsWith(token));
    if (!tokens.every((token) => words.some((entry) => answers(entry, token)))) continue;
    hits.push({
      named: tokens.some((token) => names.some((name) => answers(name, token))),
      hit: {
        tab,
        // Each word once, however many names or languages carry it; four at the most.
        words: [
          ...new Set(words.filter((entry) => tokens.some((token) => answers(entry, token)))),
        ].slice(0, 4),
      },
    });
  }
  // A stable sort keeps the order of the column among the pages of the same rank.
  return hits.sort((a, b) => Number(b.named) - Number(a.named)).map((found) => found.hit);
}
