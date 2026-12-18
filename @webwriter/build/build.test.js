import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFile, spawn} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtemp, mkdir, writeFile, readFile, readdir, rm, symlink} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join, dirname} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {JSDOM} from 'jsdom'
import xliff2js from 'xliff/xliff2js'
import {xliffFromUnits} from './localize.js'
import {widgetLocales} from './widget-locales.js'
import {packageKeywords, resolveCustomElementsManifestPath} from './package-manifest.js'
import {README_MARKERS, analyzerGlobs, editingConfigKey, inheritancePlugin, mergeEditingConfig, readmeManualPart, renderReadme, snippetExamples, widgetReference, widgetSources} from './document.js'
import {declarationsPlugin, parseDataTag, settingDefaultProblem} from './manifest-plugin.js'
import {connectEffect} from './test.js'

const run = promisify(execFile)
const buildScript = fileURLToPath(new URL('./build.js', import.meta.url))

test('help describes the opt-in without requiring a package or creating files', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'webwriter-build-help-'))
  try {
    const {stdout} = await run(process.execPath, [buildScript, '--help'], {cwd: directory})
    assert.match(stdout, /--shared-dependencies/)
    assert.match(stdout, /WebWriter 1 compatibility/)
    assert.deepEqual(await readdir(directory), [])
  }
  finally {await rm(directory, {recursive: true, force: true})}
})

for(const mode of ['build', 'dev']) test(`${mode} bundles independent entries by default`, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'webwriter-build-compatible-'))
  let watcher
  try {
    await mkdir(join(directory, 'node_modules/tiny'), {recursive: true})
    await mkdir(join(directory, 'src'))
    const manifest = JSON.stringify({name: 'build-fixture', type: 'module', dependencies: {tiny: '1.0.0'},
      prebuiltDependencies: [], exports: {
        './widgets/first.*': {source: './src/first.js', default: './dist/widgets/first.*'},
        './widgets/first.icon.svg': './src/first.icon.svg',
        './widgets/second.*': {source: './src/second.js', default: './dist/widgets/second.*'},
        './tests/example.*': {source: './src/test.js', default: './dist/tests/example.*'},
      }})
    await writeFile(join(directory, 'package.json'), manifest)
    await writeFile(join(directory, 'node_modules/tiny/package.json'), JSON.stringify({name: 'tiny', type: 'module', main: 'index.js'}))
    await writeFile(join(directory, 'node_modules/tiny/index.js'), 'export const value = 42;')
    await writeFile(join(directory, 'src/shared.js'), 'export const extra = 1;')
    const source = 'import {value} from "tiny"; import {extra} from "./shared.js"; export const result = value + extra;'
    for(const entry of ['first', 'second', 'test']) await writeFile(join(directory, 'src', `${entry}.js`), source)
    await writeFile(join(directory, 'src/first.icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
    if(mode === 'build') await run(process.execPath, [buildScript], {cwd: directory})
    else {
      watcher = spawn(process.execPath, [buildScript, 'dev'], {cwd: directory, stdio: ['ignore', 'ignore', 'pipe']})
      let stderr = ''
      watcher.stderr.on('data', data => {stderr += data})
      const done = new Promise((resolve, reject) => {
        watcher.once('error', reject)
        watcher.once('exit', code => reject(new Error(`Watch exited before initial build (${code}): ${stderr}`)))
        watcher.stderr.on('data', () => {if(stderr.includes('watching for changes')) resolve()})
      })
      let timer
      try {await Promise.race([done, new Promise((_, reject) => {timer = setTimeout(() => reject(new Error(`Watch build timed out: ${stderr}`)), 10000)})])}
      finally {clearTimeout(timer)}
    }
    const entries = ['widgets/first.js', 'widgets/second.js', ...(mode === 'dev' ? ['tests/example.js'] : [])]
    assert.equal(await readFile(join(directory, 'package.json'), 'utf8'), manifest)
    assert.deepEqual((await readdir(join(directory, 'dist'))).sort(), mode === 'dev' ? ['tests', 'widgets'] : ['widgets'])
    // The outputs must execute without the package or any generated shared chunks.
    await rm(join(directory, 'node_modules'), {recursive: true, force: true})
    for(const entry of entries) {
      const output = await readFile(join(directory, 'dist', entry), 'utf8')
      assert.doesNotMatch(output, /from ["']tiny/)
      const module = await import(pathToFileURL(join(directory, 'dist', entry)).href)
      assert.equal(module.result, 43)
    }
  }
  finally {
    if(watcher && watcher.exitCode === null) {
      const stopped = new Promise(resolve => watcher.once('exit', resolve))
      watcher.kill()
      await stopped
    }
    await rm(directory, {recursive: true, force: true})
  }
})

test('prebuild threshold requires the shared-dependencies opt-in', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'webwriter-build-threshold-'))
  try {
    await writeFile(join(directory, 'package.json'), JSON.stringify({exports: {}}))
    await assert.rejects(run(process.execPath, [buildScript, '--prebuild-threshold=10'], {cwd: directory}),
      error => error.code === 1 && error.stderr.includes('requires --shared-dependencies'))
  }
  finally {await rm(directory, {recursive: true, force: true})}
})

test('localize scaffolds the supported locales and applies manual exchanges without a provider', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'webwriter-localize-'))
  const manifestPath = join(directory, 'package.json')
  const env = {...process.env, DEEPL_API_KEY: ''}
  const localize = () => run(process.execPath, [buildScript, 'localize', '--yes'], {cwd: directory, env})
  try {
    const localizePackage = fileURLToPath(import.meta.resolve('@lit/localize/package.json'))
    await mkdir(join(directory, 'node_modules', '@lit'), {recursive: true})
    await symlink(dirname(localizePackage), join(directory, 'node_modules', '@lit', 'localize'), 'junction')
    await writeFile(manifestPath, JSON.stringify({
      name: '@webwriter/test', description: 'Explore a topic.',
      editingConfig: {'.': {label: {'en-US': 'Explore'}}},
    }))
    await writeFile(join(directory, 'tsconfig.json'), JSON.stringify({
      compilerOptions: {module: 'NodeNext', moduleResolution: 'NodeNext', skipLibCheck: true},
      files: ['widget.ts'],
    }))
    await writeFile(join(directory, 'widget.ts'), 'import {msg} from "@lit/localize"; export const text = msg("Explore");')
    const {stderr} = await localize()
    assert.equal(stderr, '')
    const configPath = join(directory, 'lit-localize.json')
    const config = JSON.parse(await readFile(configPath, 'utf8'))
    assert.equal(config.sourceLocale, 'en-US')
    assert.deepEqual([config.sourceLocale, ...config.targetLocales], widgetLocales.map(({code}) => code))
    assert.deepEqual(JSON.parse(await readFile(manifestPath, 'utf8')).keywords, ['widget-lang-en-US'])
    const exchange = join(directory, 'localization', 'pkg', 'de-AT.xliff')
    const original = await readFile(exchange, 'utf8')
    assert.match(original, /srcLang="en-US" trgLang="de-AT"/)
    assert.match(original, /<source>Explore<\/source>/)
    await writeFile(exchange, xliffFromUnits({'.': {label: 'Explore', description: 'Explore a topic.'}},
      'de-AT', {'.': {label: 'Erkunden'}}, 'en-US'))
    config.targetLocales = ['de-AT']
    await writeFile(configPath, JSON.stringify(config))
    assert.equal((await localize()).stderr, '')
    const metadata = JSON.parse(await readFile(join(directory, 'editing-config.json'), 'utf8'))
    assert.deepEqual(metadata['.'].label, {'en-US': 'Explore', 'de-AT': 'Erkunden'})
    assert.deepEqual(JSON.parse(await readFile(manifestPath, 'utf8')).keywords, ['widget-lang-en-US', 'widget-lang-de-AT'])
  }
  finally {
    await rm(directory, {recursive: true, force: true})
  }
})

