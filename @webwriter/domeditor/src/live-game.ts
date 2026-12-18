import type {LiveSession} from "./live-session"
import type {GameView, RefereeInput, RefereeState} from "../../widget/index"

export type LiveGame = {widget: string, tag: string, players: number}
export type Referee = (input: RefereeInput) => unknown
export type GameAction = Pick<GameView, "widget" | "game" | "revision"> & {action: unknown}

type Table = {
  game: string
  members: string[]
  revision: number
  state?: RefereeState
  busy?: boolean
}
type Match = {definition: LiveGame, tables: Table[]}

// Use the host's filtered document, never a learner-provided widget snapshot.
export function liveGames(root: Document): LiveGame[] {
  const games: LiveGame[] = []
  for(const host of root.body.querySelectorAll("[referee-players][id]")) {
    if(!host.id || !host.localName.includes("-") || root.getElementById(host.id) !== host) continue
    const size = host.getAttribute("referee-players")!
    if(/^[1-9]\d{0,2}$/.test(size) && Number(size) <= 128) {
      games.push({widget: host.id, tag: host.localName, players: Number(size)})
    }
  }
  return games
}

// Use wire semantics even for same-realm sessions. Reject cyclic, oversized or
// non-JSON inputs before crossing the frame or sending anything to a learner.
export function gameJSON<T>(value: T, limit = 64 * 1024): T | undefined {
  try {
    const text = JSON.stringify(value)
    if(text && text.length <= limit) return JSON.parse(text)
  }
  catch { /* A bad move must not stop other games. */ }
}

/** Per-document tables live only in the host tab, outside the learner-editable
 * timeline. Seat assignments survive peer reconnects and document switches. */
export class LiveGameHost {
  readonly #documents = new Map<string | undefined, Map<string, Match>>()
  #matches?: Map<string, Match>
  #referee?: Referee
  #generation = 0

  constructor(private readonly deliver: (view: GameView) => void) {}

  suspend() {
    this.#generation++
    this.#referee = undefined
    this.#matches = undefined
  }

  clear() {
    this.suspend()
    this.#documents.clear()
  }

  configure(key: string | undefined, games: LiveGame[], referee: Referee) {
    this.suspend()
    this.#referee = referee
    let matches = this.#documents.get(key)
    if(!matches) {
      matches = new Map(games.map(definition => [definition.widget, {definition, tables: []}]))
      this.#documents.set(key, matches)
    }
    this.#matches = matches
    for(const {tables} of matches.values()) for(const table of tables) table.busy = false
  }

  join(id: string) {
    for(const {definition, tables} of this.#matches?.values() ?? []) {
      let table = tables.find(t => t.members.includes(id))
      if(!table) {
        table = tables.find(t => t.members.length < definition.players)
        if(!table) {
          table = {game: crypto.randomUUID(), members: [], revision: 0}
          tables.push(table)
        }
        table.members.push(id)
      }
      if(table.state) this.#send(definition, table, id)
      else if(!table.busy && table.members.length === definition.players) void this.#run(definition, table)
    }
  }

  act(id: string, request: GameAction) {
    const match = this.#matches?.get(request?.widget)
    const table = match?.tables.find(t => t.game === request.game && t.members.includes(id))
    if(!match || !table?.state || table.revision !== request.revision || table.busy) return
    const action = gameJSON(request.action)
    if(action !== undefined) void this.#run(match.definition, table, {participantId: id, action})
  }

  async #run({widget, tag}: LiveGame, table: Table, move?: {participantId: string, action: unknown}) {
    const generation = this.#generation
    table.busy = true
    try {
      const input = structuredClone({widget, tag, game: table.game, members: table.members, revision: table.revision,
        time: Date.now(), state: table.state, ...move})
      const result = await this.#referee!(input)
      if(this.#generation !== generation) return
      const next = gameJSON(result, 1024 * 1024) as RefereeState | undefined
      if(!next || typeof next !== "object" || !Object.hasOwn(next, "board")) return
      table.state = next
      table.revision++
      for(const id of table.members) this.#send({widget}, table, id)
    }
    catch { /* A failed referee never commits a partial move. */ }
    finally { if(this.#generation === generation) table.busy = false }
  }

  #send({widget}: Pick<LiveGame, "widget">, table: Table, participantId: string) {
    const {board, inboxes} = table.state!
    // Explicit projection. Do not spread secrets or the full inbox map.
    this.deliver(structuredClone({widget, game: table.game, participantId, revision: table.revision,
      members: table.members, board, ...(inboxes && Object.hasOwn(inboxes, participantId) ? {inbox: inboxes[participantId]} : {})}))
  }
}

export async function runWidgetReferee(registry: CustomElementRegistry, input: RefereeInput) {
  await registry.whenDefined(input.tag)
  const ctor = registry.get(input.tag) as (CustomElementConstructor & {referee?: Referee}) | undefined
  return ctor?.referee?.(input)
}

/** The widget may upgrade after its first view arrives. Let it request a replay
 * without exposing the private view as an attribute or serialized data block. */
export function connectGameWidgets(session: LiveSession, root: Document) {
  const key = session.documentKey
  const deliver = (view: GameView) => {
    if(session.documentKey !== key) return
    const widget = root.getElementById(view.widget)
    const Event = root.defaultView!.CustomEvent
    widget?.dispatchEvent(new Event("gamestate", {detail: view}))
  }
  const receive = (event: Event) => {
    if(session.documentKey !== key) return
    const widget = event.target as Element
    if(!widget?.id || root.getElementById(widget.id) !== widget) return
    const view = session.gameView(widget.id)
    if(!view) return
    if(event.type === "gamerequest") deliver(view)
    else session.sendGameAction(widget.id, (event as CustomEvent).detail)
  }
  root.addEventListener("gamerequest", receive)
  root.addEventListener("gameaction", receive)
  const unsubscribe = session.onGameView(deliver)
  return () => {
    unsubscribe()
    root.removeEventListener("gamerequest", receive)
    root.removeEventListener("gameaction", receive)
  }
}
