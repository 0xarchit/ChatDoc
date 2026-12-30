import {
  WorkspaceData,
  FolderEntry,
  ChatSession,
  ChatMessage,
  BYOKConfig,
  RetrievalOptions,
  UploadedFile,
} from './api';

const STORAGE_KEYS = {
  WORKSPACE: 'chatdoc_workspace_v3',
  LEGACY_HISTORY: 'chatdoc_history',
  BYOK_KEYS: 'chatdoc_byok_keys',
  RETRIEVAL_OPTIONS: 'chatdoc_retrieval_options',
  API_BASE_URL: 'apiBaseUrl',
} as const;

function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function createChatSession(title = 'New chat'): ChatSession {
  const now = new Date().toISOString();
  return { id: newId(), title, created_at: now, updated_at: now, messages: [] };
}

export function createFolderEntry(name: string, documents: UploadedFile[], overrides?: Partial<BYOKConfig>): FolderEntry {
  const now = new Date().toISOString();
  const firstChat = createChatSession('Conversation 1');
  return {
    id: newId(),
    name,
    created_at: now,
    byok: !!overrides && Object.values(overrides).some(v => !!v && !!String(v).trim()),
    overrides: overrides && Object.keys(overrides).length ? overrides : undefined,
    documents,
    chats: [firstChat],
  };
}

function migrateLegacyHistory(): FolderEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.LEGACY_HISTORY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as {
      entries?: Array<{
        upload_id: string;
        filename: string;
        upload_date: string;
        byok?: boolean;
        overrides?: Partial<BYOKConfig>;
        chats?: ChatMessage[];
        stats?: { pages?: number; chunks?: number; embedding_model?: string; embedding_dim?: number; collection_name?: string };
      }>;
    };
    const entries = Array.isArray(parsed?.entries) ? parsed.entries : [];
    return entries.map((entry) => {
      const messages = Array.isArray(entry.chats) ? entry.chats : [];
      const chat: ChatSession = {
        id: newId(),
        title: messages.length ? 'Conversation 1' : 'New chat',
        created_at: entry.upload_date,
        updated_at: messages.length ? messages[messages.length - 1]?.ts || entry.upload_date : entry.upload_date,
        messages,
      };
      return {
        id: newId(),
        name: entry.filename || 'Document',
        created_at: entry.upload_date,
        byok: !!entry.byok,
        overrides: entry.overrides,
        documents: [
          {
            upload_id: entry.upload_id,
            filename: entry.filename,
            pages: entry.stats?.pages,
            chunks: entry.stats?.chunks,
            embedding_model: entry.stats?.embedding_model,
            embedding_dim: entry.stats?.embedding_dim,
            collection_name: entry.stats?.collection_name,
            uploaded_at: entry.upload_date,
          },
        ],
        chats: [chat],
      };
    });
  } catch (error) {
    console.error('Error migrating legacy history:', error);
    return [];
  }
}

