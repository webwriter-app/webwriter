import {LitElementWw, widgetInternals} from "@webwriter/lit"
import {html, css} from "lit"

export class WwQuiz extends LitElementWw {
  static formAssociated = true
  static properties = {
    answer: {type: String, reflect: true},
    required: {type: Boolean, reflect: true},
    formDisabled: {state: true},
    feedbackOnSubmit: {type: Boolean, attribute: "feedback-on-submit"},
    submitted: {type: Boolean},
    error: {state: true},
  }
  get options() {
    return {
      answer: {
        type: "select",
        label: {_: "Correct answer"},
        options: [
          {value: "true", label: {_: "True"}},
          {value: "false", label: {_: "False"}},
        ],
      },
      resetAnswer: {type: "button", label: {_: "Reset correct answer"}},
    }
  }
  static styles = css`
    :host {
      display: block;
      box-sizing: border-box;
      max-inline-size: var(--ww-widget-max, var(--ww-prose-max, 45rem));
      min-inline-size: 0;
      margin-inline: auto;
      padding: 1rem;
      border: 1px solid #cbd5e1;
      border-radius: .5rem;
      background: white;
      color: #1f2937;
      container-type: inline-size;
      overflow-wrap: anywhere;
    }
    .controls { display: flex; flex-wrap: wrap; gap: .5rem; }
    .controls[hidden] { display: none; }
    button { font: inherit; padding: .5rem .9rem; max-inline-size: 100%; }
    button:focus-visible { outline: 2px solid #2563eb; outline-offset: 2px; }
    output { display: block; min-block-size: 1.5em; margin-block-start: .75rem; }
  `
  #lastChoice

  constructor() {
    super()
    if(this.attachInternals) this.internals = widgetInternals(this)
    this.answer = "false"
    this.error = ""
  }

  get formValue() { return this.dataReady ? this.choice || null : null }

  updated(changes) {
    if(changes.has("data")) {
      this.error = ""
      if(this.dataReady) {
        const choice = this.choice
        if(this.#lastChoice !== undefined && this.#lastChoice !== choice) this.removeAttribute("submitted")
        this.#lastChoice = choice
      }
    }
    this.updateFormState()
  }

  updateFormState() {
    const value = this.formValue
    this.internals?.setFormValue(value)
    if(this.required && !value) {
      const anchor = this.shadowRoot?.querySelector("button") ?? undefined
      this.internals?.setValidity({valueMissing: true}, "Choose an answer.", anchor)
    }
    else this.internals?.setValidity({})
  }

  get choice() {
    try {
      const value = JSON.parse(this.data || "{}").choice
      return value === "true" || value === "false" ? value : ""
    }
    catch { return "" }
  }

  choose(value) {
    if(this.editable || this.formDisabled || !this.dataReady) return
    try {
      const state = JSON.parse(this.data || "{}")
      const previousChoice = this.choice
      this.data = JSON.stringify({...state, choice: value})
      if(value !== previousChoice) this.removeAttribute("submitted")
      this.updateFormState()
    }
    catch(error) {
      this.error = error.message
    }
  }

  resetAnswer() { this.answer = "false" }

  reportValidity() { return this.internals?.reportValidity() ?? true }
  formDisabledCallback(disabled) { this.formDisabled = disabled }

  render() {
    const editing = this.editable
    const {dataReady: ready, dataError} = this.widgetRuntime.getSnapshot()
    const choice = this.choice
    const showFeedback = choice && (!this.feedbackOnSubmit || this.submitted)
    const result = dataError?.message || this.error || (!ready ? "Loading answers…" : showFeedback ? (choice === this.answer ? "Correct!" : "Try again.") : "")
    return html`
      <slot><p>Add a question.</p></slot>
      <div class="controls" ?hidden=${editing}>
        <button type="button" value="true" aria-pressed=${this.choice === "true"} ?disabled=${!ready || this.formDisabled} @click=${() => this.choose("true")}>True</button>
        <button type="button" value="false" aria-pressed=${this.choice === "false"} ?disabled=${!ready || this.formDisabled} @click=${() => this.choose("false")}>False</button>
      </div>
      <p class="author-hint" ?hidden=${!editing}>Edit the question and correct answer, then use Preview.</p>
      <output aria-live="polite">${result}</output>`
  }
}

if(!customElements.get("ww-quiz")) customElements.define("ww-quiz", WwQuiz)
