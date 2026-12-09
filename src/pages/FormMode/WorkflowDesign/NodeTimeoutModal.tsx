import React, { useEffect, useState } from 'react';
import {
  Button,
  Checkbox,
  Divider,
  Empty,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Switch,
  message,
} from 'antd';
import { DeleteOutlined, LinkOutlined, PlusOutlined } from '@ant-design/icons';
import { WfNodeTimeout } from '@/services/workflow';
import { getActiveModeler } from './bpmnModelerHolder';
import { getWfNodeExt, setWfNodeExt, WfTimeout } from './bpmnExtension';

const { Option } = Select;

const START_TYPES = [
  { label: '节点到达（收到待办）', value: 1 },
  { label: '表单时间字段', value: 2 },
];
const END_TYPES = [
  { label: '相对时长（起算+时长）', value: 1 },
  { label: '固定时刻（每日 HH:mm）', value: 2 },
  { label: '表单时间字段', value: 3 },
];
const ACTION_WAYS = [
  { label: '自动通过', value: 'autoApprove' },
  { label: '流转（同自动通过语义）', value: 'forward' },
  { label: '指定操作者', value: 'assign' },
  { label: '提醒', value: 'remind' },
];
const REMIND_TYPES = [
  { label: '流程提醒', value: 'sys' },
  { label: '短信', value: 'ml' },
  { label: '邮件', value: 'sm' },
];

export interface NodeTimeoutModalProps {
  open: boolean;
  /** 目标节点 key（bpmn-js 元素 id，即 wf_process_node.node_key） */
  nodeKey?: string;
  nodeName?: string;
  onClose: () => void;
}

const emptyRule = (): WfNodeTimeout => ({
  enabled: 1,
  startType: 1,
  endType: 1,
  durationMin: 60,
  actionWay: 'autoApprove',
  remindBeforeOperator: 0,
  seq: 0,
});

/** BPMN 扩展里的字符串型超时规则 → 表单用的混合类型规则 */
const fromExt = (t: WfTimeout): WfNodeTimeout => ({
  enabled: t.enabled === '0' ? 0 : 1,
  startType: Number(t.startType ?? 1),
  startField: t.startField,
  endType: Number(t.endType ?? 1),
  durationMin: t.durationMin ? Number(t.durationMin) : undefined,
  endFixedTime: t.endFixedTime,
  endField: t.endField,
  actionWay: t.actionWay || 'autoApprove',
  opinion: t.opinion,
  operatorIds: t.operatorIds,
  remindTypes: t.remindTypes,
  remindBeforeOperator: t.remindBeforeOperator === '1' ? 1 : 0,
  remindPersons: t.remindPersons,
  seq: t.seq ? Number(t.seq) : 0,
});

/** 表单规则 → BPMN 扩展里的字符串型超时规则 */
const toExt = (r: WfNodeTimeout): WfTimeout => ({
  enabled: String(r.enabled ?? 1),
  startType: String(r.startType ?? 1),
  startField: r.startField,
  endType: String(r.endType ?? 1),
  durationMin: r.durationMin != null ? String(r.durationMin) : undefined,
  endFixedTime: r.endFixedTime,
  endField: r.endField,
  actionWay: r.actionWay,
  opinion: r.opinion,
  operatorIds: r.operatorIds,
  remindTypes: r.remindTypes,
  remindBeforeOperator: String(r.remindBeforeOperator ?? 0),
  remindPersons: r.remindPersons,
  seq: String(r.seq ?? 0),
});

/**
 * 节点超时规则编辑器（按节点信息「超时设置」）。
 *
 * 路线 B：直接读写 BPMN 元素的 `wf:` 扩展（getWfNodeExt/setWfNodeExt），
 * 不再调用 wf_node_timeout 细粒度接口。保存即覆盖该节点扩展里的全部超时规则；
 * 画布自动保存（commandStack.changed）会把扩展随 BPMN 落库并由 saveBpmn 回写 wf_*（过渡期）。
 */
