// The service must belong to the same installation as its environment.
// Validate the actual entry and private executable before Next starts listening.
const { join, dirname, sep } = require("node:path");
const policy = require("./rc71.cjs");

function verifyPackage(root, item, entry, executable) {
  const dist = join(root, "versions", item.folder, "dist");
  const resources = dirname(dirname(entry));
  const relative = resources.slice(dist.length + 1).split(sep);
  const suffix =
    process.platform === "darwin"
      ? ["SIAAS Personal RC7.2.1.app", "Contents", "Resources"]
      : ["resources"];
  if (
    !resources.startsWith(dist + sep) ||
    !relative[0] ||
    relative.length !== suffix.length + 1 ||
    suffix.some((name, i) => relative[i + 1] !== name) ||
    entry !== join(resources, "server", "server.js") ||
    executable !==
      join(
        resources,
        "runtime",
        process.platform === "win32" ? "node.exe" : "node",
      )
  )
    policy.reject();
  policy.identity(entry, true);
  policy.identity(executable, true);
}

function start(url) {
  const entry = require("node:url").fileURLToPath(url);
  if (entry !== join(__dirname, "server.js")) policy.reject();
  const profile = policy.service();
  const root = process.env.SIAAS_INSTALL_DIR;
  const item = policy.verify(root, profile);
  verifyPackage(root, item, entry, process.execPath);
}
module.exports = { start, verifyPackage };
