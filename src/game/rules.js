/** @type {Readonly<import('../types').RoomRules>} */
const DEFAULT_ROOM_RULES = Object.freeze({
  tieBreak: 'runoff',
  voteVisibility: 'public',
  allowConsecutiveGuard: false,
});

function normalizeRoomRules(rules) {
  const tieBreak = rules?.tieBreak;
  // ルールは試合開始時に確定する。難易度・プリセット等の余分な入力は
  // ルールへ取り込まず、確定後の書き換えもできないよう凍結する (#344 #345)。
  return Object.freeze({
    tieBreak: tieBreak === 'random' || tieBreak === 'skip' ? tieBreak : DEFAULT_ROOM_RULES.tieBreak,
    voteVisibility: rules?.voteVisibility === 'secret' ? 'secret' : DEFAULT_ROOM_RULES.voteVisibility,
    allowConsecutiveGuard: rules?.allowConsecutiveGuard === true,
  });
}

export { DEFAULT_ROOM_RULES, normalizeRoomRules };
