import {execFileSync, spawn} from "node:child_process"
import {createHash, createPublicKey} from "node:crypto"
import {createServer as createHTTPSServer} from "node:https"
import {existsSync} from "node:fs"
import {mkdtemp, readFile, rm, writeFile} from "node:fs/promises"
import {createServer as createNetServer} from "node:net"
import {tmpdir} from "node:os"
import {join} from "node:path"
import {createServer} from "vite"
import ts from "typescript"
import {checkSelectionInput, selectionInputChecks} from "./selection-input.mjs"

// Read the checks without loading the browser module or running its fixtures.
async function checkNames(file) {
  const source = ts.createSourceFile(file, await readFile(new URL(`../tests/${file}`, import.meta.url), "utf8"), ts.ScriptTarget.Latest)
  const names = new Set()
  const visit = node => {
    if(ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "check") {
      const [name] = node.arguments
      if(!name || !ts.isStringLiteral(name)) throw new Error(`${file}: native check names must be string literals`)
      if(names.has(name.text)) throw new Error(`${file}: duplicate native check "${name.text}"`)
      names.add(name.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  if(names.size === 0) throw new Error(`${file}: no native checks found`)
  return [...names]
}

const mathVisual = process.argv.includes("--math-visual")
const performanceMode = process.argv.includes("--performance")
const widgetStateDiagnostics = process.argv.includes("--widget-state-diagnostics")
const widgetStateMode = process.argv.includes("--widget-state-benchmark") || widgetStateDiagnostics
const widgetStorageMode = process.argv.includes("--widget-data-storage")
const widgetAggregationMode = process.argv.includes("--widget-aggregation")
const importMapMode = process.argv.includes("--import-map")
const smoke = process.argv.includes("--smoke")
const browserArgument = process.argv.find(argument => argument.startsWith("--browser="))?.slice("--browser=".length)
const browserName = browserArgument ?? "chromium"
const expectedChecks = await checkNames(smoke ? "browser-smoke.ts" : "native-browser.ts")
if(smoke && browserName === "chromium") expectedChecks.push(...selectionInputChecks.keys())
const checkFilter = process.argv.find(argument => argument.startsWith("--filter="))?.slice("--filter=".length)
const filteredChecks = checkFilter ? expectedChecks.filter(name => name.includes(checkFilter)) : expectedChecks
const selectionInput = filteredChecks.filter(name => selectionInputChecks.has(name))
if(checkFilter && (!filteredChecks.length || mathVisual || importMapMode || performanceMode || widgetStateMode || widgetStorageMode || widgetAggregationMode)) throw new Error("The filter must match a native check")
if(!["chromium", "firefox", "webkit"].includes(browserName)) throw new Error(`Unsupported native browser: ${browserName}`)
if(browserName !== "chromium" && !smoke) throw new Error("Firefox and WebKit are supported by --smoke only")
const chrome = process.env.CHROME_BIN ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
const firefox = process.env.FIREFOX_BIN ?? "/Applications/Firefox.app/Contents/MacOS/firefox"
const bundledXcodeDeveloperDir = "/Applications/Xcode.app/Contents/Developer"
const swiftDeveloperDir = process.env.WEBKIT_DEVELOPER_DIR ?? process.env.DEVELOPER_DIR
  ?? (existsSync(`${bundledXcodeDeveloperDir}/Toolchains/XcodeDefault.xctoolchain/usr/bin/swift`)
    ? bundledXcodeDeveloperDir
    : undefined)
const expectedImportMapChecks = await checkNames("import-map-browser.ts")
let reportResult
let activeCheck
const completedChecks = []
const resultPromise = new Promise(resolve => { reportResult = resolve })
const resultPlugin = {
  name: "native-result",
  configureServer(server) {
    server.middlewares.use((request, response, next) => {
      if(request.url === "/__native-check" && request.method === "POST") {
        const chunks = []
        request.on("data", chunk => chunks.push(chunk))
        request.on("end", () => {
          const check = JSON.parse(Buffer.concat(chunks).toString())
          completedChecks.push(check)
          if(check.error) process.stdout.write(`Failed: ${check.name}: ${check.error}\n`)
          response.end()
        })
        return
      }
      if(request.url === "/__native-progress" && request.method === "POST") {
        let name = ""
        request.on("data", chunk => { name += chunk })
        request.on("end", () => {
          activeCheck = name
          process.stdout.write(`Running: ${name}\n`)
          response.end()
        })
        return
      }
      if(request.url === "/__native-scoped-registry.js") {
        void import("../../runtime/build.mjs").then(({buildRuntime}) => buildRuntime()).then(({assets}) => {
          // Give the widget module time to arrive before the deferred registry.
          setTimeout(() => {
            response.setHeader("Content-Type", "text/javascript; charset=utf-8")
            response.end(assets["scoped-registry"].source)
          }, 200)
        }).catch(next)
        return
      }
      if(request.url?.startsWith("/__webwriter/local-packages/live-fixture/")) {
        const name = request.url.slice("/__webwriter/local-packages/live-fixture/".length).split("?")[0]
        if(!["widget.js", "label.js", "widget.css", "icon.svg"].includes(name)) return next()
        void readFile(new URL(`../tests/local-live-fixture/${name}`, import.meta.url)).then(source => {
          response.setHeader("Content-Type", name.endsWith(".css") ? "text/css" : name.endsWith(".svg") ? "image/svg+xml" : "text/javascript")
          response.end(source)
        }, next)
        return
      }
      if(request.url?.startsWith("/tests/import-map-fixture/")) {
        const name = request.url.slice("/tests/import-map-fixture/".length).split("?")[0]
        const fixtures = ["a.js", "b.js", "shared.js", "pure-entry.js", ...["package.json", "index.js", "used.js", "unused.js"].map(file => `pure-fixture@1.0.0/${file}`)]
        if(!fixtures.includes(decodeURIComponent(name))) return next()
        void readFile(new URL(`../tests/import-map-fixture/${decodeURIComponent(name)}`, import.meta.url)).then(source => {
          response.setHeader("Content-Type", name.endsWith(".json") ? "application/json" : "text/javascript; charset=utf-8")
          response.end(source)
        }, next)
        return
      }
      if(request.method !== "POST" || request.url !== "/__native-result") return next()
      const chunks = []
      request.on("data", chunk => chunks.push(chunk))
      request.on("end", () => {
        try { reportResult(JSON.parse(Buffer.concat(chunks).toString())) }
        catch(error) { reportResult({error: String(error)}) }
        response.end("ok")
      })
    })
  },
}

// Vite treats port 0 as its default port. Reserve a free loopback port first,
// then require that exact port so a concurrent run cannot silently redirect us.
const port = await new Promise((resolve, reject) => {
  const probe = createNetServer().once("error", reject).listen(0, "127.0.0.1", () => {
    const address = probe.address()
    probe.close(error => {
      if(error) reject(error)
      else if(!address || typeof address === "string") reject(new Error("No loopback port available"))
      else resolve(address.port)
    })
  })
})
const profile = await mkdtemp(join(tmpdir(), "domeditor-native-"))
const vite = await createServer({
  // Concurrent dev/test servers must not replace this browser's optimized
  // module graph while its lazy fixtures are still importing dependencies.
  cacheDir: join(profile, "vite-cache"),
  optimizeDeps: {include: ["harper.js", "harper.js/slimBinary", "fontkitten"]},
  ...(widgetStateMode || widgetStorageMode ? {logLevel: "silent"} : {}),
  plugins: [resultPlugin],
  server: {host: "127.0.0.1", port, strictPort: true, hmr: false, watch: null},
})
if(browserName === "firefox") {
  await writeFile(join(profile, "user.js"), [
    'user_pref("app.update.enabled", false);',
    'user_pref("browser.aboutwelcome.enabled", false);',
    'user_pref("browser.shell.checkDefaultBrowser", false);',
    'user_pref("browser.startup.page", 0);',
    'user_pref("browser.startup.homepage_override.mstone", "ignore");',
    'user_pref("browser.newtabpage.enabled", false);',
    'user_pref("datareporting.policy.dataSubmissionEnabled", false);',
    // Exercise the single-import-map behavior that still exists in Firefox releases.
    'user_pref("dom.multiple_import_maps.enabled", false);',
    'user_pref("toolkit.telemetry.reportingpolicy.firstRun", false);',
    "",
  ].join("\n"))
}
let browser
let browserClosed
let hasClosed = false
let timeout
let liveServer
let embedServer
try {
  let embedOrigin
  let embedCertificatePin
  if(!smoke && !mathVisual && !importMapMode && !performanceMode && !widgetStateMode && !widgetStorageMode && !widgetAggregationMode
    && filteredChecks.includes("remote websites retain their origin in editing, preview and exports")) {
    const keyFile = join(profile, "embed-key.pem"), certificateFile = join(profile, "embed-cert.pem")
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", keyFile,
      "-out", certificateFile, "-days", "1", "-subj", "/CN=127.0.0.1"], {stdio: "ignore"})
    const key = await readFile(keyFile), cert = await readFile(certificateFile)
    embedCertificatePin = createHash("sha256").update(createPublicKey(key).export({type: "spki", format: "der"})).digest("base64")
    const html = await readFile(new URL("../tests/fixtures/remote-website.html", import.meta.url))
    embedServer = createHTTPSServer({key, cert}, (request, response) => {
      if(request.method !== "GET" || !["/", "/data.json"].includes(request.url?.split("?")[0])) {
        response.writeHead(404).end()
        return
      }
      const json = request.url === "/data.json"
      // Deliberately omit CORS headers: opaque sandbox origins must fail this fetch.
      response.setHeader("Content-Type", json ? "application/json" : "text/html; charset=utf-8")
      response.end(json ? JSON.stringify({lesson: "Remote lesson"}) : html)
    })
    await new Promise((resolve, reject) => embedServer.once("error", reject).listen(0, "127.0.0.1", resolve))
    embedOrigin = `https://127.0.0.1:${embedServer.address().port}`
  }
  await vite.listen()
  let liveServerURL
  if(!smoke && !mathVisual && !importMapMode && !performanceMode && !widgetStateMode && !widgetStorageMode && !widgetAggregationMode
    && filteredChecks.some(name => name.startsWith("standalone live learners"))) {
    const {createDevServer} = await import("../dev-server/server.mjs")
    liveServer = await createDevServer({vite: false, port: 0, dataDirectory: join(profile, "live-session"),
      appOrigin: `http://127.0.0.1:${port}`, editorOrigin: `http://localhost:${port}`})
    const address = await liveServer.listen()
    liveServerURL = address.url.replace(/^http/, "ws")
  }
  const errors = []
  const url = `http://127.0.0.1:${port}/tests/${widgetAggregationMode ? "widget-aggregation" : widgetStorageMode ? "widget-data-storage" : widgetStateMode ? "widget-state-benchmark" : performanceMode ? "performance" : smoke ? "browser-smoke" : mathVisual ? "math-visual" : importMapMode ? "import-map-browser" : "native-browser"}.html?run${widgetStateDiagnostics ? "&diagnostics" : ""}${checkFilter ? `&filter=${encodeURIComponent(checkFilter)}` : ""}${liveServerURL ? `&liveServer=${encodeURIComponent(liveServerURL)}` : ""}${embedOrigin ? `&embedOrigin=${encodeURIComponent(embedOrigin)}` : ""}`
  const command = browserName === "webkit" ? "xcrun" : browserName === "firefox" ? firefox : chrome
  const args = browserName === "webkit" ? ["swift", "scripts/native-webkit.swift", url]
    : browserName === "firefox" ? ["--headless", "--no-remote", "--new-instance", "--profile", profile, url]
    // Exercise editor autoplay suppression even when Chrome permits playback.
    : ["--headless=new", "--disable-gpu", "--disable-software-rasterizer", "--no-first-run", "--disable-popup-blocking", "--autoplay-policy=no-user-gesture-required",
      // Trust only this run's disposable fixture key in its isolated browser profile.
      ...(embedCertificatePin ? [`--ignore-certificate-errors-spki-list=${embedCertificatePin}`] : []),
      ...(selectionInput.length ? ["--remote-debugging-pipe"] : []),
      ...(performanceMode ? ["--window-size=1920,1080"] : []), `--user-data-dir=${profile}`, url]
  browser = spawn(command, args, {
    stdio: selectionInput.length ? ["ignore", "ignore", "pipe", "pipe", "pipe"] : ["ignore", "ignore", "pipe"],
    // Keep each disposable browser and its helpers in an owned process group.
    detached: process.platform !== "win32",
    ...(browserName === "webkit" && swiftDeveloperDir
      ? {env: {...process.env, DEVELOPER_DIR: swiftDeveloperDir}}
      : {}),
  })
  browser.stderr.on("data", chunk => errors.push(chunk))
  browserClosed = new Promise(resolve => browser.once("exit", (exitCode, signal) => {
    hasClosed = true
    resolve({error: `Native browser closed before reporting (${exitCode ?? signal})`})
  }))
  const failedToStart = new Promise(resolve => browser.once("error", error => resolve({error: String(error)})))
  const timedOut = new Promise(resolve => {
    // The full regression suite runs its iframe and layout checks serially.
    const timeoutMs = widgetStateMode || widgetStorageMode ? 600000 : mathVisual || importMapMode ? 60000 : browserName === "webkit" ? 90000 : browserName === "firefox" ? 60000
      : !smoke && !checkFilter && !performanceMode && !widgetAggregationMode ? 600000 : checkFilter ? 120000 : 30000
    timeout = setTimeout(() => resolve({error: `Native browser timed out${activeCheck ? ` while running: ${activeCheck}` : ""}`, checks: completedChecks}), timeoutMs)
  })
  const result = await Promise.race([resultPromise, browserClosed, failedToStart, timedOut])
  clearTimeout(timeout)
  const checks = Array.isArray(result?.checks) ? result.checks : []
  if(selectionInput.length && !result?.error) checks.push(...await checkSelectionInput(browser, url, selectionInput))
  const valid = !result?.error && (widgetAggregationMode ? checks.length === 13 && checks.every(check => typeof check?.name === "string")
    : widgetStorageMode ? checks.length === 15 && result.samples?.length === 72 && result.paced?.length === 1
    : widgetStateMode ? checks.length === 1 && checks[0].name === "widget state benchmark"
    && checks[0].samples?.length === (widgetStateDiagnostics ? 30 : 180) && result.paced?.length === (widgetStateDiagnostics ? 0 : 27)
    : performanceMode ? checks.length === 5 && ["hover float candidates", "local and remote reconciliation", "frame replica updates", "unchanged widget data", "catalog rendering and Lit settling"].every(name => checks.some(check => check?.name === name))
    : importMapMode ? checks.length === expectedImportMapChecks.length && expectedImportMapChecks.every(name => checks.some(check => check?.name === name))
    : mathVisual ? checks.length >= 4640 && new Set(checks.map(check => check.name)).size === checks.length
    : checks.length === filteredChecks.length
    && filteredChecks.every(name => checks.some(check => check?.name === name)))
    && checks.every(check => check && typeof check.name === "string" && check.error === undefined)
  process.stdout.write(JSON.stringify(widgetStateMode || widgetStorageMode ? result : checks, null, 2) + "\n")
  if(!valid) {
    if(!result?.error && !widgetAggregationMode && !widgetStorageMode && !widgetStateMode && !performanceMode && !importMapMode && !mathVisual) {
      const missing = filteredChecks.filter(name => !checks.some(check => check?.name === name))
      if(missing.length) process.stderr.write(`Missing native checks: ${missing.join(", ")}\n`)
    }
    process.stderr.write(`${result?.error ?? "Native checks failed"}\n${mathVisual && checks.length ? "" : Buffer.concat(errors).toString()}`)
    process.exitCode = 1
  }
  else if(result.standaloneWebsiteHTML) {
    const filename = join(profile, "website-export.html")
    await writeFile(filename, result.standaloneWebsiteHTML)
    execFileSync(process.execPath, ["scripts/sandbox-standalone.mjs", `--website=${filename}`], {stdio: "inherit", timeout: 30000})
  }
}
finally {
  clearTimeout(timeout)
  if(browser && !hasClosed) {
    const stopBrowser = signal => {
      if(process.platform === "win32" || !browser.pid) return browser.kill(signal)
      try { process.kill(-browser.pid, signal) }
      catch(error) { if(error.code !== "ESRCH") throw error }
    }
    stopBrowser("SIGTERM")
    // Wait for the browser process; crash reporters can retain its stderr pipe.
    const forceKill = setTimeout(() => stopBrowser("SIGKILL"), 1000)
    try { await browserClosed }
    finally { clearTimeout(forceKill) }
  }
  browser?.stderr.destroy()
  await vite.close()
  await liveServer?.close()
  if(embedServer) await new Promise(resolve => embedServer.close(resolve))
  await rm(profile, {recursive: true, force: true, maxRetries: 4, retryDelay: 300})
}
