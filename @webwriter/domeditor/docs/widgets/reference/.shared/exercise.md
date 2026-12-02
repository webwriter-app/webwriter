### Exercise

<!-- library:lit -->
Exercise holds the part of a question that is the same in every exercise: the submission through a form, the `submitted` lock, the Check, Reset, and Show solution actions, the feedback mode, and the spoken summary. The widget keeps reading the response, grading, and rendering.

Import `Exercise`, `exerciseProperties`, `exerciseOptions`, `scoreOf`, `firstOrder`, `exerciseAggregate`, and `obfuscated` from `@webwriter/lit/exercise`. The class needs `static formAssociated = true`. Spread `exerciseProperties` into `static properties` and `exerciseOptions` into `static options`. They add the attributes `feedback`, `required`, and `submitted` and the drawer entries for the first two. [Aggregated view](aggregated-view.md) describes `static aggregate`, which `exerciseAggregate` builds.

| Option | Meaning |
|---|---|
| `response()` | The reader's response, or undefined until the reader has answered. |
| `respond(response)` | Stores the response, or clears it with undefined. It runs inside an undo step, so it writes at once, as `jsonData` does. |
| `solution()` | The authored solution, or undefined if there is none yet. |
| `record(solution)` | Stores the solution that an author enters. Without it `answer()` does nothing in edit mode. |
| `score(response, solution)` | Grades the response. It returns at least `{correct, total}`. `scoreOf(marks)` builds one. |
| `showSolution` | The name of the permission that lets a reader see the solution. It adds the `showSolution` action. |
| `anchor()` | The element that the browser points at when it reports a missing response. |
| `serialize(response)` | The form value. The default is a string as it is and anything else as JSON. |
| `announce`, `messages`, `rendered` | Speak the summary (default true), replace texts, and wait for the render. |

The controller has `editing`, `locked`, `mode`, `result`, `summary`, `revealed`, `text`, `seed`, `internals`, `available(name)`, `check()`, `reset()`, `showSolution(show?)`, `respond(response)`, and `answer(value)`. The widget declares the helper's actions with `get actions() { return this.#exercise.actions }` and has a method for each action. It forwards the platform's form callbacks.

```ts
import {LitElementWw} from "@webwriter/lit"
import {jsonData} from "@webwriter/lit/data"
import {Exercise, exerciseOptions, exerciseProperties, obfuscated, scoreOf} from "@webwriter/lit/exercise"
import {html, nothing} from "lit"

class WwQuestion extends LitElementWw {
  static formAssociated = true

  static properties = {
    ...exerciseProperties,
    solution: {converter: obfuscated, reflect: true},
  }

  static options = {...exerciseOptions}

  declare solution: string | undefined

  #data = jsonData<{choice?: string}>(this, {defaults: {}})
  #exercise = new Exercise<string>(this, {
    response: () => this.#data.get().choice,
    respond: choice => this.#data.set({choice}),
    solution: () => this.solution,
    record: id => (this.solution = id),
    score: (choice, solution) => scoreOf([choice === solution]),
    anchor: () => this.renderRoot.querySelector("input"),
  })

  get actions() {
    return this.#exercise.actions
  }

  check() {
    this.#exercise.check()
  }

  reset() {
    this.#exercise.reset()
  }

  formResetCallback() {
    this.#exercise.formReset()
  }

  formDisabledCallback(disabled: boolean) {
    this.#exercise.formDisabled(disabled)
  }

  formStateRestoreCallback(state: unknown, mode: string) {
    this.#exercise.formStateRestore(state, mode)
  }

  render() {
    const {editing, locked, summary} = this.#exercise
    const ticked = editing ? this.solution : this.#data.get().choice
    return html`
      ${[...this.querySelectorAll<HTMLDataElement>(":scope > data")].map(
        choice => html`
          <label>
            <input type="radio" name="choice" .checked=${ticked === choice.value} ?disabled=${locked} @change=${() => this.#exercise.answer(choice.value)} />
            ${choice.textContent}
          </label>
        `,
      )}
      ${editing ? nothing : html`<button ?disabled=${!this.#exercise.available("check")} @click=${this.check}>${this.#exercise.text.check}</button>`}
      <output>${summary}</output>
    `
  }
}

customElements.define("ww-question", WwQuestion)
```

The author writes the choices as `<data>` children and ticks the correct one in edit mode.

