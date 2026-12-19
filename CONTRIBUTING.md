# 参与激光派对开发

[简体中文](README.md) · [繁體中文](README.zh-TW.md) · [English](README.en.md) · [日本語](README.ja.md) · [Русский](README.ru.md)

先按 README 在本机开房，用两个标签页分别扮演主机和操作员。这样可以区分纯规则、界面和中继的问题。

| 修改范围 | 入口与回归检查 |
| --- | --- |
| 图案、碰撞、计分 | 从 [规则内核](web/logic/) 和 [单元测试](test/) 入手。改动费用或冷却时核对 [主机常量](web/logic/constants.mjs) 和 [手机目录](phone/js/patterns.js)。保留触发问题的图案编号、难度和随机种子。 |
| 主机与操作员 | 跟踪 [手机协议](phone/js/protocol.js)、[中继路由](relay/ws.go) 和 [主机控制器](web/js/main.js)。检查意图发出后主机反馈、手机冷却和计分板是否一致。 |
| 连接与席位 | 对照 [中继协议](relay/README.md)、[房间状态](relay/hub.go) 和 [安全回归测试](relay/security_test.go)。覆盖断线重连、操作员交接、重启后房间失效。 |
| 文字与音效 | 对照 [主机文案](web/logic/strings.mjs) 和 [手机文案](phone/js/i18n.js) 检查中英文。新增素材请更新[素材来源](assets/ASSET_CREDITS.md)或[音频清单](web/audio/CREDITS.json)和[音频说明](docs/AUDIO_CREDITS.md)。 |

## 构建与检查

从根目录运行，使用 Go 1.27.4+ 和 Node.js 20+。竞态检查需要支持 Go race detector 的平台和工具链。

```sh
(cd relay && go build -o bin/laser-party-relay .)
npm test
(cd relay && gofmt -l *.go && go vet ./... && go test ./... && go test -race ./...)
node scripts/fairness-matrix.mjs --seeds=20
node scripts/fairness-matrix.mjs --seeds=3 --deep=3 --hands
git diff --check
```

启动 `./relay/bin/laser-party-relay`，在本机主机网址下分别打开以下路径。QA 参数会自动建房，请避免反复刷新触发建房限流。

| 路径 | 观察点 |
| --- | --- |
| `/?qa=1&qaStage=lobby` | 大厅显示房间码。用手机页加入后检查名单。 |
| `/?qa=1&qaStage=round&qaPattern=P16` | 自动开始回合，请求 P16，检查预警与激活阶段。 |
| `/?qa=1&qaStage=summary` | 短回合后进入总结卡，对照手机分数。 |

QA 模式下可从控制台调用 `window.__lp` 的 `start()`、`confirm()`、`setPattern(id)`、`pause()`、`resume()`、`forceEnd()`，通过 `app` 查看控制器。桌面测试无法确认真机透视、输入跟踪和帧率。

## 提交 PR

说明复现步骤、预期行为、实际变化、运行过的检查和未覆盖的设备。涉及界面时可附前后截图，请遮住房间码、配对码、二维码、带令牌的网址和玩家信息。文档改动请核对五种语言中的入口、命令和相对链接。

项目与中继分别采用 [MIT](LICENSE) 和 [MIT](relay/LICENSE)，另见[中继依赖许可](relay/THIRD_PARTY_LICENSES.md)。
