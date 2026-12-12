// filepath: src/__tests__/jma-weather.test.ts
import { describe, expect, it } from "vitest";
import {
  JMA_WEATHER_OFFICES,
  getJmaForecastPathCode,
  inferJmaAreaFromTexts,
  normalizeTeamWeatherAreaSetting,
  parseJmaForecastJson,
  resolveJmaAreaSelection,
  resolveJmaWeatherCodeMeta,
} from "@/lib/liff/jma-weather";
import { parseTeamScheduleSettingsJson } from "@/api/liff/phase3-team-tools";

describe("jma-weather catalog and helpers", () => {
  it("contains all 58 JMA forecast offices with unique codes and class10 sub-areas", () => {
    expect(JMA_WEATHER_OFFICES).toHaveLength(58);

    const officeCodes = new Set<string>();
    const subAreaCodes = new Set<string>();
    for (const office of JMA_WEATHER_OFFICES) {
      expect(office.code).toMatch(/^\d{6}$/);
      expect(officeCodes.has(office.code)).toBe(false);
      officeCodes.add(office.code);

      expect(office.class10s.length).toBeGreaterThan(0);
      for (const sub of office.class10s) {
        expect(sub.code).toMatch(/^\d{6}$/);
        expect(subAreaCodes.has(sub.code)).toBe(false);
        subAreaCodes.add(sub.code);
      }
    }
  });

  it("maps consolidated JMA path codes for Tokachi and Amami", () => {
    expect(getJmaForecastPathCode("014030")).toBe("014100");
    expect(getJmaForecastPathCode("460040")).toBe("460100");
    expect(getJmaForecastPathCode("130000")).toBe("130000");
    expect(getJmaForecastPathCode("140000")).toBe("140000");
  });

  it("formats natural area labels without duplication", () => {
    expect(resolveJmaAreaSelection("130000", "130010").areaLabel).toBe("東京地方");
    expect(resolveJmaAreaSelection("140000", "140010").areaLabel).toBe("神奈川県 東部");
    expect(resolveJmaAreaSelection("110000", "110030").areaLabel).toBe("埼玉県 秩父地方");
    expect(resolveJmaAreaSelection("270000", "270000").areaLabel).toBe("大阪府");
    expect(resolveJmaAreaSelection("016000", "016010").areaLabel).toBe("石狩地方");
    expect(resolveJmaAreaSelection("460100", "460010").areaLabel).toBe("鹿児島県 薩摩地方");
    expect(resolveJmaAreaSelection("460040", "460040").areaLabel).toBe("奄美地方");
    expect(resolveJmaAreaSelection("471000", "471010").areaLabel).toBe("沖縄 本島中南部");
    expect(resolveJmaAreaSelection("474000", "474010").areaLabel).toBe("石垣島地方");
  });

  it("resolves JMA weather telop codes and unknown fallbacks", () => {
    expect(resolveJmaWeatherCodeMeta("100")).toEqual({
      label: "晴",
      shortLabel: "晴",
      category: "sunny",
      isRainy: false,
    });
    expect(resolveJmaWeatherCodeMeta("201")).toEqual({
      label: "曇時々晴",
      shortLabel: "曇/晴",
      category: "partly_cloudy",
      isRainy: false,
    });
    expect(resolveJmaWeatherCodeMeta("212")).toEqual({
      label: "曇後一時雨",
      shortLabel: "曇→雨",
      category: "rain",
      isRainy: true,
    });
    expect(resolveJmaWeatherCodeMeta("108")).toEqual({
      label: "晴一時雨か雷雨",
      shortLabel: "晴/雷雨",
      category: "thunder",
      isRainy: true,
    });
    expect(resolveJmaWeatherCodeMeta("400")).toEqual({
      label: "雪",
      shortLabel: "雪",
      category: "snow",
      isRainy: true,
    });
    // 未知コードでも先頭桁フォールバックで安全解決
    expect(resolveJmaWeatherCodeMeta("199").category).toBe("sunny");
    expect(resolveJmaWeatherCodeMeta("399")).toMatchObject({
      category: "rain",
      isRainy: true,
    });
    expect(resolveJmaWeatherCodeMeta("999").category).toBe("cloudy");
  });

  it("infers JMA office and sub-area from Japanese team texts", () => {
    expect(inferJmaAreaFromTexts(["神奈川県川崎市", "等々力球場"])).toEqual({
      officeCode: "140000",
      areaCode: "140010",
    });
    expect(inferJmaAreaFromTexts(["神奈川県相模原市南区"])).toEqual({
      officeCode: "140000",
      areaCode: "140020",
    });
    expect(inferJmaAreaFromTexts(["東京都世田谷区宇奈根"])).toEqual({
      officeCode: "130000",
      areaCode: "130010",
    });
    expect(inferJmaAreaFromTexts(["大阪府堺市東区"])).toEqual({
      officeCode: "270000",
      areaCode: "270000",
    });
    expect(inferJmaAreaFromTexts(["北海道札幌市東区"])).toEqual({
      officeCode: "016000",
      areaCode: "016010",
    });
    expect(inferJmaAreaFromTexts(["帯広市川西町"])).toEqual({
      officeCode: "014030",
      areaCode: "014030",
    });
    expect(inferJmaAreaFromTexts(["鹿児島県奄美市名瀬"])).toEqual({
      officeCode: "460040",
      areaCode: "460040",
    });
    expect(inferJmaAreaFromTexts(["沖縄県那覇市奥武山"])).toEqual({
      officeCode: "471000",
      areaCode: "471010",
    });
    expect(inferJmaAreaFromTexts(["レッドソックス", "市民第1球場"])).toBeNull();
  });
});

