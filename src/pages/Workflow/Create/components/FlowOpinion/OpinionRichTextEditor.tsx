import React, { useCallback, useRef } from 'react';
import RichTextEditor from '@/components/RichTextEditor';
import type { OpinionResourceEmbed, RichTextEditorApi } from '@/components/RichTextEditor';
import { resolveDocNames } from '@/components/FormMode/OdocDocPicker';
import { getInstance } from '@/services/workflow';
import { buildDownloadUrl, buildResourcePreviewUrl } from '@/services/file';
import OpinionResourceToolbar from './OpinionResourceToolbar';
import type { OpinionResourcePayload } from './OpinionResourceEditor';
import './OpinionRichTextEditor.css';

interface OpinionRichTextEditorProps {
  value: string;
  onChange: (value: string) => void;
  resource: OpinionResourcePayload;
  onResourceChange: (value: OpinionResourcePayload) => void;
  placeholder?: string;
  height?: number;
  disabled?: boolean;
}

const addedIds = (next: any[] = [], prev: any[] = []) =>
  next.filter((id) => !prev.some((old) => String(old) === String(id)));

/**
 * 签字意见富文本编辑器（工具栏版）
 *
 * <p>选择资源后，同时保存结构化资源 ID，并在正文插入 contenteditable=false 的资源块：
 * 附件/文档/流程/语音/位置/签章为可点击链接，手写签名直接显示图片。</p>
 */
const OpinionRichTextEditor: React.FC<OpinionRichTextEditorProps> = ({
  value,
  onChange,
  resource,
  onResourceChange,
  placeholder,
  height = 140,
  disabled = false,
}) => {
  const editorApiRef = useRef<RichTextEditorApi | null>(null);
  const prevResourceRef = useRef<OpinionResourcePayload>(resource || {});

  const insertResources = useCallback((items: OpinionResourceEmbed[]) => {
    items.forEach((item) => editorApiRef.current?.insertResource(item));
  }, []);

  const handleResourceChange = useCallback(async (next: OpinionResourcePayload) => {
    const prev = prevResourceRef.current || {};
    prevResourceRef.current = next;
    // attachmentNames 仅用于生成正文资源块，不提交给后端资源 DTO。
    const { attachmentNames: _attachmentNames, ...submitted } = next;
    onResourceChange(submitted);

    const items: OpinionResourceEmbed[] = [];
    addedIds(next.attachmentIds || [], prev.attachmentIds || []).forEach((id) => {
      const label = next.attachmentNames?.[String(id)] || `附件 ${String(id).slice(-6)}`;
      items.push({
        kind: 'attachment',
        label,
        // E9 口径：文件名点击进入文档预览页，下载是文档预览页里的独立按钮。
        url: buildResourcePreviewUrl(id, label),
      });
    });

    const nextDocs = addedIds(next.docIds || [], prev.docIds || []);
    if (nextDocs.length) {
      const names = await resolveDocNames(nextDocs.map(String));
      names.forEach((n, i) => items.push({
        kind: 'doc',
        label: `相关文档：${n.name || n.id}`,
        url: `/docengine/detail?docId=${nextDocs[i]}`,
      }));
    }

    const nextFlows = addedIds(next.relatedInstIds || [], prev.relatedInstIds || []);
    if (nextFlows.length) {
      const infos = await Promise.all(nextFlows.map(async (id) => {
        try {
          const res: any = await getInstance(id);
          const inst = res?.data && res.data.id ? res.data : res;
          return { id, title: inst?.title || inst?.processTitle || String(id), defId: inst?.defId };
        } catch {
          return { id, title: String(id), defId: null };
        }
      }));
      infos.forEach((info) => items.push({
        kind: 'flow',
        label: `相关流程：${info.title}`,
        // 详情接口已校验可见性；只有拿到 defId 才生成可点链接，避免拼 URL 绕过权限
        url: info.defId
          ? `/workflow/create/start?defId=${info.defId}&mode=instance&instanceId=${info.id}`
          : undefined,
      }));
    }

    if (!prev.speechAttachment && next.speechAttachment) items.push({
      kind: 'voice',
      label: `语音意见 ${String(next.speechAttachment).slice(-6)}`,
      url: buildDownloadUrl(next.speechAttachment),
    });
    if (prev.remarkLocation !== next.remarkLocation && next.remarkLocation) items.push({
      kind: 'location',
      label: `位置：${next.remarkLocation}`,
      url: `https://uri.amap.com/marker?position=${encodeURIComponent(String(next.remarkLocation).split(',').reverse().join(','))}`,
    });
    if (!prev.signatureFileId && next.signatureFileId) items.push({
      kind: 'signature',
      label: '手写签名',
      url: buildDownloadUrl(next.signatureFileId),
      image: true,
    });
    if ((!prev.sealId && next.sealId) || (!prev.sealImg && next.sealImg)) {
      const sealValue = next.sealId || next.sealImg;
      items.push({
        kind: 'seal',
        label: `电子签章 ${String(sealValue).slice(-6)}`,
        url: String(sealValue).startsWith('http') ? String(sealValue) : undefined,
      });
    }

    insertResources(items);
  }, [insertResources, onResourceChange]);

  return (
    <div className={`wf-opinion-editor${disabled ? ' wf-opinion-editor-disabled' : ''}`}>
      <RichTextEditor
        compact
        height={height}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        apiRef={editorApiRef}
      />
      <OpinionResourceToolbar value={resource} onChange={handleResourceChange} />
    </div>
  );
};

export default React.memo(OpinionRichTextEditor);
