/** pdf.js's worker module, loaded into pdf-text-worker.ts so that pdf.js parses in that thread. */
declare module "pdfjs-dist/build/pdf.worker.mjs" {
  export const WorkerMessageHandler: unknown
}

/** pdf.js's builds for older runtimes, which the evaluations load in Node. */
declare module "pdfjs-dist/legacy/build/pdf.worker.mjs" {
  export const WorkerMessageHandler: unknown
}
