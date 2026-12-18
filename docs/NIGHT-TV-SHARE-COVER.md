# Night TV 分享缩略图

`https://nightbar.net/studio/` 使用 `web/public/static/share-icon.jpg`。Vite 将它复制到 `web/dist/static/share-icon.jpg`；公开图片地址为 `https://nightbar.net/studio/static/share-icon.jpg`，不能省略 `/studio/`。这张图用于链接分享，不是页面横幅或浏览器图标。

在 `web/index.html` 维护 `wechat-share-img`、`image_src`、`og:image` 和其他分享标签。`web/src/seo/useDocumentMeta.ts` 在 React 加载、切换语言或路由后沿用 HTML 声明的分享图片，不能将其覆盖为域名根目录下的默认图。

更换封面时，构建后先验证公开图片返回 `200 image/jpeg`，再核对初始 HTML 与 React 加载后的 `og:image` 和 `og:image:secure_url` 都指向该地址；最后在真实微信内打开页面，用“分享到朋友圈”核对链接卡片。浏览器测试只能确认网站提供了正确图片，不能代替微信端验收。
