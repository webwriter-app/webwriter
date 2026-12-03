import { graphicShapePresets, type GraphicShapePreset } from "./presets";
export declare const graphicConnectorRole = "connector";
export type GraphicPresetType = keyof typeof graphicShapePresets;
type Bounds = {
    x: number;
    y: number;
    width: number;
    height: number;
};
type Point = {
    x: number;
    y: number;
};
type Reflection = {
    horizontal: boolean;
    vertical: boolean;
};
export type GraphicPresetState = {
    type: GraphicPresetType;
    definition: GraphicShapePreset;
    bounds: Bounds;
    values: number[];
    reflection?: Reflection;
};
export declare function graphicPresetFillRule(type: GraphicPresetType): "evenodd" | "nonzero";
export declare const graphicPresetOptions: {
    type: "alternate-process" | "arc" | "bent-arrow" | "bent-up-arrow" | "block-arc" | "braces" | "card" | "chevron" | "chord" | "circular-arrow" | "cloud" | "cloud-callout" | "collate" | "corner" | "cube" | "curve" | "curved-connector" | "curved-connector-arrow" | "curved-connector-double-arrow" | "curved-down-arrow" | "curved-left-arrow" | "curved-ribbon-down" | "curved-ribbon-up" | "curved-right-arrow" | "curved-up-arrow" | "cylinder" | "data" | "decagon" | "decision" | "delay" | "diagonal-stripe" | "direct-access-storage" | "display" | "divide" | "document" | "dodecagon" | "donut" | "double-arrow" | "double-wave" | "down-arrow" | "down-arrow-callout" | "elbow-connector" | "elbow-connector-arrow" | "elbow-connector-double-arrow" | "equal" | "equation-minus" | "equation-plus" | "extract" | "flowchart-connector" | "folded-corner" | "frame" | "half-frame" | "heart" | "heptagon" | "home-plate" | "horizontal-scroll" | "internal-storage" | "left-arrow" | "left-arrow-callout" | "left-brace" | "left-bracket" | "left-right-arrow" | "left-right-arrow-callout" | "left-right-up-arrow" | "left-up-arrow" | "lightning-bolt" | "line-callout-1" | "line-callout-2" | "magnetic-disk" | "manual-input" | "manual-operation" | "merge" | "moon" | "multidocument" | "multiply" | "not-equal" | "notched-right-arrow" | "octagon" | "offpage-connector" | "or" | "oval-callout" | "parallelogram" | "parentheses" | "pentagon" | "pie" | "plaque" | "plus" | "predefined-process" | "preparation" | "process" | "prohibited" | "punched-tape" | "quad-arrow" | "quad-arrow-callout" | "rectangular-callout" | "ribbon-down" | "ribbon-up" | "right-arrow-callout" | "right-brace" | "right-bracket" | "right-triangle" | "round-diagonal" | "round-one" | "round-same-side" | "rounded-rectangle" | "rounded-rectangular-callout" | "seal-1" | "seal-2" | "sequential-access-storage" | "snip-diagonal" | "snip-one" | "snip-round" | "snip-same-side" | "sort" | "square-rectangle" | "star-10" | "star-12" | "star-16" | "star-24" | "star-3" | "star-32" | "star-4" | "star-6" | "star-7" | "star-8" | "stored-data" | "straight-arrow" | "striped-right-arrow" | "summing-junction" | "sun" | "teardrop" | "terminator" | "text-box" | "trapezoid" | "u-turn-arrow" | "up-arrow" | "up-arrow-callout" | "up-down-arrow" | "vertical-scroll" | "wave";
    label: string;
    category: string;
    icon: string;
    path: string;
}[];
export declare function isGraphicPresetType(type: string): type is GraphicPresetType;
export declare function graphicPresetPath(type: GraphicPresetType, bounds: Bounds, values?: number[], reflection?: Reflection): string;
export declare function writeGraphicPreset(element: Element, state: GraphicPresetState, bounds?: Bounds, values?: number[]): void;
/** No private attributes or parallel document model: recognition and all
 * adjustments derive from the live SVG path, including after reload/undo. */
export declare function readGraphicPreset(element: Element | null): GraphicPresetState | null;
export declare function graphicPresetHandles(state: GraphicPresetState): {
    name: string;
    label: string;
    index: number;
    point: {
        x: number;
        y: number;
    };
}[];
/** Unwrap one pointer sample against the preceding sweep, including the seam. */
export declare function graphicPresetAngle(bounds: Bounds, input: Point, previous: number, reflection?: Reflection): number | undefined;
export declare function adjustGraphicPreset(element: Element, state: GraphicPresetState, name: string, input: number | Point, mirror?: {
    horizontal?: boolean;
    vertical?: boolean;
}): boolean;
export {};
