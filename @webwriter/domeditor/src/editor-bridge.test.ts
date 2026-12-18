// @vitest-environment happy-dom
import {defaultCaptionEnumeration} from "./caption-enumeration"
import {describe, expect, it} from "vitest"
import {
  aiEditReviewEvent,
  captureSnapshotTextNodeRuns,
  executeCompleteEvent,
  executeFailureEvent,
  initializeEditorMessage,
  isAIEditReviewMessage,
  isExecuteResponse,
  isDocumentHeadStateChangeMessage,
  isHistoryStateChangeMessage,
  isInitializeEditorMessage,
  isLoadWidgetsMessage,
  isMarkStateChangeMessage,
  isCommentStateChangeMessage,
  isPresenceChangeMessage,
  isProofreadingStateChangeMessage,
  isSelectionChangeMessage,
  loadWidgetsMessage,
  markStateChangeEvent,
  commentStateChangeEvent,
  presenceChangeEvent,
  proofreadingStateChangeEvent,
  selectionChangeEvent,
  documentHeadStateChangeEvent,
  historyStateChangeEvent,
  undoStateChangeEvent,
  isUndoStateChangeMessage,
  restoreSnapshotTextNodeRuns,
} from "./editor-bridge"
import {emptyDocumentHeadState, isDocumentHeadAction} from "./document-head"

type MessageGuard = (value: unknown) => boolean

function expectAllRejected(guard: MessageGuard, values: unknown[]) {
  for(const value of values) {
    expect(guard(value), `unexpectedly accepted ${JSON.stringify(value)}`).toBe(false)
  }
}

