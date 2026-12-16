/**
 * Chooses the skills of the base that answer a request. Pure and deterministic: the words of the
 * request are compared with the name and the description of every skill. A French request is
 * first mapped onto the English vocabulary of the catalogue.
 */

export interface SkillCatalogueEntry {
  name: string;
  description: string;
  /** The plugin the skill comes from, when the catalogue holds several. */
  source?: string;
}

export interface SkillIndex {
  /** Number of skills indexed. */
  readonly size: number;
  /** Skill names, in catalogue order. The tables point at these positions. */
  names: string[];
  /** Source of each skill, at the same positions; null when the catalogue has none. */
  readonly sources: ReadonlyArray<string | null>;
  /** Words of each skill name, at the same positions. */
  readonly nameTokens: ReadonlyArray<ReadonlyArray<string>>;
  /** Token -> the skills holding it. */
  readonly postings: Map<string, ReadonlyArray<number>>;
  /** Rarity of a token across the catalogue: a word found everywhere carries little. */
  readonly rarity: Map<string, number>;
}

export interface SelectedSkill {
  name: string;
  /** Source of the skill, null when the catalogue has none. */
  source: string | null;
  /** Share of the request vocabulary the skill holds, from 0 to 1. */
  coverage: number;
  /** Coverage weighted by the words of the order that the skill wears in its name. */
  score: number;
  /** True when the order writes the name of the skill in full. */
  named: boolean;
}

/** A word of the order worn in the name of a skill counts once more: doubled at most. */
const NAME_BONUS = 1;
/** A skill whose whole name is found in the order earns its name a second time. */
const NAME_COMPLETE_BONUS = 2;
/** How much a rare word missing from the order counts against a skill named with it. */
const NAME_MISMATCH_SCALE = 5;
/** A skill must hold this share of the request vocabulary to be kept. */
export const MIN_COVERAGE = 0.3;
/** The other skills kept must come close to the best one, in score and in coverage. */
const RELATIVE_KEEP = 0.4;
/** A word held by fewer than this share of the skills is rare enough to call a skill on its own. */
const RARE_SHARE = 0.05;
/**
 * With a single word in the order, only a word that almost nobody holds is trusted. The share is
 * small on purpose: a larger catalogue must not turn a common idea ("documentation") into a call.
 */
const VERY_RARE_SHARE = 0.005;
export const MAX_SELECTED = 3;

/** Expressions replaced before a text is cut into words. */
const PHRASES: ReadonlyArray<readonly [string, string]> = [
  ["c++", "cpp"],
  ["c#", "csharp"],
  ["base de donnees", "database"],
  ["base de donnee", "database"],
  ["temps reel", "realtime"],
  ["page web", "webpage"],
  ["e commerce", "ecommerce"],
  ["machine learning", "machinelearning"],
  ["apprentissage automatique", "machinelearning"],
  ["chaine de blocs", "blockchain"],
  ["mise en page", "layout"],
  ["mets en place", "setup"],
  ["mise en place", "setup"],
  // The rail, not "training": a train order must not call the skills about training.
  ["billet de train", "ticket"],
  ["billets de train", "ticket"],
  ["train ticket", "ticket"],
  ["train tickets", "ticket"],
  ["en train", ""],
  ["train de", ""],
  // The plugins of diagrams and reverse engineering, said the French way.
  ["retro ingenierie", "reverse engineering"],
  ["retro ingenieur", "reverse engineering"],
  ["retro concevoir", "reverse engineering"],
  ["pull request", "pr"],
  ["pull requests", "pr"],
  ["demande de fusion", "pr"],
  ["knowledge base", "knowledgebase"],
  ["base de connaissances", "knowledgebase"],
  ["base de connaissance", "knowledgebase"],
  // Looking for a skill, said the French way: the expression alone stands for the skill that knows
  // how to search skills.sh. A lone "trouve" or "installe" is left as it comes.
  ["trouve une competence", "find skill"],
  ["trouver une competence", "find skill"],
  ["trouve moi une competence", "find skill"],
  ["trouve des competences", "find skill"],
  ["cherche une competence", "find skill"],
  ["chercher une competence", "find skill"],
  ["recherche une competence", "find skill"],
  ["trouve un skill", "find skill"],
  ["cherche un skill", "find skill"],
  ["installe une competence", "install skill"],
  ["installer une competence", "install skill"],
  ["installe la competence", "install skill"],
  ["installe un skill", "install skill"],
];

