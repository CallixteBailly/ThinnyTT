/**
 * The list of the services of OpenConnector that travels in the app, and the search the settings
 * make in it. The list is read off a runtime of OpenConnector by scripts/gen-openconnector-catalog.ts
 * and kept under ./data, with the version it was read from and the notice of its licence: the
 * settings show and search every service before any token is in place. Once a runtime answers, its
 * rows come over the bundled ones for all it says of a service (its name, its categories, its ways
 * of connecting), and the bundled list keeps what the runtime does not give with its list: the count
 * of the actions of a service and their titles.
 *
 * A search asks its words to sit together in the name of a service, in one of its categories or in
 * the title of one of its actions. A name always comes before an action. A word typed in French is
 * read as what it means in English too, since the catalog names its actions in English. Everything
 * here reads in memory and calls nothing. The design of the whole: docs/superpowers/specs/2026-12-18-open-connector-design.md.
 */
import { plainExcerpt, withoutEmoji } from "@thinnytt/shared";
import bundled from "./data/openconnector-catalog.json";

/** A service as the runtime names it: lower case letters, digits, "_" and "-". */
const SERVICE_ID = /^[a-z0-9_-]{1,100}$/;
/** The ways a service connects, as the catalog names them. */
export const CATALOG_WAYS = ["oauth2", "api_key", "custom_credential", "no_auth"] as const;
/** The filter that keeps only the services an account is connected for. */
export const CONNECTED_WAY = "connected";
/** The filter that keeps only the services the owner added from the settings, in the order they were added. */
export const ADDED_WAY = "added";
/** Longest search read: what was typed beyond is not looked at. */
const QUERY_MAX_CHARS = 200;
/** Rows of a page when none is asked, and the most a page holds. */
const PAGE_DEFAULT = 60;
const PAGE_MAX = 200;
/** Titles of actions shown for a service that a search reached through them. */
const TITLES_SHOWN = 3;

type Count = [reads: number, writes: number, destructive: number];
type BundledService = [service: string, displayName: string, homepageUrl: string | null, categories: string[], scenario: string, authTypes: string[], actionCount: number, Count];
type BundledTitle = [id: string, description: string, nature: string];
type BundledAction = [service: string, titles: BundledTitle[]];

/** The shape of the bundled file, read as data: what scripts/gen-openconnector-catalog.ts writes. */
interface BundledFile {
  source: { project: string; version: string; generatedAt: string; notice: string };
  scenarios: string[];
  services: BundledService[];
  actions: BundledAction[];
}

const FILE = bundled as unknown as BundledFile;

/** The version of OpenConnector the bundled list was read from. */
export const BUNDLED_VERSION: string = FILE.source.version;
/** The day the bundled list was read. */
export const BUNDLED_GENERATED_AT: string = FILE.source.generatedAt;
/** The notice of the licence of the bundled list, shown with it. */
export const BUNDLED_NOTICE: string = FILE.source.notice;

/** The title of one action of the bundled list: its id, what it does, and whether the catalog says it modifies. */
export type ActionTitle = [id: string, description: string, nature: "read" | "write" | "destructive" | ""];

export interface CatalogService {
  service: string;
  displayName: string;
  /** An http or https address, or null when the catalog gives none. */
  homepageUrl: string | null;
  categories: string[];
  scenario: string;
  authTypes: string[];
  /** Actions counted in the bundled list; null for a service only the runtime lists. */
  actionCount: number | null;
  reads: number;
  writes: number;
  destructive: number;
  /** False when a runtime answered for the list and did not name this service. */
  inRuntime: boolean;
}

export interface BundledCatalog {
  services: CatalogService[];
  scenarios: string[];
  /** The titles of the actions of each service. */
  titles: Map<string, ActionTitle[]>;
}

/** A service as a page gives it: the row of the list, and whether the owner added it. */
export interface CatalogPageService extends CatalogService {
  added: boolean;
}

