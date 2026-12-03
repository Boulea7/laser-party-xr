# 激光派对 Laser Party — 游戏设计文档（GDD）

| 项 | 内容 |
|---|---|
| 产品名 | 激光派对 / Laser Party |
| 文档版本 | v1.0（2026-12-04） |
| 状态 | 已评审，进入实现 |
| 目标平台 | PICO Space Pro（WebXR，优先 immersive-ar 透视 MR，回退 immersive-vr）；桌面浏览器回退；手机 PWA（iOS Safari / Android Chrome） |
| 代码许可 | MIT License |
| 文档语言 | 简体中文为主，所有玩家可见文案均提供中英双语 |
| 配套实现 | `relay/`（Go 单二进制）、`web/`（three.js r174，无打包器）、`phone/`（PWA）、`test/`（node --test） |

---

## 1. 产品概述

### 1.1 一句话概念

一名玩家戴上 PICO Space Pro 头显，在固定于前方约 2 米的程序化激光网格中用头、手闪避穿行；朋友们用手机扫码零安装加入，分别担任「激光操作员」（导演光束、扫掠、慢动作）或「解说记分员」（实时比分、事件流、表情加油）；回合结束后热座轮换，总分最高者成为「激光派对之王」。

**One headset. Everyone else directs the show.**

### 1.2 目标场景

- 家庭聚会 / 朋友派对 / 线下活动，4–12 人同场，1 人戴头显，2–11 人持手机。
- 单局派对 15–30 分钟：3–6 名玩家各 1 回合（每回合 60–90 秒）+ 大厅与结算。
- 场地：客厅或活动室，头显玩家前方预留约 2 m 激光平面空间、四周至少 2×2 m 净空。
- 网络：一台笔记本（或 Mac mini）运行 relay，头显与手机连同一局域网 Wi-Fi；不依赖互联网。

### 1.3 设计支柱

1. **三分钟上手，零安装加入**：手机扫码即 PWA；头显内捏合/手柄/头部三种输入均可完成全部操作。
2. **公平的紧张感**：操作员可以制造压力，但系统保证每一波激光都存在可解通道；操作员永远无法制造必死局面。
3. **派对优先于硬核**：3 格护盾、宽判定、长预警、擦弹奖励、即时反馈；失败也好看、好笑、有数据。
4. **成品质感**：干净明亮的 MR 视觉、白色液态玻璃面板、克制的柔红/琥珀激光与轻 bloom、2 m 外可读；音频全部使用 CC0 资产。
5. **可测试的纯逻辑内核**：网格生成、碰撞、计分、回合状态、公平性校验全部为无 DOM 依赖的 ES 模块，`node --test` 覆盖。

### 1.4 角色定义

| 角色 | 载体 | 人数 | 职责 |
|---|---|---|---|
| 主持人 Host | 头显端 `web/`（权威客户端） | 1 | 创建房间、校准、开始/结束回合、轮换、暂停；运行游戏模拟与判定；同时是默认第一位玩家 |
| 本轮玩家 Runner | 戴头显的人 | 1/回合 | 用头部与双手躲避激光，争取分数 |
| 激光操作员 Operator | 手机 PWA | 1（席位唯一，可转移） | 选择图案、控制扫掠、释放慢动作；积累导演分 |
| 解说记分员 Commentator / Viewer | 手机 PWA | 不限 | 看实时比分与事件流、发表情/欢呼、查看派对总榜 |
| 自动导演 Auto Director | 头显端内置 AI | — | 无操作员手机或操作员离线时，按同一图案目录与公平规则自动导播；大厅可开关 |

手机加入者同时是热座轮换的候选玩家：轮到某人时，其手机自动切换为「你的回合」提示页，操作员席位可由其他人接任。

### 1.5 会话结构总览

```
创建房间(Host) → 大厅(房间码+QR) → 手机扫码加入 → 选角色 → 校准
   → 倒计时 → 回合(60–90s，图案波次+操作员干预) → 回合结算卡(头显+手机)
   → 下一位玩家(热座轮换) → … → 派对总榜/冠军 → 再来一场/返回大厅
```

---

## 2. 核心流程与用户旅程

### 2.1 流程状态机（房间级）

房间与头显权威端共享同一组相位（phase），relay 只转发消息并维护成员表：

```
CREATED ──Host创建──> LOBBY ──Host开始──> CALIBRATING ──校准确认──> COUNTDOWN
   ▲                    │                        │
   │                    │                        └─跳过校准(沿用上次)─┐
   │                    │                                             ▼
   │                    │                                      ACTIVE(回合中)
   │                    │                                       │      │
   │                    │                          时间到/护盾耗尽 │      │ Host暂停
   │                    │                                       ▼      ▼
   │                    │                                   SUMMARY ◄─PAUSED
   │                    │                                       │
   │                    │                          Host「下一位」│
   │                    ▼                                       ▼
   │                 LOBBY(轮换/改配置)  <──────────────  下一玩家 CALIBRATING
   │
   └──Host关闭房间 / 全部离开──> CLOSED（relay 删除房间，无持久化）
```

- `PAUSED` 仅由 Host 触发（头显菜单 / 手柄菜单键 / 桌面 Esc）；暂停时模拟时钟、激光运动、操作员冷却全部冻结；手机端显示「已暂停 / Paused」并禁用操作按钮。
- `SUMMARY` 持续到 Host 选择「下一位玩家」或「再来一轮」；手机结算卡同步展示。
- 房间在 Host 连接断开后保留 60 秒等待重连；超时 relay 销毁房间并向手机下发 `room.closed`。

### 2.2 Host（头显）旅程

1. 打开 `http://<relay-host>:8080/`（派对模式为 `https://<lan-ip>:8443/`，见 §12.1）；页面检测 `navigator.xr`：
   - 支持 WebXR：显示「进入 MR / Enter MR」主按钮，优先请求 `immersive-ar`（`optionalFeatures: ['local-floor','dom-overlay']` 视设备支持），失败回退 `immersive-vr`（明亮白色虚拟摄影棚）。
   - 不支持：自动进入桌面回退模式（§3.4），仍可创建房间并完整测试。
2. 主菜单选择「创建派对房间 / Create Party Room」，选择默认难度、回合时长、坐姿模式、语言；点击创建。
3. 头显内出现**大厅液态玻璃面板**：4 位房间码（超大字号）、二维码（由 vendored `qrcode-generator` 本地生成，内容为带 token 的加入 URL）、局域网地址、成员列表、出场顺序、角色席位、难度与时长、自动导演开关。
4. 手机加入后，成员列表实时更新；Host 可调整出场顺序（上移/下移）、移除成员、切换难度。
5. Host 点击「开始第 1 轮 / Start Turn 1」→ 进入校准（首次必须；之后可「沿用校准」）。
6. 校准完成 → 3-2-1 倒计时（激光以半透明预览形态显示首波布局）→ GO。
7. 回合中：HUD 显示时间、得分、连击倍率、护盾；激光按图案目录生成；操作员的干预经 relay 到达权威端，经公平校验后生效；Host 可随时捏合/菜单键暂停。
8. 回合结束 → 头显内结算卡（§10.3），同时手机收到同一 `summary` 数据渲染结算卡。
9. Host 选择「下一位玩家 / Next player」→ 若下一位是手机成员，其手机显示「轮到你了，请戴上头显」；头显进入该玩家的校准（可一键沿用同一空间校准，仅记录昵称与坐姿偏好）。
10. 所有玩家完成后，结算卡可进入「派对总榜 / Party Standings」与冠军画面；Host 可「再来一场 / Rematch」（同名单重开）或「返回大厅 / Back to Lobby」。

### 2.3 手机加入旅程（零安装）

1. 用系统相机扫描头显大厅二维码 → 打开 `https://<lan-ip>:8443/phone/?room=K7QM&token=...`（HTTP 派对开发模式为 `http://...`）。
2. PWA 读取 URL 参数自动完成 `join`（token 免输入）；页面显示昵称输入（默认按设备生成「玩家 A / Player A」可改）、语言切换（默认跟随系统，中文优先）。
3. 无二维码时：打开 `/phone/`，手动输入 4 位房间码 + 头显大厅显示的 6 位配对码（§13.1）。
4. 点击「加入房间 / Join room」→ 进入角色选择（§2.4）。
5. 加入成功后：操作员进入控制台；解说进入记分板；大厅阶段则显示等待页与房间信息。
6. iOS Safari：首次点击「开启体感倾斜 / Enable tilt」时调用 `DeviceOrientationEvent.requestPermission()`；拒绝则隐藏倾斜入口，圆盘触控仍可用。
7. 可通过浏览器「添加到主屏幕」安装 PWA（manifest + 图标；Service Worker 为可选离线缓存，仅在 HTTPS/localhost 下注册）。

### 2.4 角色选择与席位规则

- 角色选择页两张大卡片：**激光操作员 / Laser Operator**（描述：触发图案、扫掠、慢动作）与**解说记分员 / Commentator**（描述：实时比分、事件流、表情加油）。
- 操作员席位全局唯一：已被占用时卡片显示「已被 {name} 占用 / Taken by {name}」，按钮变为「申请接任 / Request seat」；现任操作员可在大厅/结算页主动「让出席位 / Release seat」；Host 可在大厅直接指定。
- 解说席位不限人数。
- 角色可在大厅与回合结算页切换；回合进行中切换角色仅影响手机端视图（操作员意图通道在席位转移后才生效，避免回合中夺权）。
- 当操作员离线（WS 断开超过 5 秒）：头显端自动导演立即接管，手机席位标记「离线 / Offline」；其重连后需重新选择角色。

### 2.5 热座轮换规则

- 出场顺序默认 = 加入顺序（Host 永远第 1 位，除非 Host 把自己移到后面——v1 允许 Host 调整但 Host 连接即权威端，实际戴头显者始终是当前 Runner）。
- 每个名单成员恰好 1 回合；Host 可在大厅配置「每人回合数 1–3」（默认 1）用于加赛。
- 轮换时空间校准沿用同一物理站位（激光平面锚定在头显世界坐标中，不随玩家更换重置）；仅切换 Runner 昵称、配色与成绩归属。
- 当前 Runner 的手机（若其同时是房间成员）在其回合开始时收到 `round.start` 且 `playerId == self`，显示全屏「轮到你了 / Your turn」提示与「请戴上头显」插画，不显示操作控制台（避免自己操作自己的激光——操作员必须是另一位成员；若只有 Host 一人，则使用自动导演）。
- 回合结算卡上的「下一位」按钮仅 Host 端可触发；手机端显示等待状态。

### 2.6 异常与边界流程

| 情况 | 处理 |
|---|---|
| 手机 WS 断开 | 自动重连（指数退避 0.5→1→2→5s，最多持续）；重连后用同一 token 重新 `join`，relay 识别 memberId 复用席位与昵称；期间状态快照由 Host 以 10–15Hz 广播，重连后立即收到最新 `state` |
| Host（头显）WS 断开 | relay 保留房间 60s；手机端显示「主持人连接中断，等待恢复 / Host disconnected」；60s 未恢复则 `room.closed`，手机显示返回/重试页 |
| relay 未启动 / 地址错误 | 头显主菜单与手机加入页显示「无法连接中继 / Cannot reach relay」，提供地址输入与重试；桌面端可提示启动命令 |
| 房间码错误 / token 错误 | 明确错误码与文案（§12.7），连续失败触发限流（§13.3） |
| 房间满员（>12 手机成员） | `ROOM_FULL`，提示「房间已满（最多 12 台手机）/ Room full (max 12 phones)」 |
| 头显浏览器不支持 WebXR | 自动桌面回退，功能不阉割（鼠标/键盘代理头部），并在主菜单标注 |
| 音频自动播放被拦截 | 首次捏合/点击时 resume AudioContext；在此之前静音等待，不报错 |
| 游戏中刷新头显页面 | 页面重载后以 Host token 重新加入（Host token 即房间创建返回的 token，保存在 localStorage），房间与当前回合状态由… 注意：v1 模拟权威在 Host 页面内，刷新会丢失进行中的回合——刷新后回到大厅并可重新开始该回合；relay 房间仍在。GDD 验收明确此限制，v1 不做服务端模拟 |
| iOS 低电量/后台 | 手机 PWA 后台时 WS 可能被挂起；回前台自动重连并追平状态；操作员按钮在后台不可用属预期 |

---

## 3.  空间模型、输入与回合结构

### 3.1 激光平面与坐标系

- 校准记录中性头位 `H0`（XR 参考空间 `local-floor` 下的头显 pose；坐姿/站姿分别校准）。
- 激光平面 `P` 为竖直平面：过点 `C = H0 + f * 2.0 m`，其中 `f` 为校准时的水平前向（去除 y 分量后归一化）；平面法向 `n = f`，平面内右轴 `u = normalize(cross(up, n))`，上轴 `v = worldUp`。
- 平面在 XR 场景中为固定世界坐标对象（不随头显移动），即「锚定在前方约 2 m 的固定激光墙」；v1 不做跨设备世界锚点共享。
- 闪避坐标（2D，单位米，原点为平面中心 = 中性头高）：
  - `x ∈ [-1.70, +1.70]`（场宽 3.4 m）
  - `y ∈ [-1.05, +0.85]`（相对中性头高；站姿 H0≈1.55 m 时绝对高度约 0.50–2.40 m；坐姿 H0≈1.20 m 时约 0.15–2.05 m）
