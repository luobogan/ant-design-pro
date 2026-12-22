import { request } from 'umi';

import { getTenantId, getToken } from '@/utils/authority';

const AI = '/api/blade-ai';

export interface ApiResponse<T> {
  code?: number;
  success?: boolean;
  msg?: string;
  data?: T;
}

export interface AiConversation {
  id?: string;
  title?: string;
  agentKey?: string;
  status?: number;
  lastActiveTime?: string;
  createTime?: string;
}

export interface AiMessage {
  id?: string;
  conversationId?: string;
  role?: string;
  content?: string;
  toolCallId?: string;
  status?: number;
  createTime?: string;
}

export interface AiRun {
  id?: string;
  conversationId?: string;
  status?: number;
  stepCount?: number;
  errorCode?: string;
  errorMessage?: string;
}

export interface AiPageParams {
  current?: number;
  pageSize?: number;
  title?: string;
}

export interface AiChatPayload {
  conversationId?: string;
  agentKey?: string;
  message: string;
  clientRunId?: string;
}

export interface AiStreamEvent {
  event: string;
  data: Record<string, unknown>;
}

export async function pageConversations(params: AiPageParams): Promise<ApiResponse<Record<string, unknown>>> {
  return request(`${AI}/ai/conversation/page`, { method: 'GET', params });
}

export async function saveConversation(data: AiConversation): Promise<ApiResponse<boolean>> {
  return request(`${AI}/ai/conversation/save`, { method: 'POST', data });
}

export async function listMessages(conversationId: string): Promise<ApiResponse<AiMessage[]>> {
  return request(`${AI}/ai/conversation/${conversationId}/messages`, { method: 'GET' });
}

export async function getRun(id: string): Promise<ApiResponse<AiRun>> {
  return request(`${AI}/ai/run/${id}`, { method: 'GET' });
}

function authHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
  };
  const token = getToken();
  if (token) {
    const lower = token.toLowerCase();
    headers['blade-auth'] =
      lower.startsWith('bearer ') || lower.startsWith('crypto ') ? token : `bearer ${token}`;
  }
  headers['Tenant-Id'] = getTenantId() || '000000';
  return headers;
}

/** POST SSE：由于需要自定义请求头，使用 fetch 而不是 EventSource。 */
export async function streamChat(
  payload: AiChatPayload,
  onEvent: (event: AiStreamEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const response = await fetch(`${AI}/ai/chat/stream`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(payload),
    signal,
  });
  if (!response.ok || !response.body) {
    throw new Error(`AI 对话请求失败：${response.status}`);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let boundary = buffer.indexOf('\n\n');
    while (boundary >= 0) {
      const chunk = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      parseSseChunk(chunk, onEvent);
      boundary = buffer.indexOf('\n\n');
    }
  }
  if (buffer.trim()) {
    parseSseChunk(buffer, onEvent);
  }
}

function parseSseChunk(chunk: string, onEvent: (event: AiStreamEvent) => void): void {
  let event = 'message';
  const dataLines: string[] = [];
  for (const line of chunk.split('\n')) {
    const trimmed = line.replace(/\r$/, '');
    if (trimmed.startsWith('event:')) {
      event = trimmed.slice(6).trim();
    } else if (trimmed.startsWith('data:')) {
      dataLines.push(trimmed.slice(5).trim());
    }
  }
  if (dataLines.length === 0) return;
  const raw = dataLines.join('\n');
  let data: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object') {
      data = parsed as Record<string, unknown>;
    } else {
      data = { content: parsed };
    }
  } catch {
    data = { content: raw };
  }
  onEvent({ event, data });
}
