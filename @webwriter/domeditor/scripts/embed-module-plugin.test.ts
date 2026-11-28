import {createServer as createHTTPServer} from 'node:http'
import type {AddressInfo} from 'node:net'
import {describe, expect, it} from 'vitest'
import {embedModulePlugin, entryFileNames} from './embed-module-plugin.mjs'

describe('embedModulePlugin', () => {
  it('names the embed entry stably and hashes every other entry', () => {
    expect(entryFileNames({name: 'embed/dom-editor'})).toBe('embed/dom-editor.js')
    expect(entryFileNames({name: 'editor-entry'})).toBe('assets/[name]-[hash].js')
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
