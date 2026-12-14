// @vitest-environment happy-dom
import {afterEach, describe, expect, it, vi} from "vitest"
import {AppRibbon, type AIEditReviewHandler} from "./ribbon"
import {DomEditorToolbox} from "./toolbox"
import type {RibbonMenu} from "./ribbon-menu"
import {AI_KEYS_STORAGE_KEY, AI_PROVIDERS_STORAGE_KEY, createAIProvider, type AIProviderStore} from "../ai-provider"
import {AIIncompleteTodoError} from "../ai-client"
import {AIOutputLimitError} from "../ai-context"
import {BackendClient, type BackendSession} from "../backend-client"
import {loadInterfaceTranslations, setLanguage} from "../site-language"

afterEach(() => {
  document.body.replaceChildren()
  localStorage.removeItem(AI_PROVIDERS_STORAGE_KEY)
  localStorage.removeItem(AI_KEYS_STORAGE_KEY)
  setLanguage("en-US", false)
  vi.restoreAllMocks()
})

it("keeps template indentation out of message content while preserving reply line breaks", async () => {
  const ribbon = await mountRibbon()
  const text = "First line.\n\nSecond paragraph."
  ribbon.appendAIResponse(text)
  ribbon.aiChatOpen = true
  await ribbon.updateComplete
  const message = ribbon.aiToolboxTarget!.querySelector<HTMLElement>(".ai-chat-message")!
  const content = message.querySelector<HTMLElement>(".ai-chat-message-content")!
  expect(content.textContent).toBe(text)
  expect(getComputedStyle(message).whiteSpace).toBe("normal")
  expect(getComputedStyle(content).whiteSpace).toBe("pre-wrap")
  expect(getComputedStyle(content).hyphens).toBe("auto")
})

it("shows replies beside the closed AI bar and dismisses them without losing the conversation", async () => {
  const ribbon = await mountRibbon()
  ribbon.appendAIResponse("Here is the answer.\nA second line.")
  await ribbon.updateComplete
  const bubble = ribbon.shadowRoot!.querySelector<HTMLElement>(".ai-bar-reply")!
  expect(bubble.getAttribute("popover")).toBe("manual")
  expect(bubble.querySelector(".ai-bar-reply-content")!.textContent).toBe("Here is the answer.\nA second line.")
  expect(getComputedStyle(bubble.querySelector<HTMLElement>(".ai-bar-reply-content")!).hyphens).toBe("auto")
  expect(ribbon.aiChatOpen).toBe(false)
  bubble.querySelector<HTMLButtonElement>(".ai-bar-reply-close")!.click()
  await ribbon.updateComplete
  expect(ribbon.shadowRoot!.querySelector(".ai-bar-reply")).toBeNull()
  ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".ai-chat-brand-button")!.click()
  await ribbon.updateComplete
  expect(ribbon.aiToolboxTarget!.textContent).toContain("Here is the answer.")
  expect(ribbon.shadowRoot!.querySelector(".ai-bar-reply")).toBeNull()
  ribbon.appendAIResponse("Another answer while the toolbox is open.")
  await ribbon.updateComplete
  expect(ribbon.shadowRoot!.querySelector(".ai-bar-reply")).toBeNull()
  ribbon.aiChatOpen = false
  await ribbon.updateComplete
  expect(ribbon.shadowRoot!.querySelector(".ai-bar-reply")).toBeNull()
})

it("dismisses the reply with Escape and hides it when AI is disabled", async () => {
  const ribbon = await mountRibbon()
  ribbon.appendAIResponse("First reply")
  await ribbon.updateComplete
  document.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape"}))
  await ribbon.updateComplete
  expect(ribbon.shadowRoot!.querySelector(".ai-bar-reply")).toBeNull()
  ribbon.appendAIResponse("Second reply")
  await ribbon.updateComplete
  expect(ribbon.shadowRoot!.querySelector(".ai-bar-reply-content")!.textContent).toBe("Second reply")
  ribbon.settings = {...ribbon.settings, disableAI: true}
  await ribbon.updateComplete
  expect(ribbon.shadowRoot!.querySelector(".ai-bar-reply")).toBeNull()
})

const mountRibbon = async () => {
  const ribbon = new AppRibbon()
  ribbon.backendState = "connected"
  document.body.append(ribbon)
  await ribbon.updateComplete
  const toolbox = new DomEditorToolbox()
  document.body.append(toolbox)
  await toolbox.updateComplete
  ribbon.aiToolboxTarget = toolbox.shadowRoot!.querySelector<HTMLElement>(".ai-toolbox-content")!
  ribbon.addEventListener("ai-toolbox-change", () => toolbox.selectTool(ribbon.aiChatOpen ? "AI" : null))
  toolbox.addEventListener("toolbox-change", () => {ribbon.aiChatOpen = toolbox.activeTool === "AI"})
  await ribbon.updateComplete
  return ribbon
}

it("changes AI composer geometry once while retaining the prompt draft", async () => {
  const ribbon = await mountRibbon()
  const prompt = ribbon.shadowRoot!.querySelector<HTMLTextAreaElement>(".ai-prompt-input")!
  prompt.value = "Keep this draft"
  prompt.dispatchEvent(new Event("input", {bubbles: true}))
  ribbon.aiChatOpen = true
  await ribbon.updateComplete
  const composer = ribbon.aiToolboxTarget!.querySelector<HTMLElement>(".ai-chat-composer")!
  for(const element of [composer, composer.querySelector(".ai-prompt-input")!]) {
    expect(getComputedStyle(element).transition).not.toMatch(/(?:height|padding)/)
  }
  expect(composer.querySelector<HTMLTextAreaElement>(".ai-prompt-input")!.value).toBe("Keep this draft")
})

const configureProvider = async (ribbon: AppRibbon) => {
  ribbon.aiDocumentToolHandler = async () => ({html: "", text: "", target: "body"})
  const store = (ribbon as unknown as {aiProviderStore: AIProviderStore}).aiProviderStore
  const provider = store.upsert({
    ...createAIProvider("ollama"),
    name: "Test provider",
    models: ["test-model"],
    defaultModel: "test-model",
  })
  await ribbon.updateComplete
  return provider
}

const assistantResponse = (content: string) => new Response(JSON.stringify({
  choices: [{message: {content}}],
}), {headers: {"content-type": "application/json"}})

const planResponse = (...todos: string[]) => assistantResponse(JSON.stringify({todos}))
const finalReviewResponse = (met = true) => assistantResponse(JSON.stringify({checks: [
  {requirement: "Include the requested content", observed: met ? "The accepted content is present." : "One example is missing.", met},
]}))

const modelsResponse = (models: string[]) => new Response(JSON.stringify({
  data: models.map(id => ({id})),
}), {headers: {"content-type": "application/json"}})

