import * as CodeMirror from "codemirror";
import { javascript, javascriptLanguage } from "@codemirror/lang-javascript";
import { TypedCompletions } from "./typedCompletions.mjs";
import { fieldTokens, setFields } from "./fieldTokens.mjs";
import {EditorState, Compartment} from "@codemirror/state";
import {EditorView, repositionTooltips} from "@codemirror/view";
import {basicSetup} from "codemirror";
import { indentWithTab } from "@codemirror/commands";
import { html } from "@codemirror/lang-html";
import { json } from "@codemirror/lang-json";
import { xml } from "@codemirror/lang-xml";
import { css } from "@codemirror/lang-css";
import { markdown } from "@codemirror/lang-markdown";
import { oneDark } from "@codemirror/theme-one-dark";
import { syntaxTree } from "@codemirror/language";
import { xcodeLight, xcodeDark } from '@uiw/codemirror-theme-xcode';

import {
  lineNumbers,
  highlightActiveLineGutter,
  highlightSpecialChars,
  drawSelection,
  dropCursor,
  rectangularSelection,
  crosshairCursor,
  highlightActiveLine,
  keymap,
} from "@codemirror/view";

import {
  foldGutter,
  indentOnInput,
  syntaxHighlighting,
  defaultHighlightStyle,
  bracketMatching,
  foldKeymap,
  indentUnit,
} from "@codemirror/language";

import { history, defaultKeymap, historyKeymap } from "@codemirror/commands";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import {
  closeBrackets,
  autocompletion,
  closeBracketsKeymap,
  completionKeymap,
  selectedCompletion,
  snippetCompletion,
} from "@codemirror/autocomplete";

const theme = new Compartment();
const language = new Compartment();
const listener = new Compartment();
const readOnly = new Compartment();
const tabSize = new Compartment();
const fontSize = new Compartment();
const indentCharacter = new Compartment();
const lineWrapping = new Compartment();
const SUPPORTED_LANGUAGES_MAP = {
  javascript,
  json,
  html,
  css,
  markdown,
  xml,
  txt: () => [],
};

var baseTheme = EditorView.baseTheme({
    "&light": {
    backgroundColor: "white",
        "color-scheme": "light",
    },
    "&dark": {
        "color-scheme": "dark",
    },
    // Show what kind of suggestion each one is with a letter in a coloured square, as Xcode does.
    ".cm-tooltip.cm-tooltip-autocomplete > ul[role=listbox]": {
        // Half of the last row shows, so you can tell that there are more.
        maxHeight: "calc(6.5 * (1.4em + 4px))",
    },
    ".cm-tooltip.cm-tooltip-autocomplete > ul > li[role=option]": {
        padding: "2px 6px",
        lineHeight: 1.4,
    },
    ".cm-tooltip-autocomplete .cm-completionIcon": {
        boxSizing: "border-box",
        width: "1.5em",
        height: "1.5em",
        // The negative margins stop the square from making the row taller.
        margin: "-0.3em 0.6em -0.3em 0",
        position: "relative",
        top: "-0.1em",
        padding: 0,
        borderRadius: "0.3em",
        backgroundColor: "#8e8e93",
        color: "white",
        fontFamily: "-apple-system, system-ui, sans-serif",
        fontSize: "80%",
        fontWeight: 600,
        lineHeight: "1.5em",
        verticalAlign: "middle",
        opacity: 1,
    },
    // Keep a blue square visible on the blue selected row.
    ".cm-tooltip-autocomplete li[aria-selected] .cm-completionIcon": {
        boxShadow: "0 0 0 1px rgba(255, 255, 255, 0.7)",
    },
    ".cm-tooltip-autocomplete .cm-completionIcon-function": {
        backgroundColor: "#4a7fee",
    },
    ".cm-tooltip-autocomplete .cm-completionIcon-property": {
        backgroundColor: "#5fa9bd",
        "&:after": { content: "'P'" },
    },
    ".cm-tooltip-autocomplete .cm-completionIcon-variable": {
        backgroundColor: "#4fa36c",
        "&:after": { content: "'V'" },
    },
    ".cm-tooltip-autocomplete .cm-completionIcon-class": {
        backgroundColor: "#a45fd0",
        "&:after": { content: "'C'" },
    },
    ".cm-tooltip-autocomplete .cm-completionIcon-keyword": {
        "&:after": { content: "'K'" },
    },
    // Give the types a different colour from the names. The selected row keeps its own text colour, so it's easy to read.
    "&light .cm-tooltip-autocomplete li:not([aria-selected]) .cm-completionDetail": {
        color: "#9630c8",
    },
    "&dark .cm-tooltip-autocomplete li:not([aria-selected]) .cm-completionDetail": {
        color: "#dd9bff",
    },
    // Show a suggestion's description in its own section below the list, instead of in a box beside it.
    ".cm-tooltip-autocomplete > .cm-tooltip.cm-completionInfo": {
        position: "static",
        boxSizing: "border-box",
        // Wrap the text to the width of the list, so that a long description doesn't make the menu wider.
        width: 0,
        minWidth: "100%",
        maxWidth: "none",
        padding: "6px 9px",
        border: "none",
        borderTop: "1px solid",
        fontFamily: "-apple-system, system-ui, sans-serif",
        fontSize: "0.95em",
        lineHeight: 1.35,
        whiteSpace: "normal",
    },
    "&light .cm-tooltip-autocomplete > .cm-tooltip.cm-completionInfo": {
        borderTopColor: "#b4bcc8",
        backgroundColor: "#e6ecf4",
        color: "#333",
    },
    "&dark .cm-tooltip-autocomplete > .cm-tooltip.cm-completionInfo": {
        borderTopColor: "#727b8a",
        backgroundColor: "#22262d",
        color: "#d5d9e0",
    },
});

