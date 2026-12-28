import { test, expect } from "@playwright/test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

/**
 * Every server action the upload wizard calls has somewhere to reject to.
 *
 * A tab left open across a deploy calls actions the new build no longer has:
 * each call rejects with `UnrecognizedActionError`. The wizard's details step
 * fired five lookups on mount as `void action().then(...)`, so in a stale tab
 * each became an unhandled rejection, reported to PostHog as a crash
 * (issue 01a29c2d-3fb3-7690-af95-043b090f0d0b) while the person carried on.
 *
 * So each call site must be one of: chained into a `.catch(...)` or a
 * two-argument `.then(onValue, onRejected)`, awaited inside a `try` that has a
 * `catch`, or handed back to its caller (returned), which then owns it.
 */

const ROOT = path.resolve(__dirname, "..");
const WIZARD = path.join(
  ROOT,
  "src/components/dashboard/matches/new-match-wizard",
);

function resolveModule(specifier: string): string | null {
  if (!specifier.startsWith("@/")) return null;
  const base = path.join(ROOT, "src", specifier.slice(2));
  for (const ext of [".ts", ".tsx"]) {
    if (existsSync(base + ext)) return base + ext;
  }
  return null;
}

function parse(fileName: string, text: string): ts.SourceFile {
  return ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true);
}

/** Every call in `source` to a function named in `names`. */
function callsTo(
  source: ts.SourceFile,
  names: Set<string>,
): ts.CallExpression[] {
  const calls: ts.CallExpression[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      names.has(node.expression.text)
    )
      calls.push(node);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return calls;
}

function isServerActionModule(file: string): boolean {
  const source = parse(file, readFileSync(file, "utf8"));
  const first = source.statements[0];
  return (
    !!first &&
    ts.isExpressionStatement(first) &&
    ts.isStringLiteral(first.expression) &&
    first.expression.text === "use server"
  );
}

/** Whether the promise a call makes has a rejection handler or an owner. */
function isHandled(call: ts.CallExpression): boolean {
  let node: ts.Node = call;
  for (;;) {
    const parent = node.parent;
    // `call.then(a, b)` / `call.catch(b)`, possibly after more `.then(a)`s.
    if (
      ts.isPropertyAccessExpression(parent) &&
      parent.expression === node &&
      ts.isCallExpression(parent.parent) &&
      parent.parent.expression === parent
    ) {
      const method = parent.name.text;
      const chained = parent.parent;
      if (method === "catch") return true;
      if (method === "then" && chained.arguments.length >= 2) return true;
      if (method === "then" || method === "finally") {
        node = chained;
        continue;
      }
      return false;
    }
    if (ts.isParenthesizedExpression(parent)) {
      node = parent;
      continue;
    }
    if (ts.isAwaitExpression(parent)) {
      // Awaited: handled if a `try` with a `catch` encloses it.
      for (let up: ts.Node = parent; up; up = up.parent) {
        if (ts.isFunctionLike(up)) break;
        if (
          ts.isBlock(up) &&
          ts.isTryStatement(up.parent) &&
          up.parent.tryBlock === up &&
          up.parent.catchClause
        )
          return true;
      }
      return false;
    }
    // Returned to the caller, which owns the promise.
    if (ts.isReturnStatement(parent)) return true;
    if (ts.isArrowFunction(parent) && parent.body === node) return true;
    return false;
  }
}

/** The wizard's server-action calls, and which of them nothing handles. */
function wizardActionCalls(): { seen: number; unhandled: string[] } {
  let seen = 0;
  const unhandled: string[] = [];
  for (const name of readdirSync(WIZARD)) {
    if (!/\.tsx?$/.test(name)) continue;
    const file = path.join(WIZARD, name);
    const source = parse(file, readFileSync(file, "utf8"));
    const actions = new Set<string>();
    for (const statement of source.statements) {
      if (
        !ts.isImportDeclaration(statement) ||
        statement.importClause?.isTypeOnly ||
        !ts.isStringLiteral(statement.moduleSpecifier)
      )
        continue;
      const target = resolveModule(statement.moduleSpecifier.text);
      if (!target || !isServerActionModule(target)) continue;
      const bindings = statement.importClause?.namedBindings;
      if (!bindings || !ts.isNamedImports(bindings)) continue;
      for (const element of bindings.elements) {
        if (!element.isTypeOnly) actions.add(element.name.text);
      }
    }
    for (const call of callsTo(source, actions)) {
      seen++;
      if (isHandled(call)) continue;
      const { line } = source.getLineAndCharacterOfPosition(call.getStart());
      unhandled.push(`${name}:${line + 1} ${call.expression.getText()}`);
    }
  }
  return { seen, unhandled };
}

test("every wizard server-action call handles its rejection", () => {
  const { seen, unhandled } = wizardActionCalls();
  // Guards against passing because it found nothing.
  expect(seen).toBeGreaterThan(0);
  expect(unhandled).toEqual([]);
});

test("a fire-and-forget lookup is not handled", () => {
  const source = parse(
    "x.ts",
    `void lookup(a).then((rows) => set(rows));
     void lookup(a).then((rows) => set(rows), actionRejected);
     async function f() { const { saved } = await lookup(a); }
     async function g() { try { await lookup(a); } catch {} }`,
  );
  expect(callsTo(source, new Set(["lookup"])).map(isHandled)).toEqual([
    false,
    true,
    false,
    true,
  ]);
});
