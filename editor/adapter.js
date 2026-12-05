import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { MergeView } from "@codemirror/merge";
import { markdownEditing } from "./markdown.js";
import { Compartment, EditorState, StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, keymap, lineNumbers, WidgetType } from "@codemirror/view";

const theme = EditorView.theme({
  "&": { color: "#253443", backgroundColor: "#fff" },
  ".cm-scroller": {
    fontFamily: "var(--mono, ui-monospace, monospace)",
    fontSize: "0.9375rem",
    lineHeight: "1.7",
  },
  ".cm-content": { padding: "0.6rem 0", minHeight: "1lh" },
  ".cm-line": { padding: "0 0.5rem" },
  ".cm-gutters": {
    backgroundColor: "#f7f9fa",
    color: "#596873",
    borderInlineEnd: "1px solid #dce2e6",
  },
  ".cm-changeGutter": { width: "1.1em", padding: "0", textAlign: "center" },
  ".cm-changeGutter .cm-gutterElement": { width: "100%" },
  ".prompt-merge-highlight &.cm-merge-b": {
    "--pm-line": "#eaf7ed",
    "--pm-word": "#afe4ba",
    "--pm-marker": "#21693c",
    "--pm-sign": '"+"',
  },
  ".prompt-merge-highlight &.cm-merge-a": {
    "--pm-line": "#fff0ef",
    "--pm-word": "#f7bcb9",
    "--pm-marker": "#943937",
    "--pm-sign": '"−"',
  },
  // Match the specificity of the merge package's light/dark theme rules.
  "&.cm-editor.cm-merge-a .cm-changedLine, &.cm-editor.cm-merge-b .cm-changedLine": {
    background: "var(--pm-line, transparent)",
  },
  "&.cm-editor.cm-merge-a .cm-changedText, &.cm-editor.cm-merge-b .cm-changedText": {
    background: "var(--pm-word, transparent)",
  },
  "&.cm-editor.cm-merge-a .cm-changedLineGutter, &.cm-editor.cm-merge-b .cm-changedLineGutter": {
    background: "var(--pm-line, transparent)",
    color: "var(--pm-marker, inherit)",
  },
  ".cm-changedLineGutter::before": { content: "var(--pm-sign, none)" },
});

const shared = [
  lineNumbers(),
  EditorView.lineWrapping,
  theme,
];
const replaceFolds = StateEffect.define();
const folds = StateField.define({
  create: () => Decoration.none,
  update(current, tr) {
    return tr.effects.find(effect => effect.is(replaceFolds))?.value ?? current.map(tr.changes);
  },
  provide: field => EditorView.decorations.from(field),
});

class CommonLines extends WidgetType {
  constructor(count, reveal) { super(); this.count = count; this.reveal = reveal; }
  toDOM() {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cm-collapsedLines";
    button.textContent = `展开 ${this.count} 行相同内容`;
    button.addEventListener("click", this.reveal);
    return button;
  }
}

