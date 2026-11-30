// Checks of AI-written markup that need no model, with the editor's own rules (src/ai-widget-checks.ts):
// what the package's manifest says about its elements, attributes, data blocks and signals. They cannot
// judge whether the content is right.
import {aiWidgetMarkupProblems} from "../../src/ai-widget-checks"
import {widgetReferenceFromManifest} from "../../src/ai-widget-reference"
import type {DocumentIssue} from "./document-checks"

export type CheckIssue = {kind: "element" | "attribute" | "value" | "data" | "signal" | DocumentIssue["kind"], message: string}

const kindOf = (message: string): CheckIssue["kind"] => /current element/.test(message) ? "element"
  : /has no attribute/.test(message) ? "attribute"
  : /^<[\w-]+>( [^:]+)? (data block|\S+\])|: the text must be JSON/.test(message) ? "data"
  : /signal/.test(message) ? "signal" : "value"

/** Issues in the package's widgets of a document body; `tags` are all the package's widget tags. */
export async function checkMarkup(body: ParentNode, manifest: unknown, tags: string[]): Promise<CheckIssue[]> {
  const elements = new Map(widgetReferenceFromManifest(manifest, tags).map(reference => [reference.tag, reference]))
  if(!elements.size) return []
  const problems = await aiWidgetMarkupProblems([body], elements, new Set(tags))
  return problems.map(message => ({kind: kindOf(message), message}))
}
