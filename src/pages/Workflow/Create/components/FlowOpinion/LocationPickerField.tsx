import React, { forwardRef, useImperativeHandle } from 'react';
import { Button, Space, Tag, message } from 'antd';
import { EnvironmentOutlined } from '@ant-design/icons';

export interface LocationPickerFieldHandle {
  locate: () => void;
}

interface LocationPickerFieldProps {
  value?: string;
  onChange: (value?: string) => void;
}

const LocationPickerField = forwardRef<LocationPickerFieldHandle, LocationPickerFieldProps>(({
  value,
  onChange,
}, ref) => {
  const locate = () => {
    if (!navigator.geolocation) {
      message.error('当前浏览器不支持定位');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const lat = position.coords.latitude.toFixed(6);
        const lng = position.coords.longitude.toFixed(6);
        onChange(`${lat},${lng}`);
        message.success('位置已获取');
      },
      (error) => message.error(error.message || '获取位置失败'),
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  useImperativeHandle(ref, () => ({ locate }));

  return (
    <Space wrap size={4}>
      <Button size="small" icon={<EnvironmentOutlined />} onClick={locate}>获取当前位置</Button>
      {value ? (
        <>
          <Tag closable onClose={() => onChange(undefined)}>{value}</Tag>
          <a
            href={`https://uri.amap.com/marker?position=${encodeURIComponent(value.split(',').reverse().join(','))}`}
            target="_blank"
            rel="noreferrer"
            style={{ fontSize: 12 }}
          >
            地图查看
          </a>
        </>
      ) : null}
    </Space>
  );
});

LocationPickerField.displayName = 'LocationPickerField';

export default React.memo(LocationPickerField);
