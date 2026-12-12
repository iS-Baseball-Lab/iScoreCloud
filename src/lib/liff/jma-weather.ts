// filepath: src/lib/liff/jma-weather.ts

/**
 * 気象庁（JMA）天気予報JSON 共有純粋ユーティリティ
 * - 認証キー不要・完全無料・政府標準利用規約準拠（出典: 気象庁）
 * - Cloudflare Workers / ブラウザ / Vitest すべてで動作する純粋 TypeScript モジュール
 */

export type JmaWeatherCategory =
  | "sunny"
  | "partly_cloudy"
  | "cloudy"
  | "rain"
  | "thunder"
  | "snow";

export type JmaRegionName =
  | "北海道"
  | "東北"
  | "関東甲信"
  | "北陸"
  | "東海"
  | "近畿"
  | "中国"
  | "四国"
  | "九州"
  | "沖縄";

export interface TeamWeatherAreaSetting {
  enabled: boolean;
  officeCode: string;
  areaCode?: string | null;
}

export interface JmaSubAreaOption {
  code: string;
  name: string;
}

export interface JmaOfficeOption {
  code: string;
  name: string;
  region: JmaRegionName;
  class10s: readonly JmaSubAreaOption[];
  keywords?: string;
}

export interface JmaDailyWeatherItem {
  dateStr: string;
  weatherCode: string;
  category: JmaWeatherCategory;
  label: string;
  shortLabel: string;
  detailText: string | null;
  windText: string | null;
  pop: number | null;
  popAm: number | null;
  popPm: number | null;
  tempMax: number | null;
  tempMin: number | null;
  reliability: "A" | "B" | "C" | null;
  isRainWarning: boolean;
}

export interface JmaWeatherApiResponse {
  success: boolean;
  enabled: boolean;
  isDemo?: boolean;
  source: "saved" | "inferred" | "default" | "preview";
  officeCode: string;
  areaCode: string;
  areaLabel: string;
  publishingOffice: string | null;
  reportDatetime: string | null;
  fetchedAt: string;
  days: JmaDailyWeatherItem[];
  daysByDate: Record<string, JmaDailyWeatherItem>;
  stale?: boolean;
  unavailable?: boolean;
}

export const DEFAULT_TEAM_WEATHER_AREA: TeamWeatherAreaSetting = {
  enabled: true,
  officeCode: "130000",
  areaCode: "130010",
};

export const DEMO_DEFAULT_WEATHER_AREA: TeamWeatherAreaSetting = {
  enabled: true,
  officeCode: "140000",
  areaCode: "140010",
};