describe("editor bridge message guards", () => {
  it("requires boolean permission values and accepts an explanation for a disabled grant", () => {
    const permission = {name: "allowRetry", label: "Allow retry", value: true}
    const message = (widgetPermissions: unknown) => ({type: selectionChangeEvent, detail: {path: [],
      distribution: {path: [0], identity: "widget", local: null, effective: null, widgetPermissions},
    }})
    expect(isSelectionChangeMessage(message([permission]))).toBe(true)
    expect(isSelectionChangeMessage(message([{...permission, disabled: "Locked"}]))).toBe(true)
    expectAllRejected(isSelectionChangeMessage, [message({}), message([{...permission, value: "true"}]),
      message([{...permission, disabled: 1}]), message([{...permission, disabled: ""}]), message([{...permission, label: null}])])
  })

  it("validates undo and redo availability", () => {
    const message = {type: undoStateChangeEvent, detail: {canUndo: true, canRedo: false}}
    expect(isUndoStateChangeMessage(message)).toBe(true)
    expectAllRejected(isUndoStateChangeMessage, [null, {}, {...message, detail: null},
      {...message, type: historyStateChangeEvent}, {...message, detail: {canUndo: 1, canRedo: false}},
      {...message, detail: {canUndo: true}}, {...message, detail: {canUndo: true, canRedo: "false"}},
    ])
  })

  it("accepts Board layout state and conversion reasons while rejecting unknown layouts", () => {
    const documentLayout = {mode: "board", canConvert: true, zoom: 100, conversions: {board: null, document: null, canvas: "Unsupported content"}}
    const message = {type: selectionChangeEvent, detail: {path: [], documentLayout}}
    expect(isSelectionChangeMessage(message)).toBe(true)
    const widget = {...documentLayout, mode: "document", widgetHost: "test-pages", widgetVariant: "branches"}
    expect(isSelectionChangeMessage({...message, detail: {path: [], documentLayout: widget}})).toBe(true)
    for(const invalid of [{widgetVariant: {}}, {boardWidget: "true"}]) {
      expect(isSelectionChangeMessage({...message, detail: {path: [], documentLayout: {...widget, ...invalid}}})).toBe(false)
    }
    expect(isSelectionChangeMessage({...message, detail: {path: [], documentLayout: {...documentLayout, mode: "unknown"}}})).toBe(false)
    expect(isSelectionChangeMessage({...message, detail: {path: [], documentLayout: {...documentLayout, conversions: {unknown: null}}}})).toBe(false)
  })

  it("validates the optional document preferences in initialization messages", () => {
    const message = {type: initializeEditorMessage, syncUrl: "ws://localhost/session"}
    expect(isInitializeEditorMessage(message)).toBe(true)
    for(const property of ["proofreadingEnabled", "proofreadingAllowed", "accessibilityReviewEnabled", "commentHighlighting"]) {
      for(const value of [true, false]) expect(isInitializeEditorMessage({...message, [property]: value})).toBe(true)
      for(const value of [null, "false", 0]) expect(isInitializeEditorMessage({...message, [property]: value})).toBe(false)
    }
  })

  it("accepts the style proofreading category and rejects unknown categories", () => {
    const message = {
      type: proofreadingStateChangeEvent,
      detail: {
        allowed: true,
        enabled: true,
        documentEnabled: true,
        loading: false,
        ready: true,
        checking: false,
        error: null,
        hoveredIssueId: null,
        issues: [{
          id: "issue-1", start: 0, end: 3, kind: "style", message: "Style suggestion", text: "abc",
          suggestions: [{kind: "replace", text: "xyz"}],
        }],
      },
    }
    expect(isProofreadingStateChangeMessage(message)).toBe(true)
    const accessibility = {...message.detail.issues[0], kind: "accessibility", suggestions: [],
      helpUrl: "https://dequeuniversity.com/rules/axe/4.14/image-alt"}
    expect(isProofreadingStateChangeMessage({...message, detail: {...message.detail, issues: [accessibility]}})).toBe(true)
    expect(isProofreadingStateChangeMessage({...message, detail: {...message.detail, allowed: undefined}})).toBe(false)
    for(const helpUrl of ["javascript:alert(1)", "http://example.com", 1, null]) {
      expect(isProofreadingStateChangeMessage({...message, detail: {...message.detail, issues: [{...accessibility, helpUrl}]}})).toBe(false)
    }
    expectAllRejected(isProofreadingStateChangeMessage, [
      {...message, detail: {...message.detail, issues: [{...message.detail.issues[0], kind: "tone"}]}},
      {...message, detail: {...message.detail, issues: [{...message.detail.issues[0], kind: null}]}},
    ])
  })

  it("validates complete in-document comment state", () => {
    const message = {
      type: commentStateChangeEvent,
      detail: {
        canComment: true,
        active: true,
        text: "Review",
        activeCount: 2,
        count: 3,
        highlighting: true,
      },
    }
    expect(isCommentStateChangeMessage(message)).toBe(true)
    const thread = {id: "thread", target: "text", active: true, comments: [{
      id: "thread", text: "Review", author: {id: "user", name: "Ada"}, createdAt: 1, editedAt: 1,
    }]}
    expect(isCommentStateChangeMessage({...message, detail: {...message.detail, threads: [thread], activeThreadId: "thread"}})).toBe(true)
    expectAllRejected(isCommentStateChangeMessage, [
      {...message, detail: {...message.detail, threads: [{...thread, target: "point"}]}},
      {...message, detail: {...message.detail, threads: [{...thread, comments: []}]}},
      {...message, detail: {...message.detail, threads: [{...thread, comments: [{...thread.comments[0], text: 5}]}]}},
      {...message, detail: {...message.detail, activeThreadId: 5}},
    ])
    expectAllRejected(isCommentStateChangeMessage, [
      {...message, detail: {...message.detail, canComment: "yes"}},
      {...message, detail: {...message.detail, activeCount: -1}},
      {...message, detail: {...message.detail, activeCount: 4}},
      {...message, detail: {...message.detail, count: 1.5}},
      {...message, detail: {...message.detail, text: null}},
      {...message, detail: {...message.detail, highlighting: "yes"}},
    ])
  })

  it("validates version history together with the active user identifier", () => {
    const message = {
      type: historyStateChangeEvent,
      detail: {
        checkpoints: [{
          id: "checkpoint-1",
          timestamp: 1,
          label: "Document created",
          user: {clientId: 7, name: "Ada", initials: "AD", color: "#2563eb"},
          changes: {added: 0, removed: 0, modified: 0},
          commentCount: 0,
        }],
        versions: [],
        comments: [],
        preview: null,
        currentCheckpointId: "checkpoint-1",
        currentUserId: 7,
      },
    }
    expect(isHistoryStateChangeMessage(message)).toBe(true)
    expect(isHistoryStateChangeMessage({...message, detail: {...message.detail, currentUserId: null}})).toBe(true)
    const version = {...message.detail.checkpoints[0], checkpointIds: ["checkpoint-1"], isUnsaved: false, isCurrent: true}
    expect(isHistoryStateChangeMessage({...message, detail: {...message.detail, versions: [version]}})).toBe(true)
    expectAllRejected(isHistoryStateChangeMessage, [
      {...message, detail: {...message.detail, versions: undefined}},
      {...message, detail: {...message.detail, versions: [{...version, checkpointIds: [1]}]}},
      {...message, detail: {...message.detail, versions: [{...version, isUnsaved: "false"}]}},
      {...message, detail: {...message.detail, versions: [{...version, changes: {added: -1, removed: 0, modified: 0}}]}},
      {...message, detail: {...message.detail, currentCheckpointId: undefined}},
      {...message, detail: {...message.detail, currentCheckpointId: 1}},
      {...message, detail: {...message.detail, currentUserId: undefined}},
      {...message, detail: {...message.detail, currentUserId: "7"}},
      {...message, detail: {...message.detail, currentUserId: 7.5}},
    ])
  })

  it("validates document-head state down to attributes and move flags", () => {
    const message = {
      type: documentHeadStateChangeEvent,
      detail: {
        ...emptyDocumentHeadState(),
        title: "Lesson",
        elements: [{
          id: "head-1",
          tagName: "script",
          label: "Script",
          attributes: [{name: "type", value: "module"}],
          content: "start()",
          canMoveUp: false,
          canMoveDown: true,
        }],
      },
    }
    expect(isDocumentHeadStateChangeMessage(message)).toBe(true)
    expectAllRejected(isDocumentHeadStateChangeMessage, [
      {...message, detail: {...message.detail, language: 4}},
      {...message, detail: {...message.detail, elements: [{...message.detail.elements[0], canMoveDown: "yes"}]}},
      {...message, detail: {...message.detail, elements: [{...message.detail.elements[0], attributes: [{name: "src", value: 4}]}]}},
    ])
  })

  it("accepts only complete AI review decisions", () => {
    expect(isAIEditReviewMessage({
      type: aiEditReviewEvent,
      detail: {editId: "edit-1", action: "accept"},
    })).toBe(true)
    expect(isAIEditReviewMessage({
      type: aiEditReviewEvent,
      detail: {editId: "edit-1", action: "reject"},
    })).toBe(true)
    expect(isAIEditReviewMessage({
      type: aiEditReviewEvent,
      detail: {editId: "edit-1", action: "revise"},
    })).toBe(true)

    expectAllRejected(isAIEditReviewMessage, [
      null,
      {type: aiEditReviewEvent},
      {type: aiEditReviewEvent, detail: {editId: 1, action: "accept"}},
      {type: aiEditReviewEvent, detail: {editId: "edit-1", action: "preview"}},
    ])
  })

  it("requires initial-state updates to contain byte values", () => {
    expect(isInitializeEditorMessage({
      type: initializeEditorMessage,
      syncUrl: "ws://localhost/session",
    })).toBe(true)
    expect(isInitializeEditorMessage({
      type: initializeEditorMessage,
      syncUrl: "ws://localhost/session",
      bridgeNonce: "0123456789abcdef",
    })).toBe(true)
    expect(isInitializeEditorMessage({
      type: initializeEditorMessage,
      syncUrl: "ws://localhost/session",
      initialState: {update: [0, 127, 255]},
    })).toBe(true)
    expect(isInitializeEditorMessage({
      type: initializeEditorMessage,
      syncUrl: "ws://localhost/session",
      initialState: {update: new Uint8Array([0, 127, 255])},
    })).toBe(true)

    expectAllRejected(isInitializeEditorMessage, [
      {type: initializeEditorMessage, syncUrl: 42},
      {type: initializeEditorMessage, syncUrl: "", initialState: null},
      {type: initializeEditorMessage, syncUrl: "", initialState: {update: "0,1"}},
      {type: initializeEditorMessage, syncUrl: "", initialState: {update: [-1]}},
      {type: initializeEditorMessage, syncUrl: "", initialState: {update: [1.5]}},
      {type: initializeEditorMessage, syncUrl: "", initialState: {update: [256]}},
      {type: initializeEditorMessage, syncUrl: "file:///etc/passwd"},
      {type: initializeEditorMessage, syncUrl: "http://localhost/session"},
      {type: initializeEditorMessage, syncUrl: "https://localhost/session"},
      {type: initializeEditorMessage, syncUrl: "ws://localhost/session", bridgeNonce: "short"},
    ])
  })

  it("accepts a configured username and rejects invalid identity values", () => {
    const message = {type: initializeEditorMessage, syncUrl: "ws://localhost/session"}
    expect(isInitializeEditorMessage({...message, username: "Local Ada"})).toBe(true)
    expect(isInitializeEditorMessage({...message, username: ""})).toBe(true)
    expectAllRejected(isInitializeEditorMessage, [
      {...message, username: null}, {...message, username: 42}, {...message, username: {name: "Ada"}},
    ])
  })

  it("validates local dictionary words provided to a new editor frame", () => {
    const message = {type: initializeEditorMessage, syncUrl: "ws://localhost/session"}
    expect(isInitializeEditorMessage({...message, proofreadingDictionary: []})).toBe(true)
    expect(isInitializeEditorMessage({...message, proofreadingDictionary: ["WebWriter", "Quuxblorple"]})).toBe(true)
    expectAllRejected(isInitializeEditorMessage, [null, "word", [1], [""], ["two words"]]
      .map(proofreadingDictionary => ({...message, proofreadingDictionary})))
  })

  it("validates widget references and supplied package collections", () => {
    expect(isLoadWidgetsMessage({
      type: loadWidgetsMessage,
      widgets: [{name: "@webwriter/example", version: "1.2.3"}],
      packages: [{
        name: "@webwriter/example",
        version: "1.2.3",
        members: [{
          id: "@webwriter/example@1.2.3:./widget",
          packageName: "@webwriter/example",
          packageVersion: "1.2.3",
          exportName: "./widget",
          kind: "widget",
          label: "Example",
          insertable: true,
          tagName: "webwriter-example",
        }],
        scripts: [],
        styles: [],
      }],
    })).toBe(true)

    expectAllRejected(isLoadWidgetsMessage, [
      {type: loadWidgetsMessage, widgets: null},
      {type: loadWidgetsMessage, widgets: [null]},
      {type: loadWidgetsMessage, widgets: [{name: "example", version: 1}]},
      {type: loadWidgetsMessage, widgets: [], packages: {}},
      {type: loadWidgetsMessage, widgets: [], packages: [null]},
      {type: loadWidgetsMessage, widgets: [], packages: [{
        name: "example",
        version: "1.0.0",
        members: {},
        scripts: [],
        styles: [],
      }]},
      {type: loadWidgetsMessage, widgets: [], packages: [{
        name: "example",
        version: "1.0.0",
        members: [null],
        scripts: [],
        styles: [],
      }]},
      {type: loadWidgetsMessage, widgets: [], packages: [{
        name: "example",
        version: "1.0.0",
        members: [{}],
        scripts: [],
        styles: [],
      }]},
      {type: loadWidgetsMessage, widgets: [], packages: [{
        name: "example",
        version: "1.0.0",
        members: [{}],
        scripts: [null],
        styles: [],
      }]},
      {type: loadWidgetsMessage, widgets: [], packages: [{
        name: "example",
        version: "1.0.0",
        members: [{}],
        scripts: [],
        styles: [{}],
      }]},
    ])
  })

  it("recognizes execution responses by event type and request id", () => {
    expect(isExecuteResponse({
      type: executeCompleteEvent,
      detail: {requestId: "request-1", result: {ok: true}},
    })).toBe(true)
    expect(isExecuteResponse({
      type: executeFailureEvent,
      detail: {requestId: "request-2", error: {name: "Error", message: "Failed"}},
    })).toBe(true)

    expectAllRejected(isExecuteResponse, [
      {type: "dom-editor-execute-progress", detail: {requestId: "request-1"}},
      {type: executeCompleteEvent},
      {type: executeCompleteEvent, detail: {requestId: 1}},
      {type: executeFailureEvent, detail: {requestId: "request-3"}},
      {type: executeFailureEvent, detail: {requestId: "request-4", error: {name: "Error"}}},
    ])
  })

  it("validates type-specific multi-selection projections before forwarding them to controls", () => {
    const group = {
      element: {path: [0], localName: "p", namespaceURI: "http://www.w3.org/1999/xhtml", name: "Paragraph", attributes: {lang: "en"}},
      style: {target: {localName: "p", namespaceURI: "http://www.w3.org/1999/xhtml"},
        inline: {color: {value: "red", priority: ""}}, computed: {display: "block"}, context: {display: "block", parentDisplay: "block"}},
      count: 2, styleProperties: ["color"], configuredWidgetOptions: [],
    }
    const message = {type: selectionChangeEvent, detail: {path: [], selectedElementTypes: [group]}}
    expect(isSelectionChangeMessage(message)).toBe(true)
    for(const invalid of [
      null, {...group, count: 0}, {...group, count: "2"}, {...group, styleProperties: [3]},
      {...group, configuredWidgetOptions: null}, {...group, element: {...group.element, attributes: {lang: 3}}},
      {...group, style: {...group.style, inline: {color: {value: "red", priority: "urgent"}}}},
      {...group, style: {...group.style, computed: {display: false}}},
    ]) expect(isSelectionChangeMessage({...message, detail: {...message.detail, selectedElementTypes: [invalid]}})).toBe(false)
  })

  it("validates every optional selection-state payload", () => {
    const message = {
      type: selectionChangeEvent,
      detail: {
        path: [
          {path: [], name: "Document", icon: "Document"},
          {
            path: [0],
            name: "Example widget",
            iconUrl: "https://example.test/icon.svg",
            sections: [{path: [0, 0], type: "blockquote", name: "Quote", icon: "Quote"}],
          },
        ],
        inserted: true,
        nodeSelected: true,
        capture: false,
        gap: {parentPath: [0], offset: 1},
        section: {path: [0, 0], type: "blockquote"},
        list: {
          type: "ol",
          style: "upper-roman",
          ordered: {start: "3", reversed: true, numbering: "I", itemValue: "7"},
        },
        headingGroup: {heading: "h2", beforeCount: 1, afterCount: 2},
        figure: {hasCaption: true},
        element: {
          path: [0],
          localName: "blockquote",
          namespaceURI: "http://www.w3.org/1999/xhtml",
          name: "Quote",
          icon: "Quote",
          attributes: {cite: "source.html", hidden: ""},
        },
        media: {
          type: "video",
          hasSource: true,
          videoPlaybackWarning: "no-video",
          attributes: {src: "movie.mp4", controls: ""},
          sources: [{index: 0, attributes: {src: "movie.webm", type: "video/webm"}}],
          tracks: [{index: 1, attributes: {src: "captions.vtt", kind: "captions"}}],
          fallbackHTML: "<p>Download the movie.</p>",
        },
        dialog: {
          attributes: {id: "notice", closedby: "any"},
          initiallyOpen: false,
          closedBy: "any",
          openerCount: 1,
          closeControlCount: 1,
          hasDialogForm: false,
        },
        table: {
          active: true,
          cellSelection: true,
          rows: 2,
          columns: 2,
          selectedCells: 2,
          canMerge: true,
          canSplit: false,
          hasCaption: true,
          hasHeader: true,
          hasFooter: false,
        },
        graphic: {
          active: true,
          capture: true,
          mode: "draw",
          selectionCount: 1,
          shape: "rectangle",
          parameters: {width: "800", fill: "#60a5fa"},
          options: {grid: true, snap: true, guides: false},
          layers: [{
            index: 0,
            label: "Milestone",
            type: "rectangle",
            selected: true,
            primary: true,
            visible: true,
            locked: false,
          }],
          viewport: {zoom: 150},
        },
      },
    }
    expect(isSelectionChangeMessage(message)).toBe(true)
    for(const canSplitTable of [true, false, "true"] as const) {
      const table = {...message.detail.table, canSplitTable}
      expect(isSelectionChangeMessage({...message, detail: {...message.detail, table}})).toBe(typeof canSplitTable === "boolean")
    }
    for(const mode of ["select", "draw", "lines", "curves"] as const) {
      expect(isSelectionChangeMessage({...message, detail: {...message.detail, graphic: {...message.detail.graphic, mode}}})).toBe(true)
    }
    expect(isSelectionChangeMessage({...message, detail: {...message.detail, media: {
      type: "img",
      attributes: {src: "plan.png", usemap: "#plan"},
      imageMap: {
        name: "plan",
        shared: false,
        areas: [{path: [0, 1], attributes: {shape: "rect", coords: "1,2,30,40"}}],
      },
    }}})).toBe(true)
    expect(isSelectionChangeMessage({...message, detail: {...message.detail,
      graphic: {active: true, capture: false, alternativeText: "A diagram"},
    }})).toBe(true)
    expect(isSelectionChangeMessage({...message, detail: {...message.detail, media: {
      type: "audio", attributes: {}, sources: [{index: 0, attributes: {src: "blob:local"}, sourceLabel: "sound.ogg", sourceKind: "file"}],
    }}})).toBe(true)

    expectAllRejected(isSelectionChangeMessage, [
      {...message, detail: {...message.detail, path: [{path: [0, -1], name: "Paragraph"}]}},
      {...message, detail: {...message.detail, path: [{path: [0.5], name: "Paragraph"}]}},
      {...message, detail: {...message.detail, inserted: "true"}},
      {...message, detail: {...message.detail, nodeSelected: "true"}},
      {...message, detail: {...message.detail, gap: {parentPath: [0], offset: -1}}},
      {...message, detail: {...message.detail, section: {path: [0, -1], type: "blockquote"}}},
      {...message, detail: {...message.detail, section: {path: [0], type: "legend"}}},
      {...message, detail: {...message.detail, path: [{path: [0], name: "Paragraph", sections: [{path: [0], type: "legend", name: "Legend"}]}]}},
      {...message, detail: {...message.detail, list: {type: "table", style: ""}}},
      {...message, detail: {...message.detail, list: {type: "ol", style: "", ordered: {start: 2, reversed: false, numbering: ""}}}},
      {...message, detail: {...message.detail, list: {type: "ol", style: "", ordered: {start: "", reversed: false, numbering: "decimal"}}}},
      {...message, detail: {...message.detail, headingGroup: {heading: "header", beforeCount: 0, afterCount: 0}}},
      {...message, detail: {...message.detail, headingGroup: {heading: "h1", beforeCount: -1, afterCount: 0}}},
      {...message, detail: {...message.detail, figure: {hasCaption: "yes"}}},
      {...message, detail: {...message.detail, element: {...message.detail.element, path: [-1]}}},
      {...message, detail: {...message.detail, element: {...message.detail.element, localName: 4}}},
      {...message, detail: {...message.detail, element: {...message.detail.element, attributes: {hidden: true}}}},
      {...message, detail: {...message.detail, media: {type: "canvas", attributes: {}}}},
      {...message, detail: {...message.detail, media: {type: "video", attributes: {}, videoPlaybackWarning: "unknown"}}},
      {...message, detail: {...message.detail, media: {type: "audio", attributes: {}, videoPlaybackWarning: "unsupported"}}},
      {...message, detail: {...message.detail, media: {type: "img", attributes: []}}},
      {...message, detail: {...message.detail, media: {type: "img", attributes: {width: 640}}}},
      {...message, detail: {...message.detail, media: {type: "img", attributes: {}, hasSource: "yes"}}},
      {...message, detail: {...message.detail, media: {type: "audio", attributes: {}, hasSource: true}}},
      {...message, detail: {...message.detail, media: {type: "img", attributes: {}, sources: []}}},
      {...message, detail: {...message.detail, media: {type: "video", attributes: {}, sources: [{index: -1, attributes: {}}]}}},
      {...message, detail: {...message.detail, media: {type: "audio", attributes: {}, sources: [{index: 0, attributes: {}, sourceKind: "other"}]}}},
      {...message, detail: {...message.detail, media: {type: "video", attributes: {}, tracks: [{index: 0, attributes: {src: 4}}]}}},
      {...message, detail: {...message.detail, media: {type: "audio", attributes: {}, fallbackHTML: 4}}},
      {...message, detail: {...message.detail, media: {type: "video", attributes: {}, imageMap: null}}},
      {...message, detail: {...message.detail, media: {type: "img", attributes: {}, imageMap: {name: "", shared: false, areas: []}}}},
      {...message, detail: {...message.detail, media: {type: "img", attributes: {}, imageMap: {name: "plan", shared: "no", areas: []}}}},
      {...message, detail: {...message.detail, media: {type: "img", attributes: {}, imageMap: {name: "plan", shared: false, areas: [{path: [-1], attributes: {}}]}}}},
      {...message, detail: {...message.detail, media: {type: "img", attributes: {}, imageMap: {name: "plan", shared: false, areas: [{path: [0], attributes: {coords: 4}}]}}}},
      {...message, detail: {...message.detail, dialog: {...message.detail.dialog, closedBy: "outside"}}},
      {...message, detail: {...message.detail, dialog: {...message.detail.dialog, initiallyOpen: "false"}}},
      {...message, detail: {...message.detail, dialog: {...message.detail.dialog, openerCount: -1}}},
      {...message, detail: {...message.detail, dialog: {...message.detail.dialog, attributes: []}}},
      {...message, detail: {...message.detail, table: {...message.detail.table, hasHeader: "yes"}}},
      {...message, detail: {...message.detail, table: {...message.detail.table, hasFooter: null}}},
      {...message, detail: {...message.detail, graphic: {active: true, capture: true, shape: "path"}}},
      {...message, detail: {...message.detail, graphic: {active: true, capture: "true"}}},
      {...message, detail: {...message.detail, graphic: {active: true, capture: true, mode: "erase"}}},
      {...message, detail: {...message.detail, graphic: {active: true, capture: true, parameters: {width: 800}}}},
      {...message, detail: {...message.detail, graphic: {active: true, capture: true, alternativeText: 10}}},
      {...message, detail: {...message.detail, graphic: {active: true, capture: true, selectionCount: -1}}},
      {...message, detail: {...message.detail, graphic: {active: true, capture: true, selectionCount: 1.5}}},
      {...message, detail: {...message.detail, graphic: {active: true, capture: true, options: {grid: true, snap: "true", guides: true}}}},
      {...message, detail: {...message.detail, graphic: {active: true, capture: true, layers: [{index: 0, label: "Shape"}]}}},
      {...message, detail: {...message.detail, graphic: {active: true, capture: true, layers: [{
        index: -1, label: "Shape", type: "rectangle", selected: false, primary: false, visible: true, locked: false,
      }]}}},
      {...message, detail: {...message.detail, graphic: {active: true, capture: true, viewport: {zoom: 10}}}},
      {...message, detail: {...message.detail, graphic: {active: true, capture: true, viewport: {zoom: "150"}}}},
    ])
  })

  it("validates positioning metadata on breadcrumb items and sections", () => {
    const positions = ["absolute", "fixed", "relative", "sticky"] as const
    for(const position of positions) {
      const message = {
        type: selectionChangeEvent,
        detail: {
          path: [{
            path: [],
            name: "Document",
            position,
            positionAnchor: true,
            fillViewport: true,
            sections: [{
              path: [0],
              type: "blockquote",
              name: "Quote",
              position,
              positionAnchor: false,
            }],
          }],
        },
      }
      expect(isSelectionChangeMessage(message)).toBe(true)
    }

    const valid = {
      type: selectionChangeEvent,
      detail: {
        path: [{
          path: [],
          name: "Document",
          sections: [{path: [0], type: "blockquote", name: "Quote"}],
        }],
      },
    }
    expectAllRejected(isSelectionChangeMessage, [
      {...valid, detail: {...valid.detail, path: [{...valid.detail.path[0], position: "static"}]}},
      {...valid, detail: {...valid.detail, path: [{...valid.detail.path[0], position: {value: "absolute"}}]}},
      {...valid, detail: {...valid.detail, path: [{...valid.detail.path[0], positionAnchor: "true"}]}},
      {...valid, detail: {...valid.detail, path: [{...valid.detail.path[0], fillViewport: "true"}]}},
      {...valid, detail: {...valid.detail, path: [{
        ...valid.detail.path[0],
        sections: [{...valid.detail.path[0].sections![0], position: "static"}],
      }]}},
      {...valid, detail: {...valid.detail, path: [{
        ...valid.detail.path[0],
        sections: [{...valid.detail.path[0].sections![0], position: ["absolute"]}],
      }]}},
      {...valid, detail: {...valid.detail, path: [{
        ...valid.detail.path[0],
        sections: [{...valid.detail.path[0].sections![0], positionAnchor: 1}],
      }]}},
    ])
  })

  it("rejects noncanonical marks, unsupported styles, and unsafe attributes", () => {
    const message = {
      type: markStateChangeEvent,
      detail: {
        canMark: true,
        marks: ["b", "a"],
        styles: {"font-family": "serif", color: "#123456"},
        attributes: {a: {href: "https://example.test", target: "_blank"}},
        link: {active: true, identity: "link-1", href: "https://example.test", text: "Source", attributes: {}, targets: [],
          references: [{href: "#source", label: "Source", data: '{"type":"book","title":"Source"}'}]},
        ruby: {
          active: true,
          canCreate: false,
          base: "漢",
          annotations: [{index: 2, text: "かん", hasMarkup: false}],
          fallbacks: [{index: 1, text: "(", hasMarkup: false}],
        },
      },
    }
    expect(isMarkStateChangeMessage(message)).toBe(true)

    expectAllRejected(isMarkStateChangeMessage, [
      {...message, detail: {...message.detail, marks: ["strong"]}},
      {...message, detail: {...message.detail, canRemoveMarks: "yes"}},
      {...message, detail: {...message.detail, styles: {"font-weight": "bold"}}},
      {...message, detail: {...message.detail, styles: {color: 123}}},
      {...message, detail: {...message.detail, attributes: {strong: {href: "https://example.test"}}}},
      {...message, detail: {...message.detail, attributes: {a: {onclick: "alert(1)"}}}},
      {...message, detail: {...message.detail, attributes: {a: {href: 42}}}},
      {...message, detail: {...message.detail, link: {...message.detail.link, references: [{href: "#source", label: "Source", data: 42}]}}},
      {...message, detail: {...message.detail, link: {...message.detail.link, references: "invalid"}}},
      {...message, detail: {...message.detail, ruby: {...message.detail.ruby, active: "true"}}},
      {...message, detail: {...message.detail, ruby: {...message.detail.ruby, annotations: [{index: -1, text: "かん", hasMarkup: false}]}}},
      {...message, detail: {...message.detail, ruby: {...message.detail.ruby, fallbacks: [{index: 1, text: 42, hasMarkup: false}]}}},
      {...message, detail: {...message.detail, ruby: {...message.detail.ruby, fallbacks: [{index: 2, text: "(", hasMarkup: false}]}}},
    ])
  })

  it("requires complete presence-user records with integer client ids", () => {
    const message = {
      type: presenceChangeEvent,
      detail: {connectionStatus: "connected", users: [{clientId: 7, name: "Ada", initials: "AL", color: "#336699", lastChange: 123}]},
    }
    expect(isPresenceChangeMessage(message)).toBe(true)
    expect(isPresenceChangeMessage({type: presenceChangeEvent, detail: {users: []}})).toBe(true)

    expectAllRejected(isPresenceChangeMessage, [
      {type: presenceChangeEvent, detail: {users: null}},
      {type: presenceChangeEvent, detail: {users: [null]}},
      {...message, detail: {...message.detail, connectionStatus: "online"}},
      {...message, detail: {users: [{...message.detail.users[0], lastChange: "now"}]}},
      {...message, detail: {users: [{...message.detail.users[0], connectionStatus: "connecting"}]}},
      {...message, detail: {users: [{clientId: 7.5, name: "Ada", initials: "AL", color: "#336699"}]}},
      {...message, detail: {users: [{clientId: 7, name: "Ada", initials: "AL"}]}},
    ])
  })
})


