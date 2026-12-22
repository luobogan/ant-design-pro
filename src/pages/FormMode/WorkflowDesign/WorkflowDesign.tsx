import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PageContainer } from '@ant-design/pro-components';
import FreePoolSetting from './FreePoolSetting';
import { Alert, Button, Card, Descriptions, Dropdown, Empty, message, Modal, Select, Slider, Space, Switch, Table, Tag, Tabs } from 'antd';
import {
  activateVersion,
  deployDefinition,
  getBpmn,
  saveBpmn,
  testDefinition,
  withdrawDefinition,
  listDefinitions,
  listLinks,
  listNodes,
  listVersions,
  saveAsNewVersion,
  importDefinition,
  workflowBrowserApi,
  WfNodeLink,
  WfProcessDefinition,
  WfProcessNode,
  WfNodeOperator,
} from '@/services/workflow';
import { fieldDefinitionApi, workflowBillApi } from '@/services/formmode';
import { history, useLocation } from '@umijs/max';
import { usePageButtons } from '@/hooks/usePageButtons';
import WorkflowDefForm from '@/pages/System/Workflow/components/WorkflowDefForm';
import TableDesign from '@/pages/FormMode/TableDesign/TableDesign';
import NodeInfoPanel from './NodeInfoPanel';
import NodeDetail from './NodeDetail';
import ArchiveRecallPanel from './ArchiveRecallPanel';
import LinkDetail from './LinkDetail';
import { configuredBadges } from './nodeSettings';
import LinkInfoPanel from './LinkInfoPanel';
import FormContentDesignModal from './FormContentDesignModal';
import VersionDiffModal from './VersionDiffModal';
import SimulateModal from './SimulateModal';
import WorkflowTestModal from './WorkflowTestModal';
import ProcessSetModal from '@/pages/Odoc/ProcessSetModal';
import SettingForm from './settings/SettingForm';
import ProcessNumberSettings from './settings/ProcessNumberSettings';
import SuperviseSetSettings from './settings/SuperviseSetSettings';
import {
  FUNCTION_SETTINGS_FIELDS,
  REMIND_SETTINGS_FIELDS,
  ANNEX_SETTINGS_FIELDS,
  OPINION_SETTINGS_FIELDS,
  CUSTOM_PAGE_SETTINGS_FIELDS,
  FORM_MANAGE_SETTINGS_FIELDS,
  ADVANCED_TAB_GROUPS,
} from './settings/settingSchemas';
// 「定位并高亮」指令类型：type-only import，运行时被擦除，不影响画布的懒加载
import type { FocusEvt, SimulateEvt } from './BpmnDesigner';
import { getActiveModeler } from './bpmnModelerHolder';
import { getWfNodeExt, setWfNodeExt, WfOperator, WfFieldPerm } from './bpmnExtension';
import { getFormLayout } from '@/services/formmode/formLayoutApi';
import './workflowDesign.css';

/** 路线 B：按 nodeKey 取画布元素 */
const elementOf = (nodeKey: string) =>
  getActiveModeler()?.get('elementRegistry')?.get(nodeKey);

/** 路线 B：把节点级字段写进 BPMN `wf:node` 扩展（画布自动保存落库） */
const writeNodeExt = (nodeKey: string, patch: Record<string, any>): boolean => {
  const modeler = getActiveModeler();
  const element = elementOf(nodeKey);
  if (!modeler || !element) return false;
  const ext = getWfNodeExt(element) || {};
  setWfNodeExt(modeler, element, { ...ext, ...patch });
  return true;
};

/** 表单用 WfNodeOperator → BPMN 扩展里的字符串型操作者 */
const operatorToExt = (o: WfNodeOperator): WfOperator => ({
  groupNo: o.groupNo != null ? String(o.groupNo) : undefined,
  opType: o.opType != null ? String(o.opType) : undefined,
  objId: o.objId,
  bhxj: o.bhxj != null ? String(o.bhxj) : undefined,
  levelMin: o.levelMin != null ? String(o.levelMin) : undefined,
  levelMax: o.levelMax != null ? String(o.levelMax) : undefined,
  signOrder: o.signOrder != null ? String(o.signOrder) : undefined,
  batchNo: o.batchNo != null ? String(o.batchNo) : undefined,
  groupName: o.groupName,
  canView: o.canView != null ? String(o.canView) : undefined,
  conditionJson: o.conditionJson,
  isCoadjutant: o.isCoadjutant != null ? String(o.isCoadjutant) : undefined,
  coadjutants: o.coadjutants,
  isPending: o.isPending != null ? String(o.isPending) : undefined,
  isModify: o.isModify != null ? String(o.isModify) : undefined,
  signType: o.signType != null ? String(o.signType) : undefined,
});
// Excel 设计器（Univer 较重）按需懒加载，避免拖累设计页首屏
const ExcelDesignLazy = React.lazy(() => import('@/pages/FormMode/ExcelDesign/ExcelDesign'));
import { pickPayload } from '@/utils/utils';

// bpmn-js 是较重的第三方库（带原生依赖），单独懒加载，避免拖累设计页首屏
const BpmnDesignerLazy = React.lazy(() => import('./BpmnDesigner'));
import InitTemplateWizard, { type AutoInitConfig } from './InitTemplateWizard';
import { buildDetailInitLayout, buildMainInitLayout } from '@/pages/FormMode/ExcelDesign/ExcelDesign';

const STATUS_TAG = (s?: number) => {
  switch (s) {
    case 0:
      return <Tag color="default">草稿</Tag>;
    case 1:
      return <Tag color="green">已发布</Tag>;
    case 3:
      return <Tag color="blue">测试</Tag>;
    default:
      return <Tag>未知</Tag>;
  }
};


/**
 * 默认流程画布：开始 → 创建(申请人填单) → 结束（带 BPMN DI 坐标，画布可直接渲染）。
 *
 * <p><b>新模型</b>：「申请人填单」是真正的 {@code bpmn:UserTask}（{@code wf:node nodeType="0"}），
 * 引擎发起后停在该节点并为发起人生成真实任务；{@code bpmn:startEvent} 仅是 BPMN 必需的起点连接器
 * （引擎自动完成、不承载业务、不入 {@code wf_process_node}）。创建节点默认办理人 =
 * 创建人本人（opType=17），保证「退回发起人」时待办回到发起人手上。</p>
 *
 * <p>新建 / 从未保存画布的流程在打开设计器时自动初始化，节点信息列表即带「创建」「结束」节点，
 * 不必等用户点保存才由 saveBpmn 从画布反推生成。</p>
 */
/**
 * 自由流程节点池：与后端 WfFreeFlowManager.POOL_NODE_PREFIX 保持一致的命名约定。
 * 每个 Free_k 都是真实 UserTask（引擎可停留、moveActivity 可跳入），并带一条到 EndEvent 的
 * 默认出口，供末步 completeTask 干净归档；中间步骤靠 moveActivity 迁移，不走默认出口。
 */
const FREE_POOL_PREFIX = 'Free_';
const DEFAULT_FREE_POOL_SIZE = 5;

const freePoolSizeOf = (def: WfProcessDefinition): number => {
  const raw = Number(def.freeNodePoolSize ?? DEFAULT_FREE_POOL_SIZE);
  if (!Number.isFinite(raw)) return DEFAULT_FREE_POOL_SIZE;
  return Math.min(20, Math.max(1, Math.trunc(raw)));
};

