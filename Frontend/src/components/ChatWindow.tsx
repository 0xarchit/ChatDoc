import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, ArrowUp, BookOpen, FileText, LoaderCircle, MessageSquare, Plus, ScanLine, Search, Square } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import type { FolderEntry, ChatSession, ChatMessage, UploadedFile } from '@/lib/api';
import type { PipelineStatus } from '@/lib/event-stream';

interface ChatWindowProps {
  folder: FolderEntry;
  chat: ChatSession;
  busy: boolean;
  live: { text: string; question: string; status: PipelineStatus } | null;
  error?: string;
  onSendMessage: (message: string) => Promise<void>;
  onStop: () => void;
  onInspectMessage: (message: ChatMessage, citationIndex?: number) => void;
  onAddDocument: () => void;
  canAddDocument: boolean;
}

const SUGGESTIONS = [
  'Summarize the key obligations.',
  'What are the deadlines?',
  'What are the exceptions?',
];

const STAGE_LABELS: Record<string, string> = {
  connecting: 'Connecting to the server',
  preparing: 'Preparing your question',
  embedding_query: 'Analyzing your question',
  retrieving: 'Searching your documents',
  reading: 'Reviewing the matching passages',
  generating: 'Writing the answer',
  finalizing: 'Preparing citations',
};

function OCRNote({ doc }: { doc: UploadedFile }) {
  const notes = [
    doc.ocr_pages ? `${doc.ocr_pages} scanned ${doc.ocr_pages === 1 ? 'page' : 'pages'} read` : '',
    doc.ocr_unavailable ? 'OCR unavailable' : doc.ocr_skipped_pages ? `${doc.ocr_skipped_pages} ${doc.ocr_skipped_pages === 1 ? 'scan' : 'scans'} skipped at the OCR limit` : '',
    doc.ocr_unreadable_pages ? `${doc.ocr_unreadable_pages} unreadable ${doc.ocr_unreadable_pages === 1 ? 'scan' : 'scans'}` : '',
  ].filter(Boolean);
  if (!notes.length) return null;
  return <p className="flex items-start gap-2 text-xs text-muted-foreground"><ScanLine size={14} className="shrink-0" aria-hidden="true" /><span>{doc.filename} · {notes.join(' · ')}</span></p>;
}

