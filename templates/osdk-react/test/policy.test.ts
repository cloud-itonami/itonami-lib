// @vitest-environment node
import { expect, it } from "vitest";
import { g2, guestViolations } from "../scripts/check-policy.mts";
import { budget, checkBundle } from "../scripts/restricted-bundle.mts";

it("checks guest syntax without matching inert strings or comments", () => {
  expect(guestViolations("sample.tsx", 'const note = "window.confirm()"; <button type={"button"} />')).toEqual([]);
  for (const source of [
    "<form><button type='button' /></form>",
    "<button />",
    "<input type={'submit'} />",
    "<Widget onSubmit={fn} />",
    "node.addEventListener('submit', fn)",
    "node.setAttribute('onsubmit', fn)",
    "document.createElement('form')",
    "node['requestSubmit']()",
    "globalThis?.['alert']('message')",
    "const dialog = window.confirm; dialog('message')",
    "prompt('message')",
    'import { ObjectTable } from "@osdk/react-components";',
  ]) expect(guestViolations("sample.tsx", source), source).not.toEqual([]);
});

it("blocks G2 resources, unexpected viewers, external CSS, and bundle overages", () => {
  for (const resource of [
    ["jp", "go", "dds"].join("-"), "dad" + "s-button", "dds-ex" + "t-panel", "dds" + ".css",
  ]) expect(g2.test(resource)).toBe(true);
  expect(g2.test("itonami-brand.css")).toBe(false);
  expect(checkBundle("console.log(1)", ".a{color:green}", ["@osdk/react-components/theme"])).toMatchObject({ javascript: 14 });
  expect(() => checkBundle("", "", ["@osdk/react-components/pdf-viewer.js"])).toThrow(/Unexpected viewer/);
  expect(() => checkBundle("", "", ["react/jsx-dev-runtime.js"])).toThrow(/React development runtime/);
  expect(() => checkBundle("x".repeat(budget.javascript + 1), "", [])).toThrow(/javascript bundle exceeds/);
  expect(() => checkBundle("", ".a{background:url(https://offline.invalid/a)}", [])).toThrow(/non-bundled URL/);
});
