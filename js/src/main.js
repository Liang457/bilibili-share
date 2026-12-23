// ==UserScript==
// @name         Bilibili 富文本分享
// @namespace    https://cool-gk.cn/
// @version      0.11
// @description  复制视频/番剧/动态信息（HTML 格式）——真短链优先，番剧保留源链接；替换原分享按钮行为
// @author       cool-gk
// @match        https://www.bilibili.com/video/*
// @match        https://www.bilibili.com/festival/*
// @match        https://www.bilibili.com/bangumi/play/*
// @match        https://www.bilibili.com/opus/*
// @match        https://t.bilibili.com/*
// @match        https://space.bilibili.com/*
// @connect      api.bilibili.com
// @grant        GM_xmlhttpRequest
// @grant        GM_notification
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// @grant        GM_setClipboard
// @grant        GM_getValue
// @grant        GM_setValue
// ==/UserScript==

(function () {
    'use strict';

    // B 站官方短链域名清单（输出分享链接时可切换），默认 b23.tv
    const SHORT_DOMAINS = ['b23.tv', 'bili2233.cn', 'bili22.cn', 'bili23.cn', 'bili33.cn', 'bili23.tv'];
    const DEFAULT_SHORT_DOMAIN = 'b23.tv';
    const SHORT_DOMAIN_KEY = 'shortDomain';

    const NOTIFY_KEY = 'notifyEnabled';

    /**
     * 是否开启消息通知弹窗
     */
    function isNotificationEnabled() {
        return GM_getValue(NOTIFY_KEY, true);
    }

    /**
     * 统一通知出口：始终写入控制台；仅当开关开启时额外弹出通知
     * @param {string} text - 通知内容
     */
    function showNotification(text) {
        console.info('[Bilibili 富文本分享]', text);
        if (!isNotificationEnabled()) return;
        GM_notification({
            text: text,
            title: 'Bilibili 富文本分享',
            timeout: 3000
        });
    }

    /**
     * 切换消息通知开关
     */
    function toggleNotification() {
        const enabled = !isNotificationEnabled();
        GM_setValue(NOTIFY_KEY, enabled);
        showNotification(enabled ? '消息通知已开启' : '消息通知已关闭（仍会写入控制台）');
    }

    // ----- 输出短链域名选择 -----
    // 单一循环菜单项：点击切换到清单中的下一个域名（避免 6 项平铺占菜单）
    let shortDomainMenuId = null;

    /**
     * 读取当前输出短链域名
     * @returns {string} 当前所选短链域名
     */
    function getShortDomain() {
        return GM_getValue(SHORT_DOMAIN_KEY, DEFAULT_SHORT_DOMAIN);
    }

    /**
     * 使用当前所选域名构建输出分享短链接
     * @param {string} shareId - 分享标识（如 BVxxx / avxxx / epxxx / ssxxx）
     * @returns {string} 短链接
     */
    function buildShortUrl(shareId) {
        return `https://${getShortDomain()}/${shareId}`;
    }

    /**
     * 把官方接口返回的 b23.tv 短链换成当前所选域名（短码跨官方域名通用）
     * @param {string} shortUrl - 形如 https://b23.tv/xxxx 的短链
     * @returns {string} 换域后的短链
     */
    function applyShortDomain(shortUrl) {
        const domain = getShortDomain();
        if (domain === DEFAULT_SHORT_DOMAIN) return shortUrl;
        return shortUrl.replace(`https://${DEFAULT_SHORT_DOMAIN}/`, `https://${domain}/`);
    }

    /**
     * 注册「输出短链域名」菜单项：单项循环切换，文案显示当前域名
     */
    function registerShortDomainMenu() {
        if (shortDomainMenuId !== null) {
            GM_unregisterMenuCommand(shortDomainMenuId);
        }
        shortDomainMenuId = GM_registerMenuCommand(`🌐 输出短链域名：${getShortDomain()}（点击切换）`, () => {
            const idx = SHORT_DOMAINS.indexOf(getShortDomain());
            const next = SHORT_DOMAINS[(idx + 1) % SHORT_DOMAINS.length];
            GM_setValue(SHORT_DOMAIN_KEY, next);
            showNotification(`输出短链域名已切换为 ${next}`);
            registerShortDomainMenu();
        });
    }

    // 注册油猴菜单命令（手动触发）
    GM_registerMenuCommand("📤 富文本分享当前页", doShare);
    GM_registerMenuCommand(isNotificationEnabled() ? '🔔 消息通知：开启（点击关闭）' : '🔔 消息通知：关闭（点击开启）', toggleNotification);
    registerShortDomainMenu();

    /**
     * 核心分享函数：获取视频信息并复制 HTML 到剪贴板
     */
    async function doShare() {
        try {
            const url = window.location.href;

            // 检测番剧/电影/电视剧页面 (PGC)
            const pgcMatch = url.match(/\/bangumi\/play\/(ep|ss)(\d+)/);
            if (pgcMatch) {
                const param = pgcMatch[1] === 'ep' ? `ep_id=${pgcMatch[2]}` : `season_id=${pgcMatch[2]}`;
                const info = await fetchBangumiInfo(param);
                if (!info) {
                    showNotification('获取番剧信息失败，请检查网络');
                    return;
                }
                const shortUrl = buildShortUrl(`${pgcMatch[1]}${pgcMatch[2]}`);
                const html = `「${info.title}」<br><a href="${shortUrl}">${shortUrl}</a><br><img src="${info.pic}" alt="${info.title}">`;
                GM_setClipboard(html, 'html');
                showNotification('番剧信息已复制到剪贴板（HTML 格式）');
                return;
            }

            // 动态详情页（t.bilibili.com/<id>、www.bilibili.com/opus/<id>）
            const dynId = extractDynamicId(url);
            if (dynId) {
                await shareDynamic(dynId);
                return;
            }

            // 空间页：卡片各不相同时无法从菜单确定哪条，引导点卡片上的转发图标
            if (location.hostname === 'space.bilibili.com') {
                showNotification('请点击动态卡片上的转发图标分享该动态');
                return;
            }

            const BV_number = extractBV(url);
            const avNumber = BV_number ? null : extractAV(url);
            if (!BV_number && !avNumber) {
                showNotification('未能在当前页面找到 BV 号或 av 号');
                return;
            }

            const kind = BV_number ? 'bv' : 'av';
            const videoId = BV_number || avNumber;

            const info = await fetchBilibiliInfo(videoId, kind);
            if (!info) {
                showNotification('获取视频信息失败，请检查网络或 BV/av 号');
                return;
            }

            // 优先调用官方 x/share/click 生成真短码短链；失败回退为拼接（av 页输出 /av…，BV 页输出 /BV…）
            let shortLink = await generateShortUrl(info.aid);
            if (shortLink) {
                shortLink = applyShortDomain(shortLink);
            } else {
                console.warn('[Bilibili 富文本分享] 短链生成接口失败，回退为拼接链接');
                const shareId = kind === 'av' ? `av${videoId}` : videoId;
                shortLink = buildShortUrl(shareId);
            }
            const html = `「${info.title}」——${info.owner}<br><a href="${shortLink}">${shortLink}</a><br><img src="${info.pic}" alt="${info.title}">`;

            GM_setClipboard(html, 'html');
            showNotification('视频信息已复制到剪贴板（HTML 格式）');
        } catch (err) {
            console.error('分享失败:', err);
            showNotification('操作失败: ' + err.message);
        }
    }

    /**
     * 从文本中提取 BV 号
     * @param {string} text - 要搜索的文本
     * @returns {string|null} 提取到的 BV 号，未找到则返回 null
     */
    function extractBV(text) {
        const match = text.match(/BV[a-zA-Z0-9]{10}/);
        return match ? match[0] : null;
    }

    /**
     * 从文本中提取 av 号后的数字部分
     * @param {string} text - 要搜索的文本
     * @returns {string|null} 提取到的数字（如 "170001"），未找到则返回 null
     */
    function extractAV(text) {
        const match = text.match(/av(\d+)/i);
        return match ? match[1] : null;
    }

    /**
     * 通过视频编号调用 Bilibili API 获取视频信息
     * @param {string} id - 视频编号（BV 号或 av 号数字部分）
     * @param {string} kind - 'bv' 用 bvid 查询，'av' 用 aid 查询
     * @returns {Promise<{title:string, owner:string, pic:string, aid:number}|null>}
     */
    function fetchBilibiliInfo(id, kind = 'bv') {
        const param = kind === 'av' ? `aid=${id}` : `bvid=${id}`;
        return new Promise((resolve) => {
            GM_xmlhttpRequest({
                method: 'GET',
                url: `https://api.bilibili.com/x/web-interface/view?${param}`,
                onload: function (resp) {
                    try {
                        const data = JSON.parse(resp.responseText);
                        if (data.code === 0 && data.data) {
                            resolve({
                                title: data.data.title,
                                owner: data.data.owner.name,
                                pic: data.data.pic,
                                aid: data.data.aid
                            });
                        } else {
                            console.error('API 返回错误:', data);
                            resolve(null);
                        }
                    } catch (e) {
                        console.error('解析 JSON 失败:', e);
                        resolve(null);
                    }
                },
                onerror: function (err) {
                    console.error('请求 API 失败:', err);
                    resolve(null);
                }
            });
        });
    }

    /**
     * 调用 B 站官方 x/share/click 接口生成真短码短链（形如 https://b23.tv/GNI7zRx）。
     * 无需登录（buvid 传任意非空字符串即可）。
     * @param {number|string} oid - 视频 aid，或动态 ID（kind='dynamic'）
     * @param {string} kind - 'video'（默认）或 'dynamic'（需 share_origin=dynamic，否则只回 OK 不给链接）
     * @returns {Promise<string|null>} 完整短链 URL，失败返回 null
     */
    function generateShortUrl(oid, kind = 'video') {
        const fields = [
            'buvid=qwq',
            'build=6114514',
            'platform=unix',
            'share_channel=COPY',
            'share_mode=4'
        ];
        if (kind === 'dynamic') {
            fields.push(`share_id=${encodeURIComponent('dt.dt-detail.0.0.pv')}`, 'share_origin=dynamic');
        } else {
            fields.push(`share_id=${encodeURIComponent('main.ugc-video-detail.0.0.pv')}`);
        }
        fields.push(`oid=${encodeURIComponent(oid)}`);
        const body = fields.join('&');
        return new Promise((resolve) => {
            GM_xmlhttpRequest({
                method: 'POST',
                url: 'https://api.bilibili.com/x/share/click',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                data: body,
                onload: function (resp) {
                    try {
                        const data = JSON.parse(resp.responseText);
                        const m = ((data.data && data.data.content) || '').match(/https:\/\/b23\.tv\/\w+/);
                        resolve(m ? m[0] : null);
                    } catch (e) {
                        console.error('解析短链生成响应失败:', e);
                        resolve(null);
                    }
                },
                onerror: function (err) {
                    console.error('短链生成请求失败:', err);
                    resolve(null);
                }
            });
        });
    }

    /**
     * 调用 PGC API 获取番剧/电影/电视剧信息
     * @param {string} params - 查询参数，如 "ep_id=1183104" 或 "season_id=73077"
     * @returns {Promise<{title:string, pic:string}|null>}
     */
    function fetchBangumiInfo(params) {
        return new Promise((resolve) => {
            GM_xmlhttpRequest({
                method: 'GET',
                url: `https://api.bilibili.com/pgc/view/web/season?${params}`,
                onload: function (resp) {
                    try {
                        const data = JSON.parse(resp.responseText);
                        if (data.code === 0 && data.result) {
                            const r = data.result;
                            // ponytail: title 拼接番剧名+集标题，cover 作封面
                            resolve({
                                title: (r.season_title && r.title) ? `${r.season_title} - ${r.title}` : (r.season_title || r.title || '未知标题'),
                                pic: r.cover || ''
                            });
                        } else {
                            console.error('PGC API 返回错误:', data);
                            resolve(null);
                        }
                    } catch (e) {
                        console.error('解析 PGC JSON 失败:', e);
                        resolve(null);
                    }
                },
                onerror: function (err) {
                    console.error('请求 PGC API 失败:', err);
                    resolve(null);
                }
            });
        });
    }


    // ----- 动态分享 -----
    /**
     * HTML 转义（动态正文/作者名可能含 < > & 引号）
     */
    function escapeHtml(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    /**
     * 从文本/URL 中提取动态 ID（t.bilibili.com/<id> 或 bilibili.com/opus/<id>）
     */
    function extractDynamicId(text) {
        const s = String(text || '');
        let m = s.match(/t\.bilibili\.com\/(\d{15,20})/);
        if (m) return m[1];
        m = s.match(/bilibili\.com\/opus\/(\d{15,20})/);
        return m ? m[1] : null;
    }

    function firstDynamicPic(pics) {
        for (const p of pics || []) {
            if (p && (p.url || p.image_url || p.src)) return p.url || p.image_url || p.src;
        }
        return '';
    }

    /**
     * 解析通用 web-dynamic/v1/detail 的 item（modules 为对象）
     */
    function parseDynamicGeneric(item) {
        const mods = item.modules || {};
        const owner = (mods.module_author || {}).name || '';
        const dyn = mods.module_dynamic || {};
        const major = dyn.major || {};
        let desc = (dyn.desc || {}).text || '';
        let title = '';
        let pic = '';
        if (major.opus) {
            title = major.opus.title || '';
            desc = desc || ((major.opus.summary || {}).text || '');
            pic = firstDynamicPic(major.opus.pics);
        } else if (major.draw) {
            pic = firstDynamicPic(major.draw.items);
        } else if (major.archive) {
            title = major.archive.title || '';
            pic = major.archive.cover || '';
        } else if (major.article) {
            title = major.article.title || '';
            pic = (major.article.covers || [])[0] || '';
        }
        // 转发动态：外层无正文时用被转发内容补标题/配图
        if (item.orig && !title && !desc) {
            const od = ((item.orig.modules || {}).module_dynamic) || {};
            const omajor = od.major || {};
            desc = (od.desc || {}).text || '';
            if (omajor.opus) {
                title = omajor.opus.title || '';
                pic = firstDynamicPic(omajor.opus.pics);
            } else if (omajor.archive) {
                title = omajor.archive.title || '';
                pic = omajor.archive.cover || '';
            } else if (omajor.draw) {
                pic = firstDynamicPic(omajor.draw.items);
            }
        }
        const clean = (s) => String(s || '').replace(/\u200b/g, '').trim();
        return { title: clean(title) || clean(desc) || '动态', owner: owner || '未知作者', pic };
    }

    /**
     * 解析 opus/detail 的 item（modules 为数组，每项 module_type + 实际字段）
     */
    function parseDynamicOpus(item) {
        const mods = {};
        for (const m of item.modules || []) mods[m.module_type] = m;
        const owner = (((mods.MODULE_TYPE_AUTHOR || {}).module_author) || {}).name || '';
        let title = (((mods.MODULE_TYPE_TITLE || {}).module_title) || {}).text || '';
        const content = ((mods.MODULE_TYPE_CONTENT || {}).module_content) || {};
        let text = '';
        let pic = '';
        for (const p of content.paragraphs || []) {
            if (p.para_type === 1) {
                for (const n of ((p.text || {}).nodes) || []) {
                    text += ((n.word || {}).words) || ((n.rich || {}).text) || '';
                }
            } else if (p.para_type === 2 && !pic) {
                pic = firstDynamicPic((p.pic || {}).pics);
            }
        }
        const clean = (s) => String(s || '').replace(/\u200b/g, '').trim();
        return { title: clean(title) || clean(text) || '动态', owner: owner || '未知作者', pic };
    }

    /**
     * 调 opus/detail（免登录，依赖页面带 buvid3 cookie）
     */
    function fetchOpusDynamic(id) {
        return new Promise((resolve) => {
            GM_xmlhttpRequest({
                method: 'GET',
                url: `https://api.bilibili.com/x/polymer/web-dynamic/v1/opus/detail?id=${encodeURIComponent(id)}&timezone_offset=-480`,
                onload: function (resp) {
                    try {
                        const d = JSON.parse(resp.responseText);
                        const item = d && d.code === 0 && d.data && d.data.item;
                        resolve(item ? parseDynamicOpus(item) : null);
                    } catch (e) {
                        console.error('解析 opus/detail 失败:', e);
                        resolve(null);
                    }
                },
                onerror: function (err) {
                    console.error('请求 opus/detail 失败:', err);
                    resolve(null);
                }
            });
        });
    }

    /**
     * 获取动态信息：先通用 detail（带登录态，覆盖视频/转发等全部类型），失败回退 opus/detail
     */
    function fetchDynamicInfo(id) {
        return new Promise((resolve) => {
            let done = false;
            const finish = (v) => { if (!done) { done = true; resolve(v); } };
            try {
                fetch(`https://api.bilibili.com/x/polymer/web-dynamic/v1/detail?id=${encodeURIComponent(id)}&timezone_offset=-480&features=itemOpusStyle`, { credentials: 'include' })
                    .then((r) => r.json())
                    .then((d) => {
                        if (d && d.code === 0 && d.data && d.data.item) return finish(parseDynamicGeneric(d.data.item));
                        return fetchOpusDynamic(id).then(finish);
                    })
                    .catch(() => fetchOpusDynamic(id).then(finish));
            } catch (e) {
                fetchOpusDynamic(id).then(finish);
            }
        });
    }

    /**
     * 分享一条动态：富文本（正文/作者/真短链/配图）写剪贴板
     */
    async function shareDynamic(id) {
        let info = null;
        try {
            info = await fetchDynamicInfo(id);
        } catch (e) {
            console.warn('[Bilibili 富文本分享] 动态详情获取失败:', e);
        }
        let shortLink = await generateShortUrl(id, 'dynamic');
        if (shortLink) {
            shortLink = applyShortDomain(shortLink);
        } else {
            console.warn('[Bilibili 富文本分享] 动态短链生成接口失败，回退为 opus 网页链接');
            shortLink = `https://www.bilibili.com/opus/${id}`;
        }
        let html;
        if (info) {
            const t = escapeHtml(info.title);
            const o = escapeHtml(info.owner);
            const parts = [`「${t}」——${o}`, `<a href="${shortLink}">${shortLink}</a>`];
            if (info.pic) parts.push(`<img src="${escapeHtml(info.pic)}" alt="${t}">`);
            html = parts.join('<br>');
        } else {
            html = `「动态」<br><a href="${shortLink}">${shortLink}</a>`;
        }
        GM_setClipboard(html, 'html');
        showNotification(info ? '动态信息已复制到剪贴板（HTML 格式）' : '动态详情获取失败，仅复制了短链');
    }

    // ----- 空间页：点击动态卡片「转发」图标触发分享 -----
    // 卡片 DOM 里的 opus 链接可直出 ID；没有时用页面已拉过的 feed/space 响应按正文匹配 id_str
    const spaceFeedItems = [];
    let spaceFeedOffset = '';
    let spaceFeedDone = false;

    function dynamicItemTexts(it) {
        const out = [];
        const add = (s) => {
            const t = String(s || '').replace(/\s+/g, '');
            if (t.length >= 4) out.push(t);
        };
        const collect = (d) => {
            add((d.desc || {}).text);
            const major = d.major || {};
            add(major.opus && major.opus.title);
            add(major.opus && major.opus.summary && major.opus.summary.text);
            add(major.archive && major.archive.title);
            add(major.article && major.article.title);
        };
        collect(((it.modules || {}).module_dynamic) || {});
        if (it.orig) collect(((it.orig.modules || {}).module_dynamic) || {});
        return out;
    }

    async function loadSpaceFeedPage() {
        if (spaceFeedDone) return;
        const midMatch = location.pathname.match(/^\/(\d+)/);
        if (!midMatch) { spaceFeedDone = true; return; }
        // 列表接口带 cookie 不验 wbi，可自带 itemOpusStyle 拿到 opus 正文/标题
        const url = `https://api.bilibili.com/x/polymer/web-dynamic/v1/feed/space?host_mid=${midMatch[1]}&offset=${encodeURIComponent(spaceFeedOffset)}&timezone_offset=-480&platform=web&features=itemOpusStyle`;
        const r = await fetch(url, { credentials: 'include' });
        const d = await r.json();
        if (!d || d.code !== 0) { spaceFeedDone = true; return; }
        const data = d.data || {};
        for (const it of data.items || []) spaceFeedItems.push(it);
        spaceFeedOffset = data.offset || '';
        if (!spaceFeedOffset || data.has_more === false) spaceFeedDone = true;
    }

    function findInSpaceFeed(card) {
        const cardText = (card.innerText || '').replace(/\s+/g, '');
        let best = null;
        let bestLen = 0;
        for (const it of spaceFeedItems) {
            if (!it.id_str) continue;
            for (const t of dynamicItemTexts(it)) {
                const probe = cardText.includes(t) ? t : (t.length > 20 && cardText.includes(t.slice(0, 20)) ? t.slice(0, 20) : '');
                if (probe && probe.length > bestLen) {
                    best = it.id_str;
                    bestLen = probe.length;
                }
            }
        }
        return best;
    }

    async function resolveCardDynamicId(card) {
        const byUrl = card.outerHTML.match(/bilibili\.com\/opus\/(\d{15,20})/);
        if (byUrl) return byUrl[1];
        try {
            for (let page = 0; page < 5; page++) {
                const hit = findInSpaceFeed(card);
                if (hit) return hit;
                if (spaceFeedDone) break;
                await loadSpaceFeedPage();
            }
            return findInSpaceFeed(card);
        } catch (e) {
            console.warn('[Bilibili 富文本分享] 读取空间动态列表失败:', e);
            return findInSpaceFeed(card);
        }
    }

    document.addEventListener('click', (e) => {
        const target = e.target;
        if (!target || !target.closest) return;
        const fw = target.closest('.bili-dyn-action.forward');
        if (!fw) return;
        const card = fw.closest('.bili-dyn-item');
        if (!card) return;
        setTimeout(async () => {
            try {
                const id = await resolveCardDynamicId(card);
                if (!id) {
                    console.warn('[Bilibili 富文本分享] 未能在动态卡片中解析出动态 ID');
                    return;
                }
                await shareDynamic(id);
            } catch (err) {
                console.error('分享动态失败:', err);
                showNotification('动态分享失败: ' + err.message);
            }
        }, 500);
    }, true);

    // ----- 页面内分享按钮增强：附加延迟触发，保留原功能 -----
    // ponytail: 按页面类型匹配不同分享按钮，新增页面类型只需加选择器
    const SHARE_BTN_SELECTORS = [
        '.video-share-wrap.video-toolbar-left-item',                // 普通视频页 /video/*
        '.video-toolbar-content_item.video-toolbar-hover.share',    // 活动页 /festival/*
        '#share-container-id.share'                                 // 番剧/电影/电视剧 /bangumi/play/*
    ];

    function initShareButton() {
        for (const sel of SHARE_BTN_SELECTORS) {
            const shareBtn = document.querySelector(sel);
            if (shareBtn && !shareBtn.hasAttribute('data-custom-share-attached')) {
                shareBtn.setAttribute('data-custom-share-attached', 'true');
                shareBtn.addEventListener('click', function () {
                    // 延迟执行，让 B 站默认分享逻辑先完成
                    setTimeout(() => {
                        doShare();
                    }, 500);
                });
            }
        }
    }

    // 使用 MutationObserver 处理动态加载的分享按钮
    const observer = new MutationObserver(() => {
        initShareButton();
    });
    observer.observe(document.body, { childList: true, subtree: true });

    // 立即尝试一次
    initShareButton();
})();
