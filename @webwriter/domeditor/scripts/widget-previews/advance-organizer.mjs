/** Edit: add the concept "Teachers" and relate it to WebWriter. Use: open the pages of two concepts from the map. */
/** Right-to-left languages mirror the document. Its scrollbar moves to the left, so the viewport grows by two pixels to keep the crop inside it. */
const rightToLeft = lang => { const locale = new Intl.Locale(lang); return (locale.getTextInfo?.() ?? locale.textInfo)?.direction === "rtl" }
const node = label => `element => element.dataset?.itemId && element.textContent.trim() === ${JSON.stringify(label)}`
const nodeId = id => `element => element.dataset?.itemId === ${JSON.stringify(id)}`
/** Translations of the pages' text in the snippet's own localization format: `<text>#1` → {lang: translation}. */
const pages = (lang, translations) => Object.fromEntries(Object.entries(translations).map(([text, translation]) => [`${text}#1`, {[lang]: translation}]))
/**
 * The snippet has no translations. `localization` covers the text of its pages; the concept and relation labels
 * live in the data block, which `markup` translates.
 */
const languages = {
  en: {concept: "Teachers", labels: {}},
  de: {
    concept: "Lehrkräfte",
    labels: {
      "Documents": "Dokumente", "Live sessions": "Live-Sitzungen", "Themes": "Designs", "Snippets": "Codeausschnitte", "Shared data": "Geteilte Daten",
      "authors": "erstellt", "offers": "bietet", "hosts": "veranstaltet", "styled by": "gestaltet durch", "reused in": "genutzt in", "collect": "sammeln",
    },
    localization: Object.fromEntries(Object.entries({
      "Concepts of WebWriter": "Konzepte von WebWriter",
      "WebWriter brings text, media, and interactive widgets together in HTML documents. This map introduces the ideas behind authoring and using those documents.": "WebWriter verbindet Text, Medien und interaktive Widgets in HTML-Dokumenten. Diese Übersicht stellt die Ideen vor, die hinter dem Erstellen und Nutzen dieser Dokumente stehen.",
      "Return to the map and open a concept to explore it. Follow the arrows to see how the concepts relate.": "Kehre zur Übersicht zurück und öffne ein Konzept, um es zu erkunden. Folge den Pfeilen, um zu sehen, wie die Konzepte zusammenhängen.",
      "Documents hold the learning content, and themes give it a consistent appearance.": "Dokumente enthalten die Lerninhalte, und Designs geben ihnen ein einheitliches Erscheinungsbild.",
      "Widgets add interaction, and snippets provide ready-made examples.": "Widgets ergänzen Interaktion, und Codeausschnitte liefern fertige Beispiele.",
      "Live sessions let participants use the content together, with shared data where a widget supports it.": "In Live-Sitzungen nutzen Teilnehmende die Inhalte gemeinsam, mit geteilten Daten, wo ein Widget das unterstützt.",
      "Documents": "Dokumente",
      "A WebWriter document combines ordinary HTML content, such as headings, paragraphs, lists, and images, with interactive widgets.": "Ein WebWriter-Dokument verbindet gewöhnliche HTML-Inhalte wie Überschriften, Absätze, Listen und Bilder mit interaktiven Widgets.",
      "Authors arrange and edit the content. Readers explore the resulting material and use the interactions that its widgets provide.": "Autorinnen und Autoren ordnen und bearbeiten die Inhalte. Lesende erkunden das entstandene Material und nutzen die Interaktionen seiner Widgets.",
      "Widgets add activities and visualizations to a document. Examples include quizzes, simulations, diagrams, and this advance organizer.": "Widgets ergänzen ein Dokument um Aktivitäten und Visualisierungen, zum Beispiel Quizze, Simulationen, Diagramme und diesen Advance Organizer.",
      "Each widget supplies its own controls. Authors configure it in edit mode; readers use the interactions offered in reading mode.": "Jedes Widget bringt eigene Bedienelemente mit. Autorinnen und Autoren richten es im Bearbeitungsmodus ein; Lesende nutzen seine Interaktionen im Lesemodus.",
      "Live sessions": "Live-Sitzungen",
      "A live session connects a host with participants who use a document. Widgets that support sessions can collect responses and let the host review them.": "Eine Live-Sitzung verbindet die Leitung mit Teilnehmenden, die ein Dokument nutzen. Widgets, die Sitzungen unterstützen, können Antworten sammeln und der Leitung zur Durchsicht zeigen.",
      "The available participant actions depend on the widget and the permissions chosen by the author or host.": "Welche Aktionen Teilnehmenden offenstehen, hängt vom Widget und von den Berechtigungen ab, die Autorin, Autor oder Leitung festlegen.",
      "Themes": "Designs",
      "A theme gives a document a consistent visual style through choices such as fonts and colors. Widgets that support theming can follow those choices too.": "Ein Design gibt einem Dokument mit Schriften, Farben und weiteren Vorgaben einen einheitlichen Stil. Widgets, die Designs unterstützen, können diesen Vorgaben ebenfalls folgen.",
      "The content stays the same when its presentation changes.": "Der Inhalt bleibt gleich, wenn sich seine Darstellung ändert.",
      "Snippets": "Codeausschnitte",
      "A snippet is a prepared piece of content that an author can insert into a document. It can contain a configured widget, example data, and supporting text.": "Ein Codeausschnitt ist ein vorbereiteter Inhalt, den Autorinnen und Autoren in ein Dokument einfügen können. Er kann ein eingerichtetes Widget, Beispieldaten und erläuternden Text enthalten.",
      "This concept map is a snippet. After inserting it, an author can rename concepts, move them, change relations, and edit these explanations.": "Diese Concept-Map ist ein Codeausschnitt. Nach dem Einfügen lassen sich Konzepte umbenennen und verschieben, Relationen ändern und diese Erklärungen bearbeiten.",
      "Shared data": "Geteilte Daten",
      "Widgets that support sharing can keep data for one participant, for a group, or for everyone in a session.": "Widgets, die das Teilen unterstützen, können Daten für eine Person, für eine Gruppe oder für alle in einer Sitzung speichern.",
      "Individual data lets participants work on their own responses.": "Mit individuellen Daten bearbeiten Teilnehmende ihre eigenen Antworten.",
      "Group data supports a shared activity within a group.": "Gruppendaten unterstützen eine gemeinsame Aktivität innerhalb einer Gruppe.",
      "Data shared with everyone supports a common result.": "Mit allen geteilte Daten ermöglichen ein gemeinsames Ergebnis.",
      "The available sharing choices depend on the widget.": "Welche Möglichkeiten zum Teilen es gibt, hängt vom Widget ab.",
    }).map(([text, de]) => [`${text}#1`, {de}])),
  },
  fr: {
    concept: "Enseignants",
    labels: {"Live sessions": "Sessions en direct", "Themes": "Thèmes", "Snippets": "Extraits de code", "Shared data": "Données partagées", "authors": "crée", "offers": "propose", "hosts": "accueille", "styled by": "mis en forme par", "reused in": "réutilisés dans", "collect": "collectent"},
    localization: pages("fr", {
      "Concepts of WebWriter": "Les concepts de WebWriter",
      "WebWriter brings text, media, and interactive widgets together in HTML documents. This map introduces the ideas behind authoring and using those documents.": "WebWriter réunit textes, médias et widgets interactifs dans des documents HTML. Cette carte présente les idées qui sous-tendent la création et l’utilisation de ces documents.",
      "Return to the map and open a concept to explore it. Follow the arrows to see how the concepts relate.": "Revenez à la carte et ouvrez un concept pour l’explorer. Suivez les flèches pour voir comment les concepts sont liés.",
      "Documents hold the learning content, and themes give it a consistent appearance.": "Les documents contiennent le contenu d’apprentissage, et les thèmes lui donnent une apparence cohérente.",
      "Widgets add interaction, and snippets provide ready-made examples.": "Les widgets ajoutent de l’interaction, et les extraits de code fournissent des exemples prêts à l’emploi.",
      "Live sessions let participants use the content together, with shared data where a widget supports it.": "Les sessions en direct permettent aux participants d’utiliser le contenu ensemble, avec des données partagées lorsqu’un widget le permet.",
      "A WebWriter document combines ordinary HTML content, such as headings, paragraphs, lists, and images, with interactive widgets.": "Un document WebWriter associe du contenu HTML ordinaire, comme des titres, des paragraphes, des listes et des images, à des widgets interactifs.",
      "Authors arrange and edit the content. Readers explore the resulting material and use the interactions that its widgets provide.": "Les auteurs organisent et modifient le contenu. Les lecteurs explorent le résultat et utilisent les interactions proposées par ses widgets.",
      "Widgets add activities and visualizations to a document. Examples include quizzes, simulations, diagrams, and this advance organizer.": "Les widgets ajoutent des activités et des visualisations à un document, par exemple des quiz, des simulations, des diagrammes et cet organisateur préalable.",
      "Each widget supplies its own controls. Authors configure it in edit mode; readers use the interactions offered in reading mode.": "Chaque widget fournit ses propres commandes. Les auteurs le configurent en mode édition\u00a0; les lecteurs utilisent ses interactions en mode lecture.",
      "Live sessions": "Sessions en direct",
      "A live session connects a host with participants who use a document. Widgets that support sessions can collect responses and let the host review them.": "Une session en direct relie un animateur à des participants qui utilisent un document. Les widgets compatibles peuvent recueillir des réponses et les présenter à l’animateur.",
      "The available participant actions depend on the widget and the permissions chosen by the author or host.": "Les actions possibles pour les participants dépendent du widget et des autorisations choisies par l’auteur ou l’animateur.",
      "Themes": "Thèmes",
      "A theme gives a document a consistent visual style through choices such as fonts and colors. Widgets that support theming can follow those choices too.": "Un thème donne à un document un style visuel cohérent grâce à des choix comme les polices et les couleurs. Les widgets compatibles peuvent aussi suivre ces choix.",
      "The content stays the same when its presentation changes.": "Le contenu reste le même lorsque sa présentation change.",
      "Snippets": "Extraits de code",
      "A snippet is a prepared piece of content that an author can insert into a document. It can contain a configured widget, example data, and supporting text.": "Un extrait de code est un contenu préparé qu’un auteur peut insérer dans un document. Il peut contenir un widget configuré, des données d’exemple et un texte d’accompagnement.",
      "This concept map is a snippet. After inserting it, an author can rename concepts, move them, change relations, and edit these explanations.": "Cette carte conceptuelle est un extrait de code. Après l’avoir insérée, un auteur peut renommer et déplacer les concepts, modifier les relations et adapter ces explications.",
      "Shared data": "Données partagées",
      "Widgets that support sharing can keep data for one participant, for a group, or for everyone in a session.": "Les widgets qui permettent le partage peuvent conserver des données pour un participant, pour un groupe ou pour tous les membres d’une session.",
      "Individual data lets participants work on their own responses.": "Les données individuelles permettent à chacun de travailler sur ses propres réponses.",
      "Group data supports a shared activity within a group.": "Les données de groupe soutiennent une activité commune au sein d’un groupe.",
      "Data shared with everyone supports a common result.": "Les données partagées avec tous servent un résultat commun.",
      "The available sharing choices depend on the widget.": "Les possibilités de partage dépendent du widget.",
    }),
  },
  nl: {
    concept: "Docenten",
    labels: {"Documents": "Documenten", "Live sessions": "Live sessies", "Themes": "Thema’s", "Shared data": "Gedeelde gegevens", "authors": "maakt", "offers": "biedt", "hosts": "host", "styled by": "vormgegeven door", "reused in": "gebruikt in", "collect": "verzamelen"},
    localization: pages("nl", {
      "Concepts of WebWriter": "Concepten van WebWriter",
      "WebWriter brings text, media, and interactive widgets together in HTML documents. This map introduces the ideas behind authoring and using those documents.": "WebWriter brengt tekst, media en interactieve widgets samen in HTML-documenten. Deze kaart introduceert de ideeën achter het maken en gebruiken van die documenten.",
      "Return to the map and open a concept to explore it. Follow the arrows to see how the concepts relate.": "Ga terug naar de kaart en open een concept om het te verkennen. Volg de pijlen om te zien hoe de concepten samenhangen.",
      "Documents hold the learning content, and themes give it a consistent appearance.": "Documenten bevatten de leerinhoud, en thema’s geven die een consistente uitstraling.",
      "Widgets add interaction, and snippets provide ready-made examples.": "Widgets voegen interactie toe, en snippets bieden kant-en-klare voorbeelden.",
      "Live sessions let participants use the content together, with shared data where a widget supports it.": "In live sessies gebruiken deelnemers de inhoud samen, met gedeelde gegevens waar een widget dat ondersteunt.",
      "Documents": "Documenten",
      "A WebWriter document combines ordinary HTML content, such as headings, paragraphs, lists, and images, with interactive widgets.": "Een WebWriter-document combineert gewone HTML-inhoud, zoals koppen, alinea’s, lijsten en afbeeldingen, met interactieve widgets.",
      "Authors arrange and edit the content. Readers explore the resulting material and use the interactions that its widgets provide.": "Auteurs ordenen en bewerken de inhoud. Lezers verkennen het resultaat en gebruiken de interacties die de widgets bieden.",
      "Widgets add activities and visualizations to a document. Examples include quizzes, simulations, diagrams, and this advance organizer.": "Widgets voegen activiteiten en visualisaties toe aan een document, bijvoorbeeld quizzen, simulaties, diagrammen en deze advance organizer.",
      "Each widget supplies its own controls. Authors configure it in edit mode; readers use the interactions offered in reading mode.": "Elke widget heeft zijn eigen bediening. Auteurs stellen hem in in de bewerkmodus; lezers gebruiken de interacties in de leesmodus.",
      "Live sessions": "Live sessies",
      "A live session connects a host with participants who use a document. Widgets that support sessions can collect responses and let the host review them.": "Een live sessie verbindt een host met deelnemers die een document gebruiken. Widgets die sessies ondersteunen, kunnen antwoorden verzamelen en die aan de host tonen.",
      "The available participant actions depend on the widget and the permissions chosen by the author or host.": "Welke acties deelnemers kunnen uitvoeren, hangt af van de widget en de rechten die de auteur of host kiest.",
      "Themes": "Thema’s",
      "A theme gives a document a consistent visual style through choices such as fonts and colors. Widgets that support theming can follow those choices too.": "Een thema geeft een document een consistente stijl via keuzes zoals lettertypen en kleuren. Widgets die thema’s ondersteunen, kunnen die keuzes ook volgen.",
      "The content stays the same when its presentation changes.": "De inhoud blijft gelijk wanneer de presentatie verandert.",
      "A snippet is a prepared piece of content that an author can insert into a document. It can contain a configured widget, example data, and supporting text.": "Een snippet is een voorbereid stuk inhoud dat een auteur in een document kan invoegen. Het kan een ingestelde widget, voorbeeldgegevens en begeleidende tekst bevatten.",
      "This concept map is a snippet. After inserting it, an author can rename concepts, move them, change relations, and edit these explanations.": "Deze conceptkaart is een snippet. Na het invoegen kan een auteur concepten hernoemen en verplaatsen, relaties wijzigen en deze uitleg bewerken.",
      "Shared data": "Gedeelde gegevens",
      "Widgets that support sharing can keep data for one participant, for a group, or for everyone in a session.": "Widgets die delen ondersteunen, kunnen gegevens bewaren voor één deelnemer, voor een groep of voor iedereen in een sessie.",
      "Individual data lets participants work on their own responses.": "Met individuele gegevens werken deelnemers aan hun eigen antwoorden.",
      "Group data supports a shared activity within a group.": "Groepsgegevens ondersteunen een gezamenlijke activiteit binnen een groep.",
      "Data shared with everyone supports a common result.": "Gegevens die met iedereen worden gedeeld, leiden tot een gemeenschappelijk resultaat.",
      "The available sharing choices depend on the widget.": "Welke deelopties er zijn, hangt af van de widget.",
    }),
  },
  es: {
    concept: "Docentes",
    labels: {"Documents": "Documentos", "Live sessions": "Sesiones en directo", "Themes": "Temas", "Snippets": "Fragmentos", "Shared data": "Datos compartidos", "authors": "crea", "offers": "ofrece", "hosts": "organiza", "styled by": "con estilo de", "reused in": "reutilizados en", "collect": "recogen"},
    localization: pages("es", {
      "Concepts of WebWriter": "Conceptos de WebWriter",
      "WebWriter brings text, media, and interactive widgets together in HTML documents. This map introduces the ideas behind authoring and using those documents.": "WebWriter reúne texto, medios y widgets interactivos en documentos HTML. Este mapa presenta las ideas que hay detrás de crear y usar esos documentos.",
      "Return to the map and open a concept to explore it. Follow the arrows to see how the concepts relate.": "Vuelve al mapa y abre un concepto para explorarlo. Sigue las flechas para ver cómo se relacionan los conceptos.",
      "Documents hold the learning content, and themes give it a consistent appearance.": "Los documentos contienen el contenido de aprendizaje, y los temas le dan un aspecto coherente.",
      "Widgets add interaction, and snippets provide ready-made examples.": "Los widgets añaden interacción, y los fragmentos ofrecen ejemplos listos para usar.",
      "Live sessions let participants use the content together, with shared data where a widget supports it.": "Las sesiones en directo permiten a los participantes usar el contenido juntos, con datos compartidos cuando un widget lo admite.",
      "Documents": "Documentos",
      "A WebWriter document combines ordinary HTML content, such as headings, paragraphs, lists, and images, with interactive widgets.": "Un documento de WebWriter combina contenido HTML habitual, como títulos, párrafos, listas e imágenes, con widgets interactivos.",
      "Authors arrange and edit the content. Readers explore the resulting material and use the interactions that its widgets provide.": "Los autores organizan y editan el contenido. Los lectores exploran el material resultante y usan las interacciones que ofrecen sus widgets.",
      "Widgets add activities and visualizations to a document. Examples include quizzes, simulations, diagrams, and this advance organizer.": "Los widgets añaden actividades y visualizaciones a un documento, por ejemplo cuestionarios, simulaciones, diagramas y este organizador previo.",
      "Each widget supplies its own controls. Authors configure it in edit mode; readers use the interactions offered in reading mode.": "Cada widget aporta sus propios controles. Los autores lo configuran en el modo de edición; los lectores usan sus interacciones en el modo de lectura.",
      "Live sessions": "Sesiones en directo",
      "A live session connects a host with participants who use a document. Widgets that support sessions can collect responses and let the host review them.": "Una sesión en directo conecta a quien la dirige con participantes que usan un documento. Los widgets compatibles pueden recoger respuestas y mostrarlas para su revisión.",
      "The available participant actions depend on the widget and the permissions chosen by the author or host.": "Las acciones disponibles para los participantes dependen del widget y de los permisos que elija el autor o quien dirige la sesión.",
      "Themes": "Temas",
      "A theme gives a document a consistent visual style through choices such as fonts and colors. Widgets that support theming can follow those choices too.": "Un tema da a un documento un estilo visual coherente mediante opciones como fuentes y colores. Los widgets compatibles también pueden seguir esas opciones.",
      "The content stays the same when its presentation changes.": "El contenido sigue siendo el mismo cuando cambia su presentación.",
      "Snippets": "Fragmentos",
      "A snippet is a prepared piece of content that an author can insert into a document. It can contain a configured widget, example data, and supporting text.": "Un fragmento es un contenido preparado que un autor puede insertar en un documento. Puede contener un widget configurado, datos de ejemplo y texto de apoyo.",
      "This concept map is a snippet. After inserting it, an author can rename concepts, move them, change relations, and edit these explanations.": "Este mapa conceptual es un fragmento. Después de insertarlo, un autor puede renombrar y mover conceptos, cambiar relaciones y editar estas explicaciones.",
      "Shared data": "Datos compartidos",
      "Widgets that support sharing can keep data for one participant, for a group, or for everyone in a session.": "Los widgets que admiten el uso compartido pueden guardar datos para un participante, para un grupo o para todos en una sesión.",
      "Individual data lets participants work on their own responses.": "Los datos individuales permiten que cada participante trabaje en sus propias respuestas.",
      "Group data supports a shared activity within a group.": "Los datos de grupo apoyan una actividad común dentro de un grupo.",
      "Data shared with everyone supports a common result.": "Los datos compartidos con todos favorecen un resultado común.",
      "The available sharing choices depend on the widget.": "Las opciones para compartir dependen del widget.",
    }),
  },
  pt: {
    concept: "Professores",
    labels: {"Documents": "Documentos", "Live sessions": "Sessões ao vivo", "Themes": "Temas", "Snippets": "Trechos de código", "Shared data": "Dados compartilhados", "authors": "cria", "offers": "oferece", "hosts": "hospeda", "styled by": "estilizados por", "reused in": "reutilizados em", "collect": "coletam"},
    localization: pages("pt", {
      "Concepts of WebWriter": "Conceitos do WebWriter",
      "WebWriter brings text, media, and interactive widgets together in HTML documents. This map introduces the ideas behind authoring and using those documents.": "O WebWriter reúne texto, mídias e widgets interativos em documentos HTML. Este mapa apresenta as ideias por trás da criação e do uso desses documentos.",
      "Return to the map and open a concept to explore it. Follow the arrows to see how the concepts relate.": "Volte ao mapa e abra um conceito para explorá-lo. Siga as setas para ver como os conceitos se relacionam.",
      "Documents hold the learning content, and themes give it a consistent appearance.": "Os documentos contêm o conteúdo de aprendizagem, e os temas dão a ele uma aparência consistente.",
      "Widgets add interaction, and snippets provide ready-made examples.": "Os widgets acrescentam interação, e os trechos de código oferecem exemplos prontos.",
      "Live sessions let participants use the content together, with shared data where a widget supports it.": "As sessões ao vivo permitem que os participantes usem o conteúdo juntos, com dados compartilhados quando um widget oferece suporte.",
      "Documents": "Documentos",
      "A WebWriter document combines ordinary HTML content, such as headings, paragraphs, lists, and images, with interactive widgets.": "Um documento do WebWriter combina conteúdo HTML comum, como títulos, parágrafos, listas e imagens, com widgets interativos.",
      "Authors arrange and edit the content. Readers explore the resulting material and use the interactions that its widgets provide.": "Os autores organizam e editam o conteúdo. Os leitores exploram o material resultante e usam as interações oferecidas pelos widgets.",
      "Widgets add activities and visualizations to a document. Examples include quizzes, simulations, diagrams, and this advance organizer.": "Os widgets acrescentam atividades e visualizações a um documento, por exemplo questionários, simulações, diagramas e este organizador prévio.",
      "Each widget supplies its own controls. Authors configure it in edit mode; readers use the interactions offered in reading mode.": "Cada widget traz seus próprios controles. Os autores o configuram no modo de edição; os leitores usam as interações no modo de leitura.",
      "Live sessions": "Sessões ao vivo",
      "A live session connects a host with participants who use a document. Widgets that support sessions can collect responses and let the host review them.": "Uma sessão ao vivo conecta um anfitrião a participantes que usam um documento. Widgets compatíveis podem coletar respostas e mostrá-las ao anfitrião.",
      "The available participant actions depend on the widget and the permissions chosen by the author or host.": "As ações disponíveis para os participantes dependem do widget e das permissões escolhidas pelo autor ou anfitrião.",
      "Themes": "Temas",
      "A theme gives a document a consistent visual style through choices such as fonts and colors. Widgets that support theming can follow those choices too.": "Um tema dá a um documento um estilo visual consistente por meio de escolhas como fontes e cores. Widgets compatíveis também podem seguir essas escolhas.",
      "The content stays the same when its presentation changes.": "O conteúdo continua o mesmo quando a apresentação muda.",
      "Snippets": "Trechos de código",
      "A snippet is a prepared piece of content that an author can insert into a document. It can contain a configured widget, example data, and supporting text.": "Um trecho de código é um conteúdo pronto que um autor pode inserir em um documento. Ele pode conter um widget configurado, dados de exemplo e texto de apoio.",
      "This concept map is a snippet. After inserting it, an author can rename concepts, move them, change relations, and edit these explanations.": "Este mapa conceitual é um trecho de código. Depois de inseri-lo, um autor pode renomear e mover conceitos, alterar relações e editar estas explicações.",
      "Shared data": "Dados compartilhados",
      "Widgets that support sharing can keep data for one participant, for a group, or for everyone in a session.": "Widgets que permitem compartilhamento podem guardar dados para um participante, para um grupo ou para todos em uma sessão.",
      "Individual data lets participants work on their own responses.": "Os dados individuais permitem que cada participante trabalhe nas próprias respostas.",
      "Group data supports a shared activity within a group.": "Os dados de grupo apoiam uma atividade comum dentro de um grupo.",
      "Data shared with everyone supports a common result.": "Os dados compartilhados com todos levam a um resultado comum.",
      "The available sharing choices depend on the widget.": "As opções de compartilhamento dependem do widget.",
    }),
  },
  it: {
    concept: "Docenti",
    labels: {"Documents": "Documenti", "Widgets": "Widget", "Live sessions": "Sessioni dal vivo", "Themes": "Temi", "Snippets": "Frammenti di codice", "Shared data": "Dati condivisi", "authors": "crea", "offers": "offre", "hosts": "ospita", "styled by": "stilizzati da", "reused in": "riusati in", "collect": "raccolgono"},
    localization: pages("it", {
      "Concepts of WebWriter": "Concetti di WebWriter",
      "WebWriter brings text, media, and interactive widgets together in HTML documents. This map introduces the ideas behind authoring and using those documents.": "WebWriter riunisce testo, contenuti multimediali e widget interattivi in documenti HTML. Questa mappa presenta le idee alla base della creazione e dell’uso di questi documenti.",
      "Return to the map and open a concept to explore it. Follow the arrows to see how the concepts relate.": "Torna alla mappa e apri un concetto per esplorarlo. Segui le frecce per vedere come sono collegati i concetti.",
      "Documents hold the learning content, and themes give it a consistent appearance.": "I documenti contengono i contenuti didattici e i temi danno loro un aspetto coerente.",
      "Widgets add interaction, and snippets provide ready-made examples.": "I widget aggiungono interazione e i frammenti di codice offrono esempi pronti all’uso.",
      "Live sessions let participants use the content together, with shared data where a widget supports it.": "Le sessioni dal vivo permettono ai partecipanti di usare insieme i contenuti, con dati condivisi quando un widget lo supporta.",
      "Documents": "Documenti",
      "A WebWriter document combines ordinary HTML content, such as headings, paragraphs, lists, and images, with interactive widgets.": "Un documento WebWriter combina normali contenuti HTML, come titoli, paragrafi, elenchi e immagini, con widget interattivi.",
      "Authors arrange and edit the content. Readers explore the resulting material and use the interactions that its widgets provide.": "Gli autori organizzano e modificano i contenuti. I lettori esplorano il materiale risultante e usano le interazioni offerte dai widget.",
      "Widgets add activities and visualizations to a document. Examples include quizzes, simulations, diagrams, and this advance organizer.": "I widget aggiungono attività e visualizzazioni a un documento, per esempio quiz, simulazioni, diagrammi e questo organizzatore anticipato.",
      "Each widget supplies its own controls. Authors configure it in edit mode; readers use the interactions offered in reading mode.": "Ogni widget fornisce i propri comandi. Gli autori lo configurano in modalità di modifica; i lettori usano le interazioni in modalità di lettura.",
      "Live sessions": "Sessioni dal vivo",
      "A live session connects a host with participants who use a document. Widgets that support sessions can collect responses and let the host review them.": "Una sessione dal vivo collega chi la conduce con i partecipanti che usano un documento. I widget compatibili possono raccogliere le risposte e mostrarle a chi conduce.",
      "The available participant actions depend on the widget and the permissions chosen by the author or host.": "Le azioni disponibili per i partecipanti dipendono dal widget e dai permessi scelti dall’autore o da chi conduce.",
      "Themes": "Temi",
      "A theme gives a document a consistent visual style through choices such as fonts and colors. Widgets that support theming can follow those choices too.": "Un tema dà a un documento uno stile visivo coerente attraverso scelte come caratteri e colori. Anche i widget compatibili possono seguire queste scelte.",
      "The content stays the same when its presentation changes.": "Il contenuto resta lo stesso quando cambia la sua presentazione.",
      "Snippets": "Frammenti di codice",
      "A snippet is a prepared piece of content that an author can insert into a document. It can contain a configured widget, example data, and supporting text.": "Un frammento di codice è un contenuto preparato che un autore può inserire in un documento. Può contenere un widget configurato, dati di esempio e testo di supporto.",
      "This concept map is a snippet. After inserting it, an author can rename concepts, move them, change relations, and edit these explanations.": "Questa mappa concettuale è un frammento di codice. Dopo averla inserita, un autore può rinominare e spostare i concetti, cambiare le relazioni e modificare queste spiegazioni.",
      "Shared data": "Dati condivisi",
      "Widgets that support sharing can keep data for one participant, for a group, or for everyone in a session.": "I widget che supportano la condivisione possono conservare dati per un partecipante, per un gruppo o per tutti in una sessione.",
      "Individual data lets participants work on their own responses.": "I dati individuali permettono a ciascuno di lavorare sulle proprie risposte.",
      "Group data supports a shared activity within a group.": "I dati di gruppo supportano un’attività comune all’interno di un gruppo.",
      "Data shared with everyone supports a common result.": "I dati condivisi con tutti favoriscono un risultato comune.",
      "The available sharing choices depend on the widget.": "Le possibilità di condivisione dipendono dal widget.",
      "Widgets": "Widget",
    }),
  },
  // Further languages translate the labels on the map and the two pages the use take opens; the rest is never in view.
  ru: {
    concept: "Учителя",
    labels: {"Documents": "Документы", "Widgets": "Виджеты", "Live sessions": "Живые сессии", "Themes": "Темы", "Snippets": "Фрагменты", "Shared data": "Общие данные", "authors": "создаёт", "offers": "предлагает", "hosts": "проводит", "styled by": "оформление", "reused in": "входят в", "collect": "собирают"},
    localization: pages("ru", {
      "Widgets": "Виджеты",
      "Widgets add activities and visualizations to a document. Examples include quizzes, simulations, diagrams, and this advance organizer.": "Виджеты добавляют в документ задания и визуализации, например тесты, симуляции, диаграммы и этот опережающий организатор.",
      "Each widget supplies its own controls. Authors configure it in edit mode; readers use the interactions offered in reading mode.": "У каждого виджета свои элементы управления. Авторы настраивают его в режиме редактирования, а читатели пользуются его интерактивными возможностями в режиме чтения.",
      "Documents": "Документы",
      "A WebWriter document combines ordinary HTML content, such as headings, paragraphs, lists, and images, with interactive widgets.": "Документ WebWriter объединяет обычное HTML-содержимое — заголовки, абзацы, списки и изображения — с интерактивными виджетами.",
      "Authors arrange and edit the content. Readers explore the resulting material and use the interactions that its widgets provide.": "Авторы упорядочивают и редактируют содержимое. Читатели изучают готовый материал и пользуются интерактивными возможностями его виджетов.",
    }),
  },
  pl: {
    concept: "Nauczyciele",
    labels: {"Documents": "Dokumenty", "Widgets": "Widżety", "Live sessions": "Sesje na żywo", "Themes": "Motywy", "Snippets": "Fragmenty", "Shared data": "Wspólne dane", "authors": "tworzy", "offers": "oferuje", "hosts": "prowadzi", "styled by": "styl z", "reused in": "używane w", "collect": "zbierają"},
    localization: pages("pl", {
      "Widgets": "Widżety",
      "Widgets add activities and visualizations to a document. Examples include quizzes, simulations, diagrams, and this advance organizer.": "Widżety dodają do dokumentu aktywności i wizualizacje, na przykład quizy, symulacje, diagramy i ten organizer wstępny.",
      "Each widget supplies its own controls. Authors configure it in edit mode; readers use the interactions offered in reading mode.": "Każdy widżet ma własne elementy sterujące. Autorzy konfigurują go w trybie edycji, a czytelnicy korzystają z jego interakcji w trybie czytania.",
      "Documents": "Dokumenty",
      "A WebWriter document combines ordinary HTML content, such as headings, paragraphs, lists, and images, with interactive widgets.": "Dokument WebWritera łączy zwykłe treści HTML, takie jak nagłówki, akapity, listy i obrazy, z interaktywnymi widżetami.",
      "Authors arrange and edit the content. Readers explore the resulting material and use the interactions that its widgets provide.": "Autorzy porządkują i edytują treść. Czytelnicy poznają gotowy materiał i korzystają z interakcji, które oferują jego widżety.",
    }),
  },
  tr: {
    concept: "Öğretmenler",
    labels: {"Documents": "Belgeler", "Widgets": "Widget'lar", "Live sessions": "Canlı oturumlar", "Themes": "Temalar", "Snippets": "Parçacıklar", "Shared data": "Paylaşılan veriler", "authors": "oluşturur", "offers": "sunar", "hosts": "düzenler", "styled by": "biçimlendirir", "reused in": "kullanılır", "collect": "toplar"},
    localization: pages("tr", {
      "Widgets": "Widget'lar",
      "Widgets add activities and visualizations to a document. Examples include quizzes, simulations, diagrams, and this advance organizer.": "Widget'lar bir belgeye etkinlikler ve görselleştirmeler ekler; örneğin testler, simülasyonlar, diyagramlar ve bu ön düzenleyici.",
      "Each widget supplies its own controls. Authors configure it in edit mode; readers use the interactions offered in reading mode.": "Her widget'ın kendi kontrolleri vardır. Yazarlar onu düzenleme modunda yapılandırır; okuyucular okuma modunda sunduğu etkileşimleri kullanır.",
      "Documents": "Belgeler",
      "A WebWriter document combines ordinary HTML content, such as headings, paragraphs, lists, and images, with interactive widgets.": "Bir WebWriter belgesi başlıklar, paragraflar, listeler ve görseller gibi sıradan HTML içeriğini etkileşimli widget'larla birleştirir.",
      "Authors arrange and edit the content. Readers explore the resulting material and use the interactions that its widgets provide.": "Yazarlar içeriği düzenler ve günceller. Okuyucular ortaya çıkan materyali keşfeder ve widget'larının sunduğu etkileşimleri kullanır.",
    }),
  },
  id: {
    concept: "Guru",
    labels: {"Documents": "Dokumen", "Widgets": "Widget", "Live sessions": "Sesi langsung", "Themes": "Tema", "Snippets": "Cuplikan", "Shared data": "Data bersama", "authors": "membuat", "offers": "menyediakan", "hosts": "menggelar", "styled by": "ditata oleh", "reused in": "dipakai di", "collect": "mengumpulkan"},
    localization: pages("id", {
      "Widgets": "Widget",
      "Widgets add activities and visualizations to a document. Examples include quizzes, simulations, diagrams, and this advance organizer.": "Widget menambahkan aktivitas dan visualisasi ke dokumen, misalnya kuis, simulasi, diagram, dan advance organizer ini.",
      "Each widget supplies its own controls. Authors configure it in edit mode; readers use the interactions offered in reading mode.": "Setiap widget memiliki kontrolnya sendiri. Penulis mengaturnya dalam mode edit; pembaca menggunakan interaksinya dalam mode baca.",
      "Documents": "Dokumen",
      "A WebWriter document combines ordinary HTML content, such as headings, paragraphs, lists, and images, with interactive widgets.": "Dokumen WebWriter menggabungkan konten HTML biasa, seperti judul, paragraf, daftar, dan gambar, dengan widget interaktif.",
      "Authors arrange and edit the content. Readers explore the resulting material and use the interactions that its widgets provide.": "Penulis menyusun dan mengedit konten. Pembaca menjelajahi materi yang dihasilkan dan menggunakan interaksi yang disediakan widgetnya.",
    }),
  },
  vi: {
    concept: "Giáo viên",
    labels: {"Documents": "Tài liệu", "Widgets": "Widget", "Live sessions": "Phiên trực tiếp", "Themes": "Chủ đề", "Snippets": "Đoạn mẫu", "Shared data": "Dữ liệu chung", "authors": "soạn", "offers": "cung cấp", "hosts": "tổ chức", "styled by": "định dạng", "reused in": "dùng lại", "collect": "thu thập"},
    localization: pages("vi", {
      "Widgets": "Widget",
      "Widgets add activities and visualizations to a document. Examples include quizzes, simulations, diagrams, and this advance organizer.": "Widget bổ sung hoạt động và hình ảnh trực quan cho tài liệu, ví dụ như câu đố, mô phỏng, sơ đồ và bản tổ chức trước này.",
      "Each widget supplies its own controls. Authors configure it in edit mode; readers use the interactions offered in reading mode.": "Mỗi widget có các điều khiển riêng. Tác giả thiết lập nó ở chế độ chỉnh sửa; người đọc dùng các tương tác ở chế độ đọc.",
      "Documents": "Tài liệu",
      "A WebWriter document combines ordinary HTML content, such as headings, paragraphs, lists, and images, with interactive widgets.": "Một tài liệu WebWriter kết hợp nội dung HTML thông thường như tiêu đề, đoạn văn, danh sách và hình ảnh với các widget tương tác.",
      "Authors arrange and edit the content. Readers explore the resulting material and use the interactions that its widgets provide.": "Tác giả sắp xếp và chỉnh sửa nội dung. Người đọc khám phá tài liệu hoàn chỉnh và sử dụng các tương tác mà widget cung cấp.",
    }),
  },
  zh: {
    concept: "教师",
    labels: {"Documents": "文档", "Widgets": "小组件", "Live sessions": "实时课堂", "Themes": "主题", "Snippets": "代码片段", "Shared data": "共享数据", "authors": "编写", "offers": "提供", "hosts": "主持", "styled by": "样式", "reused in": "复用于", "collect": "收集"},
    localization: pages("zh", {
      "Widgets": "小组件",
      "Widgets add activities and visualizations to a document. Examples include quizzes, simulations, diagrams, and this advance organizer.": "小组件为文档添加活动和可视化内容，例如测验、模拟、图表以及这个先行组织者。",
      "Each widget supplies its own controls. Authors configure it in edit mode; readers use the interactions offered in reading mode.": "每个小组件都有自己的控件。作者在编辑模式下配置它；读者在阅读模式下使用它提供的交互。",
      "Documents": "文档",
      "A WebWriter document combines ordinary HTML content, such as headings, paragraphs, lists, and images, with interactive widgets.": "WebWriter 文档将标题、段落、列表和图片等普通 HTML 内容与交互式小组件结合在一起。",
      "Authors arrange and edit the content. Readers explore the resulting material and use the interactions that its widgets provide.": "作者编排和编辑内容。读者浏览最终的材料，并使用其中小组件提供的交互。",
    }),
  },
  ja: {
    concept: "教員",
    labels: {"Documents": "文書", "Widgets": "ウィジェット", "Live sessions": "ライブセッション", "Themes": "テーマ", "Snippets": "スニペット", "Shared data": "共有データ", "authors": "作成", "offers": "提供", "hosts": "開催", "styled by": "スタイル", "reused in": "再利用", "collect": "収集"},
    localization: pages("ja", {
      "Widgets": "ウィジェット",
      "Widgets add activities and visualizations to a document. Examples include quizzes, simulations, diagrams, and this advance organizer.": "ウィジェットは、クイズ、シミュレーション、図、そしてこの先行オーガナイザーのような活動や視覚化を文書に加えます。",
      "Each widget supplies its own controls. Authors configure it in edit mode; readers use the interactions offered in reading mode.": "各ウィジェットには独自の操作部があります。作成者は編集モードで設定し、読者は閲覧モードでそのインタラクションを使います。",
      "Documents": "文書",
      "A WebWriter document combines ordinary HTML content, such as headings, paragraphs, lists, and images, with interactive widgets.": "WebWriter の文書は、見出し、段落、リスト、画像などの通常の HTML コンテンツと、インタラクティブなウィジェットを組み合わせたものです。",
      "Authors arrange and edit the content. Readers explore the resulting material and use the interactions that its widgets provide.": "作成者は内容を配置して編集します。読者は完成した教材を探究し、ウィジェットが提供するインタラクションを使います。",
    }),
  },
  ko: {
    concept: "교사",
    labels: {"Documents": "문서", "Widgets": "위젯", "Live sessions": "라이브 세션", "Themes": "테마", "Snippets": "스니펫", "Shared data": "공유 데이터", "authors": "작성", "offers": "제공", "hosts": "진행", "styled by": "스타일", "reused in": "재사용", "collect": "수집"},
    localization: pages("ko", {
      "Widgets": "위젯",
      "Widgets add activities and visualizations to a document. Examples include quizzes, simulations, diagrams, and this advance organizer.": "위젯은 퀴즈, 시뮬레이션, 다이어그램, 그리고 이 선행 조직자처럼 문서에 활동과 시각화를 더해 줍니다.",
      "Each widget supplies its own controls. Authors configure it in edit mode; readers use the interactions offered in reading mode.": "각 위젯에는 고유한 컨트롤이 있습니다. 작성자는 편집 모드에서 설정하고, 독자는 읽기 모드에서 상호작용을 사용합니다.",
      "Documents": "문서",
      "A WebWriter document combines ordinary HTML content, such as headings, paragraphs, lists, and images, with interactive widgets.": "WebWriter 문서는 제목, 단락, 목록, 이미지 같은 일반 HTML 콘텐츠와 인터랙티브 위젯을 결합합니다.",
      "Authors arrange and edit the content. Readers explore the resulting material and use the interactions that its widgets provide.": "작성자는 콘텐츠를 배치하고 편집합니다. 독자는 완성된 자료를 탐구하고 위젯이 제공하는 상호작용을 사용합니다.",
    }),
  },
  sw: {
    concept: "Walimu",
    labels: {"Documents": "Hati", "Widgets": "Wijeti", "Live sessions": "Vipindi mubashara", "Themes": "Mandhari", "Snippets": "Vijisehemu", "Shared data": "Data ya pamoja", "authors": "huandika", "offers": "hutoa", "hosts": "huendesha", "styled by": "mtindo wa", "reused in": "hutumika", "collect": "hukusanya"},
    localization: pages("sw", {
      "Widgets": "Wijeti",
      "Widgets add activities and visualizations to a document. Examples include quizzes, simulations, diagrams, and this advance organizer.": "Wijeti huongeza shughuli na taswira kwenye hati, kwa mfano maswali, uigaji, michoro na kipanga-awali hiki.",
      "Each widget supplies its own controls. Authors configure it in edit mode; readers use the interactions offered in reading mode.": "Kila wijeti ina vidhibiti vyake. Waandishi huiweka katika hali ya kuhariri; wasomaji hutumia mwingiliano wake katika hali ya kusoma.",
      "Documents": "Hati",
      "A WebWriter document combines ordinary HTML content, such as headings, paragraphs, lists, and images, with interactive widgets.": "Hati ya WebWriter huunganisha maudhui ya kawaida ya HTML, kama vichwa, aya, orodha na picha, na wijeti shirikishi.",
      "Authors arrange and edit the content. Readers explore the resulting material and use the interactions that its widgets provide.": "Waandishi hupanga na kuhariri maudhui. Wasomaji huchunguza nyenzo iliyokamilika na kutumia mwingiliano unaotolewa na wijeti zake.",
    }),
  },
  jv: {
    concept: "Guru",
    labels: {"Documents": "Dokumen", "Widgets": "Widget", "Live sessions": "Sesi langsung", "Themes": "Téma", "Snippets": "Cuplikan", "Shared data": "Data bareng", "authors": "nggawé", "offers": "nyedhiyani", "hosts": "nganakaké", "styled by": "ditata", "reused in": "dienggo ing", "collect": "nglumpukaké"},
    localization: pages("jv", {
      "Widgets": "Widget",
      "Widgets add activities and visualizations to a document. Examples include quizzes, simulations, diagrams, and this advance organizer.": "Widget nambahi kagiyatan lan visualisasi ing dokumen, contoné kuis, simulasi, diagram, lan advance organizer iki.",
      "Each widget supplies its own controls. Authors configure it in edit mode; readers use the interactions offered in reading mode.": "Saben widget duwé kontrol dhéwé. Panulis nyetel ing mode sunting; pamaca nggunakaké interaksiné ing mode maca.",
      "Documents": "Dokumen",
      "A WebWriter document combines ordinary HTML content, such as headings, paragraphs, lists, and images, with interactive widgets.": "Dokumen WebWriter nggabungaké isi HTML biasa, kayata irah-irahan, paragraf, dhaptar, lan gambar, karo widget interaktif.",
      "Authors arrange and edit the content. Readers explore the resulting material and use the interactions that its widgets provide.": "Panulis nata lan nyunting isi. Pamaca njelajahi bahan sing wis dadi lan nggunakaké interaksi sing disedhiyakaké widgeté.",
    }),
  },
  ar: {
    concept: "المعلمون",
    labels: {"Documents": "المستندات", "Widgets": "الأدوات", "Live sessions": "الجلسات المباشرة", "Themes": "السمات", "Snippets": "المقتطفات", "Shared data": "البيانات المشتركة", "authors": "يُنشئ", "offers": "يقدّم", "hosts": "يستضيف", "styled by": "تنسيق", "reused in": "تُستخدم في", "collect": "تجمع"},
    localization: pages("ar", {
      "Widgets": "الأدوات",
      "Widgets add activities and visualizations to a document. Examples include quizzes, simulations, diagrams, and this advance organizer.": "تضيف الأدوات التفاعلية إلى المستند أنشطة وتصورات مرئية، مثل الاختبارات القصيرة والمحاكاة والمخططات وهذا المنظِّم المتقدّم.",
      "Each widget supplies its own controls. Authors configure it in edit mode; readers use the interactions offered in reading mode.": "لكل أداة عناصر تحكم خاصة بها. يضبطها المؤلفون في وضع التحرير، ويستخدم القرّاء تفاعلاتها في وضع القراءة.",
      "Documents": "المستندات",
      "A WebWriter document combines ordinary HTML content, such as headings, paragraphs, lists, and images, with interactive widgets.": "يجمع مستند WebWriter بين محتوى HTML العادي، مثل العناوين والفقرات والقوائم والصور، والأدوات التفاعلية.",
      "Authors arrange and edit the content. Readers explore the resulting material and use the interactions that its widgets provide.": "يرتّب المؤلفون المحتوى ويحرّرونه. ويستكشف القرّاء المادة الناتجة ويستخدمون التفاعلات التي توفّرها أدواتها.",
    }),
  },
  fa: {
    concept: "معلمان",
    labels: {"Documents": "سندها", "Widgets": "ابزارک‌ها", "Live sessions": "جلسه‌های زنده", "Themes": "پوسته‌ها", "Snippets": "قطعه‌ها", "Shared data": "داده‌های مشترک", "authors": "می‌سازد", "offers": "ارائه می‌دهد", "hosts": "برگزار می‌کند", "styled by": "سبک", "reused in": "کاربرد در", "collect": "گردآوری"},
    localization: pages("fa", {
      "Widgets": "ابزارک‌ها",
      "Widgets add activities and visualizations to a document. Examples include quizzes, simulations, diagrams, and this advance organizer.": "ابزارک‌ها فعالیت‌ها و نمایش‌های بصری را به سند اضافه می‌کنند؛ مانند آزمونک‌ها، شبیه‌سازی‌ها، نمودارها و همین سازمان‌دهندهٔ پیشین.",
      "Each widget supplies its own controls. Authors configure it in edit mode; readers use the interactions offered in reading mode.": "هر ابزارک کنترل‌های خودش را دارد. نویسندگان آن را در حالت ویرایش تنظیم می‌کنند و خوانندگان در حالت خواندن از تعامل‌هایش استفاده می‌کنند.",
      "Documents": "سندها",
      "A WebWriter document combines ordinary HTML content, such as headings, paragraphs, lists, and images, with interactive widgets.": "سند WebWriter محتوای معمول HTML مانند عنوان‌ها، بندها، فهرست‌ها و تصویرها را با ابزارک‌های تعاملی ترکیب می‌کند.",
      "Authors arrange and edit the content. Readers explore the resulting material and use the interactions that its widgets provide.": "نویسندگان محتوا را می‌چینند و ویرایش می‌کنند. خوانندگان مطالب نهایی را کاوش می‌کنند و از تعامل‌هایی که ابزارک‌های آن فراهم می‌کنند استفاده می‌کنند.",
    }),
  },
  ur: {
    concept: "اساتذہ",
    labels: {"Documents": "دستاویزات", "Widgets": "ویجیٹس", "Live sessions": "لائیو سیشنز", "Themes": "تھیمز", "Snippets": "ٹکڑے", "Shared data": "مشترکہ ڈیٹا", "authors": "بناتا ہے", "offers": "پیش کرتا ہے", "hosts": "میزبانی", "styled by": "انداز", "reused in": "دوبارہ استعمال", "collect": "جمع کرتے ہیں"},
    localization: pages("ur", {
      "Widgets": "ویجیٹس",
      "Widgets add activities and visualizations to a document. Examples include quizzes, simulations, diagrams, and this advance organizer.": "ویجیٹ دستاویز میں سرگرمیاں اور بصری نمائندگیاں شامل کرتے ہیں، مثلاً کوئز، سمولیشنز، خاکے اور یہ پیشگی منتظم۔",
      "Each widget supplies its own controls. Authors configure it in edit mode; readers use the interactions offered in reading mode.": "ہر ویجیٹ کے اپنے کنٹرول ہوتے ہیں۔ مصنفین اسے ترمیمی موڈ میں ترتیب دیتے ہیں اور قارئین مطالعے کے موڈ میں اس کی تعاملات استعمال کرتے ہیں۔",
      "Documents": "دستاویزات",
      "A WebWriter document combines ordinary HTML content, such as headings, paragraphs, lists, and images, with interactive widgets.": "WebWriter کی دستاویز عام HTML مواد، جیسے سرخیاں، پیراگراف، فہرستیں اور تصاویر، کو تعاملی ویجیٹس کے ساتھ ملاتی ہے۔",
      "Authors arrange and edit the content. Readers explore the resulting material and use the interactions that its widgets provide.": "مصنفین مواد کو ترتیب دیتے اور اس میں ترمیم کرتے ہیں۔ قارئین تیار مواد کو دریافت کرتے ہیں اور اس کے ویجیٹس کی فراہم کردہ تعاملات استعمال کرتے ہیں۔",
    }),
  },
  hi: {
    concept: "शिक्षक",
    labels: {"Documents": "दस्तावेज़", "Widgets": "विजेट", "Live sessions": "लाइव सत्र", "Themes": "थीम", "Snippets": "स्निपेट", "Shared data": "साझा डेटा", "authors": "बनाता है", "offers": "देता है", "hosts": "चलाता है", "styled by": "शैली", "reused in": "पुनः उपयोग", "collect": "जुटाते हैं"},
    localization: pages("hi", {
      "Widgets": "विजेट",
      "Widgets add activities and visualizations to a document. Examples include quizzes, simulations, diagrams, and this advance organizer.": "विजेट दस्तावेज़ में गतिविधियाँ और दृश्य जोड़ते हैं, जैसे क्विज़, सिमुलेशन, आरेख और यह अग्रिम संगठक।",
      "Each widget supplies its own controls. Authors configure it in edit mode; readers use the interactions offered in reading mode.": "हर विजेट के अपने नियंत्रण होते हैं। लेखक उसे संपादन मोड में सेट करते हैं; पाठक पठन मोड में उसकी इंटरैक्शन का उपयोग करते हैं।",
      "Documents": "दस्तावेज़",
      "A WebWriter document combines ordinary HTML content, such as headings, paragraphs, lists, and images, with interactive widgets.": "WebWriter दस्तावेज़ शीर्षक, अनुच्छेद, सूचियाँ और चित्र जैसी सामान्य HTML सामग्री को इंटरैक्टिव विजेट के साथ जोड़ता है।",
      "Authors arrange and edit the content. Readers explore the resulting material and use the interactions that its widgets provide.": "लेखक सामग्री को व्यवस्थित और संपादित करते हैं। पाठक तैयार सामग्री को खोजते हैं और उसके विजेट द्वारा दी गई इंटरैक्शन का उपयोग करते हैं।",
    }),
  },
  bn: {
    concept: "শিক্ষক",
    labels: {"Documents": "নথি", "Widgets": "উইজেট", "Live sessions": "লাইভ সেশন", "Themes": "থিম", "Snippets": "স্নিপেট", "Shared data": "শেয়ার করা ডেটা", "authors": "তৈরি করে", "offers": "দেয়", "hosts": "পরিচালনা", "styled by": "শৈলী", "reused in": "পুনর্ব্যবহার", "collect": "সংগ্রহ করে"},
    localization: pages("bn", {
      "Widgets": "উইজেট",
      "Widgets add activities and visualizations to a document. Examples include quizzes, simulations, diagrams, and this advance organizer.": "উইজেট নথিতে কার্যক্রম ও দৃশ্যায়ন যোগ করে, যেমন কুইজ, সিমুলেশন, চিত্র এবং এই অগ্রিম সংগঠক।",
      "Each widget supplies its own controls. Authors configure it in edit mode; readers use the interactions offered in reading mode.": "প্রতিটি উইজেটের নিজস্ব নিয়ন্ত্রণ আছে। লেখকেরা সম্পাদনা মোডে এটি সাজান; পাঠকেরা পাঠ মোডে এর মিথস্ক্রিয়া ব্যবহার করেন।",
      "Documents": "নথি",
      "A WebWriter document combines ordinary HTML content, such as headings, paragraphs, lists, and images, with interactive widgets.": "একটি WebWriter নথি শিরোনাম, অনুচ্ছেদ, তালিকা ও ছবির মতো সাধারণ HTML বিষয়বস্তুর সঙ্গে ইন্টারঅ্যাকটিভ উইজেট যুক্ত করে।",
      "Authors arrange and edit the content. Readers explore the resulting material and use the interactions that its widgets provide.": "লেখকেরা বিষয়বস্তু সাজান ও সম্পাদনা করেন। পাঠকেরা তৈরি উপকরণ অন্বেষণ করেন এবং এর উইজেটগুলোর দেওয়া মিথস্ক্রিয়া ব্যবহার করেন।",
    }),
  },
  mr: {
    concept: "शिक्षक",
    labels: {"Documents": "दस्तऐवज", "Widgets": "विजेट", "Live sessions": "थेट सत्रे", "Themes": "थीम", "Snippets": "स्निपेट", "Shared data": "सामायिक डेटा", "authors": "तयार करतो", "offers": "देतो", "hosts": "आयोजित", "styled by": "शैली", "reused in": "पुनर्वापर", "collect": "गोळा करतात"},
    localization: pages("mr", {
      "Widgets": "विजेट",
      "Widgets add activities and visualizations to a document. Examples include quizzes, simulations, diagrams, and this advance organizer.": "विजेट दस्तऐवजात कृती आणि दृश्यरूपे जोडतात, उदाहरणार्थ प्रश्नमंजुषा, सिम्युलेशन, आकृत्या आणि हा पूर्वसंघटक.",
      "Each widget supplies its own controls. Authors configure it in edit mode; readers use the interactions offered in reading mode.": "प्रत्येक विजेटची स्वतःची नियंत्रणे असतात. लेखक ते संपादन मोडमध्ये सेट करतात; वाचक वाचन मोडमध्ये त्याच्या परस्परसंवादांचा वापर करतात.",
      "Documents": "दस्तऐवज",
      "A WebWriter document combines ordinary HTML content, such as headings, paragraphs, lists, and images, with interactive widgets.": "WebWriter दस्तऐवज शीर्षके, परिच्छेद, याद्या आणि चित्रे यांसारखा सामान्य HTML मजकूर परस्परसंवादी विजेटसोबत जोडतो.",
      "Authors arrange and edit the content. Readers explore the resulting material and use the interactions that its widgets provide.": "लेखक मजकूर मांडतात आणि संपादित करतात. वाचक तयार साहित्याचा शोध घेतात आणि त्याच्या विजेटनी दिलेल्या परस्परसंवादांचा वापर करतात.",
    }),
  },
  te: {
    concept: "ఉపాధ్యాయులు",
    labels: {"Documents": "పత్రాలు", "Widgets": "విడ్జెట్‌లు", "Live sessions": "లైవ్ సెషన్‌లు", "Themes": "థీమ్‌లు", "Snippets": "స్నిప్పెట్‌లు", "Shared data": "పంచుకున్న డేటా", "authors": "రూపొందిస్తుంది", "offers": "అందిస్తుంది", "hosts": "నిర్వహిస్తుంది", "styled by": "శైలి", "reused in": "పునర్వినియోగం", "collect": "సేకరిస్తాయి"},
    localization: pages("te", {
      "Widgets": "విడ్జెట్‌లు",
      "Widgets add activities and visualizations to a document. Examples include quizzes, simulations, diagrams, and this advance organizer.": "విడ్జెట్‌లు పత్రానికి కార్యకలాపాలు, దృశ్యీకరణలు జోడిస్తాయి; ఉదాహరణకు క్విజ్‌లు, అనుకరణలు, రేఖాచిత్రాలు, ఈ ముందస్తు నిర్వాహకం.",
      "Each widget supplies its own controls. Authors configure it in edit mode; readers use the interactions offered in reading mode.": "ప్రతి విడ్జెట్‌కు దాని సొంత నియంత్రణలు ఉంటాయి. రచయితలు దాన్ని సవరణ మోడ్‌లో అమర్చుతారు; పాఠకులు పఠన మోడ్‌లో దాని పరస్పర చర్యలను ఉపయోగిస్తారు.",
      "Documents": "పత్రాలు",
      "A WebWriter document combines ordinary HTML content, such as headings, paragraphs, lists, and images, with interactive widgets.": "WebWriter పత్రం శీర్షికలు, పేరాలు, జాబితాలు, చిత్రాలు వంటి సాధారణ HTML విషయాన్ని ఇంటరాక్టివ్ విడ్జెట్‌లతో కలుపుతుంది.",
      "Authors arrange and edit the content. Readers explore the resulting material and use the interactions that its widgets provide.": "రచయితలు విషయాన్ని అమర్చి సవరిస్తారు. పాఠకులు తయారైన సామగ్రిని అన్వేషించి, దాని విడ్జెట్‌లు అందించే పరస్పర చర్యలను ఉపయోగిస్తారు.",
    }),
  },
  ta: {
    concept: "ஆசிரியர்கள்",
    labels: {"Documents": "ஆவணங்கள்", "Widgets": "விட்ஜெட்கள்", "Live sessions": "நேரலை அமர்வுகள்", "Themes": "தீம்கள்", "Snippets": "துணுக்குகள்", "Shared data": "பகிர்ந்த தரவு", "authors": "உருவாக்கும்", "offers": "வழங்கும்", "hosts": "நடத்தும்", "styled by": "பாணி", "reused in": "மறுபயன்பாடு", "collect": "சேகரிக்கும்"},
    localization: pages("ta", {
      "Widgets": "விட்ஜெட்கள்",
      "Widgets add activities and visualizations to a document. Examples include quizzes, simulations, diagrams, and this advance organizer.": "விட்ஜெட்கள் ஆவணத்தில் செயல்பாடுகளையும் காட்சிப்படுத்தல்களையும் சேர்க்கின்றன; எடுத்துக்காட்டாக வினாடி வினாக்கள், உருவகப்படுத்தல்கள், வரைபடங்கள் மற்றும் இந்த முன்கூட்டிய ஒழுங்கமைப்பான்.",
      "Each widget supplies its own controls. Authors configure it in edit mode; readers use the interactions offered in reading mode.": "ஒவ்வொரு விட்ஜெட்டுக்கும் அதற்கான கட்டுப்பாடுகள் உள்ளன. படைப்பாளர்கள் அதைத் திருத்தும் பயன்முறையில் அமைக்கிறார்கள்; வாசகர்கள் வாசிப்புப் பயன்முறையில் அதன் ஊடாடல்களைப் பயன்படுத்துகிறார்கள்.",
      "Documents": "ஆவணங்கள்",
      "A WebWriter document combines ordinary HTML content, such as headings, paragraphs, lists, and images, with interactive widgets.": "WebWriter ஆவணம் தலைப்புகள், பத்திகள், பட்டியல்கள், படங்கள் போன்ற சாதாரண HTML உள்ளடக்கத்தை ஊடாடும் விட்ஜெட்களுடன் இணைக்கிறது.",
      "Authors arrange and edit the content. Readers explore the resulting material and use the interactions that its widgets provide.": "படைப்பாளர்கள் உள்ளடக்கத்தை ஒழுங்கமைத்துத் திருத்துகிறார்கள். வாசகர்கள் உருவான பொருளை ஆராய்ந்து, அதன் விட்ஜெட்கள் வழங்கும் ஊடாடல்களைப் பயன்படுத்துகிறார்கள்.",
    }),
  },
  th: {
    concept: "ครู",
    labels: {"Documents": "เอกสาร", "Widgets": "วิดเจ็ต", "Live sessions": "เซสชันสด", "Themes": "ธีม", "Snippets": "สนิปเป็ต", "Shared data": "ข้อมูลที่แชร์", "authors": "สร้าง", "offers": "มี", "hosts": "จัด", "styled by": "จัดรูปแบบ", "reused in": "ใช้ซ้ำใน", "collect": "รวบรวม"},
    localization: pages("th", {
      "Widgets": "วิดเจ็ต",
      "Widgets add activities and visualizations to a document. Examples include quizzes, simulations, diagrams, and this advance organizer.": "วิดเจ็ตเพิ่มกิจกรรมและภาพแสดงข้อมูลลงในเอกสาร เช่น แบบทดสอบ การจำลอง แผนภาพ และผังมโนทัศน์ล่วงหน้านี้",
      "Each widget supplies its own controls. Authors configure it in edit mode; readers use the interactions offered in reading mode.": "วิดเจ็ตแต่ละตัวมีตัวควบคุมของตัวเอง ผู้เขียนตั้งค่าในโหมดแก้ไข ส่วนผู้อ่านใช้การโต้ตอบในโหมดอ่าน",
      "Documents": "เอกสาร",
      "A WebWriter document combines ordinary HTML content, such as headings, paragraphs, lists, and images, with interactive widgets.": "เอกสาร WebWriter รวมเนื้อหา HTML ทั่วไป เช่น หัวข้อ ย่อหน้า รายการ และรูปภาพ เข้ากับวิดเจ็ตแบบโต้ตอบ",
      "Authors arrange and edit the content. Readers explore the resulting material and use the interactions that its widgets provide.": "ผู้เขียนจัดวางและแก้ไขเนื้อหา ผู้อ่านสำรวจสื่อที่ได้และใช้การโต้ตอบที่วิดเจ็ตมีให้",
    }),
  },
}
const anchor = (side, test) => `element => element.localName === "circle" && element.dataset.anchorPosition === "${side}" && (${test})(element.closest("[data-anchor-node-id]")?.dataset.anchorNodeId)`
const tooltipButton = label => `element => element.localName === "sl-button" && element.closest("sl-tooltip")?.content?.startsWith(${JSON.stringify(label)})`
const canvas = `element => element.getAttribute("part") === "canvas"`
const scale = `(() => { const find = root => { for(const element of root.querySelectorAll("*")) { if(element.matches("g.viewport")) return element; const found = element.shadowRoot && find(element.shadowRoot); if(found) return found } }; return Number(/scale\\(([\\d.]+)\\)/.exec(find(document)?.getAttribute("transform"))?.[1] ?? 0) })()`
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
/** Where the edit take leaves the pointer, relative to the crop, so the use take continues there. */
let handoff

