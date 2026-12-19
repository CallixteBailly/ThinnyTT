/**
 * Folds the built specimens into one file each: the script and the stylesheet go into the page,
 * so that it opens from the Finder (a module script is refused over file:// when it is a separate
 * file) as well as from a server. Run after a build, from packages/ui:
 *   bun .impeccable/review/motion/inline.ts
 * It reads and writes site-before, site-after and site-noflag, beside this script, and nothing else.
 * (site-noflag is the same source with the motion of the specimen off: the reference of the list.)
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** The folder of this script, the folder of the motion specimen. */
const here = fileURLToPath(new URL(".", import.meta.url));

for (const name of ["site-before", "site-after", "site-noflag"]) {
  const dir = join(here, name);
  if (!existsSync(dir)) continue;
  const page = join(dir, "index.html");
  const assets = join(dir, "assets");
  let html = readFileSync(page, "utf8");
  for (const asset of readdirSync(assets)) {
    const body = readFileSync(join(assets, asset), "utf8");
    if (asset.endsWith(".js")) {
      // A closing script tag inside the code would end the page's script: it is escaped.
      const safe = body.replace(/<\/script/gi, "<\\/script");
      html = html.replace(
        /<script[^>]*src="\.\/assets\/[^"]+"[^>]*><\/script>/,
        () => `<script type="module">${safe}</script>`,
      );
    } else if (asset.endsWith(".css")) {
      html = html.replace(/<link[^>]*rel="stylesheet"[^>]*>/, () => `<style>${body}</style>`);
    }
  }
  writeFileSync(page, html);
  console.log(`page repliée : ${page} (${html.length} caractères)`);
}
