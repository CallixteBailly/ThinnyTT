import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ProjectFoundAddress, ProjectRecord } from "@thinnytt/shared";
import {
  addressFiles,
  askPlatform,
  findAddressCandidates,
  ProjectFoundAddresses,
  siteAddress,
  siteAddressKey,
} from "../src/project-found-addresses";

/** A project of a test: a name, a folder, and nothing else said of it. */
const projectAt = (id: string, path: string): ProjectRecord => ({
  id,
  name: id,
  path,
  defaultAgent: "thinny",
  gitBranch: null,
  instructions: "",
  createdAt: "2026-12-27T18:00:00.000Z",
  updatedAt: "2026-12-27T18:00:00.000Z",
});

/** A folder of a test on the disk, with what it holds. Removed after each test. */
const folders: string[] = [];
const folderWith = (files: Record<string, string>): string => {
  const root = mkdtempSync(join(tmpdir(), "thinny-found-"));
  folders.push(root);
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(join(root, name, ".."), { recursive: true });
    writeFileSync(join(root, name), body);
  }
  return root;
};
afterEach(() => {
  for (const root of folders.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("the address of a site as a file writes it", () => {
  test("an address of the web, with its scheme or on its host alone, without its last slash", () => {
    expect(siteAddress("https://app.acme.dev")).toBe("https://app.acme.dev");
    expect(siteAddress("app.acme.dev/")).toBe("https://app.acme.dev");
    expect(siteAddress("http://intranet.acme.dev:8080/console/")).toBe("http://intranet.acme.dev:8080/console");
    expect(siteAddress("https://App.Acme.dev")).toBe("https://app.acme.dev");
    expect(siteAddress("https://acme.dev.")).toBe("https://acme.dev");
  });

  test("quoted, with a comment after it, or exported", () => {
    expect(siteAddress('"https://app.acme.dev"')).toBe("https://app.acme.dev");
    expect(siteAddress("'https://app.acme.dev' # the one people open")).toBe("https://app.acme.dev");
    expect(siteAddress("https://app.acme.dev # written on purpose")).toBe("https://app.acme.dev");
  });

  test("never one of this machine, nor a model of a documentation", () => {
    for (const value of [
      "http://localhost:3000",
      "http://127.0.0.1:5173",
      "http://192.168.1.20",
      "http://10.0.0.2:8080",
      "http://[::1]:3000",
      "http://printer.local",
      "http://intranet.internal",
      "http://preview.test",
      "https://example.com",
      "https://my-app.example.org",
      "https://my-app.example",
      "intranet",
      "",
    ]) {
      expect(siteAddress(value)).toBeNull();
    }
  });

  test("never one that gives a key, a password or a session away", () => {
    for (const value of [
      "https://me:s3cret@app.acme.dev",
      "https://app.acme.dev/?token=9f2c71e4b8d34a06",
      "https://app.acme.dev/api/v1/",
      "https://app.acme.dev/webhook/9f2c71e4",
      "https://app.acme.dev/reset-password#mail",
      "https://app.acme.dev/invite/9f2c71e4b8d34a069f2c71e4b8d34a06",
      "https://app.acme.dev/sk-abcdefghijklmnopqrst",
    ]) {
      expect(siteAddress(value)).toBeNull();
    }
  });

  test("never a reference to another variable, a placeholder, a list, nor a file", () => {
    for (const value of ["${VERCEL_URL}", "${URL}", "https://<your-domain>", "https://a.acme.dev,https://b.acme.dev", "/srv/www", "ftp://acme.dev", "javascript:void(0)", "x".repeat(501)]) {
      expect(siteAddress(value)).toBeNull();
    }
  });

  test("the keys that name a site, once what its framework writes before them is taken off", () => {
    expect(siteAddressKey("PRODUCTION_URL")).toBe("production");
    expect(siteAddressKey("NEXT_PUBLIC_APP_URL")).toBe("site");
    expect(siteAddressKey("VITE_SITE_URL")).toBe("site");
    expect(siteAddressKey("REACT_APP_BASE_URL")).toBe("site");
    expect(siteAddressKey("NUXT_PUBLIC_CANONICAL_URL")).toBe("site");
    expect(siteAddressKey("VITE_STAGING_URL")).toBe("staging");
    expect(siteAddressKey("PUBLIC_PREVIEW_URL")).toBe("preview");
    expect(siteAddressKey("VERCEL_URL")).toBe("vercel");
    for (const key of ["NEXT_PUBLIC_API_URL", "DATABASE_URL", "DIRECT_URL", "N8N_WEBHOOK_URL", "ZAI_BASE_URL", "INNGEST_BASE_URL", "NEXT_PUBLIC_POSTHOG_HOST", "RPC_URL_1", "UPSTASH_REDIS_REST_URL", "APP_NAME", "VERCEL_OIDC_TOKEN", "SMTP_HOST", "LABEL_API_URL", "XE_BASE_URL", "CMS_OAUTH_CLIENT_SECRET"]) {
      expect(siteAddressKey(key)).toBeNull();
    }
  });
});

describe("the files of a folder that may declare an address", () => {
  test("the files of environment and of configuration at its root, and the known files inside a folder that is there", () => {
    expect(
      addressFiles(["src", "package.json", ".env", ".env.example", ".env.production", ".env.local", ".vercel", "public", "wrangler.jsonc", "README.md", "astro.config.mjs", "node_modules", ".github"]),
    ).toEqual([".env.production", ".env", ".env.local", ".env.example", "package.json", "wrangler.jsonc", "astro.config.mjs", ".vercel/project.json", "public/CNAME"]);
    expect(addressFiles(["src", ".git"])).toEqual([".git/config"]);
    // The files that name a project on Firebase or on Fly are read too, so that its platform can be asked.
    expect(addressFiles(["src", "firebase.json", "fly.toml", ".firebaserc", "render.yaml", "netlify.toml"])).toEqual(["firebase.json", "fly.toml"]);
  });

  test("a folder that declares nothing names no file", () => {
    expect(addressFiles(["src", "README.md", "node_modules"])).toEqual([]);
  });
});

describe("what the files of a folder declare", () => {
  test("a file of environment: the keys that name a site, and none of the others", () => {
    expect(
      findAddressCandidates({
        ".env.production": [
          "# Where people come",
          "NEXT_PUBLIC_APP_URL=https://app.acme.dev",
          "PRODUCTION_URL = \"https://www.acme.dev\" # the main one",
          "export STAGING_URL=staging.acme.dev/",
          "DATABASE_URL=postgres://user:pass@db.acme.dev:5432/app",
          "NEXT_PUBLIC_API_URL=https://api.acme.dev/v1",
          "N8N_WEBHOOK_URL=https://n8n.acme.dev/webhook/9f2c71e4",
          "ZAI_BASE_URL=https://api.z.ai/api/paas/v4",
          "NEXT_PUBLIC_SITE_URL=${SITE_URL}",
          "NOT_A_DECLARATION",
        ].join("\n"),
      }),
    ).toEqual([
      { url: "https://www.acme.dev", label: "production", source: ".env.production", platform: null },
      { url: "https://staging.acme.dev", label: "staging", source: ".env.production", platform: null },
      { url: "https://app.acme.dev", label: "site", source: ".env.production", platform: null },
    ]);
  });

  test("the generators of static sites and a CNAME: six at the most, in the order they were read", () => {
    const files = {
      CNAME: "docs.acme.dev\n",
      "astro.config.mjs": "export default defineConfig({ site: 'https://astro.acme.dev', integrations: [] })",
      "docusaurus.config.js": "module.exports = { url: 'https://docusaurus.acme.dev', baseUrl: '/' }",
      "mkdocs.yml": "site_name: Docs\nsite_url: https://mkdocs.acme.dev\n",
      "_config.yml": "title: Notes\nurl: https://jekyll.acme.dev\n",
      "hugo.toml": 'baseURL = "https://hugo.acme.dev/"\ntitle = "Hugo"',
    };
    expect(findAddressCandidates(files).map((candidate) => candidate.url)).toEqual([
      "https://docs.acme.dev",
      "https://astro.acme.dev",
      "https://docusaurus.acme.dev",
      "https://mkdocs.acme.dev",
      "https://jekyll.acme.dev",
      "https://hugo.acme.dev",
    ]);
  });

  test("the base of the metadata of Next, the homepage of a package, the YAML of Hugo", () => {
    expect(
      findAddressCandidates({
        "next.config.ts": "const nextConfig = { metadataBase: new URL(\"https://next.acme.dev\") }",
        "package.json": '{"name": "site", "homepage": "https://me.acme.dev/site"}',
        "config.yaml": "baseURL: https://yaml.acme.dev\n",
      }).map((candidate) => candidate.url),
    ).toEqual(["https://next.acme.dev", "https://me.acme.dev/site", "https://yaml.acme.dev"]);
  });

  test("a Worker, a project of Vercel and a Compose file", () => {
    expect(
      findAddressCandidates({
        "wrangler.jsonc": [
          "{",
          "  // what the browser reads",
          "  \"vars\": { \"NEXT_PUBLIC_APP_URL\": \"https://edge.acme.dev\", \"RPC_URL\": \"https://rpc.acme.dev\" },",
          "  \"routes\": [{ \"pattern\": \"own.acme.dev\", \"custom_domain\": true }, { \"pattern\": \"*.wild.acme.dev\" }, { \"pattern\": \"api.acme.dev/v1\" }]",
          "}",
        ].join("\n"),
        "vercel.json": '{"build": { "env": { "key": "PRODUCTION_URL", "value": "https://built.acme.dev" } }}',
        "docker-compose.yml": "services:\n  web:\n    labels:\n      - \"traefik.http.routers.web.rule=Host(`proxy.acme.dev`)\"\n      - VIRTUAL_HOST=nginx.acme.dev\n    environment:\n      - APP_URL=https://compose.acme.dev\n",
        "wrangler.toml": 'name = "worker"\n[vars]\nSITE_URL = "https://toml.acme.dev"\n',
        ".env.cloudflare": "APP_URL=cloud.acme.dev\n",
        ".env.example": "PRODUCTION_URL=https://old.acme.dev\n",
      }),
    ).toEqual([
      { url: "https://built.acme.dev", label: "production", source: "vercel.json", platform: null },
      { url: "https://old.acme.dev", label: "production", source: ".env.example", platform: null },
      { url: "https://edge.acme.dev", label: "site", source: "wrangler.jsonc", platform: null },
      { url: "https://own.acme.dev", label: "site", source: "wrangler.jsonc", platform: null },
      { url: "https://proxy.acme.dev", label: "site", source: "docker-compose.yml", platform: null },
      { url: "https://nginx.acme.dev", label: "site", source: "docker-compose.yml", platform: null },
    ]);
  });

  test("the default address of a platform, asked of it before it is shown", () => {
    const github = "[remote \"origin\"]\n\turl = git@github.com:acme-org/acme-site.git\n";
    expect(
      findAddressCandidates({
        ".vercel/project.json": '{"orgId":"team_x","projectId":"prj_y","projectName":"acme-site"}',
        ".git/config": github,
        ".github/workflows/deploy.yml": "jobs:\n  deploy:\n    steps:\n      - uses: actions/deploy-pages@v4\n",
        ".github/workflows/ci.yml": "jobs:\n  test:\n    steps:\n      - run: bun test\n",
        "fly.toml": 'app = "quiet-waters"\n',
        "firebase.json": '{"hosting": {"public": "dist", "site": "my-site"}}',
      }),
    ).toEqual([
      { url: "https://acme-site.vercel.app", label: "vercel", source: ".vercel/project.json", platform: "vercel" },
      { url: "https://acme-org.github.io/acme-site", label: "pages", source: ".github/workflows/deploy.yml", platform: "pages" },
      { url: "https://my-site.web.app", label: "firebase", source: "firebase.json", platform: "firebase" },
      { url: "https://quiet-waters.fly.dev", label: "fly", source: "fly.toml", platform: "fly" },
    ]);
  });

  test("the site of a user of GitHub, an app of Heroku, and no page without a repository nor a workflow that deploys one", () => {
    const userSite = findAddressCandidates({
      ".git/config": "[remote \"origin\"]\n\turl = https://github.com/acme-org/acme-org.github.io.git\n",
      ".github/workflows/pages.yml": "uses: peaceiris/actions-gh-pages@v4\n",
    });
    expect(userSite).toEqual([{ url: "https://acme-org.github.io", label: "pages", source: ".github/workflows/pages.yml", platform: "pages" }]);
    expect(findAddressCandidates({ ".git/config": "[remote \"origin\"]\n\turl = git@heroku.com:quiet-waters-1234.git\n" })).toEqual([
      { url: "https://quiet-waters-1234.herokuapp.com", label: "heroku", source: ".git/config", platform: "heroku" },
    ]);
    expect(findAddressCandidates({ ".github/workflows/pages.yml": "uses: actions/deploy-pages@v4\n" })).toEqual([]);
    expect(findAddressCandidates({ ".git/config": "[remote \"origin\"]\n\turl = git@github.com:acme-org/site.git\n", ".github/workflows/ci.yml": "uses: actions/checkout@v4\n" })).toEqual([]);
    expect(findAddressCandidates({ ".vercel/project.json": '{"projectName":"Not A Name"}', "fly.toml": 'app = "../elsewhere"\n' })).toEqual([]);
  });

  test("one address read in two files is said once, by the file read first; the production comes first; six at the most", () => {
    const candidates = findAddressCandidates({
      ".env": "APP_URL=https://app.acme.dev\nVERCEL_URL=https://app.vercel.app\n",
      ".env.production": "NEXT_PUBLIC_APP_URL=https://app.acme.dev/\nPRODUCTION_URL=https://www.acme.dev\n",
      ".env.local": "STAGING_URL=https://staging.acme.dev\nPREVIEW_URL=https://preview.acme.dev\n",
      ".env.example": "SITE_URL=https://docs.acme.dev\nHOMEPAGE=https://me.acme.dev\n",
      CNAME: "last.acme.dev\n",
    });
    expect(candidates).toEqual([
      { url: "https://www.acme.dev", label: "production", source: ".env.production", platform: null },
      { url: "https://staging.acme.dev", label: "staging", source: ".env.local", platform: null },
      { url: "https://preview.acme.dev", label: "preview", source: ".env.local", platform: null },
      { url: "https://app.acme.dev", label: "site", source: ".env", platform: null },
      { url: "https://docs.acme.dev", label: "site", source: ".env.example", platform: null },
      { url: "https://me.acme.dev", label: "site", source: ".env.example", platform: null },
    ]);
  });
});

describe("a platform asked for the default address of a project", () => {
  const realFetch = globalThis.fetch;
  const asked: string[] = [];
  const answerWith = (status: number, location: string | null = null) => {
    asked.length = 0;
    globalThis.fetch = (async (input: string | URL | Request) => {
      asked.push(String(input));
      return new Response(null, { status, headers: location ? { location } : {} });
    }) as unknown as typeof fetch;
  };
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  test("serves: its address stands", async () => {
    answerWith(200);
    expect(await askPlatform("https://acme-site.vercel.app")).toBe("https://acme-site.vercel.app");
    expect(asked).toEqual(["https://acme-site.vercel.app"]);
  });

  test("sends its address to another of its own: that one is kept. To anywhere else: the guess stands", async () => {
    answerWith(307, "https://acme-site-xyz.vercel.app/");
    expect(await askPlatform("https://acme-site.vercel.app")).toBe("https://acme-site-xyz.vercel.app");
    answerWith(302, "https://192.168.1.20/admin");
    expect(await askPlatform("https://acme-site.vercel.app")).toBe("https://acme-site.vercel.app");
    answerWith(301, "https://www.acme.dev");
    expect(await askPlatform("https://acme-site.vercel.app")).toBe("https://acme-site.vercel.app");
  });

  test("serves nothing there, fails, or keeps silent: the guess is dropped", async () => {
    answerWith(404);
    expect(await askPlatform("https://nobody.vercel.app")).toBeNull();
    answerWith(410);
    expect(await askPlatform("https://nobody.vercel.app")).toBeNull();
    answerWith(503);
    expect(await askPlatform("https://nobody.vercel.app")).toBeNull();
    globalThis.fetch = (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    expect(await askPlatform("https://nobody.vercel.app")).toBeNull();
  });
});

describe("the addresses each project declares in its folder", () => {
  /** A folder of a test, as the service reads it: what sits at its root, and what each file holds. */
  const folder = (entries: string[], files: Record<string, string>) => ({
    listFolder: async () => entries,
    readFile: async (path: string) => files[path.split("/").slice(-2).join("/")] ?? files[path.split("/").pop() ?? ""] ?? null,
  });

  test("what the files write is answered as it is read, and a guess only once its platform serves", async () => {
    const service = new ProjectFoundAddresses({
      ...folder([".env.production", ".vercel"], {
        ".env.production": "PRODUCTION_URL=https://www.acme.dev\n",
        "project.json": '{"projectName":"acme-site"}',
      }),
      answers: async () => "https://acme-site.vercel.app",
    });

    expect(await service.found([projectAt("site", "/sites/site")])).toEqual({
      site: [
        { url: "https://www.acme.dev", label: "production", source: ".env.production" },
        { url: "https://acme-site.vercel.app", label: "vercel", source: ".vercel/project.json" },
      ] satisfies ProjectFoundAddress[],
    });
  });

  test("a guess its platform does not serve is left out, and the written addresses stay", async () => {
    const service = new ProjectFoundAddresses({
      ...folder([".env.production", ".vercel"], { ".env.production": "APP_URL=https://app.acme.dev\n", "project.json": '{"projectName":"nobody"}' }),
      answers: async () => null,
    });

    expect(await service.found([projectAt("site", "/sites/site")])).toEqual({ site: [{ url: "https://app.acme.dev", label: "site", source: ".env.production" }] });
  });

  test("a folder is read once a minute, by every reader of the same moment, and again once the minute has passed", async () => {
    let reads = 0;
    let clock = Date.parse("2026-12-27T18:00:00.000Z");
    let answers = 0;
    const service = new ProjectFoundAddresses({
      listFolder: async () => {
        reads += 1;
        return [".env.production"];
      },
      readFile: async () => "APP_URL=https://app.acme.dev\n",
      answers: async () => {
        answers += 1;
        return "https://acme-site.vercel.app";
      },
      now: () => new Date(clock),
    });
    const site = projectAt("site", "/sites/site");

    const [first, second] = await Promise.all([service.found([site]), service.found([site, site])]);
    expect(first).toEqual(second);
    expect(reads).toBe(1);
    clock += 59_000;
    await service.found([site]);
    expect(reads).toBe(1);
    clock += 2_000;
    await service.found([site]);
    expect(reads).toBe(2);
    expect(answers).toBe(0);
  });

  test("the same folder under another path is read again, and a platform that serves is not asked again at once", async () => {
    let clock = Date.parse("2026-12-27T18:00:00.000Z");
    let reads = 0;
    let asked = 0;
    const service = new ProjectFoundAddresses({
      listFolder: async () => {
        reads += 1;
        return [".vercel"];
      },
      readFile: async () => '{"projectName":"acme-site"}',
      answers: async () => {
        asked += 1;
        return "https://acme-site.vercel.app";
      },
      now: () => new Date(clock),
    });

    await service.found([projectAt("site", "/sites/site")]);
    await service.found([projectAt("site", "/sites/moved")]);
    expect(reads).toBe(2);
    expect(asked).toBe(1);
    clock += 61_000;
    await service.found([projectAt("site", "/sites/moved")]);
    expect(reads).toBe(3);
    expect(asked).toBe(1);
  });

  test("a platform that serves nothing is asked again at the next reading", async () => {
    let clock = Date.parse("2026-12-27T18:00:00.000Z");
    let asked = 0;
    const service = new ProjectFoundAddresses({
      listFolder: async () => [".vercel"],
      readFile: async () => '{"projectName":"acme-site"}',
      answers: async () => {
        asked += 1;
        return null;
      },
      now: () => new Date(clock),
    });
    const site = projectAt("site", "/sites/site");

    expect(await service.found([site])).toEqual({});
    clock += 61_000;
    await service.found([site]);
    expect(asked).toBe(2);
  });

  test("reads the folder as it is on the disk, the workflows of a repository, and no file too large", async () => {
    const site = folderWith({
      ".env.production": "PRODUCTION_URL=https://www.acme.dev\n",
      ".vercel/project.json": '{"projectName":"acme-site"}',
      ".git/config": "[remote \"origin\"]\n\turl = git@github.com:acme-org/acme-site.git\n",
      ".github/workflows/deploy.yml": "uses: actions/deploy-pages@v4\n",
      ".github/workflows/notes.txt": "not a workflow",
      "package.json": JSON.stringify({ homepage: "https://me.acme.dev/site", scripts: {} }),
      "fly.toml": 'app = "quiet-waters"\n',
      "astro.config.mjs": "x".repeat(256 * 1024 + 10),
    });
    const quiet = folderWith({ "README.md": "# Nothing to open\n" });
    const asked: string[] = [];
    const service = new ProjectFoundAddresses({
      answers: async (url) => {
        asked.push(url);
        return url;
      },
    });

    const found = await service.found([projectAt("site", site), projectAt("quiet", quiet), projectAt("gone", join(site, "..", "gone-" + Date.now()))]);

    const expected: Record<string, ProjectFoundAddress[]> = {
      site: [
        { url: "https://www.acme.dev", label: "production", source: ".env.production" },
        { url: "https://me.acme.dev/site", label: "site", source: "package.json" },
        { url: "https://acme-site.vercel.app", label: "vercel", source: ".vercel/project.json" },
        { url: "https://acme-org.github.io/acme-site", label: "pages", source: ".github/workflows/deploy.yml" },
        { url: "https://quiet-waters.fly.dev", label: "fly", source: "fly.toml" },
      ],
    };
    expect(found).toEqual(expected);
    expect(asked).toEqual(["https://acme-site.vercel.app", "https://acme-org.github.io/acme-site", "https://quiet-waters.fly.dev"]);
  });
});
