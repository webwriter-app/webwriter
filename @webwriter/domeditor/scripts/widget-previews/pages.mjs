/** Edit: add a page, name its tab "Try it" and write on it. Use: read through the tabs up to the new page. */
/** Right-to-left languages mirror the document. Its scrollbar moves to the left, so the viewport grows by two pixels to keep the crop inside it. */
const rightToLeft = lang => { const locale = new Intl.Locale(lang); return (locale.getTextInfo?.() ?? locale.textInfo)?.direction === "rtl" }
const tab = label => `element => element.localName === "button" && element.classList.contains("page-select") && element.title === ${JSON.stringify(label)}`
const activePage = `element => element.localName === "webwriter-page" && element.matches(":state(ww-page-active)")`
/** The typed tab name and text, and the snippet's tab labels, which are attributes that its localization leaves out. */
const words = {
  en: {tab: "Try it", text: "Your turn!", labels: {}},
  // Short names keep the tabs and the label field of the new tab readable.
  de: {tab: "Üben", text: "Du bist dran!", labels: {Create: "Erstellen", Explore: "Erkunden", Collaborate: "Gemeinsam", Extend: "Erweitern"}},
  fr: {tab: "Essai", text: "À toi de jouer\u00a0!", labels: {Create: "Créer", Explore: "Explorer", Collaborate: "Ensemble", Extend: "Étendre"}},
  nl: {tab: "Oefen", text: "Jouw beurt!", labels: {Create: "Maken", Explore: "Ontdekken", Collaborate: "Samen", Extend: "Uitbreiden"}},
  es: {tab: "Reto", text: "¡Tu turno!", labels: {Create: "Crear", Explore: "Explorar", Collaborate: "Colaborar", Extend: "Ampliar"}},
  pt: {tab: "Teste", text: "Sua vez!", labels: {Create: "Criar", Explore: "Explorar", Collaborate: "Colaborar", Extend: "Ampliar"}},
  it: {tab: "Prova", text: "Tocca a te!", labels: {Create: "Crea", Explore: "Esplora", Collaborate: "Collabora", Extend: "Estendi"}},
  ru: {tab: "Тест", text: "Твоя очередь!", labels: {Create: "Создать", Explore: "Изучить", Collaborate: "Вместе", Extend: "Расширить"}},
  pl: {tab: "Ćwicz", text: "Twoja kolej!", labels: {Create: "Twórz", Explore: "Odkrywaj", Collaborate: "Razem", Extend: "Rozszerzaj"}},
  tr: {tab: "Dene", text: "Sıra sende!", labels: {Create: "Oluştur", Explore: "Keşfet", Collaborate: "Birlikte", Extend: "Genişlet"}},
  id: {tab: "Coba", text: "Giliranmu!", labels: {Create: "Buat", Explore: "Jelajahi", Collaborate: "Bersama", Extend: "Perluas"}},
  vi: {tab: "Thử", text: "Đến lượt bạn!", labels: {Create: "Tạo", Explore: "Khám phá", Collaborate: "Cùng nhau", Extend: "Mở rộng"}},
  zh: {tab: "练习", text: "轮到你了！", labels: {Create: "创建", Explore: "探索", Collaborate: "协作", Extend: "扩展"}},
  ja: {tab: "練習", text: "あなたの番！", labels: {Create: "作成", Explore: "探究", Collaborate: "協働", Extend: "拡張"}},
  ko: {tab: "연습", text: "여러분 차례!", labels: {Create: "만들기", Explore: "탐구", Collaborate: "함께", Extend: "확장"}},
  sw: {tab: "Zoezi", text: "Zamu yako!", labels: {Create: "Unda", Explore: "Gundua", Collaborate: "Pamoja", Extend: "Panua"}},
  jv: {tab: "Coba", text: "Giliranmu!", labels: {Create: "Gawé", Explore: "Jelajah", Collaborate: "Bareng", Extend: "Ambakna"}},
  ar: {tab: "جرّب", text: "دورك الآن!", labels: {Create: "أنشئ", Explore: "استكشف", Collaborate: "معًا", Extend: "وسّع"}},
  fa: {tab: "تمرین", text: "نوبت توست!", labels: {Create: "ایجاد", Explore: "کاوش", Collaborate: "با هم", Extend: "گسترش"}},
  ur: {tab: "مشق", text: "آپ کی باری!", labels: {Create: "بنائیں", Explore: "دریافت", Collaborate: "مل کر", Extend: "توسیع"}},
  hi: {tab: "अभ्यास", text: "अब आपकी बारी!", labels: {Create: "बनाएँ", Explore: "खोजें", Collaborate: "साथ में", Extend: "विस्तार"}},
  bn: {tab: "চেষ্টা", text: "তোমার পালা!", labels: {Create: "তৈরি", Explore: "অন্বেষণ", Collaborate: "একসাথে", Extend: "প্রসার"}},
  mr: {tab: "सराव", text: "आता तुमची पाळी!", labels: {Create: "निर्मिती", Explore: "शोध", Collaborate: "एकत्र", Extend: "विस्तार"}},
  te: {tab: "సాధన", text: "ఇప్పుడు మీ వంతు!", labels: {Create: "సృష్టి", Explore: "అన్వేషణ", Collaborate: "కలిసి", Extend: "విస్తరణ"}},
  ta: {tab: "முயல்", text: "உங்கள் முறை!", labels: {Create: "உருவாக்கு", Explore: "ஆராய்", Collaborate: "இணைந்து", Extend: "விரிவாக்கு"}},
  th: {tab: "ลองเลย", text: "ตาคุณแล้ว!", labels: {Create: "สร้าง", Explore: "สำรวจ", Collaborate: "ร่วมกัน", Extend: "ขยาย"}},
}
/** The snippet's text in the languages its own localization lacks (it has German). */
const texts = {
  "What is WebWriter?": {
    fr: "Qu’est-ce que WebWriter\u00a0?", nl: "Wat is WebWriter?", es: "¿Qué es WebWriter?", pt: "O que é o WebWriter?", it: "Che cos’è WebWriter?",
  },
  "WebWriter is a free, open-source editor for interactive learning materials. Bring writing, images, video, tables, and mathematical notation into one document, and add widgets where learners should take part.": {
    fr: "WebWriter est un éditeur libre et gratuit pour des supports d’apprentissage interactifs. Réunissez textes, images, vidéos, tableaux et notation mathématique dans un seul document, et ajoutez des widgets là où les apprenants doivent participer.",
    nl: "WebWriter is een gratis opensource-editor voor interactief lesmateriaal. Breng tekst, afbeeldingen, video, tabellen en wiskundige notatie samen in één document en voeg widgets toe waar lerenden mee moeten doen.",
    es: "WebWriter es un editor gratuito y de código abierto para materiales de aprendizaje interactivos. Reúne textos, imágenes, vídeos, tablas y notación matemática en un solo documento, y añade widgets donde los estudiantes deban participar.",
    pt: "O WebWriter é um editor gratuito e de código aberto para materiais de aprendizagem interativos. Reúna textos, imagens, vídeos, tabelas e notação matemática em um só documento e adicione widgets onde os alunos devem participar.",
    it: "WebWriter è un editor gratuito e open source per materiali didattici interattivi. Riunisci testi, immagini, video, tabelle e notazione matematica in un unico documento e aggiungi widget dove gli studenti devono partecipare.",
  },
  "Start with an idea for a lesson. Combine an explanation with media and an activity; work on the material alone or together. No registration is required.": {
    fr: "Partez d’une idée de leçon. Associez une explication à des médias et à une activité\u00a0; travaillez seul ou à plusieurs. Aucune inscription n’est nécessaire.",
    nl: "Begin met een idee voor een les. Combineer een uitleg met media en een activiteit; werk alleen of samen aan het materiaal. Registreren is niet nodig.",
    es: "Empieza con una idea para una clase. Combina una explicación con medios y una actividad; trabaja en el material solo o en equipo. No hace falta registrarse.",
    pt: "Comece com uma ideia para uma aula. Combine uma explicação com mídias e uma atividade; trabalhe no material sozinho ou em conjunto. Não é preciso se cadastrar.",
    it: "Parti da un’idea per una lezione. Combina una spiegazione con contenuti multimediali e un’attività; lavora al materiale da solo o insieme ad altri. Non serve alcuna registrazione.",
  },
  "Make room for exploration": {
    fr: "Place à l’exploration", nl: "Ruimte om te ontdekken", es: "Espacio para explorar", pt: "Espaço para explorar", it: "Spazio all’esplorazione",
  },
  "Widgets add activities that learners can explore, answer, and experiment with. The collection spans science, mathematics, languages, history, and more.": {
    fr: "Les widgets ajoutent des activités à explorer, des questions à résoudre et des expériences à mener. La collection couvre les sciences, les mathématiques, les langues, l’histoire et bien plus.",
    nl: "Widgets voegen activiteiten toe waarmee lerenden kunnen ontdekken, antwoorden en experimenteren. De collectie omvat natuurwetenschappen, wiskunde, talen, geschiedenis en meer.",
    es: "Los widgets añaden actividades para que los estudiantes exploren, respondan y experimenten. La colección abarca ciencias, matemáticas, idiomas, historia y mucho más.",
    pt: "Os widgets acrescentam atividades para os alunos explorarem, responderem e experimentarem. A coleção abrange ciências, matemática, línguas, história e muito mais.",
    it: "I widget aggiungono attività da esplorare, domande a cui rispondere ed esperimenti da fare. La raccolta spazia da scienze e matematica a lingue, storia e altro ancora.",
  },
  "Explore simulations, maps, coding, timelines, and creative tools. Choose an interaction that supports your topic, then place it alongside the text and media learners need.": {
    fr: "Découvrez des simulations, des cartes, de la programmation, des frises chronologiques et des outils créatifs. Choisissez une interaction adaptée à votre sujet, puis placez-la à côté des textes et médias dont les apprenants ont besoin.",
    nl: "Ontdek simulaties, kaarten, programmeren, tijdlijnen en creatieve hulpmiddelen. Kies een interactie die bij je onderwerp past en plaats die naast de tekst en media die lerenden nodig hebben.",
    es: "Descubre simulaciones, mapas, programación, líneas de tiempo y herramientas creativas. Elige una interacción adecuada para tu tema y colócala junto al texto y los medios que necesitan los estudiantes.",
    pt: "Descubra simulações, mapas, programação, linhas do tempo e ferramentas criativas. Escolha uma interação que combine com o seu tema e coloque-a junto ao texto e às mídias de que os alunos precisam.",
    it: "Scopri simulazioni, mappe, programmazione, linee del tempo e strumenti creativi. Scegli un’interazione adatta al tuo argomento e collocala accanto ai testi e ai contenuti multimediali di cui gli studenti hanno bisogno.",
  },
  "Learn together": {
    fr: "Apprendre ensemble", nl: "Samen leren", es: "Aprende en equipo", pt: "Aprenda em conjunto", it: "Impara insieme",
  },
  "Use WebWriter to work on learning materials alone or with others. In live sessions, learners can participate while you observe their progress in real time.": {
    fr: "Utilisez WebWriter pour travailler sur des supports d’apprentissage seul ou à plusieurs. Lors des sessions en direct, les apprenants participent pendant que vous observez leurs progrès en temps réel.",
    nl: "Gebruik WebWriter om alleen of samen met anderen aan lesmateriaal te werken. In live sessies kunnen lerenden meedoen terwijl jij hun voortgang in realtime volgt.",
    es: "Usa WebWriter para trabajar en materiales de aprendizaje solo o con otras personas. En las sesiones en directo, los estudiantes participan mientras observas su progreso en tiempo real.",
    pt: "Use o WebWriter para trabalhar em materiais de aprendizagem sozinho ou com outras pessoas. Nas sessões ao vivo, os alunos participam enquanto você acompanha o progresso deles em tempo real.",
    it: "Usa WebWriter per lavorare ai materiali didattici da solo o con altri. Nelle sessioni dal vivo gli studenti partecipano mentre tu osservi i loro progressi in tempo reale.",
  },
  "Plan how people will take part: what should they explore or answer, and what will you watch for? Connect the activity to the explanation in the same document.": {
    fr: "Prévoyez comment chacun participera\u00a0: que faut-il explorer ou répondre, et à quoi serez-vous attentif\u00a0? Reliez l’activité à l’explication dans le même document.",
    nl: "Bedenk hoe mensen meedoen: wat moeten ze ontdekken of beantwoorden, en waar let jij op? Verbind de activiteit met de uitleg in hetzelfde document.",
    es: "Planifica cómo participarán: ¿qué deben explorar o responder y en qué te fijarás tú? Conecta la actividad con la explicación en el mismo documento.",
    pt: "Planeje como as pessoas vão participar: o que devem explorar ou responder e o que você vai observar? Ligue a atividade à explicação no mesmo documento.",
    it: "Pianifica come parteciperanno le persone: cosa devono esplorare o a cosa rispondere, e a cosa farai attenzione? Collega l’attività alla spiegazione nello stesso documento.",
  },
  "Build your own widgets": {
    fr: "Créez vos propres widgets", nl: "Bouw je eigen widgets", es: "Crea tus propios widgets", pt: "Crie seus próprios widgets", it: "Crea i tuoi widget",
  },
  "Developers can extend WebWriter with web components and their preferred library. Begin with a hello widget, then follow the quiz tutorial through rendering, state, and collaboration.": {
    fr: "Les développeurs peuvent étendre WebWriter avec des web components et leur bibliothèque préférée. Commencez par un widget «\u00a0hello\u00a0», puis suivez le tutoriel du quiz\u00a0: rendu, état et collaboration.",
    nl: "Ontwikkelaars kunnen WebWriter uitbreiden met webcomponenten en hun favoriete bibliotheek. Begin met een hello-widget en volg daarna de quiz-tutorial over weergave, status en samenwerking.",
    es: "Los desarrolladores pueden ampliar WebWriter con componentes web y su biblioteca preferida. Empieza con un widget «hello» y sigue el tutorial del cuestionario sobre renderizado, estado y colaboración.",
    pt: "Desenvolvedores podem estender o WebWriter com web components e sua biblioteca preferida. Comece com um widget “hello” e siga o tutorial do quiz sobre renderização, estado e colaboração.",
    it: "Gli sviluppatori possono estendere WebWriter con i web component e la loro libreria preferita. Inizia con un widget «hello», poi segui il tutorial del quiz su rendering, stato e collaborazione.",
  },
  "Have an idea that the existing collection does not cover? Use the widget documentation as a starting point for bringing that interaction into the page.": {
    fr: "Vous avez une idée que la collection ne couvre pas encore\u00a0? Partez de la documentation des widgets pour intégrer cette interaction à la page.",
    nl: "Heb je een idee dat de bestaande collectie niet dekt? Gebruik de widgetdocumentatie als startpunt om die interactie naar de pagina te brengen.",
    es: "¿Tienes una idea que la colección actual no cubre? Usa la documentación de widgets como punto de partida para llevar esa interacción a la página.",
    pt: "Tem uma ideia que a coleção atual não cobre? Use a documentação de widgets como ponto de partida para levar essa interação à página.",
    it: "Hai un’idea che la raccolta esistente non copre? Usa la documentazione dei widget come punto di partenza per portare quell’interazione nella pagina.",
  },
}
/** The visible text (titles and first paragraphs) in further languages; the rest of the snippet stays English there but is never in view. */
const visible = {
  "What is WebWriter?": {
    ar: "ما هو WebWriter؟",
    fa: "WebWriter چیست؟",
    ur: "WebWriter کیا ہے؟",
    hi: "WebWriter क्या है?",
    bn: "WebWriter কী?",
    mr: "WebWriter म्हणजे काय?",
    te: "WebWriter అంటే ఏమిటి?",
    ta: "WebWriter என்றால் என்ன?",
    th: "WebWriter คืออะไร?",
    ru: "Что такое WebWriter?",
    pl: "Czym jest WebWriter?",
    tr: "WebWriter nedir?",
    id: "Apa itu WebWriter?",
    vi: "WebWriter là gì?",
    zh: "什么是 WebWriter？",
    ja: "WebWriter とは？",
    ko: "WebWriter란?",
    sw: "WebWriter ni nini?",
    jv: "Apa iku WebWriter?",
  },
  "Make room for exploration": {
    ar: "مساحة للاستكشاف",
    fa: "جایی برای کاوش",
    ur: "دریافت کے لیے جگہ",
    hi: "खोजबीन के लिए जगह",
    bn: "অন্বেষণের জায়গা",
    mr: "शोधासाठी जागा",
    te: "అన్వేషణకు చోటు",
    ta: "ஆராய்வதற்கான இடம்",
    th: "พื้นที่สำหรับการสำรวจ",
    ru: "Место для исследований",
    pl: "Miejsce na odkrywanie",
    tr: "Keşfetmeye yer açın",
    id: "Ruang untuk bereksplorasi",
    vi: "Không gian để khám phá",
    zh: "留出探索空间",
    ja: "探究のための場を",
    ko: "탐구할 공간 만들기",
    sw: "Nafasi ya kugundua",
    jv: "Papan kanggo njelajah",
  },
  "Learn together": {
    ar: "تعلّم معًا",
    fa: "با هم یاد بگیریم",
    ur: "مل کر سیکھیں",
    hi: "साथ मिलकर सीखें",
    bn: "একসাথে শিখি",
    mr: "एकत्र शिकूया",
    te: "కలిసి నేర్చుకుందాం",
    ta: "இணைந்து கற்போம்",
    th: "เรียนรู้ร่วมกัน",
    ru: "Учиться вместе",
    pl: "Uczmy się razem",
    tr: "Birlikte öğrenin",
    id: "Belajar bersama",
    vi: "Cùng nhau học",
    zh: "一起学习",
    ja: "一緒に学ぶ",
    ko: "함께 배우기",
    sw: "Jifunzeni pamoja",
    jv: "Sinau bareng",
  },
  "Build your own widgets": {
    ar: "أنشئ أدواتك الخاصة",
    fa: "ابزارک‌های خودتان را بسازید",
    ur: "اپنے ویجیٹ بنائیں",
    hi: "अपने विजेट बनाएँ",
    bn: "নিজের উইজেট তৈরি করুন",
    mr: "स्वतःचे विजेट तयार करा",
    te: "మీ సొంత విడ్జెట్‌లు తయారు చేయండి",
    ta: "உங்கள் சொந்த விட்ஜெட்களை உருவாக்குங்கள்",
    th: "สร้างวิดเจ็ตของคุณเอง",
    ru: "Создавайте свои виджеты",
    pl: "Twórz własne widżety",
    tr: "Kendi widget'larınızı oluşturun",
    id: "Buat widget sendiri",
    vi: "Tạo widget của riêng bạn",
    zh: "构建你自己的小组件",
    ja: "自分のウィジェットを作る",
    ko: "나만의 위젯 만들기",
    sw: "Unda wijeti zako mwenyewe",
    jv: "Gawé widget dhéwé",
  },
  "WebWriter is a free, open-source editor for interactive learning materials. Bring writing, images, video, tables, and mathematical notation into one document, and add widgets where learners should take part.": {
    ar: "WebWriter محرر مجاني ومفتوح المصدر لإعداد مواد تعليمية تفاعلية. اجمع النصوص والصور ومقاطع الفيديو والجداول والرموز الرياضية في مستند واحد، وأضف أدوات تفاعلية حيث ينبغي أن يشارك المتعلمون.",
    fa: "WebWriter یک ویرایشگر رایگان و متن‌باز برای مواد آموزشی تعاملی است. متن، تصویر، ویدیو، جدول و نمادهای ریاضی را در یک سند گرد هم آورید و هر جا که یادگیرندگان باید مشارکت کنند، ابزارک اضافه کنید.",
    ur: "WebWriter انٹرایکٹو تعلیمی مواد کے لیے ایک مفت اور اوپن سورس ایڈیٹر ہے۔ تحریر، تصاویر، ویڈیو، جدولیں اور ریاضیاتی علامات ایک ہی دستاویز میں جمع کریں، اور جہاں طلبہ کو حصہ لینا ہو وہاں ویجیٹ شامل کریں۔",
    hi: "WebWriter इंटरैक्टिव शिक्षण सामग्री के लिए एक मुफ़्त और ओपन-सोर्स संपादक है। लेखन, चित्र, वीडियो, तालिकाएँ और गणितीय संकेतन एक ही दस्तावेज़ में जोड़ें, और जहाँ विद्यार्थियों को भाग लेना हो वहाँ विजेट जोड़ें।",
    bn: "WebWriter হলো ইন্টারঅ্যাকটিভ শিক্ষণ উপকরণের জন্য একটি বিনামূল্যের ওপেন সোর্স সম্পাদক। লেখা, ছবি, ভিডিও, সারণি ও গাণিতিক চিহ্ন একটি নথিতে একত্র করুন, আর যেখানে শিক্ষার্থীদের অংশ নিতে হবে সেখানে উইজেট যোগ করুন।",
    mr: "WebWriter हा परस्परसंवादी शैक्षणिक साहित्यासाठी मोफत आणि मुक्त स्रोत संपादक आहे. मजकूर, चित्रे, व्हिडिओ, तक्ते आणि गणितीय चिन्हे एकाच दस्तऐवजात एकत्र करा आणि जिथे विद्यार्थ्यांनी सहभागी व्हायला हवे तिथे विजेट जोडा.",
    te: "WebWriter అనేది ఇంటరాక్టివ్ అభ్యాస సామగ్రి కోసం ఉచితమైన, ఓపెన్ సోర్స్ ఎడిటర్. రచన, చిత్రాలు, వీడియో, పట్టికలు మరియు గణిత సంకేతాలను ఒకే పత్రంలో కలపండి, అభ్యాసకులు పాల్గొనాల్సిన చోట విడ్జెట్‌లను జోడించండి.",
    ta: "WebWriter என்பது ஊடாடும் கற்றல் பொருட்களுக்கான இலவச, திறந்த மூல தொகுப்பி. எழுத்து, படங்கள், வீடியோ, அட்டவணைகள், கணிதக் குறியீடுகள் ஆகியவற்றை ஒரே ஆவணத்தில் இணைத்து, கற்பவர்கள் பங்கேற்க வேண்டிய இடங்களில் விட்ஜெட்களைச் சேர்க்கவும்.",
    th: "WebWriter เป็นโปรแกรมแก้ไขฟรีแบบโอเพนซอร์สสำหรับสื่อการเรียนรู้แบบโต้ตอบ รวมข้อความ รูปภาพ วิดีโอ ตาราง และสัญลักษณ์ทางคณิตศาสตร์ไว้ในเอกสารเดียว แล้วเพิ่มวิดเจ็ตในจุดที่ผู้เรียนควรมีส่วนร่วม",
    ru: "WebWriter — бесплатный редактор с открытым исходным кодом для интерактивных учебных материалов. Объединяйте текст, изображения, видео, таблицы и математические формулы в одном документе и добавляйте виджеты там, где учащиеся должны участвовать.",
    pl: "WebWriter to bezpłatny edytor open source do tworzenia interaktywnych materiałów edukacyjnych. Połącz tekst, obrazy, wideo, tabele i zapis matematyczny w jednym dokumencie i dodaj widżety tam, gdzie uczniowie mają się zaangażować.",
    tr: "WebWriter, etkileşimli öğrenme materyalleri için ücretsiz ve açık kaynaklı bir düzenleyicidir. Metin, görsel, video, tablo ve matematiksel gösterimi tek bir belgede bir araya getirin ve öğrencilerin katılması gereken yerlere widget ekleyin.",
    id: "WebWriter adalah editor gratis dan sumber terbuka untuk materi belajar interaktif. Gabungkan teks, gambar, video, tabel, dan notasi matematika dalam satu dokumen, lalu tambahkan widget di tempat siswa perlu berpartisipasi.",
    vi: "WebWriter là trình soạn thảo miễn phí, mã nguồn mở dành cho tài liệu học tập tương tác. Kết hợp văn bản, hình ảnh, video, bảng và ký hiệu toán học trong một tài liệu, rồi thêm widget ở những chỗ người học cần tham gia.",
    zh: "WebWriter 是一款免费的开源编辑器，用于制作交互式学习材料。将文字、图片、视频、表格和数学公式整合到一个文档中，并在需要学习者参与的地方添加小组件。",
    ja: "WebWriter は、インタラクティブな学習教材のための無料のオープンソースエディターです。文章、画像、動画、表、数式を一つの文書にまとめ、学習者に参加してほしい場所にウィジェットを追加できます。",
    ko: "WebWriter는 인터랙티브 학습 자료를 위한 무료 오픈 소스 편집기입니다. 글, 이미지, 동영상, 표, 수식을 하나의 문서에 담고, 학습자가 참여해야 할 곳에 위젯을 추가하세요.",
    sw: "WebWriter ni kihariri huria na cha bure kwa ajili ya nyenzo shirikishi za kujifunzia. Unganisha maandishi, picha, video, majedwali na alama za hisabati katika hati moja, na uongeze wijeti mahali wanafunzi wanapopaswa kushiriki.",
    jv: "WebWriter iku editor gratis lan open source kanggo bahan sinau interaktif. Gabungna teks, gambar, video, tabel, lan notasi matématika ing siji dokumen, banjur tambahna widget ing papan sing para siswa kudu mèlu.",
  },
  "Widgets add activities that learners can explore, answer, and experiment with. The collection spans science, mathematics, languages, history, and more.": {
    ar: "تضيف الأدوات التفاعلية أنشطة يستكشفها المتعلمون ويجيبون عنها ويجرّبونها. وتشمل المجموعة العلوم والرياضيات واللغات والتاريخ وغيرها.",
    fa: "ابزارک‌ها فعالیت‌هایی اضافه می‌کنند که یادگیرندگان می‌توانند آن‌ها را کاوش کنند، به آن‌ها پاسخ دهند و با آن‌ها آزمایش کنند. این مجموعه علوم، ریاضیات، زبان‌ها، تاریخ و موارد دیگر را در بر می‌گیرد.",
    ur: "ویجیٹ ایسی سرگرمیاں شامل کرتے ہیں جنہیں طلبہ دریافت کر سکیں، جن کے جواب دے سکیں اور جن سے تجربہ کر سکیں۔ یہ مجموعہ سائنس، ریاضی، زبانوں، تاریخ اور بہت کچھ پر مشتمل ہے۔",
    hi: "विजेट ऐसी गतिविधियाँ जोड़ते हैं जिन्हें विद्यार्थी खोज सकते हैं, जिनके उत्तर दे सकते हैं और जिनसे प्रयोग कर सकते हैं। संग्रह में विज्ञान, गणित, भाषाएँ, इतिहास और बहुत कुछ शामिल है।",
    bn: "উইজেট এমন কার্যক্রম যোগ করে যা শিক্ষার্থীরা অন্বেষণ করতে, উত্তর দিতে ও পরীক্ষা করে দেখতে পারে। সংগ্রহে বিজ্ঞান, গণিত, ভাষা, ইতিহাস ও আরও অনেক কিছু রয়েছে।",
    mr: "विजेट अशा कृती जोडतात ज्यांचा विद्यार्थी शोध घेऊ शकतात, ज्यांची उत्तरे देऊ शकतात आणि ज्यांच्याशी प्रयोग करू शकतात. या संग्रहात विज्ञान, गणित, भाषा, इतिहास आणि बरेच काही आहे.",
    te: "విడ్జెట్‌లు అభ్యాసకులు అన్వేషించడానికి, జవాబివ్వడానికి, ప్రయోగాలు చేయడానికి వీలైన కార్యకలాపాలను జోడిస్తాయి. ఈ సేకరణలో విజ్ఞానశాస్త్రం, గణితం, భాషలు, చరిత్ర మరియు మరెన్నో ఉన్నాయి.",
    ta: "விட்ஜெட்கள், கற்பவர்கள் ஆராயவும் பதிலளிக்கவும் சோதித்துப் பார்க்கவும் கூடிய செயல்பாடுகளைச் சேர்க்கின்றன. இந்தத் தொகுப்பில் அறிவியல், கணிதம், மொழிகள், வரலாறு மற்றும் பல உள்ளன.",
    th: "วิดเจ็ตเพิ่มกิจกรรมที่ผู้เรียนสามารถสำรวจ ตอบ และทดลองได้ คอลเลกชันครอบคลุมวิทยาศาสตร์ คณิตศาสตร์ ภาษา ประวัติศาสตร์ และอื่น ๆ อีกมากมาย",
    ru: "Виджеты добавляют задания, которые учащиеся могут исследовать, решать и проверять на опыте. Коллекция охватывает естественные науки, математику, языки, историю и многое другое.",
    pl: "Widżety dodają aktywności, które uczniowie mogą odkrywać, rozwiązywać i z którymi mogą eksperymentować. Kolekcja obejmuje nauki przyrodnicze, matematykę, języki, historię i nie tylko.",
    tr: "Widget'lar, öğrencilerin keşfedebileceği, yanıtlayabileceği ve deneyebileceği etkinlikler ekler. Koleksiyon fen bilimleri, matematik, diller, tarih ve daha fazlasını kapsar.",
    id: "Widget menambahkan aktivitas yang dapat dijelajahi, dijawab, dan dicoba oleh siswa. Koleksinya mencakup sains, matematika, bahasa, sejarah, dan banyak lagi.",
    vi: "Widget bổ sung các hoạt động để người học khám phá, trả lời và thử nghiệm. Bộ sưu tập bao gồm khoa học, toán học, ngôn ngữ, lịch sử và nhiều lĩnh vực khác.",
    zh: "小组件为学习者提供可以探索、作答和实验的活动。内容涵盖科学、数学、语言、历史等多个领域。",
    ja: "ウィジェットは、学習者が探究し、答え、試すことのできる活動を加えます。理科、数学、言語、歴史など、幅広い分野をカバーしています。",
    ko: "위젯은 학습자가 탐구하고, 답하고, 실험할 수 있는 활동을 더해 줍니다. 과학, 수학, 언어, 역사 등 다양한 분야를 다룹니다.",
    sw: "Wijeti huongeza shughuli ambazo wanafunzi wanaweza kuchunguza, kujibu na kufanyia majaribio. Mkusanyiko unahusu sayansi, hisabati, lugha, historia na mengineyo.",
    jv: "Widget nambahi kagiyatan sing bisa dijelajahi, dijawab, lan dicoba déning siswa. Koleksiné nyakup ilmu alam, matématika, basa, sajarah, lan liya-liyané.",
  },
  "Use WebWriter to work on learning materials alone or with others. In live sessions, learners can participate while you observe their progress in real time.": {
    ar: "استخدم WebWriter للعمل على المواد التعليمية بمفردك أو مع الآخرين. في الجلسات المباشرة يشارك المتعلمون بينما تتابع تقدّمهم في الوقت الفعلي.",
    fa: "با WebWriter به‌تنهایی یا همراه با دیگران روی مواد آموزشی کار کنید. در جلسه‌های زنده، یادگیرندگان مشارکت می‌کنند و شما پیشرفتشان را به‌صورت هم‌زمان دنبال می‌کنید.",
    ur: "WebWriter کے ساتھ اکیلے یا دوسروں کے ساتھ مل کر تعلیمی مواد پر کام کریں۔ لائیو سیشنز میں طلبہ حصہ لیتے ہیں جبکہ آپ ان کی پیش رفت براہِ راست دیکھتے ہیں۔",
    hi: "WebWriter से अकेले या दूसरों के साथ मिलकर शिक्षण सामग्री पर काम करें। लाइव सत्रों में विद्यार्थी भाग लेते हैं और आप उनकी प्रगति वास्तविक समय में देखते हैं।",
    bn: "WebWriter দিয়ে একা বা অন্যদের সঙ্গে মিলে শিক্ষণ উপকরণ তৈরি করুন। লাইভ সেশনে শিক্ষার্থীরা অংশ নেয়, আর আপনি রিয়েল টাইমে তাদের অগ্রগতি দেখেন।",
    mr: "WebWriter वापरून एकट्याने किंवा इतरांसोबत शैक्षणिक साहित्यावर काम करा. थेट सत्रांमध्ये विद्यार्थी सहभागी होतात आणि तुम्ही त्यांची प्रगती प्रत्यक्ष वेळेत पाहता.",
    te: "WebWriter తో ఒంటరిగా లేదా ఇతరులతో కలిసి అభ్యాస సామగ్రిపై పని చేయండి. లైవ్ సెషన్‌లలో అభ్యాసకులు పాల్గొంటారు, మీరు వారి పురోగతిని నిజ సమయంలో గమనిస్తారు.",
    ta: "WebWriter மூலம் தனியாகவோ மற்றவர்களுடன் சேர்ந்தோ கற்றல் பொருட்களில் பணியாற்றுங்கள். நேரலை அமர்வுகளில் கற்பவர்கள் பங்கேற்கும்போது, அவர்களின் முன்னேற்றத்தை நிகழ்நேரத்தில் கவனிக்கலாம்.",
    th: "ใช้ WebWriter ทำงานกับสื่อการเรียนรู้คนเดียวหรือร่วมกับผู้อื่น ในเซสชันสด ผู้เรียนมีส่วนร่วมได้ ขณะที่คุณติดตามความก้าวหน้าของพวกเขาแบบเรียลไทม์",
    ru: "Работайте над учебными материалами в WebWriter самостоятельно или вместе с другими. В живых сессиях учащиеся участвуют, а вы следите за их прогрессом в реальном времени.",
    pl: "Pracuj w WebWriterze nad materiałami edukacyjnymi samodzielnie lub z innymi. W sesjach na żywo uczniowie biorą udział, a ty obserwujesz ich postępy w czasie rzeczywistym.",
    tr: "WebWriter ile öğrenme materyalleri üzerinde tek başınıza veya başkalarıyla çalışın. Canlı oturumlarda öğrenciler katılırken siz ilerlemelerini gerçek zamanlı olarak izlersiniz.",
    id: "Gunakan WebWriter untuk menyusun materi belajar sendiri atau bersama orang lain. Dalam sesi langsung, siswa dapat berpartisipasi sementara Anda memantau kemajuan mereka secara langsung.",
    vi: "Dùng WebWriter để biên soạn tài liệu học tập một mình hoặc cùng người khác. Trong các phiên trực tiếp, người học tham gia trong khi bạn theo dõi tiến độ của họ theo thời gian thực.",
    zh: "使用 WebWriter 独自或与他人一起编写学习材料。在实时课堂中，学习者可以参与其中，你则可以实时查看他们的进度。",
    ja: "WebWriter で、学習教材を一人でも、ほかの人と一緒にでも作成できます。ライブセッションでは学習者が参加し、あなたはその進み具合をリアルタイムで確認できます。",
    ko: "WebWriter로 혼자 또는 다른 사람과 함께 학습 자료를 만드세요. 라이브 세션에서는 학습자가 참여하고, 여러분은 실시간으로 진행 상황을 확인할 수 있습니다.",
    sw: "Tumia WebWriter kuandaa nyenzo za kujifunzia peke yako au pamoja na wengine. Katika vipindi mubashara, wanafunzi hushiriki huku ukifuatilia maendeleo yao papo hapo.",
    jv: "Gunakna WebWriter kanggo nyusun bahan sinau dhéwé utawa bebarengan karo wong liya. Ing sesi langsung, siswa bisa mèlu nalika sampéyan ngawasi kemajuané kanthi langsung.",
  },
  // Where the first paragraphs set shorter, the second ones come into view too.
  "Start with an idea for a lesson. Combine an explanation with media and an activity; work on the material alone or together. No registration is required.": {
    ar: "ابدأ بفكرة لدرس. اجمع بين الشرح والوسائط ونشاط تفاعلي، واعمل على المادة بمفردك أو مع الآخرين. لا حاجة إلى التسجيل.",
    fa: "با ایده‌ای برای یک درس شروع کنید. توضیح را با رسانه و یک فعالیت ترکیب کنید و به‌تنهایی یا با دیگران روی مطالب کار کنید. نیازی به ثبت‌نام نیست.",
    ur: "کسی سبق کے خیال سے آغاز کریں۔ وضاحت کو میڈیا اور ایک سرگرمی کے ساتھ ملائیں، اور مواد پر اکیلے یا مل کر کام کریں۔ رجسٹریشن کی ضرورت نہیں۔",
    hi: "किसी पाठ के विचार से शुरुआत करें। व्याख्या को मीडिया और एक गतिविधि के साथ जोड़ें; सामग्री पर अकेले या साथ मिलकर काम करें। पंजीकरण की ज़रूरत नहीं है।",
    bn: "একটি পাঠের ভাবনা দিয়ে শুরু করুন। ব্যাখ্যার সঙ্গে মিডিয়া ও একটি কার্যক্রম যুক্ত করুন; একা বা একসাথে উপকরণ নিয়ে কাজ করুন। নিবন্ধনের প্রয়োজন নেই।",
    mr: "एखाद्या धड्याच्या कल्पनेने सुरुवात करा. स्पष्टीकरणाला माध्यमे आणि एखादी कृती जोडा; साहित्यावर एकट्याने किंवा एकत्र काम करा. नोंदणीची गरज नाही.",
    te: "ఒక పాఠం ఆలోచనతో మొదలుపెట్టండి. వివరణకు మీడియా మరియు ఒక కార్యకలాపాన్ని జోడించండి; సామగ్రిపై ఒంటరిగా లేదా కలిసి పని చేయండి. నమోదు అవసరం లేదు.",
    ta: "ஒரு பாடத்திற்கான யோசனையுடன் தொடங்குங்கள். விளக்கத்தை ஊடகங்களுடனும் ஒரு செயல்பாட்டுடனும் இணைத்து, தனியாகவோ இணைந்தோ பணியாற்றுங்கள். பதிவு தேவையில்லை.",
    th: "เริ่มจากไอเดียสำหรับบทเรียน ผสานคำอธิบายเข้ากับสื่อและกิจกรรม ทำงานกับเนื้อหาคนเดียวหรือร่วมกับผู้อื่น ไม่ต้องลงทะเบียน",
    zh: "从一个课程想法开始。将讲解与媒体和活动结合起来；独自或与他人一起完善材料。无需注册。",
    ja: "授業のアイデアから始めましょう。説明にメディアと活動を組み合わせ、一人でも共同でも教材を作れます。登録は不要です。",
    ko: "수업 아이디어에서 시작하세요. 설명에 미디어와 활동을 결합하고, 혼자 또는 함께 자료를 만드세요. 가입은 필요 없습니다.",
  },
  "Explore simulations, maps, coding, timelines, and creative tools. Choose an interaction that supports your topic, then place it alongside the text and media learners need.": {
    ar: "استكشف المحاكاة والخرائط والبرمجة والخطوط الزمنية والأدوات الإبداعية. اختر تفاعلًا يناسب موضوعك، ثم ضعه بجانب النصوص والوسائط التي يحتاجها المتعلمون.",
    fa: "شبیه‌سازی‌ها، نقشه‌ها، برنامه‌نویسی، خط‌های زمانی و ابزارهای خلاقانه را کاوش کنید. تعاملی متناسب با موضوعتان انتخاب کنید و آن را کنار متن و رسانه‌ای که یادگیرندگان نیاز دارند بگذارید.",
    ur: "سمولیشنز، نقشے، کوڈنگ، ٹائم لائنز اور تخلیقی اوزار دریافت کریں۔ اپنے موضوع کے مطابق کوئی تعامل چنیں، پھر اسے اس تحریر اور میڈیا کے ساتھ رکھیں جن کی طلبہ کو ضرورت ہے۔",
    hi: "सिमुलेशन, नक्शे, कोडिंग, टाइमलाइन और रचनात्मक उपकरण खोजें। अपने विषय के अनुकूल इंटरैक्शन चुनें, फिर उसे उस पाठ और मीडिया के साथ रखें जिसकी विद्यार्थियों को ज़रूरत है।",
    bn: "সিমুলেশন, মানচিত্র, কোডিং, টাইমলাইন ও সৃজনশীল সরঞ্জাম অন্বেষণ করুন। আপনার বিষয়ের উপযোগী একটি মিথস্ক্রিয়া বেছে নিন, তারপর শিক্ষার্থীদের প্রয়োজনীয় লেখা ও মিডিয়ার পাশে রাখুন।",
    mr: "सिम्युलेशन, नकाशे, कोडिंग, कालरेषा आणि सर्जनशील साधने शोधा. तुमच्या विषयाला पूरक असा परस्परसंवाद निवडा आणि विद्यार्थ्यांना लागणाऱ्या मजकूर व माध्यमांच्या शेजारी ठेवा.",
    te: "అనుకరణలు, మ్యాప్‌లు, కోడింగ్, కాలరేఖలు మరియు సృజనాత్మక సాధనాలను అన్వేషించండి. మీ అంశానికి సరిపోయే పరస్పర చర్యను ఎంచుకుని, అభ్యాసకులకు అవసరమైన పాఠ్యం మరియు మీడియా పక్కన ఉంచండి.",
    ta: "உருவகப்படுத்தல்கள், வரைபடங்கள், நிரலாக்கம், காலவரிசைகள், படைப்புக் கருவிகள் ஆகியவற்றை ஆராயுங்கள். உங்கள் தலைப்புக்கு ஏற்ற ஊடாடலைத் தேர்ந்தெடுத்து, கற்பவர்களுக்குத் தேவையான உரை மற்றும் ஊடகங்களுக்கு அருகில் வையுங்கள்.",
    th: "สำรวจการจำลอง แผนที่ การเขียนโค้ด เส้นเวลา และเครื่องมือสร้างสรรค์ เลือกการโต้ตอบที่เหมาะกับหัวข้อของคุณ แล้ววางไว้ข้างข้อความและสื่อที่ผู้เรียนต้องใช้",
    zh: "探索模拟、地图、编程、时间轴和创意工具。选择适合你主题的互动，并将它放在学习者所需的文字和媒体旁边。",
    ja: "シミュレーション、地図、プログラミング、年表、創作ツールを試してみましょう。テーマに合ったインタラクションを選び、学習者に必要な文章やメディアの隣に配置します。",
    ko: "시뮬레이션, 지도, 코딩, 타임라인, 창작 도구를 살펴보세요. 주제에 맞는 상호작용을 골라 학습자에게 필요한 글과 미디어 옆에 배치하세요.",
  },
  "Plan how people will take part: what should they explore or answer, and what will you watch for? Connect the activity to the explanation in the same document.": {
    ar: "خطّط لطريقة المشاركة: ما الذي ينبغي أن يستكشفوه أو يجيبوا عنه، وما الذي ستراقبه؟ اربط النشاط بالشرح في المستند نفسه.",
    fa: "برای نحوهٔ مشارکت برنامه‌ریزی کنید: چه چیزی را باید کاوش کنند یا پاسخ دهند و شما به چه چیزی توجه می‌کنید؟ فعالیت را در همان سند به توضیح پیوند دهید.",
    ur: "منصوبہ بنائیں کہ لوگ کیسے حصہ لیں گے: انہیں کیا دریافت کرنا یا کس کا جواب دینا ہے، اور آپ کس بات پر نظر رکھیں گے؟ سرگرمی کو اسی دستاویز میں وضاحت سے جوڑیں۔",
    hi: "योजना बनाएँ कि लोग कैसे भाग लेंगे: उन्हें क्या खोजना या किसका उत्तर देना है, और आप किस बात पर ध्यान देंगे? उसी दस्तावेज़ में गतिविधि को व्याख्या से जोड़ें।",
    bn: "পরিকল্পনা করুন মানুষ কীভাবে অংশ নেবে: তারা কী অন্বেষণ করবে বা কীসের উত্তর দেবে, আর আপনি কী লক্ষ রাখবেন? একই নথিতে কার্যক্রমটিকে ব্যাখ্যার সঙ্গে যুক্ত করুন।",
    mr: "लोक कसे सहभागी होतील याचे नियोजन करा: त्यांनी काय शोधायचे किंवा कशाचे उत्तर द्यायचे, आणि तुम्ही कशावर लक्ष ठेवणार? त्याच दस्तऐवजात कृती स्पष्टीकरणाशी जोडा.",
    te: "ప్రజలు ఎలా పాల్గొంటారో ప్రణాళిక వేయండి: వారు ఏమి అన్వేషించాలి లేదా దేనికి జవాబివ్వాలి, మీరు దేనిని గమనిస్తారు? అదే పత్రంలో కార్యకలాపాన్ని వివరణతో అనుసంధానించండి.",
    ta: "மக்கள் எவ்வாறு பங்கேற்பார்கள் என்று திட்டமிடுங்கள்: அவர்கள் எதை ஆராய வேண்டும், எதற்குப் பதிலளிக்க வேண்டும், நீங்கள் எதைக் கவனிப்பீர்கள்? அதே ஆவணத்தில் செயல்பாட்டை விளக்கத்துடன் இணையுங்கள்.",
    th: "วางแผนว่าผู้เรียนจะมีส่วนร่วมอย่างไร พวกเขาควรสำรวจหรือตอบอะไร และคุณจะสังเกตอะไร เชื่อมโยงกิจกรรมเข้ากับคำอธิบายในเอกสารเดียวกัน",
    zh: "规划参与方式：学习者应该探索或回答什么？你要关注什么？在同一个文档中把活动与讲解联系起来。",
    ja: "参加の仕方を計画しましょう。学習者は何を探究し、何に答えるのか。あなたは何に注目するのか。同じ文書の中で活動と説明を結び付けます。",
    ko: "참여 방식을 계획하세요. 학습자는 무엇을 탐구하거나 답해야 하고, 여러분은 무엇을 지켜볼까요? 같은 문서 안에서 활동과 설명을 연결하세요.",
  },
}
for(const [text, translations] of Object.entries(visible)) Object.assign(texts[text], translations)
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

