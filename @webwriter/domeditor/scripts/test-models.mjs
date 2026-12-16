import {spawnSync} from "node:child_process"
import {createHash} from "node:crypto"
import {createReadStream, existsSync} from "node:fs"
import {mkdir, mkdtemp, open, readFile, readdir, rename, rm, writeFile} from "node:fs/promises"
import {tmpdir} from "node:os"
import {delimiter, join, resolve} from "node:path"
import {fileURLToPath} from "node:url"

// Review changes to the finite bounds alongside changes to the specs. This
// also catches accidentally dropping a model or turning a check into a val.
const expected = {
  DOMInitialization: {states: 6601, invariants: 3, properties: 1},
  LiveRecovery: {states: 9880, invariants: 2, properties: 3},
  SelectionAnchors: {states: 5044, invariants: 3, properties: 1},
  SelectionCancellation: {states: 693, invariants: 4, properties: 1},
  SelectionClipboard: {states: 1440, invariants: 2, properties: 1},
  SelectionComposition: {states: 718, invariants: 3, properties: 1},
  SelectionGestures: {states: 4832, invariants: 3, properties: 1},
  WidgetStorage: {states: 18029, invariants: 3, properties: 1},
}
const quint = fileURLToPath(import.meta.resolve("@informalsystems/quint/dist/src/cli.js"))
const javaOptions = directory => ["-Xmx512m", "-XX:+UseParallelGC", `-Djava.io.tmpdir=${directory}`]
const elapsed = start => ((performance.now() - start) / 1000).toFixed(2) + "s"

function run(command, args, cwd, stdout = "pipe") {
  const result = spawnSync(command, args, {cwd, stdio: ["ignore", stdout, "inherit"], encoding: "utf8", maxBuffer: 8 * 1024 * 1024})
  if(result.error) throw result.error
  if(result.status !== 0) {
    if(result.stdout) console.error(result.stdout)
    throw new Error(`${command} ${args.join(" ")} failed (${result.signal ?? result.status})`)
  }
  return result.stdout
}

async function verify(file, sha256) {
  const hash = createHash("sha256")
  for await(const chunk of createReadStream(file)) hash.update(chunk)
  if(hash.digest("hex") !== sha256) throw new Error(`Invalid SHA-256 for ${file}`)
}

// Verify before extraction, before publishing to the cache and on every reuse.
async function jar(filename, url, sha256, archiveHash) {
  const file = resolve(".cache", filename)
  if(existsSync(file)) {
    await verify(file, sha256)
    return file
  }
  const staging = await mkdtemp(resolve(".cache", "models-"))
  try {
    console.log(`Downloading ${filename} from ${url}`)
    const response = await fetch(url, {signal: AbortSignal.timeout(180000)})
    if(!response.ok) throw new Error(`Downloading ${filename} failed with HTTP ${response.status}`)
    const download = join(staging, "download")
    await writeFile(download, response.body)
    const entry = "apalache/lib/apalache.jar"
    if(archiveHash) {
      await verify(download, archiveHash)
      run("tar", ["-xzf", download, entry], staging)
    }
    const candidate = archiveHash ? join(staging, entry) : download
    await verify(candidate, sha256)
    await rename(candidate, file)
    return file
  }
  finally { await rm(staging, {recursive: true, force: true}) }
}

async function checkerTools() {
  try { run("java", ["-version"]) }
  catch(cause) {
    throw new Error("TLC needs Java on PATH. Use npm run test:models -- --simulate for simulation only.", {cause})
  }
  await mkdir(".cache", {recursive: true})
  const tlc = await jar("tla2tools-1.8.0.jar",
    "https://github.com/tlaplus/tlaplus/releases/download/v1.8.0/tla2tools.jar",
    "b6cd3c359d6b9f5ee8af6699fb8e0e87606cbbff644954fbe79fd8f4b68da6f7")
  const apalache = await jar("apalache-0.62.4.jar",
    "https://github.com/apalache-mc/apalache/releases/download/v0.62.4/apalache.tgz",
    "e5223915507b65cc5f1638bd037ede60f8a4fc1644aff46355779f9b05df9262",
    "8ac8488422c30d552735bae11b92a2d014d8e02e8608702acc08f9a2d8a9abb2")
  return {tlc, apalache}
}