test('snippet XLIFF preserves multiline IDs, XML text, and existing translations', async () => {
  const fileId = './snippets/example.html'
  const source = 'This text contains\n    a line break & <tag> "quoted"'
  const id = `${source}#1`
  const target = 'Übersetzung & <Zitat>'
  const legacyId = id.replace(/\n/g, ' ')
  const xml = xliffFromUnits({[fileId]: {[id]: source}}, 'de', {[fileId]: {[legacyId]: target}})
  const parsed = new JSDOM(xml, {contentType: 'text/xml'}).window.document
  assert.equal(parsed.querySelector('file').getAttribute('id'), fileId)
  assert.equal(parsed.querySelector('unit').getAttribute('id'), id)
  assert.equal(parsed.querySelector('source').textContent, source)
  assert.equal(parsed.querySelector('target').textContent, target)
  const exchange = await xliff2js(xml)
  assert.equal(exchange.resources[fileId][id].target, target)
})

test('shared dependency rewriting preserves import-shaped strings and parses real TypeScript declarations', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'webwriter-build-test-'))
  try {
    await mkdir(join(directory, 'node_modules/tiny'), {recursive: true})
    await mkdir(join(directory, 'src'))
    await writeFile(join(directory, 'package.json'), JSON.stringify({name: 'build-fixture', type: 'module',
      dependencies: {tiny: '1.0.0'}, prebuiltDependencies: [],
      exports: {
        './widgets/demo.*': {source: './src/demo.ts', default: './dist/demo.*'},
        './widgets/other.*': {source: './src/other.ts', default: './dist/other.*'},
      }}))
    await writeFile(join(directory, 'node_modules/tiny/package.json'), JSON.stringify({name: 'tiny', version: '1.0.0',
      type: 'module', sideEffects: false, main: 'index.js'}))
    await writeFile(join(directory, 'node_modules/tiny/index.js'), [
      '// export {fake} from "./missing.js";',
      'export {foo} from "./foo.js";',
    ].join('\n'))
    await writeFile(join(directory, 'node_modules/tiny/foo.js'), 'export const foo = 42;')
    await writeFile(join(directory, 'src/shared.ts'), 'export const shared = 7;')
    await writeFile(join(directory, 'src/other.ts'), 'export {shared} from "./shared.js";')
    const samples = ['import {foo} from "tiny";', 'export {foo} from "tiny";', 'import {missing} from "tiny";']
    await writeFile(join(directory, 'src/demo.ts'), [
      '// import {missing} from "tiny";',
      'import { /* preserve valid syntax */ foo as answer, type Unused } from "tiny";',
      'export {shared} from "./shared.js";',
      'export {foo as exported} from "tiny";',
      `export const samples: string[] = ${JSON.stringify(samples)};`,
      'export const template = `import {foo} from "tiny";`;',
      'export const value = answer;',
    ].join('\n'))
    await run(process.execPath, [fileURLToPath(new URL('./build.js', import.meta.url)), '--shared-dependencies'], {cwd: directory})
    const output = await readFile(join(directory, 'dist/demo.js'), 'utf8')
    assert.match(output, /from "tiny\/foo.js"/)
    assert.match(output, /chunks\/chunk-/)
    assert.ok((await readdir(join(directory, 'dist/chunks'))).some(file => file.endsWith('.js')))
    const module = await import(pathToFileURL(join(directory, 'dist/demo.js')).href)
    assert.deepEqual(module.samples, samples)
    assert.equal(module.template, samples[0])
    assert.equal(module.value, 42)
    assert.equal(module.exported, 42)
  }
  finally {await rm(directory, {recursive: true, force: true})}
})


test('fixture files of plain text formats import as strings, and inline: reads any file as text', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'webwriter-build-text-'))
  try {
    await mkdir(join(directory, 'src'))
    await writeFile(join(directory, 'package.json'), JSON.stringify({name: 'text-fixture', type: 'module',
      exports: {'./widgets/demo.*': {source: './src/demo.js', default: './dist/demo.*'}}}))
    const fixtures = {'a.puml': '@startuml\nA -> B\n@enduml\n', 'b.mmd': 'graph TD\n  A-->B\n', 'c.gift': '::Q:: 1+1 {=2}\n', 'd.vtt': 'WEBVTT\n',
      'e.fasta': '>seq\nACGT\n', 'f.txt': 'plain\n', 'g.dat': 'any file\n'}
    for(const [name, text] of Object.entries(fixtures)) await writeFile(join(directory, 'src', name), text)
    await writeFile(join(directory, 'src/demo.js'), [
      ...Object.keys(fixtures).map((name, index) => name.endsWith('.dat') ? `import f${index} from "inline:./${name}";` : `import f${index} from "./${name}";`),
      `export const all = [${Object.keys(fixtures).map((_, index) => `f${index}`).join(', ')}];`,
    ].join('\n'))
    await run(process.execPath, [buildScript], {cwd: directory})
    const module = await import(pathToFileURL(join(directory, 'dist/demo.js')).href)
    assert.deepEqual(module.all, Object.values(fixtures))
  }
  finally {await rm(directory, {recursive: true, force: true})}
})

test('custom elements manifest paths prefer the explicit path and use browser exports as a fallback', () => {
  const exports = {'./custom-elements.json': {default: './default.json', import: './import.json', browser: {default: './browser.json'}}}
  assert.equal(resolveCustomElementsManifestPath({customElements: './explicit.json', exports}), './explicit.json')
  assert.equal(resolveCustomElementsManifestPath({exports}), './browser.json')
  assert.equal(resolveCustomElementsManifestPath({}), undefined)
})