/** Zooms in until labels are legible, then pans so WebWriter sits right of the free space for a new concept. */
async function frameMap({mouse, locate, evaluate}) {
  // The zoom-in button follows the zoom level; Dutch labels both zoom buttons "Uitzoomen".
  const zoomIn = await locate(`element => element.localName === "sl-icon-button" && !!element.parentElement?.previousElementSibling?.classList.contains("zoom-level")`)
  for(let attempt = 0; attempt < 5 && await evaluate(scale) < .7; attempt++) {
    await mouse.clickAt(zoomIn)
    await sleep(600)
  }
  const area = await locate(canvas)
  await mouse.move(area.x, area.top + area.height * .75, 200)
  await sleep(800)
  for(let attempt = 0; attempt < 3; attempt++) {
    const root = await locate(node("WebWriter"))
    const dx = Math.round(root.x - (area.left + area.width * .72)), dy = Math.round(root.y - (area.top + 85))
    if(Math.abs(dx) < 3 && Math.abs(dy) < 3) break
    await mouse.wheel(dx, dy)
    await sleep(500)
  }
  // Rest between the concept columns, away from anchors, so the zoom button's tooltip closes.
  await mouse.move(area.left + area.width * .42, area.top + area.height - 14, 200)
  await sleep(700)
}

