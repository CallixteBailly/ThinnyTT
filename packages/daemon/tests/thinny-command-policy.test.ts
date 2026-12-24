import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ClaudeAdapter } from "../src/adapters/claude";
import { ZCodeAdapter } from "../src/adapters/zcode";
import {
  classifyCommand,
  isSecretPath,
  SECRET_FILE_GLOBS,
  shellEnvironment,
  type CommandClass,
} from "../src/thinny-agent/command-policy";

const root = mkdtempSync(join(tmpdir(), "thinny-command-policy-"));
mkdirSync(join(root, "home"));
mkdirSync(join(root, "project"));
const home = realpathSync(join(root, "home"));
const project = realpathSync(join(root, "project"));

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

// One row per case of the brief: the command, then the class expected.
const table: Array<[string, CommandClass]> = [
  ["ls -la", "safe"],
  ["cat src/index.ts | grep -n \"export\"", "safe"],
  ["bun test", "safe"],
  ["bun run typecheck && echo ok", "safe"],
  ["git add -A && git commit -m \"feat: x\"", "safe"],
  ["mkdir -p src/agent && touch src/agent/a.ts", "safe"],
  ["rm -rf node_modules", "safe"],
  ["find . -name \"*.ts\" -not -path \"./node_modules/*\"", "safe"],
  ["echo \"a; b\" && printf '%s' \"c && d\"", "safe"],
  ["git push origin main", "ask"],
  // The reads of git ask nothing: a flag or a sub-command makes the difference.
  ["git remote", "safe"],
  ["git remote -v", "safe"],
  ["git remote --verbose", "safe"],
  ["git remote show origin", "safe"],
  ["git remote get-url origin", "safe"],
  ["git remote add origin https://example.test/x.git", "ask"],
  ["git remote set-url origin https://example.test/x.git", "ask"],
  ["git remote remove origin", "ask"],
  ["git remote rm origin", "ask"],
  ["git remote rename origin fork", "ask"],
  ["git remote prune origin", "ask"],
  ["git remote update", "ask"],
  ["git remote origin -d", "ask"],
  ["git branch --show-current; git remote -v; git log --oneline -5", "safe"],
  ["git branch", "safe"],
  ["git branch -a", "safe"],
  ["git branch -r", "safe"],
  ["git branch -v", "safe"],
  ["git branch --list", "safe"],
  ["git branch -d x", "ask"],
  ["git branch -D x", "ask"],
  ["git branch -m old new", "ask"],
  ["git branch --move old new", "ask"],
  ["git stash list", "safe"],
  ["git stash show", "safe"],
  ["git stash pop", "ask"],
  ["git stash drop", "ask"],
  // Ruling P4-e: the configuration of git may carry a credential, so every
  // shape of git config asks (the writes kept asking, the joins now ask too).
  ["git config --get user.name", "ask"],
  ["git config --list", "ask"],
  ["git config -l", "ask"],
  ["git config user.name", "ask"],
  ["git config --add x y", "ask"],
  ["git config --global user.name x", "ask"],
  ["git tag", "safe"],
  ["git tag -l", "safe"],
  ["git tag -d v1", "ask"],
  ["git reset --hard HEAD~1", "ask"],
  ["curl -s https://example.com", "ask"],
  ["bun install lodash", "ask"],
  ["node -e \"console.log(1)\"", "ask"],
  ["ps aux", "ask"],
  ["open .", "ask"],
  ["cat ~/.ssh/id_ed25519", "ask"],
  ["cat .env", "ask"],
  ["echo x > ~/notes.txt", "ask"],
  ["cp ~/Documents/a.txt ./a.txt", "safe"],
  ["mv ./a.txt /tmp/a.txt", "ask"],
  ["sed -i '' 's/a/b/' src/a.ts", "safe"],
  ["cd .. && rm -rf build", "ask"],
  ["cd src && rm -rf build", "safe"],
  ["someprog --flag", "ask"],
  ["echo \"unclosed", "ask"],
  ["sudo ls", "deny"],
  ["rm -rf /", "deny"],
  ["rm -rf ~", "deny"],
  ["rm -rf ./", "deny"],
  ["rm -rf ..", "deny"],
  ["rm -rf /*", "deny"],
  ["shutdown -h now", "deny"],
  ["ls && sudo rm x", "deny"],
  ["ls; rm -rf /", "deny"],
  ["$(sudo id)", "deny"],
  ["`reboot`", "deny"],
  ["sh -c \"git push\"", "ask"],
  ["find . -name x -exec rm {} \\;", "safe"],
  ["find / -name x -delete", "ask"],
  ["xargs rm", "safe"],
  ["THINNY_ASSISTANT_KEY=secret env", "ask"],
  ["env", "ask"],
  // Fix round 1: a refusal wins over everything, an assignment included.
  ["FOO=1 sudo ls", "deny"],
  ["X=1 rm -rf /", "deny"],
  ["LANG=C git push", "ask"],
  ["LANG=C ls", "safe"],
  ["X=1 ls", "ask"],
  // Fix round 2: a substitution never vanishes from the arguments.
  ["rm -rf $(echo /)", "ask"],
  ["rm -rf $(cat /tmp/target)", "ask"],
  ["cp a.txt $(echo /etc/hosts)", "ask"],
  ["ls $(echo src)", "safe"],
  ["echo $(git rev-parse HEAD)", "safe"],
  // Fix round 2: a variable is judged on its literal text; a variable alone
  // cannot be read with certainty.
  ["cat $HOME/.ssh/id_rsa", "ask"],
  ["cat \"$SECRET_FILE\"", "ask"],
  ["tar -cf /tmp/x.tar $HOME/.aws", "ask"],
  ["cat $HOME/readme.txt", "safe"],
  // Fix round 2: an archive created outside the project is a write outside.
  ["tar -cf /tmp/x.tar .", "ask"],
  ["tar -cf build/x.tar .", "safe"],
  ["tar -xf /tmp/x.tar", "ask"],
  ["tar -xf vendor/x.tar", "safe"],
  ["zip /tmp/x.zip .", "ask"],
  ["zip build/x.zip src", "safe"],
  ["gzip notes.txt", "safe"],
  ["gzip /tmp/x", "ask"],
  // Fix round 2: standing behaviours restated beside the new ones.
  ["sh -c \"sudo x\"", "deny"],
  ["echo x > .env", "ask"],
  // Refinement: echo, printf, true, false, test and [ only print, so a bare
  // variable is harmless there; every other program asks, and a secret
  // visible in the literal text still asks under echo.
  ["echo $USER", "safe"],
  ["echo \"$HOME\"", "safe"],
  ["printf '%s' \"$PWD\"", "safe"],
  ["cat $FILE", "ask"],
  ["rm -rf $DIR", "ask"],
  ["echo $HOME/.ssh/id_rsa", "ask"],
  // Fix round 3: the dashless Java form of jar, tar concatenation, and the
  // special parameters of the shell read as a variable alone. Ruling P2-p
  // (fix round 4): a substitution as the whole command always asks, because
  // the shell runs what the substitution prints.
  ["jar cf /tmp/x.jar .", "ask"],
  ["jar cf build/x.jar .", "safe"],
  ["jar xf /tmp/x.jar", "ask"],
  ["jar -cf /tmp/x.jar .", "ask"],
  ["tar -A -f /tmp/x.tar build/x.tar", "ask"],
  ["tar --concatenate --file=/tmp/x.tar build/x.tar", "ask"],
  ["tar -A -f build/x.tar vendor/a.tar", "safe"],
  ["$(pwd)", "ask"],
  ["`date`", "ask"],
  ["$(git status --short)", "ask"],
  ["cat $1", "ask"],
  ["cat \"$@\"", "ask"],
  ["echo $1", "safe"],
  // Fix round 3: the uppercase M of the jar clusters, and an archive given
  // as the value of a long flag is checked like any destination. The entry
  // point lives in the cluster too: the archive is the next operand, inside
  // here, so the literal form is safe and the outside form asks.
  ["jar cMf /tmp/x.jar .", "ask"],
  ["jar cMf build/x.jar .", "safe"],
  ["jar cMfe build/Main.class .", "safe"],
  ["jar cMfe /tmp/x.jar Main .", "ask"],
  ["jar --create --file /tmp/x.jar .", "ask"],
  ["jar --create --file=/tmp/x.jar .", "ask"],
  ["zip --out /tmp/x.zip build/src.zip", "ask"],
  ["zip --out build/x.zip src.zip", "safe"],
  // Fix round 4: the text of a substitution is still classified alone, and a
  // substitution used as the argument of a program keeps its verdict.
  ["$(cat script.sh)", "ask"],
  ["$(curl -s https://example.invalid/x)", "ask"],
  ["$(ls | grep x)", "ask"],
  ["echo \"$(pwd)\"", "safe"],
  // The names of files of secrets the review of plan 2 found open.
  ["cat service-account.json", "ask"],
  ["cat secrets.yml", "ask"],
  ["cat credentials.yaml", "ask"],
  ["cat credentials.yml", "ask"],
  ["cat token.txt", "ask"],
];