/** A word of the request replaced by the words the catalogue uses. Keys are written without accents. */
const LEXICON: Readonly<Record<string, string>> = {
  securite: "security secure",
  securiser: "security secure",
  securise: "security secure",
  vulnerabilite: "security vulnerability",
  vulnerable: "security vulnerability",
  vulnerables: "security vulnerability",
  bogue: "bug",
  defaut: "defect bug",
  corriger: "fix bug",
  corrige: "fix bug",
  correction: "fix bug",
  fix: "fix bug",
  erreur: "error",
  erreurs: "error",
  plantage: "error failure",
  plante: "error failure",
  plantent: "error failure",
  diagnostique: "debug diagnose",
  diagnostiquer: "debug diagnose",
  deboguer: "debug",
  debogue: "debug",
  panne: "debug failure",
  demarrage: "startup",
  demarre: "startup",
  test: "test",
  tester: "test",
  revue: "review",
  refactoriser: "refactor",
  refactorisation: "refactor",
  optimiser: "performance optimize",
  optimise: "performance optimize",
  optimisation: "performance optimize",
  performance: "performance optimize",
  perf: "performance optimize",
  lent: "performance slow",
  lente: "performance slow",
  lentement: "performance slow",
  rapidite: "performance fast",
  vitesse: "performance speed",
  documente: "documentation docs",
  documenter: "documentation docs",
  documentation: "documentation docs",
  doc: "documentation docs",
  readme: "readme documentation docs",
  deployer: "deploy deployment",
  deploiement: "deploy deployment",
  deploie: "deploy deployment",
  concevoir: "design architecture",
  conception: "design architecture",
  interface: "ui frontend",
  authentification: "auth authentication login",
  authentifier: "auth authentication login",
  connexion: "auth authentication login",
  connecter: "auth authentication login",
  login: "auth authentication login",
  recherche: "research search",
  rechercher: "research search",
  traduire: "translation translate i18n",
  traduis: "translation translate i18n",
  traduit: "translation translate i18n",
  traduisez: "translation translate i18n",
  traduction: "translation translate i18n",
  accessibilite: "accessibility a11y",
  internationalisation: "i18n internationalization",
  navigateur: "browser",
  automatiser: "automation automate",
  automatisation: "automation automate",
  conteneur: "container docker",
  conteneurs: "container docker",
  dockerise: "docker container",
  dockeriser: "docker container",
  conteneurise: "docker container",
  reseau: "network",
  surveillance: "monitoring observability",
  observabilite: "monitoring observability",
  journal: "logs logging",
  journaux: "logs logging",
  couverture: "coverage",
  nettoyer: "clean cleanup",
  nettoyage: "clean cleanup",
  donnees: "data",
  donnee: "data",
  paiement: "payment",
  payement: "payment",
  facture: "billing invoice",
  facturation: "billing invoice",
  competence: "skill",
  competences: "skill",
  boucle: "loop",
  contexte: "context",
  memoire: "memory",
  tableau: "dashboard",
  graphique: "chart charts",
  voix: "voice speech audio",
  boutique: "ecommerce commerce shop",
  mobile: "mobile ios android",
  enquete: "survey",
  rapport: "report",
  resume: "summary summarize",
  analyser: "analysis analyze",
  analyse: "analysis analyze",
  evaluer: "eval evaluation",
  evaluation: "eval evaluation",
  fiabilite: "reliability",
  cout: "cost",
  latence: "latency",
  dependances: "dependency dependencies",
  dependance: "dependency dependencies",
  depot: "repo repository",
  depots: "repo repository",
  cle: "key apikey",
  jeton: "token tokens",
  dossier: "folder directory",
  question: "questions",
  questions: "questions",
  agent: "agent",
  agents: "agent",
  modele: "model models",
  modeles: "model models",
  prompt: "prompt prompts",
  diagramme: "diagram diagrams",
  presentation: "presentation deck slides",
  video: "video",
  anime: "animation motion",
  animee: "animation motion",
  animes: "animation motion",
  animees: "animation motion",
  binaire: "binary binaries",
  decompile: "decompile",
  decompiler: "decompile",
  decompilation: "decompile",
  explique: "explain explainer",
  expliquer: "explain explainer",
  explicatif: "explain explainer",
  conte: "story",
  histoire: "story",
  flux: "flow",
  // The everyday work of a company, told in French: the specialists cover more than code, and an
  // order of mail, of a client or of an invoice must find its skills as its English twin does.
  courriel: "email mail",
  courriels: "email mail",
  courrier: "email mail letter",
  courriers: "email mail letter",
  mail: "email mail",
  mails: "email mail",
  mel: "email mail",
  relance: "follow reminder",
  relances: "follow reminder",
  relancer: "follow reminder",
  rappel: "reminder",
  rappeler: "reminder",
  reponse: "reply response answer",
  repondre: "reply response answer",
  redige: "write draft",
  rediger: "write draft",
  redaction: "write draft writing",
  ecris: "write writing",
  ecrire: "write writing",
  ecrit: "write writing",
  brouillon: "draft",
  client: "client customer",
  clients: "client customer",
  clientele: "customer client",
  prospect: "prospect lead",
  prospects: "prospect lead",
  prospecter: "prospect lead outreach",
  fournisseur: "vendor supplier",
  factures: "invoice billing",
  devis: "quote estimate",
  reunion: "meeting",
  reunions: "meeting",
  rendu: "report",
  resumes: "summary summarize",
  resumer: "summary summarize",
  diapositives: "slides presentation",
  veille: "research monitoring",
  planifier: "plan planning schedule",
  planification: "plan planning schedule",
  calendrier: "calendar schedule",
  lettre: "letter",
  appeler: "call",
  appel: "call",
  appels: "call",
  reclamation: "complaint claim",
};

