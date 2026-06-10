const taobaoPlatform = (() => {
    const TAOBAO_APP_KEY = '12574478';
    const TAOBAO_TOKEN_COOKIE_NAME = '_m_h5_tk';
    const TAOBAO_TOKEN_COOKIE_URLS = [
        'https://h5api.m.taobao.com/',
        'https://buyertrade.taobao.com/',
        'https://www.taobao.com/',
        'https://trade.taobao.com/'
    ];

    function getCookie(url, name) {
        return new Promise((resolve) => {
            chrome.cookies.get({ url: url, name: name }, (cookie) => {
                if (chrome.runtime.lastError) {
                    console.warn(`读取 ${url} 的 ${name} 失败:`, chrome.runtime.lastError.message);
                    resolve(null);
                    return;
                }

                resolve(cookie && cookie.value ? cookie.value : null);
            });
        });
    }

    async function getTaobaoTokenCookie() {
        for (const url of TAOBAO_TOKEN_COOKIE_URLS) {
            const cookieValue = await getCookie(url, TAOBAO_TOKEN_COOKIE_NAME);

            if (cookieValue) {
                return {
                    value: cookieValue,
                    sourceUrl: url
                };
            }
        }

        return null;
    }

    function calculateTaobaoSign(token, t, dataBody) {
        const sourceString = token + "&" + t + "&" + TAOBAO_APP_KEY + "&" + dataBody;
        return i_MD5_IMPLEMENTATION(sourceString);
    }

    function parseTaobaoTokenCookie(cookieValue) {
        const parts = String(cookieValue || '').split('_');
        return {
            token: parts[0] || '',
            expiresAt: Number(parts[1]) || 0
        };
    }

    function isTokenRefreshError(errorMessage) {
        return errorMessage.includes('FAIL_SYS_TOKEN_EXOIRED') ||
            errorMessage.includes('FAIL_SYS_TOKEN_EXPIRED') ||
            errorMessage.includes('FAIL_SYS_ILLEGAL_ACCESS');
    }

    function isLoginExpiredError(errorMessage) {
        return errorMessage.includes('FAIL_SYS_SESSION_EXPIRED') ||
            errorMessage.includes('SESSION_EXPIRED') ||
            errorMessage.includes('NEED_LOGIN') ||
            errorMessage.includes('令牌为空');
    }

    function buildTaobaoBody(keyword, page = 1) {
        const condition = {
            "directRouteToTm2Scene": "1",
            "wordType": "2",
            "wordTerm": keyword,
            "showText": keyword,
            "itemTitle": keyword
        };
        const dataObj = {
            "tabCode": "all",
            "page": page,
            "OrderType": "OrderSearch",
            "appName": "tborder",
            "appVersion": "3.0",
            "condition": JSON.stringify(condition),
            "__needlessClearProtocol__": true
        };
        const dataString = JSON.stringify(dataObj);
        return {
            bodyString: `data=${encodeURIComponent(dataString)}`,
            dataBodyJson: dataString
        };
    }

    function buildTaobaoApiUrl(t, sign) {
        return `https://h5api.m.taobao.com/h5/mtop.taobao.order.queryboughtlistv2/1.0/?jsv=2.7.2&appKey=${TAOBAO_APP_KEY}&t=${t}&sign=${sign}&v=1.0&ecode=1&timeout=8000&dataType=json&valueType=original&ttid=1%40tbwang_mac_1.0.0%23pc&needLogin=true&type=originaljson&isHttps=1&needRetry=true&api=mtop.taobao.order.queryboughtlistV2&__customTag__=boughtList_all_OrderSearch&preventFallback=true`;
    }

    async function bootstrapTaobaoToken(keyword) {
        const t = new Date().getTime().toString();
        const { bodyString, dataBodyJson } = buildTaobaoBody(keyword, 1);
        const sign = calculateTaobaoSign('', t, dataBodyJson);
        const apiUrl = buildTaobaoApiUrl(t, sign);

        try {
            await fetch(apiUrl, {
                method: "POST",
                headers: {
                    "accept": "application/json",
                    "content-type": "application/x-www-form-urlencoded"
                },
                body: bodyString,
                mode: "cors",
                credentials: "include"
            });
        } catch (error) {
            console.warn('淘宝 token 初始化请求失败:', error.message);
        }
    }

    async function search(keyword) {
        let tokenCookie = await getTaobaoTokenCookie();
        if (!tokenCookie) {
            await bootstrapTaobaoToken(keyword);
            tokenCookie = await getTaobaoTokenCookie();

            if (!tokenCookie) {
                return [{ platform: '淘宝', title: '淘宝状态需要刷新，请打开淘宝官网后重试', price: 'N/A', date: 'N/A', link: 'https://www.taobao.com/', thumbnail: '' }];
            }
        }

        const tokenInfo = parseTaobaoTokenCookie(tokenCookie.value);
        if (tokenInfo.expiresAt > 0 && tokenInfo.expiresAt <= Date.now()) {
            await bootstrapTaobaoToken(keyword);
            tokenCookie = await getTaobaoTokenCookie() || tokenCookie;
        }

        let response = await requestTaobaoOrders(keyword, tokenCookie);

        if (response.shouldRetryWithFreshToken) {
            const refreshedTokenCookie = await getTaobaoTokenCookie();

            if (refreshedTokenCookie && refreshedTokenCookie.value !== tokenCookie.value) {
                console.log(`淘宝 token 已刷新，重试查询: ${refreshedTokenCookie.sourceUrl}`);
                tokenCookie = refreshedTokenCookie;
                response = await requestTaobaoOrders(keyword, tokenCookie);
            } else {
                response = {
                    results: [{ platform: '淘宝', title: '淘宝 token 已过期，请打开淘宝官网刷新登录状态后重试', price: 'N/A', date: 'N/A', link: 'https://www.taobao.com/', thumbnail: '' }],
                    shouldRetryWithFreshToken: false
                };
            }
        }

        if (response.shouldRetryWithFreshToken) {
            return [{ platform: '淘宝', title: '淘宝 token 刷新失败，请打开淘宝官网刷新登录状态后重试', price: 'N/A', date: 'N/A', link: 'https://www.taobao.com/', thumbnail: '' }];
        }

        return response.results;
    }

    async function requestTaobaoOrders(keyword, tokenCookie) {
        const tokenInfo = parseTaobaoTokenCookie(tokenCookie.value);
        if (!tokenInfo.token) {
            return {
                results: [{ platform: '淘宝', title: '淘宝登录凭证异常，请重新登录淘宝官网', price: 'N/A', date: 'N/A', link: 'https://www.taobao.com/', thumbnail: '' }],
                shouldRetryWithFreshToken: false
            };
        }

        console.log(`淘宝签名 token 来源: ${tokenCookie.sourceUrl}${tokenInfo.expiresAt > 0 && tokenInfo.expiresAt <= Date.now() ? '，token 已过期' : ''}`);

        const token = tokenInfo.token;
        const t = new Date().getTime().toString();
        const { bodyString, dataBodyJson } = buildTaobaoBody(keyword, 1);
        const sign = calculateTaobaoSign(token, t, dataBodyJson);
        const apiUrl = buildTaobaoApiUrl(t, sign);

        try {
            const response = await fetch(apiUrl, {
                method: "POST",
                headers: {
                    "accept": "application/json",
                    "content-type": "application/x-www-form-urlencoded"
                },
                body: bodyString,
                mode: "cors",
                credentials: "include"
            });
            const data = await response.json();

            if (data.ret && data.ret[0].startsWith('SUCCESS')) {
                if (data.data && data.data.hierarchy && data.data.hierarchy.structure && data.data.hierarchy.structure.orderContainer) {
                    const dataObject = data.data.data;
                    const orderKeys = data.data.hierarchy.structure.orderContainer;
                    const allResults = [];
                    for (const key of orderKeys) {
                        if (key.startsWith('shopOrderContainer_')) {
                            const orderId = key.substring('shopOrderContainer_'.length);
                            let itemInfo = null;
                            for (const dataKey in dataObject) {
                                if (dataKey.startsWith(`orderItemInfo_${orderId}_`)) {
                                    itemInfo = dataObject[dataKey];
                                    break;
                                }
                            }
                            const shopInfo = dataObject[`shopInfo_${orderId}`];
                            const paymentInfo = dataObject[`orderPayment_${orderId}`];
                            if (itemInfo && shopInfo && paymentInfo) {
                                allResults.push({
                                    platform: '淘宝',
                                    title: itemInfo.fields.item.title || '无商品标题',
                                    price: (itemInfo.fields.item.priceInfo && itemInfo.fields.item.priceInfo.actualTotalFee ? itemInfo.fields.item.priceInfo.actualTotalFee.replace('￥', '') : '') || 'N/A',
                                    date: shopInfo.fields.createTime,
                                    link: shopInfo.fields.orderDetailUrl ? 'https:' + shopInfo.fields.orderDetailUrl : '#',
                                    thumbnail: (itemInfo.fields.item.pic && (itemInfo.fields.item.pic.startsWith('//') ? 'https:' + itemInfo.fields.item.pic : itemInfo.fields.item.pic)) || ''
                                });
                            }
                        }
                    }
                    return {
                        results: allResults,
                        shouldRetryWithFreshToken: false
                    };
                } else {
                    return {
                        results: [],
                        shouldRetryWithFreshToken: false
                    };
                }
            } else {
                const errorMessage = data.ret ? data.ret[0] : '未知错误';
                let userFriendlyMessage = `查询失败: ${errorMessage}`;

                if (isTokenRefreshError(errorMessage)) {
                    userFriendlyMessage = '淘宝 token 已过期，正在尝试刷新';
                } else if (isLoginExpiredError(errorMessage)) {
                    userFriendlyMessage = '淘宝登录会话过期，请重新登录';
                }

                return {
                    results: [{ platform: '淘宝', title: userFriendlyMessage, price: 'N/A', date: 'N/A', link: 'https://www.taobao.com/', thumbnail: '' }],
                    shouldRetryWithFreshToken: isTokenRefreshError(errorMessage)
                };
            }
        } catch (error) {
            return {
                results: [{ platform: '淘宝', title: `请求异常: ${error.message}`, price: 'N/A', date: 'N/A', link: '#' }],
                shouldRetryWithFreshToken: false
            };
        }
    }

    return {
        name: '淘宝',
        search: search
    };
})();
