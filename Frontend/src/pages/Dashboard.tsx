import { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { ResizablePanelGroup, ResizablePanel, ResizableHandle } from '@/components/ui/resizable';
import { UploadForm } from '@/components/UploadForm';
import { ChatWindow } from '@/components/ChatWindow';
import { HistorySidebar } from '@/components/HistorySidebar';
import { SettingsModal } from '@/components/SettingsModal';
import { ExplainabilityPanel } from '@/components/ExplainabilityPanel';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import {
  apiMethods,
  BYOKConfig,
  ChatMessage,
  ChatTurn,
  HistoryEntry,
  UploadResponse,
  hasAnyBYOK,
} from '@/lib/api';
import { storage } from '@/lib/storage';
import { Menu } from 'lucide-react';
import { useIsMobile } from '@/hooks/use-mobile';
import toast from 'react-hot-toast';

export default function Dashboard() {
  const [selectedEntry, setSelectedEntry] = useState<HistoryEntry | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [currentBYOKKeys, setCurrentBYOKKeys] = useState<BYOKConfig | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [lastUpload, setLastUpload] = useState<UploadResponse | null>(null);
  const [inspectMessage, setInspectMessage] = useState<ChatMessage | null>(null);
  const [inspectCitation, setInspectCitation] = useState<number | null>(null);
  const [inspectOpen, setInspectOpen] = useState(false);
  const isMobile = useIsMobile();
  const queryClient = useQueryClient();

  // Load chat history and BYOK keys
  const { data: chatHistory, refetch: refetchHistory } = useQuery({
    queryKey: ['chat-history'],
    queryFn: () => storage.getChatHistory(),
    staleTime: 0,
  });

  // Initialize BYOK keys from storage
  useEffect(() => {
    const storedKeys = storage.getBYOKKeys();
    setCurrentBYOKKeys(storedKeys);
  }, []);

  // Auto-select the first entry if none selected and update selected entry data
  useEffect(() => {
    if (chatHistory?.entries.length) {
      if (!selectedEntry) {
        setSelectedEntry(chatHistory.entries[0]);
      } else {
        const updatedEntry = chatHistory.entries.find(e => e.upload_id === selectedEntry.upload_id);
        if (updatedEntry && JSON.stringify(updatedEntry) !== JSON.stringify(selectedEntry)) {
          setSelectedEntry(updatedEntry);
        }
      }
    }
  }, [chatHistory, selectedEntry]);

  // Upload mutation
  const uploadMutation = useMutation({
    mutationFn: async ({ file }: { file: File }) => {
      setUploadProgress(10);
      const storedKeys = storage.getBYOKKeys();
      const overrides: Partial<BYOKConfig> | undefined = storedKeys || undefined;

      const uploadResponse = await apiMethods.uploadFile(file, overrides);
      setUploadProgress(100);

      const historyEntry: HistoryEntry = {
        upload_id: uploadResponse.upload_id,
        filename: file.name,
        upload_date: new Date().toISOString(),
        byok: hasAnyBYOK(overrides),
        overrides: overrides || undefined,
        chats: [],
        stats: uploadResponse,
      };

      storage.addHistoryEntry(historyEntry);
      return { historyEntry, uploadResponse };
    },
    onSuccess: ({ historyEntry, uploadResponse }) => {
      const stats = uploadResponse.chunks !== undefined
        ? ` (${uploadResponse.chunks} chunks${uploadResponse.pages !== undefined ? `, ${uploadResponse.pages} pages` : ''})`
        : '';
      toast.success(`Document "${historyEntry.filename}" uploaded${stats}`);
      setSelectedEntry(historyEntry);
      setLastUpload(uploadResponse);
      setInspectMessage(null);
      setInspectOpen(false);
      refetchHistory();
      setUploadProgress(0);
    },
    onError: (error: any) => {
      console.error('Upload error:', error);
      const detail = error?.response?.data?.detail;
      if (error.response?.status === 413) {
        toast.error(typeof detail === 'string' ? detail : 'File too large');
      } else if (error.response?.status === 400) {
        toast.error(typeof detail === 'string' ? detail : 'Invalid file or text extraction failed');
      } else if (error.response?.status === 503) {
        toast.error(typeof detail === 'string' ? detail : 'Server is not configured');
      } else {
        toast.error('Upload failed. Please try again.');
      }
      setUploadProgress(0);
    },
  });

  // Send message mutation
  const sendMessageMutation = useMutation({
    mutationFn: async ({ uploadId, message, overrides, history }: {
      uploadId: string;
      message: string;
      overrides?: Partial<BYOKConfig>;
      history: ChatTurn[];
    }) => {
      const retrieval = storage.getRetrievalOptions();
      const response = await apiMethods.query({
        question: message,
        upload_id: uploadId,
        history,
        retrieval: Object.keys(retrieval).length ? retrieval : undefined,
        explain: true,
        ...(overrides || {}),
      });
      return { response, originalMessage: message };
    },
    onMutate: ({ uploadId, message }) => {
      const userMessage: ChatMessage = {
        role: 'user',
        text: message,
        ts: new Date().toISOString(),
      };
      storage.addChatMessage(uploadId, userMessage);
      refetchHistory();
    },
    onSuccess: ({ response }, { uploadId }) => {
      const assistantMessage: ChatMessage = {
        role: 'assistant',
        text: response.answer,
        ts: new Date().toISOString(),
        citations: response.citations,
        retrieval: response.retrieval ?? null,
        timings_ms: response.timings_ms,
        trace_id: response.trace_id,
      };
      storage.addChatMessage(uploadId, assistantMessage);
      refetchHistory();
      // Open the explainability panel automatically when there is something to explain.
      if (response.retrieval || response.citations.length > 0) {
        setInspectMessage(assistantMessage);
        setInspectCitation(null);
        setInspectOpen(true);
      }
    },
    onError: (error: any) => {
      console.error('Query error:', error);
      const detail = error?.response?.data?.detail;
      if (error.response?.status === 404) {
        toast.error('Document not found. Please re-upload the document.');
      } else if (error.response?.status === 503 || error.response?.status === 502) {
        toast.error(typeof detail === 'string' ? detail : 'Backend/provider error');
      } else {
        toast.error(typeof detail === 'string' ? detail : 'Failed to get response. Please try again.');
      }
    },
  });

  // Delete document mutation
  const deleteMutation = useMutation({
    mutationFn: async (uploadId: string) => {
      const entry = chatHistory?.entries.find(e => e.upload_id === uploadId);
      try {
        await apiMethods.deleteDocument(uploadId, entry?.overrides);
      } catch (error) {
        console.warn('Server deletion failed, continuing with local deletion:', error);
      }
      storage.deleteHistoryEntry(uploadId);
      return uploadId;
    },
    onSuccess: (deletedId) => {
      if (selectedEntry?.upload_id === deletedId) {
        setSelectedEntry(null);
        setLastUpload(null);
        setInspectOpen(false);
        setInspectMessage(null);
      }
      refetchHistory();
    },
    onError: () => {
      toast.error('Failed to delete document');
    },
  });

  const handleUpload = async (file: File) => {
    setLastUpload(null);
    await uploadMutation.mutateAsync({ file });
  };

  const handleSendMessage = async (uploadId: string, message: string, overrides?: Partial<BYOKConfig>) => {
    // History is sent separately from the retrieval query (no more stuffing into the question).
    const entry = storage.getChatHistory().entries.find(e => e.upload_id === uploadId);
    const history: ChatTurn[] = (entry?.chats || [])
      .slice(-8)
      .map(c => ({ role: c.role, content: c.text }));
    await sendMessageMutation.mutateAsync({ uploadId, message, overrides, history });
  };

  const handleDeleteEntry = async (uploadId: string) => {
    await deleteMutation.mutateAsync(uploadId);
  };

  const handleInspectMessage = (message: ChatMessage, citationIndex?: number) => {
    setInspectMessage(message);
    setInspectCitation(citationIndex ?? null);
    setInspectOpen(true);
  };

  const handleExportHistory = () => {
    const exported = storage.exportHistory();
    const blob = new Blob([exported], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `chatdoc-history-${new Date().toISOString().split('T')[0]}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success('History exported successfully');
  };

  const handleClearExpired = () => {
    const clearedCount = storage.cleanupExpiredEntries();
    refetchHistory();
    if (selectedEntry && chatHistory?.entries.find(e => e.upload_id === selectedEntry.upload_id) === undefined) {
      setSelectedEntry(null);
    }
    toast.success(`Cleared ${clearedCount} expired documents`);
  };

  const handleUpdateBYOKKeys = (keys: BYOKConfig | null) => {
    setCurrentBYOKKeys(keys);
  };

  // Calculate expired count
  const expiredCount = chatHistory?.entries.filter(entry => {
    if (entry.byok) return false;
    const entryDate = new Date(entry.upload_date).toDateString();
    const today = new Date().toDateString();
    return entryDate !== today;
  }).length || 0;

  return (
    <div className="h-screen flex flex-col bg-background">
      {/* Mobile Sidebar Sheet */}
      {isMobile && (
        <Sheet open={sidebarOpen} onOpenChange={setSidebarOpen}>
          <SheetContent side="left" className="p-0 w-[85vw] sm:w-[380px]">
            <SheetHeader className="sr-only">
              <SheetTitle>Document History</SheetTitle>
            </SheetHeader>
            <HistorySidebar
              entries={chatHistory?.entries || []}
              selectedEntry={selectedEntry}
              onSelectEntry={(entry) => {
                setSelectedEntry(entry);
                setSidebarOpen(false);
              }}
              onDeleteEntry={handleDeleteEntry}
              onExportHistory={handleExportHistory}
              onClearExpired={handleClearExpired}
              expiredCount={expiredCount}
            />
          </SheetContent>
        </Sheet>
      )}

      {/* Header */}
      <div className="flex items-center justify-between p-4 border-b">
        <div className="flex items-center gap-4">
          {isMobile && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setSidebarOpen(true)}
            >
              <Menu className="h-5 w-5" />
            </Button>
          )}
          <h1 className="text-xl font-bold">
            Dashboard
          </h1>
        </div>

        <SettingsModal
          currentBYOKKeys={currentBYOKKeys}
          onUpdateBYOKKeys={handleUpdateBYOKKeys}
        />
      </div>

      {/* Main Content */}
      <div className="flex-1 overflow-hidden">
        <ResizablePanelGroup direction="horizontal" className="h-full">
          {/* Sidebar */}
          {!isMobile && (
            <>
              <ResizablePanel defaultSize={25} minSize={20} maxSize={40}>
                <HistorySidebar
                  entries={chatHistory?.entries || []}
                  selectedEntry={selectedEntry}
                  onSelectEntry={setSelectedEntry}
                  onDeleteEntry={handleDeleteEntry}
                  onExportHistory={handleExportHistory}
                  onClearExpired={handleClearExpired}
                  expiredCount={expiredCount}
                />
              </ResizablePanel>
              <ResizableHandle />
            </>
          )}

          {/* Main Panel */}
          <ResizablePanel defaultSize={75}>
            <ResizablePanelGroup direction="vertical" className="h-full">
              {/* Upload Section */}
              <ResizablePanel defaultSize={40} minSize={30}>
                <div className="h-full p-4 overflow-y-auto">
                  <UploadForm
                    onUpload={handleUpload}
                    isUploading={uploadMutation.isPending}
                    uploadProgress={uploadProgress}
                    lastUpload={lastUpload}
                  />
                </div>
              </ResizablePanel>

              <ResizableHandle />

              {/* Chat Section */}
              <ResizablePanel defaultSize={60} minSize={40}>
                <div className="h-full p-4">
                  <ChatWindow
                    selectedEntry={selectedEntry}
                    onSendMessage={handleSendMessage}
                    isLoading={sendMessageMutation.isPending}
                    onInspectMessage={handleInspectMessage}
                  />
                </div>
              </ResizablePanel>
            </ResizablePanelGroup>
          </ResizablePanel>
        </ResizablePanelGroup>
      </div>

      <ExplainabilityPanel
        open={inspectOpen}
        onOpenChange={setInspectOpen}
        message={inspectMessage}
        highlightCitation={inspectCitation}
      />
    </div>
  );
}
