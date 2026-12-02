import { fileURLToPath } from 'url'
import {existsSync, realpathSync} from 'node:fs'
import {basename, resolve} from 'node:path'
import {build} from 'esbuild'
import { defineConfig, loadEnv, normalizePath } from 'vite'
import {configDefaults} from 'vitest/config'
import {componentLicensesPlugin} from './scripts/component-licenses.mjs'
import {referenceFormatterPlugin} from './scripts/reference-formatter-plugin.mjs'
import {distributionReaderPlugin} from './scripts/distribution-reader-plugin.mjs'
import {documentationPlugin} from './scripts/documentation-plugin.mjs'
import {liveExampleRuntimes} from './scripts/live-example-runtimes.mjs'
import {siteHeaderPlugin} from './scripts/site-header.mjs'
import {appEntryUrlsPlugin} from './scripts/app-entry-urls.mjs'
import {appVersionPlugin} from './scripts/app-version.mjs'
import {runtimeConfigPlugin} from './scripts/runtime-config.mjs'
import {canvasSnapshotPlugin} from './scripts/canvas-snapshot-plugin.mjs'
import {documentThemeStylesheetsPlugin, documentThemesPlugin} from './scripts/document-themes-plugin.mjs'
import {embedModuleName, embedModulePlugin, entryFileNames} from './scripts/embed-module-plugin.mjs'
import {minifiedReaderSourcePlugin} from './scripts/minified-reader-source-plugin.mjs'
import {packageGalleryPath, packageNameFromPath} from './src/package-gallery-route.ts'
import {LOCAL_PACKAGE_WORKER_FILE as localPackageWorkerFile} from './src/local-package-worker-protocol.ts'

function packageGalleryRoutes() {
  const install = server => { server.middlewares.use((request, response, next) => {
    if(!["GET", "HEAD"].includes(request.method)) return next()
    const [path, query = ""] = (request.url ?? "").split(/\?(.*)/s)
    if(path === "/gallery/" || path === "/gallery") {
      response.writeHead(308, {Location: packageGalleryPath + (query ? `?${query}` : "")})
      response.end()
      return
    }
    if(packageNameFromPath(path)) request.url = packageGalleryPath + "index.html" + (query ? `?${query}` : "")
    next()
  }) }
  return {name: "package-gallery-routes", configureServer: install, configurePreviewServer: install}
}

const localPackageWorkerSource = fileURLToPath(new URL('./src/local-package-service-worker.ts', import.meta.url))

function classicFrameShellPlugin() {
  const shell = fileURLToPath(new URL('./frame-shell.html', import.meta.url))
  let config
  return {
    name: 'classic-frame-shell',
    configResolved(value) { config = value },
    transformIndexHtml: {
      order: 'post',
      async handler(html, {filename}) {
        if(filename !== shell) return
        // document.open() retains the module loader. Keep the shell free of
        // modules so the document it writes can register its first import map.
        const result = await build({
          absWorkingDir: config.root,
          entryPoints: ['src/frame-shell.ts'],
          bundle: true,
          format: 'iife',
          platform: 'browser',
          target: 'es2022',
          minify: config.command === 'build',
          write: false,
          // VITE_EDUMIX_URL: the edumix that may embed the editor (frame-origins.ts).
          define: Object.fromEntries(['BASE_URL', 'VITE_APP_ORIGIN', 'VITE_EDITOR_ORIGIN', 'VITE_EDUMIX_URL'].map(key => [
            `import.meta.env.${key}`, JSON.stringify(config.env[key]) ?? 'undefined',
          ])),
        })
        const source = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')
        return html.replace(/<script type="module" src="[^"]*\/@vite\/client"><\/script>\s*/, '')
          .replace('<script id="webwriter-frame-shell"></script>', () => `<script>${source}</script>`)
      },
    },
  }
}

