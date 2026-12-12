<p align="center">
  <img src="public/icons/icon-128.png" width="96" height="96" alt="">
</p>

<h1 align="center">Global Header Control (GHC)</h1>

<p align="center">在 Chrome 中调试 HTTP 流量，用可复用的配置管理请求头、响应头、Cookie 和重定向。</p>

<p align="center">
  <a href="README.md">English</a> · <strong>简体中文</strong>
</p>

<p align="center">
  <strong><a href="https://chromewebstore.google.com/detail/ghc-%E2%80%94-global-header-contr/fiifplhomifccgllpbnekkngncbicedi">从 Chrome 网上应用店安装</a></strong>
</p>

## 主要功能

- **修改请求头、响应头和 Cookie。** 对 Chrome 支持的请求头和响应头执行设置、追加或删除操作，也可以编辑请求 Cookie、`Set-Cookie` 响应头和内容安全策略（CSP）指令。
- **重定向匹配的 URL。** 将请求转发到另一个 URL，预览重定向效果或测试其他接口。
- **限定规则的生效范围。** 按 URL 中包含的文本、正则表达式、请求域名、页面域名、HTTP 方法或资源类型筛选请求，也可以将配置限定在指定标签页、标签页组或窗口。
- **复用调试配置。** 单独启停配置、一键暂停全部配置，或设置定时停用。支持以 JSON 导入和导出配置。

GHC 默认将配置保存在本地。需要跨设备同步时，可以在扩展菜单中开启 **Browser sync**。

## 添加第一条规则

1. [从 Chrome 网上应用店安装 GHC](https://chromewebstore.google.com/detail/ghc-%E2%80%94-global-header-contr/fiifplhomifccgllpbnekkngncbicedi)，并将扩展固定到工具栏。
2. 打开 `https://example.com/`，点击 GHC 图标，再点击配置侧栏中的 **+** 新建配置。
3. 依次选择 **Filter** 和 **Current host**，将规则限定在当前页面的主机名。
4. 依次选择 **Mod** 和 **Request header**。将名称设为 `X-GHC-Debug`，值设为 `enabled`。
5. 打开 Chrome 开发者工具，切换到 **网络（Network）** 面板并刷新页面。选中页面请求，在 **请求标头（Request Headers）** 中确认出现 `X-GHC-Debug: enabled`。

点击弹窗中的 **Open full editor**，可以在独立标签页中编辑配置。

## 从源码构建

使用 Google Chrome 和 Bun 1.4.2 或更高版本。

```sh
bun install --frozen-lockfile
bun run build
```

打开 `chrome://extensions`，启用 **开发者模式**，选择 **加载已解压的扩展程序**，然后选中生成的 `dist/` 目录。

运行 `bun run dev:ext` 可在文件变动后重新构建。每次构建后，在 `chrome://extensions` 中重新加载扩展。macOS 上也可以运行 `bun run debug:ext` 构建扩展并打开独立浏览器配置。Chrome for Testing 和 Chromium 会自动加载扩展。使用 Google Chrome 时，请选择 **加载已解压的扩展程序**。

```sh
bun run check && bun run test && bun run build
```

## 项目链接

- [GitHub 发布版本](https://github.com/hhshii/m-header/releases)和[更新日志](CHANGELOG.md)
- [报告问题或提出功能建议](https://github.com/hhshii/m-header/issues)
- [维护指南](docs/maintenance.md)
