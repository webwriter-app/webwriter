import {setTimeout as delay} from "node:timers/promises"
import {connectDevToolsPipe} from "./chromium-devtools.mjs"

export const selectionInputChecks = new Map([
  ["trusted mouse selection survives a held press, Escape and a late move", checkMouse],
  ["native composition replaces a private cell selection in one undo step", checkComposition],
  ["reader Edit keeps authoring input inside permission boundaries", checkReaderInput],
])

// dispatchEvent() cannot start a real text transfer or extend the native
// selection after capture is released. Send input to this run's tab only.
export async function checkSelectionInput(browser, url, names) {
  const pipe = connectDevToolsPipe(browser)
  try {
    const {targetInfos} = await pipe.call("Target.getTargets")
    const page = targetInfos.find(target => target.type === "page" && target.url === url)
    if(!page) throw new Error("Missing browser smoke tab")
    const {sessionId} = await pipe.call("Target.attachToTarget", {targetId: page.targetId, flatten: true})
    const send = (method, params) => pipe.call(method, params, sessionId)
    const evaluate = async expression => {
      const {result, exceptionDetails} = await send("Runtime.evaluate", {expression, awaitPromise: true, returnByValue: true})
      if(exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
      return result.value
    }
    const results = []
    for(const name of names) {
      process.stdout.write(`Running: ${name}\n`)
      try {
        await selectionInputChecks.get(name)(send, evaluate)
        results.push({name})
      }
      catch(error) { results.push({name, error: String(error)}) }
    }
    return results
  }
  finally { pipe.close() }
}

async function checkMouse(send, evaluate) {
  const mouse = (type, {clientX: x, clientY: y}, held) => send("Input.dispatchMouseEvent", {
    type, x, y, button: held || type === "mouseReleased" ? "left" : "none",
    buttons: held ? 1 : 0, clickCount: type === "mouseMoved" ? 0 : 1,
  })
  const move = async (from, to) => {
    for(let i = 1; i <= 7; i++) await mouse("mouseMoved", {
      clientX: from.clientX + (to.clientX - from.clientX) * i / 7,
      clientY: from.clientY + (to.clientY - from.clientY) * i / 7,
    }, true)
  }
  const [start, end, reverse] = await evaluate(`import("/tests/selection-gestures.ts").then(async module => {
    window.replay = await module.mouseSelectionReplay()
    return window.replay.points
  })`)
  try {
    await mouse("mouseMoved", start, false)
    await mouse("mousePressed", start, true)
    // This duration is part of the gesture. A quick press can bypass
    // Chromium's native drag threshold, concealing the regression.
    await delay(250)
    await move(start, end)
    await evaluate("replay.check(true)")
    for(const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", {type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27})
    await move(end, reverse)
    await evaluate("replay.check(false)")
    await mouse("mouseReleased", reverse, false)
    await evaluate("replay.check(false)")
    await send("Input.insertText", {text: "X"})
    await evaluate("replay.checkEdit()")
  }
  finally { await evaluate("replay.destroy(); delete window.replay") }
}

async function checkComposition(send, evaluate) {
  await evaluate(`import("/tests/selection-gestures.ts").then(async module => {
    window.replay = await module.compositionReplay()
  })`)
  try {
    for(const text of ["h", "ひ", "秘密"]) {
      await send("Input.imeSetComposition", {text, selectionStart: text.length, selectionEnd: text.length})
      await evaluate(`replay.check(${JSON.stringify(text)})`)
      // The user can spend longer choosing a candidate than the normal
      // typing history window. Undo should still restore the original cell.
      if(text === "ひ") await delay(700)
    }
    await send("Input.insertText", {text: "秘密"})
    await evaluate('replay.check("秘密"); replay.history("秘密")')
  }
  finally { await evaluate("replay.destroy(); delete window.replay") }
}

async function checkReaderInput(send, evaluate) {
  const press = async ({clientX: x, clientY: y}, button = "left") => {
    for(const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
      await send("Input.dispatchMouseEvent", {type, x, y, button: type === "mouseMoved" ? "none" : button,
        buttons: type === "mousePressed" ? (button === "middle" ? 4 : 1) : 0, clickCount: type === "mouseMoved" ? 0 : 1})
    }
  }
  const key = async (key, windowsVirtualKeyCode, modifiers = 0) => {
    for(const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", {type, key, code: key, windowsVirtualKeyCode, modifiers,
      ...(key === "Enter" && type === "keyDown" ? {text: "\r"} : {})})
  }
  const author = new Map()
  for(const mode of ["author", "reader", "local", "locked"]) {
    await evaluate(`import("/tests/reader-editing.ts").then(async module => {
      window.replay = await module.readerInputReplay("${mode}")
    })`)
    try {
      for(const [selector, container, edit] of [
        ["p", "p", "soft"], ["h2", "h2", "soft"], ["li", "ul", "split"], ["td", "table", "split"],
        ["summary", "details"], ["figcaption", "figure"], ["blockquote", "blockquote"], ["mi", "math"], ["#locked", "#locked"],
      ]) {
        if(mode === "author" && selector === "#locked") continue
        const result = (changed = false) => evaluate(`replay.result("${container}", ${changed})`)
        const before = await result()
        await press(await evaluate(`replay.point("${selector}")`))
        if(selector === "mi") await evaluate("replay.checkFormulaCapture()")
        if(mode === "local" && selector === "h2") {
          await key("ArrowLeft", 37)
          await key("ArrowLeft", 37)
          await key("Backspace", 8)
          await key("ArrowRight", 39)
          await key("ArrowRight", 39)
        }
        if(edit) await key("Enter", 13, edit === "soft" ? 8 : 0)
        await send("Input.insertText", {text: "Z"})
        const after = await result(selector !== "mi")
        if(selector === "mi") {
          // Hiding the keyboard frees the last line without releasing capture.
          const close = await evaluate("replay.checkFormulaCapture()")
          if(close) {
            await press(close)
            await evaluate("replay.checkFormulaCapture(false)")
          }
        }
        if(mode === "author") {
          if(!after.includes("Z") || edit === "soft" && !after.includes("<br>")) throw new Error("Missing author edit in " + selector)
          author.set(selector, after)
        }
        else {
          const expected = mode === "locked" || selector === "#locked" ? before : author.get(selector)
          if(after !== expected) throw new Error(`${mode} ${selector}: expected ${expected}, got ${after}`)
        }
        if(selector === "p" && (mode === "local" || mode === "reader")) {
          await key("F10", 121, 1)
          await result(true)
          await key("ArrowUp", 38, 9)
          await key("F10", 121, 1)
          await evaluate('replay.control("header button[aria-expanded=true]:focus")')
          await key("Tab", 9)
          await evaluate('replay.control("element-style-editor:focus-within")')
          await press(await evaluate('replay.control("ribbon-drawer[label=Style]", ".options-row button")'))
          const advanced = "element-style-editor[slot=more][orientation=vertical]"
          await press(await evaluate(`replay.control("${advanced}", "[data-property=width] style-combobox", "input")`))
          await send("Input.insertText", {text: "180"})
          await key("Tab", 9)
          await evaluate(`replay.control("${advanced}", "[data-property=height] style-combobox:focus-within")`)
          if(await evaluate('document.querySelector("p").style.width') !== "180px") throw new Error(mode + " did not commit width")
          // The first Escape dismisses the combobox suggestions.
          await key("Escape", 27)
          await press(await evaluate('replay.control("button.reset")'))
          if(await evaluate('document.querySelector("p").style.width')) throw new Error(mode + " did not reset width")
          await key("Escape", 27)
          await evaluate('replay.control("header button[aria-expanded=false]")')
          await send("Input.insertText", {text: "N"})
          if(await result() !== after) throw new Error(mode + " typing replaced a selected element without Delete")
          await key("ArrowRight", 39)
          if(await result(true) !== after) throw new Error(mode + " keyboard navigation changed the paragraph")
        }
        if(selector === "blockquote" && (mode === "local" || mode === "reader")) {
          await press(await evaluate('replay.point("blockquote")'), "middle")
          await press(await evaluate('replay.control("header button")'))
          await press(await evaluate('replay.control("input[inputmode=url]")'))
          await send("Input.insertText", {text: "example.org"})
          await key("Tab", 9)
          await key("Escape", 27)
          const cite = await evaluate('document.querySelector("blockquote").getAttribute("cite")')
          if(cite !== "https://example.org" || await result() !== after) throw new Error(mode + " citation input edited the wrong content")
        }
      }
      if(mode === "reader" || mode === "local") {
        await press(await evaluate('replay.point("picture")'))
        await evaluate("replay.checkPicture(true)")
        // Arm the editable paragraph's edge immediately above a protected control.
        const {clientX: x, clientY: y} = await evaluate('replay.point("#adjacent", "nearest")')
        await send("Input.dispatchMouseEvent", {type: "mouseMoved", x, y})
        await press(await evaluate('replay.point("#locked input", "nearest")'))
        await evaluate("replay.checkPicture(false)")
      }
    }
    finally { await evaluate("replay.destroy(); delete window.replay") }
  }
}
