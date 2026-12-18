import {bindOptions} from "@webwriter/widget/base"
import {computed, onBeforeUnmount, proxyRefs} from "vue"
import {SettingsCore} from "@webwriter/widget/settings"
import {useCore} from "./base.js"

export {formatDuration, parseDuration} from "@webwriter/widget/settings"

export function useSettings({host, ...options} = {}) {
  const {core, snapshot} = useCore(({host, root, rendered}) => new SettingsCore(host, {rendered, ...options, root}), host)
  const element = core.host
  // One accessor per setting, backed by the attribute, and the options the drawer reads.
  const restore = core.defineProperties(element)
  const unbind = bindOptions(element, () => core.editorOptions())
  onBeforeUnmount(() => {
    restore?.()
    unbind()
  })
  return proxyRefs({
    core,
    values: computed(() => snapshot.value.values),
    disabled: computed(() => snapshot.value.disabled),
    get: name => (void snapshot.value, core.get(name)),
    set: (name, value) => core.set(name, value),
    labelOf: (name, choice) => (void snapshot.value, core.labelOf(name, choice)),
  })
}
