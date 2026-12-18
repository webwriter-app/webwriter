# Test and debug

Package tests can check widget content and interactions in a document. The authoring tool can also show the widget's HTML and package warnings. These checks help identify problems before publication.

![A widget under a magnifying glass with a passing check](../../images/widgets/testing.svg)

Select **Run checks** to test the conversion and the result after restoring the original unit. Change a conversion factor in the source to see a check fail.

<!-- live-example: Unit converter checks -->

```js vanilla
class UnitConverter extends HTMLElement {
  static observedAttributes = ["unit"]
  #factors = {cm: 100, mm: 1000}

  constructor() {
    super()
    const root = this.attachShadow({mode: "open"})
    root.innerHTML = `
      <p>1 m = <output></output></p>
      <button type="button">Run checks</button>
      <p role="status"></p>
    `
    root.querySelector("button").addEventListener("click", () => this.runChecks())
  }

  connectedCallback() { this.render() }
  attributeChangedCallback() { this.render() }

  render() {
    const unit = this.getAttribute("unit") || "cm"
    const value = this.#factors[unit]
    this.shadowRoot.querySelector("output").value = value ? `${value} ${unit}` : "Unknown unit"
  }

  runChecks() {
    const original = this.getAttribute("unit")
    const output = this.shadowRoot.querySelector("output")
    const originalValue = output.value
    this.setAttribute("unit", "mm")
    const conversionPassed = output.value === "1000 mm"
    if(original === null) this.removeAttribute("unit")
    else this.setAttribute("unit", original)
    const restorePassed = output.value === originalValue
    this.shadowRoot.querySelector('[role="status"]').textContent =
      !conversionPassed ? "Fail: expected 1000 mm."
      : !restorePassed ? "Fail: the original value did not return."
      : "2 checks passed."
  }
}

customElements.define("ww-unit-converter", UnitConverter)
```

```html
<ww-unit-converter unit="cm"></ww-unit-converter>
```

<!-- /live-example -->

With a local package loaded, open **Review** and select **Checks & Tests** to the right of **Versions**. To reload after changing built files, click the refresh control in widget search. For automatic refresh, enable **Auto-reload packages** in Settings.

Do these checks for each widget.

- Save the document. Open it again. Make sure that the widget keeps the settings and authored content.
- Change an attribute from outside the widget. Check the display.
- Use undo and redo. Check the authored content.
- Move the caret between valid and restricted locations. Check that the ribbon enables or disables the corresponding element, widget, and snippet controls. For example, in the quiz with descendant exclusions, try **Table**, the quiz widget, and a snippet containing a quiz from inside the prompt and again from an ordinary paragraph. Package snippets are checked once their HTML loads. [Nest content](content.md#exclude-descendants)
- Test keyboard input, narrow layouts, preview, and printing.
- Wait for shared data before you write to it. Check that updates from other participants appear.

Export test modules as `./tests/<name>.js` or `./tests/<name>.*`. Run the modules from **Checks & Tests** at the bottom of the editor. Each module runs in a separate frame with a time limit of 60 seconds.

To test a unit converter, change the saved target unit. Check that the widget calculates the new output. Use undo. Check that the widget restores the previous output. The [Ghost Disco test module](../examples/ghost-disco-tests.js) has a test without a test-runner dependency. For [Mocha](https://mochajs.org/getting-started/), `getMochaConfig()` from `@webwriter/build/test` supplies the reporting hooks. To test a widget that receives a signal, `connectEffect()` from the same module connects the effect to a source you create, as the authoring tool does. See [Make data reactive](reactivity.md#test-a-receiver).

The [test reporting reference](../reference/build-test.md#test-reporting) gives details for other test runners.

## Measure redraw performance

Compare the same saved lesson with one chart and with two. Record the bytes loaded, time to the first usable view and time from an input to the updated plot. Repeat with a cold cache and a warm cache. Set a budget for the complete lesson as well as for one instance.

Use [performance marks and measures](https://developer.mozilla.org/en-US/docs/Web/API/Performance/measure) around the operation you control. Give each run a distinct name so concurrent widgets keep their own measurements.

```js
async function timeRedraw(redraw) {
  const name = "chart-" + crypto.randomUUID()
  performance.mark(name)
  try {
    await redraw()
    return performance.measure(name, name).duration
  } finally {
    performance.clearMarks(name)
    performance.clearMeasures(name)
  }
}
```

Call `timeRedraw` in the input handler with a function that resolves when the plot update finishes. The returned milliseconds cover that work. Use the browser's performance trace to see when the frame actually paints.

### Find slow frames with `PerformanceObserver`

For repeated runs, check [`PerformanceObserver.supportedEntryTypes`](https://developer.mozilla.org/en-US/docs/Web/API/PerformanceObserver/supportedEntryTypes_static) before observing optional entries. The named measurements work even when long animation frames are unavailable.

```js
function watchSlowFrames() {
  const type = "long-animation-frame"
  if(!globalThis.PerformanceObserver?.supportedEntryTypes?.includes(type)) return () => {}
  const observer = new PerformanceObserver(list => {
    for(const entry of list.getEntries()) console.log(entry.startTime, entry.duration)
  })
  observer.observe({type})
  return () => observer.disconnect()
}
```

Call `const stop = watchSlowFrames()` before the interaction and `stop()` after the test. Record a board drag. Look for repeated layout work caused by reading `getBoundingClientRect()` after every style change. Read the geometry of the affected items together, then write their new positions and compare frame times.

Also [move a focused widget](content.md#keep-state-during-a-move-with-connectedmovecallback) between two parents with different languages and editing modes. Check focus, the current drawing and both inherited settings.
