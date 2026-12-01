/**
 * The stable address other pages import WebWriter's editor from
 * (src/embed-entry.ts): `<WebWriter>/embed/dom-editor.js`. A build writes the
 * entry there unhashed, its exports (`ready`) kept; the development server
 * answers it with a module that re-exports the source entry.
 */
export const embedModuleName = "embed/dom-editor"

/** Build output names: the embed entry keeps its stable name, every other entry is hashed. */
export const entryFileNames = chunk => chunk.name === embedModuleName ? `${embedModuleName}.js` : "assets/[name]-[hash].js"

export function embedModulePlugin({entry = "src/embed-entry.ts"} = {}) {
  let base = "/"
  return {
    name: "embed-module",
    // An app build drops its entries' exports (Vite: preserveEntrySignatures false), and with
    // them the embed entry's `ready`: a page would then create <dom-editor> before it exists.
    // Entries keep the exports they have; the HTML entries have none.
    config() { return {build: {rollupOptions: {preserveEntrySignatures: "exports-only"}}} },
    configResolved(config) { base = config.base },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if(new URL(request.url ?? "/", "http://localhost").pathname !== `${base}${embedModuleName}.js`) return next()
        response.setHeader("Content-Type", "text/javascript; charset=utf-8")
        response.setHeader("Cache-Control", "no-cache")
        response.setHeader("Access-Control-Allow-Origin", "*")
        response.end(`export * from ${JSON.stringify(`${base}${entry}`)}\n`)
      })
    },
  }
}