test('badges use exported scripts, merged settings and public declarations of the exported widgets', () => {
  const manifest = {keywords: ['webwriter-widget', 'widget-responsive'], exports: {
    './tests/demo.*': {source: './demo.ts', browser: {import: './tests/demo.*'}},
    './widgets/group/ww-poll.js': './poll.js',
    './widgets/ww-help.css': './help.css',
  }}
  const config = mergeEditingConfig({
    './widgets/group/ww-poll.*': {sharedData: false, content: 'p+'},
  }, {'./widgets/group/ww-poll.js': {sharedData: true}})
  const elements = {modules: [{declarations: [
    {tagName: 'ww-poll', members: [{kind: 'field', name: 'options'}], signals: [{name: 'votes'}]},
  ]}]}
  assert.deepEqual(packageKeywords(manifest, config, elements).sort(),
    [...manifest.keywords, 'widget-testable', 'widget-shareable', 'widget-has-content', 'widget-configurable', 'widget-reactive'].sort())
  assert.deepEqual(manifest.keywords, ['webwriter-widget', 'widget-responsive'])
  const mixed = {tagName: 'ww-poll', mixins: [{name: 'Settings', package: '@webwriter/lit/settings'}]}
  assert.ok(packageKeywords(manifest, {}, {modules: [{declarations: [mixed]}]}).includes('widget-configurable'))
  const receiver = {tagName: 'ww-poll', effects: [{attribute: 'data-from', accepts: ['table']}]}
  assert.ok(packageKeywords(manifest, {}, {modules: [{declarations: [receiver]}]}).includes('widget-reactive'))
})

test('badge inference ignores non-scripts, data-only children, private fields and unrelated custom elements', () => {
  const manifest = {keywords: ['widget-testable', 'widget-shareable', 'widget-editable'], exports: {
    './tests/style.css': './style.css', './tests/source.js': {source: './test.ts'},
    './widgets/ww-quiz.js': './quiz.js', './widgets/ww-other.icon.svg': './other.svg',
  }, editingConfig: {
    './widgets/ww-quiz': {content: '(script? script*)'}, './widgets/ww-other': {sharedData: true, content: 'inline*'},
  }}
  const elements = {modules: [null, {declarations: [
    {tagName: 'ww-other', signals: [{}], members: [{kind: 'field', name: 'options'}]},
    {tagName: 'ww-quiz', signals: [null], members: [{kind: 'method', name: 'signals'},
      ...['signals', 'effects', 'options'].map(name => ({kind: 'field', name, static: true})),
      {kind: 'field', name: 'options', privacy: 'private'}, {kind: 'field', name: 'effects', default: '{}'}]},
  ]}]}
  assert.deepEqual(packageKeywords(manifest, undefined, elements), ['widget-editable'])
  assert.deepEqual(packageKeywords({keywords: ['widget-has-content', 'widget-reactive']}, {}, {modules: {}}),
    ['widget-has-content', 'widget-reactive'])
})

test('connectEffect uses an instance declaration and releases the subscription, including failed setup', () => {
  const calls = []
  class Receiver {
    localName = 'ww-receiver'
    get effects() {
      return {from: {accepts: ['number'], connect(signal, lifetime) {
        calls.push([this, signal])
        lifetime.addEventListener('abort', () => calls.push('released'))
      }}, broken: {connect(signal, lifetime) {
        lifetime.addEventListener('abort', () => calls.push('cancelled'))
        throw new Error('failed setup')
      }}}
    }
  }
  const widget = new Receiver()
  const published = {shape: 'number', label: 'Score', signal: {get: () => 4}}
  const link = connectEffect(widget, 'from', published)
  assert.deepEqual(calls, [[widget, published.signal]])
  assert.equal(link.lifetime.aborted, false)
  link.disconnect()
  link.disconnect()
  assert.equal(link.lifetime.aborted, true)
  assert.equal(calls.length, 2)
  assert.equal(calls.at(-1), 'released')
  assert.throws(() => connectEffect(widget, 'from', {signal: published.signal}), /accepts number/)
  assert.throws(() => connectEffect(widget, 'from', {...published, shape: 'table'}), /accepts number/)
  assert.throws(() => connectEffect(widget, 'from', published.signal), /read-only/)
  assert.throws(() => connectEffect(widget, 'from', {...published, signal: {get() {}, set() {}}}), /read-only/)
  assert.throws(() => connectEffect({constructor: {effects: widget.effects}}, 'from', published), /declares no effect/)
  assert.throws(() => connectEffect(widget, 'broken', published), /failed setup/)
  assert.equal(calls.at(-1), 'cancelled')
})

test('the documentation analyzer reads only the folders of the widget sources', () => {
  const sources = widgetSources({
    './widgets/ww-a.*': {source: './src/widgets/ww-a.ts', default: './dist/widgets/ww-a.*'},
    './widgets/ww-b.js': './widgets/ww-b.js',
    './widgets/ww-b.css': './widgets/ww-b.css',
    './widgets/ww-b.icon.svg': './widgets/ww-b.icon.svg',
    './widgets/ww-c.*': {source: './ww-c.ts', default: './dist/ww-c.*'},
    './widgets/ww-d.*': './widgets/ww-d.*',
    './widgets/ww-e.js': {default: './ww-e-default.js', import: './ww-e-import.js', browser: {import: './ww-e-browser.js'}},
    './tests/t.*': {source: './src/tests/t.ts', default: './dist/tests/t.*'},
    './snippets/s.html': './snippets/s.html',
  })
  assert.deepEqual(sources, ['src/widgets/ww-a.ts', 'widgets/ww-b.js', 'ww-c.ts', 'ww-e-browser.js'])
  assert.deepEqual(analyzerGlobs(sources), ['src/**/*.{js,ts,tsx}', 'widgets/**/*.{js,ts,tsx}', 'ww-c.ts', 'ww-e-browser.js'])
})

