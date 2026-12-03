import React, { useEffect, useState } from 'react';
import { Button, Input, Modal, Space, Tag, Typography, message } from 'antd';
import {
  numberFormApi,
  numberReservedApi,
  processSetApi,
  type OdocNumberReserved,
} from '@/services/workflow';

const { Text } = Typography;

export interface ProcessNumberControlProps {
  defId?: any;
  instanceId?: any;
  values?: Record<string, any>;
  readOnly?: boolean;
  required?: boolean;
  /** 从节点字段权限/布局属性判定编号字段是否必填（ismand） */
  isFieldRequired?: (fieldKey: string) => boolean;
  /** 回写审批表单：fieldKey 来自流程建文设置 */
  onNumberChange?: (fieldKey: string, number: string) => void;
}

/**
 * 表单侧流程编号控件：显示当前编号，支持重新取号、选用预留号、手工改号。
 * 只有流程配置了编号字段且当前是真实实例时才显示。
 */
const ProcessNumberControl: React.FC<ProcessNumberControlProps> = ({
  defId,
  instanceId,
  values,
  readOnly,
  required,
  isFieldRequired,
  onNumberChange,
}) => {
  const [fieldKey, setFieldKey] = useState<string | undefined>();
  const [reservedList, setReservedList] = useState<OdocNumberReserved[]>([]);
  const [reservedOpen, setReservedOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [selectedReservedId, setSelectedReservedId] = useState<any>(undefined);
  const [manualNumber, setManualNumber] = useState('');

  useEffect(() => {
    if (defId == null || instanceId == null) {
      setFieldKey(undefined);
      return;
    }
    processSetApi.get(defId).then((res: any) => {
      const key = res?.data?.numberFieldKey;
      setFieldKey(key && String(key).trim() ? String(key) : undefined);
    }).catch(() => setFieldKey(undefined));
  }, [defId, instanceId]);

  const loadReserved = async () => {
    if (defId == null) return;
    const res: any = await numberFormApi.reserved(defId);
    setReservedList((res?.data as OdocNumberReserved[]) || []);
  };

  const applyNumber = async (number: string, reservedId?: any) => {
    if (!fieldKey) return;
    const res: any = await numberFormApi.change(instanceId, number, selectedReservedId, reservedId);
    const next = res?.data || number;
    onNumberChange?.(fieldKey, next);
    setSelectedReservedId(reservedId);
    return next;
  };

  const reassign = async () => {
    if (!fieldKey) return;
    try {
      const res: any = await numberFormApi.assign(instanceId, true, selectedReservedId);
      onNumberChange?.(fieldKey, res?.data || '');
      setSelectedReservedId(undefined);
      message.success('已重新取号');
    } catch (e: any) {
      message.error(e?.msg || '重新取号失败');
    }
  };

  const openReserved = async () => {
    await loadReserved();
    setReservedOpen(true);
  };

  const chooseReserved = async (row: OdocNumberReserved) => {
    try {
      const preview: any = await numberReservedApi.preview(defId, String(row.serial ?? ''));
      const number = (preview?.data as string[])?.[0];
      if (!number) throw new Error('无法生成预留编号');
      await applyNumber(number, row.id);
      setReservedOpen(false);
      message.success('已选用预留编号');
    } catch (e: any) {
      message.error(e?.msg || e?.message || '选用预留编号失败');
    }
  };

  const changeManual = async () => {
    if (!manualNumber.trim()) {
      message.warning('请输入编号');
      return;
    }
    try {
      await applyNumber(manualNumber.trim(), undefined);
      setManualOpen(false);
      setManualNumber('');
      message.success('编号已修改');
    } catch (e: any) {
      message.error(e?.msg || '修改编号失败');
    }
  };

  if (!fieldKey || instanceId == null) return null;

  const currentValue = values?.[fieldKey];
  const requiredFlag = isFieldRequired?.(fieldKey) ?? required;

  return (
    <div style={{
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      padding: '6px 10px',
      marginBottom: 8,
      border: '1px solid var(--th-border, #f0f0f0)',
      borderRadius: 6,
    }}>
      <Space size={8} wrap>
        <Text strong>{requiredFlag ? '流程编号 *' : '流程编号'}</Text>
        {currentValue ? <Tag color="blue">{currentValue}</Tag> : <Tag>未生成</Tag>}
      </Space>
      {!readOnly && (
        <Space size={4} wrap>
          <Button size="small" onClick={reassign}>重新取号</Button>
          <Button size="small" onClick={openReserved}>选用预留号</Button>
          <Button size="small" onClick={() => setManualOpen(true)}>手工改号</Button>
        </Space>
      )}
      <Modal
        title="选用预留编号"
        open={reservedOpen}
        onCancel={() => setReservedOpen(false)}
        footer={null}
        width={620}
      >
        {reservedList.length === 0 ? (
          <Text type="secondary">当前没有可用预留编号</Text>
        ) : (
          <Space direction="vertical" style={{ width: '100%' }}>
            {reservedList.map((row) => (
              <Button key={row.id} block onClick={() => chooseReserved(row)}>
                流水 {row.serial}{row.description ? `（${row.description}）` : ''}
              </Button>
            ))}
          </Space>
        )}
      </Modal>
      <Modal title="手工改号" open={manualOpen} onCancel={() => setManualOpen(false)} onOk={changeManual}>
        <Input
          value={manualNumber}
          onChange={(e) => setManualNumber(e.target.value)}
          placeholder="输入新编号"
        />
      </Modal>
    </div>
  );
};

export default ProcessNumberControl;
