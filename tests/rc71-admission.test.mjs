import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test(
  "Bash denies excluded hosts before fetch and refuses a widened or incomplete platform list",
  { skip: process.platform !== "linux" },
  (t) => {
    const home = mkdtempSync(join(tmpdir(), "rc71-admission-"));
    t.after(() => rmSync(home, { recursive: true, force: true }));
    const script = (name, body) =>
      writeFileSync(join(home, name), "#!/bin/bash\n" + body, { mode: 0o700 });
    script(
      "uname",
      'if [[ "$1" == -s ]]; then echo "$OS"; else echo "$CPU"; fi',
    );
    script("curl", 'touch "$HOME/fetched"; printf "%s" "$TSV" > "${!#}"');
    const run = (OS, CPU, TSV = "") => {
      const result = spawnSync("bash", ["scripts/install-rc.sh"], {
        encoding: "utf8",
        timeout: 5000,
        env: {
          HOME: home,
          OS,
          CPU,
          TSV,
          PATH: home + ":/usr/bin:/bin",
          SIAAS_RELEASE_TAG: "v1.1.0-rc.7.1",
        },
      });
      assert.equal(result.status, 1, result.stderr);
      assert(!existsSync(join(home, ".siaas-personal-1.1.0-rc.7.1")));
      return result.stderr;
    };
    for (const [os, arch] of [
      ["Darwin", "x86_64"],
      ["Linux", "aarch64"],
      ["Linux", "i686"],
    ])
      assert.match(run(os, arch), /requires Linux x64/);
    assert(!existsSync(join(home, "fetched")));
    const row = (p) => p + "\tx64" + "\tx".repeat(9) + "\n";
    const both = row("linux") + row("win32");
    for (const rows of [
      row("linux"),
      row("linux").repeat(2),
      both + row("darwin"),
      both.replace("x64", "arm64"),
    ])
      assert.match(run("Linux", "x86_64", rows), /Invalid RC7.1 platform list/);
    assert.match(
      run("Linux", "x86_64", both),
      /Invalid release\/runtime version/,
    );
  },
);
