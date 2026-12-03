import React, { useCallback, useEffect, useState } from 'react';
import {
  Button,
  Card,
  Col,
  DatePicker,
  Form,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
  message,
} from 'antd';
import { DeleteOutlined, PlusOutlined, SaveOutlined } from '@ant-design/icons';
import {
  numberApi,
  numberReservedApi,
  numberSeqApi,
  type OdocNumber,
  type OdocNumberReserved,
  type OdocNumberSeq,
} from '@/services/workflow';

const { Text } = Typography;

export interface NumberMaintenanceProps {
  /** 菜单入口指定的默认页签 */
  defaultTab?: 'start' | 'reserved';
}

type SeqRow = OdocNumberSeq & { _key?: string };

let rowSeq = 0;
const nextRowKey = () => `seq_${Date.now()}_${rowSeq++}`;

/**
 * 跨流程编号维护：起始编号 / 预留编号。
 *
 * 复用流程编号设置页的 T4/T5 接口，不引入第二套编号服务。
 * 可见范围沿用 numberApi.rules() 的「已启用规则」口径。
 */
const NumberMaintenance: React.FC<NumberMaintenanceProps> = ({ defaultTab = 'start' }) => {
  const [activeTab, setActiveTab] = useState<string>(defaultTab);
  const [rules, setRules] = useState<OdocNumber[]>([]);
  const [keyword, setKeyword] = useState('');
  const [ruleId, setRuleId] = useState<any>(undefined);
  const [seqRows, setSeqRows] = useState<SeqRow[]>([]);
  const [reservedRows, setReservedRows] = useState<OdocNumberReserved[]>([]);
  const [seqLoading, setSeqLoading] = useState(false);
  const [reservedLoading, setReservedLoading] = useState(false);
  const [reserveOpen, setReserveOpen] = useState(false);
  const [reservePreview, setReservePreview] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [permLevels, setPermLevels] = useState<Record<string, number>>({});
  const [form] = Form.useForm();

  useEffect(() => {
    setActiveTab(defaultTab || 'start');
  }, [defaultTab]);

  const loadRules = useCallback(async () => {
    try {
      const res: any = await numberApi.rules();
      const list = (res?.data as OdocNumber[]) || [];
      setRules(list);
      if (ruleId == null && list.length > 0) {
        setRuleId(list[0].id);
      }
    } catch (e: any) {
      message.error(e?.msg || '加载编号规则失败');
    }
    // ruleId 只做首次缺省选择，后续切换由用户控制
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadSeq = useCallback(async () => {
    if (ruleId == null) {
      setSeqRows([]);
      return;
    }
    setSeqLoading(true);
    try {
      const res: any = await numberSeqApi.list(ruleId, true);
      setSeqRows(((res?.data as OdocNumberSeq[]) || []).map((row) => ({
        ...row,
        _key: row.id || nextRowKey(),
      })));
    } catch (e: any) {
      message.error(e?.msg || '加载起始编号失败');
    } finally {
      setSeqLoading(false);
    }
  }, [ruleId]);

  const loadReserved = useCallback(async () => {
    if (ruleId == null) {
      setReservedRows([]);
      return;
    }
    setReservedLoading(true);
    try {
      const res: any = await numberReservedApi.list(ruleId, true);
      setReservedRows((res?.data as OdocNumberReserved[]) || []);
    } catch (e: any) {
      message.error(e?.msg || '加载预留编号失败');
    } finally {
      setReservedLoading(false);
    }
  }, [ruleId]);

  useEffect(() => {
    loadRules();
    numberApi.permission()
      .then((res: any) => setPermLevels((res?.data as Record<string, number>) || {}))
      .catch(() => setPermLevels({}));
  }, [loadRules]);

  useEffect(() => {
    loadSeq();
    loadReserved();
  }, [loadSeq, loadReserved]);

  const canEditStart = (permLevels['StartCode:Maintenance'] ?? -1) >= 1;
  const canEditReserved = (permLevels['ReservedCode:Maintenance'] ?? -1) >= 1;

  const filteredRules = rules.filter((rule) => {
    if (!keyword.trim()) return true;
    const text = `${rule.typeName || ''} ${rule.defIds || ''} ${rule.prefix || ''}`;
    return text.toLowerCase().includes(keyword.trim().toLowerCase());
  });

  const updateSeqRow = (key: string, patch: Partial<SeqRow>) => {
    setSeqRows((rows) => rows.map((row) => (row._key === key ? { ...row, ...patch } : row)));
  };

  const addSeqRow = () => {
    if (ruleId == null) {
      message.warning('请先选择编号规则');
      return;
    }
    setSeqRows((rows) => [
      ...rows,
      {
        _key: nextRowKey(),
        numberId: ruleId,
        year: undefined,
        month: undefined,
        day: undefined,
        serial: 1,
      },
    ]);
  };

  const saveSeq = async () => {
    if (ruleId == null) return;
    setSeqLoading(true);
    try {
      const payload = seqRows.map((row) => {
        const { _key, ...rest } = row;
        return { ...rest, numberId: ruleId };
      });
      await numberSeqApi.save(payload, true);
      message.success('起始编号已保存');
      await loadSeq();
    } catch (e: any) {
      message.error(e?.msg || '保存起始编号失败');
    } finally {
      setSeqLoading(false);
    }
  };

  const previewReserve = async () => {
    const values = await form.validateFields();
    if (ruleId == null) return;
    try {
      const res: any = await numberReservedApi.preview(
        ruleId,
        `${values.startSerial}-${values.endSerial}`,
      );
      setReservePreview((res?.data as string[]) || []);
    } catch (e: any) {
      message.error(e?.msg || '预览失败');
    }
  };

  const submitReserve = async () => {
    const values = await form.validateFields();
    if (ruleId == null) return;
    setSubmitting(true);
    try {
      const expire = values.expireTime
        ? values.expireTime.format('YYYY-MM-DD HH:mm:ss')
        : undefined;
      const res: any = await numberReservedApi.reserve(
        ruleId,
        values.startSerial,
        values.endSerial,
        expire,
        values.description,
        true,
      );
      message.success(`已预留 ${res?.data ?? 0} 个编号`);
      setReserveOpen(false);
      setReservePreview([]);
      form.resetFields();
      await loadReserved();
    } catch (e: any) {
      message.error(e?.msg || '预留失败');
    } finally {
      setSubmitting(false);
    }
  };

  const releaseReserve = async (id: any) => {
    try {
      await numberReservedApi.release(id, true);
      message.success('已释放预留编号');
      await loadReserved();
    } catch (e: any) {
      message.error(e?.msg || '释放失败');
    }
  };

  const seqColumns = [
    { title: '年', dataIndex: 'year', key: 'year', width: 90 },
    { title: '月', dataIndex: 'month', key: 'month', width: 80 },
    { title: '日', dataIndex: 'day', key: 'day', width: 80 },
    { title: '选择框值', dataIndex: 'fieldValue', key: 'fieldValue' },
    { title: '分部ID', dataIndex: 'subCompanyId', key: 'subCompanyId', width: 130 },
    { title: '部门ID', dataIndex: 'departmentId', key: 'departmentId', width: 130 },
    {
      title: '起始流水',
      dataIndex: 'serial',
      key: 'serial',
      width: 130,
      render: (value: any, row: SeqRow) => (
        <InputNumber
          min={1}
          value={value}
          onChange={(v) => updateSeqRow(String(row._key), { serial: Number(v || 1) })}
        />
      ),
    },
  ];

  const reservedColumns = [
    { title: '预留流水', dataIndex: 'serial', key: 'serial', width: 120 },
    { title: '说明', dataIndex: 'description', key: 'description' },
    {
      title: '状态',
      dataIndex: 'hasUsed',
      key: 'hasUsed',
      width: 100,
      render: (v: any) => (Number(v) === 1 ? <Tag color="orange">已占用</Tag> : <Tag color="green">可用</Tag>),
    },
    {
      title: '过期时间',
      dataIndex: 'expireTime',
      key: 'expireTime',
      render: (v: any) => (v ? v : <Text type="secondary">永久</Text>),
    },
    { title: '预留人', dataIndex: 'reservedBy', key: 'reservedBy', width: 120 },
    {
      title: '操作',
      key: 'action',
      width: 90,
      render: (_: any, row: OdocNumberReserved) => (
        <Button
          type="link"
          danger
          icon={<DeleteOutlined />}
          disabled={Number(row.hasUsed) === 1 || !canEditReserved}
          onClick={() => releaseReserve(row.id)}
        >
          释放
        </Button>
      ),
    },
  ];

  return (
    <div style={{ padding: 16 }}>
      <Row gutter={12}>
        <Col span={6}>
          <Card size="small" title="编号规则（流程）">
            <Input.Search
              allowClear
              placeholder="搜索规则名称 / 流程ID"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              style={{ marginBottom: 8 }}
            />
            <div style={{ maxHeight: 520, overflowY: 'auto' }}>
              {filteredRules.length === 0 ? (
                <Text type="secondary">暂无启用的编号规则</Text>
              ) : (
                filteredRules.map((rule) => (
                  <button
                    key={rule.id}
                    type="button"
                    onClick={() => setRuleId(rule.id)}
                    style={{
                      display: 'block',
                      width: '100%',
                      textAlign: 'left',
                      background: 'transparent',
                      padding: '8px 10px',
                      marginBottom: 6,
                      border: '1px solid var(--th-border, #f0f0f0)',
                      borderLeft: String(ruleId) === String(rule.id) ? '3px solid #1677ff' : '3px solid transparent',
                      borderRadius: 4,
                      cursor: 'pointer',
                    }}
                  >
                    <div>{rule.typeName || '未命名编号规则'}</div>
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      {rule.defIds ? `流程 ${rule.defIds}` : '全局规则'}
                    </Text>
                  </button>
                ))
              )}
            </div>
          </Card>
        </Col>
        <Col span={18}>
          <Card size="small">
            <Space style={{ marginBottom: 12 }} wrap>
              <Text strong>当前规则：</Text>
              <Select
                style={{ width: 320 }}
                value={ruleId}
                onChange={setRuleId}
                options={rules.map((rule) => ({
                  value: rule.id,
                  label: rule.typeName || `编号规则 ${rule.id}`,
                }))}
              />
            </Space>
            <Tabs
              activeKey={activeTab}
              onChange={setActiveTab}
              items={[
                {
                  key: 'start',
                  label: '起始编号维护',
                  children: (
                    <div>
                      <Space style={{ marginBottom: 10 }} wrap>
                        <Button type="primary" icon={<PlusOutlined />} disabled={!canEditStart} onClick={addSeqRow}>
                          新增维度行
                        </Button>
                        <Button icon={<SaveOutlined />} onClick={saveSeq} disabled={ruleId == null || !canEditStart}>
                          保存
                        </Button>
                        <Text type="secondary">起始流水按年/月/日、选择框、分部、部门维度独立计数。</Text>
                      </Space>
                      <Table
                        rowKey={(row: SeqRow) => String(row._key)}
                        size="small"
                        loading={seqLoading}
                        columns={seqColumns}
                        dataSource={seqRows}
                        pagination={false}
                      />
                    </div>
                  ),
                },
                {
                  key: 'reserved',
                  label: '预留编号维护',
                  children: (
                    <div>
                      <Space style={{ marginBottom: 10 }} wrap>
                        <Button
                          type="primary"
                          icon={<PlusOutlined />}
                          disabled={ruleId == null || !canEditReserved}
                          onClick={() => setReserveOpen(true)}
                        >
                          新增预留编号
                        </Button>
                        <Text type="secondary">取号时自动跳过可用预留号；已占用编号需先由表单侧归还。</Text>
                      </Space>
                      <Table
                        rowKey="id"
                        size="small"
                        loading={reservedLoading}
                        columns={reservedColumns}
                        dataSource={reservedRows}
                        pagination={false}
                      />
                    </div>
                  ),
                },
              ]}
            />
          </Card>
        </Col>
      </Row>

      <Modal
        title="新增预留编号"
        open={reserveOpen}
        onCancel={() => {
          setReserveOpen(false);
          setReservePreview([]);
          form.resetFields();
        }}
        onOk={submitReserve}
        confirmLoading={submitting}
        width={640}
      >
        <Form form={form} layout="vertical">
          <Space size={12} style={{ width: '100%' }}>
            <Form.Item
              label="起始流水"
              name="startSerial"
              rules={[{ required: true, message: '请输入起始流水' }]}
              style={{ flex: 1 }}
            >
              <InputNumber min={1} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item
              label="结束流水"
              name="endSerial"
              rules={[{ required: true, message: '请输入结束流水' }]}
              style={{ flex: 1 }}
            >
              <InputNumber min={1} style={{ width: '100%' }} />
            </Form.Item>
          </Space>
          <Form.Item label="说明" name="description">
            <Input placeholder="如：领导专用号段" />
          </Form.Item>
          <Form.Item label="过期时间" name="expireTime">
            <DatePicker showTime style={{ width: '100%' }} />
          </Form.Item>
          <Button onClick={previewReserve}>预览完整编号</Button>
          {reservePreview.length > 0 && (
            <div style={{ marginTop: 10 }}>
              <Text type="secondary">将预留以下编号：</Text>
              <div style={{ maxHeight: 160, overflowY: 'auto', marginTop: 6 }}>
                {reservePreview.map((number) => (
                  <Tag key={number} color="blue" style={{ marginBottom: 4 }}>
                    {number}
                  </Tag>
                ))}
              </div>
            </div>
          )}
        </Form>
      </Modal>
    </div>
  );
};

export default NumberMaintenance;
