import {buildRuntime} from "../../runtime/build.mjs"

const id = "virtual:layout-runtime-bundles"

/** Give the editor the same release assets used by standalone exports. */
export function minifiedReaderSourcePlugin() {
  return {
    name: "reader-runtime-sources",
    resolveId(source) { if(source === id) return `\0${id}` },
    async load(source) {
      if(source !== `\0${id}`) return
      const {name, version, snapshotLoader, distributionInsertSource, themes, stylesheets,
        assets: {"canvas-snapshot": snapshot, "distribution-insert": insert, ...assets}} =
        await buildRuntime(file => this.addWatchFile(file))
      const themeIntegrity = Object.fromEntries(Object.entries(themes).map(([name, {integrity}]) => [name, integrity]))
      return `export default ${JSON.stringify({name, version, snapshotLoader, snapshotIntegrity: snapshot.integrity,
        distributionInsertSource, distributionInsertIntegrity: insert.integrity, assets, themeIntegrity, stylesheets})}`
    },
  }
}
