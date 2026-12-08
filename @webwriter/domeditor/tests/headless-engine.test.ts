// @vitest-environment happy-dom
import {afterEach, describe, expect, it} from "vitest"
import {resolve} from "node:path"
import {existsSync} from "node:fs"
import {request as nodeHttpRequest} from "node:http"
import {pathToFileURL} from "node:url"
import {HeadlessDocumentSession} from "../src/headless/document-session"
import {createHeadlessServer} from "../src/headless/server"
import type {WebWriterPackage} from "../src/packages"

const projectRoot = process.cwd()

async function httpJson<T = unknown>(
  url: string,
  options: {method?: string, headers?: Record<string, string>, body?: string} = {},
): Promise<{status: number, body: T}> {
  return new Promise((resolvePromise, rejectPromise) => {
    const req = nodeHttpRequest(url, {method: options.method ?? "GET", headers: options.headers}, res => {
      const chunks: Buffer[] = []
      res.on("data", chunk => chunks.push(chunk as Buffer))
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8")
        resolvePromise({status: res.statusCode ?? 0, body: (text ? JSON.parse(text) : null) as T})
      })
    })
    req.on("error", rejectPromise)
    if(options.body !== undefined) req.write(options.body)
    req.end()
  })
}

function mockQuizRegistry() {
  const pkg: WebWriterPackage = {
    name: "@webwriter/quiz",
    version: "1.2.0",
    label: "Quiz",
    description: "Interactive quiz exercises",
    authors: ["Test"],
    license: "MIT",
    keywords: ["webwriter-widget", "quiz"],
    links: {},
    members: [
      {
        id: "@webwriter/quiz/widgets/webwriter-quiz",
        packageName: "@webwriter/quiz",
        packageVersion: "1.2.0",
        exportName: "./widgets/webwriter-quiz",
        kind: "widget",
        label: "Quiz",
        insertable: true,
        tagName: "webwriter-quiz",
        scriptUrl: "https://cdn.jsdelivr.net/npm/@webwriter/quiz@1.2.0/dist/quiz.js",
      },
    ],
    scripts: ["https://cdn.jsdelivr.net/npm/@webwriter/quiz@1.2.0/dist/quiz.js"],
    styles: [],
    manifest: {
      name: "@webwriter/quiz",
      version: "1.2.0",
      customElements: "./custom-elements.json",
      exports: {"./widgets/webwriter-quiz": "./dist/quiz.js"},
    },
  }

  const fakeManifest = {
    schemaVersion: "1.0.0",
    modules: [
      {
        kind: "javascript-module",
        path: "dist/quiz.js",
        exports: [
          {
            kind: "custom-element-definition",
            name: "webwriter-quiz",
            declaration: {name: "WebwriterQuiz"},
          },
        ],
        declarations: [
          {
            kind: "class",
            name: "WebwriterQuiz",
            description: "Multiple-choice quiz widget",
            attributes: [
              {name: "mode", type: {text: '"exam" | "practice"'}, description: "Quiz feedback mode", default: '"practice"'},
            ],
            slots: [{name: "", description: "Question items"}],
          },
        ],
      },
    ],
  }

  const registry = {
    async search() {
      return [pkg]
    },
    async getPackage() {
      return pkg
    },
    async getLatestPackage() {
      return pkg
    },
    async readCustomElementsManifest() {
      return fakeManifest
    },
    async readPackageReadme() {
      return {
        source: "published" as const,
        packageName: pkg.name,
        version: pkg.version,
        status: "available" as const,
        path: "README.md",
        markdown: "## `WebwriterQuiz` (`<webwriter-quiz>`)\nMultiple-choice quiz.\n",
        startLine: 1,
        endLine: 2,
        totalLines: 2,
        truncated: false,
      }
    },
    async fetchSnippet() {
      return "<webwriter-quiz mode=\"practice\"></webwriter-quiz>"
    },
  }

  const resolveDependencies = async () => ({
    entries: pkg.scripts,
    map: {
      imports: {
        lit: "https://cdn.jsdelivr.net/npm/lit@3.3.2/index.js",
      },
    },
  })

  return {pkg, registry, resolveDependencies}
}

