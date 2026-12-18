import {readFileSync} from "node:fs"
import {fileURLToPath} from "node:url"

// The upstream light theme sets color-scheme on :root. A widget must leave
// that choice to the lesson, including when its CSS loads after the theme.
export function shoelaceTheme() {
  const path = new URL(import.meta.resolve("@shoelace-style/shoelace/dist/themes/light.css"))
  const read = relative => readFileSync(fileURLToPath(new URL(relative, path)), "utf8")
  const light = read("light.css").replace(/^  color-scheme: light;\r?\n/m, "")
  const dark = read("dark.css")
  const license = read("../../LICENSE.md").trim()
  const properties = text => new Map(Array.from(text.matchAll(/^  (--sl-[\w-]+): ([^;]+);/gm), ([, k, v]) => [k, v]))
  const overrides = []
  const night = properties(dark)
  for(const [key, value] of properties(light)) {
    const other = night.get(key)
    if(!other) throw new Error(`Missing dark value for ${key}`)
    if(value === other) continue
    // A shadow's offsets stay constant. Only its final color can use light-dark().
    const prefix = key.startsWith("--sl-shadow-") ? value.slice(0, value.indexOf("hsl(")) : ""
    if(!other.startsWith(prefix)) throw new Error(`Mismatched shadow offsets for ${key}`)
    overrides.push(`    ${key}: ${prefix}light-dark(${value.slice(prefix.length)}, ${other.slice(prefix.length)});`)
  }
  return `/*! Generated from Shoelace themes by scripts/shoelace.mjs.
${license} */
${light.trimEnd()}

@supports (color: light-dark(black, white)) {
  :root, :host {
${overrides.join("\n")}
  }
}
`
}
