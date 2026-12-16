// @vitest-environment happy-dom
import {execFileSync} from "node:child_process"
import {mkdtempSync, readFileSync, rmSync} from "node:fs"
import {createRequire} from "node:module"
import {tmpdir} from "node:os"
import {join} from "node:path"
import {expect, it, vi} from "vitest"
import {createSelectionHarness} from "./features/selection.test-utils"
import {$} from "./utility"

type Step = {
  "mbt::actionTaken": string
  "mbt::nondetPicks": {i: {value: number}, kind: {value: string}, r: {value: number}, ok: {value: boolean}}
  s: {choice: number, owner: string, locked: boolean, pending: number[], applied: number[]}
}

// Use Quint's local TypeScript simulator in the normal unit job. Each
// trace contains the actual choices and the oracle's state after each step.
function traces(): Step[][] {
  // This seed covers both winners with equal and different original groups,
  // as well as a stale response and a rejected promise for each command.
  const count = 24
  const directory = mkdtempSync(join(tmpdir(), "webwriter-clipboard-"))
  try {
    const cli = createRequire(import.meta.url).resolve("@informalsystems/quint/dist/src/cli.js")
    execFileSync(process.execPath, [cli, "run", "formal/SelectionClipboard.qnt",
      "--backend=typescript", "--mbt", "--seed=10916111", "--max-steps=24",
      "--max-samples=" + count, "--n-traces=" + count, "--verbosity=0",
      "--out-itf=" + join(directory, "{seq}.itf.json")])
    return Array.from({length: count}, (_, i) =>
      JSON.parse(readFileSync(join(directory, i + ".itf.json"), "utf8"), (_, value) =>
        value?.["#bigint"] !== undefined ? Number(value["#bigint"]) : value?.["#set"] ?? value).states)
  }
  finally { rmSync(directory, {force: true, recursive: true}) }
}

function deferred() {
  let finish!: (ok: boolean) => void
  const ready = new Promise<boolean>(resolve => { finish = resolve })
  return {ready, finish}
}

it("replays Quint clipboard completions against a live canvas selection", {timeout: 30000}, async () => {
  const {setup, teardown} = createSelectionHarness(vi)
  const {editor, feature} = setup()
  const operation = editor.features.manipulation
  const write = vi.spyOn(navigator.clipboard, "write")
  const read = vi.spyOn(navigator.clipboard, "read")
  const lock = {}
  const outcomes = [new Set<string>(), new Set<string>()]
  const selection = () => [$.anchor, $.anchorOffset, $.focus, $.focusOffset,
    feature.selectedSectionElement, ...$.selectedElements]
  try {
    expect(editor.setDocumentLayout("canvas", "document")).toBe(true)
    for(const [index, [start, ...steps]] of traces().entries()) {
      $.clearLayoutRanges()
      feature.clearElementTargets()
      document.getSelection()!.removeAllRanges()
      document.body.innerHTML = "<p>A</p><blockquote><p>Gap</p></blockquote><p>B</p><p>B</p>"
      const [primary, section, ...items] = Array.from(document.body.children)
      editor.doc.syncFromDOM()
      const choose = (s: Step["s"]) => {
        feature.clearSelectedSection()
        $.selectElements([primary, items[s.choice - 1]])
        if(s.owner === "section") expect(feature.selectSectionElement(section)).toBe(true)
      }

      // Request 1 cuts the original group. Request 2 pastes into either
      // that group or a different group that serializes identically.
      const gates = [deferred(), deferred()]
      const denied = new Error("clipboard rejected")
      write.mockImplementationOnce(async () => { if(!await gates[0].ready) throw denied })
      read.mockImplementationOnce(async () => {
        if(!await gates[1].ready) throw denied
        return [new ClipboardItem({"text/plain": "Z"})]
      })
      choose({ ...start.s, choice: 1 })
      const cut = operation.cut()
      choose(start.s)
      const paste = operation.paste()
      const commands = [cut, paste]
      try {
        expect(write).toHaveBeenCalledTimes(index + 1)
        expect(read).toHaveBeenCalledTimes(index + 1)
        for(const [step, state] of steps.entries()) {
          const s = state.s, picks = state["mbt::nondetPicks"]
          const message = `trace ${index}, step ${step + 1} (${state["mbt::actionTaken"]})`
          switch(state["mbt::actionTaken"]) {
            case "restart": operation.disable(); operation.enable(); break
            case "reselect": choose(s); break
            case "lock":
              if(s.locked) editor.lockEditing(lock, {keepEditingMode: true})
              else editor.unlockEditing(lock)
              break
            case "change": {
              const i = picks.i.value - 1
              const item = items[i]
              if(picks.kind.value === "edited") (item.firstChild as Text).appendData("!")
              else {
                items[i] = item.cloneNode(true) as Element
                item.replaceWith(items[i])
                if(s.owner !== "caret" && i === s.choice - 1) choose(s)
              }
              break
            }
            case "respond": {
              const r = picks.r.value
              const before = document.body.innerHTML, target = selection()
              const applied = s.applied.includes(r)
              gates[r - 1].finish(picks.ok.value)
              if(picks.ok.value) expect(await commands[r - 1], message).toBe(applied)
              else await expect(commands[r - 1], message).rejects.toBe(denied)
              if(!applied) {
                outcomes[r - 1].add(picks.ok.value ? "stale" : "rejected")
                expect(document.body.innerHTML, message).toBe(before)
                const current = selection()
                expect(current.length === target.length && current.every((v, i) => v === target[i]), message).toBe(true)
              }
              else {
                outcomes[r - 1].add(start.s.choice === 1 ? "same group" : "different groups")
                expect($.isEmpty, message).toBe(true)
                expect(section.isConnected, message).toBe(true)
                expect(items[2 - s.choice].isConnected, message).toBe(true)
                expect(document.body.textContent?.includes("Z"), message).toBe(r === 2)
                expect(primary.isConnected || items[s.choice - 1].isConnected, message).toBe(false)
              }
              break
            }
            default: throw new Error(message)
          }
          if(!s.pending.length) break
        }
        expect(steps.at(-1)!.s.pending, `trace ${index}`).toEqual([])
      }
      finally {
        gates.forEach(gate => gate.finish(false))
        await Promise.allSettled(commands)
        editor.unlockEditing(lock)
      }
    }
    const expected = new Set(["same group", "different groups", "stale", "rejected"])
    expect(outcomes[0], "cut").toEqual(expected)
    expect(outcomes[1], "paste").toEqual(expected)
  }
  finally { $.clearLayoutRanges(); teardown() }
})
