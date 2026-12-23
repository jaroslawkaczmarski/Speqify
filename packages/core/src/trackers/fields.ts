// Trackers name issue types and priorities their own way: "Bug" is a type in Jira and GitHub, a
// label in Linear and GitLab, and "Błąd" in a Polish Jira. These find the tracker's own entry
// for what the ticket says, and never invent one the tracker doesn't have.
import type { TicketPriority, TicketType } from "../ticket.js";

/** Names for each type, the closest first. */
const TYPE_NAMES: Record<TicketType, string[]> = {
  bug: ["bug", "bugs", "defect", "błąd", "fehler", "bogue", "error", "erro", "バグ"],
  feature: [
    "feature",
    "new feature",
    "feature request",
    "features",
    "story",
    "user story",
    "enhancement",
    "nowa funkcja",
    "historyjka",
    "neue funktion",
    "nouvelle fonctionnalité",
    "nueva función",
    "nova funcionalidade",
    "新機能",
  ],
  improvement: [
    "improvement",
    "enhancement",
    "ulepszenie",
    "usprawnienie",
    "verbesserung",
    "amélioration",
    "mejora",
    "melhoria",
    "改善",
    "feature",
    "story",
  ],
  task: ["task", "chore", "zadanie", "aufgabe", "tâche", "tarea", "tarefa", "タスク"],
};

const PRIORITY_NAMES: Record<TicketPriority, string[]> = {
  urgent: ["urgent", "critical", "highest", "blocker", "pilny", "krytyczny", "najwyższy"],
  high: ["high", "major", "wysoki"],
  medium: ["medium", "normal", "średni", "normalny"],
  low: ["low", "minor", "niski"],
};

/** Names compared the way people read them: case, punctuation and emoji don't matter. */
const plainName = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

function find(names: readonly string[], known: readonly string[], key = plainName) {
  for (const name of names) {
    const hit = known.find((k) => key(k) === name);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

/** The tracker's issue type for the ticket's. */
export const matchType = (type: TicketType, known: readonly string[]): string | undefined =>
  find(TYPE_NAMES[type], known);

/** The label that says the ticket's type: "bug", "type: bug", "kind/bug". */
export const matchTypeLabel = (type: TicketType, labels: readonly string[]): string | undefined =>
  find(TYPE_NAMES[type], labels, (l) => plainName(l).replace(/^(?:issue )?(?:type|kind|t) /, ""));

/** The tracker's priority for the ticket's. */
export const matchPriority = (
  priority: TicketPriority,
  known: readonly string[],
): string | undefined => find(PRIORITY_NAMES[priority], known) ?? numbered(priority, known);

/** The label that says the ticket's priority: "priority: high", "high priority", "P1". A bare
 *  "high" or "low" could be about anything, so it doesn't count. */
export function matchPriorityLabel(
  priority: TicketPriority,
  labels: readonly string[],
): string | undefined {
  const key = (l: string) => {
    const name = plainName(l);
    const m =
      /^(?:priority|prio|priorytet) (.+)$/.exec(name) ?? /^(.+) (?:priority|prio)$/.exec(name);
    if (m) return m[1]!;
    return /^(?:urgent|critical|blocker)$/.test(name) ? name : "";
  };
  const known = labels.map((l) => key(l) || plainName(l));
  const hit = find(PRIORITY_NAMES[priority], labels, key);
  if (hit) return hit;
  const n = numbered(priority, known);
  return n === undefined ? undefined : labels[known.indexOf(n)];
}

/** "P0"…"P3", or "P1"…"P4" where there is no P0. */
function numbered(priority: TicketPriority, known: readonly string[]): string | undefined {
  const rank = { urgent: 0, high: 1, medium: 2, low: 3 }[priority];
  const from = known.some((k) => plainName(k) === "p0") ? 0 : 1;
  return known.find((k) => plainName(k) === `p${rank + from}`);
}