const buildDefaultBpmn = (def: WfProcessDefinition): string => {
  const pid =
    def.procKey && /^[A-Za-z_]/.test(def.procKey) ? def.procKey : `Process_${def.id}`;
  const freeEnabled = Number(def.isFree ?? 0) === 1;
  const poolSize = freeEnabled ? freePoolSizeOf(def) : 0;
  const endX = 460 + poolSize * 150;
  // 自由流程发起时会立即 complete「创建」节点，token 必须流入池内首节点 Free_1：
  // 若 Flow_2 仍指向 EndEvent，发起瞬间即归档，自由流程根本无法编排（历史默认画布的致命错误）。
  const firstFlowTarget = freeEnabled ? 'Free_1' : 'EndEvent_1';

  const freeTasks = Array.from({ length: poolSize }, (_, i) => {
    const k = i + 1;
    return `    <bpmn:userTask id="Free_${k}" name="通用审批${k}">
      <bpmn:extensionElements>
        <wf:node xmlns:wf="http://www.springblade.org/workflow" nodeType="1" sortOrder="${10 + k}">
          <wf:operator opType="17" groupNo="1" signOrder="0" />
        </wf:node>
      </bpmn:extensionElements>
    </bpmn:userTask>
    <bpmn:sequenceFlow id="Flow_Free_${k}_end" sourceRef="Free_${k}" targetRef="EndEvent_1" />`;
  }).join('\n');

  const freeShapes = Array.from({ length: poolSize }, (_, i) => {
    const k = i + 1;
    const x = 460 + i * 150;
    return `      <bpmndi:BPMNShape id="Free_${k}_di" bpmnElement="Free_${k}">
        <dc:Bounds x="${x}" y="240" width="100" height="80" />
      </bpmndi:BPMNShape>`;
  }).join('\n');

  const freeEdges = Array.from({ length: poolSize }, (_, i) => {
    const k = i + 1;
    const x = 460 + i * 150;
    return `      <bpmndi:BPMNEdge id="Flow_Free_${k}_end_di" bpmnElement="Flow_Free_${k}_end">
        <di:waypoint x="${x + 100}" y="280" />
        <di:waypoint x="${endX + 18}" y="280" />
        <di:waypoint x="${endX + 18}" y="118" />
      </bpmndi:BPMNEdge>`;
  }).join('\n');

  // 自由流程：Flow_2 折向下连到 Free_1 左缘中心(460,280)；普通流程仍水平连到结束(前 y=118)。
  const flow2Waypoints = freeEnabled
    ? `<di:waypoint x="370" y="118" />
        <di:waypoint x="415" y="118" />
        <di:waypoint x="415" y="280" />
        <di:waypoint x="460" y="280" />`
    : `<di:waypoint x="370" y="118" />
        <di:waypoint x="${endX}" y="118" />`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" id="Definitions_${pid}" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:process id="${pid}" isExecutable="true">
    <bpmn:startEvent id="StartEvent_1" name="开始" />
    <bpmn:sequenceFlow id="Flow_1" sourceRef="StartEvent_1" targetRef="UserTask_1" />
    <bpmn:userTask id="UserTask_1" name="创建">
      <bpmn:extensionElements>
        <wf:node xmlns:wf="http://www.springblade.org/workflow" nodeType="0" sortOrder="1">
          <!-- E9 对齐：创建节点操作者留空，由用户在设计器显式配置可发起人员（发布门禁校验） -->
        </wf:node>
      </bpmn:extensionElements>
    </bpmn:userTask>
    <bpmn:sequenceFlow id="Flow_2" sourceRef="UserTask_1" targetRef="${firstFlowTarget}" />
    <bpmn:endEvent id="EndEvent_1" name="结束" />
${freeTasks ? `${freeTasks}\n` : ''}  </bpmn:process>
  <bpmndi:BPMNDiagram id="BPMNDiagram_1">
    <bpmndi:BPMNPlane id="BPMNPlane_1" bpmnElement="${pid}">
      <bpmndi:BPMNShape id="StartEvent_1_di" bpmnElement="StartEvent_1">
        <dc:Bounds x="160" y="100" width="36" height="36" />
        <bpmndi:BPMNLabel><dc:Bounds x="160" y="140" width="36" height="14" /></bpmndi:BPMNLabel>
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="UserTask_1_di" bpmnElement="UserTask_1">
        <dc:Bounds x="270" y="78" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="EndEvent_1_di" bpmnElement="EndEvent_1">
        <dc:Bounds x="${endX}" y="100" width="36" height="36" />
        <bpmndi:BPMNLabel><dc:Bounds x="${endX}" y="140" width="36" height="14" /></bpmndi:BPMNLabel>
      </bpmndi:BPMNShape>
${freeShapes ? `${freeShapes}\n` : ''}      <bpmndi:BPMNEdge id="Flow_1_di" bpmnElement="Flow_1">
        <di:waypoint x="196" y="118" />
        <di:waypoint x="270" y="118" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_2_di" bpmnElement="Flow_2">
${flow2Waypoints}
      </bpmndi:BPMNEdge>
${freeEdges ? `${freeEdges}\n` : ''}    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>`;
};

const WorkflowDesignPage: React.FC = () => {
  const [defs, setDefs] = useState<WfProcessDefinition[]>([]);
  const [current, setCurrent] = useState<WfProcessDefinition | null>(null);
  const [nodes, setNodes] = useState<WfProcessNode[]>([]);
  const [links, setLinks] = useState<WfNodeLink[]>([]);
  const [bpmn, setBpmn] = useState<string>('');
  const [activeTab, setActiveTab] = useState<string>('processCard');
  // 既有规范 functionSet 右键菜单：导入/导出/模板/日志/基础数据
  const importFileRef = useRef<HTMLInputElement>(null);
  const [baseDataOpen, setBaseDataOpen] = useState(false);
  const [importHistoryOpen, setImportHistoryOpen] = useState(false);
  const [operationLogOpen, setOperationLogOpen] = useState(false);
  const [importHistory, setImportHistory] = useState<any[]>(() => {
    try { return JSON.parse(localStorage.getItem('wf_import_history') || '[]'); } catch { return []; }
  });
  const [operationLogs, setOperationLogs] = useState<any[]>(() => {
    try { return JSON.parse(localStorage.getItem('wf_operation_logs') || '[]'); } catch { return []; }
  });

  // 流转设置：图形编辑 / 节点信息 / 出口信息 三平级页签，共享选中节点联动
  const [flowSubTab, setFlowSubTab] = useState<string>('canvas');
  // 「表单内容 → 设计」弹框（核心版）：显示模式 + 显示模板设置
  const [formContentOpen, setFormContentOpen] = useState(false);
  const [formContentNodeKey, setFormContentNodeKey] = useState<string | undefined>();
  // 「节点信息」里 NodeDetail 的受控页签：供弹框的「设置字段属性」直接跳到「字段权限」
  const [nodeDetailTab, setNodeDetailTab] = useState<string | undefined>();
  const [selectedNodeKey, setSelectedNodeKey] = useState<string | undefined>();
  // 外部→画布同步信号
  const [renameEvt, setRenameEvt] = useState<{ seq: number; nodeKey: string; name: string } | undefined>();
  const [linkCmd, setLinkCmd] = useState<
    | { seq: number; type: 'add' | 'delete' | 'move'; from: string; to: string; oldTo?: string }
    | undefined
  >();
  // 画布上选中的那条出口（点连线同步进来），驱动「出口信息」的当前出口详情卡
  const [selectedLink, setSelectedLink] = useState<{ from: string; to: string } | undefined>();
  // 列表 → 画布：定位并高亮（seq 递增，保证对同一目标可重复触发）
  const [focusEvt, setFocusEvt] = useState<FocusEvt | undefined>();
  // 画布批量新增信号（seq 递增触发 BpmnDesigner 追加形状）
  const [createNodesEvt, setCreateNodesEvt] = useState<
    {
      seq: number;
      nodes: {
        nodeName: string;
        nodeType: number;
        operators?: WfNodeOperator[];
        extJson?: string;
        nodeKey?: string;
      }[];
    } | undefined
  >();
  /**
   * 触发「画布批量新增节点」。list 已含草稿期间填好的 operators / extJson，
   * 画布建形状并 saveBpmn 后，由 onNodesCreated 把这些信息一并落库。
   * ⚠️ seq 必须用**自增计数器**而不是 Date.now()：BpmnDesigner 的 effect 依赖
   * `[createNodesEvt?.seq]`，同一毫秒内（或值未变时）seq 相同 → effect 不重跑 →
   * 表现为「点第二次没反应」。自增保证每次触发都是新值。
   */
  const createSeqRef = useRef(0);
  const fireCreateNodes = (
    list: {
      nodeName: string;
      nodeType: number;
      operators?: WfNodeOperator[];
      extJson?: string;
    }[],
  ) => {
    createSeqRef.current += 1;
    setCreateNodesEvt({ seq: createSeqRef.current, nodes: list });
  };

  // 画布删除节点信号（seq 递增触发 BpmnDesigner 移除该形状并自动保存画布）
  const [deleteNodeEvt, setDeleteNodeEvt] = useState<{ seq: number; nodeKey: string } | undefined>();
  /** 自增计数器，理由同 createNodesEvt 的 seq（同一毫秒内重复触发需保证 seq 变化） */
  const deleteSeqRef = useRef(0);

  // 流程卡片：解析路径类型(formmode 名)与表单名
  const [metaLabels, setMetaLabels] = useState<{ wftype?: string; formName?: string }>({});
  // 表单管理：当前表单的字段结构
  const [formFieldList, setFormFieldList] = useState<{
    scope: string;
    fieldName: string;
    fieldLabel: string;
    fieldId?: string;
    fieldHtmlType?: number;
    fieldType?: number;
    browType?: number;
  }[]>([]);
  const [formDesignOpen, setFormDesignOpen] = useState(false);
  const [formDesignId, setFormDesignId] = useState<string>('');
  // 流程模拟运行弹窗（设计期校验：带模拟表单数据走查节点/网关条件）
  const [simulateOpen, setSimulateOpen] = useState(false);
  // 流程测试弹窗（设计期校验：指定发起人走查路径 + 逐节点解析操作者 + 产出测试日志）
  const [testOpen, setTestOpen] = useState(false);
  const [processSetOpen, setProcessSetOpen] = useState(false);
  const [formRefresh, setFormRefresh] = useState(0);
  // 模拟运行：路径演示信号（seq 递增触发 BpmnDesigner 在画布上动画走查）
  const [simulateEvt, setSimulateEvt] = useState<SimulateEvt | undefined>();
  const simulateSeqRef = useRef(0);
  /** 弹窗「在画布上演示路径」：切到图形编辑页签并触发画布路径动画 */
  const playSimPath = (res: any) => {
    setActiveTab('flow');
    setFlowSubTab('canvas');
    simulateSeqRef.current += 1;
    setSimulateEvt({ seq: simulateSeqRef.current, path: res?.path || [], nodes: res?.nodes || [] });
    setSimulateOpen(false);
  };

  // 版本控制：同 procKey 版本组的版本列表 + 版本对比弹窗
  const [versions, setVersions] = useState<WfProcessDefinition[]>([]);
  const [versionDiffOpen, setVersionDiffOpen] = useState(false);
  // 已尝试过「进入即自动激活」的版本 defId（同一页面只做一次，避免重复写库）
  const autoActivatedRef = useRef<string>('');

  // 生成表单布局：节点级 Excel 布局设计器弹窗（布局绑定 nodeKey）
  const [excelDesignOpen, setExcelDesignOpen] = useState(false);
  const [excelDesignNodeKey, setExcelDesignNodeKey] = useState<string | undefined>();
  // 仅「显示模板 → 初始化」入口开启：向导配置好样式模板与字段属性后再打开布局设计器
  const [excelAutoInitConfig, setExcelAutoInitConfig] = useState<AutoInitConfig | undefined>();
  const [excelInitialLayout, setExcelInitialLayout] = useState<any>(null);
  const [initWizardOpen, setInitWizardOpen] = useState(false);
  const [initWizardNodeKey, setInitWizardNodeKey] = useState<string | undefined>();
  // 设计器回传的保存函数（由 ExcelDesign 的 onReady 注入），供弹窗底部「保存」按钮调用
  const excelSaveRef = useRef<(() => Promise<boolean>) | null>(null);
  const [excelSaving, setExcelSaving] = useState(false);
  // 临时调试开关：把 bpmn 内置属性面板投到右栏下半区，与自定义节点/出口信息上下分屏，
  // 方便对照调试。仅 dev 环境渲染控制条（import.meta.env.DEV），生产构建不出现。
  const [debugProps, setDebugProps] = useState(false);
  const [debugSplit, setDebugSplit] = useState(50);
  const handleExcelSave = async () => {
    const save = excelSaveRef.current;
    if (!save) {
      message.warning('设计器尚未就绪，请稍候再试');
      return;
    }
    setExcelSaving(true);
    try {
      await save();
    } finally {
      setExcelSaving(false);
    }
  };

  /**
   * 布局 → BPMN 字段权限联动（布局保存成功后由 ExcelDesign.onSaved 触发）：
   * 把布局里每个主表字段的「必填」标记同步进该节点 BPMN `wf:fieldPerm`，
   * 再 saveBpmn 落库——布局是用户配置必填的入口，BPMN 是运行期权威读源，两源必须恒一致。
   *
   * Why：运行期必填是双口径（BPMN fieldPerm 的 perm=3 + form_layout 布局必填 fieldAttr==3/required）
   * 任一命中即拦。此前两源独立不联动，「布局改成非必填、BPMN 仍是必填」表现为改了不生效
   * （2026-10-10 用户反馈「申请填单改非必填仍显必填」的结构性根源）。
   *
   * 同步规则（布局为准，2026-10-10 全量权限联动，主表+明细表）：
   *  - 布局 fieldAttr 全量映射 perm：1=只读 2=可编辑 3=必填（缺省按 2=可编辑）；perm 变化时同步 required 细粒度；
   *  - 布局里删除的字段 → perm='0'（隐藏不展示），不物理删条目，便于追踪/恢复；
   *  - 用户显式隐藏（perm=0）的条目布局联动不覆盖（布局无「隐藏」档，保留该配置）；
   *  - 布局标必填但 BPMN 无该字段条目 → 补一条（scope=main / dt{idx}）；
   *  - 明细表：detailTables[idx]（与主布局同构，随 layoutJson 持久化）映射到 scope=dt{idx}（dt1/dt2…），
   *    规则同主表；明细表整体被删（主表标记没了 → 保存时孤儿明细表被剔除）→ 该表全部 dt 条目置隐藏。
   */
  const syncLayoutRequiredToBpmn = async (nodeKey?: string) => {
    if (!nodeKey || current?.id == null || !current?.formId) return;
    try {
      // ① 读回刚保存的最新布局（此时库里已是新值）
      const lr: any = await getFormLayout(String(current.formId), undefined, nodeKey, false);
      const layoutJson: string = lr?.data?.layoutJson || lr?.layoutJson || '';
      if (!layoutJson) return;
      const root = JSON.parse(layoutJson);
      // ② 解析必填字段——口径与后端 WfTestServiceImpl#collectLayoutRequired 完全一致：
      //    仅统计 cellType 为空或 'field' 的输入格；fieldAttr==3 或 required==true 即必填。
      /**
       * 解析一份布局（主表 / 明细表子画布同构）里的字段权限——口径与后端
       * WfTestServiceImpl#collectLayoutRequired 一致：仅统计 cellType 为空或 'field'
       * 的输入格；fieldAttr：1=只读 2=可编辑 3=必填（缺省按 2），required==true 亦视作必填。
       */
      const parseLayout = (
        data: any,
        requiredMap: Map<string, boolean>,
        attrMap: Map<string, number>,
      ) => {
        const sheets: any[] = [];
        if (data?.sheets && typeof data.sheets === 'object' && !Array.isArray(data.sheets)) {
          sheets.push(...Object.values(data.sheets));
        } else if (Array.isArray(data?.sheets)) {
          sheets.push(...data.sheets);
        } else if (data?.cellData) {
          sheets.push(data);
        }
        for (const sheet of sheets) {
          const cellData = sheet?.cellData;
          if (!cellData || typeof cellData !== 'object') continue;
          for (const rowObj of Object.values<any>(cellData)) {
            if (!rowObj || typeof rowObj !== 'object') continue;
            for (const cell of Object.values<any>(rowObj)) {
              const fm = cell?.fieldMeta;
              if (!fm || typeof fm !== 'object') continue;
              const ct = fm.cellType;
              if (ct != null && ct !== '' && ct !== 'field') continue;
              const fieldName = fm.fieldName;
              if (!fieldName) continue;
              const required = Number(fm.fieldAttr ?? 0) === 3 || fm.required === true;
              requiredMap.set(
                String(fieldName),
                (requiredMap.get(String(fieldName)) || false) || required,
              );
              const fa = Number(fm.fieldAttr ?? 0);
              if (!attrMap.has(String(fieldName)) && (fa === 1 || fa === 2 || fa === 3)) {
                attrMap.set(String(fieldName), fa);
              }
            }
          }
        }
      };
      // 主表 → scope=main
      const requiredMap = new Map<string, boolean>();
      const attrMap = new Map<string, number>();
      parseLayout(root, requiredMap, attrMap);
      // 明细表 → scope=dt{idx}（detailTables[idx] 与主布局同构；序号与 dt1/dt2 对应）
      const detailRequired = new Map<number, Map<string, boolean>>();
      const detailAttr = new Map<number, Map<string, number>>();
      const detailTables =
        root?.detailTables && typeof root.detailTables === 'object' ? root.detailTables : {};
      Object.keys(detailTables).forEach((k) => {
        const idx = Number(k);
        if (!Number.isFinite(idx)) return;
        const rm = new Map<string, boolean>();
        const am = new Map<string, number>();
        parseLayout(detailTables[k], rm, am);
        if (rm.size || am.size) {
          detailRequired.set(idx, rm);
          detailAttr.set(idx, am);
        }
      });
      if (!requiredMap.size && !attrMap.size && !detailRequired.size) return;
      // ③ 同步进 BPMN wf:fieldPerm（scope=main + dt{idx}：fieldAttr 全量映射 + 删除字段→隐藏）
      const modeler = getActiveModeler();
      const element = modeler?.get('elementRegistry')?.get(nodeKey);
      if (!modeler || !element) return;
      const ext = getWfNodeExt(element) || {};
      const oldPerms: WfFieldPerm[] = ext.fieldPerm || [];
      let changed = false;
      /** 取该条目 scope 对应的布局解析结果（main / dt{n}；布局里已不存在的明细表按空布局 → 其字段全隐藏） */
      const mapsOfScope = (scope: string) => {
        if (scope === 'main') return { rm: requiredMap, am: attrMap };
        if (scope.startsWith('dt')) {
          const idx = Number(scope.slice(2));
          if (Number.isFinite(idx)) {
            return {
              rm: detailRequired.get(idx) ?? new Map<string, boolean>(),
              am: detailAttr.get(idx) ?? new Map<string, number>(),
            };
          }
        }
        return null; // 未知 scope 不动
      };
      const nextPerms: WfFieldPerm[] = oldPerms.map((p) => {
        const maps = mapsOfScope(p.scope || 'main');
        if (!maps) return p;
        const { rm, am } = maps;
        const field = String(p.field);
        // 布局里已删除该字段 → 权限置「隐藏(0)」先不展示（不物理删条目，便于追踪/恢复）
        if (!rm.has(field) && !am.has(field)) {
          if (p.perm === '0') return p;
          changed = true;
          return { ...p, perm: '0', required: '0' };
        }
        // 用户显式隐藏（perm=0）的条目：布局联动不覆盖（布局无「隐藏」档，保留该配置）
        if (p.perm === '0') return p;
        // 布局 fieldAttr 全量映射到 perm：1=只读 2=可编辑 3=必填（缺省按 2=可编辑）
        const target = String(am.get(field) ?? 2);
        if (p.perm !== target) {
          changed = true;
          return { ...p, perm: target, required: target === '3' ? '1' : '0' };
        }
        return p;
      });
      // 布局里存在、但 BPMN 尚无权限条目的字段 → 补一条（perm 取布局 fieldAttr，缺省=可编辑）。
      // ⚠️ 不能只补「必填」字段：布局中标为只读(1)/可编辑(2)的字段若没有条目，
      // 运行期读不到 fieldPerm → 「只读」不生效（如布局 currtype attr=1 却无条目）。
      const pushPermIfMissing = (
        scope: string,
        rm: Map<string, boolean>,
        am: Map<string, number>,
      ) => {
        rm.forEach((_required, field) => {
          if (nextPerms.some((p) => (p.scope || 'main') === scope && String(p.field) === field)) {
            return;
          }
          const attr = am.get(field) ?? 2;
          changed = true;
          nextPerms.push({ scope, field, perm: String(attr), required: attr === 3 ? '1' : '0' });
        });
      };
      pushPermIfMissing('main', requiredMap, attrMap);
      detailRequired.forEach((rm, idx) => {
        pushPermIfMissing(`dt${idx}`, rm, detailAttr.get(idx) ?? new Map<string, number>());
      });
      if (!changed) return;
      setWfNodeExt(modeler, element, { ...ext, fieldPerm: nextPerms });
      // ④ 显式 saveBpmn 落库：与弹窗保存同款，不等 BpmnDesigner 700ms 自动保存
      const { xml } = await modeler.saveXML({ format: true });
      // ⚠️ current.id 是雪花 ID（>2^53），必须原样传，禁止 Number()——否则被 double 舍入成不存在的 ID
      const r: any = await saveBpmn(current.id as any, xml);
      if (r && r.success === false) {
        message.warning('布局已保存，但同步字段权限落库失败：' + (r.msg || r.message || '未知'));
      } else {
        message.info('布局必填已同步到节点字段权限（BPMN）');
      }
    } catch (e) {
      // 联动失败不影响布局本体（已存 form_layout）；打日志便于排查，不打断用户
      console.error('[布局→BPMN 必填同步] 失败:', e);
    }
  };

  const { buttons: designButtons } = usePageButtons('workflow_design');
  const hasPerm = (code: string) => designButtons.some((b: any) => b.code === code);

  const location = useLocation();
  const defIdParam = new URLSearchParams(location.search).get('defId');

  const refresh = () => {
    listDefinitions()
      .then((r: any) => setDefs(pickPayload(r) || []))
      .catch(() => message.error('加载流程定义失败'));
  };

  const reloadCurrent = () => {
    if (!current?.id) return;
    listDefinitions()
      .then((r: any) => {
        const list = pickPayload(r) || [];
        setDefs(list);
        const next = list.find((d: any) => String(d.id) === String(current.id));
        if (next) {
          setCurrent(next);
          loadMeta(next);
        }
      })
      .catch(() => {});
  };

  // 解析路径类型名 / 表单名用于卡片展示
  const loadMeta = async (def: WfProcessDefinition) => {
    try {
      const [wtRes, billRes]: any = await Promise.all([
        workflowBrowserApi.list('wftype'),
        def.formId != null ? workflowBillApi.getById(String(def.formId)) : Promise.resolve(null),
      ]);
      const wtList = pickPayload(wtRes) || [];
      const wtLabel = wtList.find((w: any) => String(w.value) === String(def.type))?.label;
      const bill = billRes?.data ?? billRes;
      const formName = bill ? bill.formName || bill.tableName || bill.name : undefined;
      setMetaLabels({ wftype: wtLabel, formName });
    } catch {
      /* 标签解析失败不影响主流程 */
    }
  };

  const selectDef = async (def: WfProcessDefinition) => {
    setCurrent(def);
    setSelectedNodeKey(undefined);
    setBpmn('');
    setMetaLabels({});
    loadMeta(def);
    try {
      const [nodeRes, linkRes, bpmnRes] = await Promise.all([
        listNodes(def.id!, true),
        listLinks(def.id!),
        getBpmn(def.id!),
      ]);
      let nodesList: WfProcessNode[] = pickPayload(nodeRes) || [];
      let linksList: WfNodeLink[] = pickPayload(linkRes) || [];
      const rawBpmn: any = pickPayload(bpmnRes);
      let bpmnXml: string = typeof rawBpmn === 'string' ? rawBpmn : '';
      /**
       * 是否「从未保存过画布」。
       *
       * ⚠️ 不能只写 `!bpmnXml`：后端对没有 BPMN 的定义返回的是 **`{}`（空对象）而非空串**，
       * 对象是 truthy，`!bpmnXml` 恒为 false → 默认模板永不初始化，表现为「新建流程打开设计器
       * 画布空白、节点信息列表为空」，用户只能手工一个个建节点、补配置。
       * 故改为按「内容里是否真的含 BPMN 元素」判定（`{}` / `""` / 任意非 XML 内容都算缺失）。
       */
      const bpmnMissing = !bpmnXml || !bpmnXml.trim() || !bpmnXml.includes('<bpmn');
      // 新建 / 从未保存画布的流程：默认初始化「开始 → 创建(UserTask) → 结束」，
      // 节点信息列表即带「创建」「结束」节点，不必等用户点保存才由 saveBpmn 从画布反推生成。
      if (bpmnMissing && nodesList.length === 0) {
        bpmnXml = buildDefaultBpmn(def);
        await saveBpmn(def.id as any, bpmnXml);
        const [nr, lr, br] = await Promise.all([
          listNodes(def.id!),
          listLinks(def.id!),
          getBpmn(def.id!),
        ]);
        nodesList = pickPayload(nr) || [];
        linksList = pickPayload(lr) || [];
        bpmnXml = pickPayload(br) || bpmnXml;
      }
      setNodes(nodesList);
      setLinks(linksList);
      setBpmn(bpmnXml);
    } catch {
      message.error('加载流程定义失败');
    }
  };

  const refreshNodes = () => {
    if (current?.id == null) return;
    listNodes(current.id, true)
      .then((r: any) => setNodes(pickPayload(r) || []))
      .catch(() => {});
  };

  /**
   * 节点列表鼠标拖拽排序：本地即时重排（sortOrder 重算，1 起）+ 逐个持久化。
   * 后端 saveBpmn 已改为「保留既有节点 sortOrder、仅新节点续接」，
   * 因此手动拖拽的顺序不会被后续保存画布打回流程顺序。
   */
  const handleReorderNodes = async (orderedKeys: string[]) => {
    if (current?.id == null) return;
    const id = current.id;
    const byKey = new Map(nodes.map((n) => [String(n.nodeKey), n]));
    const ordered: WfProcessNode[] = [];
    orderedKeys.forEach((k, i) => {
      const n = byKey.get(String(k));
      if (n) ordered.push({ ...n, sortOrder: i + 1 });
    });
    // 兜底：未出现在 orderedKeys 中的节点（理论上不会发生）按原顺序追加在后
    nodes.forEach((n) => {
      if (!orderedKeys.includes(String(n.nodeKey))) ordered.push(n);
    });
    setNodes(ordered);
    try {
      // 只提交顺序真正变化的节点，避免每次拖拽对全表打一记 PUT
      const changed = ordered.filter((n) => {
        if (!n.nodeKey) return false;
        const before = byKey.get(String(n.nodeKey));
        return !before || before.sortOrder !== n.sortOrder;
      });
      // 路线 B：排序写 BPMN `wf:node@sortOrder`，由画布自动保存（saveBpmn）落库
      changed.forEach((n) => {
        writeNodeExt(String(n.nodeKey), { sortOrder: String(n.sortOrder ?? 0) });
      });
    } catch {
      message.error('排序保存失败，已刷新列表');
      refreshNodes();
    }
  };

  const refreshLinks = () => {
    if (current?.id == null) return;
    listLinks(current.id)
      .then((r: any) => setLinks(pickPayload(r) || []))
      .catch(() => {});
  };

  /** 移除（删除）节点：路线 B —— 从画布移除形状，画布自动保存（saveBpmn）同步节点/出口定义 */
  const handleDeleteNode = async (nodeKey: string) => {
    if (current?.id == null) return;
    try {
      message.success('节点已移除');
      // 若该节点正打开布局设计器 → 关闭弹窗并清其本地残留（预览缓存 / 待放置字段）
      if (excelDesignNodeKey === nodeKey) {
        setExcelDesignOpen(false);
        excelSaveRef.current = null;
        try {
          localStorage.removeItem('excelPreviewData');
        } catch {
          /* 忽略 */
        }
        delete (window as any).__pendingField;
      }
      if (selectedNodeKey === nodeKey) setSelectedNodeKey(undefined);
      // 同步从画布移除该形状：否则画布上仍留着它，下次保存画布会被 saveBpmn「重新创建」回库，
      // 而逻辑删除的行仍占着唯一键 uk_def_node(def_id,node_key) → DuplicateKeyException。
      deleteSeqRef.current += 1;
      setDeleteNodeEvt({ seq: deleteSeqRef.current, nodeKey });
      refreshNodes();
      refreshLinks();
    } catch {
      message.error('移除节点失败');
    }
  };

  useEffect(() => {
    refresh();
  }, []);

  // 跳转带 defId 时，自动选中该定义并默认打开「流转设置」Tab（进入设计）
  useEffect(() => {
    if (!defIdParam || defs.length === 0) return;
    const target = defs.find((d) => String(d.id) === String(defIdParam));
    if (target) {
      selectDef(target);
      setActiveTab('flow');
      // URL 指向哪个版本 = 当前（激活）版本：非激活时自动切换版本组锚点（幂等，同值不写库），
      // 保证「显示的」与「激活的」始终一致。
      const anchor = String((target as any).activeVersionId || target.id);
      if (String(target.id) !== anchor && autoActivatedRef.current !== String(target.id)) {
        autoActivatedRef.current = String(target.id);
        activateVersion(target.id)
          .then(() => refresh())
          .catch(() => {});
      }
    }
  }, [defs, defIdParam]);

  // 版本控制：加载当前流程（同 procKey 版本组）的版本列表
  useEffect(() => {
    if (!current?.id) return;
    listVersions(current.id as unknown as number)
      .then((r: any) => setVersions(pickPayload(r) || []))
      .catch(() => setVersions([]));
  }, [current?.id, formRefresh]);

  // 选中定义变化时，加载表单字段结构（表单管理页签用）
  useEffect(() => {
    if (!current?.formId) {
      setFormFieldList([]);
      return;
    }
    fieldDefinitionApi
      .getByFormId(String(current.formId))
      .then((r: any) => {
        // ⚠️ fieldDefinitionApi.getByFormId 内部已 return response.data（返回的就是字段数组），
        //    这里不能再取 .data —— 否则恒为 undefined → formFieldList 永远为空
        //    （表现为：节点信息里的字段权限表为空、附加操作「字段赋值」没有下拉候选）。
        //    用 pickPayload 兼容裸载荷 / {data} / {data:{data}} 三种形态。
        const list = (pickPayload(r) || []).map((f: any) => {
          const dt = Number(f.detailTable ?? f.detailtable ?? 0);
          const scope = dt > 0 ? `dt${dt}` : 'main';
          return {
            scope,
            fieldName: f.fieldName || f.fieldDbName,
            fieldLabel: f.fieldLabel || f.fieldName || f.fieldDbName,
            // ⚠️ 字段类型必须透传：流程编号的「取值字段」要按类型过滤
            //    （选择框字段只能选真正的选择框，浏览按钮只能选部门/分部类浏览按钮）
            fieldId: f.id != null ? String(f.id) : undefined,
            fieldHtmlType: Number(f.fieldHtmlType ?? f.fieldhtmltype ?? 0) || undefined,
            fieldType: Number(f.fieldType ?? f.fieldtype ?? 0) || undefined,
            browType: Number(f.browType ?? f.browtype ?? 0) || undefined,
          };
        });
        setFormFieldList(list);
      })
      .catch(() => setFormFieldList([]));
  }, [current?.id, current?.formId]);

  /**
   * 打开「生成表单布局」设计器前，已发布流程先弹确认（不强制禁止）。
   *
   * 表单布局按 formId+layoutType+nodeKey 实时查表、无版本隔离，改了会**立即影响所有在途单据**
   * （既有规范 也是这个口径）；BPMN 侧的版本/激活机制只隔离流程定义，不隔离布局。
   * 若希望只影响新发起的流程，应「另存为新版本」后在新版本里改。
   */
  const openExcelDesign = (
    nk: string,
    beforeOpen?: () => void,
    autoInitConfig?: AutoInitConfig,
    initialLayout?: any,
  ) => {
    const doOpen = () => {
      beforeOpen?.();
      setExcelDesignNodeKey(nk);
      setExcelAutoInitConfig(autoInitConfig);
      setExcelInitialLayout(initialLayout || null);
      setExcelDesignOpen(true);
    };
    if (current?.status !== 1) {
      doOpen();
      return;
    }
    Modal.confirm({
      title: '该流程已发布，修改布局会影响在途单据',
      content: (
        <div style={{ fontSize: 13, lineHeight: '20px' }}>
          表单布局按「表单 + 节点」实时生效、<b>不区分流程版本</b>，保存后会立即作用于所有已发起、尚未办结的流程实例。
          <br />
          若只希望新流程使用新布局，请先「另存为新版本」，再在新版本中修改。
          <br />
          确认继续修改当前布局吗？
        </div>
      ),
      okText: '继续修改',
      cancelText: '取消',
      onOk: doOpen,
    });
  };

  /** 显示模板 → 初始化：先走模板/字段属性向导，再打开布局设计器 */
  const openInitWizard = (nk: string) => {
    // 先关掉底层「设置表单内容」，避免两个 Modal 的遮罩/焦点互相抢
    setFormContentOpen(false);
    setInitWizardNodeKey(nk);
    setInitWizardOpen(true);
  };

  const handleInitWizardFinish = async (config: AutoInitConfig) => {
    const nk = initWizardNodeKey;
    setInitWizardOpen(false);
    if (!nk || !current?.formId) return;

    const nodeName = nodes.find((n) => n.nodeKey === nk)?.name;
    const finalConfig: AutoInitConfig = {
      ...config,
      title: config.title || (nodeName ? `${nodeName}显示模板` : '显示模板'),
    };

    // 先把整张布局生成好，再打开设计器，避免空画布闪烁和逐格写入的竞态
    let initialLayout: any = null;
    try {
      const res: any = await fieldDefinitionApi.getByFormId(String(current.formId));
      const arr: any[] = Array.isArray(res) ? res : res?.records || [];
      const allowed = arr.filter((f: any) => {
        const deleted = f.isDeleted !== undefined ? f.isDeleted : f.is_deleted;
        return deleted !== 1 && f.status !== -1;
      });
      const mainFields: any[] = [];
      const grouped = new Map<number, any[]>();
      allowed.forEach((f: any) => {
        const dt = Number(f.detailTable ?? f.detailtable ?? 0);
        if (dt > 0) {
          if (!grouped.has(dt)) grouped.set(dt, []);
          grouped.get(dt)!.push(f);
        } else {
          mainFields.push(f);
        }
      });
      const detailTables: Record<number, any> = {};
      grouped.forEach((list, dt) => {
        detailTables[dt] = buildDetailInitLayout(list, dt, finalConfig);
      });
      const detailIdxList = Array.from(grouped.keys()).sort((a, b) => a - b);
      initialLayout = {
        ...buildMainInitLayout(mainFields, detailIdxList, finalConfig),
        detailTables,
      };
    } catch (e) {
      message.error('初始化布局生成失败，请重试');
      return;
    }
    openExcelDesign(nk, undefined, finalConfig, initialLayout);
  };

  const handlePublish = (id?: string | number) => {
    if (!id) return;
    if (!current?.formId) {
      message.warning('请先在「基础设置」关联流程表单后再发布');
      return;
    }
    deployDefinition(id as any)
      .then((r: any) => {
        if (!r?.success) {
          message.error(r?.msg || '发布失败');
          return;
        }
        // 后端发布门禁的非阻断「配置提示」随 msg 返回，管理员需看见以修正配置
        const tip = typeof r?.msg === 'string' && r.msg.includes('配置提示') ? r.msg : '';
        if (tip) {
          const body = tip.match(/配置提示：([^）]*)/)?.[1] || tip;
          const items = body.split('；').map((s: any) => s.trim()).filter(Boolean);
          Modal.confirm({
            title: '发布成功，但有配置提示',
            content: (
              <div style={{ maxHeight: 320, overflow: 'auto' }}>
                <div style={{ marginBottom: 6, color: 'var(--th-text-secondary, #666)', fontSize: 12 }}>
                  请确认以下配置是否符合预期；网关/出口配置不当会造成分支不可解释或流程悬挂。
                </div>
                <ul style={{ margin: 0, paddingLeft: 18 }}>
                  {items.map((item: string, i: number) => <li key={i} style={{ marginBottom: 4 }}>{item}</li>)}
                </ul>
              </div>
            ),
            okText: '我知道了',
            cancelButtonProps: { style: { display: 'none' } },
          });
        } else {
          message.success('发布成功');
        }
      })
      .catch((e: any) => message.error(e?.msg || '发布失败'));
  };

  const handleTest = (id?: string | number) => {
    if (!id) return;
    if (!current?.formId) {
      message.warning('请先在「基础设置」关联流程表单后再测试');
      return;
    }
    testDefinition(id as any)
      .then((r: any) => (r?.success ? message.success('已设为测试态') : message.error('操作失败')))
      .catch(() => message.error('操作失败'));
  };

  const handleWithdraw = (id?: string | number) => {
    if (!id) return;
    withdrawDefinition(id as any)
      .then((r: any) => (r?.success ? message.success('已撤回为草稿') : message.error('操作失败')))
      .catch(() => message.error('操作失败'));
  };

  const handleSaveAsNewVersion = (id: string | number) => {
    saveAsNewVersion(id as any)
      .then((r: any) => {
        if (r?.success) {
          message.success('已生成新版本（草稿），完整复制了画布/节点/出口/权限/操作者');
          const newId = r?.data;
          refresh();
          if (newId) {
            // 跳转到新版本继续设计：页面按 defId 自动选中新定义并打开流转设置
            history.push(`/formmode/workflowdesign?defId=${newId}`);
          }
        } else message.error('另存为新版本失败');
      })
      .catch(() => message.error('另存为新版本失败'));
  };

  const appendOperationLog = (action: string, detail: string) => {
    const next = [{ time: new Date().toLocaleString(), action, detail }, ...operationLogs].slice(0, 200);
    setOperationLogs(next);
    localStorage.setItem('wf_operation_logs', JSON.stringify(next));
  };

  const downloadText = (filename: string, content: string, type: string) => {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportBpmn = async () => {
    if (!current?.id) return;
    try {
      const r: any = await getBpmn(current.id);
      const xml = r?.data != null ? String(r.data) : bpmn;
      downloadText(`${current.name || 'workflow'}.bpmn20.xml`, xml, 'application/xml');
      appendOperationLog('导出XML', `${current.name || current.id}`);
      message.success('已导出 BPMN XML');
    } catch {
      message.error('导出 XML 失败');
    }
  };

  const handleExportData = () => {
    if (!current) return;
    downloadText(
      `${current.name || 'workflow'}.flow.json`,
      JSON.stringify({ definition: current, nodes, links, bpmn, exportedAt: new Date().toISOString() }, null, 2),
      'application/json',
    );
    appendOperationLog('导出流程数据', `${current.name || current.id}`);
    message.success('已导出流程数据');
  };

  const handleSaveAsTemplate = () => {
    if (!current) return;
    const templates: any[] = JSON.parse(localStorage.getItem('wf_process_templates') || '[]');
    templates.unshift({
      id: `${Date.now()}`,
      name: current.name,
      defId: current.id,
      definition: current,
      nodes,
      links,
      bpmn,
      createdAt: new Date().toISOString(),
    });
    localStorage.setItem('wf_process_templates', JSON.stringify(templates.slice(0, 50)));
    appendOperationLog('存为模板', `${current.name || current.id}`);
    message.success('已存为本地模板');
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const xml = await file.text();
      const r: any = await importDefinition({ name: file.name.replace(/\.bpmn20?\.xml$/i, ''), bpmnXml: xml });
      if (r?.success === false) {
        message.error(r?.msg || '导入失败');
        return;
      }
      const historyItem = { time: new Date().toLocaleString(), file: file.name, result: '成功', defId: r?.data };
      const next = [historyItem, ...importHistory].slice(0, 100);
      setImportHistory(next);
      localStorage.setItem('wf_import_history', JSON.stringify(next));
      appendOperationLog('导入路径', file.name);
      message.success('导入成功');
      refresh();
    } catch {
      message.error('导入失败');
    }
  };

  const renderProcessCard = () => (
    <Space direction="vertical" style={{ width: '100%' }} size="middle">
      <Card title="流程卡片">
        <Descriptions bordered column={2} size="small">
          <Descriptions.Item label="流程名称">{current?.name || '-'}</Descriptions.Item>
          <Descriptions.Item label="状态">{STATUS_TAG(current?.status)}</Descriptions.Item>
          <Descriptions.Item label="版本">
            <Space size={4}>
              <span>v{current?.version ?? '-'}</span>
              {current?.id != null &&
                (String(current.id) === String(current.activeVersionId || current.id) ? (
                  <Tag color="gold">激活中</Tag>
                ) : (
                  <Tag>非激活</Tag>
                ))}
            </Space>
          </Descriptions.Item>
          <Descriptions.Item label="流程标识(procKey)">{current?.procKey || '-'}</Descriptions.Item>
          <Descriptions.Item label="路径类型">{metaLabels.wftype || current?.type || '-'}</Descriptions.Item>
          <Descriptions.Item label="对应表单">{metaLabels.formName || current?.formId || '未绑定'}</Descriptions.Item>
          <Descriptions.Item label="节点数">{nodes.length}</Descriptions.Item>
          <Descriptions.Item label="排序">{current?.sortOrder ?? '-'}</Descriptions.Item>
          <Descriptions.Item label="描述" span={2}>
            {current?.description || '暂无描述'}
          </Descriptions.Item>
        </Descriptions>
      </Card>
      <Space>
        <Button type="primary" onClick={() => setActiveTab('basic')}>
          编辑基础设置
        </Button>
        <Button onClick={() => setActiveTab('flow')}>打开流程画布</Button>
        {hasPerm('workflow_design_deploy') && (
          <Button disabled={!current?.formId} onClick={() => handlePublish(current?.id)}>
            发布
          </Button>
        )}
        {hasPerm('workflow_design_deploy') && (
          <Button disabled={!current?.formId} onClick={() => handleTest(current?.id)}>
            测试
          </Button>
        )}
        {hasPerm('workflow_design_deploy') && (current?.status === 1 || current?.status === 3) && (
          <Button danger onClick={() => handleWithdraw(current?.id)}>撤回</Button>
        )}
        {current?.procKey?.includes('odoc') && (
          <Button onClick={() => setProcessSetOpen(true)}>建文设置</Button>
        )}
      </Space>
    </Space>
  );

  const renderBasic = () => (
    <Card title="基础设置">
      {current ? (
        <Tabs
          size="small"
          items={[
            {
              key: 'baseInfo',
              label: '基本信息',
              children: (
                <>
                  <WorkflowDefForm
                    key={`${current.id}-${formRefresh}`}
                    mode="edit"
                    initialValues={current}
                    onSaved={() => {
                      setFormRefresh((f) => f + 1);
                      reloadCurrent();
                    }}
                    onSaveAsNewVersion={(id) => handleSaveAsNewVersion(id)}
                  />
                  {Number(current.isFree ?? 0) === 1 && (
                    <FreePoolSetting
                      key={`pool-${current.id}-${current.freeNodePoolSize ?? 5}`}
                      def={current}
                      onRebuild={(size) => {
                        const next = { ...current, freeNodePoolSize: size };
                        setCurrent(next);
                        setBpmn(buildDefaultBpmn(next));
                        message.info('已按新数量重建默认画布，请保存并点「发布」刷新流程部署');
                      }}
                    />
                  )}
                </>
              ),
            },
            {
              key: 'function',
              label: '功能设置',
              children: (
                <SettingForm
                  defId={current.id}
                  group="function"
                  fields={FUNCTION_SETTINGS_FIELDS}
                  nodes={nodes}
                  fieldsSource={formFieldList}
                  onSaved={() => {
                    setFormRefresh((f) => f + 1);
                    reloadCurrent();
                  }}
                />
              ),
            },
            {
              key: 'remind',
              label: '提醒设置',
              children: (
                <SettingForm
                  defId={current.id}
                  group="remind"
                  fields={REMIND_SETTINGS_FIELDS}
                  nodes={nodes}
                  fieldsSource={formFieldList}
                  onSaved={() => {
                    setFormRefresh((f) => f + 1);
                    reloadCurrent();
                  }}
                />
              ),
            },
            {
              key: 'annex',
              label: '附件设置',
              children: (
                <SettingForm
                  defId={current.id}
                  group="annex"
                  fields={ANNEX_SETTINGS_FIELDS}
                  nodes={nodes}
                  fieldsSource={formFieldList}
                  onSaved={() => {
                    setFormRefresh((f) => f + 1);
                    reloadCurrent();
                  }}
                />
              ),
            },
            {
              key: 'opinion',
              label: '签字意见',
              children: (
                <SettingForm
                  defId={current.id}
                  group="opinion"
                  fields={OPINION_SETTINGS_FIELDS}
                  nodes={nodes}
                  fieldsSource={formFieldList}
                  onSaved={() => {
                    setFormRefresh((f) => f + 1);
                    reloadCurrent();
                  }}
                />
              ),
            },
            {
              key: 'customPage',
              label: '自定义页面',
              children: (
                <SettingForm
                  defId={current.id}
                  group="customPage"
                  fields={CUSTOM_PAGE_SETTINGS_FIELDS}
                  nodes={nodes}
                  fieldsSource={formFieldList}
                  onSaved={() => {
                    setFormRefresh((f) => f + 1);
                    reloadCurrent();
                  }}
                />
              ),
            },
          ]}
        />
      ) : null}
    </Card>
  );

  const renderFormManage = () => (
    <Card title="表单管理">
      {current ? (
        <Tabs
          size="small"
          items={[
            {
              key: 'baseInfo',
              label: '基本信息',
              children: !current.formId ? (
                <div style={{ color: 'var(--th-text-tertiary, #999)' }}>
                  当前流程尚未绑定表单，请到「基础设置」选择对应表单。
                </div>
              ) : (
                <Table
                  rowKey={(r: any) => `${r.scope}|${r.fieldName}`}
                  size="small"
                  dataSource={formFieldList}
                  pagination={false}
                  columns={[
                    {
                      title: '作用域',
                      dataIndex: 'scope',
                      width: 120,
                      render: (s: string) => (s === 'main' ? '主表' : `明细表${String(s).replace('dt', '')}`),
                    },
                    { title: '字段名', dataIndex: 'fieldName' },
                    { title: '字段标签', dataIndex: 'fieldLabel' },
                  ]}
                />
              ),
            },
            {
              key: 'editField',
              label: '编辑字段',
              children: (
                <Space direction="vertical">
                  <Button
                    disabled={!current.formId}
                    onClick={() => {
                      if (!current.formId) return;
                      setFormDesignId(String(current.formId));
                      setFormDesignOpen(true);
                    }}
                  >
                    配置字段（Univer 表设计器）
                  </Button>
                  <Button type="link" onClick={() => setActiveTab('basic')}>
                    更换表单 »
                  </Button>
                </Space>
              ),
            },
            ...FORM_MANAGE_SETTINGS_FIELDS.map((f) => ({
              key: f.key,
              label: f.label || f.key,
              children: (
                <SettingForm
                  defId={current.id}
                  group="advanced"
                  fields={[f]}
                  nodes={nodes}
                  fieldsSource={formFieldList}
                  onSaved={() => {
                    setFormRefresh((v) => v + 1);
                    reloadCurrent();
                  }}
                />
              ),
            })),
          ]}
        />
      ) : null}
    </Card>
  );

  // 打开节点信息页签（供节点列表行点击复用）
  const openNodePanel = (nodeKey?: string) => {
    setSelectedNodeKey(nodeKey);
    setActiveTab('flow');
    setFlowSubTab('node');
  };

  // 列表 → 画布：切到「图形编辑」并把画布居中、闪烁高亮到该节点 / 该连线
  const locateNode = (nodeKey: string) => {
    setActiveTab('flow');
    setFlowSubTab('canvas');
    setFocusEvt({ seq: Date.now(), nodeKey });
  };
  const locateLink = (from: string, to: string) => {
    setActiveTab('flow');
    setFlowSubTab('canvas');
    setFocusEvt({ seq: Date.now(), link: { from, to } });
  };

  // 画布批量新增完成：特殊类型(2/5/6)画布只产出 0/1/3，需回写真实 nodeType；
  // 草稿期间填好的操作者 / 设置项也在此一并落库，再刷新列表。
  const handleNodesCreated = (
    created: {
      nodeKey: string;
      nodeType: number;
      operators?: WfNodeOperator[];
      extJson?: string;
    }[],
  ) => {
    if (!current?.id) return;
    // 路线 B：草稿期填好的语义一次性写进该节点的 BPMN `wf:node` 扩展，画布自动保存落库
    created.forEach((c) => {
      const ext = (() => {
        const el = elementOf(c.nodeKey);
        return el ? getWfNodeExt(el) || {} : {};
      })();
      const next: Record<string, any> = { ...ext };
      // 特殊类型（2/5/6）画布只产出 0/1/3，需回写真实 nodeType
      if (c.nodeType !== 0 && c.nodeType !== 1 && c.nodeType !== 3) {
        next.nodeType = String(c.nodeType);
      }
      // 草稿期间填好的操作者
      if (c.operators && c.operators.length) {
        next.operator = c.operators.map(operatorToExt);
      }
      // 草稿期间填好的设置项（操作菜单/表单内容/前后附加操作/7 个设置项等）
      if (c.extJson) {
        next.extJson = c.extJson;
      }
      writeNodeExt(c.nodeKey, next);
    });
    refreshNodes();
    refreshLinks();
  };

  // 画布设置项角标：把每个节点「已配置的设置项」映射成短标签，交给画布在节点右上角标注
  // （useMemo：仅当节点数据变化时才产生新对象，避免父级每次渲染都触发画布叠加层重绘）
  const nodeBadges = useMemo(
    () =>
      nodes.reduce<Record<string, string[]>>((acc, n) => {
        const b = configuredBadges(n);
        if (b.length) acc[n.nodeKey] = b;
        return acc;
      }, {}),
    [nodes],
  );

  const renderCanvas = () => (
    <React.Suspense fallback={<div style={{ padding: 24 }}>画布加载中...</div>}>
      <BpmnDesignerLazy
        defId={current!.id}
        procKey={current!.procKey}
        name={current!.name}
        bpmnXml={bpmn}
        // 只同步选中项，**不切页签**（点节点只在画布上高亮，由用户自己点页签查看），
        // 否则编辑态下每选一次就被弹走，没法在画布上连续操作。
        // 点节点：只选中该节点，并清掉上一次的出口选中（让右侧栏互斥显示节点 / 出口信息）
        onSelectNode={(k) => {
          setSelectedNodeKey(k);
          setSelectedLink(undefined);
        }}
        onSelectLink={(from, to) => setSelectedLink({ from, to })}
        renameNode={renameEvt}
        linkCommand={linkCmd}
        focusEvt={focusEvt}
        simulateEvt={simulateEvt}
        // 设计期测试入口已关闭：只保留发布，端到端验证走正式实例
        createNodesEvt={createNodesEvt}
        deleteNodeEvt={deleteNodeEvt}
        onNodesCreated={handleNodesCreated}
        nodeBadges={nodeBadges}
        onSaved={() => {
          refreshNodes();
          refreshLinks();
          // 保存后节点可能被删除，选中态可能指向已删 key → 顺手清空（文档 §6.5-7）
          setSelectedNodeKey(undefined);
        }}
        onDeployed={() => refresh()}
      />
    </React.Suspense>
  );

  // 「图形编辑」页签：左画布 + 右信息栏。点画布节点 / 连线即在右侧栏显示其
  // 节点操作信息 / 出口信息（按的画布属性面板），无需切换页签。
  const renderCanvasTab = () => {
    const currentNode = nodes.find((n) => n.nodeKey === selectedNodeKey);
    const currentLink =
      selectedLink &&
      links.find(
        (l) => String(l.fromNodeKey) === selectedLink.from && String(l.toNodeKey) === selectedLink.to,
      );

    return (
      <>
        {import.meta.env.DEV && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              padding: '6px 12px',
              marginBottom: 8,
              background: 'var(--th-warning-bg, #fffbe6)',
              border: '1px solid var(--th-warning-border, #ffe58f)',
              borderRadius: 4,
            }}
          >
            <span style={{ fontWeight: 600 }}>调试</span>
            <span>内置面板</span>
            <Switch checked={debugProps} onChange={setDebugProps} />
            <span>分屏 {debugSplit}%</span>
            <Slider
              min={20}
              max={80}
              value={debugSplit}
              onChange={setDebugSplit}
              disabled={!debugProps}
              style={{ width: 160 }}
            />
          </div>
        )}
        {current?.procDefId ? (
          <Alert
            type="warning"
            showIcon
            style={{ marginBottom: 8 }}
            message="设计器保存只更新草稿，运行期仍读已部署模型"
            description="网关类型、出口条件/默认出口等改动在「发布」前不会影响实际流转；请勿把草稿与已部署配置混为一谈。"
          />
        ) : null}
        <div
          className={`wf-flow-layout${debugProps ? ' debug-props' : ''}`}
          style={{ '--dbg-split': `${debugSplit}%` } as React.CSSProperties}
        >
        <div style={{ flex: 1, minWidth: 0, height: '100%' }}>{renderCanvas()}</div>
        <div className="wf-side-panel">
          <div className="wf-side-head">
            <span className="wf-side-title">
              {selectedNodeKey ? '节点信息' : '出口信息'}
            </span>
            {currentNode && (
              <Tag color="blue">{currentNode.nodeName || currentNode.nodeKey}</Tag>
            )}
          </div>
          <div className="wf-side-body">
            {currentNode ? (
              <NodeDetail
                defId={current!.id}
                node={currentNode}
                nodes={nodes}
                formFields={formFieldList}
                formId={current?.formId ? String(current.formId) : undefined}
                formName={metaLabels.formName}
                onSaved={(nk, name) => setRenameEvt({ seq: Date.now(), nodeKey: nk, name })}
                onPatch={(nk, patch) =>
                  setNodes((prev) => prev.map((n) => (n.nodeKey === nk ? { ...n, ...patch } : n)))
                }
                onOpenLayout={(nk) => openExcelDesign(nk)}
                // 「表单布局」tab 与「节点信息 → 设计」保持一致：先弹「设置表单内容」弹框
                onDesignFormContent={(n) => {
                  setFormContentNodeKey(n.nodeKey);
                  setFormContentOpen(true);
                }}
                activeTab={nodeDetailTab}
                onTabChange={setNodeDetailTab}
              />
            ) : currentLink ? (
              <LinkDetail
                defId={current!.id}
                nodes={nodes}
                links={links}
                selectedLink={selectedLink}
                formFields={formFieldList}
                onPatch={(linkId, patch) =>
                  setLinks((prev) => prev.map((l) => (l.id === linkId ? { ...l, ...patch } : l)))
                }
                onChanged={(change) => {
                  refreshLinks();
                  if (change) setLinkCmd({ seq: Date.now(), ...change });
                }}
                onLocate={locateLink}
              />
            ) : (
              <div className="wf-side-empty">
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description="在画布上点选「节点」或「连线」，可在此查看并编辑其信息"
                />
              </div>
            )}
          </div>
        </div>
      </div>
      </>
    );
  };

  // 流转设置：图形编辑 / 节点信息 / 出口信息 三个平级页签，选中节点三处联动。
  // · 画布页签「保持挂载」：rc-tabs 只在首次激活时挂载、之后切走不销毁（仅 display:none），
  //   所以来回切页签不会重建 modeler、不丢缩放/编辑态；默认停在画布页签，首帧即有真实尺寸，
  //   导入后的 fit-viewport 才准。
  // · 隐藏期间容器尺寸归零，切回时由 BpmnDesigner 内的 ResizeObserver 调 canvas.resized() 修正。
  // · 表单类页签限制最大宽度，避免在宽屏下单列表单被拉得过长。
  const PANEL_BOX = { maxWidth: 960, maxHeight: '72vh', overflow: 'auto' } as const;
  // 节点信息是可编辑宽表（13 列）：宽度撑满容器（不再写死上限），
  // 列宽由表格按内容给出 + scroll.x 横向滚动；高度由表格内部 scroll.y 自适应。
  const NODE_BOX = { width: '100%', maxHeight: '72vh', overflow: 'auto' } as const;
  // 版本控制工具条（流转设置页签栏右侧）：版本下拉（切换=跳转 defId）+ 另存新版本 + 版本对比。
  // 激活中标记：defId === activeVersionId（锚点为空时单版本流程自身即激活）。
  const renderVersionBar = () => {
    if (!current) return null;
    const activeId = String(current.activeVersionId || current.id);
    const statusTag = (s?: number) =>
      s === 1 ? (
        <Tag color="green">已发布</Tag>
      ) : s === 3 ? (
        <Tag color="blue">测试</Tag>
      ) : (
        <Tag color="default">草稿</Tag>
      );
    return (
      <Space size="small" style={{ marginRight: 8 }}>
        <span style={{ color: 'var(--th-text-tertiary, #999)' }}>版本</span>
        <Select
          size="small"
          style={{ minWidth: 170 }}
          value={String(current.id)}
          onChange={async (id) => {
            if (String(id) === String(current.id)) return;
            try {
              const r: any = await activateVersion(id);
              if (r?.success === false) {
                message.error('切换版本失败');
                return;
              }
              // 先刷新定义列表（各版本 activeVersionId 已变），再跳转由 defId effect 加载该版本内容
              refresh();
              history.push(`/formmode/workflowdesign?defId=${id}`);
            } catch {
              message.error('切换版本失败');
            }
          }}
          options={versions.map((v) => ({
            value: String(v.id),
            label: (
              <span>
                v{v.version ?? '-'} {statusTag(v.status)}
                {String(v.id) === activeId ? <Tag color="gold">激活中</Tag> : null}
              </span>
            ),
          }))}
        />
        <Button size="small" type="primary" onClick={() => handleSaveAsNewVersion(current.id)}>
          另存为新版本
        </Button>
        {versions.length > 1 && (
          <Button size="small" onClick={() => setVersionDiffOpen(true)}>
            版本对比
          </Button>
        )}
        <Dropdown
          menu={{
            items: [
              { key: 'exportXml', label: '导出 XML' },
              { key: 'exportData', label: '导出流程数据' },
              { key: 'importPath', label: '导入路径' },
              { key: 'importBase', label: '导入基础数据' },
              { key: 'template', label: '存为模板' },
              { key: 'importHistory', label: '历史导入记录' },
              { key: 'baseData', label: '工作流程基础数据' },
              { key: 'operationLog', label: '操作日志' },
            ],
            onClick: ({ key }) => {
              if (key === 'exportXml') handleExportBpmn();
              else if (key === 'exportData') handleExportData();
              else if (key === 'importPath' || key === 'importBase') importFileRef.current?.click();
              else if (key === 'template') handleSaveAsTemplate();
              else if (key === 'importHistory') setImportHistoryOpen(true);
              else if (key === 'baseData') setBaseDataOpen(true);
              else if (key === 'operationLog') setOperationLogOpen(true);
            },
          }}
        >
          <Button size="small">更多 »</Button>
        </Dropdown>
        <input ref={importFileRef} type="file" accept=".xml,.bpmn" style={{ display: 'none' }} onChange={handleImportFile} />
      </Space>
    );
  };

  const renderFlow = () => (
    <Tabs
      size="small"
      activeKey={flowSubTab}
      onChange={setFlowSubTab}
      items={[
        {
          key: 'canvas',
          label: '图形编辑',
          children: renderCanvasTab(),
        },
        {
          key: 'node',
          label: '节点信息',
          children: (
            <div style={NODE_BOX}>
              <NodeInfoPanel
                defId={current!.id}
                nodes={nodes}
                selectedNodeKey={selectedNodeKey}
                onSelect={(k) => setSelectedNodeKey(k)}
                formFields={formFieldList}
                formId={current?.formId ? String(current.formId) : undefined}
                formName={metaLabels.formName}
                onLocate={locateNode}
                onCreateNodes={(list) => fireCreateNodes(list)}
                // 写库成功后只就地更新该节点，不做整表 refresh → 不闪动、不丢滚动位置
                onPatch={(nodeKey, patch) =>
                  setNodes((prev) =>
                    prev.map((n) => (n.nodeKey === nodeKey ? { ...n, ...patch } : n)),
                  )
                }
                onDeleteNode={handleDeleteNode}
                onReorder={handleReorderNodes}
                onGenerateLayout={(nk) => openExcelDesign(nk)}
                // 「表单内容 → 设计」改为打开弹框（显示模式 / 显示模板设置），弹框内再进布局设计器
                onDesignFormContent={(n) => {
                  setFormContentNodeKey(n.nodeKey);
                  setFormContentOpen(true);
                }}
                // 名称改动回写画布节点标签（沿用既有 renameEvt 通道）
                onSaved={(nodeKey, name) => setRenameEvt({ seq: Date.now(), nodeKey, name })}
              />
            </div>
          ),
        },
        {
          key: 'link',
          label: '出口信息',
          children: (
            <div style={PANEL_BOX}>
              <LinkInfoPanel
                defId={current!.id}
                nodes={nodes}
                links={links}
                selectedNodeKey={selectedNodeKey}
                selectedLink={selectedLink}
                onSelect={setSelectedNodeKey}
                formFields={formFieldList}
                onLocate={locateLink}
                onPatch={(linkId, patch) =>
                  setLinks((prev) =>
                    prev.map((l) => (l.id === linkId ? { ...l, ...patch } : l)),
                  )
                }
                onChanged={(change) => {
                  refreshLinks();
                  if (change) setLinkCmd({ seq: Date.now(), ...change });
                }}
              />
            </div>
          ),
        },
      ]}
    />
  );

  const renderArchiveRecall = () => (
    <Card title="归档与撤回">
      {current && (
        <ArchiveRecallPanel
          key={`${current.id}-${formRefresh}`}
          defId={current.id}
          archiveManage={current.archiveManage}
          recallManage={current.recallManage}
          nodes={nodes}
          onSaved={() => {
            setFormRefresh((f) => f + 1);
            reloadCurrent();
          }}
        />
      )}
    </Card>
  );

  const renderAdvanced = () => (
    <Card
      title={`高级设置（${current?.name}）`}
      extra={
        hasPerm('workflow_design_deploy') ? (
          <Space size={4}>
            <Button type="primary" size="small" onClick={() => handlePublish(current?.id)}>
              发布
            </Button>
            <Button size="small" onClick={() => handleTest(current?.id)}>
              测试
            </Button>
            {(current?.status === 1 || current?.status === 3) && (
              <Button size="small" danger onClick={() => handleWithdraw(current?.id)}>
                撤回
              </Button>
            )}
          </Space>
        ) : null
      }
    >
      <Tabs
        size="small"
        items={ADVANCED_TAB_GROUPS.map((tab) => ({
          key: tab.key,
          label: tab.label,
          children: current ? (
            tab.key === 'numberSet' ? (
              <ProcessNumberSettings
                defId={current.id}
                links={links}
                nodes={nodes}
                formFields={(formFieldList || []).map((x: any) => ({
                  scope: String(x.scope || 'main'),
                  fieldName: String(x.fieldName || ''),
                  fieldLabel: String(x.fieldLabel || x.fieldName || ''),
                  fieldId: x.fieldId ? String(x.fieldId) : undefined,
                  fieldHtmlType: Number(x.fieldHtmlType ?? 0) || undefined,
                  fieldType: Number(x.fieldType ?? 0) || undefined,
                  browType: Number(x.browType ?? 0) || undefined,
                }))}
                onDesignFields={() => {
                  if (!current.formId) {
                    message.warning('当前流程未关联表单，请先在「基础设置」选择表单');
                    return;
                  }
                  setFormDesignId(String(current.formId));
                  setFormDesignOpen(true);
                }}
                onSaved={() => {
                  setFormRefresh((f) => f + 1);
                  reloadCurrent();
                }}
              />
            ) : tab.key === 'superviseSet' ? (
              <SuperviseSetSettings defId={current.id} />
            ) : (
              <SettingForm
                defId={current.id}
                group="advanced"
                fields={tab.fields}
                nodes={nodes}
                fieldsSource={formFieldList}
                onSaved={() => {
                  setFormRefresh((f) => f + 1);
                  reloadCurrent();
                }}
              />
            )
          ) : null,
        }))}
      />
    </Card>
  );

  return (
    <PageContainer
      header={{ title: '流程设计器', subTitle: '定义 / 节点 / 字段权限 / 表单（对接 blade-workflow）' }}
    >
      {current ? (
        <Tabs
          activeKey={activeTab}
          onChange={setActiveTab}
          tabBarExtraContent={renderVersionBar()}
          items={[
            { key: 'processCard', label: '流程卡片', children: renderProcessCard() },
            { key: 'basic', label: '基础设置', children: renderBasic() },
            { key: 'formManage', label: '表单管理', children: renderFormManage() },
            { key: 'flow', label: '流转设置', children: renderFlow() },
            { key: 'archiveRecall', label: '归档与撤回', children: renderArchiveRecall() },
            { key: 'advanced', label: '高级设置', children: renderAdvanced() },
          ]}
        />
      ) : (
        <Card>请先从流程列表点击一条流程进入设计</Card>
      )}

      {/* 表单管理：配置字段（内嵌表设计器，不打开新页签） */}
      <Modal
        title="配置字段"
        open={formDesignOpen}
        onCancel={() => setFormDesignOpen(false)}
        width="90vw"
        style={{ top: 24 }}
        styles={{ body: { height: '78vh', padding: 0 } }}
        footer={null}
        destroyOnHidden
      >
        {formDesignOpen && formDesignId ? (
          <TableDesign
            formId={formDesignId}
            embedded
            onClose={() => setFormDesignOpen(false)}
            onSaved={() => {
              setFormDesignOpen(false);
              // 表单结构变化，刷新表单管理页签的字段列表
              if (current?.formId) {
                fieldDefinitionApi.getByFormId(String(current.formId)).then((r: any) => {
                  setFormFieldList(
                    // 同上：getByFormId 返回的是数组本身，用 pickPayload 兜住各种包装形态
                    (pickPayload(r) || []).map((f: any) => {
                      const dt = Number(f.detailTable ?? f.detailtable ?? 0);
                      return {
                        scope: dt > 0 ? `dt${dt}` : 'main',
                        fieldName: f.fieldName || f.fieldDbName,
                        fieldLabel: f.fieldLabel || f.fieldName || f.fieldDbName,
                      };
                    }),
                  );
                });
              }
            }}
          />
        ) : null}
      </Modal>

      {/* 「表单内容 → 设计」弹框（核心版，仿 既有规范 设置表单内容）：显示模式 + 显示模板设置 */}
      <FormContentDesignModal
        open={formContentOpen}
        defId={current?.id}
        nodes={nodes}
        node={nodes.find((n) => n.nodeKey === formContentNodeKey)}
        formId={current?.formId ? String(current.formId) : undefined}
        formName={metaLabels.formName}
        onClose={() => setFormContentOpen(false)}
        onPatch={(nk, patch) =>
          setNodes((prev) => prev.map((n) => (n.nodeKey === nk ? { ...n, ...patch } : n)))
        }
        // 显示模板框/加号 → 直接进入现有布局设计器
        onOpenLayout={(nk) => openExcelDesign(nk)}
        // 显示模板【初始化】→ 先走模板/字段属性向导
        onEditLayout={(nk) => openInitWizard(nk)}
        // 【设置字段属性】→ 切到节点信息并直接落到「字段权限」页签
        onOpenFieldPerm={(nk) => {
          setFormContentOpen(false);
          openNodePanel(nk);
          setNodeDetailTab('perm');
        }}
        // 【节点意见 → 去设置】→ 切到节点信息并落到「节点设置」页签（复用签字意见设置）
        onOpenNodeSetting={(nk) => {
          setFormContentOpen(false);
          openNodePanel(nk);
          setNodeDetailTab('settings');
        }}
        // 「同步节点」会改写其它节点的 extJson，完成后需刷新节点列表
        onSynced={refreshNodes}
      />

      {/* 显示模板 → 初始化：仿 既有规范 的四步向导（模式 / 样式模板 / 字段属性 / 完成） */}
      <InitTemplateWizard
        open={initWizardOpen}
        formId={current?.formId ? String(current.formId) : undefined}
        formName={metaLabels.formName}
        nodeName={nodes.find((n) => n.nodeKey === initWizardNodeKey)?.name}
        onCancel={() => setInitWizardOpen(false)}
        onFinish={handleInitWizardFinish}
      />

      {/* 生成表单布局：节点级 Excel 布局设计器（Modal 内嵌完整 Univer 设计器，布局按 nodeKey 隔离） */}
      <Modal
        className="wf-excel-design-modal"
        zIndex={1200}
        title={`生成表单布局（节点：${excelDesignNodeKey ?? ''}）`}
        open={excelDesignOpen}
        // 关闭焦点锁定：内嵌 Univer 的「公式」等下拉是挂到 document.body 的
        // Radix Portal 浮层；antd 默认 focus trap 会把焦点抢回本 Modal，
        // Radix DismissableLayer 据此判定 focusOutside → 下拉一开即关。
        // 注意必须走 focusable.trap（antd Modal.js 末尾会用 mergedFocusable.trap
        // 覆盖 restProps 里的 focusTrap，直接写 focusTrap={false} 无效）。
        focusable={{ trap: false }}
        onCancel={() => {
          setExcelDesignOpen(false);
          excelSaveRef.current = null;
        }}
        width="92vw"
        style={{ top: 24 }}
        // overflow:hidden 兜底：内嵌设计器的高度链由 workflowDesign.css 打通，
        // 防止 Univer 画布固有高度再次把内容撑出弹窗、污染整页滚动
        styles={{ body: { height: '82vh', padding: 0, overflow: 'hidden' } }}
        // 底部固定「保存 / 关闭」：保存直接走 ExcelDesign 的 handleSave，不依赖 Univer 原生 ribbon
        footer={
          <Space>
            <Button
              onClick={() => {
                setExcelDesignOpen(false);
                excelSaveRef.current = null;
              }}
            >
              关闭
            </Button>
            <Button type="primary" loading={excelSaving} onClick={handleExcelSave}>
              保存
            </Button>
          </Space>
        }
        destroyOnHidden
      >
        {excelDesignOpen && excelDesignNodeKey && current?.formId ? (
          <React.Suspense fallback={<div style={{ padding: 24 }}>设计器加载中...</div>}>
            <ExcelDesignLazy
              formId={current.formId ? String(current.formId) : undefined}
              formName={metaLabels.formName}
              nodeKey={excelDesignNodeKey}
              embedded
              autoInitConfig={excelAutoInitConfig}
              initialLayoutData={excelInitialLayout}
              onReady={(api: { save: () => Promise<boolean> }) => {
                excelSaveRef.current = api?.save || null;
              }}
              onSaved={() => syncLayoutRequiredToBpmn(excelDesignNodeKey)}
            />
          </React.Suspense>
        ) : null}
      </Modal>

      {/* 版本差异对比弹窗：当前版本 vs 选定版本（节点/出口 增删改） */}
      <VersionDiffModal
        open={versionDiffOpen}
        onCancel={() => setVersionDiffOpen(false)}
        sourceDefId={current?.id != null ? String(current.id) : undefined}
        sourceVersion={current?.version}
        versions={versions.map((v) => ({
          id: String(v.id),
          version: v.version,
          status: v.status,
        }))}
      />

      {/* 流程模拟运行（设计期校验：带模拟表单数据走查节点/网关条件，回写节点测试状态） */}
      <SimulateModal
        open={simulateOpen}
        defId={current?.id}
        nodes={nodes}
        formFields={formFieldList}
        onClose={() => setSimulateOpen(false)}
        onSaved={refreshNodes}
        onPlayPath={playSimPath}
      />

      {/* 流程测试（真实引擎 + 真实表单 + 测试态标记） */}
      <WorkflowTestModal
        open={testOpen}
        defId={current?.id}
        defName={current?.name}
        formId={current?.formId}
        onClose={() => setTestOpen(false)}
      />

      {/* 流程建文设置：套红/签章/取号/版式/密级字段引用等公文开关（按 defId 配置） */}
      <ProcessSetModal
        open={processSetOpen}
        defId={current?.id}
        onClose={() => setProcessSetOpen(false)}
      />

      <Modal title="工作流程基础数据" open={baseDataOpen} footer={null} onCancel={() => setBaseDataOpen(false)}>
        <Descriptions bordered column={2} size="small">
          <Descriptions.Item label="流程名称">{current?.name || '-'}</Descriptions.Item>
          <Descriptions.Item label="定义ID">{String(current?.id || '-')}</Descriptions.Item>
          <Descriptions.Item label="流程Key">{current?.procKey || '-'}</Descriptions.Item>
          <Descriptions.Item label="表单ID">{String(current?.formId || '-')}</Descriptions.Item>
          <Descriptions.Item label="节点数">{nodes.length}</Descriptions.Item>
          <Descriptions.Item label="出口数">{links.length}</Descriptions.Item>
          <Descriptions.Item label="版本">{current?.version ?? '-'}</Descriptions.Item>
          <Descriptions.Item label="状态">{STATUS_TAG(current?.status)}</Descriptions.Item>
        </Descriptions>
      </Modal>

      <Modal title="历史导入记录" open={importHistoryOpen} footer={null} onCancel={() => setImportHistoryOpen(false)}>
        {importHistory.length ? (
          <Table
            size="small"
            pagination={false}
            rowKey={(_, i) => String(i)}
            dataSource={importHistory}
            columns={[
              { title: '时间', dataIndex: 'time' },
              { title: '文件', dataIndex: 'file' },
              { title: '结果', dataIndex: 'result' },
              { title: '新定义ID', dataIndex: 'defId', render: (v) => (v == null ? '-' : String(v)) },
            ]}
          />
        ) : (
          <Empty description="暂无导入记录" />
        )}
      </Modal>

      <Modal title="操作日志" open={operationLogOpen} footer={null} onCancel={() => setOperationLogOpen(false)}>
        {operationLogs.length ? (
          <Table
            size="small"
            pagination={false}
            rowKey={(_, i) => String(i)}
            dataSource={operationLogs}
            columns={[
              { title: '时间', dataIndex: 'time' },
              { title: '操作', dataIndex: 'action' },
              { title: '详情', dataIndex: 'detail' },
            ]}
          />
        ) : (
          <Empty description="暂无操作记录" />
        )}
      </Modal>
    </PageContainer>
  );
};

export default WorkflowDesignPage;
