# 激光派对 Laser Party

> 面向 PICO Space Pro 的原创本地多人 MR 派对游戏：一名玩家戴上头显，在前方约 2 m 的固定激光平面上躲避程序化生成的激光网格；朋友们用手机扫码即加入，成为「激光操作员」（触发 16 种图案、横扫、翻转网格、慢动作）或计分板/解说观众。热座轮换、连击计分、回合总结卡与 4 位房间码，让一局 60–90 秒的回合自然连成一场派对。
>
> An original local-party MR game for the PICO Space Pro (and any WebXR / desktop browser): one player wears the headset and dodges a procedural grid of laser beams on a fixed plane about 2 m ahead; friends join with a zero-install QR PWA as laser operators (trigger the 16 patterns, sweep beams, flip grids, slow-mo) or scoreboard/commentators. Hot-seat rotation, combo scoring and summary cards keep the party going. Default UI language is Simplified Chinese with full English support.

- 设计真相源 / Design source of truth: [`docs/GDD.md`](docs/GDD.md)
- 头显/主机客户端 / Headset host client: [`web/`](web/) — 原生 ESM +  vendored three.js r174，无打包器、无网络资源 / vanilla ESM + vendored three.js r174, no bundler, no network assets.
- 手机 PWA（免安装）/ Phone PWA (zero install): [`phone/`](phone/)
- 中继（单个 Go 二进制：静态服务 + WebSocket 房间转发 + QR）/ Relay (single Go binary): [`relay/`](relay/)
- 代码许可证 / Code license: MIT（见 [`LICENSE`](LICENSE) 与 [`relay/LICENSE`](relay/LICENSE)）。

## 这是什么 / What it is

- **一人戴头显，全家玩手机**：头显端是权威游戏主机（固定 2 m 激光墙、WebXR immersive-ar 透视，不支持时回退 immersive-vr 明亮影棚与桌面鼠标/键盘）；手机端是零安装 PWA，扫码即入房。
- **16 种激光图案 P01–P16**：横扫、闸门、风扇、合拢墙、随机雨、交错网格、移动安全窗、脉冲栅栏、螺旋、双摆、对角斜切、收缩圆环、波浪队列、十字追光、棋盘闪烁、移动安全格网阵。每种图案都经过时间展开可达性（fairness）校验，保证存在可躲避路径。
- **三种难度**：轻松 / 派对 / 狂热（easy / party / hard），回合 60 / 75 / 90 秒，护盾 4/3/3。
- **角色与热座**：每房一名操作员（独占席位，可释放/交接），其余为观众（表情、弹幕、计分板、解说）；主机配置回合顺序与每人轮次，回合间热座轮换。
- **计分与总结**：连击倍率、near/close 判定、护盾、导演（操作员）荣誉分；回合结束在头显与手机上展示总结卡，支持系统分享/复制战报。
- **4 位房间码**（去除易混字符 I/O/0/1）+ QR URL 内一次性房间令牌 + 6 位配对码 + 每成员随机 memberToken。
- **视觉与无障碍**：干净明亮的 MR 风格，白色液态玻璃面板（无黑边框），克制的柔红/琥珀 bloom-lite 激光；2 m 可读字号与大触控目标；提供坐姿手臂范围变体（seated arms-only）。
- **音频**：全部音效为 CC0-1.0，来自本机 `pico-asset-library/audio` 库（`manifest.json`），同步到 [`web/audio/cues/`](web/audio/cues/)，逐曲来源见 [`web/audio/CREDITS.json`](web/audio/CREDITS.json) 与 [`docs/AUDIO_CREDITS.md`](docs/AUDIO_CREDITS.md)；WebAudio 合成兜底。

## 快速开始 / Quick start

要求 / Requirements：Go 1.27+（开发于 go1.27.4 darwin/arm64）；Node.js 20+ 运行零依赖测试（开发于 Node 26）。

```sh
# 1. 构建中继 / Build the relay
cd relay
go build -o bin/laser-party-relay .
cd ..

# 2. 本机试玩（仅监听 127.0.0.1）/ Local play (loopback only)
./relay/bin/laser-party-relay
# 也可以直接 go run / or: (cd relay && go run .)
```

中继默认从仓库根目录自动发现 `./web`、`./phone`、`./assets/audio`（`assets/audio` 是指向 `../web/audio` 的符号链接）。启动后打开：

- 头显/主机 / Host headset: <http://127.0.0.1:8080/>
- 手机 PWA / Phone PWA: <http://127.0.0.1:8080/phone/>
- 健康检查 / Health: <http://127.0.0.1:8080/healthz>

### 让手机加入（局域网模式）/ Phones on the same Wi-Fi

默认只绑定 `127.0.0.1`，**手机无法访问**；头显大厅在检测到 loopback 地址时会显示中文/英文提示，要求用 `--lan` 重启。