var completions = new TypedCompletions();

const ignoredCompletionNodeNames = [
  "String",
  "TemplateString",
  "RegExpString",
  "LineComment",
  "BlockComment",
];

function isCompletionIgnored(context) {
  const node = syntaxTree(context.state).resolveInner(context.pos, -1);
  return ignoredCompletionNodeNames.includes(node?.type.name);
}

function customCompletions(context) {
  return isCompletionIgnored(context) ? null : completions.complete(context);
}

const myCustomCompletions = javascriptLanguage.data.of({
    autocomplete: customCompletions
});

// The menu's height depends on the description, so place it again to keep it off the line being typed.
const completionMenuPlacement = EditorView.updateListener.of((update) => {
  if (selectedCompletion(update.state) !== selectedCompletion(update.startState)) {
    repositionTooltips(update.view);
  }
});

const initialExtensions = [
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightSpecialChars(),
      history(),
      foldGutter(),
      drawSelection(),
      dropCursor(),
      indentOnInput(),
      syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
      bracketMatching(),
      closeBrackets(),
      myCustomCompletions,
      completionMenuPlacement,
      fieldTokens,
      autocompletion({
         activateOnTyping: true,
         closeOnBlur: false,
      }),
      rectangularSelection(),
      crosshairCursor(),
      highlightActiveLine(),
      highlightSelectionMatches(),
      keymap.of([
          ...closeBracketsKeymap,
             ...defaultKeymap,
             ...searchKeymap,
             ...historyKeymap,
             ...foldKeymap,
             ...completionKeymap,
             indentWithTab,
      ]),
      readOnly.of([]),
      lineWrapping.of([]),
      fontSize.of([]),
      baseTheme,
      theme.of(oneDark),
      language.of(javascript()),
      listener.of([]),
      indentUnit.of("    "),
  ];

const editorView = new CodeMirror.EditorView({
  doc: "",
  extensions: initialExtensions,
  parent: document.body,
});

function getSupportedLanguages() {
  return Object.keys(SUPPORTED_LANGUAGES_MAP);
}

