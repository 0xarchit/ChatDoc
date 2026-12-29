import { useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { BYOKConfig, DEFAULT_API_BASE_URL, RetrievalOptions, hasAnyBYOK } from '@/lib/api';
import { storage } from '@/lib/storage';
import { Settings, Save, Trash2, Key, AlertTriangle, Shield, SlidersHorizontal } from 'lucide-react';
import { useForm } from 'react-hook-form';
import toast from 'react-hot-toast';

interface SettingsModalProps {
  onUpdateBYOKKeys: (keys: BYOKConfig | null) => void;
  currentBYOKKeys: BYOKConfig | null;
}

interface SettingsForm {
  apiBaseUrl: string;
  // Retrieval defaults (stored as strings, parsed on save)
  mode: 'hybrid' | 'dense' | 'sparse';
  fusion: 'rrf' | 'weighted';
  top_k: string;
  dense_k: string;
  sparse_k: string;
  rrf_k: string;
  dense_weight: string;
  sparse_weight: string;
  // BYOK overrides
  enableBYOK: boolean;
  mistral_api_key: string;
  embedding_base_url: string;
  embedding_api_key: string;
  embedding_model: string;
  llm_base_url: string;
  llm_api_key: string;
  llm_model: string;
  zilliz_uri: string;
  zilliz_token: string;
  collection_name: string;
}

const OFFSET_FIELDS = [
  'mistral_api_key',
  'embedding_base_url',
  'embedding_api_key',
  'embedding_model',
  'llm_base_url',
  'llm_api_key',
  'llm_model',
  'zilliz_uri',
  'zilliz_token',
  'collection_name',
] as const;

const selectClass =
  'flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2';

function toNumOrUndefined(value: string): number | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : undefined;
}

