// i18n.js — bilingual string table for the phone PWA (GDD §10.4).
//
// Pure ESM with no DOM access so the same dictionary can be unit-tested and
// (later) shared with the headset web app. Default language is Simplified
// Chinese; the app persists the choice in localStorage.

export const LANGS = ['zh', 'en'];
export const DEFAULT_LANG = 'zh';

// Pattern catalogue names keyed by pattern id (GDD §4 / §10.4).
export const PATTERN_NAMES = {
  P01: { zh: '水平横扫', en: 'Horizontal Sweep' },
  P02: { zh: '垂直闸门', en: 'Vertical Gate' },
  P03: { zh: '旋转风扇', en: 'Rotating Fan' },
  P04: { zh: '合拢墙', en: 'Closing Walls' },
  P05: { zh: '随机雨', en: 'Random Rain' },
  P06: { zh: '交错网格', en: 'Cross Grid' },
  P07: { zh: '移动窗口', en: 'Moving Window' },
  P08: { zh: '脉冲栅栏', en: 'Pulse Fence' },
  P09: { zh: '螺旋扫描', en: 'Spiral Scan' },
  P10: { zh: '双摆光束', en: 'Dual Pendulum' },
  P11: { zh: '对角斜切', en: 'Diagonal Slash' },
  P12: { zh: '收缩圆环', en: 'Shrinking Ring' },
  P13: { zh: '波浪队列', en: 'Wave Queue' },
  P14: { zh: '十字追光', en: 'Cross Tracker' },
  P15: { zh: '棋盘闪烁', en: 'Checker Blink' },
  P16: { zh: '激光网阵', en: 'Laser Lattice' },
};

