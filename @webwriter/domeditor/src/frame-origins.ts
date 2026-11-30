import {runtimeSetting} from "./runtime-config"

/** The editor and preview run on a distinct origin so script and same-origin
 * sandbox permissions cannot give them access to the application window. */
const configuredOrigin = (value: string | undefined, name: string) => {
  if(!value) return null
  const url = new URL(value)
  if(!["http:", "https:"].includes(url.protocol) || url.href !== `${url.origin}/`) {
    throw new Error(`${name} must be an HTTP(S) origin without a path`)
  }
  return url.origin
}

export const pairedLoopbackOrigin = (location: Pick<Location, "protocol" | "hostname" | "port">) => {
  const hostname = location.hostname === "localhost" ? "127.0.0.1"
    : location.hostname === "127.0.0.1" ? "localhost" : null
  return hostname ? `${location.protocol}//${hostname}${location.port ? `:${location.port}` : ""}` : null
}

type AppLocation = Pick<Location, "protocol" | "hostname" | "port" | "origin">

/** WebWriter's own application, when another page embeds `<dom-editor>` (embed-entry.ts). */
let embeddedApp: AppLocation | null = null

/**
 * Embedding: the editor frames stay on WebWriter's editor origin, derived from
 * WebWriter's application origin rather than from the page that embeds it.
 */
export function embedFromApp(appUrl: string) {
  const configured = configuredOrigin(runtimeSetting("appOrigin", import.meta.env.VITE_APP_ORIGIN), "APP_ORIGIN/VITE_APP_ORIGIN")
  const url = new URL(configured ?? appUrl)
  // In loopback development the application is 127.0.0.1 and localhost serves its frames (editorHostOrigin).
  if(!configured && url.hostname === "localhost") url.hostname = "127.0.0.1"
  const {protocol, hostname, port, origin} = url
  embeddedApp = {protocol, hostname, port, origin}
}

export function editorFrameOrigin(location: AppLocation = embeddedApp ?? window.location) {
  const origin = configuredOrigin(runtimeSetting("editorOrigin", import.meta.env.VITE_EDITOR_ORIGIN), "EDITOR_ORIGIN/VITE_EDITOR_ORIGIN")
    ?? pairedLoopbackOrigin(location)
  if(!origin || origin === location.origin || embeddedApp && origin === globalThis.location?.origin) {
    throw new Error("Configure EDITOR_ORIGIN (runtime) or VITE_EDITOR_ORIGIN (build) as a separate origin for editor frames")
  }
  return origin
}

/**
 * The page embedding `<dom-editor>` that an editor frame serves, named by the
 * frame's `host` parameter. Only the edumix this WebWriter is configured for
 * (EDUMIX_URL) may embed it; the frame then talks to that origin alone.
 */
export function embeddingHostOrigin(location: Pick<Location, "href" | "origin">) {
  const requested = location.href ? new URL(location.href).searchParams.get("host") : null
  if(!requested) return null
  let allowed: string
  try { allowed = new URL(runtimeSetting("edumixURL", import.meta.env.VITE_EDUMIX_URL) || "https://edumix.eu").origin }
  catch { return null }
  return requested === allowed && allowed !== location.origin ? allowed : null
}

export function editorHostOrigin(location: Location = window.location) {
  const embedder = embeddingHostOrigin(location)
  if(embedder) return embedder
  const origin = configuredOrigin(runtimeSetting("appOrigin", import.meta.env.VITE_APP_ORIGIN), "APP_ORIGIN/VITE_APP_ORIGIN")
    // The default application is 127.0.0.1. Reversing the pair on that
    // origin would let a content window bootstrap a document on the app.
    ?? (location.hostname === "localhost" ? pairedLoopbackOrigin(location) : null)
  if(!origin || origin === location.origin) throw new Error("Configure APP_ORIGIN (runtime) or VITE_APP_ORIGIN (build) as the application origin for editor frames")
  return origin
}