export const JMA_WEATHER_OFFICES: readonly JmaOfficeOption[] = [
  // 北海道（8予報区）
  {
    code: "011000",
    name: "宗谷地方",
    region: "北海道",
    class10s: [{ code: "011000", name: "宗谷地方" }],
    keywords: "北海道 稚内 宗谷",
  },
  {
    code: "012000",
    name: "上川・留萌地方",
    region: "北海道",
    class10s: [
      { code: "012010", name: "上川地方" },
      { code: "012020", name: "留萌地方" },
    ],
    keywords: "北海道 旭川 富良野 留萌 名寄 士別",
  },
  {
    code: "013000",
    name: "網走・北見・紋別地方",
    region: "北海道",
    class10s: [
      { code: "013010", name: "網走地方" },
      { code: "013020", name: "北見地方" },
      { code: "013030", name: "紋別地方" },
    ],
    keywords: "北海道 網走 北見 紋別 オホーツク",
  },
  {
    code: "014030",
    name: "十勝地方",
    region: "北海道",
    class10s: [{ code: "014030", name: "十勝地方" }],
    keywords: "北海道 帯広 十勝",
  },
  {
    code: "014100",
    name: "釧路・根室地方",
    region: "北海道",
    class10s: [
      { code: "014010", name: "根室地方" },
      { code: "014020", name: "釧路地方" },
    ],
    keywords: "北海道 釧路 根室",
  },
  {
    code: "015000",
    name: "胆振・日高地方",
    region: "北海道",
    class10s: [
      { code: "015010", name: "胆振地方" },
      { code: "015020", name: "日高地方" },
    ],
    keywords: "北海道 室蘭 苫小牧 登別 伊達 浦河 日高",
  },
  {
    code: "016000",
    name: "石狩・空知・後志地方",
    region: "北海道",
    class10s: [
      { code: "016010", name: "石狩地方" },
      { code: "016020", name: "空知地方" },
      { code: "016030", name: "後志地方" },
    ],
    keywords: "北海道 札幌 江別 北広島 恵庭 千歳 小樽 岩見沢 滝川",
  },
  {
    code: "017000",
    name: "渡島・檜山地方",
    region: "北海道",
    class10s: [
      { code: "017010", name: "渡島地方" },
      { code: "017020", name: "檜山地方" },
    ],
    keywords: "北海道 函館 北斗 江差",
  },
  // 東北（6県）
  {
    code: "020000",
    name: "青森県",
    region: "東北",
    class10s: [
      { code: "020010", name: "津軽" },
      { code: "020020", name: "下北" },
      { code: "020030", name: "三八上北" },
    ],
    keywords: "青森 弘前 八戸 むつ 五所川原 十和田 三沢",
  },
  {
    code: "030000",
    name: "岩手県",
    region: "東北",
    class10s: [
      { code: "030010", name: "内陸" },
      { code: "030020", name: "沿岸北部" },
      { code: "030030", name: "沿岸南部" },
    ],
    keywords: "岩手 盛岡 花巻 北上 奥州 一関 宮古 大船渡 釜石",
  },
  {
    code: "040000",
    name: "宮城県",
    region: "東北",
    class10s: [
      { code: "040010", name: "東部" },
      { code: "040020", name: "西部" },
    ],
    keywords: "宮城 仙台 石巻 大崎 登米 栗原 名取 多賀城 白石",
  },
  {
    code: "050000",
    name: "秋田県",
    region: "東北",
    class10s: [
      { code: "050010", name: "沿岸" },
      { code: "050020", name: "内陸" },
    ],
    keywords: "秋田 横手 大館 由利本荘 大仙 能代 湯沢",
  },
  {
    code: "060000",
    name: "山形県",
    region: "東北",
    class10s: [
      { code: "060010", name: "村山" },
      { code: "060020", name: "置賜" },
      { code: "060030", name: "庄内" },
      { code: "060040", name: "最上" },
    ],
    keywords: "山形 米沢 鶴岡 酒田 天童 新庄",
  },
  {
    code: "070000",
    name: "福島県",
    region: "東北",
    class10s: [
      { code: "070010", name: "中通り" },
      { code: "070020", name: "浜通り" },
      { code: "070030", name: "会津" },
    ],
    keywords: "福島 郡山 いわき 会津若松 白河 須賀川 相馬",
  },
  // 関東甲信（9都県）
  {
    code: "080000",
    name: "茨城県",
    region: "関東甲信",
    class10s: [
      { code: "080010", name: "北部" },
      { code: "080020", name: "南部" },
    ],
    keywords: "茨城 水戸 つくば 土浦 取手 日立 ひたちなか 古河 守谷",
  },
  {
    code: "090000",
    name: "栃木県",
    region: "関東甲信",
    class10s: [
      { code: "090010", name: "南部" },
      { code: "090020", name: "北部" },
    ],
    keywords: "栃木 宇都宮 小山 栃木市 足利 佐野 那須塩原 日光",
  },
  {
    code: "100000",
    name: "群馬県",
    region: "関東甲信",
    class10s: [
      { code: "100010", name: "南部" },
      { code: "100020", name: "北部" },
    ],
    keywords: "群馬 前橋 高崎 太田 伊勢崎 桐生 館林 沼田",
  },
  {
    code: "110000",
    name: "埼玉県",
    region: "関東甲信",
    class10s: [
      { code: "110010", name: "南部" },
      { code: "110020", name: "北部" },
      { code: "110030", name: "秩父地方" },
    ],
    keywords: "埼玉 さいたま 浦和 大宮 川口 川越 所沢 越谷 春日部 熊谷 草加 秩父",
  },
  {
    code: "120000",
    name: "千葉県",
    region: "関東甲信",
    class10s: [
      { code: "120010", name: "北西部" },
      { code: "120020", name: "北東部" },
      { code: "120030", name: "南部" },
    ],
    keywords: "千葉 船橋 市川 松戸 柏 浦安 習志野 八千代 成田 銚子 木更津 市原 館山",
  },
  {
    code: "130000",
    name: "東京都",
    region: "関東甲信",
    class10s: [
      { code: "130010", name: "東京地方" },
      { code: "130020", name: "伊豆諸島北部" },
      { code: "130030", name: "伊豆諸島南部" },
      { code: "130040", name: "小笠原諸島" },
    ],
    keywords: "東京 23区 世田谷 練馬 足立 大田 江戸川 八王子 町田 府中 立川 調布 三鷹",
  },
  {
    code: "140000",
    name: "神奈川県",
    region: "関東甲信",
    class10s: [
      { code: "140010", name: "東部" },
      { code: "140020", name: "西部" },
    ],
    keywords: "神奈川 横浜 川崎 藤沢 横須賀 鎌倉 茅ヶ崎 平塚 相模原 厚木 小田原 大和 海老名",
  },
  {
    code: "190000",
    name: "山梨県",
    region: "関東甲信",
    class10s: [
      { code: "190010", name: "中・西部" },
      { code: "190020", name: "東部・富士五湖" },
    ],
    keywords: "山梨 甲府 富士吉田 甲斐 南アルプス 笛吹",
  },
  {
    code: "200000",
    name: "長野県",
    region: "関東甲信",
    class10s: [
      { code: "200010", name: "北部" },
      { code: "200020", name: "中部" },
      { code: "200030", name: "南部" },
    ],
    keywords: "長野 松本 上田 佐久 軽井沢 諏訪 飯田 伊那 塩尻",
  },
  // 北陸（4県）
  {
    code: "150000",
    name: "新潟県",
    region: "北陸",
    class10s: [
      { code: "150010", name: "下越" },
      { code: "150020", name: "中越" },
      { code: "150030", name: "上越" },
      { code: "150040", name: "佐渡" },
    ],
    keywords: "新潟 長岡 上越 三条 柏崎 新発田 佐渡",
  },
  {
    code: "160000",
    name: "富山県",
    region: "北陸",
    class10s: [
      { code: "160010", name: "東部" },
      { code: "160020", name: "西部" },
    ],
    keywords: "富山 高岡 射水 魚津 砺波",
  },
  {
    code: "170000",
    name: "石川県",
    region: "北陸",
    class10s: [
      { code: "170010", name: "加賀" },
      { code: "170020", name: "能登" },
    ],
    keywords: "石川 金沢 小松 白山 加賀 七尾 輪島",
  },
  {
    code: "180000",
    name: "福井県",
    region: "北陸",
    class10s: [
      { code: "180010", name: "嶺北" },
      { code: "180020", name: "嶺南" },
    ],
    keywords: "福井 坂井 越前 鯖江 敦賀 小浜",
  },
  // 東海（4県）
  {
    code: "210000",
    name: "岐阜県",
    region: "東海",
    class10s: [
      { code: "210010", name: "美濃地方" },
      { code: "210020", name: "飛騨地方" },
    ],
    keywords: "岐阜 大垣 各務原 多治見 可児 高山 飛騨 美濃",
  },
  {
    code: "220000",
    name: "静岡県",
    region: "東海",
    class10s: [
      { code: "220010", name: "中部" },
      { code: "220020", name: "伊豆" },
      { code: "220030", name: "東部" },
      { code: "220040", name: "西部" },
    ],
    keywords: "静岡 浜松 沼津 富士 富士宮 三島 焼津 藤枝 磐田 掛川 伊豆",
  },
  {
    code: "230000",
    name: "愛知県",
    region: "東海",
    class10s: [
      { code: "230010", name: "西部" },
      { code: "230020", name: "東部" },
    ],
    keywords: "愛知 名古屋 豊田 一宮 春日井 小牧 瀬戸 豊橋 岡崎 刈谷 安城 豊川",
  },
  {
    code: "240000",
    name: "三重県",
    region: "東海",
    class10s: [
      { code: "240010", name: "北中部" },
      { code: "240020", name: "南部" },
    ],
    keywords: "三重 津 四日市 鈴鹿 桑名 松阪 伊勢 尾鷲",
  },
  // 近畿（6府県）
  {
    code: "250000",
    name: "滋賀県",
    region: "近畿",
    class10s: [
      { code: "250010", name: "南部" },
      { code: "250020", name: "北部" },
    ],
    keywords: "滋賀 大津 草津 守山 栗東 彦根 長浜 東近江",
  },
  {
    code: "260000",
    name: "京都府",
    region: "近畿",
    class10s: [
      { code: "260010", name: "南部" },
      { code: "260020", name: "北部" },
    ],
    keywords: "京都 宇治 亀岡 城陽 長岡京 舞鶴 福知山",
  },
  {
    code: "270000",
    name: "大阪府",
    region: "近畿",
    class10s: [{ code: "270000", name: "大阪府" }],
    keywords: "大阪 堺 東大阪 豊中 吹田 高槻 枚方 茨木 八尾 岸和田 寝屋川",
  },
  {
    code: "280000",
    name: "兵庫県",
    region: "近畿",
    class10s: [
      { code: "280010", name: "南部" },
      { code: "280020", name: "北部" },
    ],
    keywords: "兵庫 神戸 姫路 西宮 尼崎 明石 加古川 宝塚 伊丹 豊岡 淡路",
  },
  {
    code: "290000",
    name: "奈良県",
    region: "近畿",
    class10s: [
      { code: "290010", name: "北部" },
      { code: "290020", name: "南部" },
    ],
    keywords: "奈良 橿原 生駒 大和郡山 天理 五條",
  },
  {
    code: "300000",
    name: "和歌山県",
    region: "近畿",
    class10s: [
      { code: "300010", name: "北部" },
      { code: "300020", name: "南部" },
    ],
    keywords: "和歌山 橋本 紀の川 田辺 新宮 白浜",
  },
  // 中国（5県）
  {
    code: "310000",
    name: "鳥取県",
    region: "中国",
    class10s: [
      { code: "310010", name: "東部" },
      { code: "310020", name: "中・西部" },
    ],
    keywords: "鳥取 米子 倉吉 境港",
  },
  {
    code: "320000",
    name: "島根県",
    region: "中国",
    class10s: [
      { code: "320010", name: "東部" },
      { code: "320020", name: "西部" },
      { code: "320030", name: "隠岐" },
    ],
    keywords: "島根 松江 出雲 浜田 益田 隠岐",
  },
  {
    code: "330000",
    name: "岡山県",
    region: "中国",
    class10s: [
      { code: "330010", name: "南部" },
      { code: "330020", name: "北部" },
    ],
    keywords: "岡山 倉敷 玉野 笠岡 総社 津山 真庭",
  },
  {
    code: "340000",
    name: "広島県",
    region: "中国",
    class10s: [
      { code: "340010", name: "南部" },
      { code: "340020", name: "北部" },
    ],
    keywords: "広島 福山 呉 東広島 尾道 三原 廿日市 三次 庄原",
  },
  {
    code: "350000",
    name: "山口県",
    region: "中国",
    class10s: [
      { code: "350010", name: "西部" },
      { code: "350020", name: "中部" },
      { code: "350030", name: "東部" },
      { code: "350040", name: "北部" },
    ],
    keywords: "山口 下関 宇部 周南 岩国 防府 萩",
  },
  // 四国（4県）
  {
    code: "360000",
    name: "徳島県",
    region: "四国",
    class10s: [
      { code: "360010", name: "北部" },
      { code: "360020", name: "南部" },
    ],
    keywords: "徳島 鳴門 小松島 阿南",
  },
  {
    code: "370000",
    name: "香川県",
    region: "四国",
    class10s: [{ code: "370000", name: "香川県" }],
    keywords: "香川 高松 丸亀 坂出 観音寺 さぬき",
  },
  {
    code: "380000",
    name: "愛媛県",
    region: "四国",
    class10s: [
      { code: "380010", name: "中予" },
      { code: "380020", name: "東予" },
      { code: "380030", name: "南予" },
    ],
    keywords: "愛媛 松山 今治 新居浜 西条 宇和島",
  },
  {
    code: "390000",
    name: "高知県",
    region: "四国",
    class10s: [
      { code: "390010", name: "中部" },
      { code: "390020", name: "東部" },
      { code: "390030", name: "西部" },
    ],
    keywords: "高知 南国 四万十 安芸 須崎",
  },
  // 九州（8予報区）
  {
    code: "400000",
    name: "福岡県",
    region: "九州",
    class10s: [
      { code: "400010", name: "福岡地方" },
      { code: "400020", name: "北九州地方" },
      { code: "400030", name: "筑豊地方" },
      { code: "400040", name: "筑後地方" },
    ],
    keywords: "福岡 博多 北九州 小倉 久留米 飯塚 春日 大野城 宗像",
  },
  {
    code: "410000",
    name: "佐賀県",
    region: "九州",
    class10s: [
      { code: "410010", name: "南部" },
      { code: "410020", name: "北部" },
    ],
    keywords: "佐賀 唐津 鳥栖 伊万里 武雄",
  },
  {
    code: "420000",
    name: "長崎県",
    region: "九州",
    class10s: [
      { code: "420010", name: "南部" },
      { code: "420020", name: "北部" },
      { code: "420030", name: "壱岐・対馬" },
      { code: "420040", name: "五島" },
    ],
    keywords: "長崎 佐世保 諫早 大村 島原 壱岐 対馬 五島",
  },
  {
    code: "430000",
    name: "熊本県",
    region: "九州",
    class10s: [
      { code: "430010", name: "熊本地方" },
      { code: "430020", name: "阿蘇地方" },
      { code: "430030", name: "天草・芦北地方" },
      { code: "430040", name: "球磨地方" },
    ],
    keywords: "熊本 八代 天草 玉名 阿蘇 人吉",
  },
  {
    code: "440000",
    name: "大分県",
    region: "九州",
    class10s: [
      { code: "440010", name: "中部" },
      { code: "440020", name: "北部" },
      { code: "440030", name: "西部" },
      { code: "440040", name: "南部" },
    ],
    keywords: "大分 別府 中津 日田 佐伯 臼杵",
  },
  {
    code: "450000",
    name: "宮崎県",
    region: "九州",
    class10s: [
      { code: "450010", name: "南部平野部" },
      { code: "450020", name: "北部平野部" },
      { code: "450030", name: "南部山沿い" },
      { code: "450040", name: "北部山沿い" },
    ],
    keywords: "宮崎 都城 延岡 日向 日南",
  },
  {
    code: "460040",
    name: "奄美地方",
    region: "九州",
    class10s: [{ code: "460040", name: "奄美地方" }],
    keywords: "鹿児島 奄美 名瀬 徳之島 沖永良部 与論",
  },
  {
    code: "460100",
    name: "鹿児島県（奄美地方除く）",
    region: "九州",
    class10s: [
      { code: "460010", name: "薩摩地方" },
      { code: "460020", name: "大隅地方" },
      { code: "460030", name: "種子島・屋久島地方" },
    ],
    keywords: "鹿児島 霧島 鹿屋 薩摩川内 姶良 指宿 枕崎 種子島 屋久島",
  },
  // 沖縄（4予報区）
  {
    code: "471000",
    name: "沖縄本島地方",
    region: "沖縄",
    class10s: [
      { code: "471010", name: "本島中南部" },
      { code: "471020", name: "本島北部" },
      { code: "471030", name: "久米島" },
    ],
    keywords: "沖縄 那覇 浦添 宜野湾 沖縄市 うるま 名護 糸満 豊見城 久米島",
  },
  {
    code: "472000",
    name: "大東島地方",
    region: "沖縄",
    class10s: [{ code: "472000", name: "大東島地方" }],
    keywords: "沖縄 南大東 北大東 大東島",
  },
  {
    code: "473000",
    name: "宮古島地方",
    region: "沖縄",
    class10s: [{ code: "473000", name: "宮古島地方" }],
    keywords: "沖縄 宮古島 多良間",
  },
  {
    code: "474000",
    name: "八重山地方",
    region: "沖縄",
    class10s: [
      { code: "474010", name: "石垣島地方" },
      { code: "474020", name: "与那国島地方" },
    ],
    keywords: "沖縄 石垣島 竹富 与那国 八重山",
  },
] as const;

