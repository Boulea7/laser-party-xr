# Laser Party

[简体中文](README.md) · [繁體中文](README.zh-TW.md) · [English](README.en.md) · 日本語 · [Русский](README.ru.md)

ヘッドセットを着けたプレイヤーは、約 2 m 先の仮想の壁に現れるレーザーをよけます。友達は QR コードを読み取り、スマホからレーザーを操作したり実況したりできます。1 ラウンドは 60〜90 秒。結果を確認したら次の人に交代します。

![プレイ中のレーザーの壁](docs/media/web-02-mid-round.png)

**PICO Space Pro · WebXR · Desktop**  |  UI · 简体中文 / English

## パソコン 1 台で両方の役を試す

Go 1.27.4 以降を用意し、リポジトリのルートで実行します。初回は Go モジュールを 2 つダウンロードする場合があります。Web 用のディレクトリは移動せずに使ってください。フロントエンドは標準の ES モジュールと同梱の three.js を使うため、バンドルは不要です。

```sh
(cd relay && go build -o bin/laser-party-relay .)
./relay/bin/laser-party-relay
```

[ホスト画面](http://127.0.0.1:8080/)で **Create Party Room** を選びます。1 人で遊ぶ場合は自動演出をオンにします。別のタブで[スマホ画面](http://127.0.0.1:8080/phone/)を開き、ロビーに表示された 4 文字のルームコードと 6 桁のペアリングコードを入力します。操作役を選び、ホストの参加者一覧に反映されるか確認します。画面が開かない場合は[稼働状況](http://127.0.0.1:8080/healthz)に `"ok": true` が含まれるか確認してください。

## スマホとヘッドセットを接続する

初期設定では同じパソコンからのみ接続できます。Ctrl+C で終了し、信頼できる LAN 内で起動し直します。

```sh
./relay/bin/laser-party-relay --lan
```

1. 全端末を同じ Wi-Fi に接続します。起動時に表示された LAN 用 URL をヘッドセットで開き、ルームを作ります。スマホではロビーの QR コードを読み取るか、同じサーバーの `/phone/` に両方のコードを入力します。QR コードにはルームのトークンが含まれます。画像の公開やインターネットへのポート開放は避けてください。
2. 操作役は 1 人で、観客はスコアを見たり、絵文字やコメントを送ったりできます。操作役が切断して 5 秒経つと別の人が操作役になれます。スマホは元のタブで再接続してください。参加者情報は切断後 3 分間保持され、ホストの再接続猶予は 60 秒です。中継サーバーを再起動するとルームは消えます。
3. デスクトップでは LAN 内の HTTP で遊べます。没入型 WebXR には信頼済みの HTTPS が必要な場合があります。`--tls-cert` と `--tls-key` を併用してください。`--tls-auto` の自己署名証明書は自動では信頼されません。ホストはパススルー AR、VR の順に対応状況を確認します。どちらも使えない場合はデスクトップで遊べます。PICO Space Pro 実機での検証は今後の課題です。

## ラウンドの流れ

- 順番、各自のプレイ回数、制限時間（60、75、90 秒）を設定します。シールドは Easy で 4 枚、Party と Hard で 3 枚です。XR 開始前に最低 2 × 2 m の空間を空け、壁を向いて位置を調整します。着席モードでは案内が変わりますが、頭部の当たり判定が無効になるとは限りません。
- マウス、WASD、矢印キーで移動し、スペースか Enter で決定、Esc か P で一時停止、R でやり直します。XR では指をつまむかトリガーを引いて決定します。
- 琥珀色の予告とヒントを見て、光線をよけます。操作役はエネルギーと待ち時間に応じて P01〜P16 の選択、なぎ払い、格子の反転、スロー再生ができます。ホストは回避経路を調べ、必要に応じてパターンを差し替えます。
- コンボ倍率は最大 5 倍で、10 コンボごとにスローが 1 回分増えます。シールドか時間が尽きたら結果カードを確認し、テキストで成績を共有して交代します。全員が終わると総合順位が表示されます。

## 検証と開発

ルートで Node.js 20 以降と Go を使って実行します。16 パターンを 3 段階の難易度で検査し、2 回目は手の姿勢も考慮します。

```sh
npm test
(cd relay && go vet ./... && go test ./... && go test -race ./...)
node scripts/fairness-matrix.mjs --seeds=20
node scripts/fairness-matrix.mjs --seeds=3 --deep=3 --hands
```

ホストの URL に `/?qa=1&qaStage=round&qaPattern=P16` を付けると自動開始と P16 のリクエストを確認できます。`/?qa=1&qaStage=summary` では短いラウンドで結果画面まで進みます。

[ゲーム設計](docs/GDD.md) · [ホストの開発計画](docs/ARCHITECTURE_HOST.md) · [中継プロトコルと制限](relay/README.md) · [画面例](docs/media/) · [開発への参加](CONTRIBUTING.md)

## コードと素材のライセンス

- Laser Party [MIT](LICENSE) · [Relay MIT](relay/LICENSE)
- [three.js r174](https://github.com/mrdoob/three.js/blob/r174/LICENSE) · [MIT](web/vendor/LICENSE-three.txt)
- [gorilla/websocket · go-qrcode](relay/go.mod) · [BSD-2-Clause · MIT](relay/THIRD_PARTY_LICENSES.md) · [LICENSES](relay/licenses/)
- [pico-asset-library/audio](docs/AUDIO_CREDITS.md) · [CC0-1.0](web/audio/CREDITS.json) · [Audio](web/audio/cues/)
- [Feather · Lucide](assets/ASSET_CREDITS.md) · [MIT · ISC](assets/licenses/)
