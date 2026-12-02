# Z專案（詢問單系統）— Claude Code 工作手冊

## 專案是什麼
真田騎士用品三間門市（S 中友、D 北屯、M 松竹）的詢問單系統試用版。完整規格在 `規格/規格書.md`，**動工前先讀，規格有疑問就停下來問老闆，不要自己猜**。

## 溝通
- 一律用繁體中文（台灣用語）回覆與撰寫文件、註解。
- 老闆不是工程師：說明時少用術語，要老闆做的事寫成一步一步。
- 老闆用語音輸入，訊息可能被轉成簡體中文，照意思理解即可。

## 不能碰的東西
- 盤點系統、現有客訂單與進貨試算表、店內資料用的 Google 帳號：一律不讀不寫。
- 只在本資料夾內工作。

## 帳號
- clasp、Apps Script、試算表、照片資料夾：老闆的 Gemini AI Pro 帳號。
- GitHub：kuohankp-source。
- Antigravity CLI（agy）：目前登的是 Gemini AI Pro 帳號，**暫停使用**（見下方「派工」）。

## 資料夾結構
- `規格/`：規格書與各模組說明
- `任務/`：派工單（Claude 寫給 Antigravity）
- `回報/`：Antigravity 完成後的回報
- `frontend/`：GitHub Pages 前台
- `backend/`：Apps Script（clasp 同步）
- `tests/`：流程測試腳本

## 派工（Claude Code → Antigravity）
> **暫停派工（老闆決定，2026-12-03）**：Google 近期有 Antigravity 相關的帳號停權事件，而 agy 登的帳號同時放著 Apps Script、試算表、照片資料夾。
> - 先不要派工給 Antigravity，工作由 Claude 直接做。
> - 之後真的要用，先請老闆讓 agy **改登另一個不放任何店內資料的 Google 帳號**，確認後才能派工。
> - 只能用官方原版 `agy` 指令、由 agy 自己登入；不可把它的登入權杖給別的程式用，不可透過代理程式或改裝版。
> - 已完成的派工：T000～T003（2026-12-02），系統運作本身不依賴 Gemini。

1. 把任務寫成 `任務/T###_名稱.md`：目標、要讀的規格段落、可以改的檔案、不能改的檔案、驗收標準、回報要寫什麼。
2. 執行：`agy -p "讀 任務/T###_名稱.md 並照做，完成後把結果寫進 回報/T###.md" --output-format json --print-timeout 600s`
3. 讀回報、檢查改動（git diff），不合格就再派一次附上原因；兩次仍不合格就停下來告訴老闆。
4. Antigravity 只在自己的支線 `agy/…` 工作；Claude 在 `claude/…`；**main 只有老闆同意才合併**。
5. 找不到 `agy` 指令時：Windows 使用者環境變數 Path 要有 `C:\Users\kuoha\AppData\Local\agy\bin`，設定後重開 Claude App。

## 開發原則
- 核心不綁定單據類型（之後要加維修單 F、轉客訂單 C）。
- 規則、權限、時限、發送時間、webhook、假日全部放試算表設定，不寫死。
- 速度：只讀未結案、一頁一次請求、固定資料快取、舊案封存。
- Apps Script 免費額度與其他店內系統共用，觸發器與請求要省。
- 每次修改後跑 `tests/` 的流程測試。
- 改規格先改 `規格/規格書.md`，再改程式。

## 階段 0 準備（已完成）
- [x] git init，建立 `.gitignore`、資料夾結構，第一次 commit
- [x] 建 GitHub 儲存庫（公開；程式碼內不放密碼、webhook、客人資料）並推上去，main 設為受保護
- [x] 確認 `agy --version`，在本資料夾做一次派工小測試
- [x] clasp 登入（Gemini AI Pro 帳號），建立新的 Apps Script 專案與試算表
- [x] 派工：請 Antigravity 審閱 `規格/規格書.md`，意見寫進 `回報/T001_規格審稿.md`
- [x] 整理審稿意見，需要老闆決定的列給老闆

