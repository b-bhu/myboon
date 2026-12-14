const compact = (text: string) => text.trim().replace(/\s+/g, ' ');
const comparable = (text: string) => text.replace(/[.!?…:]+$/, '').trimEnd().toLowerCase();

/** Keep the published wording. Only detach a headline at an explicit boundary. */
export function latestPreview(headline: string, body: string): string | null {
  const lead = compact(body.split(/\n\s*\n/, 1)[0]);
  if (!lead) return null;
  const title = comparable(compact(headline));
  if (comparable(lead) === title) return null;
  if (!title || comparable(lead.slice(0, title.length)) !== title) return lead;

  // A shared start can be part of a different fact, including a decimal price.
  const boundary = /^(?:[.!?:]+| [—–-]) (.+)$/.exec(lead.slice(title.length));
  if (!boundary) return lead;
  const rest = boundary[1];
  if (comparable(rest) === title) return null;
  // Prefer the headline alone over a dangling clause or a short label.
  return /^[A-Z0-9$]\S* .+[.!?]$/.test(rest) ? rest : null;
}
