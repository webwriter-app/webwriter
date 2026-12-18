# Support live sessions

A widget can give authors control over optional participant interactions in a live session. It can collect responses that participants submit from the reader. Hosts can see individual responses or compare them in an aggregated view.

![Three workshop votes feed a live tally](../../images/widgets/live-sessions.svg)

Choose **Shared** and **Reading**. Submit a different vote in each preview to see each participant's response.

<!-- live-example: Workshop poll -->

```js vanilla
class WorkshopPoll extends HTMLElement {
  options = {
    allowGlossary: {
      type: "checkbox",
      permission: true,
      attribute: "allow-glossary",
      label: {_: "Allow glossary"},
      description: {_: "Let participants open a glossary."},
    },
  }

  static observedAttributes = ["allow-glossary", "contenteditable"]

  constructor() {
    super()
    this.attachShadow({mode: "open"}).innerHTML = `
      <label><input type="checkbox"> Allow glossary</label>
      <p>Choose the next activity.</p>
      <label><input type="radio" name="activity" value="drawing" checked> Drawing</label>
      <label><input type="radio" name="activity" value="collage"> Collage</label>
      <button type="button">Submit vote</button>
      <output aria-live="polite"></output>
      <details hidden><summary>Activity glossary</summary><p>Drawing uses lines and shapes.</p></details>`
    this.shadowRoot.querySelector('input[type="checkbox"]').addEventListener("change", event => {
      this.toggleAttribute("allow-glossary", event.currentTarget.checked)
    })
    this.shadowRoot.querySelector("button").addEventListener("click", () => {
      const choice = this.shadowRoot.querySelector('input[name="activity"]:checked')?.value
      if(!choice) return
      const block = this.querySelector(':scope > script[slot="data"]')
      if(block) block.textContent = JSON.stringify({activity: choice})
    })
  }

  #observer = new MutationObserver(() => this.showVote())

  connectedCallback() {
    this.#observer.observe(this, {childList: true, characterData: true, subtree: true})
    this.showVote()
  }

  disconnectedCallback() { this.#observer.disconnect() }

  showVote() {
    const block = this.querySelector(':scope > script[slot="data"]')
    const output = this.shadowRoot.querySelector("output")
    try {
      const {activity} = JSON.parse(block?.textContent ?? "{}")
      output.textContent = activity ? `Vote submitted: ${activity}.` : ""
    }
    catch { output.textContent = "The saved vote is invalid." }
  }

  attributeChangedCallback() {
    const enabled = this.hasAttribute("allow-glossary")
    const details = this.shadowRoot.querySelector("details")
    details.hidden = !enabled
    if(!enabled) details.open = false
    this.shadowRoot.querySelector('input[type="checkbox"]').checked = enabled
    this.shadowRoot.querySelector("label").hidden = !this.isContentEditable
  }
}

customElements.define("ww-workshop-poll", WorkshopPoll)
```

```html shared
<ww-workshop-poll allow-glossary>
  <script type="application/json" slot="data">{"activity":""}</script>
</ww-workshop-poll>
```

<!-- /live-example -->

## Let authors choose what participants can do

Mark a boolean option with `permission: true` to give the author control over an optional interaction. For example, an author can give workshop participants access to a glossary.

In the example, the author checkbox simulates adding or removing `allow-glossary` on the widget. Open the glossary in the participant view. Clear **Allow glossary**. Make sure that the glossary closes and that the control disappears.

1. Select the widget in the authoring tool.
2. Open **Edit**.
3. In the permissions box, turn on **View** and **Edit**. The pencil button enables content editing, styling, and all editable widget permissions together.
4. Start a live session from **Preview**.
5. Join the live session as a participant.
6. Make sure that the glossary control is available.

Use the Boolean property name as the key in the declaration. Specify the HTML attribute for that property. The authoring tool adds an empty attribute when the author enables **Edit** and removes it when the author disables **Edit**. Reflect the widget property to the attribute. Observe attribute changes to update the participant view.

