/** Whether a script `type` is an inert data block type, such as `application/json`. WebWriter keeps such `<script>` children of a widget as its data containers. */
export declare function isDataBlockType(type: string): boolean;
type ScriptCandidate = Pick<Element, "localName" | "namespaceURI" | "hasAttribute" | "getAttribute">;
export declare function isDataBlock(element: ScriptCandidate): boolean;
export declare function isScopedWidgetDataType(type: unknown): type is "application/json" | "application/xml";
export declare function isScopedWidgetDataBlock(element: Element | null): element is HTMLScriptElement;
/** The first direct data block that participates in widget data binding. */
export declare function scopedWidgetDataBlock(widget: Element): HTMLScriptElement | undefined;
export {};
