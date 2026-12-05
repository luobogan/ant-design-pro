import React, { useEffect, useMemo, useState } from 'react';
import { Button, Card, Descriptions, Divider, Input, message, Space, Switch, Tag } from 'antd';
import { WfNodeLink, WfProcessNode } from '@/services/workflow';
import { FormFieldBrief, LinkChange } from './LinkInfoPanel';
import { isDefaultCapableGateway, useLinkActions } from './useLinkActions';
import { getActiveModeler } from './bpmnModelerHolder';
import { findSequenceFlow, getWfLinkExt, setWfLinkExt } from './bpmnExtension';

export interface LinkDetailProps {
  defId: any;
  nodes: WfProcessNode[];
  links: WfNodeLink[];
  /** 画布上选中的那条出口（点连线同步进来） */
  selectedLink?: { from: string; to: string };
  formFields: FormFieldBrief[];
  /** 出口属性写库成功后通知父级，就地更新 links */
  onPatch?: (linkId: number, patch: Partial<WfNodeLink>) => void;
  /** 出口变更后回调（用于刷新 links 并同步画布连线） */
  onChanged?: (change?: LinkChange) => void;
  /** 点「定位」→ 把画布居中高亮到该连线 */
  onLocate?: (from: string, to: string) => void;
}

/**
 * 画布右侧「出口信息」详情卡（按点连线后的出口属性面板）。
 *
 * 与 `LinkInfoPanel` 的「当前出口」卡片同源：只渲染单条出口的详情 + 流转条件编辑，
 * 供「图形编辑」页签右侧栏在选中连线时即改即存，无需切换到「出口信息」页签。
 * 「流转条件弹窗 / 删除确认」复用 `useLinkActions`，与出口信息表格行内操作同一份实现。
 */
