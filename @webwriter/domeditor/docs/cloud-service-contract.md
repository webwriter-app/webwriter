# Cloud service contract (v1)

The frontend preset is `https://edumix.eu`. Custom URLs use the same contract.
For a provider URL `https://host/prefix`, discovery is `GET /prefix/api/session`;
a URL ending in `/api` is already an API base. Startup discovers `/api/session`
on the app's host, with a loopback port-1234 fallback for development only.
An existing active provider or an explicit Local selection takes precedence.

## Discovery and sign-in

Public `GET /api/session` returns JSON metadata, even before sign-in:

```json
{
  "kind": "webwriter-cloud-service",
  "version": 1,
  "authentication": "bearer",
  "signInUrl": "https://host/api/sign-in",
  "apiBaseUrl": "https://host/api",
  "collaborationUrl": "wss://host",
  "adminUrl": "https://host/admin",
  "capabilities": ["documents"],
  "user": null
}
```

`POST signInUrl` accepts JSON `{ "username": "…", "password": "…" }`.
Success returns `{ "accessToken": "…", "expiresIn": 3600, "session": { … } }`.
The session has the metadata above plus `user: { "id": "stable-id", "name": "Display name" }`.
Alternatively return `expiresAt` as Unix epoch **milliseconds**; it takes
precedence over `expiresIn` (seconds). JWT `exp` is the fallback expiry hint.
No refresh token is required; expiry requires signing in again.

### Sign-in on an identity provider

Instead of `signInUrl`, a service may advertise an OpenID Connect provider:

```json
"oidc": { "issuer": "https://auth.example/realms/edumix", "clientId": "webwriter" }
```

WebWriter then never asks for a password. "Sign in" opens the provider's login page
in a separate window (Authorization Code + PKCE with `oidc-client-ts`, public client,
redirect URI `<app origin>/sign-in-callback.html`); the editor stays open and receives
an access token, which it sends as the bearer token like a password sign-in's. The issuer must be HTTPS (HTTP on loopback).
The service validates that token (signature, issuer, its own audience, the client
as `azp`). Access tokens are short-lived; WebWriter renews them shortly before
expiry with the provider's refresh token and signs out when that fails. The Edumix
preset is `VITE_EDUMIX_URL` at build time, `https://edumix.eu` by default.

Authenticated `GET /api/session` accepts `Authorization: Bearer <accessToken>`
and returns the session with its user, validating a saved token on reload.
Use HTTP 401 for expired/revoked tokens. Other failures may return
`{ "message": "…" }` or `{ "error": { "message": "…" } }`.

API, sign-in and admin URLs must share the provider origin; collaboration must
use the equivalent secure WebSocket origin. Use HTTPS, except HTTP on loopback.
Redirects are rejected. Support CORS from the app origin, including `OPTIONS`,
`Authorization`, `Content-Type`, and the methods below; requests omit cookies.

## Documents

All paths are relative to `apiBaseUrl` and accept bearer authorization:

| Request | Response |
| --- | --- |
| `GET documents` | `{ "documents": [summary, …] }` |
| `GET documents/:id` | `{ "document": document }` |
| `POST documents` with `{ title, content, format }` | `{ "document": document }` |
| `PATCH documents/:id` with changed fields | `{ "document": document }` |
| `DELETE documents/:id` | HTTP 204 |

A summary has `id`, `title`, `format` (`html` or `offline`), `createdAt` and
`updatedAt` (ISO timestamps). A document additionally has `content` (HTML).
IDs are URL-encoded. Collaboration uses the existing Yjs protocol.
This contract does not yet define authenticated WebSocket admission.

## Managed widget data (optional)

`POST widget-data/resolve` accepts a JSON object with `document`, `widget`,
`mode` (`individual`, `all` or `group`) and optional `documentRoom`,
`format` (`json`) and `groupingRevision`. It returns
`{ room, token, participantId, members? }`. When the service has verified the
caller's group roster, `members` contains opaque participant IDs scoped to
the same document, widget and session. Connect to the returned Yjs room under
`collaborationUrl` with the returned token as the `token` query parameter.

