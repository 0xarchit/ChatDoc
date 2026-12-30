import { FileText, LoaderCircle } from 'lucide-react';
import type { PipelineStatus } from '@/lib/event-stream';

export interface UploadActivity {
  filename: string;
  fileIndex: number;
  files: number;
  status: PipelineStatus;
}

const LABELS: Record<string, string> = {
  sending: 'Sending file',
  extracting: 'Extracting text',
  ocr: 'Reading scanned page',
  chunking: 'Preparing text passages',
  embedding: 'Creating embeddings',
  indexing: 'Indexing passages',
};

export function UploadProgress({ activity }: { activity: UploadActivity | null }) {
  const status = activity?.status;
  const stage = status?.stage || 'sending';
  const label = LABELS[stage] || 'Processing document';
  const progress = status?.total && status.completed !== undefined ? status : null;
  return (
    <div className="upload-activity">
      <div className="flex items-center gap-3">
        <span className="desk-icon"><FileText size={19} aria-hidden="true" /></span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold" title={activity?.filename}>{activity?.filename || 'Preparing upload'}</p>
          {activity && <p className="text-xs text-muted-foreground">File {activity.fileIndex} of {activity.files}</p>}
        </div>
        <LoaderCircle size={18} className="animate-spin text-primary motion-reduce:animate-none" aria-hidden="true" />
      </div>
      <div className="mt-5 flex flex-wrap justify-between gap-x-2 gap-y-1 text-sm" role="status">
        <span>{label}</span>
        {stage === 'ocr' && <span className="text-muted-foreground">Page {status?.page} · scan {status?.current} of up to {status?.limit}</span>}
        {progress && <span className="text-muted-foreground">{progress.completed} / {progress.total} {stage === 'extracting' ? 'pages' : 'passages'}</span>}
        {stage === 'chunking' && status?.pages !== undefined && <span className="text-muted-foreground">{status.pages} readable pages</span>}
      </div>
      <progress className="desk-progress" aria-label={label} max={progress ? progress.total : undefined} value={progress?.completed} />
    </div>
  );
}