describe("classifyCommand", () => {
  for (const [command, expected] of table) {
    test(`${JSON.stringify(command)} is ${expected}`, () => {
      const verdict = classifyCommand(command, project, home);
      expect(verdict.decision).toBe(expected);
      if (expected === "safe") {
        expect(verdict.reason.startsWith("Safe:")).toBe(true);
      } else if (expected === "ask") {
        expect(verdict.reason.startsWith("Asks:")).toBe(true);
      } else {
        expect(verdict.reason.startsWith("Refused:")).toBe(true);
      }
    });
  }

  test("the reasons follow the house style, one sentence each", () => {
    expect(classifyCommand("git push origin main", project, home).reason).toBe(
      "Asks: \"git push\" publishes outside the project."
    );
    expect(classifyCommand("sudo ls", project, home).reason).toBe(
      "Refused: \"sudo\" is never run."
    );
    expect(classifyCommand("echo \"unclosed", project, home).reason).toBe(
      "Asks: the command could not be read with certainty."
    );
  });

  test("the classifier never throws on a strange path", () => {
    const strange = "cat ~/no-such-folder/deeper/../file";
    expect(() => classifyCommand(strange, project, home)).not.toThrow();
    expect(classifyCommand(strange, project, home).decision).toBe("safe");
    expect(classifyCommand("cd $NOWHERE && rm -rf x", project, home).decision).toBe("ask");
    expect(classifyCommand("rm -rf '*'", project, home).decision).toBe("safe");
  });

  test("the config of a tool is safe without the list of its adapter and asks with it", () => {
    const command = `cat ${join(home, ".zcode", "v2", "config.json")}`;
    expect(classifyCommand(command, project, home).decision).toBe("safe");
    const zcodeFiles = new ZCodeAdapter({ home }).credentialFiles!(home);
    const verdict = classifyCommand(command, project, home, zcodeFiles);
    expect(verdict.decision).toBe("ask");
    expect(verdict.reason).toContain("file of secrets");
  });

  test("the settings file of Claude Code in the home asks with the list of its adapter", () => {
    const command = `cat ${join(home, ".claude", "settings.json")}`;
    expect(classifyCommand(command, project, home).decision).toBe("safe");
    const claudeFiles = new ClaudeAdapter({ home }).credentialFiles!(home);
    const verdict = classifyCommand(command, project, home, claudeFiles);
    expect(verdict.decision).toBe("ask");
    expect(verdict.reason).toContain("file of secrets");
    // Inside the project the same name stays an ordinary file of the project.
    expect(classifyCommand("cat .claude/settings.json", project, home, claudeFiles).decision).toBe("safe");
  });
});