test('document works without a network connection and keeps dist and catalogs out of the manifest', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'webwriter-build-document-'))
  try {
    await mkdir(join(directory, 'src/widgets'), {recursive: true})
    await mkdir(join(directory, 'dist/chunks'), {recursive: true})
    await mkdir(join(directory, 'localization/generated'), {recursive: true})
    await mkdir(join(directory, 'snippets'))
    await mkdir(join(directory, 'schemas'))
    await writeFile(join(directory, 'package.json'), JSON.stringify({name: '@fixture/doc', version: '1.0.0', type: 'module', license: 'MIT',
      exports: {'./widgets/ww-doc.*': {source: './src/widgets/ww-doc.js', default: './dist/widgets/ww-doc.*'},
        './widgets/ww-set.*': {source: './src/widgets/ww-set.js', default: './dist/widgets/ww-set.*'},
        './snippets/filled.html': {default: './snippets/default.html', import: './snippets/filled.html', browser: {node: './snippets/default.html'}},
        './editing-config.json': {default: './editing-config.json', import: './editing-config.json', browser: {import: './browser-config.json'}}},
      editingConfig: {'./widgets/ww-doc.*': {group: 'docs'}}}))
    await writeFile(join(directory, 'schemas/doc.schema.json'), JSON.stringify({$schema: 'https://json-schema.org/draft/2020-12/schema', type: 'object', properties: {planets: {type: 'array'}}}))
    await writeFile(join(directory, 'src/widgets/choices.js'), 'export const CHOICES = [{value: "size", label: "Size"}, {value: "name"}]\n')
    await writeFile(join(directory, 'src/widgets/ww-set.js'), [
      'import {CHOICES} from "./choices.js"', 'const Settings = (base, declarations) => base',
      '/** Settings from code. */', 'export class WwSet extends Settings(HTMLElement, {',
      '  /** How many planets to show. */', '  count: {type: "number", default: 8, min: 1, max: 8},',
      '  showMoons: {type: "switch", default: true, label: widget => widget.msg("Show moons")},',
      '  sort: {type: "select", default: "size", options: CHOICES},', '}) {}', 'customElements.define("ww-set", WwSet)', ''].join('\n'))
    await writeFile(join(directory, 'snippets/filled.html'), '<ww-doc title="Planets"><p>Mercury is closest to the sun.</p></ww-doc>')
    await writeFile(join(directory, 'editing-config.json'), JSON.stringify({'./widgets/ww-doc': {group: 'default', label: {_:'Default widget'}}}))
    await writeFile(join(directory, 'browser-config.json'), JSON.stringify({'widgets/ww-doc.js': {group: 'browser', label: {_:'Browser widget'}}}))
    await writeFile(join(directory, 'README.md'), '# Doc widget\n\nHand-written notes.\n')
    await writeFile(join(directory, 'src/widgets/base.js'), [
      '/** A shared base class. */', 'export class WwBase extends HTMLElement {',
      '  static observedAttributes = ["label"]', '  /** Shown above the widget. */', '  label = ""', '  /** Internal state. */', '  #state = {}',
      '  /** For subclasses only.', '   * @protected */', '  helper() {}', '  /** Clears the answer. */', '  reset() {}', '  connectedCallback() {}', '}', ''].join('\n'))
    await writeFile(join(directory, 'src/widgets/ww-doc.js'), [
      'import {WwBase} from "./base.js"', '/**', ' * A documented widget.', ' * @data {schemas/doc.schema.json} - The planets, as JSON.',
      ' * @data {https://example.org/score.xsd} script[type="application/xml"] - A score.', ' */', 'export class WwDoc extends WwBase {',
      '  signals = {', '    /** The planet the reader picked. */', '    picked: {shape: "string", signal: computed(() => this.title)},', '  }',
      '  effects = {"data-from": {accepts: ["table"], label: {_: "Planets from"}, connect() {}}}',
      '  static properties = {startTime: {type: Number}}', '  /** The title. */', '  title = ""', '  #own = 1', '}', 'customElements.define("ww-doc", WwDoc)', ''].join('\n'))
    await writeFile(join(directory, 'dist/chunks/chunk.js'), 'export class Chunk extends HTMLElement {}\ncustomElements.define("ww-chunk", Chunk)\n')
    await writeFile(join(directory, 'localization/generated/de.js'), 'export const templates = {}\n')
    const offline = fileURLToPath(new URL('./document.js', import.meta.url))
    // Every request fails, as without a network.
    const script = `globalThis.fetch = async () => { throw new TypeError("fetch failed") }; const {document} = await import(${JSON.stringify(pathToFileURL(offline).href)}); await document()`
    await run(process.execPath, ['--input-type=module', '-e', script], {cwd: directory})
    const manifest = JSON.parse(await readFile(join(directory, 'custom-elements.json'), 'utf8'))
    assert.deepEqual(manifest.modules.map(module => module.path), ['src/widgets/ww-doc.js', 'src/widgets/ww-set.js'])
    // The widget lists the public instance API it inherits, without internals of either class.
    const doc = manifest.modules[0].declarations.find(declaration => declaration.name === 'WwDoc')
    assert.deepEqual(doc.members.map(member => `${member.name}${member.inheritedFrom ? ` < ${member.inheritedFrom.name}` : ''}`).sort(), ['label < WwBase', 'reset < WwBase', 'startTime', 'title'])
    // What the code declares: signals, effects as attributes, attribute names as HTML reads them, and data blocks with their schemas.
    assert.deepEqual(doc.signals, [{name: 'picked', shape: 'string', description: 'The planet the reader picked.'}])
    assert.deepEqual(doc.effects, [{attribute: 'data-from', accepts: ['table'], description: 'Planets from'}])
    assert.deepEqual(doc.attributes.map(attribute => [attribute.name, attribute.type?.text, attribute.description]).filter(([name]) => name !== 'label'),
      [['starttime', 'number', undefined], ['data-from', '#id[signal]', 'Planets from. Reads a signal of shape table.']])
    assert.deepEqual(doc.dataBlocks, [
      {schema: {$schema: 'https://json-schema.org/draft/2020-12/schema', type: 'object', properties: {planets: {type: 'array'}}}, description: 'The planets, as JSON.'},
      {schema: 'https://example.org/score.xsd', selector: 'script[type="application/xml"]', description: 'A score.'},
    ])
    // Settings become attributes as the settings helper stores them, with their limits, defaults and choices from an imported constant.
    const settings = manifest.modules[1].declarations.find(declaration => declaration.name === 'WwSet')
    assert.deepEqual(settings.attributes.map(attribute => [attribute.name, attribute.fieldName, attribute.type.text, attribute.description, attribute.default]), [
      ['count', 'count', 'number', 'How many planets to show. From 1 to 8.', '8'],
      ['no-show-moons', 'showMoons', 'boolean', 'Show moons. On unless this attribute is present.', undefined],
      ['sort', 'sort', '"size" | "name"', undefined, '"size"'],
    ])
    const readme = await readFile(join(directory, 'README.md'), 'utf8')
    assert.match(readme, /A documented widget\./)
    // The hand-written README is adopted as the manual part, with its own title.
    assert.match(readme, /<!-- webwriter:manual:start -->\n# Doc widget\n\nHand-written notes\.\n<!-- webwriter:manual:end -->/)
    assert.doesNotMatch(readme, /^# Doc \(/m)
    // Editing config from its own file, and an example from the snippet.
    assert.match(readme, /\*\*Editing config:\*\* `group: docs` · `label: Browser widget`/)
    assert.match(readme, /\*\*Data block:\*\* The planets, as JSON\.\n\n<details>\n<summary>JSON Schema<\/summary>/)
    assert.match(readme, /\*\*Data block `script\[type="application\/xml"\]`:\*\* A score\. Format: https:\/\/example\.org\/score\.xsd\./)
    assert.match(readme, /\*\*Signals:\*\*\n- `picked` \(string\): The planet the reader picked\./)
    assert.match(readme, /\| `showMoons` \(`no-show-moons`\) \| `boolean` \| Show moons\. On unless this attribute is present\. \| - \|/)
    assert.match(readme, /<ww-doc title="Planets"><p>Mercury is closest to the sun\.<\/p><\/ww-doc>/)
    // Without a change to make, a later run leaves package.json exactly as it is.
    const formatted = JSON.stringify(JSON.parse(await readFile(join(directory, 'package.json'), 'utf8')), undefined, '\t') + '\n'
    assert.match(formatted, /"customElements": "custom-elements\.json"/)
    await writeFile(join(directory, 'package.json'), formatted)
    await run(process.execPath, ['--input-type=module', '-e', script], {cwd: directory})
    assert.equal(await readFile(join(directory, 'package.json'), 'utf8'), formatted)
  }
  finally {await rm(directory, {recursive: true, force: true})}
})

