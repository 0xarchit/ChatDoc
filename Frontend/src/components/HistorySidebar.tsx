import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { FolderEntry } from '@/lib/api';
import {
  FolderOpen,
  Folder,
  FileText,
  Plus,
  Trash2,
  MessageSquare,
  Download,
  RotateCcw,
  Shield,
  Layers,
} from 'lucide-react';

interface HistorySidebarProps {
  folders: FolderEntry[];
  selectedFolderId: string | null;
  activeChatId: string | null;
  onSelectFolder: (folderId: string) => void;
  onSelectChat: (folderId: string, chatId: string) => void;
  onNewChat: (folderId: string) => void;
  onDeleteChat: (folderId: string, chatId: string) => void;
  onDeleteFolder: (folderId: string) => void;
  onNewFolder: () => void;
  onExport: () => void;
  onClearExpired: () => void;
  expiredCount: number;
}

export function HistorySidebar({
  folders,
  selectedFolderId,
  activeChatId,
  onSelectFolder,
  onSelectChat,
  onNewChat,
  onDeleteChat,
  onDeleteFolder,
  onNewFolder,
  onExport,
  onClearExpired,
  expiredCount,
}: HistorySidebarProps) {
  return (
    <aside className="h-full flex flex-col bg-sidebar text-sidebar-foreground border-r border-border/80">
      {/* Header */}
      <div className="px-4 pt-5 pb-4 border-b border-border/70">
        <div className="flex items-end justify-between">
          <div>
            <p className="eyebrow">Workspace</p>
            <h2 className="font-display text-[1.65rem] leading-tight font-medium tracking-tight mt-1">
              Library
            </h2>
          </div>
          <Badge variant="outline" className="mb-1 font-code text-[10px] border-border/80 bg-background/50">
            {folders.length} folder{folders.length === 1 ? '' : 's'}
          </Badge>
        </div>
        <Button
          onClick={onNewFolder}
          className="mt-4 w-full justify-center gap-2 bg-primary text-primary-foreground hover:bg-primary/90 shadow-[0_10px_22px_-14px_hsl(var(--primary))]"
          size="sm"
        >
          <Plus className="h-4 w-4" />
          New folder
        </Button>
      </div>

      {/* Folders + chats */}
      <ScrollArea className="flex-1 min-h-0">
        {folders.length === 0 ? (
          <div className="px-5 py-10 text-center">
            <div className="mx-auto h-12 w-12 rounded-xl border border-dashed border-border flex items-center justify-center bg-background/40">
              <Layers className="h-5 w-5 text-muted-foreground" />
            </div>
            <p className="text-sm font-medium mt-3">No folders yet</p>
            <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
              Create a folder with up to 3 documents, then start as many chat threads as you need.
            </p>
          </div>
        ) : (
          <div className="p-2.5 space-y-1.5">
            {folders.map((folder) => {
              const selected = folder.id === selectedFolderId;
              return (
                <div
                  key={folder.id}
                  className={`rounded-lg border transition-colors ${
                    selected
                      ? 'border-primary/30 bg-background/80 shadow-[0_8px_20px_-16px_hsl(var(--primary))]'
                      : 'border-transparent hover:border-border/70 hover:bg-background/40'
                  }`}
                >
                  {/* Folder row */}
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => onSelectFolder(folder.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectFolder(folder.id);
                      }
                    }}
                    className="group flex items-start gap-2.5 p-2.5 cursor-pointer"
                  >
                    <div className={`mt-0.5 ${selected ? 'text-accent' : 'text-muted-foreground'}`}>
                      {selected ? <FolderOpen className="h-4 w-4" /> : <Folder className="h-4 w-4" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <h3 className="text-sm font-medium truncate flex-1" title={folder.name}>
                          {folder.name}
                        </h3>
                        {folder.byok && <Shield className="h-3 w-3 text-success flex-shrink-0" />}
                      </div>
                      <div className="flex items-center gap-2 mt-1 text-[10px] font-code text-muted-foreground">
                        <span>{folder.documents.length} doc{folder.documents.length === 1 ? '' : 's'}</span>
                        <span className="opacity-50">·</span>
                        <span>{folder.chats.length} chat{folder.chats.length === 1 ? '' : 's'}</span>
                      </div>
                    </div>
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-6 w-6 opacity-0 group-hover:opacity-100 focus:opacity-100 text-muted-foreground hover:text-destructive"
                          onClick={(e) => e.stopPropagation()}
                          aria-label={`Delete folder ${folder.name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>Delete folder "{folder.name}"?</AlertDialogTitle>
                          <AlertDialogDescription>
                            This removes all {folder.documents.length} document(s) from the vector store
                            and deletes all {folder.chats.length} chat thread(s). This cannot be undone.
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>Cancel</AlertDialogCancel>
                          <AlertDialogAction
                            onClick={() => onDeleteFolder(folder.id)}
                            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                          >
                            Delete folder
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </div>

                  {/* Expanded contents */}
                  {selected && (
                    <div className="px-2.5 pb-2.5 pt-0.5 space-y-2.5 animate-fade-up">
                      {/* Documents */}
                      <div>
                        <p className="eyebrow text-[9px] mb-1.5">Documents</p>
                        <div className="space-y-1">
                          {folder.documents.map((doc) => (
                            <div key={doc.upload_id} className="flex items-center gap-1.5 text-xs text-foreground/85">
                              <FileText className="h-3 w-3 text-primary flex-shrink-0" />
                              <span className="truncate" title={doc.filename}>{doc.filename}</span>
                              {doc.pages !== undefined && (
                                <span className="ml-auto font-code text-[10px] text-muted-foreground flex-shrink-0">
                                  p.{doc.pages}
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* Chat threads */}
                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <p className="eyebrow text-[9px]">Chats</p>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onNewChat(folder.id);
                            }}
                            className="inline-flex items-center gap-1 text-[10px] font-medium text-primary hover:text-accent transition-colors"
                          >
                            <Plus className="h-3 w-3" />
                            New chat
                          </button>
                        </div>
                        <div className="space-y-0.5">
                          {folder.chats.map((chat) => {
                            const active = folder.id === selectedFolderId && chat.id === activeChatId;
                            return (
                              <div
                                key={chat.id}
                                className={`group/chat flex items-center gap-2 rounded-md px-2 py-1.5 cursor-pointer text-xs transition-colors ${
                                  active
                                    ? 'bg-primary text-primary-foreground'
                                    : 'hover:bg-background/70 text-foreground/80'
                                }`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelectChat(folder.id, chat.id);
                                }}
                              >
                                <MessageSquare className={`h-3 w-3 flex-shrink-0 ${active ? '' : 'text-muted-foreground'}`} />
                                <span className="truncate flex-1">{chat.title}</span>
                                <span className={`font-code text-[9px] flex-shrink-0 ${active ? 'opacity-70' : 'text-muted-foreground'}`}>
                                  {chat.messages.length}
                                </span>
                                <button
                                  type="button"
                                  aria-label="Delete chat"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onDeleteChat(folder.id, chat.id);
                                  }}
                                  className={`opacity-0 group-hover/chat:opacity-100 transition-opacity ${
                                    active ? 'hover:text-accent' : 'hover:text-destructive'
                                  }`}
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </ScrollArea>

      {/* Footer actions */}
      <div className="border-t border-border/70 p-3 space-y-2">
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={onExport} className="flex-1 h-8 text-xs bg-background/50">
            <Download className="h-3.5 w-3.5 mr-1.5" />
            Export
          </Button>
          {expiredCount > 0 && (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="outline" size="sm" className="flex-1 h-8 text-xs bg-background/50">
                  <RotateCcw className="h-3.5 w-3.5 mr-1.5" />
                  Clear ({expiredCount})
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Clear expired folders</AlertDialogTitle>
                  <AlertDialogDescription>
                    Remove {expiredCount} folder(s) from earlier days from local history.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction onClick={onClearExpired}>Clear expired</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
        </div>
        <p className="text-[10px] text-muted-foreground/70 font-code text-center">
          hybrid BM25 + dense · cited answers
        </p>
      </div>
    </aside>
  );
}
