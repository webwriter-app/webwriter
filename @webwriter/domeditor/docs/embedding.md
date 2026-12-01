# Embedding the editor in another page

Another page can show WebWriter's editor inside itself as the `<dom-editor>` web component. edumix uses this to edit its materials in place (edumix ADR-0040). The page opens and saves the document; WebWriter only edits it.

## Loading it

A deployment serves the module at a stable, unhashed address:

```js
const {ready} = await import("https://webwriter.example/embed/dom-editor.js")
await ready // resolves to the DomEditor class once <dom-editor> is defined
```

The module first reads the deployment's `runtime-config.js` (`APP_ORIGIN`, `EDITOR_ORIGIN`, `EDUMIX_URL`) from its own origin, then defines the element. In development the Vite server answers the same address with a re-export of `src/embed-entry.ts`. That brings Vite's client into the embedding page, but the dev server refuses it the HMR socket (`dev-server/server.mjs`): otherwise every change to WebWriter's sources, and any reload Vite held back while no page was connected, would reload the embedding page. Reload it yourself to pick up changes.

## Using it

```js
const editor = document.createElement("dom-editor")
editor.embedded = true // before the element connects
editor.saveHandler = async ({content, format}) => {
  // Save `content` (the whole HTML document). Throw to refuse; WebWriter keeps
  // the changes and shows the error's message.
}
editor.addEventListener("dirty-change", event => {
  // event.detail.dirty: unsaved changes or not (also `editor.dirty`)
})
editor.closeLabel = "Back to Edumix" // optional: a back button before WebWriter's icon
editor.addEventListener("close", () => {
  // the close button was pressed: close the editor (ask first if `editor.dirty`)
})
container.append(editor) // give the container a height; the element fills it
await editor.loadDocument(html, {name: "Fractions"}) // false if it could not be opened
await editor.showPreview() // optional: open it in Preview, to read first; Preview's button switches to editing
```

Saving is WebWriter's Save (button or Ctrl/Cmd+S), or the page's own `await editor.save()` (say before it closes the editor), which resolves to whether the document is saved now. Errors are also dispatched as `file-error` events.

`editor.previewLocked = true` keeps a document the page opened with `showPreview()` to read only: there is no Preview button and no way back to editing.

`editor.aiService = {url, token}` offers a cloud service's AI providers next to the user's own (`providers` in `cloud-service-contract.md`), such as Edumix's. `url` is the service's API base, which its `GET {url}/session` must name as `apiBaseUrl`; `token()` resolves to `{accessToken, expiresAt?}` (epoch ms) for the signed-in user. The editor calls it again a minute before the token expires and after the service answers 401; a rejection means nobody is signed in, and the service's providers go. The connection serves only the AI: the cloud button, documents and storage stay as the page has them. Set it to `null` when the user signs out.

```js
editor.aiService = {
  url: "https://edumix.example/webwriter/api",
  token: async () => (await fetch("/webwriter/api/token", {method: "POST"})).json(),
}
```

## What embedded mode changes

- No document from the page's address (`?open=`, `?example=`, live sessions), no sign-in to a cloud service, no rewriting of the address.
- So a cloud service's AI providers come only through `aiService` (above). Providers the user sets up with their own key in Settings → AI are saved, keys included, in the page's origin, since the editor's UI runs in the page.
- No `beforeunload` prompt: the page decides what happens to unsaved changes (`dirty-change`).
- No document recovery, recovered live replays or local packages (those live in WebWriter's own origin and its service worker).
- Keyboard shortcuts only for keys pressed inside the element.
- The File menu offers only Save and Print; the file name is the page's and read-only; no storage location, sharing or live-session controls.
- With `closeLabel`, a large back button labelled with it starts the top row, before WebWriter's icon (the AI bar narrower for it; icon only on a narrow row), and fires `close`. There is no close button at the end of the row. The page may colour it: `dom-editor { --embedded-back-background: … }` (WebWriter's control blue otherwise). The button is the shadow part `embedded-back`, so the page can tell a press on it (in `event.composedPath()`) from other presses in the editor.

## Origins

The document still runs in the editor frame on WebWriter's editor origin, separate from the page. The frame URL names the embedding page in its `host` parameter, and the frame accepts it only when it is the origin of the edumix this deployment is configured for (`EDUMIX_URL`, build-time `VITE_EDUMIX_URL`; `frame-origins.ts`). In loopback development the application is `127.0.0.1` and the frames are on `localhost`, whichever name the page loaded the module from.

Cross-origin loading needs CORS on the module and the files it imports. The `Caddyfile` sends `Access-Control-Allow-Origin: *` for `/embed/*`, `/assets/*`, `/document-themes/*`, `/version.json` and `/runtime-config.js`. A deployment behind basic auth cannot be embedded.
