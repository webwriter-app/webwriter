/** Public, library-independent widget aggregation interface. All values are snapshots. */
export type WidgetDataSnapshot = Readonly<{
    status: "ready" | "pending" | "error";
    format: "json";
    mode: "local" | "individual" | "all" | "group";
    scopeId?: string;
    text?: string;
}>;
export type AggregateSample = Readonly<{
    id: string;
    learners: readonly string[];
    value: unknown;
    data: WidgetDataSnapshot;
}>;
/** Declarations receive parsed values. Custom renderers receive the extracted values. */
export type AggregateContext = Readonly<{
    widget: Readonly<{
        id: string;
        attributes: Readonly<Record<string, string>>;
        html: string;
    }>;
    participants: readonly Readonly<{
        id: string;
        name: string;
    }>[];
    samples: readonly AggregateSample[];
    missing: number;
    reference?: unknown;
}>;
/** A deterministic structural distance; object key order carries no meaning. */
export declare function structuralDistance(a: unknown, b: unknown): number;
/** Classical metric MDS with deterministic power iteration for two coordinates. */
export declare function distanceEmbedding(distances: readonly (readonly number[])[]): {
    x: number;
    y: number;
}[];
type Options<T> = T | ((context: AggregateContext) => T);
type OrderingOptions = {
    items: readonly Readonly<{
        id: string;
        label: string;
    }>[];
};
type SpatialOptions = {
    bounds: {
        width: number;
        height: number;
    };
    columns?: number;
    rows?: number;
};
type DistanceOptions = {
    distance?: (a: unknown, b: unknown) => number;
    distances?: readonly (readonly number[])[];
};
type Renderer = new () => HTMLElement & {
    set aggregate(context: AggregateContext);
};
/** Register the returned custom element to show item counts by position. */
export declare function orderingAggregate(options: Options<OrderingOptions>): Renderer;
/** Register the returned custom element to show responses in a bounded grid. */
export declare function spatialAggregate(options: Options<SpatialOptions>): Renderer;
/** Register the returned custom element to compare up to 300 independent responses. */
export declare function distanceMapAggregate(options?: Options<DistanceOptions>): Renderer;
export {};
