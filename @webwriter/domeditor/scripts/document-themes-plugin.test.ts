import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer as createHTTPServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { build, createServer } from 'vite'
import { documentThemeStylesheetPath, documentThemeStylesheetsPlugin } from './document-themes-plugin.mjs'

const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

// A project whose themes module stands in for src/document-themes.ts.
async function project() {
  const root = await mkdtemp(path.join(await realpath(tmpdir()), 'webwriter-document-themes-'))
  tempDirs.push(root)
  await writeFile(path.join(root, 'themes.js'),
    'export const documentThemes = [{value: "base", source: "@layer webwriter-theme{p{margin:0}}"}, {value: "water", source: "body{color:blue}"}]')
  await writeFile(path.join(root, 'index.html'), '<!doctype html><html><head></head><body></body></html>')
  return root
}

const plugin = () => documentThemeStylesheetsPlugin({ moduleId: '/themes.js', plugins: () => [] })

describe('documentThemeStylesheetsPlugin', () => {
  it('writes every bundled theme as a stylesheet of its own into the build', async () => {
    const root = await project()
    const outDir = path.join(root, 'dist')
    await build({ configFile: false, root, plugins: [plugin()], logLevel: 'silent', build: { emptyOutDir: true, outDir } })
    expect(await readFile(path.join(outDir, 'document-themes', 'base.css'), 'utf8')).toBe('@layer webwriter-theme{p{margin:0}}')
    expect(await readFile(path.join(outDir, 'document-themes', 'water.css'), 'utf8')).toBe('body{color:blue}')
  })

  it('takes only a plain theme name from the path', () => {
    expect(documentThemeStylesheetPath.exec('/document-themes/base.css')?.[1]).toBe('base')
    for (const path of ['/document-themes/../themes.js', '/document-themes/a/b.css', '/document-themes/Base.css', '/x/document-themes/base.css']) {
      expect(documentThemeStylesheetPath.test(path)).toBe(false)
    }
  })

  it('serves them from the dev server, uncached, and nothing else under the path', async () => {
    const root = await project()
    const vite = await createServer({ configFile: false, root, plugins: [plugin()], logLevel: 'silent', appType: 'custom',
      server: { middlewareMode: true, hmr: false, ws: false } })
    const http = createHTTPServer(vite.middlewares)
    await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
    try {
      const base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`
      const theme = await fetch(`${base}/document-themes/base.css?v=1`)
      expect(theme.status).toBe(200)
      expect(theme.headers.get('content-type')).toBe('text/css; charset=utf-8')
      expect(theme.headers.get('cache-control')).toBe('no-cache')
      expect(await theme.text()).toBe('@layer webwriter-theme{p{margin:0}}')
      expect((await fetch(`${base}/document-themes/unknown.css`)).status).toBe(404)
    }
    finally {
      await new Promise((resolve) => http.close(resolve))
      await vite.close()
    }
  })
})
