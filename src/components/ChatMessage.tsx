import { Portrait } from './Portrait';
interface Props {
  sender: string;
  senderName: string;
  content: string;
  isHuman: boolean;
  avatarColor: string;
  avatarBg: string;
  initial: string;
  type: 'statement' | 'system' | 'vote' | 'night';
}

export function ChatMessageBubble({ sender, senderName, content, isHuman, type }: Props) {
  if (type === 'system') {
    return (
      <div className="chat-system">
        <span className="system-text">{content}</span>
      </div>
    );
  }

  return (
    <div className={`chat-row ${isHuman ? 'chat-right' : 'chat-left'}`}>
      {!isHuman && (
        <Portrait className="chat-avatar" id={sender} />
      )}
      <div className="chat-content">
        <span className="chat-name">{isHuman ? "あなた" : senderName}</span>
        <div className={`chat-bubble ${isHuman ? 'bubble-human' : 'bubble-ai'} ${type === 'vote' ? 'bubble-vote' : ''}`}>
          {content}
        </div>
      </div>
      {isHuman && (
        <Portrait className="chat-avatar" id={sender} />
      )}
    </div>
  );
}
