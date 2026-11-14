importScripts('platforms/pinduoduo.js');

const DISCOVERY_CONFIG_KEY = 'discoveryConfig';
const DISCOVERY_LOGS_KEY = 'discoveryLogs';
const DISCOVERY_MAX_LOGS = 80;

const DISCOVERY_PLATFORMS = [
    {
        id: 'jd',
        name: '京东',
        urlPatterns: ['*://order.jd.com/*', '*://api.m.jd.com/*'],
        summarize: summarizeJdRequest
    },
    {
        id: 'taobao',
        name: '淘宝',
        urlPatterns: [
            '*://h5api.m.taobao.com/*',
            '*://buyertrade.taobao.com/*',
            '*://trade.taobao.com/*'
        ],
        summarize: summarizeTaobaoRequest
    }
];

const DISCOVERY_URL_PATTERNS = DISCOVERY_PLATFORMS.flatMap(platform => platform.urlPatterns);

// Remove diagnostics from releases that persisted search data on disk.
chrome.runtime.onInstalled.addListener(() => chrome.storage.local.remove([
    DISCOVERY_CONFIG_KEY, DISCOVERY_LOGS_KEY, 'jdDiscoveryConfig', 'jdDiscoveryLogs'
]));

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const popupUrl = chrome.runtime.getURL('popup.html');
    if (!message?.type || sender.url?.split(/[?#]/, 1)[0] !== popupUrl) {
        return false;
    }

    if (message.type === 'PDD_ORDER_SEARCH') {
        pinduoduoPlatform.searchInBackground(message.keyword).then(sendResponse, () => {
            sendResponse({ results: [], error: '无法读取拼多多搜索结果' });
        });
        return true;
    }

    const params = new URL(sender.url).searchParams;
    if (!['dev', 'discovery', 'jdDiscovery'].some(key => params.get(key) === '1')) {
        return false;
    }

    if (message.type === 'DISCOVERY_START' || message.type === 'JD_DISCOVERY_START') {
        startDiscovery(message.durationMinutes || 5, message.platformId || 'all').then(sendResponse);
        return true;
    }

    if (message.type === 'DISCOVERY_STOP' || message.type === 'JD_DISCOVERY_STOP') {
        stopDiscovery().then(sendResponse);
        return true;
    }

    if (message.type === 'DISCOVERY_GET' || message.type === 'JD_DISCOVERY_GET') {
        getDiscoveryState().then(sendResponse);
        return true;
    }

    if (message.type === 'DISCOVERY_CLEAR' || message.type === 'JD_DISCOVERY_CLEAR') {
        clearDiscoveryLogs().then(sendResponse);
        return true;
    }

    return false;
});

chrome.webRequest.onBeforeRequest.addListener(
    recordDiscoveryRequest,
    { urls: DISCOVERY_URL_PATTERNS }
);

async function startDiscovery(durationMinutes, platformId) {
    const expiresAt = Date.now() + durationMinutes * 60 * 1000;

    await chrome.storage.session.set({
        [DISCOVERY_CONFIG_KEY]: {
            enabled: true,
            expiresAt: expiresAt,
            platformId: platformId || 'all'
        },
        [DISCOVERY_LOGS_KEY]: []
    });

    return getDiscoveryState();
}

async function stopDiscovery() {
    await chrome.storage.session.set({
        [DISCOVERY_CONFIG_KEY]: {
            enabled: false,
            expiresAt: 0,
            platformId: 'all'
        }
    });

    return getDiscoveryState();
}

async function clearDiscoveryLogs() {
    await chrome.storage.session.set({
        [DISCOVERY_LOGS_KEY]: []
    });

    return getDiscoveryState();
}

async function getDiscoveryState() {
    const stored = await chrome.storage.session.get([DISCOVERY_CONFIG_KEY, DISCOVERY_LOGS_KEY]);
    const config = stored[DISCOVERY_CONFIG_KEY] || {};
    const enabled = Boolean(config.enabled && config.expiresAt > Date.now());

    return {
        enabled,
        expiresAt: enabled ? config.expiresAt : 0,
        platformId: config.platformId || 'all',
        platforms: getDiscoveryPlatformOptions(),
        logs: stored[DISCOVERY_LOGS_KEY] || []
    };
}

async function recordDiscoveryRequest(details) {
    const state = await getDiscoveryState();
    if (!state.enabled) {
        return;
    }

    const requestSummary = summarizeDiscoveryRequest(details.url, state.platformId);
    if (!requestSummary) {
        return;
    }
    const logEntry = {
        ...requestSummary,
        method: details.method,
        type: details.type,
        time: new Date(details.timeStamp || Date.now()).toISOString()
    };

    const nextLogs = dedupeLogs([logEntry].concat(state.logs)).slice(0, DISCOVERY_MAX_LOGS);

    await chrome.storage.session.set({
        [DISCOVERY_LOGS_KEY]: nextLogs
    });
}

function getDiscoveryPlatformOptions() {
    return DISCOVERY_PLATFORMS.map(platform => ({
        id: platform.id,
        name: platform.name
    }));
}

function summarizeDiscoveryRequest(url, selectedPlatformId) {
    let parsed;
    try {
        parsed = new URL(url);
    } catch {
        return null;
    }
    if (!['https:', 'http:'].includes(parsed.protocol) || parsed.port) {
        return null;
    }

    for (const platform of DISCOVERY_PLATFORMS) {
        if (selectedPlatformId !== 'all' && platform.id !== selectedPlatformId) {
            continue;
        }
        const endpoint = platform.summarize(parsed);
        if (endpoint) {
            return {
                platform: platform.name,
                platformId: platform.id,
                url: parsed.origin + endpoint.path,
                label: endpoint.label || endpoint.path
            };
        }
    }
    return null;
}

function summarizeJdRequest(url) {
    if (url.hostname === 'order.jd.com') {
        if (/^\/center\/(?:search|list)\.action$/.test(url.pathname)) return { path: url.pathname };
        if (url.pathname.startsWith('/lazy/')) return { path: '/lazy/' };
    }
    if (url.hostname === 'api.m.jd.com' && /^\/api(?:\/|$)/.test(url.pathname)) {
        const functionId = url.searchParams.get('functionId') || '';
        const label = /^[a-z][a-z0-9_]{0,63}$/i.test(functionId) ? functionId : '';
        return { path: '/api', label };
    }
}

function summarizeTaobaoRequest(url) {
    if (url.hostname === 'h5api.m.taobao.com' && url.pathname.startsWith('/h5/')) {
        const endpoint = url.pathname.match(/^\/h5\/(mtop(?:\.[a-z][a-z0-9_]{0,63}){1,8})\/(\d{1,3}\.\d{1,3})\/?$/i);
        return endpoint ? { path: `/h5/${endpoint[1]}/${endpoint[2]}/`, label: endpoint[1] } : { path: '/h5/' };
    }
    if (url.hostname === 'buyertrade.taobao.com' || url.hostname === 'trade.taobao.com') {
        return { path: '/', label: url.hostname };
    }
}

function dedupeLogs(logs) {
    const seen = new Set();

    return logs.filter(log => {
        const key = `${log.platformId || ''} ${log.method} ${log.label || ''} ${log.url}`;

        if (seen.has(key)) {
            return false;
        }

        seen.add(key);
        return true;
    });
}
