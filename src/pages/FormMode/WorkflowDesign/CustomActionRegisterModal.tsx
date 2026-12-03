import React, { useEffect, useState } from 'react';
import { Alert, Button, Checkbox, Form, Input, Modal, Space, Table, Tag, Typography, message } from 'antd';
import { MinusOutlined, PlusOutlined } from '@ant-design/icons';
import {
  auditCustomAction,
  getCustomActionCapabilities,
  getCustomActionSource,
  listCustomActionAudit,
  listCustomActions,
  saveCustomAction,
  WfCustomAction,
  WfCustomActionAudit,
  CustomActionCapabilities,
} from '@/services/workflow';
import { pickPayload } from '@/utils/utils';

export interface ActionParamRow {
  key: string;
  name: string;
  value: string;
  isDataSource: boolean;
}

export interface CustomActionRegisterModalProps {
  open: boolean;
  /** 编辑既有注册记录（不传 = 新增） */
  action?: WfCustomAction;
  /** 保存成功回调（把最新记录回给调用方，便于自动选中） */
  onSaved?: (saved: WfCustomAction) => void;
  onClose: () => void;
}

/** 交付给后端执行器实现的接口（按的「接口动作类必须实现接口方法」说明） */
const CODE_TEMPLATE = `// 1) 类必须是「类全名」，并实现本接口
package org.springblade.workflow.action;

import org.springblade.workflow.spi.IWfCustomAction;
import org.springblade.workflow.dto.WfActionRequest;
import org.springblade.workflow.util.WfActionMsg;
import org.springframework.stereotype.Component;

@Component   // 标 @Component 后可正常 @Autowired 注入依赖；不加则按无参构造新建
public class YourAction implements IWfCustomAction {

    @Override
    public String execute(WfActionRequest request) throws Exception {
        // request.getInstId() / getDefId() / getNodeKey() / getPhase() / getOperator()
        // request.getParams()    —— 「参数设置」里配置的参数；是否数据源=是 时已按表单字段名取到值
        // request.getFormData()  —— 当前实例的表单数据快照
        Object raw = request.getFormData().get("estimated_cost");
        // 【错误案例】一行搞定：条件不成立即抛 ServiceException；界面只显示「字段名 + 错误信息」，错误代码只记日志。
        // 需要自己 throw 时用 WfActionMsg.fail("错误代码", "字段名", "错误信息")。
        // 必须把该节点的「流程异常处理 → 附加操作失败时」设为「中断」，否则只记日志、流程仍会流转到下一节点。
        WfActionMsg.check(raw != null && !String.valueOf(raw).isBlank() && !"null".equals(raw),
            "AMOUNT_EMPTY", "预计费用", "金额不能为空，流程已阻断");
        String amount = String.valueOf(raw);
        return "ok, amount=" + amount;
    }
}`;

let paramSeq = 0;
const newParamKey = () => `p_${Date.now().toString(36)}${paramSeq++}`;

const SectionTitle: React.FC<{ title: string; extra?: React.ReactNode }> = ({ title, extra }) => (
  <div
    style={{
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      background: 'var(--th-fill-quaternary, #fafafa)',
      border: '1px solid var(--th-border, #f0f0f0)',
      borderRadius: 4,
      padding: '6px 12px',
      margin: '14px 0 10px',
      fontWeight: 600,
    }}
  >
    <span>{title}</span>
    {extra}
  </div>
);

/**
 * 「注册自定义接口」弹窗（按的注册自定义接口）。
 *
 * 节点「前/后附加操作 → 外部接口 → 自定义接口动作」即选用这里登记的动作：
 * · 基本信息：接口动作名称 / 接口动作标识（唯一）/ 接口动作类文件（类全名）；
 * · 参数设置：参数名称 / 参数值 / 是否数据源（「是」= 参数值按表单字段名在运行时取值）；
 * · 说明：接口动作标识不能重复；类文件必须实现 IWfCustomAction。
 *
 * ⚠️ 与 既有规范 的差异：既有规范 的「在线编辑」会把源码写进平台再编译；本项目不做在线编译，
 * 这里改为「代码模板」（给出接口与示例类），新动作类需由开发同学加入工程并重启服务后再注册。
 */
