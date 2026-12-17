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

/** 从正文 HTML 反推当前仍存在的结构化资源，支持手动删除/全选删除资源块。 */
const parseResourceIds = (html: string) => {
  const doc = new DOMParser().parseFromString(html || '', 'text/html');
  const result: {
    attachmentIds: string[];
    attachmentNames: Record<string, string>;
    docIds: string[];
    relatedInstIds: string[];
    speechAttachment?: string;
    remarkLocation?: string;
    signatureFileId?: string;
    sealId?: string;
    sealImg?: string;
  } = { attachmentIds: [], attachmentNames: {}, docIds: [], relatedInstIds: [] };

  const query = (url: string | undefined, key: string) => {
    if (!url) return undefined;
    try {
      return new URL(url, window.location.origin).searchParams.get(key) || undefined;
    } catch {
      return undefined;
    }
  };
  const downloadId = (url?: string) => {
    if (!url) return undefined;
    const match = url.match(/\/file\/download\/(\d+)/);
    return match?.[1] || query(url, 'fileId');
  };

  doc.querySelectorAll<HTMLElement>('.wf-rich-resource').forEach((node) => {
    let item: OpinionResourceEmbed | undefined;
    try {
      item = JSON.parse(node.getAttribute('data-resource') || '{}') as OpinionResourceEmbed;
    } catch {
      item = undefined;
    }
    const kind = item?.kind || node.getAttribute('data-kind');
    const id = item?.resourceId || node.getAttribute('data-resource-id') || '';
    const url = item?.url || node.getAttribute('data-url') || undefined;
    const label = item?.label || node.getAttribute('data-label') || '';
    if (kind === 'attachment') {
      const fileId = id || downloadId(url);
      if (fileId) {
        result.attachmentIds.push(String(fileId));
        result.attachmentNames[String(fileId)] = label;
      }
    } else if (kind === 'doc') {
      const docId = id || query(url, 'docId');
      if (docId) result.docIds.push(String(docId));
    } else if (kind === 'flow') {
      const instanceId = id || query(url, 'instanceId');
      if (instanceId) result.relatedInstIds.push(String(instanceId));
    } else if (kind === 'voice') {
      const fileId = id || downloadId(url);
      if (fileId) result.speechAttachment = String(fileId);
    } else if (kind === 'location') {
      result.remarkLocation = id || label.replace(/^位置：/, '');
    } else if (kind === 'seal') {
      if (id.startsWith('http')) result.sealImg = id;
      else if (id) result.sealId = id;
    }
  });

  doc.querySelectorAll<HTMLImageElement>('img[data-auth-src]').forEach((img) => {
    const kind = img.getAttribute('data-resource-kind');
    const id = img.getAttribute('data-resource-id') || downloadId(img.dataset.authSrc || '');
    if (!id) return;
    if (kind === 'signature') {
      result.signatureFileId = String(id);
    } else if (kind === 'attachment') {
      result.attachmentIds.push(String(id));
      result.attachmentNames[String(id)] = img.getAttribute('alt') || `附件 ${String(id).slice(-6)}`;
    }
  });
  return result;
};

const sameIds = (a: any[] = [], b: any[] = []) =>
  a.length === b.length && a.every((id, i) => String(id) === String(b[i]));

