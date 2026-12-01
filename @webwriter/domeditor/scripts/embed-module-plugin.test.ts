// @vitest-environment node
import {mkdtemp, realpath, rm, writeFile} from 'node:fs/promises'
import {createServer as createHTTPServer} from 'node:http'
import type {AddressInfo} from 'node:net'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {build, type Rollup} from 'vite'
import {describe, expect, it} from 'vitest'
import {embedModulePlugin, entryFileNames} from './embed-module-plugin.mjs'

describe('embedModulePlugin', () => {
  it('names the embed entry stably and hashes every other entry', () => {
    expect(entryFileNames({name: 'embed/dom-editor'})).toBe('embed/dom-editor.js')
    expect(entryFileNames({name: 'editor-entry'})).toBe('assets/[name]-[hash].js')
  })

  it('keeps the embed entry\'s exports in a build, where an app build drops them otherwise', async () => {
    // The real path: macOS's temp folder is a symlink, which the bundler would see as outside the root.
    const root = await realpath(await mkdtemp(join(tmpdir(), 'embed-module-')))
    try {
      await writeFile(join(root, 'entry.js'), 'export const ready = Promise.resolve("editor")\n')
      await writeFile(join(root, 'index.html'), '<!doctype html><p>app</p>\n')
      const result = await build({root, configFile: false, logLevel: 'silent', plugins: [embedModulePlugin()], build: {
        write: false,
        rollupOptions: {input: {index: join(root, 'index.html'), 'embed/dom-editor': join(root, 'entry.js')}, output: {entryFileNames}},
      }})
      const outputs = (Array.isArray(result) ? result : [result]) as Rollup.RollupOutput[]
      const embed = outputs.flatMap(output => output.output).find(file => file.fileName === 'embed/dom-editor.js')
      expect(embed?.type === 'chunk' ? embed.exports : []).toEqual(['ready'])
    }
    finally {
      await rm(root, {recursive: true, force: true})
    }
  })

  it('answers the stable address on the development server with the source entry, for any origin', async () => {
    const plugin = embedModulePlugin()
    plugin.configResolved({base: '/'})
    const handlers: ((request: any, response: any, next: () => void) => void)[] = []
    plugin.configureServer({middlewares: {use: (handler: any) => handlers.push(handler)}})
    const http = createHTTPServer((request, response) => handlers[0]!(request, response, () => { response.statusCode = 404; response.end() }))
    await new Promise<void>(resolve => http.listen(0, '127.0.0.1', resolve))
    try {
      const base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`
      const module = await fetch(`${base}/embed/dom-editor.js?v=1`)
      expect(module.status).toBe(200)
      expect(module.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
      expect(module.headers.get('access-control-allow-origin')).toBe('*')
      expect(await module.text()).toBe('export * from "/src/embed-entry.ts"\n')
      expect((await fetch(`${base}/embed/other.js`)).status).toBe(404)
    }
    finally {
      await new Promise(resolve => http.close(resolve))
    }
  })
})
