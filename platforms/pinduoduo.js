const pinduoduoPlatform = (() => {
    const origins = [
        'https://mobile.yangkeduo.com',
        'https://mobile.pinduoduo.com'
    ];
    const searchPath = '/transac_orders_search_results.html';
    const timeoutMs = 18000;
    const orderDateFormat = new Intl.DateTimeFormat('sv-SE', {
        dateStyle: 'short', timeStyle: 'medium', timeZone: 'Asia/Shanghai'
    });

    // Chrome serializes this function when injecting it into the search tab.
    function readSearchResults(expectedUrl, allowedOrigins) {
        const page = new URL(location.href);
        const expected = new URL(expectedUrl);
        if (!allowedOrigins.includes(page.origin) || page.pathname !== expected.pathname ||
            page.searchParams.get('keyWord') !== expected.searchParams.get('keyWord')) {
            return null;
        }

        if (/^(?:拼多多\s*)?登录$/.test(document.title.trim())) {
            return { state: 'login' };
        }

        const content = document.querySelector('.order-search-results-content');
        if (!content) {
            return null;
        }

        const visible = element => element.getClientRects().length > 0 &&
            !element.closest('[aria-hidden="true"]') && getComputedStyle(element).visibility === 'visible';
        const findVisible = (root, selector) => [...root.querySelectorAll(selector)].filter(visible);
        const readText = element => (element?.innerText || '').replace(/\s+/g, ' ').trim();
        // ponytail: use the rendered card's order model and fall back to visible fields if it changes.
        const readCardOrder = (title, list) => {
            const key = Object.keys(title).find(name => /^__react(?:InternalInstance|Fiber)\$/.test(name));
            if (!key) return null;

            for (let node = title[key], depth = 0; node && node.stateNode !== list && depth < 20; node = node.return, depth++) {
                const props = node.memoizedProps;
                const order = props?.list ?? props?.data;
                if (typeof order?.orderSn === 'string' && order.orderSn) {
                    return order;
                }
            }
            return null;
        };
        const cards = findVisible(content, '.react-base-list-wrapper > .react-base-list > *');
        const results = [];

        for (const card of cards) {
            const titleElements = findVisible(card, '[data-test="商品名称"]');
            const titles = titleElements.map(readText).filter(Boolean);
            if (titles.length === 0) {
                continue;
            }
            // The two classes are the displayed totals on regular and combined order cards.
            const amount = readText(findVisible(card, '.pdcOje4N, .nv6Q5zOW')[0]).replace(/[¥￥,\s]/g, '');
            const thumbnail = findVisible(card, '[data-test="商品图片"] img')[0];
            const orderLink = findVisible(card, 'a[href*="order.html?"][href*="order_sn="]')[0];
            const order = readCardOrder(titleElements[0], card.parentElement);

            results.push({
                title: titles.join(' / '),
                price: /^\d+(\.\d{1,2})?$/.test(amount) ? amount : '',
                date: readText(findVisible(card, '[data-test="下单时间"]')[0]),
                orderTime: ['number', 'string'].includes(typeof order?.orderTime) ? order.orderTime : '',
                orderSn: order?.orderSn || '',
                combined: Number(order?.type) === 2,
                detailUrl: typeof order?.orderLinkUrl === 'string' ? order.orderLinkUrl : '',
                link: orderLink?.getAttribute('href') || '',
                thumbnail: thumbnail?.currentSrc || thumbnail?.getAttribute('src') || ''
            });
        }

        const markers = findVisible(content, '.loading-text, .aFgE4Jv5').map(readText);
        const empty = markers.includes('您还没有相关的订单');
        if (!results.length && (cards.length || !empty)) {
            return null;
        }

        return { state: 'ready', results, complete: empty || markers.includes('您已经没有更多的订单了') };
    }

    function formatOrderTime(value) {
        const digits = String(value ?? '');
        if (!/^[1-9]\d{9}(?:\d{3})?$/.test(digits)) return '';
        return orderDateFormat.format(Number(digits) * (digits.length === 10 ? 1000 : 1));
    }

    function normalizeSearchOrder(order, page) {
        const parseUrl = value => {
            try {
                return typeof value === 'string' && value ? new URL(value, page) : null;
            } catch {
                return null;
            }
        };
        const orderNumberPattern = /^[\w-]{1,80}$/;
        const detailLink = value => {
            const url = parseUrl(value);
            if (!url || !origins.includes(url.origin)) return '';
            const key = url.pathname === '/transac_combine_order.html' ? 'parent_order_sn' : 'order_sn';
            if (key === 'order_sn' && url.pathname !== '/order.html' && url.pathname !== '/transac/order.html') return '';
            const orderNumber = url.searchParams.get(key);
            return orderNumber && orderNumberPattern.test(orderNumber) ?
                `${url.origin}${url.pathname}?${new URLSearchParams({ [key]: orderNumber })}` : '';
        };
        const detailPath = order.combined ? '/transac_combine_order.html' : '/order.html';
        const detailKey = order.combined ? 'parent_order_sn' : 'order_sn';
        const modelLink = typeof order.orderSn === 'string' && orderNumberPattern.test(order.orderSn) ?
            `${page.origin}${detailPath}?${new URLSearchParams({ [detailKey]: order.orderSn })}` : '';
        const image = parseUrl(order.thumbnail);
        const trustedImage = image?.protocol === 'https:' &&
            /(^|\.)(pddpic\.com|yangkeduo\.com|pinduoduo\.com)$/.test(image.hostname);

        return {
            platform: '拼多多',
            title: order.title,
            price: order.price,
            date: order.date || formatOrderTime(order.orderTime),
            link: detailLink(order.detailUrl) || modelLink || detailLink(order.link),
            thumbnail: trustedImage ? image.origin + image.pathname : ''
        };
    }

    async function waitForResults(tabId, url, deadline) {
        const keyword = new URL(url).searchParams.get('keyWord');
        while (Date.now() < deadline) {
            const tab = await chrome.tabs.get(tabId);
            if (tab.status === 'complete' && tab.url?.startsWith('https://')) {
                const page = new URL(tab.url);
                if (origins.includes(page.origin) && /^\/login(?:_[a-z_]+)?\.html$/i.test(page.pathname)) {
                    return { state: 'login' };
                }
                if (!origins.includes(page.origin) || page.pathname !== searchPath ||
                    page.searchParams.get('keyWord') !== keyword) {
                    return { state: 'redirected' };
                }

                const [{ result } = {}] = await chrome.scripting.executeScript({
                    target: { tabId },
                    world: 'MAIN',
                    func: readSearchResults,
                    args: [url, origins]
                });
                if (result?.state === 'login') return result;
                if (result?.state === 'ready' && Array.isArray(result.results)) {
                    return {
                        state: 'ready',
                        complete: Boolean(result.complete),
                        results: result.results.filter(order => typeof order?.title === 'string' && order.title)
                            .map(order => normalizeSearchOrder(order, page))
                    };
                }
            }
            await new Promise(resolve => setTimeout(resolve, 250));
        }
        return { state: 'timeout' };
    }

    async function readTemporaryTab(url, deadline) {
        let tab;
        let timer;
        try {
            tab = await chrome.tabs.create({ url, active: false });
            return await Promise.race([
                waitForResults(tab.id, url, deadline),
                new Promise(resolve => {
                    timer = setTimeout(resolve, Math.max(0, deadline - Date.now()), { state: 'timeout' });
                })
            ]);
        } catch {
            return { state: 'unavailable' };
        } finally {
            clearTimeout(timer);
            if (tab?.id !== undefined) await chrome.tabs.remove(tab.id).catch(() => {});
        }
    }

    async function searchInBackground(keyword) {
        if (typeof keyword !== 'string' || !keyword.trim() || keyword.length > 256) {
            return { results: [], error: '拼多多查询关键词无效' };
        }

        const params = new URLSearchParams({ keyWord: keyword.trim(), type: 'search' });
        const searchUrl = origin => `${origin}${searchPath}?${params}`;
        const deadline = Date.now() + timeoutMs;
        let link = searchUrl(origins[0]);
        let outcome = await readTemporaryTab(link, deadline);
        if (outcome.state === 'login' && Date.now() < deadline) {
            const alternateLink = searchUrl(origins[1]);
            const alternate = await readTemporaryTab(alternateLink, deadline);
            if (alternate.state === 'ready') {
                link = alternateLink;
                outcome = alternate;
            }
        }

        if (outcome.state === 'ready') {
            // ponytail: show the first batch; the site can display subsequent pages.
            return outcome.complete ? { results: outcome.results } : {
                results: outcome.results,
                notice: '仅显示首批结果',
                link,
                actionText: '在拼多多查看'
            };
        }

        const errors = {
            login: '请登录拼多多后重试',
            redirected: '请在拼多多完成登录或验证后重试',
            timeout: '拼多多搜索页加载超时',
            unavailable: '无法读取拼多多搜索页'
        };
        return { results: [], error: errors[outcome.state], link, actionText: '打开搜索页' };
    }

    async function search(keyword) {
        try {
            const response = await chrome.runtime.sendMessage({ type: 'PDD_ORDER_SEARCH', keyword });
            if (response) return response;
        } catch {
            // A reloaded or unavailable service worker can close the message channel.
        }
        return { results: [], error: '请重新加载扩展后重试' };
    }

    return { name: '拼多多', search, searchInBackground };
})();
