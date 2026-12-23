import argparse
import json
import os
import re
import sys
from html import escape
from urllib.parse import urlencode

import requests
from clipboard_util import set_html

# B 站官方短链域名清单（供 choices 与正则共用），默认 b23.tv
SHORT_DOMAINS = ("b23.tv", "bili2233.cn", "bili22.cn", "bili23.cn", "bili33.cn", "bili23.tv")
DEFAULT_SHORT_DOMAIN = "b23.tv"

# 自定义 User-Agent
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:148.0) Gecko/20100101 Firefox/148.0"
API_HEADERS = {
    'User-Agent': UA,
    'Accept-Encoding': 'identity',
    'Connection': 'keep-alive',
}

def extract_short_url(text: str) -> str | None:
    """
    从文本中提取 B 站官方短链接（返回完整的 URL）。
    支持域名：b23.tv、bili2233.cn、bili22.cn、bili23.cn、bili33.cn、bili23.tv
    匹配格式如：b23.tv/xxxxxx 或 https://b23.tv/xxxxxx
    """
    # 动态构建域名交替：re.escape 处理点号，按域名长度降序排列，避免 bili22.cn 提前截断 bili2233.cn
    alternation = '|'.join(re.escape(domain) for domain in sorted(SHORT_DOMAINS, key=len, reverse=True))
    # 匹配 官方短链域名/ 后跟字母数字，可能带路径参数
    pattern = rf'https?://(?:{alternation})/[\w]+|(?:{alternation})/[\w]+'
    match = re.search(pattern, text)
    if match:
        url = match.group(0)
        # 如果没有协议头，补上 https://
        if not url.startswith('http'):
            url = 'https://' + url
        return url
    return None

def extract_bv_number(text: str) -> str | None:
    """从文本中提取 B 站视频 BV 号（BV 后跟 10 个字母数字）"""
    pattern = r'BV[a-zA-Z0-9]{10}'
    match = re.search(pattern, text)
    return match.group(0) if match else None

def extract_av_number(text: str) -> str | None:
    """从文本中提取 B 站视频 av 号后的数字部分（如 av170001 -> "170001"）"""
    pattern = r'\bav(\d+)'
    match = re.search(pattern, text, re.IGNORECASE)
    return match.group(1) if match else None

def extract_dynamic_id(text: str) -> str | None:
    """从文本中提取动态 ID：t.bilibili.com/<id>、www/m.bilibili.com/opus/<id> 或纯 15-20 位数字"""
    m = re.search(r't\.bilibili\.com/(\d{15,20})', text)
    if m:
        return m.group(1)
    m = re.search(r'bilibili\.com/opus/(\d{15,20})', text)
    if m:
        return m.group(1)
    m = re.fullmatch(r'(\d{15,20})', text.strip())
    return m.group(1) if m else None

def resolve_from_short_url(short_url: str) -> dict | None:
    """
    访问短链接，跟随重定向，从最终 URL 中提取 video/PGC 信息。
    返回 {'type': 'bv', 'id': '...'} 或 {'type': 'av', 'id': '...'} 或 {'type': 'ep', 'id': '...'} 或 {'type': 'ss', 'id': '...'}
    失败返回 None。
    """
    headers = {'User-Agent': UA}
    try:
        resp = requests.get(short_url, headers=headers, timeout=10, allow_redirects=True)
        resp.raise_for_status()
    except requests.exceptions.RequestException as e:
        print(f"短链接访问失败: {e}")
        return None

    final_url = resp.url

    # 方法1：检测最终 URL 是否为番剧页 (PGC: ep 或 ss)
    pgc = re.search(r'/bangumi/play/(ep|ss)(\d+)', final_url)
    if pgc:
        return {'type': pgc.group(1), 'id': pgc.group(2)}

    # 方法1.5：检测最终 URL 是否为动态（/opus/<id> 或 t.bilibili.com/<id>）
    dyn = re.search(r'(?:/opus/|t\.bilibili\.com/)(\d{15,20})', final_url)
    if dyn:
        return {'type': 'dynamic', 'id': dyn.group(1)}

    # 方法2：从最终 URL 中提取 BV 号
    bv = extract_bv_number(final_url)
    if bv:
        return {'type': 'bv', 'id': bv}

    # 方法3：从最终 URL 中提取 av 号
    av = extract_av_number(final_url)
    if av:
        return {'type': 'av', 'id': av}

    # 方法4：从响应 HTML 中的链接提取 BV 号或 av 号
    href_pattern = r'<a\s+[^>]*href="([^"]+)"'
    for href in re.findall(href_pattern, resp.text, re.IGNORECASE):
        bv = extract_bv_number(href)
        if bv:
            return {'type': 'bv', 'id': bv}
        av = extract_av_number(href)
        if av:
            return {'type': 'av', 'id': av}

    return None

