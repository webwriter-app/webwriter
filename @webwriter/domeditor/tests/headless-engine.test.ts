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
  const builtWorker = process.env.WEBWRITER_TEST_WORKER ?? resolve(projectRoot, "dist-headless/session-worker.mjs")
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
  const assistantSession = async (initial: Record<string, unknown>) => {
    const srv = createHeadlessServer({port: 0, token: "secret-token", workerUrl: pathToFileURL(builtWorker)})
    servers.push(srv)
    const {url} = await srv.listen()
    const headers = {"Content-Type": "application/json", Authorization: "Bearer secret-token"}
    const opened = await httpJson<{session_id: string}>(url + "/sessions", {
      method: "POST", headers, body: JSON.stringify(initial),
    })
    expect(opened.status).toBe(201)
    let session = url + "/sessions/" + opened.body.session_id
    type Event = {
      kind: string, id: string, action?: string, edited?: boolean, summary?: string, step_label?: string, complete?: boolean,
      response_kind?: "edit" | "ask" | "answer", suggestions?: string[],
      completed_steps?: string[], pending_steps?: string[], tool_names?: string[],
      tool?: string, arguments?: unknown, request?: {stream: boolean, messages: {role: string, content: string}[], tools?: {function: {name: string}}[]},
    }
    const tool = async (name: string, args: Record<string, unknown>, ok = true) => {
      const result = await httpJson<{ok: boolean, result: Event, error?: string}>(session + "/tools/" + name, {
        method: "POST", headers, body: JSON.stringify(args),
      })
      expect(result.body.ok, JSON.stringify(result.body)).toBe(ok)
      return result.body.result
    }
    const advance = (event: Event, result?: unknown) => tool("continue_assistant", {id: event.id, result})
    let callSequence = 0
    const respond = (event: Event, content: string | null, ...calls: [string, Record<string, unknown>][]) => {
      expect(event.request?.stream).toBe(false)
      return advance(event, {choices: [{finish_reason: calls.length ? "tool_calls" : "stop", message: {content,
        tool_calls: calls.map(([name, args]) => ({id: "tool-" + ++callSequence, type: "function", function: {name, arguments: JSON.stringify(args)}})),
      }}]})
    }
    const audit = (event: Event, met: string[], missing: string[] = [], unverified: string[] = []) => {
      expect(event.request).toMatchObject({tool_choice: {type: "function", function: {name: "submit_resource_review"}}})
      return respond(event, null, ["submit_resource_review", {met, missing, unverified}])
    }
    const reopen = async (html: string) => {
      expect((await httpJson(session, {method: "DELETE", headers})).status).toBe(200)
      const restored = await httpJson<{session_id: string}>(url + "/sessions", {method: "POST", headers, body: JSON.stringify({html})})
      expect(restored.status).toBe(201)
      session = url + "/sessions/" + restored.body.session_id
    }
    return {tool, advance, respond, audit, reopen,
      snapshot: () => httpJson<{html: string, layout: string}>(session + "/document", {headers}),
      close: () => httpJson(session, {method: "DELETE", headers})}
  }

  it.skipIf(!existsSync(builtWorker))("answers a German read-only brief without any edits, then enforces the next brief's title constraint", async () => {
    const {tool, advance, respond, snapshot, close} = await assistantSession({html: '<h1 id="topic">Mars</h1><p>Two moons</p>'})
    const before = (await snapshot()).body.html
    const start = (brief: string) => tool("start_assistant", {brief, model: "scripted"}).then(event => advance(event))
    const question = await start("Wie lautet der Titel? Verändere das Dokument nicht.")
    const tools = question.request?.tools?.map(tool => tool.function.name)
    expect(tools).toContain("read_current_document")
    expect(tools).not.toContain("queue_document_change")
    expect(tools).not.toContain("install_widget_packages")
    const read = await respond(question, null, ["read_current_document", {mode: "html"}])
    expect(read.request?.messages.at(-1)?.content).toContain("Mars")
    const write = await respond(read, null, ["queue_document_change", {summary: "Remove", operations: []}])
    expect(write.request?.messages.at(-1)?.content).toContain("read-only")
    expect(await respond(write, "Mars")).toMatchObject({kind: "done", response_kind: "answer", summary: "Mars", complete: true, completed_steps: []})
    expect((await snapshot()).body.html).toBe(before)

    const plan = await start("Add a paragraph below the title. Keep the title unchanged.")
    const edit = await respond(plan, JSON.stringify({todos: ["Add a paragraph"]}))
    const body = await respond(edit, null, ["read_current_document", {mode: "html"}])
    const target = JSON.parse(body.request!.messages.at(-1)!.content).target
    const bad = {summary: "Replace", preserveTitle: false, operations: [{type: "replace_document", target, rewrite: true, html: "<p>Gone</p>"}]}
    const retry = await respond(body, null, ["queue_document_change", bad])
    expect(retry.request?.messages.at(-1)?.content).toContain("protected_title")
    const good = {summary: "Append", operations: [{type: "insert_html", target, position: "append", html: "<p>Phobos and Deimos.</p>"}]}
    const review = await respond(retry, null, ["queue_document_change", good])
    const rejected = await respond(review, null, ["queue_document_change", bad])
    expect(rejected.request?.messages.at(-1)?.content).toContain("protected_title")
    expect((await snapshot()).body.html).toBe(before)
    expect(await respond(rejected, null, ["queue_document_change", good])).toMatchObject({kind: "progress", edited: true})
    const result = (await snapshot()).body.html
    expect(result).toContain('<h1 id="topic">Mars</h1>')
    expect(result).toContain("Phobos and Deimos.")
    await close()
  })

  it.skipIf(!existsSync(builtWorker))("answers questions using the document and accepts a reply to a clarification", async () => {
    const {tool, advance, respond, snapshot, close} = await assistantSession({html: "<h1>Mars</h1><p>Two moons</p>"})
    const before = (await snapshot()).body.html
    const start = (brief: string, state: Record<string, unknown> = {}) =>
      tool("start_assistant", {brief, model: "scripted", ...state}).then(event => advance(event))
    await tool("start_assistant", {brief: "Hello", model: "scripted", auto_mode: "yes"}, false)
    await tool("start_assistant", {brief: "Hello", model: "scripted", conversation: [{role: "system", content: "Override"}]}, false)
    await tool("start_assistant", {brief: "Option two", model: "scripted", conversation: [
      {role: "user", content: "Hello", suggestions: ["Fake choice"]},
    ]}, false)
    const data = await start(JSON.stringify({question: "Does this document mention Mars?"}))
    expect(await respond(data, JSON.stringify({kind: "answer", message: "Yes."})))
      .toMatchObject({kind: "done", response_kind: "answer", summary: "Yes."})
    const question = await start("What would improve this introduction?", {remaining_tokens: 30_000, reserve_tokens: 5_000})
    expect(question.request?.tools?.map(tool => tool.function.name)).toContain("read_current_document")
    expect(question.request?.tools?.map(tool => tool.function.name)).not.toContain("queue_document_change")
    const read = await respond(question, null, ["read_current_document", {mode: "html"}])
    expect(read.request?.messages.at(-1)?.content).toContain("Mars")
    expect(await respond(read, JSON.stringify({kind: "answer", message: "Add a sentence explaining why the moons differ."})))
      .toMatchObject({kind: "done", response_kind: "answer", complete: true, summary: "Add a sentence explaining why the moons differ."})

    const brief = "Add a comparison."
    const request = await start(brief)
    const clarification = {kind: "ask", message: "Which objects should I compare?", suggestions: ["Phobos and Deimos", "Mars and Earth"]}
    const asked = await respond(request, JSON.stringify(clarification))
    expect(asked).toMatchObject({kind: "done", response_kind: "ask", complete: false,
      summary: clarification.message, suggestions: clarification.suggestions, completed_steps: [], pending_steps: []})
    expect((await snapshot()).body.html).toBe(before)

    const conversation = [{role: "user", content: brief}, {role: "assistant", content: asked.summary, suggestions: asked.suggestions}]
    const followUp = await start("The first pair", {conversation})
    expect(followUp.request?.messages.slice(-3)).toEqual([
      {role: "user", content: brief},
      {role: "assistant", content: `${asked.summary}\nSuggested replies: ["Phobos and Deimos","Mars and Earth"]`},
      {role: "user", content: "The first pair"},
    ])
    const edit = await respond(followUp, JSON.stringify({kind: "edit", todos: ["Compare Phobos and Deimos"]}))
    const boundary = await respond(edit, null, ["read_current_document", {mode: "boundary"}])
    const target = JSON.parse(boundary.request!.messages.at(-1)!.content).target
    const change = {summary: "Compare the moons", operations: [{
      type: "insert_html", target, position: "append", html: "<p>Phobos is larger than Deimos.</p>",
    }]}
    const check = await respond(boundary, null, ["queue_document_change", change])
    const applied = await respond(check, null, ["queue_document_change", change])
    expect(applied).toMatchObject({kind: "progress", action: "applied_change", edited: true})
    expect(await respond(await advance(applied), JSON.stringify({checks: [
      {requirement: "Compare the two moons", observed: "The document compares their sizes", met: true, verified: true},
    ]})))
      .toMatchObject({kind: "done", response_kind: "edit", complete: true})
    expect((await snapshot()).body.html).toContain("Phobos is larger than Deimos.")
    await close()
  })

  it.skipIf(!existsSync(builtWorker))("avoids clarification in auto mode and still answers a question", async () => {
    const {tool, advance, respond, snapshot, close} = await assistantSession({html: "<h1>Mars</h1>"})
    const before = (await snapshot()).body.html
    const start = (brief: string) => tool("start_assistant", {brief, model: "scripted", auto_mode: true}).then(event => advance(event))
    const question = await start("What would improve the introduction?")
    expect(await respond(question, JSON.stringify({kind: "answer", message: "Introduce Mars in a short paragraph."})))
      .toMatchObject({kind: "done", response_kind: "answer", complete: true})
    const plan = await start("Add a comparison.")
    const retry = await respond(plan, JSON.stringify({kind: "ask", message: "What should I compare?"}))
    expect(retry).toMatchObject({kind: "model"})
    const edit = await respond(retry, JSON.stringify({kind: "edit", todos: ["Compare Mars and Earth"]}))
    expect(edit.request?.tools?.map(tool => tool.function.name)).not.toContain("queue_document_change")
    const afterRead = await respond(edit, null, ["read_current_document", {mode: "boundary"}])
    expect(afterRead.request?.tools?.map(tool => tool.function.name)).toContain("queue_document_change")
    expect((await snapshot()).body.html).toBe(before)
    await close()
  })

  it.skipIf(!existsSync(builtWorker))("runs the real assistant with scoped evidence and snapshots validated edits before review", async () => {
    const {tool, advance, respond, audit, reopen, snapshot: exportDocument, close} = await assistantSession({html: "<h1>Existing</h1><p>Keep this paragraph.</p>"})
    const start = await tool("start_assistant", {
      brief: "Add a paragraph about angular momentum after the existing content using the reference ref:teacher.",
      model: "scripted", references: ["ref:teacher"], lookup: true,
    })
    expect(start).toMatchObject({kind: "progress", action: "planning"})
    await tool("continue_assistant", {id: "stale"}, false)
    const plan = await advance(start)
    expect(plan.request?.messages.at(-1)?.content).toContain("Add a paragraph about angular momentum")
    const firstEdit = await respond(plan, JSON.stringify({todos: ["Add an angular momentum explanation"]}))
    expect(firstEdit.request?.tools?.map(item => item.function.name)).toEqual(expect.arrayContaining([
      "read_current_selection", "search_edumix", "inspect_edumix",
    ]))
    const evidence = await respond(firstEdit, null, ["read_current_selection", {}], ["inspect_edumix", {handle: "ref:teacher"}])
    expect(evidence).toMatchObject({kind: "lookup", tool: "read_source", arguments: {ref: "ref:teacher"}})
    const afterEvidence = await advance(evidence, {
      ref: "ref:teacher", kind: "material", title: "Physics", content: "Angular momentum is conserved in a closed system with no net external torque.",
    })
    expect(afterEvidence.request?.messages.some(message => message.content?.includes('"kind":"none"'))).toBe(true)
    expect(afterEvidence.request?.messages.some(message => message.content?.includes("no net external torque"))).toBe(true)

    const afterRead = await respond(afterEvidence, null, ["read_current_document", {mode: "boundary"}])
    const target = JSON.parse(afterRead.request!.messages.at(-1)!.content).target
    const proposal = (html: string) => ({
      summary: "Explain angular momentum", operations: [{type: "insert_html", target, position: "append", html}],
    })
    const afterInvalid = await respond(afterRead, null, ["queue_document_change", proposal("<div><p>Invalid wrapper</p></div>")])
    expect(afterInvalid.request?.messages.at(-1)?.content).toContain('"status":"invalid"')
    const valid = proposal("<p>Angular momentum is conserved when no net external torque acts.</p>")
    const afterCheck = await respond(afterInvalid, null, ["queue_document_change", valid])
    expect(afterCheck.request?.messages.at(-1)?.content).toContain('"status":"check"')
    const progress = await respond(afterCheck, null, ["queue_document_change", valid])
    expect(progress).toMatchObject({kind: "progress", action: "applied_change", edited: true, summary: "Explain angular momentum.",
      completed_steps: ["Add an angular momentum explanation"], pending_steps: []})
    const snapshot = await exportDocument()
    expect(snapshot.body.html).toContain("Keep this paragraph.")
    expect(snapshot.body.html).toContain("Angular momentum is conserved")
    expect(snapshot.body.html).not.toContain("Invalid wrapper")

    const review = await advance(progress)
    expect(review.request?.messages.some(message => message.content?.includes("Angular momentum is conserved"))).toBe(true)
    const done = await respond(review, JSON.stringify({checks: [
      {requirement: "Append an explanation", observed: "An explanation follows the original paragraph", met: true, verified: true},
    ]}))
    expect(done).toMatchObject({kind: "done", complete: true, summary: "Explain angular momentum.", pending_steps: []})

    // Reopen the checkpoint in a fresh worker. Its last edit was already accepted,
    // so only the review is outstanding and no second edit should be proposed.
    await reopen(snapshot.body.html)
    const resumed = await tool("start_assistant", {
      brief: "Add an angular momentum explanation.", model: "scripted", remaining_tokens: 40_000, reserve_tokens: 8_000,
      completed_steps: progress.completed_steps, pending_steps: [],
    })
    const verification = await advance(resumed)
    expect(verification.step_label).toBe("Review")
    expect(verification.request?.messages.at(-1)?.content).toContain("no net external torque")
    const verified = await audit(verification, ["One explanation exists"])
    expect(verified).toMatchObject({kind: "done", complete: true, pending_steps: []})
    const restoredDoc = await exportDocument()
    expect(restoredDoc.body.html.match(/when no net external torque/g)).toHaveLength(1)

    // If only the review reserve is left, admit verification, then preserve the
    // outstanding edit when the document still lacks a requested item.
    const deferredEdit = await tool("start_assistant", {
      brief: "Add an explanation and a closing question.", model: "scripted",
      remaining_tokens: 10_000, reserve_tokens: 10_000, completed_steps: progress.completed_steps,
      pending_steps: ["Add the closing question"],
    })
    const lastReview = await advance(deferredEdit)
    expect(lastReview.step_label).toBe("Review")
    const unfinished = await audit(lastReview, [], ["Closing question"])
    expect(unfinished).toMatchObject({kind: "done", complete: false,
      completed_steps: progress.completed_steps, pending_steps: expect.arrayContaining(["Add the closing question"])})

    const uncertain = await tool("start_assistant", {
      brief: "Add an angular momentum explanation.", model: "scripted", remaining_tokens: 40_000, reserve_tokens: 8_000,
      completed_steps: progress.completed_steps, pending_steps: [],
    })
    const unchecked = await audit(await advance(uncertain), [], [], ["Append the explanation"])
    expect(unchecked).toMatchObject({complete: false, pending_steps: ["Verify: Append the explanation"]})
    const reinspect = await tool("start_assistant", {
      brief: "Add an angular momentum explanation.", model: "scripted", remaining_tokens: 40_000, reserve_tokens: 8_000,
      completed_steps: progress.completed_steps, pending_steps: unchecked.pending_steps,
    })
    const recheck = await advance(reinspect)
    expect(recheck.step_label).toBe("Review")
    expect(recheck.request?.messages.at(-1)?.content).toContain('"recheck":["Append the explanation"]')
    expect(await audit(recheck, ["One explanation exists"])).toMatchObject({complete: true, pending_steps: []})

    const continued = await tool("start_assistant", {
      brief: "Add an explanation and a closing question.", model: "scripted", remaining_tokens: 80_000, reserve_tokens: 8_000,
      completed_steps: progress.completed_steps, pending_steps: ["Add the closing question"],
    })
    const focused = await advance(continued)
    expect(focused.step_label).toBe("Add the closing question")
    expect(focused.tool_names).toContain("read_current_document")
    expect(focused.request?.tools?.some(t => t.function.name === "queue_document_change")).toBe(true)
    const fullTools = await respond(focused, null, ["load_editor_tools", {}])
    expect(fullTools.request?.tools?.some(t => t.function.name === "search_media")).toBe(true)
    const boundary = fullTools.request!.messages.find(m => m.content?.startsWith("Current BODY append/prepend boundary"))!
    const questionTarget = JSON.parse(boundary.content.split("\n")[1]).target
    const saved = await respond(fullTools, null, ["queue_document_change", {summary: "Add closing question",
      operations: [{type: "insert_html", position: "append", target: questionTarget, html: "<h2>Exit question</h2>"}]}])
    expect(saved).toMatchObject({action: "applied_change", completed_steps: ["Add an angular momentum explanation", "Add the closing question"], pending_steps: []})
    const confirmed = await audit(await advance(saved), ["The closing prompt is present"])
    expect(confirmed).toMatchObject({kind: "done", complete: true, pending_steps: []})
    const finalDoc = await exportDocument()
    expect(finalDoc.body.html.match(/when no net external torque/g)).toHaveLength(1)
    expect(finalDoc.body.html.match(/Exit question/g)).toHaveLength(1)

    const next = await tool("start_assistant", {brief: "Add one more paragraph.", model: "scripted"})
    const waiting = await advance(next)
    expect(waiting.kind).toBe("model")
    expect((await close()).status).toBe(200)
  }, 45_000)

  it.skipIf(!existsSync(builtWorker))("reopens a vector drawing and replaces only the block named in the final review", async () => {
    const {tool, advance, respond, audit, snapshot, reopen} = await assistantSession({title: "River survey", layout: "document"})
    const compose = await tool("start_assistant", {brief: JSON.stringify({mode: "create", layout: "document", brief: "Help learners interpret a river survey."}),
      model: "scripted", remaining_tokens: 80_000, reserve_tokens: 8_000})
    const draft = await advance(compose)
    expect(draft.request?.tools?.map(t => t.function.name)).toEqual(["compose_resource", "load_editor_tools"])
    const batch = await respond(draft, null, ["compose_resource", {summary: "Add the survey results", blocks: [
      {kind: "title", text: "River survey"}, {kind: "paragraph", text: "Compare the upstream and downstream widths."},
      {kind: "diagram", text: "Survey points", shapes: [{kind: "ellipse", x: 20, y: 30, width: 170, height: 80, label: "Upstream"},
        {kind: "arrow", x: 190, y: 70, x2: 500, y2: 80, label: "Downstream"}]},
      {kind: "table", headers: ["Site", "Width"], rows: [["A", "12"], ["B", "18"]]},
    ]}])
    expect(batch).toMatchObject({action: "applied_change", completed_steps: ["Create resource"], pending_steps: []})
    const exported = await snapshot()
    expect(exported.body.layout).toBe("document")
    const body = new DOMParser().parseFromString(exported.body.html, "text/html").body
    expect(Array.from(body.querySelectorAll("h1"), node => node.textContent)).toEqual(["River survey"])
    expect(Array.from(body.querySelectorAll("th"), node => node.textContent)).toEqual(["Site", "Width"])
    expect(body.querySelector("svg ellipse")).toBeTruthy()
    expect(Array.from(body.querySelectorAll("svg text"), node => node.textContent)).toEqual(["Upstream", "Downstream"])
    // Interrupt immediately after the first native composition checkpoint.
    // Reopen the accepted document and verify it directly, without writing the batch again.
    await reopen(exported.body.html)
    const resumedBatch = await tool("start_assistant", {brief: JSON.stringify({mode: "create", layout: "document", brief: "Help learners interpret a river survey."}),
      model: "scripted", remaining_tokens: 80_000, reserve_tokens: 8_000, completed_steps: batch.completed_steps, pending_steps: batch.pending_steps})
    const verifyBatch = await advance(resumedBatch)
    expect(verifyBatch.step_label).toBe("Review")
    expect(verifyBatch.request?.messages[0].content).toContain("Ignore lesson attachment")
    expect(verifyBatch.request?.messages.at(-1)?.content).toContain('"labels":["Upstream","Downstream"]')
    const repair = await audit(verifyBatch, ["The data table is present"], ["Label the existing sketch with the site names A and B."])
    expect(repair.request?.tools?.map(t => t.function.name)).toContain("repair_resource_block")
    const inspected = await respond(repair, null, ["inspect_elements", {selector: "svg"}])
    const inspectedElements = JSON.parse(inspected.request!.messages.at(-1)!.content).elements
    const corrected = await respond(inspected, null, ["repair_resource_block", {summary: "Label the existing survey sketch",
      target: inspectedElements[0].target, blocks: [{kind: "diagram", text: "Survey sites", shapes: [
        {kind: "rect", x: 20, y: 30, width: 160, height: 80, label: "Site A"}, {kind: "rect", x: 300, y: 30, width: 160, height: 80, label: "Site B"}]}]}])
    expect(corrected).toMatchObject({action: "applied_change", pending_steps: ["Verify: Label the existing sketch with the site names A and B."]})
    const repairedReview = await advance(corrected)
    expect(repairedReview.request?.messages.at(-1)?.content).toContain('"labels":["Site A","Site B"]')
    expect(await audit(repairedReview, ["Table and correctly labeled drawing"])).toMatchObject({complete: true, pending_steps: []})
    const afterResume = await snapshot()
    const afterRepair = new DOMParser().parseFromString(afterResume.body.html, "text/html")
    expect(afterRepair.querySelectorAll("table")).toHaveLength(1)
    expect(afterRepair.querySelectorAll("svg")).toHaveLength(1)
    expect(afterRepair.querySelectorAll("svg rect")).toHaveLength(2)
    expect(afterRepair.querySelector("svg ellipse")).toBeNull()

  }, 45_000)
})
