import { useState, useEffect, useMemo, useRef } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import type { UploadActivity } from '@/components/UploadProgress';
import type { PipelineStatus } from '@/lib/event-stream';
import { UploadForm } from '@/components/UploadForm';
import { ChatWindow } from '@/components/ChatWindow';
import { HistorySidebar } from '@/components/HistorySidebar';
import { SettingsModal } from '@/components/SettingsModal';
import { ExplainabilityPanel } from '@/components/ExplainabilityPanel';
import {
  apiMethods,
  BYOKConfig,
  ChatMessage,
  ChatTurn,
  UploadedFile,
} from '@/lib/api';
import { storage, createFolderEntry } from '@/lib/storage';
import { Menu, FolderOpen, ScanLine, Quote, ChevronRight, FileStack } from 'lucide-react';
import { useIsMobile } from '@/hooks/use-mobile';
import toast from 'react-hot-toast';

function baseName(filename: string): string {
  const idx = filename.lastIndexOf('.');
  return (idx > 0 ? filename.slice(0, idx) : filename).replace(/[_-]+/g, ' ').trim() || 'Untitled';
}

function folderNameFromFiles(files: File[]): string {
  if (files.length === 1) return baseName(files[0].name);
  return `${baseName(files[0].name)} +${files.length - 1}`;
}

interface LiveChat {
  chatId: string;
  question: string;
  text: string;
  status: PipelineStatus;
}

const EMPTY_FOLDERS = [] as NonNullable<ReturnType<typeof storage.getWorkspace>>['folders'];

