// Build-time changelog page: turns the repository's CHANGELOG.md into dist/changelog.html, so
// https://speqify.app/changelog shows what changed in each version without a second copy to
// keep in sync. Run by `pnpm build` after prerender.mjs.
//
// CHANGELOG.md is written in a small subset of Markdown (Keep a Changelog): "## [version] — date"
// headings, "### group" headings, "- " items continued by indented lines, **bold**, `code` and
// [links](url). Only that subset is converted; anything else is shown as plain text.
import { readFileSync, writeFileSync } from "node:fs";

const SITE = "https://speqify.app";
const REPO = "https://github.com/jaroslawkaczmarski/Speqify";
/** Links in CHANGELOG.md are relative to the repository: point them at GitHub. */
const href = (url) =>
  /^[a-z]+:/i.test(url) || url.startsWith("#")
    ? url
    : `${REPO}/blob/main/${url.replace(/^\.\//, "")}`;
const source = readFileSync(new URL("../../CHANGELOG.md", import.meta.url), "utf-8");

const escape = (s) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Inline Markdown: links (whose text may hold code), code spans (kept literal), bold. */
function inline(text) {
  const links = [];
  const marked = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => {
    links.push(`<a href="${escape(href(url))}">${inline(label)}</a>`);
    return `\uE000${links.length - 1}\uE001`;
  });
  return marked
    .split(/(`[^`]+`)/)
    .map((part) =>
      part.length > 1 && part.startsWith("`") && part.endsWith("`")
        ? `<code>${escape(part.slice(1, -1))}</code>`
        : escape(part).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>"),
    )
    .join("")
    .replace(/\uE000(\d+)\uE001/g, (_, i) => links[Number(i)]);
}

/** The versions in order, newest first: { version, date, groups: [{ title, items }] }. */
function parse(md) {
  const versions = [];
  let version = null;
  let group = null;
  for (const raw of md.split("\n")) {
    const line = raw.trimEnd();
    const v = /^## \[([^\]]+)\](?:\s+[—-]\s+(.+))?$/.exec(line);
    if (v) {
      version = { version: v[1], date: v[2]?.trim() ?? null, groups: [], intro: [] };
      versions.push(version);
      group = null;
      continue;
    }
    if (!version) continue;
    const g = /^### (.+)$/.exec(line);
    if (g) {
      group = { title: g[1], items: [] };
      version.groups.push(group);
      continue;
    }
    const li = /^- (.*)$/.exec(line);
    if (li) {
      if (!group) {
        group = { title: null, items: [] };
        version.groups.push(group);
      }
      group.items.push(li[1]);
      continue;
    }
    if (/^\s+\S/.test(line) && group && group.items.length) {
      group.items[group.items.length - 1] += ` ${line.trim()}`;
      continue;
    }
    if (line.trim() && !group) version.intro.push(line.trim());
  }
  return versions;
}

const versions = parse(source).filter(
  (v) => v.groups.some((g) => g.items.length) || v.intro.length,
);

const anchor = (v) => (v.version.toLowerCase() === "unreleased" ? "next" : `v${v.version}`);
const label = (v) => (v.version.toLowerCase() === "unreleased" ? "Coming next" : v.version);

const body = versions
  .map((v) => {
    const date = v.date ? ` <time datetime="${escape(v.date)}">${escape(v.date)}</time>` : "";
    const groups = v.groups
      .filter((g) => g.items.length)
      .map(
        (g) =>
          `${g.title ? `<h3>${inline(g.title)}</h3>` : ""}<ul>${g.items
            .map((i) => `<li>${inline(i)}</li>`)
            .join("")}</ul>`,
      )
      .join("");
    const intro = v.intro.map((p) => `<p>${inline(p)}</p>`).join("");
    return `<section id="${anchor(v)}"><h2><a href="#${anchor(v)}">${escape(label(v))}</a>${date}</h2>${intro}${groups}</section>`;
  })
  .join("\n");

const DESCRIPTION =
  "What changed in each version of Speqify, the browser extension that turns a screen recording and a spoken note into an issue.";

// The page is an article dated by the list itself: published with the first version, modified with the latest.
const dates = versions.map((v) => v.date).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d ?? "")).sort();
const organization = { "@type": "Organization", "@id": `${SITE}/#organization`, name: "Speqify", url: `${SITE}/` };
const jsonLd = JSON.stringify({
  "@context": "https://schema.org",
  "@type": "Article",
  headline: "Speqify changelog",
  description: DESCRIPTION,
  inLanguage: "en",
  ...(dates.length ? { datePublished: dates[0], dateModified: dates.at(-1) } : {}),
  image: `${SITE}/og.png`,
  mainEntityOfPage: { "@type": "WebPage", "@id": `${SITE}/changelog`, url: `${SITE}/changelog` },
  author: organization,
  publisher: organization,
}).replace(/</g, "\\u003c");

const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Speqify changelog: what's new in each version</title>
    <link rel="canonical" href="${SITE}/changelog" />
    <meta name="description" content="${DESCRIPTION}" />
    <meta property="og:type" content="article" />
    <meta property="og:site_name" content="Speqify" />
    <meta property="og:title" content="Speqify changelog" />
    <meta property="og:description" content="What changed in each version of Speqify." />
    <meta property="og:url" content="${SITE}/changelog" />
    <meta property="og:image" content="${SITE}/og.png" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="Speqify changelog" />
    <meta name="twitter:description" content="What changed in each version of Speqify." />
    <meta name="twitter:image" content="${SITE}/og.png" />
    <script type="application/ld+json">${jsonLd}</script>
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <style>
      :root { --indigo: #4f46e5; --text: #1c1917; --text-2: #44403c; --text-3: #6b6560; --bg: #fafaf9; --border: #e7e5e4; }
      * { box-sizing: border-box; }
      body { margin: 0; background: var(--bg); color: var(--text); font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; line-height: 1.6; }
      main { max-width: 820px; margin: 0 auto; padding: clamp(32px, 6vw, 72px) clamp(20px, 5vw, 32px); }
      a { color: var(--indigo); }
      .home { display: inline-block; margin-bottom: 24px; font-weight: 600; text-decoration: none; }
      h1 { font-size: clamp(28px, 5vw, 40px); letter-spacing: -0.02em; margin: 0 0 8px; }
      .lead { font-size: 18px; color: var(--text-2); margin: 0 0 12px; }
      section { border-top: 1px solid var(--border); margin-top: 36px; padding-top: 8px; }
      h2 { font-size: clamp(22px, 3vw, 26px); letter-spacing: -0.01em; margin: 20px 0 4px; display: flex; gap: 12px; align-items: baseline; flex-wrap: wrap; }
      h2 a { color: inherit; text-decoration: none; }
      h2 time { font-size: 15px; font-weight: 500; color: var(--text-3); }
      h3 { font-size: 16px; margin: 20px 0 4px; color: var(--text); }
      p, li { color: var(--text-2); }
      ul { padding-left: 22px; margin: 6px 0; }
      li { margin: 8px 0; }
      code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9em; background: #f0efee; padding: 1px 5px; border-radius: 5px; overflow-wrap: anywhere; }
      footer { margin-top: 48px; padding-top: 20px; border-top: 1px solid var(--border); color: var(--text-3); font-size: 14px; }
    </style>
  </head>
  <body>
    <main>
      <a class="home" href="/">← Speqify</a>
      <h1>Changelog</h1>
      <p class="lead">What changed in each version of Speqify, newest first.</p>
      ${body}
      <footer>The same list is kept in <a href="${REPO}/blob/main/CHANGELOG.md">CHANGELOG.md</a> on GitHub. Install or update from the <a href="/#install">home page</a>.</footer>
    </main>
  </body>
</html>
`;

writeFileSync(new URL("./dist/changelog.html", import.meta.url), html);
console.log(`changelog: ${versions.length} versions → dist/changelog.html`);
