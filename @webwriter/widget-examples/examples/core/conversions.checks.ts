// The editor calls HTML conversions synchronously. File actions can prepare
// an edit asynchronously, then return a function for the editor to apply.
import { check, equal, mount } from "../../test/harness";
import { LitElementWw, type Conversions } from "@webwriter/lit";

class Checklist extends LitElementWw {
    static conversions = { ul: { from: "loadList", to: "toList" } } as const satisfies Conversions<Checklist>;
    options = {
        importJson: { type: "file" as const, accept: ".json,application/json", label: "Import JSON" },
        exportText: { type: "button" as const, label: "Export text" },
    };

    items: string[] = [];
    loadList(fragment: DocumentFragment) {
        this.items = [...fragment.querySelectorAll("li")].map((item) => item.textContent ?? "");
    }
    async importJson([file]: File[]) {
        const values: unknown = JSON.parse(await file.text());
        if (!Array.isArray(values)) throw new Error("Expected an array.");
        return () => { this.items = values.map(String); };
    }
    exportText() {
        return new File([this.items.join("\n")], "list.txt", { type: "text/plain" });
    }
    toList() {
        const list = document.createElement("ul");
        for (const item of this.items) list.append(Object.assign(document.createElement("li"), { textContent: item }));
        return list;
    }
}
customElements.define("ww-conversion-checklist", Checklist);

class Dynamic extends LitElementWw {
    static conversions = {
        pre: {
            to() { return Object.assign(document.createElement("pre"), { textContent: this.getAttribute("rows") }); },
            from(fragment) { this.setAttribute("rows", fragment.textContent ?? ""); },
        },
    } satisfies Conversions<Dynamic>;
}
customElements.define("ww-conversion-dynamic", Dynamic);

const wrongKind = {
    // @ts-expect-error a file extension is not an HTML tag
    ".json": { to: () => document.createElement("p") },
} satisfies Conversions;
void wrongKind;

check("conversions: synchronous HTML and file actions share the same widget", async () => {
    const el = await mount<Checklist>("<ww-conversion-checklist></ww-conversion-checklist>");
    const fragment = document.createRange().createContextualFragment("<ul><li>a</li><li>b</li></ul>");
    equal(Object.keys(Checklist.conversions), ["ul"]);
    el[Checklist.conversions.ul.from](fragment);
    equal(el.items, ["a", "b"]);
    const apply = await el.importJson([new File(['["x","y"]'], "list.json")]);
    equal(el.items, ["a", "b"], "preparing the edit leaves the widget unchanged");
    apply();
    equal(el.items, ["x", "y"]);
    const message = await el.importJson([new File(["{}"], "wrong.json")]).catch((error: Error) => error.message);
    equal(message, "Expected an array.");
    equal(await el.exportText().text(), "x\ny");
    equal(el[Checklist.conversions.ul.to]().outerHTML, "<ul><li>x</li><li>y</li></ul>");
});

check("conversions: class-declared functions run against the current widget", async () => {
    const el = await mount<Dynamic>("<ww-conversion-dynamic rows='1,2'></ww-conversion-dynamic>");
    equal(Dynamic.conversions.pre.to.call(el).outerHTML, "<pre>1,2</pre>");
    Dynamic.conversions.pre.from.call(el, document.createRange().createContextualFragment("<pre>3,4</pre>"));
    equal(el.getAttribute("rows"), "3,4");
});