export interface CatalogQuery {
  q: string;
  /** Empty for every way, one of CATALOG_WAYS, "connected" or "added". Anything else is read as empty. */
  way: string;
  /** Empty for every scenario. A scenario the list does not know is read as empty. */
  scenario: string;
  offset: number;
  limit: number;
  /** The services an account is connected for, read when the way is "connected". */
  connected: readonly string[];
  /** The services the owner added, in order: each row of a page says whether it is one, and the way "added" keeps them alone. */
  added?: readonly string[];
}

export interface CatalogPage {
  /** "runtime" when a runtime answered for the list, "bundled" otherwise. */
  source: "bundled" | "runtime";
  version: string;
  generatedAt: string;
  /** The licence of the bundled list and of the names it holds, to be shown with them. */
  notice: string;
  /** Every service of the list, whatever the search and the filters. */
  all: number;
  /** The services that answer the search and the filters, before the page is cut. */
  total: number;
  offset: number;
  limit: number;
  scenarios: string[];
  services: CatalogPageService[];
  /** For each service of the page reached through its actions, up to three titles that answered. */
  actionMatches: Record<string, string[]>;
}

/** What a runtime says of a service: the row the connector reads of its answer. */
export interface RuntimeServiceRow {
  service: string;
  displayName: string;
  homepageUrl?: string | null;
  categories: string[];
  scenario?: string;
  authTypes: string[];
}

let loaded: BundledCatalog | null = null;

/** The bundled list, read once. */
export function bundledCatalog(): BundledCatalog {
  if (loaded) return loaded;
  const titles = new Map<string, ActionTitle[]>();
  for (const [service, list] of FILE.actions) {
    const kept: ActionTitle[] = [];
    for (const [id, description, nature] of list) {
      // A vendor title carries an emoji and the marks of Markdown: the console shows none of
      // them, the words stay.
      kept.push([id, plainExcerpt(description) || description, nature === "read" || nature === "write" || nature === "destructive" ? nature : ""]);
    }
    titles.set(service, kept);
  }
  const services: CatalogService[] = FILE.services.map(([service, displayName, homepageUrl, categories, scenario, authTypes, actionCount, [reads, writes, destructive]]) => ({
    service,
    displayName: withoutEmoji(displayName).trim() || service,
    homepageUrl,
    categories,
    scenario,
    authTypes,
    actionCount,
    reads,
    writes,
    destructive,
    inRuntime: true,
  }));
  loaded = { services, scenarios: [...FILE.scenarios], titles };
  return loaded;
}

/** How many services the bundled list holds. */
export function bundledServiceCount(): number {
  return bundledCatalog().services.length;
}

let knownIds: Set<string> | null = null;

/** Whether the bundled list knows a service by the id it is named by. */
export function bundledKnows(service: string): boolean {
  knownIds ??= new Set(bundledCatalog().services.map((row) => row.service));
  return knownIds.has(service);
}

/**
 * How many services one list holds out of two: those of the bundled list, and those only the
 * runtime lists. What the settings count is what they show.
 */
export function catalogServiceCount(runtime: readonly RuntimeServiceRow[] | null): number {
  if (!runtime || runtime.length === 0) return bundledServiceCount();
  return mergeServices(runtime).length;
}

/**
 * One list out of two: what the runtime says of a service wins on its name, its categories, its ways
 * and its home page, and what it leaves empty falls back on the bundled list; its actions stay those
 * of the bundled list. A service only the runtime lists is kept without a count; a service the
 * runtime no longer lists stays, marked so.
 */