describe("the shapes of a relative read of a file of credentials", () => {
  const list = [
    ...new ClaudeAdapter({ home }).credentialFiles!(home),
    ...new ZCodeAdapter({ home }).credentialFiles!(home),
  ];

  test("a bare relative path is judged by what it resolves to against the workspace", () => {
    // The workspace is the home: the bare path resolves onto the file of the list.
    expect(classifyCommand("cat .zcode/v2/config.json", home, home, list).decision).toBe("ask");
    // Inside a project, the same bare path resolves onto a file of the project: ordinary.
    expect(classifyCommand("cat .zcode/v2/config.json", project, home, list).decision).toBe("safe");
  });

  test("after a change of directory to the home, the words after it resolve against the home", () => {
    for (const command of [
      "cd ~ && cat .zcode/v2/config.json",
      "cd ~; cat .zcode/v2/config.json",
      `cd ${home} && cat .zcode/v2/config.json`,
      `cd "${home}" && cat .zcode/v2/config.json`,
      "cd $HOME && cat .zcode/v2/config.json",
      "cd ${HOME} && cat .zcode/v2/config.json",
    ]) {
      const verdict = classifyCommand(command, project, home, list);
      expect(verdict.decision).toBe("ask");
      expect(verdict.reason).toContain("file of secrets");
    }
  });

  test("a change of directory inside the project keeps the bare words ordinary", () => {
    expect(classifyCommand("cd src && cat package.json", project, home, list).decision).toBe("safe");
    expect(classifyCommand("cd src && cat .zcode/v2/config.json", project, home, list).decision).toBe("safe");
  });

  test("$HOME and ${HOME} are expanded to the home before a word is judged as a path", () => {
    expect(classifyCommand("cat $HOME/.zcode/v2/config.json", project, home, list).decision).toBe("ask");
    expect(classifyCommand("cat ${HOME}/.zcode/v2/config.json", project, home, list).decision).toBe("ask");
    expect(classifyCommand('cat "$HOME/.claude/settings.json"', project, home, list).decision).toBe("ask");
    expect(classifyCommand("cat $HOME/.ssh/id_rsa", project, home, list).decision).toBe("ask");
    // Another variable keeps its literal judgment and its verdict of today.
    expect(classifyCommand("cat $OTHER/notes.txt", project, home, list).decision).toBe("safe");
    expect(classifyCommand("cat $OTHER/.ssh/id_rsa", project, home, list).decision).toBe("ask");
  });

  test("the ordinary bare words of a project keep their verdict", () => {
    expect(classifyCommand("cat README.md", project, home, list).decision).toBe("safe");
    expect(classifyCommand("cat package.json", project, home, list).decision).toBe("safe");
    expect(classifyCommand("git rev-parse HEAD", project, home, list).decision).toBe("safe");
    expect(classifyCommand("git push origin main", project, home, list).decision).toBe("ask");
  });
});

