# Share participant data

A widget can keep separate data for each participant or share data with a group or everyone. In a managed session, participants in the same scope can see one another's updates. Authors can select a scope for individual or group work.

![Two participants linked to one shared tally](../../images/widgets/sharing.svg)

Choose **Shared** and **Reading**, then add to the count from either participant. Turn off **Share with everyone** in Editing mode to give each reader a separate count.

<!-- live-example: Participant data scopes -->

```js vanilla
class SharedCounter extends HTMLElement {
  static observedAttributes = ["data-scope", "contenteditable"]
  #observer = new MutationObserver(() => this.render())

  constructor() {
    super()
    const root = this.attachShadow({mode: "open"})
    root.innerHTML = `
      <label><input type="checkbox"> Share with everyone</label>
      <button type="button">Add one</button>
      <output aria-live="polite"></output>
    `
    root.querySelector("input").addEventListener("change", event => {
      this.setAttribute("data-scope", event.currentTarget.checked ? "all" : "individual")
    })
    root.querySelector("button").addEventListener("click", () => {
      const block = this.dataBlock
      if(block) block.textContent = JSON.stringify({count: this.count + 1})
    })
  }

  connectedCallback() {
    this.#observer.observe(this, {childList: true, characterData: true, subtree: true})
    this.render()
  }

  disconnectedCallback() { this.#observer.disconnect() }
  attributeChangedCallback() { this.render() }

  get dataBlock() { return this.querySelector(':scope > script[type="application/json"][slot="data"]') }

  get count() {
    try {
      const {count} = JSON.parse(this.dataBlock?.textContent ?? "{}")
      return Number.isSafeInteger(count) && count >= 0 ? count : 0
    } catch { return 0 }
  }

  render() {
    const root = this.shadowRoot
    const scope = this.getAttribute("data-scope") ?? "individual"
    root.querySelector("label").hidden = !this.isContentEditable
    root.querySelector("input").checked = scope === "all"
    root.querySelector("button").disabled = this.isContentEditable
    root.querySelector("output").textContent = `${this.count} · ${scope}`
  }
}

customElements.define("ww-shared-counter", SharedCounter)
```

```html shared
<ww-shared-counter id="tally" data-scope="all">
  <script type="application/json" slot="data">{"count":0}</script>
</ww-shared-counter>
```

<!-- /live-example -->

