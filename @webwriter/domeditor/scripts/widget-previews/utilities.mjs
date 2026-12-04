/** Edit: give the free-notes template a prompt. Use: a learner answers it in the note. */
// Utilities ships its own JSON catalogs rather than XLIFF, so t() cannot translate its labels: controls are found by
// their place in the applet instead.
const editButton = `element => element.localName === "sl-button" && element.closest("header.toolbar") && !element.closest("sl-button-group")`
const promptField = `element => element.localName === "sl-input" && [...element.closest("section.note").querySelectorAll("sl-input")].indexOf(element) === 1`
const saveButton = `element => element.localName === "sl-button" && element.getAttribute("variant") === "primary" && element.closest(".row-actions")`
const answerField = `element => element.localName === "sl-textarea"`

// The prompt the author adds and the learner's answer, per language; the package's locales decide which exist.
const texts = {
  en: ["What do you predict?", "The ice melts faster in salt water."],
  de: ["Was sagst du voraus?", "Das Eis schmilzt in Salzwasser schneller."],
  fr: ["Que prédis-tu ?", "La glace fond plus vite dans l’eau salée."],
  nl: ["Wat voorspel je?", "Het ijs smelt sneller in zout water."],
  es: ["¿Qué predices?", "El hielo se derrite más rápido en agua salada."],
  pt: ["O que você prevê?", "O gelo derrete mais rápido na água salgada."],
  it: ["Che cosa prevedi?", "Il ghiaccio si scioglie prima nell’acqua salata."],
  ru: ["Что ты предсказываешь?", "Лёд тает быстрее в солёной воде."],
  pl: ["Co przewidujesz?", "Lód topi się szybciej w słonej wodzie."],
  tr: ["Ne tahmin ediyorsun?", "Buz tuzlu suda daha hızlı erir."],
  id: ["Apa prediksimu?", "Es mencair lebih cepat di air asin."],
  vi: ["Em dự đoán điều gì?", "Đá tan nhanh hơn trong nước muối."],
  zh: ["你预测会发生什么？", "冰在盐水中融化得更快。"],
  ja: ["どうなると予想しますか？", "氷は塩水のほうが早く溶けます。"],
  ko: ["무엇을 예상하나요?", "얼음은 소금물에서 더 빨리 녹아요."],
  hi: ["आपका अनुमान क्या है?", "नमक के पानी में बर्फ़ जल्दी पिघलती है।"],
  bn: ["তোমার অনুমান কী?", "নুন জলে বরফ তাড়াতাড়ি গলে।"],
  te: ["మీ అంచనా ఏమిటి?", "ఉప్పు నీటిలో మంచు త్వరగా కరుగుతుంది."],
  ar: ["ما توقّعك؟", "يذوب الجليد أسرع في الماء المالح."],
  fa: ["پیش‌بینی تو چیست؟", "یخ در آب شور سریع‌تر ذوب می‌شود."],
  ur: ["آپ کا اندازہ کیا ہے؟", "نمکین پانی میں برف جلدی پگھلتی ہے۔"],
}
const rightToLeft = lang => new Intl.Locale(lang).getTextInfo?.().direction === "rtl" || ["ar", "fa", "ur"].includes(lang)

// The pointer rests at the same widget-relative point at the end of the edit and the start of the use take.
const rest = widget => ({x: widget.x + widget.width * .5, y: widget.y + 250})

export default ({lang = "en"} = {}) => {
  const [prompt, answer] = texts[lang] ?? texts.en
  return {
    package: "@webwriter/utilities", version: "1.0.0", script: "dist/widgets/webwriter-applet-notes.js",
    example: {file: "scripts/widget-previews/utilities.html", selector: "webwriter-applet-notes"},
    tag: "webwriter-applet-notes",
    // Right-to-left pages put the scrollbar on the left, which moves the note 15 px towards the right edge.
    width: rightToLeft(lang) ? 445 : 425, height: 720,
    // The margin leaves blank page above the note, so the square shows no editor toolbar; right-to-left documents
    // mirror the page as readers see it.
    style: `webwriter-applet-notes {margin-block-start: 110px}${rightToLeft(lang) ? " :root {direction: rtl} webwriter-applet-notes {inline-size: 360px}" : ""}`,
    // The square centres the note together with the template editor that opens below it.
    crop: widget => ({x: widget.x, y: widget.y - 4, width: widget.width, height: 236}),
    async edit({at, mouse, keyboard, locate, widget}) {
      const edit = await locate(editButton)
      const start = rest(widget)
      await mouse.place(start.x + 30, start.y + 20)
      await at(300); await mouse.move(edit.x, edit.y, 450)
      await at(850); await mouse.click()
      const field = await locate(promptField)
      await at(1150); await mouse.move(field.x, field.y, 400)
      await at(1600); await mouse.click()
      await at(1750); await keyboard.type(prompt, 55)
      const save = await locate(saveButton)
      await mouse.move(save.x, save.y, 450)
      await at(3500); await mouse.click()
      await at(3750); await mouse.move(start.x, start.y, 500)
    },
    async use({at, mouse, keyboard, locate, widget}) {
      const field = await locate(answerField)
      const start = rest(widget)
      await mouse.place(start.x, start.y)
      await at(400); await mouse.move(field.x - field.width * .25, field.y, 450)
      await at(950); await mouse.click()
      await at(1150); await keyboard.type(answer, 65)
      await mouse.move(start.x, start.y + 20, 500)
    },
  }
}
