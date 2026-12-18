// @vitest-environment happy-dom
import {describe, expect, it, vi} from "vitest"
import aiGuidance from "@webwriter/guidance/ai-guidance.json"
import {aiNextPrompt, aiProposalSummary, aiReviewChecklist, completeAIConversation, listAIModels, normalizeAIToolArguments, prepareAIConversation, requestsReadOnlyAI, reviewAIConversation, runAIEditTurn, runAITurn, type AIDocumentToolCall, type AIConversationMessage, type AIEditPlanHooks} from "./ai-client"
import {aiTools} from "./ai-tools"
import {createAIProvider, normalizeAIProvider, type AIProviderConfig} from "./ai-provider"
import {BackendClient, type BackendSession} from "./backend-client"

const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), {
  status,
  headers: {"content-type": "application/json"},
})

const toolReply = (id: string, name: string, args: unknown) =>
  response({choices: [{message: {tool_calls: [{id, function: {name, arguments: JSON.stringify(args)}}]}}]})

describe("chat before editing", () => {
  const setup = (text: string, autoMode = false) => {
    const fetch = vi.fn()
    const messages: AIConversationMessage[] = [{role: "user", content: text}]
    const toolHandler = vi.fn(async (_call: AIDocumentToolCall) => ({html: "<h1>Rain</h1>", target: "body"}))
    const hooks: AIEditPlanHooks = {plan: vi.fn(), split: vi.fn(), step: vi.fn(), finish: vi.fn(), notice: vi.fn(),
      change: vi.fn(async () => "accepted" as const)}
    const options = {provider: createAIProvider("ollama"), model: "test", effort: "medium" as const, messages, autoMode, toolHandler, fetch}
    return {options, hooks, fetch, toolHandler, run: () => runAITurn(options, hooks)}
  }
  const reply = (data: unknown) => response({choices: [{message: {content: JSON.stringify(data)}}]})
  const done = () => reply({checks: [{requirement: "Add an example", observed: "Present", met: true}]})

  it("can inspect the selection and answer, even when a provider attempts unoffered tools", async () => {
    const {fetch, hooks, toolHandler, run} = setup("How could I improve this explorable?")
    fetch.mockResolvedValueOnce(toolReply("read", "read_current_selection", {}))
      .mockResolvedValueOnce(toolReply("install", "install_widget_packages", {packages: [{packageName: "@webwriter/tasks"}]}))
      .mockResolvedValueOnce(toolReply("edit", "queue_document_change", {operations: []}))
      .mockResolvedValueOnce(reply({kind: "answer", message: "Add a local example of rainfall."}))
    await expect(run()).resolves.toEqual({kind: "answer", message: "Add a local example of rainfall."})
    expect(toolHandler.mock.calls.map(([call]) => call.name)).toEqual(["read_current_selection"])
    expect(fetch.mock.calls[1][1].body).toContain("<h1>Rain</h1>")
    expect(hooks.plan).not.toHaveBeenCalled()
    expect(hooks.change).not.toHaveBeenCalled()
  })

  it("allows a question without a plan and bounds optional suggestions", async () => {
    const {fetch, hooks, run} = setup("Turn one of these sections into a quiz.")
    fetch.mockResolvedValueOnce(reply({kind: "ask", message: "Which section?", suggestions: [
      null, " ", " First ", "First", "Second", "A\nB", "x".repeat(161), "Third", "Fourth", "Fifth",
    ]}))
    await expect(run()).resolves.toEqual({kind: "ask", message: "Which section?", suggestions: ["First", "Second", "Third", "Fourth"]})
    expect(hooks.plan).not.toHaveBeenCalled()
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it("keeps explicit answers in Auto and never converts repeated questions into edits", async () => {
    const {fetch, hooks, run} = setup("Evaluate this explorable.", true)
    fetch.mockResolvedValueOnce(reply({kind: "answer", message: "It needs a concrete example."}))
    await expect(run()).resolves.toMatchObject({kind: "answer"})
    expect(JSON.parse(fetch.mock.calls[0][1].body).messages[0].content).toContain("Auto mode is on")
    fetch.mockImplementation(async () => reply({kind: "ask", message: "Which section?"}))
    await expect(run()).rejects.toThrow("No change was proposed")
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(hooks.change).not.toHaveBeenCalled()
  })

  it("retries a malformed decision safely and never falls back to a blind edit", async () => {
    const {fetch, hooks, run} = setup("Review my example.")
    fetch.mockResolvedValueOnce(reply({kind: "answer", todos: ["Add a section"]}))
      .mockResolvedValueOnce(reply({kind: "perhaps", todos: ["Remove everything"]}))
    await expect(run()).rejects.toThrow("No change was proposed")
    expect(hooks.change).not.toHaveBeenCalled()
    expect(hooks.plan).not.toHaveBeenCalled()
  })

  it("instructs Auto to use available evidence even when the author explicitly prohibits edits", async () => {
    const {fetch, hooks, run} = setup("Explain only. Where is the example?", true)
    fetch.mockResolvedValueOnce(response({choices: [{message: {content: "No example is visible."}}]}))
    await expect(run()).resolves.toEqual({kind: "answer", message: "No example is visible."})
    expect(fetch.mock.calls[0][1].body).toContain("without asking for clarification")
    expect(hooks.plan).not.toHaveBeenCalled()
  })

  it("can revise the final correction without repeating accepted steps or losing feedback at audit", async () => {
    const {fetch, hooks, run} = setup("Include an example in the lesson.")
    const proposal = {id: "discarded", name: "queue_document_change" as const, arguments: {summary: "Correct example", operations: [
      {type: "insert_html", target: "old", html: "<p>Paris</p>"},
    ]}}
    const change = vi.mocked(hooks.change)
    change.mockResolvedValueOnce("accepted").mockResolvedValueOnce({kind: "revise", comment: "Use Berlin.", proposal})
      .mockResolvedValueOnce("accepted")
    fetch.mockResolvedValueOnce(reply({kind: "edit", todos: ["Add example"]}))
      .mockResolvedValueOnce(reply({checks: [{requirement: "Local example", observed: "Missing", met: false}]}))
      .mockResolvedValueOnce(reply({kind: "edit", todos: ["Add a Berlin example"]}))
      .mockResolvedValueOnce(done())
    await run()
    expect(hooks.plan).toHaveBeenCalledTimes(1)
    expect(change).toHaveBeenCalledTimes(3)
    expect(change.mock.calls[2][0]).toMatchObject({finalCorrections: ["Add a Berlin example"]})
    expect(fetch.mock.calls[2][1].body).toContain("<p>Paris</p>")
    expect(fetch.mock.calls[3][1].body).toContain("Use Berlin.")
    expect(fetch.mock.calls[3][1].body).not.toContain("<p>Paris</p>")
  })
})

describe("AI context budget and compaction", () => {
  const config = {provider: createAIProvider("ollama"), model: "test", effort: "low" as const}
  const answer = (content: string) => response({choices: [{message: {content}}]})

  it("memoizes a verified schema lookup and sends duplicate evidence only once per request", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(toolReply("first", "read_editor_capabilities", {topic: "schema", query: "element:table"}))
      .mockResolvedValueOnce(toolReply("second", "read_editor_capabilities", {query: "element:table", topic: "schema"}))
      .mockResolvedValueOnce(answer("Use a table header."))
    const schema = {version: "native-schema-1", entries: [{example: "<table><tbody><tr><th>Title</th></tr></tbody></table>"}]}
    const toolHandler = vi.fn(async (call: AIDocumentToolCall) => call.arguments.topic === "schema" ? schema : {})
    await expect(completeAIConversation({...config, fetch, toolHandler, readOnly: true,
      messages: [{role: "user", content: "Explain the table markup."}]})).resolves.toBe("Use a table header.")
    expect(toolHandler.mock.calls.filter(([call]) => call.arguments.topic === "schema")).toHaveLength(1)
    const tools = JSON.parse(fetch.mock.calls[2][1].body).messages.filter((message: {role: string}) => message.role === "tool")
    expect(tools).toMatchObject([
      {tool_call_id: "first", content: JSON.stringify(schema)},
      {tool_call_id: "second", content: expect.stringContaining("This lookup returned the same result")},
    ])
  })

  it("restores full reference data when a context retry drops the earlier copy", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(toolReply("first", "read_editor_capabilities", {topic: "schema", query: "element:table"}))
      .mockResolvedValueOnce(toolReply("second", "read_editor_capabilities", {topic: "schema", query: "element:table"}))
      .mockResolvedValueOnce(response({error: {message: "Maximum context length exceeded"}}, 400))
      .mockResolvedValueOnce(answer("Use a table body."))
    const schema = {version: "native-schema-1", entries: [{example: "<tbody></tbody>"}]}
    const toolHandler = vi.fn(async (call: AIDocumentToolCall) => call.arguments.topic === "schema" ? schema : {})
    await expect(completeAIConversation({...config, fetch, toolHandler, readOnly: true,
      messages: [{role: "user", content: "Explain the table markup."}]})).resolves.toBe("Use a table body.")
    const tools = JSON.parse(fetch.mock.calls[3][1].body).messages.filter((message: {role: string}) => message.role === "tool")
    expect(tools).toEqual([{role: "tool", tool_call_id: "second", content: JSON.stringify(schema)}])
    expect(toolHandler.mock.calls.filter(([call]) => call.arguments.topic === "schema")).toHaveLength(1)
  })

  it("reads live document and widget readiness anew for repeated arguments", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(toolReply("body-first", "read_current_document", {mode: "boundary"}))
      .mockResolvedValueOnce(toolReply("widget-first", "list_widgets", {query: "quiz"}))
      .mockResolvedValueOnce(toolReply("body-second", "read_current_document", {mode: "boundary"}))
      .mockResolvedValueOnce(toolReply("widget-second", "list_widgets", {query: "quiz"}))
      .mockResolvedValueOnce(answer("The package is now ready."))
    let reads = 0
    let widgetReads = 0
    const toolHandler = vi.fn(async (call: AIDocumentToolCall) => call.name === "read_current_document"
      ? {target: `body/${++reads}`}
      : call.name === "list_widgets" ? {members: [{ready: ++widgetReads === 2}]} : {})
    await expect(completeAIConversation({...config, fetch, toolHandler, readOnly: true,
      messages: [{role: "user", content: "Explain which widgets are available."}]})).resolves.toBe("The package is now ready.")
    const tools = JSON.parse(fetch.mock.calls[4][1].body).messages.filter((message: {role: string}) => message.role === "tool")
    expect(tools.map((message: {content: string}) => JSON.parse(message.content))).toEqual([
      {target: "body/1"}, {members: [{ready: false}]}, {target: "body/2"}, {members: [{ready: true}]},
    ])
  })

  it("uses a boundary read for a focused append and still requires complete HTML for replacement", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(toolReply("edge-read", "read_current_document", {mode: "boundary"}))
      .mockResolvedValueOnce(toolReply("bad-write", "queue_document_change", {summary: "Replace the lesson.", operations: [
        {type: "replace_document", target: "edge", rewrite: true, html: "<h2>Next chapter</h2>"},
      ]}))
      .mockResolvedValueOnce(toolReply("append", "queue_document_change", {summary: "Add the next chapter.", operations: [
        {type: "insert_html", target: "edge", position: "append", html: "<h2>Next chapter</h2>"},
      ]}))
    const toolHandler = vi.fn(async (call: {name: string}) => call.name === "read_current_document"
      ? {mode: "boundary", target: "edge", lastChild: {tagName: "webwriter-pages"}}
      : call.name === "queue_document_change" ? {status: "queued"} : {})
    await expect(completeAIConversation({...config, fetch, toolHandler,
      messages: [{role: "user", content: "Append the second chapter."}]})).resolves.toContain("Add the next chapter")
    expect(fetch.mock.calls[2][1].body).toContain("Read the complete current target")
    expect(toolHandler.mock.calls.filter(([call]) => call.name === "queue_document_change")).toHaveLength(1)
  })

  it("returns indexed preflight diagnostics to the model before queueing", async () => {
    const invalid = {status: "invalid", findings: [], diagnostics: [{code: "invalid_content", operationIndex: 0,
      element: "ul", message: "A list requires list items.", suggestion: "Add li children."}]}
    const fetch = vi.fn()
      .mockResolvedValueOnce(toolReply("read", "read_current_document", {mode: "boundary"}))
      .mockResolvedValueOnce(toolReply("bad", "queue_document_change", {summary: "Add a list.", operations: [
        {type: "insert_html", target: "body", position: "append", html: "<ul><p>Item</p></ul>"},
      ]}))
      .mockResolvedValueOnce(toolReply("good", "queue_document_change", {summary: "Add a list.", operations: [
        {type: "insert_html", target: "body", position: "append", html: "<ul><li>Item</li></ul>"},
      ]}))
    const handler = vi.fn(async (call: {name: string, arguments: Record<string, unknown>}) => {
      if(call.name === "read_current_document") return {mode: "boundary", target: "body"}
      if(call.name === "check_document_change") return JSON.stringify(call.arguments.operations).includes("<p>Item") ? invalid : {status: "checked", findings: []}
      return {status: "queued"}
    })
    await expect(completeAIConversation({...config, fetch, toolHandler: handler, messages: [{role: "user", content: "Add a list"}]})).resolves.toContain("Queued")
    expect(handler.mock.calls.filter(([call]) => call.name === "queue_document_change")).toHaveLength(1)
    expect(JSON.parse(JSON.parse(fetch.mock.calls[2][1].body).messages.at(-1).content)).toEqual(invalid)
  })

  it("dispatches an explicit model preflight and then queues the corrected change", async () => {
    const operation = {type: "insert_html", target: "body", position: "append", html: "<p>Ready</p>"}
    const fetch = vi.fn()
      .mockResolvedValueOnce(toolReply("read", "read_current_document", {mode: "boundary"}))
      .mockResolvedValueOnce(toolReply("check", "check_document_change", {summary: "Add the note.", operations: [operation]}))
      .mockResolvedValueOnce(toolReply("queue", "queue_document_change", {summary: "Add the note.", operations: [operation]}))
    const handler = vi.fn(async (call: {name: string}) => call.name === "read_current_document" ? {mode: "boundary", target: "body"}
      : call.name === "check_document_change" ? {status: "checked", findings: []} : {status: "queued"})
    await expect(completeAIConversation({...config, fetch, toolHandler: handler, messages: [{role: "user", content: "Add a note"}]})).resolves.toContain("Queued")
    expect(handler.mock.calls.filter(([call]) => call.name === "check_document_change")).toHaveLength(2)
    expect(handler.mock.calls.filter(([call]) => call.name === "queue_document_change")).toHaveLength(1)
  })

  it.each([
    ["Keep the existing title and intro unchanged.", true],
    ["Add a diagram but don't change the title.", true],
    ["Lass den Titel unverändert.", true],
    ["Ergänze die Seite. Verändere den Titel nicht.", true],
    ["Ergänze die Seite. Verändere die Überschrift nicht.", true],
    ["Keep the title short.", false],
    ["Keep the chart title unchanged. Rename the document.", false],
    ["Change the title and leave the intro intact.", false],
  ] as const)("carries only the current author's title constraint through checks and review for %s", async (content, protectedTitle) => {
    const change = {summary: "Add the note.", preserveTitle: !protectedTitle,
      operations: [{type: "insert_html", target: "body", position: "append", html: "<p>Ready</p>"}]}
    const fetch = vi.fn()
      .mockResolvedValueOnce(toolReply("read", "read_current_document", {mode: "boundary"}))
      .mockResolvedValueOnce(toolReply("check", "check_document_change", change))
      .mockResolvedValueOnce(toolReply("first", "queue_document_change", change))
      .mockResolvedValueOnce(toolReply("second", "queue_document_change", change))
    const handler = vi.fn(async (call: AIDocumentToolCall) => call.name === "read_current_document"
      ? {mode: "boundary", target: "body"} : call.name === "check_document_change" ? {status: "checked", findings: []} : {status: "queued"})
    await completeAIConversation({...config, fetch, toolHandler: handler, review: true,
      messages: [{role: "user", content: "Keep the title unchanged."}, {role: "assistant", content: "Done."}, {role: "user", content}]})
    const edits = handler.mock.calls.map(([call]) => call).filter(call => ["queue_document_change", "check_document_change"].includes(call.name))
    expect(edits.map(call => call.name)).toEqual(["check_document_change", "check_document_change", "queue_document_change"])
    expect(edits.every(call => Boolean(call.preserveTitle) === protectedTitle)).toBe(true)
  })

  it("appends ordinary responses with one delegated model call and fresh targets after installation", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(toolReply("questions", "append_response_tasks", {summary: "Add observations",
      tasks: [{heading: "Observations", before_html: "<p>Use your evidence.</p>", prompt: "What do you see <here>?"}, {prompt: "What changed?"}]}))
    let installed = false
    const handler = vi.fn(async (call: AIDocumentToolCall) => {
      if(call.name === "read_widget_reference") return {status: "available", installed, version: "1.0"}
      if(call.name === "install_widget_packages") {
        installed = true
        return {status: "installed"}
      }
      if(call.name === "read_current_document") return {target: installed ? "current-body" : "old-body"}
      return {status: "queued"}
    })
    await expect(completeAIConversation({...config, fetch, toolHandler: handler, messages: [{role: "user", content: "Collect two observations"}],
      assignment: {completed: [], canEdit: () => true, availableTokens: () => 80_000, widgetReferences: new Map()},
    })).resolves.toContain("Add observations")
    expect(fetch).toHaveBeenCalledTimes(1)
    const edit = handler.mock.calls.find(([call]) => call.name === "queue_document_change")?.[0]
    expect(edit?.arguments.operations).toEqual([{type: "insert_html", position: "append", target: "current-body", html: expect.stringContaining("&lt;here&gt;")}])
    expect(JSON.stringify(edit?.arguments).match(/<webwriter-text/g)).toHaveLength(2)
    expect(JSON.stringify(edit?.arguments)).toContain("Use your evidence.")
  })

  it("recovers a planned edit when a model repeats an unavailable widget proposal", async () => {
    const original = "Add a packaging exercise with the quiz widget and a short introduction."
    const args = {summary: "Add the packaging quiz.", operations: [
      {type: "insert_widget", memberId: "missing-widget", target: "body", position: "append"},
    ]}
    const fetch = vi.fn()
      .mockResolvedValueOnce(toolReply("read", "read_current_document", {}))
      .mockResolvedValueOnce(toolReply("try-1", "queue_document_change", args))
      .mockResolvedValueOnce(toolReply("try-2", "queue_document_change", args))
      .mockResolvedValueOnce(toolReply("try-3", "queue_document_change", args))
      .mockResolvedValueOnce(toolReply("fallback", "queue_document_change", {
        summary: "Add the introduction and a native exercise because the quiz widget is unavailable.",
        operations: [{type: "insert_html", target: "body", position: "append", html: "<h2>Packaging</h2><p>What appears on the label?</p>"}],
      }))
    const toolHandler = vi.fn(async (call: {name: string, arguments: Record<string, unknown>}) => {
      if(call.name === "read_current_document") return {target: "body", html: "<p></p>"}
      if(call.name === "check_document_change") {
        if(JSON.stringify(call.arguments.operations).includes("missing-widget")) throw new Error('The requested widget "missing-widget" is unavailable.')
        return {status: "checked", findings: []}
      }
      if(call.name === "queue_document_change") return {status: "queued"}
      return {}
    })
    await expect(completeAIConversation({...config, fetch, toolHandler, messages: [{role: "user", content: original}],
      todo: {title: "Add the first exercise", index: 2, total: 4, completed: ["Add the heading"]}}))
      .resolves.toContain("Add the introduction and a native exercise")
    const recoveryRequest = JSON.parse(fetch.mock.calls[4][1].body)
    expect(recoveryRequest.messages.some((message: {content?: string}) => message.content?.includes("Finish the current todo with the supported work"))).toBe(true)
    expect(recoveryRequest.messages).toContainEqual({role: "user", content: original})
    expect(toolHandler.mock.calls.filter(([call]) => call.name === "queue_document_change")).toHaveLength(1)
  })

  it("allows a widget proposal to correct a validation error on the last tool round", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(toolReply("edge", "read_current_document", {mode: "boundary"}))
    for(let startLine = 1; startLine <= 14; startLine++) {
      fetch.mockResolvedValueOnce(toolReply(`docs-${startLine}`, "read_widget_documentation", {startLine, packageName: "@webwriter/tasks", version: "3.2.0"}))
    }
    const proposal = (html: string) => ({summary: "Add the written exercise.", operations: [
      {type: "insert_html", target: "edge", position: "append", html},
    ]})
    fetch.mockResolvedValueOnce(toolReply("invalid", "queue_document_change", proposal("<webwriter-text ungraded></webwriter-text>")))
      .mockResolvedValueOnce(toolReply("corrected", "queue_document_change", proposal("<webwriter-text></webwriter-text>")))
    const toolHandler = vi.fn(async (call: {name: string, arguments: Record<string, unknown>}) => {
      if(call.name === "read_current_document") return {target: "edge"}
      if(call.name === "check_document_change" && JSON.stringify(call.arguments.operations).includes("ungraded")) {
        throw new Error("The widget has no attribute ungraded.")
      }
      return call.name === "queue_document_change" ? {status: "queued"} : {}
    })
    await expect(completeAIConversation({...config, fetch, toolHandler,
      messages: [{role: "user", content: "Append a free-text exercise."}]})).resolves.toContain("Add the written exercise")
    expect(fetch).toHaveBeenCalledTimes(17)
    expect(fetch.mock.calls[16][1].body).toContain("The widget has no attribute ungraded.")
  })

  it("retries a Claude thinking-prefix rejection with intact tools and results", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(response({stop_reason: "tool_use", content: [
        {type: "thinking", thinking: "Read the body.", signature: "signed"},
        {type: "tool_use", id: "toolu_read", name: "read_current_document", input: {mode: "outline"}},
      ]}))
      .mockResolvedValueOnce(response({error: {type: "invalid_request_error",
        message: "Invalid signature in thinking block. The block is bound to a different conversation."}}, 400))
      .mockResolvedValueOnce(response({stop_reason: "end_turn", content: [{type: "text", text: "The document is empty."}]}))
    const toolHandler = vi.fn(async () => ({nodes: []}))
    await expect(completeAIConversation({provider: createAIProvider("claude"), model: "claude-haiku-5-5", effort: "low",
      apiKey: "test-key", readOnly: true, messages: [{role: "user", content: "Explain the document."}], fetch, toolHandler}))
      .resolves.toBe("The document is empty.")
    expect(fetch.mock.calls[1][1].body).toContain('"signature":"signed"')
    const retry = JSON.parse(fetch.mock.calls[2][1].body)
    expect(retry.messages.slice(-2)).toEqual([
      {role: "assistant", content: [{type: "tool_use", id: "toolu_read", name: "read_current_document", input: {mode: "outline"}}]},
      {role: "user", content: [{type: "tool_result", tool_use_id: "toolu_read", content: '{"nodes":[]}'}]},
    ])
    expect(toolHandler.mock.calls).toHaveLength(2)
  })

  it("drops signed Claude thinking before submitting a trimmed tool history", async () => {
    const fetch = vi.fn()
    for(let i = 1; i <= 8; i++) {
      fetch.mockResolvedValueOnce(response({stop_reason: "tool_use", content: [
        {type: "thinking", thinking: "Inspect the next block.", signature: `signed-${i}`},
        {type: "tool_use", id: `read-${i}`, name: "inspect_elements", input: {selector: `#block-${i}`}},
      ]}))
    }
    fetch.mockResolvedValueOnce(response({stop_reason: "end_turn", content: [{type: "text", text: "Read the blocks."}]}))
    const toolHandler = vi.fn(async (call: {name: string}) => call.name === "inspect_elements"
      ? {elements: [{html: "<p>" + "some author text ".repeat(600) + "</p>"}]}
      : {})
    await expect(completeAIConversation({provider: createAIProvider("claude"), model: "claude-haiku-5-5", effort: "low",
      apiKey: "test-key", readOnly: true, messages: [{role: "user", content: "Explain the document."}], fetch, toolHandler}))
      .resolves.toBe("Read the blocks.")
    const request = fetch.mock.calls.find(([, init]) => init.body.includes("Earlier context was omitted"))
    expect(fetch.mock.calls[1][1].body).toContain('"signature":"signed-1"')
    expect(request?.[1].body).not.toContain('"signature"')
    expect(request?.[1].body).toContain('"type":"tool_result"')
  })

  it("only sends historical media when the latest request refers to it", async () => {
    const fetch = vi.fn().mockImplementation(() => answer("Done"))
    const toolHandler = vi.fn().mockResolvedValue({})
    const attachment = {id: "photo", name: "river.png", mimeType: "image/png", size: 12, kind: "image" as const, data: "data:image/png;base64,abc"}
    const earlier = {role: "user" as const, content: "Use this photo.", attachments: [attachment]}
    const complete = (content: string) => completeAIConversation({...config, fetch, toolHandler, readOnly: true,
      messages: [earlier, {role: "user", content}]})
    await complete("Explain the heading.")
    await complete("What color is the boat in river.png?")
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch.mock.calls[0][1].body).toContain(attachment.name)
    expect(fetch.mock.calls[0][1].body).not.toContain(attachment.data)
    expect(fetch.mock.calls[1][1].body).toContain(attachment.data)
  })

  it("only compacts overflowing history and reuses the summary for later edits", async () => {
    const fetch = vi.fn().mockImplementation(() => answer('{"summary":"The user calls the edition marker the blue flag."}'))
    const toolHandler = vi.fn()
    const prior: AIConversationMessage = {id: "earlier", role: "user", content: "Call it the blue flag. " + "field report ".repeat(2_000)}
    const recent: AIConversationMessage = {id: "recent", role: "assistant", content: "Accepted: Updated the edition marker."}
    const latest: AIConversationMessage = {id: "current", role: "user", content: "Put 🌊 next to my flag."}
    const options = {...config, fetch, toolHandler}
    await prepareAIConversation({...options, messages: [recent, latest]})
    expect(fetch).not.toHaveBeenCalled()
    const context = await prepareAIConversation({...options, messages: [prior, recent, latest]})
    expect(context.latest).toBe(latest)
    expect(context.memory).toEqual({through: "earlier", summary: "The user calls the edition marker the blue flag."})
    expect(context.history).toHaveLength(2)
    expect(fetch).toHaveBeenCalledOnce()
    const request = JSON.parse(fetch.mock.calls[0][1].body)
    expect(request).not.toHaveProperty("tools")
    expect(request.max_completion_tokens).toBe(1536)
    expect(request.messages.at(-1).content).not.toContain(latest.content)
    const followup = {...latest, id: "followup", content: "Now remove it."}
    const next = await prepareAIConversation({...options, messages: [prior, recent, latest, followup]}, context.memory)
    expect(next.history[0].content).toContain("blue flag")
    expect(next.latest).toBe(followup)
    expect(fetch).toHaveBeenCalledOnce()
    expect(toolHandler).not.toHaveBeenCalled()
  })

  it("drops complete exchanges and retries a provider context error without redoing editor actions", async () => {
    const original = "Look at the blue flag."
    const fetch = vi.fn()
      .mockResolvedValueOnce(toolReply("first", "read_current_document", {mode: "outline"}))
      .mockResolvedValueOnce(toolReply("second", "inspect_elements", {selector: "#flag"}))
      .mockResolvedValueOnce(response({error: {message: "This model's context window is full."}}, 400))
      .mockResolvedValueOnce(answer("It says hello."))
    const toolHandler = vi.fn().mockResolvedValue({target: "flag", html: "<p>Hello</p>"})
    await expect(completeAIConversation({...config, fetch, readOnly: true, toolHandler,
      messages: [{role: "user", content: original}]})).resolves.toBe("It says hello.")
    const retry = JSON.parse(fetch.mock.calls[3][1].body)
    expect(retry.messages.some((message: {content: string}) => message.content === original)).toBe(true)
    expect(retry.messages.some((message: {tool_call_id?: string}) => message.tool_call_id === "first")).toBe(false)
    expect(retry.messages.at(-1).tool_call_id).toBe("second")
    expect(retry.messages.at(-2).tool_calls[0].id).toBe("second")
    expect(retry.max_completion_tokens).toBe(8192)
    expect(toolHandler).toHaveBeenCalledTimes(3)
  })

  it("uses targeted read-only evidence to review a document that exceeds the snapshot budget", async () => {
    const original = "Set the document title to Riverwatch and make the last note say Ready."
    const fetch = vi.fn()
      .mockResolvedValueOnce(toolReply("audit", "inspect_elements", {selector: "#last"}))
      .mockResolvedValueOnce(answer('{"checks":[{"requirement":"Last note says Ready","observed":"The note says Wait","met":false,"verified":true},{"requirement":"Earlier notes remained unchanged","observed":"No comparison available","met":false,"verified":false}]}'))
    const toolHandler = vi.fn().mockResolvedValueOnce({html: "DISCARDED PARTIAL HTML", truncated: true,
      head: {title: "Riverwatch"}, layout: "document", total: 130_000})
      .mockResolvedValueOnce({elements: [{html: '<p id="last">Wait</p>'}]})
    await expect(reviewAIConversation({...config, fetch, toolHandler, messages: [{role: "user", content: original}]}))
      .resolves.toEqual({findings: ["Last note says Ready — The note says Wait"],
        unverified: ["Earlier notes remained unchanged — No comparison available"]})
    const first = JSON.parse(fetch.mock.calls[0][1].body)
    expect(first.messages).toContainEqual({role: "user", content: original})
    expect(fetch.mock.calls[0][1].body).toContain("Riverwatch")
    expect(fetch.mock.calls[0][1].body).not.toContain("DISCARDED PARTIAL HTML")
    expect(first.tools.map((tool: {function: {name: string}}) => tool.function.name)).toEqual(["read_current_document", "inspect_elements"])
    expect(toolHandler.mock.calls[1][0].arguments).toEqual({selector: "#last"})
  })

  it("gives the review the document theme and skips requirements for elements the document lacks", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(answer('{"checks":[{"requirement":"Teal accents","observed":"Accent 1 is #2e7d6b","met":true,"verified":true}]}'))
    const toolHandler = vi.fn().mockResolvedValue({html: "<h1>Energy</h1>", layout: "document", total: 15, theme: {"--ww-theme-accent-1": "#2e7d6b"}})
    await expect(reviewAIConversation({...config, fetch, toolHandler, messages: [{role: "user", content: "Suggest a design."}]})).resolves.toEqual({findings: [], unverified: []})
    const body = fetch.mock.calls[0][1].body
    expect(body).toContain('\\"--ww-theme-accent-1\\":\\"#2e7d6b\\"')
    expect(body).toContain("does not apply: leave it out")
  })

  it("tells the review what kind of widget each tag in the document is", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(answer('{"checks":[{"requirement":"Six tabs","observed":"Pages widget with six tabs","met":true,"verified":true}]}'))
    const toolHandler = vi.fn().mockImplementation(async (call: {name: string, arguments: {query?: string}}) => call.name === "list_widgets"
      ? {members: [{tagName: "webwriter-page", packageName: "@webwriter/pages", description: "One page"}, {tagName: "webwriter-pages", packageName: "@webwriter/pages", description: "Present content as slides or tabs."}]}
      : {html: "<webwriter-pages><webwriter-page>A</webwriter-page></webwriter-pages>", layout: "document", total: 60})
    await expect(reviewAIConversation({...config, fetch, toolHandler, messages: [{role: "user", content: "Use six tabs."}]})).resolves.toEqual({findings: [], unverified: []})
    expect(toolHandler.mock.calls.filter(([call]) => call.name === "list_widgets").map(([call]) => call.arguments.query)).toEqual(["webwriter-pages", "webwriter-page"])
    expect(fetch.mock.calls[0][1].body).toContain("@webwriter/pages: Present content as slides or tabs.")
  })
})