- 光束为平面内线段（端点为发射器锚点），视觉核心半径 `r_visual = 0.012 m`，辉光外层约 0.05 m；**碰撞半径 `r_beam = 0.030 m`**（比视觉略宽，判定对玩家友好）。
- 发射器为白色液态玻璃小节点 + 柔红/琥珀发光环，固定在平面边界或网格节点上；光束颜色默认柔红 `#FF5A52`，高能量/预警用琥珀 `#FFB347`，慢动作期间光束转为低饱和青灰 `#9FD8E8`（仍保持可辨）。

### 3.2 投影碰撞体模型（关键设计）

玩家身体位于平面后方约 2 m，而光束在平面上。为让「用头/手闪避激光」成立且可在纯 2D 逻辑中测试，采用**正交投影碰撞体**：将追踪到的头、手 pose 沿平面法向投影到激光平面，得到 2D 碰撞形状，再与光束线段做距离判定。渲染上在激光平面绘制半透明白色「玩家投影轮廓」（头部胶囊 + 双手球），让玩家直观看到自己在网格中的位置；手机操作员视图同步绘制该投影（操作员据此导演）。

投影映射：对任意世界点 `p`，其平面闪避坐标为

```
sx = dot(p - C, u)
sy = dot(p - C, v)
```

由于 `C` 取在 `H0` 高度且 `u/v` 为水平/竖直轴，中性头位投影恰为 `(0, 0)`；物理头部左右/上下移动 1:1 映射为网格坐标移动（灵敏度系数 `k_head = 1.0`，设置中可调 0.8–1.2）。

碰撞体常量（判定用，略小于视觉轮廓以利玩家）：

| 碰撞体 | 形状 | 半径/尺寸 | 来源 |
|---|---|---|---|
| 头部 Head | 竖直胶囊（capsule） | `r_head = 0.12 m`；中轴段长 `L_head = 0.18 m`（从头心向下延伸，覆盖颅底/颈） | XR viewer pose / 头显位置 |
| 左手 Hand L | 球 | `r_hand = 0.085 m`（掌心） | 手部追踪 palm pose；无手部追踪时用左手控制器 pose |
| 右手 Hand R | 球 | `r_hand = 0.085 m` | 同上 |
| 捏合点 Pinch（可选替代） | 球 | `r_pinch = 0.050 m` | 手部追踪 pinch 点；捏合时对应手的碰撞体切换为捏合点球（手指收拢，判定更精细） |
| 控制器回退 | 球 | `r_ctrl = 0.090 m`（控制器前端） | 控制器 pose |

> 说明：头部使用「胶囊」而非球，是因为低头/仰头与颈部区域需要连续覆盖；2D 投影后即为竖直胶囊。`test/collision.test.js` 覆盖胶囊-线段、球-线段、扫掠子步与边界情形。

### 3.3 输入映射

| 输入 | 用途 |
|---|---|
| 头部 6DoF pose（头显） | 头部胶囊位置；主要闪避手段；`k_head` 灵敏度可调 |
| 手部追踪（PICO hand tracking） | 双手球位置（主动抬手/移手闪避）；pinch（拇指+食指捏合）= 确认/点击 UI、长按 = 暂停菜单；捏合时显示指尖光点 |
| 控制器（controller fallback） | 扳机/Trigger = 确认；摇杆 = 可选的头部代理微调（叠加小偏移，默认关闭？默认开启 0.6 m/s 微调，方便手部追踪不可用时）；菜单键 = 暂停；控制器震动 = 命中/擦弹触觉 |
| 桌面回退 | 鼠标位置归一化映射为头部代理目标（鼠标在窗口内的位置 → `x,y`，带平滑）；`WASD/方向键` 以 1.1 m/s 移动代理；`鼠标点击/空格` = 确认/pinch；`Esc` = 暂停；`R` = 重开 |
| 手机 | 操作员按钮/圆盘/倾斜；解说表情；均为网络消息，不直接参与判定 |

桌面回退在 `web/` 内以同一套 `round.js + collision.js` 驱动，仅替换 pose 来源，保证测试与真机逻辑一致。

### 3.4 回合时间结构

- 回合时长按难度：轻松 60 s / 派对 75 s / 狂热 90 s（Host 大厅可选 60/75/90 或跟随难度默认）。
- 固定逻辑步长 `dt = 1/60 s`；渲染跟随 rAF（XR 下 72/90Hz），pose 与光束运动在逻辑步间插值；碰撞每逻辑步做 **2 个子步**并对碰撞体做扫掠（上一位置→当前位置的扫掠胶囊/球 vs 光束线段），防止快速移动穿透。
- 回合内强度相位（强度乘数 `I` 作用于速度/密度/间隔）：

| 相位 | 时间占比 | 轻松 | 派对 | 狂热 | 说明 |
|---|---|---|---|---|---|
| 热身 Warm-up | 0–20% | 0.85 | 0.90 | 1.00 | 仅基础图案，波间喘息长 |
| 升温 Build | 20–60% | 1.00 | 1.00 | 1.05 | 加入移动/组合图案 |
| 高潮 Peak | 60–90% | 1.10 | 1.10 | 1.20 | 图案池全开、间隔缩短 |
| 终局 Finale | 最后 10% | 1.15 | 1.20 | 1.25 | 一波「压轴」图案 + 倒计时提示 |

- 波次调度：权威端维护「当前波 + 排队波」。操作员触发的图案进入 `telegraph`（预警）队列；自动导演按难度间隔（§5）调度。同一时刻至多 1 个致命波 + 1 个预警波，保证画面可读。

---

## 4. 激光图案目录（16 种）

所有图案均由 `web/js/game/patterns.js` 的声明式参数生成，经 `fairness.js` 校验（§7.3）。参数表中「派对」列为基准值；轻松 = 速度×0.75、密度×0.75、间隙加宽；狂热 = 速度×1.25、密度×1.25（光束数上限见各条）、间隙收窄但不低于 §5 最小安全间隙。

通用字段：`id / nameZh / nameEn / family / beams / duration / telegraph / params`。
`telegraph`（预警时长，秒）为三档基准：轻松 1.30 / 派对 1.00 / 狂热 0.75（图案可在 ±0.2 内调整）。预警期光束显示为琥珀色虚线幽灵 + 方向箭头，**无碰撞**。

### P01 水平横扫 Horizontal Sweep

- 家族：线性扫掠。一根水平光束（或 2 根平行）在 `y` 方向以匀速往返/单向扫过全场。
- 参数（派对基准）：光束长 3.4 m（横贯）；`yStart = +0.75`，`yEnd = -0.95`；扫速 `vY = 0.55 m/s`；模式 `one-way`（从上到下，结束后消散）；预警 1.0 s。
- 三档：轻松 `vY=0.40`、间隙无需（单束）；狂热 `vY=0.72`、双束间距 0.9 m 同相扫。
- 躲避：蹲低（头部投影下移到光束下方）或站高（移到上方）；安全通道为光束一侧的连续区域。
- 操作员控制：可触发；可通过扫掠圆盘施加 `sweepBias ∈ [-0.25, +0.25] m` 平移扫掠中心（钳制后仍留 ≥0.62 m 安全区）。
- 公平保证：扫速 ≤ 0.72 m/s，头部垂直移动上限 1.0 m/s，反应时间充足。

### P02 垂直闸门 Vertical Gate

- 家族：线性扫掠 + 间隙。两根竖直光束形成一道「门」，门宽（两束间距）`gap = 0.78 m`（派对），门整体沿 `x` 从 -1.3 扫到 +1.3，`vX = 0.50 m/s`。
- 三档间隙：轻松 0.95 / 派对 0.78 / 狂热 0.62（= 最小安全间隙，仍 > 头部胶囊直径 0.24 + 余量）。
- 躲避：头部进入两门之间的间隙并随门移动（或在门到达前站到门路径之外）。
- 操作员控制：触发；`sweepBias` 微调门速 ±15%（钳制）。
- 公平保证：间隙宽度经校验 ≥ `2*r_head + 0.38 m`；门速低于头部水平速度上限 1.4 m/s。

### P03 旋转风扇 Rotating Fan

- 家族：旋转。以平面中心偏上 `(0, +0.35)` 为枢轴，3 根光束呈扇形（夹角 25°）绕枢轴旋转，角速度 `ω = 0.55 rad/s`（派对），旋转 1.6 圈后消散；光束长 2.6 m。
- 三档：轻松 `ω=0.40`、2 根扇叶；派对 3 根；狂热 `ω=0.75`、4 根（夹角 18°）。
- 躲避：观察旋转方向，在扇叶间隙中反向移动或贴近枢轴下方的静止区（枢轴附近线速度低）。
- 操作员控制：触发时可选旋转方向（顺/逆时针，按钮上两个小方向键，默认随机）；扫掠圆盘可施加 `ω bias ±0.10 rad/s`。
- 公平保证：任意时刻相邻扇叶在头部活动半径（距枢轴 0.5–1.2 m）处的弧向间隙 ≥ 0.55 m；校验器按时间离散验证。

### P04 合拢墙 Closing Walls

- 家族：合拢。左右两道竖直光束墙从 `x = ±1.70` 向中心合拢，合拢速度 `vClose = 0.42 m/s`/侧；中间安全缝从 3.4 m 收窄到 `gapMin = 0.70 m`（派对）后保持 1.2 s，随后光束消散（不彻底合死）。
- 三档 `gapMin`：轻松 0.95 / 派对 0.70 / 狂热 0.58（≥ 最小间隙）；速度倍率同全局。
- 躲避：在墙合拢前移动到中央缝并保持；或在合拢早期从光束端点（上下边界之外）离开——场边界外不可达，故主解为中央缝。
- 操作员控制：触发；不可把 `gapMin` 调到低于钳制值。
- 公平保证：`gapMin ≥ 2*r_head + 0.34`；合拢总时长 ≥ 3.2 s，预警 1.0 s。

### P05 随机雨 Random Rain

- 家族：离散下落。`N = 10`（派对）根短竖直光束（长 0.55 m）从平面顶部 `y=+0.85` 随机 x 位置落下，下落速度 `vFall = 1.15 m/s`，每根间隔 0.18–0.45 s 生成；落点 x 在 [-1.55,1.55] 均匀但**强制最小横向间距 0.42 m**（同批）。
- 三档 `N`：轻松 7（间距 0.55、`vFall=0.9`）/ 派对 10 / 狂热 14（间距 0.34、`vFall=1.4`）。
- 躲避：光束是离散短段且下落轨迹固定，观察间隙横向移动；预警期显示每根雨束的落点虚线。
- 操作员控制：触发；可点「加密 / Heavy」? v1 不提供自定义密度（避免越权），仅触发。
- 公平保证：同批雨束横向间距 + 下落时间差保证任意时刻存在宽 ≥0.5 m 的竖直通道；校验器对下落时间轴做栅格可达性检查。

### P06 交错网格 Cross Grid

- 家族：静态网格 + 时序通电。3 横 3 纵共 6 根光束组成网格，每根按「亮 0.9 s / 灭 0.5 s」相位交错（横纵相位错开 0.25 s）；光束本身不动。
- 参数：横束 y = -0.70, 0.0, +0.70（长 3.4）；纵束 x = -1.10, 0, +1.10（长 1.9）；派对通电周期 1.4 s。
- 三档：轻松周期 1.9 s（灭灯更久）；派对 1.4；狂热 1.0（亮 0.7/灭 0.3）。
- 躲避：利用灭灯窗口穿过网格交点；网格单元格约 1.1×0.7 m，足够头部胶囊通过。
- 操作员控制：触发；可切换「相位翻转 / Flip phase」一次（让亮灭互换，制造节奏变化；冷却 6 s）。
- 公平保证：任一网格单元格在每个周期内至少有 0.45 s 全边界熄灭窗口。

### P07 移动窗口 Moving Window

- 家族：间隙平移。一面「光束帘」由 5 根等距水平光束组成（间距 0.42 m），其中故意留出一个高 `0.66 m` 的无光束窗口；整帘沿 `y` 上下移动（`vY = 0.45 m/s`，行程 ±0.55），窗口随帘移动。
- 三档窗口高：轻松 0.85 / 派对 0.66 / 狂热 0.56；速度倍率全局。
- 躲避：让头部投影始终处在移动窗口内（跟随窗口上下）。
- 操作员控制：扫掠圆盘控制窗口移动方向/速度偏置（钳制 ±0.15 m/s）。
- 公平保证：窗口高度 ≥ `2*r_head + 0.30`；窗口移动速度 ≤ 头部垂直速度。

### P08 脉冲栅栏 Pulse Fence

- 家族：时序脉冲。4 根水平光束固定在 `y = -0.80, -0.27, +0.27, +0.80`，每根以 1.1 s 周期脉冲（亮 0.35 s、灭 0.75 s），相邻束相位差 0.18 s（波浪式点亮）。
- 三档：轻松亮 0.5/灭 0.8；派对 0.35/0.75；狂热 0.28/0.55。
- 躲避：趁某根熄灭时穿过其高度；脉冲顺序给出明确节奏。
- 操作员控制：触发；「脉冲加速」? 不开放；仅慢动作可改变时间。
- 公平保证：每根束每周期熄灭 ≥ 0.55 s，且预警阶段先演示一个完整脉冲周期再进入致命。

