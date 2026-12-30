import { useEffect, useRef } from 'react';
import { Citation, Conversation, StudyPlan } from '../../types/campusgenie';
import { InputBox } from './InputBox';
import { MessageBubble } from './MessageBubble';
import { WelcomeScreen } from './WelcomeScreen';

interface ChatWindowProps {
  conversation: Conversation | null;
  samplePlan: StudyPlan;
  isStreaming: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
  onCopy: (text: string) => void;
  onRegenerate: (messageId: string) => void;
  onFeedback: (messageId: string, feedback: 'like' | 'dislike') => void;
  onOpenCitation: (citation: Citation) => void;
  onOpenPlannerView: () => void;
  onOpenEventsView: () => void;
  onOpenDocumentsView: () => void;
}

export function ChatWindow({
  conversation,
  samplePlan,
  isStreaming,
  onSend,
  onStop,
  onCopy,
  onRegenerate,
  onFeedback,
  onOpenCitation,
  onOpenPlannerView,
  onOpenEventsView,
  onOpenDocumentsView,
}: ChatWindowProps) {
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
  }, [conversation?.messages.length, conversation?.messages[conversation.messages.length - 1]?.content]);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex min-h-full w-full max-w-[920px] flex-col px-4 py-4 sm:px-7 sm:py-5">
          {!conversation || conversation.messages.length === 0 ? (
            <WelcomeScreen onSendPrompt={onSend} />
          ) : (
            <div className="flex flex-col gap-5 pb-2" aria-live="polite">
              {conversation.messages.map((msg) => (
                <MessageBubble
                  key={msg.id}
                  message={msg}
                  samplePlan={samplePlan}
                  onCopy={onCopy}
                  onRegenerate={onRegenerate}
                  onFeedback={onFeedback}
                  onOpenCitation={onOpenCitation}
                  onOpenPlannerView={onOpenPlannerView}
                  onOpenEventsView={onOpenEventsView}
                />
              ))}
              <div ref={bottomRef} />
            </div>
          )}
        </div>
      </div>

      <InputBox
        isStreaming={isStreaming}
        onSend={onSend}
        onStop={onStop}
        onAttachClick={onOpenDocumentsView}
      />
    </div>
  );
}
