import { dataDirectory } from "../src/lib/local/database";
import { headless } from "../src/lib/local/inbound/runtime";

// Local lifecycle messages only. The supervisor owns the IPC channel.
// No bind, credential, policy or profile overrides on the command line.
async function main() {
  if (process.argv.length !== 2 || process.env.VERCEL === "1") throw Error();
  const service = await headless(dataDirectory());
  function report() {
    const status = service.status();
    if (process.connected) process.send?.(status);
    else console.log(JSON.stringify(status));
  }
  const stop = async () => {
    await service.close();
    if (process.connected) process.disconnect?.();
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  process.on("message", async (m) => {
    if (m === "stop") return stop();
    if (m === "restart")
      try {
        await service.restart();
      } catch {
        await stop();
        process.exitCode = 1;
        return;
      }
    if (m === "status" || m === "restart") report();
  });
  report();
}
main().catch(() => {
  console.error("Personal headless runtime unavailable");
  process.exitCode = 1;
  if (process.connected) process.disconnect?.();
});
