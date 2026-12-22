import {
  CheckCircleOutlined,
  DeleteOutlined,
  EditOutlined,
  ExportOutlined,
  EyeOutlined,
  ImportOutlined,
  KeyOutlined,
  MoreOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  SettingOutlined,
  SwapOutlined,
  UnlockOutlined,
} from '@ant-design/icons';
import type { ProColumns, ActionType } from '@ant-design/pro-components';
import { PageContainer } from '@ant-design/pro-components';
import StandardTable from '@/components/StandardTable';
import { useAccess, useModel, useRequest } from '@umijs/max';
import {
  App,
  Button,
  Card,
  Col,
  Collapse,
  Descriptions,
  Input,
  Modal,
  Row,
  Space,
  Switch,
  Tag,
  Tree,
  TreeSelect,
} from 'antd';
import type { DataNode } from 'antd/es/tree';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { usePageButtons } from '@/hooks/usePageButtons';
import * as roleApi from '@/services/authority/role';
import * as deptApi from '@/services/system/dept';
import * as postApi from '@/pages/System/Post/service';
import * as userApi from '@/services/system/user';
import * as tenantApi from '@/services/system/tenant';
import UserAdd from './UserAdd';
import UserEdit from './UserEdit';
import UserStatusFlowModal from './UserStatusFlowModal';

const { Panel } = Collapse;

/** 组织树顶层「公司」虚拟根节点 key（点击=查看全部用户；真实公司/分部/部门节点在其下） */
const COMPANY_ROOT_KEY = '__company__';
/** 超管视图顶层「全部租户」虚拟根节点 key（点击=查看所有租户用户；其下为每个租户的分支） */
const ALL_TENANTS_KEY = '__all_tenants__';

/** 人员状态 Tag 配色：在职态(0试用/1正式)绿、临时/延期蓝、退休金、解聘(4)红（该账号登录会被拦截） */
const personStatusColor = (status?: number) => {
  if (status === undefined || status === null) return 'default';
  if (status === 4) return 'red';
  if (status === 5) return 'gold';
  return status === 0 || status === 1 ? 'green' : 'blue';
};

interface User {
  id: string;
  account: string;
  name: string;
  realName: string;
  tenantName: string;
  roleName: string;
  deptName: string;
  deptId: string;
  platform: string;
  phone: string;
  email: string;
  sex: number;
  sexName: string;
  birthday: string;
  workCode: string;
  personStatus: number;
  personStatusName: string;
  certificateNum: string;
  userCode: string;
  positionName: string;
  managerName: string;
  isManager: number;
  status: number;
  createTime: string;
}

interface DeptNode {
  id: string;
  parentId: string;
  /** 后端 /dept/tree 返回 DeptVO，展示名为 deptName/fullName；title 仅作旧接口兼容 */
  title?: string;
  deptName?: string;
  fullName?: string;
  key: string;
  children?: DeptNode[];
}

/** 部门节点展示名：优先旧 title，其次 DeptVO 的 deptName / fullName */
const deptNodeLabel = (n: DeptNode): string =>
  n.title || n.deptName || n.fullName || String(n.id);

