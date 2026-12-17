import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Button, Space, Tag, message } from 'antd';
import { AudioOutlined, StopOutlined } from '@ant-design/icons';
import { buildDownloadUrl, uploadFile, DEFAULT_FILE_SERVICE } from '@/services/file';

export interface VoiceRecorderFieldHandle {
  toggle: () => void;
}

interface VoiceRecorderFieldProps {
  value?: string;
  onChange: (value?: string) => void;
  onRecordingChange?: (recording: boolean) => void;
}

const VoiceRecorderField = forwardRef<VoiceRecorderFieldHandle, VoiceRecorderFieldProps>(({
  value,
  onChange,
  onRecordingChange,
}, ref) => {
  const [recording, setRecording] = useState(false);
  const [uploading, setUploading] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  useEffect(() => () => {
    recorderRef.current?.state === 'recording' && recorderRef.current.stop();
    streamRef.current?.getTracks().forEach((track) => track.stop());
  }, []);

  const setRecordingState = (next: boolean) => {
    setRecording(next);
    onRecordingChange?.(next);
  };

  const start = async () => {
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      message.error('当前浏览器不支持录音，请使用 HTTPS 或支持 MediaRecorder 的浏览器');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      streamRef.current = stream;
      chunksRef.current = [];
      recorder.ondataavailable = (e) => { if (e.data.size) chunksRef.current.push(e.data); };
      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        setRecordingState(false);
        const blob = new Blob(chunksRef.current, { type: chunksRef.current[0]?.type || 'audio/webm' });
        if (!blob.size) {
          message.warning('没有录到声音');
          return;
        }
        setUploading(true);
        try {
          const file = new File([blob], `opinion-voice-${Date.now()}.webm`, { type: blob.type });
          const result = await uploadFile(file, { dir: 'opinion' }, DEFAULT_FILE_SERVICE);
          if (result?.id == null) throw new Error('上传结果缺少文件ID');
          onChange(String(result.id));
          message.success('语音意见已上传');
        } catch (error: any) {
          message.error(error?.message || '语音上传失败');
        } finally {
          setUploading(false);
        }
      };
      recorderRef.current = recorder;
      recorder.start();
      setRecordingState(true);
    } catch (error: any) {
      message.error(error?.message || '无法获取麦克风权限');
    }
  };

  const stop = () => {
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
    setRecordingState(false);
  };

  useImperativeHandle(ref, () => ({
    toggle: () => (recording ? stop() : start()),
  }));

  return (
    <Space wrap size={4}>
      <Button
        size="small"
        danger={recording}
        icon={recording ? <StopOutlined /> : <AudioOutlined />}
        loading={uploading}
        onClick={recording ? stop : start}
      >
        {recording ? '停止录音' : '录制语音'}
      </Button>
      {value ? (
        <>
          <Tag closable onClose={() => onChange(undefined)}>语音 {String(value).slice(-6)}</Tag>
          <audio controls src={buildDownloadUrl(value)} style={{ height: 28, verticalAlign: 'middle' }} />
        </>
      ) : null}
    </Space>
  );
});

VoiceRecorderField.displayName = 'VoiceRecorderField';

export default React.memo(VoiceRecorderField);
