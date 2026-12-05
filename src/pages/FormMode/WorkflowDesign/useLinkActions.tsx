import { useMemo, useState } from 'react';
import { Alert, Checkbox, Input, Modal, message } from 'antd';
import { WfNodeLink, WfProcessNode } from '@/services/workflow';
import ConditionBuilder, {
  buildCondExpr,
  CondField,
  CondRow,
  parseCondExpr,
} from './ConditionBuilder';
import { FormFieldBrief, LinkChange } from './LinkInfoPanel';
import { scopeLabel } from './wfDict';
import { getActiveModeler } from './bpmnModelerHolder';
import { findSequenceFlow, getWfLinkExt, setWfLinkExt } from './bpmnExtension';

/**
 * 写原生 `<conditionExpression>`（引擎唯一事实源）。
 *
 * 契约 §4.2：条件表达式**仍写原生** `<conditionExpression>`，不进 `wf:link`，
 * 与扩展互不干扰；`wf:link@conditionCn` 只存中文描述用于展示。
 */
const setNativeConditionExpression = (modeler: any, flow: any, expr?: string) => {
  const modeling = modeler.get('modeling');
  const moddle = modeler.get('moddle');
  const body = expr && expr.trim() ? expr.trim() : undefined;
  if (!body) {
    modeling.updateProperties(flow, { conditionExpression: undefined });
    return;
  }
  modeling.updateProperties(flow, {
    conditionExpression: moddle.create('bpmn:FormalExpression', { body }),
  });
};

/** 只有排他/包容网关支持默认出口 */
export const isDefaultCapableGateway = (modeler: any, gatewayKey?: string): boolean => {
  const type = String(
    modeler?.get('elementRegistry')?.get(String(gatewayKey))?.businessObject?.$type || '',
  );
  return type.includes('ExclusiveGateway') || type.includes('InclusiveGateway');
};

/** 设置/取消默认出口。BPMN gateway.default 是事实源，wf:link@isDefault 只做展示同步。 */
export const toggleLinkDefault = (
  link: WfNodeLink,
  on: boolean,
  onPatch?: (linkId: number, patch: Partial<WfNodeLink>) => void,
): boolean => {
  const modeler = getActiveModeler();
  const gatewayKey = String(link.fromNodeKey);
  if (!isDefaultCapableGateway(modeler, gatewayKey)) {
    message.warning('只有排他/包容网关支持默认出口');
    return false;
  }
  const flow = findSequenceFlow(modeler, gatewayKey, String(link.toNodeKey));
  const gwEl = modeler.get('elementRegistry').get(gatewayKey);
  if (!flow || !gwEl) {
    message.error('画布上未找到该出口或网关');
    return false;
  }
  const modeling = modeler.get('modeling');
  modeling.updateProperties(gwEl, { default: on ? flow.businessObject : undefined });
  // 默认出口自身不再有条件；取消默认时同样保持为空，由用户重新配置条件
  setNativeConditionExpression(modeler, flow, undefined);
  const ext = getWfLinkExt(flow) || {};
  setWfLinkExt(modeler, flow, { ...ext, isDefault: on ? '1' : undefined });
  if (on) {
    (gwEl.outgoing || []).forEach((sf: any) => {
      if (sf === flow) return;
      const other = getWfLinkExt(sf);
      if (other?.isDefault) {
        setWfLinkExt(modeler, sf, { ...other, isDefault: undefined });
      }
    });
  }
  if (link.id != null) {
    onPatch?.(link.id, { isDefault: on ? 1 : 0, conditionExpr: undefined });
  }
  message.success(on ? '已设为默认出口' : '已取消默认出口');
  return true;
};

export interface LinkActionsOpts {
  onPatch?: (linkId: number, patch: Partial<WfNodeLink>) => void;
  onChanged?: (change?: LinkChange) => void;
  /** 出口信息锁定（所有节点测试通过前禁止编辑条件） */
  locked?: boolean;
}

/**
 * 出口的「流转条件编辑弹窗」与「删除确认」逻辑，被「出口信息」页签表格的行内操作
 * 与「图形编辑」页签右侧栏（LinkDetail）共用，避免重复实现。
 */