const OFFICE_BY_CODE_MAP = new Map<string, JmaOfficeOption>(
  JMA_WEATHER_OFFICES.map((o) => [o.code, o])
);

const CLASS10_TO_WEEKLY_AREA_CODE: Record<string, string> = {
  "014010": "014000",
  "014020": "014000",
  "014030": "014000",
  "020010": "020100",
  "020020": "020100",
  "030020": "030100",
  "030030": "030100",
  "070010": "070100",
  "070020": "070100",
  "200020": "200100",
  "200030": "200100",
  "420010": "420100",
  "420020": "420100",
  "420040": "420100",
};

const CLASS10_TO_AMEDAS_CODES: Record<string, readonly string[]> = {
  "011000": ["11016"],
  "012010": ["12442"],
  "012020": ["13277"],
  "013010": ["17341"],
  "013020": ["17521"],
  "013030": ["17112"],
  "014010": ["18273"],
  "014020": ["19432"],
  "014030": ["20432"],
  "015010": ["21323"],
  "015020": ["22327"],
  "016010": ["14163"],
  "016020": ["15356"],
  "016030": ["16217"],
  "017010": ["23232"],
  "017020": ["24217"],
  "020010": ["31312", "31436", "31461"],
  "020020": ["31111"],
  "020030": ["31602"],
  "030010": ["33431", "33071", "33911"],
  "030020": ["33472"],
  "030030": ["33877"],
  "040010": ["34392", "34292", "34216"],
  "040020": ["34461"],
  "050010": ["32402"],
  "050020": ["32126", "32596"],
  "060010": ["35426"],
  "060020": ["35552"],
  "060030": ["35052"],
  "060040": ["35162"],
  "070010": ["36127", "36667", "36476"],
  "070020": ["36846", "36151"],
  "070030": ["36361", "36641"],
  "080010": ["40201"],
  "080020": ["40341"],
  "090010": ["41277"],
  "090020": ["41141"],
  "100010": ["42251"],
  "100020": ["42091"],
  "110010": ["43241"],
  "110020": ["43056"],
  "110030": ["43156"],
  "120010": ["45212"],
  "120020": ["45148"],
  "120030": ["45401"],
  "130010": ["44132"],
  "130020": ["44172"],
  "130030": ["44263"],
  "130040": ["44301"],
  "140010": ["46106"],
  "140020": ["46166"],
  "150010": ["54232", "54421"],
  "150020": ["54501", "54841"],
  "150030": ["54651"],
  "150040": ["54157"],
  "160010": ["55102"],
  "160020": ["55091"],
  "170010": ["56227"],
  "170020": ["56052"],
  "180010": ["57066", "57121"],
  "180020": ["57248"],
  "190010": ["49142"],
  "190020": ["49251"],
  "200010": ["48156"],
  "200020": ["48361", "48491", "48331"],
  "200030": ["48767"],
  "210010": ["52586"],
  "210020": ["52146"],
  "220010": ["50331"],
  "220020": ["50281", "50561"],
  "220030": ["50206"],
  "220040": ["50456", "50551"],
  "230010": ["51106"],
  "230020": ["51331"],
  "240010": ["53133", "53061", "53112"],
  "240020": ["53378"],
  "250010": ["60216"],
  "250020": ["60131"],
  "260010": ["61286"],
  "260020": ["61111"],
  "270000": ["62078"],
  "280010": ["63518", "63576", "63571", "63383"],
  "280020": ["63051"],
  "290010": ["64036"],
  "290020": ["64227"],
  "300010": ["65042"],
  "300020": ["65356"],
  "310010": ["69122"],
  "310020": ["69076"],
  "320010": ["68132"],
  "320020": ["68376"],
  "320030": ["68022"],
  "330010": ["66408"],
  "330020": ["66186"],
  "340010": ["67437", "67511", "67401"],
  "340020": ["67116"],
  "350010": ["81428"],
  "350020": ["81286"],
  "350030": ["81481"],
  "350040": ["81071"],
  "360010": ["71106", "71066"],
  "360020": ["71266"],
  "370000": ["72086"],
  "380010": ["73166"],
  "380020": ["73136", "73141"],
  "380030": ["73442"],
  "390010": ["74182"],
  "390020": ["74372"],
  "390030": ["74516"],
  "400010": ["82182"],
  "400020": ["82056"],
  "400030": ["82136"],
  "400040": ["82306"],
  "410010": ["85142"],
  "410020": ["85116"],
  "420010": ["84496"],
  "420020": ["84266"],
  "420030": ["84072"],
  "420040": ["84536"],
  "430010": ["86141"],
  "430020": ["86111"],
  "430030": ["86491"],
  "430040": ["86467"],
  "440010": ["83216"],
  "440020": ["83051"],
  "440030": ["83137"],
  "440040": ["83401"],
  "450010": ["87376", "87492"],
  "450020": ["87141"],
  "450030": ["87426"],
  "450040": ["87041"],
  "460010": ["88317", "88061", "88466"],
  "460020": ["88442"],
  "460030": ["88612"],
  "460040": ["88837", "88971"],
  "471010": ["91197"],
  "471020": ["91107"],
  "471030": ["91146"],
  "472000": ["92011"],
  "473000": ["93041"],
  "474010": ["94081"],
  "474020": ["94017"],
};

