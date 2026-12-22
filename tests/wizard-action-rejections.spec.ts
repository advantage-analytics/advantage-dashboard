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

function isServerActionModule(file: string): boolean {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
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
    if (ts.isAwaitExpression(parent) || ts.isParenthesizedExpression(parent)) {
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
      if (ts.isParenthesizedExpression(parent)) {
        node = parent;
        continue;
      }
      return false;
    }
    // Returned to the caller, which owns the promise.
    if (ts.isReturnStatement(parent)) return true;
    if (ts.isArrowFunction(parent) && parent.body === node) return true;
    return false;
  }
}

function wizardActionCalls(): { file: string; line: number; text: string }[] {
  const unhandled: { file: string; line: number; text: string }[] = [];
  for (const name of readdirSync(WIZARD)) {
    if (!/\.tsx?$/.test(name)) continue;
    const file = path.join(WIZARD, name);
    const source = ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
    );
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
    if (actions.size === 0) continue;
    const visit = (node: ts.Node) => {
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        actions.has(node.expression.text) &&
        !isHandled(node)
      ) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart());
        unhandled.push({
          file: name,
          line: line + 1,
          text: node.expression.text,
        });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return unhandled;
}

test("every wizard server-action call handles its rejection", () => {
  expect(wizardActionCalls()).toEqual([]);
});

test("the check finds the wizard's server actions at all", () => {
  // Guards the check above against passing because it found nothing.
  const details = readFileSync(
    path.join(WIZARD, "DetailsStepContent.tsx"),
    "utf8",
  );
  expect(details).toMatch(/from "@\/lib\/wizard\/actions"/);
  expect(
    isServerActionModule(path.join(ROOT, "src/lib/wizard/actions.ts")),
  ).toBe(true);
});

test("a fire-and-forget lookup is not handled", () => {
  const source = ts.createSourceFile(
    "x.ts",
    `void lookup(a).then((rows) => set(rows));
     void lookup(a).then((rows) => set(rows), actionRejected);
     async function f() { const { saved } = await lookup(a); }
     async function g() { try { await lookup(a); } catch {} }`,
    ts.ScriptTarget.Latest,
    true,
  );
  const verdicts: boolean[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "lookup"
    )
      verdicts.push(isHandled(node));
    ts.forEachChild(node, visit);
  };
  visit(source);
  expect(verdicts).toEqual([false, true, false, true]);
});
