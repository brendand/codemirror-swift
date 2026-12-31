// Works out the type of the object before a dot, so the completion menu can list only what belongs to it.
//
// Completions can have these keys besides CodeMirror's own:
//   class    The type the property or function belongs to. Leave it out for a global variable.
//   returns  The type you get from it, such as "Form" or "Record[]".
import { syntaxTree } from "@codemirror/language";

const functionNodes = ["ArrowFunction", "FunctionExpression", "FunctionDeclaration", "MethodDeclaration"];
const scopeNodes = ["Script", "Block", "ForStatement", ...functionNodes];

// Array functions that give you one of the array's items, or another array of them.
const itemFunctions = ["at", "find", "findLast", "pop", "shift"];
const sameArrayFunctions = ["concat", "fill", "filter", "reverse", "slice", "sort", "splice"];
// Array functions that pass each item to a function, with the position of the item's parameter.
const callbackParameters = {
  every: 0, filter: 0, find: 0, findIndex: 0, findLast: 0, findLastIndex: 0,
  flatMap: 0, forEach: 0, map: 0, some: 0, reduce: 1, reduceRight: 1,
};

// JavaScript's own types. Their names come from the web view, which has the same ones as a script.
const builtInTypes = ["Array", "Boolean", "Date", "Map", "Number", "Promise", "RegExp", "Set", "String"];
const builtInGlobals = [...builtInTypes, "JSON", "Math", "Object"];
// Old functions that only make HTML, or that newer ones replace.
const hiddenNames = [
  "constructor", "anchor", "big", "blink", "bold", "fixed", "fontcolor", "fontsize", "italics", "link",
  "small", "strike", "sub", "sup", "substr", "trimLeft", "trimRight", "getYear", "setYear", "toGMTString",
  "length", "name", "prototype", "arguments", "caller", "compile",
];

const maximumDepth = 20;

export class TypedCompletions {
  constructor(completions = []) {
    this.all = completions;
    this.members = new Map();
    this.globals = new Map();
    for (const completion of completions) {
      const name = nameOf(completion);
      if (completion.class) {
        if (!this.members.has(completion.class)) this.members.set(completion.class, []);
        this.members.get(completion.class).push(completion);
      } else if (completion.returns) {
        this.globals.set(name, completion.returns);
      }
    }
    // The names in the full list repeat when several types have the same function.
    const seen = new Set();
    const builtIns = builtInGlobals.map((name) => ({ label: name, type: "class" }));
    this.untyped = [...completions, ...builtIns].filter((completion) => {
      const isNew = !seen.has(completion.label);
      seen.add(completion.label);
      return isNew;
    });
  }

  /** The completions for the position: the ones for the object before the dot, or all of them if its type isn't known. */
  complete(context) {
    const word = context.matchBefore(/[\w$]*/);
    const from = word ? word.from : context.pos;
    const member = memberBefore(context.state, context.pos);
    const type = member && this.typeOf(context.state, member.firstChild, context.pos);
    const options = type && this.optionsFor(type);
    if (options) return { from, options, validFor: /^[\w$]*$/ };

    // Wait for a letter before showing the full list.
    if (from === context.pos && !context.explicit) return null;
    return { from, options: this.untyped, validFor: /^[\w$]*$/ };
  }

  optionsFor(type) {
    if (this.members.has(type)) return this.members.get(type);
    if (type.startsWith("static:")) {
      const name = type.slice(7);
      return builtInOptions(type, globalThis[name], true);
    }
    const name = type.endsWith("[]") ? "Array" : type;
    if (builtInTypes.includes(name)) return builtInOptions(name, globalThis[name].prototype, false);
    return null;
  }