function localPackageServiceWorkerPlugin() {
  let config
  return {
    name: 'local-package-service-worker-root',
    configResolved(value) { config = value },
    async buildStart() {
      if(config.command !== 'build') return
      // Keep the worker independent of the app's shared chunks so the proxy
      // can allow service worker installation at one stable URL.
      const result = await build({
        absWorkingDir: config.root,
        entryPoints: [localPackageWorkerSource],
        outfile: resolve(config.root, config.build.outDir, localPackageWorkerFile),
        bundle: true,
        platform: 'browser',
        format: 'esm',
        target: config.build.target || undefined,
        minify: Boolean(config.build.minify),
        sourcemap: config.build.sourcemap === 'hidden' ? 'external' : config.build.sourcemap,
        define: {'import.meta.env.BASE_URL': JSON.stringify(config.env.BASE_URL)},
        metafile: true,
        write: false,
      })
      for(const input of Object.keys(result.metafile.inputs)) this.addWatchFile(resolve(config.root, input))
      for(const file of result.outputFiles) {
        const fileName = basename(file.path)
        if(fileName !== localPackageWorkerFile && fileName !== `${localPackageWorkerFile}.map`) {
          this.error(`Unexpected local package service worker output: ${fileName}`)
        }
        this.emitFile({type: 'asset', fileName, source: file.contents})
      }
    },
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const basePath = new URL(server.config.base, 'http://localhost').pathname.replace(/\/?$/, '/')
        const workerPath = `${basePath}${localPackageWorkerFile}`
        if (request.url?.split('?')[0] !== workerPath) {
          next()
          return
        }
        try {
          const transformed = await server.transformRequest('/src/local-package-service-worker.ts')
          if (!transformed) {
            next()
            return
          }
          response.statusCode = 200
          response.setHeader('Content-Type', 'application/javascript; charset=utf-8')
          response.setHeader('Service-Worker-Allowed', basePath)
          response.end(transformed.code)
        }
        catch {
          next()
        }
      })
    },
  }
}

