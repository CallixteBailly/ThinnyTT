import { ASSISTANT_KEY_VAR } from "@thinnytt/shared";
import { LEGACY_KEYCHAIN_SERVICE } from "./legacy-assistant-names";

/**
 * The API key of the assistant, kept in the login Keychain of macOS. An app launched from the
 * Finder does not see the variables of a terminal, so a key entered in the settings goes to the
 * Keychain. The daemon puts it into its own environment at start, which is where the model
 * requests read their keys. The key is never logged, never returned by the daemon and never
 * written to the database.
 */

export interface SecretStore {
  /** The key saved for the assistant, or null when there is none. */
  get(): Promise<string | null>;
  set(value: string): Promise<void>;
  /** Forgets the key, and does nothing when there is none. */
  delete(): Promise<void>;
  /** Says whether a key is saved, without reading it. */
  saved(): Promise<boolean>;
}

/** Service and account of the Keychain item of the assistant. */
export const KEYCHAIN_SERVICE = "thinnytt.assistant";
const KEYCHAIN_ACCOUNT = "assistant";

/**
 * A key is one line of 8 to 4096 printable characters, without a space, a quote or a backslash:
 * it is passed to the Keychain inside a quoted command, and anything else is refused before then.
 */
export function isValidSecretValue(value: string): boolean {
  return value.length >= 8 && value.length <= 4096 && /^[\x21-\x7e]+$/.test(value) && !/["\\]/.test(value);
}

export class MemorySecretStore implements SecretStore {
  private key: string | null = null;

  constructor(initial: string | null = null) {
    this.key = initial;
  }

  public async get(): Promise<string | null> {
    return this.key;
  }

  public async set(value: string): Promise<void> {
    if (!isValidSecretValue(value)) throw new Error("invalid key");
    this.key = value;
  }

  public async delete(): Promise<void> {
    this.key = null;
  }

  public async saved(): Promise<boolean> {
    return this.key !== null;
  }
}

export interface CommandResult {
  exitCode: number;
  stdout: string;
}

/** Runs the Keychain tool with its arguments and, for the interactive mode, what it reads. */
export type CommandRunner = (args: string[], stdin?: string) => Promise<CommandResult>;

const runSecurity: CommandRunner = async (args, stdin) => {
  const proc = Bun.spawn(["/usr/bin/security", ...args], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  proc.stdin.write(stdin ?? "");
  proc.stdin.end();
  const [exitCode, stdout] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  return { exitCode, stdout };
};

export class KeychainSecretStore implements SecretStore {
  /**
   * The services to read, the one of today first: a key saved under the name the assistant wore
   * before is still found, and the next save writes it under the service of today.
   */
  private readonly services: readonly string[];

  constructor(
    private readonly run: CommandRunner = runSecurity,
    private readonly service: string = KEYCHAIN_SERVICE,
    private readonly account: string = KEYCHAIN_ACCOUNT,
  ) {
    if (!/^[A-Za-z0-9._-]+$/.test(service) || !/^[A-Za-z0-9._-]+$/.test(account)) {
      throw new Error("invalid keychain entry");
    }
    this.services = service === KEYCHAIN_SERVICE ? [service, LEGACY_KEYCHAIN_SERVICE] : [service];
  }

  public async get(): Promise<string | null> {
    for (const service of this.services) {
      const { exitCode, stdout } = await this.run([
        "find-generic-password",
        "-s",
        service,
        "-a",
        this.account,
        "-w",
      ]);
      if (exitCode === 0) return stdout.replace(/\r?\n$/, "").trim() || null;
    }
    return null;
  }

  public async set(value: string): Promise<void> {
    if (!isValidSecretValue(value)) throw new Error("invalid key");
    // Through the standard input of the tool, in its interactive mode: a key given as an argument
    // would show in the list of processes for a moment.
    const { exitCode } = await this.run(
      ["-i"],
      `add-generic-password -U -s "${this.service}" -a "${this.account}" -w "${value}"\n`,
    );
    // The interactive mode does not report a failed line by its exit code: the write is checked
    // on the service it was written to, whatever an older entry says.
    if (exitCode !== 0 || !(await this.existsOn(this.service))) {
      throw new Error("keychain write failed");
    }
  }

  public async delete(): Promise<void> {
    for (const service of this.services) {
      await this.run(["delete-generic-password", "-s", service, "-a", this.account]);
    }
  }

  public async saved(): Promise<boolean> {
    for (const service of this.services) {
      if (await this.existsOn(service)) return true;
    }
    return false;
  }

  /** Says whether an item exists for a service, without reading it. */
  private async existsOn(service: string): Promise<boolean> {
    const { exitCode } = await this.run(["find-generic-password", "-s", service, "-a", this.account]);
    return exitCode === 0;
  }
}

/**
 * The Keychain on macOS, unless `THINNY_SECRETS_STORE=memory` asks for a key that lives with the
 * process only: an isolated daemon or a test must never read the keys of the machine.
 */
export function createSecretStore(
  env: Record<string, string | undefined> = process.env,
  service: string = KEYCHAIN_SERVICE,
  account: string = KEYCHAIN_ACCOUNT,
): SecretStore {
  if (env.THINNY_SECRETS_STORE === "memory" || process.platform !== "darwin") {
    return new MemorySecretStore();
  }
  return new KeychainSecretStore(runSecurity, service, account);
}

/**
 * Puts the key saved in the Keychain into the environment of the daemon, where the model requests
 * read it. A variable already set at launch is left alone.
 */
export async function loadSavedKey(
  secrets: SecretStore,
  env: Record<string, string | undefined> = process.env,
): Promise<void> {
  if (env[ASSISTANT_KEY_VAR]?.trim()) return;
  const key = await secrets.get();
  if (key) env[ASSISTANT_KEY_VAR] = key;
}