function mount(parent, {
  draft = "", reference = "", hasReference = false,
  highlight = true, collapse = false, expanded = false, formatted = false, onChange, onFoldStatus,
} = {}) {
  const format = new Compartment();
  const merge = new MergeView({
    parent,
    root: parent.getRootNode().host ? parent.getRootNode() : parent.ownerDocument,
    orientation: "b-a",
    a: {
      doc: hasReference ? reference : "",
      extensions: [
        shared, folds,
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
        EditorView.contentAttributes.of({
          "aria-label": "对照版本正文", "aria-readonly": "true", tabindex: "0",
        }),
        keymap.of(defaultKeymap),
      ],
    },
    b: {
      doc: draft,
      extensions: [
        shared, folds,
        history(),
        format.of(formatted && !expanded ? markdownEditing : []),
        keymap.of([...historyKeymap, ...defaultKeymap]),
        EditorView.contentAttributes.of({ "aria-label": "提示词正文" }),
        EditorView.updateListener.of(update => {
          if (update.docChanged) {
            onChange?.(update.state.doc.toString());
            if (expanded && hasReference && collapse) queueMicrotask(() => refreshFolds(true));
          }
        }),
      ],
    },
  });

  // One shared scroll container keeps the package's alignment spacers effective.
  merge.dom.style.fontSize = "0.9375rem";
  merge.dom.style.lineHeight = "1.7";
  merge.dom.style.overflowY = "auto";
  const row = merge.b.dom.parentElement.parentElement;
  row.style.display = "grid";
  const revealed = new Set();
  let destroyed = false;
  function refreshFolds(editing = false) {
    if (destroyed) return;
    const left = [], right = [];
    let common = 0, hidden = 0;
    const a = merge.a.state.doc, b = merge.b.state.doc;
    if (expanded && hasReference && collapse && a.length && b.length) {
      // Include the final logical line on both sides when matching line text.
      const { rows } = window.gitLineRows(a.toString() + "\n", b.toString() + "\n");
      for (let i = 0; i < rows.length;) {
        if (rows[i].kind !== "same") { i++; continue; }
        const start = i++;
        while (i < rows.length && rows[i].kind === "same") i++;
        common += i - start;
        const first = rows[start], last = rows[i - 1];
        const key = first.left.number + "-" + last.left.number;
        const from = b.line(first.right.number).from, to = b.line(last.right.number).to;
        const caret = merge.b.state.selection.main.head;
        if (editing && merge.b.hasFocus && caret >= from && caret <= to) revealed.add(key);
        if (revealed.has(key)) continue;
        hidden += i - start;
        const reveal = () => { revealed.add(key); refreshFolds(); };
        const decoration = Decoration.replace({ block: true, widget: new CommonLines(i - start, reveal) });
        left.push(decoration.range(a.line(first.left.number).from, a.line(last.left.number).to));
        right.push(decoration.range(from, to));
      }
    }
    merge.a.dispatch({ effects: replaceFolds.of(Decoration.set(left)) });
    merge.b.dispatch({ effects: replaceFolds.of(Decoration.set(right)) });
    onFoldStatus?.(expanded && hasReference && collapse
      ? (hidden ? `已折叠 ${hidden} 行` : common ? "相同行已全部展开" : "没有相同行可折叠")
      : "");
  }
  function updateColors() {
    merge.dom.classList.toggle("prompt-merge-highlight", expanded && hasReference && highlight);
  }
  function setLayout() {
    row.style.gridTemplateColumns = expanded ? "var(--compare-columns)" : "minmax(0, 1fr)";
    merge.a.dom.parentElement.hidden = !expanded;
    merge.b.requestMeasure();
    if (expanded) merge.a.requestMeasure();
  }
  setLayout();
  updateColors();
  refreshFolds();

  return {
    position() {
      const selection=merge.b.state.selection.main;
      return {anchor:selection.anchor, head:selection.head, scroll:merge.dom.scrollTop, focused:merge.b.hasFocus};
    },
    restorePosition(pos) {
      const length=merge.b.state.doc.length;
      merge.b.dispatch({selection:{anchor:Math.min(pos.anchor,length),head:Math.min(pos.head,length)}});
      if(pos.focused)merge.b.focus();
      merge.dom.scrollTop=pos.scroll;
    },
    setFormatted(next) {
      merge.b.dispatch({ effects: format.reconfigure(next ? markdownEditing : []) });
      merge.b.requestMeasure();
    },
    setExpanded(next) {
      expanded = next;
      setLayout();
      updateColors();
      revealed.clear();
      refreshFolds();
    },
    setReference(text, present) {
      const view = merge.a;
      const doc = view.state.toText(present ? text : "");
      const changed = !doc.eq(view.state.doc);
      if (changed) {
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: doc } });
      }
      hasReference = present;
      updateColors();
      revealed.clear();
      refreshFolds();
    },
    setDisplay(nextHighlight, nextCollapse) {
      highlight = nextHighlight;
      updateColors();
      if (collapse === nextCollapse) return;
      collapse = nextCollapse;
      revealed.clear();
      refreshFolds();
    },
    destroy() { destroyed = true; merge.destroy(); },
    focus() { merge.b.focus(); },
  };
}

window.PromptMerge = { mount };
