<p align="center">
  <img src="public/icons/icon-128.png" width="96" height="96" alt="">
</p>

<h1 align="center">Global Header Control (GHC)</h1>

<p align="center">Edit HTTP request and response headers, change cookies, and redirect URLs in Chrome.<br>Limit your changes to one site or tab.</p>

<p align="center">
  <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <strong><a href="https://chromewebstore.google.com/detail/ghc-%E2%80%94-global-header-contr/fiifplhomifccgllpbnekkngncbicedi">Install from the Chrome Web Store</a></strong>
</p>

## Try a different language on one site

Want to check how a shop responds to a browser that asks for French? Set `Accept-Language` for the shop's domain and reload the page. Your browser's default language stays the same.

<p align="center">
  <img src="docs/screenshots/headers.png" width="540" alt="GHC sets Accept-Language to fr-FR and Cache-Control to no-store for shop.example.test, with a 30-minute timer.">
</p>

1. Open the site you want to test. Click **GHC** in the toolbar, then **+** to create a profile.
2. Choose **Filter → Request domain** and enter the site's hostname. The screenshot uses `shop.example.test` as an example.
3. Choose [**Mod → Request header**](docs/chrome-web-store/02-modifications.png). Enter `Accept-Language`, leave the operation on **set**, and enter `fr-FR` as the value.
4. In Chrome DevTools, open **Network** and reload the page. Select the page request and check **Headers → Request Headers** for `Accept-Language: fr-FR`. The site decides which language to display.

The screenshot also shows two optional settings. **Mod → Response header** sets `Cache-Control` to `no-store` so Chrome skips storing the response. **Filter → Auto-off timer** turns the profile off after 30 minutes.

## More ways to test

| What you want to check                                          | How to set it up                                                                                                                              |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| [Debug one tab](docs/chrome-web-store/03-scope.png)             | Choose **Filter → Current tab**. Add an `X-Debug` request header and choose the HTTP methods your API uses.                                   |
| [Test a saved preference](docs/chrome-web-store/04-cookies.png) | Choose **Mod → Request cookie** and append `theme=dark` on a test site that reads that cookie.                                                |
| [Try a local API](docs/chrome-web-store/05-redirects.png)       | Choose **Mod → Redirect URL**. Enter a source pattern and your local server URL. Use **Request domain** to restrict the redirect to your API. |

Use the switch beside the profile name to pause or resume it. **Open full editor** shows all your saved profiles. GHC saves changes locally by default. The **…** menu lets you export or import JSON and turn on **Browser sync**.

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