def fetch_video_info(video_id: str, kind: str = 'bv') -> dict:
    """
    调用 B 站 API 获取视频信息。
    kind 为 'av' 时用 aid 查询，否则用 bvid 查询。
    返回包含 title, owner, pic 的字典，失败时抛出异常。
    """
    param = f"aid={video_id}" if kind == 'av' else f"bvid={video_id}"
    api_url = f"https://api.bilibili.com/x/web-interface/view?{param}"
    try:
        resp = requests.get(api_url, headers=API_HEADERS, timeout=10)
        resp.raise_for_status()
    except requests.exceptions.RequestException as e:
        raise RuntimeError(f"网络请求失败: {e}")

    try:
        data = resp.json()
    except ValueError as e:
        raise RuntimeError(f"API 返回非 JSON 格式: {e}")

    if data.get('code') != 0:
        msg = data.get('message', '未知错误')
        raise RuntimeError(f"API 返回错误 (code {data.get('code')}): {msg}")

    info = data.get('data')
    if not info:
        raise RuntimeError("API 返回数据缺失")

    return {
        'title': info.get('title', '无标题'),
        'owner': info.get('owner', {}).get('name', '未知作者'),
        'pic': info.get('pic', ''),
        'aid': info.get('aid', 0)
    }

def generate_short_url(oid, kind: str = 'video') -> str | None:
    """
    调用 B 站官方 x/share/click 接口生成真正的短码短链（形如 https://b23.tv/GNI7zRx）。
    无需登录（buvid 传任意非空字符串即可）。
    kind='video' 时 oid 为视频 aid；kind='dynamic' 时 oid 为动态 ID（需 share_origin=dynamic，否则接口只回 OK 不给链接）。
    成功返回完整短链 URL，失败返回 None。
    """
    data = {
        'buvid': 'qwq',
        'build': '6114514',
        'platform': 'unix',
        'share_channel': 'COPY',
        'share_mode': '4',
        'share_id': 'main.ugc-video-detail.0.0.pv',
        'oid': str(oid),
    }
    if kind == 'dynamic':
        data.update({'share_id': 'dt.dt-detail.0.0.pv', 'share_origin': 'dynamic'})
    try:
        resp = requests.post('https://api.bilibili.com/x/share/click', data=data, headers=API_HEADERS, timeout=10)
        resp.raise_for_status()
        payload = resp.json()
    except (requests.exceptions.RequestException, ValueError) as e:
        print(f"短链生成接口请求失败: {e}")
        return None
    if payload.get('code') != 0:
        print(f"短链生成接口返回错误 (code {payload.get('code')}): {payload.get('message')}")
        return None
    match = re.search(r'https://b23\.tv/\w+', payload.get('data', {}).get('content', ''))
    return match.group(0) if match else None

def _first_pic(pics) -> str:
    for p in pics or []:
        if isinstance(p, dict):
            url = p.get('url') or p.get('image_url') or p.get('src') or ''
            if url:
                return url
    return ''