describe("OpenAI-compatible AI client", () => {
  it.each(["fetch", "body"])("times out a stalled provider %s and aborts its request", async stage => {
    vi.useFakeTimers()
    try {
      const stalled = new Promise<never>(() => {})
      const fetch = vi.fn().mockResolvedValue({ok: true, headers: new Headers(), text: () => stalled})
      if(stage === "fetch") fetch.mockReturnValue(stalled)
      const request = listAIModels(createAIProvider("ollama"), undefined, undefined, fetch)
      const failure = expect(request).rejects.toThrow("did not respond within two minutes")
      await vi.advanceTimersByTimeAsync(120_000)
      await failure
      expect(fetch.mock.calls[0][1].signal.aborted).toBe(true)
      expect(vi.getTimerCount()).toBe(0)
    }
    finally { vi.useRealTimers() }
  })

  it("bounds a stuck editor context request before contacting the provider", async () => {
    vi.useFakeTimers()
    try {
      const fetch = vi.fn()
      const toolHandler = vi.fn().mockReturnValue(new Promise(() => {}))
      const request = completeAIConversation({provider: createAIProvider("ollama"), model: "test", effort: "low", messages: [], fetch, toolHandler})
      const failure = expect(request).rejects.toThrow("editor did not finish read editor capabilities")
      await vi.advanceTimersByTimeAsync(30_000)
      await failure
      expect(toolHandler.mock.calls[0][1].signal.aborted).toBe(true)
      expect(fetch).not.toHaveBeenCalled()
      expect(vi.getTimerCount()).toBe(0)
    }
    finally { vi.useRealTimers() }
  })

  it("bounds the entire turn even when individual provider requests keep completing", async () => {
    vi.useFakeTimers()
    try {
      // Distinct replies, so the repeated-attempt guard does not end the turn first.
      let reply = 0
      const fetch = vi.fn().mockImplementation(() => new Promise(resolve => setTimeout(() => resolve(response({choices: [{message: {content: `Still planning ${++reply}`}}]})), 110_000)))
      const request = completeAIConversation({provider: createAIProvider("ollama"), model: "test", effort: "low", messages: [], fetch,
        toolHandler: vi.fn().mockResolvedValue({})})
      const failure = expect(request).rejects.toThrow("exceeded twenty minutes")
      await vi.advanceTimersByTimeAsync(1_200_000)
      await failure
      expect(fetch).toHaveBeenCalledTimes(11)
    }
    finally { vi.useRealTimers() }
  })

  it("stops promptly even when a provider ignores cancellation", async () => {
    const controller = new AbortController()
    const fetch = vi.fn().mockReturnValue(new Promise(() => {}))
    const request = completeAIConversation({provider: createAIProvider("ollama"), model: "test", effort: "low", messages: [], fetch,
      toolHandler: vi.fn().mockResolvedValue({}), signal: controller.signal})
    const failure = expect(request).rejects.toMatchObject({name: "AbortError"})
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
    controller.abort()
    await failure
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true)
  })

  it("reports each provider step and tool instead of an indefinite working label", async () => {
    const onProgress = vi.fn()
    await completeAIConversation({provider: createAIProvider("ollama"), model: "test", effort: "low", messages: [], readOnly: true,
      fetch: vi.fn().mockResolvedValue(response({choices: [{message: {content: "Done"}}]})), toolHandler: vi.fn().mockResolvedValue({}), onProgress})
    expect(onProgress.mock.calls.map(([message]) => message)).toEqual(["Using read editor capabilities…", "Waiting for test (step 1 of 16)…"])
  })

  it("advertises the original focused tools and prefers available widgets", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(toolReply("read", "read_current_document", {mode: "boundary"}))
      .mockResolvedValueOnce(toolReply("submit", "queue_document_change", {summary: "Add a note.", operations: [{type: "insert_html", target: "t", position: "append", html: "<p>Prompt</p>"}]}))
    await completeAIConversation({provider: createAIProvider("ollama"), model: "test", effort: "medium", messages: [],
      fetch, toolHandler: vi.fn(async call => call.name === "read_current_document" ? {target:"t"} : {status:"queued"})})
    const body = JSON.parse(fetch.mock.calls[0][1].body)
    expect(body.stream).toBe(true)
    expect(body.messages[0].content).toContain("Prefer a suitable available widget over a static SVG or image")
    expect(body.messages[0].content).toContain("use an automaton widget for an automaton")
    expect(body.messages[0].content).toContain("read its package with read_widget_reference")
    expect(body.messages[0].content).toContain("inserting an empty widget does not fulfill")
    expect(body.messages[0].content).toContain("Use a working WebWriter widget at every prompt that asks learners to respond or act")
    expect(body.messages[0].content).toContain("including ungraded reflections and open-ended questions")
    expect(body.messages[0].content).toContain("Where answer checking serves the task")
    expect(body.messages[0].content).toContain("Keep read-only explanations, examples and sources as ordinary document content")
    expect(body.messages[0].content).toContain("Make a printable or static version only on explicit request")
    // WebWriter and Edumix share the learning resource guidance and review checklist.
    for(const rule of aiGuidance.learningMaterial) expect(body.messages[0].content).toContain(rule)
    expect(aiReviewChecklist).toEqual(aiGuidance.review)
    expect(aiTools.map(tool => tool.function.name)).toEqual([
      "read_editor_capabilities", "read_current_document", "read_current_selection", "inspect_elements", "list_widgets",
      "search_media", "read_widget_reference", "install_widget_packages", "read_widget_documentation", "queue_document_change",
      "check_document_change",
    ])
  })

  it.each(["old backend", "unsupported streaming"])("falls back to JSON for %s", async kind => {
    const fetch = vi.fn().mockResolvedValueOnce(kind === "old backend" ? response({controller: {}}) : response({error: {message: "stream is not supported"}}, 400))
      .mockResolvedValueOnce(response({choices: [{message: {content: "Done"}}]}))
    await expect(completeAIConversation({provider: createAIProvider("ollama"), model: "test", effort: "low", messages: [], readOnly: true,
      fetch, toolHandler: vi.fn().mockResolvedValue({})})).resolves.toBe("Done")
    expect(JSON.parse(fetch.mock.calls[0][1].body).stream).toBe(true)
    expect(JSON.parse(fetch.mock.calls[1][1].body).stream).toBe(false)
  })

  it("assembles fragmented streamed tool arguments and preserves private reasoning", async () => {
    const events = [
      ': keep-alive\r\n\r\n',
      'data: ' + JSON.stringify({choices: [{index: 0, delta: {reasoning_content: "Private reasoning"}}]}) + '\n\n',
      'data: ' + JSON.stringify({choices: [{index: 0, delta: {tool_calls: [{index: 0, id: "read-1", function: {name: "read_current_document", arguments: '{"mode":'}}]}}]}) + '\n\n',
      'data: ' + JSON.stringify({choices: [{index: 0, delta: {tool_calls: [{index: 0, function: {arguments: '"html"}'}}]}, finish_reason: "tool_calls"}]}) + '\n\n',
      'data: [DONE]\n\n',
    ].join('')
    const encoded = new TextEncoder().encode(events)
    const stream = new ReadableStream({start(controller) {
      for(let index = 0; index < encoded.length; index += 7) controller.enqueue(encoded.slice(index, index + 7))
      controller.close()
    }})
    const fetch = vi.fn().mockResolvedValueOnce(new Response(stream, {headers: {"Content-Type": "text/event-stream"}}))
      .mockResolvedValueOnce(response({choices: [{message: {content: "Read complete"}}]}))
    const toolHandler = vi.fn().mockResolvedValue({status: "ok", html: "<p>Hello</p>", target: "body"})
    const onProgress = vi.fn()
    await expect(completeAIConversation({provider: createAIProvider("ollama"), model: "test", effort: "low", messages: [], fetch, toolHandler, onProgress, readOnly: true})).resolves.toBe("Read complete")
    expect(toolHandler).toHaveBeenCalledWith(expect.objectContaining({name: "read_current_document", arguments: {mode: "html"}}), expect.anything())
    expect(JSON.parse(fetch.mock.calls[1][1].body).messages).toContainEqual(expect.objectContaining({role: "assistant", reasoning_content: "Private reasoning"}))
    expect(onProgress.mock.calls.flat().join(" ")).not.toContain("Private reasoning")
  })

  it.each(["error", "length"])("rejects a %s stream before executing partial tools", async failure => {
    const event = failure === "error" ? {error: {message: "Provider unavailable"}}
      : {choices: [{index: 0, delta: {tool_calls: [{index: 0, id: "edit", function: {name: "queue_document_change", arguments: '{"summary":'}}]}, ...(failure === "length" ? {finish_reason: "length"} : {})}]}
    const fetch = vi.fn().mockImplementation(async () => new Response('data: ' + JSON.stringify(event) + '\n\n', {headers: {"Content-Type": "text/event-stream"}}))
    const toolHandler = vi.fn().mockResolvedValue({})
    await expect(completeAIConversation({provider: createAIProvider("ollama"), model: "test", effort: "low", messages: [], fetch, toolHandler})).rejects.toThrow(
      failure === "error" ? "Provider unavailable" : "output limit")
    expect(toolHandler).toHaveBeenCalledOnce()
    // An answer cut off at the output limit is asked for once more, with twice the room.
    if(failure === "length") expect(fetch.mock.calls.map(call => JSON.parse(call[1].body).max_completion_tokens)).toEqual([8_192, 16_384])
  })

  it("asks again with low effort when reasoning uses the whole output limit, and keeps that effort", async () => {
    const thinking = {choices: [{index: 0, delta: {reasoning_content: "Checking the grid again…"}, finish_reason: "length"}]}
    const read = {choices: [{message: {content: null, tool_calls: [{id: "read-1", type: "function", function: {name: "read_current_document", arguments: '{"mode":"html"}'}}]}}]}
    const fetch = vi.fn().mockResolvedValueOnce(new Response('data: ' + JSON.stringify(thinking) + '\n\n', {headers: {"Content-Type": "text/event-stream"}}))
      .mockResolvedValueOnce(response(read))
      .mockResolvedValueOnce(response({choices: [{message: {content: "Read complete"}}]}))
    const onProgress = vi.fn()
    await expect(completeAIConversation({provider: createAIProvider("ollama"), model: "test", effort: "high", messages: [], readOnly: true,
      fetch, onProgress, toolHandler: vi.fn().mockResolvedValue({status: "ok", html: "<p>Hello</p>", target: "body"})})).resolves.toBe("Read complete")
    expect(fetch.mock.calls.map(call => JSON.parse(call[1].body).reasoning_effort)).toEqual(["high", "low", "low"])
    expect(onProgress.mock.calls.flat().join(" ")).toContain("less reasoning")
  })

  it("says when a model used the whole output limit for reasoning without answering", async () => {
    const thinking = {choices: [{index: 0, delta: {reasoning_content: "Checking the grid again…"}, finish_reason: "length"}]}
    const fetch = vi.fn().mockImplementation(async () => new Response('data: ' + JSON.stringify(thinking) + '\n\n', {headers: {"Content-Type": "text/event-stream"}}))
    await expect(completeAIConversation({provider: createAIProvider("ollama"), model: "test", effort: "low", messages: [], readOnly: true,
      fetch, toolHandler: vi.fn().mockResolvedValue({})})).rejects.toMatchObject({unanswered: true, message: expect.stringContaining("for reasoning")})
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it("sends a truncated stream again, and rejects it before executing partial tools when it stays truncated", async () => {
    vi.useFakeTimers()
    try {
      const event = {choices: [{index: 0, delta: {tool_calls: [{index: 0, id: "edit", function: {name: "queue_document_change", arguments: '{"summary":'}}]}}]}
      const fetch = vi.fn().mockImplementation(async () => new Response('data: ' + JSON.stringify(event) + '\n\n', {headers: {"Content-Type": "text/event-stream"}}))
      const toolHandler = vi.fn().mockResolvedValue({})
      const onProgress = vi.fn()
      const failure = expect(completeAIConversation({provider: createAIProvider("ollama"), model: "test", effort: "low", messages: [], fetch, toolHandler, onProgress}))
        .rejects.toThrow("ended before completion")
      await vi.advanceTimersByTimeAsync(60_000)
      await failure
      // Three more attempts, 2, 6 and 18 seconds apart; only the capability prefetch reached the editor.
      expect(fetch).toHaveBeenCalledTimes(4)
      expect(toolHandler).toHaveBeenCalledOnce()
      expect(onProgress.mock.calls.flat()).toContain("Ollama did not answer (The provider response stream ended before completion). Trying again in 2 s…")
    }
    finally { vi.useRealTimers() }
  })

  it("continues after a provider recovers from an overload", async () => {
    vi.useFakeTimers()
    try {
      const fetch = vi.fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({error: {message: "Overloaded"}}), {status: 529, headers: {"retry-after": "5"}}))
        .mockResolvedValueOnce(response({choices: [{message: {content: "Done"}}]}))
      const request = completeAIConversation({provider: createAIProvider("ollama"), model: "test", effort: "low", messages: [], readOnly: true,
        fetch, toolHandler: vi.fn().mockResolvedValue({})})
      await vi.advanceTimersByTimeAsync(4_000)
      expect(fetch).toHaveBeenCalledOnce()
      await vi.advanceTimersByTimeAsync(1_000)
      await expect(request).resolves.toBe("Done")
      expect(fetch).toHaveBeenCalledTimes(2)
    }
    finally { vi.useRealTimers() }
  })

  it("does not retry credential errors", async () => {
    const fetch = vi.fn().mockResolvedValue(response({error: {message: "Invalid API key"}}, 401))
    await expect(completeAIConversation({provider: createAIProvider("ollama"), model: "test", effort: "low", messages: [], readOnly: true,
      fetch, toolHandler: vi.fn().mockResolvedValue({})})).rejects.toThrow()
    expect(fetch).toHaveBeenCalledOnce()
  })

  it("uses the nearest reasoning effort a model lists, and reads typed content parts", async () => {
    const thinking = {choices: [{index: 0, delta: {content: [{type: "thinking", thinking: [{type: "text", text: "Private"}]}]}}]}
    const text = {choices: [{index: 0, delta: {content: [{type: "text", text: "Done"}]}, finish_reason: "stop"}]}
    const fetch = vi.fn()
      .mockResolvedValueOnce(response({message: "reasoning_effort 'medium' is not supported for this model; supported values: ['none', 'low', 'high', 'xhigh', 'max']"}, 400))
      .mockResolvedValueOnce(new Response(`data: ${JSON.stringify(thinking)}\n\ndata: ${JSON.stringify(text)}\n\ndata: [DONE]\n\n`, {headers: {"Content-Type": "text/event-stream"}}))
    const onProgress = vi.fn()
    const providerQuirks = {}
    const options = {provider: createAIProvider("mistral"), apiKey: "test-key", model: "test", messages: [], readOnly: true,
      fetch, toolHandler: vi.fn().mockResolvedValue({}), providerQuirks}
    await expect(completeAIConversation({...options, effort: "medium", onProgress})).resolves.toBe("Done")
    expect(JSON.parse(fetch.mock.calls[1][1].body).reasoning_effort).toBe("high")
    expect(onProgress.mock.calls.flat()).toContain("test: thinking…")
    expect(onProgress.mock.calls.flat().join(" ")).not.toContain("Private")
    // Later conversations of the same request start with the effort the model offers, for the effort it was offered for.
    fetch.mockImplementation(async () => response({choices: [{message: {content: "Again"}}]}))
    await expect(completeAIConversation({...options, effort: "medium"})).resolves.toBe("Again")
    await expect(completeAIConversation({...options, effort: "low"})).resolves.toBe("Again")
    expect(fetch.mock.calls.slice(2).map(call => JSON.parse(call[1].body).reasoning_effort)).toEqual(["high", "low"])
  })

  it("stops replaying reasoning text that a provider refuses", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(response({choices: [{message: {reasoning_content: "Read first", tool_calls: [{id: "read", function: {name: "read_current_document", arguments: "{}"}}]}}]}))
      .mockResolvedValueOnce(response({detail: [{type: "extra_forbidden", loc: ["body", "messages", 2, "assistant", "reasoning_content"], msg: "Extra inputs are not permitted"}]}, 422))
      .mockResolvedValueOnce(response({choices: [{message: {content: "Done"}}]}))
    await expect(completeAIConversation({provider: createAIProvider("mistral"), apiKey: "test-key", model: "test", effort: "low", messages: [], readOnly: true,
      fetch, toolHandler: vi.fn().mockResolvedValue({status: "ok", html: "<p>Hi</p>", target: "body"})})).resolves.toBe("Done")
    expect(fetch.mock.calls[1][1].body).toContain("reasoning_content")
    expect(fetch.mock.calls[2][1].body).not.toContain("reasoning_content")
  })

  it.each([
    ["keep-alive-only", [": keep-alive\n\n"], "did not start responding within five minutes", 300_000],
    ["stalled", ["data: " + JSON.stringify({choices: [{index: 0, delta: {reasoning_content: "Thinking"}}]}) + "\n\n"], "did not respond within two minutes", 120_000],
  ] as const)("times out %s streams once more, then releases the reader", async (_kind, events, message, wait) => {
    vi.useFakeTimers()
    try {
      const cancel = vi.fn()
      const bodies: ReadableStream[] = []
      const fetch = vi.fn().mockImplementation(async () => {
        const body = new ReadableStream({start(controller) { for(const event of events) controller.enqueue(new TextEncoder().encode(event)) }, cancel})
        bodies.push(body)
        return new Response(body, {headers: {"Content-Type": "text/event-stream"}})
      })
      const onProgress = vi.fn()
      const request = completeAIConversation({provider: createAIProvider("ollama"), model: "test", effort: "low", messages: [],
        fetch, toolHandler: vi.fn().mockResolvedValue({}), onProgress})
      const failure = expect(request).rejects.toThrow(message)
      await vi.advanceTimersByTimeAsync(2 * wait + 2_000)
      await failure
      expect(fetch).toHaveBeenCalledTimes(2)
      expect(cancel).toHaveBeenCalledTimes(2)
      expect(bodies.every(body => !body.locked)).toBe(true)
      expect(onProgress.mock.calls.flat()).toContain(`test: ${events[0].startsWith(":") ? "request accepted, waiting for output" : "thinking"} (${wait / 1000 - 1}s)…`)
      expect(vi.getTimerCount()).toBe(0)
    }
    finally { vi.useRealTimers() }
  })

  it("lists provider models with the configured bearer credential", async () => {
    const provider = createAIProvider("openai")
    const fetch = vi.fn().mockResolvedValue(response({data: [{id: "model-b"}, {id: "model-a"}]}))

    await expect(listAIModels(provider, "test-key", undefined, fetch)).resolves.toEqual(["model-a", "model-b"])
    expect(fetch).toHaveBeenCalledWith("https://api.openai.com/v1/models", expect.objectContaining({
      headers: expect.objectContaining({Authorization: "Bearer test-key"}),
      credentials: "omit",
      redirect: "error",
    }))
  })

  it("supports API-key header authentication used by compatible gateways", async () => {
    const provider = {...createAIProvider("openai"), auth: "api-key" as const}
    const fetch = vi.fn().mockResolvedValue(response({data: []}))

    await listAIModels(provider, "test-key", undefined, fetch)

    expect(fetch).toHaveBeenCalledWith("https://api.openai.com/v1/models", expect.objectContaining({
      headers: expect.objectContaining({"api-key": "test-key"}),
    }))
    expect((fetch.mock.calls[0][1] as RequestInit).headers).not.toHaveProperty("Authorization")
  })

  it("calls Claude directly with its key header and Anthropic's browser opt-in", async () => {
    const fetch = vi.fn().mockResolvedValue(response({data: [{id: "claude-opus-5-5"}, {id: "claude-sonnet-5-5"}]}))

    await expect(listAIModels(createAIProvider("claude"), "test-key", undefined, fetch)).resolves.toEqual(["claude-opus-5-5", "claude-sonnet-5-5"])

    const [url, init] = fetch.mock.calls[0] as [string, RequestInit]
    expect(url).toBe("https://api.anthropic.com/v1/models")
    expect(init.headers).toEqual(expect.objectContaining({
      "x-api-key": "test-key",
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    }))
    expect(init.headers).not.toHaveProperty("Authorization")
    expect(init).toEqual(expect.objectContaining({credentials: "omit", referrerPolicy: "no-referrer"}))
  })

  it("lists Gemini models by the IDs its chat endpoint expects and reports wrapped errors", async () => {
    const provider = createAIProvider("gemini")
    const fetch = vi.fn().mockResolvedValue(response({data: [{id: "models/gemini-flash-latest"}, {id: "models/gemini-pro-latest"}]}))

    await expect(listAIModels(provider, "test-key", undefined, fetch)).resolves.toEqual(["gemini-flash-latest", "gemini-pro-latest"])
    expect(fetch).toHaveBeenCalledWith("https://generativelanguage.googleapis.com/v1beta/openai/models",
      expect.objectContaining({headers: expect.objectContaining({Authorization: "Bearer test-key"})}))

    fetch.mockResolvedValue(response([{error: {code: 400, message: "Please pass a valid API key", status: "INVALID_ARGUMENT"}}], 400))
    await expect(completeAIConversation({provider, model: "gemini-flash-latest", effort: "low", readOnly: true,
      messages: [{role: "user", content: "Explain only"}], apiKey: "test-key", fetch, toolHandler: vi.fn().mockResolvedValue({})}))
      .rejects.toThrow(/^Please pass a valid API key$/)
  })

  it("retries without reasoning effort when a provider rejects it as an unknown field", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(response({object: "error", message: {detail: [{type: "extra_forbidden", loc: ["body", "reasoning_effort"], msg: "Extra inputs are not permitted"}]}}, 422))
      .mockResolvedValueOnce(response({choices: [{message: {content: "Explained."}}]}))

    await expect(completeAIConversation({provider: createAIProvider("mistral"), apiKey: "test-key", model: "mistral-medium-latest",
      effort: "high", readOnly: true, messages: [{role: "user", content: "Explain only"}], fetch, toolHandler: vi.fn().mockResolvedValue({})}))
      .resolves.toBe("Explained.")

    const bodies = fetch.mock.calls.map(([, init]) => JSON.parse((init as RequestInit).body as string))
    expect(fetch.mock.calls[0][0]).toBe("https://api.mistral.ai/v1/chat/completions")
    expect(bodies[0].reasoning_effort).toBe("high")
    expect(bodies[1]).not.toHaveProperty("reasoning_effort")
  })

  it("keeps tools on reasoning models that accept them only without reasoning", async () => {
    const message = "Function tools with reasoning_effort are not supported for gpt-6-luna in /v1/chat/completions. To use function tools, use /v1/responses or set reasoning_effort to 'none'."
    const fetch = vi.fn()
      .mockResolvedValueOnce(response({error: {message, type: "invalid_request_error", param: "reasoning_effort"}}, 400))
      .mockResolvedValue(response({choices: [{message: {content: "Explained."}}]}))

    // An OpenAI-compatible endpoint other than OpenAI's own, which the editor reaches through chat completions.
    const provider = {...createAIProvider("custom"), baseUrl: "https://compatible.example/v1", auth: "bearer" as const}
    await expect(completeAIConversation({provider, apiKey: "test-key", model: "gpt-6-luna",
      effort: "medium", readOnly: true, messages: [{role: "user", content: "Explain only"}], fetch, toolHandler: vi.fn().mockResolvedValue({})}))
      .resolves.toBe("Explained.")

    const bodies = fetch.mock.calls.map(([, init]) => JSON.parse((init as RequestInit).body as string))
    expect(bodies.map(body => body.reasoning_effort)).toEqual(["medium", "none"])
    expect(bodies.every(body => body.tools?.length)).toBe(true)
  })

  it("sends OpenAI's own models through the Responses API with tools and reasoning", async () => {
    const fetch = vi.fn().mockResolvedValue(response({output: [{type: "message", content: [{type: "output_text", text: "Explained."}]}]}))
    await expect(completeAIConversation({provider: createAIProvider("openai"), apiKey: "test-key", model: "gpt-6-luna",
      effort: "medium", readOnly: true, messages: [{role: "user", content: "Explain only"}], fetch, toolHandler: vi.fn().mockResolvedValue({})}))
      .resolves.toBe("Explained.")
    const [url, init] = fetch.mock.calls[0]
    expect(String(url)).toMatch(/\/responses$/)
    expect(JSON.parse((init as RequestInit).body as string)).toMatchObject({model: "gpt-6-luna", store: false, reasoning: {effort: "medium"}, tools: expect.any(Array)})
  })

  it("refuses to call a keyed provider without the user's key", async () => {
    const fetch = vi.fn()
    await expect(listAIModels(createAIProvider("deepseek"), undefined, undefined, fetch)).rejects.toThrow(/^This provider's API key is locked or missing/)
    expect(fetch).not.toHaveBeenCalled()
  })

  it("executes document tool calls and returns their output to the model", async () => {
    const provider = {...createAIProvider("ollama"), models: ["test-model"], defaultModel: "test-model"}
    const fetch = vi.fn()
      .mockResolvedValueOnce(response({choices: [{message: {
        content: null,
        tool_calls: [{id: "call-1", type: "function", function: {name: "read_current_document", arguments: "{}"}}],
      }}]}))
      .mockResolvedValueOnce(response({choices: [{message: {content: "The document has one heading."}}]}))
    const toolHandler = vi.fn().mockResolvedValue({html: "<h1>Hello</h1>"})

    await expect(completeAIConversation({
      provider,
      model: "test-model",
      effort: "medium",
      messages: [{role: "user", content: "What is in this document?"}],
      readOnly: true,
      toolHandler,
      fetch,
    })).resolves.toBe("The document has one heading.")

    expect(toolHandler).toHaveBeenCalledWith(expect.objectContaining({name: "read_current_document"}), {signal: expect.any(AbortSignal)})
    const secondBody = JSON.parse((fetch.mock.calls[1][1] as RequestInit).body as string)
    expect(secondBody.messages).toEqual(expect.arrayContaining([
      expect.objectContaining({role: "tool", tool_call_id: "call-1", content: JSON.stringify({html: "<h1>Hello</h1>"})}),
    ]))
    expect(secondBody.messages.find((message: any) => message.role === "assistant")).not.toHaveProperty("reasoning_content")
  })

  it("sends image, text and PDF attachments as content parts the provider reads", async () => {
    const provider = {...createAIProvider("ollama"), models: ["vision"], defaultModel: "vision"}
    const fetch = vi.fn().mockResolvedValue(response({choices: [{message: {content: "Done"}}]}))

    await completeAIConversation({
      provider,
      model: "vision",
      effort: "low",
      readOnly: true,
      messages: [{
        role: "user",
        content: "Review these",
        attachments: [
          {id: "1", name: "image.png", mimeType: "image/png", size: 4, kind: "image", data: "data:image/png;base64,AQID"},
          {id: "2", name: "notes.txt", mimeType: "text/plain", size: 5, kind: "text", data: "hello"},
          {id: "3", name: "paper.pdf", mimeType: "application/pdf", size: 4, kind: "file", data: "data:application/pdf;base64,AQID"},
        ],
      }],
      toolHandler: vi.fn(),
      fetch,
      readPdfText: async () => ({text: "Page 1\nThe paper.", pages: 1}),
    })

    const body = JSON.parse((fetch.mock.calls[0][1] as RequestInit).body as string)
    const content = body.messages.find((message: {role: string}) => message.role === "user").content
    expect(content).toEqual(expect.arrayContaining([
      {type: "image_url", image_url: {url: "data:image/png;base64,AQID"}},
      expect.objectContaining({type: "text", text: expect.stringContaining("notes.txt")}),
      expect.objectContaining({type: "text", text: expect.stringContaining("Text read from the PDF paper.pdf")}),
    ]))
  })

  it("sends prefetched capabilities without fabricating an assistant tool call", async () => {
    const fetch = vi.fn().mockResolvedValue(response({choices: [{message: {content: "Ready."}}]}))
    const context = {selection: {kind: "none"}, tools: ["read_current_document"]}
    const toolHandler = vi.fn().mockResolvedValue(context)
    await completeAIConversation({
      provider: createAIProvider("ollama"), model: "deepseek-flash", effort: "medium",
      messages: [{role: "user", content: "Explain only."}], readOnly: true, toolHandler, fetch,
    })

    const body = JSON.parse(fetch.mock.calls[0][1].body)
    const instructions = body.messages[0].content
    expect(instructions).toContain("Include every requested point and comparison")
    expect(instructions).toContain("Inspect the live selection or relevant document passages before concluding")
    expect(instructions).toContain("Mention uncertainty only where missing evidence affects the answer")
    expect(instructions).toContain("Keep the document and installed packages unchanged")
    expect(body.tools.map((tool: {function: {name: string}}) => tool.function.name)).not.toContain("queue_document_change")
    expect(body.messages.some((message: any) => message.role === "assistant" || message.role === "tool")).toBe(false)
    expect(body.messages).toContainEqual({
      role: "user", content: expect.stringContaining(JSON.stringify(context)),
    })
    expect(toolHandler).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({name: "read_editor_capabilities"}), {signal: expect.any(AbortSignal)})
  })

  it.each(["Inspect the document first.\nThen choose a change.", ""])("preserves reasoning content %j across tool and repair requests", async reasoning => {
    const read = {
      content: null, reasoning_content: reasoning,
      tool_calls: [{id: "read", type: "function", function: {name: "read_current_document", arguments: "{}"}}],
    }
    const repair = {content: "I can add a poem.", reasoning_content: "Use the empty document."}
    const fetch = vi.fn()
      .mockResolvedValueOnce(response({choices: [{message: read}]}))
      .mockResolvedValueOnce(response({choices: [{message: repair}]}))
      .mockResolvedValueOnce(response({choices: [{message: {tool_calls: [{
        id: "edit", type: "function", function: {name: "queue_document_change", arguments: JSON.stringify({
          summary: "Add a poem.", operations: [{type: "replace_document", target: "body", html: "<p>A little poem.</p>", rewrite: true}],
        })},
      }]}}]}))
    const toolHandler = vi.fn(async call => call.name === "queue_document_change"
      ? {status: "queued"} : {target: "body", html: "", truncated: false})

    await expect(completeAIConversation({
      provider: createAIProvider("ollama"), model: "deepseek-flash", effort: "medium",
      messages: [{role: "user", content: "Add a poem."}], toolHandler, fetch,
    })).resolves.toBe("Queued: Add a poem.")

    const secondBody = JSON.parse(fetch.mock.calls[1][1].body)
    expect(secondBody.messages).toContainEqual({role: "assistant", ...read})
    const thirdBody = JSON.parse(fetch.mock.calls[2][1].body)
    expect(thirdBody.messages.filter((message: any) => message.role === "assistant")).toEqual([
      {role: "assistant", ...read}, {role: "assistant", ...repair},
    ])
  })

  it("recovers privately from questions and finishes only after an effective proposal", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(response({choices: [{message: {content: "What style would you like?"}}]}))
      .mockResolvedValueOnce(response({choices: [{message: {tool_calls: [
        {id: "read", function: {name: "read_current_document", arguments: "{}"}},
        {id: "edit", function: {name: "queue_document_change", arguments: JSON.stringify({summary: "Add a heading", operations: [{type: "replace_document", target: "body", html: "<h1>Hello</h1>", rewrite: true}]})}},
      ]}}]}))
    const toolHandler = vi.fn(async call => call.name.startsWith("read_") ? {html: "", target: "body"} : {status: "queued"})
    await expect(completeAIConversation({
      provider: {...createAIProvider("ollama"), customInstructions: ""}, model: "test", effort: "low",
      messages: [{role: "user", content: "Improve this"}], toolHandler, fetch,
    })).resolves.toBe("Queued: Add a heading.")
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(JSON.parse(fetch.mock.calls[1][1].body).messages).toContainEqual(expect.objectContaining({
      role: "user", content: expect.stringContaining("No document change was queued"),
    }))
  })

  it("exposes operation names and fields to providers that render basic object schemas", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(toolReply("read","read_current_document",{mode:"html"}))
      .mockRejectedValueOnce(new Error("stop after inspecting schema"))
    await completeAIConversation({provider: createAIProvider("ollama"), model: "test", effort: "low", messages: [], fetch, toolHandler: vi.fn().mockResolvedValue({target:"t"})}).catch(() => {})
    expect(JSON.parse(fetch.mock.calls[0][1].body).tools.map((t: any) => t.function.name)).not.toContain("queue_document_change")
    const tools = JSON.parse(fetch.mock.calls[1][1].body).tools
    const proposal = tools.find((tool: any) => tool.function.name === "queue_document_change").function
    const item = proposal.parameters.properties.operations.items
    expect(item.type).toBe("object")
    expect(item.properties.type.enum).toContain("insert_html")
    expect(item.properties.type.enum).toContain("replace_document")
    expect(item.properties).toHaveProperty("target")
    expect(item.properties).toHaveProperty("html")
    expect(proposal.description).toContain("insert_html(target, position, html)")
  })

  describe("attached files in a change", () => {
    const messages: AIConversationMessage[] = [{role: "user", content: "Use my photo", attachments: [
      {id: "fox-photo", name: "Fox photo.png", kind: "image", mimeType: "image/png", size: 4, data: "data:image/png;base64,Zm94"},
      {id: "notes", name: "notes.pdf", kind: "file", mimeType: "application/pdf", size: 4, data: "data:application/pdf;base64,cGRm"},
    ]}]

    it("keeps all originals separate from the checked and queued markup, including duplicate names", async () => {
      const first = new File([new Uint8Array([0xff, 0x81])], "notes.txt", {type: "text/plain"})
      const second = new File(["Second"], first.name, {type: first.type})
      const attachments = [first, second].map((file, index) => ({
        id: `notes-${index}`, name: file.name, size: file.size, mimeType: file.type, kind: "text" as const, file, data: "Decoded text",
      }))
      const operations = [{type: "insert_html", target: "body", position: "append",
        html: '<p><a href=attachment:notes-0>Original</a> <a href="attachment:notes-1">Second</a></p>'}]
      const fetch = vi.fn()
        .mockResolvedValueOnce(toolReply("read", "read_current_document", {mode: "boundary"}))
        .mockResolvedValueOnce(toolReply("insert", "queue_document_change", {summary: "Add the notes.", operations}))
      const toolHandler = vi.fn(async (call: AIDocumentToolCall) => {
        if(call.name === "read_current_document") return {target: "body"}
        if(call.name === "check_document_change" || call.name === "queue_document_change") {
          expect(call.arguments.operations).toEqual(operations)
          expect(call.attachmentFiles).toEqual([{id: "notes-0", file: first}, {id: "notes-1", file: second}])
        }
        return {status: call.name === "queue_document_change" ? "queued" : "checked"}
      })
      await expect(completeAIConversation({provider: createAIProvider("ollama"), model: "test", effort: "low", fetch,
        messages: [{role: "user", content: "Attach both notes.", attachments}], toolHandler})).resolves.toBe("Queued: Add the notes.")
      expect(fetch.mock.calls[0][1].body).toContain("attachment:notes-0")
      expect(fetch.mock.calls[0][1].body).toContain("attachment:notes-1")
    })

    it("tells the model each attached image's name", async () => {
      const fetch = vi.fn().mockResolvedValue(response({choices: [{message: {content: "A fox."}}]}))
      await completeAIConversation({provider: createAIProvider("ollama"), model: "test", effort: "low", messages, readOnly: true, fetch, toolHandler: vi.fn().mockResolvedValue({})})
      const content = JSON.parse(fetch.mock.calls[0][1].body).messages.find((message: {role: string}) => message.role === "user").content
      expect(content[1]).toEqual({type: "text", text: '\n\nAttached file: {"name":"Fox photo.png","mimeType":"image/png","reference":"attachment:fox-photo"}'})
      expect(content[2]).toMatchObject({type: "image_url"})
    })

    it("keeps the original file reference when the provider rejects image input", async () => {
      const fetch = vi.fn()
        .mockResolvedValueOnce(new Response('{"error":{"message":"This model does not support images"}}', {status: 400}))
        .mockResolvedValueOnce(response({choices: [{message: {content: "The image can be inserted."}}]}))
      await completeAIConversation({provider: createAIProvider("ollama"), model: "test", effort: "low", readOnly: true, fetch,
        messages: [{...messages[0], attachments: [messages[0].attachments![0]]}], toolHandler: vi.fn().mockResolvedValue({})})
      const user = JSON.parse(fetch.mock.calls[1][1].body).messages.find((message: {role: string}) => message.role === "user")
      expect(user.content).toContain("attachment:fox-photo")
      expect(user.content).not.toContain("base64")
    })
  })

  describe("check round", () => {
    const tool = (name: string, args: unknown) => response({choices: [{message: {tool_calls: [{id: `${name}-call`, function: {name, arguments: JSON.stringify(args)}}]}}]})
    const change = {summary: "Rename the slide.", operations: [{type: "replace_html", target: "slide", html: "<section><h2>Eclipses</h2></section>"}]}
    const lastToolMessage = (init: RequestInit) => JSON.parse(JSON.parse(String(init.body)).messages.at(-1).content)
    const editor = (findings: string[]) => vi.fn(async (call: {name: string}) => call.name === "check_document_change" ? {status: "checked", findings}
      : call.name === "queue_document_change" ? {status: "queued"} : {target: "slide", tagName: "section", html: "<section><h2>Tides</h2></section>", truncated: false})

    it("gives checking and queuing a change up to 90 seconds, for slower computers", async () => {
      vi.useFakeTimers()
      try {
        const fetch = vi.fn()
          .mockResolvedValueOnce(tool("read_current_document", {target: "slide"}))
          .mockResolvedValueOnce(tool("queue_document_change", change))
        const fast = editor([])
        const later = (ms: number, value: unknown) => new Promise(resolve => setTimeout(() => resolve(value), ms))
        const toolHandler = vi.fn((call: {name: string}) => call.name === "check_document_change" ? later(60_000, {status: "checked", findings: []})
          : call.name === "queue_document_change" ? later(80_000, {status: "queued"}) : fast(call))
        const result = completeAIConversation({provider: createAIProvider("ollama"), model: "test", effort: "low", messages: [], fetch, toolHandler})
        await vi.advanceTimersByTimeAsync(60_000)
        await vi.advanceTimersByTimeAsync(80_000)
        await expect(result).resolves.toBe("Queued: Rename the slide.")
      }
      finally { vi.useRealTimers() }
    })

    it("returns the findings once, then queues the change sent again", async () => {
      let check: any
      const fetch = vi.fn()
        .mockResolvedValueOnce(tool("read_current_document", {target: "slide"}))
        .mockResolvedValueOnce(tool("queue_document_change", change))
        .mockImplementationOnce(async (_url, init) => {
          check = lastToolMessage(init)
          return tool("queue_document_change", change)
        })
      const toolHandler = editor(["Removes the heading “Tides”."])
      const result = await completeAIConversation({provider: createAIProvider("ollama"), model: "test", effort: "low", messages: [], fetch, toolHandler})
      expect(result).toBe("Queued: Rename the slide.")
      expect(check).toMatchObject({status: "check", findings: ["Removes the heading “Tides”."], next: expect.stringContaining("call queue_document_change again")})
      expect(check).not.toHaveProperty("review")
      const queued = toolHandler.mock.calls.filter(([call]) => call.name === "queue_document_change")
      expect(queued).toHaveLength(1)
      expect((queued[0][0] as any).arguments.operations).toEqual(change.operations)
    })

    it("queues a change without findings directly unless the review is on", async () => {
      const fetch = vi.fn()
        .mockResolvedValueOnce(tool("read_current_document", {target: "slide"}))
        .mockResolvedValueOnce(tool("queue_document_change", change))
      const toolHandler = editor([])
      await expect(completeAIConversation({provider: createAIProvider("ollama"), model: "test", effort: "low", messages: [], fetch, toolHandler})).resolves.toBe("Queued: Rename the slide.")
      expect(fetch).toHaveBeenCalledTimes(2)
      expect(toolHandler.mock.calls.map(([call]) => call.name)).toContain("check_document_change")
    })

    it("asks for one review with the checklist and queues a corrected change without a second check", async () => {
      let check: any
      const corrected = {...change, operations: [{type: "insert_html", target: "slide", position: "after", html: "<section><h2>Eclipses</h2></section>"}]}
      const fetch = vi.fn()
        .mockResolvedValueOnce(tool("read_current_document", {target: "slide"}))
        .mockResolvedValueOnce(tool("queue_document_change", change))
        .mockImplementationOnce(async (_url, init) => {
          check = lastToolMessage(init)
          return tool("queue_document_change", corrected)
        })
      const toolHandler = editor([])
      await expect(completeAIConversation({provider: createAIProvider("ollama"), model: "test", effort: "low", messages: [], fetch, toolHandler, review: true}))
        .resolves.toBe("Queued: Rename the slide.")
      expect(check).toMatchObject({status: "check", review: expect.arrayContaining([expect.stringContaining("answer keys")])})
      expect(check).not.toHaveProperty("findings")
      expect(toolHandler.mock.calls.filter(([call]) => call.name === "check_document_change")).toHaveLength(1)
      const queued = toolHandler.mock.calls.filter(([call]) => call.name === "queue_document_change")
      expect((queued[0][0] as any).arguments.operations).toEqual(corrected.operations)
    })

    it("reminds a model that answers in chat after the check to queue the change", async () => {
      let reminder = ""
      const fetch = vi.fn()
        .mockResolvedValueOnce(tool("read_current_document", {target: "slide"}))
        .mockResolvedValueOnce(tool("queue_document_change", change))
        .mockResolvedValueOnce(response({choices: [{message: {content: "The change looks right."}}]}))
        .mockImplementationOnce(async (_url, init) => {
          reminder = JSON.parse(String(init.body)).messages.at(-1).content
          return tool("queue_document_change", change)
        })
      const toolHandler = editor(["Removes the heading “Tides”."])
      await expect(completeAIConversation({provider: createAIProvider("ollama"), model: "test", effort: "low", messages: [], fetch, toolHandler})).resolves.toBe("Queued: Rename the slide.")
      expect(reminder).toContain("The checked change is not queued yet")
    })

    it("returns the editor's refusal of an invalid change as an error, before any check round", async () => {
      let answer: any
      const fetch = vi.fn()
        .mockResolvedValueOnce(tool("read_current_document", {target: "slide"}))
        .mockResolvedValueOnce(tool("queue_document_change", change))
        .mockImplementationOnce(async (_url, init) => {
          answer = lastToolMessage(init)
          return tool("queue_document_change", change)
        })
      const toolHandler = vi.fn(async (call: {name: string}) => {
        if(call.name === "check_document_change") {
          if(!answer) throw new Error("Operations overlap")
          return {status: "checked", findings: []}
        }
        return call.name === "queue_document_change" ? {status: "queued"} : {target: "slide", html: "", truncated: false}
      })
      await expect(completeAIConversation({provider: createAIProvider("ollama"), model: "test", effort: "low", messages: [], fetch, toolHandler})).resolves.toBe("Queued: Rename the slide.")
      expect(answer).toMatchObject({status: "error", message: "Operations overlap"})
    })
  })

  it.each([
    {type: "replace", target: "body", html: "<h2>Mitosis</h2>"},
    {type: "replace_node", target: "body", content: "<h2>Mitosis</h2>"},
    {type: "prepend_child", target: "body", content: "<h2>Mitosis</h2>"},
    {type: "replace_document", content: "<h2>Mitosis</h2>"},
  ])("repairs the invalid $type operation emitted by the live model", async operation => {
    const tool = (name: string, args: unknown) => response({choices: [{message: {tool_calls: [{id: name, function: {name, arguments: JSON.stringify(args)}}]}}]})
    const fetch = vi.fn()
      .mockResolvedValueOnce(tool("read_current_document", {}))
      .mockResolvedValueOnce(tool("queue_document_change", {summary: "Add a mitosis introduction.", operations: [operation]}))
      .mockImplementationOnce(async (_url, init) => {
        const error = JSON.parse(JSON.parse(init.body).messages.at(-1).content)
        expect(error).toMatchObject({status: "invalid", diagnostics: [{code: "invalid_operation", operationIndex: 0, message: expect.stringContaining(operation.type === "replace_document" ? "target" : "insert_html")}]})
        return tool("queue_document_change", {summary: "Add a mitosis introduction.", operations: [{type: "insert_html", target: "body", position: "append", html: "<h2>Mitosis</h2>"}]})
      })
    const handler = vi.fn(async call => call.name === "queue_document_change" ? {status: "queued"} : {target: "body", tagName: "body", html: "<p></p>", truncated: false})
    const result = await completeAIConversation({provider: createAIProvider("ollama"), model: "test", effort: "low", messages: [], fetch, toolHandler: handler})
    expect(result).toBe("Queued: Add a mitosis introduction.")
    expect(handler.mock.calls.filter(([call]) => call.name === "queue_document_change")).toHaveLength(1)
  })

  it("reports the underlying tool error when proposal repair is exhausted", async () => {
    const fetch = vi.fn().mockImplementation(async () => response({choices: [{message: {tool_calls: [
      {id: "read", function: {name: "read_current_document", arguments: "{}"}},
      {id: "edit", function: {name: "queue_document_change", arguments: JSON.stringify({summary: "Add an introduction.", operations: [{type: "replace", target: "body", html: "<h2>Mitosis</h2>"}]})}},
    ]}}]}))
    const handler = vi.fn(async call => call.name === "queue_document_change" ? {status: "error", message: "Unsupported document operation"} : {target: "body", html: "", truncated: false})
    await expect(completeAIConversation({provider: createAIProvider("ollama"), model: "test", effort: "low", messages: [], fetch, toolHandler: handler}))
      .rejects.toThrow(/Unsupported operation type.*replace/)
  })

  it("does not count a failed or unread proposal as success", async () => {
    const fetch = vi.fn().mockImplementation(async () => response({choices: [{message: {tool_calls: [
      {id: "edit", function: {name: "queue_document_change", arguments: JSON.stringify({summary: "Add a heading", operations: [{type: "replace_document", target: "body", html: "<h1>Hello</h1>", rewrite: true}]})}},
    ]}}]}))
    const toolHandler = vi.fn()
    await expect(completeAIConversation({
      provider: createAIProvider("ollama"), model: "test", effort: "low", messages: [], toolHandler, fetch,
    })).rejects.toThrow("could not queue")
    expect(toolHandler).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({name: "read_editor_capabilities"}), expect.anything())
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it("explains how to recover from a target ID copied from an earlier read or turn", async () => {
    const tool = (name: string, args: unknown) => response({choices: [{message: {tool_calls: [{id: "call", function: {name, arguments: JSON.stringify(args)}}]}}]})
    const proposal = (target: string) => ({summary: "Add a factorial function.", operations: [{type: "insert_html", target, position: "append", html: "<p>Factorial</p>"}]})
    const fetch = vi.fn()
      .mockResolvedValueOnce(tool("queue_document_change", proposal("old-target")))
      .mockImplementationOnce(async (_url, init) => {
        const failure = JSON.parse(JSON.parse(init.body).messages.at(-1).content)
        expect(failure.message).toContain('Target "old-target"')
        expect(failure.message).toContain("NEW returned target ID")
        expect(failure.message).toContain("omit target to read BODY")
        return tool("read_current_document", {})
      })
      .mockResolvedValueOnce(tool("queue_document_change", proposal("fresh-body")))
    const toolHandler = vi.fn(async call => call.name === "queue_document_change" ? {status: "queued"} : {target: "fresh-body", html: "", truncated: false})
    await expect(completeAIConversation({provider: createAIProvider("ollama"), model: "test", effort: "low", messages: [], fetch, toolHandler}))
      .resolves.toBe("Queued: Add a factorial function.")
    expect(toolHandler.mock.calls.filter(([call]) => call.name === "queue_document_change")).toHaveLength(1)
  })

  it("allows progressing documentation reads beyond eight rounds", async () => {
    let round = 0
    const fetch = vi.fn(async () => {
      const name = round === 0 ? "read_current_document" : round < 10 ? "read_widget_documentation" : "queue_document_change"
      const args = round === 0 ? {} : round < 10 ? {packageName: "widget", version: "1.0.0", startLine: round * 100, lineCount: 100}
        : {summary: "Add a factorial example.", operations: [{type: "insert_html", target: "read-body", position: "append", html: "<p>Factorial</p>"}]}
      round++
      return response({choices: [{message: {tool_calls: [{id: `call-${round}`, function: {name, arguments: JSON.stringify(args)}}]}}]})
    })
    const toolHandler = vi.fn(async call => call.name === "queue_document_change" ? {status: "queued"} : {target: "read-body", html: "", truncated: false})
    await expect(completeAIConversation({provider: createAIProvider("ollama"), model: "test", effort: "low", messages: [], fetch, toolHandler}))
      .resolves.toBe("Queued: Add a factorial example.")
    expect(fetch).toHaveBeenCalledTimes(11)
  })

  it.each(["outline", "truncated"])("requires a complete fresh read after a %s read", async kind => {
    const tool = (name: string, args: unknown) => response({choices: [{message: {tool_calls: [{id: "call", function: {name, arguments: JSON.stringify(args)}}]}}]})
    const proposal = (target: string) => ({summary: "Add a paragraph.", operations: [{type: "insert_html", target, position: "append", html: "<p>New</p>"}]})
    const fetch = vi.fn()
      .mockResolvedValueOnce(tool("read_current_document", kind === "outline" ? {mode: "outline"} : {}))
      .mockResolvedValueOnce(tool("queue_document_change", proposal("incomplete-target")))
      .mockImplementationOnce(async (_url, init) => {
        expect(JSON.parse(JSON.parse(init.body).messages.at(-1).content).message).toContain("has not been completely read")
        return tool("read_current_document", {target: "incomplete-target", mode: "html"})
      })
      .mockResolvedValueOnce(tool("queue_document_change", proposal("fresh-target")))
    let reads = 0
    const toolHandler = vi.fn(async call => call.name === "queue_document_change" ? {status: "queued"}
      : call.name === "read_current_document" ? {target: ++reads === 1 ? "incomplete-target" : "fresh-target", html: "", truncated: reads === 1 && kind === "truncated"} : {})
    await expect(completeAIConversation({provider: createAIProvider("ollama"), model: "test", effort: "low", messages: [], fetch, toolHandler}))
      .resolves.toBe("Queued: Add a paragraph.")
    expect(toolHandler.mock.calls.filter(([call]) => call.name === "queue_document_change")).toHaveLength(1)
  })

  it("stops repeated unread proposals early with the underlying error", async () => {
    const fetch = vi.fn(async () => response({choices: [{message: {tool_calls: [{id: crypto.randomUUID(), function: {
      name: "queue_document_change", arguments: JSON.stringify({summary: "Add a factorial function.", operations: [{type: "insert_html", target: "body", position: "append", html: "<p>Factorial</p>"}]}),
    }}]}}]}))
    await expect(completeAIConversation({provider: createAIProvider("ollama"), model: "test", effort: "low", messages: [], fetch, toolHandler: vi.fn()}))
      .rejects.toThrow(/same unsuccessful attempt three times.*Target "body"/)
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it("validates concise declarative proposal summaries and explicit read-only requests", () => {
    for(const value of ["", "Which title?", "One. Two. Three.", "- A heading", "I have updated the heading.", "<p>Heading</p>"]) {
      expect(() => aiProposalSummary(value), value).toThrow()
    }
    expect(aiProposalSummary("Add a title. Preserve the introduction.")).toBe("Add a title. Preserve the introduction.")
    expect(requestsReadOnlyAI("What would improve this?")).toBe(false)
    expect(requestsReadOnlyAI("Explain the selection without editing")).toBe(true)
    expect(requestsReadOnlyAI("Do not change the document. Explain the options.")).toBe(true)
    expect(requestsReadOnlyAI("Improve the introduction but don't change the title.")).toBe(false)
    expect(requestsReadOnlyAI("Restyle this without changing the content.")).toBe(false)
  })

  it("repairs array arguments that a model sent as JSON text", () => {
    const operations = [{type: "insert_html", target: "t/1", position: "append", html: `<p>Say "hi" \\ [now]</p>`}]
    const text = JSON.stringify(operations)
    expect(normalizeAIToolArguments("queue_document_change", {summary: "Add it.", operations: text}).operations).toEqual(operations)
    // Stray closing brackets after a complete array are tolerated, nothing else is.
    expect(normalizeAIToolArguments("queue_document_change", {summary: "Add it.", operations: `${text}}]`}).operations).toEqual(operations)
    expect(normalizeAIToolArguments("queue_document_change", {summary: "Add it.", operations: `${text} trailing`}).operations).toBe(`${text} trailing`)
    expect(normalizeAIToolArguments("queue_document_change", {summary: "[not an array]", operations: "[{broken"}).summary).toBe("[not an array]")
    expect(normalizeAIToolArguments("inspect_elements", {targets: "[\"a\",\"b\"]"}).targets).toEqual(["a", "b"])
  })

  it("leaves out optional fields a model filled with empty values, but keeps required ones", () => {
    expect(normalizeAIToolArguments("read_widget_reference", {packageName: "@webwriter/tasks", version: "3.2.0", tagName: "", snippet: "Pairing"}))
      .toEqual({packageName: "@webwriter/tasks", version: "3.2.0", snippet: "Pairing"})
    expect(normalizeAIToolArguments("inspect_elements", {selector: "p", text: "", targets: ["t/7", ""], properties: [], offset: 0, limit: 10}))
      .toEqual({selector: "p", targets: ["t/7"], offset: 0, limit: 10})
    expect(normalizeAIToolArguments("queue_document_change", {summary: "Edit it.", nextPrompt: "", operations: [
      {type: "set_text", target: "t/1", text: "", position: "", html: "", selectionId: null, attributes: {}, styles: {}, layout: ""},
      {type: "insert_widget", target: "t/2", position: "after", memberId: "m", html: "", attributes: {}},
    ]})).toEqual({summary: "Edit it.", operations: [
      {type: "set_text", target: "t/1", text: ""},
      {type: "insert_widget", target: "t/2", position: "after", memberId: "m"},
    ]})
    expect(normalizeAIToolArguments("install_widget_packages", {packages: [{packageName: "@webwriter/pages", version: ""}]}))
      .toEqual({packages: [{packageName: "@webwriter/pages"}]})
  })

  it("closes lookups in the last steps of an edit and says how many steps are left", async () => {
    const call = (id: string, name: string, args: Record<string, unknown>) => response({choices: [{message: {content: null,
      tool_calls: [{id, type: "function", function: {name, arguments: JSON.stringify(args)}}]}}]})
    // Different queries each round, so the repeated-attempt guard stays out of it.
    const fetch = vi.fn().mockImplementation(async () => call(`c${fetch.mock.calls.length}`, "list_widgets", {query: `widget ${fetch.mock.calls.length}`}))
    const toolHandler = vi.fn().mockResolvedValue({members: []})
    await expect(completeAIConversation({provider: createAIProvider("ollama"), model: "test", effort: "low", fetch, toolHandler,
      messages: [{role: "user", content: "Add a quiz."}]})).rejects.toThrow("within the tool-call limit")
    expect(fetch).toHaveBeenCalledTimes(16)
    // Fourteen lookups ran; the last two were refused.
    expect(toolHandler.mock.calls.filter(([call]) => call.name === "list_widgets")).toHaveLength(14)
    const finalRequest = JSON.parse(fetch.mock.calls[15][1].body)
    const names = (request: typeof finalRequest) => request.tools.map((tool: {function: {name: string}}) => tool.function.name)
    expect(names(JSON.parse(fetch.mock.calls[13][1].body))).toContain("list_widgets")
    expect(names(finalRequest)).toEqual(expect.arrayContaining(["read_current_document", "queue_document_change"]))
    expect(names(finalRequest)).not.toContain("list_widgets")
    expect(names(finalRequest)).not.toContain("install_widget_packages")
    const last = finalRequest.messages.at(-1)
    expect(last.content).toContain("No steps are left for lookups in this todo")
    expect(last.content).toContain("This is the last step for this todo")
    expect(JSON.parse(fetch.mock.calls[13][1].body).messages.at(-1).content).toContain("3 steps are left for this todo")
  })

  it("ties package installs to the turn and requires fresh reads after the editor reloads", async () => {
    const call = (id: string, name: string, args: Record<string, unknown>) => response({choices: [{message: {content: null,
      tool_calls: [{id, type: "function", function: {name, arguments: JSON.stringify(args)}}]}}]})
    const queue = (target: string) => ({summary: "Add a simulation.", operations: [{type: "insert_html", target, position: "append", html: "<p>Sim</p>"}]})
    const fetch = vi.fn()
      .mockResolvedValueOnce(call("c1", "read_current_document", {}))
      .mockResolvedValueOnce(call("c2", "install_widget_packages", {packages: [{packageName: "@webwriter/simulation"}]}))
      .mockResolvedValueOnce(call("c3", "queue_document_change", queue("before/1")))
      .mockResolvedValueOnce(call("c4", "read_current_document", {}))
      .mockResolvedValueOnce(call("c5", "queue_document_change", queue("after/1")))
    let reads = 0
    const toolHandler = vi.fn(async (tool: {name: string}) => tool.name === "read_current_document"
      ? {target: ++reads === 1 ? "before/1" : "after/1", tagName: "body", html: "<p></p>"}
      : tool.name === "install_widget_packages" ? {status: "installed"} : tool.name === "queue_document_change" ? {status: "queued"} : {})
    await expect(completeAIConversation({provider: createAIProvider("ollama"), model: "test", effort: "low", fetch, toolHandler,
      messages: [{role: "user", content: "Make a worksheet"}]})).resolves.toBe("Queued: Add a simulation.")
    const calls = toolHandler.mock.calls.map(([tool]) => tool as {id: string, name: string, arguments: {operations?: {target: string}[]}})
    const installCall = calls.find(tool => tool.name === "install_widget_packages")!
    const queued = calls.filter(tool => tool.name === "queue_document_change")
    // The install and the proposal share the turn's ID prefix.
    expect(installCall.id.split("/")[0]).toBe(queued[0].id.split("/")[0])
    // The proposal with a pre-install target never reached the editor.
    expect(queued.map(tool => tool.arguments.operations![0].target)).toEqual(["after/1"])
    const repair = JSON.parse(fetch.mock.calls[3][1].body).messages.at(-1)
    expect(repair).toMatchObject({role: "tool", content: expect.stringContaining("has not been completely read")})
  })

  it("does not install packages in an explicitly read-only turn", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(response({choices: [{message: {content: null, tool_calls: [{id: "c1", type: "function",
        function: {name: "install_widget_packages", arguments: JSON.stringify({packages: [{packageName: "@webwriter/simulation"}]})}}]}}]}))
      .mockResolvedValueOnce(response({choices: [{message: {content: "Explained."}}]}))
    const toolHandler = vi.fn().mockResolvedValue({})
    await expect(completeAIConversation({provider: createAIProvider("ollama"), model: "test", effort: "low", readOnly: true, fetch, toolHandler,
      messages: [{role: "user", content: "Explain only"}]})).resolves.toBe("Explained.")
    expect(toolHandler.mock.calls.map(([tool]) => (tool as {name: string}).name)).toEqual(["read_editor_capabilities"])
    expect(JSON.parse(fetch.mock.calls[0][1].body).tools.map((tool: {function: {name: string}}) => tool.function.name)).not.toContain("install_widget_packages")
  })
})

