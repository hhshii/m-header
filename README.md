# GHC — Global Header Control

`GHC`（Global Header Control）是一个基于 Chrome Manifest V3 的请求调试扩展。它把常用的请求改写规则组织为可开关的 Profile，并通过 Chrome 的 Declarative Net Request（DNR）能力在浏览器侧应用规则。

目前支持：

- 请求/响应 Header 的新增、覆盖、追加与删除
- 请求与响应 Cookie 修改、CSP 响应头编辑
- URL、域名、资源类型、请求方法，以及当前标签页/标签页组/窗口范围过滤
- URL 重定向和 Profile 自动关闭
- 配置导入导出，以及可选的 Chrome Sync 同步

## 技术结构

这是一个 Svelte 5 + TypeScript + Vite Plus 项目，构建后是一个 Manifest V3 扩展：

| 位置                                                 | 职责                                                            |
| ---------------------------------------------------- | --------------------------------------------------------------- |
| `src/popup.ts`                                       | 扩展图标点击后显示的 Popup 入口                                 |
| `src/options.ts`                                     | 完整配置页入口                                                  |
| `src/components/mod-header/ModHeaderApp.svelte`      | 两个界面共用的编辑器与交互逻辑                                  |
| `src/components/mod-header/editor-session.svelte.ts` | 编辑状态、历史记录、保存与跨页面同步                            |
| `src/background.ts`                                  | Service Worker：校验配置、同步 DNR 规则、处理自动关闭和存储变更 |
| `src/lib/dnr.ts`                                     | 将 Profile 编译为 Chrome DNR 规则                               |
| `src/lib/storage.ts`                                 | `chrome.storage` 持久化、草稿和跨端同步                         |
| `public/manifest.json`                               | 扩展权限、Popup、Options 和 Service Worker 声明                 |
| `dist/`                                              | 构建产物；Chrome 加载的目录，不提交到 Git                       |

扩展的页面不能直接拦截或修改请求。配置保存后，后台 Service Worker 会将启用的 Profile 编译为 DNR dynamic/session rules，再由 Chrome 对匹配请求执行修改。

## 环境要求

- Google Chrome（建议使用较新的稳定版，Manifest V3 和 DNR 依赖 Chrome 浏览器能力）
- Bun 1.4 或更高版本（项目使用 `bun.lock` 锁定依赖）

安装依赖：

```bash
bun install --frozen-lockfile
```

项目统一使用 Bun 管理依赖和执行脚本，请不要使用 pnpm、npm 或 Yarn，以免生成额外锁文件或改写 `node_modules/` 的链接布局。首次拉取项目、依赖目录损坏或切换运行环境后，重新执行上述命令。

