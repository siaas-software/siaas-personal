// Service integration fixtures exercise the production binding check with a
// synthetic installation in a private test home. No application bypass flag.
import policy from "../scripts/lib/rc71.cjs";
import { mkdirSync, writeFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { runtimePaths } from "../scripts/lib/managed-runtime.mjs";
const fixtures = new Map();
export function fixtureEnv(home, secondary = false) {
  const root = join(realpathSync(home), secondary ? policy.secondaryLeaf : policy.leaf),
    profile = join(root, "profile");
  if (fixtures.has(root)) return fixtures.get(root);
  mkdirSync(root, { mode: 0o700 });
  const proof = {
    root,
    id: randomUUID(),
    rootId: policy.identity(root),
    version: policy.version,
  };
  const runtime = {
    ...runtimePaths(root, policy.runtimeVersion),
    version: policy.runtimeVersion,
    binarySha256: "a".repeat(64),
  };
  for (const path of [runtime.node, runtime.npm]) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "fixture", { flag: "wx", mode: 0o600 });
  }
  policy.bind(proof, {
    version: policy.version,
    tag: "v" + policy.version,
    folder: policy.version + "-1",
    profile,
    runtime,
  });
  const env = {
    SIAAS_INSTALL_DIR: root,
    SIAAS_INSTALLATION_ID: proof.id,
    SIAAS_DATA_DIR: profile,
  };
  fixtures.set(root, env);
  return env;
}