describe("AI prompt ribbon", () => {
  it("isolates each document's chats and restores only that document's conversation", async () => {
    const ribbon = await mountRibbon()
    ribbon.aiChatOpen = true
    ribbon.switchAIDocument("first")
    ribbon.appendAIResponse("First document conversation")
    ribbon.switchAIDocument(null)
    await ribbon.updateComplete
    const messages = () => ribbon.aiToolboxTarget!.querySelector(".ai-chat-messages")!.textContent
    expect(messages()).not.toContain("First document conversation")
    ribbon.appendAIResponse("Unsaved document conversation")
    ribbon.identifyAIDocument("second")
    ribbon.switchAIDocument("first")
    await ribbon.updateComplete
    expect(messages()).toContain("First document conversation")
    expect(messages()).not.toContain("Unsaved document conversation")
    ribbon.switchAIDocument("second")
    await ribbon.updateComplete
    expect(messages()).toContain("Unsaved document conversation")
  })

  it("resets the selected chat in place and deletes only the selected chat", async () => {
    const ribbon = await mountRibbon()
    const toolbox = ribbon.aiToolboxTarget!
    const control = (label: string) => toolbox.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!
    ribbon.aiChatOpen = true
    ribbon.appendAIResponse("First conversation")
    await ribbon.updateComplete
    control("New chat").click()
    ribbon.appendAIResponse("Second conversation")
    await ribbon.updateComplete
    control("Reset chat").click()
    await ribbon.updateComplete
    expect(toolbox.querySelectorAll(".ai-chat-switcher option")).toHaveLength(2)
    expect(toolbox.textContent).not.toContain("Second conversation")
    ribbon.appendAIResponse("Reset conversation")
    await ribbon.updateComplete
    control("Delete chat").click()
    await ribbon.updateComplete
    expect(toolbox.querySelectorAll(".ai-chat-switcher option")).toHaveLength(1)
    expect(toolbox.textContent).toContain("First conversation")
  })

  it.each(["accept", "reject"] as const)("runs the next todo against the accepted edit and handles %s", async decision => {
    const ribbon = await mountRibbon()
    await configureProvider(ribbon)
    const host = ribbon as any
    ribbon.aiChatOpen = true
    let documentText = ""
    const documentReads: string[] = []
    ribbon.aiDocumentToolHandler = async call => {
      if(call.name === "read_current_document") documentReads.push(documentText)
      return {status: "ok", html: documentText, target: "body"}
    }
    let preview = ""
    const review = vi.fn<AIEditReviewHandler>(async (action, call) => {
      if(action === "preview") {
        preview = String(call.arguments.summary)
        return {status: "previewing"}
      }
      if(action === "reject") return {status: "rejected"}
      documentText += preview
      return {status: "applied"}
    })
    ribbon.aiEditReviewHandler = review
    const proposal = (id: string, summary: string) => new Response(JSON.stringify({choices: [{message: {tool_calls: [
      {id: "read", function: {name: "read_current_document", arguments: "{}"}},
      {id, function: {name: "queue_document_change", arguments: JSON.stringify({
        summary, operations: [{type: "insert_html", target: "body", position: "append", html: `<p>${summary}</p>`}],
      })}},
    ]}}]}), {headers: {"content-type": "application/json"}})
    const fetch = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(planResponse("Add an outline", "Add examples", ...(decision === "reject" ? ["Add a question"] : [])))
      .mockResolvedValueOnce(proposal("outline", "Add an outline"))
      .mockResolvedValueOnce(proposal("examples", "Add examples"))
      .mockResolvedValueOnce(finalReviewResponse(false))
      .mockResolvedValueOnce(proposal("repair", "Add the missing example"))
      .mockResolvedValueOnce(finalReviewResponse())
    const run = host.runAIPrompt("Add an outline, then add examples.")
    const toolbox = ribbon.aiToolboxTarget!
    const states = () => [...toolbox.querySelectorAll<HTMLElement>(".ai-plan-todos > li")].map(li => li.dataset.state)
    const lastPending = decision === "reject" ? ["pending", "pending"] : ["pending"]
    await vi.waitFor(() => expect(states()).toEqual(["review", "pending", ...lastPending]))
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(JSON.parse(fetch.mock.calls[0][1]!.body as string)).not.toHaveProperty("tools")
    expect(preview).toBe("Add an outline.")
    expect(documentText).toBe("")
    const decide = (action: "approve" | "reject") => toolbox.querySelector<HTMLButtonElement>(`.ai-edit-action[data-kind="${action}"]`)!.click()
    decide("approve")

    await vi.waitFor(() => expect(states()).toEqual(["done", "review", ...lastPending]))
    expect(documentReads).toEqual(["", "Add an outline."])
    expect(preview).toBe("Add examples.")
    expect(toolbox.querySelector<HTMLProgressElement>(".ai-plan-progress")!.value).toBe(1)
    expect(JSON.parse(fetch.mock.calls[2][1]!.body as string).messages.some((message: {content: string}) =>
      message.content.includes("Execute only todo 2 of"))).toBe(true)
    decide(decision === "accept" ? "approve" : "reject")
    if(decision === "accept") {
      await vi.waitFor(() => expect(states()).toEqual(["done", "done", "review"]))
      expect(toolbox.querySelector(".ai-plan-todos")!.textContent).toContain("One example is missing.")
      const request = JSON.parse(fetch.mock.calls[3][1]!.body as string)
      expect(request).not.toHaveProperty("tools")
      expect(request.messages).toContainEqual({role: "user", content: "Add an outline, then add examples."})
      expect(request.messages.at(-1).content).toContain("Add an outline.Add examples.")
      expect(documentText).toBe("Add an outline.Add examples.")
      decide("approve")
    }
    await run
    await ribbon.updateComplete
    expect(states()).toEqual(decision === "accept" ? ["done", "done", "done"] : ["done", "rejected", "skipped", "skipped"])
    expect(fetch).toHaveBeenCalledTimes(decision === "accept" ? 6 : 3)
    if(decision === "accept") {
      expect(JSON.parse(fetch.mock.calls[5][1]!.body as string).messages.at(-1).content).toContain("Add the missing example.")
    }
    expect(toolbox.querySelector<HTMLProgressElement>(".ai-plan-progress")!.value).toBe(decision === "accept" ? 3 : 1)
  })

  it("keeps a blocked todo visible and carries on with the next planned edit", async () => {
    const ribbon = await mountRibbon()
    await configureProvider(ribbon)
    const host = ribbon as any
    ribbon.aiChatOpen = true
    ribbon.aiDocumentToolHandler = async () => ({html: "<p>Example</p>"})
    // The blocked todo gets one more attempt that knows why the first failed, then the plan carries on.
    const edit = vi.spyOn(host, "runAIPlannedChange")
      .mockRejectedValueOnce(new AIIncompleteTodoError("The quiz widget is unavailable."))
      .mockRejectedValueOnce(new Error("The quiz widget is still unavailable."))
      .mockResolvedValueOnce("accepted")
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(planResponse("Add a quiz", "Add a source list"))
      .mockResolvedValueOnce(finalReviewResponse())
    await host.runAIPrompt("Add a quiz and a source list.")
    await ribbon.updateComplete
    const items = [...ribbon.aiToolboxTarget!.querySelectorAll<HTMLElement>(".ai-plan-todos > li")]
    expect(items.map(item => item.dataset.state)).toEqual(["failed", "done", "done"])
    expect(items[0].textContent).toContain("The quiz widget is still unavailable.")
    expect(edit.mock.calls[1][1]).toMatchObject({todo: {title: "Add a quiz", previousError: "The quiz widget is unavailable."}})
    expect(edit.mock.calls[2][1]).toMatchObject({todo: {title: "Add a source list", completed: []}})
    expect(ribbon.aiToolboxTarget!.textContent).toContain("Some steps could not be completed. The other changes were made.")
  })

  it("reports a final review it cannot read instead of failing the finished changes", async () => {
    const ribbon = await mountRibbon()
    await configureProvider(ribbon)
    const host = ribbon as any
    ribbon.aiChatOpen = true
    ribbon.aiDocumentToolHandler = async () => ({html: "<p>Example</p>"})
    vi.spyOn(host, "runAIPlannedChange").mockResolvedValue("accepted")
    // The plan comes with a sentence around it; the review twice without usable checks.
    const fetch = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(assistantResponse(`Here is the plan:\n${JSON.stringify({todos: [{title: "Add a quiz"}, {title: "Add a source list"}]})}`))
      .mockResolvedValueOnce(assistantResponse("The document looks fine."))
      .mockResolvedValueOnce(assistantResponse(JSON.stringify({checks: [{requirement: "", met: true}]})))
    await host.runAIPrompt("Add a quiz and a source list.")
    await ribbon.updateComplete
    const items = [...ribbon.aiToolboxTarget!.querySelectorAll<HTMLElement>(".ai-plan-todos > li")]
    expect(items.map(item => item.dataset.state)).toEqual(["done", "done", "failed"])
    expect(items[2].textContent).toContain("The finished document could not be checked automatically.")
    expect(ribbon.aiToolboxTarget!.textContent).toContain("Compare it with your request.")
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it("keeps detailed todos that name elements and joins neighbours in a plan with too many todos", async () => {
    const ribbon = await mountRibbon()
    await configureProvider(ribbon)
    const host = ribbon as any
    ribbon.aiChatOpen = true
    ribbon.aiDocumentToolHandler = async () => ({html: "<p>Example</p>"})
    const change = vi.spyOn(host, "runAIPlannedChange").mockResolvedValue("accepted")
    const detailed = `Add chapter 2 with four free-text tasks in a task group, a <webwriter-quiz-results> after them and three <details> blocks${", each with a short explanation".repeat(5)}.`
    const todos = [detailed, ...Array.from({length: 9}, (_, index) => `Add part ${index + 2}`)]
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(planResponse(...todos)).mockResolvedValueOnce(finalReviewResponse())
    await host.runAIPrompt("Build the lesson.")
    await ribbon.updateComplete
    const titles = [...ribbon.aiToolboxTarget!.querySelectorAll<HTMLElement>(".ai-plan-todos > li")].map(item => item.textContent!.replace(/\s+/g, " "))
    expect(titles).toHaveLength(9)
    expect(titles[0]).toContain(detailed)
    expect(titles[3]).toContain("Add part 4; Add part 5")
    expect(titles[7]).toContain("Add part 9; Add part 10")
    expect(change).toHaveBeenCalledTimes(8)
  })

  it("checks the finished document again with more room when the review reaches its output limit", async () => {
    const ribbon = await mountRibbon()
    await configureProvider(ribbon)
    const host = ribbon as any
    ribbon.aiChatOpen = true
    ribbon.aiDocumentToolHandler = async () => ({html: "<p>Example</p>"})
    vi.spyOn(host, "runAIPlannedChange").mockResolvedValue("accepted")
    const fetch = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(planResponse("Add a quiz", "Add a source list"))
      .mockResolvedValueOnce(new Response(JSON.stringify({choices: [{message: {content: ""}, finish_reason: "length"}]}), {headers: {"content-type": "application/json"}}))
      .mockResolvedValueOnce(finalReviewResponse())
    await host.runAIPrompt("Add a quiz and a source list.")
    await ribbon.updateComplete
    const items = [...ribbon.aiToolboxTarget!.querySelectorAll<HTMLElement>(".ai-plan-todos > li")]
    expect(items.map(item => item.dataset.state)).toEqual(["done", "done", "done"])
    const limit = (call: number) => JSON.parse(String(fetch.mock.calls[call][1]!.body)).max_completion_tokens
    expect(limit(2)).toBe(limit(1) * 2)
  })

  it("ends with the error only when no planned step could be made", async () => {
    const ribbon = await mountRibbon()
    await configureProvider(ribbon)
    const host = ribbon as any
    ribbon.aiChatOpen = true
    ribbon.aiDocumentToolHandler = async () => ({html: "<p>Example</p>"})
    const edit = vi.spyOn(host, "runAIPlannedChange").mockRejectedValue(new Error("The assistant could not queue a document change within the tool-call limit."))
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(planResponse("Add a quiz", "Add a source list"))
    await host.runAIPrompt("Add a quiz and a source list.")
    await ribbon.updateComplete
    // Each step had a second attempt; there is nothing to review.
    expect(edit).toHaveBeenCalledTimes(4)
    expect(fetch).toHaveBeenCalledOnce()
    expect(ribbon.aiToolboxTarget!.textContent).toContain("within the tool-call limit")
  })

  it("replans just the todo that reached the output limit", async () => {
    const ribbon = await mountRibbon()
    await configureProvider(ribbon)
    const host = ribbon as any
    ribbon.aiChatOpen = true
    ribbon.aiDocumentToolHandler = async () => ({html: "<p>Example</p>"})
    const edit = vi.spyOn(host, "runAIPlannedChange")
      .mockRejectedValueOnce(new AIOutputLimitError())
      .mockResolvedValue("accepted")
    const fetch = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(planResponse("Build six tabs", "Add sources"))
      .mockResolvedValueOnce(planResponse("Build tabs a to c", "Add tabs d to f"))
      .mockResolvedValueOnce(finalReviewResponse())
    await host.runAIPrompt("Make six tabs, then add sources.")
    await ribbon.updateComplete
    const items = [...ribbon.aiToolboxTarget!.querySelectorAll<HTMLElement>(".ai-plan-todos > li")]
    expect(items.map(item => item.dataset.state)).toEqual(["done", "done", "done", "done"])
    expect(edit.mock.calls.map(([, options]) => (options as {todo: {title: string}}).todo.title))
      .toEqual(["Build six tabs", "Build tabs a to c", "Add tabs d to f", "Add sources"])
    expect(edit.mock.calls[3][1]).toMatchObject({todo: {completed: ["Build tabs a to c", "Add tabs d to f"]}})
    const replan = JSON.parse(String(fetch.mock.calls[1][1]?.body))
    expect(replan.messages[0].content).toContain('Unfinished todo: "Build six tabs"')
    expect(replan.messages).toContainEqual({role: "user", content: "Make six tabs, then add sources."})
  })

  it("does not split a todo whose model reasoned through the output limit without answering", async () => {
    const ribbon = await mountRibbon()
    await configureProvider(ribbon)
    const host = ribbon as any
    ribbon.aiChatOpen = true
    ribbon.aiDocumentToolHandler = async () => ({html: "<p>Example</p>"})
    const edit = vi.spyOn(host, "runAIPlannedChange")
      .mockRejectedValueOnce(new AIOutputLimitError(true))
      .mockResolvedValue("accepted")
    const fetch = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(planResponse("Add a crossword", "Add sources"))
      .mockResolvedValueOnce(finalReviewResponse())
    await host.runAIPrompt("Add a crossword, then sources.")
    await ribbon.updateComplete
    const items = [...ribbon.aiToolboxTarget!.querySelectorAll<HTMLElement>(".ai-plan-todos > li")]
    expect(items.map(item => item.dataset.state)).toEqual(["failed", "done", "done"])
    expect(items[0].textContent).toContain("whole output limit for reasoning")
    expect(edit).toHaveBeenCalledTimes(2)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it("memoizes chat templates on unrelated updates and refreshes replies and preview locks", async () => {
    const ribbon = await mountRibbon()
    const renderChat = vi.spyOn(ribbon as any, "renderAIChat")
    const prompt = ribbon.shadowRoot!.querySelector(".ai-prompt-input")!
    ribbon.undoState = {canUndo: true, canRedo: false}
    await ribbon.updateComplete
    expect(renderChat).not.toHaveBeenCalled()
    expect(ribbon.shadowRoot!.querySelector(".ai-prompt-input")).toBe(prompt)
    expect(ribbon.shadowRoot!.querySelector(".ai-chat-messages")).toBeNull()

    ribbon.appendAIResponse("A fresh reply")
    await ribbon.updateComplete
    expect(renderChat).toHaveBeenCalledTimes(2)
    expect(ribbon.aiToolboxTarget!.querySelector(".ai-chat-messages")!.textContent).toContain("A fresh reply")
    expect(ribbon.shadowRoot!.querySelector(".ai-bar-reply-content")!.textContent).toBe("A fresh reply")
    ribbon.historyState = {...ribbon.historyState, preview: {checkpointId: "before", isCurrent: false, added: 1, removed: 0, modified: 0}}
    await ribbon.updateComplete
    expect(ribbon.shadowRoot!.querySelector(".ai-chat-panel")!.hasAttribute("inert")).toBe(true)
    expect(ribbon.aiToolboxTarget!.querySelector(".ai-chat-panel")!.hasAttribute("inert")).toBe(true)
  })

  it("allows navigation during Thinking and runs queued messages in their original chats without changing the selected chat", async () => {
    const ribbon = await mountRibbon()
    await configureProvider(ribbon)
    ribbon.aiChatOpen = true
    await ribbon.updateComplete
    const host = ribbon as any
    const replies: ((response: Response) => void)[] = []
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(resolve => replies.push(resolve)))
    const send = async (prompt: string) => {
      const input = ribbon.aiToolboxTarget!.querySelector<HTMLTextAreaElement>(".ai-prompt-input")!
      input.value = prompt
      input.dispatchEvent(new InputEvent("input", {bubbles: true}))
      await ribbon.updateComplete
      ribbon.aiToolboxTarget!.querySelector<HTMLButtonElement>(".ai-prompt-submit")!.click()
      await ribbon.updateComplete
    }
    const switchTo = async (chatId: string) => {
      const select = ribbon.aiToolboxTarget!.querySelector<HTMLSelectElement>(".ai-chat-switcher")!
      expect(select.disabled).toBe(false)
      select.value = chatId
      select.dispatchEvent(new Event("change", {bubbles: true}))
      await ribbon.updateComplete
    }
    await send("First, explain only")
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
    await send("First queued, explain only")
    const newChat = ribbon.aiToolboxTarget!.querySelector<HTMLButtonElement>('[aria-label="New chat"]')!
    expect(newChat.disabled).toBe(false)
    newChat.click()
    await ribbon.updateComplete
    const secondId = host.activeAIChatId
    expect(secondId).not.toBe("chat-1")
    expect(ribbon.aiToolboxTarget!.querySelector(".ai-chat-working")).toBeNull()
    expect(ribbon.shadowRoot!.querySelector(".ai-bar-status")).toBeNull()
    expect(ribbon.aiToolboxTarget!.querySelector<HTMLButtonElement>(".ai-prompt-submit")!.disabled).toBe(true)
    await send("Second queued, explain only")
    expect(fetch).toHaveBeenCalledOnce()
    await switchTo("chat-1")
    expect(ribbon.aiToolboxTarget!.querySelector(".ai-chat-working")).not.toBeNull()
    expect(ribbon.aiToolboxTarget!.querySelector(".ai-chat-messages")!.textContent).not.toContain("Second queued")
    await switchTo(secondId)
    host.aiPrompt = "Unsent second draft"
    replies[0](assistantResponse("First answer"))
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
    expect(host.activeAIChatId).toBe(secondId)
    expect(host.aiPrompt).toBe("Unsent second draft")
    expect(ribbon.aiToolboxTarget!.querySelector(".ai-chat-working")).toBeNull()
    const context = (index: number) => JSON.parse(fetch.mock.calls[index][1]!.body as string).messages
      .filter((message: {role: string}) => ["user", "assistant"].includes(message.role))
    expect(context(1)).toEqual([
      {role: "user", content: "First, explain only"}, {role: "assistant", content: "First answer"}, {role: "user", content: "First queued, explain only"},
    ])
    replies[1](assistantResponse("First queued answer"))
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(3))
    expect(context(2)).toEqual([{role: "user", content: "Second queued, explain only"}])
    expect(host.aiPrompt).toBe("Unsent second draft")
    replies[2](assistantResponse("Second answer"))
    await vi.waitFor(() => expect(host.aiBusy).toBe(false))
    expect(ribbon.aiToolboxTarget!.querySelector(".ai-chat-messages")!.textContent).not.toContain("First answer")
    await switchTo("chat-1")
    expect(ribbon.aiToolboxTarget!.querySelector(".ai-chat-messages")!.textContent).toContain("First queued answer")
    expect(ribbon.aiToolboxTarget!.querySelector(".ai-chat-messages")!.textContent).not.toContain("Second answer")
  })

  it("keeps a background document review in its originating chat without selecting it", async () => {
    const ribbon = await mountRibbon()
    await configureProvider(ribbon)
    const host = ribbon as any
    ribbon.appendAIResponse("First chat")
    host.aiBusy = true
    host.startNewAIChat()
    const secondId = host.activeAIChatId
    ribbon.aiEditReviewHandler = vi.fn(async action => ({status: action === "preview" ? "previewing" : "rejected"}))
    await host.handleAIDocumentTool({id: "background-edit", name: "queue_document_change", arguments: {summary: "Add heading", operations: []}}, "chat-1")
    host.aiBusy = false
    await ribbon.updateComplete
    expect(host.activeAIChatId).toBe(secondId)
    expect(ribbon.aiToolboxTarget!.querySelector(".ai-toolbox-review")).toBeNull()
    expect(ribbon.aiToolboxTarget!.querySelector(".ai-chat-messages")!.textContent).not.toContain("Add heading")
    host.switchAIChat({currentTarget: {value: "chat-1"}})
    await ribbon.updateComplete
    expect(ribbon.aiToolboxTarget!.querySelector(".ai-toolbox-review")).not.toBeNull()
    ribbon.reviewPendingAIEdit("reject", "background-edit")
    await vi.waitFor(() => expect(host.pendingAIEdit).toBeNull())
  })

  it("keeps histories, request context, drafts, attachments and errors distinct between chats", async () => {
    const ribbon = await mountRibbon()
    await configureProvider(ribbon)
    const host = ribbon as any
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(assistantResponse("First reply"))
      .mockResolvedValueOnce(assistantResponse("Second reply"))
    await host.runAIPrompt("First message, explain only")
    host.aiPrompt = "First draft"
    host.aiAttachments = [{id: "first-file", name: "first.txt", mimeType: "text/plain", size: 1, kind: "text", data: "A"}]
    host.aiError = "First chat error"
    host.startNewAIChat()
    await ribbon.updateComplete
    const secondId = host.activeAIChatId
    expect(secondId).not.toBe("chat-1")
    expect(host.aiPrompt).toBe("")
    expect(host.aiAttachments).toEqual([])
    expect(ribbon.aiToolboxTarget!.querySelectorAll(".ai-chat-message")).toHaveLength(0)
    expect(ribbon.aiToolboxTarget!.textContent).not.toContain("First chat error")
    expect(ribbon.shadowRoot!.querySelector(".ai-bar-reply")).toBeNull()
    await host.runAIPrompt("Second message, explain only")
    const request = JSON.parse(fetch.mock.calls[1][1]!.body as string).messages
    expect(request.filter((message: {role: string}) => message.role === "user" || message.role === "assistant"))
      .toEqual([{role: "user", content: "Second message, explain only"}])
    host.aiPrompt = "Second draft"
    const switchTo = async (id: string) => {
      const select = ribbon.aiToolboxTarget!.querySelector<HTMLSelectElement>(".ai-chat-switcher")!
      select.value = id
      select.dispatchEvent(new Event("change", {bubbles: true}))
      await ribbon.updateComplete
    }
    await switchTo("chat-1")
    expect(host.aiPrompt).toBe("First draft")
    expect(host.aiAttachments[0].name).toBe("first.txt")
    expect(ribbon.aiToolboxTarget!.textContent).toContain("First chat error")
    expect(ribbon.aiToolboxTarget!.textContent).not.toContain("Second reply")
    await switchTo(secondId)
    ribbon.appendAIResponse("Late first reply", "chat-1")
    await ribbon.updateComplete
    expect(host.aiPrompt).toBe("Second draft")
    expect(host.aiAttachments).toEqual([])
    expect(ribbon.aiToolboxTarget!.querySelector(".ai-chat-messages")!.textContent).not.toContain("First")
    expect(ribbon.aiToolboxTarget!.textContent).not.toContain("Late first reply")
    expect(ribbon.shadowRoot!.querySelector(".ai-bar-reply-content")!.textContent).toBe("Second reply")
    await switchTo("chat-1")
    expect(ribbon.aiToolboxTarget!.textContent).toContain("Late first reply")
  })

  it("keeps reply dismissals distinct and does not fall back to another chat for a missing ID", async () => {
    const ribbon = await mountRibbon()
    const host = ribbon as any
    ribbon.appendAIResponse("First reply")
    await ribbon.updateComplete
    ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".ai-bar-reply-close")!.click()
    host.startNewAIChat()
    ribbon.appendAIResponse("Second reply")
    await ribbon.updateComplete
    expect(ribbon.shadowRoot!.querySelector(".ai-bar-reply-content")!.textContent).toBe("Second reply")
    host.switchAIChat({currentTarget: {value: "chat-1"}})
    await ribbon.updateComplete
    expect(ribbon.shadowRoot!.querySelector(".ai-bar-reply")).toBeNull()
    host.activeAIChatId = "missing-chat"
    await ribbon.updateComplete
    expect(ribbon.aiToolboxTarget!.querySelectorAll(".ai-chat-message")).toHaveLength(0)
    expect(ribbon.shadowRoot!.querySelector(".ai-bar-reply")).toBeNull()
  })

  it("returns a delayed attachment upload to the chat that selected it", async () => {
    const ribbon = await mountRibbon()
    const host = ribbon as any
    ribbon.appendAIResponse("First chat")
    let finish!: (text: string) => void
    const file = new File(["Notes"], "first.txt", {type: "text/plain"})
    vi.spyOn(file, "text").mockReturnValue(new Promise(resolve => {finish = resolve}))
    const uploading = host.addAIAttachments({currentTarget: {files: [file], value: "first.txt"}})
    host.startNewAIChat()
    finish("Notes")
    await uploading
    await ribbon.updateComplete
    expect(host.aiAttachments).toEqual([])
    expect(ribbon.aiChatOpen).toBe(false)
    host.switchAIChat({currentTarget: {value: "chat-1"}})
    await ribbon.updateComplete
    expect(host.aiAttachments).toEqual([expect.objectContaining({name: "first.txt", data: "Notes", file})])
  })

  it("queues busy prompts in order, excludes future prompts from context, and preserves an unsent draft", async () => {
    const ribbon = await mountRibbon()
    await configureProvider(ribbon)
    const replies: ((response: Response) => void)[] = []
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(resolve => replies.push(resolve)))
    const send = async (text: string, keyboard = false) => {
      const input = ribbon.shadowRoot!.querySelector<HTMLTextAreaElement>(".ai-prompt-input")!
      expect(input.readOnly).toBe(false)
      input.value = text
      input.dispatchEvent(new InputEvent("input", {bubbles: true, composed: true}))
      await ribbon.updateComplete
      if(keyboard) input.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))
      else ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".ai-prompt-submit")!.click()
      await ribbon.updateComplete
    }
    await send("First, explain only")
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
    const attachment = {id: "queued-file", name: "notes.txt", mimeType: "text/plain", size: 5, kind: "text" as const, data: "Notes"}
    ;(ribbon as any).aiAttachments = [attachment]
    await send("Second, explain only")
    attachment.data = "Changed after sending"
    await send("Third, explain only", true)
    expect(fetch).toHaveBeenCalledOnce()
    expect(ribbon.aiToolboxTarget!.textContent!.match(/You · Queued/g)).toHaveLength(2)
    const context = (index: number) => JSON.parse(fetch.mock.calls[index][1]!.body as string).messages
      .filter((message: {role: string}) => ["user", "assistant"].includes(message.role))
      .map((message: {content: string}) => message.content)
    expect(context(0)).toEqual(["First, explain only"])
    replies[0](assistantResponse("Answer one"))
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
    expect(context(1).slice(0, 2)).toEqual(["First, explain only", "Answer one"])
    expect(JSON.stringify(context(1)[2])).toContain("Second, explain only")
    expect(JSON.stringify(context(1)[2])).toContain("Notes")
    expect(JSON.stringify(context(1)[2])).not.toContain("Changed after sending")
    const draft = ribbon.shadowRoot!.querySelector<HTMLTextAreaElement>(".ai-prompt-input")!
    draft.value = "Unsent draft"
    draft.dispatchEvent(new InputEvent("input", {bubbles: true}))
    await ribbon.updateComplete
    replies[1](assistantResponse("Answer two"))
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(3))
    expect(context(2).slice(-2)).toEqual(["Answer two", "Third, explain only"])
    expect(draft.value).toBe("Unsent draft")
    replies[2](assistantResponse("Answer three"))
    await vi.waitFor(() => expect((ribbon as any).aiBusy).toBe(false))
    expect(ribbon.aiToolboxTarget!.textContent).not.toContain("You · Queued")
  })

  it("pauses queued prompts for document review and resumes after a decision", async () => {
    const ribbon = await mountRibbon()
    await configureProvider(ribbon)
    const host = ribbon as any
    host.aiBusy = true
    host.aiPrompt = "Explain only: next message"
    host.submitAIPrompt({preventDefault() {}})
    ribbon.aiEditReviewHandler = vi.fn(async action => ({status: action === "preview" ? "previewing" : "rejected"}))
    const call = {id: "pause-queue", name: "queue_document_change", arguments: {summary: "Change heading", operations: []}}
    await host.handleAIDocumentTool(call, "chat-1")
    host.aiBusy = false
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(assistantResponse("Next answer"))
    host.runNextQueuedAIPrompt()
    expect(fetch).not.toHaveBeenCalled()
    expect(host.queuedAIPrompts).toHaveLength(1)
    ribbon.reviewPendingAIEdit("reject", call.id)
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
    await vi.waitFor(() => expect(host.aiBusy).toBe(false))
    const messages = JSON.parse(fetch.mock.calls[0][1]!.body as string).messages
    expect(messages).toContainEqual(expect.objectContaining({content: expect.stringContaining("rejected")}))
    expect(messages).toContainEqual({role: "user", content: "Explain only: next message"})
    expect(host.queuedAIPrompts).toHaveLength(0)
  })

  it("cancels queued messages when Stop is pressed", async () => {
    const ribbon = await mountRibbon()
    await configureProvider(ribbon)
    const fetch = vi.spyOn(globalThis, "fetch").mockReturnValue(new Promise(() => {}))
    const input = ribbon.shadowRoot!.querySelector<HTMLTextAreaElement>(".ai-prompt-input")!
    input.value = "First"
    input.dispatchEvent(new InputEvent("input"))
    await ribbon.updateComplete
    ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".ai-prompt-submit")!.click()
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
    input.value = "Second"
    input.dispatchEvent(new InputEvent("input"))
    await ribbon.updateComplete
    ribbon.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Queue chat message"]')!.click()
    await ribbon.updateComplete
    ribbon.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Stop AI request"]')!.click()
    await vi.waitFor(() => expect((ribbon as any).aiBusy).toBe(false))
    expect(fetch).toHaveBeenCalledOnce()
    expect(ribbon.aiToolboxTarget!.textContent).toContain("You · Cancelled")
    expect((ribbon as any).conversationFor("chat-1").map((message: {content: string}) => message.content)).toEqual(["First"])
  })

  it("hides AI and stops a running request when disabled", async () => {
    const ribbon = await mountRibbon()
    await configureProvider(ribbon)
    const fetch = vi.spyOn(globalThis, "fetch").mockReturnValue(new Promise(() => {}))
    ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".ai-chat-brand-button")!.click()
    const input = ribbon.shadowRoot!.querySelector<HTMLTextAreaElement>(".ai-prompt-input")!
    input.value = "Explain this document"
    input.dispatchEvent(new InputEvent("input", {bubbles: true}))
    await ribbon.updateComplete
    ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".ai-prompt-submit")!.click()
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
    ribbon.settings = {...ribbon.settings, disableAI: true}
    await ribbon.updateComplete
    expect(ribbon.shadowRoot!.querySelector(".ai-chat-panel")).toBeNull()
    expect(ribbon.shadowRoot!.querySelector(".ai-bar-slot")).toBeNull()
    expect(ribbon.aiToolboxTarget!.textContent).toBe("")
    expect(ribbon.aiChatOpen).toBe(false)
    expect((fetch.mock.calls[0][1] as RequestInit).signal!.aborted).toBe(true)
    ribbon.settings = {...ribbon.settings, disableAI: false}
    await ribbon.updateComplete
    expect(ribbon.shadowRoot!.querySelector(".ai-chat-panel")).not.toBeNull()
    expect(ribbon.aiToolboxTarget!.querySelector(".ai-chat-panel")).not.toBeNull()
  })

  it("clears busy state when Stop cancels a provider that never settles", async () => {
    const ribbon = await mountRibbon()
    await configureProvider(ribbon)
    const fetch = vi.spyOn(globalThis, "fetch").mockReturnValue(new Promise(() => {}))
    const input = ribbon.shadowRoot!.querySelector<HTMLTextAreaElement>(".ai-prompt-input")!
    input.value = "Add a paragraph"
    input.dispatchEvent(new InputEvent("input", {bubbles: true, composed: true}))
    await ribbon.updateComplete
    ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".ai-prompt-submit")!.click()
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
    await ribbon.updateComplete
    const working = ribbon.aiToolboxTarget!.querySelector(".ai-chat-working")!
    expect(working.textContent).toBe("Planning document changes…")
    expect(working.querySelector("span")!.title).toBe("Planning document changes…")
    expect(working.getAttribute("role")).toBe("status")
    const barStatus = ribbon.shadowRoot!.querySelector<HTMLElement>(".ai-bar-status")!
    expect(barStatus.textContent).toBe("Thinking...")
    expect(barStatus.title).toBe("Planning document changes…")
    ribbon.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Stop AI request"]')!.click()
    await vi.waitFor(() => expect(ribbon.shadowRoot!.querySelector('[aria-label="Stop AI request"]')).toBeNull())
    expect(ribbon.shadowRoot!.textContent).toContain("Request stopped.")
    expect(ribbon.shadowRoot!.querySelector(".ai-chat-working")).toBeNull()
    expect((fetch.mock.calls[0][1] as RequestInit).signal!.aborted).toBe(true)
  })

  it("releases a cancelled preview and rejects a late result", async () => {
    const ribbon = await mountRibbon()
    let finishPreview!: (value: unknown) => void
    const review = vi.fn().mockImplementation((action: string) => action === "preview"
      ? new Promise(resolve => { finishPreview = resolve }) : Promise.resolve({status: "rejected"}))
    ribbon.aiEditReviewHandler = review
    const controller = new AbortController()
    const call = {id: "stalled-preview", name: "queue_document_change", arguments: {summary: "Add content.", operations: []}}
    const pending = (ribbon as any).handleAIDocumentTool(call, "chat-1", controller.signal)
    controller.abort()
    await expect(pending).resolves.toMatchObject({status: "error"})
    expect((ribbon as any).pendingAIEdit).toBeNull()
    finishPreview({status: "previewing"})
    await vi.waitFor(() => expect(review).toHaveBeenCalledWith("reject", call))
    expect((ribbon as any).pendingAIEdit).toBeNull()
  })

  it("renders a self-contained 24px–600px AI bar without an AI ribbon tab", async () => {
    const ribbon = await mountRibbon()
    const brand = ribbon.shadowRoot!.querySelector<HTMLElement>(".brand")!
    const slot = ribbon.shadowRoot!.querySelector<HTMLElement>(".ai-bar-slot")!
    const panel = ribbon.shadowRoot!.querySelector<HTMLElement>(".ai-chat-panel")!
    const input = ribbon.shadowRoot!.querySelector<HTMLTextAreaElement>(".ai-prompt-input")!
    const submit = ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".ai-prompt-submit")!

    expect(getComputedStyle(slot).minWidth).toBe("24px")
    expect(getComputedStyle(slot).maxWidth).toBe("600px")
    expect(slot.parentElement?.classList.contains("ribbon-navigation")).toBe(true)
    expect(getComputedStyle(slot).marginLeft).toBe("auto")
    expect(getComputedStyle(brand).minWidth).toBe("37px")
    expect(getComputedStyle(brand).paddingLeft).toBe("13px")
    expect(getComputedStyle(brand).justifyContent).toBe("flex-start")
    expect(getComputedStyle(brand).flexShrink).toBe(getComputedStyle(slot).flexShrink)
    expect(Number.parseFloat(getComputedStyle(slot).flexShrink)).toBeGreaterThan(
      Number.parseFloat(getComputedStyle(ribbon.shadowRoot!.querySelector(".tabs")!).flexShrink),
    )
    expect(getComputedStyle(panel).minWidth).toBe("24px")
    expect(getComputedStyle(panel).maxWidth).toBe("600px")
    expect(getComputedStyle(panel).containerType).toBe("inline-size")
    expect(getComputedStyle(panel).transition).not.toContain("width")
    expect(getComputedStyle(panel.querySelector(".ai-chat-brand-button")!).transition).toBe("none")
    expect(ribbon.shadowRoot!.querySelector(".ai-prompt-tab")).toBeNull()
    expect(ribbon.shadowRoot!.querySelector(".ai-prompt-expand")).toBeNull()
    expect(ribbon.shadowRoot!.querySelector(".icon-tabler-sparkles-2")).not.toBeNull()
    expect(submit.querySelector(".icon-tabler-arrow-back")).not.toBeNull()
    expect(getComputedStyle(submit).borderRadius).toBe("50%")
    expect(getComputedStyle(submit).width).toBe("18px")
    expect(getComputedStyle(ribbon.shadowRoot!.querySelector(".ai-chat-composer")!).alignItems).toBe("center")
    expect(submit.disabled).toBe(true)

    input.focus()
    await ribbon.updateComplete

    expect(ribbon.activeMenu).toBe("Start")
    expect(Array.from(ribbon.shadowRoot!.querySelectorAll(".ribbon-content > ribbon-drawer"), drawer =>
      drawer.getAttribute("label"),
    )).not.toEqual(expect.arrayContaining(["Connect AI model", "Model settings", "Prompt history"]))
  })

  it("submits a trimmed prompt from the suffix button", async () => {
    const ribbon = await mountRibbon()
    const provider = await configureProvider(ribbon)
    vi.spyOn(globalThis, "fetch").mockResolvedValue(assistantResponse("Rewritten."))
    const input = ribbon.shadowRoot!.querySelector<HTMLTextAreaElement>(".ai-prompt-input")!
    const submit = ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".ai-prompt-submit")!
    const listener = vi.fn()
    ribbon.addEventListener("ai-prompt-submit", listener)

    input.value = "  Rewrite this paragraph  "
    input.dispatchEvent(new InputEvent("input", {bubbles: true, composed: true}))
    await ribbon.updateComplete
    expect(submit.disabled).toBe(false)

    submit.click()

    expect(listener).toHaveBeenCalledOnce()
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({
      detail: {
        prompt: "Rewrite this paragraph",
        chatId: "chat-1",
        providerId: provider.id,
        model: "test-model",
        effort: "medium",
        attachments: [],
      },
    }))
  })

  it("preserves a draft when the sparkles button opens and closes the toolbox chat", async () => {
    const ribbon = await mountRibbon()
    const prompt = ribbon.shadowRoot!.querySelector<HTMLTextAreaElement>(".ai-prompt-input")!
    prompt.value = "Continue this draft"
    prompt.dispatchEvent(new Event("input", {bubbles: true}))
    await ribbon.updateComplete
    const sparkles = ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".ai-chat-brand-button")!
    sparkles.click()
    await ribbon.updateComplete
    expect(ribbon.aiToolboxTarget!.querySelector<HTMLTextAreaElement>(".ai-prompt-input")!.value).toBe("Continue this draft")
    expect(sparkles.getAttribute("aria-expanded")).toBe("true")
    sparkles.click()
    await ribbon.updateComplete
    expect(ribbon.aiChatOpen).toBe(false)
    expect(ribbon.shadowRoot!.querySelector<HTMLTextAreaElement>(".ai-prompt-input")!.value).toBe("Continue this draft")
    expect(ribbon.shadowRoot!.activeElement).toBe(sparkles)
  })

  it("expands into a multiline chat with history, new chats, and chat switching", async () => {
    const ribbon = await mountRibbon()
    await configureProvider(ribbon)
    vi.spyOn(globalThis, "fetch").mockResolvedValue(assistantResponse("Here is the explanation."))
    const enter = ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".ai-prompt-submit")!
    const expand = ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".ai-chat-brand-button")!
    const panel = ribbon.shadowRoot!.querySelector<HTMLElement>(".ai-chat-panel")!
    const collapsedInput = panel.querySelector<HTMLTextAreaElement>("textarea.ai-prompt-input")!

    expect(enter.closest(".ai-composer-surface")?.nextElementSibling).toBeNull()
    expect(expand.getAttribute("aria-expanded")).toBe("false")
    expect(getComputedStyle(panel).maxHeight).toBe("24px")
    expect(collapsedInput.getAttribute("rows")).toBe("1")

    expand.click()
    await ribbon.updateComplete

    const docked = ribbon.aiToolboxTarget!.querySelector<HTMLElement>(".ai-chat-panel")!
    const textarea = docked.querySelector<HTMLTextAreaElement>("textarea.ai-chat-input")!
    const send = docked.querySelector<HTMLButtonElement>(".ai-chat-send")!
    expect(textarea).not.toBe(collapsedInput)
    expect(panel.hasAttribute("data-open")).toBe(false)
    expect(getComputedStyle(panel).maxHeight).toBe("24px")
    expect(expand.getAttribute("aria-expanded")).toBe("true")
    expect(textarea.getAttribute("rows")).toBe("3")
    expect(send.disabled).toBe(true)
    expect(docked.querySelector(".ai-chat-header")!.firstElementChild).toBe(
      docked.querySelector(".ai-chat-switcher"),
    )
    expect(docked.firstElementChild?.classList.contains("ai-chat-brand-button")).toBe(true)
    expect(docked.querySelector('[aria-label="AI settings"]')).not.toBeNull()
    expect(docked.querySelector('[aria-label="Add attachments"]')).not.toBeNull()
    expect(docked.querySelector('[aria-label="AI model and effort"]')!.getAttribute("aria-description")).toBe("Test Model · Medium")
    expect(send.parentElement?.classList.contains("ai-composer-surface")).toBe(true)
    expect(getComputedStyle(send).position).toBe("absolute")

    textarea.value = "Explain the selection without editing"
    textarea.dispatchEvent(new InputEvent("input", {bubbles: true, composed: true}))
    await ribbon.updateComplete
    send.click()
    await vi.waitFor(() => expect(docked.querySelectorAll(".ai-chat-message")).toHaveLength(2))

    const messages = Array.from(docked.querySelectorAll<HTMLElement>(".ai-chat-message"))
    expect(messages.map(message => message.dataset.role)).toEqual(["user", "assistant"])
    expect(messages[0].textContent).toContain("Explain the selection")
    expect(messages[1].textContent).toContain("Here is the explanation.")

    docked.querySelector<HTMLButtonElement>('[aria-label="New chat"]')!.click()
    await ribbon.updateComplete
    const switcher = docked.querySelector<HTMLSelectElement>(".ai-chat-switcher")!
    expect(switcher.options).toHaveLength(2)
    expect(docked.querySelector(".ai-chat-empty")).not.toBeNull()

    switcher.value = "chat-1"
    switcher.dispatchEvent(new Event("change", {bubbles: true, composed: true}))
    await ribbon.updateComplete
    expect(docked.querySelectorAll(".ai-chat-message")).toHaveLength(2)
  })

  it("groups current models by provider and picks medium directly or an effort from a submenu", async () => {
    const ribbon = await mountRibbon()
    const first = await configureProvider(ribbon)
    const store = (ribbon as unknown as {aiProviderStore: AIProviderStore}).aiProviderStore
    store.upsert({...first, models: ["test-model-v1", "test-model-v2", "whisper-1"], defaultModel: "test-model-v1"}, false)
    const second = store.upsert({...createAIProvider("ollama"), name: "Other provider",
      models: ["other-model-v2", "other-model-v3"], defaultModel: "other-model-v3", modelEfforts: {"other-model-v3": "high"}})
    ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".ai-chat-brand-button")!.click()
    await ribbon.updateComplete
    const docked = ribbon.aiToolboxTarget!
    const picker = docked.querySelector<HTMLButtonElement>(".ai-model-trigger")!
    const menu = docked.querySelector<RibbonMenu>(".ai-model-menu")!
    picker.click()
    await menu.updateComplete
    const groups = menu.shadowRoot!.querySelectorAll('[role="group"]')
    expect(Array.from(groups, group => group.getAttribute("aria-label"))).toEqual(["Test provider", "Other provider"])
    const labels = (root: ParentNode) => Array.from(root.querySelectorAll(".item"), button => button.textContent?.trim())
    expect(labels(groups[0])).toEqual(["Test Model V2", "Show more…"])
    expect(labels(groups[1])).toEqual(["Other Model V3", "Show more…"])
    expect(groups[0].querySelector(".item")!.getAttribute("title")).toBe("test-model-v2")
    groups[1].querySelector<HTMLButtonElement>(".item")!.click()
    await ribbon.updateComplete
    expect(store.activeProvider?.id).toBe(second.id)
    expect(picker.getAttribute("aria-description")).toBe("Other Model V3 · Medium")
    expect(picker.title).toBe("other-model-v3")
    expect(picker.getAttribute("aria-expanded")).toBe("false")

    picker.dispatchEvent(new KeyboardEvent("keydown", {key: "ArrowDown", bubbles: true}))
    await menu.updateComplete
    expect(menu.shadowRoot!.activeElement?.textContent?.trim()).toBe("Test Model V2")
    groups[0].querySelectorAll<HTMLButtonElement>(".item")[1].click()
    await ribbon.updateComplete
    await menu.updateComplete
    expect(labels(groups[0])).toEqual(["Test Model V2", "Test Model V1"])
    expect(labels(groups[1])).toEqual(["Other Model V3", "Show more…"])
    const olderModel = groups[0].querySelectorAll<HTMLButtonElement>(".item")[1]
    expect(olderModel.title).toBe("test-model-v1")
    olderModel.dispatchEvent(new KeyboardEvent("keydown", {key: "ArrowRight", bubbles: true, composed: true}))
    await menu.updateComplete
    const low = menu.shadowRoot!.querySelector<HTMLButtonElement>('.submenu [aria-label="Low"]')!
    expect(labels(low.parentElement!)).toEqual(["Low", "Medium", "High"])
    low.click()
    await ribbon.updateComplete
    expect(store.activeProvider?.id).toBe(first.id)
    expect(picker.getAttribute("aria-description")).toBe("Test Model V1 · Low")
    expect(picker.title).toBe("test-model-v1")

    let finish!: (response: Response) => void
    vi.spyOn(globalThis, "fetch").mockReturnValue(new Promise(resolve => {finish = resolve}))
    const listener = vi.fn()
    ribbon.addEventListener("ai-prompt-submit", listener)
    const input = docked.querySelector<HTMLTextAreaElement>(".ai-prompt-input")!
    input.value = "Explain this"
    input.dispatchEvent(new InputEvent("input", {bubbles: true}))
    await ribbon.updateComplete
    docked.querySelector<HTMLButtonElement>(".ai-chat-send")!.click()
    await vi.waitFor(() => expect(picker.disabled).toBe(true))
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({detail: expect.objectContaining({
      providerId: first.id, model: "test-model-v1", effort: "low",
    })}))
    finish(assistantResponse("Explanation"))
    await vi.waitFor(() => expect(picker.disabled).toBe(false))
  })

  it("keeps both prompt inputs in sync and leaves the sidebar open on document interaction", async () => {
    const ribbon = await mountRibbon()
    const bar = ribbon.shadowRoot!.querySelector<HTMLTextAreaElement>(".ai-prompt-input")!
    bar.value = "Draft a lesson"
    bar.dispatchEvent(new InputEvent("input", {bubbles: true}))
    ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".ai-chat-brand-button")!.click()
    await ribbon.updateComplete
    const input = ribbon.aiToolboxTarget!.querySelector<HTMLTextAreaElement>(".ai-prompt-input")!
    expect(input.value).toBe("Draft a lesson")
    input.value = "Draft a quiz"
    input.dispatchEvent(new InputEvent("input", {bubbles: true}))
    await ribbon.updateComplete
    expect(bar.value).toBe("Draft a quiz")
    document.body.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true}))
    await ribbon.updateComplete
    expect(ribbon.aiChatOpen).toBe(true)
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true}))
    await ribbon.updateComplete
    expect(ribbon.aiChatOpen).toBe(false)
    expect(bar.value).toBe("Draft a quiz")
  })

  it("opens provider settings and offers simplified provider presets", async () => {
    const ribbon = await mountRibbon()
    const expand = ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".ai-chat-brand-button")!
    expand.click()
    await ribbon.updateComplete

    ribbon.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="AI settings"]')!.click()
    await ribbon.updateComplete
    const settings = ribbon.shadowRoot!.querySelector("ai-settings-dialog")!
    await settings.updateComplete

    expect(settings.open).toBe(true)
    expect(ribbon.shadowRoot!.querySelector<HTMLDialogElement>("#settings-dialog")!.open).toBe(true)
    expect(settings.embedded).toBe(true)
    expect(settings.shadowRoot!.querySelector("dialog")).toBeNull()
    const content = settings.shadowRoot!.querySelector<HTMLElement>(".content")!
    const providers = settings.shadowRoot!.querySelector<HTMLElement>(".providers")!
    expect(["0", "0px"]).toContain(getComputedStyle(content).minHeight)
    expect(getComputedStyle(content).overflow).toBe("visible")
    expect(getComputedStyle(providers).flexGrow).toBe("0")
    expect(getComputedStyle(providers).overflow).toBe("visible")
    const presetLabels = Array.from(settings.shadowRoot!.querySelectorAll<HTMLButtonElement>(".preset-button"), button => button.textContent?.trim())
    expect(presetLabels).toEqual(["DeepSeek", "OpenAI", "Claude", "Gemini", "Mistral", "xAI", "OpenRouter", "Ollama", "Custom provider"])
    expect(settings.shadowRoot!.querySelector<HTMLInputElement>('input[inputmode="url"]')!.value).toBe("https://api.deepseek.com")
    expect(settings.shadowRoot!.textContent).not.toContain("Temperature")
    expect(settings.shadowRoot!.textContent).not.toContain("Max output tokens")

    const auth = settings.shadowRoot!.querySelector<HTMLSelectElement>(".advanced-options select")!
    for(const authMode of ["bearer", "api-key", "x-api-key"]) {
      auth.value = authMode
      auth.dispatchEvent(new Event("change", {bubbles: true, composed: true}))
      await settings.updateComplete
      expect(settings.shadowRoot!.querySelector('input[type="password"]')).not.toBeNull()
    }
    auth.value = "none"
    auth.dispatchEvent(new Event("change", {bubbles: true, composed: true}))
    await settings.updateComplete
    expect(settings.shadowRoot!.querySelector('input[type="password"]')).toBeNull()
  })

  it("closes the unified settings modal on cancel, clears credentials, and reopens AI", async () => {
    const ribbon = await mountRibbon()
    ;(ribbon as any).showAISettings()
    await ribbon.updateComplete
    const settings = ribbon.shadowRoot!.querySelector("ai-settings-dialog")!
    await settings.updateComplete
    ;(settings as any).apiKey = "unsaved-test-key"
    const dialog = ribbon.shadowRoot!.querySelector<HTMLDialogElement>("#settings-dialog")!
    const showModal = vi.spyOn(dialog, "showModal")
    ;(ribbon as any).showAISettings()
    await ribbon.updateComplete
    expect(showModal).not.toHaveBeenCalled()
    dialog.dispatchEvent(new Event("cancel", {cancelable: true}))
    await ribbon.updateComplete
    expect(dialog.open).toBe(false)
    expect(settings.open).toBe(false)
    expect((settings as any).apiKey).toBe("")
    expect(settings.isConnected).toBe(false)
    ;(ribbon as any).showAISettings()
    await ribbon.updateComplete
    const reopened = ribbon.shadowRoot!.querySelector("ai-settings-dialog")!
    await reopened.updateComplete
    expect(dialog.open).toBe(true)
    expect(reopened.open).toBe(true)
    expect(ribbon.shadowRoot!.querySelector('[role="tab"][aria-selected="true"]')!.textContent).toBe("AI")
    expect(ribbon.aiChatOpen).toBe(false)
  })

  it("automatically loads models and supports refreshing and starring a default", async () => {
    const ribbon = await mountRibbon()
    const fetch = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(modelsResponse(["model-b", "model-a"]))
      .mockResolvedValueOnce(modelsResponse(["model-c"]))
    const expand = ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".ai-chat-brand-button")!
    expand.click()
    await ribbon.updateComplete

    ribbon.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="AI settings"]')!.click()
    await ribbon.updateComplete
    const settings = ribbon.shadowRoot!.querySelector("ai-settings-dialog")!
    await settings.updateComplete

    const advanced = settings.shadowRoot!.querySelector<HTMLDetailsElement>(".advanced-options")!
    expect(advanced.open).toBe(false)
    expect(advanced.querySelector("summary")?.textContent).toBe("Advanced options")
    expect(settings.shadowRoot!.querySelector('textarea[placeholder="One model ID per line"]')).toBeNull()

    const key = settings.shadowRoot!.querySelector<HTMLInputElement>('input[type="password"]')!
    key.value = "test-key"
    key.dispatchEvent(new InputEvent("input", {bubbles: true, composed: true}))

    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
    await vi.waitFor(() => expect(settings.shadowRoot!.querySelectorAll(".model-card")).toHaveLength(2))
    expect(Array.from(settings.shadowRoot!.querySelectorAll<HTMLElement>(".model-name"), model => model.textContent)).toEqual([
      "model-a",
      "model-b",
    ])
    expect(fetch).toHaveBeenCalledWith("https://api.deepseek.com/models", expect.objectContaining({
      headers: expect.objectContaining({Authorization: "Bearer test-key"}),
    }))
    expect(settings.shadowRoot!.querySelector(".icon-tabler-refresh")).not.toBeNull()
    expect(settings.shadowRoot!.querySelector(".icon-tabler-star")).not.toBeNull()
    expect(settings.shadowRoot!.querySelectorAll("article.model-card")).toHaveLength(2)
    expect(settings.shadowRoot!.querySelectorAll("details.model-card")).toHaveLength(0)
    expect(getComputedStyle(settings.shadowRoot!.querySelector<HTMLButtonElement>(".model-default")!).marginLeft).toBe("auto")

    const secondStar = settings.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Set model-b as default model"]')!
    secondStar.click()
    await settings.updateComplete
    expect(settings.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="model-b is the default model"]')?.getAttribute("aria-pressed")).toBe("true")

    settings.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Refresh models"]')!.click()
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(settings.shadowRoot!.querySelector<HTMLElement>(".model-name")?.textContent).toBe("model-c"))
  })

  it("loads attachments and includes their metadata in the submitted prompt event", async () => {
    const ribbon = await mountRibbon()
    await configureProvider(ribbon)
    vi.spyOn(globalThis, "fetch").mockResolvedValue(assistantResponse("Attached file received."))
    const listener = vi.fn()
    ribbon.addEventListener("ai-prompt-submit", listener)
    const expand = ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".ai-chat-brand-button")!
    expand.click()
    await ribbon.updateComplete

    const input = ribbon.shadowRoot!.querySelector<HTMLInputElement>(".ai-attachment-input")!
    const file = new File(["notes"], "notes.txt", {type: "text/plain"})
    const archive = new File(["data"], "sample.zip", {type: "application/zip"})
    expect(input.accept).toBe("")
    Object.defineProperty(input, "files", {configurable: true, value: [file, archive]})
    input.dispatchEvent(new Event("change", {bubbles: true, composed: true}))
    await vi.waitFor(() => expect(ribbon.shadowRoot!.querySelector(".ai-pending-attachment")).not.toBeNull())

    ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".ai-chat-send")!.click()
    await vi.waitFor(() => expect(listener).toHaveBeenCalled())
    expect(listener.mock.calls[0][0]).toEqual(expect.objectContaining({
      detail: expect.objectContaining({
        prompt: "Please review the attached file(s).",
        attachments: [{name: "notes.txt", mimeType: "text/plain", size: 5}, {name: "sample.zip", mimeType: "application/zip", size: 4}],
      }),
    }))
  })

  it("previews a proposed change, blocks chat, and protocols acceptance with selective undo", async () => {
    const ribbon = await mountRibbon()
    await configureProvider(ribbon)
    const review = vi.fn(async (action: string) => ({status: action === "undo" ? "undone" : action === "accept" ? "applied" : "previewing"}))
    ribbon.aiEditReviewHandler = review
    const proposal = JSON.stringify({choices: [{message: {
      content: null,
      tool_calls: [{id: "read", function: {name: "read_current_document", arguments: "{}"}}, {
        id: "edit-1",
        type: "function",
        function: {
          name: "queue_document_change",
          arguments: JSON.stringify({summary: "Add a heading", operations: [{type: "replace_document", target: "body", html: "<h1>New heading</h1>", rewrite: true}]}),
        },
      }],
    }}]})
    // The first proposal comes back for the check round; the model sends it again.
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(planResponse("Add a heading"))
      .mockResolvedValueOnce(new Response(proposal, {headers: {"content-type": "application/json"}}))
      .mockResolvedValueOnce(new Response(proposal, {headers: {"content-type": "application/json"}}))
      .mockResolvedValueOnce(finalReviewResponse())

    const input = ribbon.shadowRoot!.querySelector<HTMLTextAreaElement>(".ai-prompt-input")!
    input.value = "Add a heading"
    input.dispatchEvent(new InputEvent("input", {bubbles: true, composed: true}))
    await ribbon.updateComplete
    ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".ai-chat-send")!.click()

    await vi.waitFor(() => expect(ribbon.aiToolboxTarget!.querySelector('.ai-chat-message[data-edit-phase="review"]')).not.toBeNull())
    expect(review).toHaveBeenCalledWith("preview", expect.objectContaining({name: "queue_document_change"}), {signal: expect.any(AbortSignal)})
    await vi.waitFor(() => expect(ribbon.aiToolboxTarget!.textContent).toContain("Review document change: Add a heading"))
    expect((ribbon as any).aiBusy).toBe(true)
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(JSON.parse(JSON.parse((vi.mocked(fetch).mock.calls[2][1] as RequestInit).body as string).messages.at(-1).content)).toMatchObject({status: "check", review: expect.any(Array)})
    expect(ribbon.shadowRoot!.querySelector<HTMLTextAreaElement>(".ai-prompt-input")!.disabled).toBe(true)
    expect(ribbon.shadowRoot!.querySelectorAll(".ai-prompt-review-actions button")).toHaveLength(3)
    expect(ribbon.shadowRoot!.querySelector(".ai-prompt-submit")).toBeNull()
    expect(ribbon.shadowRoot!.querySelector(".ai-prompt-review-actions")?.closest(".ai-composer-surface")?.nextElementSibling).toBeNull()
    expect(ribbon.aiToolboxTarget!.querySelector(".ai-prompt-input, .ai-composer-toolbar")).toBeNull()
    const reviewMessage = ribbon.aiToolboxTarget!.querySelector('.ai-chat-message[data-edit-phase="review"]')!
    expect(ribbon.aiToolboxTarget!.querySelectorAll('.ai-chat-message[data-edit-phase]')).toHaveLength(1)
    expect(ribbon.aiToolboxTarget!.textContent).not.toContain("Queued:")
    for(const button of ribbon.aiToolboxTarget!.querySelectorAll<HTMLElement>(".ai-edit-action")) {
      expect(getComputedStyle(button).whiteSpace).toBe("nowrap")
      expect(getComputedStyle(button).flexShrink).toBe("0")
    }

    ribbon.aiToolboxTarget!.querySelector<HTMLButtonElement>('.ai-edit-action[data-kind="approve"]')!.click()
    await vi.waitFor(() => expect(review).toHaveBeenCalledWith("accept", expect.objectContaining({id: expect.stringContaining("/edit-1")})))
    await vi.waitFor(() => expect(ribbon.aiToolboxTarget!.textContent).toContain("Accepted: Add a heading"))
    expect(ribbon.aiToolboxTarget!.querySelector('.ai-chat-message[data-edit-phase="accepted"]')).toBe(reviewMessage)
    expect(ribbon.aiToolboxTarget!.querySelectorAll('.ai-chat-message[data-edit-phase]')).toHaveLength(1)
    expect(ribbon.aiToolboxTarget!.querySelector(".ai-prompt-input")).not.toBeNull()
    expect(ribbon.aiToolboxTarget!.textContent).not.toContain("Review document change:")
    for(const button of ribbon.aiToolboxTarget!.querySelectorAll<HTMLElement>(".ai-edit-action")) {
      expect(getComputedStyle(button).whiteSpace).toBe("nowrap")
      expect(getComputedStyle(button).flexShrink).toBe("0")
    }
    await vi.waitFor(() => expect((ribbon as any).aiBusy).toBe(false))
    expect(fetch).toHaveBeenCalledTimes(4)
    expect((ribbon as any).conversationFor("chat-1")).toContainEqual(expect.objectContaining({content: expect.stringContaining("accepted")}))

    ribbon.aiToolboxTarget!.querySelector<HTMLButtonElement>('.ai-edit-action[data-kind="undo"]')!.click()
    await vi.waitFor(() => expect(review).toHaveBeenCalledWith("undo", expect.objectContaining({id: expect.stringContaining("/edit-1")})))
    await vi.waitFor(() => expect(ribbon.aiToolboxTarget!.textContent).toContain("Undone: Add a heading"))
  })

  it("rejects a preview from the collapsed bar and records the decision", async () => {
    const ribbon = await mountRibbon()
    await configureProvider(ribbon)
    const review = vi.fn(async (action: string) => ({status: action === "preview" ? "previewing" : "rejected"}))
    ribbon.aiEditReviewHandler = review
    const proposal = JSON.stringify({choices: [{message: {
      content: null,
      tool_calls: [{id: "read", function: {name: "read_current_document", arguments: "{}"}}, {
        id: "edit-reject",
        type: "function",
        function: {
          name: "queue_document_change",
          arguments: JSON.stringify({summary: "Remove the introduction", operations: [{type: "replace_document", target: "body", html: "<main></main>", rewrite: true}]}),
        },
      }],
    }}]})
    // The first proposal comes back for the check round; the model sends it again.
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(planResponse("Remove the introduction"))
      .mockResolvedValueOnce(new Response(proposal, {headers: {"content-type": "application/json"}}))
      .mockResolvedValueOnce(new Response(proposal, {headers: {"content-type": "application/json"}}))

    const input = ribbon.shadowRoot!.querySelector<HTMLTextAreaElement>(".ai-prompt-input")!
    input.value = "Remove the introduction"
    input.dispatchEvent(new InputEvent("input", {bubbles: true, composed: true}))
    await ribbon.updateComplete
    ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".ai-chat-send")!.click()

    await vi.waitFor(() => expect(ribbon.shadowRoot!.querySelectorAll(".ai-prompt-review-actions button")).toHaveLength(3))
    await vi.waitFor(() => expect(ribbon.aiToolboxTarget!.querySelector('[data-edit-phase="review"]')).not.toBeNull())
    const reviewMessage = ribbon.aiToolboxTarget!.querySelector('[data-edit-phase="review"]')!
    ribbon.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Reject AI change"]')!.click()

    await vi.waitFor(() => expect(review).toHaveBeenCalledWith("reject", expect.objectContaining({id: expect.stringContaining("/edit-reject")})))
    await vi.waitFor(() => expect(ribbon.aiToolboxTarget!.textContent).toContain("Rejected: Remove the introduction"))
    expect(ribbon.shadowRoot!.querySelector(".ai-prompt-review-actions")).toBeNull()
    expect(ribbon.aiToolboxTarget!.querySelector('[data-edit-phase="rejected"]')).toBe(reviewMessage)
    expect(ribbon.aiToolboxTarget!.querySelectorAll('[data-edit-phase]')).toHaveLength(1)
    expect(ribbon.aiToolboxTarget!.textContent).not.toContain("Review document change:")
  })

  it("removes the queued message when previewing fails", async () => {
    const ribbon = await mountRibbon()
    ribbon.aiEditReviewHandler = vi.fn().mockRejectedValue(new Error("Preview failed"))
    const call = {id: "failed-preview", name: "replace_current_document", arguments: {summary: "Add a heading", html: "<h1>Heading</h1>"}}
    await expect((ribbon as any).handleAIDocumentTool(call, "chat-1")).resolves.toMatchObject({status: "error", message: "Preview failed"})
    await ribbon.updateComplete
    expect(ribbon.aiToolboxTarget!.querySelector('[data-edit-phase="queued"], [data-edit-phase="review"]')).toBeNull()
    expect((ribbon as any).conversationFor("chat-1")).toEqual([])
  })

  it("queues an in-document choice made while the preview bridge is still completing", async () => {
    const ribbon = await mountRibbon()
    let finishPreview!: (value: {status: string}) => void
    const preview = new Promise<{status: string}>(resolve => { finishPreview = resolve })
    const review = vi.fn((action: string) => action === "preview"
      ? preview
      : Promise.resolve({status: "applied"}))
    ribbon.aiEditReviewHandler = review
    const call = {
      id: "edit-early-choice",
      name: "replace_current_document",
      arguments: {summary: "Change the title", html: "<h1>New title</h1>"},
    } as const

    const result = (ribbon as any).handleAIDocumentTool(call, "chat-1") as Promise<unknown>
    await ribbon.updateComplete
    const queuedMessage = ribbon.aiToolboxTarget!.querySelector('.ai-chat-message[data-edit-phase="queued"]')!
    expect(queuedMessage.textContent).toContain("Queued: Change the title")
    expect((ribbon as any).handleAIDocumentTool(call, "chat-1")).toBe(result)
    ribbon.reviewPendingAIEdit("accept", call.id)
    expect(review).toHaveBeenCalledTimes(1)

    finishPreview({status: "previewing"})
    await vi.waitFor(() => expect(review).toHaveBeenCalledWith("accept", call))
    await expect(result).resolves.toMatchObject({status: "queued", proposalId: call.id})
    await ribbon.updateComplete
    expect(ribbon.aiToolboxTarget!.querySelector('.ai-chat-message[data-edit-phase="accepted"]')).toBe(queuedMessage)
  })

  it("settles cancelled preview requests and rejects late previews", async () => {
    const ribbon = await mountRibbon()
    let finish!: (value: {status: string}) => void
    const review = vi.fn((action: string) => action === "preview"
      ? new Promise<{status: string}>(resolve => { finish = resolve }) : Promise.resolve({status: "rejected"}))
    ribbon.aiEditReviewHandler = review
    const call = {id: "cancel", name: "replace_current_document", arguments: {summary: "Add title", html: "<h1>Title</h1>"}}
    const result = (ribbon as any).handleAIDocumentTool(call, "chat-1")
    await ribbon.cancelAIWork()
    await expect(result).resolves.toMatchObject({status: "error"})
    finish({status: "previewing"})
    await vi.waitFor(() => expect(review).toHaveBeenCalledWith("reject", call))
    expect((ribbon as any).pendingAIEdit).toBeNull()
    expect((ribbon as any).conversationFor("chat-1")).toEqual([])
  })

  it("does not record acceptance when the editor cannot apply a proposal", async () => {
    const ribbon = await mountRibbon()
    ribbon.aiEditReviewHandler = vi.fn(async action => ({status: action === "preview" ? "previewing" : "unavailable"}))
    await (ribbon as any).handleAIDocumentTool({id: "failed", name: "replace_current_document", arguments: {summary: "Add title", html: "<h1>Title</h1>"}}, "chat-1")
    ribbon.reviewPendingAIEdit("accept", "failed")
    await vi.waitFor(() => expect((ribbon as any).aiError).toContain("could not be accepted"))
    expect((ribbon as any).conversationFor("chat-1")).toEqual([expect.objectContaining({content: expect.stringContaining("review")})])
  })
})