test('the declarations plugin follows imports, instance fields, getters and inherited maps without running code', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'webwriter-build-declarations-'))
  try {
    await mkdir(join(directory, 'src/widgets/shared'), {recursive: true})
    await mkdir(join(directory, 'schemas'))
    await writeFile(join(directory, 'package.json'), JSON.stringify({name: 'plain-widgets', version: '1.0.0', type: 'module',
      exports: {'./widgets/ww-a.*': {source: './src/widgets/ww-a.js'}, './widgets/ww-s.*': {source: './src/widgets/ww-s.js'}}}))
    await writeFile(join(directory, 'schemas/state.json'), JSON.stringify({$schema: 'https://json-schema.org/draft/2020-12/schema', type: 'object'}))
    await writeFile(join(directory, 'src/widgets/shared/index.ts'), 'export const SPEED = {type: "number", default: 1, min: 0, max: 5}\n')
    await writeFile(join(directory, 'src/widgets/decl.js'), 'export const NAMED = {level: {type: "select", options: [{value: "easy"}, {value: "hard"}], default: "easy"}}\nexport default {tags: {type: "select", multiple: true}}\n')
    await writeFile(join(directory, 'src/widgets/barrel.js'), 'export {NAMED} from "./decl.js"\n')
    await writeFile(join(directory, 'src/widgets/publisher.ts'), [
      'export class Publisher {',
      '  constructor() { throw new Error("Do not instantiate widget dependencies") }',
      '  readonly signals = {score: {shape: "number", label: "Points.", signal: computed(() => 4)}} as const',
      '}',
    ].join('\n'))
    await writeFile(join(directory, 'src/widgets/ww-a.js'), [
      'import {Publisher} from "./publisher.js"',
      '/** @data {schemas/state.json} - The state. */',
      'class LocalBase extends HTMLElement {', '  #score = computed(() => 4)',
      '  get signals() { return {score: {shape: "number", description: "Points.", signal: this.#score}} }',
      '  get effects() { return {source: {label: this.msg("Source"), connect() {}}} }', '}',
      '/** Inherits from a class the module does not export. */', 'export class WwA extends LocalBase {}',
      '/** Replaces the effects. */', 'export class WwB extends WwA {', '  effects = {"data-from": {connect() {}}, dataTo: {connect() {}}}', '}',
      '/** Adds to the signals. */', 'export class WwC extends WwA {', '  #extra = computed(() => "x")',
      '  get signals() { return {...super.signals, extra: {shape: "string", description: "More.", signal: this.#extra}} }',
      '  get effects() { return {...super.effects, second: {accepts: ["string"], connect: this.receive}} }', '}',
      '/** Takes signals from another instance. */', 'export class WwD extends HTMLElement {', '  #publisher = new Publisher()',
      '  get signals() { return {...this.#publisher.signals} }', '}',
      'export class WwE extends HTMLElement {', '  static options = {visible: {type: "checkbox"}}',
      '  static effects = {from: {connect() {}}}', '  static signals = {x: {shape: "string"}}',
      '  conversions = {ul: {from: this.read}}', '}',
      'export class WwF extends HTMLElement {', '  options = {visible: {type: "checkbox"}}',
      '  static conversions = {ul: {from: readList, to: writeList}}',
      '  signals = {missing: {shape: "number"}, bare: {get() {}}}', '  effects = {missing: {accepts: ["table"]}}', '}',
      ...['a', 'b', 'c', 'd', 'e', 'f'].map(tag => `customElements.define("ww-${tag}", Ww${tag.toUpperCase()})`), ''].join('\n'))
    await writeFile(join(directory, 'src/widgets/ww-s.js'), [
      'import {SPEED} from "./shared"', 'import DEFAULTS from "./decl.js"', 'import {NAMED} from "./barrel.js"', 'import * as decl from "./decl.js"',
      'const Settings = (base, declarations) => base', 'const range = () => ({type: "range"})', 'const make = () => ({})',
      '/** Settings from a folder, a default import and a computed entry. */', 'export class WwS extends Settings(HTMLElement, {speed: SPEED, ...DEFAULTS, size: range(), mode: {type: "select", options: [{value: "a"}, {value: "b"}], default: "a"}}) {}',
      '/** Overrides a setting. */', 'export class WwT extends Settings(WwS, {mode: {type: "select", options: [{value: "x"}, {value: "y"}], default: "x"}}) {}',
      '/** Settings through a re-export and a namespace. */', 'export class WwU extends Settings(HTMLElement, {...NAMED, other: decl.NAMED.level, count: {type: "number", default: 50, max: 10}}) {}',
      '/** Settings that cannot be read. */', 'export class WwV extends Settings(HTMLElement, make()) {}',
      ...['s', 't', 'u', 'v'].map(tag => `customElements.define("ww-${tag}", Ww${tag.toUpperCase()})`), ''].join('\n'))
    const script = `const {document} = await import(${JSON.stringify(pathToFileURL(fileURLToPath(new URL('./document.js', import.meta.url))).href)}); await document()`
    const {stdout, stderr} = await run(process.execPath, ['--input-type=module', '-e', script], {cwd: directory})
    const output = stdout + stderr
    const manifest = JSON.parse(await readFile(join(directory, 'custom-elements.json'), 'utf8'))
    const declarations = Object.fromEntries(manifest.modules.flatMap(module => module.declarations).map(declaration => [declaration.name, declaration]))
    const attributes = name => (declarations[name].attributes ?? []).map(attribute => [attribute.name, attribute.type?.text, attribute.default])
    // A class that the module does not export still passes its declarations on.
    assert.deepEqual(declarations.WwA.signals, [{name: 'score', shape: 'number', description: 'Points.'}])
    assert.deepEqual(declarations.WwA.effects, [{attribute: 'source', description: 'Source'}])
    assert.equal(declarations.WwA.dataBlocks[0].description, 'The state.')
    // Own effects replace the superclass's, attributes included; an effect name WebWriter ignores is left out.
    assert.deepEqual(declarations.WwB.effects, [{attribute: 'data-from', description: ''}])
    assert.deepEqual(attributes('WwB'), [['data-from', '#id[signal]', undefined]])
    assert.match(output, /WwB: the effect "dataTo" is ignored by WebWriter; name effects in lowercase, such as "data-to"\./)
    // A spread can read a base getter or a field on an imported helper instance.
    assert.deepEqual(declarations.WwC.signals.map(signal => signal.name), ['score', 'extra'])
    assert.deepEqual(declarations.WwC.effects.map(effect => effect.attribute), ['source', 'second'])
    assert.deepEqual(declarations.WwD.signals, declarations.WwA.signals)
    for(const name of ['WwE', 'WwF']) {
      assert.equal(declarations[name].signals, undefined)
      assert.equal(declarations[name].effects, undefined)
    }
    assert.deepEqual(declarations.WwE.members ?? [], [])
    assert.deepEqual(declarations.WwF.members.map(member => [member.name, !!member.static]), [['options', false], ['conversions', true]])
    // Settings from a folder's index, a default import, a re-export and a namespace import.
    assert.deepEqual(attributes('WwS'), [['speed', 'number', '1'], ['tags', 'string[]', undefined], ['mode', '"a" | "b"', '"a"']])
    assert.deepEqual(attributes('WwT').find(([name]) => name === 'mode'), ['mode', '"x" | "y"', '"x"'])
    assert.deepEqual(attributes('WwU'), [['level', '"easy" | "hard"', '"easy"'], ['other', '"easy" | "hard"', '"easy"'], ['count', 'number', '50']])
    assert.match(output, /WwU: the setting "count" declares the default 50, but the widget uses 10; declare that instead\./)
    assert.match(output, /WwS: the setting "size" is computed; write it as an object literal so that it is documented\./)
    assert.match(output, /WwV: its settings cannot be read without running the code; write them as an object literal or a constant\./)
    // A package name without a scope gets a title too.
    assert.match(await readFile(join(directory, 'README.md'), 'utf8'), /^# Plain Widgets \(`plain-widgets@1\.0\.0`\)$/m)
  }
  finally {await rm(directory, {recursive: true, force: true})}
})

