import profiles from "../../../../scripts/windows-media-worker/profiles.json";
import { classifyWorker, MediaFailure, mediaPhase, type MediaReason } from "../../media-diagnostics";
import {
  claimMediaStaging,
  ensurePrivateDirectory,
  guardedWorker,
  windowsQualificationRequested,
  workerArgs,
} from "./worker";
import type { LocalDatabase } from "../database";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import {
  rename,
  statfs,
  lstat,
  readFile,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { fromBufferPromise } from "yauzl";
import { freemem } from "node:os";
import { z } from "zod";
export const cpuComponents = {
  backend: {
    sha: "24fda39afa2e9299f0bfbc8b97b316d1d8f2f64dc928f315c147e50936e3c33e",
    size: 25457919,
  },
  model: {
    sha: "409ab23582ee074c6b9d5395784fc0741b0599fb9d138686c69087c71678eb6a",
    size: 682847200,
  },
} as const;
export const componentForm = z
  .object({
    component: z.enum(["backend", "model"]),
    path: z.string().min(1).max(4096),
  })
  .strict();
const windowsBackend = {
  sha: "f1a0363afae20dbf9926575b82fabbd9cbabf8f547d084002b4b832fcfaf0604",
  size: 31950469,
};
const windowsWorkerSha =
  "d7de668f784ede6599aa733e202ae73970da3fb70229e0b2e0b34e4de08ffc86";
const registry = () =>
  windowsQualificationRequested()
    ? { backend: windowsBackend, model: cpuComponents.model }
    : cpuComponents;
const location = (profile: string, k: keyof typeof cpuComponents) =>
  join(profile, "media-components", registry()[k].sha);
export function generationIdentity() {
  if (!windowsQualificationRequested())
    return {
      profile: "sdxs-cpu-v1",
      device: "cpu",
      backend: cpuComponents.backend.sha,
      model: cpuComponents.model.sha,
    };
  return windowsGenerationIdentity(process.env);
}
export function windowsGenerationIdentity(env: Record<string, string | undefined>) {
  // Check before constructing the worker's deliberately minimal environment.
  if (Object.entries(env).some(([key, value]) =>
    /^(VK_|VULKAN_|GGML_)/i.test(key) && !(key.toUpperCase() === "GGML_SCHED_DEBUG" && value === "1")))
    throw new MediaFailure("media-admission", 39);
  const helper = env.SIAAS_RC7_WORKER_SHA256;
  if (helper !== windowsWorkerSha) throw new MediaFailure("media-helper");
  const binding = env.SIAAS_RC7_VK_BINDING ?? "";
  const parts = /^([1-9]\d{0,9}):([1-9]\d{0,9}):([a-f0-9]{32}):([a-f0-9]{32})$/.exec(binding);
  if (!parts || parts[3] === "0".repeat(32) || parts[4] === "0".repeat(32))
    throw new MediaFailure("media-admission", 40);
  const profile = profiles.find(p => p.backend === windowsBackend.sha &&
    String(p.api) === parts[1] && String(p.driver) === parts[2] && p.windowsDriver === env.SIAAS_RC7_WINDOWS_DRIVER);
  if (!profile) throw new MediaFailure("media-admission", 41);
  return {
    profile: "sdxs-vulkan0-qualification-v1",
    device: "Vulkan0",
    adapter: "Intel Iris Xe",
    apiVersion: profile.api,
    windowsDriver: profile.windowsDriver,
    driverVersion: profile.driver,
    binding,
    backend: windowsBackend.sha,
    model: cpuComponents.model.sha,
    helper,
  };
}
async function verifiedHelper() {
  const path = join(process.cwd(), "scripts", "windows-media-worker.exe");
  if ((await realpath(path)) !== path)
    throw new Error("Untrusted qualification worker.");
  const file = await lstat(path);
  if (!file.isFile() || file.size <= 0 || file.size > 16 * 1024 * 1024)
    throw new Error("Invalid qualification worker.");
  const bytes = await readFile(path);
  if (
    createHash("sha256").update(bytes).digest("hex") !==
    windowsGenerationIdentity(process.env).helper
  )
    throw new Error("Qualification worker checksum mismatch.");
  return bytes;
}
export async function components(profile: string) {
  const has = async (k: keyof typeof cpuComponents) => {
    const info = await lstat(location(profile, k)).catch(() => null);
    return !!info && info.isFile() && info.size === registry()[k].size;
  };
  const qualification =
    windowsQualificationRequested() &&
    (await verifiedHelper().then(
      () => true,
      () => false,
    ));
  return {
    platform:
      qualification || (process.platform === "linux" && process.arch === "x64"),
    qualification,
    backend: await has("backend"),
    model: await has("model"),
  };
}
async function hashCopy(
  source: string,
  dest: string,
  k: keyof typeof cpuComponents,
  signal: AbortSignal,
) {
  const { size, sha } = registry()[k],
    hash = createHash("sha256");
  let count = 0;
  await pipeline(
    createReadStream(source),
    new Transform({
      transform(chunk, _, next) {
        count += chunk.length;
        if (count > size) return next(new Error("Component size mismatch."));
        hash.update(chunk);
        next(null, chunk);
      },
    }),
    createWriteStream(dest, { flags: "wx", mode: 0o400 }),
    { signal },
  );
  if (count !== size || hash.digest("hex") !== sha)
    throw new Error("Component checksum mismatch.");
}
const installing = ((
  process as NodeJS.Process & { siaasMediaInstall?: Set<string> }
).siaasMediaInstall ??= new Set<string>());
async function requireSpace(dir: string, bytes: number) {
  const fs = await statfs(dir);
  if (fs.bavail * fs.bsize < bytes + 64 * 1024 * 1024)
    throw new Error("Insufficient media staging space.");
}
export async function installComponent(
  db: LocalDatabase,
  input: z.infer<typeof componentForm>,
  signal: AbortSignal,
) {
  if (!(await components(db.directory)).platform)
    throw new Error("Unsupported backend build.");
  const profile = db.directory;
  const path = input.path;
  if (!isAbsolute(path) || (await realpath(path)) !== path)
    throw new Error("Select a local regular file.");
  const file = await lstat(path);
  if (!file.isFile() || file.size !== registry()[input.component].size)
    throw new Error("Unexpected component.");
  const root = join(profile, "media-components");
  ensurePrivateDirectory(root);
  if (installing.has(profile))
    throw new Error("Component installation in progress.");
  installing.add(profile);
  let temp: string | undefined;
  try {
    await requireSpace(root, file.size);
    temp = claimMediaStaging(db);
    const staged = join(temp, "verified");
    await hashCopy(path, staged, input.component, signal);
    await rename(staged, location(profile, input.component));
  } finally {
    try {
      if (temp) await rm(temp, { recursive: true, force: true });
    } finally {
      installing.delete(profile);
    }
  }
}
export function verifyVulkanPlacement(log: string) {
  // Pinned ggml_backend_sched_print_assignments and SD's segmented runner logs.
  const splits = log.match(/## SPLIT #[^\r\n]*/g) ?? [];
  const buffers = log.match(/compute buffer size:[^\r\n]*/g) ?? [];
  const params = log.match(/total params memory size =[^\r\n]*/g) ?? [];
  const weights = params[0]?.match(
    /RAM 0\.00MB\): text_encoders (\d+\.\d+)MB\(VRAM\), diffusion_model (\d+\.\d+)MB\(VRAM\), vae (\d+\.\d+)MB\(VRAM\)/,
  );
  if (
    // A scheduled workspace records its CPU backend even at zero bytes. A direct
    // graph has no splits; the pinned runner emits its positive per-stage peak after compute.
    splits.some((line) => !/^## SPLIT #\d+: Vulkan0 # \d+ inputs/.test(line)) ||
    !buffers.length ||
    buffers.some(
      (line) =>
        !/^compute buffer size: \d+\.\d+ MB\(VRAM\) on Vulkan0 \(peak across /.test(
          line,
        ),
    ) ||
    !["clip", "unet", "taesd"].every((name) =>
      new RegExp("\\b" + name + " compute buffer size: (?!0+(?:\\.0+)? )\\d+\\.\\d+ MB\\(VRAM\\) on Vulkan0 \\(peak across [1-9]\\d* segments?\\)").test(log),
    ) ||
    params.length !== 1 ||
    !weights ||
    weights.slice(1).some((size) => Number(size) <= 0)
  )
    throw new Error("Vulkan placement could not be verified.");
}
export type QualificationMetrics = {
  peakJobCommitBytes: number;
  wallMs: number;
};
async function runQualification(
  dir: string,
  seed: number,
  signal: AbortSignal,
) {
  const system = process.env.SystemRoot;
  const { binding, windowsDriver, backend } = windowsGenerationIdentity(process.env);
  if (!system || !isAbsolute(system) || !binding || !windowsDriver)
    throw new MediaFailure("media-launch");
  signal.throwIfAborted();
  return new Promise<QualificationMetrics>((resolve, reject) => {
    const child = spawn(join(dir, "windows-media-worker.exe"), [String(seed)], {
      cwd: dir,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        NODE_ENV: "production",
        SystemRoot: system,
        GGML_SCHED_DEBUG: "1",
        SIAAS_RC7_VK_BINDING: binding,
        SIAAS_RC7_WINDOWS_DRIVER: windowsDriver,
        SIAAS_RC7_BACKEND_SHA256: backend,
        SIAAS_RC7_VULKAN_QUALIFICATION: "1",
      },
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let length = 0;
    let failure: MediaReason | undefined;
    function cancel() {
      failure ??= signal.aborted ? (signal.reason instanceof MediaFailure ? signal.reason.reason : signal.reason?.name === "TimeoutError" ? "media-timeout" : "media-cancelled") : "media-worker";
      child.stdin.destroy();
      child.kill("SIGKILL");
    }
    // Backend writes scheduler assignments to stderr. Keep a short tail per pipe
    // so an assignment split across two reads still stops a foreign backend.
    const tails = new Map<Buffer[], string>();
    function append(chunk: Buffer, dest: Buffer[]) {
      if (failure) {
        // A numeric backend receipt may arrive while cancellation is settling.
        // Retain bounded stderr only; never resume output processing.
        if (dest === stderr && length + chunk.length <= 4 * 1024 * 1024) {
          length += chunk.length;
          dest.push(chunk);
        }
        return;
      }
      const window = (tails.get(dest) ?? "") + chunk.toString("latin1");
      if (/## SPLIT #\d+: (?!Vulkan0 #)[^\r\n#]+ #/.test(window)) {
        failure = "media-foreign-placement";
        cancel();
        return;
      }
      tails.set(dest, window.slice(-128));
      length += chunk.length;
      if (length > 4 * 1024 * 1024) { failure = "media-log-limit"; cancel(); }
      else dest.push(chunk);
    }
    child.stdout.on("data", (chunk) => append(chunk, stdout));
    child.stderr.on("data", (chunk) => append(chunk, stderr));
    child.stdin.on("error", cancel);
    child.on("error", () => {
      failure = "media-launch";
    });
    child.once("close", (code) => {
      signal.removeEventListener("abort", cancel);
      if (failure) return reject(new MediaFailure(failure, code ?? undefined, classifyWorker(code, Buffer.concat(stderr).toString()).backendExit));
      if (code !== 0) return reject(classifyWorker(code, Buffer.concat(stderr).toString()));
      const output = Buffer.concat(stdout).toString();
      const last = output.trimEnd().split(/\r?\n/).at(-1);
      if (!last?.startsWith("SIAAS_WORKER_METRICS "))
        return reject(new MediaFailure("media-evidence"));
      try {
        const m = JSON.parse(last.slice("SIAAS_WORKER_METRICS ".length));
        if (
          m.width !== 256 ||
          m.height !== 256 ||
          !Number.isSafeInteger(m.peakJobCommitBytes) ||
          m.peakJobCommitBytes <= 0 ||
          m.peakJobCommitBytes > 4831838208 ||
          !Number.isSafeInteger(m.wallMs) ||
          m.wallMs <= 0 ||
          m.wallMs > 90000
        )
          throw new Error();
        verifyVulkanPlacement(output + "\n" + Buffer.concat(stderr).toString());
        resolve({ peakJobCommitBytes: m.peakJobCommitBytes, wallMs: m.wallMs });
      } catch {
        reject(new MediaFailure("media-evidence"));
      }
    });
    signal.addEventListener("abort", cancel, { once: true });
    if (signal.aborted) cancel();
  });
}
export async function generateImage(
  profile: string,
  dir: string,
  prompt: string,
  seed: number,
  width: number,
  threads: number,
  signal: AbortSignal,
  revalidate: () => void,
) {
  // Private staging and fixed pins also protect jobs resumed after local configuration edits.
  const qualification = windowsQualificationRequested();
  if (qualification) {
    if (width !== 256)
      throw new Error("Qualification requires a 256 pixel image.");
    await mediaPhase("media-helper", async () => writeFile(
      join(dir, "windows-media-worker.exe"),
      await mediaPhase("media-helper", verifiedHelper, signal),
      { flag: "wx", signal },
    ), signal);
  }
  const stage = <T>(phase: MediaReason, action: () => Promise<T>) =>
    qualification ? mediaPhase(phase, action, signal) : action();
  if (qualification && freemem() < 2 * 1024 ** 3) throw new MediaFailure("media-admission");
  if (freemem() < 2 * 1024 ** 3)
    throw new Error("Insufficient available memory.");
  await stage("media-admission", () => requireSpace(dir, cpuComponents.model.size + 200 * 1024 * 1024));
  const binary = join(dir, "backend.zip");
  await stage("media-backend-copy", () => hashCopy(location(profile, "backend"), binary, "backend", signal));
  await stage("media-zip", async () => {
  const zip = await fromBufferPromise(await readFile(binary), {
    lazyEntries: true,
    strictFileNames: true,
    validateEntrySizes: true,
  });
  try {
    for await (const entry of zip.eachEntry()) {
      if (
        qualification
          ? !/^(?:sd-cli\.exe|[a-zA-Z0-9._-]+\.dll)$/.test(entry.fileName)
          : !/^(?:sd-cli|lib[A-Za-z0-9.-]+\.so(?:\.[0-9.]+)?)$/.test(
              entry.fileName,
            )
      )
        continue;
      const dest = join(dir, entry.fileName);
      await pipeline(
        await zip.openReadStreamPromise(entry),
        createWriteStream(dest, {
          flags: "wx",
          mode: entry.fileName === "sd-cli" ? 0o500 : 0o400,
        }),
        { signal },
      );
    }
  } finally {
    zip.close();
  }
  });
  const model = join(dir, "model.gguf");
  await stage("media-model-copy", () => hashCopy(location(profile, "model"), model, "model", signal));
  await stage("media-staging", () => writeFile(join(dir, "prompt.txt"), prompt, { flag: "wx", mode: 0o600, signal }));
  revalidate();
  let metrics: QualificationMetrics | undefined;
  try {
    if (qualification) metrics = await runQualification(dir, seed, signal);
    else
      await promisify(execFile)(
        guardedWorker,
        workerArgs("sdxsCpu", join(dir, "sd-cli"), [
          "-m",
          model,
          "--prompt-file",
          "prompt.txt",
          "--steps",
          "1",
          "--cfg-scale",
          "1",
          "--backend",
          "cpu",
          "--params-backend",
          "cpu",
          "--auto-fit",
          "off",
          "--disable-image-metadata",
          "-t",
          String(threads),
          "-W",
          String(width),
          "-H",
          String(width),
          "--seed",
          String(seed),
          "-o",
          "result.png",
        ]),
        {
          cwd: dir,
          env: { LANG: "C", NODE_ENV: "production", HOME: dir },
          signal,
          killSignal: "SIGKILL",
          maxBuffer: 65536,
        },
      );
  } catch (error) {
    if (qualification && error instanceof MediaFailure) throw error;
    if (qualification) throw new MediaFailure("media-launch");
    throw new Error("Image generation failed or was cancelled.");
  }
  const size = (await stage("media-decode", () => stat(join(dir, "result.png")))).size;
  if (!size || size > 4 * 1024 * 1024)
    throw qualification ? new MediaFailure("media-decode") : new Error("Unexpected generated file.");
  return {
    bytes: await stage("media-decode", () => readFile(join(dir, "result.png"), { signal })),
    metrics,
  };
}
