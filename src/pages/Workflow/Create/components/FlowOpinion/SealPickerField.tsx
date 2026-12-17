import React, { forwardRef, useEffect, useImperativeHandle, useState } from 'react';
import { Button, Modal, Space, Table, Tag, message } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { SafetyCertificateOutlined } from '@ant-design/icons';
import { OdocDocField } from '@/components/FormMode/OdocDocPicker';
import { sealApi, type OdocSeal } from '@/services/workflow';

export interface SealPickerFieldHandle {
  open: () => void;
}

interface SealPickerFieldProps {
  value?: number | string;
  docIds?: (number | string)[];
  onChange: (value?: number | string, sealImg?: string) => void;
}

const sealStatusLabel: Record<number, string> = { 0: '已签', 1: '已验', 2: '已撤销' };

const SealPickerField = forwardRef<SealPickerFieldHandle, SealPickerFieldProps>(({ value, docIds = [], onChange }, ref) => {
  const [open, setOpen] = useState(false);
  const [docId, setDocId] = useState(String(docIds[0] || ''));
  const [seals, setSeals] = useState<OdocSeal[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => { if (!docId && docIds.length) setDocId(String(docIds[0])); }, [docIds, docId]);

  const load = async () => {
    if (!docId) {
      setSeals([]);
      return;
    }
    setLoading(true);
    try {
      const res: any = await sealApi.list(docId);
      setSeals(res?.data || []);
    } catch (error: any) {
      message.error(error?.message || '加载签章失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { if (open) load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [open, docId]);

  const columns: ColumnsType<OdocSeal> = [
    { title: '签章ID', dataIndex: 'id', key: 'id' },
    { title: '厂商', dataIndex: 'vendor', key: 'vendor' },
    { title: '状态', dataIndex: 'status', key: 'status', render: (v) => sealStatusLabel[Number(v)] || String(v ?? '') },
    {
      title: '操作',
      key: 'action',
      render: (_, record) => (
        <Button
          type="link"
          size="small"
          onClick={() => {
            onChange(record.id, record.sealImg || record.vendorSealId);
            setOpen(false);
          }}
        >
          选择
        </Button>
      ),
    },
  ];

  useImperativeHandle(ref, () => ({ open: () => setOpen(true) }));

  return (
    <>
      <Space wrap size={4}>
        <Button size="small" icon={<SafetyCertificateOutlined />} onClick={() => setOpen(true)}>电子签章</Button>
        {value ? <Tag closable onClose={() => onChange(undefined)}>签章 {String(value).slice(-6)}</Tag> : null}
      </Space>
      <Modal open={open} title="选择电子签章" width={720} onCancel={() => setOpen(false)} footer={null} destroyOnHidden>
        <OdocDocField
          value={docId}
          onChange={(v: any) => setDocId(String(v || '').split(',')[0] || '')}
          placeholder="先选择已关联文档"
        />
        <div style={{ marginTop: 8 }}>
          <Table rowKey="id" size="small" loading={loading} columns={columns} dataSource={seals} pagination={false} />
        </div>
      </Modal>
    </>
  );
});

SealPickerField.displayName = 'SealPickerField';

export default React.memo(SealPickerField);
