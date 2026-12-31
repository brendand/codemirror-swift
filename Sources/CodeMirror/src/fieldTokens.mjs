// Shows a quoted field ID, such as 'fld-f774838a…', as a token with the field's name.
//
// Only the display changes. The document keeps the ID, so that's what is saved, run, and copied.
// An ID that isn't in the list stays as it is.
import { StateEffect } from "@codemirror/state";
import { Decoration, EditorView, MatchDecorator, ViewPlugin, WidgetType } from "@codemirror/view";

let fields = new Map();
const fieldsChanged = StateEffect.define();

class FieldToken extends WidgetType {
  constructor(name, detail, isSelected) {
    super();
    this.name = name;
    this.detail = detail;
    this.isSelected = isSelected;
  }

  eq(other) {
    return other.name === this.name && other.detail === this.detail && other.isSelected === this.isSelected;
  }

  toDOM() {
    const token = document.createElement("span");
    token.className = "cm-fieldToken" + (this.isSelected ? " cm-fieldToken-selected" : "");
    token.textContent = this.name;
    token.title = this.detail;
    return token;
  }

  // Let the editor place the cursor and start a selection from a token, as it does from text.
  ignoreEvent() {
    return false;
  }
}

const matcher = new MatchDecorator({
  regexp: /(['"`])([\w-]+)\1/g,
  decorate(add, from, to, match, view) {
    const field = fields.get(match[2]);
    if (!field) return;
    const isSelected = view.state.selection.ranges.some((range) => range.from <= from && range.to >= to);
    add(from, to, Decoration.replace({ widget: new FieldToken(field.name, field.detail, isSelected) }));
  },
});

const plugin = ViewPlugin.fromClass(
  class {
    constructor(view) {
      this.tokens = matcher.createDeco(view);
    }

    update(update) {
      const hasNewFields = update.transactions.some((transaction) => transaction.effects.some((effect) => effect.is(fieldsChanged)));
      if (update.docChanged || update.viewportChanged || update.selectionSet || hasNewFields) {
        this.tokens = matcher.createDeco(update.view);
      }
    }
  },
  {
    decorations: (value) => value.tokens,
    // The cursor steps over a token, and Delete removes all of it.
    provide: (plugin) => EditorView.atomicRanges.of((view) => view.plugin(plugin)?.tokens ?? Decoration.none),
    eventHandlers: {
      click(event, view) {
        const element = event.target instanceof Element && event.target.closest(".cm-fieldToken");
        // Keep a selection made by dragging, or by holding down Shift.
        if (!element || event.shiftKey || (!view.state.selection.main.empty && event.detail < 2)) return;
        const position = view.posAtDOM(element);
        this.tokens.between(position, position, (from, to) => {
          if (from !== position) return;
          view.dispatch({ selection: { anchor: from, head: to }, userEvent: "select.pointer" });
          return false;
        });
      },
    },
  }
);

const theme = EditorView.baseTheme({
  ".cm-fieldToken": {
    display: "inline-block",
    maxWidth: "100%",
    boxSizing: "border-box",
    // A long name wraps, because its end may be what tells it apart from another field.
    whiteSpace: "normal",
    overflowWrap: "anywhere",
    // Small enough that a line with a token is as tall as the others.
    fontSize: "92%",
    lineHeight: 1.25,
    // The margins stop the padding of a line from adding to its height.
    marginTop: "-2px",
    marginBottom: "-2px",
    marginLeft: "1px",
    marginRight: "1px",
    padding: "0 0.5em",
    borderRadius: "0.4em",
    fontFamily: "-apple-system, system-ui, sans-serif",
    cursor: "default",
  },
  "&light .cm-fieldToken": {
    backgroundColor: "#d5e5fb",
    boxShadow: "inset 0 0 0 1px #a3c3ee",
    color: "#174a8b",
  },
  "&dark .cm-fieldToken": {
    backgroundColor: "#2c4a72",
    boxShadow: "inset 0 0 0 1px #4a71a5",
    color: "#dbe9ff",
  },
  "&light .cm-fieldToken.cm-fieldToken-selected, &dark .cm-fieldToken.cm-fieldToken-selected": {
    backgroundColor: "#1173d4",
    boxShadow: "none",
    color: "white",
  },
});

export const fieldTokens = [plugin, theme];

/** Sets the fields to show as tokens. Each one has an id, a name, and a detail to show in its tooltip. */
export function setFields(view, list) {
  fields = new Map(list.filter((field) => field.id && field.name).map((field) => [field.id, { name: field.name, detail: field.detail ?? "" }]));
  view.dispatch({ effects: fieldsChanged.of(null) });
}
