import React, { useState } from 'react';
import { Button, Checkbox, Modal, Space } from 'antd';
import { TeamOutlined } from '@ant-design/icons';
import { PersonOrgPicker } from '@/components/FormMode/PersonOrgPicker';
import SafeRichTextView from './SafeRichTextView';
import OpinionRichTextEditor from './OpinionRichTextEditor';
import type { OpinionResourcePayload } from './OpinionResourceEditor';
import type { ReplyMode, ReplyTarget } from './types';

interface ReplyDialogProps {
  target: ReplyTarget | null;
  mode?: ReplyMode;
  content: string;
  anonymous: boolean;
  atUserIds: any[];
  forwardUserIds: any[];
  resource: OpinionResourcePayload;
  onContentChange: (value: string) => void;
  onAnonymousChange: (value: boolean) => void;
  onAtUsersChange: (ids: any[]) => void;
  onForwardUsersChange: (ids: any[]) => void;
  onResourceChange: (value: OpinionResourcePayload) => void;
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
  resource,
  onContentChange,
  onAnonymousChange,
  onAtUsersChange,
  onForwardUsersChange,
  onResourceChange,
  onSubmit,
  onClose,
}) => {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerMode, setPickerMode] = useState<'at' | 'forward'>('at');
  const open = Boolean(target);
  const title = mode === 'quote' ? '引用意见' : mode === 'forward' ? '转发意见' : '回复意见';

  const openPicker = (kind: 'at' | 'forward') => {
    setPickerMode(kind);
    setPickerOpen(true);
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
        <OpinionRichTextEditor
          height={180}
          value={content}
          onChange={onContentChange}
          resource={resource}
          onResourceChange={onResourceChange}
          placeholder="请输入交流内容"
        />
        <Space wrap style={{ marginTop: 8 }}>
          <Button size="small" icon={<TeamOutlined />} onClick={() => openPicker('at')}>
            @人员{atUserIds.length ? `（${atUserIds.length}）` : ''}
          </Button>
          <Button size="small" icon={<TeamOutlined />} onClick={() => openPicker('forward')}>
            转发给{forwardUserIds.length ? `（${forwardUserIds.length}）` : ''}
          </Button>
        </Space>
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
