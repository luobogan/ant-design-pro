import React, { useState } from 'react';
import { Button, Input, Space, Tag, message } from 'antd';
import { EnvironmentOutlined, FileTextOutlined, LinkOutlined, PaperClipOutlined, SafetyCertificateOutlined } from '@ant-design/icons';
import { buildDownloadUrl, uploadFile } from '@/services/file';

export interface OpinionResourcePayload {
  attachmentIds?: number[];
  docIds?: number[];
  relatedInstIds?: number[];
  speechAttachment?: string;
  remarkLocation?: string;
  signatureFileId?: number;
  sealId?: number;
  sealImg?: string;
}

interface OpinionResourceEditorProps {
  value?: OpinionResourcePayload;
  onChange: (value: OpinionResourcePayload) => void;
}

const asIds = (text?: string) => (text || '')
  .split(/[,，\s]+/)
  .map((v) => Number(v.trim()))
  .filter((v) => Number.isFinite(v) && v > 0);

const OpinionResourceEditor: React.FC<OpinionResourceEditorProps> = ({ value = {}, onChange }) => {
  const [uploading, setUploading] = useState(false);
  const patch = (next: Partial<OpinionResourcePayload>) => onChange({ ...value, ...next });

  const upload = async (field: 'attachment' | 'speech' | 'signature') => {
    const input = document.createElement('input');
    input.type = 'file';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      setUploading(true);
      try {
        const result = await uploadFile(file, { dir: 'opinion' });
        const id = Number(result?.id);
        if (!Number.isFinite(id)) throw new Error('上传结果缺少文件ID');
        if (field === 'attachment') patch({ attachmentIds: [...(value.attachmentIds || []), id] });
        if (field === 'speech') patch({ speechAttachment: String(id) });
        if (field === 'signature') patch({ signatureFileId: id });
        message.success('上传成功');
      } catch (error: any) {
        message.error(error?.message || '上传失败');
      } finally {
        setUploading(false);
      }
    };
    input.click();
  };

  return (
    <Space direction="vertical" size={6} style={{ width: '100%', marginTop: 8 }}>
      <Space wrap>
        <Button size="small" icon={<PaperClipOutlined />} loading={uploading} onClick={() => upload('attachment')}>附件</Button>
        {(value.attachmentIds || []).map((id) => (
          <Tag key={id} closable onClose={() => patch({ attachmentIds: (value.attachmentIds || []).filter((x) => x !== id) })}>
            <a href={buildDownloadUrl(id)} target="_blank" rel="noreferrer">附件 {id}</a>
          </Tag>
        ))}
      </Space>
      <Input
        size="small"
        placeholder="相关文档ID（逗号分隔）"
        defaultValue={(value.docIds || []).join(',')}
        onChange={(e) => patch({ docIds: asIds(e.target.value) })}
        prefix={<FileTextOutlined />}
      />
      <Input
        size="small"
        placeholder="相关流程实例ID（逗号分隔）"
        defaultValue={(value.relatedInstIds || []).join(',')}
        onChange={(e) => patch({ relatedInstIds: asIds(e.target.value) })}
        prefix={<LinkOutlined />}
      />
      <Space wrap>
        <Button size="small" onClick={() => upload('speech')}>语音意见</Button>
        {value.speechAttachment ? (
          <audio controls style={{ height: 28 }} src={buildDownloadUrl(value.speechAttachment)} />
        ) : null}
        <Button size="small" icon={<EnvironmentOutlined />} onClick={() => {
          const location = window.prompt('请输入位置描述或经纬度', value.remarkLocation || '');
          if (location != null) patch({ remarkLocation: location });
        }}>
          位置{value.remarkLocation ? `：${value.remarkLocation}` : ''}
        </Button>
      </Space>
      <Space wrap>
        <Button size="small" icon={<SafetyCertificateOutlined />} onClick={() => upload('signature')}>手写签名</Button>
        {value.signatureFileId ? <Tag closable onClose={() => patch({ signatureFileId: undefined })}>签名 {value.signatureFileId}</Tag> : null}
        <Input
          size="small"
          style={{ width: 120 }}
          placeholder="电子签章ID"
          value={value.sealId == null ? '' : String(value.sealId)}
          onChange={(e) => patch({ sealId: e.target.value ? Number(e.target.value) : undefined })}
        />
      </Space>
    </Space>
  );
};

export default React.memo(OpinionResourceEditor);
