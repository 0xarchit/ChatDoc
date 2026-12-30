import { useCallback, useMemo } from 'react';
import { useDropzone } from 'react-dropzone';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Upload, FileText, AlertCircle, Files } from 'lucide-react';
import toast from 'react-hot-toast';

interface UploadFormProps {
  onUpload: (files: File[]) => Promise<void>;
  isUploading: boolean;
  uploadProgress: number;
  maxFiles?: number;
  maxCombinedMb?: number;
  compact?: boolean;
}

const ALLOWED_FILE_TYPES = {
  'application/pdf': ['.pdf'],
  'text/plain': ['.txt'],
  'text/csv': ['.csv'],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'],
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': ['.pptx'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
};

export function UploadForm({
  onUpload,
  isUploading,
  uploadProgress,
  maxFiles = 3,
  maxCombinedMb = 20,
  compact = false,
}: UploadFormProps) {
  const maxCombinedBytes = maxCombinedMb * 1024 * 1024;

  const onDrop = useCallback(async (acceptedFiles: File[]) => {
    const files = acceptedFiles.slice(0, maxFiles);
    if (!files.length) return;
    if (acceptedFiles.length > maxFiles) {
      toast.error(`You can upload up to ${maxFiles} document(s) at a time`);
      return;
    }
    const combined = files.reduce((sum, f) => sum + f.size, 0);
    if (combined > maxCombinedBytes) {
      toast.error(`Combined size too large (max ${maxCombinedMb} MB)`);
      return;
    }
    try {
      await onUpload(files);
    } catch (error) {
      // handled by parent
    }
  }, [onUpload, maxFiles, maxCombinedBytes, maxCombinedMb]);

  const { getRootProps, getInputProps, isDragActive, fileRejections } = useDropzone({
    onDrop,
    accept: ALLOWED_FILE_TYPES,
    maxSize: maxCombinedBytes,
    maxFiles,
    multiple: true,
    disabled: isUploading,
  });

  const rejectionItems = useMemo(
    () =>
      fileRejections.map(({ file, errors }) => (
        <div key={file.name} className="text-xs leading-relaxed">
          <span className="font-medium">{file.name}</span>
          <span className="text-muted-foreground"> — {errors.map(e => e.message).join(', ')}</span>
        </div>
      )),
    [fileRejections]
  );

  return (
    <div className="space-y-3">
      <div
        {...getRootProps()}
        className={`group relative cursor-pointer rounded-xl border-2 border-dashed transition-all duration-200 ${
          isDragActive
            ? 'border-accent bg-accent/5 scale-[1.01]'
            : 'border-border bg-card/70 hover:border-primary/50 hover:bg-card'
        } ${isUploading ? 'opacity-60 cursor-not-allowed' : ''}`}
      >
        <input {...getInputProps()} />
        <div className={`flex flex-col items-center text-center ${compact ? 'gap-2 px-4 py-5' : 'gap-4 px-6 py-10'}`}>
          <div className={`rounded-full border border-border bg-muted/60 flex items-center justify-center transition-transform group-hover:-translate-y-0.5 ${compact ? 'h-9 w-9' : 'h-14 w-14'}`}>
            {isDragActive ? (
              <Upload className={`${compact ? 'h-4 w-4' : 'h-6 w-6'} text-accent`} />
            ) : (
              <Files className={`${compact ? 'h-4 w-4' : 'h-6 w-6'} text-primary`} />
            )}
          </div>
          <div>
            <h3 className={`font-display font-medium tracking-tight text-foreground ${compact ? 'text-base' : 'text-2xl'}`}>
              {isDragActive ? 'Release to upload' : compact ? 'Add documents' : 'Upload documents'}
            </h3>
            <p className={`text-muted-foreground ${compact ? 'text-xs mt-0.5' : 'text-sm mt-1.5'}`}>
              Drag &amp; drop or click to browse
            </p>
            <p className={`text-muted-foreground/80 font-code ${compact ? 'text-[10px] mt-1' : 'text-xs mt-2'}`}>
              PDF · TXT · CSV · XLSX · PPTX · DOCX — up to {maxFiles} file(s), {maxCombinedMb} MB combined
            </p>
          </div>
          {!isDragActive && !isUploading && !compact && (
            <Button variant="outline" size="sm" type="button" className="mt-1">
              <FileText className="mr-2 h-4 w-4" />
              Browse files
            </Button>
          )}
        </div>
      </div>

      {isUploading && (
        <div className="space-y-1.5 px-1 animate-fade-up">
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted-foreground">Extracting, chunking &amp; embedding…</span>
            <span className="font-code text-foreground">{uploadProgress}%</span>
          </div>
          <Progress value={uploadProgress} className="h-1.5" />
        </div>
      )}

      {rejectionItems.length > 0 && (
        <Alert className="border-destructive/40 bg-destructive/5">
          <AlertCircle className="h-4 w-4 text-destructive" />
          <AlertDescription className="text-xs">{rejectionItems}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}