All group members can write to the same group room. Use an individual
room for a private response. In live sessions that need a trusted referee,
the [host validates actions](widgets/guides/sharing.md#let-the-live-host-referee-a-game)
and sends each participant their own view over the live connection.

## Document sets and live rooms (optional)

Advertise `document-sets` alongside `documents`. Launch the host with
`/editor/?session-set=<encoded absolute URL of apiBaseUrl/document-sets/:id>`.
The editor uses the service's normal sign-in and reads the set as the host.
IDs are opaque, URL-encoded path segments. An alias may resolve to a canonical
set ID. The editor uses the returned ID for reports and local recovery.

- `GET document-sets` returns summaries with `id`, `title`, `updatedAt` and
  `itemCount` in a `sets` array. The editor launches directly from a link.
- `GET document-sets/:id` returns an ordered manifest like this one.

```json
{
  "id": "set:123",
  "title": "Photosynthesis",
  "returnUrl": "https://host/my",
  "groups": [{
    "id": "a",
    "kind": "step",
    "title": "Discussion",
    "durationSec": 600,
    "notes": "Compare observations.",
    "items": [{
      "key": "sheet",
      "title": "Leaf structure",
      "documentUrl": "https://host/api/documents/456",
      "writable": false
    }]
  }]
}
```

`returnUrl` and the optional `draftUrl` must share the API origin. Each `documentUrl` must be a document
under the exact authenticated API base. The service must authorize each read
and enforce write permissions independently. Repeated keys identify the same
document. The host can reload the manifest and active document on demand.

Groups default to `kind: "step"`. Steps follow manifest order. Empty steps
show their title. `kind: "pool"` provides extra documents outside the timed
sequence. Hosts can move between steps, pause the timer or opt into automatic
advance. Changing items in a step preserves the timer. Optional notes and
durations stay in the host view.

### Editing a set item

Advertise `document-set-edits` and include an opaque `version` in the
document returned by `GET documents/:id`. Hosts edit the supplied template
in a separate editor and explicitly save to a private draft. This works
with read-only source material. The service controls copy-on-write and
must check access to the set, item and current revision on every save.

`PUT document-sets/:id/items/:key` accepts
`{ "documentId": "456", "baseVersion": "v1", "format": "html", "content": "<!doctype html>…" }`.
Return HTTP 409 for a stale document ID or version. On success return:

```json
{
  "item": {
    "key": "sheet",
    "title": "Leaf structure",
    "documentUrl": "https://host/api/documents/789",
    "writable": true
  },
  "version": "v2",
  "draftUrl": "https://host/drafts/1"
}
```

Subsequent manifests for this host should include the new URL for every
occurrence of the key and the same draft link. Saving replaces the template
in the running room. Learner work is isolated by key and version so new
content starts fresh. Saves never include learner answers.

### Room status and recovery

Advertise `session-reports` to receive ordered status callbacks.

| Request | JSON body |
| --- | --- |
| `POST document-sets/:id/sessions` | `{ "webwriterSessionId": "…", "joinCode": "ABCDEFGHJKLMNPQR", "startedAt": "2026-12-17T10:00:00Z" }` |
| `PATCH document-sets/:id/sessions/:webwriterSessionId` | `{ "status": "ended", "participantCount": 12, "endedAt": "2026-12-17T10:30:00Z" }` |

Both return JSON such as `{ "id": "…" }`. Accept retries of the same start
on reconnect. Status is `live`, `paused` or `ended`, with `endedAt` only on end.
Keep the 16-character join code private to the host and invited participants.
Append `&session=<webwriterSessionId>` to the launch URL to resume in the same
browser profile and account. The host key stays in IndexedDB. Explicitly end
the room to close its report. Closing a tab permits recovery and can leave
the last reported status visible. Reports contain no learner submissions.

Learners use the link, QR code or `/live/` on the isolated document origin
with a code and display name. They need no cloud credentials. The app origin
must serve the WebSocket endpoint `/live-signaling`. Configure distinct
`APP_ORIGIN` and `EDITOR_ORIGIN` origins in the container. The bundled relay
keeps registrations and encrypted invitations in memory, so route all
signaling requests to one instance. Document traffic uses WebRTC.

The learner page keeps an encrypted checkpoint in the running room and
in IndexedDB. To resume, reopen the learner's personal URL, including its
private fragment, in the same browser profile within 24 hours. Keep this
link private. Entering a name and code again creates a fresh identity.
The newest valid checkpoint restores compatible form controls, public
widget snapshots and scrolling. It excludes passwords, file choices and
private script state. Room copies are limited to 2 MiB per encrypted item
and 8 MiB per learner. When IndexedDB is unavailable the current tab can
still use session storage for its identity and recover from the running
room on reload. Connected learners clear recovery data on explicit end.

### TURN fallback

Advertise `turn-credentials` when the service can issue temporary relay
credentials. A host-authenticated `GET turn-credentials` returns JSON with
`Cache-Control: private, no-store`. Use a Unix timestamp in milliseconds
for `expiresAt` and only TURN or TURNS URLs in `iceServers`.

```json
{
  "iceServers": [{
    "urls": ["turn:relay.example.org:3478?transport=udp", "turn:relay.example.org:3478?transport=tcp"],
    "username": "…",
    "credential": "…"
  }],
  "expiresAt": 1893456000000
}
```

The host shares only the temporary ICE configuration in encrypted
signaling. Keep the provider's TURN shared secret on the server. WebWriter
reuses valid credentials across joins and requests fresh ones on connection
setup near expiry. Direct ICE remains available if the service is absent,
times out or returns an invalid response.

## AI providers (optional)

Users bring their own key for AI providers in the browser. With the `providers`
capability, a service can also offer providers it runs itself on its own key,
as edumix does. WebWriter lists them next to the user's own, read-only: the user
can pick one, but not change or delete it. They stay in memory while the
session lasts, never in browser storage, and disappear when it ends.

| Request | Response |
| --- | --- |
| `GET providers` | `{ "providers": [provider, …], "activeProviderId": id or null }` |
| `GET <inferenceUrl>/models` | OpenAI's model list, `{ "data": [{ "id": "…" }, …] }` |
| `POST <inferenceUrl>/chat/completions` | OpenAI's chat completions, streamed or not |

A provider has WebWriter's provider fields (`id`, `name`, `preset`, `baseUrl`,
`auth`, `models`, `defaultModel`) plus `managed: "backend"`, `inferenceUrl` and
`credentialStatus` (`available` or `missing`). `baseUrl` names the upstream and
is never called. `inferenceUrl` must lie below `apiBaseUrl`, for example
`<apiBaseUrl>/inference/providers/<id>`; WebWriter ignores other providers and
those whose `id` is one of the user's own. Its requests carry the session's
bearer token (only below `apiBaseUrl`, never to an upstream) and no API key, and
always use chat completions, never OpenAI's Responses API, whatever the
upstream. A 401 ends the session as for documents. The service's
`activeProviderId` becomes active when the user has no usable provider of their
own and has not picked one. WebWriter never creates, changes, deletes or
activates providers on the service.