def _parse_dynamic_common(item: dict) -> dict:
    """解析 web-dynamic/v1/detail 的 item（modules 为 dict）。"""
    mods = item.get('modules') or {}
    owner = (mods.get('module_author') or {}).get('name', '')
    dyn = mods.get('module_dynamic') or {}
    major = dyn.get('major') or {}
    desc = (dyn.get('desc') or {}).get('text') or ''
    title, pic = '', ''
    if major.get('opus'):
        title = major['opus'].get('title') or ''
        desc = desc or ((major['opus'].get('summary') or {}).get('text') or '')
        pic = _first_pic(major['opus'].get('pics'))
    elif major.get('draw'):
        pic = _first_pic(major['draw'].get('items'))
    elif major.get('archive'):
        title = major['archive'].get('title') or ''
        pic = major['archive'].get('cover') or ''
    elif major.get('article'):
        title = major['article'].get('title') or ''
        covers = major['article'].get('covers') or []
        pic = covers[0] if covers else ''
    elif major.get('live_rcmd'):
        # 直播动态：标题/封面藏在 live_rcmd.content 的 JSON 字符串里
        try:
            live = (json.loads(major['live_rcmd'].get('content') or '{}').get('live_play_info') or {})
        except ValueError:
            live = {}
        if live.get('title'):
            title = f"直播：{live['title']}"
        pic = live.get('cover') or ''
    # 转发动态：外层无正文时用被转发内容补标题/配图
    orig = item.get('orig')
    if orig and not title and not desc:
        od = (orig.get('modules') or {}).get('module_dynamic') or {}
        omajor = od.get('major') or {}
        desc = (od.get('desc') or {}).get('text') or ''
        if omajor.get('opus'):
            title = omajor['opus'].get('title') or ''
            pic = _first_pic(omajor['opus'].get('pics'))
        elif omajor.get('archive'):
            title = omajor['archive'].get('title') or ''
            pic = omajor['archive'].get('cover') or ''
        elif omajor.get('draw'):
            pic = _first_pic(omajor['draw'].get('items'))
    clean = lambda s: (s or '').replace('\u200b', '').strip()
    return {'title': clean(title) or clean(desc) or '动态', 'owner': owner or '未知作者', 'pic': pic}

def _parse_dynamic_opus(item: dict) -> dict:
    """解析 opus/detail 的 item（modules 为 list，每项 module_type + 实际字段）。"""
    mods = {m.get('module_type'): m for m in (item.get('modules') or [])}
    owner = ((mods.get('MODULE_TYPE_AUTHOR') or {}).get('module_author') or {}).get('name', '')
    title = ((mods.get('MODULE_TYPE_TITLE') or {}).get('module_title') or {}).get('text', '')
    content = (mods.get('MODULE_TYPE_CONTENT') or {}).get('module_content') or {}
    texts = []
    pic = ''
    for p in content.get('paragraphs') or []:
        pt = p.get('para_type')
        if pt == 1:
            for n in ((p.get('text') or {}).get('nodes') or []):
                texts.append((n.get('word') or {}).get('words') or (n.get('rich') or {}).get('text') or '')
        elif pt == 2 and not pic:
            pic = _first_pic((p.get('pic') or {}).get('pics'))
    title = (title or '').replace('\u200b', '').strip()
    desc = ''.join(texts).replace('\u200b', '').strip()
    return {'title': title or desc or '动态', 'owner': owner or '未知作者', 'pic': pic}