const sameResourceState = (a: OpinionResourcePayload, b: OpinionResourcePayload) =>
  sameIds(a.attachmentIds, b.attachmentIds)
  && sameIds(a.docIds, b.docIds)
  && sameIds(a.relatedInstIds, b.relatedInstIds)
  && String(a.speechAttachment || '') === String(b.speechAttachment || '')
  && String(a.remarkLocation || '') === String(b.remarkLocation || '')
  && String(a.signatureFileId || '') === String(b.signatureFileId || '')
  && String(a.sealId || '') === String(b.sealId || '')
  && String(a.sealImg || '') === String(b.sealImg || '');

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
  height = 220,
  disabled = false,
}) => {
  const editorApiRef = useRef<RichTextEditorApi | null>(null);
  const prevResourceRef = useRef<OpinionResourcePayload>(resource || {});
  const resourceRef = useRef<OpinionResourcePayload>(resource || {});
  resourceRef.current = resource || {};

  const insertResources = useCallback((items: OpinionResourceEmbed[]) => {
    // 批量插入并分段，避免受控 value 中间态覆盖后一个资源块。
    editorApiRef.current?.insertResources(items);
  }, []);

  const clearResources = useCallback(() => {
    prevResourceRef.current = {};
    resourceRef.current = {};
    onResourceChange({});
  }, [onResourceChange]);

  /** 用户在正文里删掉资源块（全选删除/逐个删除）时，同步清理结构化资源和角标。 */
  const handleContentChange = useCallback((html: string) => {
    const parsed = parseResourceIds(html);
    const current = resourceRef.current || {};
    const next: OpinionResourcePayload = {
      ...current,
      attachmentIds: parsed.attachmentIds.length ? parsed.attachmentIds : undefined,
      attachmentNames: parsed.attachmentIds.length ? parsed.attachmentNames : undefined,
      docIds: parsed.docIds.length ? parsed.docIds : undefined,
      relatedInstIds: parsed.relatedInstIds.length ? parsed.relatedInstIds : undefined,
      speechAttachment: parsed.speechAttachment,
      remarkLocation: parsed.remarkLocation,
      signatureFileId: parsed.signatureFileId,
      sealId: parsed.sealId,
      sealImg: parsed.sealImg,
    };
    if (sameResourceState(current, next)) return;
    prevResourceRef.current = next;
    resourceRef.current = next;
    const { attachmentNames: _attachmentNames, attachmentImages: _attachmentImages, ...submitted } = next;
    onResourceChange(submitted);
  }, [onResourceChange]);

  const handleResourceChange = useCallback(async (next: OpinionResourcePayload) => {
    const prev = prevResourceRef.current || {};
    prevResourceRef.current = next;
    resourceRef.current = next;
    // attachmentNames 仅用于生成正文资源块，不提交给后端资源 DTO。
    const { attachmentNames: _attachmentNames, attachmentImages: _attachmentImages, ...submitted } = next;
    onResourceChange(submitted);

    const removedIds: string[] = [];
    addedIds(prev.attachmentIds || [], next.attachmentIds || []).forEach((id) => removedIds.push(String(id)));
    addedIds(prev.docIds || [], next.docIds || []).forEach((id) => removedIds.push(String(id)));
    addedIds(prev.relatedInstIds || [], next.relatedInstIds || []).forEach((id) => removedIds.push(String(id)));
    if (prev.speechAttachment && !next.speechAttachment) removedIds.push(String(prev.speechAttachment));
    if (prev.remarkLocation && !next.remarkLocation) removedIds.push(String(prev.remarkLocation));
    if (prev.signatureFileId && !next.signatureFileId) removedIds.push(String(prev.signatureFileId));
    if ((prev.sealId || prev.sealImg) && !(next.sealId || next.sealImg)) {
      removedIds.push(String(prev.sealId || prev.sealImg));
    }
    editorApiRef.current?.removeResources(removedIds);

    const items: OpinionResourceEmbed[] = [];
    addedIds(next.attachmentIds || [], prev.attachmentIds || []).forEach((id) => {
      const label = next.attachmentNames?.[String(id)] || `附件 ${String(id).slice(-6)}`;
      if (next.attachmentImages?.[String(id)]) {
        items.push({
          kind: 'attachment',
          label,
          // 图片附件直接在正文显示缩略图，仍需鉴权读取。
          url: buildDownloadUrl(id),
          image: true,
          resourceId: String(id),
          width: 180,
        });
      } else {
        items.push({
          kind: 'attachment',
          label,
          // E9 口径：文件名点击进入文档预览页，下载是文档预览页里的独立按钮。
          url: buildResourcePreviewUrl(id, label),
          resourceId: String(id),
        });
      }
    });

    const nextDocs = addedIds(next.docIds || [], prev.docIds || []);
    if (nextDocs.length) {
      const names = await resolveDocNames(nextDocs.map(String));
      names.forEach((n, i) => items.push({
        kind: 'doc',
        label: `相关文档：${n.name || n.id}`,
        url: `/docengine/detail?docId=${nextDocs[i]}`,
        resourceId: String(nextDocs[i]),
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
        resourceId: String(info.id),
      }));
    }

    if (!prev.speechAttachment && next.speechAttachment) items.push({
      kind: 'voice',
      label: `语音意见 ${String(next.speechAttachment).slice(-6)}`,
      url: buildDownloadUrl(next.speechAttachment),
      resourceId: String(next.speechAttachment),
    });
    if (prev.remarkLocation !== next.remarkLocation && next.remarkLocation) items.push({
      kind: 'location',
      label: `位置：${next.remarkLocation}`,
      url: `https://uri.amap.com/marker?position=${encodeURIComponent(String(next.remarkLocation).split(',').reverse().join(','))}`,
      resourceId: String(next.remarkLocation),
    });
    if (!prev.signatureFileId && next.signatureFileId) items.push({
      kind: 'signature',
      label: '手写签名',
      url: buildDownloadUrl(next.signatureFileId),
      image: true,
      resourceId: String(next.signatureFileId),
      // 签名默认小图插入，仍可拖动手柄缩放。
      width: 120,
    });
    if ((!prev.sealId && next.sealId) || (!prev.sealImg && next.sealImg)) {
      const sealValue = next.sealId || next.sealImg;
      items.push({
        kind: 'seal',
        label: `电子签章 ${String(sealValue).slice(-6)}`,
        url: String(sealValue).startsWith('http') ? String(sealValue) : undefined,
        resourceId: String(sealValue),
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
        onClearResources={clearResources}
        onContentChange={handleContentChange}
      />
      <OpinionResourceToolbar value={resource} onChange={handleResourceChange} />
    </div>
  );
};

export default React.memo(OpinionRichTextEditor);
