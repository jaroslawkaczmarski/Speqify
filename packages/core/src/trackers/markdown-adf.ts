/** Minimal Atlassian Document Format node graph. */
export interface AdfNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: AdfNode[];
  text?: string;
  marks?: AdfMark[];
}

export interface AdfMark {
  type: "strong" | "em" | "strike" | "code" | "link";
  attrs?: Record<string, unknown>;
}

/**
 * Turns the Markdown an issue description is written in into Jira's document format. Jira shows
 * Markdown sent as text literally, "## " and all. Covers what drafts and people use: headings,
 * lists (nested, numbered, checkboxes), code, quotes, rules, bold, italic, strikethrough and
 * links; anything else stays readable as text.
 *
 * Jira refuses the whole issue over one invalid node, so the output sticks to nodes and
 * nestings its schema allows in a description: no empty text, no headings inside lists or
 * quotes, no marks beside code except a link.
 */
export function markdownToAdf(markdown: string): AdfNode[] {
  return blocks(markdown.replace(/\r\n?/g, "\n").split("\n"), "doc");
}

export function adfText(value: string, marks?: AdfMark[]): AdfNode {
  return marks?.length ? { type: "text", text: value, marks } : { type: "text", text: value };
}

export function adfParagraph(content: AdfNode[]): AdfNode {
  return { type: "paragraph", content };
}

export function adfCodeBlock(value: string, language?: string): AdfNode {
  return {
    type: "codeBlock",
    ...(language ? { attrs: { language } } : {}),
    content: value ? [adfText(value)] : [],
  };
}

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([\w+#.-]*)[^`]*$/;
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^ {0,3}>\s?/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const CHECKBOX = /^\[([ xX])\]\s+/;

type Where = "doc" | "list" | "quote";

function blocks(lines: string[], where: Where): AdfNode[] {
  const out: AdfNode[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push(adfParagraph(inline(para.join("\n"))));
    para = [];
  };

  for (let i = 0; i < lines.length; ) {
    const line = lines[i]!;
    if (!line.trim()) {
      flush();
      i++;
      continue;
    }

    const fence = FENCE.exec(line);
    if (fence) {
      flush();
      const body: string[] = [];
      const closing = new RegExp(
        `^ {0,3}${fence[1]![0] === "`" ? "`" : "~"}{${fence[1]!.length},}\\s*$`,
      );
      i++;
      while (i < lines.length && !closing.test(lines[i]!)) body.push(lines[i++]!);
      i++; // the closing fence (or the end: an unclosed block runs to it)
      out.push(adfCodeBlock(body.join("\n"), fence[2] || undefined));
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      flush();
      const text = inline(heading[2]!);
      if (text.length)
        out.push(
          where === "doc"
            ? { type: "heading", attrs: { level: heading[1]!.length }, content: text }
            : adfParagraph(text.map(bold)),
        );
      i++;
      continue;
    }

    if (RULE.test(line)) {
      flush();
      if (where === "doc") out.push({ type: "rule" });
      i++;
      continue;
    }

    if (QUOTE.test(line)) {
      flush();
      const body: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i]!)) body.push(lines[i++]!.replace(QUOTE, ""));
      const content = blocks(body, "quote");
      // A quote can't sit inside a list item or another quote.
      if (where === "doc" && content.length) out.push({ type: "blockquote", content });
      else out.push(...content);
      continue;
    }

    const item = ITEM.exec(line);
    // A number in the middle of a paragraph only starts a list at 1, as in "…since\n2024. We…".
    if (item && (!para.length || /^([-*+]|1[.)])$/.test(item[2]!))) {
      flush();
      const [node, next] = list(lines, i);
      out.push(node);
      i = next;
      continue;
    }

    para.push(line.trim());
    i++;
  }
  flush();
  return out;
}

/** The list that starts at `start`, and the line after it. */
function list(lines: string[], start: number): [AdfNode, number] {
  const first = ITEM.exec(lines[start]!)!;
  const indent = width(first[1]!);
  const ordered = /\d/.test(first[2]!);
  const items: AdfNode[] = [];
  let i = start;
  while (i < lines.length) {
    const m = ITEM.exec(lines[i]!);
    if (!m || width(m[1]!) !== indent || /\d/.test(m[2]!) !== ordered || RULE.test(lines[i]!))
      break;
    // What belongs to the item: deeper lines, and lines that carry its paragraph on.
    const body = [m[3]!];
    let blank = false;
    for (i++; i < lines.length; i++) {
      const line = lines[i]!;
      if (!line.trim()) {
        blank = true;
        body.push("");
        continue;
      }
      const deeper = width(/^\s*/.exec(line)![0]) > indent;
      if (!deeper && (blank || ITEM.test(line) || starts(line))) break;
      body.push(deeper ? dedent(line, indent + 2) : line);
      blank = false;
    }
    items.push(listItem(body));
  }
  if (!ordered) return [{ type: "bulletList", content: items }, i];
  const order = parseInt(first[2]!, 10);
  return [{ type: "orderedList", ...(order === 1 ? {} : { attrs: { order } }), content: items }, i];
}

function listItem(body: string[]): AdfNode {
  const box = CHECKBOX.exec(body[0]!);
  // Jira's own checkboxes ("action items") aren't accepted everywhere a description goes.
  if (box) body[0] = `${box[1] === " " ? "☐" : "☑"} ${body[0]!.slice(box[0].length)}`;
  const content = blocks(body, "list");
  // An item starts with a paragraph (or a code block), never with another list.
  const type = content[0]?.type;
  if (type !== "paragraph" && type !== "codeBlock") content.unshift(adfParagraph([]));
  return { type: "listItem", content };
}

