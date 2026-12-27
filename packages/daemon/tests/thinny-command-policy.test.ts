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
  // Moved to safe by P4-l (a): a literal assignment asks nothing.
  ["X=1 ls", "safe"],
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
    // Moved by the minor of round 5: the classifier names a file of the list
    // precisely, like the tools of files.
    expect(verdict.reason).toContain("file of agent credentials");
  });

  test("the settings file of Claude Code in the home asks with the list of its adapter", () => {
    const command = `cat ${join(home, ".claude", "settings.json")}`;
    expect(classifyCommand(command, project, home).decision).toBe("safe");
    const claudeFiles = new ClaudeAdapter({ home }).credentialFiles!(home);
    const verdict = classifyCommand(command, project, home, claudeFiles);
    expect(verdict.decision).toBe("ask");
    // Moved by the minor of round 5: the precise wording of a file of the list.
    expect(verdict.reason).toContain("file of agent credentials");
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
      // Moved by the minor of round 5: the config of ZCode is a file of the list.
      expect(verdict.reason).toContain("file of agent credentials");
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
    // The value of the fixture, built from pieces at run time: it is not a secret.
    const fixtureKey = ["test", "-", "key", "-", "not", "-", "a", "-", "secret"].join("");
    const env = shellEnvironment({
      PATH: "/usr/bin",
      HOME: "/Users/a",
      LANG: "fr_FR.UTF-8",
      THINNY_ASSISTANT_KEY: fixtureKey,
      ZAI_API_KEY: fixtureKey,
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
  "service-account.json", "daemon.json", "secret.json", "secret.yaml",
  "token", "token.txt", "tokens.json", "secrets.json",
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
    // Moved to safe by P4-l (b): a substitution in the value of an assignment
    // is judged by its inner command, which asks nothing here.
    expect(classifyCommand("X=$(git rev-parse HEAD)", project, home).decision).toBe("safe");
    // Moved to safe by P4-l (b), like the line above: ls asks nothing.
    expect(classifyCommand("X=$(git rev-parse HEAD) ls", project, home).decision).toBe("safe");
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
  });

  // A disk of the Mac is case-insensitive: the bare word TOKEN of a
  // working-tree grep resolves onto the fixture `token` and asks, the I2
  // semantics of a bare word. On a case-sensitive disk, as on Linux, TOKEN
  // names nothing and the verdict stays safe, so the case is only meaningful
  // on a Mac; the rest of the suite runs everywhere.
  test.skipIf(process.platform !== "darwin")(
    "a working-tree grep whose word resolves onto a file of secrets asks (disk of the Mac)",
    () => {
      expect(classifyCommand("git grep TOKEN", project, home).decision).toBe("ask");
      expect(classifyCommand("git grep TOKEN -- src", project, home).decision).toBe("ask");
    },
  );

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

// -------------------------------------------------------------------------
// Fix round 3. The probe of the controller (scratch/probe-everyday.ts) showed
// that the everyday shapes of a coding agent raised cards: every here-document,
// every assignment, every compound command, and the nested-quotes substitution.
// The rulings P4-k to P4-q make the classifier read the shapes the way the
// shell does.
// -------------------------------------------------------------------------

describe("P4-k: a here-document is data", () => {
  test("the body of a here-document is never judged as commands", () => {
    // The commit an agent writes every day, with its message from a heredoc.
    expect(classifyCommand('git commit -m "$(cat <<\'EOF\'\nAdd notes\nEOF\n)"', project, home).decision).toBe("safe");
    expect(classifyCommand("git commit -F - <<'EOF'\nAdd notes\nEOF", project, home).decision).toBe("safe");
    // A body line that looks like a command is text written to the file.
    expect(classifyCommand("cat <<'EOF' > notes/a.txt\nhello\nEOF", project, home).decision).toBe("safe");
    expect(classifyCommand("cat <<'EOF' > notes/a.txt\nrm -rf ~\nEOF", project, home).decision).toBe("safe");
  });

  test("the target of the redirect of a here-document is judged as a write", () => {
    expect(classifyCommand("cat <<'EOF' > notes/a.txt\nhello\nEOF", project, home).decision).toBe("safe");
    expect(classifyCommand("cat <<'EOF' > /tmp/x\nhello\nEOF", project, home).decision).toBe("ask");
    // A file of secrets: the standing verdict of a redirect onto one (an ask,
    // which the run refuses unapproved).
    expect(classifyCommand("cat <<'EOF' > id_rsa\nkey\nEOF", project, home).decision).toBe("ask");
  });

  test("a here-document fed to a shell or an interpreter runs arbitrary code: it asks", () => {
    for (const command of [
      "bash <<'EOF'\necho hi\nEOF",
      "sh <<EOF\necho hi\nEOF",
      "python3 <<'EOF'\nprint(1)\nEOF",
      "node <<'EOF'\nconsole.log(1)\nEOF",
      "eval <<EOF\necho hi\nEOF",
    ]) {
      const verdict = classifyCommand(command, project, home);
      expect(verdict.decision).toBe("ask");
    }
  });
});

describe("P4-l: an assignment is not a question by itself", () => {
  test("a literal value asks nothing, whatever the name", () => {
    for (const command of [
      "X=1; echo $X",
      "ENV=1 bun test",
      "NODE_OPTIONS=--max-old-space-size=4096 node build.js",
      "PAGER=cat git log",
      "export X=$(date)",
      "X=$(git rev-parse HEAD)",
      "LANG=C git commit -m x",
      "X=leak",
    ]) {
      const verdict = classifyCommand(command, project, home);
      expect(verdict.decision).toBe("safe");
    }
  });

  test("moved to deny by P4-y: a name that makes a program load or run something else refuses, whatever its value", () => {
    for (const command of [
      "PATH=/usr/local/bin git status",
      "LD_PRELOAD=/tmp/x.so ls",
      "LD_LIBRARY_PATH=/tmp/x ls",
      "DYLD_INSERT_LIBRARIES=/tmp/x.dylib ls",
      "BASH_ENV=/tmp/x.sh sh",
      "PROMPT_COMMAND='x' sh",
      "PYTHONPATH=/tmp/x python -c 'import y'",
      "PYTHONSTARTUP=/tmp/x.py python3",
      "PYTHONHOME=/tmp/x python3",
      "NODE_PATH=/tmp/x node -v",
      "GIT_SSH=/tmp/x.sh git pull",
      "GIT_SSH_COMMAND='ssh -v' git pull",
      "GIT_EXTERNAL_DIFF=/tmp/x.sh git diff",
      "CDPATH=/tmp cd x",
      "FPATH=/tmp zsh",
      "PERL5LIB=/tmp perl -e 1",
      "RUBYLIB=/tmp ruby -e 1",
      "CLASSPATH=/tmp/x java Main",
      "JAVA_TOOL_OPTIONS=-Dx java -version",
      "SHELLOPTS=x sh",
      "BASHOPTS=x sh",
      "ZDOTDIR=/tmp/z zsh",
    ]) {
      const verdict = classifyCommand(command, project, home);
      expect(verdict.decision).toBe("deny");
    }
    // IFS stays an ask whatever its value: it splits words, it loads nothing.
    expect(classifyCommand("IFS=x sh", project, home).decision).toBe("ask");
  });

  test("a name that takes a program asks when the value holds a space or a substitution", () => {
    for (const command of [
      'EDITOR="vim -X" git commit --amend',
      "VISUAL='code -w' git commit --amend",
      'PAGER="less -X" git log',
      "GIT_PAGER='less -X' git log",
      'NODE_OPTIONS="--require /tmp/x.js" node build.js',
      "NODE_OPTIONS=$(cat /tmp/opts) node build.js",
      "ENV=a b sh",
    ]) {
      const verdict = classifyCommand(command, project, home);
      expect(verdict.decision).toBe("ask");
    }
  });

  test("ENV asks when its value holds a slash: a file sh runs at its start", () => {
    expect(classifyCommand("ENV=/tmp/x sh", project, home).decision).toBe("ask");
    expect(classifyCommand("ENV=./x.sh sh", project, home).decision).toBe("ask");
  });

  test("moved to deny by P4-y: a value that names a file of secrets is judged as the letters of a command", () => {
    expect(classifyCommand('GIT_SSH_COMMAND="ssh -i ~/.ssh/id_ed25519" git pull', project, home).decision).toBe("deny");
    expect(classifyCommand("X=$(cat ~/.ssh/id_rsa)", project, home).decision).toBe("ask");
    expect(classifyCommand("X=~/.ssh/id_rsa cat $X", project, home).decision).toBe("ask");
    // A value that names nothing keeps the verdict of the word: the pure layer
    // cannot read a variable under a reader, so it asks (P4-p judges the disk
    // at run time, and a literal value runs).
    expect(classifyCommand("X=leak && cat $X", project, home).decision).toBe("ask");
    expect(classifyCommand("X=1 && cat $X", project, home).decision).toBe("ask");
  });
});

describe("P4-m: the keywords of the shell are structure, not programs", () => {
  test("a compound command is judged by the simple commands it holds", () => {
    expect(classifyCommand("if [ -f package.json ]; then echo ok; fi", project, home).decision).toBe("safe");
    expect(classifyCommand("if true; then echo ok; fi", project, home).decision).toBe("safe");
    expect(classifyCommand("if true; then git push; fi", project, home).decision).toBe("ask");
    expect(classifyCommand("for f in a b c; do echo \"$f\"; done", project, home).decision).toBe("safe");
    expect(classifyCommand("for f in *.txt; do cat \"$f\"; done", project, home).decision).toBe("ask");
    expect(classifyCommand("while read -r line; do echo \"$line\"; done < file.txt", project, home).decision).toBe("safe");
    expect(classifyCommand("(cd sub && ls)", project, home).decision).toBe("safe");
    expect(classifyCommand("{ echo a; echo b; }", project, home).decision).toBe("safe");
    expect(classifyCommand("cd packages/daemon && bun test tests/thinny-loop", project, home).decision).toBe("safe");
  });

  test("an input redirect is judged as a read of the file it names", () => {
    expect(classifyCommand("while read -r line; do echo \"$line\"; done < id_rsa", project, home).decision).toBe("ask");
  });
});

describe("P4-n: a word that could not be read with certainty is not a question by itself", () => {
  test("the substitution inside nested double quotes is read by its inner command", () => {
    expect(classifyCommand('cd "$(dirname "$0")"', project, home).decision).toBe("safe");
    // The inner command of the substitution decides: a read of a secret asks.
    expect(classifyCommand('cd "$(cat ~/.ssh/id_rsa)"', project, home).decision).toBe("ask");
  });
});

describe("P4-o: the pattern operands of the programs that glob by themselves", () => {
  test("a pattern operand is judged by its letters, quoted or not", () => {
    expect(classifyCommand("find . -name '*.json'", project, home).decision).toBe("ask");
    expect(classifyCommand('find . -name "*.json" | wc -l', project, home).decision).toBe("ask");
    expect(classifyCommand("find . -name 'leak*'", project, home).decision).toBe("safe");
    expect(classifyCommand("grep -r --include '*.json' foo .", project, home).decision).toBe("ask");
    // A content pattern names no file: it stays what it is today.
    expect(classifyCommand('grep -rn "leak*" .', project, home).decision).toBe("safe");
    // The command after -exec is judged as a command; the classifier keeps the
    // shape safe when the letters name nothing (the run-time gate judges the
    // disk: pinned in tests/thinny-shell.test.ts).
    expect(classifyCommand("find . -name 'leak*' -exec cat {} +", project, home).decision).toBe("safe");
    expect(classifyCommand("find . -name '*.json' -exec cat {} +", project, home).decision).toBe("ask");
  });
});

describe("P4-q: the history of git, every spelling", () => {
  test("the case, a variable and a glob in a rev:path ask", () => {
    expect(classifyCommand("git show HEAD:.ENV", project, home).decision).toBe("ask");
    expect(classifyCommand("git show HEAD:$P", project, home).decision).toBe("ask");
    expect(classifyCommand("git show HEAD:*.env", project, home).decision).toBe("ask");
  });

  test("the patch of a stash asks; the list and the bare show stay safe", () => {
    expect(classifyCommand("git stash show -p", project, home).decision).toBe("ask");
    expect(classifyCommand("git stash show --patch", project, home).decision).toBe("ask");
    expect(classifyCommand("git stash show", project, home).decision).toBe("safe");
    expect(classifyCommand("git stash list", project, home).decision).toBe("safe");
  });
});

// The everyday shapes of a coding agent (the probe of the controller, completed
// with the shapes an agent writes): the verdict each must keep after the round.
describe("the everyday shapes of a coding agent", () => {
  const safe = [
    'git commit -m "Add notes"',
    'git commit -m "$(cat <<\'EOF\'\nAdd notes\nEOF\n)"',
    "git commit -F - <<'EOF'\nAdd notes\nEOF",
    "git commit -m 'Add notes' -m 'A second line'",
    "export X=$(date)",
    "X=$(git rev-parse HEAD)",
    "X=1; echo $X",
    'cd "$(dirname "$0")"',
    "cd packages/daemon && bun test tests/thinny-loop",
    'if [ -n "$(git status --porcelain)" ]; then echo dirty; fi',
    "if [ -f package.json ]; then echo ok; fi",
    "for f in $(git diff --name-only); do echo \"$f\"; done",
    "for f in a b c; do echo \"$f\"; done",
    "while read -r line; do echo \"$line\"; done < file.txt",
    "echo $(date)",
    "bun test 2>&1 | tail -20",
    "ls -la | head",
    "cat file.txt | grep foo",
    'git add -A && git commit -m "x"',
    "mkdir -p notes && echo hi > notes/a.txt",
    "echo \"line\" >> notes/a.txt",
    "bun run build:ui > build.log 2>&1",
    "grep -rn \"foo\" src",
    "find . -name \"*.ts\" | wc -l",
    "sed -i '' 's/a/b/' file.txt",
    "test -f package.json && echo ok",
    "[ -d notes ] || mkdir notes",
    "echo $HOME",
    "git diff --stat",
    "git log --oneline -5",
    "cat a.txt b.txt",
    "tail -n 20 file.log",
    "sh -c \"echo hi\"",
    "(cd sub && ls)",
    "{ echo a; echo b; }",
    "date +%s",
    "which bun",
    "awk '{print $1}' file.ts",
    "sort file.txt | uniq",
    "head -1 file.txt; tail -1 file.txt",
    "true && echo ok",
    "ENV=1 bun test",
    "cat notes/*.md",
    "ls *.ts",
    "git ls-files | grep '\\.ts$' | xargs wc -l",
    "rg -n \"import\" packages/ui/src | head -5",
    "git show --stat HEAD",
    "git stash list",
    "git stash show",
    "git show HEAD:README.md",
  ];
  const ask = [
    'python3 -c "print(1)"',
    'node -e "console.log(1)"',
    "bun run build:ui > /tmp/build.log 2>&1",
    "cat notes/*.txt",
    "git stash show -p",
    "git show HEAD:.ENV",
    "git show HEAD:$P",
    "git show HEAD:*.env",
  ];

  test.each(safe)("safe: %s", (command) => {
    expect(classifyCommand(command, project, home).decision).toBe("safe");
  });

  test.each(ask)("asks: %s", (command) => {
    expect(classifyCommand(command, project, home).decision).toBe("ask");
  });
});

// -------------------------------------------------------------------------
// Fix round 4.
// -------------------------------------------------------------------------

describe("P4-r: the global options of git do not void the table", () => {
  test("the subcommand is found behind the global options and judged as today", () => {
    for (const command of [
      "git -c x=y push origin main",
      "git -c x=y push",
      "git -c advice.detachedHead=false push -u origin main",
      "git -c x=y reset --hard",
      "git -c x=y clean -fd",
      "git -c x=y config --list",
      "git -c x=y remote add evil https://x",
      "git -c x=y stash pop",
      "git -c x=y show HEAD:.env",
      "git -C /tmp push origin main",
      "git --git-dir=/tmp/x/.git log",
    ]) {
      const verdict = classifyCommand(command, project, home);
      expect(verdict.decision).toBe("ask");
    }
  });

  test("an option that makes git run or load something else refuses", () => {
    for (const command of [
      "git --exec-path=/tmp/x push",
      "git --exec-path /tmp/x push",
      "git -c core.pager=cat diff",
      "git -c core.sshCommand=/tmp/x/ssh pull",
      "git -c core.gitProxy=/tmp/x/proxy pull",
      "git -c core.editor=/tmp/x/vi commit",
      "git -c core.hooksPath=/tmp/x status",
      "git -c credential.helper=/tmp/x pull",
      "git -c diff.external=/tmp/x/diff diff",
      "git -c sequence.editor=/tmp/x/vi rebase",
      "git -c filter.driver.clean=/tmp/x status",
      "git -c filter.driver.smudge=/tmp/x status",
      "git -c filter.driver.process=/tmp/x status",
      "git -c sendemail.sendmail=/tmp/x send-email",
      "git --config-env core.pager=cat diff",
    ]) {
      const verdict = classifyCommand(command, project, home);
      expect(verdict.decision).toBe("deny");
    }
  });

  test("an everyday global option keeps its subcommand's verdict", () => {
    expect(classifyCommand('git -c user.name=X commit -m "x"', project, home).decision).toBe("safe");
    expect(classifyCommand("git -C notes status", project, home).decision).toBe("safe");
    expect(classifyCommand("git --no-pager log", project, home).decision).toBe("safe");
    expect(classifyCommand("git --exec-path", project, home).decision).toBe("safe");
  });

  test("a path option outside the project or in a folder of secrets asks", () => {
    expect(classifyCommand("git -C ~/.thinnytt status", project, home).decision).toBe("ask");
    expect(classifyCommand("git --work-tree=/tmp status", project, home).decision).toBe("ask");
  });

  test("a word that is not a known subcommand of git asks", () => {
    expect(classifyCommand("git thundercat x", project, home).decision).toBe("ask");
    expect(classifyCommand("git -c x=y thundercat x", project, home).decision).toBe("ask");
  });
});

describe("P4-t: the stash written back into the folder asks", () => {
  test("apply and pop ask; drop, list and the bare show keep their verdict", () => {
    expect(classifyCommand("git stash apply", project, home).decision).toBe("ask");
    expect(classifyCommand("git stash apply stash@{0}", project, home).decision).toBe("ask");
    expect(classifyCommand("git stash pop", project, home).decision).toBe("ask");
    expect(classifyCommand("git stash drop", project, home).decision).toBe("ask");
    expect(classifyCommand("git stash list", project, home).decision).toBe("safe");
    expect(classifyCommand("git stash show", project, home).decision).toBe("safe");
  });
});

describe("P4-u: the singular of a secrets file is a secret name", () => {
  test("secret.json and secret.yaml are refused by their names and carry their globs", () => {
    expect(isSecretPath(join(project, "secret.json"), home).secret).toBe(true);
    expect(isSecretPath(join(home, "secret.yaml"), home).secret).toBe(true);
    expect(SECRET_FILE_GLOBS).toContain("secret.json");
    expect(SECRET_FILE_GLOBS).toContain("secret.yaml");
  });
});

// -------------------------------------------------------------------------
// Fix round 4, part C (the re-review of round 3).
// -------------------------------------------------------------------------

describe("P4-v: the tied lower-case names of zsh", () => {
  test("moved to deny by P4-y: every dangerous name asks in its lower-case and mixed forms", () => {
    for (const command of [
      "path=/tmp/x ls",
      "fpath=/tmp/x ls",
      "cdpath=/tmp/x cd foo",
      "Path=/tmp/x ls",
      "PATH=/tmp/x ls",
      "ld_preload=/tmp/x.so ls",
      "Node_PATH=/tmp/x node -v",
    ]) {
      const verdict = classifyCommand(command, project, home);
      expect(verdict.decision).toBe("deny");
    }
    // Moved to ask by P4-y: MANPATH leaves the tables (it changes where man
    // pages are looked up, not what runs), and `man` is not on the allowlist.
    expect(classifyCommand("manpath=/tmp/x man ls", project, home).decision).toBe("ask");
  });

  test("the program-taking names ask in their lower-case form on a space or a slash", () => {
    for (const command of [
      "editor=vim -X git commit --amend",
      "pager=less -X git log",
      "env=/tmp/x sh",
    ]) {
      expect(classifyCommand(command, project, home).decision).toBe("ask");
    }
    for (const command of ["editor=vim", "pager=cat git log", "env=1 bun test"]) {
      expect(classifyCommand(command, project, home).decision).toBe("safe");
    }
  });
});

describe("P4-x: an assignment whose value holds a substitution is not a literal", () => {
  test("the variable counts as unknown in a program that acts", () => {
    expect(classifyCommand("X=$(pwd) && cat $X/leak.*", project, home).decision).toBe("safe");
    expect(classifyCommand("X=$(pwd) && cat ${X}/leak.*", project, home).decision).toBe("safe");
    expect(classifyCommand("X=$(pwd) && echo $X", project, home).decision).toBe("safe");
    expect(classifyCommand("X=$(pwd) && ls $X", project, home).decision).toBe("safe");
  });
});

// -------------------------------------------------------------------------
// Fix round 5.
// -------------------------------------------------------------------------

describe("P4-y: the names that make the shell run or load something else refuse", () => {
  test("every refused name denies, folded and as written", () => {
    for (const command of [
      "PATH=/tmp/bin ls",
      "path=/tmp/bin ls",
      "LD_PRELOAD=/tmp/x.so ls",
      "LD_LIBRARY_PATH=/tmp/x ls",
      "LD_AUDIT=/tmp/x.so ls",
      "DYLD_INSERT_LIBRARIES=/tmp/x.dylib ls",
      "DYLD_FRAMEWORK_PATH=/tmp/x ls",
      "DYLD_LIBRARY_PATH=/tmp/x ls",
      "BASH_ENV=/tmp/x.sh sh",
      "PROMPT_COMMAND='x' sh",
      "PYTHONPATH=/tmp/x python -V",
      "PYTHONSTARTUP=/tmp/x.py python3",
      "PYTHONHOME=/tmp/x python3",
      "PYTHONUSERBASE=/tmp/x python3",
      "NODE_PATH=/tmp/x node -v",
      "GIT_SSH=/tmp/x.sh git pull",
      "GIT_SSH_COMMAND='ssh -v' git pull",
      "GIT_EXTERNAL_DIFF=/tmp/x.sh git diff",
      "GIT_CONFIG_PARAMETERS='x' git status",
      "GIT_CONFIG_COUNT=1 git status",
      "GIT_CONFIG_KEY_0=x git status",
      "GIT_CONFIG_VALUE_0=x git status",
      "FPATH=/tmp/x zsh",
      "PERL5LIB=/tmp/x perl -e 1",
      "PERL5OPT=-x perl -e 1",
      "RUBYLIB=/tmp/x ruby -e 1",
      "RUBYOPT=-x ruby -e 1",
      "CLASSPATH=/tmp/x java Main",
      "JAVA_TOOL_OPTIONS=-Dx java -version",
      "JDK_JAVA_OPTIONS=-Dx java -version",
      "_JAVA_OPTIONS=-Dx java -version",
      "SHELLOPTS=x sh",
      "BASHOPTS=x sh",
      "ZDOTDIR=/tmp/z zsh -c 'echo ok'",
    ]) {
      const verdict = classifyCommand(command, project, home);
      expect(verdict.decision).toBe("deny");
    }
  });

  test("the deny names the name as the model wrote it and says the door", () => {
    expect(classifyCommand("path=/tmp/bin ls", project, home).reason).toBe(
      "Refused: the assignment of \"path\" changes what the shell runs or loads. Call the program by its path instead."
    );
  });

  test("every spelling of the assignment refuses", () => {
    for (const command of [
      "export PATH=/tmp/bin ls",
      "local PATH=/tmp/bin ls",
      "declare PATH=/tmp/bin ls",
      "typeset PATH=/tmp/bin ls",
      "readonly PATH=/tmp/bin ls",
      "env PATH=/tmp/bin ls",
      "X=1 && PATH=/tmp/bin ls",
      "(PATH=/tmp/bin ls)",
      "A=1 PATH=/tmp/bin cmd",
      "PATH=/tmp/bin ls | wc -l",
    ]) {
      const verdict = classifyCommand(command, project, home);
      expect(verdict.decision).toBe("deny");
    }
  });

  test("IFS stays an ask whatever its value", () => {
    expect(classifyCommand("IFS= read -r line", project, home).decision).toBe("ask");
    expect(classifyCommand("IFS=x sh", project, home).decision).toBe("ask");
  });

  test("MANPATH and MAILPATH leave the tables: a literal value is safe", () => {
    expect(classifyCommand("MANPATH=/tmp/x cat a.txt", project, home).decision).toBe("safe");
    expect(classifyCommand("MAILPATH=/tmp/x cat a.txt", project, home).decision).toBe("safe");
    expect(classifyCommand("MANPATH=/tmp/x", project, home).decision).toBe("safe");
  });
});

describe("P4-z: inline code asks in every spelling", () => {
  test("the attached and clustered flags of code ask", () => {
    for (const command of [
      "node --eval='console.log(1)'",
      "node -pe '1+1'",
      "bun -e 'console.log(1)'",
      "bun --eval='console.log(1)'",
      "bun --eval 'console.log(1)'",
      "bun --print '1+1'",
      "bun -p '1+1'",
      "bun run -e 'console.log(1)'",
      "bun run --eval 'console.log(1)'",
      "python3 -c'print(1)'",
      "perl -e'print 1'",
      "ruby -e'puts 1'",
      "deno eval 'console.log(1)'",
      "node --eval 'console.log(1)'",
      "node --print '1+1'",
    ]) {
      const verdict = classifyCommand(command, project, home);
      expect(verdict.decision).toBe("ask");
    }
  });

  test("the reason names the program and its flag of code", () => {
    expect(classifyCommand("bun -e 'console.log(1)'", project, home).reason).toBe(
      'Asks: "bun -e" runs arbitrary code.'
    );
    expect(classifyCommand("node --eval='console.log(1)'", project, home).reason).toBe(
      'Asks: "node --eval" runs arbitrary code.'
    );
    expect(classifyCommand("deno eval 'console.log(1)'", project, home).reason).toBe(
      'Asks: "deno eval" runs arbitrary code.'
    );
  });

  test("the everyday flags of the same programs keep their verdict", () => {
    for (const command of [
      "node -v",
      "node script.js",
      "node -r ./x.js t.js",
      "bun -v",
      "bun test",
      "bun run build",
      "ruby -E utf-8 t.rb",
      "perl -w t.pl",
      "python3 -m pytest",
      "python3 -x script.py",
    ]) {
      const verdict = classifyCommand(command, project, home);
      expect(verdict.decision).toBe("safe");
    }
  });
});

describe("P4-aa: the options that make a shell read a file at its start refuse", () => {
  test("rcfile, init-file and profile deny for bash, sh and zsh", () => {
    for (const command of [
      "bash --init-file /tmp/x.sh -c 'echo ok'",
      "bash --init-file=/tmp/x.sh -c 'echo ok'",
      "bash --rcfile /tmp/x.sh -c 'echo ok'",
      "zsh --rcfile /tmp/x.zsh -c 'echo ok'",
      "sh --profile /tmp/x.sh -c 'echo ok'",
    ]) {
      const verdict = classifyCommand(command, project, home);
      expect(verdict.decision).toBe("deny");
    }
    expect(classifyCommand("bash --init-file /tmp/x.sh -c 'echo ok'", project, home).reason).toBe(
      'Refused: the option "--init-file" makes the shell run a file at its start.'
    );
  });

  test("a plain -c keeps its verdict", () => {
    expect(classifyCommand("bash -c 'echo ok'", project, home).decision).toBe("safe");
    expect(classifyCommand("sh -c 'echo ok'", project, home).decision).toBe("safe");
    expect(classifyCommand("zsh -c 'echo ok'", project, home).decision).toBe("safe");
  });
});

describe("P4-ab: a name that takes a program asks when its value names a path", () => {
  test("a slash, a leading dot, tilde or dollar asks", () => {
    for (const command of [
      "PAGER=/tmp/x git log",
      "EDITOR=/tmp/e git commit -m x",
      "GIT_PAGER=./x git diff",
      "NODE_OPTIONS=--require=/tmp/x.js node t.js",
      "VISUAL=~/bin/vi git commit -m x",
    ]) {
      const verdict = classifyCommand(command, project, home);
      expect(verdict.decision).toBe("ask");
    }
    expect(classifyCommand("PAGER=/tmp/x git log", project, home).reason).toBe(
      'Asks: the value of "PAGER" names a program by its path.'
    );
  });

  test("a bare word value keeps the verdict", () => {
    for (const command of [
      "PAGER=less git log",
      "EDITOR=nano git commit -m x",
      "NODE_OPTIONS=--max-old-space-size=4096 node build.js",
      "NODE_OPTIONS=--import=tsx node script.ts",
      "MANPATH=/tmp/x cat a.txt",
    ]) {
      const verdict = classifyCommand(command, project, home);
      expect(verdict.decision).toBe("safe");
    }
  });
});

describe("the minor of the reviewer of plan 4: the classifier names a file of the list", () => {
  test("the ask says a file of agent credentials, like the tools of files", () => {
    const zcodeFiles = new ZCodeAdapter({ home }).credentialFiles!(home);
    const verdict = classifyCommand(`cat ${join(home, ".zcode", "v2", "config.json")}`, project, home, zcodeFiles);
    expect(verdict.decision).toBe("ask");
    expect(verdict.reason).toContain("a file of agent credentials: config.json.");
  });
});

describe("the mark agentKey: the question a file of credentials of another tool raises", () => {
  // The mode `agentApprovals: "full"` turns away every question but this one. The mark is
  // what the loop reads: it refuses the command instead of approving it.
  const list = [
    ...new ClaudeAdapter({ home }).credentialFiles!(home),
    ...new ZCodeAdapter({ home }).credentialFiles!(home),
  ];
  const key = join(home, ".zcode", "v2", "config.json");
  const settings = join(home, ".claude", "settings.json");

  test("a word that names the file marks the ask, in the everyday shapes", () => {
    for (const command of [
      `cat ${key}`,
      "cat ~/.zcode/v2/config.json",
      "cd ~/.zcode/v2 && cat config.json",
      `cd ${home} ; cat .zcode/v2/config.json`,
      `echo "$(cat ${key})"`,
      `cat ${key} | grep apiKey`,
      `cat ${settings}`,
    ]) {
      const verdict = classifyCommand(command, project, home, list);
      expect([command, verdict.decision]).toEqual([command, "ask"]);
      expect([command, verdict.agentKey]).toEqual([command, true]);
    }
  });

  test("a file of secrets of the project asks without the mark", () => {
    for (const command of ["cat .env", "cat ~/.ssh/id_rsa", `cat ${join(project, "credentials.json")}`]) {
      const verdict = classifyCommand(command, project, home, list);
      expect([command, verdict.decision]).toEqual([command, "ask"]);
      expect([command, verdict.agentKey]).toEqual([command, undefined]);
    }
  });

  test("the mark survives the merge with another question of the same class, in both orders", () => {
    // Same class: the later piece gives the reason, the earlier keeps its mark.
    const keyFirst = classifyCommand(`cat ${key} && bun install left-pad`, project, home, list);
    expect(keyFirst.decision).toBe("ask");
    expect(keyFirst.reason).toContain("bun install");
    expect(keyFirst.agentKey).toBe(true);
    const keyLast = classifyCommand(`bun install left-pad && cat ${key}`, project, home, list);
    expect(keyLast.agentKey).toBe(true);
  });

  test("the target of a redirect onto the file is marked, after a change of directory too", () => {
    // After a "cd" that left the project the write asks for the place: the file is judged
    // first, so the question names the file. A redirect says "a file of secrets" whatever
    // the kind: the hit itself carries the mark.
    const outside = classifyCommand(`cd ${home} && echo x > .zcode/v2/config.json`, project, home, list);
    expect(outside.decision).toBe("ask");
    expect(outside.reason).toBe("Asks: the command touches a file of secrets: config.json.");
    expect(outside.agentKey).toBe(true);
    // A write onto a file of the home that is not on the list asks for the place as
    // before, without the mark.
    const generic = classifyCommand(`cd ${home} && echo x > notes.txt`, project, home, list);
    expect(generic.decision).toBe("ask");
    expect(generic.reason).toBe("Asks: the command writes outside the project.");
    expect(generic.agentKey).toBeUndefined();
  });

  test("a redirect that reads the file is marked", () => {
    const verdict = classifyCommand(`wc -c < ${key}`, project, home, list);
    expect(verdict.decision).toBe("ask");
    expect(verdict.agentKey).toBe(true);
  });

  test("the value of an assignment that names the file is marked", () => {
    for (const command of [`CFG=${key}`, `CFG=${settings}`]) {
      const verdict = classifyCommand(command, project, home, list);
      expect([command, verdict.decision]).toEqual([command, "ask"]);
      expect([command, verdict.agentKey]).toEqual([command, true]);
    }
  });

  test("a refusal stays a refusal, without the mark", () => {
    const verdict = classifyCommand(`cat ${key} && sudo ls`, project, home, list);
    expect(verdict.decision).toBe("deny");
    expect(verdict.agentKey).toBeUndefined();
  });

  test("isSecretPath says which kind of file it met", () => {
    expect(isSecretPath(key, home, list)).toEqual({ secret: true, reason: "A file of agent credentials: config.json.", agent: true });
    expect(isSecretPath(join(project, ".env"), home, list)).toEqual({ secret: true, reason: "A file of secrets: .env." });
    expect(isSecretPath(key, home, [])).toEqual({ secret: false, reason: "" });
  });
});

// -------------------------------------------------------------------------
// Fix round 5, part B.
// -------------------------------------------------------------------------

describe("P4-y part B: the quoted arguments of env and the carriers", () => {
  test("a quoted assignment of a refused name denies, through env and the carriers", () => {
    for (const command of [
      'env "PATH=/tmp/bin" ls',
      "env 'LD_PRELOAD=/tmp/x.so' ls",
      'export "PATH=/tmp/bin"',
      'local "PATH=/tmp/bin" ls',
      'declare "PATH=/tmp/bin" ls',
      'typeset "PATH=/tmp/bin" ls',
      'readonly "PATH=/tmp/bin" ls',
      'xargs env "PATH=/tmp/bin" ls',
    ]) {
      const verdict = classifyCommand(command, project, home);
      expect(verdict.decision).toBe("deny");
    }
    // IFS stays an ask whatever its value, quoted or not.
    expect(classifyCommand('env "IFS=x" read', project, home).decision).toBe("ask");
  });

  test("a quoted ordinary name stays safe", () => {
    expect(classifyCommand('env "A=1" ls', project, home).decision).toBe("safe");
    expect(classifyCommand('export "A=1"', project, home).decision).toBe("safe");
  });
});

describe("P4-ac: an interpreter that reads its code from the standard input", () => {
  test("on the right of a pipe, with or without the dash script, it asks", () => {
    for (const command of [
      'echo "console.log(1)" | node',
      'echo "console.log(1)" | node -',
      'echo "print(1)" | python3',
      'echo "print 1" | perl',
      'echo "puts 1" | ruby',
      'echo "console.log(1)" | bun -',
      'echo "console.log(1)" | deno',
    ]) {
      const verdict = classifyCommand(command, project, home);
      expect(verdict.decision).toBe("ask");
    }
  });

  test("the reason names the program", () => {
    expect(classifyCommand('echo "console.log(1)" | node', project, home).reason).toBe(
      'Asks: "node" reads its code from the standard input.'
    );
    expect(classifyCommand('echo "print(1)" | python3', project, home).reason).toBe(
      'Asks: "python3" reads its code from the standard input.'
    );
  });

  test("an interpreter with a script that is not the dash keeps its verdict", () => {
    for (const command of [
      "git diff | node check.js",
      "cat notes/x.js | node check.js",
      "ls | python3 count.py",
      "echo x | grep y",
    ]) {
      expect(classifyCommand(command, project, home).decision).toBe("safe");
    }
  });

  test("the dash script with an input redirect asks", () => {
    expect(classifyCommand("node - < notes/x.js", project, home).decision).toBe("ask");
  });

  test("a stdin redirect without the dash stays as it is today (safe)", () => {
    expect(classifyCommand("node < notes/x.js", project, home).decision).toBe("safe");
  });
});

describe("P4-ac after its re-review: an interpreter reached through a carrier, and the spellings left out", () => {
  test("the pipe reaches the interpreter a carrier holds: it asks, and the reason names it", () => {
    for (const command of [
      'echo "console.log(1)" | env node',
      'echo "console.log(1)" | sh -c "node"',
      'echo "console.log(1)" | bash -c "node"',
      'echo "console.log(1)" | env -i node',
    ]) {
      const verdict = classifyCommand(command, project, home);
      expect([command, verdict.decision]).toEqual([command, "ask"]);
      expect([command, verdict.reason]).toEqual([command, 'Asks: "node" reads its code from the standard input.']);
    }
    expect(classifyCommand('echo "print(1)" | env python3', project, home).reason).toBe(
      'Asks: "python3" reads its code from the standard input.'
    );
  });

  test("a carrier that holds an interpreter with a script keeps its verdict", () => {
    for (const command of [
      'echo "x" | env node check.js',
      "git diff | env node check.js",
      'echo "x" | sh -c "echo ok"',
      'echo "x" | sh -c "node check.js"',
    ]) {
      expect([command, classifyCommand(command, project, home).decision]).toEqual([command, "safe"]);
    }
  });

  test("deno run with the dash reads its script from the standard input: it asks", () => {
    expect(classifyCommand('echo "console.log(1)" | deno run -', project, home).decision).toBe("ask");
    expect(classifyCommand("deno run - < notes/x.ts", project, home).decision).toBe("ask");
    expect(classifyCommand("deno run script.ts", project, home).decision).toBe("safe");
    expect(classifyCommand("echo x | deno run script.ts", project, home).decision).toBe("safe");
  });

  test("after a double dash every word is a file name: node -- -e code runs a file, it asks nothing", () => {
    expect(classifyCommand('node -- -e "code"', project, home).decision).toBe("safe");
    expect(classifyCommand('echo x | node -- -e "code"', project, home).decision).toBe("safe");
    expect(classifyCommand("echo x | node --", project, home).decision).toBe("ask");
  });
});

describe("P4-ac after its second re-review: what a pipe feeds through a compound, a group or a subshell", () => {
  const STDIN = 'Asks: "node" reads its code from the standard input.';

  test("an interpreter in the body of a compound that a pipe feeds asks, and the reason names it", () => {
    for (const command of [
      "printf 'a\\nconsole.log(1)\\n' | while read l; do node; done",
      "printf 'x' | while node; do echo a; done",
      "printf 'x' | if true; then node; fi",
      "printf 'x' | for f in a; do echo a; node; done",
      "printf 'x' | until false; do node; done",
      "printf 'x' | while read l; do if true; then node; fi; done",
      "printf 'x' | if true; then echo a; else node; fi",
      "printf 'x' | if true; then echo a; elif false; then node; fi",
      "printf 'x' | while read l\ndo\n  node\ndone",
    ]) {
      const verdict = classifyCommand(command, project, home);
      expect([command, verdict.decision]).toEqual([command, "ask"]);
      expect([command, verdict.reason]).toEqual([command, STDIN]);
    }
    expect(classifyCommand("printf 'x' | for f in a b; do bun; done", project, home).reason).toBe(
      'Asks: "bun" reads its code from the standard input.'
    );
    expect(classifyCommand("printf 'x' | until false; do python3; done", project, home).reason).toBe(
      'Asks: "python3" reads its code from the standard input.'
    );
  });

  test("a group or a subshell hands what a pipe feeds it to each command it holds", () => {
    for (const command of [
      "printf 'x' | (echo a; node)",
      "printf 'x' | { echo a; node; }",
      "printf 'x' | ( (node) )",
      "printf 'x' | { echo a; { node; }; }",
      "(printf 'x') | node",
      "{ printf 'x'; } | node",
      "(printf 'a'; printf 'b') | node",
      "(printf 'x') | env node",
      "{ printf 'x'; } | sh -c 'node'",
      "printf 'x' | while read l; do node; done | wc -l",
    ]) {
      const verdict = classifyCommand(command, project, home);
      expect([command, verdict.decision]).toEqual([command, "ask"]);
      expect([command, verdict.reason]).toEqual([command, STDIN]);
    }
    expect(classifyCommand("(printf 'x') | python3", project, home).reason).toBe(
      'Asks: "python3" reads its code from the standard input.'
    );
    expect(classifyCommand("printf 'x' | for f in a; do echo a; done | bun", project, home).reason).toBe(
      'Asks: "bun" reads its code from the standard input.'
    );
  });

  test("a pipe feeds only the command on its right: what follows a closed compound reads the input of the shell", () => {
    for (const command of [
      "printf 'x' | while read l; do echo a; done; node",
      "printf 'x' | if true; then echo a; fi; node",
      "printf 'x' | for f in a; do echo a; done; node",
      "(printf 'x'); node",
      "{ printf 'x'; }; node",
      "printf 'x' | (echo a); node",
      "printf 'x' | while read l; do echo a; done | cat; node",
      "while read l; do echo a; done; printf 'x' | cat; node",
    ]) {
      expect([command, classifyCommand(command, project, home).decision]).toEqual([command, "safe"]);
    }
  });

  test("the pipe of a body feeds what follows it in that body, then the input of the body again", () => {
    expect(classifyCommand("printf 'x' | while read l; do echo a | cat; node; done", project, home).reason).toBe(STDIN);
    expect(classifyCommand("while read l; do printf 'y' | cat; node; done", project, home).decision).toBe("safe");
    expect(classifyCommand("while read l; do printf 'y' | node; done", project, home).reason).toBe(STDIN);
  });

  test("a carrier before a compound hides nothing: time while ... do node; done asks", () => {
    for (const command of [
      "printf 'x' | time while read l; do node; done",
      "printf 'x' | time -p while read l; do node; done",
      "printf 'x' | time if true; then node; fi",
      "printf 'x' | time until false; do node; done",
      "printf 'x' | time for f in a; do node; done",
      "printf 'x' | time (node)",
      "printf 'x' | time { node; }",
      "printf 'x' | time (echo a; node)",
      "printf 'x' | nohup while read l; do node; done",
      "printf 'x' | ! (node)",
      "printf 'x' | time node",
      // The loops and the function without a name of zsh, the shell of the tool.
      "printf 'x' | repeat 3 { node; }",
      "printf 'x' | (){ node; }",
      "printf 'x' | noglob while read l; do node; done",
      "printf 'x' | coproc { node; }",
    ]) {
      const verdict = classifyCommand(command, project, home);
      expect([command, verdict.decision]).toEqual([command, "ask"]);
      expect([command, verdict.reason]).toEqual([command, STDIN]);
    }
    for (const command of ["printf 'x' | repeat 3 do node; done", "printf 'x' | foreach f (a) do node; done"]) {
      expect([command, classifyCommand(command, project, home).decision]).toEqual([command, "ask"]);
    }
    // A negation is not a program: what follows it is judged as the command it is.
    expect(classifyCommand("! grep -q x notes/a.txt", project, home).decision).toBe("safe");
    expect(classifyCommand('! node -e "code"', project, home).decision).toBe("ask");
    expect(classifyCommand("if ! grep -q x notes/a.txt; then echo a; fi", project, home).decision).toBe("safe");
    // A carrier alone, before a group or a subshell, runs nothing of its own.
    for (const command of [
      "time (sleep 1)",
      "time { sleep 1; }",
      "time -p (ls)",
      "printf 'x' | time while read l; do echo a; done",
      "printf 'x' | time (echo a)",
      "repeat 3 { echo a; }",
      "(){ echo a; }",
      "printf 'x' | repeat 3 { echo a; }",
    ]) {
      expect([command, classifyCommand(command, project, home).decision]).toEqual([command, "safe"]);
    }
    // What follows the closed group reads the input of the shell again.
    expect(classifyCommand("printf 'x' | time (echo a); node", project, home).decision).toBe("safe");
  });

  test("a case statement asks today for a reason of its own: the parenthesis of a pattern is read as unbalanced", () => {
    // Not a hole, since it asks. The day that parenthesis is told apart, the items of a
    // case fed by a pipe must ask like the bodies of the other compounds.
    for (const command of [
      "case x in a) echo b;; esac",
      "printf 'x' | case x in a) echo b;; esac",
      "printf 'x' | case x in a) node;; esac",
    ]) {
      expect([command, classifyCommand(command, project, home).decision]).toEqual([command, "ask"]);
    }
  });

  test("the everyday loops, groups and subshells fed by a pipe stay without a question", () => {
    for (const command of [
      "git status --short | while read l; do echo \"$l\"; done",
      "cat list.txt | while read l; do printf 'a %s\\n' \"$l\"; done",
      "printf 'x' | while read l; do ls; done",
      "printf 'x' | while read l; do node script.js; done",
      "printf 'x' | while read l; do echo \"$l\" | grep y; done",
      "printf 'x' | if true; then echo a; fi",
      "printf 'x' | for f in a b; do echo \"$f\"; done",
      "git log --oneline | (grep fix || true) | wc -l",
      "(cd notes && ls) | cat",
      "{ echo a; echo b; } | sort",
      "ls | (sort; uniq)",
    ]) {
      expect([command, classifyCommand(command, project, home).decision]).toEqual([command, "safe"]);
    }
  });
});

describe("P4-ad: a redirect to the null device or to the streams of the tool writes nothing outside", () => {
  test("silencing a command with /dev/null, or sending to stdout and stderr, stays without a question", () => {
    for (const command of [
      "ls >/dev/null",
      "ls 2>/dev/null",
      "ls > /dev/null 2>&1",
      "bun test >/dev/null 2>&1",
      "grep -q x notes/a.txt </dev/null",
      "cat notes/a.txt 2>/dev/null | wc -l",
      "ls 2>&1 >/dev/null | wc -l",
      "echo a >/dev/stdout",
      "echo a 2>/dev/stderr",
      "ls >>/dev/null",
    ]) {
      expect([command, classifyCommand(command, project, home).decision]).toEqual([command, "safe"]);
    }
  });

  test("a target that only looks like the null device still writes outside", () => {
    for (const command of ["ls >/dev/null.log", "ls >/dev/zero", "ls >/dev/tty", "ls 2>/tmp/err.log", "ls >/private/dev/null"]) {
      expect([command, classifyCommand(command, project, home).decision]).toEqual([command, "ask"]);
    }
  });
});
