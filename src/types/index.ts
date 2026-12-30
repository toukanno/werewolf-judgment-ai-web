export interface Player {
  id: string;
  name: string;
  role: string;
  isHuman: boolean;
  isAlive: boolean;
  deathCause?: string;
  personality: string | null;
  style: string | null;
  avatarColor: string;
  avatarBg: string;
  initial: string;
}

export interface Role {
  id: string;
  name: string;
  team: string;
  ability: string | null;
  nightAction: boolean;
  appearAsWerewolf: boolean;
  description: string;
  color: string;
  icon: string;
  category: string;
}

export interface TeamInfo {
  name: string;
  color: string;
  displayColor: string;
}

export interface LogEntry {
  type: string;
  content: string;
  publicContent: string | null;
  sender: string | null;
  day: number;
  phase: string;
  time: number;
}

export interface ChatMessage {
  id: string;
  sender: string;
  senderName: string;
  content: string;
  isHuman: boolean;
  avatarColor: string;
  avatarBg: string;
  initial: string;
  type: 'statement' | 'system' | 'vote' | 'night';
}

export interface NightResult {
  killed: string[];
  guarded: string | null;
  trapped: string | null;
  healed: string[];
  blessed: string | null;
  divineResult: string | null;
  divineTarget: string | null;
  sageResult: string | null;
  sageTarget: string | null;
  investigateResult: string | null;
  investigateTarget: string | null;
  paladinResult: string | null;
  paladinTarget: string | null;
  mediumResult: { playerId: string; name: string; result: string } | null;
  events: NightEvent[];
}

export interface NightEvent {
  type: string;
  target: string;
  result?: string;
  accurate?: boolean;
  actualVictim?: string;
  visitors?: string[];
}

export interface VoteRecord {
  [voterId: string]: string;
}

export type Screen = 'title' | 'lobby' | 'game' | 'result' | 'guide';
export type GamePhase = 'day' | 'vote' | 'night';
export type ApiProvider = 'groq' | 'openrouter' | 'openai' | 'anthropic' | 'none';

export interface RoomRules {
  tieBreak: 'runoff' | 'random' | 'skip';
  voteVisibility: 'public' | 'secret';
  allowConsecutiveGuard: boolean;
}

export interface VoteResolution {
  executedId: string | null;
  runoffIds: string[];
  votes: VoteRecord;
  counts: Record<string, number>;
}

export interface GameConfig {
  playerName: string;
  playerCount: number;
  preset: 'standard' | 'advanced' | 'custom';
  composition: Record<string, number>;
  apiProvider: ApiProvider;
  apiKey: string;
  rules?: RoomRules;
}