// Every key has both locales. Interpolation uses {name} placeholders.
export const STRINGS = {
  'app.title': { zh: '激光派对', en: 'Laser Party' },
  'app.tagline': { zh: '一人戴头显，全家当导演', en: 'One headset. Everyone else directs.' },
  'lang.label': { zh: '语言', en: 'Language' },
  'lang.zh': { zh: '中文', en: '中文' },
  'lang.en': { zh: 'English', en: 'English' },

  'common.back': { zh: '返回', en: 'Back' },
  'common.next': { zh: '下一步', en: 'Next' },
  'common.confirm': { zh: '确认', en: 'Confirm' },
  'common.cancel': { zh: '取消', en: 'Cancel' },
  'common.close': { zh: '关闭', en: 'Close' },
  'common.copy': { zh: '复制链接', en: 'Copy link' },
  'common.copied': { zh: '已复制', en: 'Copied' },
  'common.retry': { zh: '重试', en: 'Retry' },
  'common.settings': { zh: '设置', en: 'Settings' },
  'common.on': { zh: '开', en: 'On' },
  'common.off': { zh: '关', en: 'Off' },
  'common.waiting': { zh: '等待中…', en: 'Waiting…' },
  'common.seconds': { zh: '秒', en: 's' },
  'common.you': { zh: '你', en: 'You' },
  'common.pause': { zh: '暂停', en: 'Paused' },
  'common.tapToRetry': { zh: '点击重试', en: 'Tap to retry' },

  // Shared HUD / lobby keys also used by the phone views (GDD §10.2/10.4).
  'lobby.code': { zh: '房间码', en: 'Room code' },
  'lobby.codeEyebrow': { zh: '房间码 · ROOM CODE', en: 'ROOM CODE' },
  'pl.you': { zh: '你', en: 'You' },
  'cd.ready': { zh: '准备', en: 'Get ready' },
  'hud.score': { zh: '得分', en: 'Score' },
  'hud.combo': { zh: '连击', en: 'Combo' },
  'hud.shields': { zh: '护盾', en: 'Shields' },
  'hud.warning': { zh: '警告：{pattern}', en: 'Warning: {pattern}' },
  'menu.difficulty.chill': { zh: '轻松', en: 'Chill' },
  'menu.difficulty.party': { zh: '派对', en: 'Party' },
  'menu.difficulty.frenzy': { zh: '狂热', en: 'Frenzy' },

  // Join screen (P0)
  'phone.joinTitle': { zh: '加入激光派对', en: 'Join Laser Party' },
  'phone.joinSub': { zh: '扫码或输入房间码', en: 'Scan the QR code or enter the room code' },
  'phone.qrDetected': { zh: '已识别扫码邀请，无需配对码', en: 'QR invite detected — no pairing code needed' },
  'phone.codeLabel': { zh: '房间码（4 位字母）', en: 'Room code (4 letters)' },
  'phone.codePlaceholder': { zh: '例如 K7QM', en: 'e.g. K7QM' },
  'phone.pinLabel': { zh: '配对码（6 位数字，见头显大厅）', en: 'Pairing code (6 digits, shown in the headset lobby)' },
  'phone.pinPlaceholder': { zh: '6 位配对码', en: '6-digit pairing code' },
  'phone.nameLabel': { zh: '你的昵称', en: 'Your nickname' },
  'phone.namePlaceholder': { zh: '输入昵称', en: 'Enter nickname' },
  'phone.relayLabel': { zh: '中继地址（一般自动）', en: 'Relay address (usually automatic)' },
  'phone.joinButton': { zh: '加入房间', en: 'Join room' },
  'phone.joining': { zh: '正在加入…', en: 'Joining…' },
  'phone.manualEntry': { zh: '手动输入', en: 'Enter manually' },
  'phone.installHint': { zh: '添加到主屏幕，像 App 一样使用', en: 'Add to Home Screen for an app-like experience' },
  'phone.install': { zh: '安装应用', en: 'Install app' },
  'phone.howto': { zh: '玩法说明', en: 'How to play' },
  'phone.defaultNameZh': { zh: '玩家', en: 'Player' },

  // Errors (GDD §12.7)
  'phone.error.code': { zh: '房间码无效或房间不存在', en: 'Invalid room code or room does not exist' },
  'phone.error.token': { zh: '配对码或邀请链接错误', en: 'Incorrect pairing code or invite link' },
  'phone.error.full': { zh: '房间已满（最多 12 台手机）', en: 'Room is full (max 12 phones)' },
  'phone.error.ratelimit': { zh: '尝试过于频繁，请稍后再试', en: 'Too many attempts — please wait and try again' },
  'phone.error.relay': { zh: '无法连接中继，请确认与头显在同一 Wi-Fi', en: 'Cannot reach relay — make sure you are on the same Wi-Fi as the headset' },
  'phone.error.protocol': { zh: '协议版本不匹配，请更新页面', en: 'Protocol version mismatch — please reload the page' },
  'phone.error.kicked': { zh: '你已被主持人移出房间', en: 'You were removed from the room by the host' },
  'phone.error.unknown': { zh: '出了点问题，请重试', en: 'Something went wrong — please try again' },
  'phone.error.roleTaken': { zh: '操作员席位已被占用', en: 'Operator seat is already taken' },
  'phone.error.hostOffline': { zh: '主持人连接中断，等待恢复…', en: 'Host disconnected — waiting to resume…' },

  // Role pick (P1)
  'role.title': { zh: '选择你的角色', en: 'Choose your role' },
  'role.subtitle': { zh: '加入房间 {code}', en: 'Joined room {code}' },
  'role.operator.name': { zh: '激光操作员', en: 'Laser Operator' },
  'role.operator.desc': { zh: '触发图案、扫动激光、释放慢动作，导演整场秀', en: 'Trigger patterns, sweep beams and fire slow-mo — direct the show' },
  'role.viewer.name': { zh: '解说记分员', en: 'Commentator' },
  'role.viewer.desc': { zh: '看实时比分与事件，发表情加油，掌握派对总榜', en: 'Watch live scores and events, react and run the party board' },
  'role.runner.name': { zh: '下一位玩家', en: 'Next player' },
  'role.runner.desc': { zh: '热座轮换：轮到你时戴上头显，用头和手闪避激光', en: 'Hot-seat rotation: when it is your turn, put on the headset and dodge with head and hands' },
  'role.taken': { zh: '已被 {name} 占用', en: 'Taken by {name}' },
  'role.requestSeat': { zh: '申请接任', en: 'Request seat' },
  'role.joinAsOperator': { zh: '以操作员加入', en: 'Join as Operator' },
  'role.joinAsViewer': { zh: '以解说加入', en: 'Join as Commentator' },
  'role.yourTurnPos': { zh: '你的出场顺序：第 {n} 位', en: 'Your turn order: #{n}' },
  'role.switch': { zh: '切换角色', en: 'Switch role' },
  'role.release': { zh: '让出操作员席位', en: 'Release operator seat' },
  'role.backLobby': { zh: '返回大厅', en: 'Back to lobby' },

  // Lobby (P2)
  'pl.title': { zh: '房间大厅', en: 'Room Lobby' },
  'pl.code': { zh: '房间码', en: 'Room code' },
  'pl.members': { zh: '派对成员', en: 'Party Members' },
  'pl.host': { zh: '主持人', en: 'Host' },
  'pl.operator': { zh: '激光操作员', en: 'Laser Operator' },
  'pl.commentator': { zh: '解说观众', en: 'Commentator' },
  'pl.online': { zh: '在线', en: 'Online' },
  'pl.offline': { zh: '离线', en: 'Offline' },
  'pl.turnN': { zh: '第 {n} 位', en: 'Turn {n}' },
  'pl.config': { zh: '派对配置', en: 'Party setup' },
  'pl.difficulty': { zh: '难度', en: 'Difficulty' },
  'pl.duration': { zh: '回合时长', en: 'Round length' },
  'pl.seated': { zh: '坐姿模式', en: 'Seated mode' },
  'pl.autoDirector': { zh: '自动导演', en: 'Auto director' },
  'pl.on': { zh: '开', en: 'On' },
  'pl.off': { zh: '关', en: 'Off' },
  'pl.waitingStart': { zh: '等待主持人开始回合', en: 'Waiting for the host to start' },
  'pl.enterConsole': { zh: '进入操作员控制台', en: 'Open Operator Console' },
  'pl.enterBoard': { zh: '进入解说记分板', en: 'Open Commentator Board' },
  'pl.leave': { zh: '离开房间', en: 'Leave room' },
  'pl.leaveConfirm': { zh: '确定离开房间吗？', en: 'Leave the room?' },
  'pl.copyInvite': { zh: '复制邀请链接', en: 'Copy invite link' },
  'pl.copied': { zh: '邀请链接已复制', en: 'Invite link copied' },
  'pl.phase.lobby': { zh: '大厅', en: 'Lobby' },
  'pl.phase.countdown': { zh: '倒计时', en: 'Countdown' },
  'pl.phase.active': { zh: '回合进行中', en: 'Round live' },
  'pl.phase.paused': { zh: '已暂停', en: 'Paused' },
  'pl.phase.ended': { zh: '回合结算', en: 'Round summary' },

  // Operator console (P3)
  'op.title': { zh: '操作员控制台', en: 'Operator Console' },
  'op.runner': { zh: '当前玩家', en: 'Now playing' },
  'op.patterns': { zh: '激光图案', en: 'Laser Patterns' },
  'op.ready': { zh: '就绪', en: 'Ready' },
  'op.cooldown': { zh: '冷却', en: 'Cooldown' },
  'op.energy': { zh: '导演能量', en: 'Director energy' },
  'op.sweep': { zh: '扫掠控制', en: 'Sweep control' },
  'op.sweepHint': { zh: '拖动滑块或圆盘控制扫掠；也可开启体感倾斜', en: 'Drag the slider or pad to sweep, or enable tilt' },
  'op.sweepCenter': { zh: '居中', en: 'Center' },
  'op.tiltEnable': { zh: '开启体感倾斜', en: 'Enable tilt controls' },
  'op.tiltOn': { zh: '体感倾斜已开启', en: 'Tilt controls on' },
  'op.tiltIos': { zh: '需要允许「运动与方向」访问', en: 'Allow Motion & Orientation access' },
  'op.tiltDenied': { zh: '体感权限被拒绝，可继续使用滑块', en: 'Motion access denied — the slider still works' },
  'op.slowmo': { zh: '慢动作', en: 'Slow-mo' },
  'op.slowmoCharges': { zh: '剩余次数', en: 'Charges' },
  'op.slowmoActive': { zh: '生效中 {s}s', en: 'Active {s}s' },
  'op.slowmoCd': { zh: '冷却 {s}s', en: 'Cooldown {s}s' },
  'op.reactions': { zh: '加油表情', en: 'Reactions' },
  'op.cheer': { zh: '全场欢呼', en: 'Cheer' },
  'op.waitingRound': { zh: '等待回合开始，图案按钮将在回合中启用', en: 'Waiting for round start — pattern buttons enable during the round' },
  'op.queued': { zh: '已排队', en: 'Queued' },
  'op.fairnessFallback': { zh: '公平保护：已切换为安全图案', en: 'Fairness guard: safe pattern selected' },
  'op.seatOffline': { zh: '操作员离线，自动导演接管', en: 'Operator offline — auto director took over' },
  'op.denyCooldown': { zh: '图案冷却中', en: 'Pattern on cooldown' },
  'op.denyEnergy': { zh: '导演能量不足', en: 'Not enough director energy' },
  'op.denyState': { zh: '当前阶段不能操作', en: 'Not available in this phase' },
  'op.option.dirCw': { zh: '顺时针', en: 'CW' },
  'op.option.dirCcw': { zh: '逆时针', en: 'CCW' },
  'op.option.flip': { zh: '翻转相位', en: 'Flip phase' },
  'op.option.sync': { zh: '同步', en: 'Sync' },
  'op.option.interleave': { zh: '交错', en: 'Interleave' },
  'op.option.boost': { zh: '加速节拍', en: 'Boost beat' },
  'op.send': { zh: '发送', en: 'Send' },
  'op.chatPlaceholder': { zh: '发一句加油或提示（≤64 字）', en: 'Send a cheer or tip (≤64 chars)' },

  // Commentator board (P4)
  'cm.title': { zh: '解说记分板', en: 'Commentator Board' },
  'cm.live': { zh: '实时', en: 'Live' },
  'cm.eventFeed': { zh: '事件流', en: 'Event feed' },
  'cm.standings': { zh: '派对总榜', en: 'Party Standings' },
  'cm.cheerSent': { zh: '欢呼已送出', en: 'Cheer sent' },
  'cm.noEvents': { zh: '还没有事件，回合开始后这里会实时刷新', en: 'No events yet — the live feed appears when the round starts' },
  'cm.score': { zh: '得分', en: 'Score' },
  'cm.combo': { zh: '连击', en: 'Combo' },
  'cm.shields': { zh: '护盾', en: 'Shields' },
  'cm.time': { zh: '时间', en: 'Time' },
  'cm.rank': { zh: '排名', en: 'Rank' },
  'cm.totalScore': { zh: '总分', en: 'Total' },
  'cm.emptyStandings': { zh: '结算后这里显示派对总榜', en: 'Party standings appear after the first summary' },

  // Events
  'ev.count': { zh: '{n}', en: '{n}' },
  'ev.go': { zh: '开始！', en: 'GO!' },
  'ev.warn': { zh: '警告：{pattern}', en: 'Warning: {pattern}' },
  'ev.wave': { zh: '第 {n} 波 · {pattern}', en: 'Wave {n} · {pattern}' },
  'ev.hit.head': { zh: '头部被命中！', en: 'Head hit!' },
  'ev.hit.handL': { zh: '左手被命中！', en: 'Left hand hit!' },
  'ev.hit.handR': { zh: '右手被命中！', en: 'Right hand hit!' },
  'ev.near': { zh: '擦弹 +{n}', en: 'Near miss +{n}' },
  'ev.close': { zh: '极限擦弹 +{n}！', en: 'Close call +{n}!' },
  'ev.combo': { zh: '{c} 连击！倍率 ×{m}', en: '{c} combo! Multiplier ×{m}' },
  'ev.waveClear': { zh: '通过第 {n} 波 +{points}', en: 'Wave {n} cleared +{points}' },
  'ev.flawless': { zh: '完美波！额外 +{n}', en: 'Flawless wave! Bonus +{n}' },
  'ev.slowmo': { zh: '慢动作启动（剩余 {n} 次）', en: 'Slow-mo on ({n} charges left)' },
  'ev.roundEndComplete': { zh: '回合完成！', en: 'Round complete!' },
  'ev.roundEndShields': { zh: '护盾耗尽，回合提前结束', en: 'Shields depleted — round ended early' },
  'ev.reaction': { zh: '{name} {emoji}', en: '{name} {emoji}' },
  'ev.chat': { zh: '{name}：{text}', en: '{name}: {text}' },
  'ev.system': { zh: '系统', en: 'System' },

  // Summary card (P5)
  'sum.title': { zh: '回合结算', en: 'Round Summary' },
  'sum.complete': { zh: '回合完成', en: 'Round complete' },
  'sum.early': { zh: '护盾耗尽，回合提前结束', en: 'Shields depleted — round ended early' },
  'sum.score': { zh: '本轮得分', en: 'Round score' },
  'sum.maxCombo': { zh: '最高连击', en: 'Max combo' },
  'sum.near': { zh: '擦弹', en: 'Near misses' },
  'sum.close': { zh: '极限擦弹', en: 'Close calls' },
  'sum.hits': { zh: '被命中', en: 'Hits taken' },
  'sum.waves': { zh: '通过波数', en: 'Waves cleared' },
  'sum.survived': { zh: '存活时间', en: 'Survived' },
  'sum.rank': { zh: '本回合排名', en: 'Round rank' },
  'sum.newRecord': { zh: '新纪录！', en: 'New record!' },
  'sum.operatorScore': { zh: '导演分', en: 'Director score' },
  'sum.bestDirector': { zh: '最佳导演', en: 'Best Director' },
  'sum.next': { zh: '下一位：{name}', en: 'Up next: {name}' },
  'sum.waitingHost': { zh: '等待主持人继续…', en: 'Waiting for the host…' },
  'sum.yourTurnBanner': { zh: '轮到你上场！请戴上头显', en: "You're up! Put on the headset" },
  'sum.youAreNext': { zh: '请戴上头显，用头部和双手闪避激光', en: 'Put on the headset and dodge with your head and hands' },
  'op.slowmoEmpty': { zh: '慢动作次数已用完', en: 'No slow-mo charges left' },
  'op.viewerOnly': { zh: '只有激光操作员可以操作控制台', en: 'Only the Laser Operator can use the console' },
  'sum.viewStandings': { zh: '查看派对总榜', en: 'View Party Standings' },
  'sum.champion': { zh: '激光派对之王', en: 'Laser Party Champion' },
  'sum.roundLabel': { zh: '第 {n} 回合', en: 'Round {n}' },
  'sum.share': { zh: '分享战绩', en: 'Share result' },
  'sum.shareCopied': { zh: '战绩文案已复制', en: 'Result text copied' },
  'sum.shareTitle': { zh: '激光派对 · 回合战绩', en: 'Laser Party · Round result' },
  'sum.shareText': { zh: '我在激光派对第 {round} 回合拿下 {score} 分（最高连击 {combo}）！房间 {code}，一起来躲激光！', en: 'I scored {score} in Laser Party round {round} (best combo {combo})! Room {code} — come dodge lasers with us!' },

  // Connection / system
  'net.disconnected': { zh: '连接断开，正在重连…（第 {n} 次）', en: 'Disconnected — reconnecting… (try {n})' },
  'net.reconnect': { zh: '重新连接', en: 'Reconnect' },
  'net.roomGone': { zh: '房间已关闭', en: 'Room closed' },
  'net.roomGoneBody': { zh: '主持人关闭了房间或中继已重启。', en: 'The host closed the room or the relay restarted.' },
  'net.backToJoin': { zh: '返回加入页', en: 'Back to join' },
  'net.connecting': { zh: '正在连接中继…', en: 'Connecting to relay…' },
  'net.connected': { zh: '已连接', en: 'Connected' },
  'net.hostLost': { zh: '主持人连接中断，等待恢复…', en: 'Host disconnected — waiting to resume…' },
  'net.kicked': { zh: '你已被移出房间', en: 'You were removed from the room' },
  'net.kickedBody': { zh: '主持人将你移出了本房间。', en: 'The host removed you from this room.' },

  // Settings / misc
  'settings.title': { zh: '设置', en: 'Settings' },
  'settings.sound': { zh: '音效', en: 'Sound' },
  'settings.haptics': { zh: '震动反馈', en: 'Haptics' },
  'settings.language': { zh: '语言', en: 'Language' },
  'settings.close': { zh: '完成', en: 'Done' },
  'toast.copied': { zh: '已复制到剪贴板', en: 'Copied to clipboard' },
  'toast.copyFailed': { zh: '复制失败，请手动长按复制', en: 'Copy failed — copy manually' },
  'toast.needCode': { zh: '请输入 4 位房间码', en: 'Enter the 4-letter room code' },
  'toast.needPin': { zh: '请输入 6 位配对码', en: 'Enter the 6-digit pairing code' },
  'toast.needName': { zh: '请输入昵称', en: 'Enter a nickname' },
  'toast.reactionRate': { zh: '表情太快了，歇一下', en: 'Whoa, slow down with reactions' },
  'toast.chatRate': { zh: '发言太频繁，请稍后', en: 'Sending too fast — wait a moment' },
  'toast.seatTaken': { zh: '操作员席位已被 {name} 占用', en: 'Operator seat taken by {name}' },
  'toast.connected': { zh: '已加入房间 {code}', en: 'Joined room {code}' },
  'toast.left': { zh: '已离开房间', en: 'Left the room' },
  'howto.title': { zh: '玩法说明', en: 'How to Play' },
  'howto.1': { zh: '戴头显的玩家用头部移动躲避激光，双手也要避开光束；捏合或手柄扳机确认操作。', en: 'The headset player dodges with head movement and keeps hands clear of beams; pinch or pull the trigger to confirm.' },
  'howto.2': { zh: '手机操作员选择图案、控制扫掠，并在危急时释放慢动作。', en: 'The phone operator picks patterns, sweeps beams and triggers slow-mo in a pinch.' },
  'howto.3': { zh: '擦弹与连续闪避累积连击倍率；被击中损失护盾，护盾耗尽回合结束。', en: 'Near misses and clean dodges build the combo multiplier; hits cost shields and empty shields end the round.' },
  'howto.4': { zh: '每回合 60–90 秒，玩家热座轮换，总分最高者获胜。', en: 'Rounds last 60–90 seconds; players rotate hot-seat; the highest total score wins.' },
  'howto.safety': { zh: '请预留至少 2×2 米净空，远离家具、线缆和他人。', en: 'Clear at least a 2×2 m area and stay away from furniture, cables and other people.' },
};