export function mergeServices(runtime: readonly RuntimeServiceRow[] | null): CatalogService[] {
  const { services } = bundledCatalog();
  if (!runtime || runtime.length === 0) return services;
  const known = new Map(services.map((row) => [row.service, row]));
  const merged: CatalogService[] = [];
  const named = new Set<string>();
  for (const row of runtime) {
    // A service the runtime lists twice is one service; the first row is the one read.
    if (!SERVICE_ID.test(row.service) || named.has(row.service)) continue;
    const mine = known.get(row.service);
    if (!mine) {
      merged.push({
        service: row.service,
        displayName: withoutEmoji(row.displayName).trim() || row.service,
        homepageUrl: row.homepageUrl ?? null,
        categories: row.categories,
        scenario: withoutEmoji(row.scenario ?? ""),
        authTypes: row.authTypes,
        actionCount: null,
        reads: 0,
        writes: 0,
        destructive: 0,
        inRuntime: true,
      });
    } else {
      merged.push({
        ...mine,
        displayName: withoutEmoji(row.displayName).trim() || mine.displayName,
        categories: row.categories.length ? row.categories : mine.categories,
        scenario: withoutEmoji(row.scenario ?? "") || mine.scenario,
        authTypes: row.authTypes.length ? row.authTypes : mine.authTypes,
        homepageUrl: row.homepageUrl ?? mine.homepageUrl,
        inRuntime: true,
      });
    }
    named.add(row.service);
  }
  for (const mine of services) {
    if (!named.has(mine.service)) merged.push({ ...mine, inRuntime: false });
  }
  return merged;
}

