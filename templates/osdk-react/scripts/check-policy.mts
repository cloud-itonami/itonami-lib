import { readdirSync, readFileSync } from "node:fs";
import { basename, extname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

export const templateRoot = fileURLToPath(new URL("../", import.meta.url));
export const g2 = /jp[-_]go[-_]dds|jpGoDigitalDesign[S]ystem|dds\.css|dds\.lock|dad[s]-|dds-ex[t]-/i;
const forbiddenCall = new Set(["alert", "confirm", "prompt", "submit", "requestsubmit"]);
const assetExtension = /\.(?:[cm]?[jt]sx?|css|scss|html|svg|json|ya?ml|lock|txt)$/i;

export function guestViolations(file: string, text: string): string[] {
  const findings: string[] = [];
  if (extname(file) === ".html") {
    if (/<form\b|<button\b(?![^>]*\btype\s*=\s*["']?button\b)|\btype\s*=\s*["']?(?:submit|image)\b|\bonsubmit\s*=/i.test(text)) {
      findings.push("native form submission");
    }
    return findings;
  }

  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isCallExpression(node)) {
      const specifier = ts.isCallExpression(node)
        ? node.expression.kind === ts.SyntaxKind.ImportKeyword ? node.arguments[0] : undefined
        : node.moduleSpecifier;
      if (specifier && ts.isStringLiteralLike(specifier)) {
        if (specifier.text === "@osdk/react-components") findings.push("use OSDK component subpaths");
      }
    }

    if (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) {
      const name = node.text.toLowerCase();
      const parent = node.parent;
      const propertyAccess = ts.isPropertyAccessExpression(parent) && parent.name === node;
      const computedAccess = ts.isElementAccessExpression(parent) && parent.argumentExpression === node;
      // Match references as well as calls to catch static aliases of native APIs.
      if (forbiddenCall.has(name) && (ts.isIdentifier(node) || computedAccess)) {
        if (propertyAccess || computedAccess || node === (ts.isCallExpression(parent) ? parent.expression : null)
          || ts.isBindingElement(parent) || ts.isVariableDeclaration(parent)) {
          findings.push("native dialog or submission API " + name);
        }
      }
      if ((propertyAccess || computedAccess) && name === "onsubmit") findings.push("native submit handler");
    }

    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const method = ts.isPropertyAccessExpression(callee) ? callee.name.text
        : ts.isElementAccessExpression(callee) && ts.isStringLiteralLike(callee.argumentExpression)
          ? callee.argumentExpression.text : undefined;
      const argument = node.arguments[method === "createElementNS" ? 1 : 0];
      const value = argument && ts.isStringLiteralLike(argument) ? argument.text.toLowerCase() : undefined;
      if ((method === "addEventListener" && value === "submit")
        || (method === "setAttribute" && value === "onsubmit")
        || ((method === "createElement" || method === "createElementNS") && value === "form")) {
        findings.push("native form submission wiring");
      }
    }

    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(source);
      const attrs = node.attributes.properties;
      const type = attrs.find((attr): attr is ts.JsxAttribute =>
        ts.isJsxAttribute(attr) && attr.name.getText(source) === "type");
      const value = type?.initializer;
      const literal = value && (ts.isStringLiteral(value) ? value
        : ts.isJsxExpression(value) && value.expression && ts.isStringLiteralLike(value.expression)
          ? value.expression : undefined);
      if (tag === "form" || (tag === "button" && literal?.text !== "button")
        || (tag === "input" && (literal?.text === "submit" || literal?.text === "image"))
        || attrs.some((attr) => ts.isJsxAttribute(attr)
          && /^(onsubmit(?:capture)?|dangerouslysetinnerhtml)$/i.test(attr.name.getText(source)))
        || ((tag === "button" || tag === "input") && attrs.some(ts.isJsxSpreadAttribute))) {
        findings.push("unsafe guest JSX markup");
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return findings;
}

const generated = new Set(["node_modules", "dist", ".git", ".agent-output"]);

export function checkTemplate(root = templateRoot) {
  const problems: string[] = [];
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  if (manifest.itonami?.runtime !== "restricted-wasm-v1") problems.push("restricted guest profile required");
  if (!/^pnpm@\d+\.\d+\.\d+$/.test(manifest.packageManager ?? "")) problems.push("pin pnpm");
  readFileSync(join(root, "pnpm-lock.yaml"));
  const npmInstall = /\bnpm\s+(?:install|i|ci)\b/i;

  function check(directory: string) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      const name = relative(root, path);
      if (generated.has(name) || name === "ontology/sdk" || name === "ontology/ontology.json"
        || /^\.sdk-(?:new|previous)-/.test(name)) continue;
      if (g2.test(name)) problems.push(name + ": disallowed design-system resource");
      if (entry.isDirectory()) {
        check(path);
      } else if (!entry.isFile()) {
        problems.push(name + ": template sources must be regular files");
      } else if (basename(name) === "package-lock.json" || extname(name) === ".mjs") {
        problems.push(name + ": use pnpm and TypeScript");
      } else if (assetExtension.test(name)) {
        const content = readFileSync(path, "utf8");
        if (g2.test(content)) problems.push(name + ": disallowed design-system resource");
        if (npmInstall.test(content)) problems.push(name + ": use pnpm scripts");
        if ((name.startsWith("src/") || name.endsWith(".html")) && /\.(?:[cm]?[jt]sx?|html)$/i.test(name)) {
          problems.push(...guestViolations(name, content).map((finding) => name + ": " + finding));
        }
      }
    }
  }

  check(root);
  if (problems.length) throw new Error(problems.join("\n"));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  checkTemplate();
  console.log("OSDK React template policy passed");
}
