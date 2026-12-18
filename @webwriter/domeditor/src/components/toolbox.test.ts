// @vitest-environment happy-dom
import {afterEach, describe, expect, it, vi} from "vitest"
import {DomEditorToolbox} from "./toolbox"
import type {ElementStyleEditor} from "./element-style-editor"
import type {RibbonButton} from "./ribbon-button"
import {RibbonDrawer} from "./ribbon-drawer"
import {AIProviderStore} from "../ai-provider"
import {emptyProofreadingState, emptyVersionHistoryState} from "../editor-bridge"
import {emptyDocumentHeadState} from "../document-head"
import {formatShortcut} from "../app-settings"
import type {DistributionConfig, DistributionItem} from "../distribution.js"
import type {DistributionControls, DistributionSelectionState} from "./distribution-controls"

it("shows recoverable document actions from Review and keeps close separate from discard", async () => {
  const toolbox = await mountToolbox()
  toolbox.recoveredDocument = {id: "draft-1", title: "Recovered draft", updatedAt: 1_800_000_000_000}
  toolbox.documentRecoveryNoticeOpen = true
  await toolbox.updateComplete
  const notice = toolbox.shadowRoot!.querySelector<HTMLElement>(".document-recovery-popover")!
  expect(notice.textContent).toContain("Recovered draft")
  const restore = vi.fn(), close = vi.fn(), discard = vi.fn(), reopen = vi.fn()
  toolbox.addEventListener("restore-recovered-document", restore)
  toolbox.addEventListener("close-document-recovery", close)
  toolbox.addEventListener("discard-recovered-document", discard)
  toolbox.addEventListener("open-document-recovery", reopen)
  notice.querySelector<HTMLButtonElement>(".document-recovery-restore")!.click()
  notice.querySelector<HTMLButtonElement>('button[aria-label="Close notification"]')!.click()
  notice.querySelector<HTMLButtonElement>(".document-recovery-actions button:last-child")!.click()
  expect(restore.mock.calls[0][0].detail).toEqual({id: "draft-1"})
  expect(close.mock.calls[0][0].detail).toEqual({id: "draft-1"})
  expect(discard.mock.calls[0][0].detail).toEqual({id: "draft-1"})
  expect(notice.isConnected).toBe(true)

  toolbox.documentRecoveryNoticeOpen = false
  await toolbox.updateComplete
  toolbox.shadowRoot!.querySelector<HTMLButtonElement>("#toolbox-tab-review")!.click()
  expect(reopen).toHaveBeenCalledOnce()
})

it("combines Theme, document metadata and root widget options without a Style drawer", async () => {
  const toolbox = await mountToolbox()
  toolbox.documentSelected = true
  toolbox.selectionPath = [{path: [0], name: "My document", fillViewport: true}]
  toolbox.elementSelected = true
  toolbox.elementStyle = {target: {localName: "html", namespaceURI: "http://www.w3.org/1999/xhtml",
    documentRoot: true, fillViewport: true, canFillViewport: true}, inline: {}, computed: {}, context: {display: "block", parentDisplay: "block"}}
  toolbox.elementAttributes = {path: [0], localName: "my-document", namespaceURI: "http://www.w3.org/1999/xhtml", name: "My document", attributes: {lang: "de"}}
  toolbox.widgetOptions = {path: [0], localName: "my-document", options: [{name: "layout", label: "Widget layout", type: "text", attribute: "layout", value: "custom"}], actions: []}
  toolbox.selectTool("Edit")
  await toolbox.updateComplete
  const drawers = [...toolbox.shadowRoot!.querySelectorAll<RibbonDrawer>("ribbon-drawer")]
  expect(drawers.map(drawer => drawer.label)).toEqual(["Theme", "Document", "My document"])
  expect(drawers[0].querySelector("document-theme-options")).not.toBeNull()
  expect(toolbox.shadowRoot!.querySelector("element-style-editor, .viewport-placement")).toBeNull()
  expect(drawers[2].querySelector(".specialized-widget-primary")?.textContent).toContain("Widget layout")
  expect(toolbox.shadowRoot!.querySelector(".attribution-field, .fill-page")).toBeNull()
  const drawer = drawers[1]
  await drawer.updateComplete
  expect(drawer.icon).toBe("Document")
  expect(drawer.showPaneIcon).toBe(true)
  expect(drawer.expandable).toBe(true)
  expect(drawer.querySelector('button[slot="heading-action"]')?.getAttribute("aria-label")).toBe("Reset document options")
  expect(drawer.querySelector("element-attribute-editor, .specialized-widget-primary, .widget-sharing")).toBeNull()
  expect(drawer.querySelector('[action^="set-document-template:"]')).toBeNull()
  expect(drawer.querySelector('.document-primary document-head-editor[mode="common"]')).not.toBeNull()
  expect(drawer.querySelector('[slot="more"] document-head-editor[mode="advanced"]')).not.toBeNull()
  expect(drawer.querySelector('.layout-preview-toggle, .document-layout-zoom')).toBeNull()
  expect(drawer.querySelectorAll('.document-primary .document-layout-change')).toHaveLength(4)
})

it("resets configured document metadata and layout through the existing commands", async () => {
  const toolbox = await mountToolbox()
  toolbox.documentSelected = true
  toolbox.selectTool("Edit")
  await toolbox.updateComplete
  const reset = () => toolbox.shadowRoot!.querySelector<HTMLButtonElement>(".document-reset")!
  expect(reset().getAttribute("aria-label")).toBe("Reset document options")
  expect(reset().textContent!.trim()).toBe("")
  expect(reset().disabled).toBe(true)
  toolbox.documentHead = {...emptyDocumentHeadState(), title: "Lesson", language: "de", description: "A lesson",
    elements: [{id: "unknown", tagName: "meta", label: "Custom", attributes: [{name: "name", value: "custom"}], canMoveUp: false, canMoveDown: false}]}
  toolbox.documentLayout = {mode: "board", canConvert: true, zoom: 125}
  await toolbox.updateComplete
  const metadata = vi.fn()
  const layout = vi.fn()
  toolbox.addEventListener("document-head-action", metadata)
  toolbox.addEventListener("document-layout-change", layout)
  reset().click()
  expect(metadata.mock.calls.map(([event]) => event.detail)).toEqual([
    {type: "setDocumentHeadField", field: "title", value: ""},
    {type: "setDocumentHeadField", field: "language", value: ""},
    {type: "setDocumentHeadField", field: "description", value: ""},
  ])
  expect(layout.mock.calls[0][0].detail).toEqual({mode: "document"})
  expect(toolbox.documentHead.elements[0].id).toBe("unknown")
  toolbox.documentHead = emptyDocumentHeadState()
  toolbox.documentLayout = {...toolbox.documentLayout, canConvert: false}
  await toolbox.updateComplete
  expect(reset().disabled).toBe(true)
})

afterEach(() => {
  document.body.replaceChildren()
})

async function mountToolbox(showStyleToolbox = true) {
  const toolbox = new DomEditorToolbox()
  toolbox.showStyleToolbox = showStyleToolbox
  document.body.append(toolbox)
  await toolbox.updateComplete
  return toolbox
}

const toolButton = (toolbox: DomEditorToolbox, label: string) =>
  toolbox.shadowRoot!.querySelector<HTMLButtonElement>(`button[data-tool="${label}"]`)!