const fixturePackage = {
  name: '@fixture/my-quiz', version: '2.1.0', license: 'MIT', description: 'Quiz widgets.',
  exports: Object.fromEntries([...['ww-a', 'ww-b', 'ww-c', 'ww-old'].map(tag => [`./widgets/${tag}.*`, {source: `./src/${tag}.ts`, default: `./dist/${tag}.*`}]),
    ['./widgets/ww-a.css', './dist/ww-a.css'], ['./snippets/quiz.html', './snippets/quiz.html'], ['./themes/plain.css', './themes/plain.css']]),
  editingConfig: {'./widgets/ww-a': {group: 'quiz', uninsertable: true, label: {_: 'Not a primitive'}}},
}
const label = {name: 'label', fieldName: 'label', type: {text: 'string'}, description: 'Shown above the task.', default: '""'}
const declaration = (name, description, attributes = [], extra = {}) => ({kind: 'class', name, description, attributes: [label, ...attributes],
  members: [{kind: 'field', name: 'label', attribute: 'label'}, ...attributes.map(attribute => ({kind: 'field', name: attribute.fieldName, attribute: attribute.name}))], ...extra})
const fixtureManifest = {schemaVersion: '1.0.0', modules: [
  ['ww-a', declaration('WwA', 'Choose answers.', [
    {name: 'mode', fieldName: 'mode', type: {text: '"single" | "multiple"'}, description: 'How many answers learners may pick.', default: '"single"'},
    {name: 'columns', fieldName: 'columns', deprecated: true, description: 'Use CSS instead.'},
  ], {
    members: [{kind: 'field', name: 'label', attribute: 'label'}, {kind: 'field', name: 'mode', attribute: 'mode'},
      {kind: 'field', name: 'conversions', static: true, description: 'Static registry.'},
      {kind: 'field', name: 'value', description: 'The selected answers.'}, {kind: 'field', name: 'internal', privacy: 'private', description: 'Hidden.'},
      {kind: 'method', name: 'reset', description: 'Clears the selection.'}, {kind: 'method', name: 'render'}],
    slots: [{name: '', description: 'The answer options.'}, {name: 'prompt'}],
    events: [{name: 'change', description: 'Fires when the selection changes.'}],
  })],
  ['ww-b', declaration('WwB', 'Type an answer.')],
  ['ww-c', declaration('WwC', 'Order items.')],
  ['ww-old', declaration('WwOld', 'Legacy element kept for older documents.')],
].map(([tag, decl]) => ({kind: 'javascript-module', path: `src/${tag}.ts`, declarations: [decl],
  exports: [{kind: 'custom-element-definition', name: tag, declaration: {name: decl.name, module: `src/${tag}.ts`}}]}))}

