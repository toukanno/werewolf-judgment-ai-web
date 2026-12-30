import { Portrait } from './Portrait';
import type { ChatMessage } from '../types';

// Only declarations actually made in public chat belong on the player bar.
export function publicClaims(messages: ChatMessage[]) {
  const claims = new Map<string, string>();
  for (const msg of messages) {
    if (msg.type !== 'statement') continue;
    const claim = /^【([^【】]{1,14})CO】/.exec(msg.content)?.[1]
      ?? /^【CO】(.{1,14}?)です！$/.exec(msg.content)?.[1];
    if (claim) claims.set(msg.sender, claim);
  }
  return claims;
}

interface Props {
  sender: string;
  senderName: string;
  content: string;
  isHuman: boolean;
  avatarColor: string;
  avatarBg: string;
  initial: string;
  type: 'statement' | 'system' | 'vote' | 'night';
  onReply?: () => void;
}

export function ChatMessageBubble({ sender, senderName, content, isHuman, type, onReply }: Props) {
  if (type === 'system') {
    return (
      <div className="chat-system">
        <span className="system-text">{content}</span>
      </div>
    );
  }

  const quoteEnd = isHuman && content.startsWith('↪ ') ? content.indexOf('\n') : -1;
  return (
    <div className={`chat-row ${isHuman ? 'chat-right' : 'chat-left'}`}>
      {!isHuman && (
        <Portrait className="chat-avatar" id={sender} />
      )}
      <div className="chat-content">
        <span className="chat-name">
          {isHuman ? "あなた" : senderName}
          {onReply && (
            <button type="button" className="chat-reply" onClick={onReply} aria-label={senderName + 'に返信'}>
              <svg viewBox="0 0 20 16" width="14" height="12" fill="none" stroke="currentColor"
                strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M8 2 2 7l6 5V9c5 0 8 1 10 5-1-7-4-9-10-9Z" />
              </svg>
              返信
            </button>
          )}
        </span>
        <div className={`chat-bubble ${isHuman ? 'bubble-human' : 'bubble-ai'} ${type === 'vote' ? 'bubble-vote' : ''}`}>
          {quoteEnd > 0 && <span className="chat-quote">{content.slice(0, quoteEnd)}</span>}
          {content.slice(quoteEnd + 1)}
        </div>
      </div>
      {isHuman && (
        <Portrait className="chat-avatar" id={sender} />
      )}
    </div>
  );
}