describe("toolbox", () => {
  it("omits the duplicate Shapes button from graphic commands", async () => {
    const toolbox = await mountToolbox()
    toolbox.selectTool("Edit")
    toolbox.graphic = {active: true, capture: true}
    await toolbox.updateComplete
    expect(toolbox.shadowRoot!.querySelector('[action="show-shape-keyboard"]')).toBeNull()
    expect(toolbox.shadowRoot!.querySelector('[action="import-graphic"]')).not.toBeNull()
    expect(toolbox.shadowRoot!.querySelector('[action="save-graphic"]')).not.toBeNull()
  })

  it("collapses to unselected tabs without clearing the current tool or its contents", async () => {
    const toolbox = await mountToolbox()
    toolbox.selectTool("Review")
    await toolbox.updateComplete
    const content = toolbox.shadowRoot!.querySelector(".review-section")
    const changes = vi.fn()
    const clearPreview = vi.fn()
    toolbox.addEventListener("toolbox-change", changes)
    toolbox.addEventListener("history-preview-clear", clearPreview)
    toolbox.collapsed = true
    await toolbox.updateComplete
    expect(toolbox.activeTool).toBe("Review")
    expect(toolbox.shadowRoot!.querySelector<HTMLElement>(".toolbox-pane")!.hidden).toBe(true)
    expect(toolbox.shadowRoot!.querySelector('[aria-selected="true"]')).toBeNull()
    expect(changes).not.toHaveBeenCalled()
    expect(clearPreview).not.toHaveBeenCalled()
    toolbox.selectTool("Review")
    expect(changes).not.toHaveBeenCalled()
    toolButton(toolbox, "Review").click()
    expect(changes.mock.calls.at(-1)![0].detail).toEqual({tool: "Review"})
    toolbox.collapsed = false
    await toolbox.updateComplete
    expect(toolbox.shadowRoot!.querySelector<HTMLElement>(".toolbox-pane")!.hidden).toBe(false)
    expect(toolbox.shadowRoot!.querySelector(".review-section")).toBe(content)
    expect(toolButton(toolbox, "Review").getAttribute("aria-selected")).toBe("true")
  })

  it("puts Comments above Issues with independent scroll areas and Checks & Tests and Versions footer controls", async () => {
    const toolbox = await mountToolbox()
    const root = toolbox.shadowRoot!
    expect(root.querySelector('.review-panel-controls button[aria-label="Checks & Tests"]')).toBeNull()
    toolbox.hasLocalPackages = true
    const changes = vi.fn(), checks = vi.fn()
    toolbox.addEventListener("versions-console-change", changes)
    toolbox.addEventListener("checks-panel-change", checks)
    toolbox.selectTool("Review")
    await toolbox.updateComplete
    const content = toolbox.shadowRoot!.querySelector<HTMLElement>(".toolbox-pane-content")!
    expect(getComputedStyle(content).overflow).toBe("hidden")
    const sections = Array.from(content.querySelectorAll<HTMLElement>(".review-section"))
    expect(sections.map(section => section.classList.contains("review-comments"))).toEqual([true, false])
    for(const section of sections) {
      expect(getComputedStyle(section).overflow).toBe("hidden")
      expect(getComputedStyle(section).flexBasis).toBe("50%")
    }
    expect(content.querySelector('ribbon-drawer[label="Versions"]')).toBeNull()
    const versions = root.querySelector<HTMLButtonElement>('.review-panel-controls button[aria-label="Versions"]')!
    const checksButton = root.querySelector<HTMLButtonElement>('.review-panel-controls button[aria-label="Checks & Tests"]')!
    expect(versions.closest("footer")).not.toBeNull()
    expect(versions.getAttribute("aria-pressed")).toBe("false")
    expect(checksButton.getAttribute("aria-pressed")).toBe("false")
    expect(checksButton.classList.contains("checks-panel-toggle")).toBe(true)
    expect(versions.compareDocumentPosition(checksButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    versions.click()
    expect(changes.mock.calls.at(-1)![0].detail).toEqual({enabled: true})
    checksButton.click()
    expect(checks.mock.calls.at(-1)![0].detail).toEqual({enabled: true})
    toolbox.versionsOpen = true
    toolbox.checksOpen = true
    await toolbox.updateComplete
    expect(versions.getAttribute("aria-pressed")).toBe("true")
    expect(checksButton.getAttribute("aria-pressed")).toBe("true")
    expect(toolbox.hasAttribute("versions-open")).toBe(true)
    expect(toolbox.hasAttribute("checks-open")).toBe(true)
    expect(root.querySelector('.review-panel-controls [aria-label^="Close"]')).toBeNull()
    versions.click()
    expect(changes.mock.calls.at(-1)![0].detail).toEqual({enabled: false})
  })

  it("reuses toolbox tabs and pane for Feedback in preview and restores the normal tool", async () => {
    const toolbox = await mountToolbox()
    toolbox.selectTool("Edit")
    toolbox.preview = true
    await toolbox.updateComplete
    expect(toolbox.activeTool).toBeNull()
    expect(toolButton(toolbox, "Distribute")).toBeNull()
    expect(Array.from(toolbox.shadowRoot!.querySelectorAll('[role="tab"]'), tab => tab.getAttribute("data-tool"))).toEqual(["Feedback"])
    const tab = toolButton(toolbox, "Feedback")
    expect(tab.closest(".toolbox-tab")!.hasAttribute("data-available")).toBe(true)
    expect(tab.querySelector("svg")).not.toBeNull()
    tab.click()
    await toolbox.updateComplete
    expect(toolbox.activeTool).toBe("Feedback")
    expect(tab.getAttribute("aria-selected")).toBe("true")
    expect(toolbox.shadowRoot!.querySelector<HTMLElement>(".toolbox-pane")!.hidden).toBe(false)
    expect(toolbox.shadowRoot!.querySelector(".feedback-content")!.textContent).toContain("Start sharing")
    expect(toolbox.shadowRoot!.querySelector("ribbon-drawer")).toBeNull()
    toolbox.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Close Feedback"]')!.click()
    await toolbox.updateComplete
    expect(toolbox.activeTool).toBeNull()
    expect(toolbox.shadowRoot!.querySelector<HTMLElement>(".toolbox-pane")!.hidden).toBe(true)
    toolbox.preview = false
    await toolbox.updateComplete
    expect(toolbox.activeTool).toBe("Edit")
    expect(toolButton(toolbox, "Feedback")).toBeNull()
  })

  it("uses a filled single-path close icon while keeping the close button accessible", async () => {
    const toolbox = await mountToolbox()
    toolbox.selectTool("Review")
    await toolbox.updateComplete
    const close = toolbox.shadowRoot!.querySelector<HTMLButtonElement>('.toolbox-tab[data-active] .toolbox-tab-close')!
    expect(close.getAttribute("aria-label")).toBe("Close Review")
    const icon = close.querySelector("svg")!
    expect(icon.getAttribute("viewBox")).toBe("0 0 24 24")
    expect(icon.querySelectorAll("path")).toHaveLength(1)
    expect(icon.querySelector("path")!.getAttribute("d")).toContain("z")
  })

  it("sends feedback to a selected connected participant and preserves drafts after rejected delivery", async () => {
    const toolbox = await mountToolbox()
    toolbox.preview = true
    toolbox.feedbackActive = true
    toolbox.feedbackRole = "host"
    toolbox.feedbackParticipants = [{id: "ada", name: "Ada", connected: true}]
    await toolbox.updateComplete
    toolbox.selectTool("Feedback")
    await toolbox.updateComplete
    const participant = toolbox.shadowRoot!.querySelector<HTMLSelectElement>('select[aria-label="Feedback participant"]')!
    participant.value = "ada"
    participant.dispatchEvent(new Event("change", {bubbles: true}))
    const input = toolbox.shadowRoot!.querySelector<HTMLTextAreaElement>("textarea")!
    input.value = "Great work <b>Ada</b>"
    input.dispatchEvent(new Event("input", {bubbles: true}))
    await toolbox.updateComplete
    const send = vi.fn((event: Event) => event.preventDefault())
    toolbox.addEventListener("live-feedback-send", send)
    const form = toolbox.shadowRoot!.querySelector("form")!
    form.dispatchEvent(new Event("submit", {cancelable: true}))
    await toolbox.updateComplete
    expect(send.mock.calls[0][0]).toMatchObject({detail: {participant: "ada", text: "Great work <b>Ada</b>"}})
    expect(input.value).toBe("Great work <b>Ada</b>")
    expect(toolbox.shadowRoot!.querySelector('[role="alert"]')).not.toBeNull()
    toolbox.removeEventListener("live-feedback-send", send)
    form.dispatchEvent(new Event("submit", {cancelable: true}))
    await toolbox.updateComplete
    expect(input.value).toBe("")
    toolbox.feedbackParticipants = [{id: "ada", name: "Ada", connected: false}]
    await toolbox.updateComplete
    expect(toolbox.shadowRoot!.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true)
  })

  it("shows received feedback as plain text without participant sending controls", async () => {
    const toolbox = await mountToolbox()
    toolbox.preview = true
    toolbox.feedbackActive = true
    toolbox.feedbackRole = "learner"
    toolbox.feedbackMessages = [{id: "one", participant: "ada", time: Date.now(), text: "Try <script>this</script> next"}]
    await toolbox.updateComplete
    toolbox.selectTool("Feedback")
    await toolbox.updateComplete
    expect(toolbox.shadowRoot!.querySelector("form")).toBeNull()
    expect(toolbox.shadowRoot!.querySelector(".feedback-messages p")!.textContent).toBe("Try <script>this</script> next")
    expect(toolbox.shadowRoot!.querySelector(".feedback-messages script")).toBeNull()
  })

  it("shows recorded feedback without sending controls during replay", async () => {
    const toolbox = await mountToolbox()
    toolbox.preview = true
    toolbox.feedbackReplay = true
    toolbox.feedbackRole = "host"
    toolbox.feedbackParticipants = [{id: "ada", name: "Ada", connected: false}]
    toolbox.feedbackMessages = [{id: "one", participant: "ada", time: 1000, text: "Good work"}]
    await toolbox.updateComplete
    toolbox.selectTool("Feedback")
    await toolbox.updateComplete
    expect(toolbox.shadowRoot!.querySelector("form")).toBeNull()
    expect(toolbox.shadowRoot!.querySelector(".feedback-messages")!.textContent).toContain("Good work")
    expect(toolbox.shadowRoot!.querySelector(".feedback-messages")!.textContent).toContain("Ada")
  })

  it("offers a document proofreading toggle even when the checker is loading or failed", async () => {
    const toolbox = await mountToolbox()
    toolbox.selectTool("Review")
    const actions = vi.fn()
    toolbox.addEventListener("proofreading-action", actions)
    await toolbox.updateComplete
    const toggle = toolbox.shadowRoot!.querySelector<HTMLInputElement>(".proofreading-toggle input")!
    expect(toggle.parentElement!.textContent?.trim()).toBe("")
    expect(toggle.getAttribute("aria-label")).toBe("Check for issues automatically")
    expect(toggle.closest("h2")?.id).toBe("proofreading-title")
    expect(toggle.checked).toBe(true)
    expect(toggle.disabled).toBe(false)
    toggle.click()
    expect(actions.mock.calls.at(-1)![0].detail).toEqual({type: "setDocumentProofreadingEnabled", enabled: false})
    toolbox.proofreadingState = {...emptyProofreadingState(), enabled: false, documentEnabled: false}
    await toolbox.updateComplete
    expect(toggle.checked).toBe(false)
    expect(toolbox.shadowRoot!.querySelector(".proofreading-section")!.textContent).toContain("disabled for this document")
    expect(toolbox.shadowRoot!.querySelector(".proofreading-spinner")).toBeNull()
    toggle.click()
    expect(actions.mock.calls.at(-1)![0].detail).toEqual({type: "setDocumentProofreadingEnabled", enabled: true})
    toolbox.proofreadingState = {...emptyProofreadingState(), error: "Could not load"}
    await toolbox.updateComplete
    expect(toggle.disabled).toBe(false)
    toolbox.htmlPending = true
    await toolbox.updateComplete
    expect(toggle.disabled).toBe(true)
  })

  it("reuses the proof-reading section for unrelated updates and refreshes it when Review reopens", async () => {
    const toolbox = await mountToolbox()
    const renderIssues = vi.spyOn(toolbox as unknown as {renderProofreadingSection: () => unknown}, "renderProofreadingSection")
    toolbox.selectTool("Review")
    await toolbox.updateComplete
    expect(renderIssues).toHaveBeenCalledTimes(1)

    expect(renderIssues).toHaveBeenCalledTimes(1)

    toolbox.proofreadingState = {...emptyProofreadingState(), enabled: false, documentEnabled: false}
    await toolbox.updateComplete
    expect(renderIssues).toHaveBeenCalledTimes(2)
    expect(toolbox.shadowRoot!.querySelector(".proofreading-status")?.textContent)
      .toContain("Automatic checking is disabled for this document")

    toolbox.selectTool(null)
    await toolbox.updateComplete
    toolbox.proofreadingState = {...emptyProofreadingState(), ready: true}
    await toolbox.updateComplete
    toolbox.selectTool("Review")
    await toolbox.updateComplete
    expect(renderIssues).toHaveBeenCalledTimes(3)
    expect(toolbox.shadowRoot!.querySelector(".proofreading-status")?.textContent)
      .toContain("No issues found")
  })

  it("offers a manual check beside Issues even when automatic checking is off, with busy and editing locks", async () => {
    const toolbox = await mountToolbox()
    toolbox.selectTool("Review")
    toolbox.proofreadingState = {...emptyProofreadingState(), enabled: false, documentEnabled: false}
    const actions = vi.fn()
    toolbox.addEventListener("proofreading-action", actions)
    await toolbox.updateComplete
    const button = toolbox.shadowRoot!.querySelector<HTMLButtonElement>("#proofreading-title .proofreading-check")!
    expect(button.getAttribute("aria-label")).toBe("Check for issues")
    expect(button.querySelector("svg")).not.toBeNull()
    expect(button.disabled).toBe(false)
    button.click()
    expect(actions.mock.calls.at(-1)![0].detail).toEqual({type: "checkProofreading"})
    for(const state of [{loading: true}, {checking: true}]) {
      toolbox.proofreadingState = {...emptyProofreadingState(), ...state}
      await toolbox.updateComplete
      expect(button.disabled).toBe(true)
    }
    toolbox.proofreadingState = {...emptyProofreadingState(), error: "Failed"}
    await toolbox.updateComplete
    expect(button.disabled).toBe(false)
    toolbox.htmlPending = true
    await toolbox.updateComplete
    expect(button.disabled).toBe(true)
    toolbox.htmlPending = false
    toolbox.historyState = {...emptyVersionHistoryState(), preview: {checkpointId: "version", isCurrent: false, added: 0, removed: 0, modified: 0}}
    await toolbox.updateComplete
    expect(button.disabled).toBe(true)
    toolbox.historyState = emptyVersionHistoryState()
    await toolbox.updateComplete
    expect(button.disabled).toBe(false)
  })

  it("allows explicit document proofreading even when automatic checking is off", async () => {
    const toolbox = await mountToolbox()
    toolbox.selectTool("Review")
    toolbox.proofreadingState = {...emptyProofreadingState(), enabled: false, documentEnabled: false}
    await toolbox.updateComplete
    const toggle = toolbox.shadowRoot!.querySelector<HTMLInputElement>(".proofreading-toggle input")!
    expect(toggle.disabled).toBe(false)
    expect(toggle.checked).toBe(false)
    expect(toolbox.shadowRoot!.querySelector(".proofreading-section")!.textContent).toContain("Automatic checking is disabled for this document")
    expect(toolbox.shadowRoot!.querySelector(".proofreading-spinner")).toBeNull()
    const actions = vi.fn()
    toolbox.addEventListener("proofreading-action", actions)
    toggle.click()
    expect(actions.mock.calls.at(-1)![0].detail).toEqual({type: "setDocumentProofreadingEnabled", enabled: true})
    toolbox.proofreadingState = {...emptyProofreadingState(), ready: true}
    await toolbox.updateComplete
    expect(toggle.checked).toBe(true)
    expect(toggle.disabled).toBe(false)
    expect(toolbox.shadowRoot!.querySelector(".proofreading-section")!.textContent).not.toContain("disabled")
  })

  it("disables Issues controls and explains the global Settings gate", async () => {
    const toolbox = await mountToolbox()
    toolbox.selectTool("Review")
    toolbox.proofreadingState = {...emptyProofreadingState(), allowed: false, enabled: false}
    await toolbox.updateComplete
    const check = toolbox.shadowRoot!.querySelector<HTMLButtonElement>(".proofreading-check")!
    const toggle = toolbox.shadowRoot!.querySelector<HTMLInputElement>(".proofreading-toggle input")!
    const content = toolbox.shadowRoot!.querySelector<HTMLElement>(".proofreading-content")!
    expect(check.disabled).toBe(true)
    expect(toggle.disabled).toBe(true)
    expect(content.textContent).toContain("Issue checking is disabled in Settings.")
    expect(content.textContent).not.toContain("disabled for this document")

    toolbox.proofreadingState = {...emptyProofreadingState(), documentEnabled: false}
    await toolbox.updateComplete
    expect(check.disabled).toBe(false)
    expect(toggle.disabled).toBe(false)
    expect(content.textContent).toContain("Automatic checking is disabled for this document.")
    expect(content.textContent).not.toContain("Issue checking is disabled in Settings.")
  })


  it("shows a generic proofreading loading failure and dispatches a retry", async () => {
    const toolbox = await mountToolbox()
    toolbox.proofreadingState = {...emptyProofreadingState(), error: "worker stack trace", loading: false}
    await toolbox.updateComplete

    const review = toolButton(toolbox, "Review")
    expect(review.getAttribute("aria-label")).toBe("Review. Issue checker unavailable")
    expect(review.title).toBe(`Issue checker unavailable (${formatShortcut(toolbox.settings.shortcuts["toolbox.review"])})`)
    expect(review.querySelector(".proofreading-error-badge")?.textContent).toBe("!")

    review.click()
    await toolbox.updateComplete
    const failure = toolbox.shadowRoot!.querySelector<HTMLElement>(".proofreading-error")!
    expect(failure.getAttribute("role")).toBe("alert")
    expect(failure.textContent).toContain("Could not load the issue checker.")
    expect(failure.textContent).not.toContain("worker stack trace")

    const retryRequest = vi.fn()
    toolbox.addEventListener("proofreading-action", retryRequest)
    failure.querySelector<HTMLButtonElement>("button")!.click()
    expect(retryRequest).toHaveBeenCalledOnce()
    expect(retryRequest.mock.calls[0][0]).toMatchObject({
      detail: {type: "retryProofreading"},
      bubbles: true,
      composed: true,
    })

    toolbox.proofreadingState = {...emptyProofreadingState(), ready: true}
    await toolbox.updateComplete
    expect(toolButton(toolbox, "Review").querySelector(".proofreading-error-badge")).toBeNull()
    expect(toolbox.shadowRoot!.querySelector(".proofreading-error")).toBeNull()
  })

  it("counts accessibility issues in the Review bubble while Issues is enabled, open or closed", async () => {
    const toolbox = await mountToolbox()
    const review = () => toolButton(toolbox, "Review")
    const issues = [{id: "a11y", start: 0, end: 1, kind: "accessibility" as const, message: "Needs alt text", text: "x", suggestions: []}]
    expect(review().querySelector(".toolbox-tab-accessibility-badge")).toBeNull()

    toolbox.proofreadingState = {...emptyProofreadingState(), enabled: true, issues}
    await toolbox.updateComplete
    const badge = review().querySelector<HTMLElement>(".toolbox-tab-accessibility-badge")!
    expect(badge).not.toBeNull()
    expect(badge.getAttribute("aria-hidden")).toBe("true")
    expect(badge.textContent).toBe("1")
    expect(getComputedStyle(badge).height).toBe("16px")
    expect(review().getAttribute("aria-description")).toContain("1 accessibility issue")

    toolbox.selectTool("Review")
    await toolbox.updateComplete
    expect(review().querySelector(".toolbox-tab-accessibility-badge")).not.toBeNull()
    toolbox.selectTool(null)
    await toolbox.updateComplete
    expect(review().querySelector(".toolbox-tab-accessibility-badge")).not.toBeNull()

    toolbox.proofreadingState = {...toolbox.proofreadingState, issues: [
      ...issues, {...issues[0], id: "a11y-2"}, {...issues[0], id: "spelling", kind: "spelling"},
    ]}
    await toolbox.updateComplete
    expect(review().querySelector(".toolbox-tab-accessibility-badge")?.textContent).toBe("2")
    expect(review().getAttribute("aria-description")).toContain("2 accessibility issues")

    toolbox.proofreadingState = {...toolbox.proofreadingState, enabled: false}
    await toolbox.updateComplete
    expect(review().querySelector(".toolbox-tab-accessibility-badge")).toBeNull()
    toolbox.proofreadingState = {...emptyProofreadingState(), enabled: true, issues: [{...issues[0], kind: "spelling"}]}
    await toolbox.updateComplete
    expect(review().querySelector(".toolbox-tab-accessibility-badge")).toBeNull()
    toolbox.proofreadingState = {...emptyProofreadingState(), enabled: true, issues, error: "failed"}
    await toolbox.updateComplete
    expect(review().querySelector(".toolbox-tab-accessibility-badge")).not.toBeNull()
    expect(review().getAttribute("aria-label")).toContain("Issue checker unavailable")
    expect(review().getAttribute("aria-description")).toContain("1 accessibility issue")
    expect(review().getAttribute("aria-description")).toContain("Issue checker unavailable")
    expect(review().querySelector(".proofreading-error-badge")).not.toBeNull()

    toolbox.commentState = {...toolbox.commentState, count: 3}
    await toolbox.updateComplete
    expect(review().getAttribute("aria-description")).toContain("3 comments")
    expect(review().querySelector(".toolbox-tab-comment-count")?.textContent).toBe("3")
    expect(review().querySelector(".toolbox-tab-accessibility-badge")).not.toBeNull()
  })

  it("lists issues as cards with selection, suggestions, and ignore actions", async () => {
    const toolbox = await mountToolbox()
    toolbox.selectTool("Review")
    toolbox.proofreadingState = {
      ...emptyProofreadingState(), ready: true,
      issues: [{id: "issue-1", start: 4, end: 7, kind: "spelling", message: "Possible spelling mistake", text: "teh",
        suggestions: [{kind: "replace", text: "the"}]}],
    }
    await toolbox.updateComplete
    const card = toolbox.shadowRoot!.querySelector(".proofreading-card")!
    expect(toolbox.shadowRoot!.querySelector(".proofreading-section h2")?.textContent?.trim()).toBe("Issues")
    expect(card.textContent).toContain("Possible spelling mistake")
    expect(card.textContent).toContain("teh")
    const action = vi.fn()
    toolbox.addEventListener("proofreading-action", action)
    card.querySelector<HTMLButtonElement>(".proofreading-issue")!.click()
    card.querySelector<HTMLButtonElement>(".proofreading-suggestion")!.click()
    card.querySelector<HTMLButtonElement>(".proofreading-ignore")!.click()
    expect(action.mock.calls.map(([event]) => event.detail)).toEqual([
      {type: "selectProofreadingIssue", id: "issue-1"},
      {type: "applyProofreadingSuggestion", id: "issue-1", index: 0},
      {type: "ignoreProofreadingIssue", id: "issue-1"},
    ])
  })

  it("renders style issue labels and hover state with only the Ignore card action", async () => {
    const toolbox = await mountToolbox()
    toolbox.selectTool("Review")
    toolbox.proofreadingState = {
      ...emptyProofreadingState(), ready: true, hoveredIssueId: "style-1",
      issues: [{id: "style-1", start: 0, end: 3, kind: "style", message: "Consider a clearer phrase", text: "abc",
        suggestions: [{kind: "replace", text: "xyz"}]}],
    }
    await toolbox.updateComplete
    const card = toolbox.shadowRoot!.querySelector<HTMLElement>(".proofreading-card")!
    expect(card.querySelector(".proofreading-kind")?.textContent).toBe("Style")
    expect(card.getAttribute("data-hover-kind")).toBe("style")
    const article = card.querySelector("article") ?? card
    expect(article.lastElementChild?.classList.contains("proofreading-actions")).toBe(true)
    expect(article.querySelector(".proofreading-suggestions")?.nextElementSibling).toBe(article.lastElementChild)
    expect(article.querySelector(".proofreading-add-word")).toBeNull()
    expect(article.querySelector(".proofreading-ignore")).not.toBeNull()

    const action = vi.fn()
    toolbox.addEventListener("proofreading-action", action)
    card.querySelector<HTMLButtonElement>(".proofreading-issue")!.click()
    card.querySelector<HTMLButtonElement>(".proofreading-suggestion")!.click()
    card.querySelector<HTMLButtonElement>(".proofreading-ignore")!.click()
    expect(action.mock.calls.map(([event]) => event.detail)).toEqual([
      {type: "selectProofreadingIssue", id: "style-1"},
      {type: "applyProofreadingSuggestion", id: "style-1", index: 0},
      {type: "ignoreProofreadingIssue", id: "style-1"},
    ])
  })

  it("renders accessibility issues with selection and ignore, suppresses fixes, and links safely to rule help", async () => {
    const toolbox = await mountToolbox()
    toolbox.selectTool("Review")
    toolbox.proofreadingState = {
      ...emptyProofreadingState(), ready: true, hoveredIssueId: "a11y-1",
      issues: [{id: "a11y-1", start: 0, end: 3, kind: "accessibility", message: "Image needs alternative text", text: "Image",
        suggestions: [{kind: "replace", text: "Decorative image"}], helpUrl: "https://dequeuniversity.com/rules/axe/4.10/image-alt"}],
    }
    await toolbox.updateComplete
    const card = toolbox.shadowRoot!.querySelector<HTMLElement>(".proofreading-card")!
    expect(card.getAttribute("data-hover-kind")).toBe("accessibility")
    expect(card.querySelector(".proofreading-kind")?.textContent).toBe("Accessibility")
    expect(card.querySelector(".proofreading-suggestions")).toBeNull()
    const help = card.querySelector<HTMLAnchorElement>(".proofreading-help")!
    expect(help.href).toBe("https://dequeuniversity.com/rules/axe/4.10/image-alt")
    expect(help.target).toBe("_blank")
    expect(help.rel).toContain("noopener")
    const action = vi.fn()
    toolbox.addEventListener("proofreading-action", action)
    card.querySelector<HTMLButtonElement>(".proofreading-issue")!.click()
    card.querySelector<HTMLButtonElement>(".proofreading-ignore")!.click()
    expect(action.mock.calls.map(([event]) => event.detail)).toEqual([
      {type: "selectProofreadingIssue", id: "a11y-1"},
      {type: "ignoreProofreadingIssue", id: "a11y-1"},
    ])

    toolbox.proofreadingState = {...toolbox.proofreadingState, issues: [{...toolbox.proofreadingState.issues[0], helpUrl: "javascript:alert(1)"}]}
    await toolbox.updateComplete
    expect(toolbox.shadowRoot!.querySelector(".proofreading-help")).toBeNull()
  })

  it("indicates the hovered issue on the Review icon or matching card", async () => {
    const toolbox = await mountToolbox()
    const issues = [
      {id: "spell", start: 0, end: 3, kind: "spelling" as const, message: "Spelling", text: "teh", suggestions: []},
      {id: "grammar", start: 4, end: 7, kind: "grammar" as const, message: "Grammar", text: "is", suggestions: []},
    ]
    toolbox.proofreadingState = {...emptyProofreadingState(), issues, hoveredIssueId: "spell"}
    await toolbox.updateComplete
    expect(toolButton(toolbox, "Review").closest(".toolbox-tab")?.getAttribute("data-hover-kind")).toBe("spelling")
    expect(toolbox.shadowRoot!.querySelector('[data-tool="Review"] .toolbox-tab-label')?.getAttribute("data-hover-kind")).toBeNull()

    toolbox.selectTool("Review")
    await toolbox.updateComplete
    expect(toolButton(toolbox, "Review").closest(".toolbox-tab")?.hasAttribute("data-hover-kind")).toBe(false)
    expect(toolbox.shadowRoot!.querySelector('[data-hover-kind="spelling"].proofreading-card')).not.toBeNull()
    expect(toolbox.shadowRoot!.querySelector('[data-hover-kind="grammar"].proofreading-card')).toBeNull()

    toolbox.proofreadingState = {...toolbox.proofreadingState, hoveredIssueId: "grammar"}
    await toolbox.updateComplete
    expect(toolbox.shadowRoot!.querySelector('[data-hover-kind="grammar"].proofreading-card')).not.toBeNull()
    expect(toolbox.shadowRoot!.querySelector('[data-hover-kind="spelling"].proofreading-card')).toBeNull()
    toolbox.selectTool(null)
    await toolbox.updateComplete
    expect(toolButton(toolbox, "Review").closest(".toolbox-tab")?.getAttribute("data-hover-kind")).toBe("grammar")
    toolbox.selectTool("Review")
    await toolbox.updateComplete

    toolbox.proofreadingState = {...toolbox.proofreadingState, hoveredIssueId: "missing"}
    await toolbox.updateComplete
    expect(toolbox.shadowRoot!.querySelector(".proofreading-card[data-hover-kind]")).toBeNull()
    toolbox.proofreadingState = {...toolbox.proofreadingState, hoveredIssueId: null}
    await toolbox.updateComplete
    expect(toolbox.shadowRoot!.querySelector(".proofreading-card[data-hover-kind]")).toBeNull()
  })

  it("reveals a newly hovered issue inside the Issues scroll area only while Review is open", async () => {
    const toolbox = await mountToolbox()
    const issues = [
      {id: "first", start: 0, end: 3, kind: "spelling" as const, message: "First", text: "one", suggestions: []},
      {id: "second", start: 4, end: 7, kind: "grammar" as const, message: "Second", text: "two", suggestions: []},
    ]
    toolbox.selectTool("Review")
    toolbox.proofreadingState = {...emptyProofreadingState(), issues, hoveredIssueId: null}
    await toolbox.updateComplete
    const scrollArea = toolbox.shadowRoot!.querySelector<HTMLElement>(".proofreading-content")!
    const cards = toolbox.shadowRoot!.querySelectorAll<HTMLElement>(".proofreading-card")
    const card = cards[1]
    scrollArea.scrollTop = 0
    vi.spyOn(scrollArea, "getBoundingClientRect").mockReturnValue({top: 10, bottom: 110} as DOMRect)
    vi.spyOn(cards[0], "getBoundingClientRect").mockReturnValue({top: 0, bottom: 5} as DOMRect)
    vi.spyOn(card, "getBoundingClientRect").mockImplementation(() => ({top: 120 - scrollArea.scrollTop, bottom: 150 - scrollArea.scrollTop} as DOMRect))

    toolbox.proofreadingState = {...toolbox.proofreadingState, hoveredIssueId: "second"}
    await toolbox.updateComplete
    expect(scrollArea.scrollTop).toBe(40)

    toolbox.proofreadingState = {...toolbox.proofreadingState, checking: true}
    await toolbox.updateComplete
    expect(scrollArea.scrollTop).toBe(40)

    toolbox.proofreadingState = {...toolbox.proofreadingState, hoveredIssueId: null}
    await toolbox.updateComplete
    scrollArea.scrollTop = 0
    toolbox.proofreadingState = {...toolbox.proofreadingState, hoveredIssueId: "second"}
    await toolbox.updateComplete
    expect(scrollArea.scrollTop).toBe(40)

    toolbox.selectTool(null)
    await toolbox.updateComplete
    toolbox.proofreadingState = {...toolbox.proofreadingState, hoveredIssueId: "first"}
    await toolbox.updateComplete
    expect(scrollArea.scrollTop).toBe(40)

    toolbox.selectTool("Review")
    await toolbox.updateComplete
    expect(scrollArea.scrollTop).toBe(40)
    expect(toolbox.shadowRoot!.querySelector<HTMLElement>(".proofreading-content")?.scrollTop).toBe(0)
  })

  it("shows an accessible heading spinner while loading or checking and preserves cards", async () => {
    const toolbox = await mountToolbox()
    toolbox.selectTool("Review")
    toolbox.proofreadingState = {...emptyProofreadingState(), loading: true}
    await toolbox.updateComplete
    let spinner = toolbox.shadowRoot!.querySelector<HTMLElement>(".proofreading-section h2 .proofreading-spinner")!
    expect(spinner.getAttribute("role")).toBe("status")
    expect(spinner.getAttribute("aria-label")).toBe("Loading issue checker")

    const issue = {id: "stable-issue", start: 0, end: 3, kind: "spelling" as const, message: "Possible spelling mistake", text: "teh", suggestions: []}
    toolbox.proofreadingState = {...emptyProofreadingState(), ready: true, checking: true, issues: [issue]}
    await toolbox.updateComplete
    const card = toolbox.shadowRoot!.querySelector(".proofreading-card")
    spinner = toolbox.shadowRoot!.querySelector<HTMLElement>(".proofreading-section h2 .proofreading-spinner")!
    expect(spinner.getAttribute("aria-label")).toBe("Checking for issues")
    expect(toolbox.shadowRoot!.querySelector(".proofreading-status[role=status]")).toBeNull()

    toolbox.proofreadingState = {...emptyProofreadingState(), ready: true, issues: [issue]}
    await toolbox.updateComplete
    expect(toolbox.shadowRoot!.querySelector(".proofreading-spinner")).toBeNull()
    expect(toolbox.shadowRoot!.querySelector(".proofreading-card")).toBe(card)

    toolbox.proofreadingState = {...emptyProofreadingState(), ready: true}
    await toolbox.updateComplete
    expect(toolbox.shadowRoot!.querySelector(".proofreading-section")?.textContent).toContain("No issues found.")

    toolbox.proofreadingState = {...emptyProofreadingState(), error: "unavailable"}
    await toolbox.updateComplete
    expect(toolbox.shadowRoot!.querySelector(".proofreading-spinner")).toBeNull()
    expect(toolbox.shadowRoot!.querySelector(".proofreading-error")).not.toBeNull()
  })

  it("reserves both scrollbar gutters and matching side padding in Edit", async () => {
    const toolbox = await mountToolbox()
    toolbox.documentSelected = true
    toolbox.elementAttributes = {path: [], localName: "body", namespaceURI: "http://www.w3.org/1999/xhtml", name: "Document", attributes: {}}
    toolbox.selectTool("Edit")
    await toolbox.updateComplete
    const content = toolbox.shadowRoot!.querySelector<HTMLElement>(".toolbox-pane-content")!
    expect(getComputedStyle(content).getPropertyValue("scrollbar-gutter")).toBe("stable both-edges")
    expect(getComputedStyle(content).paddingLeft).toBe("8px")
    expect(getComputedStyle(content).paddingRight).toBe("8px")
    const drawers = Array.from(content.querySelectorAll<RibbonDrawer>("ribbon-drawer"))
    expect(drawers.length).toBeGreaterThan(1)
    for(const drawer of drawers) {
      await drawer.updateComplete
      const style = getComputedStyle(drawer.shadowRoot!.querySelector(".drawer")!)
      expect(style.paddingLeft).toBe("0px")
      expect(style.paddingRight).toBe("0px")
      expect(style.paddingBottom).toBe("12px")
    }
    const layouts = content.querySelector(".document-layout-controls")!
    expect(getComputedStyle(layouts).paddingLeft).toBe("0px")
    expect(getComputedStyle(layouts).paddingRight).toBe("0px")

    toolbox.selectTool("Style")
    await toolbox.updateComplete
    expect(getComputedStyle(content).getPropertyValue("scrollbar-gutter")).not.toBe("stable both-edges")
    const drawer = content.querySelector<RibbonDrawer>("ribbon-drawer")!
    await drawer.updateComplete
    expect(getComputedStyle(drawer.shadowRoot!.querySelector(".drawer")!).paddingLeft).toBe("11.2px")
    expect(getComputedStyle(drawer.shadowRoot!.querySelector(".drawer")!).paddingRight).toBe("11.2px")
  })

  it("offers the palette Style drawer for custom elements and reflects current styles", async () => {
    const toolbox = await mountToolbox(false)
    toolbox.selectTool("Edit")
    toolbox.elementAttributes = {
      path: [0], localName: "my-widget", namespaceURI: "http://www.w3.org/1999/xhtml",
      name: "Widget", attributes: {},
    }
    toolbox.elementStyle = {
      target: {localName: "my-widget", namespaceURI: "http://www.w3.org/1999/xhtml"},
      inline: {width: {value: "123px", priority: ""}}, computed: {},
      context: {display: "block", parentDisplay: "block"},
    }
    await toolbox.updateComplete
    const drawer = toolbox.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[label="Style"]')!
    await drawer.updateComplete
    expect(drawer.shadowRoot!.querySelector(".pane-icon .icon-tabler-palette")).not.toBeNull()
    const advanced = drawer.querySelector<ElementStyleEditor>('element-style-editor[slot="more"]')!
    await advanced.updateComplete
    expect(advanced.propertyNames).toEqual(["background-color", "color", "border-width", "border-radius", "padding", "width", "height", "margin", "opacity", "box-shadow", "filter"])
    expect(advanced.shadowRoot!.querySelector('[data-property="rotate"], [data-property="scale"]')).toBeNull()
    const compactCombos = advanced.shadowRoot!.querySelectorAll<HTMLElement>('style-combobox[id^="compact-"]')
    expect(compactCombos.length).toBeGreaterThan(0)
    expect(Array.from(compactCombos).every(combo => combo.shadowRoot?.querySelector("input"))).toBe(true)
    expect(drawer.expandable).toBe(true)
    expect(drawer.shadowRoot!.querySelector('slot[name="more"]')!.hasAttribute("hidden")).toBe(true)
    drawer.shadowRoot!.querySelector<HTMLButtonElement>(".drawer-toggle")!.click()
    await drawer.updateComplete
    expect(drawer.shadowRoot!.querySelector('slot[name="more"]')!.hasAttribute("hidden")).toBe(false)

    const basic = drawer.querySelector<ElementStyleEditor>("element-style-editor")!
    await basic.updateComplete
    expect(basic.shadowRoot!.querySelectorAll(".style-gallery button")).toHaveLength(8)
    expect(Array.from(basic.shadowRoot!.querySelectorAll("[data-property]"), row => row.getAttribute("data-property")))
      .toEqual([])
    const editor = advanced
    const widthCombo = editor.shadowRoot!.querySelector<HTMLElement>("style-combobox#compact-width")!
    expect(widthCombo.shadowRoot!.querySelector<HTMLInputElement>("input")!.value).toBe("123")
    toolbox.elementStyle = {...toolbox.elementStyle, inline: {width: {value: "250px", priority: ""}}}
    await toolbox.updateComplete
    await editor.updateComplete
    expect(widthCombo.shadowRoot!.querySelector<HTMLInputElement>("input")!.value).toBe("250")
  })

  it("hides Style by default and closes its panel when disabled", async () => {
    expect(new DomEditorToolbox().showStyleToolbox).toBe(false)
    const toolbox = await mountToolbox(false)
    expect(toolButton(toolbox, "Style")).toBeNull()
    toolbox.selectTool("Style")
    expect(toolbox.activeTool).toBeNull()
    toolbox.showStyleToolbox = true
    await toolbox.updateComplete
    toolButton(toolbox, "Style").click()
    await toolbox.updateComplete
    expect(toolbox.activeTool).toBe("Style")
    toolbox.showStyleToolbox = false
    await toolbox.updateComplete
    expect(toolButton(toolbox, "Style")).toBeNull()
    expect(toolbox.activeTool).toBeNull()
    expect(toolbox.shadowRoot!.querySelector("element-style-editor")).toBeNull()
    expect(toolbox.shadowRoot!.querySelector<HTMLElement>("#toolbox-pane")!.hidden).toBe(true)
  })

  it("renders Edit, Style, Ask AI and Review as icon-only tabs on the breadcrumb baseline", async () => {
    const toolbox = await mountToolbox()
    const tablist = toolbox.shadowRoot!.querySelector<HTMLElement>(".toolbox-tabs")!
    const tabs = Array.from(toolbox.shadowRoot!.querySelectorAll<HTMLElement>(".toolbox-tab"))
    const buttons = Array.from(toolbox.shadowRoot!.querySelectorAll<HTMLButtonElement>(".toolbox-tab-button"))
    const labels = Array.from(toolbox.shadowRoot!.querySelectorAll<HTMLElement>(".toolbox-tab-label"))

    expect(buttons.map(button => button.getAttribute("aria-label"))).toEqual([
      "Edit", "Style", "Ask AI", "Review",
    ])
    expect(buttons.map(button => button.getAttribute("aria-selected"))).toEqual([
      "false", "false", "false", "false",
    ])
    expect(labels.map(label => label.textContent)).toEqual(["Edit", "Style", "Ask AI", "Review"])
    expect(labels.every(label => getComputedStyle(label).opacity === "0")).toBe(true)
    expect(tabs.every(tab => getComputedStyle(tab).width === "28px")).toBe(true)
    expect(getComputedStyle(tablist).borderBottomWidth).toBe("0.5px")
    expect(getComputedStyle(tablist).borderBottomColor).toBe("#a8a8a8")
    expect(buttons[0].querySelector(".icon-tabler-pencil")).not.toBeNull()
    expect(buttons[1].querySelector("svg")).not.toBeNull()
    expect(buttons[1].querySelector(".icon-tabler-palette")).not.toBeNull()
    expect(buttons[3].querySelector(".icon-tabler-text-grammar")).not.toBeNull()
    expect(toolButton(toolbox, "Distribute")).toBeNull()
  })

  it("places a single permission bar last in the primary Edit options and forwards pending and drag state", async () => {
    const toolbox = await mountToolbox()
    const local: DistributionConfig = {
      version: 1,
      scope: "group",
      permissions: ["edit"],
      add: ["user-snippet:quote"],
      items: [{id: "user-snippet:quote", label: "Quote", html: "<blockquote></blockquote>"}],
    }
    const state: DistributionSelectionState = {
      identity: "transient-selection-1",
      local,
      effective: local,
    }
    const items: DistributionItem[] = [
      {id: "element:section", label: "Section", html: "<section></section>"},
      {id: "user-snippet:quote", label: "Quote", html: "<blockquote></blockquote>"},
    ]
    toolbox.distributionGeneral = state
    toolbox.distribution = state
    toolbox.elementAttributes = {path: [0], localName: "p", namespaceURI: "http://www.w3.org/1999/xhtml", name: "Paragraph", icon: "Paragraph", attributes: {}}
    toolbox.elementSelected = true
    toolbox.distributionItems = items
    toolbox.distributionPending = true
    toolbox.distributionInsertDragActive = true
    toolbox.selectTool("Edit")
    await toolbox.updateComplete
    const bars = toolbox.shadowRoot!.querySelectorAll<DistributionControls>("distribution-controls")
    expect(bars).toHaveLength(1)
    const bar = bars[0]
    await bar.updateComplete
    expect(bar.parentElement?.dataset.specialized).toBe("p")
    expect(bar.shadowRoot!.querySelector("#access-summary")!.textContent).toBe("Each group of 3 can view and edit this paragraph.")
    expect(bar.slot).toBe("")
    expect(bar.nextElementSibling?.slot).toBe("more")
    expect(bar.state).toBe(state)
    expect(bar.items).toBe(items)
    expect(bar.insertDragActive).toBe(true)
    expect(bar.pending).toBe(true)
    expect(bar.shadowRoot!.querySelector<HTMLButtonElement>(".grouping")!.disabled).toBe(true)
    toolbox.selectTool("Style")
    await toolbox.updateComplete
    expect(toolbox.shadowRoot!.querySelector("distribution-controls")).toBeNull()
  })

  it("opens individual widget permissions from Edit in the widget drawer", async () => {
    const toolbox = await mountToolbox()
    const local: DistributionConfig = {version: 1, scope: "individual", permissions: ["edit", "style"], add: [], items: []}
    toolbox.elementSelected = true
    toolbox.elementAttributes = {path: [0], localName: "my-widget", namespaceURI: "http://www.w3.org/1999/xhtml", name: "My widget", attributes: {}}
    toolbox.widgetOptions = {path: [0], localName: "my-widget", options: [
      {name: "title", label: "Activity title", attribute: "activity-title", type: "text", value: ""},
    ], actions: []}
    toolbox.distribution = {identity: "widget", local, effective: local, widgetPermissions: [
      {name: "allowRetry", label: "Allow retry", value: false},
      {name: "allowHints", label: "Allow hints", value: true, disabled: true},
    ]}
    toolbox.distributionGeneral = toolbox.distribution
    toolbox.selectTool("Edit")
    await toolbox.updateComplete
    expect(toolbox.shadowRoot!.textContent).toContain("Activity title")
    expect(toolbox.shadowRoot!.textContent).not.toContain("Allow retry")

    const controls = toolbox.shadowRoot!.querySelector<DistributionControls>('[data-specialized="my-widget"] distribution-controls')!
    await controls.updateComplete
    const edit = controls.shadowRoot!.querySelector<HTMLButtonElement>('[data-permission="edit"]')!
    expect(edit.getAttribute("aria-pressed")).toBe("true")
    expect(edit.getAttribute("popovertarget")).toBe("edit")
    expect(controls.shadowRoot!.querySelector("input[type=checkbox]")).toBeNull()
    const change = vi.fn()
    toolbox.addEventListener("widget-permission-change", change)
    edit.click()
    expect(change).not.toHaveBeenCalled()
    toolbox.distribution = {...toolbox.distribution, local: {...local, permissions: []}}
    await toolbox.updateComplete
    await controls.updateComplete
    controls.shadowRoot!.querySelectorAll<HTMLButtonElement>("#edit button")[1].click()
    expect(change.mock.calls[0][0].detail).toEqual({target: "widget", name: "allowRetry", value: true})

    toolbox.distribution = {...toolbox.distribution, local: {...local, view: false}}
    await toolbox.updateComplete
    await controls.updateComplete
    expect(edit.disabled).toBe(true)
  })

  it("shows a permanently active View button beside editable document defaults", async () => {
    const toolbox = await mountToolbox()
    toolbox.documentSelected = true
    toolbox.distributionGeneral = {identity: "document", local: null, effective: null}
    toolbox.selectTool("Edit")
    await toolbox.updateComplete
    const bar = toolbox.shadowRoot!.querySelector<DistributionControls>('[data-specialized="document"] distribution-controls')!
    await bar.updateComplete
    expect(bar.general).toBe(true)
    expect(bar.shadowRoot!.querySelector("#access-summary")!.textContent).toBe("Each reader can view this document.")
    expect(bar.previousElementSibling?.classList.contains("document-primary")).toBe(true)
    expect(bar.nextElementSibling?.slot).toBe("more")
    expect(bar.shadowRoot!.querySelector('[data-permission="view"][aria-pressed="true"]:disabled')).not.toBeNull()
    const change = vi.fn()
    toolbox.addEventListener("distribution-config-change", change)
    bar.shadowRoot!.querySelector<HTMLButtonElement>('[data-permission="move"]')!.click()
    expect(change.mock.calls[0][0].detail).toMatchObject({general: true, target: "document", config: {permissions: ["move"]}})
  })

  it("targets each visible Edit drawer independently, including a container around a text selection", async () => {
    const toolbox = await mountToolbox()
    toolbox.selectedElementTypes = ["section", "p"].map((localName, index) => ({
      element: {localName, namespaceURI: "http://www.w3.org/1999/xhtml", name: localName, path: [index], attributes: {}},
      style: toolbox.elementStyle, styleProperties: [], configuredWidgetOptions: [], count: 1,
      distributions: [{identity: localName, path: [index], local: null, effective: null}],
    }))
    toolbox.selectTool("Edit")
    await toolbox.updateComplete
    const bars = [...toolbox.shadowRoot!.querySelectorAll<DistributionControls>("distribution-controls")]
    expect(bars).toHaveLength(2)
    const change = vi.fn()
    toolbox.addEventListener("distribution-config-change", change)
    for(const bar of bars) {
      await bar.updateComplete
      bar.shadowRoot!.querySelector<HTMLButtonElement>('[data-permission="move"]')!.click()
    }
    expect(change.mock.calls.map(([event]) => event.detail.target)).toEqual(["section", "p"])
  })

  it("previews the hovered permission box, including when a selection changes under the pointer", async () => {
    const toolbox = await mountToolbox()
    const group = (ids: string[]) => ({
      element: {localName: "p", namespaceURI: "http://www.w3.org/1999/xhtml", name: "Paragraph", path: [0], attributes: {}},
      style: toolbox.elementStyle, styleProperties: [], configuredWidgetOptions: [], count: ids.length,
      distributions: ids.map((identity, index) => ({identity, path: [index], local: null, effective: null})),
    })
    toolbox.selectedElementTypes = [group(["a", "b"])]
    toolbox.selectTool("Edit")
    await toolbox.updateComplete
    const bar = toolbox.shadowRoot!.querySelector<DistributionControls>("distribution-controls")!
    await bar.updateComplete
    expect(bar.shadowRoot!.querySelector("#access-summary")!.textContent).toBe("Each reader can view each selected paragraph.")
    const hover = vi.fn()
    toolbox.addEventListener("distribution-target-hover", hover)
    bar.dispatchEvent(new MouseEvent("mouseenter"))
    expect(hover.mock.calls.at(-1)![0].detail.targets).toEqual(["a", "b"])
    bar.dispatchEvent(new MouseEvent("mouseleave"))
    expect(hover.mock.calls.at(-1)![0].detail.targets).toEqual([])
    bar.dispatchEvent(new MouseEvent("mouseenter"))
    toolbox.selectedElementTypes = [group(["b", "c"])]
    await toolbox.updateComplete
    expect(hover.mock.calls.at(-1)![0].detail.targets).toEqual(["b", "c"])
    toolbox.selectTool(null)
    await toolbox.updateComplete
    expect(hover.mock.calls.at(-1)![0].detail.targets).toEqual([])
  })

  it("keeps pointer clicks on permission buttons and options from moving focus, while allowing text entry", async () => {
    const toolbox = await mountToolbox()
    toolbox.distributionGeneral = {identity: "document", local: null, effective: null}
    toolbox.documentSelected = true
    toolbox.selectTool("Edit")
    await toolbox.updateComplete
    const bar = toolbox.shadowRoot!.querySelector<DistributionControls>("distribution-controls")!
    await bar.updateComplete
    const root = bar.shadowRoot!
    const start = vi.fn()
    toolbox.addEventListener("ribbon-input-pointerdown", start)
    for(const type of ["pointerdown", "mousedown"]) {
      for(const button of root.querySelectorAll(".permission, .grouping")) {
        expect(button.dispatchEvent(new MouseEvent(type, {composed: true, cancelable: true, bubbles: true}))).toBe(false)
      }
    }
    expect(start).not.toHaveBeenCalled()
    root.querySelector<HTMLButtonElement>('.grouping-options > button:last-of-type')!.click()
    await bar.updateComplete
    expect(root.querySelector("input[type=number]")!.dispatchEvent(new MouseEvent("pointerdown", {composed: true, cancelable: true, bubbles: true}))).toBe(true)
    expect(start).toHaveBeenCalledOnce()
  })

  it("does not install app-only AI or resize listeners across reconnects", async () => {
    const aiListener = vi.spyOn(AIProviderStore.prototype, "addEventListener")
    const windowListener = vi.spyOn(window, "addEventListener")
    try {
      const toolbox = await mountToolbox()
      document.body.replaceChildren()
      document.body.append(toolbox)
      await toolbox.updateComplete

      expect(aiListener).not.toHaveBeenCalled()
      expect(windowListener.mock.calls.filter(([type]) => type === "resize")).toHaveLength(0)

      const styleStateRequest = vi.fn()
      const toolboxChange = vi.fn()
      toolbox.addEventListener("element-style-state-request", styleStateRequest)
      toolbox.addEventListener("toolbox-change", toolboxChange)
      toolbox.selectTool("Style")
      await toolbox.updateComplete
      expect(styleStateRequest).toHaveBeenCalledTimes(1)
      expect(toolboxChange).toHaveBeenCalledTimes(1)
    }
    finally {
      aiListener.mockRestore()
      windowListener.mockRestore()
    }
  })

  it("can hide the tabs underline without changing tab sizing", async () => {
    const toolbox = await mountToolbox()
    const area = toolbox.shadowRoot!.querySelector<HTMLElement>(".toolbox-tabs-area")!
    const tabs = toolbox.shadowRoot!.querySelector<HTMLElement>(".toolbox-tabs")!

    toolbox.style.setProperty("--toolbox-tabs-border-color", "transparent")
    expect(getComputedStyle(tabs).borderBottomColor).toBe("transparent")
    expect(getComputedStyle(area).boxShadow).toContain("transparent")
    expect(getComputedStyle(tabs).borderBottomWidth).toBe("0.5px")
    expect(getComputedStyle(tabs).height).toBe("30px")

    toolbox.style.removeProperty("--toolbox-tabs-border-color")
    expect(getComputedStyle(tabs).borderBottomColor).toBe("#a8a8a8")
  })

  it("widens the active tab and narrows it when switching or closing", async () => {
    const toolbox = await mountToolbox()
    const edit = toolButton(toolbox, "Edit")
    const style = toolButton(toolbox, "Style")
    const tablist = toolbox.shadowRoot!.querySelector<HTMLElement>(".toolbox-tabs")!
    const editTab = edit.closest<HTMLElement>(".toolbox-tab")!
    const styleTab = style.closest<HTMLElement>(".toolbox-tab")!

    expect(toolbox.activeTool).toBeNull()
    expect(toolbox.shadowRoot!.querySelector<HTMLElement>(".toolbox-pane")!.hidden).toBe(true)

    edit.click()
    await toolbox.updateComplete
    expect(toolbox.activeTool).toBe("Edit")
    expect(toolbox.getAttribute("active-tool")).toBe("Edit")
    expect(getComputedStyle(toolbox).width).toBe("250px")
    expect(edit.getAttribute("aria-selected")).toBe("true")
    expect(style.getAttribute("aria-selected")).toBe("false")
    expect(getComputedStyle(editTab).width).toBe("128px")
    expect(getComputedStyle(editTab).height).toBe("30px")
    expect(getComputedStyle(editTab).marginBottom).toBe("-1px")
    expect(getComputedStyle(editTab).backgroundColor).toBe("#f2f2f2")
    expect(getComputedStyle(editTab).borderLeftColor).toBe("#a8a8a8")
    expect(getComputedStyle(editTab).borderBottomColor).toBe("#f2f2f2")
    expect(getComputedStyle(edit).justifyContent).toBe("flex-start")
    expect(getComputedStyle(tablist).paddingRight).toBe("4px")
    expect(getComputedStyle(tablist).paddingLeft).toBe("0px")
    expect(Array.from(tablist.querySelectorAll<HTMLElement>(".toolbox-tab"))
      .map(tab => getComputedStyle(tab).flexGrow)).toEqual(["1", "0", "0", "0"])
    expect(getComputedStyle(style).width).toBe("28px")
    expect(getComputedStyle(editTab).transition).not.toContain("width")
    expect(getComputedStyle(toolbox).transition).not.toContain("width")
    expect(getComputedStyle(edit.querySelector<HTMLElement>(".toolbox-tab-label")!).opacity).toBe("1")
    const editClose = editTab.querySelector<HTMLButtonElement>(".toolbox-tab-close")!
    expect(editClose.disabled).toBe(false)
    expect(getComputedStyle(editClose).width).toBe("24px")
    expect(toolbox.shadowRoot!.querySelector(".pane-header")).toBeNull()

    style.click()
    await toolbox.updateComplete
    expect(toolbox.activeTool).toBe("Style")
    expect(edit.getAttribute("aria-selected")).toBe("false")
    expect(style.getAttribute("aria-selected")).toBe("true")
    expect(getComputedStyle(editTab).width).toBe("28px")
    expect(getComputedStyle(styleTab).width).toBe("128px")
    expect(Array.from(tablist.querySelectorAll<HTMLElement>(".toolbox-tab"))
      .map(tab => getComputedStyle(tab).flexGrow)).toEqual(["0", "1", "0", "0"])
    expect(editClose.disabled).toBe(true)

    const pane = toolbox.shadowRoot!.querySelector<HTMLElement>(".toolbox-pane")!
    expect(getComputedStyle(toolbox).width).toBe("250px")
    expect(getComputedStyle(pane).width).toBe("100%")

    styleTab.querySelector<HTMLButtonElement>(".toolbox-tab-close")!.click()
    await toolbox.updateComplete
    expect(toolbox.activeTool).toBeNull()
    expect(toolbox.hasAttribute("active-tool")).toBe(false)
    expect(getComputedStyle(styleTab).width).toBe("28px")
    expect(getComputedStyle(toolbox).width).toBe("122px")
  })

  it("shows the selected element name in blue without opening Edit", async () => {
    const toolbox = await mountToolbox()
    const edit = toolButton(toolbox, "Edit")
    const tab = edit.closest<HTMLElement>(".toolbox-tab")!
    const label = edit.querySelector<HTMLElement>(".toolbox-tab-label")!
    toolbox.selectionPath = [{path: [], name: "Document"}, {path: [0], name: "Demo widget", icon: "Packages"}]
    toolbox.elementAttributes = {path: [0], localName: "demo-widget", namespaceURI: "http://www.w3.org/1999/xhtml", name: "Demo widget", attributes: {}}
    await toolbox.updateComplete
    expect(edit.getAttribute("aria-label")).toBe("Edit")
    expect(tab.hasAttribute("data-contextual")).toBe(false)

    toolbox.elementSelected = true
    await toolbox.updateComplete
    expect(toolbox.activeTool).toBeNull()
    expect(label.textContent).toBe("Demo widget")
    expect(edit.getAttribute("aria-label")).toBe("Edit Demo widget")
    expect(tab.hasAttribute("data-available")).toBe(true)
    expect(getComputedStyle(label).color).toBe("#0ea5e9")
    expect(getComputedStyle(edit).color).toBe("#0ea5e9")
    expect(getComputedStyle(label).opacity).toBe("1")

    toolButton(toolbox, "Style").click()
    await toolbox.updateComplete
    expect(toolbox.activeTool).toBe("Style")
    expect(label.textContent).toBe("Demo widget")
    expect(getComputedStyle(label).opacity).toBe("1")
    expect(tab.hasAttribute("data-available")).toBe(true)
  })

  it("names only the innermost selected element type without a generic Selection label", async () => {
    const toolbox = await mountToolbox()
    const group = (localName: string, name: string, count: number, path: number[] | null = null) => ({
      element: {localName, namespaceURI: "http://www.w3.org/1999/xhtml", path, name, attributes: {}},
      count, style: toolbox.elementStyle, styleProperties: [], configuredWidgetOptions: [],
    })
    toolbox.elementSelected = true
    toolbox.selectedElementTypes = [group("p", "Paragraph", 2)]
    await toolbox.updateComplete
    const edit = toolButton(toolbox, "Edit")
    expect(edit.getAttribute("aria-label")).toBe("Edit Paragraph")
    toolbox.selectedElementTypes = [group("p", "Paragraph", 1, [0, 0]), group("section", "Section", 1, [0])]
    await toolbox.updateComplete
    expect(edit.getAttribute("aria-label")).toBe("Edit Paragraph")
    expect(edit.querySelector(".toolbox-tab-label")?.textContent).toBe("Paragraph")
    expect(edit.closest(".toolbox-tab")!.hasAttribute("data-contextual")).toBe(true)
    toolbox.selectedElementTypes = []
    toolbox.selectionPath = []
    await toolbox.updateComplete
    expect(edit.getAttribute("aria-label")).toBe("Edit")
    expect(edit.closest(".toolbox-tab")!.hasAttribute("data-contextual")).toBe(false)
  })

  it("offers layout switching in the Document toolbox for a selected document root", async () => {
    const toolbox = await mountToolbox()
    toolbox.selectionPath = [{path: [0], name: "Graphic", icon: "Graphic"}]
    toolbox.documentSelected = true
    await toolbox.updateComplete

    const edit = toolButton(toolbox, "Edit")
    expect(edit.getAttribute("aria-label")).toBe("Edit Document")
    expect(edit.querySelector(".toolbox-tab-label")?.textContent).toBe("Document")

    edit.click()
    await toolbox.updateComplete
    const drawer = toolbox.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[label="Document"]')!
    const buttons = Array.from(drawer.querySelectorAll<RibbonButton>("ribbon-button"))
    expect(buttons).toHaveLength(0)
    expect(drawer.querySelector('document-head-editor[mode="common"]')).not.toBeNull()
  })

  it("shows four layout cards with the active layout selected and emits conversion requests", async () => {
    const toolbox = await mountToolbox()
    toolbox.documentSelected = true
    toolbox.selectTool("Edit")
    await toolbox.updateComplete

    const drawer = toolbox.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[data-specialized="document"]')!
    expect(drawer.label).toBe("Document")
    expect(drawer.querySelector("details")).toBeNull()
    expect(drawer.querySelector(".layout-preview-toggle, .document-layout-zoom")).toBeNull()
    const choices = Array.from(drawer.querySelectorAll<HTMLButtonElement>(".document-layout-change"))
    expect(choices.map(button => button.dataset.mode)).toEqual(["document", "canvas", "slides", "board"])
    expect(choices.filter(button => button.getAttribute("aria-pressed") === "true").map(button => button.dataset.mode)).toEqual(["document"])
    expect(choices[0].disabled).toBe(true)
    expect(choices.every(button => button.querySelector('.document-layout-preview[aria-hidden="true"]'))).toBe(true)
    const request = vi.fn()
    toolbox.addEventListener("document-layout-change", request)
    choices[1].click()
    expect(request).toHaveBeenCalledWith(expect.objectContaining({detail: {mode: "canvas"}}))

    toolbox.documentLayout = {mode: "canvas", canConvert: true, zoom: 125}
    await toolbox.updateComplete
    expect(drawer.querySelector('[data-mode="canvas"]')!.getAttribute("aria-pressed")).toBe("true")
    expect(drawer.querySelector<HTMLButtonElement>('[data-mode="canvas"]')!.disabled).toBe(true)
    expect(drawer.querySelector<HTMLButtonElement>('[data-mode="slides"]')!.disabled).toBe(false)

    toolbox.documentLayout = {mode: "canvas", canConvert: false, zoom: 125}
    await toolbox.updateComplete
    expect(drawer.querySelector<HTMLButtonElement>('[data-mode="document"]')!.disabled).toBe(true)
    expect(drawer.querySelector<HTMLButtonElement>('[data-mode="slides"]')!.disabled).toBe(true)
    expect(drawer.querySelector<HTMLButtonElement>('[data-mode="slides"]')!.title).toContain("cannot be converted automatically")

    toolbox.documentLayout = {mode: "document", canConvert: true, zoom: 100, conversions: {slides: "Slides require sectioned content"}}
    await toolbox.updateComplete
    const slides = drawer.querySelector<HTMLButtonElement>('[data-mode="slides"]')!
    expect(slides.disabled).toBe(true)
    expect(slides.title).toBe("Slides require sectioned content")
    toolbox.htmlPending = true
    await toolbox.updateComplete
    expect(drawer.querySelector<HTMLButtonElement>('[data-mode="canvas"]')!.disabled).toBe(true)
  })

  it("offers universal attributes alongside specialized tools and for uncommon elements", async () => {
    const toolbox = await mountToolbox()
    toolbox.activeTool = "Edit"
    toolbox.activeMenu = "Edit"
    toolbox.media = {type: "img", attributes: {alt: "Diagram"}}
    toolbox.elementAttributes = {
      path: [0],
      localName: "img",
      namespaceURI: "http://www.w3.org/1999/xhtml",
      name: "Image",
      icon: "Image",
      attributes: {alt: "Diagram", fetchpriority: "high"},
    }
    await toolbox.updateComplete

    expect(Array.from(toolbox.shadowRoot!.querySelectorAll<RibbonDrawer>("ribbon-drawer"), drawer => drawer.label))
      .toEqual(["Style", "Image"])
    expect(toolbox.shadowRoot!.querySelector('ribbon-drawer[label="Image"] element-attribute-editor')).not.toBeNull()

    toolbox.media = null
    toolbox.elementAttributes = {
      path: [1],
      localName: "blockquote",
      namespaceURI: "http://www.w3.org/1999/xhtml",
      name: "Quote",
      icon: "Quote",
      attributes: {cite: "source.html"},
    }
    await toolbox.updateComplete
    expect(toolButton(toolbox, "Edit").getAttribute("aria-label")).toBe("Edit")
    expect(toolbox.shadowRoot!.querySelectorAll("ribbon-drawer")).toHaveLength(2)
    expect(toolbox.shadowRoot!.querySelector('ribbon-drawer[label="Quote"] element-attribute-editor')).not.toBeNull()
  })

  it("offers specialized paragraph and heading controls", async () => {
    const toolbox = await mountToolbox()
    toolbox.selectTool("Edit")
    for(const tag of ["p", "pre", "p"]) {
      toolbox.elementAttributes = {
        path: [0], localName: tag, namespaceURI: "http://www.w3.org/1999/xhtml",
        name: tag === "p" ? "Paragraph" : "Preformatted Text", attributes: {},
      }
      await toolbox.updateComplete
      expect(toolButton(toolbox, "Edit").getAttribute("aria-label")).toBe("Edit")
      expect(toolButton(toolbox, "Edit").closest(".toolbox-tab")!.hasAttribute("data-contextual")).toBe(false)
      expect(Array.from(toolbox.shadowRoot!.querySelectorAll<RibbonDrawer>("ribbon-drawer"), drawer => drawer.label))
        .toEqual(["Style", toolbox.elementAttributes.name])
      expect(toolbox.shadowRoot!.querySelector('.paragraph-format-switch')).toBeNull()
    }
    toolbox.elementAttributes = {...toolbox.elementAttributes!, localName: "h1", name: "Heading"}
    await toolbox.updateComplete
    expect(toolbox.shadowRoot!.querySelector('input[role="switch"]')).toBeNull()
  })

  it.each(["p", "pre", "figure", "span", "demo-widget", "unfamiliar-element"])("advertises explicitly selected %s and clears the indication when selection ends", async localName => {
    const toolbox = await mountToolbox()
    toolbox.elementAttributes = {path: [0], localName, namespaceURI: "http://www.w3.org/1999/xhtml", name: localName, attributes: {}}
    toolbox.elementSelected = true
    await toolbox.updateComplete
    const edit = toolButton(toolbox, "Edit")
    const tab = edit.closest(".toolbox-tab")!
    expect(edit.getAttribute("aria-label")).toBe(`Edit ${localName}`)
    expect(tab.hasAttribute("data-contextual")).toBe(true)
    expect(tab.hasAttribute("data-available")).toBe(true)
    edit.click()
    await toolbox.updateComplete
    expect(edit.getAttribute("aria-selected")).toBe("true")
    toolbox.elementSelected = false
    toolbox.elementAttributes = null
    toolbox.selectTool(null)
    await toolbox.updateComplete
    expect(edit.getAttribute("aria-label")).toBe("Edit")
    expect(tab.hasAttribute("data-available")).toBe(false)
  })

  it("offers understandable disclosure and heading-group tools alongside universal attributes", async () => {
    const toolbox = await mountToolbox()
    toolbox.activeTool = "Edit"
    toolbox.activeMenu = "Edit"
    toolbox.elementAttributes = {
      path: [0],
      localName: "details",
      namespaceURI: "http://www.w3.org/1999/xhtml",
      name: "Details",
      icon: "Details",
      attributes: {name: "faq", open: ""},
    }
    await toolbox.updateComplete

    expect(Array.from(toolbox.shadowRoot!.querySelectorAll<RibbonDrawer>("ribbon-drawer")).map(drawer => drawer.label))
      .toEqual(["Style", "Details"])
    expect(toolbox.shadowRoot!.querySelector('ribbon-drawer[label="Disclosure"]')).toBeNull()

    toolbox.elementAttributes = null
    toolbox.headingGroup = {heading: "h2", beforeCount: 1, afterCount: 1}
    await toolbox.updateComplete
    expect(toolButton(toolbox, "Edit").getAttribute("aria-label")).toBe("Edit")
    expect(toolbox.shadowRoot!.querySelector('ribbon-drawer[label="Heading group"]')).not.toBeNull()
  })

  it("exposes a selected block quotation citation in the Quote tools", async () => {
    const toolbox = await mountToolbox()
    toolbox.activeTool = "Edit"
    toolbox.activeMenu = "Edit"
    toolbox.sectionSelected = true
    toolbox.sectionType = "blockquote"
    toolbox.elementAttributes = {
      path: [0],
      localName: "blockquote",
      namespaceURI: "http://www.w3.org/1999/xhtml",
      name: "Quote",
      icon: "Quote",
      attributes: {cite: "source.html"},
    }
    await toolbox.updateComplete

    const citation = toolbox.shadowRoot!.querySelector<HTMLInputElement>(
      'ribbon-drawer[label="Quote"] input[inputmode="url"]',
    )!
    expect(citation.value).toBe("source.html")
    const changed = vi.fn()
    toolbox.addEventListener("element-attribute-change", changed)
    citation.value = "example.test/source"
    citation.dispatchEvent(new Event("change"))
    expect(changed).toHaveBeenCalledWith(expect.objectContaining({
      detail: expect.objectContaining({name: "cite", value: "https://example.test/source"}),
    }))
  })

  it("names a selected figure while omitting its separate drawer", async () => {
    const toolbox = await mountToolbox()
    toolbox.activeTool = "Edit"
    toolbox.activeMenu = "Edit"
    toolbox.sectionType = "figure"
    toolbox.figure = {hasCaption: false}
    await toolbox.updateComplete

    expect(toolButton(toolbox, "Edit").getAttribute("aria-label")).toBe("Edit")
    expect(toolbox.shadowRoot!.querySelector('ribbon-drawer[label="Section"], ribbon-drawer[label="Figure"]')).toBeNull()

    toolbox.sectionSelected = true
    toolbox.figure = {hasCaption: true}
    await toolbox.updateComplete
    expect(toolButton(toolbox, "Edit").getAttribute("aria-label")).toBe("Edit Figure")
    expect(toolbox.shadowRoot!.querySelector('ribbon-drawer[label="Section"], ribbon-drawer[label="Figure"]')).toBeNull()
  })

  it("separates Edit, Review, Style, and Develop into their pane-specific controls", async () => {
    const toolbox = await mountToolbox()

    toolButton(toolbox, "Edit").click()
    await toolbox.updateComplete
    let drawers = Array.from(toolbox.shadowRoot!.querySelectorAll<RibbonDrawer>("ribbon-drawer"))
    await Promise.all(drawers.map(drawer => drawer.updateComplete))
    expect(drawers.map(drawer => drawer.label)).toEqual(["Style"])
    expect(drawers.every(drawer => drawer.pane && !drawer.collapsed)).toBe(true)

    toolButton(toolbox, "Review").click()
    await toolbox.updateComplete
    drawers = Array.from(toolbox.shadowRoot!.querySelectorAll<RibbonDrawer>("ribbon-drawer"))
    expect(drawers.map(drawer => drawer.label)).toEqual(["Comments"])
    expect(drawers.every(drawer => drawer.pane && !drawer.collapsed)).toBe(true)
    expect(toolbox.shadowRoot!.querySelector(".proofreading-section h2")?.textContent?.trim()).toBe("Issues")
    expect(drawers.find(drawer => drawer.label === "Comments")!
      .querySelector('textarea[aria-label="New comment"]')).not.toBeNull()

    toolButton(toolbox, "Style").click()
    await toolbox.updateComplete
    drawers = Array.from(toolbox.shadowRoot!.querySelectorAll<RibbonDrawer>('ribbon-drawer[layout="element-style"]'))
    expect(drawers.map(drawer => drawer.label)).toEqual([
      "Position & Form",
      "Layout",
      "Text",
      "Color & Visibility",
      "Interaction & Motion",
      "Other",
    ])
    expect(drawers.every(drawer => drawer.querySelectorAll("element-style-editor").length === 2)).toBe(true)
    await Promise.all(drawers.map(drawer => drawer.updateComplete))
    const position = drawers[0]
    const controls = position.shadowRoot!.querySelector<HTMLElement>(".controls")!
    const basic = position.querySelector<ElementStyleEditor>("element-style-editor[mode=basic]")!
    const basicGrid = basic.shadowRoot!.querySelector<HTMLElement>(".basic-grid")!
    expect(basic.orientation).toBe("vertical")
    expect(getComputedStyle(controls).display).toBe("flex")
    expect(getComputedStyle(controls).flexDirection).toBe("column")
    expect(getComputedStyle(basicGrid).gridTemplateColumns).toBe("repeat(2, minmax(0, 1fr))")
    expect(getComputedStyle(basicGrid).gridTemplateRows).toBe("repeat(3, minmax(2.6rem, auto))")
    expect(RibbonDrawer.styles.toString()).toMatch(
      /:host\(\[pane\]\[layout="element-style"\]\) ::slotted\(element-style-editor\)\s*\{[\s\S]*?width:\s*100%;/,
    )
    const toggle = position.shadowRoot!.querySelector<HTMLButtonElement>(".drawer-toggle")!
    expect(toggle.parentElement?.parentElement).toBe(controls)
    expect(toggle.querySelector(".drawer-toggle-label")?.textContent).toBe("Options")
    expect(toggle.parentElement?.nextElementSibling?.getAttribute("name")).toBe("more")
    expect(getComputedStyle(toggle).position).toBe("static")
    expect(getComputedStyle(toggle).width).toBe("100%")
    expect(getComputedStyle(toggle).backgroundColor).toBe("transparent")
    expect(getComputedStyle(toggle).borderColor).toBe("transparent")
    toggle.click()
    await position.updateComplete
    const advanced = position.querySelector<ElementStyleEditor>("element-style-editor[mode=advanced]")!
    const advancedContent = advanced.shadowRoot!.querySelector<HTMLElement>(".advanced")!
    expect(position.hasAttribute("drawer-open")).toBe(true)
    expect(toggle.querySelector(".drawer-toggle-label")?.textContent).toBe("Options")
    expect(advanced.orientation).toBe("vertical")
    expect(getComputedStyle(advancedContent).overflow).toBe("visible")
    expect(getComputedStyle(advanced.shadowRoot!.querySelector<HTMLElement>(".advanced-divider")!).display).toBe("none")

    toolButton(toolbox, "Edit").click()
    await toolbox.updateComplete
    drawers = Array.from(toolbox.shadowRoot!.querySelectorAll<RibbonDrawer>("ribbon-drawer"))
    expect(drawers.map(drawer => drawer.label)).toEqual(["Style"])
  })
})


it.each(["document", "canvas", "slides", "board"] as const)("shows theme controls directly for the %s root", async mode => {
  const toolbox = await mountToolbox()
  toolbox.documentSelected = true
  toolbox.documentLayout = {mode, canConvert: true, zoom: 100}
  toolbox.elementStyle = {
    target: {localName: "my-document", namespaceURI: "http://www.w3.org/1999/xhtml", documentRoot: true},
    inline: {}, computed: {}, context: {display: "block", parentDisplay: "block"},
  }
  toolbox.selectTool("Edit")
  await toolbox.updateComplete
  const drawer = toolbox.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[label="Theme"]')!
  await drawer.updateComplete
  expect(drawer.icon).toBe("Brush")
  expect(drawer.expandable).toBe(false)
  const controls = drawer.querySelector('document-theme-options:not([slot])')!
  expect(controls).not.toBeNull()
  expect(drawer.querySelector('document-theme-presets[slot="heading-control"][heading]')).not.toBeNull()
  expect(drawer.querySelector('element-style-editor')).toBeNull()
  expect(getComputedStyle(drawer.shadowRoot!.querySelector<HTMLElement>(".options-row")!).display).toBe("none")
})


it("enables Style Reset for any inline style and requests a complete reset", async () => {
  const toolbox = await mountToolbox()
  toolbox.selectTool("Edit")
  await toolbox.updateComplete
  const reset = () => toolbox.shadowRoot!.querySelector<HTMLButtonElement>('.style-reset')!
  expect(reset().getAttribute("aria-label")).toBe("Reset styles")
  expect(reset().textContent!.trim()).toBe("")
  expect(reset().slot).toBe("heading-action")
  expect(reset().disabled).toBe(true)
  toolbox.elementStyle = {
    target: {localName: "p", namespaceURI: "http://www.w3.org/1999/xhtml"},
    inline: {"font-family": {value: "serif", priority: ""}, rotate: {value: "30deg", priority: ""}, scale: {value: "1.5", priority: ""}},
    computed: {width: "400px"}, context: {display: "block", parentDisplay: "block"},
  }
  await toolbox.updateComplete
  expect(reset().disabled).toBe(false)
  toolbox.elementStyle = {...toolbox.elementStyle, inline: {
    ...toolbox.elementStyle.inline,
    width: {value: "100px", priority: ""},
    opacity: {value: "0.5", priority: ""},
    color: {value: "red", priority: ""},
    "padding-top": {value: "4px", priority: "important"},
    "border-top-left-radius": {value: "4px", priority: ""},
    "border-left-color": {value: "blue", priority: ""},
  }}
  await toolbox.updateComplete
  expect(reset().disabled).toBe(false)
  const changes: unknown[] = []
  toolbox.addEventListener("element-style-reset", event => changes.push((event as CustomEvent).detail))
  reset().click()
  expect(changes).toEqual([null])
  toolbox.documentSelected = true
  await toolbox.updateComplete
  expect(reset().disabled).toBe(true)
  toolbox.elementStyle = {...toolbox.elementStyle, inline: {...toolbox.elementStyle.inline, "background-color": {value: "red", priority: ""}}}
  await toolbox.updateComplete
  reset().click()
  expect(changes).toEqual([null, {theme: true}])
  toolbox.elementStyle = {...toolbox.elementStyle, inline: {}}
  await toolbox.updateComplete
  expect(reset().disabled).toBe(true)
  toolbox.elementStyle = {...toolbox.elementStyle, hasInlineStyles: true}
  await toolbox.updateComplete
  expect(reset().disabled).toBe(true)
  toolbox.documentThemeStyles = {"--ww-theme-accent-1": {value: "#123456", priority: ""}}
  await toolbox.updateComplete
  expect(reset().disabled).toBe(false)
})


it("counts authored advanced fields once each in the Advanced options pill", async () => {
  const toolbox = await mountToolbox()
  toolbox.selectTool("Edit")
  await toolbox.updateComplete
  const drawer = toolbox.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[label="Style"]')!
  await drawer.updateComplete
  expect(drawer.shadowRoot!.querySelector(".advanced-count")!.textContent).toBe("0")
  expect(drawer.shadowRoot!.querySelector(".advanced-count")!.hasAttribute("data-default")).toBe(true)
  toolbox.elementStyle = {
    target: {localName: "p", namespaceURI: "http://www.w3.org/1999/xhtml"},
    inline: {
      width: {value: "100px", priority: ""},
      "margin-top": {value: "2px", priority: ""},
      "margin-bottom": {value: "4px", priority: ""},
      "border-top-left-radius": {value: "4px", priority: ""},
      "background-color": {value: "red", priority: ""},
      "box-shadow": {value: "0 4px 8px black", priority: ""},
      filter: {value: "sepia(1)", priority: ""},
    }, computed: {height: "300px"}, context: {display: "block", parentDisplay: "block"},
  }
  await toolbox.updateComplete
  await drawer.updateComplete
  expect(drawer.shadowRoot!.querySelector(".advanced-count")!.textContent).toBe("6")
  expect(drawer.shadowRoot!.querySelector(".advanced-count")!.hasAttribute("data-default")).toBe(false)
  toolbox.elementStyle = {...toolbox.elementStyle, inline: {}}
  await toolbox.updateComplete
  await drawer.updateComplete
  expect(drawer.shadowRoot!.querySelector(".advanced-count")!.textContent).toBe("0")
  expect(drawer.shadowRoot!.querySelector(".advanced-count")!.hasAttribute("data-default")).toBe(true)
})

it("retains Style advanced options through selection changes and outside clicks", async () => {
  const toolbox = await mountToolbox()
  toolbox.selectTool("Edit")
  await toolbox.updateComplete
  const drawer = () => toolbox.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[label="Style"]')!
  await drawer().updateComplete
  drawer().shadowRoot!.querySelector<HTMLButtonElement>(".drawer-toggle")!.click()
  document.body.dispatchEvent(new Event("pointerdown", {bubbles: true}))
  toolbox.elementAttributes = {
    path: [0], localName: "my-widget", namespaceURI: "http://www.w3.org/1999/xhtml", name: "Widget", attributes: {},
  }
  await toolbox.updateComplete
  await drawer().updateComplete
  await drawer().updateComplete
  expect(drawer().shadowRoot!.querySelector(".drawer-toggle")!.getAttribute("aria-expanded")).toBe("true")
  toolbox.documentSelected = true
  await toolbox.updateComplete
  const theme = toolbox.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[label="Theme"]')!
  await theme.updateComplete
  expect(theme.querySelector("document-theme-options")).not.toBeNull()
  toolbox.documentSelected = false
  await toolbox.updateComplete
  await drawer().updateComplete
  await drawer().updateComplete
  expect(drawer().shadowRoot!.querySelector(".drawer-toggle")!.getAttribute("aria-expanded")).toBe("true")
})

it("remembers advanced options until explicitly collapsed or the toolbox closes", async () => {
  const toolbox = await mountToolbox()
  toolbox.selectTool("Edit")
  await toolbox.updateComplete
  const drawer = () => toolbox.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[label="Style"]')!
  const settle = async () => {
    await toolbox.updateComplete
    await drawer().updateComplete
    await drawer().updateComplete
  }
  await settle()
  const toggle = () => drawer().shadowRoot!.querySelector<HTMLButtonElement>(".drawer-toggle")!.click()
  const isOpen = () => drawer().shadowRoot!.querySelector(".drawer-toggle")!.getAttribute("aria-expanded")
  toggle()
  toolbox.dismissDrawers()
  drawer().dispatchEvent(new CustomEvent("ribbon-button-click", {detail: {}, bubbles: true}))
  toolbox.selectTool("Review")
  await toolbox.updateComplete
  toolbox.selectTool("Edit")
  await settle()
  expect(isOpen()).toBe("true")
  toggle()
  toolbox.elementStyle = {...toolbox.elementStyle, inline: {width: {value: "20px", priority: ""}}}
  await settle()
  expect(isOpen()).toBe("false")
  toggle()
  toolbox.selectTool(null)
  await toolbox.updateComplete
  toolbox.selectTool("Edit")
  await settle()
  expect(isOpen()).toBe("false")
})

describe("widget options drawer", () => {
  it("edits declared options and runs actions", async () => {
    const toolbox = await mountToolbox(false)
    toolbox.selectTool("Edit")
    toolbox.widgetOptions = {
      path: [0],
      localName: "demo-quiz",
      options: [
        {name: "count", type: "number", label: "Count", attribute: "count", value: 3, min: 0},
        {name: "shuffled", type: "checkbox", label: "Shuffled", attribute: "shuffled", value: true},
        {name: "mode", type: "select", label: "Mode", attribute: "mode", value: "b", choices: [{value: "a", label: "A"}, {value: "b", label: "B"}]},
        {name: "data", type: "object", label: "Data", attribute: "data", value: {a: 1}},
      ],
      actions: [{type: "button", name: "reset", label: "Reset"}],
    }
    await toolbox.updateComplete
    const drawer = toolbox.shadowRoot!.querySelector('ribbon-drawer[label="Quiz"]')!
    const changes: unknown[] = []
    toolbox.addEventListener("widget-option-change", event => changes.push((event as CustomEvent).detail))
    const actions: unknown[] = []
    toolbox.addEventListener("widget-action", event => actions.push((event as CustomEvent).detail))

    const number = drawer.querySelector<HTMLInputElement>('input[type="number"]')!
    expect(number.value).toBe("3")
    number.value = "7"
    number.dispatchEvent(new Event("change"))
    const checkbox = drawer.querySelector<HTMLInputElement>('input[type="checkbox"]')!
    expect(checkbox.checked).toBe(true)
    checkbox.checked = false
    checkbox.dispatchEvent(new Event("change"))
    const mode = drawer.querySelector("style-combobox")!
    expect(mode.value).toBe("b")
    mode.dispatchEvent(new CustomEvent("combobox-change", {detail: {value: "a"}}))
    const json = drawer.querySelector<HTMLTextAreaElement>("textarea[data-json]")!
    json.value = "{broken"
    json.dispatchEvent(new Event("change"))
    json.value = '{"a": 2}'
    json.dispatchEvent(new Event("change"))
    const button = drawer.querySelector<RibbonButton>(".widget-action")!
    await button.updateComplete
    button.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!.click()

    expect(changes).toEqual([
      {name: "count", value: 7},
      {name: "shuffled", value: false},
      {name: "mode", value: "a"},
      {name: "data", value: {a: 2}},
    ])
    expect(actions).toEqual([{name: "reset"}])
  })
})

describe("widget sharing toolbox", () => {
  it("places Share after style options, toggles sharing and removes a grouping", async () => {
    const {defaultGroupingRules} = await import("../widget-grouping.js")
    const toolbox = await mountToolbox()
    toolbox.selectTool("Edit")
    toolbox.elementAttributes = {path: [0], localName: "my-widget", namespaceURI: "http://www.w3.org/1999/xhtml", name: "Widget", attributes: {}}
    toolbox.widgetOptions = {path: [0], localName: "my-widget", options: [], actions: [], sharing: {widgetId: "widget", mode: "individual", grouping: null}}
    await toolbox.updateComplete
    const controls = toolbox.shadowRoot!.querySelector(".toolbox-pane-content")!
    const style = controls.querySelector('ribbon-drawer[label="Style"]')!
    const sharing = controls.querySelector(".widget-sharing")!
    expect(getComputedStyle(sharing).paddingLeft).toBe("0px")
    expect(getComputedStyle(sharing).paddingRight).toBe("0px")
    expect(style.compareDocumentPosition(sharing) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const listener = vi.fn()
    toolbox.addEventListener("widget-sharing-change", listener)
    const toggle = sharing.querySelector<HTMLInputElement>('input[role="switch"]')!
    expect(toggle.checked).toBe(false)
    toggle.checked = true; toggle.dispatchEvent(new Event("change"))
    expect(listener.mock.calls[0][0].detail).toEqual({path: [0], localName: "my-widget", widgetId: "widget", enabled: true})
    toolbox.widgetOptions = {...toolbox.widgetOptions, sharing: {widgetId: "widget", mode: "all", grouping: null}}
    await toolbox.updateComplete
    expect(toolbox.shadowRoot!.querySelector(".add-grouping")?.textContent).toBe("Add grouping")
    toolbox.widgetOptions = {...toolbox.widgetOptions, sharing: {widgetId: "widget", mode: "group", grouping: defaultGroupingRules("card")}}
    const removed = vi.fn(); toolbox.addEventListener("widget-grouping-change", removed)
    await toolbox.updateComplete
    expect(toolbox.shadowRoot!.querySelector(".grouping-summary")?.textContent).toContain("members per group")
    expect(toolbox.shadowRoot!.querySelector(".add-grouping")).toBeNull()
    toolbox.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Remove grouping"]')!.click()
    expect(removed.mock.calls[0][0].detail.grouping).toBeNull()
    expect(toolbox.shadowRoot!.querySelector("widget-grouping-dialog")).not.toBeNull()
  })
})

it.each(["hr", "h1", "h2", "h3", "h4", "h5", "h6"])("hides caption controls for %s", async localName => {
  const toolbox = await mountToolbox()
  toolbox.selectTool("Edit")
  toolbox.elementStyle = {target: {localName, namespaceURI: "http://www.w3.org/1999/xhtml"}, inline: {}, computed: {}, context: {display: "block", parentDisplay: "block"}}
  await toolbox.updateComplete
  expect(toolbox.shadowRoot!.querySelector('.caption-button-group')).toBeNull()
  expect(toolbox.shadowRoot!.querySelector("button.attribution-field")).toBeNull()
})

it("distinguishes default placement from explicit margins and float placement", async () => {
  const toolbox = await mountToolbox()
  toolbox.selectTool("Edit")
  const target = {localName: "p", namespaceURI: "http://www.w3.org/1999/xhtml"}
  toolbox.elementStyle = {target, inline: {}, computed: {}, context: {display: "block", parentDisplay: "block"}}
  await toolbox.updateComplete
  const group = toolbox.shadowRoot!.querySelector('.float-button-group[aria-label="Placement"]')!
  expect(group.hasAttribute("data-default")).toBe(true)
  toolbox.elementStyle = {...toolbox.elementStyle, inline: {"margin-left": {value: "auto", priority: ""}}}
  await toolbox.updateComplete
  expect(group.hasAttribute("data-default")).toBe(false)
  toolbox.elementStyle = {...toolbox.elementStyle, inline: {}, target: {...target, float: "far-right"}}
  await toolbox.updateComplete
  expect(group.hasAttribute("data-default")).toBe(false)
})

it("defaults caption choices to below and switches their icons with the Top checkbox", async () => {
  const toolbox = await mountToolbox()
  toolbox.selectTool("Edit")
  toolbox.elementStyle = {target: {localName: "p", namespaceURI: "http://www.w3.org/1999/xhtml"}, inline: {}, computed: {}, context: {display: "block", parentDisplay: "block"}}
  const actions = vi.fn()
  toolbox.addEventListener("layout-action", actions)
  await toolbox.updateComplete
  const controls = toolbox.shadowRoot!.querySelector(".float-action-controls")!
  const top = controls.querySelector<HTMLInputElement>('.caption-top input')!
  const buttons = () => [...controls.querySelectorAll<HTMLButtonElement>('.caption-button-group button')]
  expect(top.closest("label")!.textContent).toBe("Top")
  expect(top.checked).toBe(false)
  expect(top.disabled).toBe(true)
  expect(buttons()).toHaveLength(4)
  expect(buttons()[0].getAttribute("aria-pressed")).toBe("true")
  expect(controls.querySelector(".caption-button-group")!.hasAttribute("data-default")).toBe(true)
  buttons()[3].click()
  expect(actions.mock.calls.at(-1)![0].detail).toEqual({type: "setCaption", position: "below", alignment: "right"})
  toolbox.captionPosition = "below"
  toolbox.captionAlignment = "right"
  await toolbox.updateComplete
  expect(top.disabled).toBe(false)
  expect(buttons()[3].getAttribute("aria-pressed")).toBe("true")
  expect(controls.querySelector(".caption-button-group")!.hasAttribute("data-default")).toBe(false)
  top.click()
  expect(actions.mock.calls.at(-1)![0].detail).toEqual({type: "setCaption", position: "above"})
  toolbox.captionPosition = "above"
  await toolbox.updateComplete
  expect(top.checked).toBe(true)
  expect(buttons()[3].getAttribute("aria-label")).toBe("Caption above, align right")
  expect(buttons()[3].querySelector("svg line")!.getAttribute("y1")).toBe("3")
  buttons()[2].click()
  expect(actions.mock.calls.at(-1)![0].detail).toEqual({type: "setCaption", position: "above", alignment: "center"})
  top.click()
  expect(actions.mock.calls.at(-1)![0].detail).toEqual({type: "setCaption", position: "below"})
  toolbox.captionPosition = "below"
  await toolbox.updateComplete
  expect(top.checked).toBe(false)
  expect(buttons()[3].querySelector("svg line")!.getAttribute("y1")).toBe("21")
  toolbox.htmlPending = true
  await toolbox.updateComplete
  expect(top.disabled).toBe(true)
  expect(buttons().every(button => button.disabled)).toBe(true)
  toolbox.htmlPending = false
  toolbox.historyState = {...emptyVersionHistoryState(), preview: {checkpointId: "version", isCurrent: false, added: 0, removed: 0, modified: 0}}
  await toolbox.updateComplete
  expect(top.disabled).toBe(true)
  toolbox.historyState = emptyVersionHistoryState()
  toolbox.captionPosition = "none"
  await toolbox.updateComplete
  expect(top.checked).toBe(false)
  expect(top.disabled).toBe(true)
})

it.each(["board", "slides"] as const)("disables all Caption controls outside editable %s content", async mode => {
  const toolbox = await mountToolbox()
  toolbox.selectTool("Edit")
  toolbox.documentLayout = {mode, canConvert: true, zoom: 100}
  toolbox.elementStyle = {...toolbox.elementStyle, target: {localName: "table", namespaceURI: "http://www.w3.org/1999/xhtml"}}
  toolbox.table = {active: true, cellSelection: false, rows: 1, columns: 1, selectedCells: 1,
    canMerge: false, canSplit: false, hasCaption: true, hasHeader: false, hasFooter: false}
  toolbox.captionPosition = "above"
  const actions = vi.fn()
  toolbox.addEventListener("layout-action", actions)
  await toolbox.updateComplete

  const controls = toolbox.shadowRoot!.querySelector(".float-action-controls")!
  const group = controls.querySelector('[role="group"][aria-label="Caption"]')!
  const buttons = [...group.querySelectorAll("button")]
  const top = controls.querySelector<HTMLInputElement>(".caption-top input")!
  const clear = controls.querySelector<HTMLButtonElement>('button[aria-label="Clear Caption"]')!
  expect(buttons).toHaveLength(4)
  expect([...buttons, top, clear].every(control => !control.disabled)).toBe(true)

  toolbox.captionPosition = null
  await toolbox.updateComplete
  expect(group.getAttribute("aria-disabled")).toBe("true")
  expect(group.querySelector('[aria-pressed="true"]')).toBeNull()
  expect(top.checked).toBe(false)
  expect(clear.style.visibility).toBe("hidden")
  for(const control of [...buttons, top, clear]) {
    expect(control.disabled).toBe(true)
    control.click()
  }
  expect(actions).not.toHaveBeenCalled()

  toolbox.table = null
  toolbox.captionPosition = "none"
  await toolbox.updateComplete
  expect(group.getAttribute("aria-disabled")).toBe("false")
  expect(buttons.every(button => !button.disabled)).toBe(true)
  buttons[2].click()
  expect(actions).toHaveBeenCalledWith(expect.objectContaining({detail: {type: "setCaption", position: "below", alignment: "center"}}))
})

it("places Pin beside the Placement heading and enables it only for floats", async () => {
  const toolbox = await mountToolbox()
  toolbox.selectTool("Edit")
  toolbox.elementStyle = {target: {localName: "p", namespaceURI: "http://www.w3.org/1999/xhtml", float: "none"},
    inline: {}, computed: {float: "none"}, context: {display: "block", parentDisplay: "block"}}
  const actions = vi.fn()
  toolbox.addEventListener("layout-action", actions)
  await toolbox.updateComplete
  const heading = toolbox.shadowRoot!.querySelector('.float-button-group[aria-label="Placement"]')!.previousElementSibling!
  const pin = () => heading.querySelector<HTMLInputElement>('.float-pin input')!
  expect(heading.textContent).toContain("Placement")
  expect(pin().closest("label")!.textContent).toBe("Pin")
  expect(getComputedStyle(heading).justifyContent).toBe("space-between")
  expect(pin().disabled).toBe(true)
  expect(pin().checked).toBe(false)

  toolbox.elementStyle = {...toolbox.elementStyle, target: {...toolbox.elementStyle.target!, float: "far-left"}}
  await toolbox.updateComplete
  expect(pin().disabled).toBe(false)
  pin().click()
  expect(actions.mock.calls.at(-1)![0].detail).toEqual({type: "setFloatSticky", enabled: true})
  toolbox.elementStyle = {...toolbox.elementStyle, target: {...toolbox.elementStyle.target!, floatSticky: true}}
  await toolbox.updateComplete
  expect(pin().checked).toBe(true)
  pin().click()
  expect(actions.mock.calls.at(-1)![0].detail).toEqual({type: "setFloatSticky", enabled: false})

  toolbox.elementStyle = {...toolbox.elementStyle, target: {...toolbox.elementStyle.target!, float: "none", floatSticky: true}}
  await toolbox.updateComplete
  expect(pin().checked).toBe(false)
  expect(pin().disabled).toBe(true)
  expect(toolbox.shadowRoot!.querySelector('button[aria-label="Keep in view"]')).toBeNull()
})

it("shows and dispatches the full width placement", async () => {
  const toolbox = await mountToolbox()
  toolbox.selectTool("Edit")
  toolbox.elementStyle = {target: {localName: "p", namespaceURI: "http://www.w3.org/1999/xhtml", canFullWidth: true, fullWidth: false},
    inline: {}, computed: {float: "none"}, context: {display: "block", parentDisplay: "block"}}
  const actions = vi.fn(); toolbox.addEventListener("layout-action", actions)
  await toolbox.updateComplete
  const input = toolbox.shadowRoot!.querySelector<HTMLInputElement>(".float-full-width input")!
  expect(input.disabled).toBe(false)
  input.click()
  expect(actions.mock.calls.at(-1)![0].detail).toEqual({type: "setFullWidth", enabled: true})
  toolbox.elementStyle = {...toolbox.elementStyle, target: {...toolbox.elementStyle.target!, fullWidth: true, canFullWidth: false}}
  await toolbox.updateComplete
  expect(input.checked).toBe(true)
  expect(input.disabled).toBe(false)
  input.click()
  expect(actions.mock.calls.at(-1)![0].detail).toEqual({type: "setFullWidth", enabled: false})
})

it("reflects an existing table caption's top placement", async () => {
  const toolbox = await mountToolbox()
  toolbox.selectTool("Edit")
  toolbox.elementStyle = {target: {localName: "table", namespaceURI: "http://www.w3.org/1999/xhtml"}, inline: {}, computed: {}, context: {display: "table", parentDisplay: "block"}}
  toolbox.table = {active: true, cellSelection: false, rows: 1, columns: 1, selectedCells: 1,
    canMerge: false, canSplit: false, hasCaption: true, hasHeader: false, hasFooter: false}
  await toolbox.updateComplete
  const top = toolbox.shadowRoot!.querySelector<HTMLInputElement>('.caption-top input')!
  expect(top.checked).toBe(true)
  expect(top.disabled).toBe(false)
})

it("opens License/Credit beside the caption buttons and clears a configured caption with its label action", async () => {
  const toolbox = await mountToolbox()
  toolbox.selectTool("Edit")
  toolbox.elementStyle = {target: {localName: "p", namespaceURI: "http://www.w3.org/1999/xhtml"}, inline: {}, computed: {}, context: {display: "block", parentDisplay: "block"}}
  const actions = vi.fn()
  toolbox.addEventListener("layout-action", actions)
  await toolbox.updateComplete
  const controls = toolbox.shadowRoot!.querySelector(".float-action-controls")!
  const clear = () => controls.querySelector<HTMLButtonElement>('[aria-label="Clear Caption"]')!
  expect(clear().style.visibility).toBe("hidden")
  const attribution = controls.querySelector<HTMLButtonElement>("button.attribution-field")!
  expect(controls.querySelector(".caption-button-group")!.nextElementSibling).toBe(attribution)
  expect(attribution.textContent).toBe("License/Credit...")
  expect(attribution.getAttribute("aria-haspopup")).toBe("dialog")
  attribution.click()
  expect(actions.mock.calls.at(-1)![0].detail).toEqual({type: "openAttribution"})
  toolbox.captionPosition = "below"
  await toolbox.updateComplete
  expect(clear().style.visibility).toBe("")
  clear().click()
  expect(actions.mock.calls.at(-1)![0].detail).toEqual({type: "setCaption", position: "none"})
  toolbox.htmlPending = true
  await toolbox.updateComplete
  expect(clear().disabled).toBe(true)
  expect(attribution.disabled).toBe(true)
  toolbox.htmlPending = false
  toolbox.elementStyle = {...toolbox.elementStyle, target: {localName: "body", namespaceURI: "http://www.w3.org/1999/xhtml", documentRoot: true}}
  toolbox.selectedElementTypes = [{element: {localName: "p", namespaceURI: "http://www.w3.org/1999/xhtml", path: null, name: "Paragraph", attributes: {}}, count: 2, style: toolbox.elementStyle, styleProperties: [], configuredWidgetOptions: []}]
  await toolbox.updateComplete
  expect(toolbox.shadowRoot!.querySelector("button.attribution-field")).not.toBeNull()
  expect(toolbox.shadowRoot!.querySelector('ribbon-drawer[label="Style"]')).not.toBeNull()
  expect(toolbox.shadowRoot!.querySelector('ribbon-drawer[label="Theme"]')).toBeNull()
  expect(toolbox.shadowRoot!.querySelector('[data-specialized="p"]')).not.toBeNull()
})

it("uses the current text target inside a table for specialized style controls", async () => {
  const toolbox = await mountToolbox()
  toolbox.activeTool = "Edit"
  toolbox.table = {
    active: true, cellSelection: false, rows: 1, columns: 1, selectedCells: 1,
    canMerge: false, canSplit: false, hasCaption: false, hasHeader: false, hasFooter: false,
  }
  toolbox.elementAttributes = {
    path: [0, 0, 0, 0, 0], localName: "p", namespaceURI: "http://www.w3.org/1999/xhtml",
    name: "Paragraph", attributes: {},
  }
  toolbox.elementStyle = {
    target: {localName: "p", namespaceURI: "http://www.w3.org/1999/xhtml"},
    inline: {}, computed: {}, context: {display: "block", parentDisplay: "table-cell"},
  }
  await toolbox.updateComplete
  const drawer = toolbox.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[data-specialized="p"]')!
  expect(drawer).not.toBeNull()
  expect(drawer.label).toBe("Paragraph")
  const editors = Array.from(drawer.querySelectorAll<ElementStyleEditor>("element-style-editor"))
  expect(editors.flatMap(editor => editor.propertyNames ?? [])).toContain("text-align")
  expect(editors.flatMap(editor => editor.propertyNames ?? [])).not.toContain("table-layout")
})

it.each(["td", "th"])("keeps %s style presets available without cell placement actions", async localName => {
  const toolbox = await mountToolbox()
  toolbox.activeTool = "Edit"
  toolbox.elementStyle = {
    target: {localName, namespaceURI: "http://www.w3.org/1999/xhtml"},
    inline: {}, computed: {}, context: {display: "table-cell", parentDisplay: "table-row"},
  }
  await toolbox.updateComplete
  const drawer = toolbox.shadowRoot!.querySelector('ribbon-drawer[label="Style"]')!
  expect(drawer.querySelector('element-style-editor[show-presets]')).not.toBeNull()
  expect(drawer.querySelector('[aria-label="Placement"], [aria-label="Caption"]')).toBeNull()
  toolbox.elementStyle = {...toolbox.elementStyle, target: {localName: "table", namespaceURI: "http://www.w3.org/1999/xhtml"}}
  await toolbox.updateComplete
  expect(drawer.querySelector('[aria-label="Placement"]')).not.toBeNull()
  expect(drawer.querySelector('[aria-label="Caption"]')).not.toBeNull()
})


it("keeps every style option visible and disables the whole drawer at a top-level gap", async () => {
  const toolbox = await mountToolbox()
  toolbox.selectTool("Edit")
  toolbox.elementStyle = {target: null, inline: {}, computed: {}, context: {display: "", parentDisplay: ""}}
  await toolbox.updateComplete
  const drawer = toolbox.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[label="Style"]')!
  expect(drawer.hasAttribute("inert")).toBe(true)
  expect(drawer.getAttribute("aria-disabled")).toBe("true")
  expect(drawer.style.opacity).toBe("0.5")
  const advanced = drawer.querySelector<ElementStyleEditor>('element-style-editor[slot="more"]')!
  expect(drawer.querySelector('[aria-label="Placement"]')).not.toBeNull()
  expect(advanced.propertyNames).toContain("padding")
  expect(advanced.propertyNames).toContain("background-color")
  expect(drawer.querySelector<HTMLButtonElement>(".style-reset")!.disabled).toBe(true)
  toolbox.elementStyle = {...toolbox.elementStyle, target: {localName: "section", namespaceURI: "http://www.w3.org/1999/xhtml"}}
  await toolbox.updateComplete
  expect(drawer.hasAttribute("inert")).toBe(false)
  expect(drawer.style.opacity).toBe("")
})

it("shows four board Grouping icons above Caption, with live neighbor availability", async () => {
  const toolbox = new DomEditorToolbox()
  document.body.append(toolbox)
  toolbox.activeTool = "Edit"
  toolbox.documentLayout = {mode: "board", canConvert: true, zoom: 100}
  toolbox.elementStyle = {...toolbox.elementStyle, target: {localName: "section", namespaceURI: "http://www.w3.org/1999/xhtml",
    grouping: {grouped: false, canCreate: true, canUngroup: true, canJoinLeft: false, canJoinRight: true}}}
  const actions = vi.fn(); toolbox.addEventListener("layout-action", actions)
  await toolbox.updateComplete
  const grouping = toolbox.shadowRoot!.querySelector('[aria-label="Grouping"]')!
  const buttons = [...grouping.querySelectorAll<HTMLButtonElement>("button")]
  expect(buttons).toHaveLength(4)
  expect(buttons.map(button => button.getAttribute("aria-label"))).toEqual(["No group", "Join group to the left", "Create new group", "Join group to the right"])
  expect(buttons.every(button => button.querySelector("svg"))).toBe(true)
  expect(buttons[0].getAttribute("aria-pressed")).toBe("true")
  expect(buttons[1].disabled).toBe(true); expect(buttons[3].disabled).toBe(false)
  expect(grouping.compareDocumentPosition(toolbox.shadowRoot!.querySelector('[aria-label="Caption"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  buttons[2].click(); expect(actions.mock.calls.at(-1)![0].detail).toEqual({type: "setBoardGrouping", mode: "new"})
  buttons[3].click(); expect(actions.mock.calls.at(-1)![0].detail).toEqual({type: "setBoardGrouping", mode: "right"})
  toolbox.htmlPending = true; await toolbox.updateComplete
  expect([...grouping.querySelectorAll<HTMLButtonElement>("button")].every(button => button.disabled)).toBe(true)
})


it("keeps attribution on ordinary widgets and leaves page layout to the layout switcher", async () => {
  const toolbox = await mountToolbox()
  toolbox.selectTool("Edit")
  toolbox.elementSelected = true
  toolbox.elementStyle = {target: {localName: "custom-widget", namespaceURI: "http://www.w3.org/1999/xhtml", canFillViewport: true}, inline: {}, computed: {}, context: {display: "block", parentDisplay: "block"}}
  await toolbox.updateComplete
  expect(toolbox.shadowRoot!.querySelector("button.attribution-field")).not.toBeNull()
  expect(toolbox.shadowRoot!.querySelector('.fill-page, [aria-label="Fill page"]')).toBeNull()
  toolbox.elementStyle = {...toolbox.elementStyle, target: {...toolbox.elementStyle.target!, fillViewport: true, documentRoot: true}}
  await toolbox.updateComplete
  expect(toolbox.shadowRoot!.querySelector(".attribution-field, .fill-page")).toBeNull()
  expect(toolbox.shadowRoot!.querySelector<HTMLFieldSetElement>(".viewport-placement")!.disabled).toBe(true)
  expect(toolbox.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="No caption"]')!.disabled).toBe(true)
})

it("offers layer and grouping controls on a widget slide without a Fill page button", async () => {
  const toolbox = await mountToolbox()
  toolbox.selectTool("Edit")
  toolbox.elementSelected = true
  const context = {display: "block", parentDisplay: "block", positioning: true}
  const target = {localName: "h2", namespaceURI: "http://www.w3.org/1999/xhtml", placement: {canMoveUp: true, canMoveDown: false}}
  toolbox.elementStyle = {target, inline: {}, computed: {}, context}
  await toolbox.updateComplete
  const root = toolbox.shadowRoot!
  expect(root.querySelector<HTMLButtonElement>('[aria-label="Move to front"]')?.disabled).toBe(false)
  expect(root.querySelector('[aria-label="Grouping"]')).not.toBeNull()
  expect(root.querySelector('.viewport-placement, [aria-label="Fill page"]')).toBeNull()
  toolbox.elementStyle = {...toolbox.elementStyle, target: {...target, localName: "my-deck", fillViewport: true, canFillViewport: true}}
  await toolbox.updateComplete
  expect(root.querySelector('[aria-label="Move to front"]')).toBeNull()
  expect(root.querySelector('[aria-label="Fill page"]')).toBeNull()
})

it("omits the standalone Page row for headings in every layout", async () => {
  const toolbox = await mountToolbox()
  toolbox.selectTool("Edit")
  toolbox.elementSelected = true
  toolbox.elementStyle = {target: {localName: "h2", namespaceURI: "http://www.w3.org/1999/xhtml", canFillViewport: false}, inline: {}, computed: {}, context: {display: "block", parentDisplay: "block"}}
  await toolbox.updateComplete
  const controls = () => toolbox.shadowRoot!.querySelector(".layout-action-controls")!
  expect(controls().querySelector(".attribution-field, .fill-page")).toBeNull()
  toolbox.documentLayout = {mode: "slides", canConvert: true, zoom: 100}
  await toolbox.updateComplete
  expect(controls().querySelector(".attribution-field")).toBeNull()
})
