import {
  ApiOutlined,
  AppstoreOutlined,
  BarChartOutlined,
  BookOutlined,
  CheckCircleOutlined,
  DashboardOutlined,
  DeleteFilled,
  DeleteOutlined,
  DesktopOutlined,
  EditFilled,
  EditOutlined,
  EyeFilled,
  EyeOutlined,
  FileOutlined,
  FileTextOutlined,
  FolderOpenOutlined,
  FolderOutlined,
  FormOutlined,
  HomeOutlined,
  InfoCircleOutlined,
  MenuOutlined,
  MonitorOutlined,
  PlusCircleOutlined,
  PlusOutlined,
  SafetyOutlined,
  SettingOutlined,
  StopOutlined,
  TeamOutlined,
  ToolOutlined,
  UnorderedListOutlined,
  UserOutlined,
} from '@ant-design/icons';
import type { ProColumns } from '@ant-design/pro-components';
import { PageContainer } from '@ant-design/pro-components';
import StandardTable from '@/components/StandardTable';
// @ts-expect-error useRequest 由 @umijs/max 的 request 插件在运行时提供
import { useRequest } from '@umijs/max';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Col,
  Form,
  Input,
  message,
  Modal,
  Radio,
  Row,
  Select,
  Space,
  Tag,
  Tooltip,
  Tree,
  TreeSelect,
} from 'antd';
// @ts-expect-error history 由 @umijs/max 的 request 插件在运行时提供
import { history } from '@umijs/max';
import React, { useMemo, useState, useEffect } from 'react';
import * as menuApi from '@/services/system/menu';
import * as tenantApi from '@/services/system/tenant';
import {
  clearMenuAuthorityCache,
  isModelMenu,
  isModelMenuCode,
  MODEL_MENU_MANAGE_TIP,
  MODEL_MENU_TAG,
} from '@/utils/authority';
import { usePageButtons } from '@/hooks/usePageButtons';
import type { ButtonConfig } from '@/components/BusinessComponents/ToolBar';
// @ts-expect-error useModel 由 @umijs/max 的 request 插件在运行时提供
import { useModel } from '@umijs/max';
import { removeRecursive } from '@/services/system/menu';

const { Option } = Select;
const { TextArea } = Input;

// 图标列表
const iconList = [
  { name: 'dashboard', component: <DashboardOutlined />, label: '仪表盘' },
  { name: 'home', component: <HomeOutlined />, label: '首页' },
  { name: 'setting', component: <SettingOutlined />, label: '设置' },
  { name: 'user', component: <UserOutlined />, label: '用户' },
  { name: 'team', component: <TeamOutlined />, label: '团队' },
  { name: 'book', component: <BookOutlined />, label: '书籍' },
  { name: 'desktop', component: <DesktopOutlined />, label: '桌面' },
  { name: 'form', component: <FormOutlined />, label: '表单' },
  { name: 'api', component: <ApiOutlined />, label: 'API' },
  { name: 'list', component: <UnorderedListOutlined />, label: '列表' },
  { name: 'appstore', component: <AppstoreOutlined />, label: '应用' },
  { name: 'file-text', component: <FileTextOutlined />, label: '文档' },
  { name: 'delete', component: <DeleteFilled />, label: '删除' },
  { name: 'eye', component: <EyeFilled />, label: '查看' },
  { name: 'edit', component: <EditFilled />, label: '编辑' },
  { name: 'plus', component: <PlusCircleOutlined />, label: '添加' },
  { name: 'menu', component: <MenuOutlined />, label: '菜单' },
  { name: 'safety', component: <SafetyOutlined />, label: '安全' },
  { name: 'tool', component: <ToolOutlined />, label: '工具' },
  { name: 'monitor', component: <MonitorOutlined />, label: '监控' },
  { name: 'bar-chart', component: <BarChartOutlined />, label: '图表' },
  { name: 'file', component: <FileOutlined />, label: '文件' },
  { name: 'folder', component: <FolderOutlined />, label: '文件夹' },
  {
    name: 'folder-open',
    component: <FolderOpenOutlined />,
    label: '打开文件夹',
  },
];