// Map relay error codes (relay/protocol.go §12.7) to i18n keys.
export const ERROR_I18N = {
  ROOM_NOT_FOUND: 'phone.error.code',
  BAD_TOKEN: 'phone.error.token',
  PROTOCOL_VERSION: 'phone.error.protocol',
  ROLE_TAKEN: 'phone.error.roleTaken',
  ROOM_FULL: 'phone.error.full',
  RATE_LIMITED: 'phone.error.ratelimit',
  KICKED: 'phone.error.kicked',
  ROOM_CLOSED: 'net.roomGone',
  BAD_REQUEST: 'phone.error.unknown',
  NOT_HOST: 'phone.error.unknown',
  BAD_STATE: 'op.denyState',
  TOO_LARGE: 'phone.error.unknown',
  FORBIDDEN: 'phone.error.unknown',
};

// Reaction emoji ids (relay emojiAllowlist) to glyphs.
export const REACTION_GLYPHS = {
  clap: '👏',
  gasp: '😮',
  fire: '🔥',
  tada: '🎉',
  heart: '❤️',
  cheer: '📣',
};

export function detectLang() {
  if (typeof navigator !== 'undefined' && navigator.language) {
    return navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en';
  }
  return DEFAULT_LANG;
}

// createI18n returns a translator bound to a language. `t(key, vars)` falls
// back to English then the key itself for missing strings. The same function
// carries `t.patternName(id)` so renderers that receive the bare `t` can still
// resolve bilingual pattern names.
export function createI18n(lang = DEFAULT_LANG) {
  let current = LANGS.includes(lang) ? lang : DEFAULT_LANG;
  function t(key, vars) {
    const entry = STRINGS[key];
    let text = entry ? (entry[current] || entry.en || key) : key;
    if (vars) {
      for (const [k, v] of Object.entries(vars)) {
        text = text.replaceAll(`{${k}}`, String(v));
      }
    }
    return text;
  }
  function patternName(id) {
    const p = PATTERN_NAMES[id];
    return p ? (p[current] || p.en) : id;
  }
  t.patternName = patternName;
  return {
    get lang() { return current; },
    setLang(next) { current = LANGS.includes(next) ? next : DEFAULT_LANG; },
    t,
    patternName,
  };
}
