# 净窗 · 弹窗广告清理助手

一个面向 Microsoft Edge（Chromium 内核）的 Manifest V3 扩展，用来减少网页里需要手动关闭的弹窗广告。

它做三件事：

1. **自动关闭页面里的弹窗 / 遮罩 / 浮层广告**：优先寻找“关闭、跳过、×”等关闭按钮并自动点击；没有关闭按钮但广告特征明显的浮层会直接隐藏。
2. **拦截脚本新开的弹窗窗口**：接管页面的 `window.open`，拦截广告弹窗脚本；常见登录授权、支付域名默认放行。
3. **拦截常见广告网络请求**：通过 `declarativeNetRequest` 屏蔽广告交易平台、弹窗/弹窗联盟和部分中文广告域名。

所有判断都在本地浏览器内完成，不上传页面内容、不收集浏览记录、没有远程服务器。

![扩展弹窗界面预览](docs/popup-preview.png)

---

## 安装到 Edge

1. 打开 Edge，地址栏输入 `edge://extensions/` 并回车。
2. 打开左下角的 **开发人员模式**。
3. 点击 **加载解压缩的扩展**（部分版本显示为“加载解压的扩展程序”）。
4. 选择本目录 `edge-popup-guard`（里面直接能看到 `manifest.json`）。
5. 在工具栏的扩展菜单里把 **净窗** 固定到工具栏。
6. 已经打开的网页需要刷新一次，扩展脚本才会注入；之后新开的网页自动生效。

发布压缩包位于 `release/edge-popup-guard-1.0.0.zip`，是同一份源码的归档：先解压，再按上面步骤加载解压后的目录即可。Edge 不能直接双击 zip 安装未上架扩展。

> 需要较新的 Edge。`window.open` 拦截使用了 Manifest V3 的主世界内容脚本（`world: "MAIN"`），要求 Chromium 111 及以上；2026 年的 Edge 版本都满足。

---

## 使用

点击工具栏的 **净窗** 图标：

- **右上角总开关**：暂停 / 恢复全部防护。
- **当前网站**：显示当前域名，可一键“暂停本站防护”。暂停后本站不再清理弹窗、不再拦截新窗口，同时通过动态规则放行广告网络请求；点“恢复本站防护”即可恢复。
- **自动关闭弹窗与遮罩**：控制页面内的弹窗、遮罩、浮层清理。
- **拦截脚本新窗口**：控制 `window.open` 拦截。
- **强力模式**：默认关闭。开启后，带关闭按钮的普通全屏弹窗也会被关闭，可能影响登录、公告、投票等页面弹窗。
- **立即扫描当前页**：手动再扫描一次（新安装扩展后如果页面脚本还没注入，需要先刷新页面）。
- **统计**：显示今天自动处理的弹窗/遮罩数、拦截的新窗口数和合计。数字只保存在本机，按本地日期每天归零。

### 拦截规则说明

`window.open` 的默认策略：

- `target` 为 `_self` / `_top` / `_parent` 的正常页面跳转：不拦截。
- 同源新窗口：只有用户正在点击 / 按键时（`navigator.userActivation.isActive`）才放行，避免页面定时器静默开窗。
- 常见登录授权与支付域名（`accounts.google.com`、`login.microsoftonline.com`、`open.weixin.qq.com`、`github.com`、`alipay.com`、`stripe.com` 等）：放行。
- 其他跨域新窗口、`about:blank` 空白弹窗、弹窗广告脚本：拦截并返回 `null`。
- 如果某个网站的正常弹窗被误拦，在扩展弹窗里点 **暂停本站防护** 即可；刷新页面后该站所有弹窗不再被拦截。

广告网络拦截列表在 `rules/ad_rules.json`，目前包含 78 个域名，覆盖：

- Google / Amazon / Criteo / Taboola / Outbrain / MGID 等广告交易与原生广告平台；
- PopAds、PopCash、PropellerAds、Clickadu、Adsterra 等弹窗 / 弹窗联盟；
- ExoClick、JuicyAds、TrafficJunky 等成人广告网络；
- 百度联盟、阿里妈妈 Tanx 等部分中文广告域名。