export default ({lang}) => {
  const {concept, labels, localization} = languages[lang] ?? languages.en
  return {
    package: "@webwriter/advance-organizer", version: "2.0.0", snippet: "snippets/concepts-of-webwriter.html", tag: "webwriter-advance-organizer",
    localization,
    // The snippet sets lang="en" on the widget, which would keep its controls English.
    markup: html => html.replace(/("text":\s*")([^"]*)"/g, (_, start, label) => `${start}${labels[label] ?? label}"`)
      .replace(/(<webwriter-advance-organizer\b[^>]*\blang=")en"/, `$1${lang}"${rightToLeft(lang) ? ' dir="rtl"' : ""}`),
    // A lower canvas keeps the widget square while a selected concept adds a second toolbar row in the editor.
    // In reading mode the canvas fills the widget's own height instead.
    width: rightToLeft(lang) ? 432 : 430, style: `webwriter-advance-organizer::part(canvas) {height: 274px}${rightToLeft(lang) ? " :root {direction: rtl}" : ""}`,
    crop: widget => ({x: widget.x, y: widget.y, width: widget.width, height: 362}),
    prepareEdit: frameMap,
    async edit({at, mouse, keyboard, locate, clip, t}) {
      const area = await locate(canvas), root = await locate(node("WebWriter"))
      const spot = {x: area.left + 66, y: root.y}
      await at(400); await mouse.move(spot.x, spot.y, 450)
      await at(900); await mouse.doubleClick()
      await at(1150)
      const added = await locate(node(t("New concept")))
      await mouse.move(added.x, added.y, 200)
      await at(1450); await mouse.doubleClick()
      await at(1600); await keyboard.type(concept, 75)
      await at(2300); await keyboard.press("Enter")
      await at(2400)
      const relation = await locate(tooltipButton(t("Add relation")))
      await mouse.move(relation.x, relation.y, 400)
      await at(2850); await mouse.click()
      await at(3000)
      const from = await locate(anchor("right", `id => id && !${JSON.stringify(["webwriter", "documents", "widgets", "live-sessions", "themes", "snippets", "shared-data"])}.includes(id)`))
      await mouse.move(from.x, from.y, 300)
      await at(3350); await mouse.click()
      const to = await locate(anchor("left", `id => id === "webwriter"`))
      await at(3450); await mouse.move(to.x, to.y, 300)
      await at(3800); await mouse.click()
      const teachers = await locate(node(concept))
      await at(3950); await mouse.move(teachers.x + 10, teachers.y + teachers.height / 2 + 45, 500)
      handoff = {x: mouse.position.x - clip.x, y: mouse.position.y - clip.y}
    },
    prepareUse: frameMap,
    async use({at, mouse, locate, clip, t}) {
      await mouse.place(clip.x + handoff.x, clip.y + handoff.y)
      const widgets = await locate(nodeId("widgets"))
      const documents = await locate(nodeId("documents"))
      await at(550); await mouse.move(widgets.x, widgets.y, 450)
      await at(1050); await mouse.click()
      await at(1250)
      const back = await locate(tooltipButton(t("Go back")))
      await at(2450); await mouse.move(back.x, back.y, 400)
      await at(2900); await mouse.click()
      // A slow page can still show the open concept; wait until the map is back before aiming at the next one.
      await locate(canvas, 1500).catch(() => {})
      await at(3050); await mouse.move(documents.x, documents.y, 400)
      await at(3500); await mouse.click()
      await at(3750); await mouse.move(clip.x + clip.width * .6, clip.y + clip.height * .78, 500)
    },
  }
}