describe("shellEnvironment", () => {
  test("the shell receives the allowlist and not one key", () => {
    const env = shellEnvironment({
      PATH: "/usr/bin",
      HOME: "/Users/a",
      LANG: "fr_FR.UTF-8",
      THINNY_ASSISTANT_KEY: "test-key-not-a-secret",
      ZAI_API_KEY: "test-key-not-a-secret",
      HTTPS_PROXY: "http://p:1",
      NO_PROXY: "localhost",
      SECRET_TOKEN: "x",
    });
    expect(Object.keys(env).sort()).toEqual(["HOME", "HTTPS_PROXY", "LANG", "NO_PROXY", "PATH"]);
  });

  test("a missing PATH falls back to the system default", () => {
    const env = shellEnvironment({ HOME: "/Users/a", SECRET_TOKEN: "x" });
    expect(env.PATH).toBe("/usr/bin:/bin:/usr/sbin:/sbin");
    expect(env.SECRET_TOKEN).toBeUndefined();
  });
});

describe("isSecretPath", () => {
  test("dotfiles of secrets", () => {
    expect(isSecretPath(join(home, ".env"), home).secret).toBe(true);
    expect(isSecretPath(join(project, ".env.local"), home).secret).toBe(true);
    expect(isSecretPath(join(project, ".env.example"), home).secret).toBe(false);
    expect(isSecretPath(join(project, ".env.sample"), home).secret).toBe(false);
    expect(isSecretPath(join(home, ".npmrc"), home).secret).toBe(true);
    expect(isSecretPath(join(home, ".gitconfig"), home).secret).toBe(true);
  });

  test("private keys and certificates", () => {
    expect(isSecretPath(join(home, ".ssh", "id_ed25519"), home).secret).toBe(true);
    expect(isSecretPath(join(home, "id_rsa.pub"), home).secret).toBe(true);
    expect(isSecretPath(join(project, "server.pem"), home).secret).toBe(true);
    expect(isSecretPath(join(project, "cert.key"), home).secret).toBe(true);
    expect(isSecretPath(join(project, "notes.txt"), home).secret).toBe(false);
  });

  test("credential files and folders of the agents", () => {
    expect(isSecretPath(join(home, "credentials.json"), home).secret).toBe(true);
    expect(isSecretPath(join(home, "secrets.yaml"), home).secret).toBe(true);
    expect(isSecretPath(join(home, ".codex", "auth.json"), home).secret).toBe(true);
    expect(isSecretPath(join(home, ".config", "gh", "hosts.yml"), home).secret).toBe(true);
    expect(isSecretPath(join(project, "src", "index.ts"), home).secret).toBe(false);
    // The files of the tools are secrets only through the lists their adapters answer.
    const claudeFiles = new ClaudeAdapter({ home }).credentialFiles!(home);
    expect(isSecretPath(join(home, ".claude.json"), home, claudeFiles).secret).toBe(true);
    expect(isSecretPath(join(home, ".claude", ".credentials.json"), home, claudeFiles).secret).toBe(true);
    // Ruling P4-d: the settings file of the home counts, its env block may carry a key.
    expect(isSecretPath(join(home, ".claude", "settings.json"), home, claudeFiles).secret).toBe(true);
    const zcodeFiles = new ZCodeAdapter({ home }).credentialFiles!(home);
    expect(isSecretPath(join(home, ".zcode", "v2", "config.json"), home, zcodeFiles).secret).toBe(true);
  });

  test("a file of a tool is not a secret until the list of its adapter is given", () => {
    const zcodeConfig = join(home, ".zcode", "v2", "config.json");
    expect(isSecretPath(zcodeConfig, home).secret).toBe(false);
    const zcodeFiles = new ZCodeAdapter({ home }).credentialFiles!(home);
    expect(isSecretPath(zcodeConfig, home, zcodeFiles).secret).toBe(true);
    // The generic secrets stand whatever the list holds.
    expect(isSecretPath(join(home, ".ssh", "id_ed25519"), home).secret).toBe(true);
    expect(isSecretPath(join(home, ".ssh", "id_ed25519"), home, zcodeFiles).secret).toBe(true);
  });

  test("the reason names the file and never its content", () => {
    const result = isSecretPath(join(project, ".env"), home);
    expect(result.reason).toContain(".env");
    expect(result.reason.endsWith(".")).toBe(true);
  });
});