### P09 螺旋扫描 Spiral Scan

- 家族：旋转 + 径向伸缩。一根从枢轴 `(0, 0)` 出发的光束，角度 `θ(t) = θ0 + ωt`（`ω=0.6 rad/s`），长度按 `L(t) = 1.2 + 0.9*sin(0.8t)` 在 1.2–2.1 m 伸缩；持续 7 s。
- 三档：轻松 `ω=0.42`、L 变化慢；派对基准；狂热 `ω=0.8`、L 1.0–2.3。
- 躲避：光束像时针扫过，贴枢轴处线速度低；或在光束长度缩短时从端点外侧? 端点始终在场内；主解为跟随旋转间隙/靠近中心。
- 操作员控制：方向切换；bias 钳制。
- 公平保证：校验器确认旋转扫掠的时间轨迹上存在连续安全角区间。

### P10 双摆光束 Dual Pendulum

- 家族：摆动。两根光束分别以顶部锚点 `(-0.9, +0.95)`、`(+0.9, +0.95)` 为枢轴做单摆运动：摆角 `φ(t) = A*sin(2πt/T + φ0)`，`A = 0.62 rad`，周期 `T = 2.6 s`，光束长 1.9 m；两摆相位差 π（镜像交错）。
- 三档：轻松 `A=0.5, T=3.2`；派对基准；狂热 `A=0.72, T=2.1`。
- 躲避：观察摆到端点的停顿，从摆下方/两摆之间的相位差间隙穿过。
- 操作员控制：触发；可按「同步/交错」切换相位模式（冷却 8 s，切换后参数经校验）。
- 公平保证：两束在任一时刻的最近距离（或与边界的间隙）经栅格校验 ≥ 0.55 m 通道。

### P11 对角斜切 Diagonal Slash

- 家族：线性扫掠（斜向）。一根长 4.6 m 的对角光束（角度 45°）沿其法向平移扫过整个平面，法向速度 `v = 0.60 m/s`，单向行程约 4.0 m，持续约 6.5 s。
- 三档：轻松 `v=0.42`；派对 0.60；狂热 0.80（双斜束平行间距 0.85 m）。
- 躲避：沿与光束平行的方向移动（斜向），保持在光束扫掠前缘之外；桌面/头部映射支持斜向移动。
- 操作员控制：触发时可选倾角 30°/45°/60°（三选一，均为校验过的预设）。
- 公平保证：法向扫速低于头部在该法向的速度分量上限（1.4·cos? 取保守 0.9 m/s）。

### P12 收缩圆环 Shrinking Ring

- 家族：闭合环。激光圆环（在 2D 平面内为圆，渲染为环形光束）圆心 `(0, 0.1)`，半径从 `R=1.55 m` 收缩到 `Rmin=0.42 m`（派对），收缩速度 `0.28 m/s`；到达 `Rmin` 后脉冲一次消散。
- 三档 `Rmin`：轻松 0.62（可站在环内中心）/ 派对 0.42（头部胶囊 r 0.12 + 余量，环内可容）/ 狂热 0.34（仍 > `r_head+0.18`）。
- 躲避：在环收缩时位于环内（环是边界，穿过环即命中——玩家需待在圆心区域）；或在环半径大于场边界时……主解为居中。
- 操作员控制：触发；不可把 `Rmin` 调到头部胶囊无法容纳的值。
- 公平保证：`Rmin ≥ r_head + 0.20` 且中心区域在整个收缩过程中无其他光束（该波为单环）。

### P13 波浪队列 Wave Queue

- 家族：队列行进。6 根短水平光束（长 0.9 m）组成蛇形队列，沿一条正弦路径从左向右行进：`y(t) = 0.55*sin(1.2 t + i*0.9)`，`x(t) = -1.8 + 0.55 t + i*0.0`? 队列按列依次进入（每根延迟 0.5 s），整体 x 速度 0.55 m/s。
- 简化参数：光束 i 的中心 `x_i(t) = -1.6 + 0.55*t - i*0.0`（同 x 不同相位 y）——实现为「波浪横队」：6 束同 x 列、y 按正弦相位分布，整列沿 x 扫过。
- 三档：轻松 5 束、振幅 0.45、`vX=0.4`；派对 6 束、振幅 0.55；狂热 8 束、振幅 0.65、`vX=0.7`。
- 躲避：光束间 y 间距随相位变化，找波谷间隙横向通过。
- 操作员控制：扫掠圆盘控制行进速度偏置 ±20%（钳制）。
- 公平保证：相邻光束在 y 方向的最小间距 ≥ 0.55 m（参数生成时断言）。

### P14 十字追光 Cross Tracker

- 家族：追踪（带滞后）。一根水平束与一根竖直束组成十字，十字交点以弹簧-阻尼模型追踪头部投影位置：目标 = 头部位置 + 固定滞后偏移（沿运动反方向 0.25 m），最大速度 `vTrack = 0.85 m/s`（派对），加速度受限；十字光束长度覆盖全场（横 3.4 / 纵 1.9）。
- 三档 `vTrack`：轻松 0.60 / 派对 0.85 / 狂热 1.05（仍 < 头部最大速度 1.4）；滞后 0.30/0.25/0.18。
- 躲避：持续变向移动，利用追踪滞后甩开交点；不要直线逃跑。
- 操作员控制：触发；操作员**不能**直接指定交点位置（避免定点击杀）；扫掠圆盘仅施加周期性扰动偏置 ±0.15 m。
- 公平保证：追踪速度严格低于头部速度上限且滞后 ≥ 0.18 m；校验器用最坏情况（头部匀速/变向）模拟确认可摆脱。

### P15 棋盘闪烁 Checker Blink

- 家族：区域时序。平面划分为 4 列 × 3 行 = 12 个单元格（每格约 0.85×0.63 m），每格可生成一段「格边激光」（单元格四周边框光束）；棋盘按两组（黑/白格）交替通电：A 组亮 0.8 s → 全灭 0.25 s → B 组亮 0.8 s → 全灭 0.25 s。
- 三档：轻松每组亮 1.1 s、灭 0.4、仅 8 格；派对 12 格基准；狂热亮 0.65、灭 0.18、12 格且边框全亮。
- 躲避：在全灭窗口移动到安全格；每格内部无光束（光束在格边），站在格中心即安全。
- 操作员控制：触发；可翻转组相位（冷却 7 s）。
- 公平保证：全灭窗口 ≥ 0.18 s（狂热）且单元格内接圆半径 ≥ 0.30 m > `r_head`；移动一格距离 ≤ 0.85 m，在灭灯+亮灯周期内可完成。

### P16 激光网阵 Laser Lattice

- 家族：网格 + 安全格游走。固定 4 横 5 纵网格（横 y = -0.84,-0.28,+0.28,+0.84；纵 x = -1.36,-0.68,0,+0.68,+1.36），所有网格线常亮（碰撞）；**其中一个单元格为「安全口」**：该格的一条边（随机）周期性熄灭并整体按 2.5 s 节拍移动到相邻格（移动前 0.6 s 琥珀预警目标格）。
- 安全口尺寸：单元格 0.68×0.56 m；派对安全口相邻两边熄灭形成 ≥ 0.6 m 通道。
- 三档：轻松网格 3×4（格更大 0.85×0.7）、节拍 3.2 s；派对基准；狂热 5×4、节拍 1.9 s、每次移动只灭一边（通道 0.56 m，仍 ≥ 最小间隙）。
- 躲避：跟随安全口移动，在预警时提前到位。
- 操作员控制：触发；可「推送安全口」到指定方向? v1 不开放直接指定；仅可触发「加速节拍一次」（冷却 10 s，节拍 ×0.8 持续 2 拍，校验仍保证反应时间）。
- 公平保证：安全口每步移动距离 ≤ 0.85 m 且预警 0.6 s；通道宽度经校验 ≥ `2*r_head + 0.28`。

### 图案组合规则

- 波次可由 1 个主图案 + 至多 1 个「点缀」（如 P05 雨作为 P01 横扫的背景）组成；组合参数在生成时合并并整体过 `fairness.validateWave`；校验失败则丢弃点缀。
- 操作员按钮按图案列出全部 16 种；当前难度池外的图案按钮显示锁定态与解锁条件（难度切换或相位进度），但 Host 可在大厅开启「全图案自由 / All patterns」（派对默认全开，难度仅调参数）。

---

## 5. 难度曲线

### 5.1 三档总参数

| 参数 | 轻松 Chill | 派对 Party（默认） | 狂热 Frenzy |
|---|---|---|---|
| 定位 | 第一次玩、儿童、纯社交 | 标准派对体验 | 熟练玩家、挑战局 |
| 回合时长 | 60 s | 75 s | 90 s |
| 护盾格（HP） | 4 | 3 | 3 |
| 预警时长（基准） | 1.30 s | 1.00 s | 0.75 s |
| 激活宽限 `activateGrace` | 0.15 s | 0.10 s | 0.08 s |
| 光束速度倍率 | 0.75 | 1.00 | 1.25 |
| 光束密度倍率 | 0.75 | 1.00 | 1.25（受各图案上限） |
| 最小安全间隙 | 0.72 m | 0.62 m | 0.55 m |
| 波间喘息间隔 | 2.2 s | 1.6 s | 1.1 s |
| 自动导演出波间隔 | 4.5–6.0 s | 3.2–4.5 s | 2.4–3.4 s |
| 计分倍率 `tierMult` | ×1.0 | ×1.5 | ×2.0 |
| 慢动作次数/回合 | 3 | 2 | 2 |
| 操作员能量回复 | 14/s | 12/s | 10/s |
| 图案池 | 全部 16 种但取宽松参数 | 全部 | 全部 + 更密参数 |
| 推荐人数 | 2–6 | 4–10 | 6–12 |

### 5.2 难度递进原则

- **参数递进而非数量碾压**：每档只改速度/密度/间隙/预警四个轴，且所有轴都受 §7.3 公平钳制。
- **回合内爬坡**：§3.4 的相位乘数让同一回合从温和到高潮，避免开局即满负荷。
- **热座渐进（可选）**：Host 可开启「渐进模式 / Progressive」：同一派对中第 n 个玩家的回合强度乘数 `×(1 + 0.06*(n-1))`（上限 ×1.18），让后上场的玩家面对略高挑战；默认关闭（保证轮换公平感）。
- **动态容错（隐形）**：权威端统计最近 12 s 内命中次数；若连续两次命中间隔 < 6 s（玩家明显吃力），自动导演与操作员触发的下一波参数临时取「轻松档」间隙与速度（仅视觉上不提示「降难」，HUD 不显示）；若玩家连续 20 s 无命中且连击 ≥ 8，则下一波取档内上限。该自适应只在档位参数包内调整，不突破公平钳制。

---

## 6. 计分与连击

### 6.1 分数事件

| 事件 | 分值（未乘倍率） | 说明 |
|---|---|---|
| 通过一波 Wave cleared | `100 × tierMult × M` | 当前波所有光束结束/消散且本波无命中（命中会扣护盾并中断，但波仍可继续——波清除判定为波生命周期结束） |
| 擦弹 Near miss | `30 × tierMult × M` | 碰撞体表面与光束表面间距 `d ∈ (0, 0.12 m]`（接触判定之外的近距带）；每根光束对每个碰撞体每波只计一次 |
| 极限擦弹 Close call | 额外 `+40 × tierMult × M` | 最小间距 `d ≤ 0.04 m` 的擦弹，触发高音 chime 与「极限擦弹 / CLOSE!」提示 |
| 完美波 Flawless wave | `+100 × tierMult × M` | 整波无任何命中且至少发生 1 次擦弹（鼓励冒险贴近） |
| 连击里程碑 | 无直接分，提升 M | 连击 C 达到 8/16/24/32 时弹出里程碑并播放上行 chime |
| 完成回合 Survival bonus | `(400 + 150 × 剩余护盾格) × tierMult` | 坚持到时间结束 |
| 命中 Hit | `-100 × tierMult`（总分下限 0） | 损失 1 护盾格、连击清零、1.2 s 无敌 |
| 护盾耗尽 | 回合提前结束 | 无生存奖励，保留已得分 |

### 6.2 连击与倍率

- 连击数 `C`：每通过 1 波 `+1`；每次擦弹 `+1`（极限擦弹 `+2`）；命中重置为 `0`。
- 倍率：`M = min(1 + 0.5 × floor(C / 4), 5)`：

| C | 0–3 | 4–7 | 8–11 | 12–15 | 16–19 | 20–23 | 24–27 | 28–31 | ≥32 |
|---|---|---|---|---|---|---|---|---|---|
| M | ×1.0 | ×1.5 | ×2.0 | ×2.5 | ×3.0 | ×3.5 | ×4.0 | ×4.5 | ×5.0 |

