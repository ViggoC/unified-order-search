# 统一订单查询扩展 (Unified Order Search Extension)

![统一订单查询扩展效果图](docs/popup-preview.png)

## 描述

这是一个浏览器扩展插件，用于在浏览器中快速、统一地搜索来自多个电商平台的历史订单。

目前已支持:
- 淘宝 (Taobao) - 通过 API 调用和数据解析
- 京东 (JD.com) - 通过 HTML 页面抓取和解析

## 项目结构

```
/
├─── icons/               # 存放扩展的图标文件
│   ├─── icon16.png
│   ├─── icon48.png
│   └─── icon128.png
├─── platforms/           # 各个平台具体实现的核心目录
│   ├─── taobao.js        # 淘宝平台的搜索实现 (API 调用)
│   └─── jd.js            # 京东平台的搜索实现 (HTML 抓取)
├─── manifest.json        # 扩展的配置文件，定义了所有权限、脚本和基本信息
├─── md5.js               # 提供了签名所需的 MD5 算法函数
├─── popup.html           # 扩展弹窗的 HTML 结构
└─── popup.js             # 扩展弹窗的核心逻辑，负责UI交互和调用各平台
```

## 技术架构

- **UI 与逻辑分离**: `popup.js` 作为主控制器，负责接收用户输入、调用平台模块并展示结果。具体的平台实现则被隔离在 `platforms/` 目录中。
- **模块化设计**: 每个电商平台都是一个独立的模块 (例如 `platforms/taobao.js`)。这种设计使得添加新平台或修改现有平台变得非常容易，不会影响到其他代码。
- **签名处理**: `md5.js` 提供了淘宝 API 所需的 MD5 签名算法。
- **数据解析**:
    - 淘宝：直接调用其 H5 API，解析返回的 JSON 数据。
    - 京东：抓取订单页面的 HTML，并通过正则表达式解析提取数据。
- **统一展示**: 结果统一按时间倒序排列，并显示商品缩略图、标题、价格和链接。

## 如何安装

### Chrome

1. 下载本项目代码，并解压到本地文件夹。
2. 打开 Chrome，在地址栏输入 `chrome://extensions`。
3. 打开右上角的 **开发者模式**。
4. 点击 **加载已解压的扩展程序**。
5. 选择解压后的项目文件夹。
6. 固定工具栏里的扩展图标，点击后输入关键词查询订单。

### Microsoft Edge

1. 下载本项目代码，并解压到本地文件夹。
2. 打开 Edge，在地址栏输入 `edge://extensions`。
3. 打开左侧或右侧的 **开发人员模式**。
4. 点击 **加载解压缩的扩展**。
5. 选择解压后的项目文件夹。

## 使用说明

- 使用前请先在浏览器中登录淘宝、京东。
- 淘宝偶尔需要先打开一次淘宝官网，让浏览器刷新登录状态。
- 查询结果只在本机浏览器中展示，扩展不会上传订单数据。
- 普通用户不需要打开开发工具区。

## 开发模式

开发模式用于发现电商平台的订单接口，不面向普通用户。

打开方式：

```text
chrome-extension://你的扩展ID/popup.html?dev=1
```

开发模式会显示“发现接口”面板，可按平台记录脱敏后的候选请求摘要。

## 如何添加新平台

得益于当前的模块化设计，添加一个新平台（例如：拼多多）非常简单：

1.  在 `platforms/` 文件夹下创建一个新的 `pinduoduo.js` 文件。
2.  在该文件中，仿照 `taobao.js` 或 `jd.js` 的格式，创建一个包含 `name` 和 `search` 方法的对象。`search` 方法接收一个 `keyword` 参数，并应返回一个包含订单结果的数组。

    ```javascript
    const pinduoduoPlatform = (() => {
        async function search(keyword) {
            // 1. 在这里实现获取拼多多 Cookie 的逻辑 (如果需要)
            // 2. 实现调用拼多多订单搜索 API 或抓取网页的逻辑
            // 3. 解析返回结果并将其格式化为标准对象数组 (包含 platform, title, price, date, link, thumbnail)
            console.log(`正在查询拼多多... (需要实现)`);
            return [{ platform: '拼多多', title: `拼多多查询待实现: ${keyword}`, price: 'N/A', date: 'N/A', link: '#', thumbnail: '' }];
        }

        return {
            name: '拼多多',
            search: search
        };
    })();
    ```

3.  打开 `popup.html`，在 `popup.js` 之前引入新的脚本文件：

    ```html
    <script src="platforms/jd.js"></script>
    <script src="platforms/pinduoduo.js"></script> <!-- 新增此行 -->
    <script src="popup.js"></script>
    ```

4.  打开 `popup.js`，将新的平台对象添加到 `allPlatforms` 数组中：

    ```javascript
    const allPlatforms = [taobaoPlatform, jdPlatform, pinduoduoPlatform]; // 新增 pinduoduoPlatform
    ```

完成以上步骤后，新的平台就会被自动包含在统一搜索的范围内。
