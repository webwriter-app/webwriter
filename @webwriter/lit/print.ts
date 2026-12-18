import {PrintNoteCore, type PrintNoteOptions} from "@webwriter/widget/print"
import {CoreController, type BindingOptions, type CoreHost} from "./base.js"

export {documentAddress, type PrintMessages, type PrintNoteOptions, type PrintNoteSnapshot} from "@webwriter/widget/print"

/**
 * A localized note shown by `@media print` for widgets without a print view. It tells
 * readers to open the document online and includes its address when known. Create it
 * once to fill a `<p data-ww-print-note></p>` in the template or append the note
 * at the end of the shadow root.
 */
export class PrintNote extends CoreController<PrintNoteCore> {
  constructor(host: CoreHost, options: BindingOptions<PrintNoteOptions> = {}) {
    super(host, root => new PrintNoteCore(host, {...options, root}))
  }

  /** The note in the widget's language. */
  get text(): string {
    return this.snapshot.text
  }

  /** The address of the document that the note shows, or null. */
  get address(): string | null {
    return this.snapshot.address
  }
}