  /** The type of an expression, or null if it can't be worked out. */
  typeOf(state, node, pos, depth = 0) {
    if (!node || depth > maximumDepth) return null;
    const type = (child) => this.typeOf(state, child, pos, depth + 1);
    switch (node.name) {
      case "VariableName":
        return this.typeOfVariable(state, node, pos, depth);
      case "String":
      case "TemplateString":
        return "String";
      case "Number":
        return "Number";
      case "BooleanLiteral":
        return "Boolean";
      case "RegExp":
        return "RegExp";
      case "ArrayExpression": {
        const items = childrenOf(node).filter((child) => !["[", "]", ","].includes(child.name));
        const itemType = items.length ? type(items[0]) : null;
        return itemType && items.every((item) => type(item) === itemType) ? itemType + "[]" : "Array";
      }
      case "ParenthesizedExpression":
        return type(node.firstChild?.nextSibling);
      case "AssignmentExpression":
        return type(node.lastChild);
      case "NewExpression": {
        const callee = childrenOf(node).find((child) => child.name === "VariableName");
        const name = callee && text(state, callee);
        return builtInTypes.includes(name) ? name : null;
      }
      case "ConditionalExpression": {
        const parts = childrenOf(node).filter((child) => child.name !== "LogicOp");
        return type(parts[1]) || type(parts[2]);
      }
      case "BinaryExpression": {
        // Such as document.getFormNamed('Books') || document.createNewFormNamed('Books')
        const operator = childrenOf(node).find((child) => /Op$/.test(child.name));
        if (!operator || !["||", "??", "&&"].includes(text(state, operator))) return null;
        const right = type(node.lastChild);
        return text(state, operator) === "&&" ? right : type(node.firstChild) || right;
      }
      case "MemberExpression":
        return this.typeOfMember(state, node, type);
      case "CallExpression": {
        const callee = node.firstChild;
        // A property that's called gives the type that the function returns.
        return callee?.name === "MemberExpression" ? type(callee) : null;
      }
    }
    return null;
  }

  typeOfMember(state, node, type) {
    const objectType = type(node.firstChild);
    if (!objectType) return null;
    const isArray = objectType.endsWith("[]");
    const itemType = isArray ? objectType.slice(0, -2) : null;
    const property = node.lastChild;
    if (property.name !== "PropertyName") {
      const index = childrenOf(node).find((child, position) => position > 0 && child.name !== "[");
      return childrenOf(node).some((child) => child.name === "[") && index?.name !== "String" ? itemType : null;
    }
    const name = text(state, property);
    if (isArray) {
      if (itemFunctions.includes(name)) return itemType;
      if (sameArrayFunctions.includes(name)) return objectType;
      if (name === "length") return "Number";
      return null;
    }
    const member = this.members.get(objectType)?.find((completion) => nameOf(completion) === name);
    return member?.returns || null;
  }

  typeOfVariable(state, node, pos, depth) {
    const name = text(state, node);
    const type = (child) => this.typeOf(state, child, child.from, depth + 1);
    let scope = node.parent;
    let last = node;
    for (; scope; last = scope, scope = scope.parent) {
      if (!scopeNodes.includes(scope.name)) continue;

      if (functionNodes.includes(scope.name)) {
        const position = parameterPosition(state, scope, name);
        if (position !== null) return this.typeOfCallbackParameter(state, scope, position, type);
      }
      if (scope.name === "ForStatement") {
        const loop = childrenOf(scope).find((child) => child.name === "ForOfSpec");
        const variable = loop && childrenOf(loop).find((child) => ["VariableDefinition", "VariableName"].includes(child.name));
        // The list comes before the variable exists, so don't look for the variable's type inside it.
        if (variable && last !== loop && text(state, variable) === name) {
          const list = type(loop.lastChild.name === ")" ? loop.lastChild.prevSibling : loop.lastChild);
          return list?.endsWith("[]") ? list.slice(0, -2) : null;
        }
      }
      const isFunctionBody = scope.name === "Script" || functionNodes.includes(scope.parent?.name);
      const found = valuesOf(state, scope, name, isFunctionBody);
      if (found.isDeclared || (scope.name === "Script" && found.values.length && !this.globals.has(name))) {
        // Use the value it was given most recently. If they all come later, such as in a function above them, use the first.
        const earlier = found.values.filter((value) => value.to < node.from);
        for (const value of [...earlier.reverse(), ...found.values.filter((value) => value.from > node.from)]) {
          const valueType = type(value);
          if (valueType) return valueType;
        }
        return null;
      }
    }
    if (this.globals.has(name)) return this.globals.get(name);
    return builtInGlobals.includes(name) ? "static:" + name : null;
  }

