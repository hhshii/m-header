# GHC 维护指南

[返回中文 README](../README.zh-CN.md) · [English README](../README.md)

## 开发与调试

| 命令                 | 用途                                                                                                      |
| -------------------- | --------------------------------------------------------------------------------------------------------- |
| `bun run dev`        | 在 Vite 开发服务器中预览 Svelte 界面。浏览器联调时使用已加载的扩展，才能访问 Chrome 扩展 API。            |
| `bun run dev:ext`    | 监听源码改动并重新构建到 `dist/`。每次构建后，在 `chrome://extensions` 重新加载扩展，再重开弹窗或选项页。 |
| `bun run chrome:ext` | 在 macOS 上用独立用户目录 `.chrome-profile/` 启动浏览器。                                                 |
| `bun run debug:ext`  | 先构建扩展，再执行 `bun run chrome:ext`。                                                                 |
| `bun run pack`       | 校验包和 Manifest 的版本一致性，将 `dist/` 打包为 `ghc-<version>.zip`。                                   |

启动脚本优先使用 `/Applications` 下的 Chrome for Testing 或 Chromium 自动加载扩展。其他安装位置可通过 `GHC_CHROME_APP` 指定对应的 `.app` 路径。使用 Google Chrome 时，在扩展管理页手动加载 `dist/`。

弹窗和选项页共用 [Svelte 编辑器](../src/components/mod-header/ModHeaderApp.svelte)。[后台 Service Worker](../src/background.ts) 将配置编译为 Chrome Declarative Net Request（DNR）规则。Chrome 根据规则修改匹配的请求。[Manifest](../public/manifest.json) 声明扩展权限。

- 调试弹窗时，在弹窗内右击并选择 **检查**。调试后台时，在 `chrome://extensions` 的扩展卡片中打开 **Service worker** 的检查入口。
- 规则未生效时，先检查扩展卡片与 Service Worker 控制台中的错误，再到 Network 面板确认实际请求 URL 和请求头。可用扩展菜单中的 **Inspect compiled rules** 查看编译结果，也可在 Service Worker 控制台调用 `chrome.declarativeNetRequest.getDynamicRules()` 和 `chrome.declarativeNetRequest.getSessionRules()` 查看 Chrome 已注册的规则。
- Chrome 使用 RE2 检查 DNR 正则。调整正则编译时，保留 [`isRegexSupported` 校验和分块逻辑](../src/lib/regex-filters.ts)。Chrome 会把不区分大小写的正则整体转成小写，使 `\S` 变成 `\s`，因此统一通过 `toChromeRegex` 用 `(?i)` 忽略大小写。
- 新增配置字段时，检查[类型与默认值](../src/lib/types.ts)、[校验](../src/lib/validation.ts)、[存储与导入导出](../src/lib/storage.ts)和 [DNR 编译](../src/lib/dnr.ts)。
- 涉及扩展 API 或规则的改动，在 Chrome 中验证弹窗和选项页能读取并保存同一份配置，规则能修改匹配请求，重载扩展后配置与规则能恢复。

## 发布流程

在 `main` 使用 Conventional Commits，由 Release Please 管理版本与更新日志。合并 Release PR 后，[发布工作流](../.github/workflows/release.yml)会运行检查和测试，将扩展包附到 GitHub Release，并在已配置商店凭据时提交 Chrome 网上应用店审核。手动运行工作流时可选择 `publish`、`staged`、`upload-only` 或 `github-only`。

### 配置 Chrome 网上应用店发布

1. 在 GitHub 仓库的 **Settings → Actions → General** 中开启 **Allow GitHub Actions to create and approve pull requests**。
2. 在 Google Cloud 项目中创建发布服务账号和 Workload Identity Federation 信任关系。将命令中的 `YOUR_GCP_PROJECT_ID` 换成实际项目 ID。

   ```sh
   cws_project_id="YOUR_GCP_PROJECT_ID"
   cws_repo="hhshii/m-header"
   cws_service_account="cws-publisher@${cws_project_id}.iam.gserviceaccount.com"
   cws_project_number=$(gcloud projects describe "$cws_project_id" --format="value(projectNumber)")

   gcloud services enable chromewebstore.googleapis.com iamcredentials.googleapis.com \
     --project="$cws_project_id"
   gcloud iam service-accounts create cws-publisher --project="$cws_project_id"
   gcloud iam workload-identity-pools create github \
     --project="$cws_project_id" --location=global --display-name="GitHub Actions"
   gcloud iam workload-identity-pools providers create-oidc github-actions \
     --project="$cws_project_id" --location=global --workload-identity-pool=github \
     --issuer-uri=https://token.actions.githubusercontent.com \
     --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository" \
     --attribute-condition="assertion.repository=='${cws_repo}'"
   gcloud iam service-accounts add-iam-policy-binding "$cws_service_account" \
     --project="$cws_project_id" --role=roles/iam.workloadIdentityUser \
     --member="principalSet://iam.googleapis.com/projects/${cws_project_number}/locations/global/workloadIdentityPools/github/attribute.repository/${cws_repo}"
   ```

3. 在 Chrome 网上应用店开发者后台的 **Account** 页面绑定服务账号。首次上架时，在后台创建应用并上传初始扩展包。
4. 在 GitHub 仓库的 **Settings → Secrets and variables → Actions → Variables** 中添加以下变量。发布工作流通过 GitHub OIDC 获取有效期为 15 分钟的访问令牌。

   | 变量                  | 值                                                                                                 |
   | --------------------- | -------------------------------------------------------------------------------------------------- |
   | `CWS_WIF_PROVIDER`    | `projects/<PROJECT_NUMBER>/locations/global/workloadIdentityPools/github/providers/github-actions` |
   | `CWS_SERVICE_ACCOUNT` | `cws-publisher@<PROJECT_ID>.iam.gserviceaccount.com`                                               |
   | `CWS_PUBLISHER_ID`    | Chrome 网上应用店开发者后台 **Account** 页的 Publisher ID                                          |
   | `CWS_EXTENSION_ID`    | Chrome 网上应用店的扩展 ID                                                                         |
