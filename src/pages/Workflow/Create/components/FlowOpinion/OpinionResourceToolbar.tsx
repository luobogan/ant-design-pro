import React, { useRef, useState } from 'react';
import { Button, Popover, Tooltip, message } from 'antd';
import {
  AudioOutlined,
  EditOutlined,
  EnvironmentOutlined,
  FileTextOutlined,
  LinkOutlined,
  PaperClipOutlined,
  SafetyCertificateOutlined,
  StopOutlined,
} from '@ant-design/icons';
import { uploadFile, DEFAULT_FILE_SERVICE } from '@/services/file';
import BrowserControl from '@/components/FormMode/BrowserControl';
import VoiceRecorderField from './VoiceRecorderField';
import type { VoiceRecorderFieldHandle } from './VoiceRecorderField';
import SignaturePadField from './SignaturePadField';
import type { SignaturePadFieldHandle } from './SignaturePadField';
import LocationPickerField from './LocationPickerField';
import type { LocationPickerFieldHandle } from './LocationPickerField';
import SealPickerField from './SealPickerField';
import type { SealPickerFieldHandle } from './SealPickerField';
import type { OpinionResourcePayload } from './OpinionResourceEditor';
import './OpinionResourceToolbar.css';

interface OpinionResourceToolbarProps {
  value: OpinionResourcePayload;
  onChange: (value: OpinionResourcePayload) => void;
}

const asIds = (text?: string) => (text || '')
  .split(/[,，\s]+/)
  .map((v) => v.trim())
  .filter((v) => /^\d+$/.test(v));

const OPINION_FILE_SERVICE = DEFAULT_FILE_SERVICE; // blade-resource：意见附件/语音/签名统一走通用文件服务
const panelStyle: React.CSSProperties = { width: 360, padding: 8 };

const OpinionResourceToolbar: React.FC<OpinionResourceToolbarProps> = ({ value, onChange }) => {
  const [uploading, setUploading] = useState(false);
  const [recording, setRecording] = useState(false);
  const voiceRef = useRef<VoiceRecorderFieldHandle>(null);
  const locationRef = useRef<LocationPickerFieldHandle>(null);
  const signatureRef = useRef<SignaturePadFieldHandle>(null);
  const sealRef = useRef<SealPickerFieldHandle>(null);
  const patch = (next: Partial<OpinionResourcePayload>) => onChange({ ...value, ...next });

  const uploadAttachments = async () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.onchange = async () => {
      const files = Array.from(input.files || []);
      if (!files.length) return;
      setUploading(true);
      try {
        const ids: string[] = [];
        const names: Record<string, string> = { ...(value.attachmentNames || {}) };
        const images: Record<string, boolean> = { ...(value.attachmentImages || {}) };
        for (const file of files) {
          const result = await uploadFile(file, { dir: 'opinion' }, OPINION_FILE_SERVICE);
          if (result?.id == null) throw new Error('上传结果缺少文件ID');
          const id = String(result.id);
          ids.push(id);
          names[id] = result.filename || file.name;
          const contentType = String((result as any)?.contentType || file.type || '');
          images[id] = contentType.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(names[id]);
        }
        patch({
          attachmentIds: [...(value.attachmentIds || []), ...ids],
          attachmentNames: names,
          attachmentImages: images,
        });
        message.success('附件上传成功');
      } catch (error: any) {
        message.error(error?.message || '附件上传失败');
      } finally {
        setUploading(false);
      }
    };
    input.click();
  };

  const tool = (
    title: string,
    icon: React.ReactNode,
    content?: React.ReactNode,
    onClick?: () => void,
    count?: number,
    danger?: boolean,
  ) => {
    const button = (
      <Tooltip title={title}>
        <Button
          size="small"
          type="text"
          danger={danger}
          icon={icon}
          onClick={onClick}
          className="wf-opinion-tool-button"
        >
          <span className="wf-opinion-tool-label">{title}</span>
          {count ? <span className="wf-opinion-tool-count">{count}</span> : null}
        </Button>
      </Tooltip>
    );
    if (!content) return <span className="wf-opinion-tool">{button}</span>;
    return (
      <Popover content={<div style={panelStyle}>{content}</div>} title={title} trigger="click" placement="bottomRight">
        <span className="wf-opinion-tool">{button}</span>
      </Popover>
    );
  };

  return (
    <div className="wf-opinion-resource-toolbar">
      {tool('附件', <PaperClipOutlined />, undefined, uploadAttachments, (value.attachmentIds || []).length)}
      {tool('相关文档', <FileTextOutlined />, (
        <BrowserControl
          browserType={26}
          showTypeTag={false}
          value={(value.docIds || []).join(',')}
          onChange={(v: any) => patch({ docIds: asIds(String(v || '')) })}
          placeholder="搜索并选择相关文档"
        />
      ), undefined, (value.docIds || []).length)}
      {tool('相关流程实例', <LinkOutlined />, (
        <BrowserControl
          browserType={31}
          showTypeTag={false}
          value={(value.relatedInstIds || []).join(',')}
          onChange={(v: any) => patch({ relatedInstIds: asIds(String(v || '')) })}
          placeholder="搜索并选择相关流程"
        />
      ), undefined, (value.relatedInstIds || []).length)}
      {tool(
        recording ? '停止录音' : '语音意见',
        recording ? <StopOutlined /> : <AudioOutlined />,
        undefined,
        () => voiceRef.current?.toggle(),
        value.speechAttachment ? 1 : 0,
        recording,
      )}
      {tool('位置', <EnvironmentOutlined />, undefined, () => locationRef.current?.locate(), value.remarkLocation ? 1 : 0)}
      {tool('手写签名', <EditOutlined />, undefined, () => signatureRef.current?.open(), value.signatureFileId ? 1 : 0)}
      {tool('电子签章', <SafetyCertificateOutlined />, undefined, () => sealRef.current?.open(), value.sealId || value.sealImg ? 1 : 0)}

      <div style={{ display: 'none' }}>
        <VoiceRecorderField
          ref={voiceRef}
          value={value.speechAttachment}
          onChange={(v) => patch({ speechAttachment: v })}
          onRecordingChange={setRecording}
        />
        <LocationPickerField
          ref={locationRef}
          value={value.remarkLocation}
          onChange={(v) => patch({ remarkLocation: v })}
        />
        <SignaturePadField
          ref={signatureRef}
          value={value.signatureFileId}
          onChange={(v) => patch({ signatureFileId: v as number | undefined })}
        />
        <SealPickerField
          ref={sealRef}
          value={value.sealId}
          docIds={value.docIds || []}
          onChange={(sealId, sealImg) => patch({ sealId, sealImg })}
        />
      </div>
    </div>
  );
};

export default React.memo(OpinionResourceToolbar);