describe("default model effort", () => {
  it("starts each model at its default effort and keeps an effort picked in the AI bar", async () => {
    const ribbon = await mountRibbon()
    const store = (ribbon as any).aiProviderStore as AIProviderStore
    const provider = store.upsert({...createAIProvider("custom"), auth: "none", models: ["fast-model", "deep-model"], defaultModel: "fast-model",
      modelEfforts: {"fast-model": "low", "deep-model": "high"}})
    await ribbon.updateComplete
    expect((ribbon as any).aiModel).toBe("fast-model")
    expect((ribbon as any).aiEffort).toBe("low")

    // Changing the default effort in settings moves the bar along while it still shows the old default.
    store.upsert({...provider, modelEfforts: {"fast-model": "medium", "deep-model": "high"}})
    expect((ribbon as any).aiEffort).toBe("medium")

    ribbon.aiChatOpen = true
    await ribbon.updateComplete
    const picker = ribbon.aiToolboxTarget!.querySelector<HTMLButtonElement>(".ai-model-trigger")!
    const menu = ribbon.aiToolboxTarget!.querySelector<RibbonMenu>(".ai-model-menu")!
    picker.click()
    await menu.updateComplete
    menu.shadowRoot!.querySelector<HTMLButtonElement>('.item-row:has([title="fast-model"]) .submenu-toggle')!.click()
    await menu.updateComplete
    menu.shadowRoot!.querySelector<HTMLButtonElement>('.submenu [aria-label="High"]')!.click()
    store.upsert({...store.provider(provider.id)!, modelEfforts: {"fast-model": "low", "deep-model": "high"}})
    expect((ribbon as any).aiEffort).toBe("high")

    // Switching models in settings applies that model's default.
    store.upsert({...store.provider(provider.id)!, models: ["deep-model"], defaultModel: "deep-model"})
    expect((ribbon as any).aiModel).toBe("deep-model")
    expect((ribbon as any).aiEffort).toBe("high")
  })
})

