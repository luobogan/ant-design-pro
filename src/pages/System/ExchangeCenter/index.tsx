import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Descriptions, Drawer, Input, Space, Table, Tabs, Tag, message } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import * as exchangeApi from '@/services/system/exchange';
import type { ExchangeAgreement, ExchangeLog, ExchangeRecord } from '@/services/system/exchange';

const AGREEMENT_STATUS: Record<number, { text: string; color: string }> = {
  0: { text: '草稿', color: 'default' },
  1: { text: '审批中', color: 'processing' },
  2: { text: '已生效', color: 'success' },
  3: { text: '已失效', color: 'error' },
};

const RECORD_STATUS: Record<number, { text: string; color: string }> = {
  0: { text: '草稿', color: 'default' },
  1: { text: '处理中', color: 'processing' },
  2: { text: '已投递', color: 'success' },
  3: { text: '已确认', color: 'success' },
  4: { text: '已拒绝', color: 'error' },
  5: { text: '已撤回', color: 'default' },
  6: { text: '失败', color: 'error' },
};

const statusTag = (status: number | undefined, map: Record<number, { text: string; color: string }>) => {
  const s = map[status ?? -1] || { text: String(status ?? '-'), color: 'default' };
  return <Tag color={s.color}>{s.text}</Tag>;
};

