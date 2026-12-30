type StreamHandler = (event: string, data: unknown) => void;

export interface PipelineStatus {
  stage: string;
  completed?: number;
  total?: number;
  current?: number;
  page?: number;
  limit?: number;
  passages?: number;
  pages?: number;
}

export async function readResponseStream<T>(response: Response, onEvent: StreamHandler): Promise<T> {
  const contentType = response.headers.get('content-type') || '';
  if (!response.ok || !contentType.includes('text/event-stream')) {
    const data = contentType.includes('application/json') ? await response.json() : null;
    if (response.ok && data) return data as T;
    const detail = typeof data?.detail === 'string' ? data.detail : undefined;
    throw new Error(detail || (response.ok ? 'The server did not return a valid response.' : `Request failed (${response.status}).`));
  }
  if (!response.body) throw new Error('The server did not open a response stream.');

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let event = '';
  let data: string[] = [];
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let end = buffer.indexOf('\n');
      while (end !== -1) {
        const line = buffer.slice(0, end).replace(/\r$/, '');
        buffer = buffer.slice(end + 1);
        end = buffer.indexOf('\n');
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
        else if (!line) {
          if (data.length) {
            const payload = JSON.parse(data.join('\n'));
            if (event === 'result') return payload as T;
            if (event === 'error') throw new Error(payload.detail || 'Processing failed.');
            onEvent(event, payload);
          }
          event = '';
          data = [];
        }
      }
      if (done) throw new Error('The connection closed before processing finished. Please retry.');
    }
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
