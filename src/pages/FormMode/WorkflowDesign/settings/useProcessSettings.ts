import { useCallback, useEffect, useState } from 'react';
import { message } from 'antd';
import { pickPayload } from '@/utils/utils';
import {
  getProcessSettings,
  saveProcessSettings,
  type ProcessSettingGroup,
} from '@/services/workflow';

/**
 * 流程级设置加载/保存统一 Hook。
 *
 * <p>所有设置面板共用：加载原始 Map、保存后回读，避免每个页签重复写请求与错误提示。</p>
 */
export function useProcessSettings(defId?: string | number, group?: ProcessSettingGroup) {
  const [values, setValues] = useState<Record<string, any>>({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [version, setVersion] = useState(0);

  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (!defId || !group) {
      setValues({});
      return;
    }
    let alive = true;
    setLoading(true);
    getProcessSettings(defId, group)
      .then((r: any) => {
        if (!alive) return;
        setValues(pickPayload(r) || {});
      })
      .catch(() => {
        if (!alive) return;
        setValues({});
        message.error('加载流程设置失败');
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [defId, group, version]);

  const save = useCallback(
    async (next: Record<string, any>) => {
      if (!defId || !group) {
        message.warning('请先保存流程定义');
        return false;
      }
      setSaving(true);
      try {
        // 提交前从服务端取最新整组配置并合并，避免快速切换页签时旧 state 覆盖其它页签。
        const currentRes: any = await getProcessSettings(defId, group).catch(() => null);
        const current = (currentRes && pickPayload(currentRes)) || values || {};
        const merged = { ...current, ...next };
        const r: any = await saveProcessSettings(defId, group, merged);
        const api = r?.data && typeof r.data === 'object' && 'code' in r.data ? r.data : r;
        if (api?.success === false || (api?.code && api.code !== 200)) {
          message.error(api?.msg || '保存流程设置失败');
          return false;
        }
        message.success('保存成功');
        setValues(merged);
        return true;
      } catch (e: any) {
        message.error(e?.msg || '保存流程设置失败');
        return false;
      } finally {
        setSaving(false);
      }
    },
    [defId, group],
  );

  return { values, loading, saving, save, reload };
}

export default useProcessSettings;