/**
 * 気象庁 forecast JSON の URL に使う予報区パスコードを返す
 * - 十勝地方 (014030) -> 014100.json 内に格納
 * - 奄美地方 (460040) -> 460100.json 内に格納
 */
export function getJmaForecastPathCode(officeCode: string): string {
  const code = officeCode.trim();
  if (code === "014030") return "014100";
  if (code === "460040") return "460100";
  return code;
}

export function findJmaOfficeByCode(
  officeCode: string | null | undefined
): JmaOfficeOption | null {
  if (!officeCode) return null;
  return OFFICE_BY_CODE_MAP.get(officeCode.trim()) ?? null;
}

const NO_OFFICE_PREFIX_CODES = new Set([
  "011000",
  "012000",
  "013000",
  "014030",
  "014100",
  "015000",
  "016000",
  "017000",
  "130000",
  "270000",
  "370000",
  "460040",
  "472000",
  "473000",
  "474000",
]);

export function resolveJmaAreaSelection(
  officeCode: string | null | undefined,
  areaCode?: string | null
): {
  office: JmaOfficeOption;
  subArea: JmaSubAreaOption;
  areaLabel: string;
} {
  const office =
    findJmaOfficeByCode(officeCode) ||
    OFFICE_BY_CODE_MAP.get(DEFAULT_TEAM_WEATHER_AREA.officeCode) ||
    JMA_WEATHER_OFFICES[0];

  const cleanArea = (areaCode || "").trim();
  const matchedSub =
    (cleanArea
      ? office.class10s.find((s) => s.code === cleanArea)
      : undefined) || office.class10s[0];

  const officeDisplayName = office.name.replace("（奄美地方除く）", "");
  const areaLabel =
    office.name === matchedSub.name || NO_OFFICE_PREFIX_CODES.has(office.code)
      ? matchedSub.name
      : office.code === "471000"
      ? `沖縄 ${matchedSub.name}`
      : `${officeDisplayName} ${matchedSub.name}`;

  return {
    office,
    subArea: matchedSub,
    areaLabel,
  };
}

export function normalizeTeamWeatherAreaSetting(
  raw: unknown
): TeamWeatherAreaSetting | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const rawOffice =
    typeof obj.officeCode === "string" ? obj.officeCode.trim() : "";
  const office = findJmaOfficeByCode(rawOffice);
  if (!office) {
    return null;
  }
  const enabled = typeof obj.enabled === "boolean" ? obj.enabled : true;
  const rawArea = typeof obj.areaCode === "string" ? obj.areaCode.trim() : "";
  const resolved = resolveJmaAreaSelection(office.code, rawArea);
  return {
    enabled,
    officeCode: office.code,
    areaCode: resolved.subArea.code,
  };
}

export interface JmaWeatherCodeMeta {
  label: string;
  shortLabel: string;
  category: JmaWeatherCategory;
  isRainy: boolean;
}

// 気象庁 forecast_const.js Const.TELOPS 全118コード準拠マップ
const JMA_TELOPS_META_MAP: Record<
  string,
  [label: string, shortLabel: string, category: JmaWeatherCategory, isRainy: boolean]
> = {
  "100": ["晴", "晴", "sunny", false],
  "101": ["晴時々曇", "晴/曇", "partly_cloudy", false],
  "102": ["晴一時雨", "晴/雨", "rain", true],
  "103": ["晴時々雨", "晴/雨", "rain", true],
  "104": ["晴一時雪", "晴/雪", "snow", true],
  "105": ["晴時々雪", "晴/雪", "snow", true],
  "106": ["晴一時雨か雪", "晴/雨雪", "rain", true],
  "107": ["晴時々雨か雪", "晴/雨雪", "rain", true],
  "108": ["晴一時雨か雷雨", "晴/雷雨", "thunder", true],
  "110": ["晴後時々曇", "晴→曇", "partly_cloudy", false],
  "111": ["晴後曇", "晴→曇", "partly_cloudy", false],
  "112": ["晴後一時雨", "晴→雨", "rain", true],
  "113": ["晴後時々雨", "晴→雨", "rain", true],
  "114": ["晴後雨", "晴→雨", "rain", true],
  "115": ["晴後一時雪", "晴→雪", "snow", true],
  "116": ["晴後時々雪", "晴→雪", "snow", true],
  "117": ["晴後雪", "晴→雪", "snow", true],
  "118": ["晴後雨か雪", "晴→雨雪", "rain", true],
  "119": ["晴後雨か雷雨", "晴→雷雨", "thunder", true],
  "120": ["晴朝夕一時雨", "晴/雨", "rain", true],
  "121": ["晴朝の内一時雨", "晴/雨", "rain", true],
  "122": ["晴夕方一時雨", "晴/雨", "rain", true],
  "123": ["晴山沿い雷雨", "晴/雷", "thunder", true],
  "124": ["晴山沿い雪", "晴/雪", "snow", true],
  "125": ["晴午後は雷雨", "晴→雷", "thunder", true],
  "126": ["晴昼頃から雨", "晴→雨", "rain", true],
  "127": ["晴夕方から雨", "晴→雨", "rain", true],
  "128": ["晴夜は雨", "晴→雨", "rain", true],
  "130": ["朝の内霧後晴", "霧→晴", "partly_cloudy", false],
  "131": ["晴明け方霧", "晴", "sunny", false],
  "132": ["晴朝夕曇", "晴/曇", "partly_cloudy", false],
  "140": ["晴時々雨で雷", "晴/雷雨", "thunder", true],
  "160": ["晴一時雪か雨", "晴/雪雨", "snow", true],
  "170": ["晴時々雪か雨", "晴/雪雨", "snow", true],
  "181": ["晴後雪か雨", "晴→雪雨", "snow", true],
  "200": ["曇", "曇", "cloudy", false],
  "201": ["曇時々晴", "曇/晴", "partly_cloudy", false],
  "202": ["曇一時雨", "曇/雨", "rain", true],
  "203": ["曇時々雨", "曇/雨", "rain", true],
  "204": ["曇一時雪", "曇/雪", "snow", true],
  "205": ["曇時々雪", "曇/雪", "snow", true],
  "206": ["曇一時雨か雪", "曇/雨雪", "rain", true],
  "207": ["曇時々雨か雪", "曇/雨雪", "rain", true],
  "208": ["曇一時雨か雷雨", "曇/雷雨", "thunder", true],
  "209": ["霧", "霧", "cloudy", false],
  "210": ["曇後時々晴", "曇→晴", "partly_cloudy", false],
  "211": ["曇後晴", "曇→晴", "partly_cloudy", false],
  "212": ["曇後一時雨", "曇→雨", "rain", true],
  "213": ["曇後時々雨", "曇→雨", "rain", true],
  "214": ["曇後雨", "曇→雨", "rain", true],
  "215": ["曇後一時雪", "曇→雪", "snow", true],
  "216": ["曇後時々雪", "曇→雪", "snow", true],
  "217": ["曇後雪", "曇→雪", "snow", true],
  "218": ["曇後雨か雪", "曇→雨雪", "rain", true],
  "219": ["曇後雨か雷雨", "曇→雷雨", "thunder", true],
  "220": ["曇朝夕一時雨", "曇/雨", "rain", true],
  "221": ["曇朝の内一時雨", "曇/雨", "rain", true],
  "222": ["曇夕方一時雨", "曇/雨", "rain", true],
  "223": ["曇日中時々晴", "曇/晴", "partly_cloudy", false],
  "224": ["曇昼頃から雨", "曇→雨", "rain", true],
  "225": ["曇夕方から雨", "曇→雨", "rain", true],
  "226": ["曇夜は雨", "曇→雨", "rain", true],
  "228": ["曇昼頃から雪", "曇→雪", "snow", true],
  "229": ["曇夕方から雪", "曇→雪", "snow", true],
  "230": ["曇夜は雪", "曇→雪", "snow", true],
  "231": ["曇海上海岸霧", "曇", "cloudy", false],
  "240": ["曇時々雨で雷", "曇/雷雨", "thunder", true],
  "250": ["曇時々雪で雷", "曇/雷雪", "snow", true],
  "260": ["曇一時雪か雨", "曇/雪雨", "snow", true],
  "270": ["曇時々雪か雨", "曇/雪雨", "snow", true],
  "281": ["曇後雪か雨", "曇→雪雨", "snow", true],
  "300": ["雨", "雨", "rain", true],
  "301": ["雨時々晴", "雨/晴", "rain", true],
  "302": ["雨時々止む", "雨", "rain", true],
  "303": ["雨時々雪", "雨/雪", "snow", true],
  "304": ["雨か雪", "雨雪", "rain", true],
  "306": ["大雨", "大雨", "rain", true],
  "308": ["暴風雨", "暴風雨", "rain", true],
  "309": ["雨一時雪", "雨/雪", "snow", true],
  "311": ["雨後晴", "雨→晴", "rain", true],
  "313": ["雨後曇", "雨→曇", "rain", true],
  "314": ["雨後時々雪", "雨→雪", "snow", true],
  "315": ["雨後雪", "雨→雪", "snow", true],
  "316": ["雨か雪後晴", "雨→晴", "rain", true],
  "317": ["雨か雪後曇", "雨→曇", "rain", true],
  "320": ["朝の内雨後晴", "雨→晴", "rain", true],
  "321": ["朝の内雨後曇", "雨→曇", "rain", true],
  "322": ["雨朝晩一時雪", "雨/雪", "snow", true],
  "323": ["雨昼頃から晴", "雨→晴", "rain", true],
  "324": ["雨夕方から晴", "雨→晴", "rain", true],
  "325": ["雨夜は晴", "雨→晴", "rain", true],
  "326": ["雨夕方から雪", "雨→雪", "snow", true],
  "327": ["雨夜は雪", "雨→雪", "snow", true],
  "328": ["雨一時強く降る", "強雨", "rain", true],
  "329": ["雨一時みぞれ", "雨/雪", "rain", true],
  "340": ["雪か雨", "雪雨", "snow", true],
  "350": ["雨で雷を伴う", "雷雨", "thunder", true],
  "361": ["雪か雨後晴", "雪→晴", "snow", true],
  "371": ["雪か雨後曇", "雪→曇", "snow", true],
  "400": ["雪", "雪", "snow", true],
  "401": ["雪時々晴", "雪/晴", "snow", true],
  "402": ["雪時々止む", "雪", "snow", true],
  "403": ["雪時々雨", "雪/雨", "snow", true],
  "405": ["大雪", "大雪", "snow", true],
  "406": ["風雪強い", "吹雪", "snow", true],
  "407": ["暴風雪", "暴風雪", "snow", true],
  "409": ["雪一時雨", "雪/雨", "snow", true],
  "411": ["雪後晴", "雪→晴", "snow", true],
  "413": ["雪後曇", "雪→曇", "snow", true],
  "414": ["雪後雨", "雪→雨", "snow", true],
  "420": ["朝の内雪後晴", "雪→晴", "snow", true],
  "421": ["朝の内雪後曇", "雪→曇", "snow", true],
  "422": ["雪昼頃から雨", "雪→雨", "snow", true],
  "423": ["雪夕方から雨", "雪→雨", "snow", true],
  "425": ["雪一時強く降る", "強雪", "snow", true],
  "426": ["雪後みぞれ", "雪", "snow", true],
  "427": ["雪一時みぞれ", "雪", "snow", true],
  "450": ["雪で雷を伴う", "雷雪", "snow", true],
};

