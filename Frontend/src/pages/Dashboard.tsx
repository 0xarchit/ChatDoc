import { useState, useEffect, useMemo, type ReactNode } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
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
import { Menu, Layers, SearchCheck, MessagesSquare, FileStack, ChevronRight } from 'lucide-react';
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

export default function Dashboard() {
  const isMobile = useIsMobile();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [currentBYOKKeys, setCurrentBYOKKeys] = useState<BYOKConfig | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [addDocOpen, setAddDocOpen] = useState(false);
  const [inspectMessage, setInspectMessage] = useState<ChatMessage | null>(null);
  const [inspectCitation, setInspectCitation] = useState<number | null>(null);
  const [inspectOpen, setInspectOpen] = useState(false);

  // Public (non-secret) backend config for limits
  const { data: publicConfig } = useQuery({
    queryKey: ['public-config'],
    queryFn: () => apiMethods.getConfig(),
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
  const maxFiles = publicConfig?.limits?.max_files_per_chat ?? 3;
  const maxMb = publicConfig?.limits?.max_file_size_mb ?? 20;

  // Workspace from localStorage
  const { data: workspace, refetch } = useQuery({
    queryKey: ['workspace'],
    queryFn: () => storage.getWorkspace(),
    staleTime: 0,
  });
  const folders = workspace?.folders || [];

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
    const uploaded: UploadedFile[] = [];
    try {
      for (let i = 0; i < files.length; i++) {
        setUploadProgress(Math.max(8, Math.round((i / files.length) * 100)));
        const res = await apiMethods.uploadFile(files[i], overrides);
        uploaded.push({
          upload_id: res.upload_id,
          filename: res.filename || files[i].name,
          size: files[i].size,
          pages: res.pages,
          chunks: res.chunks,
          embedding_model: res.embedding_model,
          embedding_dim: res.embedding_dim,
          collection_name: res.collection_name,
          uploaded_at: new Date().toISOString(),
        });
        setUploadProgress(Math.round(((i + 1) / files.length) * 100));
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
      setUploadProgress(0);
    }
  };

  const reportUploadError = (error: any) => {
    console.error('Upload error:', error);
    const detail = error?.response?.data?.detail;
    const status = error?.response?.status;
    if (status === 413) toast.error(typeof detail === 'string' ? detail : 'File too large');
    else if (status === 400) toast.error(typeof detail === 'string' ? detail : 'Invalid file or extraction failed');
    else if (status === 503 || status === 502) toast.error(typeof detail === 'string' ? detail : 'Backend/provider error');
    else toast.error(typeof detail === 'string' ? detail : 'Upload failed. Please try again.');
  };

  // Create a new folder from 1..N files
  const createFolderMutation = useMutation({
    mutationFn: async ({ files }: { files: File[] }) => {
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
      const overrides = folder?.overrides || storage.getBYOKKeys() || undefined;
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

  // Send message
  const sendMessageMutation = useMutation({
    mutationFn: async ({
      uploadIds,
      message,
      overrides,
      history,
    }: {
      folderId: string;
      chatId: string;
      uploadIds: string[];
      message: string;
      overrides?: Partial<BYOKConfig>;
      history: ChatTurn[];
    }) => {
      const retrieval = storage.getRetrievalOptions();
      const response = await apiMethods.query({
        question: message,
        upload_ids: uploadIds,
        history,
        retrieval: Object.keys(retrieval).length ? retrieval : undefined,
        explain: true,
        ...(overrides || {}),
      });
      return { response, originalMessage: message };
    },
    onMutate: ({ folderId, chatId, message }) => {
      const userMessage: ChatMessage = {
        role: 'user',
        text: message,
        ts: new Date().toISOString(),
      };
      storage.addChatMessage(folderId, chatId, userMessage);
      refetch();
    },
    onSuccess: ({ response }, { folderId, chatId }) => {
      const assistantMessage: ChatMessage = {
        role: 'assistant',
        text: response.answer,
        ts: new Date().toISOString(),
        citations: response.citations,
        retrieval: response.retrieval ?? null,
        timings_ms: response.timings_ms,
        trace_id: response.trace_id,
      };
      storage.addChatMessage(folderId, chatId, assistantMessage);
      refetch();
      if (response.retrieval || response.citations.length > 0) {
        setInspectMessage(assistantMessage);
        setInspectCitation(null);
        setInspectOpen(true);
      }
    },
    onError: (error: any) => {
      console.error('Query error:', error);
      const detail = error?.response?.data?.detail;
      const status = error?.response?.status;
      if (status === 503 || status === 502) {
        toast.error(typeof detail === 'string' ? detail : 'Backend/provider error');
      } else {
        toast.error(typeof detail === 'string' ? detail : 'Failed to get response. Please try again.');
      }
    },
  });

  // Delete folder (all documents + chats)
  const deleteFolderMutation = useMutation({
    mutationFn: async (folderId: string) => {
      const folder = storage.getWorkspace().folders.find(f => f.id === folderId);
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
    storage.deleteChat(folderId, chatId);
    if (activeChatId === chatId) setActiveChatId(null);
    refetch();
  };

  const handleSendMessage = async (message: string) => {
    if (!selectedFolder || !activeChat) return;
    const latestFolder = storage.getWorkspace().folders.find(f => f.id === selectedFolder.id) || selectedFolder;
    const latestChat = latestFolder.chats.find(c => c.id === activeChat.id) || activeChat;
    const history: ChatTurn[] = latestChat.messages
      .slice(-8)
      .map(m => ({ role: m.role, content: m.text }));
    await sendMessageMutation.mutateAsync({
      folderId: selectedFolder.id,
      chatId: activeChat.id,
      uploadIds: latestFolder.documents.map(d => d.upload_id),
      message,
      overrides: latestFolder.overrides || storage.getBYOKKeys() || undefined,
      history,
    });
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
  const remainingMb = Math.max(1, Math.floor(maxMb - existingMb));

  return (
    <div className="h-[calc(100vh-4rem)] flex bg-background paper-surface text-foreground overflow-hidden">
      {/* Desktop sidebar */}
      {!isMobile && (
        <div className="w-[320px] flex-shrink-0 h-full">
          <HistorySidebar
            folders={folders}
            selectedFolderId={selectedFolderId}
            activeChatId={activeChatId}
            onSelectFolder={handleSelectFolder}
            onSelectChat={handleSelectChat}
            onNewChat={handleNewChat}
            onDeleteChat={handleDeleteChat}
            onDeleteFolder={(id) => deleteFolderMutation.mutate(id)}
            onNewFolder={() => setNewFolderOpen(true)}
            onExport={handleExport}
            onClearExpired={handleClearExpired}
            expiredCount={expiredCount}
          />
        </div>
      )}

      {/* Mobile sidebar */}
      {isMobile && (
        <Sheet open={sidebarOpen} onOpenChange={setSidebarOpen}>
          <SheetContent side="left" className="p-0 w-[86vw] sm:w-[340px] border-r-0">
            <SheetHeader className="sr-only">
              <SheetTitle>Workspace library</SheetTitle>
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
                setNewFolderOpen(true);
              }}
              onExport={handleExport}
              onClearExpired={handleClearExpired}
              expiredCount={expiredCount}
            />
          </SheetContent>
        </Sheet>
      )}

      {/* Main column */}
      <div className="flex-1 min-w-0 flex flex-col min-h-0">
        {/* Top bar */}
        <div className="h-12 flex items-center justify-between px-4 border-b border-border/70 bg-background/50 backdrop-blur-sm flex-shrink-0">
          <div className="flex items-center gap-2 min-w-0 text-xs">
            {isMobile && (
              <Button variant="ghost" size="sm" className="h-8 w-8 p-0" onClick={() => setSidebarOpen(true)}>
                <Menu className="h-4 w-4" />
              </Button>
            )}
            <Layers className="h-3.5 w-3.5 text-accent hidden sm:block" />
            <span className="hidden sm:inline eyebrow">Library</span>
            {selectedFolder && (
              <>
                <ChevronRight className="h-3 w-3 text-muted-foreground" />
                <span className="truncate font-medium max-w-[180px]" title={selectedFolder.name}>
                  {selectedFolder.name}
                </span>
              </>
            )}
            {selectedFolder && activeChat && (
              <>
                <ChevronRight className="h-3 w-3 text-muted-foreground hidden sm:block" />
                <span className="text-muted-foreground truncate hidden sm:inline max-w-[220px]">
                  {activeChat.title}
                </span>
              </>
            )}
          </div>
          <SettingsModal
            currentBYOKKeys={currentBYOKKeys}
            onUpdateBYOKKeys={setCurrentBYOKKeys}
          />
        </div>

        {/* Content */}
        <div className="flex-1 min-h-0 overflow-hidden">
          {!selectedFolder || !activeChat ? (
            <div className="h-full overflow-y-auto">
              <div className="max-w-3xl mx-auto px-5 sm:px-8 py-10 sm:py-16 animate-fade-up">
                <p className="eyebrow">Explainable RAG workspace</p>
                <h1 className="font-display text-4xl sm:text-[3.25rem] leading-[1.05] font-medium tracking-tight mt-3">
                  Drop your policy docs.
                  <br />
                  <span className="italic text-primary">Ask better questions.</span>
                </h1>
                <p className="text-muted-foreground mt-4 max-w-xl text-sm sm:text-base leading-relaxed">
                  Bundle up to {maxFiles} documents into a folder ({maxMb} MB combined), then start multiple
                  independent chat threads over them. Every answer is grounded, cited, and shows exactly
                  which chunks dense + BM25 retrieval found.
                </p>

                <div className="mt-8 card-paper rounded-2xl p-2.5 sm:p-3 border border-border/70">
                  <UploadForm
                    onUpload={async (files) => {
                      try {
                        await createFolderMutation.mutateAsync({ files });
                      } catch {
                        /* error toasted in mutation */
                      }
                    }}
                    isUploading={createFolderMutation.isPending}
                    uploadProgress={uploadProgress}
                    maxFiles={maxFiles}
                    maxCombinedMb={maxMb}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-10">
                  <Feature
                    icon={<SearchCheck className="h-4 w-4" />}
                    title="Hybrid retrieval"
                    text="BGE-M3 dense vectors + native Milvus BM25 fused with RRF — exact clause numbers and paraphrases both land."
                  />
                  <Feature
                    icon={<MessagesSquare className="h-4 w-4" />}
                    title="Multi-doc folders"
                    text="Up to 3 PDFs per folder, with as many separate chat threads as you want — each grounded across all files."
                  />
                  <Feature
                    icon={<FileStack className="h-4 w-4" />}
                    title="Cited & inspectable"
                    text="Inline [n] citations map to source page. Open 'Why this answer?' for per-chunk scores, ranks and timings."
                  />
                </div>
              </div>
            </div>
          ) : (
            <ChatWindow
              folder={selectedFolder}
              chat={activeChat}
              isLoading={sendMessageMutation.isPending}
              onSendMessage={handleSendMessage}
              onInspectMessage={handleInspectMessage}
              onAddDocument={() => setAddDocOpen(true)}
              canAddDocument={remainingSlots > 0}
            />
          )}
        </div>
      </div>

      {/* New folder dialog */}
      <Dialog open={newFolderOpen} onOpenChange={(open) => {
        if (!createFolderMutation.isPending) setNewFolderOpen(open);
      }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-display text-2xl font-medium tracking-tight">New folder</DialogTitle>
            <DialogDescription>
              Upload up to {maxFiles} documents ({maxMb} MB combined). They are indexed once and shared by every
              chat thread in this folder.
            </DialogDescription>
          </DialogHeader>
          <UploadForm
            onUpload={async (files) => {
              try {
                await createFolderMutation.mutateAsync({ files });
              } catch {
                /* toasted */
              }
            }}
            isUploading={createFolderMutation.isPending}
            uploadProgress={uploadProgress}
            maxFiles={maxFiles}
            maxCombinedMb={maxMb}
            compact
          />
        </DialogContent>
      </Dialog>

      {/* Add documents dialog */}
      <Dialog open={addDocOpen} onOpenChange={(open) => {
        if (!addDocsMutation.isPending) setAddDocOpen(open);
      }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-display text-2xl font-medium tracking-tight">Add documents</DialogTitle>
            <DialogDescription>
              {selectedFolder
                ? `Add to "${selectedFolder.name}". You can add ${remainingSlots} more document(s) (${remainingMb} MB combined available).`
                : ''}
            </DialogDescription>
          </DialogHeader>
          {selectedFolder && (
            <UploadForm
              onUpload={async (files) => {
                try {
                  await addDocsMutation.mutateAsync({ folderId: selectedFolder.id, files });
                } catch {
                  /* toasted */
                }
              }}
              isUploading={addDocsMutation.isPending}
              uploadProgress={uploadProgress}
              maxFiles={Math.max(1, remainingSlots)}
              maxCombinedMb={remainingMb}
              compact
            />
          )}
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

function Feature({ icon, title, text }: { icon: ReactNode; title: string; text: string }) {
  return (
    <div className="rounded-xl border border-border/80 bg-card/60 p-4">
      <div className="h-8 w-8 rounded-lg border border-border bg-background flex items-center justify-center text-primary">
        {icon}
      </div>
      <h3 className="font-display text-lg font-medium mt-3 tracking-tight">{title}</h3>
      <p className="text-xs text-muted-foreground leading-relaxed mt-1">{text}</p>
    </div>
  );
}
