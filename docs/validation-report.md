# 验证记录

- 日期：2026-12-30
- 浏览器：Microsoft Edge 159.0.4402.78（Chromium 内核，Windows）
- 扩展版本：1.0.0（Manifest V3）
- 环境：Node.js v22、Python 3.x、本地 HTTP 测试服务器

## 端到端测试

使用 `tests/e2e.mjs` 在真实加载的扩展上运行，14/14 通过：

1. 初始广告弹窗由扩展自动点击关闭
2. 重新触发的带关闭按钮弹窗自动关闭
3. 无关闭按钮的全屏广告被直接隐藏
4. 脚本新窗口被拦截并返回 `null`
5. 广告网络规则集已启用
6. 今日统计累计弹窗与新窗口拦截次数
7. 白名单生成 `allowAllRequests` 动态规则
8. 暂停本站后广告弹窗不再自动关闭
9. 暂停本站后 `window.open` 新窗口被放行
10. 恢复本站后白名单规则被清理，弹窗重新自动关闭
11. 总开关关闭后不再自动隐藏广告遮罩
12. 重新开启总开关后继续隐藏广告遮罩
13. 关闭“拦截脚本新窗口”后 `window.open` 放行
14. 测试结束恢复默认设置

## 广告规则检查

- `chrome.declarativeNetRequest.getEnabledRulesets()` 返回 `["ad_rules"]`
- 静态规则 78 条，`getDisabledRuleIds({rulesetId: "ad_rules"})` 返回空数组
- `testMatchOutcome` 对 `https://doubleclick.net/ads.js`（script，initiator `https://example.com`）返回命中规则：`ruleId: 1, rulesetId: "ad_rules"`
- 工具栏角标显示今日处理次数，标题同步更新

## 弹窗界面检查

使用 `tests/popup-test.mjs` 调用 `chrome.action.openPopup()` 打开真实扩展弹窗：

- 弹窗尺寸约 366×493，内容无纵向滚动，主按钮和页脚完整可见
- 当前站点显示为 `127.0.0.1`，状态为“受保护”
- 白名单按钮点击后变为“已放行 / 恢复本站防护”，提示文案同步更新；再次点击恢复“受保护”
- 今日统计中的弹窗数、新窗口数和合计显示正确
- 界面预览保存为 `docs/popup-preview.png`

## 静态检查

- 4 个 JavaScript 文件通过 `node --check`
- `manifest.json` 引用的脚本、页面、规则和图标全部存在
- 广告规则 ID 与域名唯一
- `tests/validate.py` 校验发布 zip 与项目文件一致（CRC、文件列表、逐文件字节比对）