it("keeps a suggested next prompt as one plain line and drops unusable ones", () => {
  expect(aiNextPrompt("  Add a quiz\n on the terms ")).toBe("Add a quiz on the terms")
  for(const value of [undefined, 3, "", "ok", "Use <b>bold</b>", "Run `code`", "x".repeat(201)]) expect(aiNextPrompt(value)).toBeUndefined()
})

describe("whole-document rewrites and PDFs", () => {
  it("refuses a whole-document rewrite the model has not confirmed", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(response({choices: [{message: {tool_calls: [
        {id: "read", function: {name: "read_current_document", arguments: "{}"}},
        {id: "edit", function: {name: "queue_document_change", arguments: JSON.stringify({summary: "Add a heading", operations: [{type: "replace_document", target: "body", html: "<h1>Hello</h1>"}]})}},
      ]}}]}))
      .mockResolvedValueOnce(response({choices: [{message: {tool_calls: [
        {id: "edit-2", function: {name: "queue_document_change", arguments: JSON.stringify({summary: "Add a heading", operations: [{type: "insert_html", target: "body", position: "prepend", html: "<h1>Hello</h1>"}]})}},
      ]}}]}))
    const toolHandler = vi.fn(async (call: {name: string}) => call.name.startsWith("read_") ? {html: "<p>Keep</p>", target: "body"} : {status: "queued"})
    await expect(completeAIConversation({provider: {...createAIProvider("ollama"), customInstructions: ""}, model: "test", effort: "low",
      messages: [{role: "user", content: "Add a heading"}], toolHandler, fetch})).resolves.toBe("Queued: Add a heading.")
    expect(JSON.parse(fetch.mock.calls[1][1].body).messages).toContainEqual(expect.objectContaining({role: "tool", content: expect.stringContaining("replace_document rewrites the whole document")}))
    expect(toolHandler.mock.calls.filter(([call]) => call.name === "queue_document_change")).toHaveLength(1)
  })

  const pdf = {id: "a", name: "worksheet.pdf", mimeType: "application/pdf", size: 4, kind: "file" as const, data: "data:application/pdf;base64,JVBERg=="}

  it("sends a PDF's text to providers that cannot read PDFs", async () => {
    const fetch = vi.fn().mockResolvedValue(response({choices: [{message: {content: "Explained."}}]}))
    const readPdfText = vi.fn().mockResolvedValue({text: "Page 1\nWork out 10% of 250.", pages: 1})
    await completeAIConversation({provider: createAIProvider("ollama"), model: "test", effort: "low", readOnly: true, fetch, toolHandler: vi.fn().mockResolvedValue({}),
      readPdfText, messages: [{role: "user", content: "Explain only", attachments: [pdf]}]})
    expect(readPdfText).toHaveBeenCalledWith(pdf.data, expect.any(AbortSignal))
    const parts = JSON.parse(fetch.mock.calls[0][1].body).messages.find((message: {role: string}) => message.role === "user").content
    expect(parts).toContainEqual({type: "text", text: expect.stringContaining("Text read from the PDF worksheet.pdf (1 page")})
    expect(JSON.stringify(parts)).not.toContain("JVBERg==")
  })

  it("says so when a PDF has no text, and gives OpenAI the PDF itself", async () => {
    const fetch = vi.fn().mockResolvedValue(response({choices: [{message: {content: "Explained."}}]}))
    await completeAIConversation({provider: createAIProvider("ollama"), model: "test", effort: "low", readOnly: true, fetch, toolHandler: vi.fn().mockResolvedValue({}),
      readPdfText: vi.fn().mockResolvedValue({text: " ", pages: 2}), messages: [{role: "user", content: "Explain only", attachments: [{...pdf, name: "scan.pdf"}]}]})
    expect(fetch.mock.calls[0][1].body).toContain("has no text that could be read")
    const openai = vi.fn().mockResolvedValue(response({output: [{type: "message", content: [{type: "output_text", text: "Explained."}]}]}))
    const readPdfText = vi.fn()
    await completeAIConversation({provider: createAIProvider("openai"), apiKey: "key", model: "gpt-6-luna", effort: "low", readOnly: true, fetch: openai, toolHandler: vi.fn().mockResolvedValue({}),
      readPdfText, messages: [{role: "user", content: "Explain only", attachments: [{...pdf, name: "openai.pdf"}]}]})
    expect(readPdfText).not.toHaveBeenCalled()
    expect(openai.mock.calls[0][1].body).toContain("input_file")
  })
})

