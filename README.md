# 爆点设计台 · 模板源码仓库

这里放**爆点设计台**（`dsh-frontend-workbench`）模板市场的全部模板源码。
一套模板 = 一个目录，改完提交，CI 自动校验、签名、发到 npm 仓库，设计台里立刻能装。

## 目录

```
templates/<模板ID>/
  design.json      # 元数据（标题、屏幕清单、分类、许可）
  tokens.css       # 设计变量：配色 / 字体阶梯 / 间距 / 圆角阴影
  app.css          # 组件与布局
  *.html           # 每屏一个文件（小程序 375×812，App 390×844，桌面 1280×800）
  _shots/*.jpg     # 截图（构建时自动生成，不要手改）
build.cjs          # 校验 + 截图 + 生成 index.json + 签名 + 打包
publish.cjs        # 打成两个 npm 包并发布
dist/              # 构建产物（不进版本库）
```

模板 ID 格式固定：`<作者>__<名字>`，只允许小写字母、数字、连字符，例如 `baodian__coffee-order`。

## 现有模板

| ID | 类型 | 屏 |
|---|---|---|
| `baodian__coffee-order` | 小程序 | 扫码点单 · 咖啡 |
| `baodian__codedao` | 小程序 | AI 编程助手 |
| `baodian__yuanbao` | App | AI 助手 |
| `baodian__doubao` | App | 语音 AI |
| `baodian__workbuddy` | 桌面 | AI 工作台 |

## 加一套新模板（你要的"一个分支单传"）

```bash
git checkout -b tpl/my-new-template
mkdir -p templates/baodian__my-new-template
# 写 design.json / tokens.css / app.css / 各屏 html
node build.cjs baodian__my-new-template --check-only   # 先校验，不过不让提
node build.cjs baodian__my-new-template                # 生成截图与索引
git add templates/baodian__my-new-template && git commit -m "feat: 新增 XX 模板"
git push -u origin tpl/my-new-template                 # 开 PR
```

合并进 `main` 后 CI 自动发布。分支上只放这一套的目录，互不干扰。

## 本地构建

```bash
node build.cjs                # 全量：校验 + 截图 + 索引 + 签名
node build.cjs --check-only   # 只校验（最快，提交前跑）
node build.cjs --no-shots     # 校验 + 索引，不截图
node build.cjs <id> ...       # 只处理指定模板
node publish.cjs pack         # 打包到 dist/*.tgz
```

环境变量：

| 变量 | 用途 |
|---|---|
| `PLUGIN_DIR` | 插件目录（复用其校验器 `policy.js` 与浏览器 `browser.js`） |
| `CHROME_BIN` | Chrome 路径（截图用） |
| `DSH_GALLERY_SIGN_KEY` | ed25519 私钥 PEM 路径（**必须**，不签名发布出去装不上） |
| `SERIAL` | 目录序列号，必须比线上大 |
| `PACK_VER` | 内容包版本，如 `2026.1206.1` |
| `DSH_GALLERY_REGISTRY` | 发布目标 registry |

## 质量门槛（CI 会挡住）

- 每屏 HTML ≥ 15KB，每屏内联 SVG ≥ 12 个
- 不允许"示例文字 / 标题一 / Lorem ipsum / TODO"这类占位
- `tokens.css` 必须有字号阶梯变量与衬线字体栈
- `app.css` 必须有背景质感层（渐变/纹理）
- `design.json` 里 `screens` 登记的每个 `file` 必须真实存在

另有安全校验（和市场安装时同一套规则）：禁止 `<script>`、iframe、`on*=`、外链、`url()`、`@import`，只允许 HTML / CSS / SVG / 图片 / JSON。

## 两个包

| 包 | 内容 | 作用 |
|---|---|---|
| `dsh-baodian-gallery` | `index.json` + `index.json.sig` + `thumbs/` | 目录：有哪些模板、多大、什么哈希 |
| `dsh-baodian-gallery-packs` | `d/<id>/<rev>/` | 内容：模板文件本体 |

目录必须签名，内容必须与目录里登记的 sha256 逐文件一致，否则设计台拒绝安装。

## 发布

```bash
export DSH_GALLERY_SIGN_KEY=/path/to/gallery-private.pem
export DSH_GALLERY_REGISTRY=https://npm.pkg.github.com
export NPM_TOKEN=...        # GitHub Packages 的 PAT
node build.cjs && node publish.cjs publish
```

设计台那边设 `DSH_DESIGN_GALLERY_REGISTRY` 指向同一个 registry 即可。

## 密钥

私钥**绝不能**进这个仓库：本地放仓库外，CI 里放 GitHub Actions Secret `GALLERY_SIGN_KEY`。
公钥钉在设计台 `lib/gallery/market.js` 的 `KEYS` 里。换钥等于让所有已发布目录失效，非必要不做。
