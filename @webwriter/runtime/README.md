# @webwriter/runtime

Browser layout runtimes and bundled document themes for standalone WebWriter HTML
documents. Standard HTML links to the runtime scripts and stock theme stylesheet
under exact-version jsDelivr URLs with Subresource Integrity hashes. The package
also ships the fixed layout, slide-navigation, and list-marker stylesheets and
the figure, attribution, image-map, widget-effects, and registry scripts. Offline HTML
embeds the same theme CSS and required runtime code in the file. Permission-enabled
exports use the distribution reader, with the insertion action loaded only when
the document grants insert permission. Editing previews use the local bundles.

The package builds from the shared readers in `@webwriter/domeditor`. Run
`bun install --frozen-lockfile` at the repository root and `npm pack --dry-run`
in this package to verify the publish contents. Publish the exact package
version before deploying an editor that references it. Bump this package's
version whenever the published bundle bytes change.
