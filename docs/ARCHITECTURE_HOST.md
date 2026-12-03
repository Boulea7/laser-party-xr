# 激光派对 Laser Party — 宿主架构调研：Vibe Lab 路线（A+C）

| 项 | 内容 |
| --- | --- |
| 文档版本 | v1.0（2026-12-04） |
| 文档性质 | 宿主形态调研与路线决策依据（只整理结论，不含运行时代码改动） |
| 推荐结论 | **A + C**：先做纯网页版 A 作为真机闸门与演示；Vibe Lab 主体做 C（Android 宿主内嵌中继，Kotlin 忠实移植优先） |
| 结论置信度 | **medium**（官方文档为当日抓取明文；关键 XR/后台行为仍缺本仓真机回执，见第 8 节实验） |
| 证据基准日 | 2026-12-04（官方页面当日抓取；本机引用当日逐一复核行号） |
| 上游规则依据 | [`/Users/ln/Developer/Personal/vibelab-starter/docs/VIBELAB_RULES.md`](../../vibelab-starter/docs/VIBELAB_RULES.md)（下称「规则」） |
| 关联文档 | [`GDD.md`](GDD.md)（游戏设计真相源）、[`../README.md`](../README.md)（路线图） |

> 证据标注约定：**[官方明文]** 官方页面 / 赛规 PDF / CLI 契约中可逐字查得；**[本机证据]** 本机已有项目、笔记与本仓代码的当日复核；**[实践推断]** 团队踩坑与工程经验，非平台承诺。

---

## 1. 一页结论

| 方案 | 形态 | 工期 | 可行性 / 风险 | 定位 |
| --- | --- | --- | --- | --- |
| **A 纯网页版** | Mac 跑现有 Go 中继，PICO 浏览器开 LAN 地址，手机扫大厅 QR | 0.5–1.5 人日 | 可行性高、风险低；**零代码改动** | 开源、演示、录屏，以及所有后续方案的**真机闸门**；不上 Vibe Lab（纯 WebXR 参赛资格待确认，规则待复核 #8） |
| B Android 宿主 + WebView 承载 `web/` | 薄 APK 内嵌 WebView 跑现有前端 | 2–4 人日 | 单独使用有硬伤：本机证据显示 WebView 内 XR 会话可能停在 `none`；且仍依赖笔记本中继，审核员无法独立走通主流程 | 只能作为 C 的壳内承载候选 / 调试路径，**不作为交付形态** |
| **C Android 宿主内嵌中继** | Kotlin 薄壳 + 预建 `web/`、`phone/` 产物 + 壳内局域网中继 | Kotlin 移植 **10–16 人日**；Go 二进制捷径 6–9 人日但风险高 | 满足 Vibe Lab 一仓一应用等硬红线；主要风险是 XR 切浏览器后壳进程后台网络/回收，须前台服务持有服务 | **推荐的 Vibe Lab / Space Program 主体**；中继用 Kotlin 忠实移植（推荐），Go arm64 打包仅作时间盒备选 |
| D 原生 Spatial Compose 重写游戏层 | Spatial SDK + Compose 重写渲染与输入，移植纯内核 | 16–26 人日 | 头部位姿与基础 3D 渲染已有本机先例；激光网格所需发光线段/加色/辉光未验证；工期超出剩余 15 天 | 不建议赶本次截止；仅当官方裁定 `webxr_android_hybrid` 不属于规则定义的四种作品类型时才必须启动 |

**推荐路径 A+C**：本周内先用约半天做完实验 E0（A 的真机闸门），拿到 `navigator.xr` 与沉浸会话的第一手证据；若 A 通过且用户拍板，立即启动 C1（Kotlin 移植中继 + 薄壳），目标 12-07 前关键实验通过、12-14 前出可装包、12-15/16 提交，留约 3 天审核缓冲。

---

## 2. 时间窗与仓库现状

### 2.1 截止日历（规则 §8.1，[官方明文] [赛规 PDF](https://spaceprogram-cn.picoxr.com/docs/pico-space-program-rules.pdf) · [赛事官网](https://spaceprogram-cn.picoxr.com/)）

- 今天 **2026-12-04（周五）**；Space Program 2026 中国区报名及作品提交截止 **2026-12-19 09:00（UTC+8）**，剩 **15 天**。
- 评审初筛 12-19 至 12-23；决赛入围公布 12-24；决赛路演 12-26（北京大钟寺）。
- **线下真机调试场**：2026-12-04 至 12-18，仅**周五/六/日**，北京/上海/广州字节办公室，每天 3 个时段 × 2 小时、每城每时段 ≤ 3 组，**先约先得**。今天 12-04 正是周五，本周末 12-04–06 是第一个窗口，是当面确认参赛资格与真机验证的最佳渠道。
- 赛事设**三条赛道**：Spatial 空间应用创作、Unity 空间应用创作、沉浸内容创作（官方规则 PDF（2026-12-04 核对））；规则另定义**四种作品类型**，均为 SDK 形态：① Android 空间应用（Android Spatial SDK / Kotlin Compose）；② Unity 空间应用（PICO Spatial 模式）；③ Unity XR 应用（OpenXR / PICO XR 全沉浸）；④ Unreal XR 应用（③④同属沉浸内容赛道）。**纯 WebXR 网页不属于四种作品类型任一 SDK 形态 → 参评资格待官方确认（规则待复核 #8）**；规则 §2.3 已建议 hybrid 形态先上 Vibe Lab 收 Star。

### 2.2 本仓现状（2026-12-04 当日复核，[本机证据]）

- 仓库 `/Users/ln/Developer/Personal/laser-party-xr`，分支 `main`，HEAD `16367bb`（`fix(ui): readable score popups, glowing lasers and SVG icons`，2026-12-04 06:04 +0800），工作区干净；**无 git remote**。
- GitHub 实测（`gh`）：`Boulea7/laser-party-xr` 不存在；`Boulea7/neon-coaster-xr` 已公开（2026-12-03 推送）。Vibe Lab 只收 **GitHub 仓库 URL + 完整 40 位 Commit ID**（规则 §0、§2.1 R1–R2），因此提交前必须先获用户授权创建公开仓并推送（见第 7 节决策①）。
- 测试基线：调研复跑 `node --test test/` 为 **99/99 通过**、`(cd relay && GOPROXY=off go test ./...)` 通过；本文落盘前在 HEAD `16367bb` 复跑：Node 为 **107/107 通过**（该提交新增 `test/float-popups.test.js` 8 个用例），Go 侧 `GOPROXY=off go test ./... -count=1` 通过（relay 包 5.5s；`relay/*_test.go` 共 **45 个 `Test` 函数**）。
- Go 中继交叉编译产物 `/tmp/lp-relay-arm64`：`ELF 64-bit LSB executable, ARM aarch64, statically linked`，11,185,783 字节（约 11.2 MB）；当日解析程序头确认 **3 个 `PT_LOAD` 的 `p_align` 均为 `0x10000`（64 KiB）**，满足 Vibe Lab 16 KB 线（LOAD 对齐 ≥ `0x4000`，规则 §3.5）。

