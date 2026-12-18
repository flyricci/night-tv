# Night TV

**Higgsfield 与 LibTV 的开源替代品 | 开源 AI 短剧、漫剧与无限画布视频工作站，为夜晚造工具。**

Night TV 是 [nexu-io/opentv](https://github.com/nexu-io/opentv) 的 fork，在上游开源画布工具的基础上，改成自己的风格与 UI，并加入适合夜生活场景的内容与模板方向。线上版本运行在 [nightbar.net/studio](https://nightbar.net/studio/)。

## 与上游的关系

- 本项目 forked from [nexu-io/opentv](https://github.com/nexu-io/opentv)（原名 opendesign-tv），代码采用 Apache-2.0 许可证。
- 仓库保留上游的 `LICENSE` 与 `NOTICE` 署名文件；上游模板、视频与提示词的版权归其原作者所有，不随代码开源。
- Night TV 的改动主要在 `night-tv` 分支：品牌与 VI、登录、子路径部署、移动端适配、分享设置，以及后续夜生活方向的内容改造。
- 上游功能文档、桌面端与完整使用说明见上游仓库：https://github.com/nexu-io/opentv

## 功能概览（基于上游）

- 无限画布：分镜、关键帧、视频与配音节点，单镜可独立重生成
- 模板参数模式与画布模式结合（≤6 镜模板可参数化填写）
- 自带 API key 接入模型服务商（BYOK），密钥只保存在服务端
- 访客可浏览演示，生成需登录（线上版）

> 说明：真实生成质量与各模型服务商的可用性以实际接入为准；本仓库不承诺上游宣传中的成本、收益或模板数量指标。

## 本地运行

需要 Node.js >= 22.19 与 FFmpeg / FFprobe。通用启动方式见上游 README 的 Quick Start；线上版为子路径 `/studio/` 部署，配置与上游默认不同。

## License

Apache-2.0，见 [LICENSE](LICENSE) 与 [NOTICE](NOTICE)。