export function resolveJmaWeatherCodeMeta(
  rawCode: string | number | null | undefined
): JmaWeatherCodeMeta {
  const code = String(rawCode ?? "").trim();
  const hit = JMA_TELOPS_META_MAP[code];
  if (hit) {
    return {
      label: hit[0],
      shortLabel: hit[1],
      category: hit[2],
      isRainy: hit[3],
    };
  }
  const head = code.charAt(0);
  if (head === "1") {
    return { label: "晴", shortLabel: "晴", category: "sunny", isRainy: false };
  }
  if (head === "3") {
    return { label: "雨", shortLabel: "雨", category: "rain", isRainy: true };
  }
  if (head === "4") {
    return { label: "雪", shortLabel: "雪", category: "snow", isRainy: true };
  }
  return { label: "曇", shortLabel: "曇", category: "cloudy", isRainy: false };
}

interface AreaInferenceRule {
  keywords: readonly string[];
  officeCode: string;
  areaCode: string;
}

// 主要都市・離島・地方を優先照合し、次に47都道府県を照合する
const SPECIFIC_AREA_INFERENCE_RULES: readonly AreaInferenceRule[] = [
  // 北海道の細分エリア
  { keywords: ["稚内", "宗谷"], officeCode: "011000", areaCode: "011000" },
  { keywords: ["留萌"], officeCode: "012000", areaCode: "012020" },
  { keywords: ["旭川", "富良野", "名寄", "士別", "上川"], officeCode: "012000", areaCode: "012010" },
  { keywords: ["北見"], officeCode: "013000", areaCode: "013020" },
  { keywords: ["紋別"], officeCode: "013000", areaCode: "013030" },
  { keywords: ["網走", "オホーツク"], officeCode: "013000", areaCode: "013010" },
  { keywords: ["帯広", "十勝"], officeCode: "014030", areaCode: "014030" },
  { keywords: ["根室"], officeCode: "014100", areaCode: "014010" },
  { keywords: ["釧路"], officeCode: "014100", areaCode: "014020" },
  { keywords: ["日高", "浦河"], officeCode: "015000", areaCode: "015020" },
  { keywords: ["苫小牧", "室蘭", "登別", "伊達", "胆振"], officeCode: "015000", areaCode: "015010" },
  { keywords: ["岩見沢", "滝川", "美唄", "空知"], officeCode: "016000", areaCode: "016020" },
  { keywords: ["小樽", "倶知安", "余市", "後志"], officeCode: "016000", areaCode: "016030" },
  { keywords: ["札幌", "江別", "北広島", "恵庭", "千歳", "石狩", "北海道"], officeCode: "016000", areaCode: "016010" },
  { keywords: ["檜山", "江差"], officeCode: "017000", areaCode: "017020" },
  { keywords: ["函館", "北斗", "渡島"], officeCode: "017000", areaCode: "017010" },

  // 離島・主要都市・細分区域
  { keywords: ["奄美", "名瀬", "徳之島", "沖永良部", "与論"], officeCode: "460040", areaCode: "460040" },
  { keywords: ["与那国"], officeCode: "474000", areaCode: "474020" },
  { keywords: ["石垣", "竹富", "八重山"], officeCode: "474000", areaCode: "474010" },
  { keywords: ["宮古島", "宮古", "多良間"], officeCode: "473000", areaCode: "473000" },
  { keywords: ["大東島", "南大東", "北大東"], officeCode: "472000", areaCode: "472000" },
  { keywords: ["名護", "沖縄本島北部", "国頭"], officeCode: "471000", areaCode: "471020" },
  { keywords: ["那覇", "浦添", "宜野湾", "沖縄市", "うるま", "糸満", "豊見城", "沖縄"], officeCode: "471000", areaCode: "471010" },

  { keywords: ["相模原", "小田原", "厚木", "秦野", "平塚", "海老名", "伊勢原", "箱根", "足柄", "綾瀬", "座間"], officeCode: "140000", areaCode: "140020" },
  { keywords: ["横浜", "川崎", "横須賀", "藤沢", "鎌倉", "茅ヶ崎", "大和", "逗子", "三浦", "神奈川"], officeCode: "140000", areaCode: "140010" },

  { keywords: ["小笠原", "父島", "母島"], officeCode: "130000", areaCode: "130040" },
  { keywords: ["八丈島", "三宅島"], officeCode: "130000", areaCode: "130030" },
  { keywords: ["伊豆大島", "大島町", "新島"], officeCode: "130000", areaCode: "130020" },
  { keywords: ["東京", "世田谷", "練馬", "足立", "大田", "江戸川", "杉並", "板橋", "八王子", "町田", "府中", "立川", "調布", "三鷹", "武蔵野", "多摩"], officeCode: "130000", areaCode: "130010" },

  { keywords: ["熊谷", "深谷", "本庄", "行田", "加須", "羽生", "東松山"], officeCode: "110000", areaCode: "110020" },
  { keywords: ["秩父"], officeCode: "110000", areaCode: "110030" },
  { keywords: ["さいたま", "浦和", "大宮", "川口", "川越", "所沢", "越谷", "春日部", "草加", "埼玉"], officeCode: "110000", areaCode: "110010" },

  { keywords: ["成田", "銚子", "佐原", "香取", "東金", "旭市", "茂原"], officeCode: "120000", areaCode: "120020" },
  { keywords: ["木更津", "君津", "館山", "鴨川", "富津", "袖ケ浦"], officeCode: "120000", areaCode: "120030" },
  { keywords: ["千葉", "船橋", "市川", "松戸", "柏", "浦安", "習志野", "八千代", "市原", "流山", "野田"], officeCode: "120000", areaCode: "120010" },

  { keywords: ["水戸", "日立", "ひたちなか", "笠間", "常陸"], officeCode: "080000", areaCode: "080010" },
  { keywords: ["つくば", "土浦", "取手", "古河", "守谷", "牛久", "龍ケ崎", "鹿嶋", "茨城"], officeCode: "080000", areaCode: "080020" },

  { keywords: ["那須", "日光", "大田原", "矢板", "塩谷"], officeCode: "090000", areaCode: "090020" },
  { keywords: ["宇都宮", "小山", "栃木", "足利", "佐野", "鹿沼", "真岡"], officeCode: "090000", areaCode: "090010" },

  { keywords: ["沼田", "みなかみ", "中之条", "草津町", "吾妻", "利根"], officeCode: "100000", areaCode: "100020" },
  { keywords: ["前橋", "高崎", "太田", "伊勢崎", "桐生", "館林", "群馬"], officeCode: "100000", areaCode: "100010" },

  { keywords: ["八戸", "十和田", "三沢", "三戸"], officeCode: "020000", areaCode: "020030" },
  { keywords: ["むつ", "下北"], officeCode: "020000", areaCode: "020020" },
  { keywords: ["青森", "弘前", "五所川原", "津軽"], officeCode: "020000", areaCode: "020010" },

  { keywords: ["宮古", "久慈"], officeCode: "030000", areaCode: "030020" },
  { keywords: ["大船渡", "釜石", "陸前高田"], officeCode: "030000", areaCode: "030030" },
  { keywords: ["盛岡", "花巻", "北上", "奥州", "一関", "岩手"], officeCode: "030000", areaCode: "030010" },

  { keywords: ["白石", "大崎", "栗原"], officeCode: "040000", areaCode: "040020" },
  { keywords: ["仙台", "石巻", "名取", "多賀城", "登米", "宮城"], officeCode: "040000", areaCode: "040010" },

  { keywords: ["横手", "大仙", "湯沢", "大館"], officeCode: "050000", areaCode: "050020" },
  { keywords: ["秋田", "能代", "由利本荘"], officeCode: "050000", areaCode: "050010" },

  { keywords: ["鶴岡", "酒田", "庄内"], officeCode: "060000", areaCode: "060030" },
  { keywords: ["米沢", "長井", "南陽", "置賜"], officeCode: "060000", areaCode: "060020" },
  { keywords: ["新庄", "最上"], officeCode: "060000", areaCode: "060040" },
  { keywords: ["山形", "天童", "村山"], officeCode: "060000", areaCode: "060010" },

  { keywords: ["いわき", "相馬", "南相馬", "浜通り"], officeCode: "070000", areaCode: "070020" },
  { keywords: ["会津", "喜多方"], officeCode: "070000", areaCode: "070030" },
  { keywords: ["福島", "郡山", "白河", "須賀川", "中通り"], officeCode: "070000", areaCode: "070010" },

  { keywords: ["佐渡"], officeCode: "150000", areaCode: "150040" },
  { keywords: ["上越", "糸魚川", "妙高"], officeCode: "150000", areaCode: "150030" },
  { keywords: ["長岡", "柏崎", "三条", "魚沼", "中越"], officeCode: "150000", areaCode: "150020" },
  { keywords: ["新潟", "新発田", "燕", "下越"], officeCode: "150000", areaCode: "150010" },

  { keywords: ["高岡", "射水", "砺波", "氷見"], officeCode: "160000", areaCode: "160020" },
  { keywords: ["富山", "魚津", "黒部"], officeCode: "160000", areaCode: "160010" },

  { keywords: ["七尾", "輪島", "珠洲", "能登"], officeCode: "170000", areaCode: "170020" },
  { keywords: ["金沢", "小松", "白山", "加賀", "石川"], officeCode: "170000", areaCode: "170010" },

  { keywords: ["敦賀", "小浜", "若狭", "嶺南"], officeCode: "180000", areaCode: "180020" },
  { keywords: ["福井", "坂井", "鯖江", "越前", "嶺北"], officeCode: "180000", areaCode: "180010" },

  { keywords: ["富士吉田", "都留", "大月", "上野原", "富士五湖"], officeCode: "190000", areaCode: "190020" },
  { keywords: ["甲府", "甲斐", "南アルプス", "笛吹", "山梨"], officeCode: "190000", areaCode: "190010" },

  { keywords: ["松本", "安曇野", "塩尻", "諏訪", "岡谷", "上田", "佐久", "軽井沢"], officeCode: "200000", areaCode: "200020" },
  { keywords: ["飯田", "伊那", "駒ヶ根"], officeCode: "200000", areaCode: "200030" },
  { keywords: ["長野", "須坂", "中野"], officeCode: "200000", areaCode: "200010" },

  { keywords: ["高山", "飛騨", "下呂"], officeCode: "210000", areaCode: "210020" },
  { keywords: ["岐阜", "大垣", "各務原", "多治見", "可児", "美濃"], officeCode: "210000", areaCode: "210010" },

  { keywords: ["浜松", "磐田", "掛川", "袋井", "湖西"], officeCode: "220000", areaCode: "220040" },
  { keywords: ["沼津", "富士市", "富士宮", "御殿場"], officeCode: "220000", areaCode: "220030" },
  { keywords: ["三島", "伊東", "熱海", "下田", "伊豆"], officeCode: "220000", areaCode: "220020" },
  { keywords: ["静岡", "焼津", "藤枝", "島田"], officeCode: "220000", areaCode: "220010" },

  { keywords: ["豊橋", "岡崎", "豊田", "刈谷", "安城", "豊川", "蒲郡", "西尾", "三河"], officeCode: "230000", areaCode: "230020" },
  { keywords: ["名古屋", "一宮", "春日井", "小牧", "瀬戸", "稲沢", "愛知"], officeCode: "230000", areaCode: "230010" },

  { keywords: ["伊勢", "尾鷲", "熊野", "鳥羽", "志摩"], officeCode: "240000", areaCode: "240020" },
  { keywords: ["津市", "四日市", "鈴鹿", "桑名", "松阪", "三重"], officeCode: "240000", areaCode: "240010" },

  { keywords: ["彦根", "長浜", "米原", "高島"], officeCode: "250000", areaCode: "250020" },
  { keywords: ["大津", "草津", "守山", "栗東", "甲賀", "東近江", "近江八幡", "滋賀"], officeCode: "250000", areaCode: "250010" },

  { keywords: ["舞鶴", "福知山", "綾部", "京丹後", "宮津"], officeCode: "260000", areaCode: "260020" },
  { keywords: ["京都", "宇治", "亀岡", "城陽", "長岡京", "向日", "京田辺"], officeCode: "260000", areaCode: "260010" },

  { keywords: ["大阪", "堺", "東大阪", "豊中", "吹田", "高槻", "枚方", "茨木", "八尾", "岸和田", "寝屋川"], officeCode: "270000", areaCode: "270000" },

  { keywords: ["豊岡", "朝来", "養父", "但馬"], officeCode: "280000", areaCode: "280020" },
  { keywords: ["神戸", "姫路", "西宮", "尼崎", "明石", "加古川", "宝塚", "伊丹", "芦屋", "兵庫"], officeCode: "280000", areaCode: "280010" },

  { keywords: ["五條", "十津川", "吉野"], officeCode: "290000", areaCode: "290020" },
  { keywords: ["奈良", "橿原", "生駒", "大和郡山", "天理"], officeCode: "290000", areaCode: "290010" },

  { keywords: ["田辺", "新宮", "白浜"], officeCode: "300000", areaCode: "300020" },
  { keywords: ["和歌山", "橋本", "紀の川", "海南", "岩出"], officeCode: "300000", areaCode: "300010" },

  { keywords: ["米子", "倉吉", "境港"], officeCode: "310000", areaCode: "310020" },
  { keywords: ["鳥取"], officeCode: "310000", areaCode: "310010" },

  { keywords: ["隠岐"], officeCode: "320000", areaCode: "320030" },
  { keywords: ["浜田", "益田", "大田"], officeCode: "320000", areaCode: "320020" },
  { keywords: ["松江", "出雲", "安来", "雲南", "島根"], officeCode: "320000", areaCode: "320010" },

  { keywords: ["津山", "真庭", "美作", "新見"], officeCode: "330000", areaCode: "330020" },
  { keywords: ["岡山", "倉敷", "玉野", "笠岡", "総社"], officeCode: "330000", areaCode: "330010" },

  { keywords: ["三次", "庄原"], officeCode: "340000", areaCode: "340020" },
  { keywords: ["広島", "福山", "呉", "東広島", "尾道", "三原", "廿日市"], officeCode: "340000", areaCode: "340010" },

  { keywords: ["下関", "宇部", "山陽小野田"], officeCode: "350000", areaCode: "350010" },
  { keywords: ["周南", "岩国", "下松", "光市", "柳井"], officeCode: "350000", areaCode: "350030" },
  { keywords: ["萩", "長門"], officeCode: "350000", areaCode: "350040" },
  { keywords: ["山口", "防府"], officeCode: "350000", areaCode: "350020" },

  { keywords: ["阿南", "那賀", "海部"], officeCode: "360000", areaCode: "360020" },
  { keywords: ["徳島", "鳴門", "小松島", "吉野川"], officeCode: "360000", areaCode: "360010" },

  { keywords: ["香川", "高松", "丸亀", "坂出", "観音寺", "さぬき"], officeCode: "370000", areaCode: "370000" },

  { keywords: ["今治", "新居浜", "西条", "四国中央", "東予"], officeCode: "380000", areaCode: "380020" },
  { keywords: ["宇和島", "八幡浜", "大洲", "南予"], officeCode: "380000", areaCode: "380030" },
  { keywords: ["松山", "伊予", "東温", "愛媛", "中予"], officeCode: "380000", areaCode: "380010" },

  { keywords: ["四万十", "宿毛", "土佐清水"], officeCode: "390000", areaCode: "390030" },
  { keywords: ["安芸", "室戸"], officeCode: "390000", areaCode: "390020" },
  { keywords: ["高知", "南国", "土佐"], officeCode: "390000", areaCode: "390010" },

  { keywords: ["北九州", "小倉", "八幡", "行橋", "中間"], officeCode: "400000", areaCode: "400020" },
  { keywords: ["飯塚", "直方", "田川", "筑豊"], officeCode: "400000", areaCode: "400030" },
  { keywords: ["久留米", "大牟田", "八女", "柳川", "筑後"], officeCode: "400000", areaCode: "400040" },
  { keywords: ["福岡", "博多", "春日", "大野城", "宗像", "糸島", "太宰府"], officeCode: "400000", areaCode: "400010" },

  { keywords: ["唐津", "伊万里"], officeCode: "410000", areaCode: "410020" },
  { keywords: ["佐賀", "鳥栖", "武雄", "小城"], officeCode: "410000", areaCode: "410010" },

  { keywords: ["佐世保", "平戸", "松浦"], officeCode: "420000", areaCode: "420020" },
  { keywords: ["壱岐", "対馬"], officeCode: "420000", areaCode: "420030" },
  { keywords: ["五島"], officeCode: "420000", areaCode: "420040" },
  { keywords: ["長崎", "諫早", "大村", "島原"], officeCode: "420000", areaCode: "420010" },

  { keywords: ["阿蘇"], officeCode: "430000", areaCode: "430020" },
  { keywords: ["天草", "水俣", "芦北"], officeCode: "430000", areaCode: "430030" },
  { keywords: ["人吉", "球磨"], officeCode: "430000", areaCode: "430040" },
  { keywords: ["熊本", "八代", "玉名", "合志"], officeCode: "430000", areaCode: "430010" },

  { keywords: ["中津", "宇佐", "豊後高田"], officeCode: "440000", areaCode: "440020" },
  { keywords: ["日田", "玖珠"], officeCode: "440000", areaCode: "440030" },
  { keywords: ["佐伯", "津久見"], officeCode: "440000", areaCode: "440040" },
  { keywords: ["大分", "別府", "臼杵", "由布"], officeCode: "440000", areaCode: "440010" },

  { keywords: ["延岡", "日向"], officeCode: "450000", areaCode: "450020" },
  { keywords: ["都城", "小林", "えびの"], officeCode: "450000", areaCode: "450030" },
  { keywords: ["宮崎", "日南", "串間"], officeCode: "450000", areaCode: "450010" },

  { keywords: ["鹿屋", "志布志", "曽於", "大隅"], officeCode: "460100", areaCode: "460020" },
  { keywords: ["種子島", "屋久島"], officeCode: "460100", areaCode: "460030" },
  { keywords: ["鹿児島", "霧島", "薩摩", "姶良", "指宿", "出水"], officeCode: "460100", areaCode: "460010" },
];