describe("document-head action guard", () => {
  it.each([
    [{type: "setDocumentHeadField", field: "title", value: "Lesson"}, [{field: "unknown"}, {value: 1}]],
    [{type: "addDocumentHeadElement", kind: "meta"}, [{kind: "p"}]],
    [{type: "removeDocumentHeadElement", id: "meta"}, [{id: undefined}]],
    [{type: "moveDocumentHeadElement", id: "meta", direction: "up"}, [{id: 1}, {direction: "left"}]],
    [{type: "moveDocumentHeadElement", id: "meta", direction: "down"}, [{direction: null}]],
    [{type: "setDocumentHeadElementContent", id: "style", value: "body {}"}, [{id: 1}, {value: null}]],
    [{type: "setDocumentHeadElementAttribute", id: "meta", name: "content", value: "Lesson"},
      [{id: 1}, {name: null}, {value: false}, {previousName: 1}]],
    [{type: "setDocumentHeadElementAttribute", id: "meta", name: "property", value: "og:title", previousName: "name"},
      [{previousName: null}]],
    [{type: "removeDocumentHeadElementAttribute", id: "meta", name: "content"}, [{id: 1}, {name: undefined}]],
  ] as const)("accepts valid %j fields and rejects malformed ones", (action, changes) => {
    expect(isDocumentHeadAction(action)).toBe(true)
    expectAllRejected(isDocumentHeadAction, changes.map(change => ({...action, ...change})))
  })

  it("rejects values without a recognized action type", () => {
    expectAllRejected(isDocumentHeadAction, [null, 1, {}, {type: "unknown"}])
  })
})

