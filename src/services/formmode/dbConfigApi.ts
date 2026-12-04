import { request } from '@umijs/max';
import type { FormForeignKey, FormIndex } from './typings';

const API_BASE_PATH = '/api/blade-formmode';

interface BladeResponse<T> {
  code: number;
  data: T;
  msg: string;
  success: boolean;
}

/** 外键配置 API（元数据，不生成物理外键约束） */
export const formForeignKeyApi = {
  getByFormId: async (formId: string) => {
    const response = await request<BladeResponse<FormForeignKey[]>>(
      `${API_BASE_PATH}/form-foreign-key/by-form/${formId}`,
      { method: 'GET' },
    );
    return response.data;
  },
  save: async (formId: string, list: FormForeignKey[]) => {
    const response = await request<BladeResponse<boolean>>(
      `${API_BASE_PATH}/form-foreign-key/save`,
      { method: 'POST', params: { formId }, data: list },
    );
    return response.data;
  },
};

/** 索引配置 API（保存时由后端同步物理索引） */
export const formIndexApi = {
  getByFormId: async (formId: string) => {
    const response = await request<
      BladeResponse<Array<Omit<FormIndex, 'indexFieldCodeList'> & { indexFieldCodeList: string }>>
    >(`${API_BASE_PATH}/form-index/by-form/${formId}`, { method: 'GET' });
    return (response.data || []).map((item) => ({
      ...item,
      indexFieldCodeList: item.indexFieldCodeList
        ? item.indexFieldCodeList.split(',').map((field) => field.trim()).filter(Boolean)
        : [],
    }));
  },
  save: async (formId: string, list: FormIndex[]) => {
    const response = await request<BladeResponse<boolean>>(
      `${API_BASE_PATH}/form-index/save`,
      {
        method: 'POST',
        params: { formId },
        data: list.map((item) => ({
          ...item,
          indexFieldCodeList: (item.indexFieldCodeList || []).join(','),
        })),
      },
    );
    return response.data;
  },
};
