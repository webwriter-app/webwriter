# Manage dependencies

A widget can use native web APIs or a framework that produces a browser-ready custom element. It can include styles and media, and it can share compatible dependencies with other widgets. It can load optional features when readers need them and select which features an offline export includes.

![Code and image assets connect to a widget](../../images/widgets/libraries.svg)

Try **Load orbit diagram**. The widget imports the optional module on the first request and reuses it on later requests. The demo stores the module in the example source so it can run inside the preview. In a package, put it in its own file.

<!-- live-example: On-demand orbit diagram -->

```js vanilla
const orbitModule = `
  export function drawOrbit() {
    return '<svg viewBox="0 0 160 64" width="160" role="img" aria-label="Planet on an orbit">'
      + '<ellipse cx="80" cy="32" rx="72" ry="24" fill="none" stroke="currentColor"/>'
      + '<circle cx="80" cy="32" r="9" fill="gold"/>'
      + '<circle cx="138" cy="18" r="6" fill="royalblue"/></svg>'
  }
`

class OrbitDemo extends HTMLElement {
  #module
  constructor() {
    super()
    const root = this.attachShadow({mode: "open"})
    root.innerHTML = `
      <button type="button">Load orbit diagram</button>
      <p role="status">Optional module idle.</p>
      <div></div>
    `
    const button = root.querySelector("button")
    const status = root.querySelector("p")
    button.addEventListener("click", async () => {
      button.disabled = true
      status.textContent = "Loading optional module…"
      try {
        this.#module ??= this.loadDiagram()
        const {drawOrbit} = await this.#module
        root.querySelector("div").innerHTML = drawOrbit()
        status.textContent = "Optional module ready."
      } catch {
        this.#module = undefined
        status.textContent = "Could not load the diagram. Try again."
      } finally {
        button.disabled = false
      }
    })
  }

  async loadDiagram() {
    const url = URL.createObjectURL(new Blob([orbitModule], {type: "text/javascript"}))
    try { return await import(url) }
    finally { URL.revokeObjectURL(url) }
  }
}

customElements.define("ww-orbit-demo", OrbitDemo)
```

```html
<ww-orbit-demo></ww-orbit-demo>
```

<!-- /live-example -->

