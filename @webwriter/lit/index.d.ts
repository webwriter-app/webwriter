import { LitElement } from "lit";
import type * as WidgetOptions from "@webwriter/widget";
import { WidgetRuntime, type LocalizedText, type Options, type Conversions } from "@webwriter/widget";
export { requestMedia, widgetInternals, withStatePreservingMoves, type LocalizedText, type Options, type OptionAvailability, type OptionGroupDeclaration, type OptionDeclaration, type BooleanOptionDeclaration, type StringOptionDeclaration, type NumberOptionDeclaration, type DateOptionDeclaration, type DatetimeLocalOptionDeclaration, type EmailOptionDeclaration, type PasswordOptionDeclaration, type TelOptionDeclaration, type TimeOptionDeclaration, type UrlOptionDeclaration, type ObjectOptionDeclaration, type ColorOptionDeclaration, type MediaOptionDeclaration, type ReferenceOptionDeclaration, type SelectOptionDeclaration, type SelectOptionChoice, type ActionDeclaration, type ShortcutKey, type MediaOptionKind, type RequestMediaDetail } from "@webwriter/widget";
export { renderWidgetOptionField, renderWidgetOptions } from "./widget-option-controls";
export { widgetOptionControlStyles } from "./widget-option-controls.styles";
export * from "./widget-options";
export * from "@lit-labs/signals";
export { isNumber, isString, isBoolean, isSeries, isTable, hasShape, effectAccepts, type Table, type Series, type SignalShape, type SignalShapes, type SignalValue, type SignalDeclaration, type EffectDeclaration, type ReadableSignal } from "@webwriter/widget";
export { isDataBlockType, type WidgetDataScope, type WidgetDataMode, type WidgetSnapshot, type GameView, type RefereeInput, type RefereeState } from "@webwriter/widget";
export type { Conversions, ElementImportHandler, ElementExportHandler } from "@webwriter/widget";
export interface LitElementWw {
    /** A field or getter. Dispatch optionschange when the declarations change. */
    get options(): Options | undefined;
    /** Named outputs with metadata and stable read-only signals. */
    get signals(): Record<string, WidgetOptions.SignalDeclaration> | undefined;
    /** Each name is a lowercase effect attribute. */
    get effects(): Record<string, WidgetOptions.EffectDeclaration> | undefined;
}
declare const LitElementWw_base: typeof LitElement & (new (...args: any[]) => import("@lit-labs/signals").SignalWatcherApi);
/** Optional WebWriter conveniences for Lit widgets. The authored DOM remains
 * authoritative; only registry, readiness, and notification state are retained. */
export declare class LitElementWw extends LitElementWw_base {
    #private;
    static scopedElements: Record<string, new (...parameters: any[]) => Element>;
    /** Synchronous import and export handlers by native HTML tag. */
    static readonly conversions?: Conversions;
    static readonly dataType: string | undefined;
    protected localize?: {
        getLocale: () => string;
        setLocale: (locale: string) => Promise<void>;
    };
    /** One native registry per concrete widget class, shared by its instances. */
    get registry(): CustomElementRegistry;
    protected createRenderRoot(): ShadowRoot;
    get editable(): boolean;
    /** An explicit lang="" stops inheritance. Inherited values stay off the DOM. */
    get lang(): string;
    set lang(value: string | null);
    static get observedAttributes(): string[];
    attributeChangedCallback(name: string, oldValue: string | null, value: string | null): void;
    get widgetRuntime(): WidgetRuntime;
    get data(): string | null;
    set data(value: string | null);
    get dataType(): string | undefined;
    get dataReady(): boolean;
    /** Updates a data block in place, preserving its identity and attributes. */
    setData(type: string, value: string, attrs?: LocalizedText): void;
    connectedCallback(): void;
    disconnectedCallback(): void;
}