```js
options = {
  allowGlossary: {
    type: "checkbox",
    permission: true,
    attribute: "allow-glossary",
    label: {_: "Allow glossary"},
    description: {_: "Let participants open a glossary during the activity."},
  },
}

static observedAttributes = ["allow-glossary"]

get allowGlossary() {
  return this.hasAttribute("allow-glossary")
}

set allowGlossary(value) {
  this.toggleAttribute("allow-glossary", Boolean(value))
}
```

In `attributeChangedCallback()`, use `this.allowGlossary` to set the visibility of the glossary. In authored HTML, `<ww-workshop-glossary allow-glossary>` enables it. See the [element permissions reference](../reference/options.md#element-permissions).

These flags control the interactions in the widget. The authoring tool sets the permissions for document edits. A service that the widget calls must do its own authorization checks.

## Save participant responses

Store participant data in a direct data block. Set `sharedData: true` in the [editing configuration](../reference/editing-configuration.md). A workshop poll, for example, can store each participant's vote in this block.

```html
<ww-workshop-poll>
  <p>Choose the next workshop activity.</p>
  <script type="application/json" slot="data">{"activity":""}</script>
</ww-workshop-poll>
```

For a separate response per participant, use `data-scope="individual"` on the response block. Use the [participant data guide](sharing.md) to select a sharing scope. Set up the data handlers. Wait for the data to be ready before you write. Show accepted changes without writing them again. The poll's aggregated view reads the response data from the widget snapshot.

## Keep assessment solutions on the host

Put grading data in a direct `solution` block inside the widget. Keep participant responses in the separate `data` block.

```html
<ww-workshop-question>
  <p>Which activity uses pencils?</p>
  <script type="application/json" slot="solution">{"accepted":"drawing"}</script>
  <script type="application/json" slot="data">{"response":""}</script>
</ww-workshop-question>
```

WebWriter removes solution blocks from the live document sent to learners, including blocks inside HTML templates and configured insertion templates. The host can still read the solution in the authored document and its preview. A widget must handle a missing solution block in the learner view. Store grading data only in the solution block, since authored attributes and participant data can reach learners. Sharing the authored HTML file directly also shares its solution blocks.

## Submit responses from the reader

To include a widget in **Submit**, use `withExercise(Base)` with the exercise controller. A widget that handles forms itself sets `static formAssociated = true` and uses `widgetInternals(this)` for form values and validity. An HTML form can group widgets and standard inputs for validation.

```html
<form>
  <ww-workshop-poll name="activity" required>
    <p>Choose the next workshop activity.</p>
    <script type="application/json" slot="data">{"activity":""}</script>
  </ww-workshop-poll>
</form>
```

Use [`ElementInternals.setValidity()`](https://developer.mozilla.org/en-US/docs/Web/API/ElementInternals/setValidity) to report invalid input, such as a missing selection. Forward `reportValidity()` to let the reader show the validation message. For standard HTML forms, give the widget a `name`. Use [`ElementInternals.setFormValue()`](https://developer.mozilla.org/en-US/docs/Web/API/ElementInternals/setFormValue) to supply its response. For multiple values, pass [`FormData`](https://developer.mozilla.org/en-US/docs/Web/API/FormData) with one entry for each selected option.

When the participant confirms, the reader adds the Boolean `submitted` attribute. The reader also dispatches a non-bubbling `submit` event on each participating widget. Use the event to show immediate feedback. Observe the attribute to show feedback when the authoring tool restores a snapshot. Remove the attribute when the response changes. For example, the workshop poll can show “Vote submitted.”

To read `submitted` from a runtime snapshot, include it in `observedAttributes` or declare a reactive property in Lit. Keep the response in the data block so the host can read it during the session or in replay.

### Show a missing answer

Use a `<fieldset>` with a `<legend>` and labeled radio buttons for a single choice. For a confidence scale, use radios for a few named levels, a [range input](focus.md#choose-the-keyboard-behavior) for finer steps and `<meter>` to display a read-only result. A required single-choice menu can start with an empty option.

```html
<label>Activity
  <select required aria-describedby="activity-error">
    <option value="">Choose an activity</option>
    <option value="drawing">Drawing</option>
    <option value="collage">Collage</option>
  </select>
</label>
<p id="activity-error" role="status"></p>
```

Set validity as the response changes. Wait until the learner interacts or tries to submit before showing the error. On a missing answer, set `aria-invalid="true"` on the control and put “Choose an activity” in the linked paragraph. On correction, remove `aria-invalid`, clear the message and call `internals.setValidity({})`.

```css
select:required:user-invalid, select[aria-invalid="true"] {
  border: 2px solid var(--ww-danger, currentColor);
}
label:has(:user-invalid) { font-weight: bold; }
```

[`:user-invalid`](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Selectors/:user-invalid) and `:user-valid` describe input constraints. A well-formed number can still be the wrong answer. Keep grading separate. A control in a shadow root does not automatically participate in the host's outer form. Report validity through the host's internals and keep the text message available even when interaction styles do not apply.

### Handle form reset, disabling and restoration

Use `withExercise` from the adapter’s `/exercise` module before defining the element. It associates the host with the form and forwards the browser’s [form callbacks](https://web.dev/articles/more-capable-form-controls) to the [Exercise controller](../reference/adapters.md#exercise). The mixin connects `formResetCallback()` to reset, `formDisabledCallback(disabled)` to the locked state and `formStateRestoreCallback(state, mode)` to response restoration.

```js
import {LitElementWw} from "@webwriter/lit"
import {Exercise, withExercise} from "@webwriter/lit/exercise"

class WorkshopPoll extends withExercise(LitElementWw) {
  #exercise = new Exercise(this, pollOptions)
  get options() { return this.#exercise.options }
  check() { this.#exercise.check() }
  reset() { this.#exercise.reset() }
}
```

Supply the [response and scoring functions](../reference/lit.md#exercise) in `pollOptions`. The controller’s `internals` is the same object returned by `widgetInternals(this)`. Bind the inner controls' `disabled` properties to `this.#exercise.locked`. Setting `disabled` on the host from inside the callback can keep it disabled after an enclosing fieldset is enabled again. Test disabling and re-enabling a fieldset, resetting the form and navigating away and back. A reset clears the response. The controller restores a browser-supplied response only in restore mode and only when no response is present. Keep the data block for live updates and replay.

## Declare an aggregated view

Add `static aggregate` to the widget class. Select a shape for the view. Specify the value to compare. This declaration counts the workshop poll votes.

```js
static aggregate = {
  shape: "selection",
  title: "Activity votes",
  items: [
    {id: "drawing", label: "Drawing"},
    {id: "collage", label: "Collage"},
  ],
  value: data => data?.activity || undefined,
}
```

Return `undefined` from `value` to omit a sample with no selection. Set `reference` to mark a comparison value. An `aggregate` function receives read-only snapshots. It can use them to set labels and the reference value.

Return an array of configurations to supply several views for a widget. Give each configuration a `title`. Give each configuration a stable `id`. If you omit the ID, the authoring tool uses the shape name. The host selects a view with the widget's live session selector.

The [Aggregated View reference](../reference/aggregated-view.md) covers `selection`, `number`, `text` and `custom`. Use `custom` with a separate element to display [an ordering table, a spatial grid or a distance map](../reference/aggregated-view.md#optional-renderers), or register your own renderer.

## Check the live view

Start a live session from **Preview**. Join the session as several participants. Submit a different response as each participant. The host can select a declared view, **Thumbnail wall**, or an individual participant. The authoring tool shows participant thumbnails if it has no declaration or the declaration fails.

Change the participant filter. Make sure that the chart shows the new selection. Select a time in replay. Check that replay shows the responses for that time. Test missing responses, remote data changes, undo, and redo. Shared data supply one response for each shared scope.

Keep aggregate rendering read-only. Test a custom renderer in a narrow container. Disconnect its observers and remove its listeners when the renderer disconnects.