/** Words that carry no subject. */
const STOP_WORDS: ReadonlySet<string> = new Set([
  // French
  "le", "la", "les", "de", "des", "du", "un", "une", "et", "ou", "pour", "dans", "sur", "avec", "sans",
  "que", "qui", "quoi", "comment", "pourquoi", "quand", "est", "sont", "a", "ai", "as", "au", "aux",
  "ce", "cette", "ces", "ci", "je", "tu", "il", "elle", "on", "nous", "vous", "ils", "elles",
  "me", "te", "se", "lui", "leur", "mon", "ma", "mes", "ton", "ta", "tes", "son", "sa", "ses", "notre",
  "votre", "plus", "moins", "tres", "tout", "toute", "tous", "toutes", "en", "y", "par", "chez",
  "fais", "fait", "faire", "faisons", "font", "doit", "dois", "faut", "peux", "peut", "veux", "veut",
  "vais", "vas", "aller", "svp", "stp", "merci", "oui", "non", "aussi", "bien",
  "si", "donc", "alors", "car", "ne", "pas", "rien", "ici", "meme", "autre", "autres", "avant",
  "apres", "pendant", "depuis", "entre", "contre", "selon", "sauf", "parmi", "via",
  "etes", "sera", "serait", "seront", "suis", "sommes", "utilise", "utiliser", "utilisez",
  "mets", "met", "mettre", "donner", "donnez", "donne", "dis", "dire", "dit", "montre", "montrer",
  "systeme", "fonction", "module", "partie", "morceau", "bout", "ensemble", "facon", "maniere",
  "nouveau", "nouvelle", "nouveaux", "nouvelles", "ancien", "ancienne", "petit", "grande", "grand",
  "besoin", "aide", "aider", "possible", "bas", "haut", "ajoute", "ajouter", "ajout", "ajouts", "ajoutons",
  "ecrire", "ecris", "ecrit", "rediger", "redige", "redigez", "redaction",
  "utilisateur", "utilisateurs", "projet", "projets", "travail", "tache", "taches", "document",
  "documents", "application", "appli", "place", "continue", "continuer", "marche",
  "bonjour", "bonsoir", "salut", "coucou", "hello", "hey", "thanks", "thank",
  // English
  "the", "an", "and", "or", "to", "of", "in", "on", "at", "by", "for", "with", "without", "that", "this",
  "these", "those", "it", "its", "is", "are", "be", "been", "being", "am", "was", "were", "can", "could",
  "should", "would", "will", "shall", "may", "might", "must", "you", "your", "we", "our", "us",
  "i", "my", "me", "he", "she", "they", "them", "their", "there", "here", "then", "than", "so", "as",
  "if", "not", "no", "yes", "please", "do", "does", "did", "have", "has", "had", "get", "got", "make",
  "use", "using", "used", "want", "wants", "need", "needs", "let", "also",
  "some", "any", "all", "new", "old", "when", "where", "what", "which", "who", "how", "why",
  "just", "only", "very", "really", "from", "into", "about", "over", "under", "again", "more", "most",
  "give", "up", "down", "out", "off", "now", "him", "her", "add", "adds", "adding",
  "across", "before", "after", "between", "through", "instead", "per", "based", "driven", "first",
  "pattern", "patterns", "practice", "practices", "best", "check", "checking", "evidence", "specific",
  "build", "building", "builds", "run", "running", "work", "working", "works", "workflow", "workflows",
  "write", "writes", "writing", "writ", "read", "reading", "plan", "plans", "planning", "project",
  "projects", "user", "users", "file", "files", "tool", "tools", "service", "services", "system",
  "systems", "state", "change", "changes", "source", "local", "multi", "set", "ask", "asking",
  "include", "includes", "includ", "layer", "setup", "mode", "structured", "structure", "create",
  "creates", "creating", "creat", "generate", "generates", "form", "forms", "real", "request",
  "requests", "produce", "time", "engineer", "engineering", "development", "develop", "app", "apps",
  "application", "applications", "document", "documents", "task", "tasks", "thing", "things", "stuff",
  "something", "anything", "everything", "way", "one", "two", "improve", "improvement", "improvements",
  "feature", "features", "ecc", "ad",
]);