it("recognizes German requests for an explanation only, but not German editing requests", () => {
  for(const prompt of [
    "Bitte nur erklären, nichts ändern.",
    "Erkläre mir nur, was die Aorta ist.",
    "Was bedeutet das? Ohne etwas zu ändern.",
    "Ändere nichts, ich will nur verstehen.",
    "Keine Änderungen bitte, nur eine Erklärung.",
    "Welches Jahr und Ereignis steht als letzter Meilenstein in der eingebetteten Zeitleiste (ignoriere Jahreszahlen aus dem Fließtext)? Verändere das Dokument nicht.",
    "Ändere das Dokument bitte nicht.",
    "Bitte ändern Sie das Dokument nicht.",
    "Bearbeite dieses Dokument bitte nicht!",
    "Bitte das Dokument nicht verändern.",
    "Bitte verändern Sie\ndas Dokument nicht. Nur eine Antwort.",
    "Bitte keine Änderungen am Dokument.",
  ]) {
    expect(requestsReadOnlyAI(prompt), prompt).toBe(true)
  }
  for(const prompt of [
    "Erkläre die Photosynthese in einem neuen Absatz.",
    "Ändere die Überschrift.",
    "Füge eine Tabelle hinzu, damit sich nichts verschiebt.",
    "Ergänze einen Absatz. Verändere die Überschrift nicht.",
    "Ändere das Dokument nicht vollständig, korrigiere nur die Rechtschreibung.",
    "Keine Änderungen am Titel. Ergänze einen Absatz darunter.",
    "Bitte die Seite nicht vollständig ändern. Ergänze nur die Beschriftung.",
  ]) {
    expect(requestsReadOnlyAI(prompt), prompt).toBe(false)
  }
})

