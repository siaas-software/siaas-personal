import { build } from "esbuild";
import { isBuiltin } from "node:module";

// Ship a single supervisor and service bundle. No global or caller npm paths.
const result = await build({
  entryPoints: ["scripts/installed-headless.ts"],
  outfile: ".next/standalone/headless.cjs",
  bundle: true,
  platform: "node",
  target: "node24",
  format: "cjs",
  legalComments: "eof",
  metafile: true,
});
for (const item of Object.values(result.metafile.outputs)) {
  if (item.imports.some((entry) => !isBuiltin(entry.path)))
    throw Error("Unexpected external headless module");
}
const packages = Object.keys(result.metafile.inputs)
  .filter((p) => p.startsWith("node_modules/"))
  .map((p) =>
    p
      .split("/")
      .slice(1, p.startsWith("node_modules/@") ? 3 : 2)
      .join("/"),
  );
console.log(
  "Headless bundle packages",
  [...new Set(packages)].sort().join(", "),
);