it("validates caption numbering in document-head actions and bridge state", () => {
  const config = defaultCaptionEnumeration()
  const message = {type: documentHeadStateChangeEvent, detail: {...emptyDocumentHeadState(), captionEnumeration: config}}
  expect(isDocumentHeadStateChangeMessage(message)).toBe(true)
  expect(isDocumentHeadAction({type: "setCaptionEnumeration", value: config})).toBe(true)
  const invalid = {...config, figure: {...config.figure, start: -2}}
  expect(isDocumentHeadStateChangeMessage({...message, detail: {...message.detail, captionEnumeration: invalid}})).toBe(false)
  expect(isDocumentHeadAction({type: "setCaptionEnumeration", value: invalid})).toBe(false)
})


it("validates caption alignment in selection updates", () => {
  const message = {type: selectionChangeEvent, detail: {path: [], captionAlignment: "center"}}
  expect(isSelectionChangeMessage(message)).toBe(true)
  expect(isSelectionChangeMessage({...message, detail: {...message.detail, captionAlignment: "justify"}})).toBe(false)
})

it("validates unavailable insertion identifiers in selection updates", () => {
  const detail = {path: [], unavailableInsertions: ["element:table", "widget:quiz-widget", "user-snippet:quiz"]}
  expect(isSelectionChangeMessage({type: selectionChangeEvent, detail})).toBe(true)
  expect(isSelectionChangeMessage({type: selectionChangeEvent, detail: {...detail, unavailableInsertions: [42]}})).toBe(false)
})

