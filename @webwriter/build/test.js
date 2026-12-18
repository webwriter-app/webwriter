export const getMochaConfig = () => ({
    ui: "bdd",
    rootHooks: {
      beforeAll: function(done) {
        window.dispatchEvent(new CustomEvent("test-update", {bubbles: true, detail: {
          type: "beforeAll",
        }}))
        done()
      },
      beforeEach: function(done) {
        window.dispatchEvent(new CustomEvent("test-update", {bubbles: true, detail: {
          type: "beforeOne",
          id: this.currentTest.id,
          path: this.currentTest.titlePath(),
          sync: this.currentTest.sync
        }}))
        done()
      },
      afterEach: function(done) {
        window.dispatchEvent(new CustomEvent("test-update", {bubbles: true, detail: {
          type: "afterOne",
          id: this.currentTest.id,
          path: this.currentTest.titlePath(),
          passed: this.currentTest.isPassed(),
          duration: this.currentTest.duration,
          sync: this.currentTest.sync,
          timedOut: this.currentTest.timedOut
        }}))
        done()
      },
      afterAll: function(done) {
        window.dispatchEvent(new CustomEvent("test-update", {bubbles: true, detail: {
          type: "afterAll",
        }}))
        done()
      },
    },
    reporter: "min"
})

/**
 * Connect a receiving widget to a published signal for the length of a test.
 * Pass the same declaration the widget publishes, including its read-only
 * signal and any shape that a receiving effect requires.
 *
 * @param {HTMLElement} widget The receiving widget.
 * @param {string} attribute The effect attribute, such as `"data-from"`.
 * @param {import("@webwriter/widget").SignalDeclaration} source A published entry, such as `sensor.signals.temperature`.
 * @returns {{lifetime: AbortSignal, disconnect(): void}} `disconnect()` aborts the lifetime like the editor does when the link ends. It is safe to call twice.
 */
export function connectEffect(widget, attribute, source) {
  const effects = widget.effects
  const effect = effects && Object.hasOwn(effects, attribute) && effects[attribute]
  if(!/^[a-z_][a-z0-9_.-]*$/.test(attribute) || typeof effect?.connect !== "function") {
    throw new Error(`<${widget.localName}> declares no effect "${attribute}"`)
  }
  const {signal, shape} = source ?? {}
  if(!signal || typeof signal !== "object" || typeof signal.get !== "function" || "set" in signal) {
    throw new TypeError("Pass a signal declaration with a read-only signal")
  }
  if(Array.isArray(effect.accepts) && effect.accepts.length && (typeof shape !== "string" || !effect.accepts.includes(shape))) {
    throw new Error(`Effect "${attribute}" of <${widget.localName}> accepts ${effect.accepts.join(", ")}. Received ${shape ?? "no shape"}.`)
  }
  const controller = new AbortController()
  try { effect.connect.call(widget, signal, controller.signal) }
  catch(error) {
    controller.abort()
    throw error
  }
  return {lifetime: controller.signal, disconnect: () => controller.abort()}
}
