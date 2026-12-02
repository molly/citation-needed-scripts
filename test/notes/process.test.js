import { JSDOM } from "jsdom";
import { getEditor } from "../../notes/editor";
import { processPost } from "../../notes/process";
import { getParagraphHtml } from "../../notes/html";
import lexical from "lexical";

const { $getRoot } = lexical;

const dom = new JSDOM();
global.window = dom.window;
global.document = dom.window.document;
global.HTMLElement = dom.window.HTMLElement;
global.DocumentFragment = dom.window.DocumentFragment;

const text = (t) => ({ detail: 0, format: 0, mode: "normal", style: "", text: t, type: "extended-text", version: 1 });
const paragraph = (...children) => ({ children, direction: "ltr", format: "", indent: 0, type: "paragraph", version: 1 });
const linebreak = { type: "linebreak", version: 1 };
const htmlCard = (html) => ({
  type: "html",
  version: 1,
  html,
  visibility: { showOnEmail: true, showOnWeb: true, segment: "" },
});
const root = (...children) => ({ root: { children, direction: "ltr", format: "", indent: 0, type: "root", version: 1 } });

async function process(state) {
  const edited = await processPost(getEditor(state));
  return edited.toJSON().root.children;
}

describe("processPost with Ghost cards", () => {
  test("preserves HTML card tables that contain note anchors", async () => {
    const children = await process(
      root(
        paragraph(text("Intro[#fn-a]")),
        htmlCard("<table><tr><td>cell[#ref-b]</td></tr></table>"),
        paragraph(text("[fn-a] footnote a")),
        paragraph(text("[ref-b] ref b"))
      )
    );
    expect(children[1].type).toBe("html");
    expect(children[1].html).toBe(
      '<table><tr><td>cell<sup id="reference-anchor-1" class="reference-anchor"><a href="#reference-1">1</a></sup></td></tr></table>'
    );
  });

  test("leaves HTML card tables without anchors untouched", async () => {
    const table = "<table><tr><td>plain</td></tr></table>";
    const children = await process(
      root(paragraph(text("Intro[#fn-a]")), htmlCard(table), paragraph(text("[fn-a] footnote a")))
    );
    expect(children[1]).toMatchObject({ type: "html", html: table });
  });

  test("handles call-to-action cards, including anchors within them", async () => {
    const children = await process(
      root(
        paragraph(text("Intro[#fn-a]")),
        {
          type: "call-to-action",
          version: 1,
          layout: "minimal",
          textValue: "<p>Support us[#fn-c]</p>",
          buttonText: "Go",
          buttonUrl: "https://example.com",
        },
        paragraph(text("[fn-a] footnote a"), linebreak, text("[fn-c] footnote c"))
      )
    );
    expect(children[1]).toMatchObject({
      type: "call-to-action",
      buttonText: "Go",
      buttonUrl: "https://example.com",
      textValue:
        '<p>Support us<sup id="footnote-anchor-2" class="footnote-anchor"><a href="#footnote-2">b</a></sup></p>',
    });
    expect(children[2].html).toContain('<li id="footnote-2"><p>footnote c');
  });
});

describe("processPost with paragraphs", () => {
  test("gets HTML for the last block of the post", () => {
    const editor = getEditor(root(paragraph(text("First")), paragraph(text("Last "), { ...text("bold"), format: 1 })));
    let html;
    editor.getEditorState().read(() => {
      html = getParagraphHtml(editor, $getRoot().getLastChild());
    });
    expect(html).toBe("<p>Last <b><strong>bold</strong></b></p>");
  });

  test("keeps nested links and formatting in paragraphs with anchors", async () => {
    const link = {
      children: [text("a link")],
      direction: "ltr",
      format: "",
      indent: 0,
      type: "link",
      version: 1,
      rel: null,
      target: null,
      title: null,
      url: "https://example.com",
    };
    const bold = { ...text("bold"), format: 1 };
    const children = await process(
      root(
        paragraph(text("See "), link, text(" and "), bold, text("[#ref-x]")),
        paragraph(text("Next")),
        paragraph(text("[ref-x] X"))
      )
    );
    expect(children[0].html).toBe(
      '<p>See <a href="https://example.com">a link</a> and <b><strong>bold</strong></b>' +
        '<sup id="reference-anchor-1" class="reference-anchor"><a href="#reference-1">1</a></sup></p>'
    );
  });
});

describe("processPost with repeated anchors", () => {
  const sup = (id, type, index, label) =>
    `<sup id="${type}-anchor-${id}" class="${type}-anchor"><a href="#${type}-${index}">${label}</a></sup>`;

  test("gives each anchor for the same note a unique ID, in document order", async () => {
    const children = await process(
      root(
        htmlCard("<table><tr><td>t[#ref-x]</td></tr></table>"),
        paragraph(text("One[#ref-x] two[#ref-y] three[#ref-x][#fn-a]")),
        paragraph(text("[fn-a] footnote citing[#ref-x]")),
        paragraph(text("[ref-x] X"), linebreak, text("[ref-y] Y"))
      )
    );
    expect(children[0].html).toBe(`<table><tr><td>t${sup("1", "reference", 1, 1)}</td></tr></table>`);
    expect(children[1].html).toBe(
      `<p>One${sup("1-2", "reference", 1, 1)} two${sup("2", "reference", 2, 2)} three` +
        `${sup("1-3", "reference", 1, 1)}${sup("1", "footnote", 1, "a")}</p>`
    );
    expect(children[2].html).toContain(`footnote citing${sup("1-4", "reference", 1, 1)}`);
    // The ↩ link points to the first anchor
    expect(children[3].html).toContain('<a href="#reference-anchor-1" title="Jump back to reference 1 in the text.">↩</a>');

    const allHtml = children.map((c) => c.html).join("");
    const ids = [...allHtml.matchAll(/id="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