def fetch_dynamic_info(dyn_id: str) -> dict:
    """
    获取动态信息。先走免登录的 opus/detail（覆盖文字/图文/专栏等 opus 格式）；
    视频/转发等旧格式需登录态，用环境变量 BILI_COOKIE（整段 Cookie 头）调通用 detail 接口。
    成功返回 {'title','owner','pic'}，失败抛 RuntimeError。
    """
    # 预热会话拿 buvid3（opus/detail 免登录但需要 buvid3，否则 -352）
    sess = requests.Session()
    sess.headers.update(API_HEADERS)
    try:
        sess.get('https://www.bilibili.com/', timeout=10)
    except requests.exceptions.RequestException:
        pass

    # 1) opus 格式（免登录）
    try:
        resp = sess.get('https://api.bilibili.com/x/polymer/web-dynamic/v1/opus/detail',
                        params={'id': dyn_id, 'timezone_offset': '-480'}, timeout=10)
        data = resp.json()
    except (requests.exceptions.RequestException, ValueError):
        data = {}
    item = (data.get('data') or {}).get('item')
    if data.get('code') == 0 and item:
        return _parse_dynamic_opus(item)

    # 2) 通用 detail（视频/转发等，需要登录态 cookie）
    cookie = os.environ.get('BILI_COOKIE', '').strip()
    if cookie:
        sess.headers['Cookie'] = cookie
    try:
        resp = sess.get('https://api.bilibili.com/x/polymer/web-dynamic/v1/detail',
                        params={'id': dyn_id, 'timezone_offset': '-480', 'features': 'itemOpusStyle'}, timeout=10)
        resp.raise_for_status()
        payload = resp.json()
    except (requests.exceptions.RequestException, ValueError) as e:
        raise RuntimeError(f"网络请求失败: {e}")
    if payload.get('code') != 0:
        hint = '' if cookie else '（视频/转发类动态需登录态，请设置环境变量 BILI_COOKIE）'
        raise RuntimeError(f"API 返回错误 (code {payload.get('code')}): {payload.get('message')}{hint}")
    item = (payload.get('data') or {}).get('item')
    if not item:
        raise RuntimeError("动态信息获取失败（空 item）")
    return _parse_dynamic_common(item)

def fetch_bangumi_info(**kwargs) -> dict:
    """
    调用 PGC API 获取番剧/电影/电视剧信息。
    支持 ep_id=xxx 或 season_id=xxx。
    返回包含 title, pic 的字典，失败时抛出异常。
    """
    api_url = f"https://api.bilibili.com/pgc/view/web/season?{urlencode(kwargs)}"
    try:
        resp = requests.get(api_url, headers=API_HEADERS, timeout=10)
        resp.raise_for_status()
    except requests.exceptions.RequestException as e:
        raise RuntimeError(f"网络请求失败: {e}")

    try:
        data = resp.json()
    except ValueError as e:
        raise RuntimeError(f"API 返回非 JSON 格式: {e}")

    if data.get('code') != 0:
        msg = data.get('message', '未知错误')
        raise RuntimeError(f"API 返回错误 (code {data.get('code')}): {msg}")

    result = data.get('result')
    if not result:
        raise RuntimeError("API 返回数据缺失")

    # ponytail: title 拼接番剧名+集标题，cover 作封面
    season_title = result.get('season_title', '')
    ep_title = result.get('title', '')
    display_title = f"{season_title} - {ep_title}" if (season_title and ep_title) else (season_title or ep_title or '无标题')

    return {
        'title': display_title,
        'pic': result.get('cover', '')
    }

def build_html_clip(short_url: str, title: str, owner: str, pic_url: str) -> str:
    """生成要放入剪贴板的 HTML 内容"""
    html = (
        f"「{title}」——{owner}<br>"
        f"<a href='{short_url}'>{short_url}</a><br>"
        f"<img src='{pic_url}' alt='{title}'>"
    )
    return html

def _clip_dynamic_title(s: str) -> str:
    """展示用文案：取首行（长文动态不把整篇正文塞进「」），超 100 字截断加省略号"""
    t = (s or '').replace('\u200b', '').strip()
    first = t.split('\n', 1)[0].strip()
    if len(first) >= 4:
        t = first
    if len(t) > 100:
        t = t[:100] + '…'
    return t