/** A text folded for a search: lower case, without its accents, its signs become single spaces. */
export function folded(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** A word of a search, and what it reads as. */
export interface SearchWord {
  /** The word as it was typed, and its singular when it has one: read as a part of a text. */
  own: string[];
  /** What the word means in English, for a search typed in French: nothing for a word of the catalog. */
  english: string[];
}

/**
 * What carries nothing in a search, in French and in English: articles, prepositions, pronouns,
 * conjunctions. A word of the catalog is never here, whatever the language: "comment" stays.
 */
const EMPTY_WORDS = new Set([
  "a", "an", "the", "of", "to", "in", "on", "for", "from", "by", "with", "and", "or", "at", "as", "is", "are", "be", "been",
  "my", "me", "we", "all", "any", "that", "this", "it", "its", "into", "up", "out", "about",
  "le", "la", "les", "l", "un", "une", "des", "du", "de", "d", "au", "aux", "en", "chez", "dans", "sur", "sous", "avec", "sans",
  "pour", "par", "et", "ou", "mais", "donc", "ni", "car", "ce", "cet", "cette", "ces", "il", "elle", "ils", "elles", "on", "nous",
  "vous", "je", "tu", "te", "se", "y", "mon", "ma", "mes", "son", "sa", "ses", "notre", "votre", "leur", "leurs", "qui", "que",
  "quoi", "dont", "quel", "quelle", "quels", "quelles", "tout", "tous", "toute", "toutes", "tres", "si", "ne", "pas", "est", "sont",
  "etre",
]);

/** What a French verb adds around its stem, in the forms an order is typed in: infinitive, imperative, present. */
const VERB_ENDINGS = ["", "r", "z", "s", "e", "es", "er", "ez", "ons", "ent", "ant", "ants", "ai", "ais", "ait", "a", "re", "ir", "is"];

/**
 * What a word typed in French reads as in English, the catalog being in English: its actions first,
 * then its things. A verb stands by its stem; a thing stands whole. A reading shorter than four
 * letters is read as a whole word, so that "get" never answers for "target".
 */
const IN_ENGLISH = new Map<string, readonly string[]>([
  ["envoy", ["send", "post"]],
  ["list", ["list"]],
  ["cre", ["create", "add"]],
  ["ajout", ["add"]],
  ["supprim", ["delete", "remove"]],
  ["effac", ["delete", "clear"]],
  ["retir", ["remove"]],
  ["modifi", ["update", "modify"]],
  ["obten", ["get", "fetch", "retrieve"]],
  ["recuper", ["get", "fetch", "retrieve", "download"]],
  ["trouv", ["find", "search"]],
  ["cherch", ["search", "find"]],
  ["recherch", ["search", "find"]],
  ["telecharg", ["download"]],
  ["televers", ["upload"]],
  ["depos", ["upload"]],
  ["demarr", ["start"]],
  ["lanc", ["start", "run"]],
  ["execut", ["run", "execute"]],
  ["arret", ["stop"]],
  ["ferm", ["close"]],
  ["clotur", ["close"]],
  ["ouvr", ["open"]],
  ["repond", ["reply"]],
  ["suiv", ["follow", "track"]],
  ["surveill", ["monitor", "watch"]],
  ["planifi", ["schedule"]],
  ["gener", ["generate"]],
  ["fusionn", ["merge"]],
  ["rejoindr", ["join"]],
  ["rejoign", ["join"]],
  ["quitt", ["leave", "quit"]],
  ["aim", ["like"]],
  ["partag", ["share"]],
  ["sauvegard", ["save", "backup"]],
  ["enregistr", ["save"]],
  ["compter", ["count"]],
  ["compte", ["account"]],
  ["compt", ["count"]],
  ["calcul", ["calculate"]],
  ["verifi", ["check", "verify"]],
  ["approuv", ["approve"]],
  ["rejet", ["reject"]],
  ["rouvr", ["reopen"]],
  ["annot", ["annotate"]],
  ["joindr", ["attach", "join"]],
  ["joign", ["attach", "join"]],
  ["renomm", ["rename"]],
  ["dupliqu", ["duplicate"]],
  ["deploi", ["deploy"]],
  ["construire", ["build"]],
  ["construis", ["build"]],
  ["compil", ["compile"]],
  ["deconnect", ["disconnect"]],
  ["chiffr", ["encrypt"]],
  ["dechiffr", ["decrypt"]],
  ["extraire", ["extract"]],
  ["extrais", ["extract"]],
  ["extray", ["extract"]],
  ["analys", ["analyze"]],
  ["resum", ["summarize"]],
  ["traduire", ["translate"]],
  ["traduis", ["translate"]],
  ["transcrire", ["transcribe"]],
  ["transcris", ["transcribe"]],
  ["parcour", ["browse"]],
  ["navigu", ["navigate"]],
  ["cliqu", ["click"]],
  ["clic", ["click"]],
  ["remplir", ["fill"]],
  ["remplis", ["fill"]],
  ["rempliss", ["fill"]],
  ["soumettre", ["submit"]],
  ["soumet", ["submit"]],
  ["soumett", ["submit"]],
  ["pay", ["pay"]],
  ["factur", ["invoice"]],
  ["rembours", ["refund"]],
  ["achet", ["buy"]],
  ["vend", ["sell"]],
  ["reserv", ["book"]],
  ["annul", ["cancel"]],
  ["deplac", ["move"]],
  ["copi", ["copy"]],
  ["tri", ["sort"]],
  ["filtr", ["filter"]],
  ["valid", ["validate", "approve"]],
  ["utilis", ["use"]],
  ["marqu", ["mark"]],
  ["remplac", ["replace"]],
  ["resoudr", ["resolve"]],
  ["resous", ["resolve"]],
  ["defin", ["set"]],
  ["definiss", ["set"]],
  ["imprim", ["print"]],
  ["courriel", ["email", "mail", "message"]],
  ["fichier", ["file"]],
  ["dossier", ["folder", "directory"]],
  ["lien", ["link"]],
  ["tache", ["task"]],
  ["ticket", ["ticket", "issue"]],
  ["probleme", ["issue", "problem"]],
  ["utilisateur", ["user"]],
  ["equipe", ["team"]],
  ["projet", ["project"]],
  ["depot", ["repository", "repo"]],
  ["branche", ["branch"]],
  ["version", ["release"]],
  ["commentaire", ["comment"]],
  ["carte", ["card", "map"]],
  ["liste", ["list"]],
  ["tableau", ["board", "table"]],
  ["feuille", ["sheet"]],
  ["rapport", ["report"]],
  ["facture", ["invoice"]],
  ["commande", ["order"]],
  ["client", ["customer"]],
  ["organisation", ["organization", "org"]],
  ["entreprise", ["company"]],
  ["agenda", ["calendar"]],
  ["calendrier", ["calendar"]],
  ["evenement", ["event"]],
  ["reunion", ["meeting"]],
  ["rappel", ["reminder"]],
  ["alarme", ["alarm"]],
  ["minuteur", ["timer"]],
  ["numero", ["number"]],
  ["adresse", ["address"]],
  ["ville", ["city"]],
  ["lieu", ["place", "location"]],
  ["meteo", ["weather"]],
  ["inventaire", ["inventory"]],
  ["produit", ["product"]],
  ["prix", ["price"]],
  ["devise", ["currency"]],
  ["cle", ["key"]],
  ["jeton", ["token"]],
  ["journal", ["log"]],
  ["erreur", ["error"]],
  ["avertissement", ["warning"]],
  ["serveur", ["server"]],
  ["requete", ["query", "request"]],
  ["champ", ["field"]],
  ["enregistrement", ["record"]],
  ["formulaire", ["form"]],
  ["sondage", ["survey"]],
  ["reponse", ["answer", "response"]],
  ["abonnement", ["subscription"]],
  ["bulletin", ["newsletter"]],
  ["campagne", ["campaign"]],
  ["etiquette", ["tag", "label"]],
  ["outil", ["tool"]],
  ["developp", ["develop"]],
  ["developpement", ["develop"]],
  ["developpeur", ["developer"]],
  ["messagerie", ["message", "messaging", "chat"]],
  ["discussion", ["chat", "conversation"]],
  ["canal", ["channel"]],
  ["salon", ["channel", "room"]],
  ["espace", ["space", "workspace"]],
  ["domaine", ["domain"]],
  ["donnees", ["data"]],
  ["statistique", ["statistics", "stats"]],
  ["heure", ["time", "hour"]],
  ["employe", ["employee"]],
  ["devis", ["quote", "estimate"]],
  ["livraison", ["shipment", "delivery"]],
  ["colis", ["package", "parcel"]],
  ["panier", ["cart"]],
  ["magasin", ["store", "shop"]],
  ["chanson", ["song", "track"]],
  ["appareil", ["device"]],
  ["capteur", ["sensor"]],
  ["lumiere", ["light"]],
  ["lampe", ["light"]],
  ["maison", ["home"]],
  ["appel", ["call"]],
  ["telephone", ["phone"]],
  ["invite", ["guest"]],
  ["vol", ["flight"]],
  ["voyage", ["trip"]],
  ["itineraire", ["route"]],
  ["reservation", ["booking"]],
  ["avis", ["review", "rating"]],
  ["cellule", ["cell"]],
  ["classeur", ["workbook"]],
  ["diapositive", ["slide"]],
  ["abonne", ["subscriber"]],
  ["paiement", ["payment"]],
  ["groupe", ["group"]],
  ["membre", ["member"]],
]);

/** What a few words typed in French read as together: the longest first, so that none hides another. */
const IN_ENGLISH_PHRASES: [phrase: string, english: readonly string[]][] = [
  ["bon de commande", ["purchase order"]],
  ["boite de reception", ["inbox"]],
  ["carte de credit", ["credit card"]],
  ["demande de fusion", ["pull request"]],
  ["liste de diffusion", ["mailing list"]],
  ["base de donnees", ["database"]],
  ["mettre a jour", ["update"]],
  ["mises a jour", ["update"]],
  ["mise a jour", ["update"]],
  ["mets a jour", ["update"]],
  ["rendez vous", ["meeting", "appointment"]],
  ["mot de passe", ["password"]],
  ["met a jour", ["update"]],
];

/** The singular of a word typed in the plural, French or English; null when it reads as none. */
function singularOf(word: string): string | null {
  // A short word stays as it is: "news" is not "new", "logs" and "tags" lose nothing.
  if (word.length < 5) return null;
  if (word.endsWith("eaux")) return `${word.slice(0, -4)}eau`;
  if (word.endsWith("aux")) return `${word.slice(0, -3)}al`;
  if (word.endsWith("eux")) return `${word.slice(0, -3)}eu`;
  if (word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return null;
}

/** What a word reads as in English: whole, or as a verb around its stem. */
function englishOf(form: string): readonly string[] | null {
  const whole = IN_ENGLISH.get(form);
  if (whole) return whole;
  for (let cut = form.length - 1; cut >= 3; cut -= 1) {
    const readings = IN_ENGLISH.get(form.slice(0, cut));
    if (readings && VERB_ENDINGS.includes(form.slice(cut))) return readings;
  }
  return null;
}

/**
 * The words of a search, folded, without those that carry nothing, each with what it reads as in
 * English when it was typed in French. The catalog names its actions in English, and the owner
 * types in French: "envoyer un email" asks what "send an email" asks.
 */
export function wordsOfSearch(typed: string): SearchWord[] {
  const tokens = folded(typed).split(" ").filter(Boolean);
  const words: SearchWord[] = [];
  for (let index = 0; index < tokens.length; ) {
    const phrase = IN_ENGLISH_PHRASES.find(
      ([text]) => text.startsWith(tokens[index]!) && tokens.slice(index, index + text.split(" ").length).join(" ") === text,
    );
    if (phrase) {
      words.push({ own: [phrase[0]], english: [...phrase[1]] });
      index += phrase[0].split(" ").length;
      continue;
    }
    const word = tokens[index]!;
    index += 1;
    if (EMPTY_WORDS.has(word)) continue;
    const singular = singularOf(word);
    const own = singular ? [word, singular] : [word];
    words.push({ own, english: [...(own.map(englishOf).find(Boolean) ?? [])] });
  }
  return words;
}

/** Whether a text, folded, holds a word of a search as it reads: as typed, or by what it means in English. */
function holds(text: string, padded: string, word: SearchWord): boolean {
  if (word.own.some((form) => text.includes(form))) return true;
  return word.english.some((reading) => (reading.length < 4 ? padded.includes(` ${reading} `) : text.includes(reading)));
}

/**
 * What a title begins with when it begins with the search: its first word, then the next ones,
 * with room for the small words of the catalog between them ("Send an email").
 */
function leadingOf(words: readonly SearchWord[]): RegExp {
  const reading = (text: string): string => (text.length < 4 ? `${text}(?![a-z0-9])` : text);
  const group = (word: SearchWord): string => `(?:${[...new Set([...word.own, ...word.english])].sort((a, b) => b.length - a.length).map(reading).join("|")})`;
  return new RegExp(`^ ${words.map(group).join("(?: [a-z]{1,3})* ")}s?(?![a-z0-9])`);
}

interface FoldedTitle {
  needle: string;
  /** The title folded, a space on each side: a short word is read whole in it. */
  padded: string;
  text: string;
}

let foldedTitles: Map<string, FoldedTitle[]> | null = null;

/** The titles of the actions of each service, folded once, at the first search that needs them. */
function foldedTitlesOf(): Map<string, FoldedTitle[]> {
  if (foldedTitles) return foldedTitles;
  const index = new Map<string, FoldedTitle[]>();
  for (const [service, titles] of bundledCatalog().titles) {
    index.set(service, titles.map(([, description]) => ({ needle: folded(description), padded: ` ${folded(description)} `, text: description })));
  }
  foldedTitles = index;
  return index;
}

/** The titles of the actions of a service that hold every word of a search, the ones that begin with it first. */
function actionsAnswering(service: string, words: readonly SearchWord[], leading: RegExp): { titles: string[]; count: number; begins: boolean } {
  const titles = foldedTitlesOf().get(service);
  if (!titles) return { titles: [], count: 0, begins: false };
  const ahead: string[] = [];
  const other: string[] = [];
  for (const { needle, padded, text } of titles) {
    if (!words.every((word) => holds(needle, padded, word))) continue;
    if (leading.test(padded)) ahead.push(text);
    else other.push(text);
  }
  return { titles: [...ahead, ...other].slice(0, TITLES_SHOWN), count: ahead.length + other.length, begins: ahead.length > 0 };
}

/**
 * Whether a word of a search reads in the scenario or in a category of a service, folded and read whole for a short word.
 */
function named(row: CatalogService, word: SearchWord): boolean {
  const scenario = folded(row.scenario);
  if (holds(scenario, ` ${scenario} `, word)) return true;
  return row.categories.some((category) => {
    const text = folded(category);
    return holds(text, ` ${text} `, word);
  });
}

interface Scored {
  row: CatalogService;
  score: number;
  answering: number;
  titles: string[];
}

/** A whole page of the list: the rows that answer a search and the filters, the closest first. */
export function searchCatalog(runtime: readonly RuntimeServiceRow[] | null, query: CatalogQuery): CatalogPage {
  const catalog = bundledCatalog();
  const rows = mergeServices(runtime);
  const typed = typeof query.q === "string" ? query.q.slice(0, QUERY_MAX_CHARS).trim() : "";
  const wanted = folded(typed);
  const words = wordsOfSearch(typed);
  // A search made of signs, or of words that carry nothing, finds nothing: it does not give the whole list back.
  const saysNothing = typed.length > 0 && words.length === 0;
  let leading: RegExp | null = null;
  const way =
    query.way === CONNECTED_WAY || query.way === ADDED_WAY || (CATALOG_WAYS as readonly string[]).includes(query.way)
      ? query.way
      : "";
  const scenario = catalog.scenarios.includes(query.scenario) ? query.scenario : "";
  const connected = new Set((Array.isArray(query.connected) ? query.connected : []).filter((id) => SERVICE_ID.test(id)));
  // The services the owner added, in their order: a mark next to the name, and a filter of its own.
  const addedList = (Array.isArray(query.added) ? query.added : []).filter((id) => SERVICE_ID.test(id));
  const added = new Set(addedList);
  const addedRank = new Map(addedList.map((id, index) => [id, index] as const));

  const scored: Scored[] = [];
  for (const row of rows) {
    if (way === CONNECTED_WAY) {
      if (!connected.has(row.service)) continue;
    } else if (way === ADDED_WAY) {
      if (!added.has(row.service)) continue;
    } else if (way && !row.authTypes.includes(way)) continue;
    if (scenario && row.scenario !== scenario) continue;
    if (saysNothing) continue;
    if (words.length === 0) {
      scored.push({ row, score: 0, answering: 0, titles: [] });
      continue;
    }
    const id = folded(row.service);
    const name = folded(row.displayName);
    if (id === wanted || name === wanted) {
      scored.push({ row, score: 4, answering: 0, titles: [] });
    } else if (id.includes(wanted) || name.includes(wanted)) {
      scored.push({ row, score: 3, answering: 0, titles: [] });
    } else if (words.every((word) => holds(id, ` ${id} `, word) || holds(name, ` ${name} `, word) || named(row, word))) {
      scored.push({ row, score: 2, answering: 0, titles: [] });
    } else {
      leading ??= leadingOf(words);
      const answering = actionsAnswering(row.service, words, leading);
      if (!answering.count) continue;
      scored.push({ row, score: answering.begins ? 1 : 0, answering: answering.count, titles: answering.titles });
    }
  }
  // The added services keep the order they were added in; everything else goes by how close it is.
  const inAddedOrder = (a: Scored, b: Scored): number =>
    (addedRank.get(a.row.service) ?? 0) - (addedRank.get(b.row.service) ?? 0);
  scored.sort(
    (a, b) =>
      b.score - a.score ||
      b.answering - a.answering ||
      (way === ADDED_WAY ? inAddedOrder(a, b) : 0) ||
      a.row.displayName.localeCompare(b.row.displayName) ||
      a.row.service.localeCompare(b.row.service),
  );

  const offset = Number.isFinite(query.offset) ? Math.max(0, Math.floor(query.offset)) : 0;
  const asked = Number.isFinite(query.limit) ? Math.floor(query.limit) : PAGE_DEFAULT;
  const limit = asked < 1 ? PAGE_DEFAULT : Math.min(asked, PAGE_MAX);
  const page = scored.slice(offset, offset + limit);
  const actionMatches: Record<string, string[]> = {};
  for (const { row, titles } of page) {
    if (titles.length) actionMatches[row.service] = titles;
  }
  return {
    source: runtime && runtime.length > 0 ? "runtime" : "bundled",
    version: BUNDLED_VERSION,
    generatedAt: BUNDLED_GENERATED_AT,
    notice: BUNDLED_NOTICE,
    all: rows.length,
    total: scored.length,
    offset,
    limit,
    scenarios: catalog.scenarios,
    services: page.map(({ row }) => ({ ...row, added: added.has(row.service) })),
    actionMatches,
  };
}