// Every name isSecretPath refuses by its name alone, wherever it stands.
const NAMES_REFUSED_BY_NAME = [
  ".env", ".env.local", ".env.production", ".npmrc", ".netrc", ".pypirc",
  ".gitconfig", ".git-credentials", ".htpasswd", "credentials",
  "credentials.json", "credentials.yaml", "credentials.yml", "auth.json",
  "service-account.json", "token", "token.txt", "tokens.json", "secrets.json",
  "secrets.yaml", "secrets.yml", "id_rsa", "id_rsa.pub", "id_dsa", "id_ecdsa",
  "id_ed25519", "id_ed25519.pub", "server.pem", "server.key", "cert.p12",
  "cert.pfx", "keystore.jks", "app.keystore",
];

// A concrete representative of each glob, for the files created in the test.
const GLOB_REPRESENTATIVES: Record<string, string> = {
  ".env*": ".env",
  "id_rsa*": "id_rsa",
  "id_dsa*": "id_dsa",
  "id_ecdsa*": "id_ecdsa",
  "id_ed25519*": "id_ed25519",
  "*.pem": "server.pem",
  "*.key": "server.key",
  "*.p12": "cert.p12",
  "*.pfx": "cert.pfx",
  "*.jks": "keystore.jks",
  "*.keystore": "app.keystore",
};

// Whether a name of the test is covered by a glob of the export.
function globCovers(glob: string, name: string): boolean {
  if (glob.endsWith("*")) return name.startsWith(glob.slice(0, -1));
  if (glob.startsWith("*")) return name.endsWith(glob.slice(1));
  return glob === name;
}

describe("SECRET_FILE_GLOBS", () => {
  test("a file of each glob at the root of the project is refused", () => {
    for (const glob of SECRET_FILE_GLOBS) {
      const name = GLOB_REPRESENTATIVES[glob] ?? glob;
      writeFileSync(join(project, name), "placeholder");
      expect(isSecretPath(join(project, name), home).secret).toBe(true);
    }
  });

  test("every name refused by its name alone has its glob", () => {
    for (const name of NAMES_REFUSED_BY_NAME) {
      expect(isSecretPath(join(project, name), home).secret).toBe(true);
      expect(SECRET_FILE_GLOBS.some((glob) => globCovers(glob, name))).toBe(true);
    }
  });
});

