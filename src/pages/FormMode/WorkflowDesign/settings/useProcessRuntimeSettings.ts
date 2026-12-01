import { useEffect, useState } from 'react';
import { pickPayload } from '@/utils/utils';
import { getProcessSettings, type ProcessSettingGroup } from '@/services/workflow';

export interface ProcessRuntimeSettings {
  function: Record<string, any>;
  remind: Record<string, any>;
  annex: Record<string, any>;
  opinion: Record<string, any>;
  customPage: Record<string, any>;
}

const EMPTY: ProcessRuntimeSettings = {
  function: {},
  remind: {},
  annex: {},
  opinion: {},
  customPage: {},
};

/** 运行期读取流程级设置：发起/办理/预览页共用，避免各页面重复请求。 */
export function useProcessRuntimeSettings(defId?: string | number) {
  const [settings, setSettings] = useState<ProcessRuntimeSettings>(EMPTY);

  useEffect(() => {
    if (!defId) {
      setSettings(EMPTY);
      return;
    }
    let alive = true;
    const groups: ProcessSettingGroup[] = ['function', 'remind', 'annex', 'opinion', 'customPage'];
    Promise.all(groups.map((g) => getProcessSettings(defId, g).catch(() => null))).then((responses) => {
      if (!alive) return;
      const next = { ...EMPTY } as ProcessRuntimeSettings;
      groups.forEach((g, i) => {
        (next as any)[g] = pickPayload(responses[i] as any) || {};
      });
      setSettings(next);
    });
    return () => {
      alive = false;
    };
  }, [defId]);

  return settings;
}

export default useProcessRuntimeSettings;
