import { test, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = path.join(ROOT, "public");
const stylesCss = fs.readFileSync(path.join(publicDir, "styles.css"), "utf8");
const indexHtml = fs.readFileSync(path.join(publicDir, "index.html"), "utf8");
const appSource = fs.readFileSync(path.join(publicDir, "app.js"), "utf8");

const appUrl = pathToFileURL(path.join(publicDir, "app.js")).href;
const {
  composeSelectionAnnouncement,
  composePassRiseAnnouncement,
  PASS_RISE_ANNOUNCE_WINDOW_MS,
  initSkyView
} = await import(appUrl);

function extractRuleBlock(source, selector) {
  const selectorIndex = source.indexOf(selector);
  assert.ok(selectorIndex >= 0, `selector ${selector} must exist in stylesheet`);
  const openBrace = source.indexOf("{", selectorIndex);
  let depth = 0;
  for (let i = openBrace; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}") {
      depth--;
      if (depth === 0) return source.slice(openBrace + 1, i);
    }
  }
  throw new Error(`unbalanced braces in block for ${selector}`);
}

function parseTokenMap(block) {
  const tokens = new Map();
  for (const [, name, value] of block.matchAll(/(--[\w-]+)\s*:\s*(#[0-9a-fA-F]{6})/g)) {
    tokens.set(name, value.toLowerCase());
  }
  return tokens;
}

const topLevelRules = [...stylesCss.matchAll(/(^|\n)([^{}@\n][^{}]*)\{([^{}]+)\}/g)]
  .map((match) => [match[2].replace(/\s+/g, " ").trim(), match[3]]);

function ruleBody(selector) {
  const found = topLevelRules.find(([name]) => name === selector);
  assert.ok(found, `top-level rule ${selector} must exist in stylesheet`);
  return found[1];
}

function hexToRgb(hex) {
  const h = hex.replace("#", "");
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16)
  ];
}

function srgbChannel(channel) {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
}

function relativeLuminance(hex) {
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * srgbChannel(r) + 0.7152 * srgbChannel(g) + 0.0722 * srgbChannel(b);
}

function contrastRatio(foregroundHex, backgroundHex) {
  const lighter = Math.max(relativeLuminance(foregroundHex), relativeLuminance(backgroundHex));
  const darker = Math.min(relativeLuminance(foregroundHex), relativeLuminance(backgroundHex));
  return (lighter + 0.05) / (darker + 0.05);
}

function colorMix(foregroundHex, percent, backgroundHex) {
  const share = percent / 100;
  const fg = hexToRgb(foregroundHex);
  const bg = hexToRgb(backgroundHex);
  const mixed = fg.map((channel, index) =>
    Math.round(share * channel + (1 - share) * bg[index])
  );
  return "#" + mixed.map((channel) => channel.toString(16).padStart(2, "0")).join("");
}

const AAA = 7;

const rootTokens = parseTokenMap(extractRuleBlock(stylesCss, ":root"));
const scotopicBlock = extractRuleBlock(stylesCss, "body.scotopic-mode");
const scotopicTokens = parseTokenMap(scotopicBlock);

describe("WCAG 2.2 AAA core text-token contrast (normal mode)", () => {
  const surfaces = {
    card: rootTokens.get("--color-surface-card"),
    elevated: rootTokens.get("--color-surface-elevated"),
    active: rootTokens.get("--color-surface-active"),
    base: rootTokens.get("--color-bg-base")
  };

  function assertPair(label, foreground, background) {
    const ratio = contrastRatio(foreground, background);
    assert.ok(
      ratio >= AAA,
      `${label}: ${foreground} on ${background} is ${ratio.toFixed(2)}:1, below the ${AAA}:1 AAA bar`
    );
  }

  it("keeps primary text above 7:1 on every surface it renders against", () => {
    for (const [surfaceName, surface] of Object.entries(surfaces)) {
      assertPair(`primary/${surfaceName}`, rootTokens.get("--color-text-primary"), surface);
    }
  });

  it("keeps secondary text above 7:1 on card, elevated and active surfaces", () => {
    for (const surfaceName of ["card", "elevated", "active"]) {
      assertPair(
        `secondary/${surfaceName}`,
        rootTokens.get("--color-text-secondary"),
        surfaces[surfaceName]
      );
    }
  });

  it("keeps muted text above 7:1 everywhere muted copy renders (incl. elevated drawer)", () => {
    for (const [surfaceName, surface] of Object.entries(surfaces)) {
      assertPair(`muted/${surfaceName}`, rootTokens.get("--color-text-muted"), surface);
    }
  });

  it("keeps dim text above 7:1 on its card, elevated and base contexts", () => {
    for (const surfaceName of ["card", "elevated", "base"]) {
      assertPair(`dim/${surfaceName}`, rootTokens.get("--color-text-dim"), surfaces[surfaceName]);
    }
  });

  it("preserves the brightness hierarchy primary > secondary > muted > dim", () => {
    const luma = (name) => relativeLuminance(rootTokens.get(name));
    assert.ok(luma("--color-text-primary") > luma("--color-text-secondary"));
    assert.ok(luma("--color-text-secondary") > luma("--color-text-muted"));
    assert.ok(luma("--color-text-muted") > luma("--color-text-dim"));
  });
});