/** Lowercase, without diacritics, symbols turned into spaces. */
export function foldText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9+#]+/g, " ")
    .trim();
}

/** The crude singular of an English word, so "tests" and "test" meet. */
export function stemWord(word: string): string {
  if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.length > 3 && word.endsWith("s") && !/(ss|us|is)$/.test(word)) return word.slice(0, -1);
  if (word.length > 5 && word.endsWith("ing")) {
    const base = word.slice(0, -3);
    return /(.)\1$/.test(base) ? base.slice(0, -1) : base;
  }
  return word;
}

/** The words of a text, the known expressions replaced and the symbols dropped. */
function wordsOf(text: string): string[] {
  let folded = foldText(text);
  for (const [expression, replacement] of PHRASES) {
    folded = folded.replaceAll(expression, replacement);
  }
  return folded
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((word) => word.length >= 2);
}

function isStopWord(word: string): boolean {
  return STOP_WORDS.has(word) || STOP_WORDS.has(stemWord(word));
}

/** The words of a skill name. A lone letter stays: it tells "x-api" apart from any other API. */
function nameWords(name: string): string[] {
  return foldText(name)
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((word) => word.length >= 1);
}

/** For each word of the request, the words of the catalogue it stands for. Empty arrays are dropped. */
export function expandRequest(request: string): string[][] {
  const sources: string[][] = [];
  for (const raw of wordsOf(request)) {
    const expansion = LEXICON[raw] ?? LEXICON[stemWord(raw)];
    const held: string[] = [];
    for (const word of expansion === undefined ? [raw] : expansion.split(" ")) {
      if (isStopWord(word)) continue;
      const token = stemWord(word);
      if (token.length >= 2 && !held.includes(token)) held.push(token);
    }
    if (held.length > 0) sources.push(held);
  }
  return sources;
}

/** The words of a request, mapped onto the vocabulary of the catalogue. */
export function requestTokens(request: string): string[] {
  const tokens: string[] = [];
  for (const source of expandRequest(request)) {
    for (const token of source) {
      if (!tokens.includes(token)) tokens.push(token);
    }
  }
  return tokens;
}

/**
 * The groups of words of the catalogue a word belongs to when several of them stand for one and
 * the same word of the requests: "summary" and "summarize" are both "résumé". A trigger met
 * through two of them is one word of the order met twice.
 */
export const ALTERNATIVE_GROUPS: ReadonlyMap<string, readonly string[]> = alternativeGroups();

function alternativeGroups(): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const value of Object.values(LEXICON)) {
    const words = requestTokens(value);
    if (words.length < 2) continue;
    const group = words.join(" ");
    for (const word of words) groups.set(word, [...(groups.get(word) ?? []), group]);
  }
  return groups;
}

