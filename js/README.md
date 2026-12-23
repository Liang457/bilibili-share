# bilibili-share-js

一个篡改猴插件，用于替代B站网页端自带的分享功能，可以复制出标题、作者、短链和封面。支持视频、番剧、动态。

## 功能特性

- 替换B站视频页面的原生分享按钮，点击后自动复制富文本信息
- 支持通过油猴菜单命令手动触发分享
- 提取视频的 BV 号/av 号、标题、作者、封面图、短链接
- 普通视频与动态调用 B 站官方 `x/share/click` 接口生成真短码短链（形如 `b23.tv/GNI7zRx`，无需登录）；视频接口失败时回退为拼接（BV 页 `b23.tv/BV…`，av 页 `b23.tv/av…`），动态回退 `/opus/<id>` 网页链接
- 动态需带 `share_origin=dynamic` + `share_id=dt.dt-detail.0.0.pv`；动态正文/作者名做 HTML 转义
- 番剧（ep/ss）无可用生成接口，保留源链接拼接（`b23.tv/ep…` / `b23.tv/ss…`）
- 支持通过油猴菜单切换输出短链域名：6 个 B 站官方短链域名可选，默认 `b23.tv`
- 将信息格式化为 HTML 并复制到剪贴板，可直接粘贴到支持富文本的编辑器（如 Word、QQ、微信等）
- 自动监听动态加载的分享按钮，适配单页应用

## 安装方法

1. 确保浏览器已安装 [Tampermonkey](https://www.tampermonkey.net/) 或类似用户脚本管理器
2. 点击 [安装链接](https://github.com/Liang457/bilibili-share-js/raw/refs/heads/main/src/main.js)，按照提示安装脚本

## 使用方法

### 自动触发
访问任意 B 站视频页面（如 `https://www.bilibili.com/video/BV1xx...`），点击页面上的分享按钮（通常在视频工具栏左侧），脚本会自动复制视频信息。

### 手动触发
点击浏览器工具栏中的 Tampermonkey 图标，选择菜单中的「📤 富文本分享当前页」，同样会执行复制操作（视频页、番剧页、`t.bilibili.com/<id>` 与 `/opus/<id>` 动态详情页均可）。

### 动态分享

- **动态详情页**（`t.bilibili.com/<id>`、`www.bilibili.com/opus/<id>`）：用菜单「📤 富文本分享当前页」触发
- **动态列表页**（`space.bilibili.com/<mid>/dynamic` 空间页、`t.bilibili.com/` 动态首页）：网页端卡片没有原生分享按钮，点击卡片操作栏的「转发」图标即触发本脚本（保留原转发功能，延迟 0.5s 复制富文本）
- 列表页动态 ID 识别：非转发卡优先读卡片 DOM 的 `data-url="//www.bilibili.com/opus/<id>"`（转发卡的该链接指向原动态，不可用）；其余调同源列表接口——空间页 `feed/space`、动态首页 `feed/all`（带 cookie 不验 wbi，带 `itemOpusStyle`），按 BV 号精确匹配或按正文/标题/直播标题匹配 `id_str`，最多翻 5 页；卡片里表情渲染成图片导致文字缺一截时按标点分段匹配
- 动态类型：文字/图文/专栏（opus）、视频、转发、直播（标题取 `live_rcmd.content` 内 JSON 的直播间标题，文案作「直播：<标题>」）
- 动态信息获取：先调带登录态的通用 `web-dynamic/v1/detail?features=itemOpusStyle`（覆盖全部类型），失败回退免登录的 `opus/detail`；都拿不到时退化为「动态」+短链
- 复制格式：`「正文/标题」——作者<br><a href="短链">短链</a><br><img src="配图" alt="标题">`（无配图则无 `<img>`）；文案取正文首行、超 100 字截断加省略号

### 消息通知开关
点击 Tampermonkey 菜单中的「🔔 消息通知：开启（点击关闭）」可关闭消息弹窗，再次点击可重新开启。

- 关闭通知后，分享功能不受影响，所有操作结果（成功、失败提示）改为写入浏览器控制台
- 开启通知时，操作结果会同时写入控制台并弹出通知
- 开关状态跨页面保存，菜单标签在刷新页面后更新

### 输出短链域名
Tampermonkey 菜单中只有一项「🌐 输出短链域名：<当前域名>（点击切换）」，点击即循环切换到下一个域名，共 6 个 B 站官方短链域名可选（默认 `b23.tv`）：

- `b23.tv` → `bili2233.cn` → `bili22.cn` → `bili23.cn` → `bili33.cn` → `bili23.tv` → 回到 `b23.tv`
- 每点一次前进一档，菜单文案随之刷新；选择跨页面保存，之后每次分享均使用所选域名
- 真短码在 6 个官方域名间通用，切换域名只替换链接前缀

### 复制内容示例
复制后的 HTML 格式如下（可直接粘贴到支持富文本的编辑器中）：

```
「视频标题」——作者名<br><a href="https://b23.tv/xxxxxxx">https://b23.tv/xxxxxxx</a><br><img src="封面图地址" alt="视频标题">
```

> 链接为接口生成的真短码；域名随油猴菜单「输出短链域名」的选择而变化，示例以默认的 `b23.tv` 展示。

## 注意事项

- 脚本使用了 B 站的公开 API，首次调用时可能会提示「脚本试图访问跨域资源」，请勾选「始终允许」避免重复提示
- 在 `https://www.bilibili.com/video/*`、`/festival/*`、`/bangumi/play/*`、`/opus/*`、`https://t.bilibili.com/*`（含动态首页）、`https://space.bilibili.com/*` 页面生效
- 若页面未检测到 BV 号/av 号/动态 ID 或 API 请求失败，会通过通知提示错误信息

## 许可证

本项目基于 [AGPL-3.0-or-later](LICENSE) 发布，提交 `ebd55f7` 及之前的版本按 MIT 发布。