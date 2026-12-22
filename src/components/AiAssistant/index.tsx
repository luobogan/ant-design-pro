import { RobotOutlined } from '@ant-design/icons';
import { Button, Drawer } from 'antd';
import { useAccess } from 'umi';
import React, { useState } from 'react';

import AiChatPanel from './ChatPanel';

/** 全局 AI 助手入口：受 ai_assistant/ai_chat 按钮权限控制。 */
const AiAssistantEntry: React.FC = () => {
  const { hasButton } = useAccess();
  const [open, setOpen] = useState(false);

  if (!hasButton('ai_assistant', 'ai_chat')) {
    return null;
  }

  return (
    <>
      <Button
        key="ai-assistant-button"
        type="text"
        icon={<RobotOutlined />}
        onClick={() => setOpen(true)}
        aria-label="AI 助手"
      />
      <Drawer
        open={open}
        title="AI 助手"
        size={560}
        destroyOnHidden
        onClose={() => setOpen(false)}
      >
        <AiChatPanel />
      </Drawer>
    </>
  );
};

export default AiAssistantEntry;
