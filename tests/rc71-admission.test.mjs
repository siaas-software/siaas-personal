import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import policy from "../scripts/lib/rc71.cjs";

const admitted = 'ID=ubuntu\nVERSION_ID="22.04"\n';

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
    const identity = join(home, "os-release");
    const installer = join(home, "install-rc.sh");
    // Test-only copy supplies synthetic OS identity; production reads the fixed path.
    writeFileSync(installer, readFileSync("scripts/install-rc.sh", "utf8").replace("/etc/os-release", '"'+identity+'"'));
    const run = (OS, CPU, TSV = "", osRelease = admitted, args = []) => {
      writeFileSync(identity, osRelease);
      const result = spawnSync("bash", [installer, ...args], {
        encoding: "utf8",
        timeout: 5000,
        env: {
          HOME: home,
          OS,
          CPU,
          TSV,
          PATH: home + ":/usr/bin:/bin",
          SIAAS_RELEASE_TAG: "v1.1.0-rc.9.1",
        },
      });
      assert.equal(result.status, 1, result.stderr);
      assert(!existsSync(join(home, ".siaas-personal-1.1.0-rc.9.1")));
      return result.stderr;
    };
    for (const [os, arch] of [
      ["Darwin", "x86_64"],
      ["Linux", "aarch64"],
      ["Linux", "i686"],
    ])
      assert.match(run(os, arch), /requires Linux x64/);
    for (const identity of [
      'ID=ubuntu\nVERSION_ID="24.04"\n',
      'ID=debian\nVERSION_ID="22.04"\n',
      'ID=ubuntu\nVERSION_ID="22.04"\nVERSION_ID="24.04"\n',
      'ID=ubuntu\n',
      'ID=ubuntu\nVERSION_ID="$(touch should-not-run)"\n',
    ]) {
      assert.equal(policy.ubuntu2204(identity), false);
      assert.match(run("Linux", "x86_64", "", identity), /requires Ubuntu 22.04/);
    }
    assert.equal(policy.ubuntu2204(admitted), true);
    assert(!existsSync(join(home, "fetched")));
    assert.match(run("Linux", "x86_64"), /original account home/);
    script("getent", 'echo "fixture:x:1000:1000::${HOME}:/bin/bash"');
    const row = (p) => p + "\tx64" + "\tx".repeat(9) + "\n";
    assert.match(run("Linux", "x86_64", "", admitted, ["--instance", "../bad"]), /Unknown instance/);
    assert.match(run("Linux", "x86_64", "", admitted, ["--instance", "primary", "--instance", "secondary"]), /Expected --instance/);
    assert.match(run("Linux", "x86_64", "", admitted, ["--instance", "secondary"]), /Invalid RC9[.]1 platform list/);
    const both = row("linux") + row("win32");
    for (const rows of [
      both,
      row("win32"),
      row("linux").replace("x64", "arm64"),
      row("linux").repeat(2),
      both + row("darwin"),
      both.replace("x64", "arm64"),
    ])
      assert.match(run("Linux", "x86_64", rows), /Invalid RC9[.]1 platform list/);
    assert.match(
      run("Linux", "x86_64", row("linux")),
      /Invalid release\/runtime version/,
    );
  },
);