/**
 * True when the name or the description of a skill holds a word for every part of a search:
 * "sécurité de l'API" asks for "security" and "api", the French being mapped as for an order.
 */
export function skillMatchesQuery(skill: SkillCatalogueEntry, query: string): boolean {
  const sources = expandRequest(query);
  if (sources.length === 0) return query.trim().length === 0;
  const haystack = foldText(`${skill.name} ${skill.description}`);
  return sources.every((source) => source.some((token) => haystack.includes(stemWord(token))));
}

/** Indexes a catalogue once; the same index then answers every request. */
export function buildSkillIndex(entries: readonly SkillCatalogueEntry[]): SkillIndex {
  const names: string[] = [];
  const sources: Array<string | null> = [];
  const nameTokens: string[][] = [];
  // Per skill: the tokens held, true when the token comes from its name.
  const heldPerSkill: Map<string, boolean>[] = [];
  const documentFrequency = new Map<string, number>();
  entries.forEach((entry) => {
    names.push(entry.name);
    sources.push(entry.source ?? null);
    const held = new Map<string, boolean>();
    const named: string[] = [];
    for (const raw of nameWords(entry.name)) {
      const token = stemWord(raw);
      if (!held.has(token)) {
        held.set(token, true);
        named.push(token);
      }
    }
    nameTokens.push(named);
    for (const raw of wordsOf(entry.description)) {
      const token = stemWord(raw);
      if (token.length >= 2 && !isStopWord(raw) && !held.has(token)) held.set(token, false);
    }
    for (const token of held.keys()) {
      documentFrequency.set(token, (documentFrequency.get(token) ?? 0) + 1);
    }
    heldPerSkill.push(held);
  });
  const total = Math.max(entries.length, 1);
  const rarity = new Map<string, number>();
  for (const [token, count] of documentFrequency) {
    rarity.set(token, Math.log(1 + total / count));
  }
  // A word of a name counts in every skill wearing it; what it says is weighed by its rarity below.
  const postings = new Map<string, number[]>();
  heldPerSkill.forEach((held, skill) => {
    for (const token of held.keys()) {
      const list = postings.get(token);
      if (list) list.push(skill);
      else postings.set(token, [skill]);
    }
  });
  return { size: entries.length, names, sources, nameTokens, postings, rarity };
}

/** An order reduced to one subject word only calls a skill named with a word almost nobody holds. */
function selectByName(index: SkillIndex, tokens: readonly string[]): SelectedSkill[] {
  const veryRareLimit = Math.max(2, Math.floor(index.size * VERY_RARE_SHARE));
  const found = new Map<string, SelectedSkill>();
  for (const token of tokens) {
    if (index.postings.get(token)!.length > veryRareLimit) continue;
    for (const skill of index.postings.get(token) ?? []) {
      if (!index.nameTokens[skill]!.includes(token)) continue;
      const name = index.names[skill]!;
      if (!found.has(name)) {
        found.set(name, { name, source: index.sources[skill]!, coverage: 1, score: index.rarity.get(token)!, named: false });
      }
    }
  }
  return Array.from(found.values()).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
}

interface Tally {
  covered: number;
  /** The part of the coverage that lands on the name of the skill. */
  namedValue: number;
  named: Set<string>;
  /** Ranks of the words of the order this skill holds something of. */
  sources: Set<number>;
}

/**
 * The skills that answer a request, best first. A skill whose whole name is written in the order
 * goes first: it is called by name, whatever else the order says. The others are chosen by their words.
 * Empty when nothing matches closely enough.
 */
export function selectSkills(
  index: SkillIndex,
  request: string,
  options: { limit?: number } = {},
): SelectedSkill[] {
  // The caller sets the limit: a base drawing on several sources ranks more than it keeps.
  const limit = Math.max(1, options.limit ?? MAX_SELECTED);
  const called = namedIn(index, request);
  const words = selectByWords(index, request, limit);
  const best = words[0]?.score ?? 0;
  const merged: SelectedSkill[] = called.map((name, rank) => ({
    name,
    source: index.sources[index.names.indexOf(name)] ?? null,
    coverage: 1,
    score: best + called.length - rank,
    named: true,
  }));
  for (const entry of words) {
    if (!called.includes(entry.name)) merged.push(entry);
  }
  return merged.slice(0, limit);
}

