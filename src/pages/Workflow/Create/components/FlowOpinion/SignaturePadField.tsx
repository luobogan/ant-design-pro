import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Button, Modal, Space, Tag, message } from 'antd';
import { EditOutlined } from '@ant-design/icons';
import { buildDownloadUrl, uploadFile, DEFAULT_FILE_SERVICE } from '@/services/file';

export interface SignaturePadFieldHandle {
  open: () => void;
}

interface SignaturePadFieldProps {
  value?: string | number;
  onChange: (value?: string | number) => void;
}

const SignaturePadField = forwardRef<SignaturePadFieldHandle, SignaturePadFieldProps>(({ value, onChange }, ref) => {
  const [open, setOpen] = useState(false);
  const [hasInk, setHasInk] = useState(false);
  const [uploading, setUploading] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ratio = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      canvas.width = rect.width * ratio;
      canvas.height = rect.height * ratio;
      const ctx = canvas.getContext('2d');
      ctx?.scale(ratio, ratio);
      if (ctx) {
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, rect.width, rect.height);
        ctx.lineWidth = 2;
        ctx.lineCap = 'round';
        ctx.strokeStyle = '#111';
      }
      setHasInk(false);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open]);

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    drawingRef.current = true;
    const p = point(e);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const p = point(e);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    setHasInk(true);
  };

  const clear = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const ratio = window.devicePixelRatio || 1;
    ctx.clearRect(0, 0, canvas.width / ratio, canvas.height / ratio);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width / ratio, canvas.height / ratio);
    setHasInk(false);
  };

  const submit = () => {
    if (!hasInk) {
      message.warning('请先手写签名');
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) return;
    setUploading(true);
    canvas.toBlob(async (blob) => {
      if (!blob) {
        setUploading(false);
        message.error('签名导出失败');
        return;
      }
      try {
        const file = new File([blob], `opinion-sign-${Date.now()}.png`, { type: 'image/png' });
        const result = await uploadFile(file, { dir: 'opinion' }, DEFAULT_FILE_SERVICE);
        if (result?.id == null) throw new Error('上传结果缺少文件ID');
        onChange(result.id);
        setOpen(false);
        message.success('手写签名已上传');
      } catch (error: any) {
        message.error(error?.message || '签名上传失败');
      } finally {
        setUploading(false);
      }
    }, 'image/png');
  };

  useImperativeHandle(ref, () => ({ open: () => setOpen(true) }));

  return (
    <>
      <Space wrap size={4}>
        <Button size="small" icon={<EditOutlined />} onClick={() => setOpen(true)}>手写签名</Button>
        {value ? (
          <Tag closable onClose={() => onChange(undefined)}>
            <a href={buildDownloadUrl(value)} target="_blank" rel="noreferrer">签名 {String(value).slice(-6)}</a>
          </Tag>
        ) : null}
      </Space>
      <Modal
        open={open}
        title="手写签名"
        okText="提交"
        cancelText="取消"
        onOk={submit}
        confirmLoading={uploading}
        onCancel={() => setOpen(false)}
      >
        <div style={{ border: '1px solid #ddd', borderRadius: 4, background: '#fff' }}>
          <canvas
            ref={canvasRef}
            style={{ width: '100%', height: 180, display: 'block', touchAction: 'none', cursor: 'crosshair' }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={() => { drawingRef.current = false; }}
            onPointerLeave={() => { drawingRef.current = false; }}
          />
        </div>
        <Button size="small" style={{ marginTop: 8 }} onClick={clear}>清除重写</Button>
      </Modal>
    </>
  );
});

SignaturePadField.displayName = 'SignaturePadField';

export default React.memo(SignaturePadField);