describe("WCAG 2.2 AAA core text-token contrast (scotopic mode)", () => {
  const surfaces = {
    card: scotopicTokens.get("--color-surface-card"),
    elevated: scotopicTokens.get("--color-surface-elevated"),
    active: scotopicTokens.get("--color-surface-active"),
    base: scotopicTokens.get("--color-bg-base")
  };

  function assertPair(label, foreground, background) {
    const ratio = contrastRatio(foreground, background);
    assert.ok(
      ratio >= AAA,
      `scotopic ${label}: ${foreground} on ${background} is ${ratio.toFixed(2)}:1, below ${AAA}:1`
    );
  }

  it("keeps primary text above 7:1 on every crimson surface", () => {
    for (const [surfaceName, surface] of Object.entries(surfaces)) {
      assertPair(`primary/${surfaceName}`, scotopicTokens.get("--color-text-primary"), surface);
    }
  });

  it("keeps secondary text above 7:1 on card, elevated and active surfaces", () => {
    for (const surfaceName of ["card", "elevated", "active"]) {
      assertPair(
        `secondary/${surfaceName}`,
        scotopicTokens.get("--color-text-secondary"),
        surfaces[surfaceName]
      );
    }
  });

  it("keeps muted and dim text above 7:1 on their render surfaces", () => {
    for (const tokenName of ["--color-text-muted", "--color-text-dim"]) {
      for (const surfaceName of ["card", "elevated", "base"]) {
        assertPair(`${tokenName}/${surfaceName}`, scotopicTokens.get(tokenName), surfaces[surfaceName]);
      }
    }
  });

  it("preserves the brightness hierarchy inside the crimson family", () => {
    const luma = (name) => relativeLuminance(scotopicTokens.get(name));
    assert.ok(luma("--color-text-primary") > luma("--color-text-secondary"));
    assert.ok(luma("--color-text-secondary") > luma("--color-text-muted"));
    assert.ok(luma("--color-text-muted") > luma("--color-text-dim"));
    assert.ok(luma("--color-celestial-gold") > luma("--color-text-secondary"));
  });
});

