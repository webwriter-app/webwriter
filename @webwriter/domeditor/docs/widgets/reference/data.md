# Data and events

Scoped data requires `sharedData: true` in the widget's editing configuration. Give the widget a [data block](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/script#embedding_data_in_html) as a direct child.

```html
<ww-quiz id="quiz-a" data-scope="all">
  <script type="application/json" slot="data">{"choice":""}</script>
</ww-quiz>
```

| Setting | Values / behavior |
|---|---|
| `type` | `application/json`. |
| `slot` | `data`. |
| `src` | Must be absent. |
| Script `data-scope` | Optional. Use `individual`, `group`, or `all` to override the scope for this block. Omit it to inherit the distribution policy or the widget’s `data-scope` setting. |
| Widget `id` | A stable identifier. The authoring tool assigns an ID if the widget has none. Copies receive new IDs. |
| Widget `data-scope` | Select `individual` (the default), `group` for the server-assigned group, or `all` for everyone. The closest distribution policy overrides the widget default. |
| [`textContent`](https://developer.mozilla.org/en-US/docs/Web/API/Node/textContent) | Contains the current snapshot. Assign a complete serialized value to update it. |

Use one direct block per scope. Use the exact scope names above. An empty value or an unknown scope reports `dataerror`. The first supported block for each distinct `data-scope` declaration participates, including one without the attribute. If the inherited scope matches an explicit override, the inherited block reports `dataerror` so it cannot overwrite the other block.

Wait for each block’s initial `datachange` event before writing to it. A scope change keeps data in the old scope. The destination loads its own data or the authored defaults.

The primary block is the one without `data-scope`, or the first supported block when all have overrides. The default runtime snapshot and aggregated view use this block. See [a shared board and a private hand](../guides/sharing.md#share-a-board-and-keep-a-private-hand) for a two-block example.

The [Aggregated View interface](aggregated-view.md) uses available participant snapshots as independent samples. A sample for a shared group uses the `scopeId` that the connection supplies.

## Events

These events start at the data block and [bubble](https://developer.mozilla.org/en-US/docs/Web/API/Event/bubbles) through the widget. Use `event.target` to distinguish the widget’s current direct blocks from each other and from nested widgets.

| Event | `detail` | Meaning |
|---|---|---|
| `datarequest` | — | Request the current state with a bubbling, cancelable event on the current direct data block. The authoring tool prevents the default action when it manages the block. |
| `datapending` | `{mode: "individual" \| "all" \| "group"}` | A scope is loading. The event occurs before its first `datachange`, including after a change to the sharing or group scope. |
| `datachange` | `{mode: "individual" \| "all" \| "group", scopeId?: string, participantId?: string, members?: string[]}` | The initial data or an accepted local or remote snapshot is ready. Update the display without writing data. |
| `dataerror` | `{message: string}` | Reports invalid data, an invalid mode, or a connection failure. An invalid write leaves the last accepted data in storage. |
| `datapersistence` | `{state: "pending" \| "saved" \| "error", message?: string}` | Reports the offline save status. Use `saved` to confirm a save. A `datarequest` after initialization also returns this status. |

A resolver can supply three identifiers for a managed block.

- `scopeId` identifies the shared or individual data room.
- `participantId` identifies this player across the widget’s blocks. The development server derives it from the resolved user, widget, document and session context. Treat it as an opaque key.
- `members` lists participant IDs in seat order for the assigned group. It is absent when the resolver only has a group ID. Use `members.indexOf(participantId)` for the zero-based seat.

Offline and standalone widgets can have no player identity. A custom resolver can provide `participantId` and `members` on its `WidgetDataConnection`. Shared data is writable by the group, so widgets should agree on turn order and which fields each player updates.

## Merge and persistence

JSON object fields merge recursively. Arrays, strings, numbers, booleans, and null are atomic values. When writes conflict, the participants get the same result. A numeric assignment sets a value. Use a different mechanism for a counter that adds concurrent changes. An empty JSON block starts as `{}`.

A widget that uses a domain format such as MusicXML can store its text in a JSON field. Parse and validate that field inside the widget. Only JSON blocks participate in scoped data, synchronization and aggregation.

The authoring tool stores participant data separately from the shared document body. Changes to participant data support undo and redo. Standard HTML exports and clipboard copies keep the authored defaults. An export with the current state includes participant data.

Offline data for an individual scope belongs to a specific document, widget, and participant. Group scopes require a server connection.

The authoring tool checks for stored data before it uses authored defaults. If a read fails, the scope stays pending. The authoring tool reports `datapersistence` with `state: "error"`. A save can fail for one scope while other scopes continue to save.

If offline storage is unavailable, participants can continue to edit data in memory. The authoring tool reports a storage error. Wait for `datapersistence` with `state: "saved"` to confirm that an offline write has finished.

The server assigns participants to groups. The [sharing guide](../guides/sharing.md) describes the available scopes.
