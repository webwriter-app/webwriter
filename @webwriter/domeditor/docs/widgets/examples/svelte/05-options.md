Svelte maps the custom element's attributes to component props. Use `customElement.extend` to declare fields and buttons together in `options` on the custom-element class. The action method is available before the component mounts.

```js
extend: Base => class extends Base {
  options = {
    answer: {
      type: "select",
      label: {_: "Correct answer"},
      options: [
        {value: "true", label: {_: "True"}},
        {value: "false", label: {_: "False"}},
      ],
    },
    resetAnswer: {type: "button", label: {_: "Reset correct answer"}},
  }
  resetAnswer() { this.setAttribute("answer", "false") }
}
```

The complete source is [05-options.svelte](./05-options.svelte). The package entry module [ww-quiz.js](./ww-quiz.js) imports the component. The component registers its custom element.