describe("HeadlessDocumentSession", () => {
  const sessions: HeadlessDocumentSession[] = []

  afterEach(() => {
    while(sessions.length) sessions.pop()?.dispose()
    document.head.replaceChildren()
    document.body.replaceChildren()
    document.body.removeAttribute("class")
    document.body.removeAttribute("style")
  })

  it.each(["document", "board", "canvas", "slides"] as const)("preflights the %s reference body example", async mode => {
    const session = await HeadlessDocumentSession.open({language: "en"})
    sessions.push(session)
    const read = await session.callTool("read_current_document", {mode: "html"}) as {target: string}
    const reference = await session.callTool("read_editor_capabilities", {topic: "schema", query: `layout:${mode}`}) as {
      entries: {exampleBodyHTML: string}[]
    }
    expect(reference.entries).toHaveLength(1)
    const result = await session.callTool("check_document_change", {summary: `Create a ${mode} example`, operations: [{
      type: "replace_document", target: read.target, rewrite: true, layout: mode, html: reference.entries[0].exampleBodyHTML,
    }]}) as {status: string, diagnostics?: unknown}
    expect(result, JSON.stringify(result.diagnostics)).toMatchObject({status: "checked"})
  })

  it("reads capabilities, inspects, and applies targeted DOM edits", async () => {
    const session = await HeadlessDocumentSession.open({title: "Bruchrechnung", language: "de"})
    sessions.push(session)

    const caps = await session.callTool("read_editor_capabilities", {topic: "overview"}) as Record<string, unknown>
    expect(caps.proposalTool).toBe("queue_document_change")

    const boundary = await session.callTool("read_current_document", {mode: "boundary"}) as {target: string}
    expect(boundary.target).toBeTruthy()

    const applied = await session.callTool("apply_document_change", {
      summary: "Add introduction and exercise list",
      operations: [
        {
          type: "insert_html",
          target: boundary.target,
          position: "append",
          html: "<h1>Bruchrechnung</h1><p>Erweiterung und Kürzen von Brüchen.</p><ul><li>Aufgabe 1</li></ul>",
        },
      ],
    }) as {status: string, title: string}
    expect(applied.status).toBe("applied")

    const inspected = await session.callTool("inspect_elements", {text: "Erweiterung"}) as {
      elements: {target: string, html: string}[]
    }
    expect(inspected.elements.length).toBeGreaterThan(0)
    const pTarget = inspected.elements[0].target

    await session.callTool("apply_document_change", {
      summary: "Update paragraph text",
      operations: [{type: "set_text", target: pTarget, text: "Wir kürzen Brüche mit dem größten gemeinsamen Teiler."}],
    })

    const serialized = await session.serialize()
    expect(serialized.layout).toBe("document")
    expect(serialized.title).toBe("Bruchrechnung")
    expect(serialized.html).toContain(">Bruchrechnung</h1>")
    expect(serialized.html).toContain("Wir kürzen Brüche mit dem größten gemeinsamen Teiler.")
  })

  it("rejects disallowed scripts, generic wrappers, and unsupported styles", async () => {
    const session = await HeadlessDocumentSession.open({language: "de"})
    sessions.push(session)
    const boundary = await session.callTool("read_current_document", {mode: "boundary"}) as {target: string}

    await expect(session.callTool("apply_document_change", {
      summary: "Unsafe script",
      operations: [{type: "insert_html", target: boundary.target, position: "append", html: "<p>Hi</p><script>alert(1)</script>"}],
    })).rejects.toThrow(/unsupported active content/i)

    await expect(session.callTool("check_document_change", {
      summary: "Generic wrapper",
      operations: [{type: "insert_html", target: boundary.target, position: "append", html: "<div class=\"card\"><p>Wrapped</p></div>"}],
    })).resolves.toMatchObject({status: "invalid", diagnostics: [expect.objectContaining({message: expect.stringMatching(/generic section, div, article/i)})]})
  })

  it("supports native slides layout and portable serialization", async () => {
    const session = await HeadlessDocumentSession.open({language: "de"})
    sessions.push(session)
    const docRead = await session.callTool("read_current_document", {mode: "html"}) as {target: string}

    const schema = await session.callTool("read_editor_capabilities", {topic: "schema", query: "layout:slides"}) as {
      entries: {proposalExample: Record<string, unknown>}[]
    }
    const exampleCheck = await session.callTool("check_document_change", {summary: "Create example slides", operations: [
      {...schema.entries[0].proposalExample, target: docRead.target},
    ]}) as {status: string}
    expect(exampleCheck.status).toBe("checked")

    const res = await session.callTool("apply_document_change", {
      summary: "Convert to slides layout",
      operations: [
        {
          type: "replace_document",
          target: docRead.target,
          rewrite: true,
          layout: "slides",
          slides: [
            `<h1 style="left:64px;top:64px;width:1152px">Folie 1</h1><p style="left:64px;top:160px;width:900px">Einstieg</p>`,
            `<h1 style="left:64px;top:64px;width:1152px">Folie 2</h1><p style="left:64px;top:160px;width:900px">Fortsetzung</p>`,
          ],
        },
        {
          type: "set_document_title",
          target: docRead.target,
          text: "Präsentation",
        },
      ],
    }) as {layout: string, title: string}

    expect(res.layout).toBe("slides")
    expect(res.title).toBe("Präsentation")
    const serialized = await session.serialize()
    expect(serialized.layout).toBe("slides")
    expect(serialized.html).toContain("class=\"ww-slides\"")
    expect(serialized.html).toContain("<title>Präsentation</title>")
    const saved = new DOMParser().parseFromString(serialized.html, "text/html")
    const slides = Array.from(saved.querySelectorAll<HTMLElement>(".ww-slides-viewport > section.ww-slide"))
    const links = Array.from(saved.querySelectorAll<HTMLAnchorElement>(".ww-slides-navigation > a"))
    expect(slides.map(slide => slide.querySelector("h1")?.textContent)).toEqual(["Folie 1", "Folie 2"])
    expect(links.map(link => link.getAttribute("href"))).toEqual(slides.map(slide => `#${slide.id}`))
  })

  it("tokenizes and restores inline data: images across edits", async () => {
    const largeDataUrl = `data:image/png;base64,${"A".repeat(400)}`
    const sourceHtml = `<!doctype html><html lang="de"><head><title>Bildmaterial</title></head><body><picture><img src="${largeDataUrl}" alt="Zellmodell"></picture><p>Beschreibung</p></body></html>`
    const session = await HeadlessDocumentSession.open({html: sourceHtml})
    sessions.push(session)

    const current = await session.callTool("read_current_document", {mode: "html"}) as {html: string}
    expect(current.html).toContain("ww-asset:img-1")
    expect(current.html).not.toContain("A".repeat(50))

    const inspected = await session.callTool("inspect_elements", {text: "Beschreibung"}) as {
      elements: {target: string}[]
    }
    await session.callTool("apply_document_change", {
      summary: "Add follow-up question",
      operations: [{type: "insert_html", target: inspected.elements[0].target, position: "after", html: "<p>Beschrifte die Organellen.</p>"}],
    })

    const serialized = await session.serialize()
    expect(serialized.html).toContain(largeDataUrl)
    expect(serialized.html).not.toContain("ww-asset:img-1")
    expect(serialized.html).toContain("Beschrifte die Organellen.")
  })

  it("runs the full widget lifecycle from list_widgets to portable export", async () => {
    const {registry, resolveDependencies} = mockQuizRegistry()
    const session = await HeadlessDocumentSession.open({
      title: "Quiz-Arbeitsblatt",
      language: "de",
      registry: registry as never,
      resolveDependencies,
    })
    sessions.push(session)

    const boundary = await session.callTool("read_current_document", {mode: "boundary"}) as {target: string}
    await expect(session.callTool("apply_document_change", {
      summary: "Insert undocumented widget",
      operations: [{type: "insert_html", target: boundary.target, position: "append", html: "<webwriter-quiz></webwriter-quiz>"}],
    })).rejects.toThrow(/unavailable or undocumented/i)

    const catalog = await session.callTool("list_widgets", {query: "quiz"}) as {members: {packageName: string, version: string}[]}
    expect(catalog.members[0]?.packageName).toBe("@webwriter/quiz")

    const ref = await session.callTool("read_widget_reference", {packageName: "@webwriter/quiz", version: "1.2.0"}) as {status: string}
    expect(ref.status).toBe("available")

    const installed = await session.callTool("install_widget_packages", {
      packages: [{packageName: "@webwriter/quiz", version: "1.2.0"}],
    }) as {status: string}
    expect(installed.status).toBe("installed")

    await expect(session.callTool("check_document_change", {
      summary: "Invalid attribute value",
      operations: [{type: "insert_html", target: boundary.target, position: "append", html: "<webwriter-quiz mode=\"invalid\"></webwriter-quiz>"}],
    })).resolves.toMatchObject({status: "invalid", diagnostics: [expect.objectContaining({message: expect.stringMatching(/must be one of/i)})]})

    const applied = await session.callTool("apply_document_change", {
      summary: "Add quiz widget",
      operations: [{
        type: "insert_widget",
        target: boundary.target,
        position: "append",
        memberId: "@webwriter/quiz/widgets/webwriter-quiz",
        attributes: {mode: "practice"},
      }],
    }) as {status: string}
    expect(applied.status).toBe("applied")

    const serialized = await session.serialize()
    expect(serialized.packages).toEqual([{name: "@webwriter/quiz", version: "1.2.0"}])
    expect(serialized.html).toContain("id=\"webwriter-scoped-registry\"")
    expect(serialized.html).toContain("id=\"webwriter-package-importmap\"")
    expect(serialized.html).toContain("https://cdn.jsdelivr.net/npm/@webwriter/quiz@1.2.0/dist/quiz.js")
  })
})

