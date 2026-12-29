import { useMemo } from 'react';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { ChatMessage, ChunkTrace } from '@/lib/api';
import { CheckCircle2, Circle, Clock, FileText, GitBranch, Braces, Search } from 'lucide-react';

interface ExplainabilityPanelProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  message: ChatMessage | null;
  highlightCitation?: number | null;
}

function fmt(value: number | null | undefined, digits = 4): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return value.toFixed(digits);
}

function pct(value: number | null | undefined, max: number): number {
  if (value === null || value === undefined || !max || max <= 0) return 0;
  return Math.max(2, Math.min(100, Math.round((Math.abs(value) / max) * 100)));
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function HighlightedText({ text, terms }: { text: string; terms: string[] }) {
  const nodes = useMemo(() => {
    const clean = terms.filter(t => t && t.length > 1).map(escapeRegExp);
    if (!clean.length) return [text];
    const re = new RegExp(`(${clean.join('|')})`, 'gi');
    return text.split(re).map((part, i) =>
      i % 2 === 1 ? (
        <mark key={i} className="bg-yellow-300/70 dark:bg-yellow-500/30 rounded px-0.5 text-foreground">
          {part}
        </mark>
      ) : (
        <span key={i}>{part}</span>
      )
    );
  }, [text, terms]);
  return <>{nodes}</>;
}

function ScoreBar({
  label,
  score,
  rank,
  max,
  colorClass,
  display,
}: {
  label: string;
  score: number | null | undefined;
  rank: number | null | undefined;
  max: number;
  colorClass: string;
  display?: string;
}) {
  const has = score !== null && score !== undefined;
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium">{label}</span>
        <span className="font-mono text-muted-foreground">
          {has ? (display ?? fmt(score)) : 'not retrieved'}
          {rank ? ` · rank #${rank}` : ''}
        </span>
      </div>
      <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
        <div
          className={`h-full rounded-full ${has ? colorClass : 'bg-transparent'}`}
          style={{ width: has ? `${pct(score, max)}%` : '0%' }}
        />
      </div>
    </div>
  );
}

