// Run with: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { CompletionContext } from "@codemirror/autocomplete";
import { javascript } from "@codemirror/lang-javascript";
import { EditorState } from "@codemirror/state";
import { TypedCompletions } from "./typedCompletions.mjs";

const member = (owner, label, returns) => ({ class: owner, label, returns, type: label.includes("(") ? "function" : "property" });
const completions = new TypedCompletions([
  { label: "document", returns: "Document" },
  { label: "form", returns: "Form" },
  { label: "record", returns: "Record" },
  { label: "parameters" },
  { label: "Prompter", returns: "PrompterClass" },
  member("Document", "getFormNamed(name)", "Form"),
  member("Document", "fetchForms()", "Form[]"),
  member("Form", "name", "String"),
  member("Form", "getId()", "String"),
  member("Form", "fetchRecords()", "Record[]"),
  member("Record", "form", "Form"),
  member("Record", "getId()", "String"),
  member("Record", "getFieldValue(field_id)"),
  member("PrompterClass", "new()", "Prompter"),
  member("Prompter", "addParameter(label, variable)", "Prompter"),
  member("Prompter", "show(title, callback)"),
]);

/** The names in the menu when the cursor is at the | in the code, or null if there's no menu. */
function menu(code, explicit = false) {
  // The last one is the cursor, because a script can have || in it.
  const pos = code.lastIndexOf("|");
  const state = EditorState.create({ doc: code.slice(0, pos) + code.slice(pos + 1), extensions: [javascript()] });
  const result = completions.complete(new CompletionContext(state, pos, explicit));
  return result && result.options.map((option) => option.label.split("(")[0]);
}

const form = ["name", "getId", "fetchRecords"];
const record = ["form", "getId", "getFieldValue"];
const prompter = ["addParameter", "show"];

const cases = [
  ["a global variable", "form.|", form],
  ["a name that's partly typed", "record.getF|", record],
  ["a dot in the middle of a script", "var a = 1;\nform.|\nvar b = 2;", form],
  ["an optional chain", "form?.|", form],
  ["spaces and new lines", "document\n  .getFormNamed('Books')\n  .|", form],
  ["a property", "record.form.|", form],
  ["a function's result", "document.getFormNamed('Books').|", form],
  ["an item in an array", "form.fetchRecords()[0].|", record],
  ["an object that a function creates", "Prompter.new().addParameter('Name', 'name').|", prompter],
  ["a type itself", "Prompter.|", ["new"]],
  ["a variable", "var books = document.getFormNamed('Books');\nbooks.|", form],
  ["a variable that copies another", "let a = document;\nconst b = a.getFormNamed('Books');\nb.|", form],
  ["a variable with a fallback", "var books = parameters.books || document.getFormNamed('Books');\nbooks.|", form],
  ["a variable that's set later", "var books;\nbooks = document.getFormNamed('Books');\nbooks.|", form],
  ["a variable that isn't declared", "books = document.getFormNamed('Books');\nbooks.|", form],
  ["the most recent value", "var item = form;\nitem = record;\nitem.|\nitem = form;", record],
  ["a variable from outside a function", "var books = form;\nfunction Test() {\n  books.|\n}", form],
  ["a variable declared after the function", "function Test() {\n  books.|\n}\nvar books = form;\nTest();", form],
  ["a var from inside a block", "function Test() {\n  if (true) { var books = form; }\n  books.|\n}", form],
  ["a for...of loop", "for (let book of form.fetchRecords()) {\n  book.|\n}", record],
  ["a for...of loop over a variable", "var books = form.fetchRecords();\nfor (var book of books) { book.| }", record],
  ["a for loop", "var books = form.fetchRecords();\nfor (let i = 0; i < books.length; i++) {\n  let book = books[i];\n  book.|\n}", record],
  ["two loops with the same variable", "for (let x of document.fetchForms()) { x.name; }\nfor (let x of form.fetchRecords()) { x.| }", record],
  ["a callback", "form.fetchRecords().forEach(function(book) { book.| });", record],
  ["an arrow function", "form.fetchRecords().filter(book => book.|)", record],
  ["a filtered array", "form.fetchRecords().filter(book => true)[0].|", record],
  ["a local variable with a global's name", "function Test() { var record = document.getFormNamed('Books'); record.| }", form],
];
for (const [name, code, expected] of cases) {
  test(`lists only what belongs to ${name}`, () => assert.deepEqual(menu(code), expected));
}

test("lists JavaScript's own functions for its own types", () => {
  assert.ok(menu("form.name.|").includes("toUpperCase"));
  assert.ok(menu("form.name.|").includes("length"));
  assert.ok(menu("form.fetchRecords().|").includes("forEach"));
  assert.ok(menu("var today = new Date();\ntoday.|").includes("getFullYear"));
  assert.ok(menu("Math.|").includes("round"));
  assert.ok(menu("JSON.|").includes("stringify"));
  assert.ok(!menu("form.name.|").includes("getId"));
});

test("waits for a letter when it can't work out the type", () => {
  for (const code of ["parameters.|", "function Test(thing) { thing.| }", "record.getFieldValue('fld-1').|", "function Test(form) { form.| }", "1.|", "|"]) {
    assert.equal(menu(code), null, code);
  }
});

test("lists everything once when it can't work out the type", () => {
  const all = menu("function Test(thing) { thing.g| }");
  assert.ok(all.includes("getFieldValue") && all.includes("fetchForms") && all.includes("Math"));
  assert.equal(all.filter((name) => name === "getId").length, 1);
  assert.deepEqual(menu("|", true), all);
});

test("doesn't fail on a variable that refers to itself", () => {
  assert.equal(menu("var a = a;\na.|"), null);
  assert.equal(menu("var a = b;\nvar b = a;\na.|"), null);
  assert.equal(menu("for (let a of a) { a.| }"), null);
});
