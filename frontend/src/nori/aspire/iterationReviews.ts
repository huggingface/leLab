// The iteration worker publishes this changelog before emitting iteration_review.
// Its numbered hypotheses and H-numbered decisions include reviews from older workers.
export const HARNESS_CHANGELOG = "harness_changelong.md";

export function iterationReviewDetails(changelog: string): Map<number, string> {
  const reviews = new Map<number, string>();
  for (const section of changelog.replace(/\r\n/g, "\n").split(/^## Attempt /m).slice(1)) {
    const header = /^(\d+) · [^\n]+\n\nTask ID /.exec(section);
    if (!header) continue;

    const paragraphs = section.trimEnd().split(/\n\n+/);
    const report = paragraphs.findIndex((p) => /^1\. /.test(p));
    if (report < 0) continue; // A pending review can already have an attempt heading.

    const hypotheses = new Map<string, string[]>();
    for (const line of paragraphs[report].split("\n")) {
      const item = /^(\d+)\. (.+)$/.exec(line);
      if (item) hypotheses.set(item[1], [`H${item[1]} · ${item[2]}`]);
    }

    // The rationale follows the report and is already printed by the review event.
    let disposition = "Applied";
    let noChanges = false;
    for (const paragraph of paragraphs.slice(report + 2)) {
      if (paragraph === "Unapplied proposals") disposition = "Unapplied";
      for (const line of paragraph.split("\n")) {
        if (line === "- No harness changes.") noChanges = true;
        const decision = /^- H(\d+) · (.+)$/.exec(line);
        if (decision) hypotheses.get(decision[1])?.push(`  ${disposition} · ${decision[2]}`);
      }
    }

    const details = Array.from(hypotheses.values(), (lines) => lines.join("\n"));
    if (noChanges) details.push("No harness changes.");
    reviews.set(Number(header[1]), details.join("\n\n"));
  }
  return reviews;
}