- HUD 常驻显示 `连击 C · ×M`，倍率变化时数字弹跳 + 液态玻璃高光扫过。
- 计分全部在 `web/js/game/scoring.js` 纯函数实现，输入事件流与状态，输出分数/连击；`test/scoring.test.js` 覆盖倍率边界、重置、下限与 tierMult。

### 6.3 护盾与命中后果

- 护盾格数见 §5.1；HUD 以 3–4 个白色玻璃盾形图标表示，失去时变红碎裂动画 + 控制器震动（200 ms）+ 人群「oooo」音效。
- 命中后 1.2 s 无敌帧：所有碰撞关闭，玩家投影轮廓闪烁；当前波继续运行（不暂停光束）。
- 护盾为 0：回合立即结束（`reason='shields'`），播放收尾音效并进入结算；若时间到则 `reason='complete'`。

### 6.4 回合结算卡（头显 + 手机同数据）

字段：玩家昵称与配色、本轮得分、最高连击 `maxCombo`、擦弹数、极限擦弹数、命中数、通过波数、存活时长（ms）、剩余护盾、本回合在已完成玩家中的排名、操作员昵称与导演分、新纪录标记（若超过该房间历史最佳）。

### 6.5 派对总榜与冠军

- 每个成员的每回合得分累加为派对总分（每人 1 回合时即回合分）；总榜按总分降序，平局依次比 `maxCombo`、擦弹数。
- 全部回合结束后展示冠军卡：`激光派对之王 / Laser Party Champion` + 昵称 + 总分 + 彩带（克制的柔红/琥珀/白粒子，≤ 3 s）+ 胜利音 + 人群欢呼。
- 操作员导演分（仅荣誉）：`+20` 每次触发图案、`+10` 每波被玩家通过、`+15` 每次造成擦弹、`+60` 每次造成命中、`+100` 回合完成；结算卡标注「最佳导演 / Best Director」。导演分不影响玩家排名。

### 6.6 计分示例

派对档（tierMult=1.5），玩家 C 从 0 开始：通过 P01（C=1，得 100×1.5×1=150）；P02 中 2 次擦弹（C=3，得 2×30×1.5=90）；通过 P02（C=4，M=1.5，得 100×1.5×1.5=225）；P03 一次极限擦弹（C=6，得 (30+40)×1.5×1.5=157.5→取整 158）；随后被命中（-100×1.5=-150，C=0，护盾-1）。累计约 473 分（取整规则：每个事件得分 `Math.round`）。

---

## 7. 操作员能力、资源与平衡

### 7.1 能力清单

| 能力 | 入口 | 效果 | 限制/冷却 |
|---|---|---|---|
| 触发图案 Trigger pattern | 控制台 16 个大按钮 | 将所选图案加入调度（预警后生成致命波） | 每图案独立冷却 4–10 s（复杂图案更长：P03/P09/P14/P16 为 8–10 s，简单 P01/P05/P08 为 4–6 s）；共享导演能量；全局出波间隔 ≥ 2.5 s（操作员触发） |
| 扫掠控制 Sweep | 触控圆盘 / 陀螺仪倾斜 | 对 `sweepable` 图案施加钳制内的偏置（平移中心 ±0.25–0.35 m 或速度 ±15–20%、旋转 ω bias） | 输入 20 Hz 限流；偏置范围为公平校验包络的一部分；非扫掠图案圆盘置灰 |
| 慢动作 Slow-mo | 大号圆形按钮 | 光束与图案运动时间缩放 `timeScale=0.5`，持续 3.0 s；玩家 pose/判定保持真实时间（纯增益）；光束转青灰色 + 低通 whoosh | 每回合 charges：轻松 3 / 派对 2 / 狂热 2；两次使用间冷却 12 s；连击每达 10 额外 +1 charge（上限 3） |
| 相位/方向微调 | 图案按钮上的小切换 | P03/P09 旋转方向、P06/P15 相位翻转、P10 同步/交错、P11 倾角、P16 节拍加速 | 各自冷却 6–10 s；所有切换参数为预校验预设 |
| 表情/欢呼 Reaction | 表情行（👏😮🔥🎉❤️） | 头显与所有手机显示浮动表情层；触发轻音效；「欢呼」按钮触发 CC0 人群声 | 每成员 1.2 s 最多 1 个；欢呼音效全局 3 s 节流 |
| 聊天 Chat | 可选输入框 | 短文本（≤64 字）显示在手机事件流与头显底部字幕条 | 3 条/10 s；纯文本渲染 |

### 7.2 导演能量预算

- 共享能量 `energy ∈ [0,100]`，回合开始满；回复速率见 §5.1（10–14/s）。
- 触发成本：简单图案（P01,P02,P05,P08,P11）`20`；中等（P04,P06,P07,P12,P13,P15）`30`；复杂（P03,P09,P10,P14,P16）`45`。
- 能量不足时按钮显示剩余能量进度并禁用；冷却与能量双重门控。
- 自动导演不消耗能量（它是兜底调度器），但遵循相同的波次间隔与参数包。

### 7.3 公平性铁律（操作员不可制造必死局）

1. **操作员只选「类型 + 预设参数档」**，不能输入任意几何、不能实时指定光束位置、不能修改间隙/速度钳制、不能在回合中改难度。
2. **每个实例生成后必须通过 `fairness.validateWave(spec, state)`**：
   - 时间离散 `dt=1/60`，覆盖整个波生命周期 + 预警；
   - 在 2 cm 栅格上对头部胶囊做带速度约束（`vHeadX ≤ 1.4 m/s`、`vHeadY ≤ 1.0 m/s`）的可达性/安全路径搜索，要求存在全程无碰撞轨迹；
   - 对双手球（`vHand ≤ 2.0 m/s`，从当前实测投影位置出发）做同样检查；
   - 断言最小间隙 ≥ 当前难度 `minGap`、扫速 ≤ 玩家速度上限、预警 ≥ 档位值。
3. **校验失败的处理**：以确定性种子依次放宽参数（间隙 +0.05 m、速度 ×0.9、光束数 -1）重试至多 6 次；仍失败则回退到安全池图案（P01 单束横扫 或 P08 单脉冲），并向操作员手机回 `op.ack {ok:false, reason:'fairness-fallback'}`，按钮短暂提示「公平保护已切换安全图案 / Fairness guard switched to a safe pattern」。
4. **扫掠偏置在生成时即按最坏钳制值纳入校验包络**；运行中偏置变化不改变拓扑（只平移/调速），故不破坏可解性。
5. **慢动作永远有利于玩家**（只减速光束），不存在操作员「反向慢放」。
6. **命中后 1.2 s 无敌 + 护盾制**保证单次失误不致命；护盾耗尽是回合自然结束而非「操作员击杀」。
7. 测试保证：对全部 16 图案 × 3 难度 × 1000 个随机种子，生成结果 100% 通过校验（`test/fairness.test.js`，可在 CI 跑）。

### 7.4 慢动作细节

- 权威端维护 `slowmo {active, left, charges, cd}`；`op.intent{action:'slowmo'}` 到达后校验 charges>0 且 cd<=0 且 phase=ACTIVE；生效时逻辑步内光束运动积分乘 `timeScale`，但倒计时 `tLeft` 按真实时间扣减（慢动作不延长回合，只给操作窗口）。
- 视觉：光束颜色向青灰过渡、场景轻微暗角 + 边缘液态玻璃高光、HUD 慢动作环；音频播放降速 whoosh 与轻微低通。
- 手机按钮在生效中显示剩余秒数环形进度；冷却中显示秒数。

---

## 8. 命中检测规则

### 8.1 判定流水线（每个逻辑步）

1. 采样最新头/手 pose（XR pose 或桌面代理），计算投影坐标 `q_head`（胶囊）、`q_handL/R`（球）、捏合点。
2. 对每个活跃光束线段 `B_i`（含当前变换后的端点与半径 `r_beam`）：
   - 计算碰撞体到线段的最短距离 `d`（2D；胶囊按其轴段做「胶囊-线段」距离，球按点-线段距离）。
   - **扫掠**：用本步前后两个碰撞体形状做连续检测（对上一位置形状与当前位置形状之间的扫掠体求距），子步 2 次。
3. 若 `d ≤ r_body + r_beam` 且不在无敌/宽限窗口 → 判定命中。
4. 否则若 `d ≤ r_body + r_beam + 0.12` → 记擦弹（每光束-碰撞体-波一次）；`d ≤ r_body + r_beam + 0.04` → 极限擦弹。
5. 命中处理：`scoring.applyHit` → 护盾 -1、连击清零、无敌 1.2 s、事件 `event{kind:'hit'}`、触觉/音效/动画；护盾 0 → 回合结束。

### 8.2 常量汇总

| 常量 | 值 | 说明 |
|---|---|---|
| `r_beam` | 0.030 m | 光束碰撞半径 |
| `r_head` | 0.12 m | 头部胶囊半径 |
| `L_head` | 0.18 m | 头部胶囊轴段半? 中轴段长度（头心向下） |
| `r_hand` | 0.085 m | 手掌球半径 |
| `r_pinch` | 0.050 m | 捏合点球半径 |
| `r_ctrl` | 0.090 m | 控制器球半径 |
| `nearBand` | 0.12 m | 擦弹带宽度（表面间距） |
| `closeBand` | 0.04 m | 极限擦弹阈值 |
| `activateGrace` | 0.15/0.10/0.08 s | 图案致命化后的激活宽限（轻松/派对/狂热），期间无碰撞 |
| `iframes` | 1.2 s | 命中后无敌 |
| `telegraph` | 1.30/1.00/0.75 s | 预警时长（档基准） |
| `logicDt` | 1/60 s | 固定逻辑步 |
| `collisionSubsteps` | 2 | 每步碰撞子步 |
| `headSpeedMax` | x 1.4 / y 1.0 m/s | 公平校验用速度上限（实际追踪不钳制玩家，仅校验假设） |
| `handSpeedMax` | 2.0 m/s | 同上 |

### 8.3 时序宽限（Grace Frames）

- **回合开局**：3-2-1 倒计时期间无任何致命光束；首波在 GO 后 0.6 s 才进入预警。
- **每波预警**：虚线幽灵 + 箭头 ≥ 档位预警时长；预警结束切换为实体光束后还有 `activateGrace`（0.08–0.15 s）碰撞关闭 + 透明度淡入，避免「刚亮就判死」。
- **命中后**：1.2 s 无敌闪烁。
- **暂停**：所有计时与碰撞冻结；恢复后给 0.5 s 重新稳定窗口（碰撞关闭）。
- 所有宽限时间在 `round.js` 状态机中显式建模并可被测试断言。

### 8.4 权威与同步

- 判定权威 = Host 头显页面（运行 `round.js`）。手机只发意图，不做判定；relay 不解析游戏语义。
- Host 以 10–15 Hz 广播 `state` 快照（分数/计时/护盾/冷却/相位），事件（命中/擦弹/结算）走 `event` 可靠即时消息；手机不本地预测伤害。
- 桌面回退与 XR 使用同一权威模块，便于在 CI/浏览器中验证。

### 8.5 测试矩阵（`test/`，`node --test`）

- `collision.test.js`：点-线段距离、球-线段命中/擦弹边界、胶囊-线段、扫掠子步防穿透、投影映射坐标、捏合/控制器半径切换。
- `grid.test.js`：16 图案生成的端点/参数/数量断言；种子确定性；三档参数钳制。
- `fairness.test.js`：16×3×1000 种子全部存在安全路径；校验器对人为构造的死局（如 gap=0.1）返回 false；回退路径产出合法波。
- `scoring.test.js`：§6 全部事件分值、倍率边界、连击重置、分数下限、取整。
- `round.test.js`：倒计时/预警/宽限/无敌/暂停冻结/护盾耗尽结束/时长结束/波次队列。
- `protocol.test.js`：信封序列化、seq、消息校验、限流桶（纯函数部分）。

---

## 9. 舒适度与无障碍

### 9.1 舒适规则（硬性）

1. **无强制 locomotion**：游戏不要求行走、传送或摇杆移动；所有闪避通过原地头部/手部运动完成；激光平面固定在前方 2 m，玩家在标定站位内活动（建议活动范围 ±0.5 m）。
2. **坐姿变体**：大厅与主菜单提供「坐姿模式 / Seated mode（arms only）」：校准以坐姿头高为中性；头部映射灵敏度默认 0.9；手部碰撞与手臂动作是主要闪避手段之一；HUD 面板位置下移 0.15 m 便于坐姿阅读；不出现需要站立高度（y>2.0）的强制通道（图案参数按坐姿场域 `y ∈ [-1.05,+0.85]` 相对头高生成，天然适配）。
3. **运动幅度**：设计安全通道所需头部位移 ≤ 0.6 m、速度 ≤ 1.0 m/s；单回合连续高强度运动不超过 90 s；波间喘息 ≥ 1.1 s。
4. **帧率与渲染**：XR 目标 72/90 Hz 稳定；激光用少量线段 + 轻量 bloom（`UnrealBloomPass` 仅在桌面/VR 明亮场景谨慎使用；MR 透视下用精灵辉光/加法混合替代全屏 bloom 以保性能与透视清晰）；同屏光束 ≤ 约 40 段。
5. **闪烁控制**：脉冲类图案亮灭频率 ≤ 2 Hz（P15 狂热组切换约 1.5 Hz）；避免全屏频闪；命中闪光为单次 ≤ 150 ms 低透明度白/红；提供「减少动态效果 / Reduce motion」设置（关闭粒子与镜头震动、降低闪烁对比度）。
6. **MR 安全**：进入 XR 前提示清理 2×2 m 区域、留意线缆与家具；优先使用 PICO 系统边界（Guardian）；游戏不使用任何需要玩家大步移动的设计；头显内面板均为世界锁定或身体锁定的稳定位置，不随头部快速甩动。
7. **晕动预防**：无相机移动、无速度感镜头、无FOV变化；桌面回退也不使用第一人称行走相机，而是固定观察激光平面的「舞台视角」+ 代理投影。
8. **音量**：默认主音量 0.8、SFX 0.9、环境床 0.15；命中音不尖锐；提供静音开关。