/** 跨租户交换中心：查看交换协议、交换记录、审计日志与全链路追踪。 */
const ExchangeCenter: React.FC = () => {
  const [agreements, setAgreements] = useState<ExchangeAgreement[]>([]);
  const [records, setRecords] = useState<ExchangeRecord[]>([]);
  const [loadingA, setLoadingA] = useState(false);
  const [loadingR, setLoadingR] = useState(false);

  const [targetTenant, setTargetTenant] = useState<string>();
  const [recordTenant, setRecordTenant] = useState<string>();
  const [recordStatus, setRecordStatus] = useState<number>();

  const [logOpen, setLogOpen] = useState(false);
  const [logRecord, setLogRecord] = useState<ExchangeRecord | null>(null);
  const [logs, setLogs] = useState<ExchangeLog[]>([]);
  const [logLoading, setLogLoading] = useState(false);

  const [traceId, setTraceId] = useState('');
  const [traceRows, setTraceRows] = useState<Record<string, any>[]>([]);
  const [traceSearched, setTraceSearched] = useState(false);

  const loadAgreements = useCallback(async () => {
    setLoadingA(true);
    try {
      setAgreements(await exchangeApi.listAgreements(targetTenant ? { targetTenant } : undefined));
    } catch (e: any) {
      message.error(e?.msg || '加载协议失败');
    } finally {
      setLoadingA(false);
    }
  }, [targetTenant]);

  const loadRecords = useCallback(async () => {
    setLoadingR(true);
    try {
      const params: any = {};
      if (recordTenant) params.tenant = recordTenant;
      if (recordStatus !== undefined) params.status = recordStatus;
      setRecords(await exchangeApi.listRecords(params));
    } catch (e: any) {
      message.error(e?.msg || '加载记录失败');
    } finally {
      setLoadingR(false);
    }
  }, [recordTenant, recordStatus]);

  useEffect(() => { loadAgreements(); }, [loadAgreements]);
  useEffect(() => { loadRecords(); }, [loadRecords]);

  const openLogs = async (record: ExchangeRecord) => {
    setLogRecord(record);
    setLogOpen(true);
    setLogLoading(true);
    try {
      setLogs(await exchangeApi.listLogs(record.id!));
    } catch (e: any) {
      message.error(e?.msg || '加载审计日志失败');
    } finally {
      setLogLoading(false);
    }
  };

  const doTrace = async () => {
    if (!traceId.trim()) { message.warning('请输入 traceId'); return; }
    setTraceSearched(true);
    try {
      setTraceRows(await exchangeApi.trace(traceId.trim()));
    } catch (e: any) {
      message.error(e?.msg || '查询链路失败');
    }
  };

  const agreementColumns: ColumnType<ExchangeAgreement>[] = [
    { title: '协议编号', dataIndex: 'agreementNo', key: 'agreementNo', width: 170 },
    { title: '源租户', dataIndex: 'sourceTenant', key: 'sourceTenant', width: 100 },
    { title: '目标租户', dataIndex: 'targetTenant', key: 'targetTenant', width: 100 },
    { title: '资源类型', dataIndex: 'resourceType', key: 'resourceType', width: 100 },
    { title: '方向', dataIndex: 'direction', key: 'direction', width: 80 },
    { title: '状态', dataIndex: 'status', key: 'status', width: 90, render: (v: number) => statusTag(v, AGREEMENT_STATUS) },
    { title: '幂等键', dataIndex: 'idempotentKey', key: 'idempotentKey', width: 180, ellipsis: true },
    { title: '备注', dataIndex: 'remark', key: 'remark', width: 140, ellipsis: true },
    { title: '创建时间', dataIndex: 'createTime', key: 'createTime', width: 170 },
  ];

  const recordColumns: ColumnType<ExchangeRecord>[] = [
    { title: 'ID', dataIndex: 'id', key: 'id', width: 150 },
    { title: '协议ID', dataIndex: 'agreementId', key: 'agreementId', width: 150 },
    { title: '源租户', dataIndex: 'sourceTenant', key: 'sourceTenant', width: 100 },
    { title: '目标租户', dataIndex: 'targetTenant', key: 'targetTenant', width: 100 },
    { title: '动作', dataIndex: 'action', key: 'action', width: 90 },
    { title: '状态', dataIndex: 'status', key: 'status', width: 90, render: (v: number) => statusTag(v, RECORD_STATUS) },
    { title: 'traceId', dataIndex: 'traceId', key: 'traceId', width: 180, ellipsis: true },
    { title: '错误信息', dataIndex: 'errorMsg', key: 'errorMsg', width: 140, ellipsis: true },
    { title: '创建时间', dataIndex: 'createTime', key: 'createTime', width: 170 },
    {
      title: '操作', key: 'op', width: 90, fixed: 'right',
      render: (_, r) => <Button type="link" size="small" onClick={() => openLogs(r)}>审计日志</Button>,
    },
  ];

  const logColumns: ColumnType<ExchangeLog>[] = [
    { title: '步骤', dataIndex: 'step', key: 'step', width: 100 },
    { title: '状态流转', key: 'flow', width: 120, render: (_, r) => `${r.fromStatus ?? '-'} → ${r.toStatus ?? '-'}` },
    { title: '操作人', dataIndex: 'operatorId', key: 'operatorId', width: 100 },
    { title: '操作类型', dataIndex: 'operatorType', key: 'operatorType', width: 110 },
    { title: '来源', dataIndex: 'source', key: 'source', width: 120, ellipsis: true },
    { title: '详情', dataIndex: 'detail', key: 'detail', ellipsis: true },
    { title: '时间', dataIndex: 'createTime', key: 'createTime', width: 170 },
  ];

  const traceColumns: ColumnType<Record<string, any>>[] = [
    { title: '步骤', dataIndex: 'step', key: 'step', width: 110 },
    { title: '状态流转', key: 'flow', width: 120, render: (_, r) => `${r.from_status ?? '-'} → ${r.to_status ?? '-'}` },
    { title: '操作人', dataIndex: 'operator_id', key: 'operator_id', width: 100 },
    { title: '操作类型', dataIndex: 'operator_type', key: 'operator_type', width: 110 },
    { title: '来源', dataIndex: 'source', key: 'source', width: 120, ellipsis: true },
    { title: '时间', dataIndex: 'create_time', key: 'create_time', width: 170 },
  ];

  return (
    <div style={{ padding: 16 }}>
      <Alert
        type="info"
        showIcon
        title="跨租户交换中心"
        description="查看跨租户交换协议、记录与审计链路。数据来自 blade-exchange 接口；000000 数据落在平台库。"
        style={{ marginBottom: 16 }}
      />
      <Tabs
        items={[
          {
            key: 'agreements',
            label: '交换协议',
            children: (
              <>
                <Space style={{ marginBottom: 12 }}>
                  <Input
                    allowClear placeholder="按目标租户过滤"
                    value={targetTenant} onChange={(e) => setTargetTenant(e.target.value)}
                    onPressEnter={loadAgreements} style={{ width: 200 }}
                  />
                  <Button icon={<ReloadOutlined />} onClick={loadAgreements}>刷新</Button>
                </Space>
                <Table rowKey="id" columns={agreementColumns} dataSource={agreements}
                  loading={loadingA} size="small" scroll={{ x: 1300 }}
                  pagination={{ pageSize: 20, showSizeChanger: true }} />
              </>
            ),
          },
          {
            key: 'records',
            label: '交换记录',
            children: (
              <>
                <Space style={{ marginBottom: 12 }}>
                  <Input
                    allowClear placeholder="按租户过滤"
                    value={recordTenant} onChange={(e) => setRecordTenant(e.target.value)}
                    onPressEnter={loadRecords} style={{ width: 180 }}
                  />
                  <Input
                    allowClear placeholder="状态(0草稿/1处理中/2已投递/3已确认)"
                    value={recordStatus === undefined ? '' : String(recordStatus)}
                    onChange={(e) => setRecordStatus(e.target.value === '' ? undefined : Number(e.target.value))}
                    onPressEnter={loadRecords} style={{ width: 280 }}
                  />
                  <Button icon={<ReloadOutlined />} onClick={loadRecords}>刷新</Button>
                </Space>
                <Table rowKey="id" columns={recordColumns} dataSource={records}
                  loading={loadingR} size="small" scroll={{ x: 1400 }}
                  pagination={{ pageSize: 20, showSizeChanger: true }} />
              </>
            ),
          },
          {
            key: 'trace',
            label: '审计追踪',
            children: (
              <>
                <Space style={{ marginBottom: 12 }}>
                  <Input
                    allowClear placeholder="输入 traceId 查询全链路"
                    value={traceId} onChange={(e) => setTraceId(e.target.value)}
                    onPressEnter={doTrace} style={{ width: 360 }}
                  />
                  <Button type="primary" icon={<SearchOutlined />} onClick={doTrace}>查询</Button>
                </Space>
                {traceSearched && traceRows.length === 0 && <Alert type="warning" showIcon message="未查询到该 traceId 的链路记录" style={{ marginBottom: 12 }} />}
                <Table rowKey="step" columns={traceColumns} dataSource={traceRows}
                  size="small" scroll={{ x: 900 }} pagination={false} />
              </>
            ),
          },
        ]}
      />

      <Drawer
        title={`审计日志 - 记录 ${logRecord?.id || ''}`}
        size={720}
        open={logOpen}
        onClose={() => setLogOpen(false)}
      >
        {logRecord && (
          <Descriptions size="small" column={2} bordered style={{ marginBottom: 16 }}>
            <Descriptions.Item label="协议ID">{logRecord.agreementId}</Descriptions.Item>
            <Descriptions.Item label="动作">{logRecord.action}</Descriptions.Item>
            <Descriptions.Item label="源→目标">{logRecord.sourceTenant} → {logRecord.targetTenant}</Descriptions.Item>
            <Descriptions.Item label="状态">{statusTag(logRecord.status, RECORD_STATUS)}</Descriptions.Item>
            <Descriptions.Item label="traceId" span={2}>{logRecord.traceId}</Descriptions.Item>
            <Descriptions.Item label="ID映射" span={2}>{logRecord.idMapping}</Descriptions.Item>
            <Descriptions.Item label="错误信息" span={2}>{logRecord.errorMsg || '-'}</Descriptions.Item>
          </Descriptions>
        )}
        <Table rowKey="id" columns={logColumns} dataSource={logs}
          loading={logLoading} size="small" scroll={{ x: 700 }} pagination={false} />
      </Drawer>
    </div>
  );
};

export default ExchangeCenter;