---

## 3. 方案 A：纯网页版（0.5–1.5 人日，可行性高、风险低）

### 3.1 路径（零代码改动）

1. Mac 上构建并启动中继：`./relay/bin/laser-party-relay --lan`（绑定 `0.0.0.0`，横幅打印局域网 URL）；若要规避明文 HTTP 的安全上下文问题，改用 `--lan --tls-auto`（见 3.3）。
2. 头显用 **PICO 浏览器**（包名 `com.picoxr.browser`）打开 Mac 的 LAN 地址，例如 `http://192.168.x.x:8080/`，在大厅创建房间。
3. 手机连接同一 Wi-Fi，扫描头显大厅展示的 QR（QR URL 内嵌一次性房间令牌，扫码直达 `/phone/?room=CODE&token=...`），加入操作员/观众席位，走完整对局。

### 3.2 代码机制锚点（当日复核）

- **QR 内容按请求 Host 拼接**：`relay/ws.go:116` 的 `advertisedBase(r)` 在未设 `--base-url` 时返回 `scheme://` + `r.Host`（TLS 或 `--tls-auto` 时 scheme 为 `https`）；`relay/ws.go:127` 的 `joinURL` 拼出 `<base>/phone/?room=<code>&token=<token>`；`relay/qr.go:89` 的 `handleQR` 校验房间令牌后把该 join URL 渲染为 SVG QR。建房响应 `POST /api/room` 同样用 `advertisedBase` 生成 `joinUrl`/`qrSvgUrl`（`relay/server.go:243-254`）。
- **头显 WS 取当前页面 host**：`web/js/net.js:29-32` 的 `HostNet.wsURL()` 返回 `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`，因此头显从哪个地址打开页面，WS 就连哪个地址。
- **XR 能力检测依赖安全上下文**：`web/js/input.js:73-79` 的 `detectXR()` 首先要求 `typeof navigator !== 'undefined' && navigator.xr`，随后分别 `isSessionSupported('immersive-ar')`、`('immersive-vr')`；`navigator.xr` 不存在时直接回退桌面/非 XR 路径。

### 3.3 官方依据与团队先例

- **[官方明文]** PICO 官方 Web 文档 <https://developer.picoxr.com/document/web/>（2026-12-04 抓取；中文页元数据标注 2026-12-01 更新）：PICO OS 6 的三种运行时——**Web App Runtime、PICO Browser、WebView**——均支持通过 WebXR API 启动沉浸会话（同 URL 页内 `webxr_os6_intro` 逐字说明；中文 `/document/web/` 运行时清单第 5 项为 WebXR API）。
- **[本机证据]** 团队项目 Neon Coaster 已在 PICO Browser（`com.picoxr.browser`）中跑通 `immersive-vr` / `immersive-ar`：`/Users/ln/Developer/Personal/neon-coaster-xr/README.md:92`（中文）与 `:235`（英文）均记载 APK 经 `http://127.0.0.1:18477/` 提供游戏，「如果内嵌 WebView 缺少相应能力，应用会将同一条路线交给 PICO 浏览器」，浏览器站台请求 `immersive-vr` 或 `immersive-ar` 会话。该仓 `Boulea7/neon-coaster-xr` 已公开。

### 3.4 风险与缓解

- **主要风险**：LAN 明文 HTTP 不是安全上下文，部分浏览器在非安全上下文下不暴露 `navigator.xr`（本仓 `web/js/input.js:73` 直接依赖它）。这是 A 路线唯一的关键未证实点，由实验 E0 裁定。
- **缓解一（推荐先试）**：`relay --lan --tls-auto` 启动临时自签 ECDSA 证书——`relay/main.go:254` 的 `ephemeralSelfSignedCert()` 在内存中生成证书，覆盖 `localhost` 与**全部当前局域网 IPv4 地址**，启动横幅打印指纹；头显 PICO 浏览器首次访问时信任该证书（或按指纹核对），使页面处于安全上下文，WS 自动升级为 `wss`。
- **缓解二**：用 `adb reverse tcp:8080 tcp:8080` 让头显经 loopback 访问 Mac 中继（loopback 是 W3C 安全上下文），配合 `--base-url` 保证 QR 地址对手机可用需另行处理（`adb reverse` 只解决头显侧；手机仍需 LAN 地址，故该手段更适合单独验证头显 XR 能力）。按任务约束，本次调研与文档整理**未运行任何 adb 命令**（头显正被使用）。
- 其他风险均为已知运维项：`--lan` 把服务暴露给可信局域网（README「安全说明」已警告勿在公共网络运行）；中继无持久化、无遥测。

### 3.5 定位

A **不占 Vibe Lab 关键路径**，随时可做，产出真机演示与录屏（也是规则 §8.2「核心功能真实可用、能完成主要使用流程」的最好素材）。它同时是 C/D 所有后续方案的**真机闸门**：先证明本仓 `web/` 在 PICO OS 6 浏览器里的 WebXR 表现（双眼立体、头部位姿驱动 2 m 平面、手机全流程），再决定壳的承载方式。A 本身**不上 Vibe Lab**：纯 WebXR 形态的 Space Program 参赛资格待官方确认（规则待复核 #8）。

---

## 4. 方案 B：Android 宿主 + WebView 承载 `web/`（2–4 人日；单独使用有硬伤）

### 4.1 官方口径与本机证据的矛盾