export function SettingsModal({ onUpdateBYOKKeys, currentBYOKKeys }: SettingsModalProps) {
  const [open, setOpen] = useState(false);

  const buildDefaults = (keys: BYOKConfig | null): SettingsForm => {
    const r = storage.getRetrievalOptions();
    return {
      apiBaseUrl: localStorage.getItem('apiBaseUrl') || DEFAULT_API_BASE_URL,
      mode: (r.mode as SettingsForm['mode']) || 'hybrid',
      fusion: (r.fusion as SettingsForm['fusion']) || 'rrf',
      top_k: r.top_k !== undefined ? String(r.top_k) : '',
      dense_k: r.dense_k !== undefined ? String(r.dense_k) : '',
      sparse_k: r.sparse_k !== undefined ? String(r.sparse_k) : '',
      rrf_k: r.rrf_k !== undefined ? String(r.rrf_k) : '',
      dense_weight: r.dense_weight !== undefined ? String(r.dense_weight) : '',
      sparse_weight: r.sparse_weight !== undefined ? String(r.sparse_weight) : '',
      enableBYOK: !!keys && hasAnyBYOK(keys),
      mistral_api_key: keys?.mistral_api_key || '',
      embedding_base_url: keys?.embedding_base_url || '',
      embedding_api_key: keys?.embedding_api_key || '',
      embedding_model: keys?.embedding_model || '',
      llm_base_url: keys?.llm_base_url || '',
      llm_api_key: keys?.llm_api_key || '',
      llm_model: keys?.llm_model || '',
      zilliz_uri: keys?.zilliz_uri || '',
      zilliz_token: keys?.zilliz_token || '',
      collection_name: keys?.collection_name || '',
    };
  };

  const { register, handleSubmit, watch, setValue, reset } = useForm<SettingsForm>({
    defaultValues: buildDefaults(currentBYOKKeys),
  });

  const enableBYOK = watch('enableBYOK');
  const mode = watch('mode');

  const onSubmit = (data: SettingsForm) => {
    const baseUrl = data.apiBaseUrl.trim();
    if (baseUrl) localStorage.setItem('apiBaseUrl', baseUrl);
    else localStorage.removeItem('apiBaseUrl');

    // Retrieval defaults (empty fields fall back to server env defaults)
    const retrieval: RetrievalOptions = { mode: data.mode };
    if (data.mode === 'hybrid') {
      retrieval.fusion = data.fusion;
      const rrfK = toNumOrUndefined(data.rrf_k);
      if (rrfK !== undefined) retrieval.rrf_k = rrfK;
      if (data.fusion === 'weighted') {
        const dw = toNumOrUndefined(data.dense_weight);
        const sw = toNumOrUndefined(data.sparse_weight);
        if (dw !== undefined) retrieval.dense_weight = dw;
        if (sw !== undefined) retrieval.sparse_weight = sw;
      }
    } else {
      // Keep mode only; dense_k/sparse_k/top_k still apply
    }
    const topK = toNumOrUndefined(data.top_k);
    const denseK = toNumOrUndefined(data.dense_k);
    const sparseK = toNumOrUndefined(data.sparse_k);
    if (topK !== undefined) retrieval.top_k = topK;
    if (denseK !== undefined) retrieval.dense_k = denseK;
    if (sparseK !== undefined) retrieval.sparse_k = sparseK;
    storage.saveRetrievalOptions(retrieval);

    // BYOK overrides (all optional; only non-empty fields are stored)
    if (data.enableBYOK) {
      const byok: BYOKConfig = {};
      for (const field of OFFSET_FIELDS) {
        const value = (data[field] || '').trim();
        if (value) byok[field] = value;
      }
      if (!hasAnyBYOK(byok)) {
        toast.error('Provide at least one override field, or disable BYOK mode');
        return;
      }
      storage.saveBYOKKeys(byok);
      onUpdateBYOKKeys(byok);
      toast.success('BYOK overrides saved');
    } else {
      storage.clearBYOKKeys();
      onUpdateBYOKKeys(null);
    }

    toast.success('Settings saved');
    setOpen(false);
  };

  const handleClearBYOK = () => {
    for (const field of OFFSET_FIELDS) setValue(field, '');
    setValue('enableBYOK', false);
    storage.clearBYOKKeys();
    onUpdateBYOKKeys(null);
    toast.success('BYOK settings cleared');
  };

  const resetForm = () => {
    reset(buildDefaults(currentBYOKKeys));
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(newOpen) => {
        setOpen(newOpen);
        if (newOpen) resetForm();
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <Settings className="h-4 w-4 mr-2" />
          Settings
        </Button>
      </DialogTrigger>

      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Settings className="h-5 w-5" />
            Application Settings
          </DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">
          {/* API Configuration */}
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">API Configuration</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <Label htmlFor="apiBaseUrl">Backend API Base URL</Label>
                <Input
                  id="apiBaseUrl"
                  {...register('apiBaseUrl')}
                  placeholder="https://your-api.example.com"
                />
                <p className="text-xs text-muted-foreground mt-1">
                  Defaults to <code>VITE_API_BASE_URL</code> from the frontend build env. Leave empty to reset.
                </p>
              </div>
            </CardContent>
          </Card>

          {/* Retrieval Settings */}
          <Card>
            <CardHeader>
              <CardTitle className="text-lg flex items-center gap-2">
                <SlidersHorizontal className="h-5 w-5" />
                Retrieval Defaults
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="mode">Search mode</Label>
                  <select id="mode" {...register('mode')} className={selectClass}>
                    <option value="hybrid">Hybrid (dense + BM25 sparse)</option>
                    <option value="dense">Dense only</option>
                    <option value="sparse">Sparse BM25 only</option>
                  </select>
                  <p className="text-xs text-muted-foreground mt-1">
                    Compare modes to see how hybrid improves retrieval.
                  </p>
                </div>
                {mode === 'hybrid' && (
                  <div>
                    <Label htmlFor="fusion">Fusion</Label>
                    <select id="fusion" {...register('fusion')} className={selectClass}>
                      <option value="rrf">RRF (reciprocal rank fusion)</option>
                      <option value="weighted">Weighted</option>
                    </select>
                  </div>
                )}
                <div>
                  <Label htmlFor="top_k">Top K (chunks sent to LLM)</Label>
                  <Input id="top_k" type="number" min={1} max={50} placeholder="env default (6)" {...register('top_k')} />
                </div>
                <div>
                  <Label htmlFor="dense_k">Dense candidates K</Label>
                  <Input id="dense_k" type="number" min={1} max={200} placeholder="env default (20)" {...register('dense_k')} />
                </div>
                <div>
                  <Label htmlFor="sparse_k">Sparse (BM25) candidates K</Label>
                  <Input id="sparse_k" type="number" min={1} max={200} placeholder="env default (20)" {...register('sparse_k')} />
                </div>
                {mode === 'hybrid' && (
                  <div>
                    <Label htmlFor="rrf_k">RRF k</Label>
                    <Input id="rrf_k" type="number" min={1} max={1000} placeholder="env default (60)" {...register('rrf_k')} />
                  </div>
                )}
                {mode === 'hybrid' && watch('fusion') === 'weighted' && (
                  <>
                    <div>
                      <Label htmlFor="dense_weight">Dense weight (0–1)</Label>
                      <Input id="dense_weight" type="number" step="0.05" min={0} max={1} placeholder="env default (0.6)" {...register('dense_weight')} />
                    </div>
                    <div>
                      <Label htmlFor="sparse_weight">Sparse weight (0–1)</Label>
                      <Input id="sparse_weight" type="number" step="0.05" min={0} max={1} placeholder="env default (0.4)" {...register('sparse_weight')} />
                    </div>
                  </>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                Empty fields use the backend <code>.env</code> defaults.
              </p>
            </CardContent>
          </Card>

          {/* BYOK Configuration */}
          <Card>
            <CardHeader>
              <CardTitle className="text-lg flex items-center gap-2">
                <Key className="h-5 w-5" />
                BYOK (Bring Your Own Keys) — optional overrides
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center space-x-2">
                <Checkbox
                  id="enableBYOK"
                  checked={enableBYOK}
                  onCheckedChange={(checked) => setValue('enableBYOK', !!checked)}
                />
                <Label htmlFor="enableBYOK">
                  Send per-request overrides for embedding, LLM and/or vector store
                </Label>
              </div>

              {enableBYOK && (
                <>
                  <Alert className="border-warning bg-warning/10">
                    <Shield className="h-4 w-4" />
                    <AlertDescription>
                      <strong>Security Notice:</strong> Override keys are stored in this browser's
                      localStorage and sent to your backend in request bodies only (never URLs).
                      Avoid using on shared machines. Documents uploaded with BYOK are protected from
                      auto-deletion.
                    </AlertDescription>
                  </Alert>

                  <div className="space-y-3">
                    <h4 className="text-sm font-semibold">Embeddings</h4>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <Label htmlFor="mistral_api_key">Mistral API Key (legacy v1 API)</Label>
                        <Input
                          id="mistral_api_key"
                          type="password"
                          placeholder="Used by /upload, /query on the old backend"
                          {...register('mistral_api_key')}
                        />
                        <p className="text-xs text-muted-foreground mt-1">
                          Only needed if the backend is still the v1 Mistral-based API.
                        </p>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div>
                        <Label htmlFor="embedding_base_url">Base URL (v2 OpenAI-compatible)</Label>
                        <Input id="embedding_base_url" placeholder="https://provider.example/v1" {...register('embedding_base_url')} />
                      </div>
                      <div>
                        <Label htmlFor="embedding_api_key">API Key</Label>
                        <Input id="embedding_api_key" type="password" placeholder="sk-..." {...register('embedding_api_key')} />
                      </div>
                      <div>
                        <Label htmlFor="embedding_model">Model ID</Label>
                        <Input id="embedding_model" placeholder="e.g. BAAI/bge-m3" {...register('embedding_model')} />
                      </div>
                    </div>
                  </div>

                  <div className="space-y-3">
                    <h4 className="text-sm font-semibold">Answer LLM (OpenAI-compatible)</h4>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div>
                        <Label htmlFor="llm_base_url">Base URL</Label>
                        <Input id="llm_base_url" placeholder="https://provider.example/v1" {...register('llm_base_url')} />
                      </div>
                      <div>
                        <Label htmlFor="llm_api_key">API Key</Label>
                        <Input id="llm_api_key" type="password" placeholder="sk-..." {...register('llm_api_key')} />
                      </div>
                      <div>
                        <Label htmlFor="llm_model">Model ID</Label>
                        <Input id="llm_model" placeholder="provider model id" {...register('llm_model')} />
                      </div>
                    </div>
                  </div>

                  <div className="space-y-3">
                    <h4 className="text-sm font-semibold">Vector store (Milvus 2.5+ / Zilliz Cloud)</h4>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div>
                        <Label htmlFor="zilliz_uri">URI</Label>
                        <Input id="zilliz_uri" placeholder="https://your-cluster.zillizcloud.com" {...register('zilliz_uri')} />
                      </div>
                      <div>
                        <Label htmlFor="zilliz_token">Token</Label>
                        <Input id="zilliz_token" type="password" placeholder="token" {...register('zilliz_token')} />
                      </div>
                      <div>
                        <Label htmlFor="collection_name">Collection name</Label>
                        <Input id="collection_name" placeholder="policy_docs_v2" {...register('collection_name')} />
                      </div>
                    </div>
                  </div>

                  <Alert className="border-muted">
                    <AlertTriangle className="h-4 w-4" />
                    <AlertDescription className="text-sm">
                      Any empty field falls back to the backend <code>.env</code> value. Collections
                      are auto-created with the v2 hybrid schema (dense vector + BM25 sparse field) on
                      first upload. Existing legacy v1 collections are not compatible — use a new
                      collection name or re-upload.
                    </AlertDescription>
                  </Alert>
                </>
              )}

              {currentBYOKKeys && (
                <div className="flex justify-end">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleClearBYOK}
                    className="text-destructive hover:text-destructive"
                  >
                    <Trash2 className="h-4 w-4 mr-2" />
                    Clear BYOK Settings
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Action Buttons */}
          <div className="flex justify-end gap-3">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">
              <Save className="h-4 w-4 mr-2" />
              Save Settings
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
