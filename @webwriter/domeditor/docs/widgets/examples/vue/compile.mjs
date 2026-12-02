export function compileVue({parse, compileScript, compileStyle}, source, filename, {
  id = `vue-widget-${filename.replace(/[^a-z0-9]/gi, "-")}`,
  component = "__vueWidgetComponent",
  module = true,
} = {}) {
  let {descriptor, errors} = parse(source, {filename})
  if(errors.length) throw errors[0]
  if(!descriptor.script && !descriptor.scriptSetup) {
    ;({descriptor, errors} = parse(`${source}\n<script setup>const __empty = true</script>`, {filename}))
    if(errors.length) throw errors[0]
  }

  const script = compileScript(descriptor, {
    id,
    inlineTemplate: true,
    customElement: true,
    genDefaultAs: component,
  })
  const styles = descriptor.styles.map(style => {
    const result = compileStyle({source: style.content, filename, id, scoped: style.scoped})
    if(result.errors.length) throw result.errors[0]
    return result.code
  })

  // Older examples register with the browser build directly. Adapter-based
  // components and their generated render helpers use the same Vue import.
  let code = !module || /["']@webwriter\/vue["']/.test(script.content)
    ? script.content
    : script.content.replace(/from (["'])vue\1/g, 'from "vue/dist/vue.runtime.esm-browser.js"')
  if(styles.length) code += `\n${component}.styles = ${JSON.stringify(styles)}`
  if(descriptor.styles.some(style => style.scoped)) code += `\n${component}.__scopeId = ${JSON.stringify(`data-v-${id}`)}`
  if(module) code += `\nexport default ${component}\n`
  return code
}
