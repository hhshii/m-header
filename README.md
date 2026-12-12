<p align="center">
  <img src="public/icons/icon-128.png" width="96" height="96" alt="">
</p>

<h1 align="center">Global Header Control (GHC)</h1>

<p align="center">Debug HTTP traffic in Chrome with reusable profiles for headers, cookies, and redirects.</p>

<p align="center">
  <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <strong><a href="https://chromewebstore.google.com/detail/ghc-%E2%80%94-global-header-contr/fiifplhomifccgllpbnekkngncbicedi">Install from the Chrome Web Store</a></strong>
</p>

## What you can do

- **Rewrite headers and cookies.** Set, append, or remove supported request and response headers. Edit request cookies, `Set-Cookie` response headers, and Content Security Policy directives.
- **Redirect matching URLs.** Send a request to another URL to preview a redirect or test a different endpoint.
- **Target specific requests.** Match URLs by substring or regular expression. Filter by request or page domain, HTTP method, or resource type. Limit a profile to a tab, tab group, or window.
- **Reuse your setup.** Toggle profiles individually, pause them all at once, or set a timer to turn a profile off. Import and export profiles as JSON.

GHC stores profiles locally by default. You can opt in to **Browser sync** in the extension menu.

## Try your first rule

1. Install [GHC from the Chrome Web Store](https://chromewebstore.google.com/detail/ghc-%E2%80%94-global-header-contr/fiifplhomifccgllpbnekkngncbicedi) and pin it to the Chrome toolbar.
2. Open `https://example.com/` and click the GHC icon. Click **+** in the profile sidebar to create a profile.
3. Choose **Filter**, then **Current host** to limit the rule to the hostname of the page you opened.
4. Choose **Mod**, then **Request header**. Set the name to `X-GHC-Debug` and the value to `enabled`.
5. Open Chrome DevTools, select **Network**, and reload the page. Select the page request and look for `X-GHC-Debug: enabled` under **Request Headers**.

Use **Open full editor** in the popup to edit profiles in a browser tab.

## Build from source

Use Google Chrome and Bun 1.4.2 or later.

```sh
bun install --frozen-lockfile
bun run build
```

Open `chrome://extensions`, turn on **Developer mode**, and select **Load unpacked**. Choose the generated `dist/` directory.

Run `bun run dev:ext` to rebuild on file changes. Reload the extension in `chrome://extensions` after each rebuild. On macOS, `bun run debug:ext` builds the extension and opens an isolated browser profile. Chrome for Testing and Chromium load the extension automatically. In Google Chrome, use **Load unpacked**.

```sh
bun run check && bun run test && bun run build
```

## Project links

- [GitHub releases](https://github.com/hhshii/m-header/releases) and [changelog](CHANGELOG.md)
- [Report a bug or request a feature](https://github.com/hhshii/m-header/issues)
- [Maintainer guide](docs/maintenance.md) (简体中文)
