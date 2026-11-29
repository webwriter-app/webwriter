/** Edit: turn the word "page" into a new gap. Use: drag the three terms, including the new one, into their gaps. */
// The published snippet holds every task type; only the drag-and-drop gap task is shown.
const task = "body > webwriter-gap:nth-of-type(2)"
// Some task types keep `display: block !important` on their host, so the other tasks also leave the layout and view.
const hide = `body > :not(webwriter-gap:nth-of-type(2)) {display: none !important; position: fixed !important; visibility: hidden !important; left: -9999px !important}`

/** Page coordinates of authored light-DOM boxes in the task, read relative to the widget. */
async function boxes({evaluate, widget}, expression) {
  const found = await evaluate(`(() => {
    const host = document.querySelector(${JSON.stringify(task)}).getBoundingClientRect()
    return (${expression})(document.querySelector(${JSON.stringify(task)})).map(box => ({x: box.x - host.x, y: box.y - host.y, width: box.width, height: box.height}))
  })()`)
  return found.map(box => ({x: widget.x + box.x + box.width / 2, y: widget.y + box.y + box.height / 2, left: widget.x + box.x, right: widget.x + box.x + box.width}))
}
const word = (take, text) => boxes(take, `host => {
  const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT)
  for(let node; node = walker.nextNode();) {
    const index = node.data.indexOf(${JSON.stringify(text)})
    if(index < 0 || node.parentElement.closest("[slot]")) continue
    const range = document.createRange()
    range.setStart(node, index)
    range.setEnd(node, index + ${text.length})
    return [range.getBoundingClientRect()]
  }
  return []
}`).then(([box]) => box)
const gaps = take => boxes(take, `host => [...host.querySelectorAll("webwriter-gap-item")].map(gap => gap.getBoundingClientRect())`)
// Direct queries into the shown task keep the takes on time; a search would also walk every hidden task.
const toggle = take => boxes(take, `host => [...host.shadowRoot.querySelectorAll("button.toggle-gap")].map(button => button.getBoundingClientRect())`).then(([box]) => box)
const chip = (take, text) => boxes(take, `host => [...host.shadowRoot.querySelectorAll("button.choice")].filter(button => button.textContent.trim() === ${JSON.stringify(text)}).map(button => button.getBoundingClientRect())`).then(([box]) => box)

// Where the editing toolbar's labels would run past the card, the task is laid out wider and scaled back to the column.
const fit = {sw: {zoom: .84, width: 430}}
const fitted = lang => fit[lang] ? `\n${task} {zoom: ${fit[lang].zoom}; width: ${fit[lang].width}px}` : ""

// The pointer rests on the same widget-relative point at the end of the edit and the start of the use take.
const rest = widget => ({x: widget.x + 300, y: widget.y + 286})

