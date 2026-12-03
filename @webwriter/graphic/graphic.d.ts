import { graphicPresetOptions } from "./shapes";
export declare const graphicShapeDragType = "application/x-webwriter-graphic-shape";
export declare const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
type Point = {
    x: number;
    y: number;
};
type Bounds = {
    x: number;
    y: number;
    width: number;
    height: number;
};
export declare const boundsForPoints: (points: Array<{
    x: number;
    y: number;
}>) => Bounds;
export declare const regularPolygonPoints: (bounds: Bounds, count: number, startAngle?: number) => {
    x: number;
    y: number;
}[];
export declare const starPoints: (bounds: Bounds, innerRadius?: number) => {
    x: number;
    y: number;
}[];
export declare const hexagonPoints: (bounds: Bounds, inset?: number) => {
    x: number;
    y: number;
}[];
export declare const arrowPoints: (bounds: Bounds, headRatio?: number, tailRatio?: number) => {
    x: number;
    y: number;
}[];
declare const basicGraphicShapeOptions: readonly [{
    readonly type: "rectangle";
    readonly label: "Rectangle";
    readonly icon: "Rectangle";
    readonly category: "Rectangles";
}, {
    readonly type: "ellipse";
    readonly label: "Ellipse";
    readonly icon: "Ellipse";
    readonly category: "Basic shapes";
}, {
    readonly type: "triangle";
    readonly label: "Triangle";
    readonly icon: "Triangle";
    readonly category: "Basic shapes";
}, {
    readonly type: "diamond";
    readonly label: "Diamond";
    readonly icon: "Diamond";
    readonly category: "Basic shapes";
}, {
    readonly type: "hexagon";
    readonly label: "Hexagon";
    readonly icon: "Hexagon";
    readonly category: "Basic shapes";
}, {
    readonly type: "star";
    readonly label: "5-point star";
    readonly icon: "Star";
    readonly category: "Stars and banners";
}, {
    readonly type: "arrow";
    readonly label: "Arrow";
    readonly icon: "Arrow";
    readonly category: "Block arrows";
}, {
    readonly type: "polygon";
    readonly label: "Polygon";
    readonly icon: "Polygon";
    readonly category: "Basic shapes";
}, {
    readonly type: "line";
    readonly label: "Line";
    readonly icon: "Line";
    readonly category: "Lines";
}, {
    readonly type: "image";
    readonly label: "Image";
    readonly icon: "Image";
    readonly category: "Lines";
}, {
    readonly type: "connector";
    readonly label: "Connector";
    readonly icon: "Connector";
    readonly category: "Lines";
}];
export declare const graphicShapeCategories: string[];
declare const lineArrowOptions: readonly [{
    readonly type: "line-start-arrow";
    readonly label: "Narrow left arrow";
    readonly icon: "Shape";
    readonly category: "Lines";
    readonly path: "M 0 50 L 100 50 M 0 50 L 18 41 L 18 59 Z";
    readonly pathFill: "currentColor";
}, {
    readonly type: "line-end-arrow";
    readonly label: "Narrow right arrow";
    readonly icon: "Shape";
    readonly category: "Lines";
    readonly path: "M 0 50 L 100 50 M 100 50 L 82 41 L 82 59 Z";
    readonly pathFill: "currentColor";
}, {
    readonly type: "line-both-arrows";
    readonly label: "Narrow left-right arrow";
    readonly icon: "Shape";
    readonly category: "Lines";
    readonly path: "M 0 50 L 100 50 M 0 50 L 18 41 L 18 59 Z M 100 50 L 82 41 L 82 59 Z";
    readonly pathFill: "currentColor";
}];
export declare const graphicShapeOptions: ({
    type: "alternate-process" | "arc" | "bent-arrow" | "bent-up-arrow" | "block-arc" | "braces" | "card" | "chevron" | "chord" | "circular-arrow" | "cloud" | "cloud-callout" | "collate" | "corner" | "cube" | "curve" | "curved-connector" | "curved-connector-arrow" | "curved-connector-double-arrow" | "curved-down-arrow" | "curved-left-arrow" | "curved-ribbon-down" | "curved-ribbon-up" | "curved-right-arrow" | "curved-up-arrow" | "cylinder" | "data" | "decagon" | "decision" | "delay" | "diagonal-stripe" | "direct-access-storage" | "display" | "divide" | "document" | "dodecagon" | "donut" | "double-arrow" | "double-wave" | "down-arrow" | "down-arrow-callout" | "elbow-connector" | "elbow-connector-arrow" | "elbow-connector-double-arrow" | "equal" | "equation-minus" | "equation-plus" | "extract" | "flowchart-connector" | "folded-corner" | "frame" | "half-frame" | "heart" | "heptagon" | "home-plate" | "horizontal-scroll" | "internal-storage" | "left-arrow" | "left-arrow-callout" | "left-brace" | "left-bracket" | "left-right-arrow" | "left-right-arrow-callout" | "left-right-up-arrow" | "left-up-arrow" | "lightning-bolt" | "line-callout-1" | "line-callout-2" | "magnetic-disk" | "manual-input" | "manual-operation" | "merge" | "moon" | "multidocument" | "multiply" | "not-equal" | "notched-right-arrow" | "octagon" | "offpage-connector" | "or" | "oval-callout" | "parallelogram" | "parentheses" | "pentagon" | "pie" | "plaque" | "plus" | "predefined-process" | "preparation" | "process" | "prohibited" | "punched-tape" | "quad-arrow" | "quad-arrow-callout" | "rectangular-callout" | "ribbon-down" | "ribbon-up" | "right-arrow-callout" | "right-brace" | "right-bracket" | "right-triangle" | "round-diagonal" | "round-one" | "round-same-side" | "rounded-rectangle" | "rounded-rectangular-callout" | "seal-1" | "seal-2" | "sequential-access-storage" | "snip-diagonal" | "snip-one" | "snip-round" | "snip-same-side" | "sort" | "square-rectangle" | "star-10" | "star-12" | "star-16" | "star-24" | "star-3" | "star-32" | "star-4" | "star-6" | "star-7" | "star-8" | "stored-data" | "straight-arrow" | "striped-right-arrow" | "summing-junction" | "sun" | "teardrop" | "terminator" | "text-box" | "trapezoid" | "u-turn-arrow" | "up-arrow" | "up-arrow-callout" | "up-down-arrow" | "vertical-scroll" | "wave";
    label: string;
    icon: string;
    category: string;
    path: string;
    pathFill: "currentColor" | undefined;
    fillRule: string;
} | {
    type: "ellipse";
    label: "Ellipse";
    icon: "Ellipse";
    category: string;
    path: string;
    pathFill: "currentColor" | undefined;
    fillRule: string;
} | {
    type: "triangle";
    label: "Triangle";
    icon: "Triangle";
    category: string;
    path: string;
    pathFill: "currentColor" | undefined;
    fillRule: string;
} | {
    type: "diamond";
    label: "Diamond";
    icon: "Diamond";
    category: string;
    path: string;
    pathFill: "currentColor" | undefined;
    fillRule: string;
} | {
    type: "hexagon";
    label: "Hexagon";
    icon: "Hexagon";
    category: string;
    path: string;
    pathFill: "currentColor" | undefined;
    fillRule: string;
} | {
    type: "star";
    label: "5-point star";
    icon: "Star";
    category: string;
    path: string;
    pathFill: "currentColor" | undefined;
    fillRule: string;
} | {
    type: "arrow";
    label: "Arrow";
    icon: "Arrow";
    category: string;
    path: string;
    pathFill: "currentColor" | undefined;
    fillRule: string;
} | {
    type: "line";
    label: "Line";
    icon: "Line";
    category: string;
    path: string;
    pathFill: "currentColor" | undefined;
    fillRule: string;
} | {
    type: "image";
    label: "Image";
    icon: "Image";
    category: string;
    path: string;
    pathFill: "currentColor" | undefined;
    fillRule: string;
} | {
    type: "connector";
    label: "Connector";
    icon: "Connector";
    category: string;
    path: string;
    pathFill: "currentColor" | undefined;
    fillRule: string;
} | {
    type: "line-start-arrow";
    label: "Narrow left arrow";
    icon: "Shape";
    category: string;
    path: string;
    pathFill: "currentColor" | undefined;
    fillRule: string;
} | {
    type: "line-end-arrow";
    label: "Narrow right arrow";
    icon: "Shape";
    category: string;
    path: string;
    pathFill: "currentColor" | undefined;
    fillRule: string;
} | {
    type: "line-both-arrows";
    label: "Narrow left-right arrow";
    icon: "Shape";
    category: string;
    path: string;
    pathFill: "currentColor" | undefined;
    fillRule: string;
})[];
export declare const graphicShapeSections: ({
    label: "Basic";
    rows: ({
        type: "alternate-process" | "arc" | "bent-arrow" | "bent-up-arrow" | "block-arc" | "braces" | "card" | "chevron" | "chord" | "circular-arrow" | "cloud" | "cloud-callout" | "collate" | "corner" | "cube" | "curve" | "curved-connector" | "curved-connector-arrow" | "curved-connector-double-arrow" | "curved-down-arrow" | "curved-left-arrow" | "curved-ribbon-down" | "curved-ribbon-up" | "curved-right-arrow" | "curved-up-arrow" | "cylinder" | "data" | "decagon" | "decision" | "delay" | "diagonal-stripe" | "direct-access-storage" | "display" | "divide" | "document" | "dodecagon" | "donut" | "double-arrow" | "double-wave" | "down-arrow" | "down-arrow-callout" | "elbow-connector" | "elbow-connector-arrow" | "elbow-connector-double-arrow" | "equal" | "equation-minus" | "equation-plus" | "extract" | "flowchart-connector" | "folded-corner" | "frame" | "half-frame" | "heart" | "heptagon" | "home-plate" | "horizontal-scroll" | "internal-storage" | "left-arrow" | "left-arrow-callout" | "left-brace" | "left-bracket" | "left-right-arrow" | "left-right-arrow-callout" | "left-right-up-arrow" | "left-up-arrow" | "lightning-bolt" | "line-callout-1" | "line-callout-2" | "magnetic-disk" | "manual-input" | "manual-operation" | "merge" | "moon" | "multidocument" | "multiply" | "not-equal" | "notched-right-arrow" | "octagon" | "offpage-connector" | "or" | "oval-callout" | "parallelogram" | "parentheses" | "pentagon" | "pie" | "plaque" | "plus" | "predefined-process" | "preparation" | "process" | "prohibited" | "punched-tape" | "quad-arrow" | "quad-arrow-callout" | "rectangular-callout" | "ribbon-down" | "ribbon-up" | "right-arrow-callout" | "right-brace" | "right-bracket" | "right-triangle" | "round-diagonal" | "round-one" | "round-same-side" | "rounded-rectangle" | "rounded-rectangular-callout" | "seal-1" | "seal-2" | "sequential-access-storage" | "snip-diagonal" | "snip-one" | "snip-round" | "snip-same-side" | "sort" | "square-rectangle" | "star-10" | "star-12" | "star-16" | "star-24" | "star-3" | "star-32" | "star-4" | "star-6" | "star-7" | "star-8" | "stored-data" | "straight-arrow" | "striped-right-arrow" | "summing-junction" | "sun" | "teardrop" | "terminator" | "text-box" | "trapezoid" | "u-turn-arrow" | "up-arrow" | "up-arrow-callout" | "up-down-arrow" | "vertical-scroll" | "wave";
        label: string;
        icon: string;
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "ellipse";
        label: "Ellipse";
        icon: "Ellipse";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "triangle";
        label: "Triangle";
        icon: "Triangle";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "diamond";
        label: "Diamond";
        icon: "Diamond";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "hexagon";
        label: "Hexagon";
        icon: "Hexagon";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "star";
        label: "5-point star";
        icon: "Star";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "arrow";
        label: "Arrow";
        icon: "Arrow";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "line";
        label: "Line";
        icon: "Line";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "image";
        label: "Image";
        icon: "Image";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "connector";
        label: "Connector";
        icon: "Connector";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "line-start-arrow";
        label: "Narrow left arrow";
        icon: "Shape";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "line-end-arrow";
        label: "Narrow right arrow";
        icon: "Shape";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "line-both-arrows";
        label: "Narrow left-right arrow";
        icon: "Shape";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    })[][];
} | {
    label: "Arrows";
    rows: ({
        type: "alternate-process" | "arc" | "bent-arrow" | "bent-up-arrow" | "block-arc" | "braces" | "card" | "chevron" | "chord" | "circular-arrow" | "cloud" | "cloud-callout" | "collate" | "corner" | "cube" | "curve" | "curved-connector" | "curved-connector-arrow" | "curved-connector-double-arrow" | "curved-down-arrow" | "curved-left-arrow" | "curved-ribbon-down" | "curved-ribbon-up" | "curved-right-arrow" | "curved-up-arrow" | "cylinder" | "data" | "decagon" | "decision" | "delay" | "diagonal-stripe" | "direct-access-storage" | "display" | "divide" | "document" | "dodecagon" | "donut" | "double-arrow" | "double-wave" | "down-arrow" | "down-arrow-callout" | "elbow-connector" | "elbow-connector-arrow" | "elbow-connector-double-arrow" | "equal" | "equation-minus" | "equation-plus" | "extract" | "flowchart-connector" | "folded-corner" | "frame" | "half-frame" | "heart" | "heptagon" | "home-plate" | "horizontal-scroll" | "internal-storage" | "left-arrow" | "left-arrow-callout" | "left-brace" | "left-bracket" | "left-right-arrow" | "left-right-arrow-callout" | "left-right-up-arrow" | "left-up-arrow" | "lightning-bolt" | "line-callout-1" | "line-callout-2" | "magnetic-disk" | "manual-input" | "manual-operation" | "merge" | "moon" | "multidocument" | "multiply" | "not-equal" | "notched-right-arrow" | "octagon" | "offpage-connector" | "or" | "oval-callout" | "parallelogram" | "parentheses" | "pentagon" | "pie" | "plaque" | "plus" | "predefined-process" | "preparation" | "process" | "prohibited" | "punched-tape" | "quad-arrow" | "quad-arrow-callout" | "rectangular-callout" | "ribbon-down" | "ribbon-up" | "right-arrow-callout" | "right-brace" | "right-bracket" | "right-triangle" | "round-diagonal" | "round-one" | "round-same-side" | "rounded-rectangle" | "rounded-rectangular-callout" | "seal-1" | "seal-2" | "sequential-access-storage" | "snip-diagonal" | "snip-one" | "snip-round" | "snip-same-side" | "sort" | "square-rectangle" | "star-10" | "star-12" | "star-16" | "star-24" | "star-3" | "star-32" | "star-4" | "star-6" | "star-7" | "star-8" | "stored-data" | "straight-arrow" | "striped-right-arrow" | "summing-junction" | "sun" | "teardrop" | "terminator" | "text-box" | "trapezoid" | "u-turn-arrow" | "up-arrow" | "up-arrow-callout" | "up-down-arrow" | "vertical-scroll" | "wave";
        label: string;
        icon: string;
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "ellipse";
        label: "Ellipse";
        icon: "Ellipse";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "triangle";
        label: "Triangle";
        icon: "Triangle";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "diamond";
        label: "Diamond";
        icon: "Diamond";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "hexagon";
        label: "Hexagon";
        icon: "Hexagon";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "star";
        label: "5-point star";
        icon: "Star";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "arrow";
        label: "Arrow";
        icon: "Arrow";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "line";
        label: "Line";
        icon: "Line";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "image";
        label: "Image";
        icon: "Image";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "connector";
        label: "Connector";
        icon: "Connector";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "line-start-arrow";
        label: "Narrow left arrow";
        icon: "Shape";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "line-end-arrow";
        label: "Narrow right arrow";
        icon: "Shape";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "line-both-arrows";
        label: "Narrow left-right arrow";
        icon: "Shape";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    })[][];
} | {
    label: "Advanced";
    rows: ({
        type: "alternate-process" | "arc" | "bent-arrow" | "bent-up-arrow" | "block-arc" | "braces" | "card" | "chevron" | "chord" | "circular-arrow" | "cloud" | "cloud-callout" | "collate" | "corner" | "cube" | "curve" | "curved-connector" | "curved-connector-arrow" | "curved-connector-double-arrow" | "curved-down-arrow" | "curved-left-arrow" | "curved-ribbon-down" | "curved-ribbon-up" | "curved-right-arrow" | "curved-up-arrow" | "cylinder" | "data" | "decagon" | "decision" | "delay" | "diagonal-stripe" | "direct-access-storage" | "display" | "divide" | "document" | "dodecagon" | "donut" | "double-arrow" | "double-wave" | "down-arrow" | "down-arrow-callout" | "elbow-connector" | "elbow-connector-arrow" | "elbow-connector-double-arrow" | "equal" | "equation-minus" | "equation-plus" | "extract" | "flowchart-connector" | "folded-corner" | "frame" | "half-frame" | "heart" | "heptagon" | "home-plate" | "horizontal-scroll" | "internal-storage" | "left-arrow" | "left-arrow-callout" | "left-brace" | "left-bracket" | "left-right-arrow" | "left-right-arrow-callout" | "left-right-up-arrow" | "left-up-arrow" | "lightning-bolt" | "line-callout-1" | "line-callout-2" | "magnetic-disk" | "manual-input" | "manual-operation" | "merge" | "moon" | "multidocument" | "multiply" | "not-equal" | "notched-right-arrow" | "octagon" | "offpage-connector" | "or" | "oval-callout" | "parallelogram" | "parentheses" | "pentagon" | "pie" | "plaque" | "plus" | "predefined-process" | "preparation" | "process" | "prohibited" | "punched-tape" | "quad-arrow" | "quad-arrow-callout" | "rectangular-callout" | "ribbon-down" | "ribbon-up" | "right-arrow-callout" | "right-brace" | "right-bracket" | "right-triangle" | "round-diagonal" | "round-one" | "round-same-side" | "rounded-rectangle" | "rounded-rectangular-callout" | "seal-1" | "seal-2" | "sequential-access-storage" | "snip-diagonal" | "snip-one" | "snip-round" | "snip-same-side" | "sort" | "square-rectangle" | "star-10" | "star-12" | "star-16" | "star-24" | "star-3" | "star-32" | "star-4" | "star-6" | "star-7" | "star-8" | "stored-data" | "straight-arrow" | "striped-right-arrow" | "summing-junction" | "sun" | "teardrop" | "terminator" | "text-box" | "trapezoid" | "u-turn-arrow" | "up-arrow" | "up-arrow-callout" | "up-down-arrow" | "vertical-scroll" | "wave";
        label: string;
        icon: string;
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "ellipse";
        label: "Ellipse";
        icon: "Ellipse";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "triangle";
        label: "Triangle";
        icon: "Triangle";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "diamond";
        label: "Diamond";
        icon: "Diamond";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "hexagon";
        label: "Hexagon";
        icon: "Hexagon";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "star";
        label: "5-point star";
        icon: "Star";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "arrow";
        label: "Arrow";
        icon: "Arrow";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "line";
        label: "Line";
        icon: "Line";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "image";
        label: "Image";
        icon: "Image";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "connector";
        label: "Connector";
        icon: "Connector";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "line-start-arrow";
        label: "Narrow left arrow";
        icon: "Shape";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "line-end-arrow";
        label: "Narrow right arrow";
        icon: "Shape";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "line-both-arrows";
        label: "Narrow left-right arrow";
        icon: "Shape";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    })[][];
} | {
    label: "Flowchart";
    rows: ({
        type: "alternate-process" | "arc" | "bent-arrow" | "bent-up-arrow" | "block-arc" | "braces" | "card" | "chevron" | "chord" | "circular-arrow" | "cloud" | "cloud-callout" | "collate" | "corner" | "cube" | "curve" | "curved-connector" | "curved-connector-arrow" | "curved-connector-double-arrow" | "curved-down-arrow" | "curved-left-arrow" | "curved-ribbon-down" | "curved-ribbon-up" | "curved-right-arrow" | "curved-up-arrow" | "cylinder" | "data" | "decagon" | "decision" | "delay" | "diagonal-stripe" | "direct-access-storage" | "display" | "divide" | "document" | "dodecagon" | "donut" | "double-arrow" | "double-wave" | "down-arrow" | "down-arrow-callout" | "elbow-connector" | "elbow-connector-arrow" | "elbow-connector-double-arrow" | "equal" | "equation-minus" | "equation-plus" | "extract" | "flowchart-connector" | "folded-corner" | "frame" | "half-frame" | "heart" | "heptagon" | "home-plate" | "horizontal-scroll" | "internal-storage" | "left-arrow" | "left-arrow-callout" | "left-brace" | "left-bracket" | "left-right-arrow" | "left-right-arrow-callout" | "left-right-up-arrow" | "left-up-arrow" | "lightning-bolt" | "line-callout-1" | "line-callout-2" | "magnetic-disk" | "manual-input" | "manual-operation" | "merge" | "moon" | "multidocument" | "multiply" | "not-equal" | "notched-right-arrow" | "octagon" | "offpage-connector" | "or" | "oval-callout" | "parallelogram" | "parentheses" | "pentagon" | "pie" | "plaque" | "plus" | "predefined-process" | "preparation" | "process" | "prohibited" | "punched-tape" | "quad-arrow" | "quad-arrow-callout" | "rectangular-callout" | "ribbon-down" | "ribbon-up" | "right-arrow-callout" | "right-brace" | "right-bracket" | "right-triangle" | "round-diagonal" | "round-one" | "round-same-side" | "rounded-rectangle" | "rounded-rectangular-callout" | "seal-1" | "seal-2" | "sequential-access-storage" | "snip-diagonal" | "snip-one" | "snip-round" | "snip-same-side" | "sort" | "square-rectangle" | "star-10" | "star-12" | "star-16" | "star-24" | "star-3" | "star-32" | "star-4" | "star-6" | "star-7" | "star-8" | "stored-data" | "straight-arrow" | "striped-right-arrow" | "summing-junction" | "sun" | "teardrop" | "terminator" | "text-box" | "trapezoid" | "u-turn-arrow" | "up-arrow" | "up-arrow-callout" | "up-down-arrow" | "vertical-scroll" | "wave";
        label: string;
        icon: string;
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "ellipse";
        label: "Ellipse";
        icon: "Ellipse";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "triangle";
        label: "Triangle";
        icon: "Triangle";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "diamond";
        label: "Diamond";
        icon: "Diamond";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "hexagon";
        label: "Hexagon";
        icon: "Hexagon";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "star";
        label: "5-point star";
        icon: "Star";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "arrow";
        label: "Arrow";
        icon: "Arrow";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "line";
        label: "Line";
        icon: "Line";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "image";
        label: "Image";
        icon: "Image";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "connector";
        label: "Connector";
        icon: "Connector";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "line-start-arrow";
        label: "Narrow left arrow";
        icon: "Shape";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "line-end-arrow";
        label: "Narrow right arrow";
        icon: "Shape";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    } | {
        type: "line-both-arrows";
        label: "Narrow left-right arrow";
        icon: "Shape";
        category: string;
        path: string;
        pathFill: "currentColor" | undefined;
        fillRule: string;
    })[][];
})[];
export type GraphicShapeType = typeof basicGraphicShapeOptions[number]["type"] | typeof graphicPresetOptions[number]["type"] | typeof lineArrowOptions[number]["type"] | "freehand" | "polyline" | "bezier";
export type GraphicShapePaint = Partial<Record<"fill" | "stroke" | "stroke-width" | "opacity", string>>;
export declare function readGraphicShapeDrag(data: DataTransfer): {
    shape: GraphicShapeType;
    paint?: GraphicShapePaint;
} | null;
export declare const defaultGraphicShapePaint: Required<GraphicShapePaint>;
export declare const defaultGraphicEndingSize = 18;
export declare const graphicConnectorEndings: {
    readonly triangle: {
        readonly label: "Filled arrow";
        readonly icons: readonly ["◀︎", "▶︎"];
        readonly path: "M 0 0 L 10 5 L 0 10 z";
        readonly outline: readonly [readonly [0, 0], readonly [10, 5], readonly [0, 10]];
    };
    readonly "open-arrow": {
        readonly label: "Open arrow";
        readonly icons: readonly ["❮", "❯"];
        readonly path: "M 0 1 L 1 0 L 10 5 L 1 10 L 0 9 L 7 5 Z";
        readonly outline: readonly [readonly [0, 0], readonly [10, 5], readonly [0, 10]];
    };
    readonly diamond: {
        readonly label: "Diamond";
        readonly icons: readonly ["◆", "◆"];
        readonly path: "M 0 5 L 5 0 L 10 5 L 5 10 Z";
        readonly outline: readonly [readonly [0, 5], readonly [5, 0], readonly [10, 5], readonly [5, 10]];
    };
    readonly circle: {
        readonly label: "Circle";
        readonly icons: readonly ["●", "●"];
        readonly path: "M 0 5 A 5 5 0 1 0 10 5 A 5 5 0 1 0 0 5 Z";
        readonly outline: readonly [readonly [0, 0], readonly [10, 0], readonly [10, 10], readonly [0, 10]];
    };
    readonly bar: {
        readonly label: "Bar";
        readonly icons: readonly ["│", "│"];
        readonly path: "M 4 0 H 6 V 10 H 4 Z";
        readonly outline: readonly [readonly [4, 0], readonly [6, 0], readonly [6, 10], readonly [4, 10]];
    };
};
export type GraphicConnectorEnding = keyof typeof graphicConnectorEndings;
export declare function isGraphicConnectorEnding(value: string): value is GraphicConnectorEnding;
/** Open geometry must remain unfilled, including when insertion paint is set. */
export declare function graphicShapeIsOpen(type: GraphicShapeType): boolean;
export declare const graphicArrangeOperations: readonly ["align-left", "align-center", "align-right", "align-top", "align-middle", "align-bottom", "distribute-horizontal", "distribute-vertical", "bring-forward", "send-backward", "bring-front", "send-back"];
export type GraphicArrangeOperation = typeof graphicArrangeOperations[number];
export declare const graphicLayerOperations: readonly ["select", "toggle-visibility", "toggle-lock", "move-up", "move-down", "bring-front", "send-back"];
export type GraphicLayerOperation = typeof graphicLayerOperations[number];
export declare const graphicViewportOperations: readonly ["zoom-in", "zoom-out", "actual-size", "fit-content", "set-zoom"];
export type GraphicViewportOperation = typeof graphicViewportOperations[number];
export type GraphicLayerState = {
    index: number;
    label: string;
    type: GraphicShapeType;
    selected: boolean;
    primary: boolean;
    visible: boolean;
    locked: boolean;
};
export type GraphicMode = "select" | "draw" | "lines" | "curves";
export type GraphicSelectionState = {
    active: true;
    capture: boolean;
    alternativeText?: string;
    mode?: GraphicMode;
    selectionCount?: number;
    shape?: GraphicShapeType;
    canConvertToConnector?: boolean;
    parameters?: Record<string, string>;
    options?: {
        grid: boolean;
        snap: boolean;
        guides: boolean;
    };
    layers?: GraphicLayerState[];
    viewport?: {
        zoom: number;
    };
};
export declare function isGraphicShapeType(value: unknown): value is GraphicShapeType;
export declare function isGraphicArrangeOperation(value: unknown): value is GraphicArrangeOperation;
export declare function isGraphicLayerOperation(value: unknown): value is GraphicLayerOperation;
export declare function isGraphicViewportOperation(value: unknown): value is GraphicViewportOperation;
export declare function graphicContainerForNode(node: Node | null): SVGSVGElement | null;
/** The absolute M/Q/L geometry used for freehand strokes. Inspect authored
 * geometry on every read; no editor metadata or retained point model is needed. */