test('the widget reference documents usage once, shares common attributes and lists legacy elements briefly', () => {
  const reference = widgetReference(fixturePackage, fixtureManifest)
  assert.equal(reference.match(/^## Usage$/gm).length, 1)
  // The usage shows a widget that stands alone, at the path its export points to.
  assert.match(reference, /<script type="module" src="https:\/\/cdn\.jsdelivr\.net\/npm\/@fixture\/my-quiz\/dist\/ww-b\.js"><\/script>\n<ww-b><\/ww-b>/)
  assert.deepEqual(reference.match(/^## .+$/gm), ['## Usage', '## `WwA` (`<ww-a>`)', '## `WwB` (`<ww-b>`)', '## `WwC` (`<ww-c>`)', '## Shared attributes', '## Legacy elements'])
  // Own attributes in the table that older WebWriter editors read; deprecated ones are left out.
  assert.match(reference, /^\| `mode` \| `"single" \\\| "multiple"` \| How many answers learners may pick\. \| `"single"` \|$/m)
  assert.match(reference, /\*\*Legacy attributes:\*\* `columns` \(read in old documents; do not use them\)\./)
  assert.doesNotMatch(reference, /Use CSS instead|Static registry|Hidden|`render\(\)`/)
  // An attribute that three widgets inherit is described once.
  assert.equal(reference.match(/Shown above the task\./g).length, 1)
  assert.match(reference, /Shared by `<ww-a>`, `<ww-b>`, `<ww-c>`:/)
  assert.match(reference, /\*\*Shared attributes:\*\* `label` \(see Shared attributes\)\./)
  // Other public API compactly, and editing config as text.
  assert.match(reference, /\*\*Properties:\*\*\n- `value`: The selected answers\./)
  assert.match(reference, /\*\*Slots:\*\*\n- default: The answer options\.\n\n\*\*Other slots:\*\* `prompt`/)
  assert.match(reference, /\*\*Events:\*\*\n- `change`: Fires when the selection changes\./)
  assert.match(reference, /\*\*Methods:\*\*\n- `reset\(\)`: Clears the selection\./)
  assert.match(reference, /\*\*Editing config:\*\* `group: quiz` · `uninsertable: true` · `label: Not a primitive`\n/)
  assert.match(reference, /## Legacy elements\nKept so that existing documents still work; do not use them in new content\.\n\n- `<ww-old>`: Legacy element kept for older documents\.$/)
})

test('snippet examples keep the most informative example per variant, in the source language', () => {
  const image = `data:image/png;base64,${'A'.repeat(500)}`
  const examples = snippetExamples([
    {label: 'Empty', html: '<ww-a mode="single"><p slot="prompt"></p></ww-a>'},
    {label: 'Quiz', html: `<ww-a mode="single" solution='{"a":true}'><p slot="prompt">Which planet is largest?</p></ww-a>
      <ww-a mode="multiple"><p slot="prompt">Which are planets?</p></ww-a>
      <script type="application/json" class="snippet-localization">{"de": {"Which planet is largest?": "Welcher Planet ist am größten?"}}</script>`},
    {label: 'Figure', html: `<ww-b><img src="${image}" alt="Jupiter"></ww-b>`},
  ], ['ww-a', 'ww-b'])
  assert.deepEqual(examples.map(example => [example.snippet, example.title]), [['Quiz', '<ww-a mode="single">'], ['Quiz', '<ww-a mode="multiple">'], ['Figure', '<ww-b>']])
  assert.match(examples[0].html, /solution="\{&quot;a&quot;:true\}"/)
  assert.ok(examples.every(example => !example.html.includes('Welcher')))
  assert.equal(examples[2].html, '<ww-b><img src="data:image/png;base64,…" alt="Jupiter"></ww-b>')
})

test('examples are the package widgets of a snippet, whole, with only data URLs shortened', () => {
  const notes = Array.from({length: 300}, (_, index) => ({pitch: `C${index % 8}`, duration: 'quarter'}))
  const data = {notes, cover: `data:image/jpeg;base64,${'B'.repeat(4000)}`}
  const pages = Array.from({length: 30}, (_, index) => `<p>${'Text '.repeat(60)} ${index}</p>`).join('')
  const [score, story] = snippetExamples([
    {label: 'Score', html: `<ww-score><script type="application/json" slot="data">${JSON.stringify(data)}</script></ww-score>`},
    // A story: its heading, paragraphs and another package's widget are context, not examples.
    {label: 'Story', html: `<h2>Planets</h2><p>Intro</p><section><other-widget></other-widget><ww-story>${pages}</ww-story></section>`},
  ], ['ww-score', 'ww-story'])
  assert.equal(score.html, `<ww-score><script type="application/json" slot="data">${JSON.stringify({notes, cover: 'data:image/jpeg;base64,…'})}</script></ww-score>`)
  assert.equal(story.title, '<ww-story>')
  assert.equal(story.html, `<ww-story>${pages}</ww-story>`)
})

test('examples keep captions and escapes, show widgets configured by attributes, and repeat no markup', () => {
  const image = `data:image/png;base64,${'A'.repeat(100)}`
  const caption = 'Data: Federal Statistical Office, 2023; values rounded to whole numbers for every region shown here'
  const examples = snippetExamples([
    {label: 'Lesson', html: `<ww-x caption="${caption}"><script type="application/json">{"img":"${image}","html":"<\\/script><b>x</b>"}</script></ww-x>`},
    {label: 'Pendulum', html: '<ww-p sim="pendulum"></ww-p>'},
    {label: 'Pendulum', html: '<ww-p sim="circuit"></ww-p>'},
    {label: 'Again', html: '<h2>Same widget</h2><ww-p sim="circuit"></ww-p>'},
  ], ['ww-x', 'ww-p'])
  assert.deepEqual(examples.map(example => example.html), [
    `<ww-x caption="${caption}"><script type="application/json">{"img":"data:image/png;base64,…","html":"<\\/script><b>x<\\/b>"}</script></ww-x>`,
    '<ww-p sim="pendulum"></ww-p>', '<ww-p sim="circuit"></ww-p>',
  ])
})

test('editing config keys are the editor\'s and stay the same when normalized again', () => {
  assert.deepEqual(['./widgets/ww-x.*', 'widgets/ww-x.js', './snippets/newton-2.0.html', './snippets/kepler.v2', './widgets/ww-x.cjs'].map(editingConfigKey),
    ['./widgets/ww-x', './widgets/ww-x', './snippets/newton-2.0', './snippets/kepler.v2', './widgets/ww-x.cjs'])
  assert.equal(editingConfigKey(editingConfigKey('./snippets/newton-2.0.html')), './snippets/newton-2.0')
})

test('a setting default that the widget would change or that is invalid is reported', () => {
  const problem = (declaration, name = 'x') => settingDefaultProblem(name, declaration) ?? ''
  assert.match(problem({type: 'color', default: '#FF0000'}), /declares the default "#FF0000", but the widget uses "#ff0000"/)
  assert.match(problem({type: 'number', default: 5000, min: 10, max: 2000}), /but the widget uses 2000/)
  assert.match(problem({type: 'number', default: 7, steps: [1, 5, 10]}), /but the widget uses 5/)
  assert.match(problem({type: 'duration', default: -3}), /but the widget uses 0/)
  assert.match(problem({type: 'select', options: [{value: 'a'}], default: 'z'}), /is not one of its options; the widget keeps it anyway/)
  assert.match(problem({type: 'select', multiple: true, options: [{value: 'a'}], default: ['a', 'b']}), /lists "b", which is not an option/)
  assert.match(problem({type: 'date', default: '2024-13-01'}), /does not have the date format YYYY-MM-DD/)
  assert.match(problem({type: 'range', default: 10, max: 5}), /but the widget uses 5/)
  assert.match(problem({type: 'tree', default: ['x'], options: [{children: [{value: 'a'}]}]}), /is not an option/)
  for(const type of ['segmented', 'radio']) assert.match(problem({type, default: 'x', options: [{value: 'a'}]}), /is not one of its options/)
  assert.match(problem({type: 'checkbox', default: 'yes'}), /is not true or false/)
  assert.match(problem({type: 'text', pattern: '[A-Z]{3}', default: 'ab'}), /does not match its pattern/)
  for(const declaration of [{type: 'number', default: 5, min: 0, max: 10}, {type: 'select', options: [{value: 'a'}], default: 'a'}, {type: 'switch', default: true}, {type: 'text'}]) {
    assert.equal(problem(declaration), '')
  }
})

test('a @data tag names a schema, optionally the block, and describes it', () => {
  assert.deepEqual(parseDataTag('{schemas/machine.schema.json} - The machine,\n as JSON.'), {schema: 'schemas/machine.schema.json', description: 'The machine, as JSON.'})
  assert.deepEqual(parseDataTag('{schemas/score.schema.json} script[type="application/json"][slot="data"] - The score.'),
    {schema: 'schemas/score.schema.json', selector: 'script[type="application/json"][slot="data"]', description: 'The score.'})
  assert.deepEqual(parseDataTag('{schemas/labels.json} script[data-labels]'), {schema: 'schemas/labels.json', selector: 'script[data-labels]', description: ''})
  assert.equal(parseDataTag('no schema here'), undefined)
})

test('the declarations plugin inherits published signals, reads attribute names as HTML does and leaves out hidden ones', () => {
  const warnings = []
  const manifest = {modules: [
    {path: 'src/base.ts', declarations: [{kind: 'class', name: 'Base', signals: [{name: 'score', shape: 'number', description: 'Points.'}],
      slots: [{name: 'hint', description: 'A hint.\n\nThis paragraph was meant for the class.'}]}]},
    {path: 'src/widget.ts', declarations: [{kind: 'class', name: 'Widget', superclass: {name: 'Base', module: '/src/base'},
      summary: 'A widget.', attributes: [{name: 'startTime', fieldName: 'startTime'}, {name: 'secret', fieldName: 'secret'}, {name: 'starttime', fieldName: 'startTime'}, {name: 'contenteditable'}],
      members: [{kind: 'field', name: 'startTime', attribute: 'startTime'}, {kind: 'field', name: 'secret', attribute: 'secret', privacy: 'protected'}]}]},
  ]}
  declarationsPlugin({warn: message => warnings.push(message)}).packageLinkPhase({customElementsManifest: manifest})
  const widget = manifest.modules[1].declarations[0]
  assert.deepEqual(widget.signals, [{name: 'score', shape: 'number', description: 'Points.'}])
  assert.deepEqual(widget.attributes.map(attribute => attribute.name), ['starttime'])
  assert.equal(widget.description, 'A widget.')
  assert.equal(widget.members[0].attribute, 'starttime')
  assert.deepEqual(warnings, ['Base: the slot "hint" has several paragraphs; text after a block tag belongs to it, so move class prose before the tags.'])
})

test('editing config is merged entry by entry under the keys WebWriter uses, and shown as text', () => {
  assert.deepEqual(mergeEditingConfig({'./widgets/ww-a.*': {label: {_: 'A', de: 'A'}, derivedAttributes: ['width']}, 'snippets/demo.html': {label: {_: 'Demo'}}},
    {'./widgets/ww-a': {label: {de: 'Ä'}}, './snippets/demo': {}}),
    {'./widgets/ww-a': {label: {_: 'A', de: 'Ä'}, derivedAttributes: ['width']}, './snippets/demo': {label: {_: 'Demo'}}})
  const pkg = {...fixturePackage, exports: {...fixturePackage.exports, './snippets/planets.html': './snippets/planets.html'},
    editingConfig: {...fixturePackage.editingConfig, './widgets/ww-b': {derivedAttributes: ['width', 'height'], label: {_: 'Text answer'}, empty: ''}, './snippets/planets': {label: {_: 'Solar system'}}}}
  const manifest = structuredClone(fixtureManifest)
  manifest.modules[1].declarations[0].attributes[0] = {...label, description: 'Shown above\nthe task.\n\nA second paragraph:\n- first\n- second'}
  const {text} = renderReadme({pkg, manifest})
  assert.match(text, /\*\*Editing config:\*\* `derivedAttributes: width, height` · `label: Text answer`\n/)
  assert.match(text, /Examples and templates that WebWriter inserts as they are: Quiz \(`@fixture\/my-quiz\/snippets\/quiz\.html`\), Solar system \(/)
  assert.match(text, /\| Shown above the task\.<br><br>A second paragraph:<br>- first<br>- second \|/)
})

test('the README keeps its manual part, adopts a hand-written README and regenerates a fully generated one', () => {
  const render = existing => renderReadme({pkg: fixturePackage, manifest: fixtureManifest, existing, snippets: [{label: 'Quiz', html: '<ww-a mode="single"><p slot="prompt">Which planet is largest?</p></ww-a>'}]})
  const fresh = render(null)
  assert.equal(fresh.origin, 'new')
  assert.match(fresh.text, /^<!-- webwriter:metadata:start -->\n# My Quiz \(`@fixture\/my-quiz@2\.1\.0`\)\n\[License: MIT\]\(LICENSE\) · Version 2\.1\.0 · `npm install @fixture\/my-quiz`\n\nQuiz widgets\.\n<!-- webwriter:metadata:end -->/)
  assert.match(fresh.text, /## Examples[\s\S]*<summary>Quiz: <code>&lt;ww-a mode="single"&gt;<\/code><\/summary>/)
  assert.match(fresh.text, /## Snippets\n.*Quiz \(`@fixture\/my-quiz\/snippets\/quiz\.html`\)/)
  assert.match(fresh.text, /\n---\n\*Generated with @webwriter\/build@[^*]+\*\n$/)
  for(const marker of Object.values(README_MARKERS)) assert.equal(fresh.text.split(marker).length, 2, marker)

  // Edits between the manual markers survive regeneration, which is otherwise stable.
  const notes = 'Use `<ww-a>` for closed questions.\n\n## Tips\nKeep options short.'
  const edited = fresh.text.replace(/(<!-- webwriter:manual:start -->\n)[\s\S]*?(\n<!-- webwriter:manual:end -->)/, `$1${notes}$2`)
  const regenerated = render(edited)
  assert.equal(regenerated.origin, 'manual')
  assert.equal(regenerated.text, edited)
  assert.equal(readmeManualPart(regenerated.text).manual, notes)

  // A hand-written README becomes the manual part; its own title replaces the generated one.
  const adopted = render('# Quiz widgets\n\nHand-written introduction.\n')
  assert.equal(adopted.origin, 'adopted')
  assert.match(adopted.text, /<!-- webwriter:metadata:start -->\n\[License: MIT\]\(LICENSE\) · Version 2\.1\.0 · `npm install @fixture\/my-quiz`\n<!-- webwriter:metadata:end -->\n\n<!-- webwriter:manual:start -->\n# Quiz widgets\n\nHand-written introduction\.\n<!-- webwriter:manual:end -->/)
  assert.equal(adopted.text.match(/^# /gm).length, 1)

  // A README that an earlier version generated in full has no manual text to keep.
  const generated = render('# My Quiz\n\n## Fields\n| a | b |\n\n---\n*Generated with @webwriter/build@1.12.0*\n')
  assert.equal(generated.origin, 'generated')
  assert.doesNotMatch(generated.text, /## Fields/)
  assert.equal(generated.text, fresh.text)

  // Broken markers stop the run instead of losing text.
  assert.throws(() => render(`${README_MARKERS.manualStart}\nNotes without an end.`), /incomplete/)
  assert.throws(() => render(`${README_MARKERS.manualEnd}\n${README_MARKERS.manualStart}`), /incomplete/)
})

test('the inheritance plugin keeps the public instance API that subclasses inherit', () => {
  const manifest = {modules: [{declarations: [
    {kind: 'class', name: 'WwBase', members: [{kind: 'field', name: 'label'}, {kind: 'field', name: 'cache', privacy: 'private'}]},
    {kind: 'class', name: 'WwA', attributes: [{name: 'label', inheritedFrom: {name: 'WwBase'}}], events: [{name: 'change', inheritedFrom: {name: 'WwBase'}}], members: [
      {kind: 'field', name: 'label', inheritedFrom: {name: 'WwBase'}},
      {kind: 'method', name: 'reset', privacy: 'public', inheritedFrom: {name: 'WwBase'}},
      {kind: 'field', name: 'cache', privacy: 'private', inheritedFrom: {name: 'WwBase'}},
      {kind: 'method', name: 'helper', privacy: 'protected', inheritedFrom: {name: 'WwBase'}},
      {kind: 'field', name: 'styles', static: true, inheritedFrom: {name: 'WwBase'}},
      {kind: 'method', name: 'render', inheritedFrom: {name: 'WwBase'}},
      {kind: 'field', name: 'value'}, {kind: 'field', name: 'draft', privacy: 'private'}, {kind: 'method', name: 'focusInput', privacy: 'protected'},
      {kind: 'field', name: 'registry', static: true}, {kind: 'method', name: 'updated'},
    ]},
    {kind: 'function', name: 'helper'},
  ]}]}
  inheritancePlugin().packageLinkPhase({customElementsManifest: manifest})
  const [base, widget, fn] = manifest.modules[0].declarations
  assert.deepEqual(base.members.map(member => member.name), ['label'])
  // Own protected, static and lifecycle members stay; inherited ones do not, and private ones never do.
  assert.deepEqual(widget.members.map(member => member.name), ['label', 'reset', 'value', 'focusInput', 'registry', 'updated'])
  assert.equal(widget.attributes.length, 1)
  assert.equal(widget.events.length, 1)
  assert.deepEqual(fn, {kind: 'function', name: 'helper'})
})
