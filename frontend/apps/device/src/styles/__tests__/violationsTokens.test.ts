import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const styles = path.resolve(__dirname, "..");
const deviceCss = readFileSync(path.join(styles, "device.css"), "utf8");
const scoringCss = readFileSync(path.join(styles, "scoring.css"), "utf8");
const adminCss = readFileSync(path.resolve(styles, "../../../admin/src/styles/components.css"), "utf8");
const adminTokensCss = readFileSync(path.resolve(styles, "../../../admin/src/styles/tokens.css"), "utf8");

function luminance(hex: string): number {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Every rule body that sets both ink tokens, as [ink, text] pairs. */
function inkPairs(css: string): [string, string][] {
  const pairs: [string, string][] = [];
  for (const [body] of css.matchAll(/\{[^{}]*\}/g)) {
    const ink = /--violations-ink:\s*(#[0-9a-fA-F]{6})/.exec(body);
    const text = /--violations-ink-text:\s*(#[0-9a-fA-F]{6})/.exec(body);
    if (ink && text) pairs.push([ink[1], text[1]]);
  }
  return pairs;
}

describe.each([
  ["device", deviceCss],
  ["admin", adminCss],
])("%s violations ink tokens", (_name, css) => {
  it("defines a light and a dark pair", () => {
    expect(inkPairs(css).length).toBeGreaterThanOrEqual(2);
  });

  it("keeps every pair at WCAG 4.5:1 or better", () => {
    for (const [ink, text] of inkPairs(css)) expect(contrast(ink, text)).toBeGreaterThanOrEqual(4.5);
  });
});

describe.each([
  ["device", deviceCss],
  ["scoring", scoringCss],
  ["admin", adminCss],
])("%s violations rules", (_name, css) => {
  it("never reference an accent colour in a rule whose selector mentions violations", () => {
    const offenders = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(([, selector, body]) => /violations/.test(selector) && /accent/.test(body))
      .map(([, selector]) => selector.trim());
    expect(offenders).toEqual([]);
  });
});

/** Every hex value a custom property takes, split by theme: a declaration is dark when
 * its rule or an enclosing @media mentions "dark", light otherwise. */
function themeValues(css: string, name: string): { light: string[]; dark: string[] } {
  const found = { light: [] as string[], dark: [] as string[] };
  const stack: string[] = [];
  let start = 0;
  const declaration = new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`, "g");
  const scan = (text: string) => {
    for (const match of text.matchAll(declaration)) {
      (stack.some((selector) => /dark/.test(selector)) ? found.dark : found.light).push(match[1]);
    }
  };
  for (let i = 0; i < css.length; i++) {
    if (css[i] === "{") {
      stack.push(css.slice(start, i).split(/[;}]/).pop()!.trim());
      start = i + 1;
    } else if (css[i] === "}") {
      scan(css.slice(start, i));
      stack.pop();
      start = i + 1;
    }
  }
  return found;
}

describe.each([
  ["device", deviceCss + scoringCss, scoringCss],
  ["admin", adminTokensCss + adminCss, adminCss],
])("%s violations error bar", (_name, themeCss, rulesCss) => {
  it("writes its text in the ink text colour on the solid danger fill", () => {
    const rule = [...rulesCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(([, selector]) =>
      /\.violations-bar--error\s*$/.test(selector.trim()),
    );
    expect(rule).toBeDefined();
    expect(rule![2]).toMatch(/background:\s*var\(--color-danger\)/);
    expect(rule![2]).toMatch(/(^|[^-])color:\s*var\(--violations-ink-text\)/);
  });

  it.each(["light", "dark"] as const)("keeps the error text at WCAG 4.5:1 or better on the danger fill (%s)", (theme) => {
    const fills = themeValues(themeCss, "--color-danger")[theme];
    const texts = themeValues(themeCss, "--violations-ink-text")[theme];
    expect(fills.length).toBeGreaterThan(0);
    expect(texts.length).toBeGreaterThan(0);
    for (const fill of fills) for (const text of texts) expect(contrast(fill, text)).toBeGreaterThanOrEqual(4.5);
  });
});

describe.each([
  ["device", scoringCss, ".scorer"],
  ["admin", adminCss, ".admin-violations"],
])("%s violations workspace padding", (_name, css, scope) => {
  const body = (selector: string) =>
    [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(([, sel]) => sel.trim().split(/\s*,\s*/).includes(selector))?.[2];

  it("keeps room for the question under the content in every state, so the pad can scroll clear of it", () => {
    const rule = body(`${scope} .violations-workspace`);
    expect(rule).toBeDefined();
    expect(rule).toMatch(/padding(-bottom)?:[^;]*calc\(var\(--violations-question-h\) \+ var\(--space-3\)\)/);
  });

  it("keeps no room for a bar in a read-only view", () => {
    expect(body(`${scope} .violations-workspace--readonly`)).toMatch(/padding-bottom:\s*0/);
  });
});

describe.each([
  ["device", scoringCss],
  ["admin", adminCss],
])("%s match row detail line", (_name, css) => {
  it("has a fixed height that fits a chip, so the first chip never grows the row", () => {
    const rule = /\.violations-team-row__line\s*\{([^}]*)\}/.exec(css);
    expect(rule).not.toBeNull();
    expect(rule![1]).toMatch(/(^|[;\s])height:\s*calc\(1\.6rem \+ 2px\)/);
    expect(rule![1]).not.toMatch(/min-height/);
  });
});
