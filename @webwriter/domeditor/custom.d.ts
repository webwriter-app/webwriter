declare module 'virtual:app-entry/*' {
  const url: string
  export default url
}

declare module 'virtual:app-version' {
  const version: string
  export default version
}

declare module 'virtual:component-licenses' {
  const content: string;
  export default content;
}

declare module '*?raw' {
  const content: string;
  export default content;
}

declare module 'virtual:layout-runtime-bundles' {
  type RuntimeAsset = {source: string, integrity: string}
  const bundles: {
    name: string
    version: string
    snapshotLoader: string
    snapshotIntegrity: string
    distributionInsertSource: string
    distributionInsertIntegrity: string
    assets: Record<"print" | "canvas" | "document" | "document-references" | "distribution-reader"
      | "figure-layout" | "attribution-reader" | "image-map-popovers" | "widget-effects" | "scoped-registry", RuntimeAsset>
    themeIntegrity: Record<import("./src/document-themes").DocumentThemeName, string>
    stylesheets: Record<"board" | "canvas" | "slides" | "slide-fragments" | "list-markers", RuntimeAsset>
  }
  export default bundles
}

declare module 'virtual:document-theme-sources*' {
  type ThemeName = keyof typeof import("./src/legacy-document-theme-fingerprints").legacyDocumentThemeFingerprints
  const styles: Record<ThemeName, {source: string, originalFingerprint: string}>
  export const previousAttachmentCSS: string
  export const themeAdditionLengths: {attachments: number, tokens: number, tableBorders: number}
  export const documentTypographyCSS: string
  export const originalTypographyCSS: string
  export default styles
}

declare module '*?url' {
  const url: string;
  export default url;
}

declare module '*?worker&url' {
  const url: string;
  export default url;
}

// @jspm/generator's published declarations refer to this private import alias.
declare module '#fetch' {
  export function clearCache(): void
}

// @webwriter/widget's declarations are emitted with a newer DOM lib than the
// TypeScript version used here; these merge with the lib once it has them.
interface ShowPopoverOptions {
  source?: HTMLElement
}

interface TogglePopoverOptions extends ShowPopoverOptions {
  force?: boolean
}

interface ImportMetaEnv {
  readonly BASE_URL: string;
  readonly DEV: boolean;
  readonly MODE: string;
  readonly VITE_EDITOR_ORIGIN?: string;
  readonly VITE_APP_ORIGIN?: string;
  readonly VITE_EDUMIX_URL?: string;
}

interface ImportMeta {
  readonly glob: import("vite").ImportGlobFunction;
  readonly env: ImportMetaEnv;
}
declare module 'virtual:canvas-snapdom' {
  export {snapdom} from '@zumer/snapdom'
}

declare module '@citation-js/core' {
  export class Cite {
    constructor(data: unknown)
    format(format: string, options?: Record<string, unknown>): string
  }
}
