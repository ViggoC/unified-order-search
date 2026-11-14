console.log("popup.js started.");

let latestSearchId = 0;

const platformMeta = {
    '淘宝': {
        color: '#FF5000',
        loginLink: 'https://www.taobao.com/'
    },
    '京东': {
        color: '#E4393C',
        loginLink: 'https://passport.jd.com/new/login.aspx'
    },
    '拼多多': {
        color: '#BB252C'
    }
};

// ====================================================================
// 初始化 & 事件监听
// ====================================================================

document.addEventListener('DOMContentLoaded', () => {
    const searchInput = document.getElementById('searchInput');
    const searchButton = document.getElementById('searchButton');

    searchInput.addEventListener('keyup', function (event) {
        if (event.key === 'Enter') {
            runSearchFromInput();
        }
    });

    searchButton.addEventListener('click', runSearchFromInput);

    initDiscoveryPanel();
});

// ====================================================================
// 统一搜索和结果展示
// ====================================================================

// 定义所有支持的平台
const allPlatforms = [taobaoPlatform, jdPlatform, pinduoduoPlatform];

function runSearchFromInput() {
    if (document.getElementById('searchButton').disabled) {
        return;
    }

    const keyword = document.getElementById('searchInput').value.trim();

    if (keyword) {
        unifiedSearch(keyword);
    } else {
        setStatus('请输入订单关键字');
    }
}

async function unifiedSearch(keyword) {
    const searchId = ++latestSearchId;

    // 获取选中的平台
    const selectedPlatformNames = Array.from(document.querySelectorAll('.platform-checkbox:checked'))
                                        .map(checkbox => checkbox.value);

    const platformsToQuery = allPlatforms.filter(platform => selectedPlatformNames.includes(platform.name));

    if (platformsToQuery.length === 0) {
        setStatus('请至少选择一个平台进行查询');
        renderPlatformStatuses([]);
        displayResults([]);
        return;
    }

    setSearchingState(true);
    setStatus(`正在查询${platformsToQuery.map(platform => platform.name).join('、')}...`);
    renderPlatformStatuses(platformsToQuery.map(platform => ({
        platform: platform.name,
        message: '查询中...'
    })));
    displayLoading();

    // 并行发起所有选定平台的查询
    const platformResults = await Promise.allSettled(platformsToQuery.map(async platform => platform.search(keyword)));

    if (searchId !== latestSearchId) {
        return;
    }

    setSearchingState(false);

    const platformSummaries = platformResults.map((result, index) => {
        const platformName = platformsToQuery[index].name;

        if (result.status === 'rejected') {
            return {
                platform: platformName,
                results: [],
                error: `查询失败，请稍后重试: ${result.reason && result.reason.message ? result.reason.message : '未知错误'}`
            };
        }

        const results = result.value;
        if (!Array.isArray(results)) {
            const { results: orders, ...status } = results || {};
            return { ...status, results: Array.isArray(orders) ? orders : [], platform: platformName };
        }

        const failureResults = results.filter(isFailureResult);
        const successfulResults = results.filter(item => !isFailureResult(item));

        return {
            platform: platformName,
            results: successfulResults,
            error: failureResults.length > 0 ? failureResults[0].title : ''
        };
    });

    // 将所有结果合并到一个数组中
    const allResults = platformSummaries.flatMap(summary => summary.results);

    // 按照日期倒序排序
    allResults.sort((a, b) => {
        return parseOrderDate(b.date) - parseOrderDate(a.date); // 倒序
    });

    renderSearchSummary(allResults, platformSummaries);
    renderPlatformStatuses(platformSummaries.filter(summary => summary.error || summary.notice).map(summary => ({
        platform: summary.platform,
        message: summary.error ? buildPlatformMessage(summary) : summary.notice,
        error: summary.error,
        link: summary.link || getPlatformLink(summary),
        actionText: summary.actionText || getPlatformActionText(summary)
    })));
    displayResults(allResults);
}