类型检查使用 TypeScript 7（`@typescript/native` 别名）和 `svelte-check --tsgo`。按 [svelte-check 的兼容要求](https://github.com/sveltejs/language-tools/tree/master/packages/svelte-check#typescript-7-supports)，`typescript` 依赖暂时保留在 6.x，供 Svelte 工具使用编译器 API；升级依赖时需保留这两个版本。

## 常用命令

```bash
# 启动普通 Vite 开发服务器，用于快速预览 Svelte UI
bun run dev

# 持续构建扩展到 dist/，用于浏览器联调
bun run dev:ext

# 生产构建扩展到 dist/
bun run build

# 将已构建的 dist/ 打包为 ghc-<version>.zip（会校验 package.json 与 manifest.json 版本一致）
bun run pack

# 打开一个独立 Chrome Profile，并自动加载 dist/ 中的扩展
bun run chrome:ext

# 先构建，再打开已加载扩展的独立 Chrome
bun run debug:ext

# TypeScript、Lint 与格式检查
bun run check

# 运行一次全部单元测试
bun run test
```

`bun run dev` 不在 Chrome 扩展上下文内运行，因而没有真实的 `chrome.*` API。它适合调界面；要验证存储、当前标签页、后台 Service Worker 或网络规则时，请使用 `bun run dev:ext` 或 `bun run debug:ext`。

## 本地开发

### 方案一：监听构建并手动加载（推荐）

1. 安装依赖后启动监听构建：

   ```bash
   bun run dev:ext
   ```

2. 在 Chrome 地址栏打开 `chrome://extensions`。
3. 开启右上角的“开发者模式”。
4. 点击“加载已解压的扩展程序”，选择本项目的 `dist/` 目录。
5. 将 `GHC` 固定到工具栏，打开任意网页后点击图标即可使用 Popup；点击扩展详情中的“扩展程序选项”可打开完整配置页。

监听构建会刷新 `dist/` 文件，但 Chrome 不会自动重新执行新的 Service Worker 或页面代码。每次构建完成后，在 `chrome://extensions` 点击此扩展的刷新按钮，然后关闭并重新打开 Popup/Options 页面。

### 方案二：一条命令启动隔离浏览器

```bash
bun run debug:ext
```

该命令会先运行生产构建，再以项目内 `.chrome-profile/` 作为独立用户目录启动 Chrome，并加载 `dist/`。这样不会污染日常 Chrome Profile，测试时的扩展存储、登录态和已安装扩展也彼此隔离。

目前 `bun run chrome:ext` 使用 macOS 的 `open -a "Google Chrome"` 启动浏览器；在 Linux 或 Windows 上，请按“方案一”手动加载 `dist/`，或调整 `scripts/open-extension.mjs` 中的浏览器启动命令。

如果正在修改代码，推荐终端 A 运行 `bun run dev:ext`，终端 B 首次运行 `bun run chrome:ext`；后续仍按上节所述，在扩展管理页刷新扩展。

## 调试指南

### 调试 Popup 和 Options 页面

- **Popup**：点击工具栏中的扩展图标，在 Popup 内右键，选择“检查”。调试时保持 DevTools 打开，避免 Popup 失焦后关闭。
- **Options**：从 `chrome://extensions` 的扩展详情页打开“扩展程序选项”，然后按普通网页方式打开 DevTools。
- **普通 UI 预览**：使用 `bun run dev`。由于没有扩展 API，不应把这里的行为当作最终联调结果。

### 调试后台 Service Worker

1. 打开 `chrome://extensions`，找到 `GHC — Global Header Control`。
2. 在扩展卡片的“Service worker”一行点击 `检查`（英文界面为 `Inspect`）。
3. 在弹出的 DevTools 中查看 Console、Sources 和 Network。

后台逻辑位于 `src/background.ts`。它在安装/启动、存储变更、标签页变化和收到页面消息时重新应用规则。Manifest V3 的 Service Worker 会在空闲后停止，这是正常现象；打开它的 DevTools 或触发一次扩展操作即可再次唤醒。

### 验证规则是否生效

建议使用一个可控接口或测试站点，避免把调试规则误用于生产账号或敏感域名：

1. 新建或启用一个 Profile。
2. 添加一个 URL filter，例如 `example.com`，再添加请求 Header，例如 `X-M-Header-Debug: enabled`。
3. 刷新匹配页面，打开该页面的 DevTools → Network，选择请求并在 Request Headers 中确认 Header。
4. 若验证响应 Header、Cookie 或重定向，请在 Network 中查看 Response Headers、响应 Cookie 或最终请求 URL。
5. 若规则未生效，在 Service Worker DevTools 中检查报错，并在 `chrome://extensions` 查看扩展卡片上的“错误”。

还可在 Service Worker DevTools Console 查询 Chrome 当前已注册的规则：

```js
await chrome.declarativeNetRequest.getDynamicRules();
await chrome.declarativeNetRequest.getSessionRules();
```

规则中的 URL filter 使用 Chrome DNR 的语法，正则表达式由 Chrome 的 RE2 实现校验，不能假定支持 JavaScript 的全部正则特性。保存时扩展会调用 Chrome 的 `isRegexSupported` 做额外检查。

### 存储与同步排查

- 默认配置和编辑草稿保存在 `chrome.storage` 中；开启界面中的同步后，已提交配置会同步到 `chrome.storage.sync`。
- 使用 `bun run debug:ext` 时，这些数据位于项目的 `.chrome-profile/`，删除该目录会清空这个隔离测试浏览器的数据。日常开发通常直接在界面中使用导出/导入配置即可复现问题。
- 配置在 Popup 和 Options 之间应自动同步。若出现状态不一致，先刷新扩展，再重新打开两个页面；然后检查 Service Worker Console 是否有保存或规则应用错误。

## 测试与质量检查

项目的自动化测试使用 Vitest，运行环境为 Node.js，不依赖真实 Chrome：

```bash
bun run test
```

现有测试主要覆盖以下高风险逻辑：

- Profile 到 DNR 规则的编译，包括 Header、Cookie、CSP、重定向、域名/URL/资源类型过滤
- 规则更新时 dynamic rule 与 session rule 的同步
- 配置校验、导入导出和默认数据归一化
- `chrome.storage` 的提交、草稿提升、跨页面变更通知与同步开关
- 防抖保存、当前 Host 和浏览器范围过滤

提交前建议至少执行：

```bash
bun run check
bun run test
bun run build
```

涉及浏览器 API、权限、DNR 或 UI 交互的改动，还应按下面的手工冒烟流程在真实 Chrome 中验证：

1. 加载最新 `dist/` 并确认 `chrome://extensions` 没有错误。
2. 打开 Popup 和 Options，确认两处均能读取、编辑并保存同一份配置。
3. 用一个非敏感测试域名验证新增的规则类型确实改变了请求或响应。
4. 刷新扩展和浏览器页面，确认已提交的配置与规则能恢复。
5. 若修改了权限、`manifest.json`、后台入口或构建配置，重新执行一次 `bun run build` 并重新加载扩展。

## 修改扩展时的注意事项

- `public/manifest.json` 中声明了所有 Chrome 权限。新增 Chrome API 或网络访问能力前，先确认是否需要新增 permissions/host permissions，并在 Chrome 中重新加载扩展。
- 动态规则数量和 DNR 支持范围由 Chrome 限制。对规则编译逻辑的修改应补充 `src/lib/dnr.test.ts` 或 `src/lib/rule-sync.test.ts` 测试。
- 新增可保存的配置字段时，同时检查 `src/lib/types.ts`、默认状态、校验、导入导出、存储归一化和 DNR 编译路径，避免出现“界面可编辑但后台不生效”。
- `dist/`、`node_modules/` 和 `.chrome-profile/` 都是本地生成内容，已被 `.gitignore` 排除，不应提交。

## 自动发布（无密钥 OIDC + Release Please）

仓库内置 `.github/workflows/release.yml` 与 `release-please-config.json`，采用 **Release Please + Chrome Web Store API v2 + GitHub OIDC（Workload Identity Federation）**：

- **零长期密钥**：不在 GitHub Secrets 保存任何 Google 私钥、JSON 凭据或 Refresh Token，仅在发布时通过 GitHub OIDC 换取 15 分钟有效的短期 Access Token。
- **零手工改版本号**：按 Conventional Commits（`feat:` / `fix:`）正常合并代码到 `main` 后，Release Please 自动维护 Release PR（同步更新 `package.json`、`public/manifest.json` 和 `CHANGELOG.md`）；合并该 PR 即自动打 tag、创建 GitHub Release（附带 `ghc-<version>.zip`）并上传提审 Chrome Web Store。

### 一次性配置（只需配 Variables，无需 Secrets）

1. **开启 GitHub Actions 创建 PR 权限**（供 Release Please 使用）：
   在仓库 **Settings → Actions → General → Workflow permissions** 勾选 **Allow GitHub Actions to create and approve pull requests**。

2. **在 Google Cloud 配置 OIDC 信任**（替换 `<YOUR_GCP_PROJECT_ID>` 后执行一次）：

   ```bash
   PROJECT_ID="<YOUR_GCP_PROJECT_ID>"
   REPO="hhshii/m-header"
   SA_NAME="cws-publisher"
   SA_EMAIL="${SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"

   gcloud config set project "$PROJECT_ID"
   gcloud services enable chromewebstore.googleapis.com iamcredentials.googleapis.com
   gcloud iam service-accounts create "$SA_NAME" --display-name="Chrome Web Store Publisher"
   gcloud iam workload-identity-pools create "github" --location="global" --display-name="GitHub Actions"
   gcloud iam workload-identity-pools providers create-oidc "github-actions" \
     --location="global" \
     --workload-identity-pool="github" \
     --issuer-uri="https://token.actions.githubusercontent.com" \
     --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository" \
     --attribute-condition="assertion.repository=='${REPO}'"

   PROJECT_NUMBER=$(gcloud projects describe "$PROJECT_ID" --format="value(projectNumber)")
   gcloud iam service-accounts add-iam-policy-binding "$SA_EMAIL" \
     --role="roles/iam.workloadIdentityUser" \
     --member="principalSet://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/github/attribute.repository/${REPO}"

   echo "CWS_WIF_PROVIDER=projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/github/providers/github-actions"
   echo "CWS_SERVICE_ACCOUNT=${SA_EMAIL}"
   ```

3. **绑定 Chrome Web Store**：
   在 Chrome Web Store Developer Dashboard → **Account** 中填入上面的 `SA_EMAIL`（首次上架仍需在后台手工创建并上传一次初始 zip）。

4. **在 GitHub 添加 4 个普通 Variable**（**Settings → Secrets and variables → Actions → Variables**，不是 Secrets）：

   | Variable 名称         | 说明                                                           |
   | --------------------- | -------------------------------------------------------------- |
   | `CWS_WIF_PROVIDER`    | 上一步输出的 `projects/.../providers/github-actions`           |
   | `CWS_SERVICE_ACCOUNT` | 上一步输出的 `cws-publisher@<project>.iam.gserviceaccount.com` |
   | `CWS_PUBLISHER_ID`    | Chrome Web Store 开发者后台 → Account 页的 Publisher ID        |
   | `CWS_EXTENSION_ID`    | 扩展的 32 位商店 ID                                            |

### 发版规则与日常发版方式

1. **提交信息规范（Conventional Commits）**：合并到 `main` 的提交决定下一个版本号与 `CHANGELOG.md` 条目：
   - `fix:` → 修订号递增（Patch，如 `0.3.2` → `0.3.3`）
   - `feat:` → 次版本号递增（Minor，如 `0.3.2` → `0.4.0`）
   - `feat!:` / `fix!:` 或提交正文含 `BREAKING CHANGE:` → 主版本号递增（Major）
   - `chore:` / `docs:` / `ci:` / `refactor:` → 不单独触发版本号递增
2. **禁止手工改版本号**：日常开发不要手动修改 `package.json`、`public/manifest.json` 或 `.release-please-manifest.json` 的 `version`，全部交由 Release Please 的 Release PR 统一同步。
3. **自动发版（推荐）**：合并 Release Please 自动生成的 Release PR 即完成发版，流水线会自动打 `vX.Y.Z` tag、跑 `check` / `test` / `build` / `pack`、创建 GitHub Release（附带 `ghc-<version>.zip`）并通过 OIDC 无密钥上传提审 Chrome Web Store（过审后自动上架）。
4. **手动触发**：也可直接推 `v*` tag，或在 GitHub Actions 的 **Release** 页面点击 **Run workflow**，按需选择 `publish`（提审并自动上架）、`staged`（过审后手动放量）、`upload-only`（仅上传草稿）或 `github-only`（仅打包构建产物，跳过商店上传）。

## 排错速查

| 现象                                   | 优先检查                                                                                     |
| -------------------------------------- | -------------------------------------------------------------------------------------------- |
| “加载已解压的扩展程序”失败             | 是否选择了 `dist/` 而非仓库根目录；先运行 `bun run build`                                    |
| 改了代码却仍是旧行为                   | `bun run dev:ext` 是否仍在运行；构建完成后是否在 `chrome://extensions` 刷新了扩展            |
| 保存失败或规则不生效                   | Service Worker DevTools Console、扩展管理页错误，以及 Network 中实际请求 URL 是否匹配 filter |
| 正则配置无法保存                       | 使用 Chrome 支持的 RE2 正则；查看保存提示或 Service Worker 的 `isRegexSupported` 错误        |
| Popup 和 Options 显示不一致            | 刷新扩展并重开页面；再检查 `chrome.storage` 变更和后台错误                                   |
| `bun run chrome:ext` 提示缺少 manifest | 先运行 `bun run build`，确保存在 `dist/manifest.json`                                        |
