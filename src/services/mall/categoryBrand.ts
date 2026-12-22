import { request } from '@umijs/max';
import { API_MALL_BASE_PATH } from '@/constants';
import type { MallId, Brand } from './typings';

const CATEGORY_BRAND_BASE_URL = `${API_MALL_BASE_PATH}/category-brands`;

// SpringBlade 响应格式
interface BladeResponse<T> {
  code: number;
  data: T;
  msg: string;
}

export const categoryBrandApi = {
  getBrandsByCategoryId: async (categoryId: MallId): Promise<Brand[]> => {
    const response = await request<BladeResponse<Brand[]>>(`${CATEGORY_BRAND_BASE_URL}/category/${categoryId}`, {
      method: 'GET',
    });
    return response.data;
  },

  saveCategoryBrands: async (
    categoryId: MallId,
    brandIds: number[],
  ): Promise<void> => {
    return request(`${CATEGORY_BRAND_BASE_URL}/category/${categoryId}`, {
      method: 'POST',
      data: brandIds,
    });
  },

  removeBrandFromCategory: async (
    categoryId: MallId,
    brandId: number,
  ): Promise<void> => {
    return request(`${CATEGORY_BRAND_BASE_URL}/category/${categoryId}/brand/${brandId}`, {
      method: 'DELETE',
    });
  },
};

export default categoryBrandApi;
