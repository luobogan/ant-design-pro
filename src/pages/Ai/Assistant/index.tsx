import React from 'react';

import AiChatPanel from '@/components/AiAssistant/ChatPanel';

/** AI 助手菜单页（路径 /ai/assistant，由 blade_menu 动态注册，不在 config/routes.ts 声明）。 */
const AssistantPage: React.FC = () => (
  <div className="h-[calc(100vh-120px)] min-h-[520px] p-4">
    <AiChatPanel />
  </div>
);

export default AssistantPage;
