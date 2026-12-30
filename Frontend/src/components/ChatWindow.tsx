import { useState, useRef, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Badge } from '@/components/ui/badge';
import { FolderEntry, ChatSession, ChatMessage } from '@/lib/api';
import {
  Send,
  Bot,
  User,
  Loader2,
  Shield,
  Search,
  FileText,
  Plus,
  Sparkles,
  Clock,
  Layers,
} from 'lucide-react';
import { useForm } from 'react-hook-form';
import toast from 'react-hot-toast';
import ReactMarkdown from 'react-markdown';

interface ChatWindowProps {
  folder: FolderEntry;
  chat: ChatSession;
  isLoading: boolean;
  onSendMessage: (message: string) => Promise<void>;
  onInspectMessage?: (message: ChatMessage, citationIndex?: number) => void;
  onAddDocument?: () => void;
  canAddDocument?: boolean;
}

interface ChatForm {
  message: string;
}

const SUGGESTIONS = [
  'Summarize the key obligations in these documents.',
  'What are the important dates or deadlines mentioned?',
  'List any penalties, exceptions, or eligibility rules.',
];

export function ChatWindow({
  folder,
  chat,
  isLoading,
  onSendMessage,
  onInspectMessage,
  onAddDocument,
  canAddDocument,
}: ChatWindowProps) {
  const { register, handleSubmit, reset, watch, setValue, formState: { errors } } = useForm<ChatForm>();
  const [isSending, setIsSending] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const message = watch('message', '');

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chat.messages.length]);

  const submitMessage = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;

    if (!folder.byok) {
      const wordCount = trimmed.split(/\s+/).length;
      if (wordCount > 100) {
        toast.error('Message too long. Maximum 100 words for non-BYOK uploads.');
        return;
      }
    }

    setIsSending(true);
    try {
      await onSendMessage(trimmed);
      reset();
    } catch (error) {
      toast.error('Failed to send message');
    } finally {
      setIsSending(false);
    }
  };

  const onSubmit = async (data: ChatForm) => {
    await submitMessage(data.message);
  };

  const busy = isLoading || isSending;

  const formatTimestamp = (timestamp: string) =>
    new Date(timestamp).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });

  const renderAssistantMarkdown = (msg: ChatMessage) => {
    const withCitationLinks = msg.text.replace(/\[(\d+)\]/g, '[$1](#citation-$1)');
    return (
      <div className="md-answer">
        <ReactMarkdown
          components={{
            pre: (props: any) => <pre className="overflow-x-auto max-w-full" {...props} />,
            code: (props: any) => <code {...props} />,
            table: (props: any) => (
              <div className="overflow-x-auto">
                <table className="min-w-full text-xs" {...props} />
              </div>
            ),
            img: (props: any) => <img className="max-w-full h-auto rounded-md" {...props} />,
            a: (props: any) => {
              const href: string = props.href || '';
              const match = href.match(/^#citation-(\d+)$/);
              if (match) {
                const idx = parseInt(match[1], 10);
                return (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      onInspectMessage?.(msg, idx);
                    }}
                    className="inline-flex items-center align-baseline mx-0.5 rounded border border-accent/40 bg-accent/10 px-1 text-[10px] font-code font-medium text-accent hover:bg-accent/20 transition-colors"
                    title={`Open source ${idx}`}
                  >
                    [{idx}]
                  </button>
                );
              }
              return <a className="underline break-words" {...props} />;
            },
          }}
        >
          {withCitationLinks}
        </ReactMarkdown>
      </div>
    );
  };

  return (
    <div className="h-full flex flex-col min-h-0">
      {/* Thread header */}
      <div className="px-6 pt-5 pb-4 border-b border-border/70 bg-background/40">
        <p className="eyebrow flex items-center gap-1.5">
          <FolderOpenIcon />
          {folder.name}
          {folder.byok && (
            <Badge variant="outline" className="ml-1 h-4 px-1.5 text-[9px] border-success/40 text-success bg-success/5">
              <Shield className="h-2.5 w-2.5 mr-0.5" /> protected
            </Badge>
          )}
        </p>
        <div className="flex items-end justify-between gap-3 mt-1">
          <h2 className="font-display text-[1.8rem] leading-tight font-medium tracking-tight truncate">
            {chat.title}
          </h2>
          <span className="hidden sm:inline-flex items-center gap-1 text-[10px] font-code text-muted-foreground pb-1.5 flex-shrink-0">
            <Clock className="h-3 w-3" />
            {chat.messages.length} msg
          </span>
        </div>

        {/* Documents attached to this folder */}
        <div className="flex flex-wrap items-center gap-1.5 mt-3">
          {folder.documents.map((doc, i) => (
            <span
              key={doc.upload_id}
              className="inline-flex items-center gap-1.5 rounded-md border border-border/80 bg-card px-2 py-1 text-[11px] shadow-[0_1px_0_hsl(var(--border))]"
              title={doc.filename}
            >
              <span className="font-code text-[9px] text-accent">D{i + 1}</span>
              <FileText className="h-3 w-3 text-primary" />
              <span className="max-w-[150px] truncate font-medium">{doc.filename}</span>
              {doc.pages !== undefined && (
                <span className="text-muted-foreground font-code text-[9px]">{doc.pages}p</span>
              )}
            </span>
          ))}
          {canAddDocument && onAddDocument && (
            <button
              type="button"
              onClick={onAddDocument}
              className="inline-flex items-center gap-1 rounded-md border border-dashed border-border px-2 py-1 text-[11px] text-muted-foreground hover:text-primary hover:border-primary/50 transition-colors"
            >
              <Plus className="h-3 w-3" />
              Add document
            </button>
          )}
        </div>
      </div>

      {/* Messages */}
      <ScrollArea className="flex-1 min-h-0">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 py-6 space-y-6">
          {chat.messages.length === 0 ? (
            <div className="py-10 text-center animate-fade-up">
              <div className="mx-auto h-12 w-12 rounded-2xl border border-border bg-card flex items-center justify-center shadow-sm">
                <Sparkles className="h-5 w-5 text-accent" />
              </div>
              <h3 className="font-display text-2xl font-medium mt-4 tracking-tight">
                Ask across {folder.documents.length === 1 ? 'this document' : `these ${folder.documents.length} documents`}
              </h3>
              <p className="text-sm text-muted-foreground mt-1.5 max-w-md mx-auto">
                Answers are grounded in your uploaded files, with citations and a full retrieval trace you can inspect.
              </p>
              <div className="mt-6 flex flex-col sm:flex-row flex-wrap justify-center gap-2">
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => {
                      setValue('message', s);
                      submitMessage(s);
                    }}
                    disabled={busy}
                    className="text-left text-xs rounded-lg border border-border bg-card/70 px-3 py-2 hover:border-primary/40 hover:bg-card transition-colors disabled:opacity-50"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            chat.messages.map((msg, index) => (
              <div
                key={index}
                className={`flex w-full items-start gap-3 animate-fade-up ${
                  msg.role === 'user' ? 'justify-end' : 'justify-start'
                }`}
              >
                {msg.role === 'assistant' && (
                  <div className="flex-shrink-0 mt-0.5 w-8 h-8 rounded-lg bg-primary text-primary-foreground flex items-center justify-center shadow-sm">
                    <Bot className="h-4 w-4" />
                  </div>
                )}

                <div
                  className={`min-w-0 ${
                    msg.role === 'user'
                      ? 'max-w-[82%] rounded-2xl rounded-br-md bg-primary text-primary-foreground px-4 py-2.5 shadow-[0_10px_24px_-18px_hsl(var(--primary))]'
                      : 'flex-1 max-w-[92%] rounded-2xl rounded-tl-md bg-card border border-border/80 px-4 py-3.5 shadow-[0_10px_28px_-24px_hsl(30_20%_25%)]'
                  }`}
                >
                  {msg.role === 'assistant' ? (
                    renderAssistantMarkdown(msg)
                  ) : (
                    <div className="text-sm break-words whitespace-pre-wrap leading-relaxed">{msg.text}</div>
                  )}

                  {/* Citations + explainability trigger */}
                  {msg.role === 'assistant' && (msg.citations?.length || msg.retrieval || msg.timings_ms) && (
                    <div className="mt-3 pt-2.5 border-t border-dashed border-border space-y-2">
                      {msg.citations && msg.citations.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {msg.citations.map((c) => (
                            <button
                              key={`${c.index}-${c.chunk_id}`}
                              type="button"
                              onClick={() => onInspectMessage?.(msg, c.index)}
                              className="inline-flex items-center gap-1 rounded-md border border-border bg-background/60 hover:bg-background px-1.5 py-0.5 text-[11px] transition-colors"
                              title={c.quote}
                            >
                              <span className="font-code font-semibold text-accent">[{c.index}]</span>
                              <span className="truncate max-w-[150px]">{c.source}</span>
                              <span className="text-muted-foreground font-code text-[10px]">p.{c.page}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-2">
                        {msg.retrieval && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-6 px-2 text-[11px] border-border bg-background/50"
                            onClick={() => onInspectMessage?.(msg)}
                          >
                            <Search className="h-3 w-3 mr-1" />
                            Why this answer?
                          </Button>
                        )}
                        {msg.retrieval?.mode && (
                          <span className="text-[10px] font-code text-muted-foreground">
                            {msg.retrieval.mode}
                            {msg.retrieval.fusion ? ` · ${msg.retrieval.fusion}` : ''}
                          </span>
                        )}
                        {msg.retrieval?.candidates && (
                          <span className="text-[10px] font-code text-muted-foreground">
                            {msg.retrieval.candidates.length} candidates
                          </span>
                        )}
                        {msg.timings_ms?.total !== undefined && (
                          <span className="text-[10px] font-code text-muted-foreground">
                            {Math.round(msg.timings_ms.total)} ms
                          </span>
                        )}
                      </div>
                    </div>
                  )}

                  <div
                    className={`text-[10px] font-code mt-2 ${
                      msg.role === 'user' ? 'text-primary-foreground/60 text-right' : 'text-muted-foreground/70'
                    }`}
                  >
                    {formatTimestamp(msg.ts)}
                  </div>
                </div>

                {msg.role === 'user' && (
                  <div className="flex-shrink-0 mt-0.5 w-8 h-8 rounded-lg bg-secondary border border-border text-foreground flex items-center justify-center">
                    <User className="h-4 w-4" />
                  </div>
                )}
              </div>
            ))
          )}

          {busy && (
            <div className="flex w-full items-start gap-3 justify-start animate-fade-up">
              <div className="flex-shrink-0 mt-0.5 w-8 h-8 rounded-lg bg-primary text-primary-foreground flex items-center justify-center">
                <Bot className="h-4 w-4" />
              </div>
              <div className="rounded-2xl rounded-tl-md bg-card border border-border/80 px-4 py-3 flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin text-accent" />
                <span>Searching dense &amp; BM25 indexes, then reading the evidence…</span>
              </div>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>
      </ScrollArea>

      {/* Composer */}
      <div className="border-t border-border/70 bg-background/60 px-4 sm:px-6 py-4">
        <div className="max-w-3xl mx-auto">
          <form onSubmit={handleSubmit(onSubmit)} className="flex items-end gap-2">
            <div className="flex-1">
              <Input
                {...register('message', {
                  required: 'Please enter a message',
                  validate: (value) => {
                    if (!folder.byok && value.trim().split(/\s+/).length > 100) {
                      return 'Message too long (max 100 words for non-BYOK)';
                    }
                    return true;
                  },
                })}
                placeholder={
                  folder.documents.length > 1
                    ? `Ask across ${folder.documents.length} documents…`
                    : 'Ask a question about this document…'
                }
                disabled={busy}
                className="h-11 bg-card border-border/80 shadow-sm text-sm"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSubmit(onSubmit)();
                  }
                }}
              />
              {errors.message && (
                <p className="text-xs text-destructive mt-1">{errors.message.message}</p>
              )}
            </div>
            <Button
              type="submit"
              disabled={busy || !message.trim()}
              size="icon"
              className="h-11 w-11 bg-accent text-accent-foreground hover:bg-accent/90 shadow-[0_10px_20px_-12px_hsl(var(--accent))]"
              aria-label="Send message"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            </Button>
          </form>
          <div className="mt-1.5 flex items-center justify-between text-[10px] font-code text-muted-foreground/80">
            <span>{folder.documents.length} doc(s) in scope · hybrid BM25 + vector retrieval</span>
            <span>{!folder.byok ? `${message.trim().split(/\s+/).filter(Boolean).length}/100 words` : 'Enter to send'}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function FolderOpenIcon() {
  return <Layers className="h-3 w-3 text-accent" />;
}
