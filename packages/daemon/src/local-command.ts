import { spawn } from "node:child_process";

export const LOCAL_OUTPUT_TAIL = 2000;

export interface LocalCommandResult {
  code: number | null;
  output: string;
  timedOut: boolean;
}

export function runLocalCommand(command: string, cwd: string, timeoutMs: number, signal?: AbortSignal): Promise<LocalCommandResult> {
  return new Promise((resolve, reject) => {
    const child = spawn("/bin/zsh", ["-fc", command], { cwd, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    let timedOut = false;
    const collect = (chunk: string) => {
      output = (output + chunk).slice(-LOCAL_OUTPUT_TAIL);
    };
    child.stdout.setEncoding("utf8").on("data", collect);
    child.stderr.setEncoding("utf8").on("data", collect);

    const stop = () => {
      if (child.pid !== undefined) {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          // The process group may have already exited.
        }
      }
      child.stdout.destroy();
      child.stderr.destroy();
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, timeoutMs);
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
    };
    child.once("error", (error) => {
      cleanup();
      reject(error);
    });
    child.once("close", (code) => {
      cleanup();
      resolve({ code: timedOut || signal?.aborted ? null : code, output, timedOut });
    });
    signal?.addEventListener("abort", stop, { once: true });
    if (signal?.aborted) stop();
  });
}
