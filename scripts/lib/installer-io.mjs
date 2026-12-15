import { renameSync } from "node:fs";
const delayWord = new Int32Array(new SharedArrayBuffer(4));

// One initial attempt plus six waits, 6.3 s of scheduled delay at most.
export function move(from, to, check, report) {
  for (let attempt = 0; ; attempt++) {
    check();
    try {
      renameSync(from, to);
      return;
    } catch (error) {
      if (
        !["EPERM", "EACCES", "EBUSY", "ETXTBSY", "EINTR"].includes(error.code)
      )
        throw error;
      if (attempt === 6)
        throw Error(
          `${error.code} after 7 rename attempts. Close programs using the installation folder, check access and security events, then rerun the same verified installer. Preserve files and security settings.`,
          { cause: error },
        );
      const delay = 100 * 2 ** attempt;
      report?.("retry", `${error.code}. Retrying rename in ${delay} ms.`);
      Atomics.wait(delayWord, 0, 0, delay);
    }
  }
}
