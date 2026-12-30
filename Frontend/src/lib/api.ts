import axios from "axios";

// Default API base URL comes from VITE_API_BASE_URL (no hardcoded backend URL).
export const DEFAULT_API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/+$/, "");

// Get API base URL from localStorage or use env default
export const getApiBaseUrl = (): string => {
  return (localStorage.getItem("apiBaseUrl") || DEFAULT_API_BASE_URL).replace(/\/+$/, "");
};

// Set API base URL in localStorage
export const setApiBaseUrl = (url: string): void => {
  localStorage.setItem("apiBaseUrl", url);
};

// Create axios instance with dynamic base URL
export const api = axios.create();

// Interceptor to always use the current base URL from settings
api.interceptors.request.use((config) => {
  config.baseURL = getApiBaseUrl();
  return config;
});

// ---- API Types -------------------------------------------------------------
export interface UploadResponse {
  upload_id: string;
  filename: string;
  pages: number;
  chunks: number;
  embedding_model: string;
  embedding_dim: number;
  collection_name: string;
}

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface RetrievalOptions {
  mode?: "hybrid" | "dense" | "sparse";
  fusion?: "rrf" | "weighted";
  dense_k?: number;
  sparse_k?: number;
  top_k?: number;
  rrf_k?: number;
  dense_weight?: number;
  sparse_weight?: number;
}

export interface QueryRequest {
  question: string;
  upload_ids: string[];
  history?: ChatTurn[];
  retrieval?: RetrievalOptions;
  explain?: boolean;
  // Per-request provider overrides (BYOK), optional
  embedding_base_url?: string | null;
  embedding_api_key?: string | null;
  embedding_model?: string | null;
  llm_base_url?: string | null;
  llm_api_key?: string | null;
  llm_model?: string | null;
  zilliz_uri?: string | null;
  zilliz_token?: string | null;
  collection_name?: string | null;
}

export interface Citation {
  index: number;
  chunk_id: string;
  source: string;
  page: number;
  quote: string;
}

export interface ChunkTrace {
  chunk_id: string;
  source: string;
  page: number;
  chunk_index: number;
  text: string;
  dense_score: number | null;
  dense_rank: number | null;
  sparse_score: number | null;
  sparse_rank: number | null;
  fused_score: number | null;
  fused_rank: number | null;
  rerank_score: number | null;
  matched_terms: string[];
  selected_for_prompt: boolean;
  citation_index?: number | null;
}

export interface RetrievalTrace {
  mode: string;
  fusion: string | null;
  rrf_k: number | null;
  params: Record<string, unknown>;
  candidates: ChunkTrace[];
}

export interface QueryResponse {
  answer: string;
  citations: Citation[];
  retrieval?: RetrievalTrace | null;
  timings_ms?: Record<string, number>;
  question_used?: string;
  trace_id?: string;
  usage?: Record<string, unknown> | null;
}

export interface DeleteResponse {
  status: string;
}

export interface ActiveResponse {
  message: string;
}

export interface PublicConfig {
  llm_model: string | null;
  embedding_model: string | null;
  embedding_dim: number | null;
  collection_name: string;
  retrieval_defaults: Required<RetrievalOptions>;
  chunking: { chunk_size_tokens: number; chunk_overlap_tokens: number };
  limits?: { max_files_per_chat: number; max_file_size_mb: number };
  schema_version: string;
}

/** Optional per-request provider overrides (BYOK). All fields optional. */
export interface BYOKConfig {
  embedding_base_url?: string;
  embedding_api_key?: string;
  embedding_model?: string;
  llm_base_url?: string;
  llm_api_key?: string;
  llm_model?: string;
  zilliz_uri?: string;
  zilliz_token?: string;
  collection_name?: string;
}

export const BYOK_KEYS: (keyof BYOKConfig)[] = [
  "embedding_base_url",
  "embedding_api_key",
  "embedding_model",
  "llm_base_url",
  "llm_api_key",
  "llm_model",
  "zilliz_uri",
  "zilliz_token",
  "collection_name",
];

