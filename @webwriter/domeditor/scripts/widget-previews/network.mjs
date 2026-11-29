/** Edit: rename host1 to "Phone". Use: simulate the Phone sending to host2; its ARP request crosses switch1 and host2 replies. */
// The new name, by language. Most snippets call the device "Host 1" or the like, so its first word is replaced:
// the German "Host 1" becomes "Handy 1". Portuguese follows WebWriter's Brazilian wording.
const typed = {en: "Phone", de: "Handy", fr: "Portable", nl: "Mobiel", es: "Móvil", pt: "Celular", it: "Telefono",
  ru: "Телефон", pl: "Telefon", tr: "Telefon", id: "Ponsel", vi: "Điện thoại", zh: "手机", ja: "スマホ", ko: "휴대폰", sw: "Simu", jv: "Telpon",
  ar: "هاتف", fa: "موبایل", ur: "فون", hi: "फ़ोन", bn: "ফোন", mr: "फोन", te: "ఫోన్", ta: "கைபேசி", th: "โทรศัพท์"}
// The snippets' switch names that would run past the board, by language, and the single word that replaces them.
const switches = {de: ["Netzwerk-Switch", "Switch"], fr: ["Commutateur réseau", "Commutateur"], nl: ["Netwerkswitch", "Switch"],
  es: ["Conmutador de red", "Conmutador"], pt: ["Comutador de rede", "Comutador"], it: ["Switch di rete", "Switch"],
  ru: ["Сетевой коммутатор", "Коммутатор"], pl: ["Przełącznik sieciowy", "Przełącznik"], tr: ["Ağ anahtarı", "Anahtar"],
  id: ["Switch jaringan", "Switch"], zh: ["网络交换机", "交换机"], ja: ["ネットワークスイッチ", "スイッチ"], ko: ["네트워크 스위치", "스위치"],
  sw: ["Swichi ya mtandao", "Swichi"], ar: ["مبدّل الشبكة", "مبدّل"], th: ["สวิตช์เครือข่าย", "สวิตช์"]}
// Host names of two words, whose first word alone the edit would replace, and the single word that replaces them.
const hosts = {tr: ["Ana bilgisayar", "Bilgisayar"], sw: ["Kifaa mwenyeji", "Mwenyeji"]}
const device = id => `element => element.localName === "ww-node" && element.dataset.wwKey === ${JSON.stringify(id)}`
const deviceName = id => `element => element.classList?.contains("name") && element.closest("ww-node")?.dataset.wwKey === ${JSON.stringify(id)}`
const zoomControl = action => `element => element.getAttribute("data-ww-viewport-action") === ${JSON.stringify(action)} && element.closest("[data-ww-viewport-controls]")`
const modeMenu = `element => element.localName === "sl-select" && element.closest(".modeSwitch")`
const modeOption = label => `element => element.localName === "sl-option" && element.textContent.trim() === ${JSON.stringify(label)}`
const nameField = `element => element.localName === "input" && element.getRootNode().host?.classList.contains("contextmenu__name")`
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
// Where the pointer rests between the takes, relative to the widget: on the empty board below the link
// from switch0 to switch1, away from the menu that the simulation shows in the lower left.
const rest = {x: 250, y: 250}

/**
 * Brings the Phone, host1, host2, switch1 and switch0 close; the view is not saved, so both takes repeat it.
 * The hosts and switch1 sit at opposite edges of the snippet, and a packet's label, about 92 units wide,
 * overhangs the device it reaches. The + button zooms by 1.2, which pushes those labels past the crop, so the
 * widget's own wheel zoom enlarges the view just so far that they fit the 400 px crop: to about 106 %, where
 * packet labels read at 10.6 px and device names at 16 px. The wheel's point is corrected until they are centered.
 */