const starts = (line: string) =>
  FENCE.test(line) || HEADING.test(line) || QUOTE.test(line) || RULE.test(line);
const width = (space: string) => space.replace(/\t/g, "    ").length;
/** Drop up to `n` columns of indentation. */
function dedent(line: string, n: number): string {
  const flat = line.replace(/^\s*/, (s) => " ".repeat(width(s)));
  return flat.slice(Math.min(n, /^ */.exec(flat)![0].length));
}

// ── Inline ──────────────────────────────────────────────────────────────────

const INLINE = [
  /(?<code>`+)(?<codeText>[^`]|[^`][\s\S]*?[^`])\k<code>(?!`)/u,
  /!?\[(?<linkText>(?:[^[\]\\]|\\.)*)\]\((?<href><[^>\n]+>|[^\s()]*(?:\([^\s()]*\)[^\s()]*)*)(?:\s+(?:"[^"]*"|'[^']*'))?\)/u,
  /<(?<autolink>https?:\/\/[^\s<>]+)>/u,
  /(?<url>https?:\/\/[^\s<>]*[^\s<>.,;:!?"'*_~()[\]])/u,
  /\*\*\*(?=\S)(?<bothText>[\s\S]*?\S)\*\*\*/u,
  /(?<strong>\*\*|__)(?=\S)(?<strongText>[\s\S]*?\S)\k<strong>/u,
  /~~(?=\S)(?<strikeText>[\s\S]*?\S)~~/u,
  /\*(?=[^\s*])(?<emText>(?:[^*]|\*\*[^*]+\*\*)*?[^\s*])\*(?!\*)/u,
  // Underscores inside a word (snake_case) aren't italics.
  /(?<![\p{L}\p{N}_])_(?=[^\s_])(?<emText2>[^_]*?[^\s_])_(?![\p{L}\p{N}_])/u,
  /\\(?<escaped>[!-/:-@[-`{-~])/u,
];
// Each pattern has its own group names, so one expression finds whichever comes first.
const INLINE_RE = new RegExp(INLINE.map((r) => r.source).join("|"), "u");

/** Text with its formatting; a line break inside a paragraph stays one, as GitHub shows it. */
function inline(source: string, marks: AdfMark[] = []): AdfNode[] {
  const out: AdfNode[] = [];
  let rest = source;
  while (rest) {
    const m = INLINE_RE.exec(rest);
    if (!m) break;
    out.push(...plain(rest.slice(0, m.index), marks));
    rest = rest.slice(m.index + m[0].length);
    const g = m.groups!;
    if (g.codeText !== undefined) {
      const code = g.codeText.replace(/\n/g, " ").replace(/^ (?=.*[^ ].*$)(.*) $/, "$1");
      out.push(adfText(code, [...marks.filter((k) => k.type === "link"), { type: "code" }]));
    } else if (g.linkText !== undefined) {
      const href = safeHref((g.href ?? "").replace(/^<|>$/g, ""));
      const label = g.linkText || href;
      if (href && !marks.some((k) => k.type === "link"))
        out.push(...inline(label ?? "", [...marks, { type: "link", attrs: { href } }]));
      else out.push(...inline(label ?? "", marks));
    } else if (g.autolink ?? g.url) {
      const url = (g.autolink ?? g.url)!;
      out.push(
        adfText(
          url,
          marks.some((k) => k.type === "link")
            ? marks
            : [...marks, { type: "link", attrs: { href: url } }],
        ),
      );
    } else if (g.bothText !== undefined)
      out.push(...inline(g.bothText, add(add(marks, "strong"), "em")));
    else if (g.strongText !== undefined) out.push(...inline(g.strongText, add(marks, "strong")));
    else if (g.strikeText !== undefined) out.push(...inline(g.strikeText, add(marks, "strike")));
    else if (g.emText !== undefined || g.emText2 !== undefined)
      out.push(...inline((g.emText ?? g.emText2)!, add(marks, "em")));
    else out.push(...plain(g.escaped!, marks));
  }
  out.push(...plain(rest, marks));
  return joined(out);
}

const add = (marks: AdfMark[], type: AdfMark["type"]) =>
  marks.some((m) => m.type === type) ? marks : [...marks, { type }];

const bold = (n: AdfNode): AdfNode =>
  n.type !== "text" || n.marks?.some((m) => m.type === "code")
    ? n
    : { ...n, marks: add(n.marks ?? [], "strong") };

function plain(text: string, marks: AdfMark[]): AdfNode[] {
  const out: AdfNode[] = [];
  text.split("\n").forEach((line, i) => {
    if (i) out.push({ type: "hardBreak" });
    if (line) out.push(adfText(line, marks));
  });
  return out;
}

/** Neighbouring pieces of text with the same formatting, as one node. */
function joined(nodes: AdfNode[]): AdfNode[] {
  const out: AdfNode[] = [];
  for (const n of nodes) {
    const last = out[out.length - 1];
    if (
      last?.type === "text" &&
      n.type === "text" &&
      JSON.stringify(last.marks) === JSON.stringify(n.marks)
    )
      out[out.length - 1] = { ...last, text: `${last.text}${n.text}` };
    else out.push(n);
  }
  return out;
}

/** Only web and mail links; a relative link means nothing in Jira. */
function safeHref(href: string): string | null {
  return /^(https?:\/\/|mailto:)\S+$/i.test(href) ? href : null;
}
