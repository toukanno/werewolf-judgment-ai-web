import type { RoomRules } from '../types';

export const DEFAULT_ROOM_RULES: Readonly<RoomRules>;
export function normalizeRoomRules(rules?: unknown): RoomRules;