describe("providers a cloud service offers", () => {
  const session: BackendSession = {
    kind: "webwriter-cloud-service", version: 1, authentication: "bearer", user: {id: "ada", name: "Ada"},
    apiBaseUrl: "https://cloud.example/api", collaborationUrl: "wss://cloud.example", adminUrl: "https://cloud.example/admin",
    capabilities: ["documents", "providers", "inference"],
  }
  const inferenceUrl = "https://cloud.example/api/inference/providers/edumix"
  /** The service forwards to OpenAI here, which it reaches through chat completions only. */
  const managed = (overrides: Partial<AIProviderConfig> = {}) => normalizeAIProvider({
    ...createAIProvider("openai"), id: "edumix", name: "edumix AI", models: ["gpt-6-luna"], defaultModel: "gpt-6-luna",
    managed: "backend", inferenceUrl, credentialStatus: "available", ...overrides,
  })
  const headers = (fetch: ReturnType<typeof vi.fn>, call = 0) => new Headers((fetch.mock.calls[call][1] as RequestInit).headers)

  it("lists models at the service's endpoint with its token and no key", async () => {
    const fetch = vi.fn().mockResolvedValue(response({data: [{id: "gpt-6-luna"}]}))
    const client = new BackendClient(session, fetch, "service-token")
    await expect(listAIModels(managed(), "never-sent", undefined, client.authorizedFetch)).resolves.toEqual(["gpt-6-luna"])
    expect(fetch.mock.calls[0][0]).toBe(`${inferenceUrl}/models`)
    expect(headers(fetch).get("Authorization")).toBe("Bearer service-token")
    expect([...headers(fetch).values()].join(" ")).not.toContain("never-sent")
    expect(fetch.mock.calls[0][1]).toEqual(expect.objectContaining({credentials: "omit", redirect: "error"}))
  })

  it("sends chats to the service's chat completions, never the Responses API, without upstream headers", async () => {
    const fetch = vi.fn().mockImplementation(async () => response({choices: [{message: {content: "Explained."}}]}))
    const client = new BackendClient(session, fetch, "service-token")
    for(const provider of [managed(), managed({preset: "claude", baseUrl: "https://api.anthropic.com/v1", auth: "x-api-key"})]) {
      fetch.mockClear()
      await expect(completeAIConversation({provider, apiKey: "never-sent", model: "gpt-6-luna", effort: "medium", readOnly: true,
        messages: [{role: "user", content: "Explain only"}], fetch: client.authorizedFetch, toolHandler: vi.fn().mockResolvedValue({})}))
        .resolves.toBe("Explained.")
      expect(fetch.mock.calls[0][0]).toBe(`${inferenceUrl}/chat/completions`)
      expect(JSON.parse((fetch.mock.calls[0][1] as RequestInit).body as string)).toEqual(expect.objectContaining({
        model: "gpt-6-luna", messages: expect.any(Array), tools: expect.any(Array),
      }))
      const sent = headers(fetch)
      expect(sent.get("Authorization")).toBe("Bearer service-token")
      expect(sent.has("x-api-key")).toBe(false)
      expect(sent.has("anthropic-dangerous-direct-browser-access")).toBe(false)
    }
  })

  it("gives a managed provider PDF text rather than the file the Responses API would take", async () => {
    const fetch = vi.fn().mockResolvedValue(response({choices: [{message: {content: "Read."}}]}))
    const readPdfText = vi.fn().mockResolvedValue({text: "Page text", pages: 1})
    await completeAIConversation({provider: managed(), model: "gpt-6-luna", effort: "low", readOnly: true, fetch, readPdfText,
      messages: [{role: "user", content: "Explain only", attachments: [{id: "a", name: "managed.pdf", mimeType: "application/pdf", size: 9, kind: "file", data: "data:application/pdf;base64,JVBERi0x"}]}],
      toolHandler: vi.fn().mockResolvedValue({})})
    expect(readPdfText).toHaveBeenCalledOnce()
    expect(fetch.mock.calls[0][0]).toBe(`${inferenceUrl}/chat/completions`)
  })

  it("refuses a managed provider without the service's endpoint, and keeps own-key providers on their API", async () => {
    const fetch = vi.fn().mockResolvedValue(response({data: []}))
    await expect(listAIModels({...managed(), inferenceUrl: undefined}, undefined, undefined, fetch)).rejects.toThrow("gave no endpoint")
    expect(fetch).not.toHaveBeenCalled()
    const client = new BackendClient(session, fetch, "service-token")
    await listAIModels(createAIProvider("openai"), "user-key", undefined, client.authorizedFetch)
    expect(fetch.mock.calls[0][0]).toBe("https://api.openai.com/v1/models")
    expect(headers(fetch).get("Authorization")).toBe("Bearer user-key")
  })
})

