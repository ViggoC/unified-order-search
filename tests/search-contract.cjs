const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

function loadPlatform(name, globals) {
    const file = require.resolve(`../platforms/${name}.js`);
    const source = readFileSync(file, 'utf8');
    return runInNewContext(`${source}\n${name}Platform`, { chrome: {}, ...globals }, { filename: file });
}

test('Taobao returns orders and login errors separately, including after a retry', async () => {
    let token = 'demoFirst';
    let response = {
        ret: ['SUCCESS'],
        data: {
            hierarchy: { structure: { orderContainer: ['shopOrderContainer_DEMO'] } },
            data: {
                orderItemInfo_DEMO_1: { fields: { item: { title: '不怕失败的咖啡配方书', priceInfo: { actualTotalFee: '￥36.00' } } } },
                shopInfo_DEMO: { fields: { createTime: '2026-01-02 13:00:00' } },
                orderPayment_DEMO: {}
            }
        }
    };
    const platform = loadPlatform('taobao', {
        chrome: { runtime: {}, cookies: { get: (_request, callback) => callback(token && { value: token }) } },
        i_MD5_IMPLEMENTATION: () => 'demo',
        fetch: async () => ({ json: async () => {
            if (token === 'demoFirst') {
                token = 'demoRefreshed';
                return { ret: ['FAIL_SYS_TOKEN_EXPIRED'] };
            }
            return response;
        } })
    });

    const found = await platform.search('咖啡');
    assert.equal(found.results.length, 1);
    assert.equal(found.results[0].title, '不怕失败的咖啡配方书');
    assert.equal(found.results[0].price, '36.00');
    assert.equal(found.error, undefined);

    response = { ret: ['FAIL_SYS_SESSION_EXPIRED'] };
    const expired = await platform.search('咖啡');
    assert.equal(expired.results.length, 0);
    assert.match(expired.error, /重新登录/);
    assert.equal(expired.link, 'https://www.taobao.com/');

    token = '';
    const missing = await platform.search('咖啡');
    assert.equal(missing.results.length, 0);
    assert.equal(missing.actionText, '打开淘宝');
});

test('JD distinguishes matching orders, no results and a login redirect', async () => {
    let url = 'https://order.jd.com/center/search.action';
    let html = `<table><tbody id="tb-1000"><tr><td>
        <span class="dealtime" title="2026-01-02 13:00:00"></span>
        <div class="p-name"><a href="#" title="咖啡杯"></a></div>
        <div class="amount"><span>¥36.00</span></div>
    </td></tr></tbody></table>`;
    const platform = loadPlatform('jd', { fetch: async () => ({ url, text: async () => html }) });

    const found = await platform.search('咖啡');
    assert.equal(found.results.length, 1);
    assert.equal(found.results[0].title, '咖啡杯');
    assert.equal(found.results[0].price, '36.00');

    html = '<table></table>';
    const empty = await platform.search('咖啡');
    assert.equal(empty.results.length, 0);
    assert.equal(empty.error, undefined);

    url = 'https://passport.jd.com/new/login.aspx';
    const login = await platform.search('咖啡');
    assert.equal(login.results.length, 0);
    assert.match(login.error, /请登录/);
    assert.equal(login.link, url);
});
