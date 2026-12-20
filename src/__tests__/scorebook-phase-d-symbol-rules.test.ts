// filepath: src/__tests__/scorebook-phase-d-symbol-rules.test.ts
import { describe, expect, it } from "vitest";
import { formatTeamSymbolRulesForAiPrompt } from "@/api/liff/scorebook";
import {
  SCOREBOOK_SYMBOL_PRESETS,
  SENIOR_CHART_SCOREBOOK_SYMBOL_RULES,
  STANDARD_SCOREBOOK_SYMBOL_RULES,
  SYMBOL_RULE_FIELD_CONFIGS,
  formatAtBatPlayNotation,
  formatOutOrdinalText,
  sanitizeScorebookSymbolRules,
  summarizeSymbolRulesBadges,
  type ScorebookSymbolRules,
} from "@/lib/liff/scorebook-symbol-rules";
import type { ScorebookV2AtBat } from "@/types/scorebook-v2";

function makeAtBat(
  overrides: Partial<ScorebookV2AtBat> = {}
): ScorebookV2AtBat {
  return {
    id: "ab-d-1",
    isTop: true,
    inning: 1,
    columnIndex: 1,
    battingOrder: 1,
    batterName: "山田太郎",
    batterPlayerId: "p-1",
    pitcherName: "投手A",
    pitcherPlayerId: "pit-a",
    resultCode: "strikeout",
    resultLabel: "空振り三振",
    battedDirection: "",
    pitches: ["strike", "swinging_strike", "swinging_strike"],
    balls: 0,
    strikes: 2,
    runsInPlay: 0,
    outsInPlay: 1,
    endingOuts: 1,
    rbi: 0,
    advances: [],
    confidence: "high",
    ...overrides,
  };
}