---

## 本地测试台

`demo/popup-demo.html` 是一个不含真实广告的测试页：

```powershell
cd edge-popup-guard
python -m http.server 8765 --bind 0.0.0.0 --directory demo
```

浏览器打开 `http://127.0.0.1:8765/popup-demo.html`。

预期结果（扩展开启且刷新过页面）：

1. 页面载入约 1.2 秒后出现带关闭按钮的广告遮罩，扩展在 1 秒左右自动点击关闭，右侧日志出现“扩展自动点击了关闭按钮”或遮罩消失。
2. 点击“显示无按钮的全屏广告”，遮罩在约 1 个扫描周期内被直接隐藏。
3. 点击“模拟脚本弹出广告窗口”，`window.open` 返回 `null`，结果卡片显示“已被拦截”，不会打开新标签页。
4. 在扩展里对 `127.0.0.1` 点“暂停本站防护”，再点第 2、3 个按钮：无按钮广告应保持不变，`window.open` 应成功打开一个指向 `127.0.0.2` 的新标签页。测完记得恢复本站防护。

测试页需要通过 `http://127.0.0.1:8765` 或 `http://localhost:8765` 打开。直接双击 `file://` 打开时，Edge 默认真不会向本地文件注入扩展内容脚本。

自动化验证脚本、测试方法和最近一次验证结果都在 [tests/README.md](tests/README.md) 与 [docs/validation-report.md](docs/validation-report.md)。

---

## 目录结构

```text
edge-popup-guard/
├── manifest.json               Manifest V3 清单
├── README.md
├── .gitignore                  忽略 Edge 元数据、Python 缓存等
├── release/
│   └── edge-popup-guard-1.0.0.zip  发布归档（源码、文档、测试脚本）
├── docs/
│   ├── popup-preview.png       弹窗界面预览
│   └── validation-report.md    最近一次验证记录
├── icons/                      16 / 32 / 48 / 128 图标
├── rules/
│   └── ad_rules.json           静态广告网络拦截规则（DNR）
├── src/
│   ├── background.js           Service Worker：白名单动态规则、统计、角标
│   ├── main-world.js           页面主世界：window.open 拦截
│   ├── content.js              隔离世界：弹窗/遮罩识别与自动关闭
│   ├── popup.html              扩展弹窗界面
│   ├── popup.css
│   └── popup.js
├── demo/
│   └── popup-demo.html         本地测试台
├── tests/
│   ├── README.md               自动化验证说明
│   ├── e2e.mjs                 端到端功能检查（14 项）
│   ├── popup-test.mjs          扩展弹窗界面检查与截图
│   └── validate.py             Manifest、规则与发布包校验
└── tools/
    ├── build_zip.py            生成 release/ 下的发布 zip
    ├── build_rules.py          根据域名列表生成 ad_rules.json
    └── make_icons.py           用 Pillow 生成图标
```

项目产生的所有文件都放在 `edge-popup-guard` 这一个目录中：源码与扩展运行文件在 `src/`、`rules/`、`icons/`，对外分发的 zip 在 `release/`，测试脚本在 `tests/`，截图和验证报告在 `docs/`。

### 弹窗识别逻辑（`src/content.js`）

只处理页面主框架，并且只在没有白名单、总开关开启、自动关闭开启时工作。核心流程：

1. 扫描带有 `popup` / `modal` / `overlay` / `advert` / `sponsor` / `promo` 等类名或 ID 的元素，同时从视口 7 个采样点取 `elementFromPoint`，向上找固定定位的浮层；
2. 只接受视口内可见、固定定位或对话框、覆盖面积达到阈值的元素；
3. 评分寻找关闭控件：`close` / `dismiss` / `skip` 类名或文字、“× / ✕ / 关闭 / 跳过 / 暂不需要”等短文本；排除“下载、安装、打开、播放、登录、注册、同意”等危险文案，避免点到广告按钮；
4. 如果浮层里包含密码框、验证码、普通输入框、下拉框、文本域，或者非广告的视频/音频，默认跳过，避免误关登录/支付/表单弹窗；
5. 点击关闭后 600ms 复查：如果浮层仍在，再尝试一次；第二次仍不消失就把它和关联的半透明遮罩一起设为 `display: none !important`，并尝试解除常见的 `overflow: hidden` / `modal-open` 滚动锁；
6. 使用 `MutationObserver` + 1.6 秒轮询持续检查新插入的弹窗；关闭白名单站点或总开关后立即停止。

