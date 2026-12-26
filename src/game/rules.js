/** @type {Readonly<import('../types').RoomRules>} */
const DEFAULT_ROOM_RULES = Object.freeze({
  tieBreak: 'runoff',
  voteVisibility: 'public',
  allowConsecutiveGuard: false,
});

function normalizeRoomRules(rules) {
  const tieBreak = rules?.tieBreak;
  return {
    tieBreak: tieBreak === 'random' || tieBreak === 'skip' ? tieBreak : DEFAULT_ROOM_RULES.tieBreak,
    voteVisibility: rules?.voteVisibility === 'secret' ? 'secret' : DEFAULT_ROOM_RULES.voteVisibility,
    allowConsecutiveGuard: rules?.allowConsecutiveGuard === true,
  };
}

export { DEFAULT_ROOM_RULES, normalizeRoomRules };
