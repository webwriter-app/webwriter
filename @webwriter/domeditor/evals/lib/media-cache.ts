// Recorded answers of the media search services, so that evaluations do not hit their rate limits
// (Openverse allows 100 anonymous requests a minute and 1,000 a day). The first request for an address
// goes out live and is saved; later ones replay the saved answer.
import {createHash} from "node:crypto"
import {mkdir, readFile, writeFile} from "node:fs/promises"
import {join} from "node:path"

const recordedHosts = new Set(["api.openverse.org", "commons.wikimedia.org"])

type Recording = {url: string, status: number, contentType: string, body: string}

/** A fetch that replays recorded answers of the media search hosts and records new ones; other requests go out unchanged. */
export function recordedFetch(live: typeof globalThis.fetch, directory = "evals/cases/media-cache"): typeof globalThis.fetch {
  return async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
    const host = new URL(url).hostname
    if(!recordedHosts.has(host) || (init?.method ?? "GET").toUpperCase() !== "GET") return live(input, init)
    const file = join(directory, `${host}-${createHash("sha256").update(url).digest("hex").slice(0, 16)}.json`)
    const saved = await readFile(file, "utf8").then(text => JSON.parse(text) as Recording, () => undefined)
    if(saved) return new Response(saved.body, {status: saved.status, headers: {"content-type": saved.contentType}})
    const response = await live(input, init)
    const body = await response.text()
    // Rate limits and server errors are not worth replaying.
    if(response.ok) {
      await mkdir(directory, {recursive: true})
      await writeFile(file, JSON.stringify({url, status: response.status, contentType: response.headers.get("content-type") ?? "application/json", body} satisfies Recording, undefined, 2))
    }
    return new Response(body, {status: response.status, headers: {"content-type": response.headers.get("content-type") ?? "application/json"}})
  }
}
