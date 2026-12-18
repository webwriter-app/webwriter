// @vitest-environment happy-dom
import {describe, expect, it} from "vitest"
import {
  formatWidgetDuration,
  isWidgetOptionsState,
  parseWidgetDuration,
  readWidgetOption,
  widgetActionState,
  widgetControls,
  validWidgetOptionValue,
  widgetOptionGroupState,
  widgetOptionState,
} from "./widget-options"

const baseState = () => ({
  path: [0, 1],
  localName: "x-control",
  options: [widgetOptionState("amount", {type: "number"}, 2, "en")],
  actions: [widgetActionState("reset", {}, "en")],
})

describe("widget option metadata", () => {
  it("normalizes groups, control hints, availability, units, and action metadata", () => {
    const option = widgetOptionState("amount", {
      type: "range",
      group: "layout",
      unit: "px",
      steps: [5, 1, 3, 3, Number.NaN, Infinity, "2"],
      hidden: true,
      readOnly: false,
      disabled: {en: "Unavailable", de: "Nicht verfügbar"},
    }, 3, "en")
    const group = widgetOptionGroupState("layout", {
      label: {en: "Layout", de: "Anordnung"},
      description: {en: "Position and size", de: "Position und Größe"},
      open: false,
    }, "en")
    const action = widgetActionState("delete", {
      group: "danger-zone",
      icon: "trash",
      intent: "danger",
      confirm: {en: "Delete this item?", de: "Dieses Element löschen?"},
      hidden: true,
      disabled: {en: "Locked", de: "Gesperrt"},
    }, "en")

    expect(option).toMatchObject({
      group: "layout",
      type: "range",
      unit: "px",
      steps: [1, 3, 5],
      hidden: true,
      disabled: "Unavailable",
    })
    expect(option).not.toHaveProperty("readOnly")
    expect(group).toEqual({
      name: "layout",
      label: "Layout",
      description: "Position and size",
      open: false,
    })
    expect(action).toMatchObject({
      group: "danger-zone",
      icon: "trash",
      intent: "danger",
      confirm: "Delete this item?",
      hidden: true,
      disabled: "Locked",
    })
    expect(action).not.toHaveProperty("busy")
    expect(action).not.toHaveProperty("error")
  })

  it("derives the stored values from each control type and validates direct writes", () => {
    const host = document.createElement("div")
    const accepts = (declaration: object, value: string | number | boolean) =>
      validWidgetOptionValue(widgetOptionState("x", declaration, null, "en"), value, host)
    for(const type of ["checkbox", "switch"]) {
      expect(accepts({type}, false)).toBe(true)
      expect(accepts({type}, "false")).toBe(false)
    }
    for(const type of ["number", "duration", "range"]) {
      expect(accepts({type, step: 0.25}, 1.5)).toBe(true)
      expect(accepts({type, step: 0.25}, 1.3)).toBe(false)
    }
    expect(accepts({type: "range", steps: [-5, 0, 250]}, -5)).toBe(true)
    expect(accepts({type: "range", steps: [-5, 0, 250]}, 250)).toBe(true)
    expect(accepts({type: "range", steps: [-5, 0, 250]}, 100)).toBe(false)
    expect(accepts({type: "range"}, -5)).toBe(false)
    expect(accepts({type: "range"}, 250)).toBe(false)
    expect(accepts({type: "text", minlength: 2}, "x")).toBe(false)
    expect(accepts({type: "text", pattern: "[a-z]+"}, "123")).toBe(false)
    expect(accepts({type: "email"}, "invalid")).toBe(false)
    expect(accepts({type: "email"}, "mail@example.org")).toBe(true)
    for(const type of ["radio", "segmented", "select"]) {
      expect(accepts({type, options: [{value: "a"}]}, "b")).toBe(false)
    }
  })

  it("reads structured attributes without a property and only retains existing unknown tree values", () => {
    const host = document.createElement("x-control")
    host.setAttribute("items", '["saved"]')
    const tree = readWidgetOption(host, "items", {type: "tree", options: [{value: "new"}]}, "en")
    expect(tree.value).toEqual(["saved"])
    expect(validWidgetOptionValue(tree, ["saved", "new"], host)).toBe(true)
    expect(validWidgetOptionValue(tree, ["unknown"], host)).toBe(false)
    expect(readWidgetOption(host, "items", {type: "select", multiple: true}, "en").value).toEqual(["saved"])
    host.setAttribute("items", '{"show":true}')
    expect(readWidgetOption(host, "items", {type: "object"}, "en").value).toEqual({show: true})
    host.setAttribute("items", "[")
    expect(readWidgetOption(host, "items", {type: "array"}, "en").value).toBeNull()
  })

  it("normalizes duration controls and recursive tree choices", () => {
    const duration = widgetOptionState("timeout", {type: "duration"}, 65.25, "en")
    expect(duration.type).toBe("duration")

    const tree = widgetOptionState("location", {
      type: "tree",
      options: [
        {label: {en: "Europe"}, children: [
          {value: "de", label: {en: "Germany"}, description: {en: "Central Europe"}},
          {value: "fr", label: {en: "France"}},
        ]},
        {value: "de", label: "Duplicate Germany"},
      ],
    }, ["de"], "en")

    expect(tree).toMatchObject({
      multiple: true,
      type: "tree",
      tree: [{
        label: "Europe",
        children: [
          {value: "de", label: "Germany", description: "Central Europe"},
          {value: "fr", label: "France"},
        ],
      }],
      choices: [
        {value: "de", label: "Germany", description: "Central Europe"},
        {value: "fr", label: "France"},
      ],
    })
  })

  it("normalizes reference and file action metadata only for supported shapes", () => {
    expect(widgetOptionState("target", {
      type: "reference", selector: "article, section", excludeSelf: true,
    }, "#intro", "en")).toMatchObject({
      type: "reference", selector: "article, section", excludeSelf: true,
    })
    expect(widgetOptionState("target", {type: "reference", selector: 3, excludeSelf: "yes"}, "", "en"))
      .not.toHaveProperty("selector")
    expect(widgetOptionState("target", {type: "reference", selector: 3, excludeSelf: "yes"}, "", "en"))
      .not.toHaveProperty("excludeSelf")
    expect(widgetOptionState("target", {type: "reference", excludeSelf: false}, "", "en").excludeSelf).toBe(false)
    expect(widgetOptionState("choice", {type: "select", multiple: false}, "a", "en")).not.toHaveProperty("multiple")

    expect(widgetActionState("upload", {
      type: "file", accept: "image/*,.pdf", multiple: true,
    }, "en")).toMatchObject({type: "file", accept: "image/*,.pdf", multiple: true})
    expect(widgetActionState("upload", {type: "file", accept: 4, multiple: "yes"}, "en"))
      .toMatchObject({type: "file"})
    expect(widgetActionState("refresh", {type: "button", accept: "image/*"}, "en"))
      .not.toHaveProperty("accept")
  })

  it("formats and parses supported duration forms", () => {
    expect(formatWidgetDuration(0)).toBe("0:00")
    expect(formatWidgetDuration(65.25)).toBe("1:05.25")
    expect(formatWidgetDuration(65.12367)).toBe("1:05.124")
    expect(formatWidgetDuration(59.9998)).toBe("1:00")
    expect(formatWidgetDuration(3661)).toBe("1:01:01")
    expect(formatWidgetDuration(25 * 60 * 60)).toBe("25:00:00")
    expect(parseWidgetDuration("42")).toBe(42)
    expect(parseWidgetDuration("12.5")).toBe(12.5)
    expect(parseWidgetDuration("1:05.25")).toBe(65.25)
    expect(parseWidgetDuration("1:01:01")).toBe(3661)
    expect(parseWidgetDuration("25:00:00")).toBe(25 * 60 * 60)
    expect(parseWidgetDuration("   ")).toBeUndefined()
    expect(parseWidgetDuration("9".repeat(400))).toBeUndefined()
  })

  it("falls through empty widget translations to the base language and default", () => {
    const label = {"de-AT": "", de: "Größe", _: "Size"}
    expect(widgetOptionState("size", {type: "number", label}, 1, "de-AT").label).toBe("Größe")
    expect(widgetOptionState("size", {type: "number", label: {...label, de: ""}}, 1, "de-AT").label).toBe("Size")
  })

  it("does not add optional metadata to simple fields and buttons", () => {
    expect(widgetOptionState("title", {type: "text", label: "Title"}, "Hello", "en")).toEqual({
      name: "title", type: "text", label: "Title", attribute: "title", value: "Hello",
    })
    expect(widgetActionState("refresh", {type: "button"}, "en")).toEqual({type: "button", name: "refresh", label: "Refresh"})
    expect(widgetOptionGroupState("main", {label: "Main"}, "en")).toEqual({name: "main", label: "Main"})

    expect(isWidgetOptionsState({
      path: [], localName: "x-control",
      options: [{name: "title", type: "text", label: "Title", attribute: "title", value: "Hello"}],
      actions: [{type: "button", name: "refresh", label: "Refresh"}],
    })).toBe(true)
  })
})