<!-- library:vanilla -->
The [tutorial](../tutorial/index.md) uses [`HTMLElement`](https://developer.mozilla.org/en-US/docs/Web/API/HTMLElement) in its **JS** version. The library selector also offers [Lit](https://lit.dev/docs/components/overview/).
<!-- /library -->
<!-- library:lit -->
The [tutorial](../tutorial/index.md) uses `LitElementWw`. This base class gives access to edit mode, inherited language changes, and scoped data. Select **JS** in the library selector for the example that uses `HTMLElement` directly.
<!-- /library -->

<!-- library:react -->
The tutorial uses JSX function components, React hooks, and [`createRoot`](https://react.dev/reference/react-dom/client/createRoot) inside a native custom element. Mount the React component in the shadow DOM. Unmount it when the widget disconnects. Before publication, use the build script to compile JSX and bundle the CommonJS modules for React and React DOM.
<!-- /library -->
<!-- library:vue -->
The tutorial uses Vue single-file components with `<script setup>`, `<template>`, and `<style>`. The registration module calls [`defineCustomElement`](https://vuejs.org/api/custom-elements#definecustomelement). The build scripts compile the component in custom-element mode. They also include the shadow styles and bundle Vue.
<!-- /library -->
<!-- library:angular -->
The tutorial uses [Angular Elements](https://angular.dev/guide/elements) with shadow encapsulation and a native slot. Its TypeScript classes use `@Component` and `@Input` decorators. The build script compiles TypeScript. It also bundles the Angular runtime and template compiler. The authoring tool loads the browser-ready modules.
<!-- /library -->
<!-- library:svelte -->
The tutorial uses the [Svelte custom-element compiler](https://svelte.dev/docs/svelte/custom-elements). The build script compiles `.svelte` components and bundles their runtime. The authoring tool loads the browser-ready modules.
<!-- /library -->

Declare framework dependencies in [`dependencies`](https://docs.npmjs.com/cli/v11/configuring-npm/package-json/#dependencies). Use bare module specifiers to import them. The build scripts compile the source files and bundle the runtime when necessary.

<!-- library:vanilla -->
```js
import {LitElement, html} from "lit"
```
<!-- /library -->
<!-- library:lit -->
```js
import {LitElementWw} from "@webwriter/lit"
import {html} from "lit"
```
<!-- /library -->
<!-- library:react -->
```js
import {useState} from "react"
import {createRoot} from "react-dom/client"
```
<!-- /library -->
<!-- library:vue -->
```js
import {defineCustomElement} from "vue/dist/vue.runtime.esm-browser.js"
```
<!-- /library -->
<!-- library:angular -->
```js
import {createCustomElement} from "@angular/elements"
```
<!-- /library -->
<!-- library:svelte -->
```js
import {onMount} from "svelte"
```
<!-- /library -->

`@webwriter/build` bundles dependencies into each widget by default. If the authoring tool supports shared dependencies, use `--shared-dependencies`. The document's import map resolves the imports for compatible dependencies. Use `prebuiltDependencies` for dependencies that must be in the bundle, such as CommonJS code.

<!-- library:lit -->
Declare `@webwriter/lit` and `lit` in `dependencies`. Register third-party shadow components with `static scopedElements` to prevent conflicts with global names.
<!-- /library -->

Render the widget interface in the shadow DOM.

Export document-level CSS separately. For example, a field guide can use `./widgets/ww-field-guide.*` for its script and stylesheet. Include the theme if the component library requires one. For Shoelace 2 with Lit, [import `@webwriter/lit/shoelace.css`](../reference/lit.md#shoelace-themes) so the lesson controls light and dark mode. Check the widget with its CSS loaded both before and after the document theme.

Use a module-relative URL for a file in the same package as the module.

```js
const imageUrl = new URL("./fern.svg", import.meta.url).href
```

Include the file in the published package. Check that the file loads in preview and in saved HTML. The offline export can include resources that it can resolve from the package. Other network requests still require network access. See the [package manifest reference](../reference/distribution.md).

## Optimize the code bundle

Use [`import()`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Operators/import) for optional code that is expensive to load at startup. Choose the code splitting strategy in the widget build. Use literal import paths so the bundler can discover dependencies.

```js
async function renderChart(element, spec) {
  const {render} = await import("./chart.js")
  return render(element, spec)
}
```

An Offline HTML export can include code from all reachable imports, even when the initial page uses just one feature. Keep large optional data files separate from the code. Declare the files needed by each saved widget with [`static offlineAssets`](../reference/runtime.md#offline-assets). This lets the export include just the selected data.

Open the exported file with the network disabled and try each optional feature. Check that assets still load after reloading the file and that the browser makes no requests to external services.

For example, load a map renderer when an author first selects a map. Test that first selection in the offline file too. For [video](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/video), use a `poster` and `preload="metadata"` if the duration is needed before playback. Use `preload="none"` if loading can wait. Treat these as hints. Verify the poster, captions and media after export.

## Run a calculation in a Web Worker

Use a [Web Worker](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Using_web_workers) when parsing a large file or running a simulation would block typing or dragging. Give the worker data to process and render the result on the main thread. In a hosted build, ship the worker alongside the module or use a bundler that handles this URL.

```js
const worker = new Worker(new URL("./simulate.js", import.meta.url), {type: "module"})
worker.addEventListener("message", event => drawPlot(event.data))
worker.addEventListener("error", () => showError("Could not run the simulation."))
worker.postMessage({steps: 100})
```

```js
// simulate.js
self.addEventListener("message", ({data}) => {
  const samples = Array.from({length: data.steps}, (_, i) => Math.sin(i / 10))
  self.postMessage(samples)
})
```

Supply `drawPlot` and `showError` in the widget. Call `worker.terminate()` on cancellation or disconnect. If a reader can restart the calculation, terminate the previous worker or identify requests so that only the latest result appears.

A separate module URL can fail when opened from disk. For **Offline HTML**, the Code widget bundles the worker source with its dependencies, creates a Blob URL and uses a classic worker for `file:` pages. A classic worker needs a self-contained script with no module imports. Revoke the URL after constructing the worker. Check the host's `worker-src` policy and test startup, cancellation and a second run with the network disabled.

## Check `postMessage` events from a player

For a player at a known origin, send [`postMessage`](https://developer.mozilla.org/en-US/docs/Web/API/Window/postMessage) to that exact origin. On receipt, check the origin, the sending frame and the message fields. Here `frame` is this widget's player iframe and `lifetime` is an `AbortSignal` that the widget aborts when it removes the player.

```js
const origin = "https://player.example"
frame.ownerDocument.defaultView.addEventListener("message", event => {
  if(event.origin !== origin || event.source !== frame.contentWindow) return
  const data = event.data
  if(data?.type !== "position" || !Number.isFinite(data.seconds) || data.seconds < 0) return
  showPosition(data.seconds)
}, {signal: lifetime})
```

Replace the example origin with the service's configured origin and supply `showPosition`. A sandboxed HTML preview has an opaque origin. Its serialized origin `"null"` cannot identify a trusted player. Keep private responses out of the preview.

## Run HTML in an isolated preview

Use `renderSandbox` from `@webwriter/widget/sandbox` to run user-supplied HTML and JavaScript. Bundle the helper with the widget. It needs no server or editor API at runtime.

### Create the preview

Put the iframe in the widget's shadow root and give it an accessible title.

```js
import {renderSandbox} from "@webwriter/widget/sandbox"

class HTMLPreview extends HTMLElement {
  constructor() {
    super()
    const root = this.attachShadow({mode: "open"})
    this.frame = document.createElement("iframe")
    this.frame.title = "HTML preview"
    root.append(this.frame)
  }

  run(html) {
    renderSandbox(this.frame, html)
  }
}

customElements.define("ww-html-preview", HTMLPreview)
```

`renderSandbox(frame, html)` removes `src`, sets `sandbox="allow-scripts"`, and assigns a self-contained `srcdoc`. Each call starts a fresh preview. Remove the iframe when it is no longer needed.

The preview can change its own DOM but cannot access the widget's or editor's document. Keep the sandbox permissions set by the helper. Do not add `allow-same-origin` or other permissions.

### Check the host's content security policy

WebWriter authorizes the runner automatically. In another host with a content security policy (CSP), add the matching bootstrap hash and `strict-dynamic` to its existing `script-src` directive:

```js
import {sandboxScriptHash} from "@webwriter/widget/sandbox"

const runnerSources = `'${sandboxScriptHash}' 'strict-dynamic'`
```

Keep the host's other policy directives. Update the hash when updating the runner. A policy inside the iframe cannot override the host's policy.

### Include the preview in saved HTML

Bundle the sandbox module into the widget's output. For offline use, also embed the activity's images, stylesheets, scripts, and other resources.

To generate a standalone HTML file, call `renderSandbox` and include `frame.outerHTML` in the exported page. The serialized iframe includes the runner and HTML. It runs from disk without an import or server. If the exported page has a CSP, authorize the bootstrap hash there too.

### Check execution and offline use

Classic and module scripts run in sequence unless marked `async`. The preview does not reproduce browser parser or page-load timing.

- Register event handlers with `addEventListener`. Inline handlers such as `onclick` and `javascript:` URLs remain blocked by WebWriter's CSP.
- Avoid `document.write()` and code that depends on `DOMContentLoaded` or `load` timing.
- Use absolute URLs or embedded resources. WebWriter blocks a custom `<base>`. Resource, network, form, and module CORS policies still apply.
- Inline modules use a data URL, which is also their `import.meta.url`.

1. Run the built widget in the authoring tool and check the preview.
2. Run another snippet and check that it starts a fresh preview.
3. Save as **Offline HTML** and open the file with the network disabled.
4. Check that scripts run and the activity's resources load.
