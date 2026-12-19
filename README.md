# 激光派对 Laser Party

简体中文 · [繁體中文](README.zh-TW.md) · [English](README.en.md) · [日本語](README.ja.md) · [Русский](README.ru.md)

一人戴头显，躲开前方约 2 米处的虚拟激光。朋友们扫码就能用手机控制光束或围观解说。每轮 60–90 秒，结算后把头显交给下一位。

![回合中的激光墙](docs/media/web-02-mid-round.png)

**PICO Space Pro · WebXR · Desktop**  |  UI · 简体中文 / English

## 先在一台电脑上试玩

从仓库根目录运行。需要 Go 1.27.4 或更新版本，首次构建可能要下载两个 Go 模块。保留二进制旁的仓库目录结构，网页使用原生 ES 模块和本地 three.js，无需打包。

```sh
(cd relay && go build -o bin/laser-party-relay .)
./relay/bin/laser-party-relay
```

打开 [主机](http://127.0.0.1:8080/)，点「创建派对房间」。开启自动导演即可独自试玩。另开 [手机页](http://127.0.0.1:8080/phone/)，输入大厅的 4 位房间码和 6 位配对码。选操作员后，检查主机名单是否更新。若页面打不开，先看 [健康检查](http://127.0.0.1:8080/healthz) 是否返回 `"ok": true`。

## 让手机和头显加入

默认只有本机可访问。按 Ctrl+C 退出，再在可信的局域网内启动。

```sh
./relay/bin/laser-party-relay --lan
```

1. 让各设备连入同一 Wi-Fi。在头显上打开启动日志中的局域网根地址并建房。手机扫描大厅二维码，或在同一地址的 `/phone/` 输入两组码。二维码含房间令牌，请勿公开。不要把端口映射到公网。
2. 每房只有一名操作员，其他人可看分数、发表情或解说。操作员离线 5 秒后席位可释放。手机断线尽量在原标签页重连，成员保留 3 分钟，主机断线宽限 60 秒。中继重启后需重新建房。
3. 局域网 HTTP 可用于桌面试玩，沉浸式 WebXR 可能需要浏览器信任的 HTTPS。可配合 `--tls-cert` 和 `--tls-key`，`--tls-auto` 的自签证书不会自动获得信任。主机优先尝试 AR 透视，其次 VR，均不可用时可用桌面模式。PICO Space Pro 真机表现仍待验收。

## 如何完成一轮

- 主机设置顺序、每人轮次和时长（60、75 或 90 秒）。轻松、派对、狂热分别有 4、3、3 层护盾。进入 XR 前清出至少 2 × 2 米的空间，面朝激光墙校准。坐姿选项会调整校准提示，不能假定它关闭了头部碰撞。
- 桌面用鼠标、WASD 或方向键移动，空格或回车确认，Esc 或 P 暂停，R 重开。XR 中可捏合或按扳机确认。
- 看琥珀色预警和闪避提示，避开激活的光束。操作员可在能量和冷却允许时选择 P01–P16、扫掠、翻转或慢放。主机检查路径可达性，必要时替换图案。
- 连击倍率最高 ×5，每 10 连击补充一次慢动作。护盾耗尽或倒计时结束后，查看总结卡、分享文字战报，再换人。最后一轮结束后查看总榜。

## 验证与开发

在根目录用 Node.js 20+ 和 Go 运行。矩阵检查 16 种图案和 3 档难度，第二次加入手部姿态。

```sh
npm test
(cd relay && go vet ./... && go test ./... && go test -race ./...)
node scripts/fairness-matrix.mjs --seeds=20
node scripts/fairness-matrix.mjs --seeds=3 --deep=3 --hands
```

在主机地址后加 `/?qa=1&qaStage=round&qaPattern=P16`，检查自动开局和图案请求。将路径换成 `/?qa=1&qaStage=summary` 可快速检查结算。

[设计文档](docs/GDD.md) · [主机方案](docs/ARCHITECTURE_HOST.md) · [中继协议与限制](relay/README.md) · [更多截图](docs/media/) · [参与贡献](CONTRIBUTING.md)

## 代码与素材许可

- Laser Party [MIT](LICENSE) · [Relay MIT](relay/LICENSE)
- [three.js r174](https://github.com/mrdoob/three.js/blob/r174/LICENSE) · [MIT](web/vendor/LICENSE-three.txt)
- [gorilla/websocket · go-qrcode](relay/go.mod) · [BSD-2-Clause · MIT](relay/THIRD_PARTY_LICENSES.md) · [LICENSES](relay/licenses/)
- [pico-asset-library/audio](docs/AUDIO_CREDITS.md) · [CC0-1.0](web/audio/CREDITS.json) · [Audio](web/audio/cues/)
- [Feather · Lucide](assets/ASSET_CREDITS.md) · [MIT · ISC](assets/licenses/)

## 进一步阅读

<details>
<summary>图案、计分与断线恢复</summary>

- **16 种激光图案 P01–P16**：横扫、闸门、风扇、合拢墙、随机雨、交错网格、移动安全窗、脉冲栅栏、螺旋、双摆、对角斜切、收缩圆环、波浪队列、十字追光、棋盘闪烁、移动安全格网阵。可达性测试使用离散网格，不保证每名玩家都能完成动作。
- **躲避与计分**：头部胶囊（半径 0.12 m + 0.18 m 轴长）与手部球体参与碰撞；护盾耗尽则回合结束。near/close 判定与连击倍率（最高 ×5）累积分数，每 10 连击赠送慢动作充能。
- **断线恢复**：主机刷新/短暂断连有 60 s 宽限，可用房间令牌 `host.resume` 恢复；手机凭 sessionStorage 中的 memberId + memberToken 重连并恢复席位；离线操作员 5 s 后释放独占席位，离线成员 3 分钟后被清扫（均可在 `relay` Options 中调整）。

</details>

## 安全说明 / Security notes

中继是仅在内存中保存状态的局域网派对工具，但仍按最小信任原则实现：

- **默认 loopback**：不带 `--lan` 时只监听 `127.0.0.1`，只有本机浏览器能访问。
- **`--lan` 信任边界**：显式绑定 `0.0.0.0`，同网段设备可访问；启动横幅有醒目警告。请勿在不可信网络运行，勿把端口映射到公网。
- **凭据分层**：
  - 每个房间有随机 26 字符房间令牌（SHA-256 哈希存储，明文可在 `room.created`/`POST /api/room`/QR URL 中出现）与 6 位配对码；QR URL 内嵌房间令牌，扫码即入房。
  - 每个手机成员在首次加入时获得随机 memberToken（16 字节 base32，服务端只存 SHA-256 哈希）；重连携带 `memberId` 时必须通过恒定时间令牌校验。仅知道花名册里公开的 memberId（含 `host-xxxx`）无法劫持他人席位，也无法通过手机 `join` 冒充主机；主机只能用房间令牌经 `host.resume` 恢复，且主机角色不可被 `role.update` 修改。
- **传输与浏览器策略**：WebSocket 升级校验同源 Origin（无 Origin 的原生客户端放行但仍需房间凭据）；安全响应头含 CSP（`default-src 'self'`，仅允许本地资源与 `ws:/wss:`）、`nosniff`、`Referrer-Policy: no-referrer`。
- **限流与资源上限**：每 IP WS 升级 30/min、建房 10/h、QR SVG 60/min、加入失败 5 次/10 min 触发 10 min 封禁；每连接 30 msg/s 令牌桶、每操作员 20 op.intent/s；聊天/表情各自限流；帧上限 8192 B（传输硬限 64 KiB）；慢消费者队列保护；HTTP 头/读/空闲超时；限流器与失败跟踪表由 janitor 定期 Prune，映射表不随 IP 无限增长。
- **日志卫生**：访问日志只记录方法/路径/状态/耗时/IP，查询串（含令牌）不入库不入日志；中继不记录消息内容。
- **无持久化、无遥测**：房间、成员、事件全部在内存，进程退出即消失；不连接任何外部服务。
- 已知边界：局域网内任何持有 QR 令牌或配对码的人都能加入房间（这是派对场景的预期）；QR 令牌通过 URL 传播，截图/转发 QR 等于分享房间入场券。

## 架构 / Architecture

```
laser-party-xr/
├── relay/                 # Go 单二进制：HTTP 静态 + JSON API + QR SVG + /ws 房间中继
│   ├── main.go            # flag、HTTP server 超时、TLS 自签、启动横幅
│   ├── server.go          # 路由、静态文件、安全头、QR 限流包装
│   ├── hub.go             # 房间/成员表、janitor 清扫与离线席位回收、凭据哈希
│   ├── ws.go              # 升级、join/host.resume、身份绑定、消息路由与校验
│   ├── ratelimit.go       # 滑动窗口、加入失败封禁、令牌桶、Prune
│   ├── protocol.go        # 信封/载荷类型、正则校验、名称清洗
│   └── qr.go              # 纯 Go QR SVG 渲染（skip2/go-qrcode）
├── web/                   # 头显权威客户端（无构建）
│   ├── index.html         # 大厅/HUD/结算/校准 DOM 与样式入口
│   ├── js/                # main(控制器) net(WS) ui(DOM) scene(three 池化渲染) input(XR/桌面) audio i18n
│   ├── logic/             # 纯内核：constants/patterns/fairness/round/collision/scoring/rng/strings
│   ├── css/               # 设计令牌与样式
│   ├── vendor/            # three.js r174 官方构建（MIT）
│   └── audio/cues/        # CC0 音效 + CREDITS.json
└── phone/                 # 手机 PWA（无构建）
    ├── index.html manifest.webmanifest sw.js
    ├── js/                # app(编排/绘制循环) store(可观察状态) screens(SVG 界面) protocol i18n patterns cooldown
    └── css/phone.css
```

信封统一为 `{t, room, from, payload, seq}`；中继为每个房间的每帧盖单调 `seq`。头显是唯一权威游戏客户端，手机只发意图；中继不解释游戏数值。

## 路线图 / Roadmap

- **Android 主机（Vibe Lab）**：把头显权威客户端移植/打包到 Android 空间计算主机（Vibe Lab 设备），复用 `web/logic` 纯内核与 WebXR/three 渲染层，提供 APK/侧载与手柄/手势输入适配。2026-12-04 宿主架构调研给出 **A+C** 路线（置信度 medium）：先以现有 Go 中继 + PICO 浏览器零改动跑通纯网页真机闸门与演示，Vibe Lab 主体采用「Kotlin 薄壳 + 前台服务内嵌 Kotlin 中继 + 预建 `web/`、`phone/` 产物」，规则红线、方案对比与需真机验证的最小实验见 [`docs/ARCHITECTURE_HOST.md`](docs/ARCHITECTURE_HOST.md)。
- **多头显锚定 / Multi-headset anchoring**：v1 为单头显 + 固定 2 m 平面、无多用户锚定；后续通过中继扩展房间内多主机/共享锚点（或设备间锚点同步），支持同空间多玩家 MR。
- 公平性校验的 Web Worker 离线程化（当前最坏约 163 ms 的同步时间展开校验在触发安全回退时运行；已通过复用碰撞掩码与位姿守卫降低成本）。
- 总结卡 Canvas 分享图（当前为系统分享/剪贴板文本战报）、PWA 离线缓存完善与更多语言。
- 真机 PICO Space Pro 上的帧率/透视色彩/手势与手柄实测验收（本仓库自动化测试与无头浏览器验证之外的设备项）。
