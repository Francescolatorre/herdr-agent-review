// Mermaid diagram -> SVG for the document view. The renderer (pele.bundle.js, built by
// scripts/build-pele.mjs) is synchronous and runs locally; nothing leaves the machine.
import { render, PeleError } from "./pele.bundle.js";

export const MAX_SOURCE = 6000;
export const MAX_SVG = 200000;
const color = (value, fallback) => /^#[\da-f]{6}$/i.test(value ?? "") ? value : fallback;
const VAR = /var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*?))?\s*\)/;

/** Resolves every var(--x, fallback): theme overrides first, then the root style's own declarations, then the fallback. */
function resolveVariables(svg, overrides) {
  const root = /<svg\s[^>]*?\sstyle="([^"]*)"/.exec(svg)?.[1] ?? "";
  const own = {};
  for (const declaration of root.split(";")) {
    const at = declaration.indexOf(":");
    if (declaration.startsWith("--") && at > 0) own[declaration.slice(0, at).trim()] = declaration.slice(at + 1).trim();
  }
  const lookup = (name, fallback, depth) => {
    if (overrides[name] !== undefined) return overrides[name];
    if (own[name] !== undefined && depth < 8) return resolve(own[name], depth + 1);
    return fallback ?? "";
  };
  const resolve = (text, depth = 0) => {
    for (let guard = 0; guard < 50 && VAR.test(text); guard++) text = text.replace(VAR, (_m, name, fallback) => lookup(name, fallback, depth));
    return text;
  };
  return resolve(svg.replace(/(<svg\s[^>]*?)\sstyle="[^"]*"/, "$1"));
}

/** `{ svg, width, height }`, or null when the diagram is not a supported type, too big, or has no size. Throws on a syntax error. */
export function diagram(source, theme) {
  if (source.length > MAX_SOURCE) return null;
  const bg = color(theme.background, "#ffffff");
  const fg = color(theme.foreground, "#242424");
  const accent = color(theme.accent, fg);
  const border = color(theme.border, fg);
  const surface = color(theme.raised, bg);
  const muted = color(theme.muted, fg);
  let rendered;
  try {
    // Links and images would be network requests; GPUI draws neither.
    rendered = render(source, { links: false, images: false, responsive: false });
  } catch (error) {
    if (error instanceof PeleError && (error.code === "unsupported-diagram" || error.code === "limit")) return null;
    throw error;
  }
  if (!(rendered.width > 0 && rendered.height > 0) || !/<(?:text|path|rect|polygon|circle|ellipse)\b/.test(rendered.svg)) return null;
  // GPUI rasterizes SVG without browser CSS variables: put the theme's concrete colors in.
  const overrides = {
    "--pele-bg": bg, "--pele-fg": fg, "--pele-muted": muted, "--pele-line": fg,
    "--pele-surface": surface, "--pele-surface-alt": surface, "--pele-border": border, "--pele-accent": accent,
    "--pele-font": "sans-serif", "--pele-font-mono": "monospace",
  };
  const svg = resolveVariables(rendered.svg, overrides)
    .replace(/ style="rx:([\d.]+)px"/g, ' rx="$1"') // GPUI reads the attribute, not the CSS property
    .replace("<svg ", '<svg font-family="sans-serif" ');
  if (svg.length > MAX_SVG) return null;
  return { svg, width: rendered.width, height: rendered.height };
}

export function imageKey(svg) {
  let first = 2166136261, second = 5381;
  for (let i = 0; i < svg.length; i++) {
    const code = svg.charCodeAt(i);
    first = Math.imul(first ^ code, 16777619);
    second = Math.imul(second, 33) ^ code;
  }
  return `${first >>> 0}-${second >>> 0}-${svg.length}`;
}