def handle_dynamic(dyn_id: str, short_domain: str = DEFAULT_SHORT_DOMAIN):
    """处理动态：获取信息、生成真短链（失败回退 opus 长链）、写剪贴板。"""
    try:
        info = fetch_dynamic_info(dyn_id)
    except RuntimeError as e:
        print(f"获取动态信息失败: {e}")
        info = None

    short_url = generate_short_url(dyn_id, kind='dynamic')
    if short_url:
        print(f"已生成官方短链: {short_url}")
        if short_domain != DEFAULT_SHORT_DOMAIN:
            short_url = short_url.replace(f"https://{DEFAULT_SHORT_DOMAIN}/", f"https://{short_domain}/", 1)
            print(f"已按 --short-domain 切换域名: {short_url}")
    else:
        short_url = f"https://www.bilibili.com/opus/{dyn_id}"
        print(f"短链生成失败，回退为网页链接: {short_url}")

    link_html = f"<a href='{short_url}'>{short_url}</a>"
    if info:
        print(f"标题: {info['title']}")
        print(f"UP主: {info['owner']}")
        print(f"配图: {info['pic']}")
        title = escape(_clip_dynamic_title(info['title']))
        owner = escape(info['owner'])
        parts = [f"「{title}」——{owner}", link_html]
        if info['pic']:
            parts.append(f"<img src='{escape(info['pic'])}' alt='{title}'>")
        html_content = '<br>'.join(parts)
    else:
        html_content = f"「动态」<br>{link_html}"
    try:
        set_html(html_content)
        print("✅ 动态信息已复制到剪贴板（HTML格式）。")
    except Exception as e:
        print(f"❌ 剪贴板写入失败: {e}")
        sys.exit(1)

def handle_pgc(pgc_type: str, pgc_id: str, input_text: str, short_domain: str = DEFAULT_SHORT_DOMAIN):
    """处理番剧/电影/电视剧：调 API、拼 HTML、写剪贴板。不返回（成功 exit，失败 sys.exit）。"""
    param = {'ep_id': pgc_id} if pgc_type == 'ep' else {'season_id': pgc_id}
    try:
        info = fetch_bangumi_info(**param)
    except RuntimeError as e:
        print(f"获取番剧信息失败: {e}")
        sys.exit(1)

    print(f"标题: {info['title']}")
    print(f"封面: {info['pic']}")

    short_url = f"https://{short_domain}/{pgc_type}{pgc_id}"
    html_content = f"「{info['title']}」<br><a href='{short_url}'>{short_url}</a><br><img src='{info['pic']}' alt='{info['title']}'>"

    try:
        set_html(html_content)
        print("✅ 番剧信息已复制到剪贴板（HTML格式）。")
    except Exception as e:
        print(f"❌ 剪贴板写入失败: {e}")
        sys.exit(1)

