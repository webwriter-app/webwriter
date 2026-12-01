// @vitest-environment happy-dom
import {describe, expect, it, vi} from "vitest"
import {BackendClient, probeDevelopmentBackend, connectCloudService, discoverHostBackend, CloudProviderSignIn, type BackendSession} from "./backend-client"

const session: BackendSession = {
  kind: "webwriter-dev-server",
  version: 1,
  authentication: "none",
  user: {id: "local-development", name: "Local developer"},
  apiBaseUrl: "http://localhost:1234/api",
  collaborationUrl: "ws://localhost:1234",
  adminUrl: "http://localhost:1234/admin",
  capabilities: ["documents", "collaboration"],
}

const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), {
  status,
  headers: {"Content-Type": "application/json"},
})

describe("development backend client", () => {
  it("discovers and reconnects a private no-auth service without relaxing development URL checks", async () => {
    const privateSession = {...session, kind: "webwriter-cloud-service" as const,
      apiBaseUrl: `${location.origin}/api`, collaborationUrl: location.origin.replace(/^http/, "ws"), adminUrl: `${location.origin}/admin`}
    const fetch = vi.fn().mockImplementation(async () => response(privateSession))
    await expect(discoverHostBackend(undefined, fetch)).resolves.toEqual(privateSession)
    const result = await connectCloudService({id: "vpn", type: "url", url: location.origin, username: "", authentication: "none"}, {fetchImplementation: fetch})
    expect(result.service.authentication).toBe("none")
    expect(result.service.accessToken).toBeUndefined()
    fetch.mockResolvedValue(response({documents: []}))
    await expect(new BackendClient(result.session, fetch).listDocuments()).resolves.toEqual([])
    expect(fetch.mock.lastCall?.[1].headers).not.toHaveProperty("Authorization")
    await expect(probeDevelopmentBackend(undefined, vi.fn().mockResolvedValue(response(privateSession)))).resolves.toBeNull()
  })

  it("recognizes the no-auth development server as an automatic login", async () => {
    const fetch = vi.fn().mockResolvedValue(response(session))

    await expect(probeDevelopmentBackend(undefined, fetch)).resolves.toEqual(session)
    expect(fetch).toHaveBeenCalledWith(expect.any(URL), expect.objectContaining({
      credentials: "omit",
      cache: "no-store",
    }))
  })

  it("probes the exact linked endpoint without falling back to another server", async () => {
    const linked = {...session, apiBaseUrl: "http://localhost:5678/nested/api"}
    const fetch = vi.fn().mockResolvedValue(response(linked))
    await expect(probeDevelopmentBackend(undefined, fetch, linked.apiBaseUrl)).resolves.toEqual(linked)
    expect(fetch.mock.calls[0][0].href).toBe("http://localhost:5678/nested/api/session")
    fetch.mockResolvedValue(response(session))
    await expect(probeDevelopmentBackend(undefined, fetch, linked.apiBaseUrl)).resolves.toBeNull()
    await expect(probeDevelopmentBackend(undefined, fetch, "https://attacker.example/api")).rejects.toThrow("unsafe URL")
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it("binds the browser fetch method to its global object", async () => {
    const fetch = vi.fn(function(this: unknown) {
      if(this !== globalThis) throw new TypeError("Illegal invocation")
      return Promise.resolve(response(session))
    })
    vi.stubGlobal("fetch", fetch)
    try {
      await expect(probeDevelopmentBackend()).resolves.toEqual(session)
    }
    finally {
      vi.unstubAllGlobals()
    }
  })

  it("ignores unrelated JSON services while probing", async () => {
    const fetch = vi.fn().mockResolvedValue(response({name: "some other server"}))

    await expect(probeDevelopmentBackend(undefined, fetch)).resolves.toBeNull()
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it("rejects non-loopback session endpoints before making API calls", async () => {
    const unsafe = {...session, apiBaseUrl: "https://attacker.example/api"}
    await expect(probeDevelopmentBackend(undefined, vi.fn().mockResolvedValue(response(unsafe)))).resolves.toBeNull()
    expect(() => new BackendClient(unsafe, vi.fn())).toThrow("unsafe URL")
    expect(() => new BackendClient({...session, collaborationUrl: "ws://attacker.example"}, vi.fn())).toThrow("unsafe URL")
  })

  it("propagates cancellation instead of probing another backend candidate", async () => {
    const abort = new DOMException("The operation was aborted", "AbortError")
    const fetch = vi.fn().mockRejectedValue(abort)

    await expect(probeDevelopmentBackend(undefined, fetch)).rejects.toBe(abort)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it("recognizes AbortError by name across realms and error types", async () => {
    const abort = {name: "AbortError", message: "The operation was aborted"}
    const fetch = vi.fn().mockRejectedValue(abort)

    await expect(probeDevelopmentBackend(undefined, fetch)).rejects.toBe(abort)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it("uses REST document endpoints", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(response({documents: [{id: "one", title: "One"}]}))
      .mockResolvedValueOnce(response({document: {id: "one", title: "Updated"}}))
    const client = new BackendClient(session, fetch)

    await expect(client.listDocuments()).resolves.toEqual([{id: "one", title: "One"}])
    await client.updateDocument("one", {title: "Updated"})

    expect(fetch.mock.calls[1]).toEqual([
      "http://localhost:1234/api/documents/one",
      expect.objectContaining({method: "PATCH", body: JSON.stringify({title: "Updated"})}),
    ])
  })

  it("publishes the complete live document over HTTP with its host capability", async () => {
    const fetch = vi.fn().mockResolvedValue(response({url: "http://localhost:1234/live/?liveSession=lesson"}))
    const client = new BackendClient(session, fetch)
    const html = '<!doctype html><x-widget></x-widget><script type="module">register()</script>'
    await expect(client.publishLiveSession("lesson", "token", "host-key", html)).resolves.toEqual({url: "http://localhost:1234/live/?liveSession=lesson"})
    expect(fetch).toHaveBeenCalledWith("http://localhost:1234/api/live-sessions/lesson", expect.objectContaining({
      method: "PUT", body: JSON.stringify({token: "token", hostKey: "host-key", html}), credentials: "omit",
    }))
  })

  it("reports network failures and invalid JSON with backend context", async () => {
    const networkClient = new BackendClient(session, vi.fn().mockRejectedValue(new TypeError("fetch failed")))
    await expect(networkClient.listDocuments()).rejects.toThrow(
      "Could not reach the development server. fetch failed",
    )

    const invalidJSON = new Response("not json", {status: 502})
    const invalidJSONClient = new BackendClient(session, vi.fn().mockResolvedValue(invalidJSON))
    await expect(invalidJSONClient.listDocuments()).rejects.toThrow(
      "The development server returned invalid JSON (502)",
    )
  })

  it("surfaces nested API errors and safely encodes document ids", async () => {
    const fetch = vi.fn().mockResolvedValue(response({error: {message: "Document not found"}}, 404))
    const client = new BackendClient(session, fetch)

    await expect(client.getDocument("folder/item")).rejects.toThrow("Document not found")
    expect(fetch).toHaveBeenCalledWith(
      "http://localhost:1234/api/documents/folder%2Fitem",
      expect.any(Object),
    )
  })
})

const cloudSession: BackendSession = {
  ...session, kind: "webwriter-cloud-service", authentication: "bearer",
  apiBaseUrl: "https://cloud.example/api", collaborationUrl: "wss://cloud.example",
  adminUrl: "https://cloud.example/admin", signInUrl: "https://cloud.example/api/sign-in",
  user: {id: "ada", name: "Ada"}, capabilities: ["documents"],
}
const cloudService = {id: "cloud", type: "url" as const, url: "https://cloud.example", username: "ada"}

describe("authenticated cloud services", () => {
  it.each([
    {url: session.apiBaseUrl, status: 200, body: ""},
    {url: cloudService.url, status: 204, body: null},
    {url: cloudService.url, status: 502, body: ""},
    {url: cloudService.url, status: 503, body: " \n\t "},
  ])("reports an empty session response from $url with HTTP $status", async ({url, status, body}) => {
    const fetch = vi.fn().mockResolvedValue(new Response(body, {status}))
    const endpoint = `${url.endsWith("/api") ? url : `${url}/api`}/session`

    await expect(connectCloudService({...cloudService, url}, {fetchImplementation: fetch})).rejects.toThrow(
      `Service request to ${endpoint} failed (HTTP ${status}): empty response; expected JSON.`,
    )
    expect(fetch).toHaveBeenCalledOnce()
  })

  it("reports malformed session responses with the service URL and HTTP status", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response("<html>Bad gateway</html>", {status: 502}))

    await expect(connectCloudService(cloudService, {fetchImplementation: fetch})).rejects.toThrow(
      "Service request to https://cloud.example/api/session failed (HTTP 502): invalid JSON response.",
    )
  })

  it("preserves service errors with the request URL and HTTP status", async () => {
    const fetch = vi.fn().mockResolvedValue(response({error: {message: "Service unavailable"}}, 503))

    await expect(connectCloudService(cloudService, {fetchImplementation: fetch})).rejects.toThrow(
      "Service request to https://cloud.example/api/session failed (HTTP 503): Service unavailable",
    )
  })

  it("discovers sign-in, submits credentials once, and restores using only a bearer token", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(response({...cloudSession, user: null}))
      .mockResolvedValueOnce(response({session: cloudSession, accessToken: "opaque-token", expiresIn: 3600}))
      .mockResolvedValueOnce(response(cloudSession))
    const before = Date.now()
    const result = await connectCloudService(cloudService, {password: "password-never-saved", fetchImplementation: fetch})
    expect(result.service.accessToken).toBe("opaque-token")
    expect(result.service.expiresAt).toBeGreaterThanOrEqual(before + 3600000)
    expect(result.service).not.toHaveProperty("password")
    expect(fetch.mock.calls[1]).toEqual([cloudSession.signInUrl, expect.objectContaining({
      method: "POST", body: JSON.stringify({username: "ada", password: "password-never-saved"}),
      credentials: "omit", redirect: "error",
    })])
    await connectCloudService(result.service, {fetchImplementation: fetch})
    expect(fetch.mock.calls[2][1].headers.Authorization).toBe("Bearer opaque-token")
    expect(fetch.mock.calls[2][1].body).toBeUndefined()
  })

  it("hands a sign-in to the advertised identity provider without sending the password", async () => {
    const oidc = {issuer: "https://auth.example/realms/edumix", clientId: "webwriter"}
    const providerSession = {...cloudSession, signInUrl: undefined, oidc, user: null}
    const fetch = vi.fn().mockResolvedValue(response(providerSession))
    const failure = await connectCloudService(cloudService, {password: "", fetchImplementation: fetch}).catch(error => error)
    expect(failure).toBeInstanceOf(CloudProviderSignIn)
    expect(failure.oidc).toEqual(oidc)
    expect(fetch).toHaveBeenCalledOnce()
    expect(fetch.mock.calls[0][1].body).toBeUndefined()
  })

  it("keeps the identity provider on a service restored with its bearer token, and rejects an unsafe one", async () => {
    const oidc = {issuer: "https://auth.example/realms/edumix", clientId: "webwriter"}
    const restored = await connectCloudService({...cloudService, accessToken: "keycloak-token"},
      {fetchImplementation: vi.fn().mockResolvedValue(response({...cloudSession, oidc}))})
    expect(restored.session.oidc).toEqual(oidc)
    expect(restored.service.oidc).toEqual(oidc)
    await expect(connectCloudService({...cloudService, accessToken: "keycloak-token"}, {fetchImplementation:
      vi.fn().mockResolvedValue(response({...cloudSession, oidc: {issuer: "http://auth.example/realms/edumix", clientId: "webwriter"}}))}))
      .rejects.toThrow("does not provide a supported WebWriter cloud service")
  })

  it("lets a renewed token replace the old one on an open connection", async () => {
    const fetch = vi.fn().mockImplementation(async () => response({documents: []}))
    const client = new BackendClient({...cloudSession, capabilities: ["documents"]}, fetch, "old-token")
    client.setAccessToken("new-token")
    await client.listDocuments()
    expect(fetch.mock.calls[0][1].headers.Authorization).toBe("Bearer new-token")
  })

  it("lists the AI providers the service offers, and nothing else of its provider API", async () => {
    const provider = {id: "edumix", name: "edumix AI", managed: "backend", inferenceUrl: `${cloudSession.apiBaseUrl}/inference/providers/edumix`}
    const fetch = vi.fn().mockResolvedValueOnce(response({providers: [provider], activeProviderId: "edumix"}))
      .mockResolvedValueOnce(response({providers: "none", activeProviderId: 7}))
    const client = new BackendClient({...cloudSession, capabilities: ["documents", "providers"]}, fetch, "token")
    await expect(client.listAIProviders()).resolves.toEqual({providers: [provider], activeProviderId: "edumix"})
    expect(fetch.mock.calls[0][0]).toBe(`${cloudSession.apiBaseUrl}/providers`)
    expect(fetch.mock.calls[0][1]).toEqual(expect.objectContaining({credentials: "omit", redirect: "error"}))
    expect(fetch.mock.calls[0][1].headers.Authorization).toBe("Bearer token")
    await expect(client.listAIProviders()).resolves.toEqual({providers: [], activeProviderId: null})
    expect(client).not.toHaveProperty("createAIProvider")
    expect(client).not.toHaveProperty("deleteAIProvider")
  })

  it("signs proxied AI requests on its own API and never forwards the token elsewhere", async () => {
    const fetch = vi.fn().mockImplementation(async () => response({data: []}))
    const unauthorized = vi.fn()
    const client = new BackendClient(cloudSession, fetch, "token", unauthorized)
    await client.authorizedFetch(`${cloudSession.apiBaseUrl}/inference/providers/edumix/models`, {headers: {Accept: "application/json"}, credentials: "omit"})
    const own = fetch.mock.calls[0][1] as RequestInit
    expect(new Headers(own.headers).get("Authorization")).toBe("Bearer token")
    expect(new Headers(own.headers).get("Accept")).toBe("application/json")
    expect(own.credentials).toBe("omit")
    for(const url of ["https://api.mistral.ai/v1/models", "https://cloud.example/apix/models", "https://cloud.example/other/models", "http://cloud.example/api/models"]) {
      await client.authorizedFetch(url, {headers: {Authorization: "Bearer upstream-key"}})
      expect(new Headers((fetch.mock.lastCall![1] as RequestInit).headers).get("Authorization")).toBe("Bearer upstream-key")
      await client.authorizedFetch(url)
      expect(new Headers((fetch.mock.lastCall![1] as RequestInit).headers).has("Authorization")).toBe(false)
    }
    // An expired session ends like any other request of the service; an upstream's 401 does not.
    fetch.mockResolvedValue(new Response("Expired", {status: 401}))
    await client.authorizedFetch("https://api.mistral.ai/v1/models")
    expect(unauthorized).not.toHaveBeenCalled()
    await expect(client.authorizedFetch(`${cloudSession.apiBaseUrl}/inference/providers/edumix/chat/completions`, {method: "POST"}))
      .resolves.toHaveProperty("status", 401)
    expect(unauthorized).toHaveBeenCalledOnce()
  })

  it("sends bearer authorization for documents and flags 401 even without JSON", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response("Expired", {status: 401}))
    const unauthorized = vi.fn()
    const client = new BackendClient(cloudSession, fetch, "token", unauthorized)
    await expect(client.listDocuments()).rejects.toThrow("Sign in again")
    expect(unauthorized).toHaveBeenCalledOnce()
    expect(fetch.mock.calls[0][1].headers.Authorization).toBe("Bearer token")
  })

  it("does not send credentials to an advertised sign-in endpoint on another origin", async () => {
    const fetch = vi.fn().mockResolvedValue(response({...cloudSession, signInUrl: "https://other.example/login"}))
    await expect(connectCloudService(cloudService, {password: "secret", fetchImplementation: fetch})).rejects.toThrow("sign-in endpoint")
    expect(fetch).toHaveBeenCalledOnce()
    expect(() => new BackendClient({...cloudSession, collaborationUrl: "wss://other.example"})).toThrow("provider origin")
  })

  it("requires a new access token after password sign-in and rejects expired saved tokens before fetching", async () => {
    const fetch = vi.fn().mockImplementation(async() => response(cloudSession))
    await expect(connectCloudService({...cloudService, accessToken: "old"}, {password: "secret", fetchImplementation: fetch})).rejects.toThrow("Sign in")
    fetch.mockClear()
    await expect(connectCloudService({...cloudService, accessToken: "old", expiresAt: Date.now() - 1}, {fetchImplementation: fetch})).rejects.toThrow("Sign in")
    expect(fetch).not.toHaveBeenCalled()
  })

  it("validates saved tokens against the service and supports the no-auth dev server", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response(null, {status: 401})).mockResolvedValueOnce(response(session))
    await expect(connectCloudService({...cloudService, accessToken: "revoked"}, {fetchImplementation: fetch})).rejects.toThrow("Sign in")
    const dev = await connectCloudService({...cloudService, url: session.apiBaseUrl}, {fetchImplementation: fetch})
    expect(dev.service.authentication).toBe("none")
    expect(fetch.mock.calls[1][0]).toBe("http://localhost:1234/api/session")
  })

  it.each(["", "unused-password"])("accepts a no-auth session from the sign-in form without submitting credentials (%s)", async password => {
    const fetch = vi.fn().mockResolvedValue(response(session))
    const result = await connectCloudService({...cloudService, url: session.apiBaseUrl,
      accessToken: "old-token", expiresAt: Date.now() - 1}, {password, fetchImplementation: fetch})
    expect(result.session).toEqual(session)
    expect(result.service).toMatchObject({authentication: "none"})
    expect(result.service.accessToken).toBeUndefined()
    expect(result.service.expiresAt).toBeUndefined()
    expect(fetch).toHaveBeenCalledOnce()
    expect(fetch.mock.calls[0][1].body).toBeUndefined()
    expect(fetch.mock.calls[0][1].headers).not.toHaveProperty("Authorization")
  })

  it("accepts a private no-auth cloud service from the sign-in form", async () => {
    const privateSession = {...cloudSession, authentication: "none" as const}
    const fetch = vi.fn().mockResolvedValue(response(privateSession))
    const result = await connectCloudService(cloudService, {password: "", fetchImplementation: fetch})
    expect(result.service.authentication).toBe("none")
    expect(fetch).toHaveBeenCalledOnce()
  })

  it.each(["http://127.0.0.1:1234", "http://[::1]:1234/api/"])("uses the development server's canonical loopback URL when connecting to %s", async url => {
    const fetch = vi.fn().mockResolvedValue(response(session))
    const result = await connectCloudService({...cloudService, url}, {fetchImplementation: fetch})
    expect(result.service.url).toBe(session.apiBaseUrl)
    expect(result.session).toEqual(session)
  })

  it.each([
    {...session, apiBaseUrl: "http://localhost:5678/api"},
    {...session, apiBaseUrl: "http://localhost:1234/other/api"},
    {...session, apiBaseUrl: "https://localhost:1234/api"},
    {...session, apiBaseUrl: "https://other.example/api"},
    {...session, kind: "unrelated-service"},
    {...session, user: null},
    {...session, kind: "webwriter-cloud-service"},
  ])("rejects unrelated or mismatched no-auth metadata before submitting credentials ($kind, $apiBaseUrl)", async metadata => {
    const fetch = vi.fn().mockResolvedValue(response(metadata))
    await expect(connectCloudService({...cloudService, url: "http://127.0.0.1:1234"}, {
      password: "unused-password", fetchImplementation: fetch,
    })).rejects.toThrow("supported WebWriter cloud service")
    expect(fetch).toHaveBeenCalledOnce()
    expect(fetch.mock.calls[0][1].body).toBeUndefined()
  })

  it("discovers public metadata on the current host and ignores a different advertised origin", async () => {
    const origin = location.origin
    const metadata = {...cloudSession, apiBaseUrl: `${origin}/api`, user: null,
      signInUrl: `${origin}/api/sign-in`, adminUrl: `${origin}/admin`, collaborationUrl: origin.replace(/^http/, "ws")}
    const fetch = vi.fn().mockResolvedValueOnce(response(metadata)).mockResolvedValueOnce(response(cloudSession))
    expect(await discoverHostBackend(undefined, fetch)).toMatchObject({kind: "webwriter-cloud-service"})
    expect(new URL(fetch.mock.calls[0][0]).origin).toBe(origin)
    expect(fetch.mock.calls[0][1]).toMatchObject({redirect: "error", credentials: "omit", cache: "no-store"})
    expect(await discoverHostBackend(undefined, fetch)).toBeNull()
  })

  it("propagates cancellation while discovering the current host backend", async () => {
    const abort = {name: "AbortError", message: "cancelled"}
    const fetch = vi.fn().mockRejectedValue(abort)
    await expect(discoverHostBackend(undefined, fetch)).rejects.toBe(abort)
    expect(fetch).toHaveBeenCalledOnce()
  })
})

it("manages editing-link sharing through the server", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(response({sharing: {enabled: false}}))
    .mockResolvedValueOnce(response({sharing: {enabled: true, token: "link-token"}}))
    .mockResolvedValueOnce(response({document: {id: "saved", content: "<p>Shared</p>"}}))
  const client = new BackendClient(session, fetch)
  await expect(client.getDocumentSharing("saved")).resolves.toEqual({enabled: false})
  await expect(client.setDocumentSharing("saved", true)).resolves.toEqual({enabled: true, token: "link-token"})
  expect(fetch.mock.calls[1]).toEqual(["http://localhost:1234/api/documents/saved/sharing", expect.objectContaining({method: "PUT", body: JSON.stringify({enabled: true})})])
  await expect(client.getSharedDocument("link-token")).resolves.toEqual({id: "saved", content: "<p>Shared</p>"})
})