```html
<ww-question>
  <data value="a">Mercury</data>
  <data value="b">Venus</data>
</ww-question>
```

- In edit mode `answer(value)` records the solution with `record`. In read mode it stores the response with `respond`. Nothing else in the module writes the solution. `check()` and `reset()` never touch it. No feedback is shown in edit mode.
- A response that the widget stores with `respond()` or `answer()` removes the `submitted` attribute in the same undo step. A response that arrives from outside leaves it.
- While `submitted` is present in read mode, `locked` is true and the actions are unavailable. Pass `() => !exercise.locked` as `can` to the modules that change the response, such as Drag.
- The form value is the response, and null until the reader has answered. With the `required` attribute a missing response is a `valueMissing` error. Forward `formResetCallback`, `formDisabledCallback`, and `formStateRestoreCallback`, as in the example. A disabled fieldset locks the widget.
- `result` is the score while feedback is shown, otherwise null. Feedback appears after Check, or, with `feedback="submit"`, once the response is submitted. A new response ends the feedback of Check.
- The summary is spoken when feedback appears. Pass `announce: false` when the widget shows it in an `<output>`, which is a live region.
- The solution is stored with `obfuscated`. It is hidden from a glance at the source, not encrypted. Anyone who reads the document source can recover it.
- `firstOrder(items, {seed, solution})` shuffles the first order of items with the seed of the widget instance. The order is the same in every render and differs for each reader. It never returns the solution.
- The helper puts the action labels in the catalogs of its own. Their texts follow the language of the document. Pass `messages` to replace them.

<!-- /library -->
<!-- library:vanilla -->
Exercise holds what every question shares: the submission through a form, the Check, Reset, and Show solution actions, the feedback mode, and the summary. `ExerciseCore` is in `@webwriter/widget/exercise`; the bindings are `useExercise`, `useExercise` with `exerciseForm`, `exerciseStore` with `withExercise`, and `injectExercise`.

Pass `response`, `respond`, `solution`, `record`, and `score` on a class with `static formAssociated = true`. See [Exercise](lit.md#exercise).

```js
import {withWidgetRuntime} from "@webwriter/widget"
import {JsonDataCore} from "@webwriter/widget/data"
import {ExerciseCore, scoreOf} from "@webwriter/widget/exercise"
import {obfuscate, reveal} from "@webwriter/widget/obfuscate"

class WwQuestion extends withWidgetRuntime(HTMLElement) {
  static formAssociated = true

  #data = new JsonDataCore(this, {defaults: {choice: undefined}})
  #exercise = new ExerciseCore(this, {
    response: () => this.#data.get().choice,
    respond: choice => this.#data.set({choice}),
    solution: () => reveal(this.getAttribute("solution")),
    record: id => this.setAttribute("solution", obfuscate(id)),
    score: (choice, solution) => scoreOf([choice === solution]),
  })
  #stops = []

  constructor() {
    super()
    this.attachShadow({mode: "open"}).innerHTML = `<slot></slot><button>Check</button><output></output>`
    this.shadowRoot.querySelector("button").addEventListener("click", () => this.check())
    // The author writes the choices as radio buttons: <label><input type="radio" name="q" value="a"> Mercury</label>
    this.addEventListener("change", event => {
      if (event.target instanceof HTMLInputElement) this.#exercise.answer(event.target.value)
    })
  }

  connectedCallback() {
    super.connectedCallback()
    this.#data.connect()
    this.#exercise.connect()
    this.#stops = [this.#data.subscribe(() => this.#render()), this.#exercise.subscribe(() => this.#render())]
    this.#render()
  }

  disconnectedCallback() {
    this.#stops.forEach(stop => stop())
    this.#exercise.disconnect()
    this.#data.disconnect()
    super.disconnectedCallback()
  }

  check() {
    this.#exercise.check()
  }

  reset() {
    this.#exercise.reset()
  }

  formResetCallback() {
    this.#exercise.formReset()
  }

  formDisabledCallback(disabled) {
    this.#exercise.formDisabled(disabled)
  }

  formStateRestoreCallback(state, mode) {
    this.#exercise.formStateRestore(state, mode)
  }

  #render() {
    this.shadowRoot.querySelector("output").textContent = this.#exercise.summary
    this.shadowRoot.querySelector("button").disabled = !this.#exercise.available("check")
  }
}

customElements.define("ww-question", WwQuestion)
```

<!-- /library -->