describe("snapshot text-node boundary transport", () => {
  const nodeShape = (node: Node): unknown => [
    node.nodeType,
    node.nodeType === 1 ? (node as Element).localName : node.nodeType === 3 || node.nodeType === 8 ? node.nodeValue : null,
    node.nodeType === 1 ? (node as Element).getAttribute("id") : null,
    Array.from(node.childNodes, nodeShape),
  ]

  const elementPaths = (root: Node) => {
    const paths: Record<string, number[]> = {}
    const visit = (node: Node, path: number[]) => {
      if(node.nodeType === 1) {
        const id = (node as Element).getAttribute("id")
        if(id) paths[id] = path
      }
      Array.from(node.childNodes).forEach((child, index) => visit(child, [...path, index]))
    }
    visit(root, [])
    return paths
  }

  it("round-trips adjacent and empty text nodes at multiple depths", () => {
    const source = document.createElement("div")
    source.innerHTML = '<p id="p">left<!--keep--><b id="b">inner</b>right</p><section id="section"><i id="i"></i></section>'
    const p = source.querySelector("p")!
    const firstText = p.firstChild as Text
    p.insertBefore(document.createTextNode(""), firstText)
    firstText.splitText(2)
    const nested = source.querySelector("b")!
    const nestedText = nested.firstChild as Text
    nestedText.splitText(2)
    nested.appendChild(document.createTextNode(""))
    source.querySelector("i")!.appendChild(document.createTextNode(""))

    const beforeHTML = source.innerHTML
    const originalNodes = Array.from(source.querySelectorAll("*")).flatMap(element => [element, ...Array.from(element.childNodes)])
    const runs = captureSnapshotTextNodeRuns(source)
    expect(runs).toEqual([
      {path: [0, 0], lengths: [0, 2, 2]},
      {path: [0, 4, 0], lengths: [2, 3, 0]},
      {path: [1, 0, 0], lengths: [0]},
    ])
    expect(source.innerHTML).toBe(beforeHTML)
    expect(Array.from(source.querySelectorAll("*")).flatMap(element => [element, ...Array.from(element.childNodes)]))
      .toEqual(originalNodes)

    const parsed = document.createElement("div")
    parsed.innerHTML = source.innerHTML
    restoreSnapshotTextNodeRuns(parsed, runs)
    expect(nodeShape(parsed)).toEqual(nodeShape(source))
    expect(elementPaths(parsed)).toEqual(elementPaths(source))
  })

  it("ignores malformed or stale metadata while restoring valid runs", () => {
    const parsed = document.createElement("div")
    parsed.innerHTML = "<p>abc</p>"
    restoreSnapshotTextNodeRuns(parsed, [
      null,
      {path: "0.0", lengths: [1, 2]},
      {path: [-1, 0], lengths: [1, 2]},
      {path: [0, 0], lengths: [1, -1]},
      {path: [0, 0], lengths: [Number.MAX_SAFE_INTEGER, 1]},
      {path: [0, 0], lengths: []},
      {path: [4, 0], lengths: [1, 2]},
      {path: [0, 0], lengths: [1, 1]},
      {path: [0, 0], lengths: [1, 2]},
      {path: [0, 0, 0], lengths: [0]},
    ])
    const p = parsed.querySelector("p")!
    expect(Array.from(p.childNodes, node => (node as Text).data)).toEqual(["a", "bc"])

    const documentRoot = document.implementation.createHTMLDocument()
    const originalChildren = Array.from(documentRoot.childNodes)
    expect(() => restoreSnapshotTextNodeRuns(documentRoot, [{path: [0], lengths: [0]}])).not.toThrow()
    expect(Array.from(documentRoot.childNodes)).toEqual(originalChildren)
  })
})
