# Bili Share - B站富文本分享工具

篡改猴插件 + Python CLI，替代B站网页端自带的分享功能，可复制标题、作者、短链和封面图（HTML 格式）。

## 版本说明

| 目录 | 语言 | 说明 |
|------|------|------|
| `js/` | JavaScript | 篡改猴(Tampermonkey)油猴脚本，替换页面分享按钮 |
| `python/` | Python | CLI 工具 + 自定义协议注册 |

## 安装

### JS 油猴脚本

[安装链接](https://github.com/Liang457/bilibili-share/raw/refs/heads/main/js/src/main.js)

> 由于使用了 B 站 API，提示「脚本试图访问跨域资源」请勾选「始终允许」。

### Python CLI

```bash
cd python
python -m venv venv
venv/Scripts/pip install -r requirements.txt
python register.py  # 注册 gkbilishare:// 协议
```

## 支持的页面类型

| 页面 | URL 格式 | 分享链接（短链域名可选，示例为默认 `b23.tv`） |
|------|----------|----------|
| 普通视频 | `/video/BVxxx` | `b23.tv/BVxxx` |
| 普通视频（av 兼容） | `/video/av170001` | `b23.tv/av170001` |
| 活动页 | `/festival/...` | `b23.tv/BVxxx` |
| 番剧单集 | `/bangumi/play/ep123` | `b23.tv/ep123` |
| 番剧季度 | `/bangumi/play/ss123` | `b23.tv/ss123` |

> 普通视频同时兼容 av 号页面，分享链接输出随页面/输入形式（av 输入输出 `b23.tv/av…`，BV 输入输出 `b23.tv/BV…`）。
>
> 分享链接的短链域名可切换，共 6 个 B 站官方短链域名可选（默认 `b23.tv`），切换方式见下文「输出短链域名」。

## 支持的输入格式（Python CLI）

- `BV1xx411c7mD`
- `av170001`
- `https://www.bilibili.com/video/BV1xx411c7mD`
- `https://www.bilibili.com/video/av170001`
- `https://b23.tv/BV1xx411c7mD`
- `https://bili2233.cn/BV1xx411c7mD`（也支持 `bili22.cn`、`bili23.cn`、`bili33.cn`、`bili23.tv`）
- `https://b23.tv/av170001`
- `https://www.bilibili.com/bangumi/play/ep1183104`
- `https://b23.tv/ss73077`

## 输出短链域名

生成的分享链接默认使用 `b23.tv`，可切换为以下 6 个 B 站官方短链域名（均在役并行服务）：

- `b23.tv`（默认）
- `bili2233.cn`
- `bili22.cn`
- `bili23.cn`
- `bili33.cn`
- `bili23.tv`

### JS 油猴脚本

点击 Tampermonkey 图标，菜单中「🌐 输出短链域名：…」一组菜单项对应上述 6 个域名，当前选中项文案末尾带 `✓` 标记；点击要使用的域名即保存选择并立即生效，菜单的 `✓` 标记随之刷新，选择跨页面保存。

### Python CLI

通过 `--short-domain`（短别名 `-d`）参数指定输出域名，默认 `b23.tv`：

```bash
python main.py --short-domain bili2233.cn BV1xx411c7mD
python main.py -d bili33.cn https://b23.tv/ss73077
```

## 许可证

[AGPL-3.0-or-later](LICENSE)，Copyright © 2026 Cool-GK。提交 `ebd55f7` 及之前的版本按 MIT 发布。
