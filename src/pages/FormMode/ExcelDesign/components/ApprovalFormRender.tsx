import React, { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Button, Modal, Result, Spin } from 'antd';
import { getFormLayout } from '@/services/formmode/formLayoutApi';
import ExcelPreview, { NodePermissionResolver } from './ExcelPreview';
import ProcessNumberControl from './ProcessNumberControl';
import { collectFieldValues, expandInitialValues } from '../utils/collectFieldValues';
// 自定义函数（workflow_formula）：公式结果进入提交载荷时需按表单作用域求值
import { useCustomFunctionResolver } from '../utils/customFunctionRuntime';
import { renderForm, renderFormPreview } from '@/services/workflow';

/**
 * 明细表字段筛选：按节点「显示时」规则（detailFilters）隐藏不匹配的明细行。
 * 按「明细表数据根据操作者筛选显示」。纯数据变换，永不抛异常：
 * 当布局缺该明细表或规则字段不在布局内时，安全跳过该规则/明细表，不误删数据。
 *
 * 数据键形如 `dt{idx}__r{n}__{sheetId}__{row}__{col}`；规则按 (dt, fieldName) 命中单元格坐标。
 */
const applyDetailFilter = (
  dataJson: Record<string, any> | undefined,
  filters: any[] | undefined,
  layout: any,
): Record<string, any> => {
  if (!dataJson || !filters || !filters.length || !layout) return dataJson || {};

  // 1) 明细表 fieldName → 单元格坐标（取首个命中字段格）
  const fieldMap = new Map<number, Map<string, { sid: string; r: string; c: string }>>();
  const detailTables = layout?.detailTables || {};
  Object.keys(detailTables).forEach((dk) => {
    const idx = Number(dk);
    const sub = detailTables[dk];
    const sheets = sub?.sheets;
    if (!sheets) return;
    const m = new Map<string, { sid: string; r: string; c: string }>();
    (sub.sheetOrder || Object.keys(sheets)).forEach((sid: string) => {
      const sheet = sheets[sid];
      const cellData = sheet?.cellData || {};
      Object.entries(cellData).forEach(([rk, rowData]) => {
        Object.entries((rowData as any) || {}).forEach(([ck, cell]) => {
          const meta = (cell as any)?.fieldMeta;
          if (!meta || !meta.fieldName) return;
          const t = meta.cellType;
          if (t != null && t !== '' && t !== 'field') return;
          if (!m.has(String(meta.fieldName))) {
            m.set(String(meta.fieldName), { sid: String(sheet.id ?? sid), r: rk, c: ck });
          }
        });
      });
    });
    fieldMap.set(idx, m);
  });

  // 2) 规则按明细表分组
  const rulesByDt = new Map<number, any[]>();
  filters.forEach((f) => {
    const dt = Number(f.dtIndex);
    if (!rulesByDt.has(dt)) rulesByDt.set(dt, []);
    rulesByDt.get(dt)!.push(f);
  });

  const out: Record<string, any> = { ...dataJson };
  rulesByDt.forEach((rules, dt) => {
    const fm = fieldMap.get(dt);
    if (!fm) return; // 布局无该明细表 → 无法判定，安全跳过
    const rowSet = new Set<number>();
    Object.keys(out).forEach((k) => {
      const mm = new RegExp(`^dt${dt}__r(\\d+)__`).exec(k);
      if (mm) rowSet.add(Number(mm[1]));
    });
    rowSet.forEach((n) => {
      const pass = rules.every((rule) => {
        const cell = fm.get(String(rule.fieldName));
        if (!cell) return true; // 规则字段不在布局内：视为不约束该行，避免误删
        const v = out[`dt${dt}__r${n}__${cell.sid}__${cell.r}__${cell.c}`];
        const targets = String(rule.compareValue ?? '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        if (!targets.length) return true;
        const sv = v == null ? '' : String(v);
        const hit = targets.includes(sv);
        const contains = targets.some((t) => sv.includes(t));
        switch (Number(rule.compareType)) {
          case 1: return hit; // 等于
          case 2: return !hit; // 不等于
          case 3: return contains; // 包含
          case 4: return !contains; // 不包含
          default: return hit;
        }
      });
      if (!pass) {
        Object.keys(out).forEach((k) => {
          if (new RegExp(`^dt${dt}__r${n}__`).test(k)) delete out[k];
        });
      }
    });
  });
  return out;
};

/**
 * 从 render 请求的异常里尽量提取可读错误信息。
 *
 * 后端业务异常（如「该流程为测试数据，无权办理」「流程实例不存在」）经网关 /
 * errorHandler 后通常挂在 `msg`；axios 原始响应在 `response.data.msg`；
 * 网络层错误在 `message`。布局缺失（成功但无数据）不在此列 —— 那走 applyPkg 的
 * `!pkg` 分支，不属于「请求失败」，不应被当成错误。
 */
const extractRenderError = (e: any): string => {
  if (!e) return '渲染失败，请稍后重试';
  if (typeof e === 'string') return e;
  const msg = e?.msg ?? e?.response?.data?.msg ?? e?.message;
  return msg || '渲染失败，请稍后重试';
};

/**
 * 审批态「真实流程表单」渲染（可内嵌）
 *
 * 把 `ExcelPreviewPage` 里的**审批态渲染**分支抽成可复用组件：
 * 按 `instanceId`（+ 可选 taskId）从服务端 `GET /form/render` 拉渲染包
 * （布局 layoutJson + 业务数据 dataJson + 节点字段权限 fieldPerms），
 * 用权限函数驱动 `ExcelPreview` 的字段可见 / 只读 / 必填，并回填业务数据。
 *
 * 用途：流程测试页右侧展示真实流程表单界面（按「自动测试」页右侧的表单）。
 *
 * 注：以 `standalone` 渲染（不套 Modal），便于直接内嵌到任意面板 / 分栏中。
 */
export interface ApprovalFormRenderProps {
  /** 19 位雪花 ID：后端以字符串下发，务必保持字符串，转 number 会丢精度 */
  instanceId: string | number;
  /** 流程定义ID（表单侧流程编号控件据此读取编号字段配置） */
  defId?: any;
  taskId?: number;
  /** 传入则用它作为当前节点，否则用渲染包回传的 nodeKey */
  nodeKey?: string;
  /** 只读（默认 true：测试页仅展示） */
  readOnly?: boolean;
  /** 隐藏 ExcelPreview 自带头部/操作栏，由外层统一提供节点栏与操作按钮（嵌套到「流程表单面板」时用） */
  hideHeader?: boolean;
  /** 渲染包加载完成回调：外层据此渲染「节点表单情况」栏与操作按钮 */
  onPackage?: (pkg: any) => void;
  /**
   * 表单值变化回调（可编辑态使用）：外层据此实时读取用户填写的值。
   * 用于流程测试页「手动测试」——提交时把用户改过的值作为流程变量下发引擎。
   */
  onValuesChange?: (values: Record<string, any>) => void;
  /**
   * 预览模式（无需实例）：传入流程定义ID + 表单ID 即可渲染该节点的流程表单布局，
   * 不创建测试实例；与 `instanceId` 互斥。用于测试页「选好流程/发起人即打开表单查看」。
   */
  previewDefId?: number | string;
  previewFormId?: number | string;
  /**
   * 是否来自「测试入口」（方案 §6.4 C8 + C12）。
   * 测试面板 / 真人模式必须传 true —— 否则后端对 is_test=1 的实例拒绝渲染；
   * 生产办理页与发起页**不传**。
   */
  testMode?: boolean;
  /**
   * 布局级必填校验**通过后**的回调。
   * 由外层自绘「提交」按钮时经 ref.submit() 触发；校验不通过不会回调。
   *
   * @param values      原始表单值（key = 单元格坐标 `{sheetId}__{row}__{col}`）
   * @param fieldValues 同一份值的「字段名 → 值」（供流程变量/出口条件 UEL 使用）
   */
  onSubmit?: (values: Record<string, any>, fieldValues: Record<string, any>) => void;
}

  /** 命令式句柄：外层用自绘按钮触发与内置按钮同样的必填校验 */
export interface ApprovalFormHandle {
  /** 跑布局级必填校验；通过则回调 onSubmit(values) */
  submit: () => void;
  /** 打开打印预览（用已配置的打印布局 layouttype=4 渲染；无打印布局时回退屏显布局） */
  print: () => void;
}

const ApprovalFormRenderContent = React.forwardRef<ApprovalFormHandle, ApprovalFormRenderProps>(({
  instanceId,
  defId,
  taskId,
  nodeKey,
  readOnly = true,
  hideHeader = false,
  onPackage,
  onValuesChange,
  onSubmit,
  previewDefId,
  previewFormId,
  testMode,
}, ref) => {
  /** 内层 ExcelPreview 的命令式句柄（ref.submit → 必填校验 → onSubmit 回调） */
  const previewRef = useRef<any>(null);
  const [layoutData, setLayoutData] = useState<any>(null);
  const [nodePermission, setNodePermission] = useState<NodePermissionResolver | undefined>(undefined);
  const [values, setValues] = useState<Record<string, any>>({});
  const [pkgNodeKey, setPkgNodeKey] = useState<string | undefined>();
  /** 渲染包里的表单ID（workflow_bill.id）：自定义函数按表单作用域加载的依据 */
  const [pkgFormId, setPkgFormId] = useState<string | undefined>(undefined);
  /** 版本快照字段清单（快照命中时下发）：裁剪初始值，只渲染版本内字段 */
  const [pkgFieldNames, setPkgFieldNames] = useState<string[] | undefined>(undefined);
  /** 节点表单页边距 / 移动模板（来自渲染包 settings.formContent） */
  const [formMargin, setFormMargin] = useState<any>(undefined);
  const [mobileTemplate, setMobileTemplate] = useState<any>(undefined);
  /** 打印预览：用已配置的打印布局（layouttype=4）只读渲染 */
  const [printOpen, setPrintOpen] = useState(false);
  const [printLayoutData, setPrintLayoutData] = useState<any>(null);
  // 命令式句柄必须在 state 声明之后（否则 TDZ：Cannot access 'layoutData' before initialization）
  useImperativeHandle(ref, () => ({
    submit: () => previewRef.current?.submit?.(),
    print: () => {
      // 打印布局在 applyPkg 时已异步取好；若取不到则回退屏显布局，保证能打印
      setPrintLayoutData(printLayoutData || layoutData);
      setPrintOpen(true);
    },
  }), [layoutData, printLayoutData]);
  // 自定义函数（workflow_formula）：随表单作用域加载，供预览渲染与提交载荷求值
  const customFns = useCustomFunctionResolver(pkgFormId);
  const [loading, setLoading] = useState(true);
  const [done, setDone] = useState(false);
  /** render 请求失败时的真实错误文案（成功但无数据不算）；用于替代误导性的「暂无节点布局」 */
  const [renderError, setRenderError] = useState<string | undefined>();

  // onPackage 放进 ref：父组件常传内联箭头函数，若进 useEffect 依赖会每次重渲染都重拉渲染包
  const onPackageRef = useRef<ApprovalFormRenderProps['onPackage']>(undefined);
  onPackageRef.current = onPackage;

  const isPreview = previewDefId != null && previewFormId != null;

  useEffect(() => {
    let alive = true;
    // 每次重新请求都先清掉上一次的错误（成功路径与失败路径都会按需置位）
    setRenderError(undefined);
    // 把渲染包转换成组件状态（render 与 preview 共用同一套解析逻辑）
    const applyPkg = (res: any) => {
      const pkg = res?.data;
      if (!alive) return;
      if (!pkg) {
        setLayoutData(null);
        setPkgFieldNames(undefined);
        onPackageRef.current?.(null);
        return;
      }
      setPkgNodeKey(pkg.nodeKey);
      setFormMargin(pkg.formMargin || undefined);
      setMobileTemplate(pkg.mobileTemplate || undefined);
      // 渲染包带 formId（workflow_bill.id）：用于按表单作用域加载自定义函数
      setPkgFormId(pkg.formId ? String(pkg.formId) : undefined);
      setPkgFieldNames(Array.isArray(pkg.fieldNames) && pkg.fieldNames.length ? pkg.fieldNames : undefined);
      onPackageRef.current?.(pkg);
      let layout: any = null;
      try {
        layout = pkg.layoutJson ? JSON.parse(pkg.layoutJson) : null;
      } catch {
        layout = null;
      }
      setLayoutData(layout);
      // 打印布局（layouttype=4）：异步取，取不到/类型不为4时保持 null（打印回退屏显布局）
      setPrintLayoutData(null);
      if (pkg.formId && pkg.nodeKey) {
        // 打印布局同样按实例版本快照取，避免旧单打印出当前新字段
        getFormLayout(String(pkg.formId), 4, pkg.nodeKey, undefined, pkg.formVersion || undefined).then((res: any) => {
          if (!alive || res?.data?.layoutType !== 4 || !res.data.layoutJson) return;
          try { setPrintLayoutData(JSON.parse(res.data.layoutJson)); } catch { /* 忽略坏 JSON */ }
        }).catch(() => { /* 打印布局可选，失败静默回退 */ });
      }
      // 明细表「显示时」字段筛选：隐藏不匹配规则的明细行（不影响原始 dataJson 之外的数据）
      setValues(applyDetailFilter(pkg.dataJson, pkg.detailFilters, layout));
      // 构建节点权限解析器：B5 行级按「scope|field」登记，解析时 dt{idx}_r{row} → dt{idx} → main 回退
      const permByScopeField = new Map<string, any>();
      (pkg.fieldPerms || []).forEach((p: any) => {
        permByScopeField.set(`${p.scope || 'main'}|${p.fieldName}`, p);
      });
      const scopeChain = (scope?: string): string[] => {
        const s = scope || 'main';
        if (/^dt\d+_r\d+$/.test(s)) return [s, s.replace(/_r\d+$/, ''), 'main'];
        if (/^dt\d+$/.test(s)) return [s, 'main'];
        return ['main'];
      };
      setNodePermission(() => (fieldName: string, scope?: string) => {
        for (const sc of scopeChain(scope)) {
          const p = permByScopeField.get(`${sc}|${fieldName}`);
          if (p) {
            // 三维度（visible/editable/required）为权威值；三者全缺省视为老数据，回退到 perm 兼容列
            const legacy = p.visible == null && p.editable == null && p.required == null;
            const visible = legacy ? p.perm !== 0 : !!p.visible;
            const editable = legacy ? p.perm === 2 || p.perm === 3 : !!p.editable;
            const required = legacy ? p.perm === 3 : !!p.required;
            return { readonly: !editable, required, hidden: !visible };
          }
        }
        return undefined;
      });
    };

    // 预览模式：按 流程定义 + 表单 + 节点 取布局，不创建实例
    if (isPreview) {
      setLoading(true);
      setDone(false);
      renderFormPreview(previewDefId as any, previewFormId as any, nodeKey)
        .then(applyPkg)
        .catch((e: any) => {
          if (alive) {
            setLayoutData(null);
            setPkgFieldNames(undefined);
            setRenderError(extractRenderError(e));
          }
        })
        .finally(() => {
          if (alive) {
            setLoading(false);
            setDone(true);
          }
        });
      return () => {
        alive = false;
      };
    }

    // 无效实例 ID（-1 / 0 / 空）不发起渲染请求：避免后端因「实例不存在」抛业务异常，
    // 被框架（BladeRestExceptionTranslator 对 ServiceException 标 BAD_REQUEST）映射为 HTTP 400 噪音。
    if (instanceId == null || Number(instanceId) <= 0) {
      setLoading(false);
      setDone(true);
      setLayoutData(null);
      setPkgFieldNames(undefined);
      onPackageRef.current?.(null);
      return;
    }
    setLoading(true);
    setDone(false);
    // testMode 透传：测试面板 / 真人模式要渲染 is_test=1 的实例；生产办理页不传 → 后端拒绝渲染测试单
    renderForm(instanceId, taskId, nodeKey, testMode)
      .then(applyPkg)
      .catch((e: any) => {
        if (alive) {
          setLayoutData(null);
          setPkgFieldNames(undefined);
          setRenderError(extractRenderError(e));
        }
      })
      .finally(() => {
        if (alive) {
          setLoading(false);
          setDone(true);
        }
      });
    return () => {
      alive = false;
    };
  }, [instanceId, taskId, nodeKey, isPreview, previewDefId, previewFormId, testMode]);

  // initialValues 仅依赖「布局 + 业务数据快照」，二者在渲染包回来后引用稳定；
  // 用 useMemo 固定引用（放在所有提前 return 之前，遵守 Hooks 规则，避免 hook 数量随条件分支变化），
  // 避免父组件每次重渲染都生成新对象 → 触发 ExcelPreview 的 [initialValues] 合并 effect →
  // onValuesChange 通知外层 → 外层 setFormValues → 重渲染 → 新 initialValues … 的死循环。
  const initialValues = useMemo(
    () => expandInitialValues(layoutData || {}, values, pkgFieldNames),
    [layoutData, values, pkgFieldNames],
  );

  // 编号字段必填口径与 ExcelPreview 一致：节点权限优先，未配置时回退布局 fieldAttr/required。
  const isNumberRequired = (fieldName: string): boolean => {
    const perm = nodePermission?.(fieldName);
    if (perm?.required != null) return perm.required;
    if (!layoutData?.sheets) return false;
    const sheetIds: string[] = layoutData.sheetOrder || Object.keys(layoutData.sheets);
    for (const sid of sheetIds) {
      const cellData = layoutData.sheets[sid]?.cellData || {};
      for (const rowData of Object.values(cellData)) {
        for (const cell of Object.values((rowData as any) || {})) {
          const meta = (cell as any)?.fieldMeta;
          if (meta?.fieldName === fieldName && (meta.fieldAttr === 3 || !!meta.required)) return true;
        }
      }
    }
    return false;
  };

  if (loading || !done) {
    return (
      <div style={{ padding: 24, textAlign: 'center' }}>
        <Spin />
      </div>
    );
  }

  if (!layoutData) {
    return (
      <Result
        status="info"
        title="没有可渲染的表单数据"
        subTitle={
          renderError
            ? renderError
            : '该实例暂无节点布局，请先在「表单内容 → 设计」中生成布局后重试。'
        }
      />
    );
  }

  return (
    <>
      <ProcessNumberControl
        defId={defId}
        instanceId={instanceId}
        values={values}
        readOnly={readOnly}
        isFieldRequired={isNumberRequired}
        onNumberChange={(fieldKey, number) => {
          const next = { ...values, [fieldKey]: number };
          setValues(next);
          onValuesChange?.(next);
        }}
      />
      <ExcelPreview
      ref={previewRef}
      layoutData={layoutData}
      open
      standalone
      hideHeader={hideHeader}
      readOnly={readOnly}
      nodeId={nodeKey || pkgNodeKey}
      nodePermission={nodePermission}
      instanceId={instanceId}
      defId={previewDefId}
      formId={previewFormId ?? pkgFormId}
      taskId={taskId}
      formMargin={formMargin}
      forcedViewMode={mobileTemplate?.templateName ? 'mobile' : undefined}
      // 快照可能是坐标键（Excel 路径）或字段名键（旧 FieldRenderer/测试页场景表单），
      // 后者补成坐标键才能回显
      initialValues={initialValues}
      title="流程表单"
      onValuesChange={onValuesChange}
      onSubmit={async (vals, _errors, valid) => {
        console.log('[WF] ApprovalFormRender.onSubmit 包装 进入, valid=', valid);
        if (!valid) {
          // 具体缺失哪些字段已由 ExcelPreview 的校验提示（带字段名）给出，这里不再重复弹一次
          console.log('[WF] 校验未通过(valid=false), 不提交');
          return;
        }
        // 校验通过：交给外层决定后续（发起 / 提交审批）。
        // 同时给出「字段名 → 值」，让出口条件 UEL（如 ${amount > 1000}）拿得到变量。
        console.log('[WF] 校验通过, 调用外层 onSubmit');
        onSubmit?.(vals, collectFieldValues(layoutData, vals, customFns));
      }}
    />

    {/* 打印预览：用已配置的打印布局（layouttype=4）只读渲染；无打印布局时回退屏显布局。
        值桥接：屏显布局坐标键 → 字段名 → 打印布局坐标键，避免打印视图空白。 */}
    <Modal
      title={printLayoutData ? '打印预览（打印布局）' : '打印预览（显示布局，未配置打印布局）'}
      open={printOpen}
      onCancel={() => setPrintOpen(false)}
      width={900}
      footer={[
        <Button key="close" onClick={() => setPrintOpen(false)}>关闭</Button>,
        <Button key="print" type="primary" onClick={() => window.print()}>打印</Button>,
      ]}
    >
      <style>{`
        @media print {
          body > *:not(.ant-modal-root) { display: none !important; }
          .ant-modal-root, .ant-modal-wrap, .ant-modal, .ant-modal-content { display: block !important; position: static !important; }
          .ant-modal-mask, .ant-modal-close, .ant-modal-footer, .ant-modal-header { display: none !important; }
          .ant-modal-body { padding: 0 !important; max-height: none !important; overflow: visible !important; }
        }
      `}</style>
      {printLayoutData ? (
        <ExcelPreview
          key="print-view"
          layoutData={printLayoutData}
          open
          standalone
          hideHeader
          readOnly
          interactive={false}
          nodeId={nodeKey || pkgNodeKey}
          instanceId={instanceId}
          defId={previewDefId}
          formId={previewFormId ?? pkgFormId}
          initialValues={expandInitialValues(
            printLayoutData,
            { ...values, ...collectFieldValues(layoutData, values, customFns) },
            pkgFieldNames,
          )}
          title="打印预览"
        />
      ) : (
        <div style={{ color: 'var(--th-text-secondary, #666)' }}>当前节点未配置打印布局，将按显示布局打印。</div>
      )}
    </Modal>
    </>
  );
});

const ApprovalFormRender = React.forwardRef<ApprovalFormHandle, ApprovalFormRenderProps>(
  (props, ref) => <ApprovalFormRenderContent ref={ref} {...props} />,
);

export default ApprovalFormRender;