### 9.2 无障碍

- 全文案中英双语，默认简体中文（可手动切换；语言选择持久化）。
- 颜色不是唯一信息载体：激光状态同时用形状/线型（实体=致命、虚线幽灵=预警、青灰=慢动作）与文字提示（`警告：旋转风扇 / Warning: Rotating Fan`）。
- HUD 最小字号：头显面板正文 ≥ 28 px（在 2 m 视距等效 ≥ 32 arcmin 量级），关键数字（时间/分数）≥ 64 px；手机按钮高度 ≥ 44 px（iOS HIG）/ 48 dp（Android）。
- 所有音频 cue 有视觉等价提示（字幕条 + 图标）；手机事件流可作为听障玩家的完整信息源。
- 支持单手/单控制器? v1 保证头部 alone 可通关（手部碰撞体即使不追踪也停留在最后/默认位置——无手部追踪时使用控制器 pose；若完全无控制器，手部碰撞体取身体两侧默认投影点且图案公平校验包含该默认位置）。
- 色觉友好：激光红/琥珀对红绿色盲仍有明度与线型差异；UI 面板为白底深灰文字（对比度 ≥ 4.5:1）。

---

## 10. UI 屏幕与文案（中英双语全量字符串）

### 10.1 视觉设计规范

- 风格关键词：clean bright MR、white liquid-glass panels、no black borders、restrained neon-free lasers、bloom-lite、readable at 2 m。
- 面板：白色半透明液态玻璃（`rgba(255,255,255,0.72)` + `backdrop-filter: blur(24px) saturate(1.4)`；XR 内用三层半透明白色圆角板 + 边缘高光模拟），圆角 28–36 px，无边框或仅 1 px `rgba(255,255,255,0.9)` 内高光；阴影柔和 `0 12px 40px rgba(31,41,55,0.12)`。
- 配色 token：

| token | 值 | 用途 |
|---|---|---|
| `--ink` | `#1F2937` | 主文字（白底） |
| `--ink-soft` | `#6B7280` | 次要文字 |
| `--glass` | `rgba(255,255,255,0.72)` | 面板底 |
| `--laser-red` | `#FF5A52` | 致命激光/命中 |
| `--laser-amber` | `#FFB347` | 预警/能量 |
| `--slow-cyan` | `#9FD8E8` | 慢动作 |
| `--accent` | `#2F6BFF` | 主按钮（克制蓝） |
| `--ok` | `#22C55E` | 成功/就绪 |
| `--gold` | `#F5B544` | 冠军/分数 |

- 字体：系统无衬线栈（中文 `PingFang SC, Noto Sans SC, Microsoft YaHei`；英文 `-apple-system, SF Pro, Inter, Roboto`）；数字用等宽/tabular-nums。
- 动效：标准 180–260 ms `cubic-bezier(0.22,1,0.36,1)`；数字弹跳 320 ms；面板入场轻微上浮 12 px + 淡入；尊重 `prefers-reduced-motion`。
- 头显内布局原则：核心 HUD 分布在视野下方/边缘（不遮挡前方激光平面中心）；大厅与结算面板位于前方 1.5–2 m、占视野约 60% 宽；所有可交互目标 ≥ 32 mm 等效尺寸，支持 pinch 悬停高亮。

### 10.2 头显端屏幕清单（`web/`）

1. **S0 启动/连接屏 Boot**：Logo、连接状态、relay 地址、进入按钮。
2. **S1 主菜单 Main Menu**：创建房间、（桌面）加入房间、玩法说明、设置（语言/难度/时长/坐姿/音量/减少动态）、WebXR 状态。
3. **S2 大厅 Lobby**：房间码、QR、URL、成员/角色/顺序、配置、开始按钮、连接状态。
4. **S3 校准 Calibration**：引导圆环、中性位提示、坐姿/站姿、确认。
5. **S4 倒计时 Countdown**：大数字 3/2/1 + 首波预览。
6. **S5 游戏 HUD In-Round HUD**：时间条、分数、连击倍率、护盾、波次/图案名、慢动作状态、预警横幅、命中/擦弹飘字、表情层、暂停按钮（凝视/pinch 角落）。
7. **S6 暂停 Pause**：继续/重开本回合/返回大厅/设置。
8. **S7 回合结算 Round Summary**：§6.4 卡片 + 下一位/再来/大厅。
9. **S8 派对总榜 Party Standings / Champion**：排名列表 + 冠军。
10. **S9 玩法说明 How To Play**：图文 4 步 + 安全提示。
11. **S10 错误/重连 Error**：relay 不可达、WS 断开、WebXR 不支持提示。

### 10.3 手机端屏幕清单（`phone/`）

1. **P0 加入页 Join**：扫码自动填充 / 手动房间码+配对码、昵称、语言、加入。
2. **P1 角色选择 Role Pick**：操作员卡 / 解说卡、席位状态。
3. **P2 手机大厅 Phone Lobby**：房间码、成员、角色、顺序、配置、等待开始、切换角色、离开。
4. **P3 操作员控制台 Operator Console**：Runner 状态条、16 图案按钮网格（冷却/能量）、扫掠圆盘 + 倾斜开关、慢动作大按钮、相位小控制、表情行。
5. **P4 解说记分板 Commentator Board**：实时分数/连击/护盾、事件流、总榜、欢呼按钮、表情。
6. **P5 回合结算卡 Phone Summary**：与头显同数据、下一位提示、「轮到你」横幅、查看总榜。
7. **P6 通用**：设置（语言/音效/倾斜）、安装 PWA 提示、断连重连、离开确认。

### 10.4 全量文案字符串表（i18n key → 中文 / English）

实现中以 `web/js/i18n.js` 与 `phone/js/i18n.js` 共享同一份 `strings.js`（或各自副本 + 测试一致性）；插值用 `{name}` 占位。

| key | 中文 | English |
|---|---|---|
| app.title | 激光派对 | Laser Party |
| app.tagline | 一人戴头显，全家当导演 | One headset. Everyone else directs. |
| lang.label | 语言 | Language |
| lang.zh | 简体中文 | 简体中文 |
| lang.en | English | English |
| common.back | 返回 | Back |
| common.next | 下一步 | Next |
| common.start | 开始 | Start |
| common.confirm | 确认 | Confirm |
| common.cancel | 取消 | Cancel |
| common.resume | 继续 | Resume |
| common.pause | 暂停 | Paused |
| common.restart | 重新开始 | Restart |
| common.close | 关闭 | Close |
| common.copy | 复制链接 | Copy link |
| common.copied | 已复制 | Copied |
| common.loading | 加载中… | Loading… |
| common.retry | 重试 | Retry |
| common.settings | 设置 | Settings |
| common.on | 开 | On |
| common.off | 关 | Off |
| common.waiting | 等待中… | Waiting… |
| common.seconds | 秒 | s |
| common.yes | 是 | Yes |
| common.no | 否 | No |
| menu.create | 创建派对房间 | Create Party Room |
| menu.join | 加入房间 | Join Room |
| menu.howto | 玩法说明 | How to Play |
| menu.difficulty | 难度 | Difficulty |
| menu.difficulty.chill | 轻松 | Chill |
| menu.difficulty.party | 派对 | Party |
| menu.difficulty.frenzy | 狂热 | Frenzy |
| menu.duration | 回合时长 | Round length |
| menu.seated | 坐姿模式（仅手臂） | Seated mode (arms only) |
| menu.autoDirector | 自动导演（无手机时） | Auto director (no phone) |
| menu.sfxVolume | 音效音量 | SFX volume |
| menu.masterVolume | 主音量 | Master volume |
| menu.reducedMotion | 减少动态效果 | Reduce motion |
| menu.headSensitivity | 头部灵敏度 | Head sensitivity |
| menu.desktopHint | 桌面模式：移动鼠标移动头部代理，WASD/方向键微调，点击或空格确认，Esc 暂停 | Desktop: move the mouse to move your head proxy, WASD/arrows to fine-tune, click or Space to confirm, Esc to pause |
| menu.webxrUnavailable | 当前浏览器不支持 WebXR，已进入桌面预览模式 | WebXR is unavailable in this browser — desktop preview mode |
| menu.enterMr | 进入 MR 派对 | Enter MR Party |
| menu.enterVr | 进入 VR 模式 | Enter VR Mode |
| menu.relayHint | 请先启动中继：./laser-party-relay --lan | Start the relay first: ./laser-party-relay --lan |
| boot.connecting | 正在连接中继… | Connecting to relay… |
| boot.connected | 中继已连接 | Relay connected |
| lobby.title | 派对大厅 | Party Lobby |
| lobby.code | 房间码 | Room code |
| lobby.qrHint | 手机扫码，零安装加入 | Scan with your phone — no install needed |
| lobby.url | 加入地址 | Join URL |
| lobby.members | 派对成员 | Party Members |
| lobby.host | 主持人 | Host |
| lobby.runner | 本轮玩家 | This round's player |
| lobby.operator | 激光操作员 | Laser Operator |
| lobby.commentator | 解说观众 | Commentator |
| lobby.turnOrder | 出场顺序 | Turn order |
| lobby.turnN | 第 {n} 位 | Turn {n} |
| lobby.startTurn | 开始第 {n} 轮 | Start Turn {n} |
| lobby.waitingPhones | 等待手机加入… | Waiting for phones… |
| lobby.phonesConnected | {n} 台手机已连接 | {n} phones connected |
| lobby.calibrate | 校准站位 | Calibrate position |
| lobby.calibrated | 校准完成 | Calibrated |
| lobby.rotateHint | 每回合结束后轮换下一位玩家 | Rotate to the next player after each round |
| lobby.kick | 移除成员 | Remove member |
| lobby.kickConfirm | 确定移除 {name} 吗？ | Remove {name} from the room? |
| lobby.progressive | 热座渐进难度 | Progressive difficulty per turn |
| lobby.allPatterns | 开放全部图案 | Unlock all patterns |
| cal.title | 校准 | Calibration |
| cal.bodyStand | 请自然站立，头部朝前，保持舒适，然后捏合或按手柄扳机确认 | Stand naturally, face forward, stay comfortable, then pinch or pull the controller trigger to confirm |
| cal.bodySeated | 请坐稳、双脚平放，头部自然朝前，然后确认 | Sit upright with feet flat, face forward, then confirm |
| cal.centerRing | 移动头部，让圆环居中 | Move your head to center the ring |
| cal.planeNote | 激光墙将固定在你前方约 2 米 | The laser wall locks about 2 m in front of you |
| cal.confirm | 确认校准 | Confirm calibration |
| cal.skip | 沿用上次校准 | Use last calibration |
| cd.ready | 准备 | Get ready |
| cd.go | 开始！ | GO! |
| hud.time | 时间 | Time |
| hud.score | 得分 | Score |
| hud.combo | 连击 | Combo |
| hud.mult | 倍率 | ×{m} |
| hud.shields | 护盾 | Shields |
| hud.wave | 第 {n} 波 | Wave {n} |
| hud.pattern | 图案 | Pattern |
| hud.warning | 警告：{pattern} | Warning: {pattern} |
| hud.hit | 命中！ | HIT! |
| hud.near | 擦弹 +{n} | NEAR MISS +{n} |
| hud.close | 极限擦弹！ | CLOSE CALL! |
| hud.flawless | 完美波 +{n} | FLAWLESS WAVE +{n} |
| hud.comboMilestone | {c} 连击！倍率 ×{m} | {c} combo! Multiplier ×{m} |
| hud.slowmo | 慢动作 | Slow-mo |
| hud.slowmoReady | 慢动作就绪（{n} 次） | Slow-mo ready ({n} left) |
| hud.slowmoActive | 慢动作 {s}s | Slow-mo {s}s |
| hud.cooldown | 冷却 {s}s | Cooldown {s}s |
| hud.autoDirector | 自动导演 | Auto director |
| hud.pausedTag | 已暂停 | Paused |
| pause.title | 暂停 | Paused |
| pause.resume | 继续游戏 | Resume |
| pause.restart | 重新开始本回合 | Restart round |
| pause.lobby | 返回大厅 | Back to lobby |
| pause.quitConfirm | 确定结束本回合并返回大厅？当前得分将不计入总榜。 | End this round and return to the lobby? The current score will not count. |
| sum.title | 回合结算 | Round Summary |
| sum.complete | 回合完成 | Round complete |
| sum.early | 护盾耗尽，回合提前结束 | Shields depleted — round ended early |
| sum.score | 本轮得分 | Round score |
| sum.maxCombo | 最高连击 | Max combo |
| sum.near | 擦弹 | Near misses |
| sum.close | 极限擦弹 | Close calls |
| sum.hits | 被命中 | Hits taken |
| sum.waves | 通过波次 | Waves cleared |
| sum.survived | 存活时间 | Survived |
| sum.rank | 本回合排名 | Round rank |
| sum.newRecord | 新纪录！ | New record! |
| sum.operatorScore | 导演分 | Director score |
| sum.bestDirector | 最佳导演 | Best Director |
| sum.next | 下一位：{name} | Up next: {name} |
| sum.nextButton | 下一位玩家 | Next player |
| sum.rematch | 再来一轮 | Rematch |
| sum.backLobby | 返回大厅 | Back to lobby |
| sum.standings | 派对总榜 | Party Standings |
| sum.champion | 激光派对之王 | Laser Party Champion |
| sum.youAreNext | 轮到你了！请戴上头显 | You're up! Put on the headset |
| sum.waitingHost | 等待主持人继续… | Waiting for the host… |
| sum.yourTurnBanner | 轮到你上场！ | Your turn! |
| phone.joinTitle | 加入激光派对 | Join Laser Party |
| phone.joinSub | 扫码或输入房间码 | Scan the QR code or enter the room code |
| phone.codeLabel | 房间码（4 位字母） | Room code (4 letters) |
| phone.pinLabel | 配对码（6 位数字，见头显大厅） | Pairing code (6 digits, shown in the headset lobby) |
| phone.nameLabel | 你的昵称 | Your nickname |
| phone.namePlaceholder | 输入昵称 | Enter nickname |
| phone.joinButton | 加入房间 | Join room |
| phone.joining | 正在加入… | Joining… |
| phone.manualEntry | 手动输入 | Enter manually |
| phone.installHint | 添加到主屏幕，像 App 一样使用 | Add to Home Screen for an app-like experience |
| phone.error.code | 房间码无效或房间不存在 | Invalid room code or room does not exist |
| phone.error.token | 配对码错误 | Incorrect pairing code |
| phone.error.full | 房间已满（最多 12 台手机） | Room is full (max 12 phones) |
| phone.error.ratelimit | 尝试过于频繁，请稍后再试 | Too many attempts — please wait and try again |
| phone.error.relay | 无法连接中继，请确认与头显在同一 Wi-Fi | Cannot reach relay — make sure you are on the same Wi-Fi as the headset |
| role.title | 选择你的角色 | Choose your role |
| role.operator.name | 激光操作员 | Laser Operator |
| role.operator.desc | 触发图案、扫动激光、释放慢动作，导演整场秀 | Trigger patterns, sweep beams and fire slow-mo — direct the show |
| role.viewer.name | 解说记分员 | Commentator |
| role.viewer.desc | 看实时比分与事件，发表情加油，掌握派对总榜 | Watch live scores and events, react and run the party board |
| role.taken | 已被 {name} 占用 | Taken by {name} |
| role.requestSeat | 申请接任 | Request seat |
| role.joinAs | 以{role}加入 | Join as {role} |
| role.switch | 切换角色 | Switch role |
| role.release | 让出操作员席位 | Release operator seat |
| op.title | 操作员控制台 | Operator Console |
| op.runner | 当前玩家 | Now playing |
| op.patterns | 激光图案 | Laser Patterns |
| op.ready | 就绪 | Ready |
| op.cooldown | 冷却 | Cooldown |
| op.energy | 导演能量 | Director energy |
| op.sweep | 扫掠控制 | Sweep control |
| op.sweepHint | 拖动圆盘控制扫掠；也可开启体感倾斜 | Drag the pad to sweep, or enable tilt |
| op.tiltEnable | 开启体感倾斜 | Enable tilt controls |
| op.tiltIos | 需要允许「运动与方向」访问 | Allow Motion & Orientation access |
| op.tiltDenied | 体感权限被拒绝，可继续使用圆盘 | Motion access denied — the pad still works |
| op.slowmo | 慢动作 | Slow-mo |
| op.slowmoCharges | 剩余次数 | Charges |
| op.reactions | 加油表情 | Reactions |
| op.cheer | 全场欢呼 | Cheer |
| op.waitingRound | 等待回合开始 | Waiting for round start |
| op.fairnessFallback | 公平保护：已切换为安全图案 | Fairness guard: safe pattern selected |
| op.seatOffline | 操作员离线，自动导演接管 | Operator offline — auto director took over |
| cm.title | 解说记分板 | Commentator Board |
| cm.live | 实时 | Live |
| cm.eventFeed | 事件流 | Event feed |
| cm.standings | 总榜 | Standings |
| cm.cheerSent | 欢呼已送出 | Cheer sent |
| pl.title | 房间大厅 | Room Lobby |
| pl.you | 你 | You |
| pl.leave | 离开房间 | Leave room |
| pl.leaveConfirm | 确定离开房间吗？ | Leave the room? |
| pl.waitingStart | 等待主持人开始回合 | Waiting for the host to start |
| net.disconnected | 连接断开，正在重连… | Disconnected — reconnecting… |
| net.reconnect | 重新连接 | Reconnect |
| net.roomGone | 房间已关闭 | Room closed |
| net.hostLost | 主持人连接中断，等待恢复… | Host disconnected — waiting to resume… |
| err.unknown | 出了点问题，请重试 | Something went wrong — please try again |
| howto.title | 玩法说明 | How to Play |
| howto.1 | 戴头显的玩家用头部移动躲避激光，双手也要避开光束；捏合或手柄扳机确认操作。 | The headset player dodges with head movement and keeps hands clear of beams; pinch or pull the trigger to confirm. |
| howto.2 | 手机操作员选择图案、控制扫掠，并在危急时释放慢动作。 | The phone operator picks patterns, sweeps beams and triggers slow-mo in a pinch. |
| howto.3 | 擦弹与连续闪避累积连击倍率；被击中损失护盾，护盾耗尽回合结束。 | Near misses and clean dodges build the combo multiplier; hits cost shields and empty shields end the round. |
| howto.4 | 每回合 60–90 秒，玩家热座轮换，总分最高者获胜。 | Rounds last 60–90 seconds; players rotate hot-seat; the highest total score wins. |
| howto.safety | 请预留至少 2×2 米净空，远离家具、线缆和他人。 | Clear at least a 2×2 m area and stay away from furniture, cables and other people. |
| audio.credits | 音频素材来自 CC0 资产库（见 docs/AUDIO_CREDITS.md） | Audio from the CC0 asset library (see docs/AUDIO_CREDITS.md) |

