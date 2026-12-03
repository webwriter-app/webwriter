### Playback

<!-- library:lit -->
Playback holds the run state of a widget that plays over time and gives it the interface of a media element. Use it for a slideshow, a simulation, or a video or audio element.

Import `Playback` from `@webwriter/lit/playback`. Choose one way to configure the run in the options.

| Option | Run |
|---|---|
| `step(dt)` | A continuous run. The function advances the simulation by `dt` seconds. |
| `steps()` and `show(index)` | A discrete run with that many steps. This enables `back` and `seek`. A template can read `currentStep` instead of `show`. |
| `play()` and `pause()` | A run that lives elsewhere, such as a worker. |
| `media()` | A `<video>` or `<audio>` element of the template. |

The other options are `interval` (seconds per step or fixed timestep, default 1), `rates` (default `[0.5, 1, 2, 4]`), `reset`, `draw`, `autoplay`, `can(command)`, and `messages`. The controller has `paused`, `ended`, `playbackRate`, `currentTime`, `duration`, `currentStep`, and `steps`, and the methods `play()`, `pause()`, `toggle()`, `step()`, `back()`, `seek(position)`, `reset()`, and `run(command, position?)`.

| Declaration | Meaning |
|---|---|
| `data-ww-playback="toggle\|play\|pause\|step\|back\|reset\|rate"` | On a button. The module sets its icon, its label, and `aria-disabled`. |
| `data-ww-playback="seek"` | On a range input. |
| `data-ww-playback="time"` | On an `<output>`. It shows the time in the widget's language. |

The module dispatches `ww-playbackchange` on the host when the state changes. `detail` is the snapshot: `paused`, `ended`, `playbackRate`, `step`, `steps`, `currentTime`, and `duration`.

```ts
import {LitElementWw} from "@webwriter/lit"
import {Playback} from "@webwriter/lit/playback"
import {html} from "lit"

const STEPS = ["Boil the water", "Add the pasta", "Drain and serve"]

class WwRecipe extends LitElementWw {
  #playback = new Playback(this, {steps: () => STEPS.length, interval: 3})

  render() {
    const playback = this.#playback
    return html`
      <p>${playback.currentStep + 1}. ${STEPS[playback.currentStep]}</p>
      <button data-ww-playback="back"></button>
      <button data-ww-playback="toggle"></button>
      <button data-ww-playback="step"></button>
      <input type="range" data-ww-playback="seek" />
      <output data-ww-playback="time"></output>
    `
  }
}

customElements.define("ww-recipe", WwRecipe)
```

A continuous run advances in `step` and paints in `draw`. The widget does not render again for the time that passes.

```ts
import {LitElementWw} from "@webwriter/lit"
import {Playback} from "@webwriter/lit/playback"
import {html} from "lit"

class WwDrift extends LitElementWw {
  #x = 0
  #playback = new Playback(this, {
    step: dt => (this.#x = (this.#x + 30 * dt) % 200),
    interval: 1 / 60,
    reset: () => (this.#x = 0),
    draw: () => {
      const dot = this.renderRoot.querySelector<HTMLElement>(".dot")
      if (dot) dot.style.left = `${this.#x}px`
    },
    autoplay: true,
  })

  render() {
    return html`
      <div style="position: relative; height: 20px"><span class="dot" style="position: absolute">●</span></div>
      <button data-ww-playback="toggle"></button>
      <button data-ww-playback="rate"></button>
      <button data-ww-playback="reset"></button>
    `
  }
}

customElements.define("ww-drift", WwDrift)
```

- The run state is runtime state. The module writes nothing to the document.
- The loop runs only while the widget is on screen in a visible tab. See [`whileVisible`](#helpers-transaction-and-whilevisible).
- `autoplay: true` starts the run when the widget is first shown. It does not start in edit mode, and not for a reader who prefers reduced motion. `autoplay: "always"` starts for that reader too.
- `can(command)` gates the marked controls and `run()`. The methods `play()`, `step()`, and the others are the widget's own code and are not gated.
- A button that can do nothing gets `aria-disabled` and keeps keyboard focus. The range input gets `aria-valuetext`.
- The module binds no keys. Bind Space to a method that calls `run("toggle")` with [Shortcuts](#shortcuts).
- The host renders again when the run state changes. The time output and the scrubber update without a render while the run plays.

<!-- /library -->
<!-- library:vanilla -->
Playback holds the run state of a widget that plays over time, with the interface of a media element. `PlaybackCore` is in `@webwriter/widget/playback`; the bindings are `usePlayback`, `usePlayback`, `playbackStore`, and `injectPlayback`.

Configure the run with `step`, with `steps` and `show`, with `play` and `pause`, or with `media`. Mark buttons with `data-ww-playback="toggle"`, `play`, `pause`, `step`, `back`, `reset`, or `rate`, a range input with `seek`, and an `<output>` with `time`. The event is `ww-playbackchange`. See [Playback](lit.md#playback).

```js
import {PlaybackCore} from "@webwriter/widget/playback"

const STEPS = ["Boil the water", "Add the pasta", "Drain and serve"]

class WwRecipe extends HTMLElement {
  #playback = new PlaybackCore(this, {
    steps: () => STEPS.length,
    show: index => (this.shadowRoot.querySelector("p").textContent = STEPS[index]),
    interval: 3,
  })

  constructor() {
    super()
    this.attachShadow({mode: "open"}).innerHTML = `
      <p>${STEPS[0]}</p>
      <button data-ww-playback="back"></button>
      <button data-ww-playback="toggle"></button>
      <button data-ww-playback="step"></button>
      <input type="range" data-ww-playback="seek">
      <output data-ww-playback="time"></output>
    `
  }

  connectedCallback() {
    this.#playback.connect()
    this.#playback.refresh()
  }

  disconnectedCallback() {
    this.#playback.disconnect()
  }
}

customElements.define("ww-recipe", WwRecipe)
```

<!-- /library -->