const NodeTimeoutModal: React.FC<NodeTimeoutModalProps> = ({ open, nodeKey, nodeName, onClose }) => {
  const [rules, setRules] = useState<WfNodeTimeout[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  /** 同步到其它节点（复用操作者同步范式：纯前端写目标节点 BPMN 扩展，画布自动保存落库） */
  const [syncOpen, setSyncOpen] = useState(false);
  const [nodeOptions, setNodeOptions] = useState<{ value: string; label: string }[]>([]);
  const [targetKeys, setTargetKeys] = useState<string[]>([]);
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    if (!open || !nodeKey) return;
    const modeler = getActiveModeler();
    const element = modeler?.get('elementRegistry')?.get(nodeKey);
    if (!element) {
      setRules([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const ext = getWfNodeExt(element);
      setRules((ext?.timeout ?? []).map(fromExt));
    } catch {
      setRules([]);
    } finally {
      setLoading(false);
    }
  }, [open, nodeKey]);

  const update = (idx: number, patch: Partial<WfNodeTimeout>) =>
    setRules((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));

  /** 当前编辑态 → BPMN 扩展载荷（onSave 与 handleSync 共用，保证同源） */
  const buildPayload = () => rules
    .filter((r) => r.actionWay)
    .map((r, i) => ({ ...toExt(r), seq: String(i) }));

  const openSync = () => {
    const reg = getActiveModeler()?.get('elementRegistry');
    const nodes = reg?.filter((el: any) => el.type === 'bpmn:UserTask') || [];
    setNodeOptions(nodes
      .filter((n: any) => n.id !== nodeKey)
      .map((n: any) => ({ value: n.id, label: n.businessObject?.name || n.id })));
    setTargetKeys([]);
    setSyncOpen(true);
  };

  const handleSync = async () => {
    if (!targetKeys.length) {
      message.warning('请选择要同步到的节点');
      return;
    }
    const modeler = getActiveModeler();
    const reg = modeler?.get('elementRegistry');
    if (!modeler || !reg) {
      message.error('画布未就绪，无法同步');
      return;
    }
    const payload = buildPayload();
    setSyncing(true);
    try {
      let count = 0;
      for (const tk of targetKeys) {
        const el = reg.get(tk);
        if (!el) continue;
        const ext = getWfNodeExt(el) || {};
        setWfNodeExt(modeler, el, { ...ext, timeout: payload });
        count++;
      }
      message.success(`超时规则已同步到 ${count} 个节点（画布自动保存后生效）`);
      setSyncOpen(false);
    } catch (e: any) {
      message.error(e?.message || '同步失败');
    } finally {
      setSyncing(false);
    }
  };

  const onSave = async () => {
    if (!nodeKey) return;
    const modeler = getActiveModeler();
    const element = modeler?.get('elementRegistry')?.get(nodeKey);
    if (!element) {
      message.error('画布未就绪，无法保存');
      return;
    }
    const payload = buildPayload();
    setSaving(true);
    try {
      const ext = getWfNodeExt(element) || {};
      setWfNodeExt(modeler, element, { ...ext, timeout: payload });
      message.success('超时规则已保存到流程定义');
      onClose();
    } catch (e: any) {
      message.error(e?.message || '保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
    <Modal
      title={`超时设置 · ${nodeName || nodeKey || ''}`}
      open={open}
      width={760}
      onCancel={onClose}
      onOk={onSave}
      confirmLoading={saving}
      okText="保存"
      destroyOnHidden
      footer={
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <Button icon={<LinkOutlined />} onClick={openSync}>同步到其它节点</Button>
          <Space>
            <Button onClick={onClose}>取消</Button>
            <Button type="primary" loading={saving} onClick={onSave}>保存</Button>
          </Space>
        </div>
      }
    >
      {loading ? (
        <Empty description="加载中…" />
      ) : (
        <div>
          {rules.length === 0 && <Empty description="暂无超时规则" />}
          {rules.map((r, idx) => (
            <div
              key={idx}
              style={{ border: '1px solid var(--th-border, #eee)', borderRadius: 6, padding: 12, marginBottom: 12 }}
            >
              <Space wrap size={12}>
                <span>启用</span>
                <Switch
                  checked={r.enabled !== 0}
                  onChange={(v) => update(idx, { enabled: v ? 1 : 0 })}
                />
                <span>起算</span>
                <Select
                  value={r.startType ?? 1}
                  style={{ width: 170 }}
                  onChange={(v) => update(idx, { startType: v })}
                >
                  {START_TYPES.map((o) => (
                    <Option key={o.value} value={o.value}>
                      {o.label}
                    </Option>
                  ))}
                </Select>
                {r.startType === 2 && (
                  <Input
                    placeholder="表单字段名"
                    style={{ width: 140 }}
                    value={r.startField}
                    onChange={(e) => update(idx, { startField: e.target.value })}
                  />
                )}
                <span>截止</span>
                <Select
                  value={r.endType ?? 1}
                  style={{ width: 180 }}
                  onChange={(v) => update(idx, { endType: v })}
                >
                  {END_TYPES.map((o) => (
                    <Option key={o.value} value={o.value}>
                      {o.label}
                    </Option>
                  ))}
                </Select>
                {r.endType === 1 && (
                  <InputNumber
                    min={1}
                    placeholder="分钟"
                    style={{ width: 100 }}
                    value={r.durationMin}
                    onChange={(v) => update(idx, { durationMin: v ?? undefined })}
                  />
                )}
                {r.endType === 2 && (
                  <Input
                    placeholder="HH:mm"
                    style={{ width: 100 }}
                    value={r.endFixedTime}
                    onChange={(e) => update(idx, { endFixedTime: e.target.value })}
                  />
                )}
                {r.endType === 3 && (
                  <Input
                    placeholder="表单字段名"
                    style={{ width: 140 }}
                    value={r.endField}
                    onChange={(e) => update(idx, { endField: e.target.value })}
                  />
                )}
              </Space>
              <Divider style={{ margin: '10px 0' }} />
              <Space wrap size={12}>
                <span>动作</span>
                <Select
                  value={r.actionWay || 'autoApprove'}
                  style={{ width: 180 }}
                  onChange={(v) => update(idx, { actionWay: v })}
                >
                  {ACTION_WAYS.map((o) => (
                    <Option key={o.value} value={o.value}>
                      {o.label}
                    </Option>
                  ))}
                </Select>
                {r.actionWay === 'assign' && (
                  <Input
                    placeholder="指定操作者（人力资源ID，逗号分隔）"
                    style={{ width: 240 }}
                    value={r.operatorIds}
                    onChange={(e) => update(idx, { operatorIds: e.target.value })}
                  />
                )}
                <Input
                  placeholder="动作意见"
                  style={{ width: 200 }}
                  value={r.opinion}
                  onChange={(e) => update(idx, { opinion: e.target.value })}
                />
              </Space>
              <Divider style={{ margin: '10px 0' }} />
              <Space wrap size={12}>
                <span>提醒方式</span>
                <Checkbox.Group
                  options={REMIND_TYPES}
                  value={(r.remindTypes || '').split(',').filter(Boolean)}
                  onChange={(vals) => update(idx, { remindTypes: vals.join(',') })}
                />
                <span>提醒对象·处理人本人</span>
                <Switch
                  checked={r.remindBeforeOperator === 1}
                  onChange={(v) => update(idx, { remindBeforeOperator: v ? 1 : 0 })}
                />
                <Input
                  placeholder="指定提醒人（人力资源ID，逗号分隔）"
                  style={{ width: 220 }}
                  value={r.remindPersons}
                  onChange={(e) => update(idx, { remindPersons: e.target.value })}
                />
              </Space>
              <div style={{ textAlign: 'right', marginTop: 8 }}>
                <Button
                  danger
                  size="small"
                  icon={<DeleteOutlined />}
                  onClick={() => setRules((prev) => prev.filter((_, i) => i !== idx))}
                >
                  删除规则
                </Button>
              </div>
            </div>
          ))}
          <Button
            type="dashed"
            icon={<PlusOutlined />}
            block
            onClick={() => setRules((prev) => [...prev, emptyRule()])}
          >
            添加超时规则
          </Button>
        </div>
      )}
    </Modal>

    <Modal
      title="同步超时规则到其它节点"
      open={syncOpen}
      onCancel={() => setSyncOpen(false)}
      onOk={handleSync}
      okText="同 步"
      confirmLoading={syncing}
      width={520}
      destroyOnHidden
    >
      <div style={{ marginBottom: 8, color: 'var(--th-text-secondary, #666)', fontSize: 12 }}>
        将当前编辑的 {rules.filter((r) => r.actionWay).length} 条超时规则覆盖写入所选节点（画布自动保存后生效）。
      </div>
      <Select
        mode="multiple"
        style={{ width: '100%' }}
        placeholder="选择要同步到的节点"
        value={targetKeys}
        onChange={setTargetKeys}
        options={nodeOptions}
        maxTagCount="responsive"
      />
    </Modal>
    </>
  );
};

export default NodeTimeoutModal;