function displayResults(results) {
    const resultsDiv = document.getElementById('results');

    if (results.length === 0) {
        resultsDiv.replaceChildren();
        return;
    }

    const successHtml = results.map(item => {
        const thumbnail = normalizeUrl(item.thumbnail, item.platform, 'image');
        const link = normalizeUrl(item.link, item.platform, 'link');
        const title = escapeHtml(item.title || '无商品标题');
        const price = item.price && item.price !== 'N/A' ? `¥${escapeHtml(item.price)}` : '';
        const date = item.date && item.date !== 'N/A' ? escapeHtml(item.date) : '';

        return `
        <div class="order-item">
            ${thumbnail ? `<img src="${escapeHtml(thumbnail)}" class="order-thumbnail" alt="" referrerpolicy="no-referrer">` : '<div class="order-thumbnail placeholder">无图</div>'}
            <div class="order-details">
                ${link ?
                    `<a class="order-title" href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">${title}</a>` :
                    `<span class="order-title">${title}</span>`}
                <div class="order-meta">
                    <span class="platform" style="color:${getPlatformColor(item.platform)};">${escapeHtml(item.platform)}</span>
                    ${price ? `<span class="order-price">${price}</span>` : ''}
                    ${date ? `<span class="order-date">${date}</span>` : ''}
                </div>
            </div>
        </div>
    `;
    }).join('');

    resultsDiv.innerHTML = successHtml;
    attachImageFallbacks(resultsDiv);
}

function displayLoading() {
    document.getElementById('results').innerHTML = '<div class="empty-results">正在查询中...</div>';
}

function setStatus(message) {
    document.getElementById('status').textContent = message;
}

function setSearchingState(isSearching) {
    const platformSelection = document.getElementById('platformSelection');
    const platformCheckboxes = document.querySelectorAll('.platform-checkbox');
    const searchButton = document.getElementById('searchButton');

    platformSelection.classList.toggle('is-disabled', isSearching);
    platformCheckboxes.forEach(checkbox => {
        checkbox.disabled = isSearching;
    });
    searchButton.disabled = isSearching;
}

function renderSearchSummary(results, platformSummaries) {
    const failedCount = platformSummaries.filter(summary => summary.error).length;
    const platformCounts = platformSummaries
        .filter(summary => summary.results.length > 0)
        .map(summary => `${summary.platform} ${summary.results.length}`);

    if (results.length === 0) {
        const partial = platformSummaries.some(summary => summary.notice);
        const emptyText = partial ? '已加载的订单中未找到匹配' : '未找到相关订单';
        const status = failedCount ? [`${failedCount} 个平台查询失败`] : [];
        if (failedCount < platformSummaries.length) status.push(emptyText);
        setStatus(status.join('，'));
        return;
    }

    const failureText = failedCount > 0 ? `，${failedCount} 个平台查询失败` : '';
    const countText = platformCounts.length > 0 ? ` · ${platformCounts.join(' · ')}` : '';
    setStatus(`共 ${results.length} 条${countText}${failureText}`);
}

function renderPlatformStatuses(statuses) {
    const platformStatusDiv = document.getElementById('platformStatus');

    if (statuses.length === 0) {
        platformStatusDiv.style.display = 'none';
        platformStatusDiv.innerHTML = '';
        return;
    }

    platformStatusDiv.style.display = 'block';
    const statusHtml = statuses.map(status => {
        const className = status.error ? 'platform-status-item error' : 'platform-status-item';
        const linkText = status.actionText || '打开登录页';
        const link = normalizeUrl(status.link, status.platform, 'link');
        const linkHtml = link ? ` <a href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">${escapeHtml(linkText)}</a>` : '';
        return `<div class="${className}"><strong>${escapeHtml(status.platform)}</strong><span>${escapeHtml(status.message)}</span>${linkHtml}</div>`;
    }).join('');

    platformStatusDiv.innerHTML = `<div class="platform-status-list">${statusHtml}</div>`;
}

function buildPlatformMessage(summary) {
    if (summary.error) {
        return normalizeErrorMessage(summary.error);
    }

    if (summary.results.length === 0) {
        return '未找到订单';
    }

    return `找到 ${summary.results.length} 条`;
}

