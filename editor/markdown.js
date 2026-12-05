import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { syntaxTree } from "@codemirror/language";
import { StateField } from "@codemirror/state";
import { Decoration, EditorView, WidgetType } from "@codemirror/view";

// Also accept a compact heading at a block boundary, as in "##标题".
// Parsing it as a block keeps literal hashes inside code unchanged.
const compactHeading = /^(#{1,6})(?=[^#\s])/;
const compactHeadings = {
  name: "CompactHeading", before: "ATXHeading",
  endLeaf: (_, line) => compactHeading.test(line.text.slice(line.pos)),
  parse(cx, line) {
    const text = line.text.slice(line.pos);
    const match = compactHeading.exec(text);
    if (!match) return false;
    const start = cx.lineStart + line.pos, count = match[1].length;
    const children = [cx.elt("HeaderMark", start, start + count),
      ...cx.parser.parseInline(text.slice(count), start + count)];
    const heading = cx.elt("ATXHeading" + count, start, start + text.length, children);
    cx.nextLine();
    cx.addElement(heading);
    return true;
  },
};

class Marker extends WidgetType {
  constructor(text) { super(); this.text = text; }
  eq(other) { return this.text === other.text; }
  toDOM() {
    const span = document.createElement("span");
    span.className = "md-marker";
    span.textContent = this.text;
    return span;
  }
}

const marks = { StrongEmphasis: "strong", Emphasis: "em", Strikethrough: "s", InlineCode: "code" };
function render(state) {
  const styled = [], replaced = [];
  const line = (pos, cls, attrs = {}) => styled.push(Decoration.line({
    attributes: { class: cls, ...attrs },
  }).range(state.doc.lineAt(pos).from));
  const replace = (from, to, text) => {
    if (from >= to) return;
    const range = Decoration.replace(text ? { widget: new Marker(text) } : {}).range(from, to);
    styled.push(range);
    replaced.push(range);
  };
  syntaxTree(state).iterate({ enter(ref) {
    const { name, from, to, node } = ref;
    if (marks[name]) {
      styled.push(Decoration.mark({ tagName: marks[name] }).range(from, to));
    } else if (/^(ATX|Setext)Heading/.test(name)) {
      const level = name.slice(-1);
      line(from, "md-heading md-h" + level, { role: "heading", "aria-level": level });
    } else if (name === "HeaderMark") {
      const end = state.doc.lineAt(from).to;
      replace(from, to + (to < end && state.sliceDoc(to, to + 1) === " " ? 1 : 0));
    } else if (name === "EmphasisMark" || name === "StrikethroughMark" || name === "CodeMark") {
      replace(from, to);
    } else if (name === "ListMark" && node.parent?.parent?.name === "BulletList") {
      replace(from, to, "•");
    } else if (name === "TaskMarker") {
      replace(from, to, state.sliceDoc(from,to).toLowerCase() === "[x]" ? "☑" : "☐");
    } else if (name === "QuoteMark") {
      line(from, "md-quote");
      replace(from, to);
    } else if (name === "FencedCode" || name === "CodeBlock") {
      for (let n = state.doc.lineAt(from).number; n <= state.doc.lineAt(to).number; n++)
        line(state.doc.line(n).from, "md-code-line");
    } else if (name === "Link" || name === "Image") {
      const brackets = node.getChildren("LinkMark");
      if (brackets.length >= 2) {
        const start = brackets[0].to, end = brackets[1].from;
        replace(from, start);
        replace(end, to);
        if (end > start) styled.push(Decoration.mark({ class: "md-link" }).range(start, end));
      }
    } else if (name === "HorizontalRule") {
      line(from, "md-rule");
      replace(from, to);
    } else if (name === "TableRow" || name === "TableHeader") {
      const count = node.parent.getChild("TableHeader").getChildren("TableCell").length;
      line(from, "md-table-row" + (name === "TableHeader" ? " md-table-head" : ""),
        { style: "--md-columns:" + Math.max(1, count) });
    } else if (name === "TableCell") {
      styled.push(Decoration.mark({ class: "md-cell" }).range(from, to));
    } else if (name === "TableDelimiter") {
      if (node.parent.name === "Table") line(from, "md-table-separator");
      replace(from, to);
    }
  }});
  return { decorations: Decoration.set(styled, true), atomic: Decoration.set(replaced, true) };
}

const formatting = StateField.define({
  create: render,
  update(value, tr) {
    return tr.docChanged || syntaxTree(tr.startState) !== syntaxTree(tr.state) ? render(tr.state) : value;
  },
  provide: field => [
    EditorView.decorations.from(field, value => value.decorations),
    EditorView.atomicRanges.of(view => view.state.field(field).atomic),
  ],
});

export const markdownEditing = [
  markdown({ base: markdownLanguage, extensions: { parseBlock: [compactHeadings] }, completeHTMLTags: false }),
  EditorView.editorAttributes.of({ class: "markdown-editing" }),
  formatting,
];
