# 雷射派對 Laser Party

[简体中文](README.md) · 繁體中文 · [English](README.en.md) · [日本語](README.ja.md) · [Русский](README.ru.md)

一人戴上頭戴裝置，閃避前方約兩公尺處的虛擬雷射。朋友掃描 QR Code，就能用手機操控光束或在旁觀戰、講評。每回合 60–90 秒，結算後換人上場。

![回合中的雷射牆](docs/media/web-02-mid-round.png)

**PICO Space Pro · WebXR · Desktop**  |  UI · 简体中文 / English

## 先用一台電腦試玩

在專案根目錄執行以下指令。需要 Go 1.27.4 以上版本，首次建置可能會下載兩個 Go 模組。請保留原本的網頁目錄結構。前端採用原生 ES 模組和隨附的 three.js，無須打包。

```sh
(cd relay && go build -o bin/laser-party-relay .)
./relay/bin/laser-party-relay
```

開啟[主機頁面](http://127.0.0.1:8080/)，按下 **Create Party Room**。單人試玩可開啟自動導演。另開分頁進入[手機介面](http://127.0.0.1:8080/phone/)，輸入大廳顯示的 4 碼房間代號和 6 位數配對碼，選擇操作員後確認主機名單已更新。若無法載入，先看[服務狀態](http://127.0.0.1:8080/healthz)是否回傳 `"ok": true`。

## 連接手機與頭戴裝置

預設只允許本機連線。按 Ctrl+C 結束，再於可信任的區域網路重新啟動。

```sh
./relay/bin/laser-party-relay --lan
```

1. 將裝置連上同一個 Wi-Fi。在頭戴裝置開啟啟動時列出的區網網址並建立房間。手機可掃描大廳的 QR Code，或在相同網址的 `/phone/` 輸入兩組代碼。QR Code 含房間權杖，請勿公開，也別將連接埠開放至網際網路。
2. 每間房只有一名操作員，其他人可以看分數、傳送表情或講評。操作員離線 5 秒後會釋出席位。手機斷線請用原分頁重新連線。成員資料保留 3 分鐘，主機可在 60 秒內重新連線。中繼服務重新啟動後需重新建房。
3. 桌面版可透過區網 HTTP 試玩，沉浸式 WebXR 可能需要瀏覽器信任的 HTTPS。搭配使用 `--tls-cert` 和 `--tls-key`，`--tls-auto` 產生的自簽憑證不會自動獲得信任。主機依序偵測 AR 透視與 VR，若皆不支援則可用桌面模式。PICO Space Pro 實機測試尚待完成。

## 玩一回合

- 設定出場順序、每人回合數和時長（60、75 或 90 秒）。簡單、派對、困難分別有 4、3、3 層護盾。進入 XR 前清出至少 2 × 2 公尺的空間，面向雷射牆校正。坐姿模式會改變校正提示，請勿假設頭部碰撞判定已關閉。
- 桌面版用滑鼠、WASD 或方向鍵移動，空白鍵或 Enter 確認，Esc 或 P 暫停，R 重新開始。在 XR 中可捏合手指或按下扳機確認。
- 留意琥珀色預警與閃避提示。能量足夠且冷卻結束後，操作員可選擇 P01–P16、掃射、翻轉網格或啟動慢動作。主機會檢查是否有路徑可走，必要時更換圖案。
- 連擊倍率最高 ×5，每 10 連擊補充一次慢動作。護盾耗盡或時間到後，查看結算卡、分享文字戰報，再換人上場。最後一輪結束後顯示總排名。

## 驗證與開發

在根目錄使用 Node.js 20+ 和 Go 執行。矩陣測試涵蓋 16 種圖案與 3 種難度，第二次納入手部姿勢。

```sh
npm test
(cd relay && go vet ./... && go test ./... && go test -race ./...)
node scripts/fairness-matrix.mjs --seeds=20
node scripts/fairness-matrix.mjs --seeds=3 --deep=3 --hands
```

在主機網址後加上 `/?qa=1&qaStage=round&qaPattern=P16`，確認自動開局及 P16 請求。改用 `/?qa=1&qaStage=summary` 可快速查看結算畫面。

[遊戲設計](docs/GDD.md) · [主機規劃](docs/ARCHITECTURE_HOST.md) · [中繼協定與限制](relay/README.md) · [更多畫面](docs/media/) · [參與貢獻](CONTRIBUTING.md)

## 程式與素材授權

- Laser Party [MIT](LICENSE) · [Relay MIT](relay/LICENSE)
- [three.js r174](https://github.com/mrdoob/three.js/blob/r174/LICENSE) · [MIT](web/vendor/LICENSE-three.txt)
- [gorilla/websocket · go-qrcode](relay/go.mod) · [BSD-2-Clause · MIT](relay/THIRD_PARTY_LICENSES.md) · [LICENSES](relay/licenses/)
- [pico-asset-library/audio](docs/AUDIO_CREDITS.md) · [CC0-1.0](web/audio/CREDITS.json) · [Audio](web/audio/cues/)
- [Feather · Lucide](assets/ASSET_CREDITS.md) · [MIT · ISC](assets/licenses/)