export default defineConfig(({mode}) => {
  const root = fileURLToPath(new URL('.', import.meta.url))
  const configuredDataDirectory = loadEnv(mode, root, 'WEBWRITER_DEV_DATA_DIR').WEBWRITER_DEV_DATA_DIR
  const privateDirectories = configuredDataDirectory ? [resolve(root, configuredDataDirectory)] : []
  for(const directory of [...privateDirectories]) if(existsSync(directory)) privateDirectories.push(realpathSync(directory))
  const privatePaths = [...new Set(privateDirectories)].map(path => `${normalizePath(path).replace(/[?*\[\]{}()!+@]/g, "\\$&")}/**`)
  return {
    plugins: [appVersionPlugin(), runtimeConfigPlugin(), appEntryUrlsPlugin(), packageGalleryRoutes(), siteHeaderPlugin(), documentationPlugin(), liveExampleRuntimes(), classicFrameShellPlugin(), localPackageServiceWorkerPlugin(), componentLicensesPlugin(fileURLToPath(new URL('./package.json', import.meta.url))),
      referenceFormatterPlugin(fileURLToPath(new URL('./src/reference-format.ts', import.meta.url))),
      distributionReaderPlugin(), canvasSnapshotPlugin(), documentThemesPlugin(), documentThemeStylesheetsPlugin(), embedModulePlugin(), minifiedReaderSourcePlugin()],
    appType: "mpa",
    experimental: {
      // Built files a module refers to (preloads, asset URLs) resolve against that module, so a page
      // that embeds the editor (src/embed-entry.ts) loads them from WebWriter rather than from itself.
      renderBuiltUrl: (filename, {hostType}) => hostType === "js" ? {relative: true} : undefined,
    },
    server: {
      // Preserve Vite's default secret-file exclusions and protect the backend
      // data even when running the standalone frontend development server.
      fs: {deny: [".env", ".env.*", "*.{crt,pem}", "**/.git/**", "**/.webwriter-dev/**", ...privatePaths]},
    },
    publicDir: "static-assets",
    resolve: {
      dedupe: ["yjs"],
    },
    // Static-route fixtures can opt out of the background dependency crawl.
    optimizeDeps: process.env.VITEST && process.env.WEBWRITER_TEST_STATIC_ROUTES === "1" ? {noDiscovery: true} : {
      // Lazy review modules and workers can be outside the initial dependency crawl.
      // Discovering these on first use would re-optimize dependencies and reload the page.
      include: ["onnxruntime-web/wasm", "axe-core"],
    },
    test: {
      // Hidden tooling directories can contain complete worktrees with stale tests.
      exclude: [...configDefaults.exclude, "**/dist/**", "**/.*/**"],
      coverage: {
        provider: "v8",
        include: ["src/**/*.{js,ts}"],
        exclude: ["src/**/*.{test,spec,test-utils}.{js,ts}", "src/**/*.d.ts"],
        reportOnFailure: true,
        reporter: ["text", "html", "json", "json-summary"],
        reportsDirectory: "./coverage",
        thresholds: {
          "src/**/*.ts": {
            statements: 87.18,
            branches: 81.75,
            functions: 89.5,
            lines: 90.85,
          },
        },
      },
      execArgv: ["--max-old-space-size=8192"],
      // DOM-heavy integration cases can pause for CSS parsing and GC in full runs.
      testTimeout: 10_000,
      // Vitest 4 restores spies without clearing their retained DOM call history.
      clearMocks: true,
      css: true,
      setupFiles: ["./tests/setup-happy-dom.mjs"],
      environmentOptions: {
        happyDOM: {
          settings: {
            disableCSSFileLoading: true,
            navigation: {disableChildFrameNavigation: true},
            disableJavaScriptFileLoading: true,
            handleDisabledFileLoadingAsSuccess: true,
          },
        },
      },
      // Happy DOM's CSS parsing and nested iframe tasks need headroom during
      // full runs; a CPU percentage still saturates machines with many cores.
      maxWorkers: 2,
      server: {
        deps: {
          inline: ["y-protocols", "y-websocket", "lib0"],
        },
      },
    },
    build: {
        emptyOutDir: true,
        chunkSizeWarningLimit: 1000,
        sourcemap: true,
        rollupOptions: {
          input: {
            index: fileURLToPath(new URL("./index.html", import.meta.url)),
            packages: fileURLToPath(new URL("./packages/index.html", import.meta.url)),
            examples: fileURLToPath(new URL("./examples/index.html", import.meta.url)),
            "legal-notice": fileURLToPath(new URL("./legal_notice/index.html", import.meta.url)),
            "site-entry": fileURLToPath(new URL("./src/site-entry.ts", import.meta.url)),
            documentation: fileURLToPath(new URL("./dev-server/documentation.js", import.meta.url)),
            "gallery-preview-entry": fileURLToPath(new URL("./src/gallery-preview-entry.ts", import.meta.url)),
            editor: fileURLToPath(new URL("./editor/index.html", import.meta.url)),
            live: fileURLToPath(new URL("./live/index.html", import.meta.url)),
            "docs-preview": fileURLToPath(new URL("./docs/widgets/examples/preview.html", import.meta.url)),
            "docs-hello": fileURLToPath(new URL("./docs/widgets/examples/hello.html", import.meta.url)),
            "frame-shell": fileURLToPath(new URL("./frame-shell.html", import.meta.url)),
            "sign-in-callback": fileURLToPath(new URL("./sign-in-callback.html", import.meta.url)),
            "editor-entry": fileURLToPath(new URL("./src/editor-entry.ts", import.meta.url)),
            "preview-entry": fileURLToPath(new URL("./src/preview-entry.ts", import.meta.url)),
            // Other pages import the editor from here (src/embed-entry.ts).
            [embedModuleName]: fileURLToPath(new URL("./src/embed-entry.ts", import.meta.url)),
            "live-learner-entry": fileURLToPath(new URL("./src/live-learner-entry.ts", import.meta.url)),
          },
          output: {
            entryFileNames,
          },
        },
    }
  }
})
