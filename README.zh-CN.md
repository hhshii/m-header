<p align="center">
  <img src="public/icons/icon-128.png" width="96" height="96" alt="">
</p>

<h1 align="center">Global Header Control (GHC)</h1>

<p align="center">在 Chrome 里修改 HTTP 请求头、响应头和 Cookie，或将请求重定向到其他地址。<br>可以只让规则在指定网站或标签页生效。</p>

<p align="center">
  <a href="README.md">English</a> · <strong>简体中文</strong>
</p>

<p align="center">
  <strong><a href="https://chromewebstore.google.com/detail/ghc-%E2%80%94-global-header-contr/fiifplhomifccgllpbnekkngncbicedi">从 Chrome 网上应用店安装</a></strong>
</p>

## 只向一个网站请求法语页面

想看看网店收到法语请求时会显示什么？只需给这个域名设置 `Accept-Language`，然后刷新页面，无需更改浏览器的默认语言。

<p align="center">
  <img src="docs/screenshots/headers.png" width="540" alt="GHC 为 shop.example.test 设置了法语请求头和禁止缓存的响应头，配置将在 30 分钟后停用。">
</p>

1. 打开要测试的网站，点击工具栏里的 **GHC**，再点 **+** 新建配置。
2. 选择 **Filter → Request domain**，填入网站的主机名。图中使用的是示例域名 `shop.example.test`。
3. 选择 [**Mod → Request header**](docs/chrome-web-store/02-modifications.png)，名称填 `Accept-Language`，操作选 **set**，值填 `fr-FR`。
4. 打开 Chrome 开发者工具的 **网络（Network）** 面板，刷新页面。选中页面请求，在 **标头 → 请求标头** 中查看 `Accept-Language: fr-FR`。网站会自行决定显示哪种语言。

图中还用了两个可选设置。通过 **Mod → Response header** 把 `Cache-Control` 设为 `no-store`，让浏览器不缓存这次响应。通过 **Filter → Auto-off timer**，让这组规则在 30 分钟后自动停用。

## 还能用它做什么

| 想测试的场景                                                 | 操作方法                                                                                                              |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| [只在一个标签页调试接口](docs/chrome-web-store/03-scope.png) | 选择 **Filter → Current tab**，添加 `X-Debug` 请求头，再选中需要调试的 HTTP 方法。                                    |
| [测试网站的深色模式](docs/chrome-web-store/04-cookies.png)   | 如果网站用 `theme` Cookie 保存主题，选择 **Mod → Request cookie**，追加 `theme=dark`。                                |
| [用本地服务调试接口](docs/chrome-web-store/05-redirects.png) | 选择 **Mod → Redirect URL**，填入原请求的匹配条件和本地服务地址。用 **Request domain** 将重定向限定在目标接口的域名。 |

点击配置名旁边的开关就能暂停或恢复规则。点击 **Open full editor** 可管理所有配置。GHC 默认自动保存到本地，在 **…** 菜单中可以导入、导出 JSON，或开启 **Browser sync** 跨设备同步。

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
