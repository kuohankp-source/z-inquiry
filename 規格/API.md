# Z專案 前台 ↔ 後端 溝通約定（API）

版本：v1（階段 2）。後端是 Apps Script 網頁應用程式；前台是 GitHub Pages 上的單頁網頁。
規格依據：`規格/規格書.md`（特別是 2、3、4.1、7.2 節）。本檔改動要先改規格書。

---

## 1. 呼叫方式

- 網址：`frontend/config.js` 的 `window.Z_CONFIG.api`（部署後由 Claude 填入）。
- 一律 `POST`，`Content-Type: text/plain;charset=utf-8`（避免瀏覽器跨網域預檢），body 是 JSON 字串：
  ```json
  { "action": "home", "session": "…", "其他參數": "…" }
  ```
- 回應一律 JSON：成功 `{ "ok": true, … }`；失敗 `{ "ok": false, "error": "代碼", "message": "給人看的中文說明" }`。
- **一個畫面只發一次請求**（規格 5「速度設計」）。
- 所有時間欄位是 ISO 字串（例 `2026-12-02T09:00:00.000Z`），前台用台灣時間顯示（`toLocaleString('zh-TW', {timeZone:'Asia/Taipei'})`）。

### 錯誤代碼

| error | 意思 | 前台該做什麼 |
| --- | --- | --- |
| `device_invalid` | 裝置沒登記或已停用 | 顯示「這台裝置還沒在知識系統登記」說明（見 2.1） |
| `login_failed` | 代碼或密碼錯誤、人員停用 | 留在登入頁顯示 message |
| `login_locked` | 錯太多次，暫時鎖住 | 顯示 message |
| `session_expired` | 閒置太久或已登出 | 清掉 session，回登入頁 |
| `forbidden` | 沒有權限、不是本店案件 | 顯示 message |
| `invalid` | 資料不對（必填沒填、狀態不能做這個動作等） | 顯示 message，留在原畫面 |
| `busy` | 系統忙碌 | 顯示「請稍後再試」 |
| `server` | 其他錯誤 | 顯示 message |

---

## 2. 身分

### 2.1 裝置
- 裝置登記沿用「店面知識系統」：同網站（kuohankp-source.github.io）的 `localStorage['sanada_device_token']`。
- **Z 前台只讀、不寫、不刪這個值。** 沒有這個值，或後端回 `device_invalid` 時，顯示：
  「這台裝置還沒登記。請先打開店面知識系統（https://kuohankp-source.github.io/knowledge/）輸入裝置碼登記，再回來這裡。」

### 2.2 登入狀態
- 登入成功後把 `session` 存在 `sessionStorage['z_session']`（關掉分頁就要重新登入）。
- 閒置 `idleMinutes` 分鐘（預設 30）沒有操作，前台自動登出回登入頁；後端也會自己判斷，逾時回 `session_expired`。

---

## 3. 動作清單

### `device` 確認裝置
```json
→ { "action": "device", "deviceToken": "…" }
← { "ok": true, "device": { "label": "中友店平板", "store": "S", "storeName": "中友" } }
```
`store` 可能是空字串（老闆、店長的裝置），這時門市同事不能登入。

### `login` 登入
```json
→ { "action": "login", "deviceToken": "…", "code": "A01", "password": "1234" }
← { "ok": true, "session": "…", "idleMinutes": 30,
    "user": { "code": "A01", "name": "小明", "role": "門市", "store": "S", "storeName": "中友" },
    "perms": ["門市操作", "修改基本資料", "管理常用提問"] }
```

### `logout` 登出
```json
→ { "action": "logout", "session": "…" }
← { "ok": true }
```

### `home` 門市首頁（待辦面板＋建檔需要的資料，一次拿齊）
```json
→ { "action": "home", "session": "…" }
← { "ok": true, "now": "…",
    "user": { …同 login… }, "perms": [ … ],
    "todos": [ 案件摘要, … ],
    "templates": [ { "id": "T1", "類別": "門市提問", "標題": "問尺寸", "內文": "…", "使用次數": 3 } ],
    "options": {
      "結案類型": ["已答覆", "無法聯絡", "客人取消", "非往來廠商"],
      "聯絡結果": { "Line": ["已傳送","未讀","已讀未回","已聯絡到"], "電話": ["未接通","已聯絡到"],
                   "簡訊": ["已傳送","已聯絡到"], "現場／客人來電": ["已聯絡到"] },
      "照片上限": 3,
      "查詢頁對外開放": false,
      "查詢頁網址": ""
    } }
```

**案件摘要**（todos、search 共用）：
```json
{ "單號": "QS26120201", "店別": "S", "是否測試單": false, "客人姓名": "王小明", "電話": "0912345678",
  "詢問商品": "Arai RX-7X", "目前狀態": "聯絡中", "目前第幾輪": 1,
  "到期時間": "ISO 或空字串", "下次聯絡時間": "ISO 或空字串", "建議下一步": "請用電話聯絡客人",
  "逾時": false, "建檔時間": "ISO" }
```
todos 已依「逾時優先、到期時間早的優先」排好。