- **[官方明文]** PICO 现文档称 PICO OS 6 内嵌 WebView 也支持标准 WebXR 进入全空间（<https://developer.picoxr.com/document/web/> 运行时清单含 WebView）。
- **[本机证据] 反向证据一：WebView 内 XR 会话可能不成立。** `/Users/ln/Developer/Personal/pico-space-pro-kit/docs/DEVELOPER_FIELD_NOTES.md:34` 记录一次原生 APK WebView 游戏真机实测：「一次游戏实测里，页面报告支持沉浸式 VR，单目窗口也有动画，**活动 XR 会话仍为 `none`**」；同段强调「验收沉浸显示时，要在实际进入后记录会话模式与双眼呈现」。
- **[本机证据] 反向证据二：团队生产壳已用 JavascriptInterface 把 XR 按钮跳 PICO 浏览器。** Neon 的 `/Users/ln/Developer/Personal/neon-coaster-xr/android/app/src/main/kotlin/dev/neoncoaster/xr/MainActivity.kt:58-92` 暴露 `@JavascriptInterface openPicoBrowser(...)` / `openPicoBrowserWithSettings(...)`，把 `full_vr`/`comfort_vignette`/`mr_passthrough` 映射为 `immersive-vr`/`immersive-ar` 并构造带参 URL，在 `runOnUiThread { launchInPicoWebXrBrowser(targetUrl) }`（调用点在 `:92` 附近；跳转实现见 `:200-223`）；README `:92`/`:235` 的措辞是「**如果内嵌 WebView 缺少相应能力时**」才跳浏览器——即 WebView 路径在团队真机上不可靠。
- **[本机证据] 反向证据三：PICO OS 6 内嵌 WebView 有独家渲染坑。** `/Users/ln/Developer/Personal/pico-space-pro-kit/docs/PITFALLS_AND_HARDWARE_BUGS.md` §3.6（`:340` 起）记录：`SpatialLaunchActivity` 通过空间合成器挂载窗口时把宿主 `DecorView` 保持在 `View.INVISIBLE`，裸 `WebView` 的 Chromium `AwContents` 继承不可见状态，`document.visibilityState === "hidden"`，渲染/合成降为 **0 FPS 空白**（根 CSS 缺视口高度时 `#root` 还会塌成 height:0）；根治模板是 `SpatialVisibleWebView` 子类（覆写 `VISIBLE` + `LAYER_TYPE_HARDWARE` + `onResume()`，见 `:349-352` 起）并在 Manifest 为 application/LaunchActivity 配 `Theme.Translucent.NoTitleBar.Fullscreen` 与 `hardwareAccelerated="true"`（总表第 22 行）。

### 4.2 即使 WebView XR 成立，B 仍有交付硬伤

B 只解决「头显端怎么跑 `web/`」，**没有解决中继归属**：游戏主流程要求手机扫码加入，而 B 形态下中继仍跑在笔记本/Mac 上。Vibe Lab 审核员安装 APK 后，身边没有这台笔记本、也不在同一局域网时，无法独立走通「建房 → 手机加入 → 对局」主流程，直接触碰规则 §8.2 准入门槛第 2 条（核心功能真实可用、能完成主要使用流程）与审核拒绝风险。

**结论**：B 不作为独立交付方案。它的两个零件——「WebView 承载静态前端」与「XR 能力不足时跳 PICO 浏览器」——会被 C 的壳复用；WebView XR 是否可用由实验 E1 裁定，决定 C 的壳内承载策略。

---

## 5. 方案 C：Android 宿主内嵌中继（推荐的 Vibe Lab 主体）

### 5.1 规则硬红线（提交前必须全部满足）

