import type {GraphicSelectionState as SharedGraphicSelectionState} from "@webwriter/graphic/graphic"

export * from "@webwriter/graphic/graphic"

export type GraphicSelectionState = SharedGraphicSelectionState & {canDeleteSelection?: boolean}