export function inferJmaAreaFromTexts(
  texts: Array<string | null | undefined>
): { officeCode: string; areaCode: string } | null {
  const combined = texts
    .filter((t): t is string => typeof t === "string" && t.trim().length > 0)
    .join(" ");
  if (!combined) return null;

  for (const rule of SPECIFIC_AREA_INFERENCE_RULES) {
    for (const kw of rule.keywords) {
      if (combined.includes(kw)) {
        return {
          officeCode: rule.officeCode,
          areaCode: rule.areaCode,
        };
      }
    }
  }

  return null;
}

interface JmaRawAreaRef {
  code?: unknown;
  name?: unknown;
}

interface JmaRawAreaEntry {
  area?: JmaRawAreaRef;
  weatherCodes?: unknown;
  weathers?: unknown;
  winds?: unknown;
  pops?: unknown;
  temps?: unknown;
  reliabilities?: unknown;
  tempsMin?: unknown;
  tempsMax?: unknown;
}

interface JmaRawTimeSeries {
  timeDefines?: unknown;
  areas?: unknown;
}

interface JmaRawBlock {
  publishingOffice?: unknown;
  reportDatetime?: unknown;
  timeSeries?: unknown;
}

function asStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => (typeof item === "string" ? item : String(item ?? "")));
}