def main():
    parser = argparse.ArgumentParser(description="B站视频信息提取助手：从分享链接/BV号/av号提取信息并复制富文本到剪贴板")
    parser.add_argument('input', nargs='*',
                        help='分享链接或BV号/av号（多个参数将以空格拼接）；留空则进入交互式输入')
    parser.add_argument('-d', '--short-domain', choices=SHORT_DOMAINS, default=DEFAULT_SHORT_DOMAIN,
                        help='输出分享链接使用的短链域名，默认 b23.tv')
    args = parser.parse_args()

    # 处理命令行参数：如果提供了位置参数，则将其拼接为输入文本；否则交互式输入
    if args.input:
        input_text = ' '.join(args.input)
        print(f"使用命令行参数作为输入: {input_text}")
    else:
        print("B站视频信息提取助手")
        print("请输入分享链接或BV号/av号：")
        input_text = sys.stdin.readline().strip()
        if not input_text:
            print("输入为空，程序退出。")
            sys.exit(1)

    # 步骤0：检测是否为番剧/电影/电视剧 URL (PGC: ep 或 ss)
    pgc_match = re.search(r'/bangumi/play/(ep|ss)(\d+)', input_text)
    if pgc_match:
        print(f"检测到番剧/电影/电视剧 ({pgc_match.group(0)})")
        handle_pgc(pgc_match.group(1), pgc_match.group(2), input_text, short_domain=args.short_domain)
        return

    # 步骤0.5：检测是否为动态（t.bilibili.com/<id>、/opus/<id> 或纯 15-20 位数字 ID）
    dyn_id = extract_dynamic_id(input_text)
    if dyn_id:
        print(f"检测到动态 ID: {dyn_id}")
        handle_dynamic(dyn_id, short_domain=args.short_domain)
        return

    # 识别结果统一用 (kind, id) 表示：kind 为 'bv'/'av'，id 为 BV 号或 av 数字串
    kind = None
    vid = None

    # 步骤1：尝试从输入中提取短链接
    short_url = extract_short_url(input_text)

    if short_url:
        print(f"检测到短链接: {short_url}")
        print("正在解析短链接...")
        resolved = resolve_from_short_url(short_url)
        if resolved:
            if resolved['type'] in ('ep', 'ss'):
                print(f"通过短链接解析到番剧 ({resolved['type']}{resolved['id']})")
                handle_pgc(resolved['type'], resolved['id'], input_text, short_domain=args.short_domain)
                return
            if resolved['type'] == 'dynamic':
                print(f"通过短链接解析到动态: {resolved['id']}")
                handle_dynamic(resolved['id'], short_domain=args.short_domain)
                return
            kind, vid = resolved['type'], resolved['id']
            print(f"通过短链接解析到 {'av 号' if kind == 'av' else 'BV 号'}: {'av' + vid if kind == 'av' else vid}")
        else:
            print("短链接解析失败，将尝试直接从原始输入提取 BV 号或 av 号。")

    # 步骤2：如果未通过短链接获得编号，则直接从输入文本提取（优先 BV，其次 av）
    if not vid:
        bv = extract_bv_number(input_text)
        if bv:
            kind, vid = 'bv', bv
            print(f"从输入中提取到 BV 号: {bv}")
        else:
            av = extract_av_number(input_text)
            if av:
                kind, vid = 'av', av
                print(f"从输入中提取到 av 号: av{av}")

    # 步骤3：若仍未获得编号，报错退出
    if not vid:
        print("错误：未能从输入中识别出有效的 BV 号、av 号、动态 ID 或番剧 ID。")
        print("支持的格式示例：")
        print("  - BV1xx411c7mD")
        print("  - av170001")
        print("  - https://www.bilibili.com/video/BV1xx411c7mD")
        print("  - https://www.bilibili.com/video/av170001")
        print("  - https://b23.tv/xxxxxx")
        print("  - https://bili2233.cn/xxxxxx（也支持 bili22.cn、bili23.cn、bili33.cn、bili23.tv）")
        print("  - https://b23.tv/av170001")
        print("  - https://t.bilibili.com/1284851494705692674")
        print("  - https://www.bilibili.com/opus/1284851494705692674")
        print("  - 1284851494705692674（动态 ID，15-20 位数字）")
        print("  - https://www.bilibili.com/bangumi/play/ep1183104")
        print("  - https://b23.tv/ss73077")
        print("  - 输出域名可用 --short-domain（-d）指定，默认 b23.tv")
        sys.exit(1)

    # 获取视频信息
    try:
        info = fetch_video_info(vid, kind)
    except RuntimeError as e:
        print(f"获取视频信息失败: {e}")
        sys.exit(1)

    print(f"标题: {info['title']}")
    print(f"UP主: {info['owner']}")
    print(f"封面: {info['pic']}")

    # 优先调用官方接口生成真短码短链；失败时回退为拼接 <域名>/av… 或 <域名>/BV…
    short_url = generate_short_url(info['aid'])
    if short_url:
        print(f"已生成官方短链: {short_url}")
        if args.short_domain != DEFAULT_SHORT_DOMAIN:
            # 短码在各官方短链域名间通用（跨域 302 落到同一目标），按需替换域名
            short_url = short_url.replace(f"https://{DEFAULT_SHORT_DOMAIN}/", f"https://{args.short_domain}/", 1)
            print(f"已按 --short-domain 切换域名: {short_url}")
    else:
        share_id = f"av{vid}" if kind == 'av' else vid
        short_url = f"https://{args.short_domain}/{share_id}"
        print(f"短链生成失败，回退为拼接链接: {short_url}")

    html_content = build_html_clip(short_url, info['title'], info['owner'], info['pic'])
    try:
        set_html(html_content)
        print("✅ 视频信息已复制到剪贴板（HTML格式）。")
    except Exception as e:
        print(f"❌ 剪贴板写入失败: {e}")
        sys.exit(1)

if __name__ == "__main__":
    main()