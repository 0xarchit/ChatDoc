import { Link } from 'react-router-dom';
import { BookOpen, Download, FileText, Folder, FolderOpen, MessageSquare, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import type { FolderEntry } from '@/lib/api';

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
  folders, selectedFolderId, activeChatId, onSelectFolder, onSelectChat, onNewChat,
  onDeleteChat, onDeleteFolder, onNewFolder, onExport, onClearExpired, expiredCount,
}: HistorySidebarProps) {
  return (
    <aside className="desk-sidebar" aria-label="Document library">
      <div className="desk-sidebar-top">
        <Link to="/" className="desk-brand">
          <span><BookOpen size={20} strokeWidth={1.75} aria-hidden="true" /></span>
          ChatDoc
        </Link>
        <Button type="button" className="desk-new-folder" onClick={onNewFolder}>
          <Plus size={17} aria-hidden="true" /> New folder
        </Button>
      </div>
      <div className="desk-folder-list">
        <div className="desk-rail-label"><h2>Library</h2><span>{folders.length}</span></div>
        {!folders.length && <p className="desk-rail-empty">Your folders and conversations will appear here.</p>}
        {folders.map(folder => {
          const selected = folder.id === selectedFolderId;
          return (
            <section key={folder.id} className="desk-folder" data-selected={selected}>
              <div className="flex items-center gap-1">
                <button type="button" className="desk-folder-button" aria-expanded={selected} onClick={() => onSelectFolder(folder.id)}>
                  {selected ? <FolderOpen size={17} /> : <Folder size={17} />}
                  <span className="truncate" title={folder.name}>{folder.name}</span>
                </button>
                <Confirm title={`Delete ${folder.name}?`} description="This deletes the folder, its indexed documents, and its conversations."
                  action="Delete folder" onConfirm={() => onDeleteFolder(folder.id)}>
                  <button type="button" className="desk-rail-action" aria-label={`Delete folder ${folder.name}`}><Trash2 size={14} /></button>
                </Confirm>
              </div>
              {selected && (
                <div className="desk-folder-details">
                  <div className="desk-rail-label"><h3>Documents</h3><span>{folder.documents.length}</span></div>
                  {folder.documents.map(doc => (
                    <div className="desk-file-row" key={doc.upload_id} title={doc.filename}>
                      <FileText size={14} aria-hidden="true" /><span className="truncate">{doc.filename}</span>
                    </div>
                  ))}
                  <div className="desk-rail-label mt-4">
                    <h3>Chats</h3>
                    <button type="button" className="desk-rail-action" aria-label="New chat" title="New chat" onClick={() => onNewChat(folder.id)}>
                      <Plus size={16} />
                    </button>
                  </div>
                  {folder.chats.map(chat => (
                    <div className="desk-thread-row" key={chat.id} data-active={chat.id === activeChatId}>
                      <button type="button" aria-current={chat.id === activeChatId ? 'true' : undefined} onClick={() => onSelectChat(folder.id, chat.id)}>
                        <MessageSquare size={14} aria-hidden="true" /><span className="truncate" title={chat.title}>{chat.title}</span>
                      </button>
                      <Confirm title="Delete this chat?" description="The conversation will be removed from your workspace."
                        action="Delete chat" onConfirm={() => onDeleteChat(folder.id, chat.id)}>
                        <button type="button" className="desk-rail-action" aria-label={`Delete chat ${chat.title}`}><Trash2 size={13} /></button>
                      </Confirm>
                    </div>
                  ))}
                </div>
              )}
            </section>
          );
        })}
      </div>
      <div className="desk-sidebar-footer">
        <button type="button" onClick={onExport}><Download size={16} /> Export workspace</button>
        {expiredCount > 0 && (
          <Confirm title="Clear expired folders?" description={`Remove ${expiredCount} older folders from local history.`}
            action="Clear folders" onConfirm={onClearExpired}>
            <button type="button"><RotateCcw size={16} /> Clear expired ({expiredCount})</button>
          </Confirm>
        )}
      </div>
    </aside>
  );
}

function Confirm({ title, description, action, onConfirm, children }: {
  title: string; description: string; action: string; onConfirm: () => void; children: React.ReactNode;
}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>{children}</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm} className="bg-destructive hover:bg-destructive/90">{action}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
