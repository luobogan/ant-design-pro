import React from 'react';
import { Tooltip } from 'antd';
import {
  EnvironmentOutlined,
  FileTextOutlined,
  LinkOutlined,
  MessageOutlined,
  PaperClipOutlined,
  SafetyCertificateOutlined,
} from '@ant-design/icons';
import { buildDownloadUrl } from '@/services/file';

interface ResourceBarProps {
  item: any;
  showResource: (key: string) => boolean;
}

const ResourceBar: React.FC<ResourceBarProps> = ({ item, showResource }) => {
  const speechUrl = item.speechAttachment
    ? /^https?:\/\//i.test(item.speechAttachment)
      ? item.speechAttachment
      : buildDownloadUrl(item.speechAttachment)
    : null;

  return (
    <div className="wf-opinion-resources">
      {item.attachmentIds?.length && showResource('vsignupload') ? (
        <span>
          <Tooltip title="附件"><PaperClipOutlined /> {item.attachmentIds.length}</Tooltip>
          {(item.attachmentIds as any[]).map((id) => (
            <a key={String(id)} href={buildDownloadUrl(id)} target="_blank" rel="noreferrer" style={{ marginLeft: 6 }}>
              {String(id).slice(-6)}
            </a>
          ))}
        </span>
      ) : null}
      {item.docIds?.length && showResource('vsigndoc') ? (
        <span style={{ marginLeft: 10 }}>
          <Tooltip title="相关文档"><FileTextOutlined /> {item.docIds.length}</Tooltip>
          {(item.docIds as any[]).map((id) => (
            <a key={String(id)} href={`/docengine/detail?docId=${id}`} target="_blank" rel="noreferrer" style={{ marginLeft: 6 }}>
              文档 {String(id).slice(-6)}
            </a>
          ))}
        </span>
      ) : null}
      {item.relatedInstIds?.length && showResource('vsignworkflow') ? (
        <span style={{ marginLeft: 10 }}>
          <Tooltip title="相关流程"><LinkOutlined /> {item.relatedInstIds.length}</Tooltip>
          {(item.relatedInstIds as any[]).map((id) => (
            <a key={String(id)} href={`/workflow/create/start?mode=instance&instanceId=${id}`} target="_blank" rel="noreferrer" style={{ marginLeft: 6 }}>
              流程 {id}
            </a>
          ))}
        </span>
      ) : null}
      {speechUrl && showResource('vdcomments') ? (
        <span style={{ marginLeft: 10 }}>
          <Tooltip title="语音意见"><MessageOutlined /> <audio controls src={speechUrl} style={{ height: 26, verticalAlign: 'middle' }} /></Tooltip>
        </span>
      ) : null}
      {item.remarkLocation && showResource('vdposition') ? (
        <Tooltip title={item.remarkLocation}>
          <span style={{ marginLeft: 10 }}><EnvironmentOutlined /> 位置</span>
        </Tooltip>
      ) : null}
      {item.hasSignature && showResource('vdaction') ? (
        <Tooltip title={item.signSource ? `签章来源：${item.signSource}` : '已签章'}>
          <span style={{ marginLeft: 10 }}><SafetyCertificateOutlined /> 已签章</span>
        </Tooltip>
      ) : null}
    </div>
  );
};

export default React.memo(ResourceBar);
