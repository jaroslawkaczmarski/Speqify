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

  const tech = technicalText(context);
  if (tech) {
    content.push({
      type: "heading",
      attrs: { level: 2 },
      content: [adfText("Technical context")],
    });
    content.push(adfCodeBlock(tech, "text"));
  }

  if (content.length === 0) content.push(adfParagraph([]));
  return { type: "doc", version: 1, content };
}

function technicalText(context?: CaptureContext): string {
  if (!context) return "";
  const h = selectContextHighlights(context);
  const lines: string[] = [`URL: ${h.pageUrl}`, `UA: ${context.page.userAgent}`];
  if (h.element) lines.push(`Element: ${h.element}`);
  for (const e of h.jsErrors) {
    lines.push(`JS error: ${e.message}`);
    // The stack says where in the code it broke; its first line often repeats the message.
    for (const l of e.stack?.split("\n") ?? [])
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