## 環境備忘（階段 0 建立）
- GitHub：https://github.com/kuohankp-source/z-inquiry（公開，main 受保護需 PR）
- clasp 在 PowerShell 要打 `clasp.cmd`（系統擋 .ps1）；`.clasp.json` 指向 `backend/`，時區 Asia/Taipei
- gh 在 `C:\Program Files\GitHub CLI\gh.exe`
- 後端網址（部署 ID 固定，更新用 `clasp.cmd update-deployment AKfycbxHCmWRi-wgxq-3skANBPSEPAHHSNVCGuSRWmnA1O099i2lCgl5pTD7qNiaT0Mm09c`）：https://script.google.com/macros/s/AKfycbxHCmWRi-wgxq-3skANBPSEPAHHSNVCGuSRWmnA1O099i2lCgl5pTD7qNiaT0Mm09c/exec
- Antigravity 平行工作：`git worktree add .worktrees/T### -b agy/T###`，在該資料夾執行 agy
- 老闆已回覆 `回報/階段0_待老闆決定.md`，已併入規格書 v1.1

## 目前階段：1 核心（支線 claude/stage1）
- [x] 單號、狀態流轉（流程表驅動）、權限表、聯絡規則、工作日與到期、通知排程
- [x] 流程測試 `node tests/run.js`（記憶體版試算表，不碰真試算表）
- [x] 派工 T002 交叉檢查，修正 24 條意見中的錯誤與風險
- [x] 老闆在試算表執行「Z專案 → 初始化／補齊工作表」
- [x] 門市逾時改當班次、聯絡改一天一次（隔天第一班）、門市休業表
- [x] 老闆跑「Z專案 → 自我檢查」：全部通過（2026-12-02）
- 留給階段 2：登入（讀店面知識系統 users/devices，只讀）、schema「人員」→「角色調整」、移除 Z 的「裝置」表
- 留給階段 3：封存與每週觸發器
- 店面知識系統試算表 ID：1n-mmjrAKAPaqDUJbyx-R-F1glmZSWTUciqeU0jmkL0A（只讀；password 欄不要讀進對話）

## 目前階段：3 後台（支線 claude/stage3，從 claude/stage2 分出）
- [x] 規格 v1.2：照片編輯（4.0）、轉客訂單（3.6）；後端已部署 @3
- [x] 門市前台：照片編輯（畫線、框選、轉向、上一步）、轉客訂單、填客訂單號
- [ ] 老闆在試算表執行「Z專案 → 初始化／補齊工作表」（補流程、權限新列，轉回店長條件改「可重開」）
- [x] 店長／老闆畫面：三店待處理、客人已回應提示、全部運作中（逾時在前）、店別篩選、廠商紀錄、答覆／問廠商／退回補件／作廢、常用回覆（點選可改、存為常用）；模擬帳號 S / 9999
- [x] 廠商照片（規格 v1.3）：待問／已問勾選本單照片＋加新照片、舊照片編輯另存、已問沿用待問、合成給廠商的圖片與下載原圖；後端 @5
- [ ] 老闆執行「初始化／補齊工作表」補「廠商紀錄.照片」欄與「廠商照片上限」設定
- [x] 修改已送出內容（規格 v1.4、3.2.1）：店長改廠商紀錄／答覆／退回補件，門市改補件／追問說明、補加移除照片；舊版本存「修改紀錄」欄；後端 core_edit.js、API `edit`；部署 @6
- [ ] 老闆執行「初始化／補齊工作表」補「案件.已移除照片」「處理紀錄.修改紀錄」「廠商紀錄.修改紀錄」欄
- [x] 草稿暫存（規格 4.0a）：輸入與照片存 IndexedDB、跟著人員代碼、重新整理後自動回原畫面、首頁草稿清單；給廠商的圖片改成先預覽再按「分享給廠商」
- [x] 分享到 LINE（規格 4.0b）：確認訊息、給客人的回覆、給廠商的文字＋照片；顯示並複製客人 LINE 名稱；分享回覆後一鍵記錄 Line 已傳送；系統設定「店家名稱」「確認訊息結尾」；後端 @7
- [ ] 老闆執行「初始化／補齊工作表」補「店家名稱」「確認訊息結尾」設定
- [x] 店長老闆到店值班（2026-12-03）：店長開放門市操作（真試算表 權限!D2 已改「是」）、沒綁門市的裝置建檔要選門市、店長老闆首頁「門市待辦」分頁；後端 @9
- [ ] 回報問題清單、常用回覆管理與設定畫面、以客人視角預覽、封存與每週觸發器
- 客訂單試算表：試用期不讀不寫；架構重編完成後再做直接寫入與兩邊互連