// The word that becomes a gap and the terms in sentence order, per language; the snippet itself has no translations.
const words = {
  en: {page: "page", terms: ["theme", "page", "snippet"]},
  de: {page: "Seite", terms: ["Design", "Seite", "Baustein"]},
  fr: {page: "page", terms: ["thème", "page", "extrait"]},
  nl: {page: "pagina", terms: ["thema", "pagina", "snippet"]},
  es: {page: "página", terms: ["tema", "página", "fragmento"]},
  pt: {page: "página", terms: ["tema", "página", "trecho"]},
  it: {page: "pagina", terms: ["tema", "pagina", "frammento"]},
  ru: {page: "страницу", terms: ["Тема", "страницу", "фрагмент"]},
  pl: {page: "stronę", terms: ["Motyw", "stronę", "fragment"]},
  tr: {page: "sayfayı", terms: ["Tema", "sayfayı", "parça"]},
  id: {page: "halaman", terms: ["Tema", "halaman", "cuplikan"]},
  vi: {page: "trang", terms: ["Giao diện", "trang", "đoạn mẫu"]},
  zh: {page: "页面", terms: ["主题", "页面", "片段"]},
  ja: {page: "ページ", terms: ["テーマ", "ページ", "スニペット"]},
  ko: {page: "페이지", terms: ["테마", "페이지", "스니펫"]},
  sw: {page: "ukurasa", terms: ["Mandhari", "ukurasa", "kipande"]},
  jv: {page: "kaca", terms: ["Téma", "kaca", "cuplikan"]},
  ar: {page: "الصفحة", terms: ["السمة", "الصفحة", "المقتطف"]},
  fa: {page: "صفحه", terms: ["پوسته", "صفحه", "قطعه"]},
  ur: {page: "صفحے", terms: ["تھیم", "صفحے", "ٹکڑا"]},
  hi: {page: "पेज", terms: ["थीम", "पेज", "स्निपेट"]},
  bn: {page: "পাতা", terms: ["থিম", "পাতা", "স্নিপেট"]},
  mr: {page: "पान", terms: ["थीम", "पान", "स्निपेट"]},
  te: {page: "పేజీని", terms: ["థీమ్", "పేజీని", "స్నిపెట్"]},
  ta: {page: "பக்கத்தை", terms: ["தீம்", "பக்கத்தை", "துணுக்கு"]},
  th: {page: "หน้าเว็บ", terms: ["ธีม", "หน้าเว็บ", "ชิ้นส่วน"]},
}
// WebWriter's own words for theme and snippet, shortened to fit the gap dropdown.
const localization = {
  "Drag each term into the right blank.#1": {
    de: "Ziehe jeden Begriff in die passende Lücke.", fr: "Faites glisser chaque terme dans le bon espace.",
    nl: "Sleep elk begrip naar de juiste plek.", es: "Arrastra cada término al espacio correcto.",
    pt: "Arraste cada termo para a lacuna correta.", it: "Trascina ogni termine nello spazio giusto.",
    ru: "Перетащите каждый термин в нужный пропуск.", pl: "Przeciągnij każde pojęcie do właściwej luki.",
    tr: "Her terimi doğru boşluğa sürükleyin.", id: "Seret setiap istilah ke bagian kosong yang tepat.",
    vi: "Kéo mỗi thuật ngữ vào chỗ trống phù hợp.", zh: "把每个术语拖到正确的空白处。",
    ja: "それぞれの用語を正しい空欄にドラッグしてください。", ko: "각 용어를 알맞은 빈칸으로 끌어다 놓으세요.",
    sw: "Buruta kila istilahi hadi kwenye nafasi sahihi.", jv: "Seret saben istilah menyang papan kosong sing bener.",
    ar: "اسحب كل مصطلح إلى الفراغ المناسب.", fa: "هر اصطلاح را به جای خالی درست بکشید.",
    ur: "ہر اصطلاح کو درست خالی جگہ میں گھسیٹیں۔", hi: "हर शब्द को सही खाली जगह में खींचें।",
    bn: "প্রতিটি শব্দ সঠিক ফাঁকা জায়গায় টেনে আনুন।", mr: "प्रत्येक शब्द योग्य रिकाम्या जागी ओढा.",
    te: "ప్రతి పదాన్ని సరైన ఖాళీలోకి లాగండి.", ta: "ஒவ்வொரு சொல்லையும் சரியான இடைவெளிக்கு இழுக்கவும்.",
    th: "ลากแต่ละคำไปยังช่องว่างที่ถูกต้อง",
  },
  // Languages without an article begin with the first gap; a blank, which collapses, stands in for "A".
  "A#1": {
    de: "Ein", fr: "Un", nl: "Een", es: "Un", pt: "Um", it: "Un",
    ru: " ", pl: " ", tr: " ", id: " ", vi: " ", zh: " ", ja: " ", ko: " ", sw: " ", jv: " ",
    ar: " ", fa: " ", ur: " ", hi: " ", bn: " ", mr: " ", te: " ", ta: " ", th: " ",
  },
  "theme#1": {
    de: "Design", fr: "thème", nl: "thema", es: "tema", pt: "tema", it: "tema",
    ru: "Тема", pl: "Motyw", tr: "Tema", id: "Tema", vi: "Giao diện", zh: "主题", ja: "テーマ", ko: "테마", sw: "Mandhari", jv: "Téma",
    ar: "السمة", fa: "پوسته", ur: "تھیم", hi: "थीम", bn: "থিম", mr: "थीम", te: "థీమ్", ta: "தீம்", th: "ธีม",
  },
  "styles the page, while a#1": {
    de: "gestaltet die Seite, während ein", fr: "met en forme la page, tandis qu’un", nl: "bepaalt de opmaak van de pagina, terwijl een",
    es: "da estilo a la página, mientras que un", pt: "estiliza a página, enquanto um", it: "dà stile alla pagina, mentre un",
    ru: "оформляет страницу, а", pl: "stylizuje stronę, a", tr: "sayfayı biçimlendirir,", id: "menata halaman, sedangkan",
    vi: "định dạng trang, còn", zh: "设定页面的样式，而", ja: "はページの見た目を整え、", ko: "는 페이지를 꾸미고,",
    sw: "huunda mwonekano wa ukurasa, na", jv: "nata tampilan kaca, déné",
    ar: "تنسّق الصفحة، بينما", fa: "صفحه را می‌آراید و", ur: "صفحے کو سجاتا ہے، جبکہ", hi: "पेज को सजाती है, जबकि",
    bn: "পাতা সাজায়, আর", mr: "पान सजवते, तर", te: "పేజీని అలంకరిస్తుంది,", ta: "பக்கத்தை வடிவமைக்கிறது;",
    th: "จัดรูปแบบหน้าเว็บ ส่วน",
  },
  "snippet#1": {
    de: "Baustein", fr: "extrait", nl: "snippet", es: "fragmento", pt: "trecho", it: "frammento",
    ru: "фрагмент", pl: "fragment", tr: "parça", id: "cuplikan", vi: "đoạn mẫu", zh: "片段", ja: "スニペット", ko: "스니펫",
    sw: "kipande", jv: "cuplikan",
    ar: "المقتطف", fa: "قطعه", ur: "ٹکڑا", hi: "स्निपेट", bn: "স্নিপেট", mr: "स्निपेट", te: "స్నిపెట్", ta: "துணுக்கு", th: "ชิ้นส่วน",
  },
  "inserts prepared content.#1": {
    de: "vorbereitete Inhalte einfügt.", fr: "insère du contenu préparé.", nl: "voorbereide inhoud invoegt.",
    es: "inserta contenido preparado.", pt: "insere conteúdo preparado.", it: "inserisce contenuti preparati.",
    ru: "вставляет готовое содержимое.", pl: "wstawia gotową treść.", tr: "ise hazır içerik ekler.",
    id: "menyisipkan konten siap pakai.", vi: "chèn nội dung soạn sẵn.", zh: "插入预先准备好的内容。",
    ja: "は用意した内容を挿入します。", ko: "은 준비된 내용을 넣습니다.", sw: "huingiza maudhui yaliyoandaliwa.",
    jv: "nglebokaké isi sing wis disiapaké.",
    ar: "يُدرج محتوى جاهزًا.", fa: "محتوای آماده را درج می‌کند.", ur: "تیار مواد داخل کرتا ہے۔",
    hi: "तैयार सामग्री जोड़ता है।", bn: "তৈরি বিষয়বস্তু যোগ করে।", mr: "तयार मजकूर घालते.",
    te: "సిద్ధమైన విషయాన్ని చేర్చుతుంది.", ta: "தயாரான உள்ளடக்கத்தைச் செருகுகிறது.", th: "แทรกเนื้อหาที่เตรียมไว้",
  },
}