describe("AI widget package installation", () => {
  const toolCall = (name: string, args: Record<string, unknown>) => new Response(JSON.stringify({choices: [{message: {content: null,
    tool_calls: [{id: "c1", type: "function", function: {name, arguments: JSON.stringify(args)}}]}}]}), {headers: {"content-type": "application/json"}})

  it("shows installation progress with a Cancel button and reports the abandoned turn", async () => {
    const ribbon = await mountRibbon()
    await configureProvider(ribbon)
    const host = ribbon as any
    ribbon.aiChatOpen = true
    await ribbon.updateComplete
    let release!: () => void
    ribbon.aiDocumentToolHandler = vi.fn(async (call, options) => {
      if(call.name !== "install_widget_packages") return {}
      options?.progress?.("Installing Simulation: linking dependencies and loading the widgets…")
      await new Promise<void>(resolve => { release = resolve; options?.signal?.addEventListener("abort", () => resolve(), {once: true}) })
      return {status: "installed"}
    })
    const turnEnd = vi.fn()
    ribbon.aiTurnEndHandler = turnEnd
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(planResponse("Install the simulation and create the worksheet"))
      .mockResolvedValueOnce(toolCall("install_widget_packages", {packages: [{packageName: "@webwriter/simulation"}]}))
    const run = host.runAIPrompt("Make a physics worksheet")
    await vi.waitFor(() => expect(ribbon.aiToolboxTarget!.querySelector(".ai-install-progress")).not.toBeNull())
    const progress = ribbon.aiToolboxTarget!.querySelector<HTMLElement>(".ai-install-progress")!
    expect(progress.textContent).toContain("Installing Simulation: linking dependencies")
    expect(progress.getAttribute("role")).toBe("status")
    progress.querySelector<HTMLButtonElement>("button")!.click()
    await run
    await ribbon.updateComplete
    expect(turnEnd).toHaveBeenCalledOnce()
    expect(ribbon.aiToolboxTarget!.querySelector(".ai-install-progress")).toBeNull()
    expect(host.activeAIChat.error).toBe("Request stopped.")
    release()
  })

  it("names installed packages on the review card and offers removal after an undo", async () => {
    const ribbon = await mountRibbon()
    await configureProvider(ribbon)
    const host = ribbon as any
    ribbon.aiChatOpen = true
    const review = vi.fn(async (action: string) => action === "preview" ? {status: "previewing", packages: ["Simulation"]}
      : action === "accept" ? {status: "applied"} : action === "undo" ? {status: "undone", unusedPackages: [{name: "@webwriter/simulation", label: "Simulation"}]}
      : action === "remove-packages" ? {status: "removed"} : {})
    ribbon.aiEditReviewHandler = review
    await host.handleAIDocumentTool({id: "turn/edit", name: "queue_document_change", arguments: {summary: "Add a simulation.", operations: []}}, "chat-1")
    await ribbon.updateComplete
    const messages = () => ribbon.aiToolboxTarget!.querySelector(".ai-chat-messages")!
    expect(messages().textContent).toContain("Review document change: Add a simulation. Installs widget package: Simulation.")
    ribbon.reviewPendingAIEdit("accept", "turn/edit")
    await vi.waitFor(() => expect(host.pendingAIEdit).toBeNull())
    await ribbon.updateComplete
    messages().querySelector<HTMLButtonElement>('[data-kind="undo"]')!.click()
    await vi.waitFor(() => expect(messages().textContent).toContain("No longer used: Simulation"))
    const remove = [...messages().querySelectorAll<HTMLButtonElement>(".ai-edit-action")].find(button => button.textContent?.includes("Remove"))!
    remove.click()
    await vi.waitFor(() => expect(review).toHaveBeenCalledWith("remove-packages", expect.objectContaining({id: "turn/edit"})))
    await vi.waitFor(() => expect(messages().textContent).not.toContain("No longer used"))
  })
})