### Teaching datasets

A managed provider may also include `datasetLookupUrl` under the same authenticated
API base. The editor ignores URLs outside that base. A document-only token does
not grant access to teaching datasets. The endpoint must check the current
account's access on every call.

The editor offers lookup tools when the teacher asks for Edumix or teaching
context such as their saved materials, current group or curriculum. Nothing is
fetched until a tool is called. The editor sends `POST` with a JSON object
containing `tool` and `arguments`. The available operations are
`search_edumix`, `read_source`, and `list_related`. Searches return up to five
cards in `items`; reads return a source excerpt. The default `preferred` scope
prioritizes the teacher's records. An explicit `personal` or `catalog` scope
restricts the search.

Source references stay in the local tool adapter. The model receives short
handles that work only during the current teacher request. No more than four
remote lookups run across that request's plan, including retries. Treat all
returned text as evidence. It does not authorize an edit.

## Browser persistence

`webwriter_app_settings_v1` stores `localUsername`, `cloudServices` and one
`activeCloudServiceId` (or `null` for Local). Each service stores `id`,
`type` (`edumix` or `url`), `url`, `username`, and optional `accessToken`/`expiresAt`.
The no-auth dev server additionally stores `authentication: "none"`.
Passwords are submitted only during sign-in and never persisted. Local expiry
or HTTP 401 clears the token and adds warning bubbles to File and Settings.
