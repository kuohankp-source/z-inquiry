// Z專案 門市前台 模擬後端（網址加上 ?mock=1 時啟用）
// 完全依照 規格/API.md 回應格式與 規格/規格書.md 狀態轉換規則實作

(function (global) {
  'use strict';

  const MOCK_DEVICE_INVALID_MSG =
    '這台裝置還沒登記。請先打開店面知識系統（https://kuohankp-source.github.io/knowledge/）輸入裝置碼登記，再回來這裡。';

  // 輔助時間工具（回傳 ISO 字串）
  function offsetISO(minutesOffset) {
    return new Date(Date.now() + minutesOffset * 60 * 1000).toISOString();
  }

  // 計算下一個早班結束時間（台灣時間 17:00，簡化模擬）
  function nextMorningShiftISO(daysAhead) {
    const d = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
    // 設定為隔天 11:30 台灣時間 (UTC+8 => 03:30 UTC)
    d.setUTCHours(3, 30, 0, 0);
    return d.toISOString();
  }

  function nextShiftDueISO(daysAhead) {
    const d = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
    // 17:00 台灣時間 (UTC+8 => 09:00 UTC)
    d.setUTCHours(9, 0, 0, 0);
    return d.toISOString();
  }

  // 動態產生示意圖片（SVG 轉 base64，不依賴外部圖片檔案）
  function makeSamplePhotoBase64(title, subtitle, accentColor) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600">
      <rect width="800" height="600" fill="#f1f5f9"/>
      <rect x="40" y="40" width="720" height="520" rx="24" fill="#ffffff" stroke="#cbd5e1" stroke-width="4"/>
      <circle cx="400" cy="240" r="110" fill="${accentColor}" opacity="0.16"/>
      <path d="M310 260 C310 175 350 145 408 145 C468 145 505 182 505 245 C505 288 482 315 445 315 L335 315 C318 315 310 296 310 260 Z" fill="${accentColor}"/>
      <path d="M402 182 L488 214 L484 264 L392 264 Z" fill="#1e293b"/>
      <text x="400" y="395" text-anchor="middle" font-family="sans-serif" font-size="34" font-weight="700" fill="#0f172a">${title}</text>
      <text x="400" y="445" text-anchor="middle" font-family="sans-serif" font-size="22" fill="#475569">${subtitle}</text>
      <text x="400" y="510" text-anchor="middle" font-family="sans-serif" font-size="18" fill="#94a3b8">模擬照片（透過 photo API 延遲載入）</text>
    </svg>`;
    return btoa(unescape(encodeURIComponent(svg)));
  }

  // 模擬後端狀態資料庫
  function createInitialState() {
    const photos = {
      'mock_paper_1': {
        mimeType: 'image/svg+xml',
        data: makeSamplePhotoBase64('紙本詢問單', '王小明 0912-xxx-678 RX-7X', '#64748b')
      },
      'mock_photo_1': {
        mimeType: 'image/svg+xml',
        data: makeSamplePhotoBase64('Arai RX-7X 選手彩繪', '正面外觀（建檔照片）', '#2563eb')
      },
      'mock_photo_2': {
        mimeType: 'image/svg+xml',
        data: makeSamplePhotoBase64('Arai RX-7X 側面標籤', '條碼較模糊（待補件）', '#d97706')
      },
      'mock_photo_3': {
        mimeType: 'image/svg+xml',
        data: makeSamplePhotoBase64('SHOEI Z-8 消光黑', '帽體外觀（建檔照片）', '#334155')
      },
      'mock_photo_4': {
        mimeType: 'image/svg+xml',
        data: makeSamplePhotoBase64('AGV K6 S 鏡片', '鏡片卡榫特寫', '#0284c7')
      },
      'mock_photo_5': {
        mimeType: 'image/svg+xml',
        data: makeSamplePhotoBase64('KYT TTC 鏡片座', '左側底座破裂位置', '#0d9488')
      },
      'mock_photo_6': {
        mimeType: 'image/svg+xml',
        data: makeSamplePhotoBase64('OGK Ryuki 內襯組', '內襯尺寸標示 L', '#dc2626')
      },
      'mock_photo_7': {
        mimeType: 'image/svg+xml',
        data: makeSamplePhotoBase64('SHOEI X-15 測試單', '測試用帽款照片', '#7c3aed')
      },
      'mock_photo_8': {
        mimeType: 'image/svg+xml',
        data: makeSamplePhotoBase64('Arai Astro-GX 扣具', '下巴頤帶扣具照片', '#475569')
      },
      'mock_photo_9': {
        mimeType: 'image/svg+xml',
        data: makeSamplePhotoBase64('HJC RPHA 12 鏡片', '電鍍片型號確認', '#16a34a')
      }
    };

    const options = {
      '結案類型': ['已答覆', '無法聯絡', '客人取消', '非往來廠商'],
      '聯絡結果': {
        'Line': ['已傳送', '未讀', '已讀未回', '已聯絡到'],
        '電話': ['未接通', '已聯絡到'],
        '簡訊': ['已傳送', '已聯絡到'],
        '現場／客人來電': ['已聯絡到']
      },
      '照片上限': 3,
      '廠商照片上限': 8,
      '紙本照片上限': 2,
      // 模擬模式直接開放查詢頁，方便看客人畫面（網址指向本機的 q/，帶 mock=1）
      '查詢頁對外開放': true,
      '查詢頁網址': (function () {
        try {
          return global.location.origin + global.location.pathname.replace(/[^/]*$/, '') + 'q/?mock=1';
        } catch (e) { return ''; }
      })()
    };

    const templates = [
      {
        id: 'T1',
        '類別': '門市提問',
        '標題': '問尺寸與調貨時間',
        '內文': '客人想詢問此帽款目前廠商是否有現貨（尺寸如備註），若需訂購大約需要幾個工作天到貨？',
        '使用次數': 8
      },
      {
        id: 'T2',
        '類別': '門市提問',
        '標題': '問配件／內襯單買報價',
        '內文': '客人詢問此帽款的鏡片／內襯配件是否可單獨訂購？請協助確認報價與交期。',
        '使用次數': 5
      },
      { id: 'T3', '類別': '對客人', '標題': '有現貨', '內文': '您好！您詢問的商品目前有現貨，歡迎到店試戴，或告訴我們尺寸幫您保留。', '使用次數': 6 },
      { id: 'T4', '類別': '對客人', '標題': '需訂貨', '內文': '您好！您詢問的商品需要向廠商訂貨，約 7～10 個工作天到店，需要幫您訂嗎？', '使用次數': 3 },
      { id: 'T5', '類別': '對廠商', '標題': '問交期', '內文': '請問這款目前有沒有現貨？沒有的話下一批大約什麼時候到？', '使用次數': 4 },
      { id: 'T6', '類別': '對門市（答覆）', '標題': '現貨可保留', '內文': '有現貨，客人要的話可以保留 3 天。', '使用次數': 2 },
      { id: 'T7', '類別': '對門市（退回補件）', '標題': '補拍內標', '內文': '請補拍帽子內標（尺寸與製造日期那張）。', '使用次數': 2 }
    ];

    const cases = [
      // 1. 待補件（逾時）
      {
        '單號': 'QS26120201',
        '店別': 'S',
        '是否測試單': false,
        '客人姓名': '王小明',
        '電話': '0912345678',
        'Line': 'wang_ming88',
        '詢問商品': 'Arai RX-7X 選手彩繪 L號',
        '詢問內容': '客人詢問這頂彩繪款是否還能向總代理訂貨，以及頭頂內襯能否一併加購。',
        '照片': ['mock_photo_1', 'mock_photo_2'],
        '紙本照片': ['mock_paper_1'],
        '目前狀態': '待補件',
        '目前第幾輪': 1,
        '到期時間': offsetISO(-120),
        '下次聯絡時間': '',
        '建議下一步': '',
        '逾時': true,
        '建檔時間': offsetISO(-1440),
        '最新給客人的訊息': '',
        '本輪選項': [],
        '結案類型': '',
        '結案時間': '',
        history: [
          {
            '第幾輪': 1,
            '動作': '建檔',
            '前狀態': '',
            '後狀態': '待店長處理',
            '內部說明': '中友門市建檔',
            '給客人的訊息': '',
            '提供給客人的選項': [],
            '附加照片': ['mock_photo_1', 'mock_photo_2'],
            '人員代碼': 'A01',
            '時間': offsetISO(-1440)
          },
          {
            '第幾輪': 1,
            '動作': '退回補件',
            '前狀態': '待店長處理',
            '後狀態': '待補件',
            '內部說明': '第二張側面條碼拍糊了看不清型號，請補拍內襯上的製造日期與型號貼紙。',
            '給客人的訊息': '',
            '提供給客人的選項': [],
            '附加照片': [],
            '人員代碼': 'S',
            '時間': offsetISO(-360)
          }
        ],
        contacts: [],
        responses: []
      },

      // 2. 客人已回應（有選項）
      {
        '單號': 'QS26120202',
        '店別': 'S',
        '是否測試單': false,
        '客人姓名': '林美華',
        '電話': '0923456789',
        'Line': 'meihua_lin',
        '詢問商品': 'SHOEI Z-8 M號',
        '詢問內容': '想問 Z-8 消光黑 M 號目前交期，若要等很久也可以考慮其他素色現貨。',
        '照片': ['mock_photo_3'],
        '目前狀態': '客人已回應',
        '目前第幾輪': 1,
        '到期時間': offsetISO(180),
        '下次聯絡時間': '',
        '建議下一步': '',
        '逾時': false,
        '建檔時間': offsetISO(-2880),
        '最新給客人的訊息': '您好！已為您確認 SHOEI Z-8 M 號目前供貨狀況：亮面黑與水泥灰廠商有現貨（約 3 天到店），消光黑需排單約 2 週。請告訴我們您想選擇哪一款，我們立即為您安排！',
        '本輪選項': ['亮面黑（現貨）', '消光黑（需等 2 週）', '水泥灰（現貨）'],
        '結案類型': '',
        '結案時間': '',
        history: [
          {
            '第幾輪': 1,
            '動作': '建檔',
            '前狀態': '',
            '後狀態': '待店長處理',
            '內部說明': '門市建檔',
            '給客人的訊息': '',
            '提供給客人的選項': [],
            '附加照片': ['mock_photo_3'],
            '人員代碼': 'A01',
            '時間': offsetISO(-2880)
          },
          {
            '第幾輪': 1,
            '動作': '答覆',
            '前狀態': '等廠商回覆',
            '後狀態': '待聯絡客人',
            '內部說明': '已跟總代理確認，亮面黑跟水泥灰可直接叫貨，消光黑要等 2 週。',
            '給客人的訊息': '您好！已為您確認 SHOEI Z-8 M 號目前供貨狀況：亮面黑與水泥灰廠商有現貨（約 3 天到店），消光黑需排單約 2 週。請告訴我們您想選擇哪一款，我們立即為您安排！',
            '提供給客人的選項': ['亮面黑（現貨）', '消光黑（需等 2 週）', '水泥灰（現貨）'],
            '附加照片': [],
            '人員代碼': 'S',
            '時間': offsetISO(-600)
          }
        ],
        contacts: [
          {
            '第幾輪': 1,
            '動作': '記錄聯絡',
            '管道': 'Line',
            '結果': '已傳送',
            '備註': '已貼回覆訊息給客人',
            '人員代碼': 'A01',
            '時間': offsetISO(-540)
          }
        ],
        responses: [
          {
            '第幾輪': 1,
            '類型': '挑選項',
            '選擇的選項': '消光黑（需等 2 週）',
            '意見': '可以等兩週沒關係，請幫我保留，到貨再通知我來取！',
            '時間': offsetISO(-45)
          }
        ]
      },

      // 3. 待聯絡客人（逾時）
      {
        '單號': 'QS26120203',
        '店別': 'S',
        '是否測試單': false,
        '客人姓名': '陳志豪',
        '電話': '0934567890',
        'Line': 'hao_rider',
        '詢問商品': 'AGV K6 S 電鍍藍鏡片',
        '詢問內容': '詢問 K6 S 原廠電鍍藍鏡片價格與是否附防霧片扣點。',
        '照片': ['mock_photo_4'],
        '目前狀態': '待聯絡客人',
        '目前第幾輪': 1,
        '到期時間': offsetISO(-65),
        '下次聯絡時間': '',
        '建議下一步': '請先用 Line 聯絡客人',
        '逾時': true,
        '建檔時間': offsetISO(-2000),
        '最新給客人的訊息': '陳先生您好！已確認 AGV K6 S 原廠電鍍藍鏡片目前有現貨，售價 NT$3,200，鏡片本身有預留 Pinlock 防霧片扣點（防霧片另購）。如需幫您保留，歡迎直接回覆我們喔！',
        '本輪選項': [],
        '結案類型': '',
        '結案時間': '',
        history: [
          {
            '第幾輪': 1,
            '動作': '建檔',
            '前狀態': '',
            '後狀態': '待店長處理',
            '內部說明': '',
            '給客人的訊息': '',
            '提供給客人的選項': [],
            '附加照片': ['mock_photo_4'],
            '人員代碼': 'A01',
            '時間': offsetISO(-2000)
          },
          {
            '第幾輪': 1,
            '動作': '答覆',
            '前狀態': '待店長處理',
            '後狀態': '待聯絡客人',
            '內部說明': '代理商現貨價 3200，扣點有附但不含防霧片本身，再幫我通知客人。',
            '給客人的訊息': '陳先生您好！已確認 AGV K6 S 原廠電鍍藍鏡片目前有現貨，售價 NT$3,200，鏡片本身有預留 Pinlock 防霧片扣點（防霧片另購）。如需幫您保留，歡迎直接回覆我們喔！',
            '提供給客人的選項': [],
            '附加照片': [],
            '人員代碼': 'S',
            '時間': offsetISO(-480)
          }
        ],
        contacts: [],
        responses: []
      },

      // 4. 聯絡中（未逾時，Line 兩次未讀，建議下一步打電話）
      {
        '單號': 'QS26120204',
        '店別': 'S',
        '是否測試單': false,
        '客人姓名': '張雅婷',
        '電話': '0955112233',
        'Line': 'yating_c',
        '詢問商品': 'KYT TTC 鏡片座組',
        '詢問內容': '左側鏡片座斷裂，詢問單買一組原廠鏡片座的價格及是否需要把帽子帶來安裝。',
        '照片': ['mock_photo_5'],
        '目前狀態': '聯絡中',
        '目前第幾輪': 1,
        '到期時間': offsetISO(240),
        '下次聯絡時間': offsetISO(-30),
        '建議下一步': '請用電話聯絡客人',
        '逾時': false,
        '建檔時間': offsetISO(-4320),
        '最新給客人的訊息': '張小姐您好！KYT TTC 原廠鏡片座一組（含左右兩邊）售價 NT$250，店內可協助免費安裝，調貨約 3～5 個工作天。確認需要訂購請告知我們喔！',
        '本輪選項': [],
        '結案類型': '',
        '結案時間': '',
        history: [
          {
            '第幾輪': 1,
            '動作': '建檔',
            '前狀態': '',
            '後狀態': '待店長處理',
            '內部說明': '',
            '給客人的訊息': '',
            '提供給客人的選項': [],
            '附加照片': ['mock_photo_5'],
            '人員代碼': 'A01',
            '時間': offsetISO(-4320)
          },
          {
            '第幾輪': 1,
            '動作': '答覆',
            '前狀態': '等廠商回覆',
            '後狀態': '待聯絡客人',
            '內部說明': '鏡片座成對賣 250 元，可幫裝。',
            '給客人的訊息': '張小姐您好！KYT TTC 原廠鏡片座一組（含左右兩邊）售價 NT$250，店內可協助免費安裝，調貨約 3～5 個工作天。確認需要訂購請告知我們喔！',
            '提供給客人的選項': [],
            '附加照片': [],
            '人員代碼': 'S',
            '時間': offsetISO(-3000)
          }
        ],
        contacts: [
          {
            '第幾輪': 1,
            '管道': 'Line',
            '結果': '已傳送',
            '備註': '第一次傳訊通知',
            '人員代碼': 'A01',
            '時間': offsetISO(-2800)
          },
          {
            '第幾輪': 1,
            '管道': 'Line',
            '結果': '未讀',
            '備註': '隔天確認未讀，再補發一次提醒',
            '人員代碼': 'A01',
            '時間': offsetISO(-1400)
          }
        ],
        responses: []
      },

      // 5. 聯絡中（逾時，聯絡流程走完）
      {
        '單號': 'QS26120205',
        '店別': 'S',
        '是否測試單': false,
        '客人姓名': '黃建國',
        '電話': '0966223344',
        'Line': '',
        '詢問商品': 'OGK Kabuto Ryuki 內襯組 L號',
        '詢問內容': '客人沒有留 Line，想問全套三件式內襯價格與是否有現貨。',
        '照片': ['mock_photo_6'],
        '目前狀態': '聯絡中',
        '目前第幾輪': 1,
        '到期時間': offsetISO(-90),
        '下次聯絡時間': offsetISO(-420),
        '建議下一步': '聯絡流程已走完，可用「無法聯絡」結案',
        '逾時': true,
        '建檔時間': offsetISO(-7200),
        '最新給客人的訊息': '黃先生您好！OGK Kabuto Ryuki L 號全套三件式內襯售價 NT$1,650，廠商有現貨約 4 個工作天可到店，請再來電或回訊告知是否為您訂購。',
        '本輪選項': [],
        '結案類型': '',
        '結案時間': '',
        history: [
          {
            '第幾輪': 1,
            '動作': '建檔',
            '前狀態': '',
            '後狀態': '待店長處理',
            '內部說明': '客人未留 Line，僅留手機',
            '給客人的訊息': '',
            '提供給客人的選項': [],
            '附加照片': ['mock_photo_6'],
            '人員代碼': 'A01',
            '時間': offsetISO(-7200)
          },
          {
            '第幾輪': 1,
            '動作': '答覆',
            '前狀態': '等廠商回覆',
            '後狀態': '待聯絡客人',
            '內部說明': '廠商報價 1650，四天到店。',
            '給客人的訊息': '黃先生您好！OGK Kabuto Ryuki L 號全套三件式內襯售價 NT$1,650，廠商有現貨約 4 個工作天可到店，請再來電或回訊告知是否為您訂購。',
            '提供給客人的選項': [],
            '附加照片': [],
            '人員代碼': 'S',
            '時間': offsetISO(-6000)
          }
        ],
        contacts: [
          {
            '第幾輪': 1,
            '管道': '電話',
            '結果': '未接通',
            '備註': '響很久無人接聽',
            '人員代碼': 'A01',
            '時間': offsetISO(-5200)
          },
          {
            '第幾輪': 1,
            '管道': '電話',
            '結果': '未接通',
            '備註': '轉語音信箱',
            '人員代碼': 'A01',
            '時間': offsetISO(-3800)
          },
          {
            '第幾輪': 1,
            '管道': '簡訊',
            '結果': '已傳送',
            '備註': '已傳簡訊告知報價與門市電話',
            '人員代碼': 'A01',
            '時間': offsetISO(-2200)
          }
        ],
        responses: []
      },

      // 6. 待聯絡客人（測試單）
      {
        '單號': 'QS26120206',
        '店別': 'S',
        '是否測試單': true,
        '客人姓名': '測試客人',
        '電話': '0900000001',
        'Line': 'test_line',
        '詢問商品': 'SHOEI X-15（測試單）',
        '詢問內容': '這是試用期用來驗證流程的測試詢問單，請店長回覆測試訊息。',
        '照片': ['mock_photo_7'],
        '目前狀態': '待聯絡客人',
        '目前第幾輪': 1,
        '到期時間': offsetISO(300),
        '下次聯絡時間': '',
        '建議下一步': '請用 Line 聯絡客人',
        '逾時': false,
        '建檔時間': offsetISO(-300),
        '最新給客人的訊息': '【測試回覆】您好，這是系統測試用的給客人訊息，您可以按旁邊的複製按鈕測試剪貼簿功能。',
        '本輪選項': [],
        '結案類型': '',
        '結案時間': '',
        history: [
          {
            '第幾輪': 1,
            '動作': '建檔',
            '前狀態': '',
            '後狀態': '待店長處理',
            '內部說明': '測試流程建檔',
            '給客人的訊息': '',
            '提供給客人的選項': [],
            '附加照片': ['mock_photo_7'],
            '人員代碼': 'A01',
            '時間': offsetISO(-300)
          },
          {
            '第幾輪': 1,
            '動作': '答覆',
            '前狀態': '待店長處理',
            '後狀態': '待聯絡客人',
            '內部說明': '測試單答覆完成',
            '給客人的訊息': '【測試回覆】您好，這是系統測試用的給客人訊息，您可以按旁邊的複製按鈕測試剪貼簿功能。',
            '提供給客人的選項': [],
            '附加照片': [],
            '人員代碼': 'S',
            '時間': offsetISO(-120)
          }
        ],
        contacts: [],
        responses: []
      },

      // 7. 待店長處理（不出現在門市待辦，可在查詢找到）
      {
        '單號': 'QS26120207',
        '店別': 'S',
        '是否測試單': false,
        '客人姓名': '李佳穎',
        '電話': '0977334455',
        'Line': 'jiaying_li',
        '詢問商品': 'Arai Astro-GX 下巴頤帶扣具',
        '詢問內容': '客人詢問是否能送回原廠更換雙 D 扣組，預估費用與工時？',
        '照片': ['mock_photo_8'],
        '目前狀態': '待店長處理',
        '目前第幾輪': 1,
        '到期時間': offsetISO(2880),
        '下次聯絡時間': '',
        '建議下一步': '',
        '逾時': false,
        '建檔時間': offsetISO(-90),
        '最新給客人的訊息': '',
        '本輪選項': [],
        '結案類型': '',
        '結案時間': '',
        history: [
          {
            '第幾輪': 1,
            '動作': '建檔',
            '前狀態': '',
            '後狀態': '待店長處理',
            '內部說明': '客人剛到店詢問',
            '給客人的訊息': '',
            '提供給客人的選項': [],
            '附加照片': ['mock_photo_8'],
            '人員代碼': 'A01',
            '時間': offsetISO(-90)
          }
        ],
        contacts: [],
        responses: []
      },

      // 7b. 北屯：等廠商回覆（店長待辦）
      {
        '單號': 'QD26120201', '店別': 'D', '是否測試單': false,
        '客人姓名': '吳承恩', '電話': '0911222333', 'Line': '',
        '詢問商品': 'SHOEI GT-Air 3 鏡片', '詢問內容': '想換深色鏡片，問有沒有原廠深墨片與價格。',
        '照片': ['mock_photo_9'], '目前狀態': '等廠商回覆', '目前第幾輪': 1,
        '到期時間': offsetISO(-60), '下次聯絡時間': '', '建議下一步': '', '逾時': true,
        '建檔時間': offsetISO(-4000), '最新給客人的訊息': '', '本輪選項': [], '結案類型': '', '結案時間': '',
        history: [
          { '第幾輪': 1, '動作': '建檔', '前狀態': '', '後狀態': '待店長處理', '內部說明': '', '給客人的訊息': '',
            '提供給客人的選項': [], '附加照片': ['mock_photo_9'], '人員代碼': 'B07', '時間': offsetISO(-4000) },
          { '第幾輪': 1, '動作': '已問廠商', '前狀態': '待店長處理', '後狀態': '等廠商回覆', '內部說明': '（廠商紀錄，僅後台可見）',
            '給客人的訊息': '', '提供給客人的選項': [], '附加照片': [], '人員代碼': 'S', '時間': offsetISO(-1500) }
        ],
        vendor: [
          { '第幾輪': 1, '類型': '已問', '廠商': 'SHOEI 總代理', '內容': '問 CNS-1C 深墨片現貨與進價', '人員代碼': 'S', '時間': offsetISO(-1500), '照片': ['mock_photo_9'] }
        ],
        contacts: [], responses: []
      },
      // 7c. 松竹：待店長處理
      {
        '單號': 'QM26120201', '店別': 'M', '是否測試單': false,
        '客人姓名': '鄭心怡', '電話': '0933444555', 'Line': 'xinyi_0933',
        '詢問商品': 'Arai Tour-X5 L號', '詢問內容': '客人想問越野帽 Tour-X5 消光黑 L 號，有沒有現貨。',
        '照片': ['mock_photo_8'], '目前狀態': '待店長處理', '目前第幾輪': 1,
        '到期時間': offsetISO(1500), '下次聯絡時間': '', '建議下一步': '', '逾時': false,
        '建檔時間': offsetISO(-200), '最新給客人的訊息': '', '本輪選項': [], '結案類型': '', '結案時間': '',
        history: [
          { '第幾輪': 1, '動作': '建檔', '前狀態': '', '後狀態': '待店長處理', '內部說明': '', '給客人的訊息': '',
            '提供給客人的選項': [], '附加照片': ['mock_photo_8'], '人員代碼': 'C03', '時間': offsetISO(-200) }
        ],
        contacts: [], responses: []
      },

      // 8. 已結案（勾選「包含已結案」查詢可找到，可點轉回店長重開第 2 輪）
      {
        '單號': 'QS26120101',
        '店別': 'S',
        '是否測試單': false,
        '客人姓名': '周柏翰',
        '電話': '0988445566',
        'Line': 'pohan_chou',
        '詢問商品': 'HJC RPHA 12 墨片',
        '詢問內容': '詢問 RPHA 12 原廠墨片與電鍍銀鏡片價差與現貨狀態。',
        '照片': ['mock_photo_9'],
        '目前狀態': '結案',
        '目前第幾輪': 1,
        '到期時間': '',
        '下次聯絡時間': '',
        '建議下一步': '',
        '逾時': false,
        '建檔時間': offsetISO(-5760),
        '最新給客人的訊息': '周先生您好！RPHA 12 原廠墨片 NT$1,450、電鍍銀鏡片 NT$2,100，兩款目前中友店皆有現貨，歡迎隨時來店選購！',
        '本輪選項': [],
        '結案類型': '已答覆',
        '結案時間': offsetISO(-3600),
        history: [
          {
            '第幾輪': 1,
            '動作': '建檔',
            '前狀態': '',
            '後狀態': '待店長處理',
            '內部說明': '',
            '給客人的訊息': '',
            '提供給客人的選項': [],
            '附加照片': ['mock_photo_9'],
            '人員代碼': 'A01',
            '時間': offsetISO(-5760)
          },
          {
            '第幾輪': 1,
            '動作': '答覆',
            '前狀態': '待店長處理',
            '後狀態': '待聯絡客人',
            '內部說明': '倉庫兩片都有現貨',
            '給客人的訊息': '周先生您好！RPHA 12 原廠墨片 NT$1,450、電鍍銀鏡片 NT$2,100，兩款目前中友店皆有現貨，歡迎隨時來店選購！',
            '提供給客人的選項': [],
            '附加照片': [],
            '人員代碼': 'S',
            '時間': offsetISO(-4800)
          },
          {
            '第幾輪': 1,
            '動作': '結案',
            '前狀態': '聯絡中',
            '後狀態': '結案',
            '內部說明': '結案類型：已答覆',
            '給客人的訊息': '',
            '提供給客人的選項': [],
            '附加照片': [],
            '人員代碼': 'A01',
            '時間': offsetISO(-3600)
          }
        ],
        contacts: [
          {
            '第幾輪': 1,
            '管道': 'Line',
            '結果': '已聯絡到',
            '備註': '客人回覆週末會直接來店買墨片',
            '人員代碼': 'A01',
            '時間': offsetISO(-3605)
          }
        ],
        responses: []
      }
    ];

    return {
      device: {
        label: '中友店平板',
        store: 'S',
        storeName: '中友'
      },
      users: {
        A01: {
          code: 'A01',
          password: '1234',
          name: '小明',
          role: '門市',
          store: 'S',
          storeName: '中友',
          perms: ['門市操作', '修改基本資料', '管理常用提問', '轉客訂單']
        },
        // 模擬店長（規格 4.2）：人員代碼 S、密碼 9999
        S: {
          code: 'S',
          password: '9999',
          name: '店長',
          role: '店長',
          store: 'S',
          storeName: '中友',
          perms: ['門市操作', '修改基本資料', '管理常用提問', '轉客訂單', '看三店案件', '看廠商細節', '問廠商', '退回補件', '答覆',
            '作廢', '管理常用回覆', '看老闆面板', '回報問題清單', '管理聯絡規則假日']
        }
      },
      stores: [{ code: 'S', name: '中友' }, { code: 'D', name: '北屯' }, { code: 'M', name: '松竹' }],
      sessions: {},
      failCount: 0,
      options,
      templates,
      cases,
      photos,
      photoSeq: 100,
      caseSeq: 8,
      templateSeq: 3,
      reportSeq: 7
    };
  }

  let db = createInitialState();

  /** 模擬一張已封存的舊單（結案超過 60 天）：查詢勾「包含已結案與舊案」才找得到，打開唯讀 */
  function addArchivedSample(state) {
    const base = state.cases.find((c) => c['單號'] === 'QS26120101');
    if (!base) return;
    const old = JSON.parse(JSON.stringify(base));
    old['單號'] = 'QS26090301';
    old['客人姓名'] = '林志豪';
    old['電話'] = '0933221100';
    old['詢問商品'] = 'SHOEI GT-Air 3 內襯';
    old['建檔時間'] = offsetISO(-60 * 24 * 91);
    old['結案時間'] = offsetISO(-60 * 24 * 88);
    old['_archived'] = true;
    (old.history || []).forEach((h) => { h['時間'] = offsetISO(-60 * 24 * 90); });
    state.cases.push(old);
  }
  addArchivedSample(db);

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function toSummary(c) {
    return {
      '單號': c['單號'],
      '店別': c['店別'],
      '是否測試單': Boolean(c['是否測試單']),
      '客人姓名': c['客人姓名'],
      '電話': c['電話'],
      '詢問商品': c['詢問商品'] || '',
      '目前狀態': c['目前狀態'],
      ...(c['_archived'] ? { '已封存': true } : {}),
      '目前第幾輪': c['目前第幾輪'],
      '到期時間': c['到期時間'] || '',
      '下次聯絡時間': c['下次聯絡時間'] || '',
      '建議下一步': c['建議下一步'] || '',
      '逾時': Boolean(c['逾時']),
      '建檔時間': c['建檔時間']
    };
  }

  function toCaseDetail(c) {
    return Object.assign(toSummary(c), {
      'Line': c['Line'] || '',
      '詢問內容': c['詢問內容'] || '',
      '照片': clone(c['照片'] || []),
      '紙本照片': clone(c['紙本照片'] || []),
      '最新給客人的訊息': c['最新給客人的訊息'] || '',
      '本輪選項': clone(c['本輪選項'] || []),
      '結案類型': c['結案類型'] || '',
      '結案時間': c['結案時間'] || '',
      '關聯單號': c['關聯單號'] || ''
    });
  }

  // 規格 3.6：模擬後端產生的客訂資料
  function buildOrderDraft(c) {
    const lines = [
      '【詢問單轉客訂】',
      '詢問單號：' + c['單號'],
      '店別：' + db.device.storeName,
      '客人姓名：' + (c['客人姓名'] || ''),
      '電話：' + (c['電話'] || ''),
      'Line：' + (c['Line'] || '（無）'),
      '商品：' + (c['詢問商品'] || '（未填）')
    ];
    const pick = (c.responses || []).filter((r) => r['第幾輪'] === c['目前第幾輪'] && r['類型'] === '挑選項').pop();
    if (pick) lines.push('客人選擇：' + pick['選擇的選項'] + (pick['意見'] ? '（' + pick['意見'] + '）' : ''));
    if (c['最新給客人的訊息']) lines.push('店長答覆：' + c['最新給客人的訊息']);
    lines.push('詢問內容：' + (c['詢問內容'] || ''));
    lines.push('照片：' + (c['照片'] || []).length + ' 張（在詢問單 ' + c['單號'] + ' 裡）');
    return lines.join('\n');
  }

  function reachedCustomer(c) {
    if (c['目前狀態'] === '客人已回應') return true;
    return (c.contacts || []).some((r) => r['第幾輪'] === c['目前第幾輪'] && r['結果'] === '已聯絡到');
  }

  // 依據 規格書 3.2 動作白名單計算門市人員可執行動作
  function computeActions(c, user) {
    const st = c['目前狀態'];
    const perms = user.perms || [];
    const canOp = perms.includes('門市操作');
    const canEdit = perms.includes('修改基本資料');
    const actions = [];

    if (canOp) {
      if (st === '待補件') {
        actions.push('補件完成');
      }
      if (st === '待聯絡客人' || st === '聯絡中') {
        actions.push('記錄聯絡');
      }
      if ((st === '待聯絡客人' || st === '聯絡中' || st === '客人已回應' || st === '結案') && c['結案類型'] !== '轉客訂單' && c['結案類型'] !== '作廢') {
        actions.push('轉回店長');
      }
      if (st === '待補件' || st === '待聯絡客人' || st === '聯絡中' || st === '客人已回應') {
        actions.push('結案');
      }
    }
    if (perms.includes('問廠商')) {
      if (st === '待店長處理' || st === '等廠商回覆') actions.push('待問廠商');
      if (st === '待店長處理' || st === '待詢問廠商') actions.push('已問廠商');
      if (st === '等廠商回覆') actions.push('記錄廠商回覆');
    }
    if (perms.includes('退回補件') && MGR_STATES.includes(st)) actions.push('退回補件');
    if (perms.includes('答覆') && MGR_STATES.includes(st)) actions.push('答覆');
    if (perms.includes('轉客訂單')) {
      if ((st === '聯絡中' || st === '客人已回應') && reachedCustomer(c)) actions.push('轉客訂單');
      if (st === '結案' && c['結案類型'] === '轉客訂單') actions.push('填客訂單號');
    }
    if (perms.includes('作廢') && st !== '結案') actions.push('作廢');
    if (canEdit && st !== '結案') {
      actions.push('修改基本資料');
    }
    return actions;
  }

  const MGR_STATES = ['待店長處理', '待詢問廠商', '等廠商回覆'];
  const STORE_TODO_STATES = ['待補件', '待聯絡客人', '聯絡中', '客人已回應'];

  function isMgr(user) {
    return Boolean(user && (user.perms || []).includes('看三店案件'));
  }

  function sortCases(list) {
    return list.slice().sort((a, b) => {
      if (a['逾時'] !== b['逾時']) return a['逾時'] ? -1 : 1;
      const ta = a['到期時間'] ? Date.parse(a['到期時間']) : Number.MAX_SAFE_INTEGER;
      const tb = b['到期時間'] ? Date.parse(b['到期時間']) : Number.MAX_SAFE_INTEGER;
      return ta - tb;
    });
  }

  // 規格 3.2.1：現在可以改哪些（與後端 Z_editRules 相同規則）
  function editRules(c, user) {
    const perms = user.perms || [];
    const has = (p) => perms.includes(p);
    const open = c['目前狀態'] !== '結案';
    const round = Number(c['目前第幾輪'] || 1);
    const hist = c.history || [];
    const out = { history: [], vendor: [], photos: open && has('門市操作') };
    if (open && has('問廠商')) (c.vendor || []).forEach((v, i) => out.vendor.push(i));
    if (!open) return out;
    let lastReal = -1;
    let lastAnswer = -1;
    hist.forEach((h, i) => {
      if (String(h['動作'] || '').indexOf('修改') !== 0) lastReal = i;
      if (h['動作'] === '答覆' && Number(h['第幾輪']) === round) lastAnswer = i;
    });
    const contactsThisRound = (c.contacts || []).filter((x) => Number(x['第幾輪']) === round).length;
    if (lastAnswer >= 0 && has('答覆') && c['目前狀態'] === '待聯絡客人' && contactsThisRound === 0) out.history.push(lastAnswer);
    const rules = { '退回補件': ['退回補件', '待補件'], '補件完成': ['門市操作', '待店長處理'], '轉回店長': ['門市操作', '待店長處理'] };
    if (lastReal >= 0) {
      const r = rules[hist[lastReal]['動作']];
      if (r && has(r[0]) && c['目前狀態'] === r[1]) out.history.push(lastReal);
    }
    return out;
  }

  function getTodoCases() {
    const todoStates = new Set(['待補件', '待聯絡客人', '聯絡中', '客人已回應']);
    const list = db.cases.filter((c) => todoStates.has(c['目前狀態']) && c['店別'] === db.device.store);
    // 依規格：逾時優先、到期時間早的優先
    list.sort((a, b) => {
      if (a['逾時'] !== b['逾時']) return a['逾時'] ? -1 : 1;
      const ta = a['到期時間'] ? Date.parse(a['到期時間']) : Number.MAX_SAFE_INTEGER;
      const tb = b['到期時間'] ? Date.parse(b['到期時間']) : Number.MAX_SAFE_INTEGER;
      return ta - tb;
    });
    return list.map(toSummary);
  }

  // ───── 客人查詢頁（規格 4.3） ─────
  const TRACK_STATUS = {
    '待店長處理': '查詢確認中', '待詢問廠商': '查詢確認中', '等廠商回覆': '查詢確認中', '待補件': '查詢確認中',
    '待聯絡客人': '已有回覆', '聯絡中': '已有回覆', '客人已回應': '已收到您的選擇', '結案': '已結案'
  };
  const TRACK_STEPS = [['已收到'], ['查詢確認中'], ['已有回覆', '已收到您的選擇'], ['已結案']];
  const STORE_INFO = {
    S: { name: '中友', phone: '04-2222-0001', line: 'https://line.me/R/ti/p/@example' },
    D: { name: '北屯', phone: '04-2222-0002', line: '' },
    M: { name: '松竹', phone: '04-2222-0003', line: '' }
  };
  const trackFails = {};

  function digitsOf(v) { return String(v || '').replace(/[^0-9]/g, ''); }

  function trackFind(payload) {
    const id = String(payload.id || '').trim().toUpperCase();
    const phone = digitsOf(payload.phone);
    if (!id || !phone) return { err: { ok: false, error: 'track_failed', message: '請輸入單號和手機號碼' } };
    if ((trackFails[id] || 0) >= 5) return { err: { ok: false, error: 'login_locked', message: '輸入錯誤太多次，請 15 分鐘後再試' } };
    const c = db.cases.find((x) => x['單號'] === id);
    if (!c || phone.length < 8 || digitsOf(c['電話']) !== phone) {
      trackFails[id] = (trackFails[id] || 0) + 1;
      return { err: { ok: false, error: 'track_failed', message: '單號或手機號碼不正確' } };
    }
    delete trackFails[id];
    if (!db.options['查詢頁對外開放'] && !c['是否測試單']) {
      return { err: { ok: false, error: 'not_open', message: '查詢功能尚未開放，進度請直接與門市聯絡' } };
    }
    return { c };
  }

  function trackView(c) {
    const archived = Boolean(c['_archived']);
    const state = archived ? '結案' : c['目前狀態'];
    const status = TRACK_STATUS[state] || '處理中';
    let pos = 0;
    TRACK_STEPS.forEach((a, i) => { if (a.includes(status)) pos = i; });
    const info = STORE_INFO[c['店別']] || { name: c['店別'], phone: '', line: '' };
    const round = Number(c['目前第幾輪'] || 1);
    const answered = (c.responses || []).find((r) => Number(r['第幾輪']) === round);
    const opts = Array.isArray(c['本輪選項']) ? c['本輪選項'] : [];
    let actions = [];
    if (!archived && (state === '待聯絡客人' || state === '聯絡中') && !answered) {
      actions = opts.length ? ['挑選項'] : (c['最新給客人的訊息'] ? ['已知悉'] : []);
    }
    const messages = (c.history || [])
      .filter((h) => String(h['給客人的訊息'] || '').trim())
      .map((h) => ({ '第幾輪': h['第幾輪'], '時間': h['時間'], '內容': h['給客人的訊息'] }));
    if (!messages.length && c['最新給客人的訊息']) {
      messages.push({ '第幾輪': round, '時間': c['進入目前狀態時間'] || c['建檔時間'], '內容': c['最新給客人的訊息'] });
    }
    messages.sort((a, b) => Date.parse(b['時間'] || 0) - Date.parse(a['時間'] || 0));
    const name = String(c['客人姓名'] || '').trim();
    return {
      '單號': c['單號'], '單據類型': 'Q', '是否測試單': Boolean(c['是否測試單']),
      '店家名稱': db.options['店家名稱'] || '真田騎士用品', '門市': info.name + '店',
      '門市電話': info.phone, '門市LINE': info.line,
      '客人': name ? name.charAt(0) + '○' : '（未填）', '詢問商品': c['詢問商品'] || '',
      '建檔日期': String(c['建檔時間'] || '').slice(0, 10),
      '對外狀態': status, '進度': TRACK_STEPS.map((a) => a[0]), '進度位置': pos, '已結案': state === '結案',
      '訊息': messages, '可執行': actions, '選項': actions.includes('挑選項') ? clone(opts) : [],
      '已回應': answered ? { '類型': answered['類型'], '選項': answered['選擇的選項'] || '', '意見': answered['意見'] || '' } : null
    };
  }

  function requireSession(payload) {
    const token = payload.session;
    if (!token || !db.sessions[token]) {
      return {
        errorRes: {
          ok: false,
          error: 'session_expired',
          message: '登入已逾時或已登出，請重新登入'
        }
      };
    }
    return { user: db.sessions[token] };
  }

  function formatYYMMDD(date) {
    // 使用台灣時區產生單號日期
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Taipei',
      year: '2-digit',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(date);
    const get = (t) => (parts.find((p) => p.type === t) || {}).value || '00';
    return get('year') + get('month') + get('day');
  }

  function nextSuggestion(c, channel, result) {
    if (result === '已聯絡到') {
      return {
        suggestion: '已聯絡到客人，請於本班結束前選擇「結案」或「轉回店長」',
        nextTime: ''
      };
    }
    if (result === '已讀未回') {
      return {
        suggestion: '客人已讀未回，隔天早班若仍未回可用「已答覆」結案',
        nextTime: nextMorningShiftISO(1)
      };
    }
    const roundContacts = c.contacts.filter((x) => x['第幾輪'] === c['目前第幾輪']);
    const lineCount = roundContacts.filter((x) => x['管道'] === 'Line').length;
    const phoneCount = roundContacts.filter((x) => x['管道'] === '電話').length;
    const smsCount = roundContacts.filter((x) => x['管道'] === '簡訊').length;

    if (channel === 'Line') {
      if (result === '已傳送') {
        return {
          suggestion: '隔天早班請查看 Line 是否已讀並記錄結果',
          nextTime: nextMorningShiftISO(1)
        };
      }
      if (result === '未讀') {
        if (lineCount < 2) {
          return {
            suggestion: '客人未讀，建議隔天早班再傳一次 Line',
            nextTime: nextMorningShiftISO(1)
          };
        }
        return {
          suggestion: 'Line 兩次未讀，請改用電話聯絡客人',
          nextTime: nextMorningShiftISO(1)
        };
      }
    }

    if (channel === '電話' && result === '未接通') {
      if (phoneCount < 2) {
        return {
          suggestion: '電話未接通，建議隔天早班再撥打一次',
          nextTime: nextMorningShiftISO(1)
        };
      }
      return {
        suggestion: '兩次電話未接通，建議隔天早班改傳簡訊',
        nextTime: nextMorningShiftISO(1)
      };
    }

    if (channel === '簡訊' && smsCount >= 1) {
      return {
        suggestion: '聯絡流程已走完，若仍無回應可用「無法聯絡」結案',
        nextTime: nextMorningShiftISO(1)
      };
    }

    return {
      suggestion: '請於下次聯絡時間再次追蹤客人',
      nextTime: nextMorningShiftISO(1)
    };
  }

  function handleAction(payload) {
    const action = payload && payload.action;

    switch (action) {
      case 'device': {
        const dt = String(payload.deviceToken || '').trim();
        if (!dt || dt === 'invalid') {
          return {
            ok: false,
            error: 'device_invalid',
            message: MOCK_DEVICE_INVALID_MSG
          };
        }
        if (dt === 'mock_boss_device') {
          return {
            ok: true,
            device: { label: '老闆手機', store: '', storeName: '' }
          };
        }
        return {
          ok: true,
          device: clone(db.device)
        };
      }

      case 'login': {
        const dt = String(payload.deviceToken || '').trim();
        if (!dt || dt === 'invalid') {
          return {
            ok: false,
            error: 'device_invalid',
            message: MOCK_DEVICE_INVALID_MSG
          };
        }
        if (db.failCount >= 5) {
          return {
            ok: false,
            error: 'login_locked',
            message: '密碼連續錯誤次數過多，帳號暫時鎖定（重新整理模擬頁可重置）'
          };
        }
        const code = String(payload.code || '').trim().toUpperCase();
        const password = String(payload.password || '').trim();
        const account = db.users[code];
        if (!account || account.password !== password) {
          db.failCount += 1;
          return {
            ok: false,
            error: 'login_failed',
            message: '人員代碼或密碼錯誤，請再試一次（模擬帳號：門市 A01 / 1234；店長 S / 9999）'
          };
        }
        // 沒綁門市的裝置：店長、老闆可以登入，門市同事不行（與後端相同）
        const unbound = dt === 'mock_boss_device';
        if (unbound && !(account.perms || []).includes('看三店案件')) {
          return { ok: false, error: 'forbidden', message: '這台裝置沒有綁定門市，門市同事請改用店內平板或門市手機登入' };
        }
        db.failCount = 0;
        const session = 'mock_sess_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
        const userObj = {
          code: account.code,
          name: account.name,
          role: account.role,
          store: unbound ? '' : account.store,
          storeName: unbound ? '' : account.storeName
        };
        db.sessions[session] = Object.assign({}, userObj, { perms: clone(account.perms) });
        return {
          ok: true,
          session,
          idleMinutes: 30,
          user: userObj,
          perms: clone(account.perms)
        };
      }

      case 'logout': {
        if (payload.session && db.sessions[payload.session]) {
          delete db.sessions[payload.session];
        }
        return { ok: true };
      }

      case 'home': {
        const auth = requireSession(payload);
        if (auth.errorRes) return auth.errorRes;
        const { perms, ...userPublic } = auth.user;
        const sortedTemplates = clone(db.templates).sort(
          (a, b) => (b['使用次數'] || 0) - (a['使用次數'] || 0)
        );
        if (isMgr(auth.user)) {
          const open = db.cases.filter((c) => c['目前狀態'] !== '結案');
          return {
            ok: true,
            now: new Date().toISOString(),
            user: userPublic,
            perms: clone(perms),
            todos: sortCases(open.filter((c) => MGR_STATES.includes(c['目前狀態']))).map(toSummary),
            hints: sortCases(open.filter((c) => c['目前狀態'] === '客人已回應')).map(toSummary),
            board: sortCases(open).map(toSummary),
            storeTodos: sortCases(open.filter((c) => STORE_TODO_STATES.includes(c['目前狀態']))).map(toSummary),
            stores: clone(db.stores),
            templates: sortedTemplates,
            options: clone(db.options)
          };
        }
        return {
          ok: true,
          now: new Date().toISOString(),
          user: userPublic,
          perms: clone(perms),
          todos: getTodoCases(),
          templates: sortedTemplates.filter((t) => t['類別'] === '門市提問'),
          options: clone(db.options)
        };
      }

      case 'search': {
        const auth = requireSession(payload);
        if (auth.errorRes) return auth.errorRes;
        const q = String(payload.q || '').trim().toLowerCase();
        const includeClosed = Boolean(payload.includeClosed);
        const matched = db.cases
          .filter((c) => {
            if (!isMgr(auth.user) && c['店別'] !== auth.user.store) return false;
            if (!includeClosed && (c['目前狀態'] === '結案' || c['_archived'])) return false;
            if (!q) return true;
            const hay = [
              c['單號'],
              c['客人姓名'],
              c['電話'],
              c['Line'],
              c['詢問商品'],
              c['詢問內容']
            ]
              .join(' ')
              .toLowerCase();
            return hay.includes(q);
          })
          .sort((a, b) => Date.parse(b['建檔時間']) - Date.parse(a['建檔時間']))
          .slice(0, 50)
          .map(toSummary);

        return { ok: true, results: matched };
      }

      case 'case': {
        const auth = requireSession(payload);
        if (auth.errorRes) return auth.errorRes;
        const id = String(payload.id || '').trim();
        const found = db.cases.find((c) => c['單號'] === id);
        if (!found) {
          return { ok: false, error: 'invalid', message: '找不到這筆案件：' + id };
        }
        const detailRes = {
          ok: true,
          case: toCaseDetail(found),
          history: clone(found.history || []),
          contacts: clone(found.contacts || []),
          responses: clone(found.responses || []),
          actions: found['_archived'] ? [] : computeActions(found, auth.user)
        };
        if (!isMgr(auth.user) && found['店別'] !== auth.user.store) {
          return { ok: false, error: 'forbidden', message: '只能看本店案件' };
        }
        if (found['結案類型'] === '轉客訂單') detailRes.orderDraft = buildOrderDraft(found);
        if ((auth.user.perms || []).includes('看廠商細節')) detailRes.vendor = clone(found.vendor || []);
        detailRes.editable = found['_archived'] ? { history: [], vendor: [], photos: false } : editRules(found, auth.user);
        // 舊版本只給後台；門市只看到「已修改」次數與最新內容
        detailRes.history.forEach((h) => {
          h['已修改'] = (h['修改紀錄'] || []).length;
          if (!isMgr(auth.user)) {
            delete h['修改紀錄'];
            h['附加照片'] = (h['附加照片'] || []).filter((f) => !(found['已移除照片'] || []).includes(f));
          }
        });
        (detailRes.vendor || []).forEach((v) => { v['已修改'] = (v['修改紀錄'] || []).length; });
        if (isMgr(auth.user)) detailRes.case['已移除照片'] = clone(found['已移除照片'] || []);
        return detailRes;
      }

      case 'edit': {
        const auth = requireSession(payload);
        if (auth.errorRes) return auth.errorRes;
        const id = String(payload.id || '').trim();
        const found = db.cases.find((c) => c['單號'] === id);
        if (!found) return { ok: false, error: 'invalid', message: '找不到案件：' + id };
        const rules = editRules(found, auth.user);
        const data = payload['資料'] || {};
        const n = Number(payload['序號']);
        const now = new Date().toISOString();
        const txt = (k) => String(data[k] == null ? '' : data[k]).trim();
        const bad = (m) => ({ ok: false, error: 'invalid', message: m });
        let logAction = '';
        let logNote = '';
        let logPhotos = [];
        if (payload['目標'] === '廠商紀錄') {
          if (!rules.vendor.includes(n)) return bad('這筆廠商紀錄現在不能修改');
          const v = found.vendor[n];
          const nv = { '廠商': txt('廠商'), '內容': txt('內容'), '照片': (data['照片'] || []).slice() };
          if (v['類型'] === '已問' && (!nv['廠商'] || !nv['內容'])) return bad('「已問」要填廠商和內容');
          if (v['類型'] === '回覆' && !nv['內容']) return bad('請填寫廠商回覆內容');
          const old = { '廠商': v['廠商'] || '', '內容': v['內容'] || '', '照片': clone(v['照片'] || []) };
          if (JSON.stringify(old) === JSON.stringify(nv)) return bad('沒有任何修改');
          v['修改紀錄'] = (v['修改紀錄'] || []).concat([{ '時間': now, '人員代碼': auth.user.code, '舊': old }]);
          Object.assign(v, nv);
          logAction = '修改廠商紀錄';
          logNote = '（廠商紀錄，僅後台可見）';
        } else if (payload['目標'] === '處理紀錄') {
          if (!rules.history.includes(n)) return bad('這筆紀錄現在不能修改');
          const h = found.history[n];
          const note = txt('內部說明');
          if (!note) return bad('說明不能是空的');
          const old = { '內部說明': h['內部說明'] || '' };
          if (h['動作'] === '答覆') {
            const msg = txt('給客人的訊息');
            if (!msg) return bad('給客人的訊息不能是空的');
            const opts = (data['選項'] || []).map((x) => String(x).trim()).filter(Boolean);
            old['給客人的訊息'] = h['給客人的訊息'] || '';
            old['提供給客人的選項'] = clone(h['提供給客人的選項'] || []);
            if (old['內部說明'] === note && old['給客人的訊息'] === msg && JSON.stringify(old['提供給客人的選項']) === JSON.stringify(opts)) return bad('沒有任何修改');
            h['給客人的訊息'] = msg;
            h['提供給客人的選項'] = opts;
            found['最新給客人的訊息'] = msg;
            found['本輪選項'] = clone(opts);
            logNote = '店長修改了第 ' + h['第幾輪'] + ' 輪的答覆';
          } else {
            if (old['內部說明'] === note) return bad('沒有任何修改');
            logNote = '說明改為：' + note;
          }
          h['修改紀錄'] = (h['修改紀錄'] || []).concat([{ '時間': now, '人員代碼': auth.user.code, '舊': old }]);
          h['內部說明'] = note;
          logAction = { '答覆': '修改答覆', '退回補件': '修改退回補件', '補件完成': '修改補件說明', '轉回店長': '修改追問內容' }[h['動作']];
        } else if (payload['目標'] === '照片') {
          if (!rules.photos) return bad('現在不能修改照片');
          const add = data['加'] || [];
          const del = data['移除'] || [];
          if (!add.length && !del.length) return bad('沒有任何修改');
          const next = (found['照片'] || []).filter((f) => !del.includes(f)).concat(add);
          found['照片'] = next;
          found['已移除照片'] = (found['已移除照片'] || []).concat(del);
          logAction = '修改照片';
          logNote = [add.length ? '補加 ' + add.length + ' 張' : '', del.length ? '移除 ' + del.length + ' 張' : ''].filter(Boolean).join('、');
          logPhotos = clone(add);
        } else {
          return bad('不認得要修改的項目');
        }
        found.history.push({
          '第幾輪': found['目前第幾輪'], '動作': logAction, '前狀態': found['目前狀態'], '後狀態': found['目前狀態'],
          '內部說明': logNote, '給客人的訊息': '', '提供給客人的選項': [], '附加照片': logPhotos,
          '人員代碼': auth.user.code, '時間': now
        });
        return { ok: true, id, case: toSummary(found) };
      }

      case 'upload': {
        const auth = requireSession(payload);
        if (auth.errorRes) return auth.errorRes;
        const mimeType = payload.mimeType || 'image/jpeg';
        const data = payload.data || '';
        if (!data) {
          return { ok: false, error: 'invalid', message: '照片資料不可為空' };
        }
        // 約略檢查 base64 前是否超過 2MB
        const byteEstimate = Math.floor((data.length * 3) / 4);
        if (byteEstimate > 2 * 1024 * 1024) {
          return { ok: false, error: 'invalid', message: '單張照片超過 2MB 上限' };
        }
        db.photoSeq += 1;
        const fileId = 'mock_upload_' + db.photoSeq;
        db.photos[fileId] = { mimeType, data };
        return { ok: true, fileId };
      }

      case 'photo': {
        const auth = requireSession(payload);
        if (auth.errorRes) return auth.errorRes;
        const fid = String(payload.fileId || '').trim();
        const pic = db.photos[fid];
        if (!pic) {
          return { ok: false, error: 'invalid', message: '找不到照片檔案：' + fid };
        }
        return {
          ok: true,
          mimeType: pic.mimeType,
          data: pic.data
        };
      }

      case 'template': {
        const auth = requireSession(payload);
        if (auth.errorRes) return auth.errorRes;
        const op = payload.op;
        if (op === 'use') {
          const t = db.templates.find((x) => x.id === payload.id);
          if (t) t['使用次數'] = (t['使用次數'] || 0) + 1;
          return { ok: true };
        }
        if (op === 'save') {
          const title = String(payload['標題'] || '').trim();
          const content = String(payload['內文'] || '').trim();
          const category = String(payload['類別'] || '門市提問').trim();
          if (!title || !content) {
            return { ok: false, error: 'invalid', message: '常用提問的標題與內文皆為必填' };
          }
          const tpl = {
            id: 'T' + db.templateSeq++,
            '類別': category,
            '標題': title,
            '內文': content,
            '使用次數': 1
          };
          db.templates.push(tpl);
          return { ok: true, template: clone(tpl) };
        }
        return { ok: false, error: 'invalid', message: '不支援的常用模組操作' };
      }

      case 'report': {
        const auth = requireSession(payload);
        if (auth.errorRes) return auth.errorRes;
        const content = String(payload['內容'] || '').trim();
        if (!content) {
          return { ok: false, error: 'invalid', message: '請填寫問題內容' };
        }
        const no = 'R' + String(db.reportSeq++).padStart(4, '0');
        return { ok: true, '回報編號': no };
      }

      case 'act': {
        const auth = requireSession(payload);
        if (auth.errorRes) return auth.errorRes;
        const actName = payload['動作'];
        const data = payload['資料'] || {};
        const now = new Date().toISOString();

        if (actName === '建檔') {
          const name = String(data['客人姓名'] || '').trim();
          const phone = String(data['電話'] || '').trim();
          const content = String(data['詢問內容'] || '').trim();
          const photos = Array.isArray(data['照片']) ? data['照片'] : [];
          const paper = Array.isArray(data['紙本照片']) ? data['紙本照片'].filter(Boolean) : [];
          if (!name) return { ok: false, error: 'invalid', message: '請填寫客人姓名' };
          if (!phone) return { ok: false, error: 'invalid', message: '請填寫客人電話' };
          if (!content) return { ok: false, error: 'invalid', message: '請填寫詢問內容' };
          if (photos.length > db.options['照片上限']) {
            return { ok: false, error: 'invalid', message: `帽款照片最多 ${db.options['照片上限']} 張` };
          }
          if (!paper.length) return { ok: false, error: 'invalid', message: '請拍紙本詢問單照片' };
          if (paper.length > db.options['紙本照片上限']) {
            return { ok: false, error: 'invalid', message: `紙本照片最多 ${db.options['紙本照片上限']} 張` };
          }

          const seqStr = String(db.caseSeq++).padStart(2, '0');
          const caseStore = auth.user.store || String(data['店別'] || '');
          if (!caseStore) return { ok: false, error: 'invalid', message: '建檔需要店別' };
          const id = 'Q' + caseStore + formatYYMMDD(new Date()) + seqStr;
          const newCase = {
            '單號': id,
            '店別': caseStore,
            '是否測試單': Boolean(data['是否測試單']),
            '客人姓名': name,
            '電話': phone,
            'Line': String(data['Line'] || '').trim(),
            '詢問商品': String(data['詢問商品'] || '').trim(),
            '詢問內容': content,
            '照片': clone(photos),
            '紙本照片': clone(paper),
            '目前狀態': '待店長處理',
            '目前第幾輪': 1,
            '到期時間': offsetISO(2880),
            '下次聯絡時間': '',
            '建議下一步': '',
            '逾時': false,
            '建檔時間': now,
            '最新給客人的訊息': '',
            '本輪選項': [],
            '結案類型': '',
            '結案時間': '',
            history: [
              {
                '第幾輪': 1,
                '動作': '建檔',
                '前狀態': '',
                '後狀態': '待店長處理',
                '內部說明': data['是否測試單'] ? '門市建檔（測試單）' : '門市建檔',
                '給客人的訊息': '',
                '提供給客人的選項': [],
                '附加照片': clone(photos),
                '人員代碼': auth.user.code,
                '時間': now
              }
            ],
            contacts: [],
            responses: []
          };
          db.cases.unshift(newCase);
          return { ok: true, id, case: toSummary(newCase) };
        }

        // 以下動作皆需要既有案件
        const id = String(payload.id || '').trim();
        const found = db.cases.find((c) => c['單號'] === id);
        if (!found) {
          return { ok: false, error: 'invalid', message: '找不到案件：' + id };
        }
        const allowed = computeActions(found, auth.user);
        if (!allowed.includes(actName)) {
          return {
            ok: false,
            error: 'invalid',
            message: `目前狀態（${found['目前狀態']}）不能執行「${actName}」`
          };
        }

        const prevStatus = found['目前狀態'];

        if (actName === '補件完成') {
          const note = String(data['內部說明'] || '').trim();
          if (!note) return { ok: false, error: 'invalid', message: '請填寫補件說明' };
          const addPhotos = Array.isArray(data['照片']) ? data['照片'] : [];
          found['目前狀態'] = '待店長處理';
          found['逾時'] = false;
          found['到期時間'] = offsetISO(2880);
          found.history.push({
            '第幾輪': found['目前第幾輪'],
            '動作': '補件完成',
            '前狀態': prevStatus,
            '後狀態': '待店長處理',
            '內部說明': note,
            '給客人的訊息': '',
            '提供給客人的選項': [],
            '附加照片': clone(addPhotos),
            '人員代碼': auth.user.code,
            '時間': now
          });
          return { ok: true, id, case: toSummary(found) };
        }

        if (actName === '記錄聯絡') {
          const channel = String(data['管道'] || '').trim();
          const result = String(data['結果'] || '').trim();
          const memo = String(data['備註'] || '').trim();
          const validResults = db.options['聯絡結果'][channel];
          if (!validResults) {
            return { ok: false, error: 'invalid', message: '請選擇有效的聯絡管道' };
          }
          if (!validResults.includes(result)) {
            return { ok: false, error: 'invalid', message: `「${channel}」不可選擇結果「${result}」` };
          }
          found.contacts.push({
            '第幾輪': found['目前第幾輪'],
            '管道': channel,
            '結果': result,
            '備註': memo,
            '人員代碼': auth.user.code,
            '時間': now
          });
          const next = nextSuggestion(found, channel, result);
          found['目前狀態'] = '聯絡中';
          found['逾時'] = false;
          found['建議下一步'] = next.suggestion;
          found['下次聯絡時間'] = next.nextTime;
          found['到期時間'] = result === '已聯絡到' ? offsetISO(180) : nextShiftDueISO(1);
          found.history.push({
            '第幾輪': found['目前第幾輪'],
            '動作': '記錄聯絡',
            '前狀態': prevStatus,
            '後狀態': '聯絡中',
            '內部說明': `${channel}：${result}${memo ? '（' + memo + '）' : ''}`,
            '給客人的訊息': '',
            '提供給客人的選項': [],
            '附加照片': [],
            '人員代碼': auth.user.code,
            '時間': now
          });
          return { ok: true, id, case: toSummary(found) };
        }

        if (actName === '轉回店長') {
          const note = String(data['內部說明'] || '').trim();
          if (!note) return { ok: false, error: 'invalid', message: '請填寫客人追問內容' };
          const addPhotos = Array.isArray(data['照片']) ? data['照片'] : [];
          found['目前第幾輪'] = (found['目前第幾輪'] || 1) + 1;
          found['目前狀態'] = '待店長處理';
          found['逾時'] = false;
          found['到期時間'] = offsetISO(2880);
          found['下次聯絡時間'] = '';
          found['建議下一步'] = '';
          found['結案類型'] = '';
          found['結案時間'] = '';
          found['本輪選項'] = [];
          found.history.push({
            '第幾輪': found['目前第幾輪'],
            '動作': '轉回店長',
            '前狀態': prevStatus,
            '後狀態': '待店長處理',
            '內部說明': note,
            '給客人的訊息': '',
            '提供給客人的選項': [],
            '附加照片': clone(addPhotos),
            '人員代碼': auth.user.code,
            '時間': now
          });
          return { ok: true, id, case: toSummary(found) };
        }

        if (actName === '結案') {
          const closeType = String(data['結案類型'] || '').trim();
          if (!db.options['結案類型'].includes(closeType)) {
            return { ok: false, error: 'invalid', message: '請選擇有效的結案類型' };
          }
          found['目前狀態'] = '結案';
          found['逾時'] = false;
          found['到期時間'] = '';
          found['下次聯絡時間'] = '';
          found['建議下一步'] = '';
          found['結案類型'] = closeType;
          found['結案時間'] = now;
          found.history.push({
            '第幾輪': found['目前第幾輪'],
            '動作': '結案',
            '前狀態': prevStatus,
            '後狀態': '結案',
            '內部說明': '結案類型：' + closeType,
            '給客人的訊息': '',
            '提供給客人的選項': [],
            '附加照片': [],
            '人員代碼': auth.user.code,
            '時間': now
          });
          return { ok: true, id, case: toSummary(found) };
        }

        // ── 店長動作（規格 3.2） ──
        const pushHistory = (action, after, extra) => {
          found.history.push(Object.assign({
            '第幾輪': found['目前第幾輪'], '動作': action, '前狀態': prevStatus, '後狀態': after,
            '內部說明': '', '給客人的訊息': '', '提供給客人的選項': [], '附加照片': [],
            '人員代碼': auth.user.code, '時間': now
          }, extra || {}));
        };
        const addPhotos = Array.isArray(data['照片']) ? data['照片'] : [];
        const need = (k, label) => (String(data[k] || '').trim() ? null : { ok: false, error: 'invalid', message: '請填寫「' + label + '」' });

        if (actName === '待問廠商' || actName === '已問廠商' || actName === '記錄廠商回覆') {
          if (actName === '已問廠商') { const e = need('廠商', '廠商') || need('內容', '內容'); if (e) return e; }
          if (actName === '記錄廠商回覆') { const e = need('內容', '內容'); if (e) return e; }
          const after = { '待問廠商': '待詢問廠商', '已問廠商': '等廠商回覆', '記錄廠商回覆': prevStatus }[actName];
          found.vendor = found.vendor || [];
          found.vendor.push({ '第幾輪': found['目前第幾輪'], '類型': { '待問廠商': '待問', '已問廠商': '已問', '記錄廠商回覆': '回覆' }[actName],
            '廠商': String(data['廠商'] || ''), '內容': String(data['內容'] || ''), '人員代碼': auth.user.code, '時間': now,
            '照片': clone(addPhotos) });
          found['目前狀態'] = after;
          pushHistory(actName, after, { '內部說明': '（廠商紀錄，僅後台可見）' });
          return { ok: true, id, case: toSummary(found) };
        }

        if (actName === '退回補件') {
          const e = need('內部說明', '缺什麼'); if (e) return e;
          found['目前狀態'] = '待補件';
          found['逾時'] = false;
          found['到期時間'] = offsetISO(300);
          found['照片'] = (found['照片'] || []).concat(addPhotos);
          pushHistory('退回補件', '待補件', { '內部說明': String(data['內部說明']).trim(), '附加照片': clone(addPhotos) });
          return { ok: true, id, case: toSummary(found) };
        }

        if (actName === '答覆') {
          const e = need('內部說明', '給門市的說明') || need('給客人的訊息', '給客人的訊息'); if (e) return e;
          const opts = (Array.isArray(data['選項']) ? data['選項'] : []).map((x) => String(x).trim()).filter(Boolean);
          found['目前狀態'] = '待聯絡客人';
          found['逾時'] = false;
          found['到期時間'] = offsetISO(300);
          found['建議下一步'] = found['Line'] ? '請用 Line 聯絡客人' : '請用電話聯絡客人';
          found['最新給客人的訊息'] = String(data['給客人的訊息']).trim();
          found['本輪選項'] = opts;
          found['照片'] = (found['照片'] || []).concat(addPhotos);
          pushHistory('答覆', '待聯絡客人', { '內部說明': String(data['內部說明']).trim(),
            '給客人的訊息': found['最新給客人的訊息'], '提供給客人的選項': clone(opts), '附加照片': clone(addPhotos) });
          return { ok: true, id, case: toSummary(found) };
        }

        if (actName === '作廢') {
          const e = need('內部說明', '作廢原因'); if (e) return e;
          found['目前狀態'] = '結案';
          found['逾時'] = false;
          found['到期時間'] = '';
          found['結案類型'] = '作廢';
          found['結案時間'] = now;
          pushHistory('作廢', '結案', { '內部說明': String(data['內部說明']).trim() });
          return { ok: true, id, case: toSummary(found) };
        }

        if (actName === '轉客訂單') {
          if (!computeActions(found, auth.user).includes('轉客訂單')) {
            return { ok: false, error: 'invalid', message: '要先記錄「已聯絡到」客人，才能轉客訂單' };
          }
          found['目前狀態'] = '結案';
          found['逾時'] = false;
          found['到期時間'] = '';
          found['下次聯絡時間'] = '';
          found['建議下一步'] = '';
          found['結案類型'] = '轉客訂單';
          found['結案時間'] = now;
          found.history.push({
            '第幾輪': found['目前第幾輪'], '動作': '轉客訂單', '前狀態': prevStatus, '後狀態': '結案',
            '內部說明': '', '給客人的訊息': '', '提供給客人的選項': [], '附加照片': [],
            '人員代碼': auth.user.code, '時間': now
          });
          return { ok: true, id, case: toSummary(found) };
        }

        if (actName === '填客訂單號') {
          const oid = String(data['客訂單號'] || '').trim().toUpperCase().replace(/\s+/g, '');
          if (found['結案類型'] !== '轉客訂單') {
            return { ok: false, error: 'invalid', message: '這張單沒有轉客訂單，不能填客訂單號' };
          }
          if (!/^[A-Z0-9-]{3,30}$/.test(oid)) {
            return { ok: false, error: 'invalid', message: '客訂單號格式不對，只能有英文字母、數字' };
          }
          found.history.push({
            '第幾輪': found['目前第幾輪'], '動作': '填客訂單號', '前狀態': '結案', '後狀態': '結案',
            '內部說明': '客訂單號：' + (found['關聯單號'] ? found['關聯單號'] + ' → ' : '') + oid,
            '給客人的訊息': '', '提供給客人的選項': [], '附加照片': [],
            '人員代碼': auth.user.code, '時間': now
          });
          found['關聯單號'] = oid;
          return { ok: true, id, case: toSummary(found) };
        }

        if (actName === '修改基本資料') {
          const editable = ['客人姓名', '電話', 'Line', '詢問商品', '詢問內容'];
          const changes = [];
          for (const key of editable) {
            if (Object.prototype.hasOwnProperty.call(data, key)) {
              const val = String(data[key] == null ? '' : data[key]).trim();
              if ((key === '客人姓名' || key === '電話' || key === '詢問內容') && !val) {
                return { ok: false, error: 'invalid', message: `${key}不可清空` };
              }
              if (val !== (found[key] || '')) {
                changes.push(`${key}：「${found[key] || '（空）'}」→「${val || '（空）'}」`);
                found[key] = val;
              }
            }
          }
          if (changes.length === 0) {
            return { ok: false, error: 'invalid', message: '未偵測到任何修改欄位' };
          }
          found.history.push({
            '第幾輪': found['目前第幾輪'],
            '動作': '修改基本資料',
            '前狀態': prevStatus,
            '後狀態': prevStatus,
            '內部說明': changes.join('；'),
            '給客人的訊息': '',
            '提供給客人的選項': [],
            '附加照片': [],
            '人員代碼': auth.user.code,
            '時間': now
          });
          return { ok: true, id, case: toSummary(found) };
        }

        return { ok: false, error: 'invalid', message: '未知的動作：' + actName };
      }

      case 'track': {
        const f = trackFind(payload);
        if (f.err) return f.err;
        return { ok: true, view: trackView(f.c) };
      }

      case 'track_act': {
        const f = trackFind(payload);
        if (f.err) return f.err;
        const c = f.c;
        const act = String(payload['動作'] || '');
        const view = trackView(c);
        if (!view['可執行'].includes(act)) return { ok: false, error: 'invalid', message: '這張單目前不能執行這個動作' };
        const now = new Date().toISOString();
        const round = Number(c['目前第幾輪'] || 1);
        c.responses = c.responses || [];
        if (act === '已知悉') {
          c['目前狀態'] = '結案'; c['結案類型'] = '客人已知悉'; c['結案時間'] = now;
          c.responses.push({ '第幾輪': round, '類型': '已知悉', '選擇的選項': '', '意見': '', '時間': now });
        } else {
          const pick = String(payload['選項'] || '').trim();
          if (!(c['本輪選項'] || []).includes(pick)) return { ok: false, error: 'invalid', message: '選項不在店家提供的清單內' };
          c['目前狀態'] = '客人已回應';
          c.responses.push({ '第幾輪': round, '類型': '挑選項', '選擇的選項': pick, '意見': String(payload['意見'] || ''), '時間': now });
        }
        return { ok: true, view: trackView(c) };
      }

      default:
        return { ok: false, error: 'invalid', message: '不支援的 API 動作：' + action };
    }
  }

  // 對外暴露模擬後端介面
  global.Z_MOCK = {
    isEnabled: function () {
      try {
        return new URLSearchParams(global.location.search).get('mock') === '1';
      } catch (e) {
        return false;
      }
    },
    request: function (payload) {
      return new Promise((resolve) => {
        // 模擬輕微網路延遲（120ms），讓「處理中…」按鈕鎖定效果可真實觀察
        setTimeout(() => {
          try {
            resolve(handleAction(payload || {}));
          } catch (err) {
            resolve({
              ok: false,
              error: 'server',
              message: '模擬後端發生錯誤：' + (err && err.message ? err.message : String(err))
            });
          }
        }, 120);
      });
    },
    reset: function () {
      db = createInitialState();
      addArchivedSample(db);
    }
  };
})(window);