describe("AI prompt suggestions", () => {
  it("uses the interface language for untitled chats, suggestions and the inserted stock prompt", async () => {
    const ribbon = await mountRibbon()
    await configureProvider(ribbon)
    ribbon.aiChatOpen = true
    setLanguage("de-DE", false)
    await loadInterfaceTranslations()
    await ribbon.updateComplete

    const chat = ribbon.aiToolboxTarget!
    const composer = chat.querySelector<HTMLTextAreaElement>(".ai-prompt-input")!
    const chip = [...chat.querySelectorAll<HTMLButtonElement>(".ai-prompt-chip")]
      .find(button => button.textContent === "Interaktiv gestalten")!
    expect(chat.querySelector(".ai-chat-switcher option")?.textContent).toBe("Neuer Chat")
    expect(chat.querySelector(".ai-chat-empty p")?.textContent).toBe("Mit eigenem KI-Modell sprechen oder gesamtes Dokument anpassen.")
    expect(chip.title).toMatch(/^Das Dokument interaktiv gestalten\./)
    chip.click()
    await ribbon.updateComplete
    expect(composer.value).toBe(chip.title)
    const draft = composer.value

    setLanguage("en-US", false)
    await ribbon.updateComplete
    expect(chat.querySelector(".ai-chat-switcher option")?.textContent).toBe("New chat")
    expect(composer.value).toBe(draft)
  })

  it("offers prompts for the whole document in an empty chat and later from the composer", async () => {
    const ribbon = await mountRibbon()
    await configureProvider(ribbon)
    ribbon.aiChatOpen = true
    await ribbon.updateComplete
    const chat = ribbon.aiToolboxTarget!
    const chips = Array.from(chat.querySelectorAll<HTMLButtonElement>('.ai-chat-empty .ai-prompt-chips[data-kind="stock"] .ai-prompt-chip'))
    expect(chips.map(chip => chip.textContent)).toContain("Make it interactive")
    expect(chat.querySelector<HTMLButtonElement>(".ai-composer-prompts")!.hidden).toBe(true)
    chips.find(chip => chip.textContent === "Make it interactive")!.click()
    await ribbon.updateComplete
    expect(chat.querySelector<HTMLTextAreaElement>(".ai-prompt-input")!.value).toMatch(/^Make this document interactive/)

    ribbon.appendAIResponse("Done.")
    await ribbon.updateComplete
    const toggle = chat.querySelector<HTMLButtonElement>(".ai-composer-prompts")!
    expect(toggle.hidden).toBe(false)
    expect(chat.querySelector("#ai-stock-prompts")).toBeNull()
    toggle.click()
    await ribbon.updateComplete
    expect(toggle.getAttribute("aria-expanded")).toBe("true")
    chat.querySelector<HTMLButtonElement>("#ai-stock-prompts .ai-prompt-chip")!.click()
    await ribbon.updateComplete
    expect(chat.querySelector("#ai-stock-prompts")).toBeNull()
    expect(chat.querySelector<HTMLTextAreaElement>(".ai-prompt-input")!.value).toMatch(/^Suggest a design/)
  })

  it("shows the next prompt the AI suggested once its change is accepted", async () => {
    const ribbon = await mountRibbon()
    await configureProvider(ribbon)
    ribbon.aiEditReviewHandler = vi.fn(async (action: string) => ({status: action === "accept" ? "applied" : "previewing"}))
    const proposal = JSON.stringify({choices: [{message: {content: null, tool_calls: [
      {id: "read", function: {name: "read_current_document", arguments: "{}"}},
      {id: "edit-1", type: "function", function: {name: "queue_document_change", arguments: JSON.stringify({
        summary: "Add a heading", nextPrompt: "  Add a quiz on\nthe key terms  ",
        operations: [{type: "replace_document", target: "body", html: "<h1>New heading</h1>", rewrite: true}]})}},
    ]}}]})
    // The first proposal comes back for the check round; the model sends it again.
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(planResponse("Add a heading"))
      .mockResolvedValueOnce(new Response(proposal, {headers: {"content-type": "application/json"}}))
      .mockResolvedValueOnce(new Response(proposal, {headers: {"content-type": "application/json"}}))
      .mockResolvedValueOnce(finalReviewResponse())
    ribbon.aiChatOpen = true
    await ribbon.updateComplete
    const chat = ribbon.aiToolboxTarget!
    const input = chat.querySelector<HTMLTextAreaElement>(".ai-prompt-input")!
    input.value = "Add a heading"
    input.dispatchEvent(new InputEvent("input", {bubbles: true, composed: true}))
    await ribbon.updateComplete
    chat.querySelector<HTMLButtonElement>(".ai-chat-send")!.click()
    await vi.waitFor(() => expect(chat.querySelector('.ai-chat-message[data-edit-phase="review"]')).not.toBeNull())
    expect(chat.querySelector('.ai-prompt-chips[data-kind="next"]')).toBeNull()
    chat.querySelector<HTMLButtonElement>('.ai-edit-action[data-kind="approve"]')!.click()
    await vi.waitFor(() => expect(chat.querySelector('.ai-prompt-chips[data-kind="next"] .ai-prompt-chip')?.textContent).toBe("Add a quiz on the key terms"))
    chat.querySelector<HTMLButtonElement>('.ai-prompt-chips[data-kind="next"] .ai-prompt-chip')!.click()
    await ribbon.updateComplete
    expect(chat.querySelector<HTMLTextAreaElement>(".ai-prompt-input")!.value).toBe("Add a quiz on the key terms")
  })
})