describe("Phase D Tier 4: 日本式手書き記号ルールの柔軟なバリエーション対応", () => {
  describe("sanitizeScorebookSymbolRules 後方互換性と新enum検証", () => {
    it("residualMark を含まない旧JSONでもデフォルト cursive_l に補完される", () => {
      const legacyJson: Record<string, unknown> = {
        ...SENIOR_CHART_SCOREBOOK_SYMBOL_RULES,
      };
      delete legacyJson.residualMark;

      const sanitized = sanitizeScorebookSymbolRules(legacyJson);
      expect(sanitized.residualMark).toBe("cursive_l");
      expect(sanitized.outMark).toBe("roman");
      expect(sanitized.strikeout).toBe("k_called_so_swing");
      expect(sanitized.walkHbp).toBe("b_db");
      expect(sanitized.runMark).toBe("earned_filled_unearned_open");
    });

    it("Phase D の新規選択肢がすべてサニタイズ後も維持される", () => {
      const sanitized = sanitizeScorebookSymbolRules({
        ...STANDARD_SCOREBOOK_SYMBOL_RULES,
        outMark: "plain_number",
        strikeout: "so_swing_k_called_reverse",
        walkHbp: "b_d",
        runMark: "diamond_fill",
        residualMark: "kanji_zan",
      });

      expect(sanitized.outMark).toBe("plain_number");
      expect(sanitized.strikeout).toBe("so_swing_k_called_reverse");
      expect(sanitized.walkHbp).toBe("b_d");
      expect(sanitized.runMark).toBe("diamond_fill");
      expect(sanitized.residualMark).toBe("kanji_zan");

      const kanjiSan = sanitizeScorebookSymbolRules({
        ...STANDARD_SCOREBOOK_SYMBOL_RULES,
        strikeout: "kanji_sanshin",
        residualMark: "upper_l",
      });
      expect(kanjiSan.strikeout).toBe("kanji_sanshin");
      expect(kanjiSan.residualMark).toBe("upper_l");

      const noResidual = sanitizeScorebookSymbolRules({
        ...STANDARD_SCOREBOOK_SYMBOL_RULES,
        residualMark: "none",
      });
      expect(noResidual.residualMark).toBe("none");
    });

    it("不正な値は fallback に安全にフォールバックする", () => {
      const sanitized = sanitizeScorebookSymbolRules({
        outMark: "invalid_out",
        strikeout: "invalid_k",
        walkHbp: "invalid_bb",
        runMark: "invalid_run",
        residualMark: "invalid_res",
      });

      expect(sanitized.outMark).toBe(STANDARD_SCOREBOOK_SYMBOL_RULES.outMark);
      expect(sanitized.strikeout).toBe(
        STANDARD_SCOREBOOK_SYMBOL_RULES.strikeout
      );
      expect(sanitized.walkHbp).toBe(STANDARD_SCOREBOOK_SYMBOL_RULES.walkHbp);
      expect(sanitized.runMark).toBe(STANDARD_SCOREBOOK_SYMBOL_RULES.runMark);
      expect(sanitized.residualMark).toBe("cursive_l");
    });

    it("null/undefined 入力時も residualMark が補完される", () => {
      const sanitized = sanitizeScorebookSymbolRules(null);
      expect(sanitized.residualMark).toBe("cursive_l");
    });
  });

  describe("プリセット & 設定UIラベル規約", () => {
    it("全プリセットが sanitizeScorebookSymbolRules に対し冪等である", () => {
      for (const preset of SCOREBOOK_SYMBOL_PRESETS) {
        const sanitized = sanitizeScorebookSymbolRules(preset.rules);
        expect(sanitized.residualMark).toBe(preset.rules.residualMark);
        expect(sanitized.outMark).toBe(preset.rules.outMark);
        expect(sanitized.strikeout).toBe(preset.rules.strikeout);
        expect(sanitized.walkHbp).toBe(preset.rules.walkHbp);
        expect(sanitized.runMark).toBe(preset.rules.runMark);
      }
      expect(STANDARD_SCOREBOOK_SYMBOL_RULES.residualMark).toBe("cursive_l");
      expect(SENIOR_CHART_SCOREBOOK_SYMBOL_RULES.residualMark).toBe(
        "cursive_l"
      );
    });

    it("Phase D 追加オプションに流儀名サフィックスが含まれていない", () => {
      const forbiddenPattern = /（(?:標準|早稲田|慶應|早見表)）/;
      const targetFields = [
        SYMBOL_RULE_FIELD_CONFIGS.outMark.options,
        SYMBOL_RULE_FIELD_CONFIGS.strikeout.options,
        SYMBOL_RULE_FIELD_CONFIGS.walkHbp.options,
        SYMBOL_RULE_FIELD_CONFIGS.runMark.options,
        SYMBOL_RULE_FIELD_CONFIGS.residualMark.options,
      ];
      for (const options of targetFields) {
        for (const opt of options) {
          expect(opt.label).not.toMatch(forbiddenPattern);
          expect(opt.sample).not.toMatch(forbiddenPattern);
        }
      }
    });
  });

  describe("formatOutOrdinalText", () => {
    it("plain_number 指定時は 1 / 2 / 3 を返す", () => {
      const rules: ScorebookSymbolRules = {
        ...STANDARD_SCOREBOOK_SYMBOL_RULES,
        outMark: "plain_number",
      };
      expect(formatOutOrdinalText(1, rules)).toBe("1");
      expect(formatOutOrdinalText(2, rules)).toBe("2");
      expect(formatOutOrdinalText(3, rules)).toBe("3");
    });
  });

  describe("formatAtBatPlayNotation", () => {
    it("strikeout: so_swing_k_called_reverse で空振SO・見逃反転K・振逃を描き分ける", () => {
      const rules: ScorebookSymbolRules = {
        ...STANDARD_SCOREBOOK_SYMBOL_RULES,
        strikeout: "so_swing_k_called_reverse",
      };

      const swinging = formatAtBatPlayNotation(
        makeAtBat({
          resultCode: "strikeout",
          resultLabel: "空振り三振",
          pitches: ["strike", "swinging_strike", "swinging_strike"],
        }),
        rules
      );
      expect(swinging).toMatchObject({ mainText: "SO", decorator: "none" });

      const called = formatAtBatPlayNotation(
        makeAtBat({
          resultCode: "strikeout",
          resultLabel: "見逃し三振",
          pitches: ["strike", "ball", "strike", "strike"],
        }),
        rules
      );
      expect(called).toMatchObject({
        mainText: "K",
        decorator: "reverse_k",
      });

      const dtsSwing = formatAtBatPlayNotation(
        makeAtBat({
          resultCode: "dropped_third_strike",
          resultLabel: "振り逃げ(暴投)",
          battedDirection: "WP",
          pitches: ["strike", "ball", "swinging_strike", "swinging_strike"],
          outsInPlay: 0,
        }),
        rules
      );
      expect(dtsSwing).toMatchObject({
        mainText: "SO",
        subText: "WP",
        decorator: "none",
      });

      const dtsCalledOut = formatAtBatPlayNotation(
        makeAtBat({
          resultCode: "dropped_third_strike_out",
          resultLabel: "見逃し振り逃げアウト",
          battedDirection: "2-3",
          pitches: ["strike", "strike", "strike"],
          outsInPlay: 1,
        }),
        rules
      );
      expect(dtsCalledOut).toMatchObject({
        mainText: "K",
        subText: "2-3",
        decorator: "reverse_k",
      });
    });

    it("strikeout: kanji_sanshin で 三 / 見三 / 振逃 を出力する", () => {
      const rules: ScorebookSymbolRules = {
        ...STANDARD_SCOREBOOK_SYMBOL_RULES,
        strikeout: "kanji_sanshin",
      };

      const swinging = formatAtBatPlayNotation(
        makeAtBat({
          resultCode: "strikeout",
          resultLabel: "空振り三振",
          pitches: ["strike", "swinging_strike", "swinging_strike"],
        }),
        rules
      );
      expect(swinging).toMatchObject({ mainText: "三", decorator: "none" });

      const called = formatAtBatPlayNotation(
        makeAtBat({
          resultCode: "strikeout",
          resultLabel: "見逃し三振",
          pitches: ["strike", "strike", "strike"],
        }),
        rules
      );
      expect(called).toMatchObject({ mainText: "見三", decorator: "none" });

      const dtsSafe = formatAtBatPlayNotation(
        makeAtBat({
          resultCode: "dropped_third_strike",
          resultLabel: "振り逃げ(捕逸)",
          battedDirection: "PB",
          pitches: ["strike", "swinging_strike", "swinging_strike"],
          outsInPlay: 0,
        }),
        rules
      );
      expect(dtsSafe).toMatchObject({
        mainText: "振逃",
        subText: "PB",
        decorator: "none",
      });

      const dtsOut = formatAtBatPlayNotation(
        makeAtBat({
          resultCode: "dropped_third_strike_out",
          resultLabel: "振り逃げアウト",
          battedDirection: "2-3",
          pitches: ["strike", "swinging_strike", "swinging_strike"],
          outsInPlay: 1,
        }),
        rules
      );
      expect(dtsOut).toMatchObject({
        mainText: "振逃",
        subText: "2-3",
        decorator: "none",
      });
    });

    it("walkHbp: b_d で 四球B・敬遠IB・死球D を出力する", () => {
      const rules: ScorebookSymbolRules = {
        ...STANDARD_SCOREBOOK_SYMBOL_RULES,
        walkHbp: "b_d",
      };

      expect(
        formatAtBatPlayNotation(
          makeAtBat({
            resultCode: "walk",
            resultLabel: "四球",
            outsInPlay: 0,
          }),
          rules
        ).mainText
      ).toBe("B");

      expect(
        formatAtBatPlayNotation(
          makeAtBat({
            resultCode: "intentional_walk",
            resultLabel: "敬遠",
            outsInPlay: 0,
          }),
          rules
        ).mainText
      ).toBe("IB");

      expect(
        formatAtBatPlayNotation(
          makeAtBat({
            resultCode: "hit_by_pitch",
            resultLabel: "死球",
            outsInPlay: 0,
          }),
          rules
        ).mainText
      ).toBe("D");
    });
  });

  describe("summarizeSymbolRulesBadges", () => {
    it("新規バリエーション設定時のバッジが正しく生成される", () => {
      const badges = summarizeSymbolRulesBadges({
        ...STANDARD_SCOREBOOK_SYMBOL_RULES,
        outMark: "plain_number",
        strikeout: "so_swing_k_called_reverse",
        walkHbp: "b_d",
        runMark: "diamond_fill",
        residualMark: "upper_l",
      });
      expect(badges).toContain("1/2/3");
      expect(badges).toContain("空振SO・見逃反転K");
      expect(badges).toContain("B / D");
      expect(badges).toContain("自責◆/非自責◇");
      expect(badges).toContain("残塁L");

      const kanjiBadges = summarizeSymbolRulesBadges({
        ...STANDARD_SCOREBOOK_SYMBOL_RULES,
        strikeout: "kanji_sanshin",
        residualMark: "kanji_zan",
      });
      expect(kanjiBadges).toContain("三 / 見三");
      expect(kanjiBadges).toContain("残塁残");

      const noneBadges = summarizeSymbolRulesBadges({
        ...STANDARD_SCOREBOOK_SYMBOL_RULES,
        residualMark: "none",
      });
      expect(noneBadges).toContain("残塁無印");
    });
  });

  describe("formatTeamSymbolRulesForAiPrompt", () => {
    it("Phase D の各記号バリエーションをOCRプロンプトへ正しく反映する", () => {
      const prompt1 = formatTeamSymbolRulesForAiPrompt({
        ...STANDARD_SCOREBOOK_SYMBOL_RULES,
        outMark: "plain_number",
        strikeout: "so_swing_k_called_reverse",
        walkHbp: "b_d",
        runMark: "diamond_fill",
        residualMark: "upper_l",
      });
      expect(prompt1).toContain("シンプル数字『1・2・3』");
      expect(prompt1).toContain("空振り三振＝『SO』、見逃し三振＝左右反転K『ꓘ』");
      expect(prompt1).toContain("四球＝『B』、死球＝『D』、敬遠＝『IB』");
      expect(prompt1).toContain("自責点＝塗りダイヤ『◆』、非自責点＝白ダイヤ『◇』");
      expect(prompt1).toContain("残塁＝中央大文字『L』");

      const prompt2 = formatTeamSymbolRulesForAiPrompt({
        ...STANDARD_SCOREBOOK_SYMBOL_RULES,
        strikeout: "kanji_sanshin",
        residualMark: "kanji_zan",
      });
      expect(prompt2).toContain("空振り三振＝『三』、見逃し三振＝『見三』、振り逃げ＝『振逃』");
      expect(prompt2).toContain("残塁＝中央漢字『残』");

      const prompt3 = formatTeamSymbolRulesForAiPrompt({
        ...STANDARD_SCOREBOOK_SYMBOL_RULES,
        residualMark: "none",
      });
      expect(prompt3).toContain("残塁マーク＝記載なし（無印）");
    });
  });
});