/** The skills whose whole name is written in the request, in their order of appearance. */
function namedIn(index: SkillIndex, request: string): string[] {
  const text = ` ${foldText(request)} `;
  const found: Array<{ name: string; at: number }> = [];
  for (const name of index.names) {
    const at = text.indexOf(` ${foldText(name)} `);
    if (at >= 0) found.push({ name, at });
  }
  return found.sort((left, right) => left.at - right.at || left.name.localeCompare(right.name)).map((entry) => entry.name);
}

/**
 * The skills that answer a request by their words, best first. A kept skill rests on at least two
 * words of the order, or on a rare word of its own name: one word met by chance must not pull a
 * skill in. Empty when nothing matches closely enough.
 */
function selectByWords(index: SkillIndex, request: string, limit: number): SelectedSkill[] {
  const known = expandRequest(request)
    .map((source) => source.filter((token) => index.rarity.has(token)))
    .filter((source) => source.length > 0);
  if (known.length === 0) return [];
  if (known.length === 1) return selectByName(index, known[0]!).slice(0, limit);

  // Each word of the order counts once, for the least rare of the words it stands for, whichever of
  // them a skill holds. Adding the synonyms would favour the skills that list them all.
  const wordValue = known.map((source) => Math.min(...source.map((token) => index.rarity.get(token)!)));
  const totalRarity = wordValue.reduce((sum, value) => sum + value, 0);
  const tally = new Map<number, Tally>();
  known.forEach((source, rank) => {
    // Per skill for this word: the words it holds.
    const hits = new Map<number, string[]>();
    for (const token of source) {
      for (const skill of index.postings.get(token) ?? []) {
        const tokens = hits.get(skill);
        if (tokens) tokens.push(token);
        else hits.set(skill, [token]);
      }
    }
    for (const [skill, tokens] of hits) {
      const current = tally.get(skill) ?? { covered: 0, namedValue: 0, named: new Set<string>(), sources: new Set<number>() };
      let inName = false;
      for (const token of tokens) {
        if (index.nameTokens[skill]!.includes(token)) {
          current.named.add(token);
          inName = true;
        }
      }
      current.covered += wordValue[rank]!;
      if (inName) current.namedValue += wordValue[rank]!;
      current.sources.add(rank);
      tally.set(skill, current);
    }
  });

  const rareLimit = Math.max(1, Math.floor(index.size * RARE_SHARE));
  const scored: SelectedSkill[] = [];
  for (const [skill, value] of tally) {
    const rareNameHit = index.nameTokens[skill]!.some(
      (token) => value.named.has(token) && index.postings.get(token)!.length <= rareLimit,
    );
    if (value.sources.size < 2 && !rareNameHit) continue;
    const coverage = value.covered / totalRarity;
    // A skill that misses most of the order is not answering it, however well its name fits.
    if (coverage < MIN_COVERAGE) continue;
    // The rarer the words of a name the order never said, the more the skill is about something else:
    // "laravel-security" loses more than "security-review" when the order says neither.
    const named = index.nameTokens[skill]!;
    const unmatchedNameRarity = named.reduce(
      (sum, token) => sum + (value.named.has(token) ? 0 : (index.rarity.get(token) ?? 0)),
      0,
    );
    const specificity = 1 / (1 + unmatchedNameRarity / NAME_MISMATCH_SCALE);
    const matchedNameRarity = named.reduce(
      (sum, token) => sum + (value.named.has(token) ? (index.rarity.get(token) ?? 0) : 0),
      0,
    );
    const complete = named.length > 0 && unmatchedNameRarity === 0;
    const score = ((value.covered + NAME_BONUS * value.namedValue + (complete ? NAME_COMPLETE_BONUS * matchedNameRarity : 0)) * specificity) / totalRarity;
    scored.push({ name: index.names[skill]!, source: index.sources[skill] ?? null, coverage, score, named: false });
  }
  if (scored.length === 0) return [];
  scored.sort((a, b) => b.score - a.score || b.coverage - a.coverage || a.name.localeCompare(b.name));
  const best = scored[0]!;
  return scored
    .filter((entry) => entry.score >= best.score * RELATIVE_KEEP && entry.coverage >= best.coverage * RELATIVE_KEEP)
    .slice(0, limit);
}