const UserPage: React.FC = () => {
  // antd v6：静态 message.xxx / Modal.confirm 拿不到 <AntApp> 上下文，弹层不显示且不跟随主题。
  // 用 App.useApp() 实例（message / modal）替代静态调用。
  const { message, modal } = App.useApp();
  const [selectedRowKeys, setSelectedRowKeys] = useState<React.Key[]>([]);
  const [addModalVisible, setAddModalVisible] = useState<boolean>(false);
  const [editModalVisible, setEditModalVisible] = useState<boolean>(false);
  const [viewModalVisible, setViewModalVisible] = useState<boolean>(false);
  const [statusFlowModalVisible, setStatusFlowModalVisible] = useState<boolean>(false);
  const [roleModalVisible, setRoleModalVisible] = useState<boolean>(false);
  const [roleModalUser, setRoleModalUser] = useState<User | null>(null);
  const [roleModalRoleIds, setRoleModalRoleIds] = useState<string[]>([]);
  const [roleSaving, setRoleSaving] = useState<boolean>(false);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [selectedDeptId, setSelectedDeptId] = useState<string>('');
  const [selectedTenantId, setSelectedTenantId] = useState<string>('');
  const [searchValue, setSearchValue] = useState<string>('');
  const [expandedKeys, setExpandedKeys] = useState<React.Key[]>([]);

  const { initialState } = useModel('@@initialState');
  // 管理员（角色含 admin / administrator / 超级管理员，按后端 SecureUtil.isAdministrator）可跨租户查看
  const { canAdmin } = useAccess();

  // 获取页面按钮权限（自动从路由提取菜单 code）
  const { buttons: pageButtons, loading: buttonsLoading } = usePageButtons();

  // 超管可跨租户查看：拉全部租户 + 各租户部门树，拼成「全部租户 → 租户 → 部门」两级层级；
  // 普通用户仅本租户部门树，根节点为「公司：{租户名}」（按现状）。
  // 全程容错：任一租户部门树或租户列表失败，都不会让整棵树变空（降级为仅本租户公司树）。
  const currentTenantId = (initialState?.currentUser as any)?.tenantId as
    | string
    | undefined;
  const isSuperViewer = canAdmin || currentTenantId === '000000';
  const [deptTreeRaw, setDeptTreeRaw] = useState<DeptNode[]>([]);
  const [deptLoading, setDeptLoading] = useState<boolean>(false);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setDeptLoading(true);
      const buildCompanyRoot = (data: any[]): any[] => {
        const tName = (initialState?.currentUser as any)?.tenantName as
          | string
          | undefined;
        return [
          {
            id: COMPANY_ROOT_KEY,
            parentId: '-1',
            key: COMPANY_ROOT_KEY,
            title: tName ? `公司：${tName}` : '公司',
            children: data,
          },
        ];
      };
      try {
        if (!isSuperViewer) {
          const res = await deptApi.tree();
          const data = Array.isArray(res) ? res : (res as any)?.data || [];
          if (!cancelled) setDeptTreeRaw(buildCompanyRoot(data));
          return;
        }
        // 超管：先取全部租户（失败则降级为仅本租户公司树，保证树可见）
        let tenants: any[] = [];
        try {
          const sel = await tenantApi.select();
          tenants = Array.isArray(sel) ? sel : (sel as any)?.data ?? [];
        } catch {
          const res = await deptApi.tree();
          const data = Array.isArray(res) ? res : (res as any)?.data || [];
          if (!cancelled) setDeptTreeRaw(buildCompanyRoot(data));
          return;
        }
        // 各租户部门树并行获取，单个失败仅跳过该租户（allSettled 容错）
        const results = await Promise.allSettled(
          tenants.map(async (t: any) => {
            const res = await deptApi.tree({ tenantId: t.tenantId });
            const children = Array.isArray(res) ? res : (res as any)?.data || [];
            return {
              id: `tenant:${t.tenantId}`,
              parentId: ALL_TENANTS_KEY,
              key: `tenant:${t.tenantId}`,
              title: `租户：${t.tenantName}`,
              tenantId: t.tenantId,
              children,
            };
          }),
        );
        const tenantNodes = results
          .filter((r): r is PromiseFulfilledResult<any> => r.status === 'fulfilled')
          .map((r) => (r as PromiseFulfilledResult<any>).value);
        if (!cancelled) {
          setDeptTreeRaw([
            {
              id: ALL_TENANTS_KEY,
              parentId: '-1',
              key: ALL_TENANTS_KEY,
              title: '全部租户',
              children: tenantNodes,
            },
          ]);
        }
      } catch (e: any) {
        // 极端兜底：连本租户公司树都拉不到时，留空树（页面其余功能仍可用）
        if (!cancelled) setDeptTreeRaw([]);
      } finally {
        if (!cancelled) setDeptLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isSuperViewer]);
  const deptTree: DeptNode[] = deptTreeRaw;

  // 获取角色树数据
  const { data: roleTreeData } = useRequest(roleApi.tree);

  // 获取岗位列表数据
  const { data: positionListData } = useRequest(postApi.list);

  // 用户列表：服务端分页（ProTable request 模式）——current/size 传后端，
  // 组织树子树过滤（deptId）+ 租户过滤（tenantId）均由后端完成
  const tableRef = useRef< | undefined>(undefined);
  const usersRef = useRef<User[]>([]);

  /**
   * ProTable 列头排序 → Blade 的 ascs/descs 信封参数。
   * 值为**数据库列名**（Blade 直接拼进 ORDER BY，见 Condition.getPage）。
   * ⚠️ 只能登记 blade_user 表里真实存在的列；managerName 是 UserWrapper 依据
   * managerId 回填的计算字段（表里无 manager_name 列），登记进去会导致 SQL 报错，
   * 故该列走前端排序（见 columns）。
   */
  const SORT_FIELD_MAP: Record<string, string> = {
    realName: 'real_name',
    account: 'account',
    workCode: 'work_code',
  };

  const fetchUsers = async (params: any, sort?: any) => {
    const {
      current = 1,
      pageSize = 10,
      account,
      realName,
      workCode,
      deptId,
      tenantId,
    } = params || {};

    // sort = { realName: 'ascend' | 'descend' }，取第一个生效的排序字段
    let ascs: string | undefined;
    let descs: string | undefined;
    const sortKey = Object.keys(sort || {})[0];
    if (sortKey && SORT_FIELD_MAP[sortKey]) {
      if (sort[sortKey] === 'ascend') ascs = SORT_FIELD_MAP[sortKey];
      else if (sort[sortKey] === 'descend') descs = SORT_FIELD_MAP[sortKey];
    }

    const res = await userApi.list({
      current: current ?? 1,
      // blade-tool Query 已新增 pageSize 字段兼容 ProTable 原生分页参数（getSize() 优先取 pageSize），
      // 且 Condition.getQueryWrapper 已将 pageSize 从查询列排除，可直接透传
      pageSize: pageSize ?? 10,
      account: account || undefined,
      realName: realName || undefined,
      workCode: workCode || undefined,
      deptId: deptId || undefined,
      tenantId: tenantId || undefined,
      ascs,
      descs,
    });
    const page = Array.isArray(res)
      ? { records: res, total: res.length }
      : res?.records
        ? res
        : res?.data || { records: [], total: 0 };
    const records = (page.records || []).map((user: any) => ({
      ...user,
      account: user.account || user.username || '',
      realName: user.realName || user.name || '',
      tenantName: user.tenantName || '管理组',
      roleName: user.roleName || user.role || '暂无分配',
      deptName: user.deptName || '暂无分配',
      platform: user.platform || 'web',
      sexName: user.sex === 1 ? '男' : user.sex === 2 ? '女' : '未知',
      personStatusName:
        userApi.PERSON_STATUS_TEXT[user.personStatus as number] || '-',
    }));
    usersRef.current = records as User[];
    return { data: records, total: page.total ?? records.length, success: true };
  };

  // 部门节点 id → 所属租户ID（超管视图：点击某部门时连带其租户一起过滤，避免跨租户 deptId 歧义）
  const deptTenantMap = useMemo(() => {
    const map = new Map<string, string>();
    const walk = (nodes: any[], tenantId?: string) => {
      nodes.forEach((n) => {
        const tid = n.tenantId ?? tenantId;
        if (tid) map.set(String(n.id), tid);
        if (n.children) walk(n.children, tid);
      });
    };
    walk(deptTree);
    return map;
  }, [deptTree]);

  // 树节点 id → title 映射（列表顶部过滤标签用）
  const deptTitleMap = useMemo(() => {
    const map = new Map<string, string>();
    const walk = (nodes: DeptNode[]) =>
      nodes.forEach((n) => {
        map.set(n.id, deptNodeLabel(n));
        if (n.children) walk(n.children);
      });
    walk(deptTree);
    return map;
  }, [deptTree]);

  // 转换角色树数据
  const roleTree = useMemo(() => {
    const data = Array.isArray(roleTreeData)
      ? roleTreeData
      : roleTreeData?.data || [];
    return data;
  }, [roleTreeData]);

  // 转换岗位列表数据
  const positionList = useMemo(() => {
    const records = Array.isArray(positionListData)
      ? positionListData
      : positionListData?.records || positionListData?.data || [];
    return records;
  }, [positionListData]);

  // 构建树形数据
  const buildTreeData = (data: DeptNode[]): DataNode[] => {
    return data.map((item) => ({
      key: item.id,
      title: deptNodeLabel(item),
      children: item.children ? buildTreeData(item.children) : undefined,
    }));
  };

  // 默认展开：超管仅展开「全部租户」根 + 各租户节点（部门层级默认收起，避免一次性展开过多）；
  // 普通用户展开整棵部门树（按现状）
  React.useEffect(() => {
    if (deptTree.length > 0) {
      if (isSuperViewer) {
        const tenantKeys =
          (deptTree[0]?.children as any[] | undefined)?.map((n) => n.key) ?? [];
        setExpandedKeys([ALL_TENANTS_KEY, ...tenantKeys]);
      } else {
        const getAllKeys = (data: DeptNode[]): string[] => {
          let keys: string[] = [];
          data.forEach((item) => {
            keys.push(item.id);
            if (item.children) {
              keys = keys.concat(getAllKeys(item.children));
            }
          });
          return keys;
        };
        setExpandedKeys(getAllKeys(deptTree));
      }
    }
  }, [deptTree, isSuperViewer]);

  // 处理树节点选择：
  //   全部租户根 / 取消选择 = 查看所有租户用户；
  //   租户节点 = 按该租户过滤；
  //   部门节点 = 按该部门（连同所属租户）过滤；后端按子树 + 租户隔离。
  const handleDeptSelect = (selectedKeys: React.Key[], _info: any) => {
    const key = selectedKeys[0] as string;
    // 全部租户根（超管）或 公司根（普通用户）= 查看全部，清空过滤
    if (!key || key === ALL_TENANTS_KEY || key === COMPANY_ROOT_KEY) {
      setSelectedTenantId('');
      setSelectedDeptId('');
      return;
    }
    if (key.startsWith('tenant:')) {
      setSelectedTenantId(key.slice('tenant:'.length));
      setSelectedDeptId('');
      return;
    }
    setSelectedTenantId(deptTenantMap.get(key) || '');
    setSelectedDeptId(key);
  };

  // 处理展开/折叠
  const handleExpand = (expandedKeys: React.Key[]) => {
    setExpandedKeys(expandedKeys);
  };

  const columns: ProColumns<User>[] = [
    {
      title: '登录账号',
      dataIndex: 'account',
      key: 'account',
      search: true,
      width: 120,
    },
    {
      title: '工号',
      dataIndex: 'workCode',
      key: 'workCode',
      search: true,
      width: 110,
      render: (workCode) => workCode || '-',
    },
    {
      title: '人员状态',
      dataIndex: 'personStatus',
      key: 'personStatus',
      width: 90,
      render: (_, record: User) => (
        // P3-5 口径：在职 = 0/1/2/3/5，解聘(4) 灰红（该账号登录将被拦截）
        <Tag color={personStatusColor(record.personStatus)}>
          {record.personStatusName || '-'}
        </Tag>
      ),
    },
    {
      title: '所属租户',
      dataIndex: 'tenantName',
      key: 'tenantName',
      width: 120,
      render: (tenantName) => <Tag color="blue">{tenantName}</Tag>,
    },
    {
      title: '用户姓名',
      dataIndex: 'realName',
      key: 'realName',
      search: true,
      // 后端排序：走 ascs/descs = real_name（全量数据排序，分页也准确）
      sorter: true,
      width: 120,
    },
    {
      title: '所属角色',
      dataIndex: 'roleName',
      key: 'roleName',
      width: 150,
      render: (roleName) => <Tag color="cyan">{roleName || '暂无分配'}</Tag>,
    },
    {
      title: '所属部门',
      dataIndex: 'deptName',
      key: 'deptName',
      width: 150,
      render: (deptName) => (
        <span style={{ color: '#1890ff' }}>{deptName || '暂无分配'}</span>
      ),
    },
    {
      // 直属上级：后端 UserWrapper 依据 managerId 回填 managerName（DB 默认 -1 = 无主管）
      title: '直属上级',
      dataIndex: 'managerName',
      key: 'managerName',
      width: 120,
      // ⚠️ 前端排序（仅当前页）：blade_user 表没有 manager_name 列（该值是 wrapper 计算回填），
      // 无法走后端 ORDER BY。需要全量排序时得改后端 join 上级表，见 SORT_FIELD_MAP 注释。
      // localeCompare + zh-Hans-CN 保证中文按拼音序而非 UTF-8 码点序。
      sorter: (a: User, b: User) =>
        (a.managerName || '').localeCompare(b.managerName || '', 'zh-Hans-CN'),
      render: (managerName) => (
        <span style={{ color: managerName ? '#52c41a' : '#999' }}>
          {managerName || '无'}
        </span>
      ),
    },
    {
      title: '用户平台',
      dataIndex: 'platform',
      key: 'platform',
      width: 100,
      render: (platform) => <Tag color="purple">{platform || 'web'}</Tag>,
    },
    {
      title: '操作',
      key: 'action',
      width: 200,
      render: (_: any, record: User) => (
        <Space>
          <Button
            type="link"
            icon={<EyeOutlined />}
            onClick={() => {
              setCurrentUser(record);
              setViewModalVisible(true);
            }}
          >
            查看
          </Button>
          <Button
            type="link"
            icon={<EditOutlined />}
            onClick={() => {
              setCurrentUser(record);
              setEditModalVisible(true);
            }}
          >
            编辑
          </Button>
          <Button
            type="link"
            icon={<SwapOutlined />}
            onClick={() => {
              setCurrentUser(record);
              setStatusFlowModalVisible(true);
            }}
          >
            办理
          </Button>
        </Space>
      ),
    },
  ];

  const handleBatchDelete = () => {
    if (selectedRowKeys.length === 0) {
      message.warning('请选择要删除的用户');
      return;
    }
    modal.confirm({
      title: '确认删除',
      content: `确定要删除选中的 ${selectedRowKeys.length} 个用户吗？`,
      onOk: async () => {
        try {
          // 后端 @RequestParam ids 用 Func.toLongList 解析，传逗号分隔串
          const idList = selectedRowKeys.map((id) => String(id)).join(',');
          await userApi.remove({ ids: idList });
          message.success('删除成功');
          setSelectedRowKeys([]);
          tableRef.current?.reload();
        } catch (_error) {
          message.error('删除失败');
        }
      },
    });
  };

  const handleResetPassword = () => {
    if (selectedRowKeys.length === 0) {
      message.warning('请选择要重置密码的用户');
      return;
    }
    modal.confirm({
      title: '重置密码确认',
      content: '确定将选择账号密码重置为初始密码?',
      onOk: async () => {
        try {
          // 后端 @RequestParam userIds 用 Func.toLongList 解析，需传逗号分隔串（非 JSON 数组）
          const idList = selectedRowKeys.map((id) => String(id)).join(',');
          await userApi.resetPassword({ userIds: idList });
          message.success('密码重置成功');
          setSelectedRowKeys([]);
          tableRef.current?.reload();
        } catch (_error) {
          message.error('密码重置失败');
        }
      },
    });
  };

  // 角色树：roleApi.tree 返回 {id,title/name,children}，TreeSelect 需要 {value,label,children}
  const roleTreeOptions = useMemo(() => {
    const build = (data: any[]): any[] => {
      if (!Array.isArray(data)) return [];
      return data.map((item) => ({
        value: String(item.id),
        label: item.title || item.name,
        children: item.children ? build(item.children) : undefined,
      }));
    };
    return build(roleTree);
  }, [roleTree]);

  // 打开角色配置弹窗：用 detail 拿权威 roleId（列表仅返回 roleName，按名字反查有歧义）
  const handleOpenRoleModal = async () => {
    if (selectedRowKeys.length === 0) {
      message.warning('请选择要配置角色的用户');
      return;
    }
    const id = String(selectedRowKeys[0]);
    const target = usersRef.current.find((u) => String(u.id) === id) || null;
    setRoleModalUser(target);
    try {
      const res = await userApi.detail({ id });
      const detailUser = (res as any)?.data ?? res;
      const roleId = (detailUser as any)?.roleId;
      setRoleModalRoleIds(
        roleId
          ? String(roleId)
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : [],
      );
    } catch (_error) {
      // 拿不到详情时清空，允许用户重新选择（不阻断弹窗）
      setRoleModalRoleIds([]);
    }
    setRoleModalVisible(true);
  };

  // 保存角色配置：调用 /user/grant（userIds + roleIds，覆盖式赋值）
  const handleSaveRoles = async () => {
    if (!roleModalUser) return;
    setRoleSaving(true);
    try {
      await userApi.grantRole({
        userIds: String(roleModalUser.id),
        roleIds: roleModalRoleIds.join(','),
      });
      message.success('角色配置成功');
      setRoleModalVisible(false);
      tableRef.current?.reload();
    } catch (_error) {
      message.error('角色配置失败');
    } finally {
      setRoleSaving(false);
    }
  };

  // 查看详情内容
  const ViewContent = ({ user }: { user: User }) => (
    <Collapse defaultActiveKey={['1', '2', '3']}>
      <Panel header="基础信息" key="1">
        <Descriptions column={2} bordered size="small">
          <Descriptions.Item label="所属租户">
            {user.tenantName}
          </Descriptions.Item>
          <Descriptions.Item label="用户平台">
            {user.platform?.toUpperCase()}
          </Descriptions.Item>
          <Descriptions.Item label="登录账号">{user.account}</Descriptions.Item>
          <Descriptions.Item label="工号">{user.workCode || '-'}</Descriptions.Item>
          <Descriptions.Item label="用户状态">
            <Tag color={user.status === 1 ? 'green' : 'red'}>
              {user.status === 1 ? '启用' : '禁用'}
            </Tag>
          </Descriptions.Item>
          <Descriptions.Item label="人员状态">
            <Tag
              color={
                user.personStatus === 0 || user.personStatus === 1
                  ? 'green'
                  : user.personStatus === 3 || user.personStatus === 2
                    ? 'blue'
                    : 'red'
              }
            >
              {user.personStatusName || '-'}
            </Tag>
          </Descriptions.Item>
          <Descriptions.Item label="证件号">
            {user.certificateNum?.replace(/(\d{4})\d+(\d{3})/, '$1***********$2') || '-'}
          </Descriptions.Item>
        </Descriptions>
      </Panel>
      <Panel header="详细信息" key="2">
        <Descriptions column={2} bordered size="small">
          <Descriptions.Item label="用户昵称">{user.name}</Descriptions.Item>
          <Descriptions.Item label="用户姓名">
            {user.realName}
          </Descriptions.Item>
          <Descriptions.Item label="手机号码">
            {user.phone?.replace(/(\d{3})\d{4}(\d{4})/, '$1****$2')}
          </Descriptions.Item>
          <Descriptions.Item label="电子邮箱">
            {user.email?.replace(/(.{2}).+(@.+)/, '$1***$2')}
          </Descriptions.Item>
          <Descriptions.Item label="用户性别">{user.sexName}</Descriptions.Item>
          <Descriptions.Item label="用户生日">
            {user.birthday}
          </Descriptions.Item>
        </Descriptions>
      </Panel>
      <Panel header="职责信息" key="3">
        <Descriptions column={2} bordered size="small">
          <Descriptions.Item label="用户编号">
            {user.userCode || '-'}
          </Descriptions.Item>
          <Descriptions.Item label="所属角色">
            <Tag color="blue">{user.roleName}</Tag>
          </Descriptions.Item>
          <Descriptions.Item label="所属部门">
            {user.deptName?.split(',').map((d, i) => (
              <Tag key={i} color="cyan">
                {d}
              </Tag>
            ))}
          </Descriptions.Item>
          <Descriptions.Item label="所属岗位">
            <Tag color="orange">{user.positionName || '-'}</Tag>
          </Descriptions.Item>
          <Descriptions.Item label="直属主管">
            {user.managerName || '-'}
          </Descriptions.Item>
          <Descriptions.Item label="是否主管">
            <Switch
              checked={user.isManager === 1}
              disabled
              checkedChildren="是"
              unCheckedChildren="否"
            />
          </Descriptions.Item>
        </Descriptions>
      </Panel>
    </Collapse>
  );

  return (
    <PageContainer
      title="用户管理"
      subTitle="管理系统用户，包括添加、编辑、删除用户等操作"
    >
      <Row gutter={16} className="mf-user-layout">
        {/* 左侧部门树 */}
        <Col span={5} className="mf-user-tree-col">
          <Card
            title={isSuperViewer ? '组织 / 租户' : '组织机构'}
            extra={
              <Button
                type="text"
                icon={<ReloadOutlined />}
                onClick={() => tableRef.current?.reload()}
                size="small"
              />
            }
            loading={deptLoading}
            styles={{ body: { padding: '12px', minHeight: '600px' } }}
          >
            <Input
              placeholder="输入关键字进行过滤"
              prefix={<SearchOutlined />}
              value={searchValue}
              onChange={(e) => setSearchValue(e.target.value)}
              style={{ marginBottom: 12 }}
            />
            <Tree
              treeData={buildTreeData(deptTree)}
              onSelect={handleDeptSelect}
              expandedKeys={expandedKeys}
              onExpand={handleExpand}
              selectable
              showLine
              showIcon={false}
              style={{ maxHeight: '500px', overflow: 'auto' }}
            />
          </Card>
        </Col>

        {/* 右侧用户列表 */}
        <Col span={19} className="mf-user-list-col">
          {(selectedTenantId || selectedDeptId) && (
            <div style={{ marginBottom: 8 }}>
              <Tag
                closable
                color="blue"
                onClose={() => {
                  setSelectedTenantId('');
                  setSelectedDeptId('');
                }}
              >
                {selectedTenantId
                  ? `租户过滤：${deptTitleMap.get(`tenant:${selectedTenantId}`) || selectedTenantId}`
                  : `组织过滤：${deptTitleMap.get(selectedDeptId) || selectedDeptId}`}
              </Tag>
            </div>
          )}
          <StandardTable<User>
            columns={columns}
            actionRef={tableRef}
            request={fetchUsers}
            params={{
              // 超管不强制自身租户：selectedTenantId 为空=全部租户（后端 isAdministrator 放行），
              // 选中某租户/部门时按之过滤；普通用户该项恒为空，由后端按会话租户隔离。
              deptId: selectedDeptId || undefined,
              tenantId: selectedTenantId || undefined,
            }}
            rowKey="id"
            pagination={{ defaultPageSize: 10, showSizeChanger: true }}
            rowSelection={{
              selectedRowKeys,
              onChange: (keys) => setSelectedRowKeys(keys),
            }}
            toolBarRender={() => [
              pageButtons.some((btn) => btn.code === 'user_add') && (
                <Button
                  key="add"
                  type="primary"
                  icon={<PlusOutlined />}
                  onClick={() => setAddModalVisible(true)}
                >
                  新增
                </Button>
              ),
              pageButtons.some((btn) => btn.code === 'user_delete') && (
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
              <Button
                key="status-flow"
                icon={<SwapOutlined />}
                disabled={selectedRowKeys.length !== 1}
                onClick={() => {
                  const target = usersRef.current.find(
                    (u) => String(u.id) === String(selectedRowKeys[0]),
                  );
                  if (!target) {
                    message.warning('请选择一条用户记录');
                    return;
                  }
                  setCurrentUser(target);
                  setStatusFlowModalVisible(true);
                }}
              >
                办理状态变更
              </Button>,
              pageButtons.some((btn) => btn.code === 'user_audit') && (
                <Button key="audit" icon={<CheckCircleOutlined />}>
                  审核
                </Button>
              ),
              pageButtons.some((btn) => btn.code === 'user_role') && (
                <Button
                  key="role"
                  icon={<SettingOutlined />}
                  onClick={handleOpenRoleModal}
                  disabled={selectedRowKeys.length === 0}
                >
                  角色配置
                </Button>
              ),
              pageButtons.some((btn) => btn.code === 'user_reset') && (
                <Button
                  key="password"
                  icon={<KeyOutlined />}
                  onClick={handleResetPassword}
                  disabled={selectedRowKeys.length === 0}
                >
                  密码重置
                </Button>
              ),
              pageButtons.some((btn) => btn.code === 'user_unlock') && (
                <Button key="unlock" icon={<UnlockOutlined />}>
                  账户解封
                </Button>
              ),
              pageButtons.some((btn) => btn.code === 'user_import') && (
                <Button key="import" icon={<ImportOutlined />}>
                  导入
                </Button>
              ),
              pageButtons.some((btn) => btn.code === 'user_export') && (
                <Button key="export" icon={<ExportOutlined />}>
                  导出
                </Button>
              ),
            ].filter(Boolean)}
            search={{
              labelWidth: 'auto',
            }}
          />
        </Col>
      </Row>

      {/* 新增用户弹窗 */}
      <Modal
        title="新增用户"
        open={addModalVisible}
        onCancel={() => setAddModalVisible(false)}
        footer={null}
        width={800}
      >
        <UserAdd
          onOk={() => {
            setAddModalVisible(false);
            tableRef.current?.reload();
          }}
          onSaved={() => tableRef.current?.reload()}
          onCancel={() => setAddModalVisible(false)}
          roleTree={roleTree}
          deptTree={deptTree}
          positionList={positionList}
        />
      </Modal>

      {/* 编辑用户弹窗 */}
      <Modal
        title="编辑用户"
        open={editModalVisible}
        onCancel={() => setEditModalVisible(false)}
        footer={null}
        width={800}
      >
        {currentUser && (
          <UserEdit
            user={currentUser}
            onOk={() => {
              setEditModalVisible(false);
              tableRef.current?.reload();
            }}
            onCancel={() => setEditModalVisible(false)}
            roleTree={roleTree}
            deptTree={deptTree}
            positionList={positionList}
          />
        )}
      </Modal>

      {/* 办理状态变更弹窗（P3-2） */}
      <UserStatusFlowModal
        open={statusFlowModalVisible}
        user={currentUser}
        onCancel={() => setStatusFlowModalVisible(false)}
        onOk={() => {
          setStatusFlowModalVisible(false);
          tableRef.current?.reload();
        }}
      />

      {/* 角色配置弹窗 */}
      <Modal
        title={`角色配置${roleModalUser ? ` - ${roleModalUser.realName || roleModalUser.account}` : ''}`}
        open={roleModalVisible}
        onCancel={() => setRoleModalVisible(false)}
        onOk={handleSaveRoles}
        okText="保存"
        cancelText="取消"
        confirmLoading={roleSaving}
        width={480}
        destroyOnHidden
      >
        <div style={{ marginBottom: 8, color: '#666' }}>
          为用户选择所属角色（可多选）。保存后将覆盖该用户原有角色。
        </div>
        <TreeSelect
          style={{ width: '100%' }}
          treeData={roleTreeOptions}
          value={roleModalRoleIds}
          onChange={(v) => setRoleModalRoleIds(v as string[])}
          treeCheckable
          showCheckedStrategy={TreeSelect.SHOW_CHILD}
          placeholder="请选择角色"
          allowClear
          maxTagCount="responsive"
        />
      </Modal>

      {/* 查看用户弹窗 */}
      <Modal
        title="查看用户"
        open={viewModalVisible}
        onCancel={() => setViewModalVisible(false)}
        footer={[
          <Button key="ok" onClick={() => setViewModalVisible(false)}>
            确定
          </Button>,
        ]}
        width={800}
      >
        <div style={{ padding: '24px' }}>
          {currentUser && <ViewContent user={currentUser} />}
        </div>
      </Modal>
    </PageContainer>
  );
};

export default UserPage;