export function useLinkActions(
  defId: any,
  nodes: WfProcessNode[],
  formFields: FormFieldBrief[],
  opts: LinkActionsOpts,
) {
  const { onPatch, onChanged, locked } = opts;
  const [condLink, setCondLink] = useState<WfNodeLink | undefined>();
  const [condRows, setCondRows] = useState<CondRow[]>([]);
  const [condCn, setCondCn] = useState('');
  const [origExpr, setOrigExpr] = useState('');
  const [rowsTouched, setRowsTouched] = useState(false);
  const [condIsDefault, setCondIsDefault] = useState(false);
  const [savingCond, setSavingCond] = useState(false);

  const nodeName = (key?: string) =>
    nodes.find((n) => n.nodeKey === key)?.nodeName || key || '-';
  const linkName = (l: WfNodeLink) =>
    l.toNodeKey ? `${nodeName(l.fromNodeKey)} 至 ${nodeName(l.toNodeKey)}` : '待选择目标节点';

  const condFields: CondField[] = useMemo(
    () =>
      formFields.map((f) => ({
        key: f.scope === 'main' ? f.fieldName : `${f.scope}.${f.fieldName}`,
        label: f.scope === 'main' ? f.fieldLabel : `${f.fieldLabel}（${scopeLabel(f.scope)}）`,
      })),
    [formFields],
  );
  const condPreview = buildCondExpr(condRows);

  const openCond = (link: WfNodeLink) => {
    setCondLink(link);
    const modeler = getActiveModeler();
    const flow = findSequenceFlow(
      modeler,
      String(link.fromNodeKey),
      String(link.toNodeKey),
    );
    // 路线 B：优先读画布连线的原生 conditionExpression（引擎事实源），回退列表行上的值
    const expr = flow?.businessObject?.conditionExpression?.body ?? link.conditionExpr ?? '';
    const ext = getWfLinkExt(flow) || {};
    setOrigExpr(expr);
    setCondRows(parseCondExpr(expr));
    setCondCn(ext.conditionCn || link.conditionCn || '');
    setRowsTouched(false);
    const gwEl = modeler?.get('elementRegistry')?.get(String(link.fromNodeKey));
    setCondIsDefault(
      !!link.isDefault || ext.isDefault === '1' || gwEl?.businessObject?.default?.id === flow?.id,
    );
  };

  const submitCond = async () => {
    if (!condLink || locked) return;
    setSavingCond(true);
    try {
      const built = buildCondExpr(condRows);
      const modeler = getActiveModeler();
      const flow = findSequenceFlow(
        modeler,
        String(condLink.fromNodeKey),
        String(condLink.toNodeKey),
      );
      if (!flow) {
        message.error('画布上未找到该连线，无法保存');
        return;
      }
      const gwEl = modeler.get('elementRegistry').get(String(condLink.fromNodeKey));
      const wasDefault = gwEl?.businessObject?.default?.id === flow.id;
      let finalExpr: string | undefined;

      if (condIsDefault) {
        if (!isDefaultCapableGateway(modeler, String(condLink.fromNodeKey))) {
          message.warning('只有排他/包容网关支持默认出口');
          return;
        }
        modeler.get('modeling').updateProperties(gwEl, { default: flow.businessObject });
        setNativeConditionExpression(modeler, flow, undefined);
        // 兄弟出口只清展示标记；BPMN default 是单值引用，切换时自动顶掉旧值
        (gwEl.outgoing || []).forEach((sf: any) => {
          if (sf === flow) return;
          const other = getWfLinkExt(sf);
          if (other?.isDefault) {
            setWfLinkExt(modeler, sf, { ...other, isDefault: undefined });
          }
        });
      } else {
        if (wasDefault) {
          modeler.get('modeling').updateProperties(gwEl, { default: undefined });
        }
        // 自定义/复杂表达式若未被构造器识别且用户没改动条件行，保留原表达式，避免截断
        if (rowsTouched) {
          finalExpr = built.expr || undefined;
          setNativeConditionExpression(modeler, flow, finalExpr);
        } else {
          finalExpr = origExpr || undefined;
        }
      }

      const cn = condCn || (rowsTouched ? built.cn : '') || undefined;
      const ext = getWfLinkExt(flow) || {};
      setWfLinkExt(modeler, flow, {
        ...ext,
        conditionCn: cn,
        isDefault: condIsDefault ? '1' : undefined,
      });
      if (condLink.id != null) {
        onPatch?.(condLink.id, {
          conditionExpr: condIsDefault ? undefined : finalExpr,
          conditionCn: cn,
          isDefault: condIsDefault ? 1 : 0,
        });
      }
      message.success(condIsDefault ? '默认出口已保存' : '流转条件已保存（已写入 BPMN）');
      setCondLink(undefined);
    } catch {
      message.error('保存失败');
    } finally {
      setSavingCond(false);
    }
  };

  const confirmDelete = (link: WfNodeLink) => {
    Modal.confirm({
      title: '删除出口',
      content: `确定删除「${linkName(link)}」吗？画布上的对应连线也会同步删除。`,
      okType: 'danger',
      onOk: async () => {
        try {
          // 路线 B：删除画布连线即可，画布自动保存（saveBpmn）会同步出口定义
          const modeler = getActiveModeler();
          const flow = findSequenceFlow(
            modeler,
            String(link.fromNodeKey),
            String(link.toNodeKey),
          );
          if (!flow) {
            message.error('画布上未找到该连线');
            return;
          }
          modeler.get('modeling').removeElements([flow]);
          message.success('出口已删除');
          onChanged?.({
            type: 'delete',
            from: String(link.fromNodeKey),
            to: String(link.toNodeKey),
          });
        } catch {
          message.error('删除失败');
        }
      },
    });
  };

  const modal = (
    <Modal
      title={condLink ? `流转条件（${linkName(condLink)}）` : '流转条件'}
      open={!!condLink}
      onOk={submitCond}
      confirmLoading={savingCond}
      onCancel={() => setCondLink(undefined)}
      width={720}
      destroyOnHidden
    >
      <ConditionBuilder
        rows={condRows}
        onChange={(rows) => {
          setCondRows(rows);
          setRowsTouched(true);
        }}
        fields={condFields}
      />
      <div style={{ marginTop: 12, display: 'flex', alignItems: 'center', gap: 12 }}>
        <Checkbox
          checked={condIsDefault}
          disabled={!condLink || !isDefaultCapableGateway(getActiveModeler(), String(condLink.fromNodeKey))}
          onChange={(e) => setCondIsDefault(e.target.checked)}
        >
          设为默认出口
        </Checkbox>
        <Input
          style={{ flex: 1 }}
          size="small"
          value={condCn}
          placeholder="中文说明，如：其他情况：OA独立报销分支"
          onChange={(e) => setCondCn(e.target.value)}
        />
      </div>
      {condIsDefault ? (
        <Alert
          type="info"
          showIcon
          style={{ marginTop: 10 }}
          message="默认出口不再配置条件；所有条件都不成立时走这里"
        />
      ) : null}
      {!condIsDefault && origExpr && !rowsTouched && !parseCondExpr(origExpr).length ? (
        <Alert
          type="warning"
          showIcon
          style={{ marginTop: 10 }}
          message="当前条件包含构造器不支持的表达式，已只读保留；修改条件行后才会覆盖"
          description={<code style={{ fontSize: 11 }}>{origExpr}</code>}
        />
      ) : null}
      <div style={{ marginTop: 12, color: condPreview.expr ? 'var(--th-primary, #1677ff)' : 'var(--th-text-tertiary, #999)', fontSize: 12 }}>
        条件预览：{condCn || condPreview.cn || '未设置条件'}
        {condPreview.expr ? <div style={{ color: 'var(--th-text-tertiary, #888)' }}>{condPreview.expr}</div> : null}
      </div>
    </Modal>
  );

  return { openCond, confirmDelete, modal, toggleDefault: toggleLinkDefault };
}
