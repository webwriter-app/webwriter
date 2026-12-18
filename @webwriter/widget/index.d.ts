import type { LocalizedText } from "./options";
import { isDataBlockType, type WidgetDataScope } from "./widget-data-block.js";
export { isDataBlockType };
export type * from "./options";
export { requestMedia } from "./options";
export * from "./shapes";
/** Resolve a declared asset to its embedded URL in Offline HTML. */
export declare function assetURL(url: string | URL, owner?: Document): string;
/** The live host sends each player only their own view. */
export type GameView = {
    widget: string;
    game: string;
    revision: number;
    members: readonly string[];
    participantId: string;
    board: unknown;
    inbox?: unknown;
};
export type RefereeState = {
    board: unknown;
    inboxes?: Record<string, unknown>;
    secret?: unknown;
};
export type RefereeInput = Pick<GameView, "widget" | "game" | "revision" | "members"> & {
    tag: string;
    time: number;
    /** All three are absent on the initial deal. */
    state?: RefereeState;
    participantId?: string;
    action?: unknown;
};
export type { WidgetDataScope };
export type WidgetDataMode = WidgetDataScope | "local";
type WidgetDataIdentity = {
    scopeId?: string;
    participantId?: string;
    members?: readonly string[];
};
export type WidgetSnapshot = Readonly<WidgetDataIdentity & {
    editable: boolean;
    lang: string;
    attributes: Readonly<Record<string, string | null>>;
    data: string | null;
    dataBlock: HTMLScriptElement | null;
    dataMode: WidgetDataMode;
    dataReady: boolean;
    dataError: Error | null;
}>;
type WidgetRuntimeCallbacks = {
    frameworkAttributes?: readonly string[];
    language?: () => string;
    editable?: () => boolean;
    update?: (name?: string, previous?: unknown) => void;
};
/** Share one attachment between accessibility, editor states and form controls.
 * Pass an existing attachment once if a base class created it. */
export declare function widgetInternals(host: HTMLElement, existing?: ElementInternals): ElementInternals;
export declare const widgetRuntimeAttributes: readonly string[];
/** The language of an element as HTML defines it: a shadow tree takes the language of its host. */
export declare function widgetLanguage(host: HTMLElement): string;
/** Observes an authored custom element. Snapshots are read-only views of its DOM. */
export declare class WidgetRuntime {
    #private;
    readonly host: HTMLElement;
    private readonly callbacks;
    constructor(host: HTMLElement, callbacks?: WidgetRuntimeCallbacks);
    get lang(): string;
    get editable(): boolean;
    /** Pass a data-scope override to read that block. Snapshots are stable until an observed value changes. */
    readonly getSnapshot: (scope?: WidgetDataScope) => WidgetSnapshot;
    /** Subscribe to host updates and return an unsubscribe function. */
    readonly subscribe: (listener: () => void) => () => void;
    attributeChanged(name: string, oldValue: string | null, value: string | null): void;
    contextChanged(): void;
    get dataBlock(): HTMLScriptElement | null;
    get data(): string | null;
    set data(value: string | null);
    get dataType(): string | undefined;
    /** False while the current participant scope is loading or unavailable. */
    get dataReady(): boolean;
    /** Updates a data block in place. Pass {"data-scope": "individual"} to target
     * an explicit override. A managed block must be ready before a write. */
    setData(type: string, value: string, attrs?: LocalizedText): void;
    connect(): void;
    disconnect(): void;
}
interface Lifecycle {
    connectedCallback?(): void;
    disconnectedCallback?(): void;
    attributeChangedCallback?(name: string, oldValue: string | null, value: string | null): void;
}
type WidgetElementConstructor = (new (...args: any[]) => HTMLElement & Lifecycle) & {
    observedAttributes?: readonly string[];
};
export type WidgetHost = HTMLElement & {
    readonly widgetRuntime: WidgetRuntime;
};
/** Opt in only when the widget supports reparenting without reconnecting.
 * A move made with insertBefore still follows the normal disconnect/connect path. */
export declare function withStatePreservingMoves<T extends new (...args: any[]) => WidgetHost & {
    connectedMoveCallback?(): void;
}>(Base: T): T & {
    new (...args: any[]): {
        connectedMoveCallback(): void;
    };
};
/** Add the runtime to a custom-element class before registering it. */
export declare function withWidgetRuntime<T extends WidgetElementConstructor>(Base: T): T & {
    new (...args: any[]): WidgetHost & {
        connectedCallback(): void;
        disconnectedCallback(): void;
        attributeChangedCallback(name: string, oldValue: string | null, value: string | null): void;
    };
    readonly observedAttributes: string[];
};
