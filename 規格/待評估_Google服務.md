# 待評估：Gemini API 額度、Firebase、Google Cloud

> 2026-12-03 整理。這些都**還沒決定要做**，老闆之後會自己再確認。價格與規則以官方頁面為準，Google 常改。

## 一、Gemini API 額度（給「拍紙本自動填欄位」用）

目前決定：**先不做 AI 辨識**，店員手打。

查到的重點：
- Google AI Pro 每月送 **US$10** API 額度，**每筆有效 12 個月、可以累積**。
- 要自己領：建立 Google 開發者計畫個人資料 → AI Studio 按「Get US$10 API credit」→ 開「自動套用」。建立資料前的月份不補發。
- **要先預付至少 US$5**（不退款、12 個月到期）。預付餘額是 0 時，送的額度也用不了。
- 控制收費：
  1. 預付制、**不開自動儲值** → 餘額用完 API 直接停，不刷卡。
  2. AI Studio「Spend」頁可設專案每月上限（實驗功能）。
  3. 計費約慢 10 分鐘，可能小額變負數，下次儲值扣。
- 估算用量：Flash-Lite 每張紙本約 0.1～0.2 台幣；三店每天各 30 張 ≈ 每月 US$3，10 美元夠用。
- **不建議**額度用完改用其他帳號的免費 API：
  - 免費版的資料會被 Google 拿去改進產品，紙本上有客人姓名電話。
  - 多帳號輪用有違反條款、被停權的風險。
- API 金鑰要放 Apps Script 私密設定（指令碼屬性），不能放進公開的 GitHub。

## 二、Firebase、Google Cloud（資料能不能搬過去）

見本次對話的評估，結論：**試用期不搬**，維持「試算表＋Apps Script＋雲端硬碟」。之後案件量大、試算表變慢，或要跟客訂單系統整合時再評估。

- Firebase 免費方案（Spark，不用綁卡）：Firestore 存 1 GiB、每天讀 5 萬次、寫 2 萬次（數字以官方頁為準）。
- 升級成付費（Blaze）後，**預算通知只會提醒、不會自動停**（只有少數服務能設花費上限），要自己寫程式停用帳單才能硬性擋住。
- 搬過去要重寫後端；老闆就不能直接在試算表看、改設定與資料。

來源：
- https://one.google.com/about/google-ai-plans/
- https://ai.google.dev/gemini-api/docs/pricing
- https://ai.google.dev/gemini-api/docs/billing
- https://firebase.google.com/pricing
- https://firebase.google.com/docs/projects/billing/budget-alerts
- https://firebase.google.com/docs/projects/billing/spend-caps
