import type {DOMEditor} from "../src/domeditor"

const assert = (condition: unknown, message: string) => { if(!condition) throw new Error(message) }

/** The editor can write options on either kind of shadow host without touching its private UI. */
export async function checkWidgetOptions(editor: DOMEditor, fixture: HTMLElement) {
  const tagName = "native-drawer-widget"
  class DrawerWidget extends HTMLElement {
    options = {
      schedule: {open: false, controls: {
        date: {type: "date", min: "2026-01-01", max: "2026-12-31"},
        reset: {type: "button"},
        email: {type: "email", pattern: ".+@example[.]org"},
      }},
      allowHints: {type: "checkbox", attribute: "allow-hints", permission: true},
    }

    reset() { this.removeAttribute("date") }
  }
  customElements.define(tagName, DrawerWidget)
  editor.schema.extendWidgets([{tagName}])
  for(const mode of ["open", "closed"] as const) {
    const host = document.createElement(tagName)
    const shadow = host.attachShadow({mode})
    shadow.innerHTML = '<button part="options">Settings</button><slot></slot>'
    const button = shadow.querySelector("button")!
    fixture.append(host)
    try {
      editor.features.widget.refresh()
      editor.features.selection.captureElement(host)
      const feature = editor.features.widget
      const state = feature.getOptionsState([host])!
      assert(state.groups?.[0].open === false, "Lost the group's initial disclosure state")
      assert(state.options[0].order! < state.actions[0].order! && state.actions[0].order! < state.options[1].order!,
        "The nested button lost its place between the fields")
      assert(feature.getPermissions(host)[0]?.name === "allowHints", "Permission missing from Edit")
      assert(!button.hasAttribute("popover") && getComputedStyle(button).display !== "none", "The host changed a shadow part")
      assert(!feature.setOption(host, "date", "2026-02-29"), "Accepted an invalid date")
      assert(!feature.setOption(host, "date", "2027-01-01"), "Accepted a date past max")
      assert(feature.setOption(host, "date", "2026-02-28"), "Rejected a valid date")
      assert(!feature.setOption(host, "email", "a@invalid.org"), "Ignored an email pattern")
      assert(feature.setOption(host, "email", "a@example.org"), "Rejected a valid email address")
      await feature.runAction(host, "reset")
      assert(!host.hasAttribute("date") && host.getAttribute("email") === "a@example.org", "Wrong reset target")
    }
    finally { host.remove() }
  }
}
