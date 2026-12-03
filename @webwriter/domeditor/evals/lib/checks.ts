// Checks of AI-written markup that need no model, with the editor's own rules (src/ai-widget-checks.ts):
// what the package's manifest says about its elements, attributes, data blocks and signals. They cannot
// judge whether the content is right.
import {aiWidgetMarkupProblems} from "../../src/ai-widget-checks"
import {widgetReferenceFromManifest} from "../../src/ai-widget-reference"
import {parseBody, type DocumentIssue} from "./document-checks"
import type {CheckedPackage, LoadedPackage} from "./local-package"

const widgetIssueKinds = ["element", "attribute", "value", "data", "signal"] as const
type WidgetIssueKind = typeof widgetIssueKinds[number]
type WidgetIssue = {kind: WidgetIssueKind, message: string}
export type CheckIssue = WidgetIssue | DocumentIssue

const kindOf = (message: string): WidgetIssueKind => /current element/.test(message) ? "element"
  : /has no attribute/.test(message) ? "attribute"
  : /^<[\w-]+>( [^:]+)? (data block|\S+\])|: the text must be JSON/.test(message) ? "data"
  : /signal/.test(message) ? "signal" : "value"

/** Issues in the package's widgets of a document body; `tags` are all the package's widget tags. */
async function checkMarkup(body: ParentNode, manifest: unknown, tags: string[]): Promise<WidgetIssue[]> {
  const elements = new Map(widgetReferenceFromManifest(manifest, tags).map(reference => [reference.tag, reference]))
  if(!elements.size) return []
  const problems = await aiWidgetMarkupProblems([body], elements, new Set(tags))
  return problems.map(message => ({kind: kindOf(message), message}))
}

export async function checkWidgetPackages(body: ParentNode, packages: readonly Pick<LoadedPackage, "manifest" | "tags">[]) {
  const checks: WidgetIssue[] = []
  for(const {manifest, tags} of packages) checks.push(...await checkMarkup(body, manifest, tags))
  return checks
}

type WidgetCheckRecord = {html: string, checks: CheckIssue[], checkedPackages?: CheckedPackage[], locale?: string}

/** Recheck package markup while preserving findings that require the original attempt's context. */
export async function recheckWidgetPackages(record: WidgetCheckRecord, load: (folder: string, locale?: string) => Promise<LoadedPackage>) {
  if(!Array.isArray(record.checkedPackages)) return null
  const packages = await Promise.all(record.checkedPackages.map(async ({folder, name, version}) => {
    const loaded = await load(folder, record.locale)
    if(loaded.pkg.name !== name || loaded.pkg.version !== version) {
      throw new Error(`Expected ${name}@${version} in ${folder}, found ${loaded.pkg.name}@${loaded.pkg.version}`)
    }
    return loaded
  }))
  const original = record.checks.filter(check => !widgetIssueKinds.some(kind => kind === check.kind))
  const checks = await checkWidgetPackages(parseBody(record.html), packages)
  return [...original.filter(check => check.kind === "setup"), ...checks, ...original.filter(check => check.kind !== "setup")]
}
