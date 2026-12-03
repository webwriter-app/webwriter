// @vitest-environment node
import {readFileSync} from "node:fs"
import {expect, it, vi} from "vitest"
import config from "../vite.config.js"
import {packageGalleryPath, packageGalleryURL, packageNameFromPath} from "../src/package-gallery-route"
import {LOCAL_PACKAGE_WORKER_FILE} from "../src/local-package-worker-protocol"

const caddy = readFileSync(new URL("../../../Caddyfile", import.meta.url), "utf8")
const caddyAuth = readFileSync(new URL("../../../caddy-entrypoint.sh", import.meta.url), "utf8")
const nginx = readFileSync(new URL("../dev-server/private-testing.nginx.conf.example", import.meta.url), "utf8")
const plugins = config({mode: "test"}).plugins

function middleware(pluginName: string, hook = "configureServer", server = {}) {
  const plugin = plugins.find(({name}: {name: string}) => name === pluginName)
  const use = vi.fn()
  plugin[hook]({...server, middlewares: {use}})
  return use.mock.calls[0][0]
}

it("keeps package deep-link matching in step across the app, Vite, Caddy and nginx", () => {
  const serve = middleware("package-gallery-routes")
  const preview = middleware("package-gallery-routes", "configurePreviewServer")
  const [, caddyPattern] = caddy.match(/^\s*@packagePreview path_regexp packagePreview (\S+)$/m) ?? []
  const [, nginxPattern, nginxTarget] = nginx.match(/^\s*rewrite (\S+) (\S+) break;$/m) ?? []
  expect(caddyPattern).toBeTruthy()
  expect(nginxPattern).toBeTruthy()
  const entry = `${packageGalleryPath}index.html`
  expect(caddy).toContain(`rewrite @packagePreview ${entry}`)
  expect(nginxTarget).toBe(entry)

  for(const [path, name] of [
    [packageGalleryURL("@webwriter/quiz"), "@webwriter/quiz"],
    ["/packages/@w_2/2-test.v1", "@w_2/2-test.v1"],
    ["/packages/@webwriter/Quiz", null],
    ["/packages/@webwriter/.quiz", null],
    ["/packages/@webwriter/quiz/extra", null],
    ["/packages/quiz/", null],
  ] as const) {
    expect(packageNameFromPath(path)).toBe(name)
    expect(new RegExp(caddyPattern).test(path)).toBe(Boolean(name))
    expect(new RegExp(nginxPattern).test(path)).toBe(Boolean(name))
    for(const run of [serve, preview]) {
      const request = {method: "GET", url: `${path}?lang=de`}
      const next = vi.fn()
      run(request, {}, next)
      expect(next).toHaveBeenCalledOnce()
      expect(request.url).toBe(`${name ? entry : path}?lang=de`)
    }
  }
})

it("uses permanent legacy gallery redirects to the package gallery", () => {
  const route = middleware("package-gallery-routes")
  for(const path of ["/gallery", "/gallery/"]) {
    expect(caddy).toContain(`redir ${path} ${packageGalleryPath} 308`)
    expect(nginx).toContain(`location = ${path} { return 308 ${packageGalleryPath}$is_args$args; }`)
    const writeHead = vi.fn()
    const end = vi.fn()
    route({method: "HEAD", url: `${path}?lang=de`}, {writeHead, end}, vi.fn())
    expect(writeHead).toHaveBeenCalledWith(308, {Location: `${packageGalleryPath}?lang=de`})
    expect(end).toHaveBeenCalledOnce()
  }
})

it("keeps the production worker URL in Caddy policy and serves it inside the Vite base scope", async () => {
  const workerPath = `/${LOCAL_PACKAGE_WORKER_FILE}`
  expect(caddy.match(/^\s*@nocache path (.+)$/m)?.[1].split(/\s+/)).toContain(workerPath)
  expect(caddyAuth).toContain(`method GET HEAD\\n\\t\\tpath ${workerPath}\\n`)

  const transformRequest = vi.fn().mockResolvedValue({code: "export {}"})
  const route = middleware("local-package-service-worker-root", "configureServer", {config: {base: "/nested/"}, transformRequest})
  const setHeader = vi.fn()
  const end = vi.fn()
  const next = vi.fn()
  await route({url: `/nested${workerPath}`}, {setHeader, end}, next)
  expect(transformRequest).toHaveBeenCalledWith("/src/local-package-service-worker.ts")
  expect(setHeader).toHaveBeenCalledWith("Service-Worker-Allowed", "/nested/")
  expect(end).toHaveBeenCalledWith("export {}")
  expect(next).not.toHaveBeenCalled()
  await route({url: workerPath}, {}, next)
  expect(next).toHaveBeenCalledOnce()
})
