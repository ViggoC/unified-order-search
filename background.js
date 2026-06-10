const DISCOVERY_CONFIG_KEY = 'discoveryConfig';
const DISCOVERY_LOGS_KEY = 'discoveryLogs';
const LEGACY_JD_DISCOVERY_CONFIG_KEY = 'jdDiscoveryConfig';
const LEGACY_JD_DISCOVERY_LOGS_KEY = 'jdDiscoveryLogs';
const DISCOVERY_MAX_LOGS = 80;

const DISCOVERY_PLATFORMS = [
    {
        id: 'jd',
        name: '京东',
        urlPatterns: [
            '*://*.jd.com/*',
            '*://api.m.jd.com/*'
        ],
        interestingPatterns: [
            /order\.jd\.com\/center\/(?:search|list)\.action/i,
            /order\.jd\.com\/lazy\//i,
            /api\.m\.jd\.com\/api/i
        ],
        safeQueryKeys: ['functionId', 'appid', 'client', 'clientVersion', 'loginType'],
        pageQueryKeys: ['keyword'],
        summarizeApiRequest: summarizeJdApiRequest
    },
    {
        id: 'taobao',
        name: '淘宝',
        urlPatterns: [
            '*://*.taobao.com/*',
            '*://h5api.m.taobao.com/*'
        ],
        interestingPatterns: [
            /h5api\.m\.taobao\.com\/h5\//i,
            /buyertrade\.taobao\.com/i,
            /trade\.taobao\.com/i
        ],
        safeQueryKeys: ['api', 'appKey', 'v', 'type', 'dataType', 'ecode', 'needLogin'],
        pageQueryKeys: ['keyword', 'q'],
        summarizeApiRequest: summarizeGenericApiRequest
    }
];

const DISCOVERY_URL_PATTERNS = Array.from(new Set(
    DISCOVERY_PLATFORMS.flatMap(platform => platform.urlPatterns)
));

