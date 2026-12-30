// A daytime claim can be a bluff. Do not check the target's actual role.
export function reportedWolf(
  log: { day: number; type: string; publicContent?: string | null }[],
  day: number,
  candidates: { name: string; id: string }[],
  players: { name: string; id: string }[] = candidates,
) {
  for (let i = log.length - 1; i >= 0; i--) {
    const line = log[i];
    if (line.day !== day || line.type !== '発言') continue;
    const text = line.publicContent;
    if (!text || !/^【(占い師?|賢者|名探偵)CO】/.test(text)) continue;
    // Only accept an explicit, unambiguous report, including when a person
    // mentioned in the statement has already died or is not a legal target.
    const matches = players.filter(p => text.includes(p.name + 'さん'));
    if (matches.length !== 1 || !candidates.some(p => p.id === matches[0].id)) continue;
    const name = matches[0].name + 'さん';
    const parts = text.split(name);
    if (parts.length !== 2 || parts[0].includes('】', parts[0].indexOf('】') + 1)) continue;
    if (/^(?:は|の役職は|を占った結果、|を占いました。結果は|→)【(?:人狼|大狼|賢狼)】(?:でした|です)?[！。!]?\s*$/.test(parts[1])) {
      return matches[0].id;
    }
  }
  return null;
}
