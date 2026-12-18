import {LitElementWw} from "@webwriter/lit"
import {html, css} from "lit"

class WwGhostDisco extends LitElementWw {
  static properties = {lighting: {type: String, reflect: true}, error: {state: true}}
  options = {
    disco: {
      label: {_: "Disco settings"},
      open: true,
      controls: {
        lighting: {
          type: "select",
          label: {_: "Lighting"},
          options: [
            {value: "moonlight", label: {_: "Moonlight"}},
            {value: "neon", label: {_: "Neon"}},
          ],
        },
        resetLighting: {type: "button", label: {_: "Reset lighting"}, icon: "Restore"},
      },
    },
  }
  static styles = css`
    :host { display: block; max-inline-size: var(--ww-widget-max, 45rem); margin-inline: auto; }
    .stage { box-sizing: border-box; padding: 1rem; border: 1px solid currentColor; border-radius: .75rem; background: #e5edff; color: #172c5a; text-align: center; }
    .stage[data-lighting="neon"] { background: #321952; color: #fcf1ff; }
    .ghost { display: block; margin-block: .75rem; font-size: 2.75rem; line-height: 1.2; }
    .ghost[data-move="float"] { transform: translateY(-.3rem); }
    .ghost[data-move="twirl"] { transform: rotate(24deg); }
    .controls { display: flex; flex-wrap: wrap; justify-content: center; gap: .5rem; }
    .controls[hidden] { display: none; }
    button { font: inherit; padding: .375rem .75rem; }
    button[aria-pressed="true"] { outline: 2px solid currentColor; outline-offset: 2px; }
    output { display: block; margin-block-start: .75rem; }
  `

  constructor() {
    super()
    this.lighting = "moonlight"
    this.error = ""
  }

  updated(changes) {
    if(changes.has("data")) this.error = ""
  }

  get move() {
    try {
      const {move} = JSON.parse(this.data || "{}")
      return move === "float" || move === "twirl" ? move : ""
    }
    catch { return "" }
  }

  choose(move) {
    if(this.editable || !this.dataReady) return
    try {
      const state = JSON.parse(this.data || "{}")
      this.data = JSON.stringify({...state, move})
    }
    catch(error) { this.error = error.message }
  }

  resetLighting() { this.lighting = "moonlight" }

  render() {
    const move = this.move
    const status = move === "float" ? "The ghost floats!" : move === "twirl" ? "The ghost twirls!" : "Pick a dance move."
    const {dataReady: ready, dataError} = this.widgetRuntime.getSnapshot()
    return html`
      <div class="stage" data-lighting="${this.lighting === "neon" ? "neon" : "moonlight"}">
        <slot><p>Join the midnight dance party.</p></slot>
        <span class="ghost" aria-hidden="true" data-move="${move}">👻</span>
        <div class="controls" ?hidden=${this.editable}>
          <button type="button" value="float" aria-pressed=${move === "float"} ?disabled=${!ready} @click=${() => this.choose("float")}>Float</button>
          <button type="button" value="twirl" aria-pressed=${move === "twirl"} ?disabled=${!ready} @click=${() => this.choose("twirl")}>Twirl</button>
        </div>
        <p ?hidden=${!this.editable}>Edit the invitation, then use Preview.</p>
        <output aria-live="polite">${dataError?.message || this.error || (ready ? status : "Loading dance moves…")}</output>
      </div>`
  }
}

if(!customElements.get("ww-ghost-disco")) customElements.define("ww-ghost-disco", WwGhostDisco)