function parseFiniteInt(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "--" || trimmed === "-") return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return null;
  return Math.round(parsed);
}

function normalizeWhitespaceText(raw: string | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/\u3000+/g, " ").replace(/\s+/g, " ").trim();
  return cleaned || null;
}

function pickAreaEntryByCodes(
  areasRaw: unknown,
  candidateCodes: string[],
  fallbackIndex = 0
): { entry: JmaRawAreaEntry | null; index: number } {
  if (!Array.isArray(areasRaw) || areasRaw.length === 0) {
    return { entry: null, index: -1 };
  }
  const areas = areasRaw as JmaRawAreaEntry[];
  for (const code of candidateCodes) {
    if (!code) continue;
    const idx = areas.findIndex(
      (item) => typeof item?.area?.code === "string" && item.area.code.trim() === code
    );
    if (idx >= 0) {
      return { entry: areas[idx], index: idx };
    }
  }
  const safeIdx =
    fallbackIndex >= 0 && fallbackIndex < areas.length ? fallbackIndex : 0;
  return { entry: areas[safeIdx] ?? null, index: safeIdx };
}

function pickTemperatureAreaEntry(
  areasRaw: unknown,
  targetClass10Code: string,
  fallbackIndex: number
): JmaRawAreaEntry | null {
  if (!Array.isArray(areasRaw) || areasRaw.length === 0) return null;
  const amedasCandidates = CLASS10_TO_AMEDAS_CODES[targetClass10Code] || [];
  if (amedasCandidates.length > 0) {
    const areas = areasRaw as JmaRawAreaEntry[];
    for (const amedasCode of amedasCandidates) {
      const hit = areas.find(
        (item) =>
          typeof item?.area?.code === "string" &&
          item.area.code.trim() === amedasCode
      );
      if (hit) return hit;
    }
  }
  return pickAreaEntryByCodes(areasRaw, [], fallbackIndex).entry;
}

export interface ParsedJmaForecastResult {
  officeCode: string;
  areaCode: string;
  areaLabel: string;
  publishingOffice: string | null;
  reportDatetime: string | null;
  days: JmaDailyWeatherItem[];
  daysByDate: Record<string, JmaDailyWeatherItem>;
}

/**
 * 気象庁 forecast JSON（2ブロック配列）を日別サマリー配列へパースする
 * - Block 0: 今日〜明後日（3日間・高解像度天気/風/6時間降水確率/気温）
 * - Block 1: 明日〜7日先（週間予報・天気コード/降水確率/最低・最高気温/信頼度）
 */
