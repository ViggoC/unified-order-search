const jdPlatform = (() => {
    function normalizeText(value) {
        return (value || '').replace(/\s+/g, ' ').trim();
    }

    function normalizeJdUrl(value) {
        if (!value) {
            return '';
        }

        if (value.startsWith('//')) {
            return 'https:' + value;
        }

        if (value.startsWith('/')) {
            return 'https://order.jd.com' + value;
        }

        if (/^https?:\/\//i.test(value)) {
            return value;
        }

        return 'https://' + value;
    }

    function extractPriceFromText(text) {
        const normalizedText = normalizeText(text).replace(/,/g, '');
        const match = normalizedText.match(/(?:¥|￥|&yen;)\s*([0-9]+(?:\.[0-9]{1,2})?)/i) ||
            normalizedText.match(/\b([0-9]+(?:\.[0-9]{1,2})?)\b/);

        return match ? match[1] : '';
    }

    function extractPriceFromElement(element) {
        if (!element) {
            return '';
        }

        const priceElement = element.querySelector('.amount span, .amount em, .amount strong, .amount');
        const price = extractPriceFromText(priceElement ? priceElement.textContent : '');

        if (price) {
            return price;
        }

        const amountCell = Array.from(element.querySelectorAll('td')).find(td => td.querySelector('.amount'));
        return extractPriceFromText(amountCell ? amountCell.textContent : '');
    }

    function parseJdOrdersWithDom(html) {
        if (typeof DOMParser === 'undefined') {
            return null;
        }

        const doc = new DOMParser().parseFromString(html, 'text/html');
        const orderBodies = Array.from(doc.querySelectorAll('tbody[id^="tb-"]'));

        return orderBodies.map(orderBody => {
            const dateElement = orderBody.querySelector('.dealtime');
            const titleLink = orderBody.querySelector('.p-name a[title], .a-link[title], .p-name a');
            const orderLink = orderBody.querySelector('a[name="orderIdLinks"]');
            const thumbnailImage = orderBody.querySelector('img[data-lazy-img], img[src]');
            const thumbnail = thumbnailImage ? (thumbnailImage.getAttribute('data-lazy-img') || thumbnailImage.getAttribute('src')) : '';

            return {
                platform: '京东',
                title: titleLink ? normalizeText(titleLink.getAttribute('title') || titleLink.textContent) : '无商品标题',
                price: extractPriceFromElement(orderBody) || 'N/A',
                date: dateElement ? normalizeText(dateElement.getAttribute('title') || dateElement.textContent) : 'N/A',
                link: orderLink ? normalizeJdUrl(orderLink.getAttribute('href')) : '#',
                thumbnail: normalizeJdUrl(thumbnail)
            };
        }).filter(item => item.title !== '无商品标题' || item.price !== 'N/A');
    }

    function parseJdOrdersWithRegex(html) {
        const results = [];
        const orderBlockRegex = /<tbody id="tb-(\d+)"[\s\S]*?(?=<tbody id="tb-|\s*<\/table>)/g;

        let match;
        while ((match = orderBlockRegex.exec(html)) !== null) {
            const orderContent = match[0];
            const dateMatch = orderContent.match(/<span class="dealtime"[^>]*title="([^"]*)"/);
            const itemTitleMatch = orderContent.match(/<div class="p-name">[\s\S]*?<a href="([^"]*)"[\s\S]*?title="([^"]*)"/) ||
                orderContent.match(/<a[^>]*class="[^"]*a-link[^"]*"[^>]*title="([^"]*)"/);
            const orderLinkMatch = orderContent.match(/<a name=['"]orderIdLinks['"][^>]*href=['"]([^'"]*)/);
            const thumbnailMatch = orderContent.match(/<img[^>]*(?:data-lazy-img|src)="([^"]*)"/);
            const amountMatch = orderContent.match(/<div[^>]*class="[^"]*\bamount\b[^"]*"[^>]*>([\s\S]*?)<\/div>/);
            const title = itemTitleMatch ? normalizeText(itemTitleMatch[2] || itemTitleMatch[1]) : '无商品标题';

            results.push({
                platform: '京东',
                title: title,
                price: extractPriceFromText(amountMatch ? amountMatch[1].replace(/<[^>]+>/g, ' ') : '') || 'N/A',
                date: dateMatch ? normalizeText(dateMatch[1]) : 'N/A',
                link: orderLinkMatch ? normalizeJdUrl(orderLinkMatch[1]) : '#',
                thumbnail: thumbnailMatch ? normalizeJdUrl(thumbnailMatch[1]) : ''
            });
        }

        return results;
    }

    function parseJdOrders(html) {
        const domResults = parseJdOrdersWithDom(html);
        return domResults || parseJdOrdersWithRegex(html);
    }

    function scrapeActiveJdOrderPage(keyword) {
        function normalizeTextInPage(value) {
            return (value || '').replace(/\s+/g, ' ').trim();
        }

        function normalizeUrlInPage(value) {
            if (!value) {
                return '';
            }

            if (value.startsWith('//')) {
                return 'https:' + value;
            }

            if (value.startsWith('/')) {
                return window.location.origin + value;
            }

            if (/^https?:\/\//i.test(value)) {
                return value;
            }

            return new URL(value, window.location.href).href;
        }

        function extractPriceInPage(text) {
            const normalizedText = normalizeTextInPage(text).replace(/,/g, '');
            const match = normalizedText.match(/(?:¥|￥)\s*([0-9]+(?:\.[0-9]{1,2})?)/) ||
                normalizedText.match(/\b([0-9]+(?:\.[0-9]{1,2})?)\b/);

            return match ? match[1] : '';
        }

        const normalizedKeyword = normalizeTextInPage(keyword).toLowerCase();
        const orderBodies = Array.from(document.querySelectorAll('tbody[id^="tb-"]'));

        return orderBodies.map(orderBody => {
            const dateElement = orderBody.querySelector('.dealtime');
            const titleLink = orderBody.querySelector('.p-name a[title], .a-link[title], .p-name a');
            const orderLink = orderBody.querySelector('a[name="orderIdLinks"]');
            const thumbnailImage = orderBody.querySelector('img[data-lazy-img], img[src]');
            const priceElement = orderBody.querySelector('.amount span, .amount em, .amount strong, .amount');
            const thumbnail = thumbnailImage ? (thumbnailImage.getAttribute('data-lazy-img') || thumbnailImage.getAttribute('src')) : '';
            const title = titleLink ? normalizeTextInPage(titleLink.getAttribute('title') || titleLink.textContent) : '无商品标题';

            return {
                platform: '京东',
                title: title,
                price: extractPriceInPage(priceElement ? priceElement.textContent : '') || 'N/A',
                date: dateElement ? normalizeTextInPage(dateElement.getAttribute('title') || dateElement.textContent) : 'N/A',
                link: orderLink ? normalizeUrlInPage(orderLink.getAttribute('href')) : '#',
                thumbnail: normalizeUrlInPage(thumbnail)
            };
        }).filter(item => {
            if (item.title === '无商品标题' && item.price === 'N/A') {
                return false;
            }

            return !normalizedKeyword || item.title.toLowerCase().includes(normalizedKeyword);
        });
    }

    function getActiveTab() {
        return new Promise((resolve) => {
            if (!chrome.tabs || !chrome.tabs.query) {
                resolve(null);
                return;
            }

            chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
                if (chrome.runtime.lastError) {
                    console.warn("获取当前标签失败:", chrome.runtime.lastError.message);
                    resolve(null);
                    return;
                }

                resolve(tabs && tabs.length > 0 ? tabs[0] : null);
            });
        });
    }

    async function searchActiveJdOrderPage(keyword) {
        if (!chrome.scripting || !chrome.scripting.executeScript) {
            return [];
        }

        const activeTab = await getActiveTab();

        if (!activeTab || !activeTab.id || !activeTab.url || !/https?:\/\/([^/]+\.)?jd\.com\//i.test(activeTab.url)) {
            return [];
        }

        try {
            const injectedResults = await chrome.scripting.executeScript({
                target: { tabId: activeTab.id },
                func: scrapeActiveJdOrderPage,
                args: [keyword]
            });

            const pageResults = injectedResults && injectedResults[0] && Array.isArray(injectedResults[0].result)
                ? injectedResults[0].result
                : [];

            if (pageResults.length > 0) {
                console.log(`从当前京东订单页读取到 ${pageResults.length} 条结果`);
            }

            return pageResults;
        } catch (error) {
            console.warn("读取当前京东订单页失败:", error);
            return [];
        }
    }

    async function search(keyword) {
        console.log(`正在查询京东: ${keyword}`);
        const url = `https://order.jd.com/center/search.action?keyword=${encodeURIComponent(keyword)}`;

        try {
            const response = await fetch(url, {
                headers: {
                    "accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7",
                    "accept-language": "zh-CN,zh;q=0.9",
                    "sec-fetch-dest": "document",
                    "sec-fetch-mode": "navigate",
                    "sec-fetch-site": "same-origin",
                    "sec-fetch-user": "?1",
                    "upgrade-insecure-requests": "1"
                },
                referrer: "https://order.jd.com/center/list.action",
                method: "GET",
                mode: "cors",
                credentials: "include"
            });

            // 检查是否重定向到登录页
            if (response.url.includes('passport.jd.com')) {
                return [{ platform: '京东', title: '请登录京东官网', price: 'N/A', date: 'N/A', link: 'https://passport.jd.com/new/login.aspx', thumbnail: '' }];
            }

            const html = await response.text();
            const parsedResults = parseJdOrders(html);

            if (parsedResults.length > 0) {
                return parsedResults;
            }

            return await searchActiveJdOrderPage(keyword);

        } catch (error) {
            console.error("请求京东 API 失败:", error);
            const fallbackResults = await searchActiveJdOrderPage(keyword);

            if (fallbackResults.length > 0) {
                return fallbackResults;
            }

            return [{ platform: '京东', title: `请求异常: ${error.message}`, price: 'N/A', date: 'N/A', link: '#' }];
        }
    }

    return {
        name: '京东',
        search: search,
        parseOrders: parseJdOrders
    };
})();
