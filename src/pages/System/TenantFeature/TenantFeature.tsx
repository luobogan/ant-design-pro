import React, { useEffect, useState } from 'react';
import { PageContainer } from '@ant-design/pro-components';
import { Button, Form, Input, InputNumber, message, Modal, Space, Table, Tag } from 'antd';
import { PlusOutlined, EditOutlined, RollbackOutlined } from '@ant-design/icons';
import { getTenantId } from '@/utils/authority';
import {
  getFeatureValue,
  setFeatureValue,

} from '@/services/system/tenant';

interface FeatureRow {
  key: string;
  value?: string;
  note: string;
}

/**
 * 租户级功能配置管理（T3-4）+ 模板订阅入口（T2-3）。
 * 路由由 blade_menu 驱动；本页作为组件型页面提供。
 */
const TenantFeature: React.FC = () => {
  const [form] = Form.useForm();
  const [modalOpen, setModalOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [rows, setRows] = useState<FeatureRow[]>([
    { key: 'captcha_mode', note: '登录验证码开关（true/false）' },
  ]);
  const [rollbackForm] = Form.useForm();
  const [rollbackOpen, setRollbackOpen] = useState(false);

  const refreshFeature = async () => {
    setLoading(true);
    try {
      const tenant = getTenantId() || '000000';
      const next = await Promise.all(
        rows.map(async (r) => {
          const v = await getFeatureValue(r.key, tenant, '').catch(() => '');
          return { ...r, value: v?.data ?? v ?? '' };
        }),
      );
      setRows(next);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { refreshFeature(); }, []);

  const onSave = async (values: any) => {
    try {
      await setFeatureValue(values.key, values.value, getTenantId() || '000000', values.grayRatio);
      message.success('配置已保存（版本+1，审计已记录）');
      setModalOpen(false);
      form.resetFields();
      refreshFeature();
    } catch (e: any) {
      message.error(`保存失败：${e?.message || '未知错误'}`);
    }
  };

  const columns = [
    { title: '配置键', dataIndex: 'key', key: 'key' },
    { title: '当前值', dataIndex: 'value', key: 'value', render: (v: string) => v ? <Tag color="blue">{v}</Tag> : <Tag>未配置</Tag> },
    { title: '说明', dataIndex: 'note', key: 'note' },
    {
      title: '操作', key: 'op',
      render: (_: any, r: FeatureRow) => (
        <Space>
          <Button size="small" icon={<EditOutlined />} onClick={() => {
            form.setFieldsValue({ key: r.key, value: r.value, grayRatio: 100 });
            setModalOpen(true);
          }}>编辑</Button>
          <Button size="small" icon={<RollbackOutlined />} onClick={() => {
            rollbackForm.setFieldsValue({ key: r.key, version: 1 });
            setRollbackOpen(true);
          }}>回滚</Button>
        </Space>
      ),
    },
  ];

  return (
    <PageContainer title="租户功能配置" subTitle="版本化/灰度/回滚的租户级配置；模板订阅由产品包页管理">
      <Button type="primary" icon={<PlusOutlined />} onClick={() => setModalOpen(true)}>新增配置</Button>
      <Table rowKey="key" columns={columns} dataSource={rows} loading={loading} pagination={false} style={{ marginTop: 16 }} />

      <Modal title="编辑租户配置" open={modalOpen} onCancel={() => setModalOpen(false)} onOk={() => form.submit()}>
        <Form form={form} layout="vertical" onFinish={onSave}>
          <Form.Item name="key" label="配置键" rules={[{ required: true }]}><Input placeholder="如 captcha_mode" /></Form.Item>
          <Form.Item name="value" label="配置值" rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="grayRatio" label="灰度比例(0-100)"><InputNumber min={0} max={100} /></Form.Item>
        </Form>
      </Modal>

      <Modal title="回滚到指定版本" open={rollbackOpen} onCancel={() => setRollbackOpen(false)} onOk={() => setRollbackOpen(false)}>
        <Form form={rollbackForm} layout="vertical">
          <Form.Item name="key" label="配置键"><Input readOnly /></Form.Item>
          <Form.Item name="version" label="目标版本"><InputNumber min={1} /></Form.Item>
        </Form>
      </Modal>
    </PageContainer>
  );
};

export default TenantFeature;