function setDarkMode(active) {
    editorView.dispatch({
    effects: theme.reconfigure(active ? [oneDark] : []),
    });
}

function setIndentCharacter(value) {
    editorView.dispatch({
    effects: indentCharacter.reconfigure(EditorState.indentUnit.of([value]))
//     	effects: indentCharacter.reconfigure(value ? EditorView.indentUnit.of(value) : "[]"),
    })
}

function setFontSize(size) {
    
    editorView.dispatch({
        effects: fontSize.reconfigure(EditorView.editorAttributes.of({ style: "font-size : " + size + "pt;" }),)
//        effects: theme.reconfigure(currentTheme)
    });
}

function goToLine(line) {
    // Get line info from current state.
                      
    const lineContent = editorView.state.doc.line(line);
    
    editorView.dispatch({
        // Set selection to that entire line.
    selection: { anchor: lineContent.from },
        // Ensure the selection is shown in viewport
    scrollIntoView: true
    });
}

function setLanguage(lang) {
  let langFn = SUPPORTED_LANGUAGES_MAP[lang];
  editorView.dispatch({
    effects: language.reconfigure(langFn ? langFn() : []),
  });
}

let updateListener = null;

function setListener(fn) {
   updateListener = EditorView.updateListener.of((v) => {
    if (v.docChanged) {
      fn(v.state.doc.toString());
    }
  });
}

// setting the default content requires creating a new state
// but you lose the listener and extensions, so you have to
// include those too and then dispatch the listener reconfigure
function setContent(text) {

  const newState = EditorState.create({
    doc: text,
    extensions: initialExtensions,
  });

  editorView.setState(newState);

  editorView.dispatch({
    effects: listener.reconfigure(updateListener),
  });
  
  setTimeout(() => {
    editorView.focus();
  }, 100);
  
}

function insertContent(text) {
  const state = editorView.state;
  const selection = state.selection.main;
  const insertFrom = selection.from;
  const insertTo = selection.to;

  // Insert at the current caret position, or replace the current selection.
  const transaction = state.update({
    changes: {
      from: insertFrom,
      to: insertTo,
      insert: text,
    },
    selection: {
      anchor: insertFrom + text.length,
    },
    scrollIntoView: true,
  });

  editorView.dispatch(transaction);
  editorView.focus();
}

function formatJSONSelection() {

    let firstRange = editorView.state.selection.ranges.at(0);
    let selectedText = editorView.state.doc.toString().substring(firstRange.from,firstRange.to)
    var jsonPretty = JSON.stringify(JSON.parse(selectedText), null, 4);

    editorView.dispatch({
    changes: { from: editorView.state.selection.main.from, to: editorView.state.selection.main.to, insert: jsonPretty },
    });
}

function setReadOnly(value) {
  editorView.dispatch({
    effects: readOnly.reconfigure(value ? EditorState.readOnly.of(true) : []),
  });
}


function setLineWrapping(enabled) {
  editorView.dispatch({
    effects: lineWrapping.reconfigure(enabled ? EditorView.lineWrapping : []),
  });
}

// See typedCompletions.mjs for the keys that group the completions by type.
function setCompletions(comps, snippets) {
  const all = [...comps];
  for (const snippet of snippets ?? []) {
    for (const key in snippet) {
      all.push(snippetCompletion(key, snippet[key]));
    }
  }
  completions = new TypedCompletions(all);
}

// Shows the IDs of these fields as tokens with their names. See fieldTokens.mjs.
function setFieldTokens(fields) {
  setFields(editorView, fields);
}

const timer = setInterval(() => {
    editorView.focus();
    if(editorView.hasFocus) clearInterval(timer);
}, 500);

export {
  setDarkMode,
  setFontSize,
  setIndentCharacter,
  setLanguage,
  getSupportedLanguages,
  setContent,
  insertContent,
  setListener,
  setReadOnly,
  goToLine,
  setLineWrapping,
  setCompletions,
  setFieldTokens,
  editorView,
};
