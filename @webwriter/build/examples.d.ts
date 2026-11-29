export type WidgetExample = {snippet: string, html: string, title: string}

/** A data URL shortened to its media type and encoding. */
export function abbreviateDataURL(url: string): string

/** Examples from snippets: one per widget variant and one per snippet, with data URLs shortened. `tags` are the package's widgets. */
export function widgetExamples(snippets: {label: string, html: string}[], document: Document, tags?: string[]): WidgetExample[]
