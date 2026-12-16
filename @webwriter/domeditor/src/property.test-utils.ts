import {env} from "node:process"

// Each generated editor trace can run dozens of complete selection updates.
// For larger FC_RUNS budgets, leave the timeout to Vitest's --testTimeout.
export const editorTrace = env.FC_RUNS ? {} : {timeout: 30_000}

/** Use a fixed CI seed. Replay a shrunk failure with FC_SEED and FC_PATH
 * on the individual Vitest case, or expand the budget with FC_RUNS. */
export function propertyOptions(defaultRuns: number) {
  const numRuns = Number(env.FC_RUNS ?? defaultRuns)
  const seed = Number(env.FC_SEED ?? 0x574542)
  if(!Number.isSafeInteger(numRuns) || numRuns < 1) throw new RangeError("FC_RUNS must be a positive integer")
  if(!Number.isSafeInteger(seed)) throw new RangeError("FC_SEED must be an integer")
  return {numRuns, seed, path: env.FC_PATH ?? ""}
}