describe("parseJmaForecastJson", () => {
  it("merges block0 (3-day) and block1 (7-day) into 8 days and handles 11:00 JST duplicate today temp", () => {
    const sampleTokyoJson = [
      {
        publishingOffice: "気象庁",
        reportDatetime: "2026-12-12T11:00:00+09:00",
        timeSeries: [
          {
            timeDefines: [
              "2026-12-12T11:00:00+09:00",
              "2026-12-13T00:00:00+09:00",
              "2026-12-14T00:00:00+09:00",
            ],
            areas: [
              {
                area: { name: "東京地方", code: "130010" },
                weatherCodes: ["201", "212", "203"],
                weathers: [
                  "くもり　時々　晴れ",
                  "くもり　夜遅く　雨",
                  "くもり　時々　雨",
                ],
                winds: ["北東の風", "北の風", "北の風　やや強く"],
              },
            ],
          },
          {
            timeDefines: [
              "2026-12-12T12:00:00+09:00",
              "2026-12-12T18:00:00+09:00",
              "2026-12-13T00:00:00+09:00",
              "2026-12-13T06:00:00+09:00",
              "2026-12-13T12:00:00+09:00",
              "2026-12-13T18:00:00+09:00",
            ],
            areas: [
              {
                area: { name: "東京地方", code: "130010" },
                pops: ["20", "10", "0", "10", "30", "60"],
              },
            ],
          },
          {
            // 11時発表では 2026-12-12 の T09 の後に T00 が同じ 15 で入る
            timeDefines: [
              "2026-12-12T09:00:00+09:00",
              "2026-12-12T00:00:00+09:00",
              "2026-12-13T00:00:00+09:00",
              "2026-12-13T09:00:00+09:00",
            ],
            areas: [
              {
                area: { name: "東京", code: "44132" },
                temps: ["15", "15", "6", "13"],
              },
            ],
          },
        ],
      },
      {
        publishingOffice: "気象庁",
        reportDatetime: "2026-12-12T11:00:00+09:00",
        timeSeries: [
          {
            timeDefines: [
              "2026-12-13T00:00:00+09:00",
              "2026-12-14T00:00:00+09:00",
              "2026-12-15T00:00:00+09:00",
              "2026-12-16T00:00:00+09:00",
              "2026-12-17T00:00:00+09:00",
              "2026-12-18T00:00:00+09:00",
              "2026-12-19T00:00:00+09:00",
            ],
            areas: [
              {
                area: { name: "東京地方", code: "130010" },
                weatherCodes: ["212", "203", "101", "200", "202", "201", "100"],
                pops: ["", "90", "20", "50", "60", "30", "10"],
                reliabilities: ["", "", "A", "B", "B", "B", "A"],
              },
            ],
          },
          {
            timeDefines: [
              "2026-12-13T00:00:00+09:00",
              "2026-12-14T00:00:00+09:00",
              "2026-12-15T00:00:00+09:00",
              "2026-12-16T00:00:00+09:00",
              "2026-12-17T00:00:00+09:00",
              "2026-12-18T00:00:00+09:00",
              "2026-12-19T00:00:00+09:00",
            ],
            areas: [
              {
                area: { name: "東京", code: "44132" },
                tempsMin: ["", "8", "4", "3", "5", "6", "4"],
                tempsMax: ["", "11", "12", "13", "14", "15", "16"],
              },
            ],
          },
        ],
      },
    ];

    const parsed = parseJmaForecastJson(sampleTokyoJson, "130000", "130010");
    expect(parsed.officeCode).toBe("130000");
    expect(parsed.areaCode).toBe("130010");
    expect(parsed.areaLabel).toBe("東京地方");
    expect(parsed.days).toHaveLength(8);

    // 1日目 (12/12): 11時発表の重複最高気温 15 を最低気温に誤採用しないこと
    const day0 = parsed.daysByDate["2026-12-12"];
    expect(day0).toMatchObject({
      weatherCode: "201",
      label: "曇時々晴",
      detailText: "くもり 時々 晴れ",
      pop: 20,
      popAm: null,
      popPm: 20,
      tempMax: 15,
      tempMin: null,
      isRainWarning: false,
    });

    // 2日目 (12/13): 午前/午後 PoP・最低6/最高13・雨天注意
    const day1 = parsed.daysByDate["2026-12-13"];
    expect(day1).toMatchObject({
      weatherCode: "212",
      label: "曇後一時雨",
      pop: 60,
      popAm: 10,
      popPm: 30,
      tempMax: 13,
      tempMin: 6,
      isRainWarning: true,
    });

    // 3日目 (12/14): block0 優先の天気コード + block1 補完の気温/PoP
    const day2 = parsed.daysByDate["2026-12-14"];
    expect(day2).toMatchObject({
      weatherCode: "203",
      pop: 90,
      tempMax: 11,
      tempMin: 8,
      isRainWarning: true,
    });

    // 5日目 (12/16): 曇(200)だが降水確率50%のため雨天注意 true
    const day4 = parsed.daysByDate["2026-12-16"];
    expect(day4).toMatchObject({
      weatherCode: "200",
      pop: 50,
      reliability: "B",
      isRainWarning: true,
    });
  });

  it("resolves consolidated Tokachi (014030), Amami (460040), and Nagano Chubu (200020) sub-areas accurately", () => {
    // 014100.json 内から 014030（十勝）と統合週間エリア 014000 を引き当てる
    const hokkaidoEastJson = [
      {
        publishingOffice: "釧路地方気象台",
        reportDatetime: "2026-12-12T11:00:00+09:00",
        timeSeries: [
          {
            timeDefines: ["2026-12-12T11:00:00+09:00", "2026-12-13T00:00:00+09:00"],
            areas: [
              {
                area: { name: "釧路地方", code: "014020" },
                weatherCodes: ["200", "200"],
              },
              {
                area: { name: "十勝地方", code: "014030" },
                weatherCodes: ["100", "101"],
              },
            ],
          },
          {
            timeDefines: ["2026-12-12T12:00:00+09:00"],
            areas: [
              { area: { name: "釧路地方", code: "014020" }, pops: ["30"] },
              { area: { name: "十勝地方", code: "014030" }, pops: ["0"] },
            ],
          },
          {
            timeDefines: ["2026-12-13T00:00:00+09:00", "2026-12-13T09:00:00+09:00"],
            areas: [
              { area: { name: "釧路", code: "19432" }, temps: ["-8", "0"] },
              { area: { name: "帯広", code: "20432" }, temps: ["-12", "2"] },
            ],
          },
        ],
      },
      {
        publishingOffice: "釧路地方気象台",
        reportDatetime: "2026-12-12T11:00:00+09:00",
        timeSeries: [
          {
            timeDefines: ["2026-12-13T00:00:00+09:00", "2026-12-14T00:00:00+09:00"],
            areas: [
              {
                area: { name: "釧路・根室・十勝地方", code: "014000" },
                weatherCodes: ["101", "100"],
                pops: ["", "10"],
                reliabilities: ["", "A"],
              },
            ],
          },
          {
            timeDefines: ["2026-12-13T00:00:00+09:00", "2026-12-14T00:00:00+09:00"],
            areas: [
              {
                area: { name: "釧路", code: "19432" },
                tempsMin: ["", "-9"],
                tempsMax: ["", "1"],
              },
            ],
          },
        ],
      },
    ];

    const tokachi = parseJmaForecastJson(hokkaidoEastJson, "014030", "014030");
    expect(tokachi.areaLabel).toBe("十勝地方");
    expect(tokachi.daysByDate["2026-12-12"]).toMatchObject({
      weatherCode: "100",
      pop: 0,
    });
    expect(tokachi.daysByDate["2026-12-13"]).toMatchObject({
      weatherCode: "101",
      tempMin: -12,
      tempMax: 2,
    });
    expect(tokachi.daysByDate["2026-12-14"]).toMatchObject({
      weatherCode: "100",
      pop: 10,
      tempMin: -9,
      tempMax: 1,
    });

    // 460100.json 内で 460040（奄美）が b0.ts2 の配列位置(鹿屋)ではなく AMeDAS 88837（名瀬）と正しく紐付くこと
    const kagoshimaJson = [
      {
        publishingOffice: "鹿児島地方気象台",
        reportDatetime: "2026-12-12T11:00:00+09:00",
        timeSeries: [
          {
            timeDefines: ["2026-12-13T00:00:00+09:00"],
            areas: [
              { area: { name: "薩摩地方", code: "460010" }, weatherCodes: ["200"] },
              { area: { name: "大隅地方", code: "460020" }, weatherCodes: ["200"] },
              { area: { name: "種子島・屋久島地方", code: "460030" }, weatherCodes: ["300"] },
              { area: { name: "奄美地方", code: "460040" }, weatherCodes: ["100"] },
            ],
          },
          {
            timeDefines: ["2026-12-13T12:00:00+09:00"],
            areas: [
              { area: { name: "薩摩地方", code: "460010" }, pops: ["40"] },
              { area: { name: "大隅地方", code: "460020" }, pops: ["40"] },
              { area: { name: "種子島・屋久島地方", code: "460030" }, pops: ["70"] },
              { area: { name: "奄美地方", code: "460040" }, pops: ["10"] },
            ],
          },
          {
            timeDefines: ["2026-12-13T00:00:00+09:00", "2026-12-13T09:00:00+09:00"],
            areas: [
              { area: { name: "鹿児島", code: "88317" }, temps: ["11", "19"] },
              { area: { name: "阿久根", code: "88061" }, temps: ["10", "18"] },
              { area: { name: "枕崎", code: "88466" }, temps: ["12", "19"] },
              { area: { name: "鹿屋", code: "88442" }, temps: ["9", "18"] },
              { area: { name: "種子島", code: "88612" }, temps: ["14", "20"] },
              { area: { name: "名瀬", code: "88837" }, temps: ["17", "23"] },
            ],
          },
        ],
      },
      {
        publishingOffice: "鹿児島地方気象台",
        reportDatetime: "2026-12-12T11:00:00+09:00",
        timeSeries: [
          {
            timeDefines: ["2026-12-13T00:00:00+09:00", "2026-12-14T00:00:00+09:00"],
            areas: [
              {
                area: { name: "鹿児島県（奄美地方除く）", code: "460100" },
                weatherCodes: ["200", "300"],
                pops: ["", "80"],
                reliabilities: ["", "A"],
              },
              {
                area: { name: "奄美地方", code: "460040" },
                weatherCodes: ["100", "101"],
                pops: ["", "20"],
                reliabilities: ["", "A"],
              },
            ],
          },
          {
            timeDefines: ["2026-12-13T00:00:00+09:00", "2026-12-14T00:00:00+09:00"],
            areas: [
              { area: { name: "鹿児島", code: "88317" }, tempsMin: ["", "12"], tempsMax: ["", "19"] },
              { area: { name: "名瀬", code: "88837" }, tempsMin: ["", "18"], tempsMax: ["", "24"] },
            ],
          },
        ],
      },
    ];

    const amami = parseJmaForecastJson(kagoshimaJson, "460040", "460040");
    expect(amami.daysByDate["2026-12-13"]).toMatchObject({
      weatherCode: "100",
      pop: 10,
      tempMin: 17,
      tempMax: 23,
    });
    expect(amami.daysByDate["2026-12-14"]).toMatchObject({
      weatherCode: "101",
      pop: 20,
      tempMin: 18,
      tempMax: 24,
    });

    // 長野県中部 (200020) -> 統合週間エリア 200100 + 48361（松本）
    const naganoJson = [
      {
        publishingOffice: "長野地方気象台",
        reportDatetime: "2026-12-12T11:00:00+09:00",
        timeSeries: [
          {
            timeDefines: ["2026-12-13T00:00:00+09:00"],
            areas: [
              { area: { name: "北部", code: "200010" }, weatherCodes: ["400"] },
              { area: { name: "中部", code: "200020" }, weatherCodes: ["101"] },
              { area: { name: "南部", code: "200030" }, weatherCodes: ["100"] },
            ],
          },
          {
            timeDefines: ["2026-12-13T12:00:00+09:00"],
            areas: [
              { area: { name: "北部", code: "200010" }, pops: ["60"] },
              { area: { name: "中部", code: "200020" }, pops: ["20"] },
              { area: { name: "南部", code: "200030" }, pops: ["10"] },
            ],
          },
          {
            timeDefines: ["2026-12-13T00:00:00+09:00", "2026-12-13T09:00:00+09:00"],
            areas: [
              { area: { name: "長野", code: "48156" }, temps: ["-2", "5"] },
              { area: { name: "松本", code: "48361" }, temps: ["-3", "7"] },
            ],
          },
        ],
      },
      {
        publishingOffice: "長野地方気象台",
        reportDatetime: "2026-12-12T11:00:00+09:00",
        timeSeries: [
          {
            timeDefines: ["2026-12-13T00:00:00+09:00", "2026-12-14T00:00:00+09:00"],
            areas: [
              {
                area: { name: "北部", code: "200010" },
                weatherCodes: ["400", "400"],
                pops: ["", "70"],
                reliabilities: ["", "B"],
              },
              {
                area: { name: "中部・南部", code: "200100" },
                weatherCodes: ["101", "100"],
                pops: ["", "10"],
                reliabilities: ["", "A"],
              },
            ],
          },
          {
            timeDefines: ["2026-12-13T00:00:00+09:00", "2026-12-14T00:00:00+09:00"],
            areas: [
              { area: { name: "長野", code: "48156" }, tempsMin: ["", "-4"], tempsMax: ["", "4"] },
              { area: { name: "松本", code: "48361" }, tempsMin: ["", "-5"], tempsMax: ["", "8"] },
            ],
          },
        ],
      },
    ];

    const naganoChubu = parseJmaForecastJson(naganoJson, "200000", "200020");
    expect(naganoChubu.daysByDate["2026-12-13"]).toMatchObject({
      weatherCode: "101",
      tempMin: -3,
      tempMax: 7,
    });
    expect(naganoChubu.daysByDate["2026-12-14"]).toMatchObject({
      weatherCode: "100",
      pop: 10,
      tempMin: -5,
      tempMax: 8,
    });
  });
});

describe("scheduleSettings weatherArea normalization", () => {
  it("validates and preserves weatherArea in parseTeamScheduleSettingsJson", () => {
    expect(
      normalizeTeamWeatherAreaSetting({
        enabled: true,
        officeCode: "999999",
      })
    ).toBeNull();

    const parsed = parseTeamScheduleSettingsJson({
      targetGroups: ["全体", "Aチーム"],
      dutyGroups: ["1班", "2班"],
      useDutyGroups: true,
      weatherArea: {
        enabled: false,
        officeCode: "140000",
        areaCode: "140010",
      },
    });

    expect(parsed.weatherArea).toEqual({
      enabled: false,
      officeCode: "140000",
      areaCode: "140010",
    });
    expect(parsed.targetGroups).toEqual(["全体", "Aチーム"]);
    expect(parsed.dutyGroups).toEqual(["1班", "2班"]);
    expect(parsed.useDutyGroups).toBe(true);
  });
});