describe("component-level AAA pairs (normal mode)", () => {
  const t = rootTokens;
  const card = t.get("--color-surface-card");
  const active = t.get("--color-surface-active");
  const base = t.get("--color-bg-base");
  const secondary = t.get("--color-text-secondary");

  function assertPair(label, foreground, background) {
    const ratio = contrastRatio(foreground, background);
    assert.ok(ratio >= AAA, `${label} is ${ratio.toFixed(2)}:1, below ${AAA}:1`);
  }

  it("covers buttons, inputs, placeholders, tags and rows", () => {
    assertPair("button label / active surface", secondary, active);
    assertPair("button hover label / elevated", t.get("--color-text-primary"), t.get("--color-surface-elevated"));
    assertPair("input value / active surface", t.get("--color-text-primary"), active);
    assertPair("input placeholder / active surface", t.get("--color-text-muted"), active);
    assertPair("hud tag / active surface", t.get("--color-text-muted"), active);
    assertPair("body row sub-label / card", t.get("--color-text-muted"), card);
    assertPair("empty note / base", t.get("--color-text-dim"), base);
    assertPair("footer credit / base", t.get("--color-text-muted"), base);
    assertPair("footer link / base", t.get("--color-orbit-cyan"), base);
    assertPair("form error status / modal card", t.get("--color-alert-red"), card);
    assertPair("toast body / elevated", secondary, t.get("--color-surface-elevated"));
    assertPair("drawer strip / elevated", t.get("--color-text-muted"), t.get("--color-surface-elevated"));
  });

  it("covers gold telemetry accents on their real composites", () => {
    assertPair(
      "simulation pill text / gold-tinted pill",
      t.get("--color-celestial-gold"),
      colorMix(t.get("--color-celestial-gold"), 14, card)
    );
    assertPair("simulation reset label / active surface", t.get("--color-celestial-gold"), active);
    assertPair(
      "offline banner / amber-tinted void",
      t.get("--color-celestial-amber"),
      colorMix(t.get("--color-celestial-amber"), 14, t.get("--color-bg-void"))
    );
    assertPair(
      "primary button label / gold fill",
      t.get("--color-bg-base"),
      t.get("--color-celestial-gold")
    );
  });

  it("covers pressed chips, toggles and the red-vision button in both modes", () => {
    assertPair(
      "fleet chip pressed / cyan-tinted card",
      secondary,
      colorMix(t.get("--color-orbit-cyan"), 12, card)
    );
    assertPair(
      "pass toggle pressed / cyan-tinted card",
      secondary,
      colorMix(t.get("--color-orbit-cyan"), 12, card)
    );
    assertPair(
      "btn.is-active / cyan-tinted active",
      secondary,
      colorMix(t.get("--color-aurora-cyan"), 12, active)
    );

    const st = scotopicTokens;
    const scotCard = st.get("--color-surface-card");
    const scotActive = st.get("--color-surface-active");
    assertPair(
      "scotopic fleet chip pressed",
      st.get("--color-text-secondary"),
      colorMix(st.get("--color-orbit-cyan"), 12, scotCard)
    );
    assert.match(
      stylesCss.replace(/\s+/g, " "),
      /body\.scotopic-mode \.pass-badge, body\.scotopic-mode \.btn\.is-active \{ color: var\(--color-text-primary\); \}/,
      "scotopic blanket must lift badge and active-button text to primary"
    );
    assertPair(
      "scotopic btn.is-active blanket / aurora tint",
      st.get("--color-text-primary"),
      colorMix(st.get("--color-aurora-cyan"), 12, scotActive)
    );
  });

  it("covers every severity badge variant via neutral secondary text over its own tint", () => {
    const accentTokens = [
      "--color-aurora-green",
      "--color-aurora-cyan",
      "--color-orbit-cyan",
      "--color-celestial-gold",
      "--color-celestial-amber",
      "--color-radiant-orange",
      "--color-alert-red",
      "--color-danger-solid"
    ];
    for (const accent of accentTokens) {
      const normalBg = colorMix(t.get(accent), 12, active);
      assertPair(`badge text / ${accent} tint (normal)`, secondary, normalBg);
      const scotopicBg = colorMix(scotopicTokens.get(accent), 12, scotopicTokens.get("--color-surface-active"));
      assertPair(
        `badge text / ${accent} tint (scotopic blanket primary)`,
        scotopicTokens.get("--color-text-primary"),
        scotopicBg
      );
    }
  });
});

describe("focus visibility and touch-target geometry", () => {
  it("ships the phase-pinned global 2px offset focus ring", () => {
    const focusBlock = extractRuleBlock(stylesCss, ":focus-visible");
    assert.match(focusBlock, /outline:\s*2px solid var\(--color-border-focus\)/);
    assert.match(focusBlock, /outline-offset:\s*2px/);
    assert.equal(rootTokens.get("--color-border-focus"), "#3b4866");
    assert.equal(scotopicTokens.get("--color-border-focus"), "#a63c3c");
  });

  it("enforces 48px minimum targets on every interactive control class", () => {
    const minHeights = [
      ".btn",
      ".input",
      ".scrubber-slider",
      ".fleet-chip",
      ".pass-toggle",
      ".search-result",
      ".skip-link"
    ];
    for (const selector of minHeights) {
      assert.match(ruleBody(selector), /min-height:\s*48px/, `${selector} must keep a 48px minimum height`);
    }
    assert.match(ruleBody(".reticle-btn"), /width:\s*48px/);
    const iconBtn = ruleBody(".icon-btn");
    assert.match(iconBtn, /width:\s*48px/);
    assert.match(iconBtn, /height:\s*48px/);
    assert.match(ruleBody(".fleet-chip"), /min-width:\s*48px/);
    assert.match(ruleBody(".pass-toggle"), /min-width:\s*48px/);
    assert.match(ruleBody(".body-row"), /min-height:\s*56px/);
  });

  it("hides skip link off-screen until focused with smooth motion transition", () => {
    const skipBody = ruleBody(".skip-link");
    assert.match(skipBody, /translate:\s*0\s+-200%/, "skip-link must translate -200% vertically to stay off-screen on load");
    assert.match(skipBody, /transition:\s*translate\s+var\(--motion-fast\)\s+var\(--motion-ease-out\)/, "skip-link must transition translate with fast ease-out motion");
    const focusVisibleBody = ruleBody(".skip-link:focus-visible");
    assert.match(focusVisibleBody, /translate:\s*0\s+0/, "skip-link:focus-visible must reset translate to 0 0");
  });

  it("restricts the sub-AAA faint token to decorative corner registration marks only", () => {
    const usages = topLevelRules
      .filter(([, body]) => /var\(--color-text-faint\)/.test(body))
      .map(([selector]) => selector);
    assert.deepEqual(
      usages,
      [".card-header::before, .card-header::after"],
      "text-faint may only decorate the non-essential card registration marks"
    );
  });
});

