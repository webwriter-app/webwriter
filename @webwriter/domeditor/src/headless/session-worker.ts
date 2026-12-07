import {parentPort} from "node:worker_threads"
import {installHappyDomWindow} from "./happy-dom-env"
import type {HeadlessDocumentSession as HeadlessDocumentSessionType} from "./document-session"

type WorkerRequest = {
  id: number
  cmd: "open" | "callTool" | "serialize" | "dispose"
  payload?: Record<string, unknown>
}

const dom = installHappyDomWindow()
// Domeditor core captures module-level document/window references at import time,
// so the isolated happy-dom window must be installed before loading document-session.
const {HeadlessDocumentSession} = await import("./document-session")

let session: HeadlessDocumentSessionType | null = null

const reply = (id: number, body: {ok: true, result?: unknown} | {ok: false, error: string}) => {
  parentPort?.postMessage({id, ...body})
}

parentPort?.on("message", async (request: WorkerRequest) => {
  try {
    if(request.cmd === "open") {
      if(session) session.dispose()
      const payload = request.payload ?? {}
      session = await HeadlessDocumentSession.open({
        html: typeof payload.html === "string" ? payload.html : undefined,
        title: typeof payload.title === "string" ? payload.title : undefined,
        language: typeof payload.language === "string" ? payload.language : undefined,
        layout: payload.layout as "document" | "board" | "canvas" | "slides" | undefined,
        allowPackageInstall: typeof payload.allowPackageInstall === "boolean" ? payload.allowPackageInstall : undefined,
        allowMediaSearch: typeof payload.allowMediaSearch === "boolean" ? payload.allowMediaSearch : undefined,
      })
      reply(request.id, {
        ok: true,
        result: {
          title: session.editor.features.head.title,
          layout: session.editor.getDocumentLayoutState().mode,
          packages: session.editor.features.dependency.installedPackages.map(pkg => ({name: pkg.name, version: pkg.version})),
        },
      })
      return
    }
    if(request.cmd === "callTool") {
      if(!session) throw new Error("No headless document session is open")
      const payload = request.payload ?? {}
      const name = typeof payload.name === "string" ? payload.name : ""
      const args = (payload.arguments && typeof payload.arguments === "object" && !Array.isArray(payload.arguments))
        ? payload.arguments as Record<string, unknown>
        : {}
      const result = await session.callTool(name, args)
      reply(request.id, {ok: true, result})
      return
    }
    if(request.cmd === "serialize") {
      if(!session) throw new Error("No headless document session is open")
      const doc = await session.serialize()
      reply(request.id, {ok: true, result: doc})
      return
    }
    if(request.cmd === "dispose") {
      session?.dispose()
      session = null
      await dom.close()
      reply(request.id, {ok: true})
      return
    }
    reply(request.id, {ok: false, error: `Unknown worker command: ${String(request.cmd)}`})
  }
  catch(error) {
    reply(request.id, {ok: false, error: error instanceof Error ? error.message : String(error)})
  }
})