describe("widget options bridge validation", () => {
  it("accepts normalized metadata and localized choice descriptions", () => {
    const state = baseState()
    state.options[0] = {
      ...widgetOptionState("mode", {
        type: "radio", group: "general", unit: "level", steps: [0, 1],
        hidden: false, disabled: {en: "Read only"},
        options: [{value: "a", label: {en: "Alpha"}, description: {en: "First option"}}],
      }, "a", "en"),
    }
    const normalized = {
      ...state,
      groups: [widgetOptionGroupState("general", {label: "General", open: false}, "en")],
      options: [{...state.options[0], choices: [{value: "a", label: "Alpha", description: "First option"}]}],
      actions: [{
        ...widgetActionState("reset", {group: "general", buttonGroup: "edit"}, "en"), icon: "refresh", intent: "default" as const,
        confirm: "Proceed?", hidden: false, disabled: "Busy",
      }],
    }
    expect(normalized.actions[0].buttonGroup).toBe("edit")
    expect(isWidgetOptionsState(normalized)).toBe(true)
  })

  it.each([
    ["group", {group: 42}],
    ["type", {type: "slider"}],
    ["unit", {unit: {en: "px"}}],
    ["steps", {steps: [1, "2"]}],
    ["hidden", {hidden: "yes"}],
    ["disabled", {disabled: 1}],
    ["readOnly", {readOnly: null}],
    ["disabled text", {disabled: {en: 4}}],
  ])("rejects malformed option metadata (%s)", (_field, metadata) => {
    expect(isWidgetOptionsState({
      ...baseState(),
      options: [{...baseState().options[0], ...metadata}],
    })).toBe(false)
  })

  it.each([
    ["group name", {name: 1, label: "General"}],
    ["group label", {name: "general", label: false}],
    ["group description", {name: "general", label: "General", description: 1}],
    ["group open", {name: "general", label: "General", open: "true"}],
    ["group order", {name: "general", label: "General", order: -1}],
    ["non-integer order", {name: "general", label: "General", order: 0.5}],
  ])("rejects malformed %s metadata", (_field, group) => {
    expect(isWidgetOptionsState({...baseState(), groups: [group]})).toBe(false)
  })

  it.each([
    ["action group", {group: false}],
    ["action button group", {buttonGroup: false}],
    ["action icon", {icon: 3}],
    ["action intent", {intent: "warning"}],
    ["action confirm", {confirm: {en: 5}}],
    ["action hidden", {hidden: "false"}],
    ["action disabled", {disabled: 1}],
    ["action disabled text", {disabled: ""}],
    ["action busy", {busy: "true"}],
    ["action error", {error: {message: "bad"}}],
  ])("rejects malformed %s metadata", (_field, metadata) => {
    expect(isWidgetOptionsState({
      ...baseState(),
      actions: [{...baseState().actions[0], ...metadata}],
    })).toBe(false)
  })

  it("rejects malformed choice descriptions while accepting legacy choices", () => {
    const option = {...baseState().options[0], type: "select", choices: [{value: "a", label: "Alpha"}]}
    expect(isWidgetOptionsState({...baseState(), options: [option]})).toBe(true)
    expect(isWidgetOptionsState({...baseState(), options: [{...option, choices: [{value: "a", label: "Alpha", description: 3}]}]})).toBe(false)
  })

  it("accepts normalized duration, tree, reference, and file action metadata", () => {
    const options = baseState()
    options.options = [
      {name: "timeout", type: "duration", label: "Timeout", attribute: "timeout", value: 12},
      {name: "location", type: "tree", label: "Location", attribute: "location", value: ["de"],
        multiple: true,
        tree: [{label: "Europe", children: [{value: "de", label: "Germany"}]}],
        choices: [{value: "de", label: "Germany"}]},
      {name: "target", type: "reference", label: "Target", attribute: "target", value: "intro",
        selector: "article", excludeSelf: true},
    ]
    options.actions = [{name: "upload", label: "Upload", type: "file", accept: "image/*", multiple: true}]
    expect(isWidgetOptionsState(options)).toBe(true)
  })

  it.each([
    ["duration with invalid step", {type: "duration", step: "bad"}],
    ["tree without multiple values", {type: "tree", multiple: false, tree: []}],
    ["tree node without a value or children", {type: "tree", multiple: true, tree: [{label: "Broken"}]}],
    ["non-finite tree leaf value", {type: "tree", multiple: true, tree: [{value: 3, label: "Broken"}]}],
    ["malformed reference selector", {type: "reference", selector: false}],
    ["malformed reference excludeSelf", {type: "reference", excludeSelf: "yes"}],
  ])("rejects malformed new option metadata (%s)", (_field, metadata) => {
    expect(isWidgetOptionsState({
      ...baseState(),
      options: [{...baseState().options[0], ...metadata}],
    })).toBe(false)
  })

  it.each([
    ["unknown action", {type: "other", accept: "image/*"}],
    ["file filter on button", {type: "button", accept: "image/*"}],
    ["non-string accept", {type: "file", accept: 5}],
    ["non-boolean multiple", {type: "file", multiple: "yes"}],
  ])("rejects malformed file action metadata (%s)", (_field, metadata) => {
    expect(isWidgetOptionsState({
      ...baseState(),
      actions: [{...baseState().actions[0], ...metadata}],
    })).toBe(false)
  })

  it("rejects invalid durations and malformed, cyclic, or oversized trees", () => {
    for(const value of ["-1", "NaN", "Infinity", "1:60", "1:02:60", "1:02:03:04", "1:02."]) {
      expect(parseWidgetDuration(value)).toBeUndefined()
    }
    for(const value of [-1, Number.NaN, Infinity]) {
      expect(formatWidgetDuration(value)).toBe("")
    }

    const cyclic: Record<string, unknown> = {label: "Cycle", children: []}
    ;(cyclic.children as unknown[]).push(cyclic)
    const normalizedCycle = widgetOptionState("tree", {
      type: "tree", multiple: true, options: [cyclic],
    }, [], "en")
    expect(() => JSON.stringify(normalizedCycle)).not.toThrow()
    expect(isWidgetOptionsState({
      ...baseState(), options: [{...baseState().options[0], type: "tree", multiple: true, tree: [cyclic]}],
    })).toBe(false)
    expect(isWidgetOptionsState({
      ...baseState(), options: [{...baseState().options[0], type: "tree", multiple: true, tree: [{value: "a", label: "A", children: []}]}],
    })).toBe(false)
    expect(isWidgetOptionsState({
      ...baseState(), options: [{...baseState().options[0], type: "tree", multiple: true, tree: Array.from({length: 1001}, (_, index) => ({value: String(index), label: `Item ${index}`}))}],
    })).toBe(false)
  })
})

