import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const licenses = await readFile(new URL("./THIRD-PARTY-LICENSES.txt", import.meta.url), "utf8");
const notices = licenses.replace(/\r\n/g, "\n").trimEnd();
if (/\*\/|<\/script/i.test(notices)) {
  throw new Error("License text contains a delimiter unsafe for an inline script banner.");
}

await build({
  absWorkingDir: fileURLToPath(new URL(".", import.meta.url)),
  entryPoints: ["adapter.js"],
  outfile: "../dist/editor.js",
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "es2020",
  charset: "utf8",
  minify: true,
  legalComments: "inline",
  banner: { js: `/*!\n${notices}\n*/` },
});
