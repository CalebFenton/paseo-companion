import { errorMessage, joinParts } from "../../shared/format";

type Job = "sample" | "history" | "filesystems" | "processes";

/** Each job's last failure, until it next succeeds, so one job's success does not hide another's failure. */
export function createFailures() {
  const failures: Record<Job, string | null> = {
    sample: null,
    history: null,
    filesystems: null,
    processes: null,
  };
  return {
    attempt: async (job: Job, run: () => Promise<void>) => {
      try {
        await run();
        failures[job] = null;
      } catch (failure) {
        const message = errorMessage(failure);
        // Once per distinct failure, not every tick.
        if (message !== failures[job]) console.error(`System monitor: ${job} failed`, failure);
        failures[job] = message;
      }
    },
    clear: (job: Job) => {
      failures[job] = null;
    },
    /** Every job's current failure, joined; null when none has one. */
    message: (): string | null => {
      const error = joinParts(Object.values(failures));
      return error === "" ? null : error;
    },
  };
}

export type Failures = ReturnType<typeof createFailures>;

/** Jobs record their own failures through `attempt`, so one that escapes is a bug. */
export function unexpected(error: unknown): void {
  console.error("System monitor: unexpected failure", error);
}
