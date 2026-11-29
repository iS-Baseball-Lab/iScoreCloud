// filepath: src/__tests__/line-text-share.test.ts
import { describe, expect, it } from "vitest";
import {
  applyUrlToggleToEditedText,
  composeTextWithOptionalUrl,
} from "@/components/liff/LineTextShareModal";

describe("LineTextShareModal text/URL helpers", () => {
  const sampleUrl = "https://liff.line.me/2000000000-abcdef/schedule?teamId=team-1";
  const prefix = "📲 予定確認・出欠登録はこちら:";

  it("composes base text with optional URL without duplicating existing URLs", () => {
    expect(
      composeTextWithOptionalUrl("明日の練習連絡です", sampleUrl, prefix, false)
    ).toBe("明日の練習連絡です");

    expect(
      composeTextWithOptionalUrl("明日の練習連絡です", sampleUrl, prefix, true)
    ).toBe(`明日の練習連絡です\n\n${prefix}\n${sampleUrl}`);

    const alreadyIncluded = `明日の練習連絡です\n${sampleUrl}`;
    expect(
      composeTextWithOptionalUrl(alreadyIncluded, sampleUrl, prefix, true)
    ).toBe(alreadyIncluded);
  });

  it("preserves manual user edits when toggling URL block on and off", () => {
    const edited = "お疲れ様です！\n明日は雨天のため体育館に変更です。";
    const withUrl = applyUrlToggleToEditedText(edited, sampleUrl, prefix, true);
    expect(withUrl).toBe(`${edited}\n\n${prefix}\n${sampleUrl}`);

    const withoutUrl = applyUrlToggleToEditedText(
      withUrl,
      sampleUrl,
      prefix,
      false
    );
    expect(withoutUrl).toBe(edited);
  });
});