chrome.runtime.onInstalled.addListener(() => {
    chrome.storage.local.set({
        [DISCOVERY_CONFIG_KEY]: {
            enabled: false,
            expiresAt: 0,
            platformId: 'all'
        },
        [DISCOVERY_LOGS_KEY]: []
    });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || !message.type) {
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
    (details) => {
        recordDiscoveryRequest(details);
    },
    { urls: DISCOVERY_URL_PATTERNS },
    ['requestBody']
);

async function startDiscovery(durationMinutes, platformId) {
    const expiresAt = Date.now() + durationMinutes * 60 * 1000;

    await chrome.storage.local.set({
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
    await chrome.storage.local.set({
        [DISCOVERY_CONFIG_KEY]: {
            enabled: false,
            expiresAt: 0,
            platformId: 'all'
        }
    });

    return getDiscoveryState();
}

async function clearDiscoveryLogs() {
    await chrome.storage.local.set({
        [DISCOVERY_LOGS_KEY]: []
    });

    return getDiscoveryState();
}

async function getDiscoveryState() {
    const stored = await chrome.storage.local.get([
        DISCOVERY_CONFIG_KEY,
        DISCOVERY_LOGS_KEY,
        LEGACY_JD_DISCOVERY_CONFIG_KEY,
        LEGACY_JD_DISCOVERY_LOGS_KEY
    ]);
    const legacyConfig = stored[LEGACY_JD_DISCOVERY_CONFIG_KEY];
    const config = stored[DISCOVERY_CONFIG_KEY] || (legacyConfig ? {
        enabled: legacyConfig.enabled,
        expiresAt: legacyConfig.expiresAt,
        platformId: 'jd'
    } : { enabled: false, expiresAt: 0, platformId: 'all' });
    const logs = stored[DISCOVERY_LOGS_KEY] || stored[LEGACY_JD_DISCOVERY_LOGS_KEY] || [];

    if (config.enabled && config.expiresAt <= Date.now()) {
        await stopDiscovery();
        return {
            enabled: false,
            expiresAt: 0,
            platformId: config.platformId || 'all',
            platforms: getDiscoveryPlatformOptions(),
            logs: logs
        };
    }

    return {
        enabled: Boolean(config.enabled),
        expiresAt: config.expiresAt || 0,
        platformId: config.platformId || 'all',
        platforms: getDiscoveryPlatformOptions(),
        logs: logs
    };
}

async function recordDiscoveryRequest(details) {
    const state = await getDiscoveryState();
    const platform = getMatchingPlatform(details.url, state.platformId);

    if (!state.enabled || !platform) {
        return;
    }

    const requestSummary = summarizeDiscoveryRequest(platform, details.url, details);
    const logEntry = {
        platform: platform.name,
        platformId: platform.id,
        url: requestSummary.url,
        label: requestSummary.label,
        summary: requestSummary.summary,
        method: details.method,
        type: details.type,
        time: new Date(details.timeStamp || Date.now()).toISOString()
    };

    const nextLogs = dedupeLogs([logEntry].concat(state.logs)).slice(0, DISCOVERY_MAX_LOGS);

    await chrome.storage.local.set({
        [DISCOVERY_LOGS_KEY]: nextLogs
    });
}

function getMatchingPlatform(url, selectedPlatformId) {
    return DISCOVERY_PLATFORMS.find(platform => {
        if (selectedPlatformId && selectedPlatformId !== 'all' && platform.id !== selectedPlatformId) {
            return false;
        }

        return platform.interestingPatterns.some(pattern => pattern.test(url));
    });
}

function getDiscoveryPlatformOptions() {
    return DISCOVERY_PLATFORMS.map(platform => ({
        id: platform.id,
        name: platform.name
    }));
}

function summarizeDiscoveryRequest(platform, url, details) {
    try {
        const parsedUrl = new URL(url);
        parsedUrl.hash = '';

        return platform.summarizeApiRequest(platform, parsedUrl, details);
    } catch (error) {
        return {
            url: url.split('#')[0],
            label: 'unknown',
            summary: ''
        };
    }
}

function summarizeJdApiRequest(platform, parsedUrl, details) {
    if (parsedUrl.hostname !== 'api.m.jd.com') {
        return summarizePageRequest(platform, parsedUrl);
    }

    const bodyParams = getSafeRequestBodyParams(details && details.requestBody);
    const functionId = parsedUrl.searchParams.get('functionId') || bodyParams.functionId || 'unknown';
    const appid = parsedUrl.searchParams.get('appid') || bodyParams.appid || '';
    const safeParams = buildSafeQueryParams(parsedUrl, platform.safeQueryKeys, bodyParams);

    return {
        url: `${parsedUrl.origin}${parsedUrl.pathname}${safeParams ? `?${safeParams}` : ''}`,
        label: appid ? `${functionId} · ${appid}` : functionId,
        summary: summarizeApiBody(parsedUrl.searchParams.get('body') || bodyParams.body || bodyParams.__bodyKeys)
    };
}

function summarizeGenericApiRequest(platform, parsedUrl, details) {
    const bodyParams = getSafeRequestBodyParams(details && details.requestBody);
    const apiName = parsedUrl.searchParams.get('api') || bodyParams.api || parsedUrl.pathname;
    const safeParams = buildSafeQueryParams(parsedUrl, platform.safeQueryKeys, bodyParams);

    return {
        url: `${parsedUrl.origin}${parsedUrl.pathname}${safeParams ? `?${safeParams}` : ''}`,
        label: apiName,
        summary: summarizeApiBody(parsedUrl.searchParams.get('data') || parsedUrl.searchParams.get('body') || bodyParams.data || bodyParams.body || bodyParams.__bodyKeys)
    };
}

function summarizePageRequest(platform, parsedUrl) {
    const safeParams = buildSafeQueryParams(parsedUrl, platform.pageQueryKeys || [], {});
    return {
        url: `${parsedUrl.origin}${parsedUrl.pathname}${safeParams ? `?${safeParams}` : ''}`,
        label: parsedUrl.pathname,
        summary: ''
    };
}

function buildSafeQueryParams(parsedUrl, safeKeys, fallbackParams) {
    const safeParams = new URLSearchParams();

    safeKeys.forEach(name => {
        const value = parsedUrl.searchParams.get(name) || fallbackParams[name];
        if (value) {
            safeParams.set(name, value);
        }
    });

    return safeParams.toString();
}

function summarizeApiBody(bodyText) {
    if (!bodyText) {
        return '';
    }

    if (Array.isArray(bodyText)) {
        return bodyText.length > 0 ? `body fields: ${bodyText.join(', ')}` : 'body';
    }

    try {
        const parsedBody = JSON.parse(bodyText);
        const parts = Object.keys(parsedBody).map(key => {
            const count = countDelimitedValues(parsedBody[key]);
            return count > 0 ? `${key}(${count})` : key;
        });

        return parts.length > 0 ? `body: ${parts.join(', ')}` : 'body';
    } catch (error) {
        return 'body';
    }
}

function getSafeRequestBodyParams(requestBody) {
    if (!requestBody || !requestBody.formData) {
        return {};
    }

    const params = {};

    ['functionId', 'appid', 'client', 'clientVersion', 'loginType', 'api', 'appKey', 'v', 'type', 'dataType', 'ecode', 'needLogin', 'data', 'body'].forEach(name => {
        if (requestBody.formData[name] && requestBody.formData[name][0]) {
            params[name] = requestBody.formData[name][0];
        }
    });

    params.__bodyKeys = Object.keys(requestBody.formData).filter(key => key !== 'body' && key !== 'data');
    return params;
}

function countDelimitedValues(value) {
    if (typeof value !== 'string') {
        return 0;
    }

    const trimmedValue = value.trim();

    if (!trimmedValue) {
        return 0;
    }

    if (trimmedValue.startsWith('[')) {
        try {
            const parsedArray = JSON.parse(trimmedValue);
            return Array.isArray(parsedArray) ? parsedArray.length : 0;
        } catch (error) {
            return 0;
        }
    }

    return trimmedValue
        .split(',')
        .map(item => item.trim())
        .filter(Boolean)
        .length;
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