// 图标映射函数
const getIconByString = (iconStr: string): React.ReactNode => {
  if (!iconStr) return null;
  const icon = iconList.find((item) => item.name === iconStr);
  return icon ? icon.component : <span>{iconStr}</span>;
};

interface MenuItem {
  id: string;
  name: string;
  code: string;
  alias: string;
  path: string;
  parentId: string;
  parentName: string;
  sort: number;
  source: string;
  category: number;
  /** 1=启用，0=停用；历史 NULL 视为启用 */
  status?: number;
  isOpen: number;
  isComponent: number;
  remark: string;
  createTime: string;
  tenantId: string;
  modelMenu?: boolean;
  children?: MenuItem[];
}

interface Tenant {
  id: string;
  tenantId: string;
  tenantName: string;
  children?: Tenant[];
}

const MenuPage: React.FC = () => {
  const [selectedRowKeys, setSelectedRowKeys] = useState<React.Key[]>([]);
  const [addModalVisible, setAddModalVisible] = useState<boolean>(false);
  const [editModalVisible, setEditModalVisible] = useState<boolean>(false);
  const [viewModalVisible, setViewModalVisible] = useState<boolean>(false);
  const [currentMenu, setCurrentMenu] = useState<MenuItem | null>(null);
  const [selectedIcon, setSelectedIcon] = useState<string>('');
  const [form] = Form.useForm();
  const [menuType, setMenuType] = useState<number>(1); // 菜单类型状态，用于控制条件渲染
  const [selectedTenantId, setSelectedTenantId] = useState<string>('000000');
  const [tenantTree, setTenantTree] = useState<any[]>([]);

  // 获取全局状态
  const { initialState } = useModel('@@initialState');

  // 获取当前租户ID
  const getCurrentTenantId = (): string => {
    if (initialState?.user?.tenantId) {
      return initialState.user.tenantId;
    }
    if (initialState?.user?.tenant_id) {
      return initialState.user.tenant_id;
    }
    try {
      const userInfoStr = localStorage.getItem('sword-user-info');
      if (userInfoStr) {
        const userInfo = JSON.parse(userInfoStr);
        return userInfo.tenantId || userInfo.tenant_id || '000000';
      }
    } catch (e) {
      console.error('Failed to get tenantId:', e);
    }
    return '000000';
  };

  const currentTenantId = getCurrentTenantId();
  const isSuperAdmin = currentTenantId === '000000';

  // 获取租户列表
  const {
    data: tenantData,
    loading: tenantLoading,
    refresh: refreshTenant,
  } = useRequest(tenantApi.select, {
    onSuccess: (data) => {
      const tenants = Array.isArray(data) ? data : data?.data || [];
      const tree = buildTenantTree(tenants);
      setTenantTree(tree);
    },
  });

  // 构建租户树
  const buildTenantTree = (tenants: any[]): any[] => {
    return tenants.map((tenant) => ({
      title: (
        <span>
          <TeamOutlined style={{ marginRight: 4 }} />
          {tenant.tenantName} ({tenant.tenantId})
        </span>
      ),
      value: tenant.tenantId,
      key: tenant.tenantId,
    }));
  };

  // 权限检查：非超级管理员不能访问菜单管理页面
  useEffect(() => {
    if (!isSuperAdmin) {
      // 延迟重定向，确保用户体验
      const timer = setTimeout(() => {
        history.push('/403');
      }, 100);
      return () => clearTimeout(timer);
    }
  }, [isSuperAdmin, history]);

  // 如果不是超级管理员，显示加载状态
  if (!isSuperAdmin) {
    return (
      <div style={{
        minHeight: '80vh',
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        padding: '24px'
      }}>
        <div style={{ textAlign: 'center' }}>
          <div style={{ marginBottom: '16px', fontSize: '16px', color: '#1890ff' }}>
            正在验证权限...
          </div>
        </div>
      </div>
    );
  }

  // 获取页面按钮权限（自动从路由提取菜单 code）
  const { buttons } = usePageButtons();

  // 获取菜单列表
  const { data, loading, refresh } = useRequest(() => {
    return menuApi.list({ tenantId: selectedTenantId });
  }, {
    refreshDeps: [selectedTenantId],
  });

  // 递归转换数据结构
  const transformMenuData = (menuList: any[]): any[] => {
    return menuList.map((menu: any) => {
      const transformed = {
        ...menu,
        parentName:
          menu.parentId === 0 || menu.parentId === '0'
            ? '无'
            : menu.parentName || '未知',
        sort:
          typeof menu.sort === 'string' ? parseInt(menu.sort, 10) : menu.sort,
        status: menu.status === 0 ? 0 : 1,
      };
      if (menu.children && menu.children.length > 0) {
        transformed.children = transformMenuData(menu.children);
      }
      return transformed;
    });
  };

  const menus = React.useMemo(() => {
    console.log('Menu data from API:', data);
    const menuData = Array.isArray(data) ? data : [];
    console.log('Processing menu data:', menuData);
    const transformedData = transformMenuData(menuData);
    console.log('Transformed menu data:', transformedData);
    return transformedData;
  }, [data]);

  const flattenMenuItems = (list: MenuItem[]): MenuItem[] =>
    list.reduce<MenuItem[]>((all, item) => {
      all.push(item);
      if (item.children?.length) all.push(...flattenMenuItems(item.children));
      return all;
    }, []);

  const hasModelMenuInSubtree = (record: MenuItem): boolean =>
    isModelMenu(record) || Boolean(record.children?.some(hasModelMenuInSubtree));

  const menuById = new Map<string, MenuItem>(
    flattenMenuItems(menus).map((item) => [String(item.id), item]),
  );
  const findDisabledAncestor = (parentId: string | number | undefined): MenuItem | undefined => {
    const seen = new Set<string>();
    let cursor = String(parentId ?? '0');
    while (cursor && cursor !== '0' && !seen.has(cursor)) {
      seen.add(cursor);
      const current = menuById.get(cursor);
      if (!current) return undefined;
      if (current.status === 0) return current;
      cursor = String(current.parentId ?? '0');
    }
    return undefined;
  };
  const disabledMenuLabel = (item: MenuItem) => `「${item.name}」(ID:${item.id})`;

  // 构建上级菜单选项（树形结构）；已停用的上级不可选，避免出现“父禁子启”
  const parentMenuOptions = useMemo(() => {
    const buildTree = (list: any[]): any[] => {
      return list.map((item) => ({
        title: item.status === 0 ? `${item.name}（已停用）` : item.name,
        value: item.id,
        key: item.id,
        disabled: item.status === 0,
        children: item.children ? buildTree(item.children) : undefined,
      }));
    };
    return [
      { title: '顶级菜单', value: '0', key: '0' },
      ...buildTree(menus),
    ];
  }, [menus]);

  const columns: ProColumns<MenuItem>[] = [
    //  {
    //   title: 'id',
    //   dataIndex: 'id',
    //   key: 'id',
    //   width: 180,
    // },
    {
      title: '菜单名称',
      dataIndex: 'name',
      key: 'name',
      search: true,
      width: 180,
      render: (name: any, record: MenuItem) => (
        <Space>
          <span>{name}</span>
          {isModelMenu(record) && (
            <Tooltip title={MODEL_MENU_MANAGE_TIP}>
              <Tag color="orange">{MODEL_MENU_TAG}</Tag>
            </Tooltip>
          )}
        </Space>
      ),
    },
    {
      title: '是否启用',
      dataIndex: 'status',
      key: 'status',
      width: 100,
      align: 'center',
      render: (_: any, record: MenuItem) =>
        record.status === 0 ? <Tag color="default">停用</Tag> : <Tag color="success">启用</Tag>,
    },
    {
      title: '路由地址',
      dataIndex: 'path',
      key: 'path',
      search: true,
      width: 200,
    },
    {
      title: '菜单图标',
      dataIndex: 'source',
      key: 'source',
      width: 100,
      align: 'center',
      render: (icon: any) => getIconByString(String(icon) || ''),
    },
    {
      title: '菜单编号',
      dataIndex: 'code',
      key: 'code',
      search: true,
      width: 150,
    },
    {
      title: '菜单别名',
      dataIndex: 'alias',
      key: 'alias',
      width: 120,
    },
    {
      title: '菜单排序',
      dataIndex: 'sort',
      key: 'sort',
      width: 100,
      align: 'center',
    },
    {
      title: '租户ID',
      dataIndex: 'tenantId',
      key: 'tenantId',
      width: 120,
      search: true,
    },

    {
      title: '操作',
      key: 'action',
      width: 200,
      render: (_: any, record: MenuItem) => (
        <Space>
          {buttons.some(btn => btn.code === 'menu_view') && (
            <Button
              type="link"
              icon={<EyeOutlined />}
              onClick={() => handleView(record)}
            >
              查看
            </Button>
          )}
          {buttons.some(btn => btn.code === 'menu_edit') && (
            isModelMenu(record) ? (
              <Tooltip title={MODEL_MENU_MANAGE_TIP}>
                <span>
                  <Button type="link" icon={<EditOutlined />} disabled>
                    编辑
                  </Button>
                </span>
              </Tooltip>
            ) : (
              <Button
                type="link"
                icon={<EditOutlined />}
                onClick={() => handleEdit(record)}
              >
                编辑
              </Button>
            )
          )}
          {buttons.some(btn => btn.code === 'menu_delete') && (
            hasModelMenuInSubtree(record) ? (
              <Tooltip title={MODEL_MENU_MANAGE_TIP}>
                <span>
                  <Button type="link" danger icon={<DeleteOutlined />} disabled>
                    删除
                  </Button>
                </span>
              </Tooltip>
            ) : (
              <Button
                type="link"
                danger
                icon={<DeleteOutlined />}
                onClick={() => handleDelete([record.id])}
              >
                删除
              </Button>
            )
          )}
        </Space>
      ),
    },
  ];

  const handleDelete = (ids: React.Key[]) => {
    const selectedMenus = flattenMenuItems(menus).filter(item => ids.includes(item.id));
    if (selectedMenus.some(hasModelMenuInSubtree)) {
      message.warning(MODEL_MENU_MANAGE_TIP);
      return;
    }
    Modal.confirm({
      title: '确认删除',
      content: (
        <div>
          <p>确定要删除选中的 {ids.length} 个菜单吗？</p>
          <p style={{ color: 'orange', marginTop: '10px' }}>
            ⚠️ 注意：此操作将递归删除所有子菜单，并清空相关角色的菜单权限配置！
          </p>
        </div>
      ),
      onOk: async () => {
        try {
          await menuApi.removeRecursive({ ids });
          clearMenuAuthorityCache();
          message.success(`删除成功，共删除 ${ids.length} 个菜单及子菜单；权限缓存已清理`);
          setSelectedRowKeys([]);
          refresh();
        } catch (error: any) {
          message.error(error.message || '删除失败');
        }
      },
    });
  };

  const handleBatchDelete = () => {
    if (selectedRowKeys.length === 0) {
      message.warning('请选择要删除的菜单');
      return;
    }
    const selectedMenus = flattenMenuItems(menus).filter(item => selectedRowKeys.includes(item.id));
    if (selectedMenus.some(hasModelMenuInSubtree)) {
      message.warning(MODEL_MENU_MANAGE_TIP);
      return;
    }
    handleDelete(selectedRowKeys);
  };

  const handleBatchStatus = (status: 0 | 1) => {
    if (selectedRowKeys.length === 0) {
      message.warning(`请选择要${status === 1 ? '启用' : '停用'}的菜单`);
      return;
    }
    const selectedMenus = flattenMenuItems(menus).filter(item => selectedRowKeys.includes(item.id));
    if (selectedMenus.some(hasModelMenuInSubtree)) {
      message.warning(MODEL_MENU_MANAGE_TIP);
      return;
    }
    if (status === 1) {
      const blocked = selectedMenus
        .map((item) => ({ item, ancestor: findDisabledAncestor(item.parentId) }))
        .find((entry) => entry.ancestor);
      if (blocked?.ancestor) {
        message.error(
          `上级菜单${disabledMenuLabel(blocked.ancestor)}已停用，无法启用「${blocked.item.name}」`,
        );
        return;
      }
    }
    const doSubmit = async () => {
      try {
        await menuApi.setStatus({ ids: selectedRowKeys.join(','), status });
        clearMenuAuthorityCache();
        message.success(`${status === 1 ? '启用' : '停用'}成功，菜单权限缓存已清理`);
        setSelectedRowKeys([]);
        refresh();
      } catch (error: any) {
        message.error(error?.message || `${status === 1 ? '启用' : '停用'}失败`);
      }
    };
    if (status === 0) {
      Modal.confirm({
        title: '确认批量停用？',
        content: '停用后，所选菜单及其全部下级菜单都会被停用；后续启用上级不会自动恢复下级。',
        okText: '确认停用',
        okButtonProps: { danger: true },
        cancelText: '取消',
        onOk: doSubmit,
      });
      return;
    }
    doSubmit();
  };

  const handleAdd = () => {
    form.resetFields();
    setSelectedIcon('');
    setCurrentMenu(null);
    form.setFieldsValue({ tenantId: selectedTenantId, status: 1 });
    setAddModalVisible(true);
  };

  const _handleAddChild = (record: MenuItem) => {
    form.resetFields();
    setSelectedIcon('');
    setCurrentMenu(record);
    form.setFieldsValue({
      parentId: record.id,
      tenantId: selectedTenantId,
      status: record.status === 0 ? 0 : 1,
    });
    setAddModalVisible(true);
  };

  const handleAddOk = async () => {
    try {
      const values = await form.validateFields();
      if (isModelMenuCode(values.code)) {
        message.error(MODEL_MENU_MANAGE_TIP);
        return;
      }
      const disabledAncestor = findDisabledAncestor(values.parentId);
      if (Number(values.status) === 1 && disabledAncestor) {
        message.error(`上级菜单${disabledMenuLabel(disabledAncestor)}已停用，无法启用当前菜单`);
        return;
      }
      // 确保 category 和 isOpen 是数字类型
      const submitData = {
        ...values,
        source: selectedIcon,
        category: Number(values.category),
        status: Number(values.status),
        isOpen: Number(values.isOpen),
        // 确保 isComponent 是数字类型
        isComponent: values.is_component ? 1 : 0,
      };
      console.log('新增提交数据:', submitData);
      await menuApi.submit(submitData);
      clearMenuAuthorityCache();
      message.success('添加成功，菜单权限缓存已清理');
      setAddModalVisible(false);
      refresh();
    } catch (_error) {
      message.error('添加失败');
    }
  };

  const handleEdit = (record: MenuItem) => {
    if (isModelMenu(record)) {
      message.warning(MODEL_MENU_MANAGE_TIP);
      return;
    }
    setCurrentMenu(record);
    setSelectedIcon(record.source || '');
    // 初始化 menuType 状态
    setMenuType(typeof record.category === 'string'
      ? parseInt(record.category, 10)
      : record.category);
    form.setFieldsValue({
    id: record.id,
    parentId: record.parentId,
    name: record.name,
    code: record.code,
    alias: record.alias,
    path: record.path,
    sort: record.sort,
    tenantId: record.tenantId,
    // 确保 category 是数字类型
    category: typeof record.category === 'string'
      ? parseInt(record.category, 10)
      : record.category,
    status: record.status === 0 ? 0 : 1,
    // 确保 isOpen 是数字类型
    isOpen: typeof record.isOpen === 'string'
      ? parseInt(record.isOpen, 10)
      : record.isOpen,
    // 确保 isComponent 是布尔类型
    is_component: record.isComponent === 1,
    remark: record.remark,
  });
    setEditModalVisible(true);
  };

  const handleEditOk = async () => {
    try {
      const values = await form.validateFields();
      if (isModelMenu(currentMenu) || isModelMenuCode(values.code)) {
        message.error(MODEL_MENU_MANAGE_TIP);
        return;
      }
      const disabledAncestor = findDisabledAncestor(values.parentId);
      if (Number(values.status) === 1 && disabledAncestor) {
        message.error(`上级菜单${disabledMenuLabel(disabledAncestor)}已停用，无法启用当前菜单`);
        return;
      }
      // 确保 source 是字符串
      const iconValue = typeof selectedIcon === 'string' ? selectedIcon : '';

      // 确保 category 和 isOpen 是数字类型
      const submitData = {
        ...values,
        source: iconValue,
        id: currentMenu?.id,
        category: Number(values.category),
        status: Number(values.status),
        isOpen: Number(values.isOpen),
        // 确保 isComponent 是数字类型
        isComponent: values.is_component ? 1 : 0,
      };

      console.log('提交数据:', submitData);

      await menuApi.submit(submitData);
      clearMenuAuthorityCache();
      message.success('编辑成功，菜单权限缓存已清理');
      setEditModalVisible(false);
      refresh();
    } catch (error) {
      console.error('编辑菜单失败:', error);
      message.error('编辑失败');
    }
  };

  const handleView = (record: MenuItem) => {
    setCurrentMenu(record);
    setViewModalVisible(true);
  };

  // 图标选择组件
  const IconSelector = ({
    value,
    onChange,
  }: {
    value?: string;
    onChange?: (val: string) => void;
  }) => {
    return (
      <Card
        size="small"
        title="选择图标"
        style={{ maxHeight: '200px', overflow: 'auto' }}
      >
        <Radio.Group
          value={value}
          onChange={(e) => {
            onChange?.(e.target.value);
            setSelectedIcon(e.target.value);
          }}
        >
          <Space wrap>
            {iconList.map((icon) => (
              <Radio.Button
                key={icon.name}
                value={icon.name}
                style={{ padding: '8px 12px' }}
              >
                <Space style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }} size={0}>
                  {icon.component}
                  <span style={{ fontSize: '10px', marginTop: '4px' }}>
                    {icon.label}
                  </span>
                </Space>
              </Radio.Button>
            ))}
          </Space>
        </Radio.Group>
      </Card>
    );
  };

  return (
    <PageContainer
      title="菜单管理"
      subTitle="管理系统菜单，包括添加、编辑、删除菜单等操作"
    >
      <Row gutter={16} style={{ marginBottom: 16 }}>
        <Col span={6}>
          <Card title="租户选择" variant="outlined" style={{ height: 'calc(100vh - 200px)' }}>
            <Tree
              showLine
              defaultExpandAll
              treeData={tenantTree}
              selectedKeys={[selectedTenantId]}
              onSelect={(keys) => {
                if (keys.length > 0) {
                  setSelectedTenantId(keys[0]);
                }
              }}
              style={{ maxHeight: 'calc(100% - 40px)', overflow: 'auto' }}
            />
            <div style={{ marginTop: 16, textAlign: 'center' }}>
              <Button type="link" onClick={refreshTenant}>
                刷新租户列表
              </Button>
            </div>
          </Card>
        </Col>
        <Col span={18}>
          <Alert
            title={
              <span>
                {/* <InfoCircleOutlined style={{ marginRight: 8, color: '#1890ff' }} /> */}
                <strong>功能权限说明：</strong>系统菜单的增删改功能仅对<strong>超级管理员</strong>开放。
                租户如需调整菜单配置，必须通过高级管理员进行操作。
              </span>
            }
            type="info"
            showIcon
            icon={<InfoCircleOutlined style={{ color: '#1890ff' }} />}
            style={{ marginBottom: 16, backgroundColor: '#f0f5ff', borderColor: '#adc6ff' }}
          />
          <StandardTable
            columns={columns}
            dataSource={menus}
            loading={loading}
            rowKey="id"
            pagination={false}
            rowSelection={{
              selectedRowKeys,
              onChange: (keys) => setSelectedRowKeys(keys),
              getCheckboxProps: (record: MenuItem) => ({
                disabled: hasModelMenuInSubtree(record),
                title: hasModelMenuInSubtree(record) ? MODEL_MENU_MANAGE_TIP : undefined,
              }),
            }}
            toolBarRender={() => [
              buttons.some(btn => btn.code === 'menu_add') && (
                <Button
                  key="add"
                  type="primary"
                  icon={<PlusOutlined />}
                  onClick={handleAdd}
                >
                  新增
                </Button>
              ),
              buttons.some(btn => btn.code === 'menu_edit') && (
                <Button
                  key="batch-enable"
                  icon={<CheckCircleOutlined />}
                  onClick={() => handleBatchStatus(1)}
                  disabled={selectedRowKeys.length === 0}
                >
                  批量启用
                </Button>
              ),
              buttons.some(btn => btn.code === 'menu_edit') && (
                <Button
                  key="batch-disable"
                  icon={<StopOutlined />}
                  onClick={() => handleBatchStatus(0)}
                  disabled={selectedRowKeys.length === 0}
                >
                  批量停用
                </Button>
              ),
              buttons.some(btn => btn.code === 'menu_delete') && (
                <Button
                  key="delete"
                  danger
                  icon={<DeleteOutlined />}
                  onClick={handleBatchDelete}
                  disabled={selectedRowKeys.length === 0}
                >
                  删除
                </Button>
              ),
              <Button key="refresh" onClick={refresh}>
                刷新
              </Button>,
            ].filter(Boolean)}
            search={{
              labelWidth: 'auto',
              defaultCollapsed: false,
              span: 8,
            }}
            expandable={{
              defaultExpandAllRows: true,
          childrenColumnName: 'children',
        }}
        locale={{
          emptyText: '暂无菜单数据',
        }}
      />
        </Col>
      </Row>

      {/* 新增/编辑菜单弹窗 */}
      <Modal
        title={editModalVisible ? '编辑菜单' : '新增菜单'}
        open={addModalVisible || editModalVisible}
        onCancel={() => {
          setAddModalVisible(false);
          setEditModalVisible(false);
        }}
        onOk={editModalVisible ? handleEditOk : handleAddOk}
        width={800}
      >
        <Form
          form={form}
          layout="vertical"
          style={{ padding: '24px' }}
          onValuesChange={(changedValues) => {
            if (changedValues.category !== undefined) {
              setMenuType(changedValues.category);
            }
            if (changedValues.parentId !== undefined || changedValues.status === 1) {
              const parentId = changedValues.parentId ?? form.getFieldValue('parentId');
              const disabledAncestor = findDisabledAncestor(parentId);
              if (disabledAncestor && form.getFieldValue('status') !== 0) {
                form.setFieldsValue({ status: 0 });
                message.warning(
                  `上级菜单${disabledMenuLabel(disabledAncestor)}已停用，无法启用当前菜单`,
                );
              }
            }
          }}
        >
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item
                name="name"
                label="菜单名称"
                rules={[{ required: true, message: '请输入菜单名称' }]}
              >
                <Input placeholder="请输入菜单名称" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item
                name="path"
                label="路由地址"
                rules={[{ required: true, message: '请输入路由地址' }]}
              >
                <Input placeholder="请输入路由地址，如：/system/user" />
              </Form.Item>
            </Col>
          </Row>

          <Row gutter={16}>
            <Col span={12}>
              <Form.Item
                name="parentId"
                label="上级菜单"
                rules={[{ required: true, message: '请选择上级菜单' }]}
              >
                <TreeSelect
                  placeholder="请选择上级菜单"
                  treeData={parentMenuOptions}
                  treeDefaultExpandAll
                  showSearch
                  treeNodeFilterProp="title"
                  allowClear
                />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item label="菜单图标">
                <IconSelector value={selectedIcon} onChange={setSelectedIcon} />
              </Form.Item>
            </Col>
          </Row>

          <Row gutter={16}>
            <Col span={12}>
              <Form.Item
                name="code"
                label="菜单编号"
                rules={[{ required: true, message: '请输入菜单编号' }]}
              >
                <Input placeholder="请输入菜单编号" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item
                name="alias"
                label="菜单别名"
                rules={[{ required: true, message: '请输入菜单别名' }]}
              >
                <Input placeholder="请输入菜单别名" />
              </Form.Item>
            </Col>
          </Row>

          <Row gutter={16}>
            <Col span={8}>
              <Form.Item
                name="category"
                label="菜单类型"
                rules={[{ required: true, message: '请选择菜单类型' }]}
                initialValue={1}
              >
                <Radio.Group>
                  <Radio value={1}>菜单</Radio>
                  <Radio value={2}>按钮</Radio>
                </Radio.Group>
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item
                name="status"
                label="是否启用"
                rules={[{ required: true, message: '请选择是否启用' }]}
                initialValue={1}
                extra="停用上级菜单时，其所有下级菜单会自动停用"
              >
                <Radio.Group>
                  <Radio value={1}>启用</Radio>
                  <Radio value={0}>停用</Radio>
                </Radio.Group>
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item
                name="isOpen"
                label="是否缓存"
                rules={[{ required: true, message: '请选择是否缓存' }]}
                initialValue={1}
              >
                <Radio.Group>
                  <Radio value={1}>是</Radio>
                  <Radio value={0}>否</Radio>
                </Radio.Group>
              </Form.Item>
            </Col>
          </Row>

          {/* 当菜单类型为按钮时显示是否生成组件 */}
          {menuType === 2 && (
            <Row gutter={16}>
              <Col span={12}>
                <Form.Item
                  name="is_component"
                  label="是否生成组件"
                  valuePropName="checked"
                  initialValue={false}
                >
                  <Checkbox>是否生成组件</Checkbox>
                </Form.Item>
              </Col>
            </Row>
          )}

          <Row gutter={16}>
            <Col span={12}>
              <Form.Item
                name="sort"
                label="菜单排序"
                rules={[{ required: true, message: '请输入菜单排序' }]}
              >
                <Input type="number" placeholder="请输入菜单排序" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item
                name="tenantId"
                label="租户ID"
                rules={[{ required: true, message: '请输入租户ID' }]}
              >
                <Input
                  placeholder="请输入租户ID"
                  disabled={!isSuperAdmin}
                />
              </Form.Item>
            </Col>
          </Row>

          <Form.Item name="remark" label="菜单备注">
            <TextArea rows={3} placeholder="请输入菜单备注" />
          </Form.Item>
        </Form>
      </Modal>

      {/* 查看菜单弹窗 */}
      <Modal
        title="查看菜单"
        open={viewModalVisible}
        onCancel={() => setViewModalVisible(false)}
        footer={[
          <Button key="ok" onClick={() => setViewModalVisible(false)}>
            确定
          </Button>,
        ]}
        width={600}
      >
        <div style={{ padding: '24px' }}>
          {currentMenu && (
            <div>
              <p>
                <strong>菜单名称：</strong>
                {currentMenu.name}
              </p>
              <p>
                <strong>路由地址：</strong>
                {currentMenu.path}
              </p>
              <p>
                <strong>菜单图标：</strong>
                {getIconByString(currentMenu.source || '')}
              </p>
              <p>
                <strong>菜单编号：</strong>
                {currentMenu.code}
              </p>
              <p>
                <strong>菜单别名：</strong>
                {currentMenu.alias}
              </p>
              <p>
                <strong>上级菜单：</strong>
                {currentMenu.parentName}
              </p>
              <p>
                <strong>菜单排序：</strong>
                {currentMenu.sort}
              </p>
              <p>
                <strong>菜单类型：</strong>
                {currentMenu.category === 1 ? '菜单' : '按钮'}
              </p>
              <p>
                <strong>是否缓存：</strong>
                {currentMenu.isOpen === 1 ? '是' : '否'}
              </p>
              <p>
                <strong>是否生成组件：</strong>
                {currentMenu.isComponent === 1 ? '是' : '否'}
              </p>
              <p>
                <strong>租户ID：</strong>
                {currentMenu.tenantId || '-'}
              </p>
              <p>
                <strong>备注：</strong>
                {currentMenu.remark || '-'}
              </p>
            </div>
          )}
        </div>
      </Modal>
    </PageContainer>
  );
};

export default MenuPage;