function getPlatformLink(summary) {
    if (!summary.error || (!summary.error.includes('登录') && !summary.error.includes('打开淘宝'))) {
        return '';
    }

    return platformMeta[summary.platform] ? platformMeta[summary.platform].loginLink : '';
}

function getPlatformActionText(summary) {
    if (!summary.error) {
        return '';
    }

    if (summary.platform === '淘宝' && (summary.error.includes('刷新') || summary.error.includes('打开淘宝'))) {
        return '打开淘宝';
    }

    return '打开登录页';
}

function normalizeErrorMessage(message) {
    if (message.includes('请登录')) {
        return message.includes('后重试') ? message : `${message}后重试`;
    }

    if (message.includes('登录会话过期')) {
        return message;
    }

    if (message.includes('请求异常') || message.includes('Failed to fetch') || message.includes('查询失败')) {
        return '查询失败，请稍后重试';
    }

    return message;
}

function isFailureResult(item) {
    if (!item || !item.title) {
        return false;
    }

    return item.title.includes('失败') ||
        item.title.includes('待实现') ||
        item.title.includes('请登录') ||
        item.title.includes('刷新登录状态') ||
        item.title.includes('状态需要刷新') ||
        item.title.includes('会话过期') ||
        item.title.includes('请求异常');
}

function parseOrderDate(date) {
    const timestamp = new Date(date).getTime();
    return Number.isNaN(timestamp) ? 0 : timestamp;
}

function getPlatformColor(platform) {
    return platformMeta[platform] ? platformMeta[platform].color : '#555';
}

function normalizeUrl(value, platform, type) {
    let url = typeof value === 'string' ? value.trim() : '';
    if (!url || url === '#') {
        return '';
    }

    if (url.startsWith('//')) {
        url = `https:${url}`;
    } else if (/^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(url)) {
        url = `https://${url}`;
    }

    try {
        const parsed = new URL(url, getPlatformBaseUrl(platform, type));
        if (parsed.protocol === 'http:') parsed.protocol = 'https:';
        return parsed.protocol === 'https:' && !parsed.username && !parsed.password ? parsed.href : '';
    } catch {
        return '';
    }
}

function getPlatformBaseUrl(platform, type) {
    if (platform === '京东') {
        return 'https://order.jd.com/';
    }

    if (platform === '淘宝') {
        return type === 'image' ? 'https://img.alicdn.com/' : 'https://trade.taobao.com/';
    }
}

function attachImageFallbacks(container) {
    container.querySelectorAll('img.order-thumbnail').forEach(image => {
        const replaceBrokenImage = () => {
            const placeholder = document.createElement('div');
            placeholder.className = 'order-thumbnail placeholder';
            placeholder.textContent = '无图';
            image.replaceWith(placeholder);
        };

        image.addEventListener('error', replaceBrokenImage, { once: true });

        if (image.complete && image.naturalWidth === 0) {
            replaceBrokenImage();
        }
    });
}

function initDiscoveryPanel() {
    const panel = document.querySelector('.discovery-panel');
    const platformSelect = document.getElementById('discoveryPlatform');
    const toggleButton = document.getElementById('discoveryToggle');
    const clearButton = document.getElementById('discoveryClear');

    if (!panel || !platformSelect || !toggleButton || !clearButton) {
        return;
    }

    if (!isDiscoveryDevMode()) {
        panel.hidden = true;
        return;
    }

    panel.hidden = false;

    if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendMessage) {
        toggleButton.disabled = true;
        clearButton.disabled = true;
        platformSelect.disabled = true;
        renderDiscoveryState({
            enabled: false,
            expiresAt: 0,
            platformId: 'all',
            platforms: getFallbackDiscoveryPlatforms(),
            logs: []
        }, '扩展环境中可用');
        return;
    }

    toggleButton.addEventListener('click', async () => {
        const message = toggleButton.dataset.enabled === 'true' ?
            { type: 'DISCOVERY_STOP' } :
            { type: 'DISCOVERY_START', platformId: platformSelect.value || 'all' };
        const state = await sendDiscoveryMessage(message);
        renderDiscoveryState(state);
    });

    clearButton.addEventListener('click', async () => {
        const state = await sendDiscoveryMessage({ type: 'DISCOVERY_CLEAR' });
        renderDiscoveryState(state);
    });

    platformSelect.addEventListener('change', async () => {
        if (toggleButton.dataset.enabled === 'true') {
            const state = await sendDiscoveryMessage({ type: 'DISCOVERY_START', platformId: platformSelect.value || 'all' });
            renderDiscoveryState(state);
        }
    });

    refreshDiscoveryState();
}