function CandidateCard({
  cand,
  maxDense,
  maxSparse,
  maxFused,
  highlighted,
  fusion,
}: {
  cand: ChunkTrace;
  maxDense: number;
  maxSparse: number;
  maxFused: number;
  highlighted: boolean;
  fusion: string | null;
}) {
  return (
    <Card
      className={`transition-shadow ${
        cand.selected_for_prompt
          ? 'border-emerald-500/40 bg-emerald-500/[0.03]'
          : 'opacity-90'
      } ${highlighted ? 'ring-2 ring-primary shadow-md' : ''}`}
    >
      <CardHeader className="pb-2 pt-3 px-3">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {cand.citation_index ? (
              <Badge variant="default" className="text-[10px] px-1.5 py-0">
                [{cand.citation_index}]
              </Badge>
            ) : null}
            <CardTitle className="text-sm font-medium truncate flex items-center gap-1">
              <FileText className="h-3.5 w-3.5 flex-shrink-0" />
              {cand.source || 'document'}
              <span className="text-muted-foreground font-normal">· p.{cand.page}</span>
            </CardTitle>
          </div>
          <div className="flex items-center gap-1 flex-shrink-0">
            {cand.fused_rank ? (
              <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                #{cand.fused_rank}
              </Badge>
            ) : null}
            {cand.selected_for_prompt ? (
              <Badge className="text-[10px] px-1.5 py-0 bg-emerald-600 hover:bg-emerald-600 text-white">
                <CheckCircle2 className="h-2.5 w-2.5 mr-1" />
                Sent to LLM
              </Badge>
            ) : (
              <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                <Circle className="h-2.5 w-2.5 mr-1" />
                not used
              </Badge>
            )}
          </div>
        </div>
      </CardHeader>
      <CardContent className="px-3 pb-3 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <ScoreBar
            label="Dense (cosine)"
            score={cand.dense_score}
            rank={cand.dense_rank}
            max={maxDense}
            colorClass="bg-blue-500"
          />
          <ScoreBar
            label="Sparse (BM25)"
            score={cand.sparse_score}
            rank={cand.sparse_rank}
            max={maxSparse}
            colorClass="bg-amber-500"
          />
          <ScoreBar
            label={`Fused${fusion ? ` (${fusion.toUpperCase()})` : ''}`}
            score={cand.fused_score}
            rank={cand.fused_rank}
            max={maxFused}
            colorClass="bg-emerald-500"
            display={cand.fused_score !== null && cand.fused_score < 1 ? fmt(cand.fused_score, 5) : undefined}
          />
        </div>

        <p className="text-sm leading-relaxed whitespace-pre-wrap break-words bg-muted/40 rounded-md p-2.5 border">
          <HighlightedText text={cand.text} terms={cand.matched_terms} />
        </p>

        {cand.matched_terms.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-[11px] text-muted-foreground mr-1">Matched terms:</span>
            {cand.matched_terms.map(term => (
              <Badge key={term} variant="outline" className="text-[10px] px-1.5 py-0 font-mono">
                {term}
              </Badge>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function ExplainabilityPanel({
  open,
  onOpenChange,
  message,
  highlightCitation,
}: ExplainabilityPanelProps) {
  const retrieval = message?.retrieval ?? null;
  const candidates = retrieval?.candidates ?? [];
  const timings = message?.timings_ms ?? {};
  const citations = message?.citations ?? [];

  const maxDense = useMemo(
    () => Math.max(0, ...candidates.map(c => c.dense_score ?? 0)),
    [candidates]
  );
  const maxSparse = useMemo(
    () => Math.max(0, ...candidates.map(c => c.sparse_score ?? 0)),
    [candidates]
  );
  const maxFused = useMemo(
    () => Math.max(0, ...candidates.map(c => c.fused_score ?? 0)),
    [candidates]
  );

  const rawJson = useMemo(
    () =>
      JSON.stringify(
        {
          trace_id: message?.trace_id,
          question: message?.text ? undefined : undefined,
          answer: message?.role === 'assistant' ? message.text : undefined,
          citations: message?.citations,
          retrieval: message?.retrieval,
          timings_ms: message?.timings_ms,
        },
        null,
        2
      ),
    [message]
  );

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full sm:max-w-2xl p-0 flex flex-col">
        <SheetHeader className="p-4 border-b">
          <SheetTitle className="flex items-center gap-2">
            <Search className="h-5 w-5" />
            Why this answer?
          </SheetTitle>
          <SheetDescription>
            Full retrieval trace: which chunks were found by dense and BM25 search, how they were
            fused and ranked, and what was sent to the model.
          </SheetDescription>
        </SheetHeader>

        <Tabs defaultValue="sources" className="flex-1 flex flex-col min-h-0">
          <div className="px-4 pt-3">
            <TabsList className="grid w-full grid-cols-3">
              <TabsTrigger value="sources">
                <Search className="h-3.5 w-3.5 mr-1.5" />
                Sources ({candidates.length})
              </TabsTrigger>
              <TabsTrigger value="pipeline">
                <GitBranch className="h-3.5 w-3.5 mr-1.5" />
                Pipeline
              </TabsTrigger>
              <TabsTrigger value="raw">
                <Braces className="h-3.5 w-3.5 mr-1.5" />
                Raw JSON
              </TabsTrigger>
            </TabsList>
          </div>

          <TabsContent value="sources" className="flex-1 min-h-0 mt-3">
            <ScrollArea className="h-full px-4 pb-4">
              {!retrieval ? (
                <p className="text-sm text-muted-foreground py-8 text-center">
                  No retrieval trace stored for this message.
                </p>
              ) : candidates.length === 0 ? (
                <p className="text-sm text-muted-foreground py-8 text-center">
                  No chunks were retrieved. The model refused to answer from empty context.
                </p>
              ) : (
                <div className="space-y-3">
                  <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
                    <Badge variant="secondary">mode: {retrieval.mode}</Badge>
                    {retrieval.fusion && <Badge variant="secondary">fusion: {retrieval.fusion}</Badge>}
                    {retrieval.rrf_k && <Badge variant="secondary">rrf_k: {retrieval.rrf_k}</Badge>}
                    {citations.length > 0 && (
                      <Badge variant="secondary">{citations.length} cited source(s)</Badge>
                    )}
                  </div>
                  {candidates.map(cand => (
                    <CandidateCard
                      key={cand.chunk_id}
                      cand={cand}
                      maxDense={maxDense}
                      maxSparse={maxSparse}
                      maxFused={maxFused}
                      fusion={retrieval.fusion}
                      highlighted={
                        highlightCitation !== null &&
                        highlightCitation !== undefined &&
                        cand.citation_index === highlightCitation
                      }
                    />
                  ))}
                </div>
              )}
            </ScrollArea>
          </TabsContent>

          <TabsContent value="pipeline" className="flex-1 min-h-0 mt-3">
            <ScrollArea className="h-full px-4 pb-4">
              {!retrieval ? (
                <p className="text-sm text-muted-foreground py-8 text-center">
                  No pipeline trace available.
                </p>
              ) : (
                <div className="space-y-4">
                  <Card>
                    <CardHeader className="pb-2 pt-3 px-3">
                      <CardTitle className="text-sm flex items-center gap-1.5">
                        <Clock className="h-4 w-4" />
                        Stage timings
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="px-3 pb-3 space-y-2">
                      {Object.entries(timings).length === 0 ? (
                        <p className="text-xs text-muted-foreground">No timings recorded.</p>
                      ) : (
                        Object.entries(timings).map(([stage, ms]) => {
                          const max = Math.max(0, ...Object.values(timings));
                          return (
                            <div key={stage} className="space-y-1">
                              <div className="flex justify-between text-xs">
                                <span className="font-medium">{stage}</span>
                                <span className="font-mono text-muted-foreground">{ms} ms</span>
                              </div>
                              <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-primary"
                                  style={{ width: `${pct(ms, max)}%` }}
                                />
                              </div>
                            </div>
                          );
                        })
                      )}
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader className="pb-2 pt-3 px-3">
                      <CardTitle className="text-sm">Retrieval parameters</CardTitle>
                    </CardHeader>
                    <CardContent className="px-3 pb-3">
                      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
                        {Object.entries(retrieval.params).map(([key, value]) => (
                          <div key={key} className="flex justify-between gap-2 border-b border-dashed py-0.5">
                            <dt className="text-muted-foreground">{key}</dt>
                            <dd className="font-mono text-right break-all">
                              {typeof value === 'object' ? JSON.stringify(value) : String(value)}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    </CardContent>
                  </Card>

                  {citations.length > 0 && (
                    <Card>
                      <CardHeader className="pb-2 pt-3 px-3">
                        <CardTitle className="text-sm">Citations passed to the answer</CardTitle>
                      </CardHeader>
                      <CardContent className="px-3 pb-3 space-y-2">
                        {citations.map(c => (
                          <div key={c.index} className="text-xs border rounded-md p-2">
                            <div className="flex items-center gap-2 mb-1">
                              <Badge className="text-[10px] px-1.5 py-0">[{c.index}]</Badge>
                              <span className="font-medium">
                                {c.source} · p.{c.page}
                              </span>
                            </div>
                            <p className="text-muted-foreground whitespace-pre-wrap break-words">
                              {c.quote}
                            </p>
                          </div>
                        ))}
                      </CardContent>
                    </Card>
                  )}

                  {message?.trace_id && (
                    <p className="text-[11px] text-muted-foreground font-mono">
                      trace_id: {message.trace_id}
                    </p>
                  )}
                </div>
              )}
            </ScrollArea>
          </TabsContent>

          <TabsContent value="raw" className="flex-1 min-h-0 mt-3">
            <ScrollArea className="h-full px-4 pb-4">
              <pre className="text-[11px] leading-relaxed font-mono bg-muted rounded-md p-3 overflow-x-auto whitespace-pre">
                {rawJson}
              </pre>
            </ScrollArea>
          </TabsContent>
        </Tabs>
      </SheetContent>
    </Sheet>
  );
}