### 新窗口拦截（`src/main-world.js`）

在页面脚本执行前用 `Proxy` 包装 `window.open`，保留原函数调用方式。被拦截时不会打开窗口，并给隔离世界发一条 `blocked-popup` 消息用于统计。登录授权白名单是静态列表，写在文件开头的 `AUTH_HOSTS` 中，可自行增删。

### 广告网络拦截（`rules/ad_rules.json`）

每条规则用 `urlFilter: "||domain^"` 阻止该域名及其子域名的请求，优先级 1；白名单站点的 `allowAllRequests` 动态规则优先级 1000，所以“暂停本站防护”会同时放行该站点的网络请求。静态规则由 `tools/build_rules.py` 生成：

```powershell
python tools/build_rules.py
```

编辑脚本里的 `DOMAINS` 列表后重新运行，再在 `edge://extensions/` 点击重新加载即可。

---

## 权限说明

| 权限 | 用途 |
| --- | --- |
| `storage` | 保存开关、白名单和今日统计 |
| `declarativeNetRequest` | 广告网络拦截规则、站点白名单放行规则 |
| `activeTab` | 点击扩展图标时读取当前标签页地址，用于显示和切换“暂停本站防护” |
| `host_permissions: http/https` | 向普通网页注入弹窗清理脚本，并读取当前网站域名 |

没有远程请求、没有分析 SDK、没有外部字体或图片。

---

## 已知限制与排查

- **浏览器内置页不支持**：`edge://`、扩展商店、PDF 阅读器等页面无法注入脚本，扩展弹窗会显示“当前页面不可用”。
- **已打开的标签页**：安装或重新加载扩展后，旧标签页需要刷新一次；在扩展里点“立即扫描”如果提示页面尚未就绪，也是这个原因。
- **站点自身弹窗可能被误伤**：不同网站 DOM 结构差异很大，默认策略尽量保守，但仍可能把带“×”的全屏公告/登录弹窗关掉。遇到这种情况先关掉“强力模式”，或把该站加入暂停列表后刷新。
- **登录/支付弹窗被拦**：把该站加入“暂停本站防护”，刷新后重试；也可以把域名加到 `main-world.js` 的 `AUTH_HOSTS`。
- **滚动锁没有解除**：少数站点用 `position: fixed` 锁住 `body` 或使用自定义滚动容器，扩展只能处理常见情况；刷新页面最稳妥。
- **它不处理 `alert()` / `confirm()`**：浏览器原生对话框不在 DOM 里，扩展不会接管，避免破坏网站正常的确认流程。
- **不是全能广告拦截器**：对未知广告网络、站内直投广告、视频贴片、页面内固定横幅的过滤能力有限；本扩展重点是“弹窗 / 遮罩 / 新窗口弹窗”。
- **广告联盟域名会被整体拦截**：如果某网站依赖被列入 `rules/ad_rules.json` 的域名加载正常内容（少见），把该站加入“暂停本站防护”即可恢复。
- **隐藏类广告可能反复出现**：站点重新插入被隐藏的元素时，扩展会再次处理；若站点改写元素内联样式，多次尝试后仍会重新隐藏。

---

## 重新打包

在项目根目录执行：

```powershell
python tools/build_zip.py
python tests/validate.py
```

`tools/build_zip.py` 会读取 `manifest.json` 的版本号，把扩展运行文件、文档、示例页、工具和测试脚本打包到 `release/edge-popup-guard-<版本号>.zip`，不会把 `release/` 自身或 `__pycache__`、`_metadata` 等生成目录打进去。`manifest.json` 位于压缩包根目录。

如需发布到 Edge 加载项商店，使用 `release/` 下的 zip 即可。