图案名双语（与 §4 id 对应）：`P01 水平横扫 / Horizontal Sweep`、`P02 垂直闸门 / Vertical Gate`、`P03 旋转风扇 / Rotating Fan`、`P04 合拢墙 / Closing Walls`、`P05 随机雨 / Random Rain`、`P06 交错网格 / Cross Grid`、`P07 移动窗口 / Moving Window`、`P08 脉冲栅栏 / Pulse Fence`、`P09 螺旋扫描 / Spiral Scan`、`P10 双摆光束 / Dual Pendulum`、`P11 对角斜切 / Diagonal Slash`、`P12 收缩圆环 / Shrinking Ring`、`P13 波浪队列 / Wave Queue`、`P14 十字追光 / Cross Tracker`、`P15 棋盘闪烁 / Checker Blink`、`P16 激光网阵 / Laser Lattice`。

---

## 11. 音频设计

### 11.1 技术方案

- 全部音效取自 `/Users/ln/Developer/Personal/pico-asset-library/audio`（读 `manifest.json`），实现阶段把下表选中的 **CC0-1.0** 文件复制到 `assets/audio/cues/`（web 与 phone 共用，relay 以 `/audio/` 路由），并由 manifest 生成 `docs/AUDIO_CREDITS.md`（文件名、作者来源 URL、许可）。
- 运行时用 WebAudio：首次用户手势创建/恢复 `AudioContext`；三条总线 `master → sfx / ambience`，各自 GainNode 受设置控制；cue 以解码 Buffer 播放，支持 `play(cueId, {rate, gain, detune})` 变调（连击上行、慢动作降速）。
- 手机端仅加载 UI/反应所需子集；头显端加载全部。无运行时外部网络请求。
- 可选的 CC-BY-4.0 素材（packsmithy 采样包、Gregor Quendel 欢呼包）**默认不使用**；若使用必须在 `docs/AUDIO_CREDITS.md` 与应用「致谢」屏署名。下表默认方案全部为 CC0。

### 11.2 Cue 表

| cueId | 触发事件 | 源文件（相对 pico-asset-library/audio/） | 许可 | 处理 |
|---|---|---|---|---|
| `ui_tap` | 任意按钮点击 | `audio/opengameart/cyberpunk-ui/hi-tech-buttons/SFX/Btn.wav` | CC0-1.0 | gain 0.45 |
| `ui_back` | 返回/取消 | `audio/opengameart/cyberpunk-ui/hi-tech-buttons/SFX/Button 8.wav` | CC0-1.0 | rate 0.85 |
| `ui_confirm` | 加入房间/角色确认/校准确认 | `audio/freesound/cyberpunk-ui/531512_cogfirestudios_positive-blip-effect_hq.ogg` | CC0-1.0 | gain 0.6 |
| `count_tick` | 倒计时 3/2/1 | `.../hi-tech-buttons/SFX/Btn.wav` | CC0-1.0 | rate 0.9（3/2）、1.1（1） |
| `count_go` | GO | `audio/freesound/gentle-notification/717771_1bob_victory-chime_hq.ogg` | CC0-1.0 | 截前 1.2 s，gain 0.7 |
| `pattern_activate` | 激光波致命化/通电 | `audio/opengameart/cyberpunk-ui/hi-tech-buttons/SFX/Laser Sound 3 VOL Up.mp3` | CC0-1.0 | 随机 detune ±30 cent，gain 0.5 |
| `warn` | 预警横幅出现 | `audio/opengameart/ambient-atmosphere/sfx-loops/alarm_01.ogg` | CC0-1.0 | 播放 0.8 s 后淡出，gain 0.22 |
| `sweep_whoosh` | 扫掠触发/大幅拖动 | `audio/opengameart/roller-coaster/wind/whoosh2.wav` | CC0-1.0 | gain 0.3 |
| `slowmo` | 慢动作启动 | `audio/freesound/cyberpunk-ui/856168_brktkrgll_cyberpunk-glitch-hologram-transition-whoosh_hq.ogg` | CC0-1.0 | rate 0.6 + lowpass 800 Hz |
| `near_miss` | 擦弹 | `audio/freesound/gentle-notification/418164_johnnyguitar01_gentle-chime-tree_wav_hq.ogg` | CC0-1.0 | 连击每级 rate +0.06 |
| `combo_milestone` | 连击 8/16/24/32 | `audio/freesound/gentle-notification/708025_soup-underscore_wooden-wind-chime-in-breeze-sfx_hq.ogg` | CC0-1.0 | 取清脆片段，rate 随里程碑上升 |
| `hit` | 玩家被命中 | `audio/opengameart/roller-coaster/crowd/crowd-oooo.ogg` + `Laser Sound 3`（rate 0.55） | CC0-1.0 | 两层叠加，gain 0.7/0.5；控制器震动 |
| `shield_break` | 护盾耗尽 | `audio/opengameart/ambient-atmosphere/sfx-loops/alarm_02.ogg` + `audio/opengameart/roller-coaster/crowd/crowd-shouting.ogg` | CC0-1.0 | alarm 0.9 s + 人群 1.5 s |
| `round_end` | 回合完成结算 | `audio/freesound/gentle-notification/717771_1bob_victory-chime_hq.ogg` | CC0-1.0 | gain 0.8 |
| `champion` | 派对冠军 | `audio/freesound/gentle-notification/619840_cogfirestudios_achievement-accomplish-jingle-app-ui_hq.ogg` + `crowd-shouting.ogg` | CC0-1.0 |  jingle + 人群 3 s |
| `reaction_cheer` | 手机欢呼/表情 | `audio/opengameart/roller-coaster/crowd/crowd-oooo.ogg` / `crowd-shouting.ogg` | CC0-1.0 | 全局 3 s 节流 |
| `error_deny` | 冷却中/能量不足/公平回退 | `audio/freesound/cyberpunk-ui/865975_cvltiv8r_soft-glitch-notification-fx_hq.ogg` | CC0-1.0 | gain 0.4 |
| `pause` | 打开暂停 | `856168_..._whoosh_hq.ogg` | CC0-1.0 | rate 1.4、0.25 s |
| `ambience_bed` | 大厅/回合环境床（循环） | `audio/freesound/ambient-atmosphere/221570_alaskarobotics_ambient-spacecraft-hum_hq.ogg` | CC0-1.0 | loop，gain 0.12；备选 `442181_dylanthefish_ambient-space-4-wav_hq.ogg` |
| `join` | 手机加入成功（头显端轻提示） | `531512_cogfirestudios_positive-blip-effect_hq.ogg` | CC0-1.0 | gain 0.4 |

### 11.3 音频节奏与混音