/** An element's box once the tab strip has stopped scrolling it. */
async function settled(locate, predicate) {
  let box = await locate(predicate)
  for(let attempt = 0; attempt < 8; attempt++) {
    await sleep(100)
    const next = await locate(predicate)
    if(Math.abs(next.x - box.x) < 1) return next
    box = next
  }
  return box
}

/** The middle of the visible part of a tab, once the tab strip has stopped scrolling. */
async function tabTarget(locate, label) {
  const box = await settled(locate, tab(label))
  const strip = await locate(`element => element.classList.contains("page-tabs-wrapper")`)
  const left = Math.max(box.left, strip.left), right = Math.min(box.left + box.width, strip.left + strip.width)
  return {x: (left + right) / 2, y: box.y}
}

export default ({lang}) => {
  const {tab: newTab, text, labels} = words[lang] ?? words.en
  const label = english => labels[english] ?? english
  return {
    package: "@webwriter/pages", version: "3.0.1", snippet: "snippets/what-is-webwriter.html", tag: "webwriter-pages",
    // A top margin centers the 16:9 tabs in the square without the editor's ribbon or the preview's header.
    width: rightToLeft(lang) ? 432 : 430, style: `webwriter-pages {margin-block-start: 64px}${rightToLeft(lang) ? " :root {direction: rtl}" : ""}`,
    // The German translations come with the snippet; the runner merges these entries with them.
    localization: lang in texts["Learn together"] ? Object.fromEntries(Object.entries(texts).map(([text, translations]) => [`${text}#1`, translations])) : undefined,
    markup: html => html.replace(/(<webwriter-page\b[^>]*\blabel=")([^"]*)"/g, (_, start, english) => `${start}${label(english)}"`)
      .replace(/<webwriter-pages\b/, rightToLeft(lang) ? '<webwriter-pages dir="rtl"' : "$&"),
    async edit({at, mouse, keyboard, locate, button, widget}) {
      const add = await button("Add page")
      await mouse.place(widget.x + widget.width * .62, widget.y + widget.height * .7)
      await at(450); await mouse.move(add.x, add.y, 450)
      await at(950); await mouse.click()
      // The tab strip scrolls the new tab into view first.
      await at(1250)
      const name = await settled(locate, `element => element.localName === "input" && element.classList.contains("page-label-input")`)
      await mouse.move(name.x, name.y, 300)
      await at(1800); await mouse.click()
      await at(1900); await keyboard.type(newTab, lang === "en" ? 100 : 60)
      const page = await locate(activePage)
      await at(2550); await mouse.move(page.left + 40, page.top + 26, 400)
      await at(3000); await mouse.click()
      await at(3100); await keyboard.type(text, lang === "en" ? 75 : 60)
      await at(4000); await mouse.move(page.left + page.width * .6, page.top + page.height * .6, 500)
    },
    async use({at, mouse, locate, button}) {
      // Continue from the point in the page where the edit take left the pointer.
      const page = await locate(activePage)
      await mouse.place(page.left + page.width * .6, page.top + page.height * .6)
      const explore = await tabTarget(locate, label("Explore"))
      await at(500); await mouse.move(explore.x, explore.y, 400)
      await at(950); await mouse.click()
      const collaborate = await tabTarget(locate, label("Collaborate"))
      await at(1250); await mouse.move(collaborate.x, collaborate.y, 400)
      await at(1700); await mouse.click()
      await at(1850)
      const forward = await button("Scroll tabs forward")
      await mouse.move(forward.x, forward.y, 400)
      await at(2300); await mouse.click()
      await at(2650)
      const tryIt = await tabTarget(locate, newTab)
      await mouse.move(tryIt.x, tryIt.y, 400)
      await at(3100); await mouse.click()
      await at(3350); await mouse.move(page.left + page.width * .6, page.top + page.height * .6, 550)
    },
  }
}
