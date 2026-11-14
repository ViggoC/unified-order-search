const vipshopPlatform = (() => {
    const name = '唯品会';
    const orderListUrl = 'https://order.vip.com/order/orderlist';
    const listEndpoint = 'https://order.vip.com/order/getOrderListTab';
    const pageLimit = 5;
    const detailPath = /^\/order\/(?:orderdetail|detail|vieworder|orderinfo)(?:[/-]([\w-]{1,80}))?(?:\.html?)?\/?$/i;
    const loginError = '请登录唯品会或完成网页验证后重试';
    const readError = '无法读取唯品会订单';

    const cleanText = value => (value || '').replace(/\s+/g, ' ').trim();
    const searchText = value => cleanText(value).normalize('NFKC').toLowerCase();

    function parseHttpsUrl(value) {
        if (!value || value.startsWith('#')) return null;
        try {
            const url = new URL(value, orderListUrl);
            if (url.protocol === 'http:') url.protocol = 'https:';
            return url.protocol === 'https:' && !url.username && !url.password && !url.port ? url : null;
        } catch {
            return null;
        }
    }

    function readDetailLink(order) {
        for (const anchor of order.querySelectorAll('a[href]')) {
            const label = cleanText(anchor.textContent) || cleanText(anchor.title);
            if (!/^(?:订单详情|查看(?:订单)?详情)$/.test(label)) continue;
            const url = parseHttpsUrl(anchor.getAttribute('href'));
            const path = url?.pathname.match(detailPath);
            if (url?.hostname !== 'order.vip.com' || !path) continue;

            const orderParams = [...url.searchParams].filter(([key, value]) =>
                /^order_?(?:sn|id|no)$/i.test(key) && /^[\w-]{1,80}$/.test(value));
            if (!path[1] && orderParams.length === 0) continue;
            url.search = new URLSearchParams(orderParams).toString();
            url.hash = '';
            return url.href;
        }
        return '';
    }

    function readThumbnail(order) {
        for (const image of order.querySelectorAll('.order-bd img')) {
            const url = parseHttpsUrl(image.getAttribute('data-original') || image.getAttribute('data-src') || image.getAttribute('src'));
            if (url && /(^|\.)(?:vpimg[12]\.com|vipstatic\.com)$/.test(url.hostname)) {
                return url.origin + url.pathname;
            }
        }
        return '';
    }

    function readPage(html, keyword) {
        if (html.trimStart().startsWith('{')) {
            // The order endpoint reports an expired or missing session as JSON (HTTP 200).
            const { code } = JSON.parse(html);
            return { error: code === 120 ? loginError : readError };
        }

        // Parse in an inert template; never mount the site's order HTML in the popup.
        const template = document.createElement('template');
        template.innerHTML = html;
        const content = template.content;
        content.querySelectorAll('script, style, [hidden], [aria-hidden="true"]').forEach(node => node.remove());
        if (/唯品会网站登录|安全验证/.test(content.querySelector('title')?.textContent || '')) {
            return { error: loginError };
        }

        const results = [];
        const terms = searchText(keyword).split(' ');
        let hasOrders = false;
        for (const order of content.querySelectorAll('tbody[data-ordersn], .m-table tbody')) {
            const titles = [...order.querySelectorAll('.order-bd .name')]
                .map(item => cleanText(item.getAttribute('title') || item.textContent)).filter(Boolean);
            if (!titles.length) continue;
            hasOrders = true;
            const orderNo = searchText(order.getAttribute('data-ordersn'));
            if (!terms.every(term => orderNo.includes(term)) &&
                !titles.some(title => terms.every(term => searchText(title).includes(term)))) continue;

            const amount = cleanText(order.getAttribute('data-money')).replace(/[¥￥,\s]/g, '');
            const date = cleanText(order.querySelector('.order-gen-date')?.textContent).replace(/^下单时间[：:\s]*/, '');
            results.push({
                platform: name,
                title: titles.join(' / '),
                price: /^\d+(?:\.\d{1,2})?$/.test(amount) ? amount : '',
                date: /^\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2}(?::\d{2})?)?$/.test(date) ? date : '',
                link: readDetailLink(order),
                thumbnail: readThumbnail(order)
            });
        }

        const text = cleanText(content.textContent);
        if (!hasOrders && !/(?:没有(?:找到|查询到)?|未(?:查到|查询到|搜索到|找到)|暂无|无)(?:任何|相关的?|符合条件的|匹配的)*订单|还没有购买过商品/.test(text)) {
            return { error: readError };
        }
        return { results, pages: Number(text.match(/共\s*(\d+)\s*页/)?.[1]) || 1 };
    }

    async function search(keyword) {
        if (typeof keyword !== 'string' || !keyword.trim() || keyword.length > 256) {
            return { results: [], error: '唯品会查询关键词无效' };
        }
        const results = [];
        const action = { link: orderListUrl, actionText: '打开订单页' };
        const partial = () => ({ results, notice: '仅查询了部分订单', ...action });
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 12000);
        let page = 1;
        let pages = 1;
        const fail = error => page === 1 ? { results, error, ...action } : partial();

        try {
            // ponytail: stop after a few matching pages; the official order page can show more.
            for (; page <= Math.min(pages, pageLimit); page++) {
                const params = new URLSearchParams({ tabChannel: 'all', status: '0', searchKey: keyword.trim(), pageNo: page });
                const response = await fetch(`${listEndpoint}?${params}`, {
                    credentials: 'include',
                    cache: 'no-store',
                    redirect: 'manual',
                    headers: { 'X-Requested-With': 'XMLHttpRequest' },
                    signal: controller.signal
                });
                if (response.type === 'opaqueredirect' || response.status === 302 || [401, 403].includes(response.status)) {
                    return fail(loginError);
                }
                if (!response.ok) return fail(readError);

                const result = readPage(await response.text(), keyword);
                if (result.error) return fail(result.error);
                pages = Math.max(pages, result.pages);
                results.push(...result.results);
            }
            return page <= pages ? partial() : { results };
        } catch {
            return fail(controller.signal.aborted ? '唯品会订单查询超时' : readError);
        } finally {
            clearTimeout(timer);
        }
    }

    return { name, search };
})();
