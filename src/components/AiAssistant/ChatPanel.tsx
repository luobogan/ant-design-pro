import { Button, Input } from 'antd';
import React, { useEffect, useRef, useState } from 'react';

import { streamChat, type AiStreamEvent } from '@/services/ai';

interface ToolEventView {
  key: string;
  phase: string;
  toolName: string;
  payload: string;
  success: boolean;
}

interface ChatItem {
  key: string;
  role: 'user' | 'assistant';
  content: string;
  tools: ToolEventView[];
}

const WELCOME: ChatItem = {
  key: 'welcome',
  role: 'assistant',
  content: '你好，我是 SpringBlade 助手。当前可查询你有权限的待办、表单数据、公告和字典。',
  tools: [],
};

const AiChatPanel: React.FC = () => {
  const [messages, setMessages] = useState<ChatItem[]>([WELCOME]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [conversationId, setConversationId] = useState<string | undefined>();
  const [runId, setRunId] = useState<string | undefined>();
  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);

  useEffect(() => () => abortRef.current?.abort(), []);

  const nextKey = (prefix: string): string => {
    seqRef.current += 1;
    return `${prefix}-${seqRef.current}`;
  };

  const updateAssistant = (updater: (item: ChatItem) => ChatItem): void => {
    setMessages((prev) => {
      const list = [...prev];
      const last = list[list.length - 1];
      if (last?.role === 'assistant') {
        list[list.length - 1] = updater(last);
      }
      return list;
    });
  };

  const handleEvent = (event: AiStreamEvent): void => {
    const data = event.data;
    if (event.event === 'run.started') {
      setRunId(String(data.runId ?? ''));
      if (data.conversationId) setConversationId(String(data.conversationId));
      return;
    }
    if (event.event === 'message.delta') {
      const content = String(data.content ?? '');
      updateAssistant((item) => ({ ...item, content: `${item.content}${content}` }));
      return;
    }
    if (event.event === 'tool.call' || event.event === 'tool.result') {
      const toolEvent: ToolEventView = {
        key: nextKey('tool'),
        phase: String(data.phase ?? event.event.replace('tool.', '')),
        toolName: String(data.toolName ?? ''),
        payload: String(data.payload ?? ''),
        success: Boolean(data.success),
      };
      updateAssistant((item) => ({ ...item, tools: [...item.tools, toolEvent] }));
      return;
    }
    if (event.event === 'error') {
      const message = String(data.message ?? 'AI 服务异常');
      const code = String(data.code ?? 'AI_ERROR');
      updateAssistant((item) => ({ ...item, content: `${item.content}\n\n[${code}] ${message}` }));
    }
  };

  const send = async (): Promise<void> => {
    const text = input.trim();
    if (!text || sending) return;
    setInput('');
    setSending(true);
    setMessages((prev) => [
      ...prev,
      { key: nextKey('user'), role: 'user', content: text, tools: [] },
      { key: nextKey('assistant'), role: 'assistant', content: '', tools: [] },
    ]);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      await streamChat(
        { message: text, conversationId, clientRunId: nextKey('client-run') },
        handleEvent,
        controller.signal,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : 'AI 服务不可用';
      updateAssistant((item) => ({ ...item, content: `${item.content}\n\n[LOCAL_ERROR] ${message}` }));
    } finally {
      setSending(false);
      abortRef.current = null;
    }
  };

  const stop = (): void => {
    abortRef.current?.abort();
    setSending(false);
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex items-center justify-between text-xs text-gray-500">
        <span>{runId ? `run: ${runId}` : 'AI 助手（只读工具）'}</span>
        <span>{conversationId ? `会话: ${conversationId}` : '新会话'}</span>
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-auto rounded-lg border border-gray-200 bg-white p-3">
        {messages.map((item) => (
          <div key={item.key} className={item.role === 'user' ? 'flex justify-end' : 'flex justify-start'}>
            <div
              className={`max-w-[92%] rounded-lg px-3 py-2 text-sm whitespace-pre-wrap ${
                item.role === 'user' ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-900'
              }`}
            >
              <div>{item.content || (item.role === 'assistant' && sending ? '思考中…' : '')}</div>
              {item.tools.length > 0 && (
                <div className="mt-2 space-y-1 border-t border-gray-200 pt-2 text-xs">
                  {item.tools.map((tool) => (
                    <div key={tool.key} className="text-gray-600">
                      <span className="font-semibold">{tool.phase}</span> · {tool.toolName} ·{' '}
                      {tool.success ? 'ok' : 'failed'}
                      {tool.payload ? <span className="ml-1 text-gray-400">({tool.payload.slice(0, 120)})</span> : null}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ))}
      </div>

      <div className="flex items-end gap-2">
        <Input.TextArea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="输入问题，例如：我有哪些待办？"
          autoSize={{ minRows: 2, maxRows: 5 }}
          disabled={sending}
        />
        {sending ? (
          <Button onClick={stop}>停止</Button>
        ) : (
          <Button type="primary" onClick={send} disabled={!input.trim()}>
            发送
          </Button>
        )}
      </div>
    </div>
  );
};

export default AiChatPanel;
