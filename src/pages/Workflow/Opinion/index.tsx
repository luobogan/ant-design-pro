import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Card, Empty, Space, Spin, Typography, message } from 'antd';
import { useSearchParams } from '@umijs/max';
import { getLogs } from '@/services/workflow';
import { fetchUserNames } from '@/components/FormMode/personOrg';
import FlowOpinionPanel from '@/pages/Workflow/Create/components/FlowOpinion';
import './index.css';

const { Title, Text } = Typography;

const OpinionDiscussion: React.FC = () => {
  const [searchParams] = useSearchParams();
  const instanceId = searchParams.get('instanceId') || searchParams.get('id') || '';
  const [logs, setLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [userMap, setUserMap] = useState<Record<string, { name: string; desc?: string }>>({});

  const load = useCallback(async () => {
    if (!instanceId) return;
    setLoading(true);
    try {
      const res: any = await getLogs(instanceId);
      const data = Array.isArray(res?.data) ? res.data : [];
      setLogs(data);
      const ids = data
        .map((item: any) => String(item.operator || ''))
        .filter((id: string) => id && id !== '0');
      const users = await fetchUserNames(ids);
      const map: Record<string, { name: string; desc?: string }> = {};
      users.forEach((u: any) => { map[String(u.id)] = { name: u.name, desc: u.orgPath || u.deptName }; });
      setUserMap(map);
    } catch (error: any) {
      message.error(error?.message || '加载流转意见失败');
    } finally {
      setLoading(false);
    }
  }, [instanceId]);

  useEffect(() => { load(); }, [load]);

  const resolveUserName = useCallback((id: string | number) => {
    const key = String(id);
    return userMap[key]?.name || key || '-';
  }, [userMap]);

  const resolveHandlerNames = useCallback((ids?: string) => {
    if (!ids) return '';
    return String(ids).split(/[,，]/).map((id) => resolveUserName(id.trim())).filter(Boolean).join('、');
  }, [resolveUserName]);

  const opinionDisplay = useMemo(() => ({}), []);

  if (!instanceId) {
    return <Card><Empty description="缺少 instanceId 参数" /></Card>;
  }

  return (
    <div className="wf-opinion-page">
      <Card styles={{ body: { padding: 12 } }}>
        <Space direction="vertical" size={4} style={{ width: '100%' }}>
          <Title level={4} style={{ margin: 0 }}>流转意见</Title>
          <Text type="secondary">流程实例 {instanceId} 的全部讨论与流转记录</Text>
        </Space>
        <Spin spinning={loading}>
          <div style={{ marginTop: 12 }}>
            <FlowOpinionPanel
              instanceId={instanceId}
              logs={logs}
              total={logs.length}
              maxHeight={620}
              emptyText="暂无流转意见"
              opinionDisplay={opinionDisplay}
              userMap={userMap}
              resolveUserName={resolveUserName}
              resolveHandlerNames={resolveHandlerNames}
              onScroll={() => undefined}
            />
          </div>
        </Spin>
        <Button style={{ marginTop: 12 }} onClick={load}>刷新</Button>
      </Card>
    </div>
  );
};

export default OpinionDiscussion;