- 回合内不播放背景音乐（避免掩盖预警与判定音）；大厅可低音量循环环境床（`ambience_bed`）。
- 关键信息音（warn/hit/count_go）优先级最高，不受 SFX 音量过低影响? 仍受 SFX 总线控制，但默认电平保证 2 m 外可闻；提供静音。
- 手机端音效默认仅 UI 与反应（操作员不需要听游戏音，避免与头显重叠造成回声；手机可单独静音）。

---

## 12. 网络协议

### 12.1 拓扑、端口与部署

- 单一 Go 二进制 `laser-party-relay`（stdlib + 已在离线模块缓存中的 `github.com/gorilla/websocket v1.5.3`，`GOMODCACHE=/Users/ln/go/pkg/mod` 已确认存在）。
- 职责：静态文件服务（`web/` → `/`，`phone/` → `/phone/`，`assets/audio/` → `/audio/`）+ WebSocket 房间中继（`/ws`）。
- 监听：**默认 `127.0.0.1:8080`**（仅本机，供开发与桌面测试）；只有显式 `--lan` 才监听 `0.0.0.0:8080` 并在启动日志打印所有局域网 IPv4 与二维码 URL。
- 建议 CLI：

```
laser-party-relay [--addr 127.0.0.1:8080] [--lan] [--port 8080]
                  [--web-dir ./web] [--phone-dir ./phone] [--audio-dir ./assets/audio]
                  [--tls-cert cert.pem --tls-key key.pem] [--tls-auto]
                  [--max-rooms 200] [--max-members 12]
```

- **HTTPS 要求**：WebXR `navigator.xr` 与 PWA Service Worker 要求安全上下文（localhost 例外）。派对模式推荐 `--tls-auto`（进程内生成自签证书并打印指纹）或传入证书；头显首次访问 `https://<lan-ip>:8443/` 需信任一次证书；二维码 URL 随 TLS 开关使用 `https://`。纯 HTTP 仍可用于同机桌面测试与手机普通网页（SW 不注册、iOS 倾斜仍可在手势后请求）。
- 运行时无任何外部网络调用；不依赖 CDN（three.js 与 QR 库均 vendored）。

### 12.2 信封格式

所有 WS 消息为 JSON 文本帧，统一信封：

```json
{ "t": "state", "room": "K7QM", "from": "host-8f31", "seq": 1042, "to": "p-22ab", "payload": { } }
```

| 字段 | 类型 | 说明 |
|---|---|---|
| `t` | string | 消息类型（§12.3） |
| `room` | string | 4 位房间码 |
| `from` | string | 发送方成员 id（relay 在 join/created 时分配：Host 为 `host-<rand4>`，手机为 `p-<rand4>`；服务端消息为 `server`） |
| `seq` | number | relay 为每个房间维护的单调递增序号，对所有**出站**消息（广播/单播/服务端）加盖；客户端发送时填 0 或省略 |
| `to` | string? | 可选；存在时 relay 仅投递给该成员（外加发送者回执语义），缺省为房间广播（不含发送者回环） |
| `payload` | object | 类型相关载荷；单帧 ≤ 8192 字节 |

- 客户端可用 `seq` 检测缺口；因 Host 10–15 Hz 全量快照，缺口后最多 100 ms 即被下一快照覆盖；需要时发 `sync.request`。
- relay 不解析 `payload` 语义，只做鉴权、房间路由、seq、限流与帧大小校验。

### 12.3 消息类型表

方向：C→S = 客户端到 relay；S→C = relay 到客户端；H = Host（头显权威）；P = 手机；All = 房间广播。

| `t` | 方向 | `payload` 关键字段 | 说明 / 频率 |
|---|---|---|---|
| `room.create` | C→S（Host） | `config:{difficulty,duration,seated,autoDirector,lang,progressive,allPatterns,turnsPerPlayer}` | 创建房间；IP 限流 10 次/小时 |
| `room.created` | S→Host | `code, token, memberId, urls:[...], config` | 返回 4 位码、128-bit token、LAN URL 列表 |
| `join` | C→S（Phone） | `v:1, code, token, role:'operator'|'viewer', name, lang, client:'ios'|'android'|'web'` | 5 s 内必须发送；校验 code+token |
| `joined` | S→Phone | `memberId, code, role, config, roster, phase, hostId` | 加入成功全量快照 |
| `error` | S→C | `code, message, ref?` | 错误码见 §12.7 |
| `roster` | S→All | `hostId, phase, runnerId, members:[{id,name,role,client,online,turnIndex,color}]` | 成员/角色/在线状态变化即推 |
| `presence` | S→All | `memberId, online:boolean` | 断连/重连（roster 之外的轻量通知） |
| `lobby.config` | H→All | `config`（同 create）+ `turnOrder:[memberId]` | Host 修改配置/顺序 |
| `round.start` | H→All | `roundId, playerId, playerName, difficulty, durationMs, seed, config` | 进入 CALIBRATING/COUNTDOWN；手机切回合视图 |
| `state` | H→All | `roundId, phase:'countdown'|'active'|'paused'|'ended', tLeftMs, tTotalMs, score, combo, mult, shields, shieldsMax, waveIndex, patternId, patternNameZh, patternNameEn, warn:boolean, slowmo:{active,leftMs,charges,cdMs}, op:{energy, cd:{P01:ms,...}, bias}, runnerId` | 10–15 Hz；单帧 < 4 KB |
| `sync.request` | P→H（`to=hostId`） | `roundId?` | 重连后请求全量 |
| `state.full` | H→P（`to`） | 同 `state` 且含最近事件日志（最近 20 条） | 响应 sync |
| `event` | H→All | `roundId, kind, ...` | 即时可靠事件，kind 见下 |
| `op.intent` | P→H（`to=hostId`） | `roundId, action:'pattern'|'sweep'|'slowmo'|'phase'|'flip'|'tilt', patternId?, bias?, rate?, dir?, preset?` | 操作员意图；Host 校验后以 event/state 生效 |
| `op.ack` | H→P（`to`） | `roundId, ok:boolean, action, reason?:'cooldown'|'energy'|'fairness-fallback'|'bad-state'` | 意图受理结果 |
| `reaction` | All→All | `emoji:'clap'|'gasp'|'fire'|'tada'|'heart'|'cheer', name` | 限流 1/1.2 s/成员 |
| `chat` | All→All | `text`（≤64 字符） | 3 条/10 s；客户端 textContent 渲染 |
| `host.kick` | H→S | `memberId` | relay 关闭该连接并广播 roster |
| `host.close` | H→S | — | 销毁房间，向所有人发 `room.closed` |
| `ping` / `pong` | C↔S | `ts` | 应用层 RTT（15 s）；WS 协议层 ping/pong 30 s |
| `room.closed` | S→All | `reason:'host-left'|'idle'|'shutdown'` | 房间终止 |

`event.kind` 载荷：

| kind | 附加字段 |
|---|---|
| `count` | `n:3|2|1` |
| `go` | — |
| `warn` | `patternId, nameZh, nameEn, telegraphMs` |
| `wave` | `waveIndex, patternId` |
| `hit` | `collider:'head'|'handL'|'handR', shieldsLeft, score` |
| `near` | `collider, points, gapMm` |
| `close` | `collider, points` |
| `combo` | `combo, mult` |
| `wave-clear` | `waveIndex, points, flawless` |
| `slowmo` | `chargesLeft, durationMs` |
| `round-end` | `reason:'complete'|'shields', summary` |
| `summary` | `results:[{memberId,name,color,score,maxCombo,near,close,hits,waves,survivedMs,rank}], operator:{memberId,name,score}, championId?` |

### 12.4 服务端房间状态（内存）

```
Hub:   rooms map[code]*Room;  全局限流桶; 监听/静态服务
Room:  code, tokenHash?（存明文 token 仅用于比对? 存 sha256 哈希）,
       members map[id]*Member{conn, role, name, online, isHost},
       seq uint64, createdAt, lastHostSeen, config
```

- 房间码：字母表 `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`（去除易混 I/O/0/1），4 位 → 约 32⁴ ≈ 1.05×10⁶ 空间；创建时碰撞重试。
- join token：`crypto/rand` 16 字节 → base32（约 26 字符）；QR URL 携带；服务端只存 SHA-256 哈希比对。
- 配对码（手动加入）：6 位数字 `crypto/rand` 生成，存房间内存，Host 大厅展示；与 token 二选一通过即可（QR 带 token 免配对码）；配对码每 5 分钟轮换? v1 房间生命周期内不变，Host 可在大厅「刷新配对码」。
- 无持久化：进程退出即全部消失；不写日志到磁盘（仅 stdout 访问日志，不含 token）。

### 12.5 重连与顺序

- relay 对同一 memberId 的新连接：若旧连接仍在，关闭旧连接（替换）；成员状态保留。
- 消息顺序：relay 单连接写泵串行化；房间广播按 seq 顺序写入各连接；慢消费者（写缓冲 > 256 KB）被断开并标记离线。
- Host 重连后需重新 `room.create`? 不——Host 保存 `{code, token, memberId}` 在 localStorage，重连时发 `join` 且 `role:'host'`? 为简化 v1：Host 重连走特殊 `host.resume {code, token}`，relay 校验 token 后恢复 Host 身份与房间；若超过 60 s 房间已销毁则回主菜单重建。

### 12.6 限流与帧约束

| 项 | 阈值 |
|---|---|
| WS 升级 | 每 IP 30 次/分钟 |
| `join` 失败 | 每 IP 5 次/10 分钟 → 封禁 10 分钟（`RATE_LIMITED`） |
| `room.create` | 每 IP 10 次/小时 |
| 单连接消息 | 30 条/秒令牌桶；帧 > 8192 字节拒绝并关闭 |
| `reaction` | 1 条/1.2 s/成员 |
| `chat` | 3 条/10 s/成员，文本 ≤64 |
| `op.intent` | 20 条/s（sweep 连续流）；pattern/slowmo/phase 受 Host 冷却二次约束 |
| 房间数 | ≤ 200；每房间成员 ≤ 12（1 Host + 11 手机） |
| WS ping | 服务端 30 s 协议 ping；读超时 70 s |

### 12.7 错误码

| code | 含义 | 客户端文案 key |
|---|---|---|
| `BAD_REQUEST` | 信封/载荷非法 | err.unknown |
| `ROOM_NOT_FOUND` | 房间码不存在 | phone.error.code |
| `BAD_TOKEN` | token/配对码错误 | phone.error.token |
| `PROTOCOL_VERSION` | 协议版本不匹配（`v` 字段） | err.unknown |
| `ROLE_TAKEN` | 操作员席位已占 | role.taken |
| `ROOM_FULL` | 成员上限 | phone.error.full |
| `RATE_LIMITED` | 触发限流 | phone.error.ratelimit |
| `NOT_HOST` | 非 Host 发送 Host 消息 | err.unknown |
| `BAD_STATE` | 当前相位不允许该操作 | op.waitingRound |
| `TOO_LARGE` | 帧超限 | err.unknown |
| `KICKED` | 被 Host 移除 | pl.leave |
| `ROOM_CLOSED` | 房间已关闭 | net.roomGone |

---

## 13. 安全与隐私

### 13.1 加入凭据

- **QR URL 内嵌每房间 join token**：`https://<lan-ip>:8443/phone/?room=K7QM&token=<base32>`；token 128-bit 随机、仅存哈希、房间生命周期有效、不落盘。
- 4 位房间码只是路由键，不构成凭据（空间小、可被局域网扫描）；所有 `join` 必须携带正确 token 或 6 位配对码。
- 手动加入流程：房间码 + 配对码（头显大厅可见、可刷新）；配对码 6 位数字 + 失败限流，爆破不可行（5 次/10 分钟/IP）。
- QR 内容仅为局域网 URL，不含任何个人信息；截图分享 QR 即授予该房间加入权（派对场景预期；Host 可刷新 token 使旧 QR 失效——v1 提供「刷新邀请 / Refresh invite」会重新生成 token 并更新 QR）。

### 13.2 网络暴露面

- 默认 `127.0.0.1`：除本机外不可达，适合开发与桌面测试。
- `--lan` 显式开启 `0.0.0.0`：启动时打印醒目提示「LAN 模式：同 Wi-Fi 设备可访问；请勿在公共网络运行 / LAN mode: reachable on your Wi-Fi only」；不提供任何公网隧道/端口转发指引。
- 建议派对使用可信家庭 Wi-Fi；relay 不做互联网监听；若需跨网，应由用户自行通过既有 VPN/WARP 等受控通道，产品不内置。
- WS 握手校验 `Origin`：仅允许与 Host 同源的页面（`http(s)://<lan-ip>:port` 或 `localhost`）；非浏览器客户端（无 Origin）允许但仍需 join token。
- 可选 TLS（§12.1）防止局域网内明文篡改；自签证书需用户在头显/手机手动信任一次。

### 13.3 输入校验与资源保护