const LinkDetail: React.FC<LinkDetailProps> = ({
  defId,
  nodes,
  links,
  selectedLink,
  formFields,
  onPatch,
  onChanged,
  onLocate,
}) => {
  // 与 LinkInfoPanel 一致：网关（nodeType=7）由引擎自动流转、没有操作者/表单，
  // 不参与「模拟运行」测试闸门；若计入会导致 allTested 恒为 false，出口条件永远无法编辑。
  const testableNodes = nodes.filter((n) => Number(n.nodeType) !== 7);
  const allTested = testableNodes.length > 0 && testableNodes.every((n) => n.testStatus === 1);
  const locked = !allTested;

  const { openCond, confirmDelete, modal, toggleDefault } = useLinkActions(defId, nodes, formFields, {
    onPatch,
    onChanged,
    locked,
  });

  const nodeName = (key?: string) =>
    nodes.find((n) => n.nodeKey === key)?.nodeName || key || '-';

  const linkName = (l: WfNodeLink) =>
    l.toNodeKey ? `${nodeName(l.fromNodeKey)} 至 ${nodeName(l.toNodeKey)}` : '待选择目标节点';

  /** 画布上当前选中的那条出口 */
  const currentLink = useMemo(
    () =>
      selectedLink
        ? links.find(
            (l) =>
              String(l.fromNodeKey) === selectedLink.from && String(l.toNodeKey) === selectedLink.to,
          )
        : undefined,
    [links, selectedLink],
  );

  const [extra, setExtra] = useState('');
  const [more, setMore] = useState({ linkName: '', numberRule: '', tip: '', exportCondition: '' });
  const [saving, setSaving] = useState(false);
  // 路线 B：附加操作与 MoreMenu 字段优先读 BPMN `wf:link` 扩展；画布未就绪时回退列表行
  useEffect(() => {
    const flow = selectedLink
      ? findSequenceFlow(getActiveModeler(), selectedLink.from, selectedLink.to)
      : undefined;
    const ext = flow ? getWfLinkExt(flow) : undefined;
    setExtra(ext?.extraOperations ?? currentLink?.extraOperations ?? '');
    setMore({
      linkName: ext?.linkName ?? currentLink?.linkName ?? '',
      numberRule: ext?.numberRule ?? currentLink?.numberRule ?? '',
      tip: ext?.tip ?? currentLink?.tip ?? '',
      exportCondition: ext?.exportCondition ?? currentLink?.exportCondition ?? '',
    });
  }, [currentLink, selectedLink]);

  if (!currentLink) return null;

  /** 保存出口级附加操作脚本 */
  const saveExtra = async () => {
    if (!selectedLink) return;
    const modeler = getActiveModeler();
    const flow = findSequenceFlow(modeler, selectedLink.from, selectedLink.to);
    if (!flow) {
      message.error('画布上未找到该连线，无法保存');
      return;
    }
    setSaving(true);
    try {
      // 路线 B：附加操作写 BPMN `wf:link/wf:extraOperations`，由画布自动保存落库
      const ext = getWfLinkExt(flow) || {};
      setWfLinkExt(modeler, flow, { ...ext, ...more, extraOperations: extra });
      if (currentLink?.id != null) {
        onPatch?.(currentLink.id, { ...more, extraOperations: extra });
      }
      message.success('出口属性已保存（已写入 BPMN 扩展）');
    } catch {
      message.error('保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Card
        size="small"
        style={{ borderColor: 'var(--th-primary-border, #91caff)', background: 'var(--th-primary-bg, #f0f7ff)' }}
        title={<span>当前出口：{linkName(currentLink)}</span>}
        extra={
          <Space size={4}>
            <Button size="small" disabled={locked} onClick={() => openCond(currentLink)}>
              设置条件
            </Button>
            <Button
              size="small"
              onClick={() => onLocate?.(String(currentLink.fromNodeKey), String(currentLink.toNodeKey))}
            >
              定位
            </Button>
            <Button size="small" danger onClick={() => confirmDelete(currentLink)}>
              删除
            </Button>
          </Space>
        }
      >
        <Descriptions size="small" column={2} colon={false}>
          <Descriptions.Item label="源节点">{nodeName(currentLink.fromNodeKey)}</Descriptions.Item>
          <Descriptions.Item label="目标节点">{nodeName(currentLink.toNodeKey)}</Descriptions.Item>
          <Descriptions.Item label="是否退回">
            {currentLink.isReject === 1 ? <Tag color="red">退回</Tag> : '否'}
          </Descriptions.Item>
          <Descriptions.Item label="必经分支">
            {currentLink.isMustPass === 1 ? <Tag color="blue">必经</Tag> : '否'}
          </Descriptions.Item>
          <Descriptions.Item label="排序">{currentLink.sortOrder ?? 0}</Descriptions.Item>
          <Descriptions.Item label="默认出口">
            {currentLink.isDefault === 1 ? (
              <Tag color="gold">默认</Tag>
            ) : (
              <Button
                type="link"
                size="small"
                style={{ padding: 0 }}
                disabled={locked || !isDefaultCapableGateway(getActiveModeler(), String(currentLink.fromNodeKey))}
                onClick={() => toggleDefault(currentLink, true, onPatch)}
              >
                设为默认
              </Button>
            )}
          </Descriptions.Item>
          <Descriptions.Item label="流转条件">
            {currentLink.conditionCn || currentLink.conditionExpr || (
              <span style={{ color: 'var(--th-text-quaternary, #bbb)' }}>未设置</span>
            )}
          </Descriptions.Item>
        </Descriptions>

        <Divider orientation="left" style={{ margin: '10px 0 6px' }}>更多设置（既有规范 MoreMenu）</Divider>
        <Space direction="vertical" style={{ width: '100%' }} size={6}>
          <Input
            size="small"
            disabled={locked}
            addonBefore="出口名称"
            value={more.linkName}
            onChange={(e) => setMore({ ...more, linkName: e.target.value })}
          />
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ width: 64, color: 'var(--th-text-secondary, #666)' }}>生成编号</span>
            <Switch
              size="small"
              disabled={locked}
              checked={String(more.numberRule) === '1'}
              onChange={(checked) => setMore({ ...more, numberRule: checked ? '1' : '' })}
            />
          </div>
          <Input
            size="small"
            disabled={locked}
            addonBefore="出口提示"
            value={more.tip}
            onChange={(e) => setMore({ ...more, tip: e.target.value })}
          />
          <Input
            size="small"
            disabled={locked}
            addonBefore="导出条件"
            value={more.exportCondition}
            onChange={(e) => setMore({ ...more, exportCondition: e.target.value })}
          />
        </Space>

        <Divider orientation="left" style={{ margin: '10px 0 6px' }}>出口级附加操作</Divider>
        <div style={{ color: 'var(--th-text-tertiary, #999)', fontSize: 12, marginBottom: 4 }}>
          离开该出口时执行（多行脚本，前缀分派：http/https、sql:、field:、action:）。字段赋值右侧支持
          {' '}<code>{"${字段名}"}</code>、<code>{"${sys.*}"}</code>、四则运算与 <code>addDays(x,n)</code> /{' '}
          <code>addDaysSkipWeekend(x,n)</code>。
        </div>
        <Input.TextArea
          rows={4}
          value={extra}
          disabled={locked}
          placeholder={'field:total=${amount}+${tax}\nfield:dueDate=addDaysSkipWeekend(${startDate}, 5)'}
          onChange={(e) => setExtra(e.target.value)}
        />
        <div style={{ textAlign: 'right', marginTop: 6 }}>
          <Button size="small" type="primary" loading={saving} disabled={locked} onClick={saveExtra}>
            保存出口属性
          </Button>
        </div>
      </Card>

      {modal}
    </>
  );
};

export default LinkDetail;