describe("Headless HTTP server", () => {
  const builtWorker = resolve(projectRoot, "dist-headless/session-worker.mjs")
  const servers: ReturnType<typeof createHeadlessServer>[] = []

  afterEach(async () => {
    while(servers.length) await servers.pop()?.close()
  })

  it.skipIf(!existsSync(builtWorker))("isolates concurrent worker sessions over HTTP", async () => {
    const srv = createHeadlessServer({port: 0, token: "secret-token", workerUrl: pathToFileURL(builtWorker)})
    servers.push(srv)
    const {url} = await srv.listen()
    const headers = {"Content-Type": "application/json", Authorization: "Bearer secret-token"}

    const unauth = await httpJson(`${url}/sessions`, {method: "POST", body: "{}"})
    expect(unauth.status).toBe(401)

    const [s1, s2] = await Promise.all([
      httpJson<{session_id: string, error?: string}>(`${url}/sessions`, {method: "POST", headers, body: JSON.stringify({title: "Doc One", language: "de"})}),
      httpJson<{session_id: string, error?: string}>(`${url}/sessions`, {method: "POST", headers, body: JSON.stringify({title: "Doc Two", language: "en"})}),
    ])
    expect(s1.status, JSON.stringify(s1.body)).toBe(201)
    expect(s2.status, JSON.stringify(s2.body)).toBe(201)

    const listing = await httpJson<{ok: boolean, tools: {function: {name: string}}[]}>(`${url}/sessions/${s1.body.session_id}/tools`, {headers})
    const names = listing.body.tools.map(tool => tool.function.name)
    expect(names).toEqual(expect.arrayContaining(["check_document_change", "read_editor_capabilities", "apply_document_change"]))
    expect(names).not.toContain("read_current_selection")

    const [b1, b2] = await Promise.all([
      httpJson<{ok: boolean, result?: {target: string}, error?: string}>(`${url}/sessions/${s1.body.session_id}/tools/read_current_document`, {method: "POST", headers, body: JSON.stringify({mode: "boundary"})}),
      httpJson<{ok: boolean, result?: {target: string}, error?: string}>(`${url}/sessions/${s2.body.session_id}/tools/read_current_document`, {method: "POST", headers, body: JSON.stringify({mode: "boundary"})}),
    ])
    expect(b1.body.ok, JSON.stringify(b1.body)).toBe(true)
    expect(b2.body.ok, JSON.stringify(b2.body)).toBe(true)

    for(let attempt = 0; attempt < 2; attempt++) {
      const invalid = await httpJson<{ok: boolean, result?: {status: string, diagnostics: {operationIndex: number | null}[]}}>(
        `${url}/sessions/${s1.body.session_id}/tools/check_document_change`, {method: "POST", headers, body: JSON.stringify({
          summary: "Add an invalid wrapper", operations: [{type: "insert_html", target: b1.body.result!.target, position: "append", html: "<div><p>Invalid</p></div>"}],
        })})
      expect(invalid.body).toMatchObject({ok: true, result: {status: "invalid", diagnostics: [expect.objectContaining({operationIndex: 0})]}})
    }

    await Promise.all([
      httpJson(`${url}/sessions/${s1.body.session_id}/tools/apply_document_change`, {
        method: "POST", headers,
        body: JSON.stringify({summary: "One", operations: [{type: "insert_html", target: b1.body.result!.target, position: "append", html: "<p>Alpha Session Content</p>"}]}),
      }),
      httpJson(`${url}/sessions/${s2.body.session_id}/tools/apply_document_change`, {
        method: "POST", headers,
        body: JSON.stringify({summary: "Two", operations: [{type: "insert_html", target: b2.body.result!.target, position: "append", html: "<p>Beta Session Content</p>"}]}),
      }),
    ])

    const [d1, d2] = await Promise.all([
      httpJson<{html: string}>(`${url}/sessions/${s1.body.session_id}/document`, {headers: {Authorization: "Bearer secret-token"}}),
      httpJson<{html: string}>(`${url}/sessions/${s2.body.session_id}/document`, {headers: {Authorization: "Bearer secret-token"}}),
    ])

    expect(d1.body.html).toContain("Alpha Session Content")
    expect(d1.body.html).not.toContain("Beta Session Content")
    expect(d2.body.html).toContain("Beta Session Content")
    expect(d2.body.html).not.toContain("Alpha Session Content")

    await Promise.all([
      httpJson(`${url}/sessions/${s1.body.session_id}`, {method: "DELETE", headers: {Authorization: "Bearer secret-token"}}),
      httpJson(`${url}/sessions/${s2.body.session_id}`, {method: "DELETE", headers: {Authorization: "Bearer secret-token"}}),
    ])
  })
})