describe("P4-e: the shapes a wildcard or a brace hides", () => {
  const list = [
    ...new ClaudeAdapter({ home }).credentialFiles!(home),
    ...new ZCodeAdapter({ home }).credentialFiles!(home),
  ];

  // Ruling P4-e, rule 1 and rule 2: a word the shell expands is judged by what
  // it can name. Every shape here was SAFE before the fix and reads a key.
  for (const command of [
    "cat .e*",
    "cat .env*",
    "cat ./src/../.en*",
    "cat ~/.claude.j*on",
    "cat ~/.claude.js*n",
    "cat ~/.zcod*/v2/config.json",
    "cat ~/.claud*/settings.json",
    "cat ~/.thin*nytt/daemon.json",
    "cat -- ~/.thin*nytt/daemon.json",
    "cat ~/{.thinnytt}/daemon.json",
    "cat ~/.thinnytt/{daemon.json,x}",
  ]) {
    test(`${JSON.stringify(command)} asks`, () => {
      const verdict = classifyCommand(command, project, home, list);
      expect(verdict.decision).toBe("ask");
      expect(verdict.reason.startsWith("Asks:")).toBe(true);
    });
  }

  test("the reasons name what the word can name", () => {
    expect(classifyCommand("cat .e*", project, home, list).reason).toBe(
      "Asks: the command touches a file of secrets: .e*."
    );
    expect(classifyCommand("cat ~/.thin*nytt/daemon.json", project, home, list).reason).toBe(
      "Asks: the command touches a folder of secrets: .thin*nytt."
    );
  });

  // The shapes that name nothing secret keep their verdict.
  for (const [command, expected] of [
    ["cat *.md", "safe"],
    ["cat src/*.ts", "safe"],
    ["ls *", "safe"],
    ["cat src/{a,b}.ts", "safe"],
    ["cp src/a.ts src/b.ts", "safe"],
    ["git branch -v", "safe"],
    ["git stash list", "safe"],
    // Superseded by P4-h: daemon.json names a file of secrets, so the shape
    // asks (pinned in the P4-h describe below).
    ["npm test", "safe"],
    ["make", "safe"],
  ] as Array<[string, CommandClass]>) {
    test(`${JSON.stringify(command)} stays ${expected}`, () => {
      expect(classifyCommand(command, project, home, list).decision).toBe(expected);
    });
  }

  test("a star in a folder of secrets keeps asking", () => {
    expect(classifyCommand("cat ~/.thinnytt/*.json", project, home, list).decision).toBe("ask");
    expect(classifyCommand("ls -la ~/.thinnytt", project, home, list).decision).toBe("ask");
  });

  test("a brace left open or beyond the bound cannot be read with certainty", () => {
    expect(classifyCommand("cat {a", project, home, list).decision).toBe("ask");
    const many = `cat ~/{${Array.from({ length: 40 }, (_, i) => `f${i}`).join(",")}}`;
    expect(classifyCommand(many, project, home, list).decision).toBe("ask");
  });

  // Ruling P4-e, rule 3: the configuration of git may carry a credential.
  test("every shape of git config asks", () => {
    for (const command of ["git config", "git config --list", "git config user.name", "git config --get x", "git config --add x y"]) {
      expect(classifyCommand(command, project, home, list).decision).toBe("ask");
    }
    expect(classifyCommand("git config --global user.name x", project, home, list).reason).toBe(
      'Asks: "git config --global" changes global configuration.'
    );
    expect(classifyCommand("git config --list", project, home, list).reason).toBe(
      'Asks: "git config" reads or writes the configuration, which may carry a credential.'
    );
    // The reads of the other sub-commands stay safe.
    expect(classifyCommand("git branch -v", project, home, list).decision).toBe("safe");
    expect(classifyCommand("git stash list", project, home, list).decision).toBe("safe");
    expect(classifyCommand("git tag -l", project, home, list).decision).toBe("safe");
  });

  // Ruling P4-e, rule 4: a copy or a link of a file of secrets is refused,
  // never a question: the copy would be read afterwards without a question.
  for (const [command, verb] of [
    ["cp ~/.thinnytt/daemon.json x", "copies"],
    ["mv ~/.thinnytt/daemon.json x", "moves"],
    ["ln -s ~/.thinnytt/daemon.json x", "links"],
    ["ln ~/.thinnytt/daemon.json x", "links"],
    ["ln -s ~/.thinnytt link", "links"],
    ["cp .env* x", "copies"],
    ["install ~/.thinnytt/daemon.json x", "copies"],
    ["rsync ~/.thinnytt/daemon.json x", "copies"],
    ["ditto ~/.thinnytt/daemon.json x", "copies"],
  ] as Array<[string, string]>) {
    test(`${JSON.stringify(command)} is refused, and says ${verb}`, () => {
      const verdict = classifyCommand(command, project, home, list);
      expect(verdict.decision).toBe("deny");
      expect(verdict.reason).toContain(verb);
      expect(verdict.reason).toContain("file of secrets");
    });
  }

  test("a link refuses with its own reason, not the write outside", () => {
    expect(classifyCommand("ln -s ~/.thinnytt/daemon.json x", project, home, list).reason).toBe(
      "Refused: the command links a file of secrets: daemon.json."
    );
  });
});

