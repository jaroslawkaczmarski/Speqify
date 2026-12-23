import {
  describeRequest,
  describeStep,
  leftOutNote,
  selectContextHighlights,
} from "../ai/enhance.js";
import { redactUrl } from "../redact.js";
import type { CaptureContext } from "../capture.js";
import type { Ticket } from "../ticket.js";
import { inWordsPairs, type InWords } from "./format.js";
import {
  adfCodeBlock,
  adfParagraph,
  adfText,
  markdownToAdf,
  type AdfNode,
} from "./markdown-adf.js";

/** Jira refuses a description longer than this, counted on the document as JSON. */
const JIRA_MAX_CHARS = 32_767;

/** Build a Jira ADF description document from a Ticket (+ optional context). */
export function composeAdf(
  ticket: Ticket,
  context?: CaptureContext,
  inWords?: InWords,
): AdfNode & { version: 1 } {
  const content: AdfNode[] = [];

  // Lead with where it happened — the exact URL of the page being filed about.
  const safe = redactUrl(context?.page.url?.trim() ?? "");
  if (safe) {
    content.push(
      adfParagraph([
        adfText("Where it happened: ", [{ type: "strong" }]),
        // A page that isn't on the web (a local file) has no address to link to.
        adfText(safe, /^https?:/.test(safe) ? [{ type: "link", attrs: { href: safe } }] : []),
      ]),
    );
  }
  for (const [name, value] of inWordsPairs(inWords))
    content.push(adfParagraph([adfText(`${name}: `, [{ type: "strong" }]), adfText(value)]));

  content.push(...markdownToAdf(ticket.description));

  if (context) content.push(...technicalContext(context, JIRA_MAX_CHARS - size(content)));

  if (content.length === 0) content.push(adfParagraph([]));
  return { type: "doc", version: 1, content };
}

const size = (nodes: AdfNode[]) =>
  JSON.stringify({ type: "doc", version: 1, content: nodes }).length;

/** What was captured, in at most `room` characters: stacks give way first, then the end. */
function technicalContext(context: CaptureContext, room: number): AdfNode[] {
  const nodes = (text: string): AdfNode[] => [
    { type: "heading", attrs: { level: 2 }, content: [adfText("Technical context")] },
    adfCodeBlock(text, "text"),
  ];
  const fits = (text: string) => size(nodes(text)) <= room;
  let text = technicalText(context, true);
  if (!fits(text)) text = technicalText(context, false);
  if (fits(text)) return nodes(text);
  const lines = text.split("\n");
  const shortened = () => [...lines, "… (the rest didn't fit in Jira)"].join("\n");
  while (lines.length && !fits(shortened())) lines.pop();
  return lines.length ? nodes(shortened()) : [];
}

function technicalText(context: CaptureContext, stacks: boolean): string {
  const h = selectContextHighlights(context);
  const lines: string[] = [`URL: ${h.pageUrl}`, `UA: ${context.page.userAgent}`];
  if (h.element) lines.push(`Element: ${h.element}`);
  for (const e of h.jsErrors) {
    lines.push(`JS error: ${e.message}`);
    // The stack says where in the code it broke; its first line often repeats the message.
    for (const l of (stacks && e.stack?.split("\n")) || [])
      if (l.trim() && !l.includes(e.message)) lines.push(`    ${l.trim()}`);
  }
  for (const n of h.failedRequests) lines.push(`Failed request: ${describeRequest(n)}`);
  for (const c of h.consoleErrors) lines.push(`console.${c.level}: ${c.message}`);
  if (h.steps.length) {
    lines.push("Observed steps:");
    if (h.stepsLeftOut) lines.push(`  (${leftOutNote(h.stepsLeftOut)})`);
    h.steps.forEach((s, i) => lines.push(`  ${i + 1}. ${describeStep(s)}`));
  }
  return lines.join("\n");
}
