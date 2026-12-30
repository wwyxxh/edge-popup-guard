# 自动化验证脚本

这些脚本用于验证真实 Edge 中加载的扩展。它们需要一个已经启动、开启了远程调试端口并加载了本扩展的 Edge，以及本地测试服务器。

## 1. 启动本地测试页

在项目根目录执行：

```powershell
python -m http.server 8765 --bind 0.0.0.0 --directory demo
```

## 2. 启动带扩展的 Edge

关闭已有的测试用 Edge，然后在一个新的用户数据目录中启动：

```powershell
& "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" `
  --headless=new --disable-gpu `
  --remote-debugging-port=9334 --remote-allow-origins=* `
  --user-data-dir="$env:TEMP\pg-test-profile" `
  --disable-extensions-except="D:\dsh\edge-popup-guard" `
  --load-extension="D:\dsh\edge-popup-guard" `
  "http://127.0.0.1:8765/popup-demo.html"
```

如果 Edge 已经在运行，只要用同样的扩展目录启动一个新的调试实例即可。部分受限的自动化环境可能不允许启动 Edge，此时请在普通桌面 Edge 中加载扩展后手动测试，或用可创建浏览器进程的环境运行这些脚本。

## 3. 运行测试

在项目根目录执行：

```powershell
node tests/e2e.mjs
node tests/popup-test.mjs
python tests/validate.py
```

- `e2e.mjs`：14 项端到端检查，覆盖自动关闭弹窗、无按钮遮罩隐藏、`window.open` 拦截、白名单、总开关、单项开关和统计。脚本会重置设置并在结束时恢复默认值。
- `popup-test.mjs`：通过 `chrome.action.openPopup()` 打开真实扩展弹窗，验证当前站点、统计、白名单按钮，并把弹窗截图写入 `docs/popup-preview.png`。如果当前 Chromium 不支持 `openPopup()` 或无法创建弹窗目标，会退化为写入 `tests/popup-fallback.png`。
- `validate.py`：校验 Manifest、广告规则和 `release/edge-popup-guard-<version>.zip` 是否与当前项目文件完全一致。修改任何项目文件后都要先运行 `python tools/build_zip.py` 再执行它。

## 环境变量

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `PG_CDP` | `http://127.0.0.1:9334` | Edge 远程调试地址 |
| `PG_EXT_ID` | 自动识别 | 扩展 ID。自动识别失败时（例如 Service Worker 已休眠且没有扩展页面）手动指定 |
| `PG_DEMO_PAGE` | `127.0.0.1:8765/popup-demo.html` | 测试页 URL 的匹配片段 |

> 扩展 ID 与解压目录的绝对路径有关。移动项目目录后 ID 可能变化；脚本会优先从 Service Worker 或扩展页面目标 URL 自动识别，也可以在启动 Edge 后从 `edge://extensions/` 查看并设置 `PG_EXT_ID`。
