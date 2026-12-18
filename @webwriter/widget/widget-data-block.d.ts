/** Whether a script `type` is an inert data block type, such as `application/json`. WebWriter keeps such `<script>` children of a widget as its data containers. */
export declare function isDataBlockType(type: string): boolean;
type ScriptCandidate = Pick<Element, "localName" | "namespaceURI" | "hasAttribute" | "getAttribute">;
export declare function isDataBlock(element: ScriptCandidate): boolean;
export type WidgetDataScope = "individual" | "group" | "all";
export declare function isWidgetDataScope(value: unknown): value is WidgetDataScope;
/** An explicit block wins over the distribution policy and widget default. Never widen an invalid scope. */
export declare function widgetDataScope(widget: Element, block?: Element, policy?: WidgetDataScope): WidgetDataScope | null;
export declare function isScopedWidgetDataType(type: unknown): type is "application/json";
export declare function isScopedWidgetDataBlock(element: Element | null): element is HTMLScriptElement;
/** One direct block per declaration. Keep the legacy first-block rule for duplicates. */
export declare function scopedWidgetDataBlocks(widget: Element): Map<string | null, HTMLScriptElement>;
/** Single-block consumers use the inherited block, even if an override comes first. */
export declare function scopedWidgetDataBlock(widget: Element): HTMLScriptElement | undefined;
/** The runtime and authoring checks use the same local fallback. */
export declare function widgetDataBlock(widget: Element): HTMLScriptElement | null;
export {};
