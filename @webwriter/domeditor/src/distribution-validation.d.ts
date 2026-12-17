import type {DistributionConfig} from "./distribution.js"
export type DistributionNode = {name: string, namespace?: string, attrs?: Record<string, string>, value?: string, children?: DistributionNode[], policy?: DistributionConfig}
export function validateDistributionChange(before: DistributionNode, after: DistributionNode, parseFragment: (html: string) => DistributionNode[], authoredFigureIds?: ReadonlySet<string>): boolean
export function canEditDistributionAttribute(tag: string, name: string, value?: string | null): boolean
export function isInlineFormula(node: DistributionNode | null): boolean
export function canWrapDistributionFigure(config: DistributionConfig | null): boolean
