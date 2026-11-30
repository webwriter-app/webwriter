// A widget package folder on disk as WebWriter loads a local package: through the editor's own
// loadLocalPackage and readLocalPackageFile, with the folder behind the directory interface the
// File System Access API gives the browser.
import {readFile, stat} from "node:fs/promises"
import {join} from "node:path"
import {loadLocalPackage, type LocalPackageDirectory, type LocalPackageFile} from "../../src/local-package"
import type {WebWriterPackage} from "../../src/packages"

/**
 * The folder as a LocalPackageDirectory. The evaluations never run widget code, so a script or
 * stylesheet the package has not built yet stands in as an empty file: members stay available
 * without a build, while every documentation file is read for real.
 */
export function folderDirectory(root: string): LocalPackageDirectory {
  const directory = (path: string): LocalPackageDirectory => ({
    async getFileHandle(name: string) {
      const file = join(root, path, name)
      const info = await stat(file).catch(() => undefined)
      if(info?.isFile()) return {getFile: async (): Promise<LocalPackageFile> => ({size: info.size, text: () => readFile(file, "utf8")})}
      if(!info && /\.(?:m?js|css)$/i.test(name)) return {getFile: async (): Promise<LocalPackageFile> => ({size: 0, text: async () => ""})}
      throw new DOMException(`${join(path, name)} is not a file`, "NotFoundError")
    },
    async getDirectoryHandle(name: string) {
      const info = await stat(join(root, path, name)).catch(() => undefined)
      // A missing build folder is a folder of empty bundles, as above.
      if(info && !info.isDirectory()) throw new DOMException(`${join(path, name)} is not a folder`, "TypeMismatchError")
      return directory(join(path, name))
    },
  })
  return directory("")
}

export type LoadedPackage = {pkg: WebWriterPackage, directory: LocalPackageDirectory, root: string, tags: string[]}

/** The package in a folder, its widget tags, and a resource URL scheme only the evaluations read. */
export async function loadFolderPackage(root: string, locale = "en"): Promise<LoadedPackage> {
  const directory = folderDirectory(root)
  const {package: pkg, warnings} = await loadLocalPackage(directory, {urlFor: path => `eval-package:${path}`, locale})
  if(!pkg) throw new Error(`The package in ${root} could not be loaded: ${warnings.map(warning => warning.message).join("; ")}`)
  const tags = pkg.members.flatMap(member => member.kind === "widget" && member.tagName ? [member.tagName] : [])
  return {pkg, directory, root, tags}
}

/** The text of a member's snippet file, from its `eval-package:` URL. */
export const snippetPath = (url: string) => url.replace(/^eval-package:/, "")
