const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const { test } = require('node:test');

test('discovery keeps only endpoint metadata in the current session', async () => {
    const popup = 'chrome-extension://demo/popup.html';
    const devPopup = { url: `${popup}?dev=1` };
    const legacy = { discoveryLogs: ['DEMO_PRIVATE'], jdDiscoveryLogs: ['DEMO_PRIVATE'], other: true };
    const session = {};
    let installed;
    let onMessage;
    let onRequest;
    const chrome = {
        runtime: {
            getURL: () => popup,
            onInstalled: { addListener: fn => { installed = fn; } },
            onMessage: { addListener: fn => { onMessage = fn; } }
        },
        storage: {
            local: { remove: async keys => keys.forEach(key => delete legacy[key]) },
            session: {
                get: async () => ({ ...session }),
                set: async data => Object.assign(session, data)
            }
        },
        webRequest: {
            onBeforeRequest: { addListener(fn, _filter, options) {
                assert.equal(options, undefined, 'Do not request access to POST bodies');
                onRequest = fn;
            } }
        }
    };
    runInNewContext(readFileSync(require.resolve('../background.js'), 'utf8'), {
        chrome, URL, importScripts: () => {}
    });

    const send = (type, extra = {}) => new Promise(resolve => {
        assert.equal(onMessage({ type, ...extra }, devPopup, resolve), true);
    });
    const record = (url, method = 'GET') => onRequest({ url, method, type: 'xmlhttprequest' });

    assert.equal(onMessage({ type: 'DISCOVERY_START' }, { url: popup }, () => {}), false);
    assert.equal(onMessage({ type: 'PDD_ORDER_SEARCH' }, { url: 'https://example.invalid/' }, () => {}), false);
    await installed();
    assert.deepEqual(legacy, { other: true });
    await record('https://order.jd.com/center/search.action?keyword=DEMO_PRIVATE');
    assert.equal((await send('DISCOVERY_GET')).logs.length, 0);

    await send('DISCOVERY_START');
    await record('https://order.jd.com/center/search.action?keyword=DEMO_PRIVATE#DEMO_PRIVATE');
    await record('https://order.jd.com/lazy/DEMO_PRIVATE?orderId=DEMO_PRIVATE');
    await record('https://api.m.jd.com/api?functionId=orderList&appid=DEMO_PRIVATE&body=DEMO_PRIVATE', 'POST');
    await record('https://h5api.m.taobao.com/h5/mtop.taobao.order.queryboughtlistv2/1.0/?sign=DEMO_PRIVATE', 'POST');
    await record('https://trade.taobao.com/detail/DEMO_PRIVATE?biz_order_id=DEMO_PRIVATE');
    await record('https://example.invalid/?redirect=https://order.jd.com/center/search.action');
    await record('not a URL?keyword=DEMO_PRIVATE');

    const { logs } = await send('DISCOVERY_GET');
    assert.equal(logs.length, 5);
    assert.equal(logs[2].label, 'orderList');
    assert.equal(logs[2].url, 'https://api.m.jd.com/api');
    assert.equal(logs[1].label, 'mtop.taobao.order.queryboughtlistv2');
    assert.doesNotMatch(JSON.stringify(session), /DEMO_PRIVATE|keyword|orderId|biz_order_id/);

    await send('DISCOVERY_STOP');
    await record('https://order.jd.com/center/list.action');
    assert.equal((await send('DISCOVERY_GET')).logs.length, 5);
    assert.equal((await send('DISCOVERY_CLEAR')).logs.length, 0);
});