function isDiscoveryDevMode() {
    const params = new URLSearchParams(window.location.search);

    return params.get('dev') === '1' ||
        params.get('discovery') === '1' ||
        params.get('jdDiscovery') === '1' ||
        window.location.protocol === 'http:' ||
        window.location.protocol === 'https:';
}

async function refreshDiscoveryState() {
    const state = await sendDiscoveryMessage({ type: 'DISCOVERY_GET' });
    renderDiscoveryState(state);
}

function sendDiscoveryMessage(message) {
    return new Promise((resolve) => {
        chrome.runtime.sendMessage(message, (response) => {
            if (chrome.runtime.lastError) {
                resolve({
                    enabled: false,
                    expiresAt: 0,
                    platformId: 'all',
                    platforms: [],
                    logs: [],
                    error: chrome.runtime.lastError.message
                });
                return;
            }

            resolve(response || {
                enabled: false,
                expiresAt: 0,
                platformId: 'all',
                platforms: [],
                logs: []
            });
        });
    });
}

function renderDiscoveryState(state, fallbackText) {
    const platformSelect = document.getElementById('discoveryPlatform');
    const toggleButton = document.getElementById('discoveryToggle');
    const statusElement = document.getElementById('discoveryStatus');
    const logsElement = document.getElementById('discoveryLogs');

    if (!platformSelect || !toggleButton || !statusElement || !logsElement) {
        return;
    }

    const logs = Array.isArray(state.logs) ? state.logs : [];
    renderDiscoveryPlatformOptions(platformSelect, state.platforms || [], state.platformId || 'all');
    toggleButton.dataset.enabled = state.enabled ? 'true' : 'false';
    toggleButton.textContent = state.enabled ? '停止发现' : '发现接口';
    platformSelect.disabled = Boolean(state.enabled);

    if (state.error) {
        statusElement.textContent = `发现不可用: ${state.error}`;
    } else if (fallbackText) {
        statusElement.textContent = fallbackText;
    } else if (state.enabled) {
        statusElement.textContent = `记录中，已发现 ${logs.length} 个候选`;
    } else {
        statusElement.textContent = logs.length > 0 ? `已发现 ${logs.length} 个候选` : '';
    }

    if (logs.length === 0) {
        logsElement.style.display = 'none';
        logsElement.innerHTML = '';
        return;
    }

    logsElement.style.display = 'block';
    logsElement.innerHTML = `<div class="discovery-log-list">${logs.map(log => `
        <div class="discovery-log-item">
            <div><span class="discovery-log-meta">${escapeHtml(log.platform || '接口')} · ${escapeHtml(log.method || 'GET')} ${escapeHtml(log.type || '')}</span>${escapeHtml(log.label || log.url || '')}</div>
            <div class="discovery-log-url">${escapeHtml(log.url || '')}</div>
        </div>
    `).join('')}</div>`;
}

function renderDiscoveryPlatformOptions(platformSelect, platforms, selectedPlatformId) {
    const currentValue = platformSelect.value || selectedPlatformId || 'all';
    const options = [{ id: 'all', name: '全部平台' }].concat(platforms);

    platformSelect.innerHTML = options.map(platform => {
        const selected = platform.id === (selectedPlatformId || currentValue) ? ' selected' : '';
        return `<option value="${escapeHtml(platform.id)}"${selected}>${escapeHtml(platform.name)}</option>`;
    }).join('');
}

function getFallbackDiscoveryPlatforms() {
    return [
        { id: 'jd', name: '京东' },
        { id: 'taobao', name: '淘宝' }
    ];
}

function escapeHtml(value) {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