export function ChatWindow({ folder, chat, busy, live, error, onSendMessage, onStop, onInspectMessage, onAddDocument, canAddDocument }: ChatWindowProps) {
  const [draft, setDraft] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [validation, setValidation] = useState('');
  const form = useRef<HTMLFormElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const wordCount = draft.trim().split(/\s+/).filter(Boolean).length;

  useLayoutEffect(() => {
    const area = viewport.current;
    if (area && follow.current) area.scrollTop = area.scrollHeight;
  }, [chat.messages.length, live?.question, live?.text, live?.status.stage]);

  async function ask(value: string) {
    const question = value.trim();
    if (!question || busy || submitting) return;
    if (!folder.byok && question.split(/\s+/).length > 100) {
      setValidation('Keep your question to 100 words or fewer.');
      return;
    }
    setValidation('');
    setSubmitting(true);
    setDraft('');
    follow.current = true;
    try {
      await onSendMessage(question);
    } catch {
      setDraft(current => current || question);
    } finally {
      setSubmitting(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void ask(draft);
  }

  return (
    <section className="desk-chat">
      <header className="desk-chat-header">
        <div className="desk-chat-width">
          <h1 className="desk-display truncate" title={chat.title}>{chat.title === 'New chat' ? 'Document chat' : chat.title}</h1>
          <div className="flex flex-wrap items-center gap-2">
            {folder.documents.map(doc => (
              <span className="desk-document" key={doc.upload_id} title={doc.filename}>
                <FileText size={15} aria-hidden="true" /><span className="truncate">{doc.filename}</span>
                {doc.pages !== undefined && <small>{doc.pages} {doc.pages === 1 ? 'page' : 'pages'}</small>}
              </span>
            ))}
            {canAddDocument && <button className="desk-add-doc" type="button" onClick={onAddDocument}><Plus size={15} /> Add document</button>}
          </div>
          <div className="space-y-1 [&:not(:empty)]:mt-2">
            {folder.documents.map(doc => <OCRNote key={doc.upload_id} doc={doc} />)}
          </div>
        </div>
      </header>
      <div className="desk-chat-scroll" ref={viewport} onScroll={event => {
        const target = event.currentTarget;
        follow.current = target.scrollHeight - target.scrollTop - target.clientHeight < 72;
      }}>
        <div className="desk-chat-width desk-messages">
          {!chat.messages.length && !live && (
            <div className="desk-chat-empty">
              <span className="desk-icon"><MessageSquare size={25} strokeWidth={1.6} aria-hidden="true" /></span>
              <h2 className="desk-display">What would you like to know?</h2>
              <p>Ask a question about the files in this folder.</p>
              <div className="desk-prompts">
                {SUGGESTIONS.map(question => (
                  <button key={question} type="button" disabled={busy || submitting} onClick={() => void ask(question)}>
                    {question}<ArrowRight size={15} aria-hidden="true" />
                  </button>
                ))}
              </div>
            </div>
          )}
          {chat.messages.map((message, index) => message.role === 'user' ?
            <Question key={index} text={message.text} /> :
            <Answer key={index} message={message} inspect={onInspectMessage} />)}
          {live && <>
            <Question text={live.question} />
            <div className="desk-answer">
              <span className="desk-answer-icon"><BookOpen size={17} aria-hidden="true" /></span>
              <div className="min-w-0 flex-1">
                <p className="desk-answer-byline">ChatDoc</p>
                <p className="desk-answer-status" role="status">
                  <LoaderCircle size={15} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                  {STAGE_LABELS[live.status.stage] || 'Working on the answer'}
                </p>
                {live.text && <div className="md-answer"><ReactMarkdown disallowedElements={['img']}>{live.text}</ReactMarkdown></div>}
              </div>
            </div>
          </>}
        </div>
      </div>

      <div className="desk-composer-region">
        <div className="desk-chat-width">
          {(validation || error) && <p className="desk-error mb-2" role="alert">{validation || error}</p>}
          <form className="desk-composer" ref={form} onSubmit={submit}>
            <textarea value={draft} rows={2} onChange={event => { setDraft(event.target.value); setValidation(''); }}
              aria-label="Ask a question" placeholder="Ask a question about your documents…"
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  form.current?.requestSubmit();
                }
              }}
            />
            {live ? (
              <button key="stop" type="button" aria-label="Stop response" title="Stop response" onClick={event => {
                event.preventDefault();
                onStop();
              }}><Square size={16} fill="currentColor" /></button>
            ) : (
              <button key="send" type="submit" aria-label="Send message" title="Send message" disabled={busy || submitting || !draft.trim()}>
                <ArrowUp size={21} />
              </button>
            )}
          </form>
          <div className="desk-composer-meta">
            <span>{busy && !live ? 'Another chat is generating an answer.' : 'Enter to send · Shift+Enter for a new line'}</span>
            {!folder.byok && <span>{wordCount}/100 words</span>}
          </div>
        </div>
      </div>
    </section>
  );
}

function Question({ text }: { text: string }) {
  return <div className="desk-question"><p>{text}</p></div>;
}

function Answer({ message, inspect }: {
  message: ChatMessage; inspect: ChatWindowProps['onInspectMessage'];
}) {
  const citations = new Set(message.citations?.map(citation => citation.index));
  const markdown = message.text.replace(/\[(\d+)\]/g, (match, number) => (
    citations.has(Number(number)) ? `[${number}](#citation-${number})` : match
  ));
  return (
    <article className="desk-answer">
      <span className="desk-answer-icon"><BookOpen size={17} aria-hidden="true" /></span>
      <div className="min-w-0 flex-1">
        <p className="desk-answer-byline">ChatDoc</p>
        <div className="md-answer">
          <ReactMarkdown disallowedElements={['img']} components={{
            a: ({ href, children }) => {
              const target = href?.match(/^#citation-(\d+)$/);
              if (target && citations.has(Number(target[1]))) {
                return <button className="desk-inline-source" aria-label={`Open source ${target[1]}`} type="button" onClick={() => inspect(message, Number(target[1]))}>{children}</button>;
              }
              return <a href={href}>{children}</a>;
            },
          }}>{markdown}</ReactMarkdown>
        </div>
        {(!!message.citations?.length || message.retrieval) && (
          <div className="desk-answer-sources">
            {message.citations?.map(citation => (
              <button key={citation.index} type="button" onClick={() => inspect(message, citation.index)} title={citation.quote}>
                <span className="desk-inline-source">{citation.index}</span>
                <span className="truncate">{citation.source}</span> <span className="shrink-0 text-muted-foreground">p. {citation.page}</span>
              </button>
            ))}
            {message.retrieval && <button type="button" onClick={() => inspect(message)}><Search size={15} /> Why this answer?</button>}
          </div>
        )}
      </div>
    </article>
  );
}