const CustomActionRegisterModal: React.FC<CustomActionRegisterModalProps> = ({
  open,
  action,
  onSaved,
  onClose,
}) => {
  const [form] = Form.useForm();
  const [params, setParams] = useState<ActionParamRow[]>([]);
  const [selectedKeys, setSelectedKeys] = useState<React.Key[]>([]);
  const [saving, setSaving] = useState(false);
  const [tplOpen, setTplOpen] = useState(false);
  const [sourceCode, setSourceCode] = useState('');
  const [capabilities, setCapabilities] = useState<CustomActionCapabilities>({});
  const [auditRows, setAuditRows] = useState<WfCustomActionAudit[]>([]);
  const [auditing, setAuditing] = useState(false);
  const [auditRemark, setAuditRemark] = useState('');
  const [allActions, setAllActions] = useState<WfCustomAction[]>([]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const act = action || {};
    form.setFieldsValue({
      actionName: act.actionName || '',
      actionKey: act.actionKey || '',
      className: act.className || '',
      remark: act.remark || '',
    });
    let rows: ActionParamRow[] = [];
    if (act.paramsJson) {
      try {
        const arr = JSON.parse(act.paramsJson);
        if (Array.isArray(arr)) {
          rows = arr.map((p: any) => ({
            key: newParamKey(),
            name: String(p?.name ?? ''),
            value: String(p?.value ?? ''),
            isDataSource: p?.isDataSource === true || p?.isDataSource === 'true',
          }));
        }
      } catch {
        rows = [];
      }
    }
    setParams(rows);
    setSourceCode(act.sourceCode || '');
    setSelectedKeys([]);

    // 历史注册记录只有类名、没有 source_code：按类名从工程源码回显，便于在线继续编辑。
    if (!act.sourceCode && act.className) {
      getCustomActionSource(String(act.className))
        .then((res: any) => {
          const source = pickPayload(res);
          if (!cancelled && typeof source === 'string' && source.trim()) {
            setSourceCode(source);
          }
        })
        .catch(() => {
          // 工程源码不在运行环境时保持空，用户可点「填入模板」。
        });
    }
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, action?.id]);

  useEffect(() => {
    if (!open) return;
    getCustomActionCapabilities()
      .then((res: any) => setCapabilities(pickPayload(res) || {}))
      .catch(() => setCapabilities({}));
    listCustomActions()
      .then((res: any) => {
        const rows = pickPayload(res);
        setAllActions(Array.isArray(rows) ? rows : []);
      })
      .catch(() => setAllActions([]));
    if (action?.id) {
      listCustomActionAudit(action.id)
        .then((res: any) => {
          const rows = pickPayload(res);
          setAuditRows(Array.isArray(rows) ? rows : []);
        })
        .catch(() => setAuditRows([]));
    } else {
      setAuditRows([]);
    }
  }, [open, action?.id]);

  const noDuplicate = (field: 'actionName' | 'actionKey' | 'className', label: string) => ({
    validator: (_: any, value: any) => {
      const v = String(value || '').trim();
      if (!v) return Promise.resolve();
      const dup = allActions.find(
        (a) => a.id !== action?.id && String((a as any)[field] || '').trim() === v,
      );
      return dup ? Promise.reject(new Error(`${label}不能重复：${v}`)) : Promise.resolve();
    },
  });

  const handleAudit = async (approve: boolean) => {
    if (!action?.id) return;
    setAuditing(true);
    try {
      const res: any = await auditCustomAction(action.id, approve, auditRemark.trim() || undefined);
      if (res?.success === false || (res?.code != null && res.code !== 200 && res.code !== 0)) {
        message.error(res?.msg || '审核失败');
        return;
      }
      message.success(approve ? '源码已审核通过并生效' : '源码已驳回，原生效版本保持不变');
      setAuditRemark('');
      const rows = pickPayload(await listCustomActionAudit(action.id));
      setAuditRows(Array.isArray(rows) ? rows : []);
      onSaved?.({ ...action, sourceStatus: approve ? 'APPROVED' : 'REJECTED' });
      onClose();
    } catch (e: any) {
      message.error(e?.response?.data?.msg || e?.data?.msg || e?.message || '审核失败');
    } finally {
      setAuditing(false);
    }
  };

  const patchParam = (key: string, patch: Partial<ActionParamRow>) =>
    setParams((prev) => prev.map((p) => (p.key === key ? { ...p, ...patch } : p)));

  const addParam = () =>
    setParams((prev) => [...prev, { key: newParamKey(), name: '', value: '', isDataSource: false }]);

  const removeSelected = () => {
    const del = new Set(selectedKeys.map(String));
    setParams((prev) => prev.filter((p) => !del.has(p.key)));
    setSelectedKeys([]);
  };

  const fillSourceTemplate = () => {
    const fullClassName = String(form.getFieldValue('className') || '').trim()
      || 'org.springblade.workflow.action.DemoAction';
    const idx = fullClassName.lastIndexOf('.');
    const packageName = idx > 0 ? fullClassName.substring(0, idx) : 'org.springblade.workflow.action';
    const simpleName = idx > 0 ? fullClassName.substring(idx + 1) : fullClassName;
    const template = CODE_TEMPLATE
      .replace('package org.springblade.workflow.action;', `package ${packageName};`)
      .replace('YourAction', simpleName);
    setSourceCode(template);
    message.info('已填入模板，请按实际逻辑修改后保存');
  };

  const handleSave = async () => {
    let values: any;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    const rows = params.filter((p) => (p.name || '').trim());
    const payload: WfCustomAction = {
      id: action?.id,
      actionName: (values.actionName || '').trim(),
      actionKey: (values.actionKey || '').trim(),
      className: (values.className || '').trim(),
      remark: values.remark || '',
      sourceCode: sourceCode.trim() || undefined,
      paramsJson: rows.length
        ? JSON.stringify(
            rows.map((p) => ({
              name: p.name.trim(),
              value: p.value ?? '',
              isDataSource: !!p.isDataSource,
            })),
          )
        : undefined,
    };
    setSaving(true);
    try {
      const res: any = await saveCustomAction(payload);
      if (res?.success === false || (res?.code != null && res.code !== 200 && res.code !== 0)) {
        message.error(res?.msg || '保存失败');
        return;
      }
      message.success('自定义接口动作已保存');
      onSaved?.({ ...payload, id: res?.data ? Number(res.data) || payload.id : payload.id });
      onClose();
    } catch (e: any) {
      // 后端对「标识重复 / 类文件不存在」会抛业务异常，网关会以 4xx 返回，这里把 msg 透出
      message.error(e?.response?.data?.msg || e?.data?.msg || e?.message || '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const columns: any[] = [
    {
      title: '参数名称',
      dataIndex: 'name',
      render: (_: any, r: ActionParamRow) => (
        <Input
          size="small"
          value={r.name}
          placeholder="如：fieldName"
          onChange={(e) => patchParam(r.key, { name: e.target.value })}
        />
      ),
    },
    {
      title: '参数值',
      dataIndex: 'value',
      render: (_: any, r: ActionParamRow) => (
        <Input
          size="small"
          value={r.value}
          placeholder={r.isDataSource ? '表单字段名，如：amount' : '参数值，如：1'}
          onChange={(e) => patchParam(r.key, { value: e.target.value })}
        />
      ),
    },
    {
      title: '是否数据源',
      dataIndex: 'isDataSource',
      width: 110,
      align: 'center',
      render: (_: any, r: ActionParamRow) => (
        <Checkbox
          checked={r.isDataSource}
          onChange={(e) => patchParam(r.key, { isDataSource: e.target.checked })}
        />
      ),
    },
  ];

  return (
    <>
      <Modal
        title={action?.id ? '编辑自定义接口' : '注册自定义接口'}
        open={open}
        onCancel={onClose}
        width={860}
        footer={
          <Space>
            <Button onClick={() => setTplOpen(true)}>代码模板</Button>
            <Button onClick={onClose}>取消</Button>
            <Button type="primary" loading={saving} onClick={handleSave}>
              保存
            </Button>
          </Space>
        }
      >
        <SectionTitle title="基本信息" />
        <Form form={form} layout="horizontal" labelCol={{ span: 5 }} wrapperCol={{ span: 17 }}>
          <Form.Item
            name="actionName"
            label="接口动作名称"
            rules={[
              { required: true, message: '请填写接口动作名称' },
              noDuplicate('actionName', '接口动作名称'),
            ]}
          >
            <Input placeholder="如：审批通过后回写金额" allowClear />
          </Form.Item>
          <Form.Item
            name="actionKey"
            label="接口动作标识"
            rules={[
              { required: true, message: '请填写接口动作标识（唯一）' },
              noDuplicate('actionKey', '接口动作标识'),
            ]}
          >
            <Input placeholder="唯一标识，如：write_back_amount（节点附加操作按此引用）" allowClear />
          </Form.Item>
          <Form.Item
            name="className"
            label="接口动作类文件"
            rules={[
              { required: true, message: '请填写类全名' },
              noDuplicate('className', '接口动作类文件'),
            ]}
            extra="类全名，须实现 org.springblade.workflow.spi.IWfCustomAction（示例见「代码模板」）"
          >
            <Input placeholder="如：org.springblade.workflow.action.demo.LogFormFieldAction" allowClear />
          </Form.Item>
          <Form.Item name="remark" label="备注">
            <Input placeholder="便于维护的说明文字" allowClear />
          </Form.Item>
        </Form>

        <SectionTitle
          title="在线编辑 Java 源码（开发版热加载）"
          extra={
            <Space size={4}>
              {action?.sourceStatus === 'PENDING' && <Tag color="orange">待审核</Tag>}
              {action?.sourceStatus === 'REJECTED' && <Tag color="red">已驳回</Tag>}
              <Button size="small" onClick={fillSourceTemplate}>填入模板</Button>
              <Button size="small" disabled={!sourceCode} onClick={() => setSourceCode('')}>清空源码</Button>
            </Space>
          }
        />
        {!capabilities.dynamicSourceEnabled && (
          <Alert
            type="warning"
            showIcon
            style={{ marginBottom: 8 }}
            message="在线源码编译已关闭（blade.workflow.dynamic-action.enabled=false）"
            description="当前只能使用工程内已有的动作类；如需在线编辑，请由管理员开启开关。"
          />
        )}
        {capabilities.dynamicSourceEnabled && action?.sourceStatus === 'PENDING' && (
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 8 }}
            message="本次源码修改待审核"
            description="提交后不会立即生效；审核通过后才编译热加载，原生效版本继续运行。"
          />
        )}
        {capabilities.dynamicSourceEnabled && (
          <>
            <Typography.Paragraph style={{ color: 'var(--th-warning, #faad14)', marginBottom: 8 }}>
              {capabilities.approvalRequired
                ? '源码非空时，保存只提交审核；审核通过后才编译热加载，无需重启服务。'
                : '源码非空时，保存会立即编译并热加载，无需重启服务。'}
              编译失败不会写入数据库。仅限流程管理员。动态类不支持 Spring 依赖注入，危险 API 会被后端拦截。
            </Typography.Paragraph>
            <Input.TextArea
              value={sourceCode}
              onChange={(e) => setSourceCode(e.target.value)}
              rows={14}
              placeholder="// 点「填入模板」生成源码；清空源码则恢复使用工程 classpath 中的类"
              style={{ fontFamily: 'Consolas, Monaco, monospace', fontSize: 12, lineHeight: '18px' }}
            />
          </>
        )}

        <SectionTitle
          title="参数设置"
          extra={
            <Space size={4}>
              <Button type="primary" size="small" icon={<PlusOutlined />} onClick={addParam} title="新增参数" />
              <Button
                size="small"
                icon={<MinusOutlined />}
                disabled={!selectedKeys.length}
                onClick={removeSelected}
                title="删除选中参数"
              />
            </Space>
          }
        />
        <Table
          size="small"
          rowKey="key"
          pagination={false}
          dataSource={params}
          columns={columns}
          locale={{ emptyText: '暂无参数，点右上角「+」新增' }}
          rowSelection={{ selectedRowKeys: selectedKeys, onChange: (keys) => setSelectedKeys(keys) }}
        />

        <SectionTitle title="源码审核与审计" />
        {action?.id ? (
          <>
            {action.sourceStatus === 'PENDING' && (
              <Space style={{ marginBottom: 8 }}>
                <Input
                  style={{ width: 360 }}
                  placeholder="审核备注（可选）"
                  value={auditRemark}
                  onChange={(e) => setAuditRemark(e.target.value)}
                />
                <Button type="primary" loading={auditing} onClick={() => handleAudit(true)}>
                  通过并生效
                </Button>
                <Button danger loading={auditing} onClick={() => handleAudit(false)}>
                  驳回
                </Button>
              </Space>
            )}
            <Table
              size="small"
              rowKey="id"
              pagination={false}
              dataSource={auditRows}
              columns={[
                { title: '时间', dataIndex: 'createTime', width: 160 },
                { title: '操作', dataIndex: 'changeType', width: 130 },
                { title: '操作人', dataIndex: 'operatorName', width: 100 },
                { title: '版本', dataIndex: 'sourceVersion', width: 60 },
                {
                  title: '源码哈希',
                  dataIndex: 'sourceHash',
                  ellipsis: true,
                  render: (v: string) =>
                    v ? <Typography.Text code>{`${v.substring(0, 12)}…`}</Typography.Text> : '-',
                },
                { title: '说明', dataIndex: 'detail', ellipsis: true },
              ]}
              locale={{ emptyText: '暂无审计记录' }}
            />
          </>
        ) : (
          <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
            保存后可在此查看源码提交、审核与驳回记录。
          </Typography.Paragraph>
        )}

        <SectionTitle title="说明" />
        <Typography.Paragraph style={{ color: 'var(--th-text-secondary, #666)', marginBottom: 0 }}>
          <div>1、在节点前后附加操作中可设置接口动作，完成流程自定义附加操作。</div>
          <div>
            2、接口动作标识不能重复；接口动作类文件必须是<strong>类全名</strong>，该类必须实现接口
            <Typography.Text code>IWfCustomAction</Typography.Text>
            的方法 <Typography.Text code>{'public String execute(WfActionRequest request)'}</Typography.Text>。
          </div>
          <div>
            3、参数「是否数据源」= 是：参数值按表单字段名在运行时从表单数据取值；= 否：按固定值传递。
          </div>
        </Typography.Paragraph>
      </Modal>

      <Modal
        title="代码模板（接口动作类）"
        open={tplOpen}
        onCancel={() => setTplOpen(false)}
        footer={<Button type="primary" onClick={() => setTplOpen(false)}>知道了</Button>}
        width={780}
      >
        <Typography.Paragraph style={{ color: 'var(--th-text-secondary, #666)' }}>
          把类加入工程（<Typography.Text code>blade-workflow</Typography.Text> 模块）并重启服务后，即可在「注册自定义接口」里登记它的类全名。
        </Typography.Paragraph>
        <pre
          style={{
            background: 'var(--th-fill-quaternary, #f6f8fa)',
            border: '1px solid var(--th-border, #eee)',
            borderRadius: 4,
            padding: 12,
            maxHeight: 420,
            overflow: 'auto',
            fontSize: 12,
            lineHeight: '18px',
          }}
        >
          {CODE_TEMPLATE}
        </pre>
      </Modal>
    </>
  );
};

export default CustomActionRegisterModal;