describe("widget declarations", () => {
  it("disables malformed availability and unresolved confirmations without evaluating callbacks", () => {
    const callback = () => { throw new Error("must not run") }
    for(const field of ["hidden", "disabled", "readOnly"]) {
      expect(widgetOptionState("size", {[field]: callback}, 5, "en").disabled).toBe(true)
    }
    for(const field of ["hidden", "disabled", "confirm"]) {
      expect(widgetActionState("reset", {[field]: callback}, "en").disabled).toBe(true)
    }
    for(const confirm of [" ", false, {fr: "Effacer ?"}]) {
      expect(widgetActionState("reset", {confirm}, "en").disabled).toBe(true)
    }
  })

  it("reads flags and text afresh from an instance getter, and fails closed if a getter throws", () => {
    class Plain extends HTMLElement {
      get options() {
        if(this.hasAttribute("broken")) throw new Error("broken")
        return {
          size: {type: "number", readOnly: this.hasAttribute("locked")},
          clear: {type: "button", hidden: !this.hasAttribute("items"), disabled: "Nothing to clear", label: "Clear"},
          keep: {type: "button", hidden: false},
        }
      }
    }
    customElements.define("x-plain-flags", Plain)
    const widget = new Plain()
    expect(widgetControls(widget).buttons.clear).toMatchObject({hidden: true, disabled: "Nothing to clear"})
    widget.setAttribute("items", "")
    widget.setAttribute("locked", "")
    expect(widgetActionState("clear", widgetControls(widget).buttons.clear, "en")).toMatchObject({name: "clear", label: "Clear", disabled: "Nothing to clear"})
    expect(widgetOptionState("size", widgetControls(widget).fields.size, 1, "en")).toMatchObject({readOnly: true})
    widget.setAttribute("broken", "")
    expect(widgetControls(widget).fields).toEqual({})
  })

  it("projects only positive, reflected boolean grants from options and ignores retired declaration members", () => {
    class Plain extends HTMLElement {
      options = {
        regular: {type: "checkbox"},
        allow: {type: "checkbox", permission: true},
        wrongType: {type: "number", permission: true},
        local: {type: "checkbox", permission: true, attribute: false},
        reversed: {type: "checkbox", permission: true, inverted: true},
      }
      get permissions() { throw new Error("unrelated widget property") }
      get actions() { throw new Error("unrelated method list") }
      get optionGroups() { throw new Error("unrelated properties") }
      get dynamicOptions() { throw new Error("retired") }
    }
    customElements.define("x-permission-options", Plain)
    const widget = new Plain()
    expect(widgetControls(widget).permissions).toEqual({allow: widget.options.allow})
    expect(widgetControls(widget).fields).toMatchObject({regular: widget.options.regular})
    expect(Object.keys(widgetControls(widget).fields)).toEqual(["regular"])
  })

  it("reads mixed groups once, routes nested permissions and rejects duplicate names", () => {
    const host = document.createElement("div")
    let reads = 0
    Object.defineProperty(host, "options", {get() {
      reads++
      return {
        first: {type: "button"},
        other: {type: "text"},
        config: {open: false, controls: {
          load: {type: "file", accept: ".csv"},
          other: {type: "button"},
          solve: {type: "switch", permission: true},
          answer: {type: "textarea"},
        }},
        end: {type: "number"},
      }
    }})
    const {fields, buttons, permissions, groups} = widgetControls(host)
    expect(reads).toBe(1)
    expect(Object.keys(fields)).toEqual(["answer", "end"])
    expect(Object.keys(buttons)).toEqual(["first", "load"])
    expect(buttons.load).toMatchObject({group: "config", type: "file", accept: ".csv"})
    expect(Object.keys(permissions)).toEqual(["solve"])
    expect(groups.config).toMatchObject({open: false})
  })
})