### 補充約定（T003 回報後確認）
- `home` 的 `templates` 已由後端過濾成「門市提問」，前台不必再篩。
- `act` 的「照片」沒附照片時可省略或給空陣列，兩種都接受。
- **單號連結**：`前台網址/#/case/單號`（Discord 通知用）。未登入時先登入，登入後自動打開那張單。
- `search` 的 `includeClosed`：包含「已結案但還沒封存」的案件；封存資料的查詢留到階段 3 封存功能完成後再加。

### `search` 查詢本店案件
```json
→ { "action": "search", "session": "…", "q": "0912 或 單號 或 商品關鍵字", "includeClosed": true }
← { "ok": true, "results": [ 案件摘要, … ] }   // 最多 50 筆，新的在前
```

### `case` 案件詳情
```json
→ { "action": "case", "session": "…", "id": "QS26120201" }
← { "ok": true,
    "case": { 案件摘要的欄位 + "Line", "詢問內容", "照片": ["fileId", …], "最新給客人的訊息",
              "本輪選項": ["黑色","白色"], "結案類型", "結案時間" },
    "history": [ { "第幾輪": 1, "動作": "答覆", "前狀態": "…", "後狀態": "…", "內部說明": "…",
                   "給客人的訊息": "…", "提供給客人的選項": ["…"], "附加照片": ["fileId"],
                   "人員代碼": "S", "時間": "ISO" } ],
    "contacts": [ { "第幾輪": 1, "管道": "Line", "結果": "已傳送", "備註": "", "人員代碼": "A01", "時間": "ISO" } ],
    "responses": [ { "第幾輪": 1, "類型": "挑選項", "選擇的選項": "白色", "意見": "…", "時間": "ISO" } ],
    "actions": ["記錄聯絡", "轉回店長", "結案", "修改基本資料"],
    "options": { …同 home 的 options… } }
```
- `actions`：**現在這個人對這張單可以按的動作**（後端依流程表、權限、狀態算好）。前台只顯示這些按鈕。
- 門市看不到廠商紀錄（後端不回傳）。
- 照片不在這裡給內容，要另外用 `photo` 一張一張拿（點進詳情才載入）。

### `act` 執行動作（建檔、補件、記錄聯絡、轉回店長、結案、修改基本資料…）
```json
→ { "action": "act", "session": "…", "id": "QS26120201（建檔時不給）", "動作": "記錄聯絡",
    "資料": { "管道": "Line", "結果": "已傳送", "備註": "" } }
← { "ok": true, "id": "QS26120201", "case": 案件摘要 }
```
各動作的「資料」欄位：

| 動作 | 資料欄位（* 必填） |
| --- | --- |
| 建檔 | 客人姓名*、電話*、Line、詢問商品、詢問內容*、照片*（fileId 陣列，1～照片上限張）、是否測試單（true/false） |
| 補件完成 | 內部說明*、照片（可加） |
| 記錄聯絡 | 管道*、結果*（依 options.聯絡結果）、備註 |
| 轉回店長 | 內部說明*（客人追問什麼）、照片（可加） |
| 結案 | 結案類型*（options.結案類型 之一） |
| 修改基本資料 | 客人姓名、電話、Line、詢問商品、詢問內容（只送有改的） |

### `upload` 上傳一張照片（建檔、補件、追問前先上傳，拿到 fileId 再放進 act 的「照片」）
```json
→ { "action": "upload", "session": "…", "mimeType": "image/jpeg", "data": "base64（不含 data: 開頭）" }
← { "ok": true, "fileId": "…" }
```
前台先壓縮：長邊縮到 1280px、JPEG 品質 0.75（約 200KB）。上傳單張上限 2MB（base64 前）。

### `photo` 取一張照片
```json
→ { "action": "photo", "session": "…", "fileId": "…" }
← { "ok": true, "mimeType": "image/jpeg", "data": "base64" }
```
前台用 `data:` 網址顯示。

### `template` 常用模組（門市提問）
```json
→ { "action": "template", "session": "…", "op": "save", "類別": "門市提問", "標題": "問尺寸", "內文": "…" }
← { "ok": true, "template": { "id": "T5", … } }

→ { "action": "template", "session": "…", "op": "use", "id": "T5" }   // 點選一則時呼叫，使用次數 +1（可不等回應）
← { "ok": true }
```

### `report` 回報問題
```json
→ { "action": "report", "session": "…", "id": "相關單號（選填）", "內容": "按結案沒反應", "畫面": "case" }
← { "ok": true, "回報編號": "R0007" }
```