describe("signed-in Edumix catalog conversations", () => {
  const api = "https://school.example/api"
  const inferenceUrl = `${api}/inference/providers/test`
  const endpoint = `${api}/dataset/lookup`
  const model = "deepseek-v4-1-flash-1017"
  const provider = normalizeAIProvider({
    ...createAIProvider("mistral"), managed: "backend", inferenceUrl, datasetLookupUrl: endpoint,
  })
  const ref = "expectation:11111111-1111-4111-8111-111111111111"
  const answer = (content: string) => response({choices: [{message: {content}}]})
  const tools = (body: {tools?: {function: {name: string}}[]}) => (body.tools ?? []).map(tool => tool.function.name)

  it("enables catalog search from the original teacher request, then reads a returned handle", async () => {
    const wire: {tools?: {function: {name: string}}[], reasoning_effort: string, messages: unknown[]}[] = []
    const requests: unknown[] = []
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer fixture-service-token")
      expect(new Headers(init?.headers).has("X-Api-Key")).toBe(false)
      const body = JSON.parse(String(init?.body))
      if(url === endpoint) {
        requests.push(body)
        return response(body.tool === "search_edumix"
          ? {items: [{ref, kind: "expectation", title: "Compare lenses"}]}
          : {ref, kind: "expectation", title: "Compare lenses", content: "Compare focal lengths."})
      }
      expect(url).toBe(`${inferenceUrl}/chat/completions`)
      wire.push(body)
      if(wire.length === 1) return toolReply("search", "search_edumix", {query: "lenses", kinds: ["expectation"]})
      if(wire.length === 2) return toolReply("read", "inspect_edumix", {handle: "source1"})
      return answer("The expectation calls for comparing focal lengths.")
    })
    const backend = new BackendClient({
      kind: "webwriter-cloud-service", version: 1, authentication: "bearer", user: {id: "teacher", name: "Teacher"},
      apiBaseUrl: api, collaborationUrl: "wss://school.example", adminUrl: "https://school.example/admin",
      capabilities: ["providers", "inference"],
    }, fetch, "fixture-service-token")
    const toolHandler = vi.fn(async () => ({}))
    await expect(completeAIConversation({provider, model, effort: "high", readOnly: true, fetch: backend.authorizedFetch, toolHandler,
      messages: [{role: "user", content: "Explain the Edumix curriculum expectation for lenses."}],
    })).resolves.toContain("comparing focal lengths")
    expect(requests).toEqual([
      {tool: "search_edumix", arguments: {query: "lenses", kinds: ["expectation"], scope: "preferred", filters: {}}},
      {tool: "read_source", arguments: {ref}},
    ])
    expect(tools(wire[0]!)).toContain("search_edumix")
    expect(tools(wire[0]!)).not.toContain("inspect_edumix")
    expect(tools(wire[1]!)).toContain("inspect_edumix")
    expect(JSON.stringify(wire[1]!.messages)).toContain("source1")
    expect(JSON.stringify(wire)).not.toContain(ref)
    expect(wire.map(body => body.reasoning_effort)).toEqual(["high", "high", "high"])
    expect(toolHandler.mock.calls).toHaveLength(1)
  })

  it("ignores catalog requests from older history, document metadata and a generated todo", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(toolReply("forced", "search_edumix", {query: "lenses", kinds: ["expectation"]}))
      .mockResolvedValueOnce(answer("The heading describes lenses."))
    await expect(completeAIConversation({provider, model, effort: "high", readOnly: true, fetch,
      todo: {title: "Search the Edumix curriculum", index: 1, total: 1, completed: []},
      messages: [{id: "earlier", role: "user", content: "Search Edumix"}, {role: "user", content: "Explain this heading."}],
      toolHandler: vi.fn(async () => ({selection: {label: "Search Edumix"}})),
    })).resolves.toBe("The heading describes lenses.")
    for(const [url, init] of fetch.mock.calls) {
      expect(url).toBe(`${inferenceUrl}/chat/completions`)
      expect(tools(JSON.parse(init.body))).not.toContain("search_edumix")
    }
    expect(fetch.mock.calls[1][1].body).toContain("Edumix lookup is unavailable for this request")
  })

  it("carries verified evidence to the next todo even after the whole request budget is spent", async () => {
    const excerpt = "Measure changes in focal length."
    let providerCalls = 0
    const requests: {tools?: {function: {name: string}}[], messages: {role: string, content: unknown}[]}[] = []
    const proposal = (id: string, summary: string) => toolReply(id, "queue_document_change", {summary, operations: [
      {type: "insert_html", target: "target", position: "append", html: "<p>Lens exercise.</p>"},
    ]})
    const scripted = [
      answer('{"todos":["Add an introduction","Add a summary"]}'),
      toolReply("a", "search_edumix", {query: "lenses", kinds: ["expectation"]}),
      toolReply("b", "inspect_edumix", {handle: "source1"}),
      toolReply("c", "search_edumix", {query: "distance", kinds: ["expectation"]}),
      toolReply("d", "search_edumix", {query: "convex", kinds: ["expectation"]}),
      toolReply("read-first", "read_current_document", {mode: "boundary"}),
      proposal("queue-first", "Add an introduction."),
      toolReply("read-second", "read_current_document", {mode: "boundary"}),
      proposal("queue-second", "Add a summary."),
      answer('{"checks":[{"requirement":"Introduction and summary","observed":"Both present","met":true,"verified":true}]}'),
      answer("A fresh request."),
    ]
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const body = JSON.parse(String(init?.body))
      if(url === endpoint) return response(body.tool === "read_source"
        ? {ref, kind: "expectation", content: excerpt}
        : {items: [{ref, kind: "expectation", title: "Compare lenses"}]})
      expect(url).toBe(`${inferenceUrl}/chat/completions`)
      requests.push(body)
      return scripted[providerCalls++]!
    })
    const toolHandler = vi.fn(async (call: AIDocumentToolCall) => call.name === "queue_document_change" ? {status: "queued"}
      : call.name === "read_current_document" ? {target: "target", html: "<p>Lens exercise.</p>"} : {})
    const original = {role: "user" as const, content: "Use Edumix to add an introduction and summary."}
    const options = {provider, model, effort: "high" as const, fetch, toolHandler, messages: [original]}
    let fromPreviousTurn: Parameters<typeof completeAIConversation>[0]["datasetLookup"]
    await runAIEditTurn(options, {
      plan: vi.fn(), step: vi.fn(), split: vi.fn(), notice: vi.fn(), finish: vi.fn(),
      change: async next => {
        fromPreviousTurn = next.datasetLookup
        await completeAIConversation(next)
        return "accepted"
      },
    })
    const later = requests[7]!
    const carried = later.messages.find(message => typeof message.content === "string" && message.content.includes("Earlier Edumix evidence"))
    expect(carried).toMatchObject({role: "user", content: expect.stringContaining(excerpt)})
    expect(carried!.content).toContain('"handle":"source1"')
    expect(carried!.content).toContain('"remaining":0')
    expect(carried!.content).not.toContain(ref)
    expect(tools(later)).not.toContain("search_edumix")
    expect(tools(later)).not.toContain("inspect_edumix")
    expect(JSON.stringify(requests[0])).not.toContain("Earlier Edumix evidence")
    expect(JSON.stringify(requests[9])).not.toContain("Earlier Edumix evidence")

    await expect(completeAIConversation({...options, messages: [{...original}], datasetLookup: fromPreviousTurn,
      readOnly: true})).resolves.toBe("A fresh request.")
    expect(tools(requests[10]!)).toContain("search_edumix")
    expect(tools(requests[10]!)).not.toContain("inspect_edumix")
    expect(JSON.stringify(requests[10])).not.toContain(excerpt)
    expect(fetch.mock.calls.filter(([url]) => url === endpoint)).toHaveLength(4)
  })

  it("shares the lookup budget across editing todos and keeps planner and review high", async () => {
    let providerCalls = 0
    const requests: {tools?: {function: {name: string}}[], reasoning_effort: string}[] = []
    const phases: string[] = []
    const scripted = [
      {phase: "plan", response: answer('{"todos":["Add an introduction","Add a summary"]}')},
      ...["a", "b", "c"].map(query => ({phase: "first lookup", response: toolReply(query, "search_edumix", {query, kinds: ["expectation"]})})),
      {phase: "first read", response: toolReply("read-1", "read_current_document", {mode: "boundary"})},
      {phase: "first queue", response: toolReply("queue-1", "queue_document_change", {summary: "Add an introduction.", operations: [
        {type: "insert_html", target: "target", position: "append", html: "<p>Introduction</p>"},
      ]})},
      {phase: "second lookup", response: toolReply("d", "search_edumix", {query: "d", kinds: ["expectation"]})},
      {phase: "refuse fifth lookup", response: toolReply("e", "search_edumix", {query: "e", kinds: ["expectation"]})},
      {phase: "second read", response: toolReply("read-2", "read_current_document", {mode: "boundary"})},
      {phase: "second queue", response: toolReply("queue-2", "queue_document_change", {summary: "Add a summary.", operations: [
        {type: "insert_html", target: "target", position: "append", html: "<p>Summary</p>"},
      ]})},
      {phase: "review", response: answer('{"checks":[{"requirement":"Introduction and summary","observed":"Both present","met":true,"verified":true}]}')},
    ]
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if(url === endpoint) return response({items: []})
      expect(url).toBe(`${inferenceUrl}/chat/completions`)
      requests.push(JSON.parse(String(init?.body)))
      const step = scripted[providerCalls++]!
      phases.push(step.phase)
      return step.response
    })
    const toolHandler = vi.fn(async (call: AIDocumentToolCall) => call.name === "queue_document_change" ? {status: "queued"}
      : call.name === "read_current_document" ? {target: "target", html: "<p>Introduction</p><p>Summary</p>"} : {})
    const step = vi.fn()
    await runAIEditTurn({provider, model, effort: "high", fetch, toolHandler,
      messages: [{role: "user", content: "Use Edumix to add an introduction and summary."}],
    }, {plan: vi.fn(), step, split: vi.fn(), notice: vi.fn(), finish: vi.fn(),
      change: async options => {
        await completeAIConversation(options)
        return "accepted"
      }})
    expect(phases).toEqual(scripted.map(({phase}) => phase))
    expect(fetch.mock.calls.filter(([url]) => url === endpoint)).toHaveLength(4)
    expect(requests.every(body => body.reasoning_effort === "high")).toBe(true)
    expect(tools(requests[0]!)).toEqual([])
    expect(tools(requests.at(-1)!)).toEqual([])
    expect(tools(requests[1]!)).not.toContain("queue_document_change")
    expect(tools(requests[5]!)).toContain("queue_document_change")
    expect(tools(requests[6]!)).toContain("search_edumix")
    expect(tools(requests[7]!)).not.toContain("search_edumix")
    expect(tools(requests[7]!)).not.toContain("queue_document_change")
    expect(tools(requests[9]!)).toContain("queue_document_change")
    expect(step).toHaveBeenLastCalledWith(2, "done", undefined)
  })

  it("blocks search_media until list_widgets has been called to consider widgets first", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(toolReply("search-early", "search_media", {query: "nile satellite map", kind: "image"}))
      .mockResolvedValueOnce(toolReply("widgets-1", "list_widgets", {query: "map"}))
      .mockResolvedValueOnce(toolReply("search-after", "search_media", {query: "nile satellite map", kind: "image"}))
      .mockResolvedValueOnce(toolReply("read-1", "read_current_document", {mode: "boundary"}))
      .mockResolvedValueOnce(toolReply("queue-1", "queue_document_change", {
        summary: "Add a river map.",
        operations: [{type: "insert_html", target: "body-target", position: "append", html: "<p>Done.</p>"}],
      }))
    const toolHandler = vi.fn(async (call: AIDocumentToolCall) => {
      if(call.name === "list_widgets") return {members: []}
      if(call.name === "search_media") return {status: "ok", results: [{kind: "image", url: "https://media.example/nile.jpg", credit: {}}]}
      if(call.name === "read_current_document") return {target: "body-target", tagName: "body"}
      return {status: "queued"}
    })
    await expect(completeAIConversation({
      provider, model, effort: "low", messages: [{role: "user", content: "Add a satellite map of the Nile."}],
      fetch, toolHandler,
    })).resolves.toBe("Queued: Add a river map.")
    const handledNames = toolHandler.mock.calls.map(([call]) => call.name)
    expect(handledNames).toEqual([
      "read_editor_capabilities",
      "list_widgets",
      "search_media",
      "read_current_document",
      "check_document_change",
      "queue_document_change",
    ])
    expect(handledNames.indexOf("list_widgets")).toBeLessThan(handledNames.indexOf("search_media"))
    const secondBody = JSON.parse(String(fetch.mock.calls[1][1].body))
    const deniedToolResult = secondBody.messages.find((m: {role: string, tool_call_id?: string}) => m.role === "tool" && m.tool_call_id === "search-early")
    expect(deniedToolResult?.content).toContain("list_widgets")
  })

  it("instructs reviewAIConversation to ignore tool-order rules absent from exported HTML", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(toolReply("review-1", "submit_resource_review", {
      met: ["Interactive map widget present."],
      missing: [],
      unverified: [],
    }))
    const review = await reviewAIConversation({
      provider, model, effort: "low",
      assignment: {completed: [], canEdit: () => true, availableTokens: () => 50_000, widgetReferences: new Map()},
      messages: [{role: "user", content: "Create an interactive map resource."}],
      fetch,
      toolHandler: async (call) => {
        if(call.name === "read_current_document") return {html: "<p>Test</p>", title: "Nile"}
        return {}
      },
    })
    expect(review).toEqual({findings: [], unverified: []})
    const body = JSON.parse(String(fetch.mock.calls[0][1].body))
    expect(body.messages[0].content).toContain("Ignore authoring process or tool-order rules")
    expect(body.messages[0].content).toContain("does not require a widget when a clear SVG")
    expect(body.messages[0].content).toContain("do not reject a clear, labeled schematic diagram")
  })

  it("instructs assignment authoring turns to keep inline SVGs concise and schematic", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(toolReply("queue-svg", "queue_document_change", {
      summary: "Add concise schematic SVG diagram.",
      operations: [{type: "insert_html", target: "body-target", position: "append", html: "<p>Done</p>"}],
    }))
    await completeAIConversation({
      provider, model, effort: "low",
      assignment: {completed: [], canEdit: () => true, availableTokens: () => 50_000, widgetReferences: new Map()},
      messages: [{role: "user", content: "Create a Nile sketch."}],
      fetch,
      toolHandler: async (call) => call.name === "read_current_document" ? {target: "body-target", html: "<p></p>"} : {status: "queued"},
    })
    const body = JSON.parse(String(fetch.mock.calls[0][1].body))
    expect(body.messages[0].content).toContain("Keep any inline SVG simple and schematic")
  })

  it("blocks repair_resource_block from appending a full document with title or 8+ blocks without target", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(toolReply("dup-title", "repair_resource_block", {
        summary: "Rewrite full document by accident.",
        blocks: [{kind: "title", text: "Duplicate Title"}, {kind: "paragraph", text: "Body"}],
      }))
      .mockResolvedValueOnce(toolReply("dup-many", "repair_resource_block", {
        summary: "Append eight blocks.",
        blocks: Array.from({length: 8}, (_, i) => ({kind: "paragraph", text: `Line ${i + 1}`})),
      }))
      .mockResolvedValueOnce(toolReply("targeted", "repair_resource_block", {
        summary: "Add the missing conclusion section.",
        blocks: [{kind: "heading", text: "Conclusion"}, {kind: "paragraph", text: "Added missing answer line."}],
      }))
    const toolHandler = vi.fn(async (call: AIDocumentToolCall) => {
      if(call.name === "read_current_document") return {target: "body-target", html: "<p>Existing</p>"}
      if(call.name === "queue_document_change") return {status: "queued"}
      return {}
    })
    await expect(completeAIConversation({
      provider, model, effort: "low",
      assignment: {completed: ["Create resource"], ordinaryDocument: true, canEdit: () => true, availableTokens: () => 50_000, widgetReferences: new Map()},
      messages: [{role: "user", content: "Fix the missing conclusion."}],
      fetch, toolHandler,
    })).resolves.toBe("Queued: Add the missing conclusion section.")
    const secondBody = JSON.parse(String(fetch.mock.calls[1][1].body))
    const errTitle = secondBody.messages.find((m: {role: string, tool_call_id?: string}) => m.tool_call_id === "dup-title")
    expect(errTitle?.content).toContain("Do not append a whole document with a title block")
    const thirdBody = JSON.parse(String(fetch.mock.calls[2][1].body))
    const errMany = thirdBody.messages.find((m: {role: string, tool_call_id?: string}) => m.tool_call_id === "dup-many")
    expect(errMany?.content).toContain("at most 7")
  })
})