  /** The type of a parameter such as book in books.forEach(function(book) { ... }). */
  typeOfCallbackParameter(state, node, position, type) {
    const list = node.parent;
    const call = list?.name === "ArgList" ? list.parent : null;
    const callee = call?.name === "CallExpression" ? call.firstChild : null;
    if (callee?.name !== "MemberExpression" || callee.lastChild.name !== "PropertyName") return null;
    if (callbackParameters[text(state, callee.lastChild)] !== position) return null;
    const array = type(callee.firstChild);
    return array?.endsWith("[]") ? array.slice(0, -2) : null;
  }
}

function text(state, node) {
  return state.sliceDoc(node.from, node.to);
}

function childrenOf(node) {
  const children = [];
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (!["LineComment", "BlockComment"].includes(child.name)) children.push(child);
  }
  return children;
}

function nameOf(completion) {
  return completion.label.split("(")[0];
}

/** The expression with the dot that's just before the position, or before the word the position is in. */
function memberBefore(state, pos) {
  let node = syntaxTree(state).resolveInner(pos, -1);
  if (node.type.isError) node = node.prevSibling || node.parent;
  if (!node || !["PropertyName", ".", "?.", "MemberExpression"].includes(node.name)) return null;
  const member = node.name === "MemberExpression" ? node : node.parent;
  if (member?.name !== "MemberExpression") return null;
  const dot = childrenOf(member).find((child) => child.name === "." || child.name === "?.");
  return dot && dot.to <= pos ? member : null;
}

function parameterPosition(state, node, name) {
  const list = childrenOf(node).find((child) => child.name === "ParamList");
  if (!list) return null;
  let position = 0;
  for (const child of childrenOf(list)) {
    if (child.name === ",") position++;
    else if (child.name === "VariableDefinition" && text(state, child) === name) return position;
  }
  return null;
}

/** The values a scope gives to a variable, in order, and whether the variable is declared there. */
function valuesOf(state, scope, name, isFunctionBody) {
  const values = [];
  let isDeclared = false;
  const visit = (node, isDirect) => {
    for (const child of childrenOf(node)) {
      if (child.name === "VariableDeclaration") {
        // var belongs to the whole function, but let and const belong only to their own block.
        const isVisible = isDirect || (isFunctionBody && child.firstChild.name === "var");
        const parts = childrenOf(child);
        parts.forEach((part, index) => {
          if (!isVisible || part.name !== "VariableDefinition" || text(state, part) !== name) return;
          isDeclared = true;
          if (parts[index + 1]?.name === "Equals" && parts[index + 2]) values.push(parts[index + 2]);
        });
      } else if (child.name === "FunctionDeclaration" || child.name === "ClassDeclaration") {
        const definition = childrenOf(child).find((part) => part.name === "VariableDefinition");
        if (isDirect && definition && text(state, definition) === name) isDeclared = true;
      } else if (child.name === "AssignmentExpression") {
        const [target, operator] = childrenOf(child);
        if (target.name === "VariableName" && operator?.name === "Equals" && text(state, target) === name) {
          values.push(child.lastChild);
        }
      }
      visit(child, isDirect && ["ForSpec", "VariableDeclaration"].includes(child.name));
    }
  };
  visit(scope, true);
  return { values, isDeclared };
}

const builtInCache = new Map();

/** The properties and functions of one of JavaScript's own objects. */
function builtInOptions(key, object, isStatic) {
  if (!builtInCache.has(key)) {
    const options = [];
    for (const name of Object.getOwnPropertyNames(object)) {
      if (name.startsWith("_") || (hiddenNames.includes(name) && !(name === "length" && !isStatic))) continue;
      // Reading some properties, such as a Map's size, from the prototype itself is an error.
      const isFunction = typeof Object.getOwnPropertyDescriptor(object, name).value === "function";
      options.push(isFunction ? { label: name + "()", type: "function" } : { label: name, type: "property" });
    }
    builtInCache.set(key, options);
  }
  return builtInCache.get(key);
}
