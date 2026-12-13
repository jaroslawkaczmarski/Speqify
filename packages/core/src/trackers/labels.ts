/** How many labels a tracker list is read up to. Jira's list covers the whole site, so a very
 *  large site may have more; a draft can't pick those, but labels typed by hand still go. */
export const MAX_LABELS = 1000;

/** Label names compared the way people read them: case, spaces, hyphens and underscores
 *  don't matter, so "Needs triage" finds "needs-triage". */
function labelKey(label: string): string {
  return label
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "-");
}

/** The suggested labels the tracker already has, in the tracker's own spelling, without
 *  duplicates. Labels it doesn't have are dropped, so a draft never adds new ones. */
export function pickLabels(suggested: readonly string[], known: readonly string[]): string[] {
  const byKey = new Map<string, string>();
  for (const name of known) if (!byKey.has(labelKey(name))) byKey.set(labelKey(name), name);
  const picked: string[] = [];
  for (const name of suggested) {
    const match = byKey.get(labelKey(name));
    if (match && !picked.includes(match)) picked.push(match);
  }
  return picked;
}
