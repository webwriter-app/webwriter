import { localizedText } from "./locale.js";
export { formatDuration as formatWidgetDuration, parseDuration as parseWidgetDuration } from "./duration.js";
export { localizedText };
/** JSON-compatible option value, as shown and edited by the options panel. */
export type WidgetOptionValue = string | number | boolean | null | WidgetOptionValue[] | {
    [key: string]: WidgetOptionValue;
};
export declare const widgetOptionTypes: readonly ["text", "textarea", "language", "checkbox", "switch", "number", "range", "duration", "date", "datetime-local", "email", "password", "tel", "time", "url", "object", "array", "color", "media", "select", "radio", "segmented", "tree", "reference"];
export type WidgetOptionType = typeof widgetOptionTypes[number];
export declare const isBooleanOption: (type: unknown) => type is "checkbox" | "switch";
export declare const isNumberOption: (type: unknown) => type is "duration" | "number" | "range";
export declare const isTemporalOption: (type: unknown) => type is "date" | "datetime-local" | "time";
/** Hierarchy is presentation; only leaf values are stored. */
export type WidgetOptionTreeNode = {
    label: string;
    description?: string;
    value?: string;
    children?: WidgetOptionTreeNode[];
};
/** Check the selected file against the same accept list as the native picker. */
export declare function acceptsWidgetFile(file: File, accept?: string): boolean;
type Availability = {
    order?: number;
    hidden?: boolean;
    disabled?: boolean | string;
    readOnly?: boolean;
};
export type WidgetOptionGroupState = {
    name: string;
    label: string;
    description?: string;
    order?: number;
    open?: boolean;
};
declare global {
    interface DocumentEventMap {
        optionschange: Event;
    }
}
/** One option of the selected widget, normalized from a `LitElementWw`
 * `OptionDeclaration`. */
export type WidgetOptionState = Availability & {
    name: string;
    type: WidgetOptionType;
    label: string;
    description?: string;
    placeholder?: string;
    /** Reflected attribute, or null when the option is a property only. */
    attribute: string | null;
    value: WidgetOptionValue;
    inverted?: boolean;
    min?: number | string;
    max?: number | string;
    step?: number;
    pattern?: string;
    minlength?: number;
    maxlength?: number;
    swatches?: string[];
    media?: "image" | "audio" | "video";
    accept?: string;
    multiple?: boolean;
    group?: string;
    unit?: string;
    steps?: number[];
    choices?: {
        value: string;
        label: string;
        description?: string;
    }[];
    tree?: WidgetOptionTreeNode[];
    selector?: string;
    excludeSelf?: boolean;
    referenceMissing?: boolean;
};
export type WidgetActionState = Omit<Availability, "readOnly"> & {
    name: string;
    label: string;
    description?: string;
    group?: string;
    buttonGroup?: string;
    icon?: string;
    intent?: "default" | "danger";
    confirm?: string;
    type: "button" | "file";
    accept?: string;
    multiple?: boolean;
    busy?: boolean;
    error?: string;
};
export type UnknownRecord = Record<string, unknown>;
export declare const isRecord: (value: unknown) => value is UnknownRecord;
/** Omitted types are plain text. Unknown controls are skipped by the reader. */
export declare function widgetOptionType(type: unknown): WidgetOptionType;
/** Lit's default attribute name for a property: its lowercased name. */
export declare function widgetOptionAttribute(name: string, declaration: UnknownRecord): string | null;
/** Copies a value into plain JSON data, dropping anything that is not. */
export declare function widgetOptionValue(value: unknown, depth?: number): WidgetOptionValue;
export declare function widgetOptionGroupState(name: string, declaration: unknown, locale: string): WidgetOptionGroupState;
export declare function widgetTreeLeaves(nodes: WidgetOptionTreeNode[]): {
    value: string;
    label: string;
    description?: string;
}[];
/** Normalizes one untrusted option declaration for the options panel. */
export declare function widgetOptionState(name: string, declaration: unknown, value: unknown, locale: string): WidgetOptionState;
export declare function widgetActionState(name: string, declaration: unknown, locale: string): WidgetActionState;
/** Recheck after a confirmation, picker or asynchronous method yields control. */
export declare function widgetActionAvailable(action: WidgetActionState, current: WidgetActionState): boolean;
/** The attribute value Lit's default converters read back as `value`, or
 * null to remove the attribute. */
export declare function widgetOptionAttributeValue(type: WidgetOptionType, value: WidgetOptionValue, multiple?: boolean, inverted?: boolean): string | null;
/** A field or getter on the instance is the only source of drawer declarations. */
export declare function widgetDeclarations(widget: Element): UnknownRecord;
/** Read one snapshot. The editor routes grants to the permissions toolbox and
 * keeps method calls separate from attribute writes, even for nested controls. */
export declare function widgetControls(widget: Element): {
    fields: UnknownRecord;
    buttons: UnknownRecord;
    permissions: UnknownRecord;
    groups: UnknownRecord;
};
export declare function widgetOptionDeclaration(widget: Element, name: string, declaration: unknown): unknown;
export declare function readWidgetOption(widget: Element, name: string, raw: unknown, locale: string): WidgetOptionState;
export declare function validWidgetNumber(option: WidgetOptionState, value: unknown): value is number;
export declare function validWidgetOptionValue(option: WidgetOptionState, value: WidgetOptionValue, widget: Element): boolean;
/** Project candidates from the current scope without assigning authored IDs. */
export declare function widgetReferenceOption(widget: Element, option: WidgetOptionState, root: ParentNode, isWidget: (element: Element) => boolean, identityRoot?: ParentNode): {
    order?: number;
    hidden?: boolean;
    disabled?: boolean | string;
    readOnly?: boolean;
    name: string;
    type: WidgetOptionType;
    label: string;
    description?: string;
    placeholder?: string;
    /** Reflected attribute, or null when the option is a property only. */
    attribute: string | null;
    value: WidgetOptionValue;
    inverted?: boolean;
    min?: number | string;
    max?: number | string;
    step?: number;
    pattern?: string;
    minlength?: number;
    maxlength?: number;
    swatches?: string[];
    media?: "image" | "audio" | "video";
    accept?: string;
    multiple?: boolean;
    group?: string;
    unit?: string;
    steps?: number[];
    tree?: WidgetOptionTreeNode[];
    selector?: string;
    excludeSelf?: boolean;
    referenceMissing?: boolean;
    choices: {
        value: string;
        label: string;
    }[];
} | WidgetOptionState;
export declare function widgetActionRows(actions: WidgetActionState[]): WidgetActionState[][];
export declare function widgetMethod(widget: Element, declaration: unknown): Function | undefined;