Set `sharedData: true` in the [editing configuration](../reference/editing-configuration.md). Add a direct [data block](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/script#embedding_data_in_html) to the authored HTML. A snippet can supply this block.

<!-- library:vanilla -->
Listen for `datapending` and `datachange` on the widget. When the widget connects or replaces the direct data block, dispatch a [bubbling, cancelable](https://developer.mozilla.org/en-US/docs/Web/API/Event/Event) `datarequest` on the current block. The runtime reports the current pending, ready, or error state.

`datapending` also occurs when the scope starts to change. `datachange` shows that the accepted data is ready. Make sure that each event is for the current direct data block. Wait for `datachange` before you write. An early write can be lost.

```js
const block = this.querySelector(':scope > script[slot="data"]')
if(block) {
  const state = JSON.parse(block.textContent)
  const count = typeof state.count === "number" ? state.count : 0
  block.textContent = JSON.stringify({...state, count: count + 1})
}
```

Write from an interaction after the data is ready. Use `datachange` to show accepted local and remote changes. Keep the stored data unchanged when you render it. Use `dataerror` to show an error message.

<!-- /library -->
<!-- library:lit -->
Read `this.widgetRuntime.getSnapshot()` in `render()` for data, readiness and errors. Wait for `dataReady` before writing through `this.data`. `LitElementWw` requests data and schedules updates when the snapshot changes.
<!-- /library -->

When you use the SDK outside a framework, subscribe on connection. The DOM events above still carry data between the editor and the widget. The SDK handles those events and exposes a single snapshot to your code.

```js
import {withWidgetRuntime} from "@webwriter/widget"

class CounterDisplay extends withWidgetRuntime(HTMLElement) {
  #output = this.attachShadow({mode: "open"}).appendChild(document.createElement("output"))
  #unsubscribe

  connectedCallback() {
    super.connectedCallback()
    const render = () => {
      const {data, dataError, dataReady} = this.widgetRuntime.getSnapshot()
      this.#output.textContent = dataError?.message ?? (dataReady ? data ?? "" : "Loading…")
    }
    this.#unsubscribe = this.widgetRuntime.subscribe(render)
    render()
  }

  disconnectedCallback() {
    this.#unsubscribe?.()
    super.disconnectedCallback()
  }
}
```

Set `data-scope` on the widget to choose the default for its response blocks.

| Widget attribute | Who shares an answer |
|---|---|
| Omitted or `data-scope="individual"` | Each participant has a separate answer. |
| `data-scope="group"` | Members of the participant’s server-assigned group. |
| `data-scope="all"` | Everyone in the document. |

An explicit `data-scope` on a script always selects that block’s scope. Otherwise the closest distribution policy controls the block. When there is no policy, the widget’s default applies. An empty attribute is invalid.

When the scope changes, the widget gets the saved data for that scope or the authored defaults. The **Share** control shows group options when the server supplies a participant list. Keep any direct `ww-grouping` processing instruction when you change child nodes.

The [data reference](../reference/data.md) describes the data interface. The [tutorial](../tutorial/04-state.md#share-participant-data) gives a complete example.

## Share a board and keep a private hand

For a two-player activity, set the group size to two. Let the board inherit the group scope and give each player an individual hand. Keep the initial values in the authored HTML empty of secrets.

```html
<ww-card-table id="table-1" data-scope="group">
  <script type="application/json" slot="data">{"moves":{}}</script>
  <script type="application/json" slot="data" data-scope="individual">{"cards":[]}</script>
</ww-card-table>
```

With a managed connection, each player receives the group board and their own hand. Each block loads independently. In a widget that uses `widgetRuntime`, an interaction can read both blocks and save a private choice like this.

```js
function selectCard(runtime, card) {
  const board = runtime.getSnapshot()
  const hand = runtime.getSnapshot("individual")
  if(!board.dataReady || !hand.dataReady) return
  const {participantId, members} = board
  if(!participantId || members?.length !== 2) return
  const seat = members.indexOf(participantId)
  if(seat < 0) return
  const state = JSON.parse(hand.data)
  if(!state.cards.includes(card)) return
  runtime.setData("application/json", JSON.stringify({...state, selected: card}), {"data-scope": "individual"})
  return seat
}
```

When the player reveals a move, write it to `moves[participantId]` on the board using `runtime.setData(type, text)`. With `JsonDataCore`, use one helper for the board and a second with `scope: "individual"` for the hand. Both the scoped snapshot and the helper select a block by its explicit `data-scope` attribute. Declare that block in the markup before writing to it.

For DOM event handlers, check the script in `event.target` and read `participantId` and `members` from `event.detail` on `datachange`. The runtime snapshot includes `participantId`, `members` and `dataBlock`. A group resolver needs distinct participant identities and a roster to assign seats. The default local development identity is the same in every tab.

## Let the live host referee a game

A live session can run the widget's `static referee` method in the teacher's preview. Give the widget a unique ID and set `referee-players` to the number of seats per table. This number is public. The host fills tables in join order, starts each table when it reaches the declared size (1–128) and keeps seats on reconnect.

```html
<ww-duel id="duel" referee-players="2"></ww-duel>
```

For example, the host can deal a hidden number to each player. On a player's turn, only that player can reveal their own number. The learner supplies the intent. The host looks up the number and decides whose turn comes next.

```js
class Duel extends HTMLElement {
  static referee({state, members, participantId, action}) {
    if(!state) {
      const rolls = crypto.getRandomValues(new Uint8Array(members.length))
      return {
        board: {next: 0, revealed: []},
        inboxes: Object.fromEntries(members.map((id, i) => [id, rolls[i]])),
      }
    }
    const {board, inboxes} = state
    if(action !== "reveal" || members[board.next] !== participantId) return
    return {...state, board: {next: board.next + 1, revealed: [...board.revealed, inboxes[participantId]]}}
  }

  constructor() {
    super()
    const button = document.createElement("button")
    button.textContent = "Waiting for players"
    button.disabled = true
    button.onclick = () => this.dispatchEvent(new CustomEvent("gameaction", {bubbles: true, detail: "reveal"}))
    this.attachShadow({mode: "open"}).append(button)
    this.addEventListener("gamestate", ({detail: {board, inbox, members, participantId}}) => {
      button.disabled = members[board.next] !== participantId
      button.textContent = `Your number is ${inbox}. Revealed so far: ${board.revealed.join(", ")}`
    })
  }

  connectedCallback() {
    this.dispatchEvent(new Event("gamerequest", {bubbles: true}))
  }
}

customElements.define("ww-duel", Duel)
```

The first call initializes the table. Later calls receive the current state, the sender ID from the peer connection, and the untrusted action. Every call includes the widget ID, tag, game ID, ordered members, revision and host time in milliseconds. Use `RefereeInput`, `RefereeState` and `GameView` from `@webwriter/widget` for TypeScript.

Return a complete JSON state with `board`, optional `inboxes` keyed by participant ID and optional host-only `secret`. Return nothing to reject a move. The host ignores stale revisions and additional actions while a decision is pending. Each learner gets the board and their own `inbox`. Keep private values out of the light DOM and ordinary data blocks.

The referee requires a live peer session or a same-page test session. Its state stays in the host tab across learner reconnects and document switches. Closing or reloading that tab loses the game. It does not go into replay or recovery.

### Copy a player's view with `structuredClone()`

The host selects the public board and the intended player's inbox before calling [`structuredClone()`](https://developer.mozilla.org/en-US/docs/Web/API/Window/structuredClone). The clone lets a recipient change a local copy independently. The selection of fields and the host's verified participant ID determine what that player can see.

For example, a test of the duel can inspect just the game data for each seat. WebWriter handles delivery.

```js
function playerData({board, inboxes}, participantId) {
  const result = {board}
  if(inboxes && Object.hasOwn(inboxes, participantId)) {
    result.inbox = inboxes[participantId]
  }
  return structuredClone(result)
}
```

Give two players different test values. Check that they see the same public moves, each sees only their own number, and changing one copy leaves the host state unchanged. Review every field of `board`, including nested objects. Keep private answers, contact details and unrevealed values out of the board, authored defaults and exported examples. When embedding another origin, [check the sender](libraries.md#check-postmessage-events-from-a-player) before accepting any data.

<!-- library:lit optional -->
## Read the snapshot in LitElementWw

Read from the current snapshot when you render or handle an interaction. The same code displays the first value, local edits, remote updates, undo and redo. Use `data` to write only from an interaction.

```js
import {LitElementWw} from "@webwriter/lit"
import {html} from "lit"

class WwCounter extends LitElementWw {
  get counter() {
    const {data, dataReady, dataError, editable} = this.widgetRuntime.getSnapshot()
    if(!dataReady || dataError) return {disabled: true, message: dataError?.message ?? "Loading…"}
    try {
      const value = JSON.parse(data || "{}")
      const count = typeof value?.count === "number" ? value.count : 0
      return {value, count, disabled: editable}
    }
    catch { return {disabled: true, message: "Invalid counter data."} }
  }

  increment() {
    const {value, count, disabled} = this.counter
    if(!disabled) this.data = JSON.stringify({...value, count: count + 1})
  }

  render() {
    const {count, disabled, message} = this.counter
    return html`
      <button ?disabled=${disabled} @click=${this.increment}>${count ?? "…"}</button>
      <output>${message}</output>`
  }
}

customElements.define("ww-counter", WwCounter)
```

Export `./widgets/ww-counter`. Set `sharedData: true` in its editing configuration. Specify the initial values in the authored HTML.

```html
<ww-counter data-scope="all">
  <script type="application/json" slot="data">{"count":0}</script>
</ww-counter>
```

Concurrent writes to `count` give one assigned value. In a standalone document with no managed data runtime, the widget uses local authored data. Read `dataBlock` and `dataMode` from the snapshot to identify the block and its scope.
<!-- /library -->
