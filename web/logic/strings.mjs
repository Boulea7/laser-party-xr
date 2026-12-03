// strings.mjs — bilingual UI strings for the headset/desktop web app.
// Default language is Simplified Chinese (GDD §10.4). The phone PWA keeps its
// own copy in phone/js/i18n.js; pattern names here must stay identical.

export const LANGS = ['zh', 'en'];
export const DEFAULT_LANG = 'zh';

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

// Each key maps to { zh, en }. Interpolation: t('x', { name: 'A' }).
export const STRINGS = {
  'app.title': { zh: '激光派对', en: 'Laser Party' },
  'app.tagline': { zh: '一人戴头显，全家当导演', en: 'One headset. Everyone else directs.' },
  'app.license': { zh: 'MIT 开源 · 本地运行', en: 'MIT open source · runs locally' },

  'lang.label': { zh: '语言', en: 'Language' },
  'lang.zh': { zh: '简体中文', en: '简体中文' },
  'lang.en': { zh: 'English', en: 'English' },

  'common.back': { zh: '返回', en: 'Back' },
  'common.next': { zh: '下一步', en: 'Next' },
  'common.start': { zh: '开始', en: 'Start' },
  'common.confirm': { zh: '确认', en: 'Confirm' },
  'common.cancel': { zh: '取消', en: 'Cancel' },
  'common.resume': { zh: '继续', en: 'Resume' },
  'common.pause': { zh: '暂停', en: 'Paused' },
  'common.restart': { zh: '重新开始', en: 'Restart' },
  'common.close': { zh: '关闭', en: 'Close' },
  'common.copy': { zh: '复制链接', en: 'Copy link' },
  'common.copied': { zh: '已复制到剪贴板', en: 'Link copied' },
  'common.loading': { zh: '加载中…', en: 'Loading…' },
  'common.retry': { zh: '重试', en: 'Retry' },
  'common.settings': { zh: '设置', en: 'Settings' },
  'common.on': { zh: '开', en: 'On' },
  'common.off': { zh: '关', en: 'Off' },
  'common.waiting': { zh: '等待中…', en: 'Waiting…' },
  'common.seconds': { zh: '秒', en: 's' },
  'common.yes': { zh: '是', en: 'Yes' },
  'common.no': { zh: '否', en: 'No' },
  'common.remove': { zh: '移除', en: 'Remove' },
  'common.up': { zh: '上移', en: 'Move up' },
  'common.down': { zh: '下移', en: 'Move down' },
  'common.refresh': { zh: '刷新', en: 'Refresh' },

  'menu.create': { zh: '创建派对房间', en: 'Create Party Room' },
  'menu.join': { zh: '加入房间', en: 'Join Room' },
  'menu.howto': { zh: '玩法说明', en: 'How to Play' },
  'menu.difficulty': { zh: '难度', en: 'Difficulty' },
  'menu.difficulty.chill': { zh: '轻松', en: 'Chill' },
  'menu.difficulty.party': { zh: '派对', en: 'Party' },
  'menu.difficulty.frenzy': { zh: '狂热', en: 'Frenzy' },
  'menu.duration': { zh: '回合时长', en: 'Round length' },
  'menu.seated': { zh: '坐姿模式（仅手臂）', en: 'Seated mode (arms only)' },
  'menu.autoDirector': { zh: '自动导演（无手机时）', en: 'Auto director (no phone)' },
  'menu.progressive': { zh: '热座渐进难度', en: 'Progressive difficulty per turn' },
  'menu.allPatterns': { zh: '开放全部图案', en: 'Unlock all patterns' },
  'menu.turnsPerPlayer': { zh: '每人回合数', en: 'Turns per player' },
  'menu.sfxVolume': { zh: '音效音量', en: 'SFX volume' },
  'menu.masterVolume': { zh: '主音量', en: 'Master volume' },
  'menu.reducedMotion': { zh: '减少动态效果', en: 'Reduce motion' },
  'menu.headSensitivity': { zh: '头部灵敏度', en: 'Head sensitivity' },
  'menu.desktopHint': {
    zh: '桌面模式：移动鼠标移动头部代理，WASD/方向键微调，点击或空格确认，Esc 暂停，R 重开',
    en: 'Desktop: move the mouse to move your head proxy, WASD/arrows to fine-tune, click or Space to confirm, Esc to pause, R to restart',
  },
  'menu.webxrUnavailable': {
    zh: '当前浏览器不支持 WebXR，已进入桌面预览模式',
    en: 'WebXR is unavailable in this browser — desktop preview mode',
  },
  'menu.webxrSupported': { zh: '已检测到 WebXR，可进入 MR / VR', en: 'WebXR detected — MR / VR ready' },
  'menu.enterMr': { zh: '进入 MR 派对', en: 'Enter MR Party' },
  'menu.enterVr': { zh: '进入 VR 模式', en: 'Enter VR Mode' },
  'menu.relayHint': { zh: '请先启动中继：./laser-party-relay --lan', en: 'Start the relay first: ./laser-party-relay --lan' },
  'menu.relayAddress': { zh: '中继地址', en: 'Relay address' },
  'menu.playerName': { zh: '你的昵称（主持人）', en: 'Your nickname (host)' },
  'menu.safety': {
    zh: '进入 XR 前请清理至少 2×2 米区域，留意线缆与家具。',
    en: 'Clear at least a 2×2 m area and watch for cables and furniture before entering XR.',
  },

  'boot.connecting': { zh: '正在连接中继…', en: 'Connecting to relay…' },
  'boot.connected': { zh: '中继已连接', en: 'Relay connected' },
  'boot.reconnecting': { zh: '连接断开，正在重连…', en: 'Connection lost — reconnecting…' },
  'boot.cannotReach': { zh: '无法连接中继，请确认 relay 已启动', en: 'Cannot reach relay — make sure the relay is running' },
  'boot.retry': { zh: '重新连接', en: 'Reconnect' },

  'lobby.title': { zh: '派对大厅', en: 'Party Lobby' },
  'lobby.code': { zh: '房间码', en: 'Room code' },
  'lobby.pairCode': { zh: '配对码', en: 'Pairing code' },
  'lobby.qrHint': { zh: '手机扫码，零安装加入', en: 'Scan with your phone — no install needed' },
  'lobby.url': { zh: '加入地址', en: 'Join URL' },
  'lobby.members': { zh: '派对成员', en: 'Party Members' },
  'lobby.host': { zh: '主持人', en: 'Host' },
  'lobby.runner': { zh: '本轮玩家', en: "This round's player" },
  'lobby.operator': { zh: '激光操作员', en: 'Laser Operator' },
  'lobby.commentator': { zh: '解说观众', en: 'Commentator' },
  'lobby.turnOrder': { zh: '出场顺序', en: 'Turn order' },
  'lobby.turnN': { zh: '第 {n} 位', en: 'Turn {n}' },
  'lobby.startTurn': { zh: '开始第 {n} 轮', en: 'Start Turn {n}' },
  'lobby.waitingPhones': { zh: '等待手机加入…', en: 'Waiting for phones…' },
  'lobby.phonesConnected': { zh: '{n} 台手机已连接', en: '{n} phones connected' },
  'lobby.calibrate': { zh: '校准站位', en: 'Calibrate position' },
  'lobby.calibrated': { zh: '校准完成', en: 'Calibrated' },
  'lobby.rotateHint': { zh: '每回合结束后轮换下一位玩家', en: 'Rotate to the next player after each round' },
  'lobby.kick': { zh: '移除成员', en: 'Remove member' },
  'lobby.kickConfirm': { zh: '确定移除 {name} 吗？', en: 'Remove {name} from the room?' },
  'lobby.refreshInvite': { zh: '刷新邀请', en: 'Refresh invite' },
  'lobby.leave': { zh: '关闭房间', en: 'Close room' },
  'lobby.configSaved': { zh: '大厅配置已更新', en: 'Lobby config updated' },
  'lobby.operatorOffline': { zh: '操作员离线，自动导演接管', en: 'Operator offline — auto director took over' },
  'lobby.autoOn': { zh: '自动导演已开启', en: 'Auto director on' },
  'lobby.youAreHost': { zh: '你是主持人（权威端）', en: 'You are the host (authoritative client)' },

  'cal.title': { zh: '校准站位', en: 'Calibration' },
  'cal.bodyStand': {
    zh: '请自然站立，头部朝前，保持舒适，然后点击确认或捏合 / 按手柄扳机。',
    en: 'Stand naturally, face forward, stay comfortable, then click confirm, pinch or pull the controller trigger.',
  },
  'cal.bodySeated': {
    zh: '请坐稳、双脚平放，头部自然朝前，然后确认。',
    en: 'Sit upright with feet flat, face forward, then confirm.',
  },
  'cal.centerRing': { zh: '移动头部，让圆环居中', en: 'Move your head to center the ring' },
  'cal.planeNote': { zh: '激光墙将固定在你前方约 2 米', en: 'The laser wall locks about 2 m in front of you' },
  'cal.confirm': { zh: '确认校准，开始倒计时', en: 'Confirm calibration & start countdown' },
  'cal.skip': { zh: '沿用上次校准', en: 'Use last calibration' },
  'cal.desktopNote': {
    zh: '桌面模式：激光平面固定在舞台前方，鼠标即头部投影。',
    en: 'Desktop mode: the laser plane is fixed on the stage ahead; the mouse is your head projection.',
  },

  'cd.ready': { zh: '准备', en: 'Get ready' },
  'cd.go': { zh: '开始！', en: 'GO!' },

  'hud.time': { zh: '时间', en: 'Time' },
  'hud.score': { zh: '得分', en: 'Score' },
  'hud.combo': { zh: '连击', en: 'Combo' },
  'hud.mult': { zh: '倍率 ×{m}', en: '×{m}' },
  'hud.shields': { zh: '护盾', en: 'Shields' },
  'hud.wave': { zh: '第 {n} 波', en: 'Wave {n}' },
  'hud.pattern': { zh: '图案', en: 'Pattern' },
  'hud.warning': { zh: '警告：{pattern}', en: 'Warning: {pattern}' },
  'hud.hit': { zh: '命中！', en: 'HIT!' },
  'hud.near': { zh: '擦弹 +{n}', en: 'NEAR MISS +{n}' },
  'hud.close': { zh: '极限擦弹！+{n}', en: 'CLOSE CALL! +{n}' },
  'hud.flawless': { zh: '完美波 +{n}', en: 'FLAWLESS WAVE +{n}' },
  'hud.comboMilestone': { zh: '{c} 连击！倍率 ×{m}', en: '{c} combo! Multiplier ×{m}' },
  'hud.slowmo': { zh: '慢动作', en: 'Slow-mo' },
  'hud.slowmoReady': { zh: '慢动作就绪（{n} 次）', en: 'Slow-mo ready ({n} left)' },
  'hud.slowmoActive': { zh: '慢动作 {s}s', en: 'Slow-mo {s}s' },
  'hud.cooldown': { zh: '冷却 {s}s', en: 'Cooldown {s}s' },
  'hud.autoDirector': { zh: '自动导演', en: 'Auto director' },
  'hud.operator': { zh: '操作员 {name}', en: 'Operator {name}' },
  'hud.pausedTag': { zh: '已暂停', en: 'Paused' },
  'hud.runner': { zh: '本轮玩家', en: 'Runner' },
  'hud.chargeGain': { zh: '慢动作充能 +1', en: 'Slow-mo charge +1' },
  'hud.waveClear': { zh: '清波', en: 'Wave clear' },
  'hud.directorEnergy': { zh: '导演能量 {n}', en: 'Director energy {n}' },

  'pause.title': { zh: '暂停', en: 'Paused' },
  'pause.resume': { zh: '继续游戏', en: 'Resume' },
  'pause.restart': { zh: '重新开始本回合', en: 'Restart round' },
  'pause.lobby': { zh: '返回大厅', en: 'Back to lobby' },
  'pause.settings': { zh: '设置', en: 'Settings' },
  'pause.quitConfirm': {
    zh: '确定结束本回合并返回大厅？当前得分将不计入总榜。',
    en: 'End this round and return to the lobby? The current score will not count.',
  },

  'sum.title': { zh: '回合结算', en: 'Round Summary' },
  'sum.complete': { zh: '回合完成', en: 'Round complete' },
  'sum.early': { zh: '护盾耗尽，回合提前结束', en: 'Shields depleted — round ended early' },
  'sum.score': { zh: '本轮得分', en: 'Round score' },
  'sum.maxCombo': { zh: '最高连击', en: 'Max combo' },
  'sum.near': { zh: '擦弹', en: 'Near misses' },
  'sum.close': { zh: '极限擦弹', en: 'Close calls' },
  'sum.hits': { zh: '被命中', en: 'Hits taken' },
  'sum.waves': { zh: '通过波次', en: 'Waves cleared' },
  'sum.survived': { zh: '存活时间', en: 'Survived' },
  'sum.rank': { zh: '派对排名', en: 'Party rank' },
  'sum.newRecord': { zh: '新纪录！', en: 'New record!' },
  'sum.operatorScore': { zh: '导演分', en: 'Director score' },
  'sum.bestDirector': { zh: '最佳导演', en: 'Best Director' },
  'sum.next': { zh: '下一位：{name}', en: 'Up next: {name}' },
  'sum.nextButton': { zh: '下一位玩家', en: 'Next player' },
  'sum.rematch': { zh: '再来一轮', en: 'Rematch' },
  'sum.backLobby': { zh: '返回大厅', en: 'Back to lobby' },
  'sum.standings': { zh: '派对总榜', en: 'Party Standings' },
  'sum.champion': { zh: '激光派对之王', en: 'Laser Party Champion' },
  'sum.youAreNext': { zh: '轮到你了！请戴上头显', en: "You're up! Put on the headset" },
  'sum.waitingHost': { zh: '等待主持人操作…', en: 'Waiting for the host…' },
  'sum.yourTurnBanner': { zh: '轮到你上场！', en: 'Your turn!' },
  'sum.allDone': { zh: '所有玩家已完成', en: 'All players have finished' },
  'sum.viewStandings': { zh: '查看总榜', en: 'View standings' },
  'sum.rematchParty': { zh: '再来一场（同名单）', en: 'Rematch party (same roster)' },

  'howto.title': { zh: '玩法说明', en: 'How to Play' },
  'howto.1': {
    zh: '戴头显的玩家用头部移动躲避激光，双手也要避开光束；捏合或手柄扳机确认操作。',
    en: 'The headset player dodges with head movement and keeps hands clear of beams; pinch or pull the trigger to confirm.',
  },
  'howto.2': {
    zh: '手机操作员选择图案、控制扫掠，并在危急时释放慢动作。',
    en: 'The phone operator picks patterns, sweeps beams and triggers slow-mo in a pinch.',
  },
  'howto.3': {
    zh: '擦弹与连续闪避累积连击倍率；被击中损失护盾，护盾耗尽回合结束。',
    en: 'Near misses and clean dodges build the combo multiplier; hits cost shields and empty shields end the round.',
  },
  'howto.4': {
    zh: '每回合 60–90 秒，玩家热座轮换，总分最高者获胜。',
    en: 'Rounds last 60–90 seconds; players rotate hot-seat; the highest total score wins.',
  },
  'howto.safety': {
    zh: '请预留至少 2×2 米净空，远离家具、线缆和他人。',
    en: 'Clear at least a 2×2 m area and stay away from furniture, cables and other people.',
  },
  'howto.close': { zh: '明白了', en: 'Got it' },

  'error.relay': { zh: '无法连接中继，请确认 relay 正在运行', en: 'Cannot reach relay — make sure the relay is running' },
  'error.xr': { zh: 'WebXR 会话启动失败，已回退桌面模式', en: 'WebXR session failed — falling back to desktop mode' },
  'error.room': { zh: '创建房间失败：{code}', en: 'Failed to create room: {code}' },
  'error.closed': { zh: '房间已关闭', en: 'Room closed' },

  'reactions.title': { zh: '现场反应', en: 'Live reactions' },
  'chat.placeholder': { zh: '发一条弹幕…', en: 'Send a message…' },

  'qa.roundShort': { zh: 'QA 短回合', en: 'QA short round' },
};

export function translate(lang, key, vars = {}) {
  const entry = STRINGS[key];
  let text = entry ? (entry[lang] || entry.zh || key) : key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      text = text.replaceAll(`{${k}}`, String(v));
    }
  }
  return text;
}

export function patternName(id, lang = 'zh') {
  const p = PATTERN_NAMES[id];
  return p ? p[lang] || p.zh : id;
}
