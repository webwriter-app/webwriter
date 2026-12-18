// @vitest-environment happy-dom
import {expect, it, vi} from "vitest"
import {connectGameWidgets, liveGames, LiveGameHost} from "./live-game"
import {LiveSession} from "./live-session"
import {LivePreview} from "./live-preview"

const games = [{widget: "table", tag: "x-table", players: 2}]

it("routes actions and late requests through the widget without capturing private properties", async () => {
  document.body.innerHTML = `<x-table id="table" referee-players="2"></x-table>
    <x-table id="bad" referee-players="-1"></x-table>
    <x-table id="large" referee-players="129"></x-table>
    <x-table id="invalid" referee-players="1.5"></x-table>
    <div id="native" referee-players="2"></div>`
  expect(liveGames(document)).toEqual(games)
  const host = new LiveSession({id: "table", role: "host"})
  const ada = new LiveSession({id: host.id, role: "learner", learner: {id: "ada", name: "Ada", color: "#123"}})
  const lin = new LiveSession({id: host.id, role: "learner", learner: {id: "lin", name: "Lin", color: "#123"}})
  const widget = document.getElementById("table")!
  host.configureGames(games, ({state, participantId, action}) => state
    ? {...state, board: {participantId, action}} : {board: {}, inboxes: {ada: "private hand"}})
  const disconnect = connectGameWidgets(ada, document)
  try {
    await Promise.resolve()
    const receive = vi.fn()
    widget.addEventListener("gamestate", receive)
    widget.dispatchEvent(new Event("gamerequest", {bubbles: true}))
    expect(receive.mock.calls[0][0].detail.inbox).toBe("private hand")
    Object.assign(widget, {hand: "private hand"})
    widget.dispatchEvent(new CustomEvent("gameaction", {bubbles: true, detail: "pass"}))
    await Promise.resolve()
    expect(lin.gameView("table")?.board).toEqual({participantId: "ada", action: "pass"})
    expect(receive).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(new LivePreview().captureWidgetStates(document))).not.toContain("private hand")
    disconnect()
    widget.dispatchEvent(new Event("gamerequest", {bubbles: true}))
    expect(receive).toHaveBeenCalledTimes(2)
  }
  finally { disconnect(); host.destroy(); ada.destroy(); lin.destroy(); document.body.replaceChildren() }
})

it("keeps tables separate and discards late results after a document switch", async () => {
  const deliver = vi.fn()
  const host = new LiveGameHost(deliver)
  let finish!: (value: unknown) => void
  const referee = vi.fn(({state, members}) => state
    ? new Promise(resolve => { finish = resolve }) : {board: members})
  host.configure("first", games, referee)
  for(const id of ["a", "b", "c", "d"]) host.join(id)
  await Promise.resolve()
  expect(deliver).toHaveBeenCalledTimes(4)
  const first = deliver.mock.calls[0][0]
  expect(first.members).toEqual(["a", "b"])
  expect(deliver.mock.calls[2][0].members).toEqual(["c", "d"])
  host.act("c", {...first, action: 1})
  host.act("a", {...first, action: "x".repeat(65537)})
  expect(referee).toHaveBeenCalledTimes(2)
  host.act("a", {...first, action: 1})
  host.act("a", {...first, action: 1})
  expect(referee).toHaveBeenCalledTimes(3)
  host.suspend()
  finish({board: "late"})
  await Promise.resolve()
  host.configure("first", games, referee)
  host.join("a")
  expect(deliver).toHaveBeenCalledTimes(5)
  expect(deliver.mock.calls.at(-1)![0]).toEqual(first)
})