export default function Dashboard() {
  const isMobile = useIsMobile();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [currentBYOKKeys, setCurrentBYOKKeys] = useState<BYOKConfig | null>(null);
  const [uploadActivity, setUploadActivity] = useState<UploadActivity | null>(null);
  const [uploadError, setUploadError] = useState('');
  const uploading = useRef(false);
  const [liveChat, setLiveChat] = useState<LiveChat | null>(null);
  const [chatError, setChatError] = useState<{ chatId: string; message: string } | null>(null);
  const chatRequest = useRef<AbortController | null>(null);
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [addDocOpen, setAddDocOpen] = useState(false);
  const [inspectMessage, setInspectMessage] = useState<ChatMessage | null>(null);
  const [inspectCitation, setInspectCitation] = useState<number | null>(null);
  const [inspectOpen, setInspectOpen] = useState(false);

  // Public (non-secret) backend config for limits
  const { data: publicConfig, isError: configFailed, isPending: configPending, refetch: refreshConfig } = useQuery({
    queryKey: ['public-config'],
    queryFn: () => apiMethods.getConfig(),
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
  const maxFiles = publicConfig?.limits?.max_files_per_chat ?? 3;
  const maxMb = publicConfig?.limits?.max_file_size_mb ?? 20;
  const ocrLimit = publicConfig?.limits?.ocr_page_limit ?? 20;

  // Workspace from localStorage
  const { data: workspace, refetch } = useQuery({
    queryKey: ['workspace'],
    queryFn: () => storage.getWorkspace(),
    staleTime: 0,
  });
  const folders = workspace?.folders ?? EMPTY_FOLDERS;

  useEffect(() => () => chatRequest.current?.abort(), []);

  useEffect(() => {
    setCurrentBYOKKeys(storage.getBYOKKeys());
  }, []);

  // Keep selection valid
  useEffect(() => {
    if (!folders.length) {
      if (selectedFolderId !== null) setSelectedFolderId(null);
      if (activeChatId !== null) setActiveChatId(null);
      return;
    }
    const folder = folders.find(f => f.id === selectedFolderId) || folders[0];
    if (folder.id !== selectedFolderId) setSelectedFolderId(folder.id);
    const chat = folder.chats.find(c => c.id === activeChatId) || folder.chats[0];
    if (chat && chat.id !== activeChatId) setActiveChatId(chat.id);
  }, [folders, selectedFolderId, activeChatId]);

  const selectedFolder = useMemo(
    () => folders.find(f => f.id === selectedFolderId) || null,
    [folders, selectedFolderId]
  );
  const activeChat = useMemo(
    () => selectedFolder?.chats.find(c => c.id === activeChatId) || selectedFolder?.chats[0] || null,
    [selectedFolder, activeChatId]
  );

  // ---- upload helpers ----
  const uploadFileList = async (
    files: File[],
    overrides: Partial<BYOKConfig> | undefined
  ): Promise<UploadedFile[]> => {
    if (uploading.current) throw new Error('Wait for the current upload to finish.');
    uploading.current = true;
    setUploadError('');
    const uploaded: UploadedFile[] = [];
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const update = (status: PipelineStatus) => setUploadActivity({
          filename: file.name, fileIndex: i + 1, files: files.length, status,
        });
        update({ stage: 'sending' });
        const res = await apiMethods.uploadFile(file, overrides, update);
        uploaded.push({
          upload_id: res.upload_id,
          filename: res.filename || files[i].name,
          size: files[i].size,
          pages: res.pages,
          chunks: res.chunks,
          embedding_model: res.embedding_model,
          embedding_dim: res.embedding_dim,
          collection_name: res.collection_name,
          ocr_pages: res.ocr_pages,
          ocr_skipped_pages: res.ocr_skipped_pages,
          ocr_unreadable_pages: res.ocr_unreadable_pages,
          ocr_unavailable: res.ocr_unavailable,
          uploaded_at: new Date().toISOString(),
        });
      }
      return uploaded;
    } catch (error) {
      // Roll back any files already uploaded in this batch
      for (const doc of uploaded) {
        try {
          await apiMethods.deleteDocument(doc.upload_id, overrides);
        } catch {
          /* best effort */
        }
      }
      throw error;
    } finally {
      uploading.current = false;
      setUploadActivity(null);
    }
  };

  const reportUploadError = (error: unknown) => {
    setUploadError(error instanceof Error ? error.message : 'Upload failed. Please try again.');
  };

  const checkUploadLimits = (files: File[], remaining = maxFiles, available = maxMb) => {
    if (files.length > remaining) throw new Error(`Choose up to ${remaining} files.`);
    if (files.reduce((sum, file) => sum + file.size, 0) > available * 1024 * 1024) {
      throw new Error(`These files exceed the combined size limit of ${available.toFixed(1)} MB.`);
    }
  };

  // Create a new folder from 1..N files
  const createFolderMutation = useMutation({
    mutationFn: async ({ files }: { files: File[] }) => {
      checkUploadLimits(files);
      const overrides = storage.getBYOKKeys() || undefined;
      const uploaded = await uploadFileList(files, overrides);
      const folder = createFolderEntry(folderNameFromFiles(files), uploaded, overrides);
      storage.addFolder(folder);
      return folder;
    },
    onSuccess: (folder) => {
      toast.success(
        `Folder "${folder.name}" ready — ${folder.documents.length} document(s) indexed`
      );
      setSelectedFolderId(folder.id);
      setActiveChatId(folder.chats[0].id);
      setNewFolderOpen(false);
      setInspectOpen(false);
      setInspectMessage(null);
      refetch();
    },
    onError: reportUploadError,
  });

  // Add documents to an existing folder
  const addDocsMutation = useMutation({
    mutationFn: async ({ folderId, files }: { folderId: string; files: File[] }) => {
      const folder = storage.getWorkspace().folders.find(f => f.id === folderId);
      if (!folder) throw new Error('This folder is no longer available.');
      const used = folder.documents.reduce((sum, doc) => sum + (doc.size || 0), 0);
      checkUploadLimits(files, maxFiles - folder.documents.length, maxMb - used / 1024 ** 2);
      const overrides = folder.overrides || storage.getBYOKKeys() || undefined;
      const uploaded = await uploadFileList(files, overrides);
      storage.updateFolder(folderId, f => ({
        ...f,
        documents: [...f.documents, ...uploaded],
      }));
      return uploaded;
    },
    onSuccess: (uploaded) => {
      toast.success(`Added ${uploaded.length} document(s) to folder`);
      setAddDocOpen(false);
      refetch();
    },
    onError: reportUploadError,
  });

  // Delete folder (all documents + chats)
  const deleteFolderMutation = useMutation({
    mutationFn: async (folderId: string) => {
      const folder = storage.getWorkspace().folders.find(f => f.id === folderId);
      if (folder?.chats.some(chat => chat.id === liveChat?.chatId)) chatRequest.current?.abort();
      if (folder) {
        for (const doc of folder.documents) {
          try {
            await apiMethods.deleteDocument(doc.upload_id, folder.overrides);
          } catch (error) {
            console.warn('Server deletion failed for', doc.upload_id, error);
          }
        }
      }
      storage.deleteFolder(folderId);
      return folderId;
    },
    onSuccess: (deletedId) => {
      if (selectedFolderId === deletedId) {
        setSelectedFolderId(null);
        setActiveChatId(null);
        setInspectOpen(false);
        setInspectMessage(null);
      }
      toast.success('Folder deleted');
      refetch();
    },
    onError: () => toast.error('Failed to delete folder'),
  });

  // ---- handlers ----
  const handleSelectFolder = (folderId: string) => {
    setSelectedFolderId(folderId);
    const folder = storage.getWorkspace().folders.find(f => f.id === folderId);
    setActiveChatId(folder?.chats[0]?.id || null);
    setSidebarOpen(false);
  };

  const handleSelectChat = (folderId: string, chatId: string) => {
    setSelectedFolderId(folderId);
    setActiveChatId(chatId);
    setSidebarOpen(false);
  };

  const handleNewChat = (folderId: string) => {
    const chat = storage.addChat(folderId);
    setSelectedFolderId(folderId);
    setActiveChatId(chat.id);
    setSidebarOpen(false);
    refetch();
  };

  const handleDeleteChat = (folderId: string, chatId: string) => {
    if (liveChat?.chatId === chatId) chatRequest.current?.abort();
    storage.deleteChat(folderId, chatId);
    if (activeChatId === chatId) setActiveChatId(null);
    refetch();
  };

  const handleSendMessage = async (message: string) => {
    if (!selectedFolder || !activeChat || chatRequest.current) return;
    const folder = storage.getWorkspace().folders.find(f => f.id === selectedFolder.id) || selectedFolder;
    const chat = folder.chats.find(c => c.id === activeChat.id) || activeChat;
    const history: ChatTurn[] = chat.messages.slice(-8).map(m => ({ role: m.role, content: m.text }));
    const controller = new AbortController();
    chatRequest.current = controller;
    const createdAt = new Date().toISOString();
    setChatError(null);
    setLiveChat({ chatId: chat.id, text: '', question: message, status: { stage: 'connecting' } });

    try {
      const retrieval = storage.getRetrievalOptions();
      const response = await apiMethods.query({
        question: message,
        upload_ids: folder.documents.map(doc => doc.upload_id),
        history,
        retrieval: Object.keys(retrieval).length ? retrieval : undefined,
        explain: true,
        ...(folder.overrides || storage.getBYOKKeys() || {}),
      }, status => setLiveChat(current => current && { ...current, status }),
      text => setLiveChat(current => current && { ...current, text: current.text + text }),
      controller.signal);
      storage.addChatExchange(folder.id, chat.id, { role: 'user', text: message, ts: createdAt }, {
        role: 'assistant',
        text: response.answer,
        ts: new Date().toISOString(),
        citations: response.citations,
        retrieval: response.retrieval ?? null,
        timings_ms: response.timings_ms,
        trace_id: response.trace_id,
      });
      await refetch();
    } catch (error) {
      setChatError({
        chatId: chat.id,
        message: controller.signal.aborted ? 'Answer stopped.' : error instanceof Error ? error.message : 'Could not answer. Please try again.',
      });
      throw error;
    } finally {
      chatRequest.current = null;
      setLiveChat(null);
    }
  };

  const handleInspectMessage = (message: ChatMessage, citationIndex?: number) => {
    setInspectMessage(message);
    setInspectCitation(citationIndex ?? null);
    setInspectOpen(true);
  };

  const handleExport = () => {
    const exported = storage.exportWorkspace();
    const blob = new Blob([exported], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `chatdoc-workspace-${new Date().toISOString().split('T')[0]}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success('Workspace exported');
  };

  const handleClearExpired = () => {
    const cleared = storage.cleanupExpiredFolders();
    refetch();
    toast.success(`Cleared ${cleared} expired folder(s)`);
  };

  const expiredCount = folders.filter(f => {
    if (f.byok) return false;
    return new Date(f.created_at).toDateString() !== new Date().toDateString();
  }).length;

  const existingMb = selectedFolder
    ? selectedFolder.documents.reduce((sum, d) => sum + (d.size || 0), 0) / (1024 * 1024)
    : 0;
  const remainingSlots = selectedFolder ? Math.max(0, maxFiles - selectedFolder.documents.length) : maxFiles;
  const remainingMb = Math.max(0, maxMb - existingMb);
  const uploadBusy = createFolderMutation.isPending || addDocsMutation.isPending;
  const startFolder = async (files: File[]) => {
    try {
      await createFolderMutation.mutateAsync({ files });
    } catch {
      // UploadForm displays the mutation error.
    }
  };

  return (
    <div className="desk-shell">
      {/* Desktop sidebar */}
      {!isMobile && (
        <div className="desk-rail">
          <HistorySidebar
            folders={folders}
            selectedFolderId={selectedFolderId}
            activeChatId={activeChatId}
            onSelectFolder={handleSelectFolder}
            onSelectChat={handleSelectChat}
            onNewChat={handleNewChat}
            onDeleteChat={handleDeleteChat}
            onDeleteFolder={(id) => deleteFolderMutation.mutate(id)}
            onNewFolder={() => { setUploadError(''); setNewFolderOpen(true); }}
            onExport={handleExport}
            onClearExpired={handleClearExpired}
            expiredCount={expiredCount}
          />
        </div>
      )}

      {/* Mobile sidebar */}
      {isMobile && (
        <Sheet open={sidebarOpen} onOpenChange={setSidebarOpen}>
          <SheetContent side="left" className="p-0 w-[86vw] sm:w-[340px] border-r-0 [&>button]:text-white">
            <SheetHeader className="sr-only">
              <SheetTitle>Workspace library</SheetTitle>
              <SheetDescription>Browse folders, documents, and chats.</SheetDescription>
            </SheetHeader>
            <HistorySidebar
              folders={folders}
              selectedFolderId={selectedFolderId}
              activeChatId={activeChatId}
              onSelectFolder={handleSelectFolder}
              onSelectChat={handleSelectChat}
              onNewChat={handleNewChat}
              onDeleteChat={handleDeleteChat}
              onDeleteFolder={(id) => deleteFolderMutation.mutate(id)}
              onNewFolder={() => {
                setSidebarOpen(false);
                setUploadError('');
                setNewFolderOpen(true);
              }}
              onExport={handleExport}
              onClearExpired={handleClearExpired}
              expiredCount={expiredCount}
            />
          </SheetContent>
        </Sheet>
      )}

      <main className="desk-main">
        <div className="desk-toolbar">
          <div className="flex min-w-0 items-center gap-2 text-sm">
            {isMobile && (
              <Button variant="ghost" size="icon" className="shrink-0" onClick={() => setSidebarOpen(true)} aria-label="Open library">
                <Menu size={20} />
              </Button>
            )}
            <FolderOpen size={17} className="hidden shrink-0 text-primary sm:block" aria-hidden="true" />
            <span className={selectedFolder ? 'hidden sm:block text-muted-foreground' : 'font-semibold'}>Workspace</span>
            {selectedFolder && <>
              <ChevronRight size={14} className="hidden shrink-0 text-muted-foreground sm:block" aria-hidden="true" />
              <span className="truncate font-semibold" title={selectedFolder.name}>{selectedFolder.name}</span>
            </>}
          </div>
          <div className="flex shrink-0 items-center gap-2 sm:gap-4">
            <button className="desk-connection" type="button" onClick={() => void refreshConfig()}
              title="Refresh server status" aria-label="Refresh server status"
              data-state={configPending ? 'pending' : configFailed ? 'offline' : 'online'}>
              <span /> <span className="hidden sm:inline">{configPending ? 'Connecting' : configFailed ? 'Server unreachable' : 'Server connected'}</span>
            </button>
            <SettingsModal currentBYOKKeys={currentBYOKKeys} onUpdateBYOKKeys={(keys) => {
              setCurrentBYOKKeys(keys);
              void refreshConfig();
            }} />
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-hidden">
          {!selectedFolder || !activeChat ? (
            <div className="desk-empty-scroll">
              <div className="desk-onboarding">
                <div className="desk-onboarding-heading">
                  <span className="desk-icon"><FileStack size={22} aria-hidden="true" /></span>
                  <h1 className="desk-display">Start with a document.</h1>
                  <p>Build a folder, ask across its files, and follow every citation back to the source.</p>
                </div>
                <div className="desk-onboarding-grid">
                  <section className="desk-upload-card" aria-labelledby="upload-heading">
                    <div className="mb-5">
                      <h2 id="upload-heading" className="text-xl font-semibold">Upload documents</h2>
                      <p className="mt-1 text-sm text-muted-foreground">Files you add here become your first folder.</p>
                    </div>
                    <UploadForm onUpload={startFolder} isUploading={createFolderMutation.isPending}
                      uploadActivity={uploadActivity} maxFiles={maxFiles} maxCombinedMb={maxMb}
                      error={uploadError} disabled={uploadBusy} />
                  </section>
                  <aside className="desk-upload-guide" aria-label="Document processing">
                    <div><ScanLine size={20} aria-hidden="true" />
                      <h2>Scans are searchable</h2>
                      <p>English OCR reads up to {ocrLimit} scanned pages per file. Selectable text is indexed throughout the PDF.</p>
                    </div>
                    <div><Quote size={20} aria-hidden="true" />
                      <h2>Answers cite their sources</h2>
                      <p>Open a citation to read the source passage and see its page number.</p>
                    </div>
                  </aside>
                </div>
              </div>
            </div>
          ) : (
            <ChatWindow key={activeChat.id} folder={selectedFolder} chat={activeChat}
              busy={!!liveChat} live={liveChat?.chatId === activeChat.id ? liveChat : null}
              error={chatError?.chatId === activeChat.id ? chatError.message : undefined}
              onStop={() => chatRequest.current?.abort()}
              onSendMessage={handleSendMessage} onInspectMessage={handleInspectMessage}
              onAddDocument={() => { setUploadError(''); setAddDocOpen(true); }}
              canAddDocument={remainingSlots > 0 && remainingMb > 0 && !uploadBusy} />
          )}
        </div>
      </main>

      <Dialog open={newFolderOpen} onOpenChange={(open) => {
        if (!uploadBusy) setNewFolderOpen(open);
      }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>New folder</DialogTitle>
            <DialogDescription>Choose the files you want to ask about together.</DialogDescription>
          </DialogHeader>
          <UploadForm onUpload={startFolder} isUploading={createFolderMutation.isPending}
            uploadActivity={uploadActivity} maxFiles={maxFiles} maxCombinedMb={maxMb}
            error={uploadError} disabled={uploadBusy} compact />
        </DialogContent>
      </Dialog>

      <Dialog open={addDocOpen} onOpenChange={(open) => {
        if (!uploadBusy) setAddDocOpen(open);
      }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Add documents</DialogTitle>
            <DialogDescription>Add more sources to {selectedFolder?.name}.</DialogDescription>
          </DialogHeader>
          {selectedFolder && <UploadForm
            onUpload={async (files) => {
              try {
                await addDocsMutation.mutateAsync({ folderId: selectedFolder.id, files });
              } catch {
                // UploadForm displays the mutation error.
              }
            }}
            isUploading={addDocsMutation.isPending} uploadActivity={uploadActivity}
            error={uploadError} maxFiles={remainingSlots} maxCombinedMb={remainingMb} disabled={uploadBusy} compact />}
        </DialogContent>
      </Dialog>

      <ExplainabilityPanel
        open={inspectOpen}
        onOpenChange={setInspectOpen}
        message={inspectMessage}
        highlightCitation={inspectCitation}
      />
    </div>
  );
}