export declare function graphicStrokePoints(element: Element): {
    x: number;
    y: number;
}[] | null;
/** Editable absolute line/cubic paths. Unsupported SVG commands stay untouched. */
export declare function graphicPathGeometry(element: Element): {
    kind: "curves" | "lines";
    closed: boolean;
    points: {
        x: number;
        y: number;
    }[];
} | null;
/** Returns the authored geometry represented by a selectable shape. A label
 * group is recognized only when it contains one primitive and optional native
 * SVG text/title children, so unfamiliar SVG groups stay untouched. */
export declare function graphicShapeGeometry(element: Element | null): SVGGraphicsElement | null;
export declare function graphicShapeType(element: Element | null): GraphicShapeType | null;
export declare const graphicPolygonPoints: (element: Element) => Point[];
/** The selectable shape's local fill bounds, including Bézier extrema.
 * Supported authored primitives also work outside a rendered SVG. */
export declare function graphicShapeBounds(shape: Element): Bounds | null;
export declare function graphicShapeForNode(node: Node | null): SVGGraphicsElement | null;
/** Finds selectable SVG shape roots without counting labeled primitives twice. */
export declare function graphicShapeRoots(graphic: SVGSVGElement): SVGGraphicsElement[];
/** An unclipped, single-shape viewport is edited as one document element.
 * Inspect the live children so added content and unfamiliar groups stay canvases. */
export declare function standaloneGraphicShape(graphic: Element | null): SVGGraphicsElement | null;
export {};