export function hasAnyBYOK(config?: Partial<BYOKConfig> | null): boolean {
  if (!config) return false;
  return BYOK_KEYS.some((k) => !!config[k]);
}

export interface ChatMessage {
  role: "user" | "assistant";
  text: string;
  ts: string;
  citations?: Citation[];
  retrieval?: RetrievalTrace | null;
  timings_ms?: Record<string, number>;
  trace_id?: string;
}

/** One uploaded document inside a folder/workspace. */
export interface UploadedFile {
  upload_id: string;
  filename: string;
  size?: number;
  pages?: number;
  chunks?: number;
  embedding_model?: string;
  embedding_dim?: number;
  collection_name?: string;
  uploaded_at: string;
}

/** A single chat thread inside a folder. */
export interface ChatSession {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  messages: ChatMessage[];
}

/** A folder holds 1..N documents and 1..N chat threads. */
export interface FolderEntry {
  id: string;
  name: string;
  created_at: string;
  byok: boolean;
  overrides?: Partial<BYOKConfig>;
  documents: UploadedFile[];
  chats: ChatSession[];
}

export interface WorkspaceData {
  folders: FolderEntry[];
}

function overridePayload(overrides?: Partial<BYOKConfig>): Record<string, string> {
  const out: Record<string, string> = {};
  if (!overrides) return out;
  for (const key of BYOK_KEYS) {
    const value = overrides[key];
    if (value && value.trim()) out[key] = value.trim();
  }
  return out;
}

// API Methods
export const apiMethods = {
  async checkActive(): Promise<ActiveResponse> {
    const response = await api.get<ActiveResponse>("/active");
    return response.data;
  },

  async getConfig(): Promise<PublicConfig> {
    const response = await api.get<PublicConfig>("/config");
    return response.data;
  },

  async uploadFile(file: File, overrides?: Partial<BYOKConfig>): Promise<UploadResponse> {
    const formData = new FormData();
    formData.append("file", file);
    for (const [key, value] of Object.entries(overridePayload(overrides))) {
      formData.append(key, value);
    }
    const response = await api.post<UploadResponse>("/upload", formData, {
      headers: { "Content-Type": "multipart/form-data" },
    });
    return response.data;
  },

  async query(request: QueryRequest): Promise<QueryResponse> {
    const response = await api.post<QueryResponse>("/query", request);
    const data = response.data as unknown as Record<string, unknown>;
    const answerRaw = data?.answer ?? data?.message;
    const answer =
      typeof answerRaw === "string"
        ? answerRaw
        : answerRaw && typeof answerRaw === "object" && "content" in (answerRaw as object)
          ? String((answerRaw as { content?: unknown }).content ?? "")
          : answerRaw == null
            ? ""
            : JSON.stringify(answerRaw);
    return {
      answer,
      citations: Array.isArray(data?.citations) ? (data.citations as Citation[]) : [],
      retrieval: (data?.retrieval as RetrievalTrace | null | undefined) ?? null,
      timings_ms: (data?.timings_ms as Record<string, number> | undefined) ?? undefined,
      question_used: (data?.question_used as string | undefined) ?? request.question,
      trace_id: data?.trace_id as string | undefined,
      usage: (data?.usage as Record<string, unknown> | null | undefined) ?? null,
    };
  },

  async deleteDocument(uploadId: string, overrides?: Partial<BYOKConfig>): Promise<DeleteResponse> {
    const payload = overridePayload(overrides);
    const body: Record<string, string> = {};
    for (const key of ["zilliz_uri", "zilliz_token", "collection_name"] as const) {
      if (payload[key]) body[key] = payload[key];
    }
    // Overrides go in the JSON body only — never in URL query params.
    const response = await api.delete<DeleteResponse>(`/documents/${encodeURIComponent(uploadId)}`, {
      data: Object.keys(body).length ? body : undefined,
    });
    return response.data;
  },
};