// Right-to-left languages get a right-to-left document; the runner sets only its language.
const rtl = lang => { const locale = new Intl.Locale(lang); return (locale.getTextInfo?.() ?? locale.textInfo)?.direction === "rtl" }
const direction = lang => rtl(lang) ? "\n:root {direction: rtl}" : ""
// The scrollbar then sits on the left and moves the column 15 px right, so the square moves back to stay in the viewport.
const nudge = lang => rtl(lang) ? 4 : 0

export default ({lang}) => ({
  package: "@webwriter/tasks", version: "3.0.1", snippet: "snippets/about-webwriter.html", tag: task,
  width: 425, style: hide + fitted(lang) + direction(lang), localization,
  // The task grows by one line when the new gap wraps the sentence, so both takes frame the larger card;
  // the region reaches below the card so that the square starts under the editor's toolbar.
  crop: widget => ({...widget, x: widget.x - nudge(lang), height: 362}),
  async edit(take) {
    const {at, mouse, widget} = take
    const page = await word(take, (words[lang] ?? words.en).page)
    await mouse.place(widget.x + 330, widget.y + 250)
    await at(450); await mouse.move(page.left + 1, page.y, 550)
    await at(1050); await mouse.down()
    await mouse.move(page.right - 1, page.y, 350)
    await at(1450); await mouse.up()
    const button = await toggle(take)
    await at(1600); await mouse.move(button.x, button.y, 500)
    await at(2250); await mouse.click()
    const end = rest(widget)
    await at(2500); await mouse.move(end.x, end.y, 550)
  },
  async use(take) {
    const {at, mouse, widget} = take
    const end = rest(widget)
    await mouse.place(end.x, end.y)
    let time = 450
    for(const [index, term] of (words[lang] ?? words.en).terms.entries()) {
      const [from, targets] = await Promise.all([chip(take, term), gaps(take)]), to = targets[index]
      await at(time); await mouse.move(from.x, from.y, 330)
      await at(time + 360); await mouse.down()
      await mouse.move(to.x, to.y, 480, t => [0, -Math.sin(Math.PI * t) * 18])
      await at(time + 900); await mouse.up()
      time += 1000
    }
    await at(time); await mouse.move(end.x, end.y, 450)
  },
})