```sh
# 绑定 0.0.0.0，启动横幅会打印本机局域网 URL，例如 http://192.168.1.23:8080/
./relay/bin/laser-party-relay --lan
# 或显式指定地址 / explicit address:
./relay/bin/laser-party-relay --addr=0.0.0.0:8080
```

然后：

1. 头显浏览器打开中继地址，在大厅创建房间（得到 4 位房间码与 QR）。
2. 手机连接**同一 Wi-Fi / 同一局域网**，扫描头显大厅的 QR（或手动打开横幅里的 `http://<局域网IP>:8080/phone/?room=CODE&token=...`）。
3. 也可以在手机上手动输入 4 位房间码 + 6 位配对码（配对码显示在主机大厅/API 响应中）。
4. 手机选择「激光操作员」或「观众/解说」；操作员在控制台点按图案卡触发，或用扫掠盘/陀螺仪微调光束。

> 注意 / Note：`--lan` 会把服务暴露给整个局域网。请只在可信的家庭/实验室 Wi-Fi 上使用，**不要**在公共网络、酒店网络或公网 VPS 上以 `--lan` 运行；本项目不提供任何内网穿透或隧道。需要跨网时请自行使用可信 VPN，并自行承担网络安全责任。

## 玩法 / How to play

1. **主机配置**：选择难度、回合时长（60/75/90 s）、坐姿模式、自动导演、渐进难度、全图案解锁、每人轮次；设置回合顺序。
2. **校准**：头显进入 WebXR 后按提示面向激光墙、确认中立姿态（可重新校准）。MR 透视模式下激光叠加在真实房间前方 2 m；桌面端用鼠标位置驱动头部代理，WASD/方向键移动，点击/空格确认，Esc/P 暂停。
3. **回合**：倒计时 → 预警（琥珀虚线幽灵 + 文字闪避提示，含每个图案的中文/英文要诀）→ 激光激活。操作员可在冷却与能量允许时触发图案、切换方向/角度/相位/模式、扫掠或慢动作；所有意图经中继转发给权威主机，主机做公平性校验，必要时替换为安全图案并回 `op.ack` 提示。
4. **躲避与计分**：头部胶囊（半径 0.12 m + 0.18 m 轴长）与手部球体参与碰撞；护盾耗尽则回合结束。near/close 判定与连击倍率（最高 ×5）累积分数，每 10 连击赠送慢动作充能。
5. **结算与热座**：回合结束，头显与手机展示总结卡（排名、分数、连击、导演荣誉），可分享战报；随后按回合顺序切换下一位玩家戴头显。全部轮次完成后显示总冠军榜。
6. **断线恢复**：主机刷新/短暂断连有 60 s 宽限，可用房间令牌 `host.resume` 恢复；手机凭 sessionStorage 中的 memberId + 一次性 memberToken 重连并恢复席位；离线操作员 5 s 后释放独占席位，离线成员 3 分钟后被清扫（均可在 `relay` Options 中调整）。

## 安全说明 / Security notes

中继是无状态（不持久化任何房间/消息）的局域网派对工具，但仍按最小信任原则实现：

- **默认 loopback**：不带 `--lan` 时只监听 `127.0.0.1`，只有本机浏览器能访问。
- **`--lan` 信任边界**：显式绑定 `0.0.0.0`，同网段设备可访问；启动横幅有醒目警告。请勿在不可信网络运行，勿把端口映射到公网。
- **凭据分层**：
  - 每个房间有随机 26 字符房间令牌（SHA-256 哈希存储，明文只在 `room.created`/`POST /api/room`/QR URL 中出现一次）与 6 位配对码；QR URL 内嵌房间令牌，扫码即入房。
  - 每个手机成员在首次加入时获得随机 memberToken（16 字节 base32，服务端只存 SHA-256 哈希）；重连携带 `memberId` 时必须通过恒定时间令牌校验。仅知道花名册里公开的 memberId（含 `host-xxxx`）无法劫持他人席位，也无法通过手机 `join` 冒充主机；主机只能用房间令牌经 `host.resume` 恢复，且主机角色不可被 `role.update` 修改。
- **传输与浏览器策略**：WebSocket 升级校验同源 Origin（无 Origin 的原生客户端放行但仍需房间凭据）；安全响应头含 CSP（`default-src 'self'`，仅允许本地资源与 `ws:/wss:`）、`nosniff`、`Referrer-Policy: no-referrer`。
- **限流与资源上限**：每 IP WS 升级 30/min、建房 10/h、QR SVG 60/min、加入失败 5 次/10 min 触发 10 min 封禁；每连接 30 msg/s 令牌桶、每操作员 20 op.intent/s；聊天/表情各自限流；帧上限 8192 B（传输硬限 64 KiB）；慢消费者队列保护；HTTP 头/读/空闲超时；限流器与失败跟踪表由 janitor 定期 Prune，地图不随 IP 无限增长。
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