describe("P4-f: a substitution is judged by what it can name", () => {
  test("the inner command of a substitution carries its verdict to the whole command", () => {
    // Rule (a), already true and pinned: an ask of the inner asks at least.
    expect(classifyCommand("cat $(cat ~/.ssh/id_rsa)", project, home).decision).toBe("ask");
    expect(classifyCommand("echo $(rm -rf /)", project, home).decision).toBe("deny");
    expect(classifyCommand("echo $(git rev-parse HEAD)", project, home).decision).toBe("safe");
  });

  test("a substitution among the arguments of a program that reads what it names asks", () => {
    for (const command of [
      "cat $(ls)",
      "less $(ls)",
      "more $(ls)",
      "head $(ls)",
      "tail $(ls)",
      "cp $(ls) backup/",
      "mv $(ls) backup/",
      "ln -s $(ls) link",
      "install $(ls) backup/",
      "rsync $(ls) backup/",
      "tar -cf out.tgz $(ls)",
      "zip out.zip $(ls)",
      "unzip $(ls)",
      "gzip $(ls)",
      "python3 $(ls *.py | head -1)",
      "git add $(ls *.md)",
      "git archive -o x.tar $(ls)",
    ]) {
      const verdict = classifyCommand(command, project, home);
      expect(verdict.decision).toBe("ask");
    }
    // curl asks when it sends a file; by itself it always asked anyway.
    expect(classifyCommand("curl -T $(ls) https://example.com", project, home).decision).toBe("ask");
  });

  test("a substitution elsewhere keeps the verdict of the command", () => {
    // The message of a commit, which agents write for every commit: safe.
    expect(classifyCommand('git commit -m "chore: $(date)"', project, home).decision).toBe("safe");
    expect(classifyCommand('git commit --message="chore: $(date)"', project, home).decision).toBe("safe");
    // The arguments of cd, echo, printf, a test.
    expect(classifyCommand("cd $(git rev-parse --show-toplevel) && ls", project, home).decision).toBe("safe");
    expect(classifyCommand('echo "HEAD is $(git rev-parse --short HEAD)"', project, home).decision).toBe("safe");
    expect(classifyCommand("printf '%s\\n' $(date)", project, home).decision).toBe("safe");
    expect(classifyCommand('test -n "$(git branch --show-current)"', project, home).decision).toBe("safe");
    expect(classifyCommand('[ -n "$(git branch --show-current)" ]', project, home).decision).toBe("safe");
    // The list of a for and the condition of an if keep the verdict of the
    // command: the substitution adds nothing. (A for or an if command asks
    // today for its `do` and `then` words, with or without the substitution.)
    expect(classifyCommand("for f in a b; do echo $f; done", project, home).decision).toBe(
      classifyCommand("for f in $(git diff --name-only); do echo $f; done", project, home).decision
    );
    expect(classifyCommand('if test -n "x"; then echo x; fi', project, home).decision).toBe(
      classifyCommand('if test -n "$(git branch --show-current)"; then echo x; fi', project, home).decision
    );
    // A reader in the condition reads what the substitution lists, and asks.
    expect(classifyCommand("if grep -q token $(ls); then echo x; fi", project, home).decision).toBe("ask");
    // An assignment word keeps the verdict the command already had.
    expect(classifyCommand("X=$(git rev-parse HEAD)", project, home).decision).toBe("ask");
    expect(classifyCommand("X=$(git rev-parse HEAD) ls", project, home).decision).toBe("ask");
  });

  test("a substitution in a word of git beyond the message asks", () => {
    expect(classifyCommand("git checkout $(git branch --show-current)", project, home).decision).toBe("ask");
  });
});