依据规则 §0、§2.1（R4–R7）、§3.1、§3.3、§3.5、§7.4、§8.1–8.2，官方来源：[发布指南](https://developer-cn.picoxr.com/document/distribute/upload-to-vibelab/) · [提交要求](https://developer-cn.picoxr.com/document/distribute/pico-vibelab-requirements/) · [中国大陆内容准则](https://developer-cn.picoxr.com/document/distribute/content-review-for-mainland-china/) · [赛规 PDF](https://spaceprogram-cn.picoxr.com/docs/pico-space-program-rules.pdf)。

1. **一仓一应用**：一个 GitHub 仓库只放一个应用；**仓库根就是 Gradle 工程根**（R4）；提交完整 Gradle 工程，保留 `gradle/wrapper/` 与 `gradlew`（R5）；工程内**只有一个 `com.android.application` module**，额外模块只能是 `com.android.library`（R6）；产物仅 **APK**，不支持 AAB/Split（R7）。
2. **云工具链**：云端 **JDK 17**、**Gradle wrapper 8.13**、**AGP 8.13.x**；`compileSdk/targetSdk = 35 或 36`、`minSdk ≤ 35`；Java/Kotlin target ≤ 17；**ABI 仅 `arm64-v8a`**。
3. **构建禁令**：依赖只能来自公开 Maven（PICO SDK 走 `https://artifact.bytedance.com/repository/Volcengine`，另有 `google()`/`mavenCentral()`/`gradlePluginPortal()`）；禁止 `mavenLocal()`、私有凭据、内网源；**云构建不调用 Node**——`web/` 与 `phone/` 必须作为**预建静态产物入库**（本仓前端本就是无构建原生 ESM + vendored three.js，直接拷贝进 `assets/` 即可，无需 Node 构建步骤）。
4. **原生库对齐**：APK 内 `lib/arm64-v8a/` 每个 `.so` 的 LOAD 段对齐 **≥ `0x4000`（16 KB）**，并做 `zipalign -c -P 16`；推荐 `useLegacyPackaging=false`。本仓 Go 产物实测 `0x10000` 过线（见 2.2）。注意规则 §3.5 同时记录官方当前 Agent Prompt 矩阵对 16KB 为 `warn`、Starter 校验器按 `enforce` 实现，云端是否硬卡为待复核 #4——按更严口径准备。
5. **签名与密钥**：APK 由 Vibe Lab 统一签名；仓库不得含 `local.properties`、keystore、签名密码、token、`.env`；Android Spatial 构建脚本不得配置 release 签名（签名文件缺失也必须能构建成功）。
6. **提交物**：GitHub 仓库 URL + 40 位 Commit ID；GitHub 单文件 ≤ 100 MB（本仓最大产物为 11.2 MB Go 二进制与数 MB 媒体，远低于线）。包名首次提交前定好且不可再改（R11，不能沿用模板默认包名）。
7. **内容合规**：须有**可正常打开的简体中文隐私政策**（规则 §7.4，说明处理目的/方式/范围、权限、第三方共享、用户权利与投诉渠道）；本应用服务全在局域网、无账号、无持久化、无遥测、不接第三方 SDK（除 Maven 库），隐私政策内容简单，但 Vibe Lab 表单是否强制该页为**待复核 #11**，按「必备」准备最稳。游戏类不得含广告；UGC（昵称/弹幕/表情）需有过滤与举报机制——本仓已有名称清洗与限流，C 移植时保留。
8. **赛事准入**：规则 §8.2 统一门槛含「连续运行 30 分钟无崩溃、卡死或数据丢失」，C 必须安排 30 分钟 soak（实验 E2）。

### 5.2 目标架构与一个必须处理的 QR/Host 细节

```
PICO Space Pro（一台头显）
├── Android 宿主壳（唯一 com.android.application，Kotlin）
│   ├── 前台服务 ForegroundService：持有局域网 HTTP + WebSocket 中继（C1 移植 relay）
│   │     ├── 静态服务 assets/web/（头显权威客户端，预建入库）
│   │     ├── 静态服务 assets/phone/（手机 PWA，预建入库）
│   │     ├── /api/room、/qr.svg、/healthz、/ws（房间/凭据/限流/席位回收等价移植）
│   │     └── 绑定 0.0.0.0:<port>（手机经头显 LAN IP 访问）
│   └── 承载方式二选一（由 E1 裁定）：
│         (a) 壳内 WebView（需 SpatialVisibleWebView 模板规避 0FPS 坑，且 XR 会话成立）
│         (b) XR/沉浸按钮经 JavascriptInterface 跳 PICO Browser（Neon 已验证模式）
└── PICO Browser 或 WebView 打开 http://<头显 LAN IP>:<port>/   ← 必须用 LAN IP，不能用 127.0.0.1
手机（同一 Wi-Fi）
└── 扫头显大厅 QR → http://<头显 LAN IP>:<port>/phone/?room=CODE&token=...
```

**QR/Host 细节（移植时最容易踩的坑）**：现有中继的 QR 内容由请求 Host 决定（`relay/ws.go:116-130`、`relay/qr.go:104`）。在 C 形态下，如果头显浏览器用 `http://127.0.0.1:<port>/` 打开大厅，生成的 QR 会编码 `127.0.0.1`，手机扫码后指向手机自身而失败。因此：

- 运行规程上，头显浏览器必须用**头显自身的局域网 IPv4** 打开（与 A 路线用 Mac LAN IP 同理）；中继绑定 `0.0.0.0`。
- Kotlin 移植时建议把 `advertisedBase` 增强为「枚举本机 LAN IPv4 自动选择 + 可配置 base-url 覆盖」，与 `relay/main.go:252-254` 自签证书枚举全部 LAN IP 的思路一致；或在壳启动时把检测到的 LAN URL 直接传给 WebView 作为起始地址。
- 若采用「跳 PICO 浏览器」模式，Neon 的先例是壳内 `LocalGameHttpServer` 仅监听 `127.0.0.1` 并让浏览器开 `http://127.0.0.1:18477/`（同机回环可达）；但本游戏**手机必须跨设备访问**，所以 C 的中继不能只听 loopback，必须听 LAN 接口。

### 5.3 C1：Kotlin 忠实移植中继（推荐，10–16 人日）

**移植规格完备，且有 45 个 Go 测试作为 parity 规格。** 中继七个核心文件共 **3,224 行**（当日 `wc -l` 复核，与调研一致）：

| Go 文件 | 行数 | 职责 | 对应测试 |
| --- | --- | --- | --- |
| `relay/main.go` | 303 | flag、HTTP server 超时、`--lan`/`--tls-auto`、自签证书、启动横幅 | — |
| `relay/hub.go` | 690 | 房间/成员表、janitor 清扫、离线席位回收、凭据 SHA-256 哈希、限流表 | `security_test.go`（9）、`ws_test.go` 等 |
| `relay/server.go` | 386 | 路由、静态文件、安全头（CSP 等）、QR 限流包装、建房 API | `server_test.go`（9） |
| `relay/ws.go` | 1048 | WS 升级、join/host.resume、身份绑定、消息路由与校验、advertisedBase/joinURL | `ws_test.go`（13）、`unicast_test.go`（1） |
| `relay/ratelimit.go` | 249 | 滑动窗口、加入失败封禁、令牌桶、Prune | `security_test.go` 等 |
| `relay/protocol.go` | 398 | 信封/载荷类型、正则校验、名称清洗 | `protocol_test.go`（10） |
| `relay/qr.go` | 150 | 纯 Go QR SVG 渲染（skip2/go-qrcode） | `qr_test.go`（3） |

测试合计 45 个 `Test` 函数，覆盖：凭据哈希与 memberToken 恒定时间校验、主机身份防冒充、每 IP 升级/建房/QR 限流、加入失败封禁、每连接/每操作员令牌桶、席位释放与成员清扫、Origin 校验、patternId 全动作校验、主机角色不可变、限流器 Prune。移植时应把这些用例逐条翻译为 JVM 单元测试（或用同一组输入/期望做 parity 夹具），这是控制 10–16 人日工期与行为偏差的关键。

**技术选型**：

- WebSocket：Maven Central 的 `org.java-websocket:Java-WebSocket`（纯 Java，可在 Android 前台服务中运行；注意其线程模型与本仓 writePump/慢消费者队列的等价实现）。
- HTTP 静态服务 + API + QR SVG：可直接复刻团队两个**纯 Kotlin 裸 `ServerSocket` 局域网服务先例**，不必引入 Ktor/Netty（云构建依赖面越小越好）：
  - Neon `/Users/ln/Developer/Personal/neon-coaster-xr/android/app/src/main/kotlin/dev/neoncoaster/xr/LocalGameHttpServer.kt`：裸 `ServerSocket` + accept 线程 +  worker 线程池的 HTTP/1.1 静态服务，从 `assets/web/` 提供离线游戏；类注释明确写道：**「Serving over `127.0.0.1` satisfies the W3C Secure Context requirement so both embedded WebView and PICO OS 6 Browser (`com.picoxr.browser`) unlock full OpenXR `immersive-vr` and `immersive-ar` passthrough sessions 100% offline.」** 生命周期由同目录 `NeonCoasterApp.kt:11-16` 持有（`lateinit var localServer`），`MainActivity.kt:30` 注释引用。
  - GazeDrop `/Users/ln/Developer/Personal/gazedrop-xr/android/app/src/main/kotlin/dev/gazedrop/xr/network/LocalPeerReceiverServer.kt`：另一个裸 `ServerSocket` 局域网接收服务先例（含协程作用域与并发 Map）。
- QR：用 ZXing（`com.google.zxing:core` + Android 嵌入或直接生成位图/SVG），或照 `relay/qr.go` 的 SVG 路径用 Kotlin 字符串/SVG 渲染等价实现（QR 编码算法本身可复用成熟库，SVG 外壳自绘）。
- 前端产物：把 `web/`（含 `vendor/three`、`audio/cues`）与 `phone/` 原样放入 `app/src/main/assets/`，由 Kotlin 静态处理器按现有路由（`/`、`/phone/`、`/audio/`）提供；CSP 等安全响应头在 Kotlin 侧等价设置。

**权限与审核面**：`INTERNET` 是安装时普通权限（Neon `/Users/ln/Developer/Personal/neon-coaster-xr/android/app/src/main/AndroidManifest.xml:4` 已声明 `<uses-permission android:name="android.permission.INTERNET" />`）；服务全部在局域网、无持久化、无遥测、不连外部服务，审核风险**中低**。需要新增的是前台服务权限与类型（见 5.5）。

### 5.4 C2：Go arm64 二进制打包捷径（6–9 人日，风险高，仅时间盒备选）

- **已验证的有利条件 [本机证据]**：`/tmp/lp-relay-arm64` 为静态链接 ARM64 ELF，11.2 MB，三个 PT_LOAD 对齐 `0x10000`（过 16 KB 线）；Go 中继本身已被 45 个测试与本仓 99/107 个前端测试间接覆盖，协议行为零移植偏差。
- **做法**：把可执行文件改名为 `lib*.so` 放入 `app/src/main/jniLibs/arm64-v8a/` 随 APK 分发，壳启动时用 `ProcessBuilder` 从原生库路径拉起，Kotlin 壳只负责 WebView/浏览器与生命周期。
- **风险（均有本机证据或平台政策依据）**：
  1. **Android 16 Phantom Process Killer**：`/Users/ln/Developer/Personal/pico-space-pro-kit/docs/PITFALLS_AND_HARDWARE_BUGS.md` 总表第 15 行与 §2.3（`:164`）记录 Android 16 `ActivityManager` Phantom Process Killer 默认上限仅 32 个子进程，后台服务跑几分钟可能被 `SIGKILL`（团队在 Termux/后台服务上实测）；`ProcessBuilder` 拉起的 Go 进程正是子进程。
  2. **SELinux 执行路径**：从 `jniLibs` 解压/映射的 `.so` 路径执行改名可执行文件可能被 SELinux 拒绝（`execve` 权限/文件上下文），需要真机日志确认；`extractNativeLibs` 与打包方式也影响路径。
  3. **人工审核与云打包风险**：把可执行文件伪装成 `.so`、运行时拉起本地服务，可能触发 Vibe Lab 人工审核对「未知原生可执行 / 本地监听服务」的质疑；云端自动打包/校验脚本若检查 ELF 符号或 `.so` 用途也可能失败。团队此前无真实 Vibe Lab 云打包/审核回执（规则 §7.2、待复核 #7），首次提交不宜叠加这类高不确定性。
- **定位**：仅当 C1 Kotlin 移植在 12-07 前明显延期、且用户选择抢截止时，作为**时间盒 ≤1 天的探针备选**（实验 E3）；探针任一硬阻即回退 C1 或退回 A + 线下/工单渠道。

### 5.5 主要工程风险：XR 切浏览器后的后台网络与进程生命周期

C 采用「XR 会话跳 PICO 浏览器」模式时，沉浸会话运行在 PICO Browser 进程，宿主壳进程退到后台；而中继 ServerSocket 与 WS 连接由壳内前台服务持有。后台 UID 的网络策略与进程回收是 C 的头号工程风险。

- **[本机证据]** `/Users/ln/Developer/Personal/pico-space-pro-kit/docs/WIRELESS_AND_NETWORKING.md:210` 记录同一台 Space Pro 上的对照：后台测试应用生效限制为 `APP_BACKGROUND` 时，同一 UID 系统 DNS 三个公开域名全部解析失败、向 VPN 解析器发 UDP 得 `EPERM`；**只启动该应用的标准短时前台服务后，生效限制变为 `NONE`**，域名解析与 HTTPS 证书全部恢复；复现可用 `dumpsys netpolicy` 核对取样时应用处于后台/前台服务/前台界面。
- 同文 `:212` 记录空间窗口管理器关闭主窗口后 Android 以 `STOP APP` 终止同包进程与前台服务（FlClash 案例），说明 PICO 空间窗口生命周期与普通手机不同。
- **缓解设计**：用**前台服务（Foreground Service）**持有 `ServerSocket`、accept 线程、WS hub 与服务生命周期，而不是放在 Activity/Application 普通线程；按目标 SDK 35/36 声明正确的 FGS 类型与权限（局域网服务可评估 `connectedDevice` 或 `dataSync` 类型及 Android 14+ 的运行时要求，需真机验证）；在壳内提供常驻通知/空间窗口状态处理；进程被杀后的恢复策略（服务重启 + 手机凭 memberToken 重连，本仓协议已有 60 s 主机宽限与 3 分钟成员清扫，移植时保留参数）。
- 若 E1 证明壳内 WebView 可直接进 XR，则游戏与中继同进程，后台问题大幅简化（但仍需处理 WebView 0FPS 坑与 XR 会话期间的生命周期）。

### 5.6 C 的排期建议（倒排）

| 日期（2026-12） | 里程碑 |
| --- | --- |
| 12-04（周五，今天）–12-06（周日） | 做 E0（A 真机闸门）；预约本周末线下真机场；用户拍板第 7 节四项决策；授权建公开仓 |
| 12-07（周一）前 | E0/E1/E2 最小实验出结论；C1 骨架（Gradle 工程根、单 application module、assets 产物、Kotlin HTTP 静态服务）跑通壳内首页 |
| 12-08 – 12-13 | Kotlin 移植 hub/ws/protocol/ratelimit/qr + 45 测试 parity；前台服务；手机扫码全流程 |
| 12-14（周一）前 | 出可装 APK：`./gradlew assembleRelease` 本地通过、16KB/zipalign 自检、E2 的 30 分钟 soak 通过、简体中文隐私政策页就位 |
| 12-15 – 12-16 | 建仓推送、填 Vibe Lab 表单（仓库 URL + 40 位 Commit）、提交云打包 + 人工审核；同步约线下场/工单确认赛道资格 |
| 12-17 – 12-18 | 缓冲：处理云打包错误日志/审核拒绝返工（规则允许截止前修改重提，最后一次有效提交进评审） |
| 12-19 09:00 | 硬截止 |

团队此前**没有真实 Vibe Lab 云打包/审核回执**（规则 §7.2、§10 待复核 #7：官方口径「24 小时内见面」但实际时长与云打包失败率无本团队数据），首次提交失败返工风险高，因此 12-15/16 提交、留约 3 天缓冲是必要的；若 12-07 前 E0/E2 未通过或 C1 骨架受阻，应及时收缩为「A 演示 + 线下场确认资格 + 下一周期」，不要硬赶。

---

## 6. 方案 D：原生 Spatial Compose 重写游戏层（16–26 人日，不建议赶截止）

### 6.1 已被本机在研应用证实可用的 API

- **头部位姿（世界系米制）**：`/Users/ln/Developer/Personal/netsight-mr/android/app/src/main/kotlin/dev/netsight/mr/spatial/SpatialTrackingController.kt:340-355` 声明 `HMDTrackingProvider` 等 provider 并在 `start()` 中 `HMDTrackingProvider().also { it.start() }`；`:446-473` 在 `hmdTrack.dataFlow.collect { data -> ... val pose = data.hmdPose ... pose.position.x/y/z、pose.rotation }` 中拿到世界坐标米制位姿与旋转，并转成头部射线 `RayPose`。这正是激光派对「头部胶囊在 2 m 激光平面上闪避」所需的输入。
- **Manifest 权限与 experimental meta-data**：`/Users/ln/Developer/Personal/wordspace-xr/docs/dev/SPATIAL_API_NOTES.md` §2.3（`:213` 起）列出精确 manifest 要求，含 `android:name="pico.spatial.use_experimental_api"` 的 meta-data（`:242-243`，Spatial SDK 6.3.4+ 实验 API 必需）。
- **3D 渲染与变换**：`/Users/ln/Developer/Personal/gazedrop-xr/android/app/src/main/kotlin/dev/gazedrop/xr/spatial/StageMarkScene.kt:50-80` 展示 `SpatialViewContent` 中 `MeshResource.createSphere(.018f)` + `UnlitMaterial.create()` + `ModelEntity(mesh, material)`，并用 `TransformComponent` 设置 `Vector3(x,y,z)`；相机锚点用 `AnchorTarget.createCameraTarget()` 加位置偏移（`:58-62`）。

### 6.2 未验证缺口与工作量

- 激光网格的核心视觉是**大量发光线段、加色混合、柔红/琥珀 bloom-lite 与程序化网格**；Spatial ECS 没有现成 bloom，程序化线段网格（LineSegment/批量发光线）未在本机项目验证，可能需要自定义材质/网格或退回 `SpatialView` 内嵌入 WebView/GL  surface——那又回到 B 的承载问题。
- 可机械移植的部分是纯内核：`web/logic/` 8 个 ES 模块约 2.9k 行（`patterns.mjs` 836、`round.mjs` 681、`fairness.mjs` 403、`strings.mjs` 300、`collision.mjs` 284、`constants.mjs` 193、`scoring.mjs` 126、`rng.mjs` 54；调研统计 2,927 行，本文 `wc -l` 复核合计 2,877 行，差异为统计口径），覆盖 16 图案、时间展开可达性、碰撞、计分、回合引擎；`test/` 的 107 个 node 测试与 `scripts/fairness-matrix.mjs` 可作为 Kotlin 移植的 parity 规格。
- 但渲染重写 + 手柄/手势输入适配（本仓 `web/js/input.js` 的 XR 控制器/手部球体逻辑）+ 规则 §8.2 的 30 分钟 soak + 云打包与审核，合计 **16–26 人日**，超出 12-04 至 12-19 的 15 天窗口（且线下真机调试只有周末三个窗口）。

### 6.3 启动条件

D **仅在官方裁定 `webxr_android_hybrid`（或 C 的薄壳形态）不属于 Space Program 四种作品类型时才必须启动**（官方规则 PDF（2026-12-04 核对）：三条赛道、四种作品类型，作品类型均为 SDK 形态；纯 WebXR/hybrid 资格为待复核 #8；规则 §2.3 建议 hybrid 先上 Vibe Lab 收 Star）。本周末线下北京/上海/广州字节办公室真机场是当面确认该资格的最佳渠道（实验 E4）；若资格被否且团队决定参赛，D 应作为下一周期主体而非本次赶工。

---

## 7. 截止影响与需要用户拍板的决策

A 不占关键路径，随时可做并产出演示/录屏；C 的倒排见 5.6。需要用户拍板：

1. **GitHub 仓库与推送授权**：是否授权创建公开仓库 `Boulea7/laser-party-xr` 并推送当前 `main`（Vibe Lab 只收仓库 URL + 40 位 Commit；当前仓无 remote；`gh` 实测该仓名不存在，`Boulea7/neon-coaster-xr` 已公开可作账号与流程参照）。本次调研全程只读、未做任何修改或推送；本文档为工作流指定的文档整理提交，同样**不 push**。
2. **赛道策略**：先以 Kotlin 薄壳（`tech_stack` 按 Vibe Lab 表单口径选「Android Spatial」或自定义 ≤10 字符的 hybrid 串——注意 Neon 的 `webxr_android_hybrid` 长 20 字符，不满足网页表单自定义 ≤10 字符口径，规则 §2.3/待复核 #8 有记录）上 Vibe Lab，并经本周末线下场/工单确认参赛资格；还是直接投入 D 原生重写。
3. **C 的中继实现路线**：Kotlin 忠实移植（推荐，审核与进程安全、有 45 测试 parity 与两个本机先例，10–16 人日）还是 Go arm64 二进制打包（快 6–9 人日但有 Phantom Killer/SELinux/审核三重风险，仅时间盒备选）。
4. **线下真机时段预约**：是否预约本周末（12-04–06）北京/上海/广州字节办公室的线下真机调试时段（先约先得）；头显当前正被占用，调研按要求未运行任何 adb，E0/E1/E2 需空闲头显或线下场执行。

---

## 8. 需要真机验证的最小实验

以下实验按「先 A 闸门、再 C 关键风险」排序；每个实验都给出记录项与通过判据，结果应回填本文档或单独的真机记录。所有 adb/真机操作需在头显空闲且获授权后进行；本调研阶段未运行 adb。

### E0 — A 路线 WebXR 真机闸门（约半天，需空闲 PICO Space Pro；最高优先级）

**目的**：裁定明文 HTTP 安全上下文假设与本仓 `web/` 在 PICO OS 6 PICO Browser 上的真实 WebXR 能力，同时产出演示/录屏。

**步骤与记录项**（即推荐路径的第一个最小实验）：

1. Mac 分别以两种模式启动中继并记录 Mac 局域网 IP 与端口：
   - `./relay/bin/laser-party-relay --lan`（明文 HTTP）；
   - `./relay/bin/laser-party-relay --lan --tls-auto`（自签 HTTPS，记录横幅打印的证书指纹）。
2. PICO 浏览器（`com.picoxr.browser`）分别打开 `http://<Mac 局域网 IP>:8080/` 与 `https://<Mac 局域网 IP>:8080/`（HTTPS 首次按指纹核对并信任自签证书）；通过 `chrome://inspect` 远程调试或页面内日志 / `window.__lp` 记录：
   - `typeof navigator.xr` 与 `navigator.xr` 是否存在（对应 `web/js/input.js:73`）；
   - `await navigator.xr.isSessionSupported('immersive-ar')` 与 `('immersive-vr')` 的各自结果；
   - 实际 `requestSession` 成功后会话的 **`session.mode`** 与 **`session.environmentBlendMode`**（如 `alpha-blend` / `additive` / `opaque`）；
   - 是否**双眼立体呈现**（左右眼画面、无单目窗口假象——对照 DEVELOPER_FIELD_NOTES 的「单目窗口有动画但活动会话 none」）；
   - **头部位姿是否驱动 2 m 激光平面**：校准中立姿态后转动/移动头部，激光墙应稳定在真实前方约 2 m（MR 透视叠加）或影棚固定平面（VR 回退），头部胶囊碰撞代理随位姿更新，near/close 判定与躲避行为正常；
   - 完整主流程：大厅建房（记录 QR 编码的 URL 是否为 `http(s)://<Mac LAN IP>:8080/phone/?room=...`）→ 手机扫码加入 → 选操作员 → 触发 P01/P16 等图案、扫掠/慢动作 → 回合结算卡 → 热座轮换。
3. 若明文 HTTP 下 `navigator.xr` 缺失而 HTTPS 信任后恢复，安全上下文假设成立，C 的壳内/浏览器方案统一走 loopback 安全上下文或受信 HTTPS；若两种模式都不暴露 XR，记录 PICO 浏览器版本与 PICO OS 版本，转 E1/E4 渠道排查。

**通过判据**：至少一种模式下 `navigator.xr` 存在、`immersive-ar` 或 `immersive-vr` 会话实际进入（`session` 非 none）、双眼立体、头部位姿正确驱动 2 m 平面；手机全流程无阻断。

### E1 — B/WebView XR 矛盾裁定（约 1–2 小时，需空闲头显）

**目的**：裁定 C 能否用壳内 WebView 直接承载 `web/`，还是必须走「JavascriptInterface 跳 PICO 浏览器」的 Neon 模式。

**步骤**：

1. 用现有 Neon APK（或一个最小 Android WebView 壳，按 PITFALLS §3.6 使用 `SpatialVisibleWebView` 子类 + `NoTitleBar` 主题 + `hardwareAccelerated`）加载一个最小 WebXR 探针页（或本仓 `web/` 的 QA 入口 `/?qa=1&qaStage=lobby`）。
2. 在 WebView 内记录与 E0 相同的一组字段：`navigator.xr`、两个 `isSessionSupported`、`requestSession` 后的会话状态/mode/blendMode、`document.visibilityState`、实际双眼呈现；重点复现/排除 DEVELOPER_FIELD_NOTES:34 的「页面报告支持沉浸式 VR……活动 XR 会话仍为 none」与 §3.6 的 0FPS 空白。
3. 对照：同一页面在 PICO Browser 中打开的结果（E0）。

**通过判据**：若 WebView 内真实 XR 会话成立且无 0FPS，C 优先壳内承载（同进程，后台风险小）；若复现 none/空白，C 采用「壳 + 前台服务中继 + 跳 PICO 浏览器」。

### E2 — C 前台服务与后台网络/30 分钟 soak（约半天，依赖 C1 最小壳）

**目的**：验证 C 的头号工程风险——XR 切浏览器后壳进程后台时，局域网中继与手机 WS 不被策略/回收打断。

**步骤**：

1. 最小 Kotlin 壳内用裸 `ServerSocket` 实现静态服务 + 一个 WS echo/房间骨架，由**前台服务**持有，绑定 `0.0.0.0:<port>`；声明对应 FGS 类型与权限。
2. 头显 PICO 浏览器开 `http://<头显 LAN IP>:<port>/`（验证 QR/页面地址使用头显 LAN IP 而非 127.0.0.1，见 5.2）；手机扫码加入并完成至少一局完整对局。
3. 进入 XR 沉浸会话使壳退后台，期间用 `adb shell dumpsys netpolicy`（需授权 adb）与壳日志记录 UID 生效限制（`APP_BACKGROUND` vs `NONE`）、ServerSocket accept 线程存活、手机 WS 心跳/重连；主动等待 ≥10 分钟并模拟 XR 会话切换、空间窗口关闭。
4. **30 分钟 soak**（规则 §8.2 准入门槛）：连续重复完整对局（建房→加入→多回合→结算→热座），记录崩溃、卡死、内存、WS 断连与席位回收行为。
5. 若后台网络受限，验证 FGS 类型/通知/电池优化豁免等手段是否把限制恢复为 `NONE`（WIRELESS_AND_NETWORKING.md:210 的对照路径）。

**通过判据**：后台/XR 切换期间中继持续可达、手机连接不被静默断开（或按既有宽限/重连协议恢复）；30 分钟无崩溃/卡死/数据丢失。

### E3 — C2 Go 二进制打包风险探针（时间盒 ≤1 天，仅在选 C2 时）

**目的**：用最小成本验证「Go 可执行文件改名 `lib*.so` + jniLibs + ProcessBuilder」在 Vibe Lab 工具链与真机上是否可行。

**步骤与记录**：

1. 将 `/tmp/lp-relay-arm64`（已验三 PT_LOAD 对齐 `0x10000`、11.2 MB 静态）改名 `liblp-relay.so` 放入最小工程 `app/src/main/jniLibs/arm64-v8a/`，本地与云端各跑一次 assembleRelease。
2. 安装到 Space Pro，用 `logcat` 记录 `ProcessBuilder` 拉起结果：`execve` 是否被 SELinux 拒绝（`avc: denied`）、进程是否存活、监听端口是否可从手机访问。
3. 观察 Android 16 Phantom Process Killer 是否回收该子进程（对照 PITFALLS §2.3）。

**通过判据**：云打包通过、进程可执行且稳定存活、手机可连通；任一硬阻（打包校验失败 / SELinux 拒绝 / 快速被杀）即放弃 C2，回退 C1。

### E4 — 资格与表单口径当面确认（不占开发，利用线下窗口）

- 预约 12-04–12-18 任一周五/六/日北京/上海/广州字节办公室线下真机时段（本周末 12-04–06 首个窗口，先约先得），携带 E0 演示与 E1/E2 结果，当面确认：
  1. Kotlin 薄壳 + 预建 WebXR 前端（壳内 WebView 或跳 PICO 浏览器）的 `webxr_android_hybrid` 形态能否归入四种作品类型之一（规则待复核 #8；官方规则 PDF（2026-12-04 核对）按 SDK 形态定义四种作品类型并归入三条赛道）；
  2. Vibe Lab 表单是否强制简体中文隐私政策与 UGC 内容检测（待复核 #11）；
  3. 16 KB LOAD 对齐在当前云打包是否硬卡（待复核 #4）。
- 若无法到场，走 PICO 开发者工单/官方社群留痕确认；同时按规则 §7.2 用一个最小 Kotlin 工程先走一次真实云打包 + 提交，拿到团队首个审核回执（待复核 #7）。

---

## 9. 来源与证据清单

### 9.1 官方在线来源

- PICO 官方 Web 开发文档（WebXR / PICO OS 6 三种运行时）：<https://developer.picoxr.com/document/web/>（2026-12-04 抓取；中文页元数据 2026-12-01 更新；页内锚点 `webxr_os6_intro`）
- Vibe Lab 发布指南（仓库 + 40 位 Commit、提交流程、物料）：<https://developer-cn.picoxr.com/document/distribute/upload-to-vibelab/>
- Vibe Lab 提交要求（Gradle/AGP/JDK、SDK、ABI、16KB、签名、单文件）：<https://developer-cn.picoxr.com/document/distribute/pico-vibelab-requirements/>
- 中国大陆应用内容准则（简体中文隐私政策等）：<https://developer-cn.picoxr.com/document/distribute/content-review-for-mainland-china/>
- PICO Space Program 2026 官方规则 PDF（截止 12-19 09:00、三条赛道与四种作品类型、准入门槛；2026-12-04 核对）：<https://spaceprogram-cn.picoxr.com/docs/pico-space-program-rules.pdf>
- Space Program 官网（线下真机调试场时间/城市）：<https://spaceprogram-cn.picoxr.com/>
- Android 前台服务类型（E2 参考）：<https://developer.android.com/develop/background-work/services/fgs/service-types#short-service>
- Android 停止前台服务应用行为（E2 参考）：<https://developer.android.com/develop/background-work/services/fgs/handle-user-stopping>

### 9.2 规则全集（本机）

- `/Users/ln/Developer/Personal/vibelab-starter/docs/VIBELAB_RULES.md`：§0 一页速览；§2.1 R1–R12 仓库硬结构；§2.3 技术栈与自动审核范围（含 `webxr_android_hybrid` 长度口径与待复核 #8）；§3.1 Android Spatial 工具链；§3.3 Node 构建禁令；§3.5 16 KB 页对齐；§7.2 审核流程与回执（待复核 #7）；§7.4 内容合规与隐私政策（待复核 #11）；§8.1 时间线与赛道（三条赛道/四种作品类型）；§8.2 准入门槛（30 分钟 soak）；§10 待复核清单 #4/#7/#8/#11。

### 9.3 本仓代码锚点（`/Users/ln/Developer/Personal/laser-party-xr/`）

- `relay/main.go:38-47`（`--lan`/`--addr`/`--base-url`/`--tls-auto` flag）、`:252-254`（`ephemeralSelfSignedCert` 覆盖 localhost 与全部 LAN IPv4）
- `relay/ws.go:116-130`（`advertisedBase` 按请求 Host/TLS/`--base-url`；`joinURL` 拼手机 QR 地址）
- `relay/server.go:204-258`（建房 API 与 `joinUrl`/`qrSvgUrl`）、`:175-183`（QR 限流包装）
- `relay/qr.go:89-126`（QR 处理：令牌校验后编码 join URL；纯 Go SVG 渲染）
- `web/js/net.js:29-32`（WS URL 取 `location.host`，https→wss）
- `web/js/input.js:73-79`（`navigator.xr` 存在性与 `immersive-ar`/`immersive-vr` 能力检测）
- `docs/GDD.md`（游戏设计真相源）、`README.md` 路线图

### 9.4 团队本机先例与踩坑笔记（仓库外，只读引用）

- Neon Coaster（已公开 `Boulea7/neon-coaster-xr`，2026-12-03 推送）：
  - `/Users/ln/Developer/Personal/neon-coaster-xr/README.md:92` 与 `:235`（WebView 缺能力时跳 PICO Browser；127.0.0.1:18477 离线服务；16KB 对齐）
  - `/Users/ln/Developer/Personal/neon-coaster-xr/android/app/src/main/kotlin/dev/neoncoaster/xr/MainActivity.kt:58-92`（JavascriptInterface 跳浏览器桥）、`:200-223`（`launchInPicoWebXrBrowser`）
  - `/Users/ln/Developer/Personal/neon-coaster-xr/android/app/src/main/kotlin/dev/neoncoaster/xr/LocalGameHttpServer.kt`（裸 ServerSocket 静态服务；127.0.0.1 满足 W3C 安全上下文以解锁 WebXR 的类注释）
  - `/Users/ln/Developer/Personal/neon-coaster-xr/android/app/src/main/kotlin/dev/neoncoaster/xr/NeonCoasterApp.kt:11-16`（服务生命周期持有）
  - `/Users/ln/Developer/Personal/neon-coaster-xr/android/app/src/main/AndroidManifest.xml:4`（`INTERNET` 普通权限）
- PICO Space Pro 工具/笔记仓：
  - `/Users/ln/Developer/Personal/pico-space-pro-kit/docs/DEVELOPER_FIELD_NOTES.md:34`（WebView 实测「页面报告支持沉浸式 VR……活动 XR 会话仍为 none」）
  - `/Users/ln/Developer/Personal/pico-space-pro-kit/docs/PITFALLS_AND_HARDWARE_BUGS.md` 总表 `:15`（Phantom Process Killer 默认 32 子进程上限）、§2.3 `:164`（Phantom Process Killer）、§3.6 `:340-352`（`SpatialLaunchActivity` 致 DecorView INVISIBLE / AwContents 0FPS；`SpatialVisibleWebView` 根治模板）
  - `/Users/ln/Developer/Personal/pico-space-pro-kit/docs/WIRELESS_AND_NETWORKING.md:210`（后台 UID `APP_BACKGROUND` 网络受限 vs 前台服务 `NONE`）、`:212`（空间关窗 `STOP APP` 杀前台服务）
- GazeDrop：
  - `/Users/ln/Developer/Personal/gazedrop-xr/android/app/src/main/kotlin/dev/gazedrop/xr/network/LocalPeerReceiverServer.kt`（纯 Kotlin 裸 ServerSocket 局域网服务先例）
  - `/Users/ln/Developer/Personal/gazedrop-xr/android/app/src/main/kotlin/dev/gazedrop/xr/spatial/StageMarkScene.kt:50-80`（`SpatialView` + `MeshResource.createSphere` + `UnlitMaterial` + `ModelEntity` + `TransformComponent`）
- NetSight MR：
  - `/Users/ln/Developer/Personal/netsight-mr/android/app/src/main/kotlin/dev/netsight/mr/spatial/SpatialTrackingController.kt:340-355`（`HMDTrackingProvider().start()`）、`:446-473`（`dataFlow.collect` 取 `data.hmdPose.position/rotation` 世界系米制位姿）
- WordSpace XR：
  - `/Users/ln/Developer/Personal/wordspace-xr/docs/dev/SPATIAL_API_NOTES.md` §2.3 `:213-275`（Manifest 权限与 `pico.spatial.use_experimental_api` meta-data）
- 交叉编译产物（本机临时文件）：`/tmp/lp-relay-arm64`（ARM64 静态 ELF，11,185,783 B，三 PT_LOAD `p_align=0x10000`，2026-12-04 复核）

---

*本文为调研整理，不构成对平台政策的最终解释；所有「待复核」项以提交当期官方页面、表单实际字段与真机/工单回执为准。*