export const storage = {
  // ---- Workspace (folders -> documents + chat threads) ----
  getWorkspace(): WorkspaceData {
    try {
      const stored = localStorage.getItem(STORAGE_KEYS.WORKSPACE);
      if (stored) {
        const parsed = JSON.parse(stored) as WorkspaceData;
        if (parsed && Array.isArray(parsed.folders)) {
          return {
            folders: parsed.folders.map((folder) => ({
              ...folder,
              documents: Array.isArray(folder.documents) ? folder.documents : [],
              chats:
                Array.isArray(folder.chats) && folder.chats.length
                  ? folder.chats
                  : [createChatSession('Conversation 1')],
            })),
          };
        }
      }
      const migrated = migrateLegacyHistory();
      if (migrated.length) {
        localStorage.setItem(STORAGE_KEYS.WORKSPACE, JSON.stringify({ folders: migrated }));
        localStorage.removeItem(STORAGE_KEYS.LEGACY_HISTORY);
      }
      return { folders: migrated };
    } catch (error) {
      console.error('Error reading workspace:', error);
      return { folders: [] };
    }
  },

  saveWorkspace(workspace: WorkspaceData): void {
    try {
      localStorage.setItem(STORAGE_KEYS.WORKSPACE, JSON.stringify(workspace));
    } catch (error) {
      console.error('Error saving workspace:', error);
    }
  },

  addFolder(folder: FolderEntry): void {
    const ws = this.getWorkspace();
    ws.folders.unshift(folder);
    this.saveWorkspace(ws);
  },

  updateFolder(folderId: string, updater: (folder: FolderEntry) => FolderEntry): void {
    const ws = this.getWorkspace();
    const idx = ws.folders.findIndex(f => f.id === folderId);
    if (idx !== -1) {
      ws.folders[idx] = updater(ws.folders[idx]);
      this.saveWorkspace(ws);
    }
  },

  deleteFolder(folderId: string): void {
    const ws = this.getWorkspace();
    ws.folders = ws.folders.filter(f => f.id !== folderId);
    this.saveWorkspace(ws);
  },

  addDocumentToFolder(folderId: string, doc: UploadedFile): void {
    this.updateFolder(folderId, folder => ({
      ...folder,
      documents: [...folder.documents, doc],
    }));
  },

  // ---- Chats ----
  addChat(folderId: string, title?: string): ChatSession {
    const chat = createChatSession(title || 'New chat');
    this.updateFolder(folderId, folder => ({
      ...folder,
      chats: [...folder.chats, chat],
    }));
    return chat;
  },

  deleteChat(folderId: string, chatId: string): void {
    this.updateFolder(folderId, folder => {
      const remaining = folder.chats.filter(c => c.id !== chatId);
      return {
        ...folder,
        chats: remaining.length ? remaining : [createChatSession('New chat')],
      };
    });
  },

  addChatExchange(folderId: string, chatId: string, question: ChatMessage, answer: ChatMessage): void {
    this.updateFolder(folderId, folder => ({
      ...folder,
      chats: folder.chats.map(chat => {
        if (chat.id !== chatId) return chat;
        const messages = [...chat.messages, question, answer];
        const title =
          chat.title === 'New chat'
            ? question.text.trim().slice(0, 42) || 'New chat'
            : chat.title;
        return {
          ...chat,
          title,
          messages,
          updated_at: answer.ts,
        };
      }),
    }));
  },

  // ---- Retrieval Options ----
  getRetrievalOptions(): RetrievalOptions {
    try {
      const stored = localStorage.getItem(STORAGE_KEYS.RETRIEVAL_OPTIONS);
      if (!stored) return {};
      return JSON.parse(stored);
    } catch (error) {
      console.error('Error reading retrieval options:', error);
      return {};
    }
  },

  saveRetrievalOptions(options: RetrievalOptions): void {
    try {
      localStorage.setItem(STORAGE_KEYS.RETRIEVAL_OPTIONS, JSON.stringify(options));
    } catch (error) {
      console.error('Error saving retrieval options:', error);
    }
  },

  clearRetrievalOptions(): void {
    localStorage.removeItem(STORAGE_KEYS.RETRIEVAL_OPTIONS);
  },

  // ---- BYOK ----
  getBYOKKeys(): BYOKConfig | null {
    try {
      const stored = localStorage.getItem(STORAGE_KEYS.BYOK_KEYS);
      if (!stored) return null;
      return JSON.parse(stored);
    } catch (error) {
      console.error('Error reading BYOK keys:', error);
      return null;
    }
  },

  saveBYOKKeys(keys: BYOKConfig): void {
    try {
      localStorage.setItem(STORAGE_KEYS.BYOK_KEYS, JSON.stringify(keys));
    } catch (error) {
      console.error('Error saving BYOK keys:', error);
    }
  },

  clearBYOKKeys(): void {
    localStorage.removeItem(STORAGE_KEYS.BYOK_KEYS);
  },

  // ---- Expiry cleanup (non-BYOK folders from previous days) ----
  cleanupExpiredFolders(): number {
    const ws = this.getWorkspace();
    const today = new Date().toDateString();
    const before = ws.folders.length;
    ws.folders = ws.folders.filter(
      folder => folder.byok || new Date(folder.created_at).toDateString() === today
    );
    if (ws.folders.length !== before) this.saveWorkspace(ws);
    return before - ws.folders.length;
  },

  scheduleNextCleanup(): void {
    const now = new Date();
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(0, 0, 0, 0);
    const msUntilMidnight = tomorrow.getTime() - now.getTime();
    setTimeout(() => {
      this.cleanupExpiredFolders();
      this.scheduleNextCleanup();
    }, msUntilMidnight);
  },

  exportWorkspace(): string {
    return JSON.stringify(this.getWorkspace(), null, 2);
  },
};

if (typeof window !== 'undefined') {
  storage.cleanupExpiredFolders();
  storage.scheduleNextCleanup();
}