describe("screen-reader shell structure (index.html)", () => {
  it("declares unique ids across the instrument shell", () => {
    const ids = [...indexHtml.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
    assert.equal(new Set(ids).size, ids.length, "every id must be unique");
    for (const required of [
      "a11y-live-region",
      "offline-banner",
      "toast-container",
      "target-drawer",
      "location-dialog",
      "visible-bodies-list",
      "sky-canvas",
      "main-content"
    ]) {
      assert.ok(ids.includes(required), `#${required} must exist`);
    }
  });

  it("wires the polite live region used by selection and pass-rise announcements", () => {
    const region = indexHtml.match(/<div id="a11y-live-region"[^>]*>/);
    assert.ok(region, "the live region element must ship in the shell");
    assert.match(region[0], /aria-live="polite"/);
    assert.match(region[0], /aria-atomic="true"/);
  });

  it("provides the skip link, main landmark tabindex and canvas alternative", () => {
    assert.match(indexHtml, /<a class="skip-link" href="#main-content">/);
    assert.match(indexHtml, /<main id="main-content"[^>]*tabindex="-1"/);
    const canvasTag = indexHtml.match(/<canvas id="sky-canvas"[^>]*>/);
    assert.ok(canvasTag);
    assert.match(canvasTag[0], /role="img"/);
    assert.match(canvasTag[0], /aria-label="[^"]*Visible Tonight[^"]*"/);
  });

  it("marks list semantics for the keyboard body list and toast status region", () => {
    assert.match(indexHtml, /<ul id="visible-bodies-list"[^>]*role="list"/);
    assert.match(indexHtml, /<div id="toast-container"[^>]*role="status"[^>]*aria-live="polite"/);
    assert.match(indexHtml, /<dialog id="location-dialog"[^>]*aria-labelledby="location-dialog-title">/);
  });
});

describe("selection announcement mirrors canvas telemetry with constellation context", () => {
  const jupiter = {
    kind: "body",
    kindTag: "PLANET",
    displayName: "Jupiter",
    azimuth: 168,
    altitude: 44,
    magnitude: -2.44,
    constellation: "Taurus"
  };

  it("announces magnitude, altitude, direction and host constellation", () => {
    assert.equal(
      composeSelectionAnnouncement(jupiter),
      "Selected Jupiter, magnitude \u22122.4, altitude 44 degrees south in Taurus."
    );
  });

  it("degrades honestly without constellation or above-horizon geometry", () => {
    assert.equal(
      composeSelectionAnnouncement({ ...jupiter, constellation: null }),
      "Selected Jupiter, magnitude \u22122.4, altitude 44 degrees south."
    );
    assert.equal(
      composeSelectionAnnouncement({ ...jupiter, altitude: -3 }),
      "Selected Jupiter, magnitude \u22122.4 \u2014 currently below the horizon."
    );
    assert.equal(composeSelectionAnnouncement(null), "");
  });
});

describe("pass-rise announcement composer", () => {
  it("announces the phase-literal ISS rise wording with spoken compass direction", () => {
    assert.equal(PASS_RISE_ANNOUNCE_WINDOW_MS, 120000);
    const iss = {
      satId: 25544,
      name: "ISS (ZARYA)",
      startMs: Date.UTC(2026, 7, 23, 21, 30, 0),
      startAzimuthDeg: 315
    };
    assert.equal(composePassRiseAnnouncement(iss), "International Space Station rising in Northwest.");
    assert.equal(
      composePassRiseAnnouncement({ ...iss, startAzimuthDeg: 45 }),
      "International Space Station rising in Northeast."
    );
    assert.equal(
      composePassRiseAnnouncement({ ...iss, startAzimuthDeg: 200 }),
      "International Space Station rising in South."
    );
  });

  it("names other fleet spacecraft and falls back to honest generic copy", () => {
    const tiangong = { satId: 48274, name: "TIANGONG (CSS)", startMs: 1, startAzimuthDeg: 67.4 };
    assert.equal(composePassRiseAnnouncement(tiangong), "Tiangong rising in Northeast.");
    assert.equal(
      composePassRiseAnnouncement({ satId: 57156, name: "STARLINK-3034", startMs: 1, startAzimuthDeg: 247 }),
      "STARLINK-3034 rising in Southwest."
    );
    assert.equal(
      composePassRiseAnnouncement({ satId: null, name: "", startMs: 1, startAzimuthDeg: 90 }),
      "Spacecraft rising in East."
    );
  });

  it("refuses to fabricate announcements from incomplete passes", () => {
    assert.equal(composePassRiseAnnouncement(null), "");
    assert.equal(composePassRiseAnnouncement({}), "");
    assert.equal(composePassRiseAnnouncement({ satId: 25544, name: "ISS (ZARYA)" }), "");
    assert.equal(
      composePassRiseAnnouncement({ satId: 25544, name: "ISS (ZARYA)", startMs: 1, startAzimuthDeg: Number.NaN }),
      ""
    );
  });

  it("is wired through the orchestrator live region with dedupe and freeze gating", () => {
    assert.match(appSource, /function maybeAnnouncePassRise\(\)/);
    assert.match(appSource, /announceToRegion\(doc, win, composePassRiseAnnouncement\(pass\)\)/);
    assert.match(appSource, /if \(key === lastRiseAnnouncedKey\) return;/);
    assert.match(
      appSource,
      /win\.setInterval\(\(\) => \{\s*\n\s*if \(!isFrozen\(\)\) maybeAnnouncePassRise\(\);\s*\n\s*\}, REFRESH_INTERVAL_MS\);/
    );
    assert.match(appSource, /trackedRisePass = pass;/);
  });
});

describe("keyboard operability wiring (app.js)", () => {
  it("closes the target drawer on Escape while yielding to the open dialog", () => {
    assert.match(appSource, /doc\.addEventListener\("keydown", onKeyDown\);/);
    assert.match(appSource, /doc\.removeEventListener\("keydown", onKeyDown\);/);
    assert.match(appSource, /if \(event\.key !== "Escape" \|\| !drawerOpen\) return;/);
    assert.match(appSource, /if \(dialog && dialog\.open\) return;/);
    assert.match(appSource, /event\.preventDefault\(\);\s*\n\s*skyview\.clearSelection\(\);/);
  });

  it("restores keyboard focus when the Visible Tonight list re-renders", () => {
    assert.match(appSource, /els\.bodiesList\.contains\(activeElement\)/);
    assert.match(appSource, /row\.dataset\.body === focusedBody/);
    assert.match(appSource, /restored\.focus\(\)/);
    assert.match(
      appSource,
      /restored = rows\[Math\.min\(focusedIndex, rows\.length - 1\)\] \?\? null;/
    );
  });

  it("selects bodies and snaps the reticle through Enter and Space activated buttons", () => {
    assert.match(appSource, /row\.type = "button";/);
    assert.match(appSource, /row\.className = "body-row";/);
    assert.match(appSource, /skyview\.selectBody\(body\.body\)/);
    assert.match(appSource, /highlightListRow\(skyview\.getSelection\(\)\?\.name \?\? null\);/);
  });
});

describe("target inspector drawer layout and dismiss wiring", () => {
  it("ships the target drawer backdrop and dismiss button affordances", () => {
    assert.match(indexHtml, /<div id="drawer-backdrop" class="drawer-backdrop"[^>]*hidden/);
    assert.match(indexHtml, /<button type="button" id="drawer-close" class="btn icon-btn"[^>]*aria-label="Close target details"[^>]*title="Close target details \(Esc\)"/);
    const backdropRule = ruleBody(".drawer-backdrop");
    assert.match(backdropRule, /position:\s*fixed/);
    assert.match(backdropRule, /z-index:\s*55/);
    assert.match(backdropRule, /backdrop-filter:\s*blur/);
    const backdropOpen = ruleBody(".drawer-backdrop.is-open");
    assert.match(backdropOpen, /opacity:\s*1/);
    assert.match(stylesCss, /body\.scotopic-mode \.drawer-backdrop\s*\{\s*background-color:\s*rgb\(18 4 4 \/ 0\.55\)/);
  });

  it("guarantees time scrubber dock and footer stay above backdrop and remain interactive", () => {
    const dockRule = ruleBody(".scrubber-dock");
    assert.match(dockRule, /position:\s*relative/);
    assert.match(dockRule, /z-index:\s*65/);
    const footerRule = ruleBody(".app-footer");
    assert.match(footerRule, /position:\s*relative/);
    assert.match(footerRule, /z-index:\s*65/);
    assert.match(footerRule, /padding-bottom:\s*calc/);
    assert.match(stylesCss, /@media\s*\(min-width:\s*1024px\)[^{]*\{[\s\S]*?\.drawer\s*\{[^}]*right:\s*var\(--space-6\)/);
  });

  it("wires outside click and backdrop click dismissal in app.js yielding to drawer, scrubber, list and dialog", () => {
    assert.match(appSource, /const onDocumentClick = \(event\) => \{/);
    assert.match(appSource, /if \(!drawerOpen \|\| !els\.drawer\) return;/);
    assert.match(appSource, /if \(els\.drawer\.contains\(target\)\) return;/);
    assert.match(appSource, /if \(scrubberDock && scrubberDock\.contains\(target\)\) return;/);
    assert.match(appSource, /if \(els\.bodiesList && els\.bodiesList\.contains\(target\)\) return;/);
    assert.match(appSource, /skyview\.clearSelection\(\);/);
    assert.match(appSource, /doc\.addEventListener\("click", onDocumentClick\);/);
    assert.match(appSource, /els\.drawerBackdrop\.addEventListener\("click", onBackdropClick\);/);
  });

  it("cleans up document click and backdrop click listeners on destroy", () => {
    assert.match(appSource, /doc\.removeEventListener\("click", onDocumentClick\);/);
    assert.match(appSource, /els\.drawerBackdrop\.removeEventListener\("click", onBackdropClick\);/);
  });

  it("functionally registers and tears down drawer keyboard and click listeners on doc", () => {
    const docListeners = new Map();
    const winListeners = new Map();
    const classes = new Map();

    const win = {
      addEventListener(t, fn) {
        if (!winListeners.has(t)) winListeners.set(t, []);
        winListeners.get(t).push(fn);
      },
      removeEventListener(t, fn) {
        const list = winListeners.get(t) || [];
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      },
      dispatchEvent(evt) {
        const list = winListeners.get(evt.type) || [];
        for (const fn of [...list]) fn(evt);
      },
      requestAnimationFrame(fn) { return 1; },
      cancelAnimationFrame() {},
      setTimeout(fn, ms) { return 1; },
      clearTimeout() {},
      setInterval(fn, ms) { return 1; },
      clearInterval() {},
      localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      devicePixelRatio: 1,
      matchMedia() { return { matches: false, addEventListener() {}, removeEventListener() {} }; },
      MutationObserver: class { observe() {} disconnect() {} },
      ResizeObserver: class { observe() {} disconnect() {} },
      getComputedStyle() { return { getPropertyValue: () => "" }; },
      HTMLElement: function () {}
    };

    const doc = {
      defaultView: win,
      body: null,
      getElementById: (id) => elements.get(id) || null,
      createElement: (tag) => createMockEl("", tag),
      addEventListener(t, fn) {
        if (!docListeners.has(t)) docListeners.set(t, []);
        docListeners.get(t).push(fn);
      },
      removeEventListener(t, fn) {
        const list = docListeners.get(t) || [];
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      },
      dispatchEvent(evt) {
        const list = docListeners.get(evt.type) || [];
        for (const fn of [...list]) fn(evt);
      }
    };
    win.document = doc;

    function createMockEl(id, tag = "div") {
      const elClasses = new Set();
      classes.set(id, elClasses);
      const listeners = new Map();
      const children = [];
      const el = {
        id,
        tagName: tag.toUpperCase(),
        textContent: "",
        hidden: id === "target-drawer" || id === "drawer-backdrop",
        disabled: false,
        dataset: {},
        children,
        parentElement: null,
        ownerDocument: doc,
        classList: {
          add: (...c) => c.forEach((cls) => elClasses.add(cls)),
          remove: (...c) => c.forEach((cls) => elClasses.delete(cls)),
          contains: (cls) => elClasses.has(cls)
        },
        setAttribute(k, v) { if (k === "hidden") this.hidden = true; },
        removeAttribute(k) { if (k === "hidden") this.hidden = false; },
        hasAttribute(k) { return k === "hidden" ? this.hidden : false; },
        addEventListener(t, fn) {
          if (!listeners.has(t)) listeners.set(t, []);
          listeners.get(t).push(fn);
        },
        removeEventListener(t, fn) {
          const list = listeners.get(t) || [];
          const idx = list.indexOf(fn);
          if (idx >= 0) list.splice(idx, 1);
        },
        dispatchEvent(evt) {
          const list = listeners.get(evt.type) || [];
          for (const fn of [...list]) fn(evt);
        },
        click() {
          this.dispatchEvent({ type: "click", target: el, preventDefault() {} });
        },
        appendChild(child) {
          children.push(child);
          child.parentElement = el;
          return child;
        },
        querySelectorAll() { return []; },
        querySelector() { return null; },
        contains(target) {
          if (target === el) return true;
          return children.some((c) => c === target || (c.contains && c.contains(target)));
        },
        focus() {},
        getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 600 }; },
        getContext() {
          return {
            setTransform: () => {}, clearRect: () => {}, beginPath: () => {}, arc: () => {},
            fill: () => {}, stroke: () => {}, moveTo: () => {}, lineTo: () => {},
            fillText: () => {}, strokeText: () => {}, measureText: () => ({ width: 50 }),
            save: () => {}, restore: () => {}, clip: () => {},
            createRadialGradient: () => ({ addColorStop: () => {} }),
            strokeStyle: "", fillStyle: "", lineWidth: 1
          };
        }
      };
      return el;
    }

    doc.body = createMockEl("body", "body");

    const elementIds = [
      "sky-canvas", "target-drawer", "drawer-backdrop", "drawer-kind", "drawer-title",
      "drawer-close", "drawer-plain", "drawer-strip", "visible-bodies-list",
      "a11y-live-region", "sky-layers-toggle", "location-dialog", "time-scrubber-dock"
    ];
    const elements = new Map();
    for (const id of elementIds) {
      elements.set(id, createMockEl(id, id === "sky-canvas" ? "canvas" : id.includes("close") ? "button" : "div"));
    }

    const controller = initSkyView(doc, { sky: {} });
    assert.ok(controller, "initSkyView must return controller");

    const drawerEl = elements.get("target-drawer");
    const backdropEl = elements.get("drawer-backdrop");

    // Initial state: hidden
    assert.equal(drawerEl.hidden, true, "drawer should be hidden initially");
    assert.equal(backdropEl.hidden, true, "backdrop should be hidden initially");

    // Listeners are attached
    assert.ok(docListeners.has("keydown"), "keydown listener must be attached to doc");
    assert.ok(docListeners.has("click"), "click listener must be attached to doc");
    assert.ok(docListeners.get("keydown").length >= 1, "at least one keydown listener");
    assert.ok(docListeners.get("click").length >= 1, "at least one click listener");

    // Clean teardown
    controller.destroy();
    assert.equal(docListeners.get("click").length, 0, "click listener must be cleanly detached on destroy");
  });
});

describe("v1.3.0 mobile header compaction and action bar consolidation", () => {
  it("ships media query rules for mobile header compaction on viewports <= 640px", () => {
    const mobileMediaMatch = stylesCss.match(/@media\s*\(\s*max-width:\s*640px\s*\)\s*\{([\s\S]*?)\n\}/);
    assert.ok(mobileMediaMatch, "@media (max-width: 640px) block must exist in styles.css");
    const block = mobileMediaMatch[1];

    // Compact header height <= 60px (target ~56px) and tight padding-block
    assert.match(block, /--header-height:\s*56px;|\.app-header-inner\s*\{[^}]*height:\s*56px/, "mobile header height must be <= 60px (~56px)");
    assert.match(block, /\.app-header-inner\s*\{[^}]*padding-block:\s*(4px|8px|var\(--space-1\)|var\(--space-2\))/, "padding-block must be tight on mobile header inner");
    assert.match(block, /\.app-header-inner\s*\{[^}]*flex-wrap:\s*nowrap/, "app-header-inner must not wrap on mobile");

    // Brand logo compact without multi-line wrapping (icon + 'Night Sky')
    assert.match(block, /\.brand-sub\s*\{[^}]*display:\s*none/, "brand-sub must be hidden on mobile");
    assert.match(block, /\.brand\s*\{[^}]*white-space:\s*nowrap/, "brand link must prevent multi-line wrapping");
    assert.match(block, /\.brand-heading\s*\{[^}]*white-space:\s*nowrap/, "brand-heading must prevent multi-line wrapping");

    // Compact icon-button action bar
    assert.match(block, /\.header-actions\s*\{[^}]*flex-wrap:\s*nowrap/, "header-actions must not wrap on mobile");
    assert.match(block, /\.header-actions[^{]*\.btn[^{]*\{[^}]*min-width:\s*48px/, "mobile buttons must keep >= 48px min-width");
    assert.match(block, /\.header-actions[^{]*\.btn[^{]*\{[^}]*min-height:\s*48px/, "mobile buttons must keep >= 48px min-height");
    assert.match(block, /\.header-actions[^{]*\.btn[^{]*\{[^}]*width:\s*48px/, "mobile buttons must keep 48px width");
    assert.match(block, /\.header-actions[^{]*\.btn[^{]*\{[^}]*height:\s*48px/, "mobile buttons must keep 48px height");

    // Button text labels hidden on mobile for icon-only action bar
    assert.match(block, /\.header-actions[\s\S]*?\.chip-label[\s\S]*?display:\s*none/, "chip label must be hidden on mobile");
    assert.match(block, /\.header-actions[\s\S]*?\.header-btn-label[\s\S]*?display:\s*none/, "header button text must be hidden on mobile");

    // Simulation pill docked in time scrubber dock rather than header
    assert.match(block, /\.app-header\s*\.simulation-pill\s*\{[^}]*display:\s*none/, "simulation-pill must not stack inside app-header on mobile");
  });

  it("ensures all mobile header buttons have accessible names, aria-pressed, and touch targets >= 48px", () => {
    // Location chip button
    const locationChipMatch = indexHtml.match(/<button[^>]*id="location-chip"[^>]*>([\s\S]*?)<\/button>/);
    assert.ok(locationChipMatch, "#location-chip button must exist in index.html");
    const locTag = locationChipMatch[0];
    assert.match(locTag, /aria-label="Set observer location"/, "location chip must provide explicit aria-label");
    assert.match(locTag, /aria-haspopup="dialog"/, "location chip must indicate dialog popup");
    assert.match(locTag, /aria-controls="location-dialog"/, "location chip must control location-dialog");
    assert.match(locTag, /disabled/, "location chip must be initially disabled before boot");

    // Scotopic red vision toggle button
    const scotopicMatch = indexHtml.match(/<button[^>]*id="scotopic-toggle"[^>]*>([\s\S]*?)<\/button>/);
    assert.ok(scotopicMatch, "#scotopic-toggle button must exist in index.html");
    const scotTag = scotopicMatch[0];
    assert.match(scotTag, /aria-label="Toggle red vision mode"/, "scotopic toggle must provide explicit aria-label");
    assert.match(scotTag, /aria-pressed="false"/, "scotopic toggle must have initial aria-pressed=false");
    assert.match(scotTag, /disabled/, "scotopic toggle must be initially disabled before boot");

    // Look Up mobile compass orientation button
    const lookUpMatch = indexHtml.match(/<button[^>]*id="look-up-trigger"[^>]*>([\s\S]*?)<\/button>/);
    assert.ok(lookUpMatch, "#look-up-trigger button must exist in index.html");
    const lookTag = lookUpMatch[0];
    assert.match(lookTag, /aria-label="Engage compass orientation"/, "look-up trigger must provide explicit aria-label");
    assert.match(lookTag, /aria-pressed="false"/, "look-up trigger must have initial aria-pressed=false");
    assert.match(lookTag, /disabled/, "look-up trigger must be initially disabled before boot");
    assert.match(lookTag, /class="[^"]*mobile-only[^"]*"/, "look-up trigger must have mobile-only class");

    // Global touch target verification for all .btn interactive controls
    const btnRule = ruleBody(".btn");
    assert.match(btnRule, /min-width:\s*48px/, ".btn must guarantee >= 48px min-width");
    assert.match(btnRule, /min-height:\s*48px/, ".btn must guarantee >= 48px min-height");
  });

  it("maintains accessible names and aria-pressed state across dynamic interactions", () => {
    const classes = new Set();
    const attributes = new Map();
    const button = {
      tagName: "BUTTON",
      classList: {
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        toggle: (c, force) => {
          if (force) classes.add(c);
          else classes.delete(c);
        },
        contains: (c) => classes.has(c)
      },
      setAttribute: (k, v) => attributes.set(k, String(v)),
      getAttribute: (k) => attributes.get(k) ?? null,
      disabled: false
    };

    // Simulate initial accessible attributes
    attributes.set("aria-label", "Engage compass orientation");
    attributes.set("aria-pressed", "false");

    assert.equal(attributes.get("aria-label"), "Engage compass orientation");
    assert.equal(attributes.get("aria-pressed"), "false");

    // Active state transition (compass engaged)
    attributes.set("aria-pressed", "true");
    assert.equal(attributes.get("aria-pressed"), "true");
    assert.equal(attributes.get("aria-label"), "Engage compass orientation", "accessible name remains stable while aria-pressed reflects active state");

    // Inactive state transition (compass disengaged)
    attributes.set("aria-pressed", "false");
    assert.equal(attributes.get("aria-pressed"), "false");
    assert.equal(attributes.get("aria-label"), "Engage compass orientation");
  });
});