- relay 对所有消息做 JSON 解析、类型白名单、字段长度/范围校验；未知 `t` 返回 `error` 并忽略；不向其他成员转发非法消息。
- 限流见 §12.6；慢消费者断开；房间/成员上限防止内存耗尽。
- 静态文件服务限定在 web/phone/assets 目录内，路径清洗防目录穿越（`http.Dir` + `filepath.Clean`，拒绝含 `..`）。
- 安全响应头：`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`、`Content-Security-Policy: default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' ws: wss:; style-src 'self' 'unsafe-inline'; script-src 'self'`（QR 库与 three 为本地文件；若内联引导脚本需用 nonce 或外置）。

### 13.4 隐私与数据

- 不注册账号、不收集姓名之外的个人数据；昵称仅存于房间内存与各设备 localStorage。
- 无分析、无遥测、无第三方请求；音频/three/QR 全部本地 vendored。
- relay 无持久化、无数据库；stdout 日志只含时间、方法、路径、状态码与房间码（不记 token、不记消息内容）。
- 手机 PWA 不申请无关权限；陀螺仪仅在用户点击后请求；不请求摄像头/麦克风（QR 由头显展示、手机用系统相机扫码，PWA 本身不调摄像头）。

---

## 14. 技术架构与实现约束

### 14.1 仓库结构（实现阶段创建）

```
laser-party-xr/
├── LICENSE                      # MIT
├── README.md
├── .gitignore
├── go.mod / go.sum              # module laser-party-relay; require gorilla/websocket v1.5.3（离线模块缓存可用）
├── relay/
│   ├── main.go                  # flags、静态服务、TLS、启动日志
│   ├── hub.go                   # Hub/Room/Member、房间码/token、生命周期
│   ├── ws.go                    # 升级、读写泵、信封、seq、Origin、限流
│   └── protocol.go               # 消息类型、校验、错误码
├── web/                         # 头显端 + 桌面回退（无打包器，ES modules）
│   ├── index.html
│   ├── css/hud.css
│   ├── js/
│   │   ├── main.js              # 启动、XR 能力检测、模式选择
│   │   ├── xr-session.js        # WebXR session（ar 优先/vr 回退）、reference space、pose
│   │   ├── scene.js             # three 场景、激光线段/辉光、玻璃面板、投影轮廓
│   │   ├── input.js             # pinch/控制器/鼠标键盘
│   │   ├── audio.js             # WebAudio cue 引擎
│   │   ├── i18n.js / strings.js
│   │   ├── net.js               # WS 客户端、重连
│   │   ├── ui/                  # 各屏幕 DOM/XR 面板
│   │   └── game/
│   │       ├── constants.js
│   │       ├── patterns.js      # 16 图案声明式参数与生成
│   │       ├── grid.js           # 网格/波次实例化
│   │       ├── collision.js      # 投影 + 胶囊/球 vs 线段 + 扫掠
│   │       ├── fairness.js      # 安全路径校验与回退
│   │       ├── scoring.js
│   │       └── round.js          # 回合状态机/调度/慢动作/冷却
│   └── vendor/
│       ├── three.module.min.js  # 复制自 pico-space-pro-kit/.../echo-garden/web/vendor（r17x，Copyright 2010-2025，MIT）
│       ├── three.core.min.js
│       ├── LICENSE-three.txt
│       └── qrcode.min.js        # qrcode-generator（MIT），实现时获取/ vendored
├── phone/
│   ├── index.html
│   ├── manifest.webmanifest
│   ├── sw.js                    # 可选缓存
│   ├── icons/
│   ├── css/phone.css
│   └── js/（join/role/console/board/summary/i18n/net/tilt）
├── assets/audio/cues/           # 从 pico-asset-library 复制的 CC0 文件
│   └── CREDITS.md（由 manifest 生成）
├── test/
│   ├── collision.test.js
│   ├── grid.test.js
│   ├── fairness.test.js
│   ├── scoring.test.js
│   ├── round.test.js
│   └── protocol.test.js
└── docs/
    └── GDD.md（本文件）
```

### 14.2 已核对的离线依赖事实

- Go：`go version go1.27.4 darwin/arm64`；`GOMODCACHE=/Users/ln/go/pkg/mod`；`github.com/gorilla/websocket@v1.5.3`（及 v1.5.1）已在缓存，`go mod tidy` 可离线完成（`GOFLAGS=-mod=mod GOPROXY=off` 兜底）。
- three.js：`/Users/ln/Developer/Personal/pico-space-pro-kit/examples/echo-garden/web/vendor/` 含 `three.module.min.js`、`three.core.min.js`、`LICENSE-three.txt`（MIT，Copyright 2010-2025 Three.js Authors）；实现时按任务要求复制到本仓库 `web/vendor/`，不修改、不依赖原目录。任务指定 r174；若 vendored 文件实际 revision 与 r174 不同，以该 vendored 副本为准并在 README 记录实际 REVISION（实现阶段核对 `REVISION` 常量）。
- 音频：manifest 共 218 条；本 GDD §11.2 选用的 cue 全部为 CC0-1.0，源文件存在于 `/Users/ln/Developer/Personal/pico-asset-library/audio/`。
- Node：`v26.13.1`，内置 `node --test`，测试零依赖。

### 14.3 关键实现约定

- 纯逻辑模块（`web/js/game/*.js`）使用 ESM、不 import three/DOM，以便 Node 直接测试；three 渲染层只读取 round 状态。
- 头显端为游戏权威；手机与 relay 均不含判定逻辑。
- 所有用户可见字符串走 i18n key，默认 `zh`，语言可切换并持久化；新增文案必须同时给中英。
- 不触碰 headset 设备、不扫描 home 目录；所有外部资产只从上述两个已指定路径读取。

---

## 15. 验收清单（Acceptance Checklist）

### 15.1 仓库与文档

- [ ] `/Users/ln/Developer/Personal/laser-party-xr` 为 git 仓库，默认分支 `main`，含 `.gitignore`；本 GDD 已提交（`docs: game design for Laser Party`）。
- [ ] `LICENSE`（MIT）存在；`web/vendor/LICENSE-three.txt` 与音频 `CREDITS.md` 齐备；README 含启动步骤。
- [ ] GDD 覆盖：完整流程、≥12 图案（实际 16）含参数、三档难度、计分连击、操作员冷却与平衡、命中规则（头胶囊/手球/宽限）、舒适规则、双端屏幕与全量中英字符串、音频 cue、协议表、安全、验收清单。

### 15.2 Relay

- [ ] `go build ./...` 与 `go vet ./...` 通过（离线模块缓存）；二进制单文件可运行。
- [ ] 默认监听 `127.0.0.1:8080`，外网不可达；`--lan` 监听 `0.0.0.0` 并打印 LAN URL 与 QR 内容。
- [ ] 静态服务：`/` → web、`/phone/` → phone、`/audio/` → 音频；目录穿越被拒；安全响应头存在。
- [ ] 房间码 4 位无易混字符；token 128-bit 且 QR URL 携带；错误 token/配对码被拒并计数限流。
- [ ] 信封 `{t,room,from,payload,seq}` 正确；seq 每房间单调；广播/单播路由正确；帧 >8KB 拒绝。
- [ ] 限流（join 失败、消息速率、reaction/chat、房间/成员上限）生效；断连成员清理；Host 断开 60 s 房间保留。
- [ ] 重启进程后房间全部消失（无持久化）；日志不含 token。

### 15.3 纯逻辑与测试

- [ ] `node --test test/` 全部通过（collision/grid/fairness/scoring/round/protocol）。
- [ ] 16 图案 × 3 难度 × 1000 种子公平校验 100% 通过；人为死局被校验器拒绝并触发安全回退。
- [ ] 碰撞边界用例（擦弹带、命中、无敌、扫掠防穿透）断言正确。
- [ ] 计分/连击倍率边界与 §6 表一致。

### 15.4 头显 Web 端

- [ ] three 本地 vendored（无 CDN 请求）；桌面 Chrome/Safari 打开可完整游玩（鼠标/键盘代理头部）。
- [ ] 支持 WebXR 的 PICO 浏览器可进入 immersive-ar（优先）或 immersive-vr 回退；pose 与投影映射正确。
- [ ] 16 图案按参数生成并播放预警→致命→消散；HUD 时间/分数/连击/护盾/冷却正确。
- [ ] pinch 与控制器扳机/菜单键可用；无手部追踪时控制器回退；桌面输入等价。
- [ ] 暂停冻结全部计时与冷却；恢复有稳定窗口。
- [ ] 中英切换完整无遗漏 key；默认中文；刷新语言持久化。
- [ ] 视觉为明亮 MR + 白玻璃面板 + 柔红/琥珀激光；2 m 外关键文字可读；无黑色边框面板。
- [ ] 坐姿模式可完整通关；无强制移动；减少动态效果生效；脉冲频率 ≤2 Hz。
- [ ] 音频 cue 全部从 `assets/audio` 播放且与 §11.2 对应；首次手势后出声；音量设置生效。

### 15.5 手机 PWA

- [ ] iOS Safari 与 Android Chrome 可打开；扫码 URL 自动带 token 加入；手动房间码+配对码流程可用。
- [ ] manifest 与图标存在；可添加主屏幕；SW 在 HTTPS 下可选缓存成功。
- [ ] 角色选择/席位唯一/转移/离开正确；操作员 16 按钮冷却+能量双门控；扫掠圆盘与倾斜（iOS 权限流程）可用；慢动作次数/冷却正确。
- [ ] 解说板实时状态与事件流延迟 < 300 ms（局域网）；表情/欢呼到达头显并显示/发声。
- [ ] 结算卡与头显数据一致；「轮到你」横幅正确；断连自动重连并追平状态。
- [ ] 触控目标 ≥44 px；中文默认；所有文案双语；弱网/后台恢复表现符合 §2.6。

### 15.6 端到端派对流程（验收走查）

- [ ] 一台机器运行 `relay --lan`（或 TLS），头显/桌面 web 创建房间 → 大厅显示码与 QR。
- [ ] 至少 2 部手机（iOS + Android）扫码加入，分别选操作员与解说；成员列表与角色实时正确。
- [ ] 校准 → 倒计时 → 完整 75 s 回合：操作员触发 ≥6 种图案、扫掠、慢动作；出现命中/擦弹/连击；手机与头显状态一致。
- [ ] 操作员尝试快速连点/触发高难组合：冷却/能量/公平回退保证不出现必死波。
- [ ] 回合结算卡双端显示；Host 切换下一位玩家；第二位玩家（手机成员）收到上场提示并完成回合。
- [ ] 全部回合后总榜与冠军卡正确；可再来一场；Host 关闭房间后手机收到 `room.closed`。
- [ ] 断网/杀进程/重连场景按 §2.6 表现；relay 重启后客户端能回到加入/重建流程。

### 15.7 性能与安全

- [ ] 头显 XR 稳定帧率（目标 72/90 Hz，无明显掉帧）；同屏光束 ≤40 段；state 广播 ≤15 Hz 且 <4 KB。
- [ ] relay 内存随房间/连接增长在 200 房间上限内可控；压测 50 房间 × 12 连接消息转发正常。
- [ ] 运行时无外部域名请求（浏览器网络面板验证）；CSP 无违规。
- [ ] 安全自查：默认仅环回；`--lan` 有明确提示；token 不出现在日志/URL 之外的位置；静态目录穿越测试通过。

---

## 16. v1 范围与后续

**v1 必须交付**：单 relay 二进制；web XR + 桌面回退；phone PWA；16 图案；三难度；计分连击；操作员全部能力与平衡；热座轮换；双端结算与总榜；中英双语；CC0 音频；`node --test` 逻辑套件；本验收清单全部 P0 项。

**明确不做（v1 out of scope）**：多用户世界锚点/多人同空间 MR；账号体系与云端持久化；互联网公网联机；原生 PICO APK（以浏览器 WebXR + PWA 交付）；自定义图案编辑器；实时语音；观众直播流；服务端权威模拟（Host 页面权威）。

**v1.1 候选**：relay 内置 TLS 证书管理与二维码直出；更多图案与主题色；手柄触觉编排；Service Worker 离线包；派对数据导出；按场地的激光平面校准辅助（平面检测）。

---

## 附录 A：术语表

| 术语 | 含义 |
|---|---|
| Host 主持人 | 头显端权威客户端/房间创建者 |
| Runner 本轮玩家 | 当前戴头显进行回合的人 |
| Operator 操作员 | 手机端导演角色，唯一席位 |
| Commentator 解说 | 手机端记分/反应角色 |
| Wave 波次 | 一个图案实例从预警到消散的完整生命周期 |
| Telegraph 预警 | 致命化前的虚线预览阶段 |
| Grace frames 宽限帧 | 开局/激活/命中后无碰撞的保护时间 |
| Fairness validator 公平校验器 | 生成后验证存在安全路径的纯逻辑模块 |
| Hot-seat 热座 | 玩家轮流戴头显 |
| Join token | QR URL 内嵌的每房间随机凭据 |

## 附录 B：参考资产

- three.js r17x（vendored 副本来源，MIT）：`/Users/ln/Developer/Personal/pico-space-pro-kit/examples/echo-garden/web/vendor/`
- CC0 音频清单：`/Users/ln/Developer/Personal/pico-asset-library/audio/manifest.json`（本 GDD §11.2 引用文件均为 CC0-1.0）
- Go 离线模块缓存：`/Users/ln/go/pkg/mod/github.com/gorilla/websocket@v1.5.3`