## 测试与验证 / Tests

```sh
npm test                                   # node --test test/ — 99 个测试全部通过
cd relay && gofmt -w *.go && go vet ./... && go test ./...   # 45 个 Go 测试
cd relay && go test -race ./...            # 竞态检测（已通过）
node scripts/fairness-matrix.mjs --seeds=20            # 960 结构 + 960 深度可达性，0 失败
node scripts/fairness-matrix.mjs --seeds=3 --deep=3 --hands  # 含手部位姿的可达性
```

`test/` 覆盖：16 图案目录与参数、60 Hz 运动连续性（含 P07 三角拐角与 P11 法向间距）、P06/P10/P11/P15 实时控制、碰撞、计分、回合引擎、公平性矩阵、手机 store/协议/冷却/i18n，以及手机目录与 `web/logic/constants.mjs` 的费用/冷却 parity（锁定 P13=7000 ms）。`relay/security_test.go` 覆盖 memberToken 绑定与主机身份防冒充、断线回收/操作员席位释放、在线容量、QR 限流、patternId 全动作校验、主机角色不可变与限流器 Prune。

QA 自动化钩子（截图见 [`docs/media/`](docs/media/)）：

```
/?qa=1&qaStage=lobby                 # 自动建房并停在大厅
/?qa=1&qaStage=round&qaPattern=P16  # 自动开始并使用确定性图案
/?qa=1&qaStage=summary               # 短回合直达总结卡
```

`window.__lp` 暴露 `start()`, `confirm()`, `forceEnd()`, `setPattern(id)`, `pause()`, `resume()` 与 live `app` 控制器。

## 安全使用提示 / Physical safety

MR 模式把虚拟激光墙放在校准中立姿态前方 2 m。进入 XR 前请清理至少 2×2 m 的线缆与家具；游戏不修改任何头显系统设置，所有激光均为虚拟。坐姿变体适用于不便站立的玩家。

## 致谢 / Credits

- **three.js r174**（[MIT](https://github.com/mrdoob/three.js/blob/r174/LICENSE)），vendored 于 [`web/vendor/`](web/vendor/)，许可证见 `web/vendor/LICENSE-three.txt`。
- **gorilla/websocket v1.5.3**（BSD-2-Clause）与 **skip2/go-qrcode**（MIT），Go 依赖与许可证见 [`relay/go.mod`](relay/go.mod)、[`relay/THIRD_PARTY_LICENSES.md`](relay/THIRD_PARTY_LICENSES.md) 与 [`relay/licenses/`](relay/licenses/)。
- **CC0-1.0 音效**：来自本机 CC0 音频库 `pico-asset-library/audio`（`manifest.json` 登记来源），经 `scripts/sync-audio.mjs` 同步到 `web/audio/cues/`；每首的原始来源 URL 与许可证见 [`web/audio/CREDITS.json`](web/audio/CREDITS.json) 与 [`docs/AUDIO_CREDITS.md`](docs/AUDIO_CREDITS.md)。
- 游戏设计与代码为 Laser Party 原创，代码以 MIT 发布；界面内联 SVG 图标以原创线条画为主，部分字形改编自 Feather Icons（MIT）与 Lucide（ISC），完整来源清单与许可证全文见 [`assets/ASSET_CREDITS.md`](assets/ASSET_CREDITS.md) 与 [`assets/licenses/`](assets/licenses/)。

## 路线图 / Roadmap

- **Android 主机（Vibe Lab）**：把头显权威客户端移植/打包到 Android 空间计算主机（Vibe Lab 设备），复用 `web/logic` 纯内核与 WebXR/three 渲染层，提供 APK/侧载与手柄/手势输入适配。2026-12-04 宿主架构调研给出 **A+C** 路线（置信度 medium）：先以现有 Go 中继 + PICO 浏览器零改动跑通纯网页真机闸门与演示，Vibe Lab 主体采用「Kotlin 薄壳 + 前台服务内嵌 Kotlin 中继 + 预建 `web/`、`phone/` 产物」，规则红线、方案对比与需真机验证的最小实验见 [`docs/ARCHITECTURE_HOST.md`](docs/ARCHITECTURE_HOST.md)。
- **多头显锚定 / Multi-headset anchoring**：v1 为单头显 + 固定 2 m 平面、无多用户锚定；后续通过中继扩展房间内多主机/共享锚点（或设备间锚点同步），支持同空间多玩家 MR。
- 公平性校验的 Web Worker 离线程化（当前最坏约 163 ms 的同步时间展开校验在触发安全回退时运行；已通过复用碰撞掩码与位姿守卫降低成本）。
- 总结卡 Canvas 分享图（当前为系统分享/剪贴板文本战报）、PWA 离线缓存完善与更多语言。
- 真机 PICO Space Pro 上的帧率/透视色彩/手势与手柄实测验收（本仓库自动化测试与无头浏览器验证之外的设备项）。