describe("AI providers of a cloud service", () => {
  const session: BackendSession = {
    kind: "webwriter-cloud-service", version: 1, authentication: "bearer", user: {id: "ada", name: "Ada"},
    apiBaseUrl: "https://cloud.example/api", collaborationUrl: "wss://cloud.example", adminUrl: "https://cloud.example/admin",
    capabilities: ["documents", "providers", "inference"],
  }
  const inferenceUrl = "https://cloud.example/api/inference/providers/edumix"
  const service = () => vi.fn(async (input: RequestInfo | URL) => String(input) === "https://cloud.example/api/providers"
    ? new Response(JSON.stringify({activeProviderId: "edumix", providers: [{
      id: "edumix", name: "edumix AI", preset: "custom", baseUrl: "https://api.mistral.ai/v1", auth: "bearer", keyMode: "memory",
      models: ["mistral-medium-latest"], defaultModel: "mistral-medium-latest",
      managed: "backend", inferenceUrl, credentialStatus: "available",
    }]}), {headers: {"content-type": "application/json"}})
    : assistantResponse("Explained by the service."))

  it("lists them while the service's session lasts and sends their requests through it with its token", async () => {
    const ribbon = await mountRibbon()
    ribbon.aiDocumentToolHandler = async () => ({html: "", text: "", target: "body"})
    const store = (ribbon as unknown as {aiProviderStore: AIProviderStore}).aiProviderStore
    const fetch = service()
    ribbon.backendClient = new BackendClient(session, fetch as typeof globalThis.fetch, "service-token")
    await vi.waitFor(() => expect(store.activeProviderId).toBe("edumix"))
    await ribbon.updateComplete
    const input = ribbon.shadowRoot!.querySelector<HTMLTextAreaElement>(".ai-prompt-input")!
    input.value = "Explain only"
    input.dispatchEvent(new InputEvent("input", {bubbles: true, composed: true}))
    await ribbon.updateComplete
    ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".ai-prompt-submit")!.click()
    await vi.waitFor(() => expect(ribbon.shadowRoot!.querySelector(".ai-bar-reply-content")?.textContent).toBe("Explained by the service."))
    const [url, init] = fetch.mock.calls[1] as unknown as [string, RequestInit]
    expect(url).toBe(`${inferenceUrl}/chat/completions`)
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer service-token")
    expect(JSON.parse(init.body as string)).toEqual(expect.objectContaining({model: "mistral-medium-latest"}))
    expect(localStorage.getItem(AI_PROVIDERS_STORAGE_KEY) ?? "").not.toContain("edumix")

    // Signing out (or an expired session) drops them.
    ribbon.backendClient = null
    await ribbon.updateComplete
    await vi.waitFor(() => expect(store.providers).toEqual([]))
    expect(store.activeProvider).toBeUndefined()
  })

  it("lists them from the page's AI service when embedded, without touching the cloud button", async () => {
    const ribbon = await mountRibbon()
    const store = (ribbon as unknown as {aiProviderStore: AIProviderStore}).aiProviderStore
    const fetch = service()
    ribbon.aiBackendClient = new BackendClient(session, fetch as typeof globalThis.fetch, "page-token")
    await vi.waitFor(() => expect(store.activeProviderId).toBe("edumix"))
    expect(store.activeProvider?.managed).toBe("backend")
    expect(ribbon.backendClient).toBeNull()
    expect(new Headers((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].headers).get("Authorization")).toBe("Bearer page-token")
    ribbon.aiBackendClient = null
    await ribbon.updateComplete
    await vi.waitFor(() => expect(store.providers).toEqual([]))
  })

  it("does not ask a service without the providers capability", async () => {
    const ribbon = await mountRibbon()
    const store = (ribbon as unknown as {aiProviderStore: AIProviderStore}).aiProviderStore
    const fetch = service()
    ribbon.backendClient = new BackendClient({...session, capabilities: ["documents"]}, fetch as typeof globalThis.fetch, "service-token")
    await ribbon.updateComplete
    expect(fetch).not.toHaveBeenCalled()
    expect(store.providers).toEqual([])
  })
})
