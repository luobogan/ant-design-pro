/**
 * @name 代理的配置
 * @see 在生产环境 代理是无法生效的，所以这里没有生产环境的配置
 * -------------------------------
 * The agent cannot take effect in the production environment
 * so there is no configuration of the production environment
 * For details, please see
 * https://pro.ant.design/docs/deploy
 *
 * @doc https://umijs.org/docs/guides/proxy
 */
export default {
  // 如果需要自定义本地开发服务器  请取消注释按需调整
  dev: {
    // TaiDing 网关：localhost:8000/api/** -> http://127.0.0.1:9081/**
    '/api': {
      // 要代理的地址
      target: 'http://127.0.0.1:9081',
      // 配置了这个可以从 http 代理到 https
      // 依赖 origin 的功能可能需要这个，比如 cookie
      changeOrigin: true,
      // 转发 WebSocket 升级请求（消息中心 SockJS 的 websocket 传输依赖此项，
      // 未开启时升级会被 dev server 拦下，表现为 "closed before the connection is established"）
      ws: true,
      // 重写路径，移除 /api 前缀
      pathRewrite: { '^/api': '' },
    },
    // 代理上传的静态资源
    '/uploads/': {
      target: 'http://127.0.0.1:9081/',
      changeOrigin: true,
    },
    // WPS WebOffice 服务端回调（/v3/3rd/files/**）与文件内容下载（/doc/file/**）→ 直连 taiding-doc:9120
    '/v3/3rd': {
      target: 'http://127.0.0.1:9120',
      changeOrigin: true,
    },
    '/doc/file': {
      target: 'http://127.0.0.1:9120',
      changeOrigin: true,
    },
  },
  /**
   * @name 详细的代理配置
   * @doc https://github.com/chimurai/http-proxy-middleware
   */
  test: {
    // localhost:8000/api/** -> https://pro-api.ant-design-demo.workers.dev/api/**
    '/api/': {
      target: 'https://pro-api.ant-design-demo.workers.dev',
      changeOrigin: true,
    },
  },
  pre: {
    '/api/': {
      target: 'your pre url',
      changeOrigin: true,
    },
  },
};