async function closeUp({mouse, locate, evaluate, widget, t}) {
  // A click on the empty board left of the net lets the widget take the wheel instead of the page.
  await mouse.clickAt({x: widget.x + 12, y: widget.y + 200})
  await sleep(300)
  // The percentage as the widget's language writes it, such as "97%", "97 %", "%97" or "٩٧٪", in any digits.
  const zoom = async () => {
    const text = await evaluate(`document.querySelector("ww-network").shadowRoot.querySelector("[data-ww-viewport-controls]").textContent`)
    const digits = text.replace(/\p{Nd}/gu, digit => String(digit.codePointAt(0) - [0x30, 0x660, 0x6f0, 0x966, 0x9e6, 0xbe6, 0xc66, 0xe50].findLast(zero => zero <= digit.codePointAt(0))))
    return parseFloat(digits.match(/[0-9]+(?:[.,٫][0-9]+)?/)[0].replace(/[,٫]/, ".")) / 100
  }
  // Half the width of the longest packet label, in units of the board: 46 for "L2 ARP request", whose ten-pixel
  // monospace letters are six units wide; the Spanish "Respuesta ARP de L2" reaches further.
  // Wide East Asian letters take two cells, combining marks none.
  const cells = label => [...label].reduce((sum, letter) => sum + (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\uff00-\uff60]/.test(letter) ? 2 : /\p{M}/u.test(letter) ? 0 : 1), 0)
  const longest = Math.max(...["L2 ARP request", "L2 ARP reply", "L3 Data"].map(label => cells(t(label))))
  const overhang = longest <= 14 ? 46 : (longest * 6 + 8) / 2
  const fit = await zoom()
  const sender = await locate(device("host1")), hub = await locate(device("switch1")), name = await locate(deviceName("switch1"))
  // switch1's name may reach further right than a packet, and the hosts' names further left, as the Portuguese
  // "Anfitrião 1" does.
  const reach = Math.max(overhang, (name.left + name.width - hub.x) / fit)
  let back = overhang
  for(const id of ["host0", "host1", "host2"]) back = Math.max(back, (sender.x - (await locate(deviceName(id))).left) / fit)
  const factor = (400 - 4) / ((hub.x - sender.x) / fit + back + reach) / fit
  // Without room to enlarge, the view stays as fitted.
  if(factor < 1.02) return
  let around = widget.width * .7
  for(let attempt = 0; attempt < 3; attempt++) {
    await mouse.place(widget.x + around, widget.y + 4)
    await mouse.wheel(0, -Math.log(factor) / .002)
    await sleep(600)
    const scale = await zoom(), host = await locate(device("host1")), right = await locate(device("switch1")), label = await locate(deviceName("switch1"))
    const left = host.x - back * scale - widget.x, end = Math.max(right.x + overhang * scale, label.left + label.width) - widget.x
    const shift = (widget.width - end - left) / 2
    if(Math.abs(shift) <= 1) return
    // The content moves by (1 - factor) for each pixel that the wheel's point moves.
    around = Math.min(widget.width, Math.max(0, around + shift / (1 - factor)))
    await mouse.clickAt(await locate(zoomControl("fit")))
    await sleep(600)
  }
}

// Right-to-left languages set the widget's direction, as an author would; the runner sets only the language.
const rightToLeft = lang => ["ar", "fa", "ur"].includes(lang)

export default ({lang}) => ({
  package: "@webwriter/network", version: "3.0.2", snippet: "snippets/simple-network.html", tag: "ww-network",
  // The German snippet names the switches "Netzwerk-Switch 1"; switch1's name would then run past the board.
  // "Switch 1" is as German and as long as the English "switch1". Other languages keep their own single word.
  markup: html => [switches[lang], hosts[lang]].reduce((markup, names) => names ? markup.replaceAll(`"name":"${names[0]} `, `"name":"${names[1]} `) : markup,
    rightToLeft(lang) ? html.replace(/<ww-network\b/, '<ww-network dir="rtl"') : html),
  // A 420 px widget gives the packets room at both edges; the crop keeps the mode menu at its top and
  // Start Simulation at its bottom, at 99.5 %.
  width: 485, height: 800,
  crop: widget => ({x: widget.x + widget.width / 2 - 185, y: widget.y + 213 - 185, width: 370, height: 370}),
  async prepareEdit(take) {
    const {mouse, locate, t} = take
    await closeUp(take)
    // The mode menu keeps the label it showed before the widget's translations loaded,
    // so choosing Edit again shows it in the widget's language.
    await mouse.clickAt(await locate(modeMenu))
    await sleep(500)
    await mouse.clickAt(await locate(modeOption(t("Edit"))))
    await sleep(500)
    await mouse.blur()
  },
  async edit({at, mouse, keyboard, locate, widget}) {
    const phone = await locate(device("host1"))
    await mouse.place(widget.x + rest.x, widget.y + rest.y)
    await at(350); await mouse.move(phone.x, phone.y, 550)
    await at(1000); await mouse.contextClick()
    await sleep(350)
    const field = await locate(nameField)
    // The name's first word, "host1" or "Host", begins after the field's padding, at its right edge in right-to-left text.
    await mouse.move(rightToLeft(lang) ? field.left + field.width - 26 : field.left + 26, field.y, 350)
    await at(1750); await mouse.doubleClick()
    await at(1900); await keyboard.type(typed[lang] ?? typed.en, 90)
    await at(2600); await keyboard.press("Escape")
    await at(2850); await mouse.move(widget.x + rest.x, widget.y + rest.y, 550)
  },
  async prepareUse(take) {
    const {mouse, locate, t} = take
    await closeUp(take)
    const press = async target => { await mouse.move(target.x, target.y, 250); await sleep(300); await mouse.click(); await sleep(500) }
    await press(await locate(modeMenu))
    await press(await locate(modeOption(t("Simulate"))))
    await press(await locate(`element => element.localName === "sl-button" && element.classList.contains("set-source-btn")`))
    // host0 sits under the mode menu in the close-up, so the Phone, the middle host, sends.
    await press(await locate(device("host1")))
    await press(await locate(`element => element.localName === "sl-button" && element.classList.contains("set-target-btn")`))
    await press(await locate(device("host2")))
    await mouse.blur()
  },
  async use({at, mouse, locate, widget, t}) {
    const start = await locate(`element => element.localName === "sl-button" && element.textContent.trim() === ${JSON.stringify(t("Start Simulation"))}`)
    await mouse.place(widget.x + rest.x, widget.y + rest.y)
    // Every hop takes two seconds, so the simulation starts as early as the wipe allows.
    await at(150); await mouse.move(start.x, start.y, 350)
    await at(550); await mouse.click()
    await at(800); await mouse.move(widget.x + rest.x, widget.y + rest.y, 500)
  },
})
