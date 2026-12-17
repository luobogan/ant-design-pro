import React, { useState } from 'react';
import { Button, Space, Tag, message } from 'antd';
import { PaperClipOutlined } from '@ant-design/icons';
import { buildDownloadUrl, uploadFile } from '@/services/file';
import BrowserControl from '@/components/FormMode/BrowserControl';
import VoiceRecorderField from './VoiceRecorderField';
import SignaturePadField from './SignaturePadField';
import LocationPickerField from './LocationPickerField';
import SealPickerField from './SealPickerField';

export interface OpinionResourcePayload {
  // 文件/实例 ID 可能是雪花 ID，前端一律按字符串承载，禁止 Number() 转换。
  attachmentIds?: (number | string)[];
  /** 仅前端使用：文件ID → 上传时的原始文件名，不提交后端 */
  attachmentNames?: Record<string, string>;
  /** 仅前端使用：图片附件在正文中直接显示图片 */
  attachmentImages?: Record<string, boolean>;
  docIds?: (number | string)[];
  relatedInstIds?: (number | string)[];
  speechAttachment?: string;
  remarkLocation?: string;
  signatureFileId?: number | string;
  sealId?: number | string;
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

  const uploadAttachment = async () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.onchange = async () => {
      const files = Array.from(input.files || []);
      if (!files.length) return;
      setUploading(true);
      try {
        const ids: number[] = [];
        for (const file of files) {
          const result = await uploadFile(file, { dir: 'opinion' });
          if (result?.id == null) throw new Error('上传结果缺少文件ID');
          ids.push(Number(result.id));
        }
        patch({ attachmentIds: [...(value.attachmentIds || []), ...ids] });
        message.success('附件上传成功');
      } catch (error: any) {
        message.error(error?.message || '附件上传失败');
      } finally {
        setUploading(false);
      }
    };
    input.click();
  };

  return (
    <Space direction="vertical" size={6} style={{ width: '100%', marginTop: 8 }}>
      <div>
        <div style={{ fontSize: 12, marginBottom: 2 }}>附件</div>
        <Space wrap>
          <Button size="small" icon={<PaperClipOutlined />} loading={uploading} onClick={uploadAttachment}>上传附件</Button>
          {(value.attachmentIds || []).map((id) => (
            <Tag key={id} closable onClose={() => patch({ attachmentIds: (value.attachmentIds || []).filter((x) => x !== id) })}>
              <a href={buildDownloadUrl(id)} target="_blank" rel="noreferrer">附件 {String(id).slice(-6)}</a>
            </Tag>
          ))}
        </Space>
      </div>
      <div>
        <div style={{ fontSize: 12, marginBottom: 2 }}>相关文档</div>
        <BrowserControl
          browserType={26}
          showTypeTag={false}
          value={(value.docIds || []).join(',')}
          onChange={(v: any) => patch({ docIds: asIds(String(v || '')) })}
          placeholder="选择相关文档"
        />
      </div>
      <div>
        <div style={{ fontSize: 12, marginBottom: 2 }}>相关流程</div>
        <BrowserControl
          browserType={31}
          showTypeTag={false}
          value={(value.relatedInstIds || []).join(',')}
          onChange={(v: any) => patch({ relatedInstIds: asIds(String(v || '')) })}
          placeholder="选择相关流程"
        />
      </div>
      <div>
        <div style={{ fontSize: 12, marginBottom: 2 }}>语音意见</div>
        <VoiceRecorderField value={value.speechAttachment} onChange={(v) => patch({ speechAttachment: v })} />
      </div>
      <div>
        <div style={{ fontSize: 12, marginBottom: 2 }}>位置</div>
        <LocationPickerField value={value.remarkLocation} onChange={(v) => patch({ remarkLocation: v })} />
      </div>
      <Space wrap>
        <SignaturePadField
          value={value.signatureFileId}
          onChange={(v) => patch({ signatureFileId: v as number | undefined })}
        />
        <SealPickerField
          value={value.sealId}
          docIds={value.docIds || []}
          onChange={(sealId, sealImg) => patch({ sealId, sealImg })}
        />
      </Space>
    </Space>
  );
};

export default React.memo(OpinionResourceEditor);
