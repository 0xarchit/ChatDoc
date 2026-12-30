import { useCallback } from 'react';
import { useDropzone } from 'react-dropzone';
import { UploadCloud, AlertCircle, ArrowUpRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { UploadProgress, type UploadActivity } from '@/components/UploadProgress';

interface UploadFormProps {
  onUpload: (files: File[]) => Promise<void>;
  isUploading: boolean;
  uploadActivity: UploadActivity | null;
  maxFiles: number;
  maxCombinedMb: number;
  compact?: boolean;
  error?: string;
  disabled?: boolean;
}

const ALLOWED_FILE_TYPES = {
  'application/pdf': ['.pdf'],
  'image/png': ['.png'],
  'image/jpeg': ['.jpg', '.jpeg'],
  'text/plain': ['.txt'],
  'text/csv': ['.csv'],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'],
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': ['.pptx'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
};

export function UploadForm({
  onUpload, isUploading, uploadActivity, maxFiles, maxCombinedMb, compact, error, disabled,
}: UploadFormProps) {
  const maxSize = Math.floor(maxCombinedMb * 1024 * 1024);
  const onDrop = useCallback(async (files: File[], rejections: unknown[]) => {
    if (!files.length || rejections.length) return;
    await onUpload(files);
  }, [onUpload]);
  const { getRootProps, getInputProps, open, isDragActive, fileRejections } = useDropzone({
    onDrop,
    accept: ALLOWED_FILE_TYPES,
    maxSize,
    maxFiles,
    noClick: true,
    noKeyboard: true,
    disabled: isUploading || disabled,
  });

  return (
    <div>
      {isUploading ? <UploadProgress activity={uploadActivity} /> : (
        <div {...getRootProps({ className: 'drop-zone' + (isDragActive ? ' drop-zone-active' : '') + (compact ? ' drop-zone-compact' : '') })}>
          <input {...getInputProps({ 'aria-label': 'Choose documents' })} />
          <div className="desk-icon drop-icon"><UploadCloud size={25} strokeWidth={1.6} aria-hidden="true" /></div>
          <div>
            <p className="font-semibold text-lg">{isDragActive ? 'Release to upload' : 'Drag and drop your files here'}</p>
            <p className="mt-1 text-sm text-muted-foreground">PDF, PNG, JPG, DOCX, PPTX, XLSX, CSV, TXT</p>
          </div>
          <Button type="button" className="gap-2" onClick={open} disabled={disabled}>
            Browse files <ArrowUpRight size={15} aria-hidden="true" />
          </Button>
          <p className="text-xs text-muted-foreground">Up to {maxFiles} {maxFiles === 1 ? 'file' : 'files'} · {maxCombinedMb.toFixed(maxCombinedMb % 1 ? 1 : 0)} MB combined</p>
        </div>
      )}
      {(error || fileRejections.length > 0) && (
        <div role="alert" className="desk-error mt-3">
          <AlertCircle size={17} className="shrink-0" aria-hidden="true" />
          <div className="min-w-0 break-words">
            {error && <p>{error}</p>}
            {fileRejections.map(({ file, errors }) => (
              <p key={file.name}>{file.name} · {errors.map(item => item.code === 'file-too-large' ? 'File exceeds the size limit' : item.code === 'file-invalid-type' ? 'Unsupported file type' : item.message).join(', ')}</p>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