export function parseJmaForecastJson(
  rawJson: unknown,
  officeCode: string,
  areaCode?: string | null
): ParsedJmaForecastResult {
  const { office, subArea, areaLabel } = resolveJmaAreaSelection(
    officeCode,
    areaCode
  );
  const targetClass10Code = subArea.code;

  if (!Array.isArray(rawJson) || rawJson.length === 0) {
    return {
      officeCode: office.code,
      areaCode: targetClass10Code,
      areaLabel,
      publishingOffice: null,
      reportDatetime: null,
      days: [],
      daysByDate: {},
    };
  }

  const block0 = (rawJson[0] || {}) as JmaRawBlock;
  const block1 = (rawJson[1] || {}) as JmaRawBlock;

  const publishingOffice =
    typeof block0.publishingOffice === "string" && block0.publishingOffice.trim()
      ? block0.publishingOffice.trim()
      : null;
  const reportDatetime =
    typeof block0.reportDatetime === "string" && block0.reportDatetime.trim()
      ? block0.reportDatetime.trim()
      : null;

  interface PartialDay {
    dateStr: string;
    weatherCodeB0: string | null;
    weatherCodeB1: string | null;
    detailText: string | null;
    windText: string | null;
    popB0Max: number | null;
    popAm: number | null;
    popPm: number | null;
    popB1: number | null;
    tempMaxB0: number | null;
    tempMinB0: number | null;
    tempMaxB1: number | null;
    tempMinB1: number | null;
    reliability: "A" | "B" | "C" | null;
  }

  const dayMap = new Map<string, PartialDay>();
  const ensureDay = (dateStr: string): PartialDay => {
    const existing = dayMap.get(dateStr);
    if (existing) return existing;
    const created: PartialDay = {
      dateStr,
      weatherCodeB0: null,
      weatherCodeB1: null,
      detailText: null,
      windText: null,
      popB0Max: null,
      popAm: null,
      popPm: null,
      popB1: null,
      tempMaxB0: null,
      tempMinB0: null,
      tempMaxB1: null,
      tempMinB1: null,
      reliability: null,
    };
    dayMap.set(dateStr, created);
    return created;
  };

  // ━━ Block 0: 3日間予報 ━━
  const b0Series = Array.isArray(block0.timeSeries)
    ? (block0.timeSeries as JmaRawTimeSeries[])
    : [];

  // ts[0]: 天気・天気コード・風
  const b0Ts0 = b0Series[0];
  let matchedB0Index = 0;
  if (b0Ts0) {
    const times = asStringArray(b0Ts0.timeDefines);
    const picked = pickAreaEntryByCodes(
      b0Ts0.areas,
      [targetClass10Code, office.code],
      0
    );
    if (picked.index >= 0) matchedB0Index = picked.index;
    if (picked.entry) {
      const codes = asStringArray(picked.entry.weatherCodes);
      const weathers = asStringArray(picked.entry.weathers);
      const winds = asStringArray(picked.entry.winds);
      times.forEach((td, i) => {
        const dateStr = td.slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return;
        const d = ensureDay(dateStr);
        if (codes[i]?.trim()) d.weatherCodeB0 = codes[i].trim();
        const dt = normalizeWhitespaceText(weathers[i]);
        if (dt) d.detailText = dt;
        const wt = normalizeWhitespaceText(winds[i]);
        if (wt) d.windText = wt;
      });
    }
  }

  // ts[1]: 6時間ごとの降水確率 (pops)
  const b0Ts1 = b0Series[1];
  if (b0Ts1) {
    const times = asStringArray(b0Ts1.timeDefines);
    const picked = pickAreaEntryByCodes(
      b0Ts1.areas,
      [targetClass10Code, office.code],
      matchedB0Index
    );
    if (picked.entry) {
      const pops = asStringArray(picked.entry.pops);
      times.forEach((td, i) => {
        const dateStr = td.slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return;
        const val = parseFiniteInt(pops[i]);
        if (val === null) return;
        const d = ensureDay(dateStr);
        d.popB0Max = d.popB0Max === null ? val : Math.max(d.popB0Max, val);
        const hour = td.slice(11, 13);
        if (hour === "06") {
          d.popAm = val;
        } else if (hour === "12") {
          d.popPm = val;
        }
      });
    }
  }

  // ts[2]: 朝の最低気温 (T00) / 日中の最高気温 (T09)
  // ※ 11時発表の当日は [T09, T00] の順で当日日中最高気温が2回入るため、
  //    同一日付で T09 が T00 より前のインデックスに存在する場合は T00 を最低気温として採用しない
  const b0Ts2 = b0Series[2];
  if (b0Ts2) {
    const times = asStringArray(b0Ts2.timeDefines);
    const tempArea = pickTemperatureAreaEntry(
      b0Ts2.areas,
      targetClass10Code,
      matchedB0Index
    );
    if (tempArea) {
      const temps = asStringArray(tempArea.temps);
      const perDate = new Map<
        string,
        {
          t00?: { index: number; val: number };
          t09?: { index: number; val: number };
        }
      >();
      times.forEach((td, i) => {
        const dateStr = td.slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return;
        const val = parseFiniteInt(temps[i]);
        if (val === null) return;
        const hour = td.slice(11, 13);
        const rec = perDate.get(dateStr) || {};
        if (hour === "00" && !rec.t00) {
          rec.t00 = { index: i, val };
        } else if (hour === "09" && !rec.t09) {
          rec.t09 = { index: i, val };
        }
        perDate.set(dateStr, rec);
      });

      perDate.forEach((rec, dateStr) => {
        const d = ensureDay(dateStr);
        if (rec.t09) {
          d.tempMaxB0 = rec.t09.val;
        }
        if (rec.t00 && !(rec.t09 && rec.t09.index < rec.t00.index)) {
          d.tempMinB0 = rec.t00.val;
        }
      });
    }
  }

  // ━━ Block 1: 週間予報（7日間） ━━
  const b1Series = Array.isArray(block1.timeSeries)
    ? (block1.timeSeries as JmaRawTimeSeries[])
    : [];
  const weeklyCodeCandidates = [
    targetClass10Code,
    CLASS10_TO_WEEKLY_AREA_CODE[targetClass10Code] || "",
    office.code,
  ];

  // ts[0]: 週間天気コード・降水確率・信頼度
  const b1Ts0 = b1Series[0];
  let matchedB1Index = 0;
  if (b1Ts0) {
    const times = asStringArray(b1Ts0.timeDefines);
    const picked = pickAreaEntryByCodes(b1Ts0.areas, weeklyCodeCandidates, 0);
    if (picked.index >= 0) matchedB1Index = picked.index;
    if (picked.entry) {
      const codes = asStringArray(picked.entry.weatherCodes);
      const pops = asStringArray(picked.entry.pops);
      const rels = asStringArray(picked.entry.reliabilities);
      times.forEach((td, i) => {
        const dateStr = td.slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return;
        const d = ensureDay(dateStr);
        if (codes[i]?.trim()) d.weatherCodeB1 = codes[i].trim();
        const popVal = parseFiniteInt(pops[i]);
        if (popVal !== null) d.popB1 = popVal;
        const rel = rels[i]?.trim();
        if (rel === "A" || rel === "B" || rel === "C") {
          d.reliability = rel;
        }
      });
    }
  }

  // ts[1]: 週間最低・最高気温
  const b1Ts1 = b1Series[1];
  if (b1Ts1) {
    const times = asStringArray(b1Ts1.timeDefines);
    const tempArea = pickTemperatureAreaEntry(
      b1Ts1.areas,
      targetClass10Code,
      matchedB1Index
    );
    if (tempArea) {
      const mins = asStringArray(tempArea.tempsMin);
      const maxs = asStringArray(tempArea.tempsMax);
      times.forEach((td, i) => {
        const dateStr = td.slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return;
        const d = ensureDay(dateStr);
        const minVal = parseFiniteInt(mins[i]);
        const maxVal = parseFiniteInt(maxs[i]);
        if (minVal !== null) d.tempMinB1 = minVal;
        if (maxVal !== null) d.tempMaxB1 = maxVal;
      });
    }
  }

  // 日付昇順でマージ（最大8日分）
  const sortedDates = Array.from(dayMap.keys()).sort().slice(0, 8);
  const days: JmaDailyWeatherItem[] = [];
  const daysByDate: Record<string, JmaDailyWeatherItem> = {};

  for (const dateStr of sortedDates) {
    const rawDay = dayMap.get(dateStr)!;
    const weatherCode = rawDay.weatherCodeB0 || rawDay.weatherCodeB1 || "";
    if (!weatherCode) continue;

    const meta = resolveJmaWeatherCodeMeta(weatherCode);
    const pop = rawDay.popB0Max ?? rawDay.popB1 ?? null;
    const tempMax = rawDay.tempMaxB0 ?? rawDay.tempMaxB1 ?? null;
    const tempMin = rawDay.tempMinB0 ?? rawDay.tempMinB1 ?? null;
    const isRainWarning = meta.isRainy || (pop !== null && pop >= 50);

    const item: JmaDailyWeatherItem = {
      dateStr,
      weatherCode,
      category: meta.category,
      label: meta.label,
      shortLabel: meta.shortLabel,
      detailText: rawDay.detailText,
      windText: rawDay.windText,
      pop,
      popAm: rawDay.popAm,
      popPm: rawDay.popPm,
      tempMax,
      tempMin,
      reliability: rawDay.reliability,
      isRainWarning,
    };

    days.push(item);
    daysByDate[dateStr] = item;
  }

  return {
    officeCode: office.code,
    areaCode: targetClass10Code,
    areaLabel,
    publishingOffice,
    reportDatetime,
    days,
    daysByDate,
  };
}