async function compile(name, spec, directory, apalache) {
  // Keep the full typed Quint IR on disk. Large JSON writes to a pipe can
  // be truncated when the CLI exits. Apalache recognizes the .qnt.json suffix.
  const json = name + ".qnt.json"
  const path = join(directory, json)
  const output = await open(path, "w")
  try { run(process.execPath, [quint, "compile", spec, "--target=json"], directory, output.fd) }
  catch(error) {
    console.error((await readFile(path, "utf8")).slice(0, 4000))
    throw error
  }
  finally { await output.close() }

  const {modules, invariants} = JSON.parse(await readFile(path, "utf8"))
  const main = modules.find(m => m.name === name)
  // LiveRecovery shares one fairness assumption across three obligations.
  const properties = main.declarations
    .filter(d => d.qualifier === "temporal" && d.name !== "fair")
    .map(d => d.name)
  const counts = expected[name]
  if(invariants.length !== counts.invariants || properties.length !== counts.properties) {
    throw new Error(`${name} has ${invariants.length} invariants and ${properties.length} temporal properties. ` +
      `Expected ${counts.invariants} and ${counts.properties} in scripts/test-models.mjs.`)
  }
  const config = ["INIT initial", "NEXT step", ...invariants.map(i => "INVARIANT " + i),
    ...properties.map(p => "PROPERTY " + p)]
  await writeFile(join(directory, name + ".cfg"), config.join("\n") + "\n")
  run("java", [...javaOptions(directory), "-jar", apalache, "parse", "--output=" + name + ".tla", json], directory)
  console.log(`Checking ${name} (${[...invariants, ...properties].join(", ")})`)
}

const runStart = performance.now()
const args = new Set(process.argv.slice(2))
const simulateOnly = args.delete("--simulate")
const models = args.size ? [...args] : Object.keys(expected)
const files = await readdir("formal")
for(const name of models) {
  if(!Object.hasOwn(expected, name) || !files.includes(name + ".qnt")) throw new Error(`Unknown or missing model ${name}`)
}
for(const file of files) {
  if(file.endsWith(".qnt") && !Object.hasOwn(expected, file.slice(0, -4))) throw new Error(`Unregistered model ${file}`)
}

const tools = simulateOnly ? null : await checkerTools()

for(const name of models) {
  const start = performance.now()
  const directory = await mkdtemp(join(tmpdir(), "webwriter-quint-"))
  try {
    const spec = resolve("formal", name + ".qnt")
    // Exercise the same simulator used by Vitest. Some operators supported by
    // the compiler cannot be executed by the TypeScript backend.
    run(process.execPath, [quint, "run", spec, "--backend=typescript", "--seed=43433",
      "--max-samples=60", "--max-steps=30"], directory)
    if(!tools) {
      console.log(`Simulated ${name} in ${elapsed(start)}.`)
      continue
    }
    await compile(name, spec, directory, tools.apalache)
    // Quint 0.35's built-in TLC invocation disables deadlock detection.
    // Run pinned TLC directly, using Apalache for its TLA+ support modules.
    const output = run("java", [...javaOptions(directory), "-cp", [tools.tlc, tools.apalache].join(delimiter),
      "tlc2.TLC", "-workers", "1", name], directory)
    const states = output.match(/^(\d+) states generated, (\d+) distinct states found/m)
    if(Number(states?.[2]) !== expected[name].states) {
      console.error(output)
      throw new Error(`Expected ${expected[name].states} reachable states in ${name}. Check the model bounds.`)
    }
    console.log(`${name} passed in ${elapsed(start)} (${states[2]} distinct states, ${states[1]} generated).`)
  }
  finally { await rm(directory, {recursive: true, force: true}) }
}
const count = `${models.length} model${models.length === 1 ? "" : "s"}`
if(tools) {
  const states = models.reduce((sum, name) => sum + expected[name].states, 0)
  console.log(`Checked ${count} and ${states.toLocaleString("en-US")} states in ${elapsed(runStart)} including tool setup.`)
}
else console.log(`Simulated ${count} in ${elapsed(runStart)}. Exhaustive checks skipped.`)
