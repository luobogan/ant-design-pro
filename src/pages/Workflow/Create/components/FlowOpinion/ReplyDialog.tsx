import React, { useState } from 'react';
import { Button, Checkbox, Modal, Space, Tag, message } from 'antd';
import { PaperClipOutlined, TeamOutlined } from '@ant-design/icons';
import RichTextEditor from '@/components/RichTextEditor';
import { PersonOrgPicker } from '@/components/FormMode/PersonOrgPicker';
import { buildDownloadUrl, uploadFile } from '@/services/file';
import SafeRichTextView from './SafeRichTextView';
import type { ReplyMode, ReplyTarget } from './types';

interface ReplyDialogProps {
  target: ReplyTarget | null;
  mode?: ReplyMode;
  content: string;
  anonymous: boolean;
  atUserIds: any[];
  forwardUserIds: any[];
  attachmentIds: any[];
  onContentChange: (value: string) => void;
  onAnonymousChange: (value: boolean) => void;
  onAtUsersChange: (ids: any[]) => void;
  onForwardUsersChange: (ids: any[]) => void;
  onAttachmentsChange: (ids: any[]) => void;
  onSubmit: () => void;
  onClose: () => void;
}

const ReplyDialog: React.FC<ReplyDialogProps> = ({
  target,
  mode = 'reply',
  content,
  anonymous,
  atUserIds,
  forwardUserIds,
  attachmentIds,
  onContentChange,
  onAnonymousChange,
  onAtUsersChange,
  onForwardUsersChange,
  onAttachmentsChange,
  onSubmit,
  onClose,
}) => {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerMode, setPickerMode] = useState<'at' | 'forward'>('at');
  const [uploading, setUploading] = useState(false);
  const open = Boolean(target);
  const title = mode === 'quote' ? '引用意见' : mode === 'forward' ? '转发意见' : '回复意见';

  const openPicker = (kind: 'at' | 'forward') => {
    setPickerMode(kind);
    setPickerOpen(true);
  };

  const upload = async (file: File) => {
    setUploading(true);
    try {
      const result = await uploadFile(file, { dir: 'opinion' });
      if (result?.id != null) {
        onAttachmentsChange([...attachmentIds, result.id]);
        message.success('附件上传成功');
      }
    } catch (error: any) {
      message.error(error?.message || '附件上传失败');
    } finally {
      setUploading(false);
    }
  };

  return (
    <>
      <Modal
        open={open}
        title={title}
        width={680}
        okText="提交"
        cancelText="取消"
        onOk={onSubmit}
        onCancel={onClose}
        destroyOnHidden
      >
        {target?.quoteHtml ? (
          <div className="wf-opinion-quote" style={{ marginBottom: 8 }}>
            <div style={{ fontSize: 12, color: '#999' }}>引用：{target.quoteAuthor || ''}</div>
            <SafeRichTextView html={target.quoteHtml} />
          </div>
        ) : null}
        <RichTextEditor value={content} onChange={onContentChange} placeholder="请输入交流内容" height={180} compact />
        <Space wrap style={{ marginTop: 8 }}>
          <Button size="small" icon={<TeamOutlined />} onClick={() => openPicker('at')}>
            @人员{atUserIds.length ? `（${atUserIds.length}）` : ''}
          </Button>
          <Button size="small" icon={<TeamOutlined />} onClick={() => openPicker('forward')}>
            转发给{forwardUserIds.length ? `（${forwardUserIds.length}）` : ''}
          </Button>
          <Button size="small" icon={<PaperClipOutlined />} loading={uploading} onClick={() => {
            const input = document.createElement('input');
            input.type = 'file';
            input.multiple = true;
            input.onchange = () => Array.from(input.files || []).forEach(upload);
            input.click();
          }}>
            添加附件
          </Button>
        </Space>
        {attachmentIds.length ? (
          <div style={{ marginTop: 8 }}>
            {attachmentIds.map((id) => (
              <Tag key={String(id)} closable onClose={() => onAttachmentsChange(attachmentIds.filter((x) => String(x) !== String(id)))}>
                <a href={buildDownloadUrl(id)} target="_blank" rel="noreferrer">附件 {String(id)}</a>
              </Tag>
            ))}
          </div>
        ) : null}
        <Checkbox checked={anonymous} onChange={(e) => onAnonymousChange(e.target.checked)} style={{ marginTop: 8 }}>
          匿名交流
        </Checkbox>
      </Modal>
      <PersonOrgPicker
        open={pickerOpen}
        category="hrm"
        multiple
        title={pickerMode === 'at' ? '选择@人员' : '选择转发人员'}
        value={(pickerMode === 'at' ? atUserIds : forwardUserIds).join(',')}
        onCancel={() => setPickerOpen(false)}
        onOk={(ids, items) => {
          if (pickerMode === 'at') {
            onAtUsersChange(ids.map(Number));
            const names = items.map((it: any) => `@${it.name || it.realName || it.id}(${it.id})`).join(' ');
            if (names) onContentChange(`${content}${content.endsWith('>') ? '' : '<p>'}${names}</p>`);
          } else {
            onForwardUsersChange(ids.map(Number));
          }
          setPickerOpen(false);
        }}
      />
    </>
  );
};

export default React.memo(ReplyDialog);