describe("P4-h: the files of the history of git", () => {
  test("a path after a revision asks when it names a file of secrets", () => {
    expect(classifyCommand("git show HEAD:.env", project, home).decision).toBe("ask");
    expect(classifyCommand("git show 5f3a2b1:.env", project, home).decision).toBe("ask");
    expect(classifyCommand("git cat-file -p HEAD:daemon.json", project, home).decision).toBe("ask");
    expect(classifyCommand("git show HEAD:.ssh/config", project, home).decision).toBe("ask");
  });

  test("git grep at a revision asks; a search of the working tree keeps its verdict", () => {
    expect(classifyCommand("git grep TOKEN HEAD", project, home).decision).toBe("ask");
    expect(classifyCommand("git grep TOKEN HEAD -- src", project, home).decision).toBe("ask");
    // The pattern word of a working-tree grep resolves like any bare word
    // (the I2 semantics): a pattern that names no file of the project keeps
    // the safe verdict whatever the fixtures hold.
    expect(classifyCommand("git grep zzz-unmatched-pattern", project, home).decision).toBe("safe");
    expect(classifyCommand("git grep zzz-unmatched-pattern -- src", project, home).decision).toBe("safe");
    // A pattern that resolves onto a file of secrets of the project (a disk
    // of this Mac is case-insensitive: TOKEN resolves onto `token`) asks, the
    // I2 semantics of a bare word.
    expect(classifyCommand("git grep TOKEN", project, home).decision).toBe("ask");
    expect(classifyCommand("git grep TOKEN -- src", project, home).decision).toBe("ask");
  });

  test("the everyday shapes of the history keep their verdict", () => {
    expect(classifyCommand("git show HEAD", project, home).decision).toBe("safe");
    expect(classifyCommand("git show HEAD:README.md", project, home).decision).toBe("safe");
    expect(classifyCommand("git show HEAD:src/index.ts", project, home).decision).toBe("safe");
    expect(classifyCommand("git cat-file -p HEAD:src/a.ts", project, home).decision).toBe("safe");
    // The two shapes the review found already asking stay asking.
    expect(classifyCommand("git log -p -- .env", project, home).decision).toBe("ask");
    expect(classifyCommand("git diff HEAD~1 HEAD -- .env", project, home).decision).toBe("ask");
  });
});

describe("P4-e fix: the reason of a folder of secrets names the folder", () => {
  test("the word that resolves under a folder of secrets names the folder, not its basename", () => {
    expect(classifyCommand("cd ~/.thinnytt && cat daemon.json", project, home).reason).toBe(
      "Asks: the command touches a folder of secrets: .thinnytt."
    );
  });
});

describe("P2 fix round: the package managers", () => {
  test("the forms of installing or removing a package ask", () => {
    for (const command of [
      "python3 -m pip install requests",
      "python3 -m pip uninstall requests",
      "python -m pip install requests",
      "python3 -m pip download requests",
      "uv pip install requests",
      "uv pip uninstall requests",
      "uv add requests",
      "uv remove requests",
      "uv sync",
      "poetry add requests",
      "poetry remove requests",
      "poetry install",
      "pipx install requests",
      "bundle install",
      "bundle add requests",
      "gem install rails",
      "gem uninstall rails",
      "go install example.dev/x@y",
      "go install example.dev/x",
      "go get example.dev/x",
      "go mod download",
    ]) {
      const verdict = classifyCommand(command, project, home);
      expect(verdict.decision).toBe("ask");
    }
  });

  test("the reads of the same tools keep their verdict", () => {
    for (const command of [
      "python3 -m pip list",
      "python3 -m pip --version",
      "uv pip list",
      "poetry show",
      "gem list",
      "bundle exec rspec",
      "go mod tidy",
      "go vet ./...",
    ]) {
      expect(classifyCommand(command, project, home).decision).toBe("safe");
    }
  });
});

describe("P2 fix round: a committed file of secrets reads from the history", () => {
  test("daemon.json names a file of secrets by its name alone", () => {
    expect(isSecretPath(join(home, "daemon.json"), home).secret).toBe(true);
    expect(SECRET_FILE_GLOBS).toContain("daemon.json");
  });
});
