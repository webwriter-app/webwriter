// Vitest configuration for the AI evaluations: the editor's test setup, but only `*.eval.ts`,
// one file at a time and with time for real model requests. Run through `node evals/run.mjs`.
import {mergeConfig} from "vite"
import base from "../vite.config.js"

export default async env => mergeConfig(await base(env), {
  test: {
    include: ["evals/**/*.eval.ts"],
    exclude: [],
    testTimeout: 6 * 60 * 60_000,
    hookTimeout: 10 * 60_000,
    fileParallelism: false,
    maxWorkers: 1,
    coverage: {enabled: false},
  },
})
