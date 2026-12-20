// filepath: src/components/liff/TeamSymbolRulesSettingsSection.tsx
"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  CircleDot,
  Diamond,
  FileSpreadsheet,
  LayoutGrid,
  Loader2,
  NotebookPen,
  Printer,
  Sparkles,
  Swords,
  Trophy,
  Wand2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  fetchLiffJsonSWR,
  invalidateLiffApiCache,
  normalizeClientFetchErrorMessage,
  peekLiffApiCache,
} from "@/lib/liff/api-cache";
import { cn } from "@/lib/utils";
import {
  DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES,
  SCOREBOOK_SYMBOL_PRESETS,
  SYMBOL_RULE_FIELD_CONFIGS,
  loadCachedTeamSymbolRules,
  sanitizeScorebookSymbolRules,
  saveCachedTeamSymbolRules,
  type ScorebookSymbolRules,
} from "@/lib/liff/scorebook-symbol-rules";
import { saveTeamScoreNameDisplayMode } from "@/lib/liff/score-settings";
import { ScorebookSymbolSamplePreview } from "@/components/liff/DigitalScorebookSheet";
import { ScorebookRuleOptionMiniPreview } from "@/components/liff/ScorebookRuleOptionMiniPreview";

interface SaveSymbolRulesApiResponse {
  success: boolean;
  scorebookSymbolRules?: ScorebookSymbolRules | null;
  error?: string;
}

interface ExtractSymbolRulesApiResponse {
  success: boolean;
  scorebookSymbolRules?: ScorebookSymbolRules;
  summary?: string;
  error?: string;
}

interface SymbolRulesContextApiResponse {
  success: boolean;
  team?: {
    id: string;
    scorebookSymbolRules?: ScorebookSymbolRules | null;
  } | null;
}

export interface TeamSymbolRulesSettingsSectionProps {
  teamId: string;
  teamName: string;
  isDemo?: boolean;
  canEdit?: boolean;
  canExtractAi?: boolean;
  savedLegendUrl: string | null;
  initialCloudRules: ScorebookSymbolRules | null;
  isLoadingTeam: boolean;
  onRulesChange?: (rules: ScorebookSymbolRules) => void;
  onOpenChartGenerator?: () => void;
}

export function TeamSymbolRulesSettingsSection({
  teamId,
  teamName,
  isDemo = false,
  canEdit = true,
  canExtractAi = true,
  savedLegendUrl,
  initialCloudRules,
  isLoadingTeam,
  onRulesChange,
  onOpenChartGenerator,
}: TeamSymbolRulesSettingsSectionProps) {
  const effectiveTeamKey = isDemo ? "demo-team" : (teamId || "").trim();

  const initialSwrRules = React.useMemo(() => {
    if (initialCloudRules) {
      return sanitizeScorebookSymbolRules(
        initialCloudRules,
        DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES
      );
    }
    if (typeof window !== "undefined" && effectiveTeamKey) {
      const swrHit = peekLiffApiCache<SymbolRulesContextApiResponse>(
        `/api/liff/scorebook/context?teamId=${encodeURIComponent(effectiveTeamKey)}`
      );
      if (swrHit?.success && swrHit.team?.scorebookSymbolRules) {
        return sanitizeScorebookSymbolRules(
          swrHit.team.scorebookSymbolRules,
          DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES
        );
      }
    }
    return loadCachedTeamSymbolRules(effectiveTeamKey);
  }, [effectiveTeamKey, initialCloudRules]);

  const [rules, setRules] = useState<ScorebookSymbolRules>(
    () => initialSwrRules ?? DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES
  );
  const [isSaving, setIsSaving] = useState(false);
  const [isExtractingAi, setIsExtractingAi] = useState(false);
  const [lastAiSummary, setLastAiSummary] = useState<string | null>(null);
  const [hasSavedCloud, setHasSavedCloud] = useState<boolean>(() =>
    Boolean(initialSwrRules)
  );

  useEffect(() => {
    setLastAiSummary(null);
  }, [effectiveTeamKey]);

  useEffect(() => {
    if (isLoadingTeam) {
      const swrHit = effectiveTeamKey
        ? peekLiffApiCache<SymbolRulesContextApiResponse>(
            `/api/liff/scorebook/context?teamId=${encodeURIComponent(effectiveTeamKey)}`
          )
        : null;
      const fromSwr =
        swrHit?.success && swrHit.team?.scorebookSymbolRules
          ? sanitizeScorebookSymbolRules(
              swrHit.team.scorebookSymbolRules,
              DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES
            )
          : null;
      const cached = fromSwr ?? loadCachedTeamSymbolRules(effectiveTeamKey);
      const next = cached ?? DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES;
      setRules(next);
      setHasSavedCloud(Boolean(cached));
      onRulesChange?.(next);
      return;
    }

    if (initialCloudRules) {
      const sanitized = sanitizeScorebookSymbolRules(
        initialCloudRules,
        DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES
      );
      setRules(sanitized);
      setHasSavedCloud(true);
      saveCachedTeamSymbolRules(sanitized, effectiveTeamKey);
      saveTeamScoreNameDisplayMode(
        effectiveTeamKey,
        sanitized.scoreTeamNameMode ?? "organization"
      );
      onRulesChange?.(sanitized);
      return;
    }

    if (isDemo || !effectiveTeamKey) {
      const demoCached = loadCachedTeamSymbolRules("demo-team");
      const next = demoCached ?? DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES;
      setRules(next);
      setHasSavedCloud(Boolean(demoCached));
      onRulesChange?.(next);
      return;
    }

    let cancelled = false;
    const contextUrl = `/api/liff/scorebook/context?teamId=${encodeURIComponent(effectiveTeamKey)}`;
    const cachedSwr = peekLiffApiCache<SymbolRulesContextApiResponse>(contextUrl);
    if (cachedSwr?.success && cachedSwr.team?.scorebookSymbolRules) {
      const sanitized = sanitizeScorebookSymbolRules(
        cachedSwr.team.scorebookSymbolRules,
        DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES
      );
      setRules(sanitized);
      setHasSavedCloud(true);
      saveCachedTeamSymbolRules(sanitized, effectiveTeamKey);
      saveTeamScoreNameDisplayMode(
        effectiveTeamKey,
        sanitized.scoreTeamNameMode ?? "organization"
      );
      onRulesChange?.(sanitized);
    } else {
      // 切替先チームにまだクラウド保存ルールがない場合は、前チームの値・補足メモを残さず初期値へ完全リセット
      setRules(DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES);
      setHasSavedCloud(false);
      saveCachedTeamSymbolRules(null, effectiveTeamKey);
      saveTeamScoreNameDisplayMode(effectiveTeamKey, "organization");
      onRulesChange?.(DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES);
    }

    void fetchLiffJsonSWR<SymbolRulesContextApiResponse>(contextUrl, {
      onRevalidate: (fresh) => {
        if (cancelled || !fresh?.success || !fresh.team?.scorebookSymbolRules) {
          return;
        }
        const sanitized = sanitizeScorebookSymbolRules(
          fresh.team.scorebookSymbolRules,
          DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES
        );
        setRules(sanitized);
        setHasSavedCloud(true);
        saveCachedTeamSymbolRules(sanitized, effectiveTeamKey);
        saveTeamScoreNameDisplayMode(
          effectiveTeamKey,
          sanitized.scoreTeamNameMode ?? "organization"
        );
        onRulesChange?.(sanitized);
      },
    }).catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [effectiveTeamKey, initialCloudRules, isDemo, isLoadingTeam, onRulesChange]);

  const persistRules = useCallback(
    async (
      nextRules: ScorebookSymbolRules,
      toastLabel?: string
    ): Promise<void> => {
      if (!canEdit) return;
      const sanitized = sanitizeScorebookSymbolRules(
        nextRules,
        DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES
      );
      setRules(sanitized);
      saveCachedTeamSymbolRules(sanitized, effectiveTeamKey);
      saveTeamScoreNameDisplayMode(
        effectiveTeamKey,
        sanitized.scoreTeamNameMode ?? "organization"
      );
      onRulesChange?.(sanitized);

      if (isDemo || !teamId) {
        setHasSavedCloud(true);
        if (toastLabel) {
          toast.success(`${toastLabel}を反映しました`);
        }
        return;
      }

      setIsSaving(true);
      try {
        const res = await fetch("/api/liff/scorebook/symbol-rules", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            teamId,
            rules: sanitized,
          }),
        });
        const json = (await res.json()) as SaveSymbolRulesApiResponse;
        if (!res.ok || !json.success) {
          throw new Error(json.error || "チーム記号ルールの保存に失敗しました");
        }
        invalidateLiffApiCache();
        setHasSavedCloud(true);
        if (toastLabel) {
          toast.success(`${toastLabel}をチーム共通ルールとして保存しました`);
        }
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : "保存中にエラーが発生しました";
        toast.error(msg);
      } finally {
        setIsSaving(false);
      }
    },
    [canEdit, effectiveTeamKey, isDemo, teamId, onRulesChange]
  );

  const handleFieldSelect = <K extends keyof ScorebookSymbolRules>(
    key: K,
    val: ScorebookSymbolRules[K],
    label: string
  ) => {
    if (!canEdit) return;
    const next: ScorebookSymbolRules = {
      ...rules,
      [key]: val,
    };
    void persistRules(next, label);
  };

  const handleApplyPreset = (presetLabel: string, presetRules: ScorebookSymbolRules) => {
    if (!canEdit) return;
    void persistRules(
      {
        ...presetRules,
        scoreTeamNameMode: rules.scoreTeamNameMode ?? "organization",
        practiceMatchLabel: rules.practiceMatchLabel,
        customNote: rules.customNote || "",
      },
      `プリセット「${presetLabel}」`
    );
  };

  const handleExtractFromLegendWithAi = async () => {
    if (!canExtractAi) return;
    if (!savedLegendUrl) {
      toast.error("先に上の「スコア記号早見表」画像を登録してください");
      return;
    }

    setIsExtractingAi(true);
    setLastAiSummary(null);
    try {
      const res = await fetch("/api/liff/scorebook/extract-symbol-rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamId,
          saveToTeam: true,
        }),
      });
      const json = (await res.json()) as ExtractSymbolRulesApiResponse;
      if (!res.ok || !json.success || !json.scorebookSymbolRules) {
        throw new Error(
          json.error || "早見表からの記号ルール読取に失敗しました"
        );
      }

      const sanitizedAi = sanitizeScorebookSymbolRules(
        json.scorebookSymbolRules,
        {
          ...DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES,
          scoreTeamNameMode: rules.scoreTeamNameMode ?? "organization",
          practiceMatchLabel: rules.practiceMatchLabel,
        }
      );
      setRules(sanitizedAi);
      setHasSavedCloud(true);
      saveCachedTeamSymbolRules(sanitizedAi, effectiveTeamKey);
      saveTeamScoreNameDisplayMode(
        effectiveTeamKey,
        sanitizedAi.scoreTeamNameMode ?? "organization"
      );
      invalidateLiffApiCache();
      onRulesChange?.(sanitizedAi);
      if (json.summary) {
        setLastAiSummary(json.summary);
      }
      toast.success("早見表画像からチーム記号ルールを自動設定しました！");
    } catch (err) {
      toast.error(
        normalizeClientFetchErrorMessage(
          err,
          "AI自動読取に失敗しました。手動で選択してください。"
        )
      );
    } finally {
      setIsExtractingAi(false);
    }
  };

  type RuleFieldKey = Exclude<
    keyof ScorebookSymbolRules,
    "customNote" | "scoreTeamNameMode" | "practiceMatchLabel"
  >;

  interface RuleFieldSectionItem {
    itemNo: string;
    key: RuleFieldKey;
    title: string;
    options: ReadonlyArray<{ value: string; label: string; sample: string }>;
  }

  interface RuleCategoryGroup {
    id: string;
    stepLabel: string;
    title: string;
    subtitle: string;
    rangeLabel: string;
    accentBorderClass: string;
    icon: React.ReactNode;
    items: RuleFieldSectionItem[];
  }

  const categoryGroups: RuleCategoryGroup[] = [
    {
      id: "sheet-lineup",
      stepLabel: "カテゴリ 1",
      title: "シート罫線・メンバー欄・選手交代",
      subtitle: "マス目の基本デザイン、打順欄の並び、代打・代走の波線ルール",
      rangeLabel: "01〜04",
      accentBorderClass: "border-l-blue-400",
      icon: <LayoutGrid className="w-4 h-4 text-blue-300 shrink-0" />,
      items: [
        {
          itemNo: "01",
          key: "cellStyle",
          title: SYMBOL_RULE_FIELD_CONFIGS.cellStyle.title,
          options: SYMBOL_RULE_FIELD_CONFIGS.cellStyle.options,
        },
        {
          itemNo: "02",
          key: "lineupStyle",
          title: SYMBOL_RULE_FIELD_CONFIGS.lineupStyle.title,
          options: SYMBOL_RULE_FIELD_CONFIGS.lineupStyle.options,
        },
        {
          itemNo: "03",
          key: "positionLabel",
          title: SYMBOL_RULE_FIELD_CONFIGS.positionLabel.title,
          options: SYMBOL_RULE_FIELD_CONFIGS.positionLabel.options,
        },
        {
          itemNo: "04",
          key: "pinchHitterMark",
          title: SYMBOL_RULE_FIELD_CONFIGS.pinchHitterMark.title,
          options: SYMBOL_RULE_FIELD_CONFIGS.pinchHitterMark.options,
        },
      ],
    },
    {
      id: "bso-pitch",
      stepLabel: "カテゴリ 2",
      title: "配球・カウント・牽制（左BSO欄）",
      subtitle: "1球ごとのストライク・ボール・バント球・牽制記号・決定球の省略表示",
      rangeLabel: "05〜08",
      accentBorderClass: "border-l-teal-400",
      icon: <CircleDot className="w-4 h-4 text-teal-300 shrink-0" />,
      items: [
        {
          itemNo: "05",
          key: "pitchMark",
          title: SYMBOL_RULE_FIELD_CONFIGS.pitchMark.title,
          options: SYMBOL_RULE_FIELD_CONFIGS.pitchMark.options,
        },
        {
          itemNo: "06",
          key: "buntPitchMark",
          title: SYMBOL_RULE_FIELD_CONFIGS.buntPitchMark.title,
          options: SYMBOL_RULE_FIELD_CONFIGS.buntPitchMark.options,
        },
        {
          itemNo: "07",
          key: "pickoffMark",
          title: SYMBOL_RULE_FIELD_CONFIGS.pickoffMark.title,
          options: SYMBOL_RULE_FIELD_CONFIGS.pickoffMark.options,
        },
        {
          itemNo: "08",
          key: "finalPitchBso",
          title: SYMBOL_RULE_FIELD_CONFIGS.finalPitchBso.title,
          options: SYMBOL_RULE_FIELD_CONFIGS.finalPitchBso.options,
        },
      ],
    },
    {
      id: "batting-result",
      stepLabel: "カテゴリ 3",
      title: "打撃結果・三振・四死球（マス右下・安打線）",
      subtitle: "三振・四死球・飛球/ゴロ・犠打/犠飛・併殺打・安打赤線",
      rangeLabel: "09〜14",
      accentBorderClass: "border-l-amber-400",
      icon: <Swords className="w-4 h-4 text-amber-300 shrink-0" />,
      items: [
        {
          itemNo: "09",
          key: "strikeout",
          title: SYMBOL_RULE_FIELD_CONFIGS.strikeout.title,
          options: SYMBOL_RULE_FIELD_CONFIGS.strikeout.options,
        },
        {
          itemNo: "10",
          key: "walkHbp",
          title: SYMBOL_RULE_FIELD_CONFIGS.walkHbp.title,
          options: SYMBOL_RULE_FIELD_CONFIGS.walkHbp.options,
        },
        {
          itemNo: "11",
          key: "flyLiner",
          title: SYMBOL_RULE_FIELD_CONFIGS.flyLiner.title,
          options: SYMBOL_RULE_FIELD_CONFIGS.flyLiner.options,
        },
        {
          itemNo: "12",
          key: "buntMark",
          title: SYMBOL_RULE_FIELD_CONFIGS.buntMark.title,
          options: SYMBOL_RULE_FIELD_CONFIGS.buntMark.options,
        },
        {
          itemNo: "13",
          key: "doublePlayMark",
          title: SYMBOL_RULE_FIELD_CONFIGS.doublePlayMark.title,
          options: SYMBOL_RULE_FIELD_CONFIGS.doublePlayMark.options,
        },
        {
          itemNo: "14",
          key: "hitLine",
          title: SYMBOL_RULE_FIELD_CONFIGS.hitLine.title,
          options: SYMBOL_RULE_FIELD_CONFIGS.hitLine.options,
        },
      ],
    },
    {
      id: "runner-advance",
      stepLabel: "カテゴリ 4",
      title: "進塁・走塁アウト・失策略号（ダイヤ外周）",
      subtitle: "進塁線・通過矢印・ストップ線・封殺記号・失策/野選/盗塁の略号",
      rangeLabel: "15〜19",
      accentBorderClass: "border-l-emerald-400",
      icon: <Diamond className="w-4 h-4 text-emerald-300 shrink-0" />,
      items: [
        {
          itemNo: "15",
          key: "runnerLine",
          title: SYMBOL_RULE_FIELD_CONFIGS.runnerLine.title,
          options: SYMBOL_RULE_FIELD_CONFIGS.runnerLine.options,
        },
        {
          itemNo: "16",
          key: "passThroughMark",
          title: SYMBOL_RULE_FIELD_CONFIGS.passThroughMark.title,
          options: SYMBOL_RULE_FIELD_CONFIGS.passThroughMark.options,
        },
        {
          itemNo: "17",
          key: "runnerOutLine",
          title: SYMBOL_RULE_FIELD_CONFIGS.runnerOutLine.title,
          options: SYMBOL_RULE_FIELD_CONFIGS.runnerOutLine.options,
        },
        {
          itemNo: "18",
          key: "forceOutMark",
          title: SYMBOL_RULE_FIELD_CONFIGS.forceOutMark.title,
          options: SYMBOL_RULE_FIELD_CONFIGS.forceOutMark.options,
        },
        {
          itemNo: "19",
          key: "advanceError",
          title: SYMBOL_RULE_FIELD_CONFIGS.advanceError.title,
          options: SYMBOL_RULE_FIELD_CONFIGS.advanceError.options,
        },
      ],
    },
    {
      id: "center-score-out",
      stepLabel: "カテゴリ 5",
      title: "アウト・得点・残塁・打点・イニング終了",
      subtitle:
        "アウトカウント数字、自責点/非自責点マーク、残塁マーク、生還・進塁時の打順番号((1)/①)、打点ドット、3アウトチェンジ区切り線",
      rangeLabel: "20〜25",
      accentBorderClass: "border-l-rose-400",
      icon: <Trophy className="w-4 h-4 text-rose-300 shrink-0" />,
      items: [
        {
          itemNo: "20",
          key: "outMark",
          title: SYMBOL_RULE_FIELD_CONFIGS.outMark.title,
          options: SYMBOL_RULE_FIELD_CONFIGS.outMark.options,
        },
        {
          itemNo: "21",
          key: "runMark",
          title: SYMBOL_RULE_FIELD_CONFIGS.runMark.title,
          options: SYMBOL_RULE_FIELD_CONFIGS.runMark.options,
        },
        {
          itemNo: "22",
          key: "residualMark",
          title: SYMBOL_RULE_FIELD_CONFIGS.residualMark.title,
          options: SYMBOL_RULE_FIELD_CONFIGS.residualMark.options,
        },
        {
          itemNo: "23",
          key: "drivingOrderMark",
          title: SYMBOL_RULE_FIELD_CONFIGS.drivingOrderMark.title,
          options: SYMBOL_RULE_FIELD_CONFIGS.drivingOrderMark.options,
        },
        {
          itemNo: "24",
          key: "rbiMark",
          title: SYMBOL_RULE_FIELD_CONFIGS.rbiMark.title,
          options: SYMBOL_RULE_FIELD_CONFIGS.rbiMark.options,
        },
        {
          itemNo: "25",
          key: "inningEndMark",
          title: SYMBOL_RULE_FIELD_CONFIGS.inningEndMark.title,
          options: SYMBOL_RULE_FIELD_CONFIGS.inningEndMark.options,
        },
      ],
    },
  ];

  return (
    <section
      id="symbol-rules"
      className="scroll-mt-16 rounded-2xl border border-border bg-card shadow-xs overflow-hidden"
    >
      {/* ヘッダー */}
      <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-primary px-4 py-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-7 h-7 rounded-xl bg-primary/20 text-blue-300 border border-primary/40 flex items-center justify-center shrink-0">
            <FileSpreadsheet className="w-4 h-4" />
          </span>
          <h2 className="text-sm font-black text-white truncate">
            チーム記号ルール（清書シート表示用）
          </h2>
        </div>

        {!canEdit ? (
          <span className="px-2.5 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-slate-700 text-[10px] font-black shrink-0">
            閲覧専用
          </span>
        ) : isSaving ? (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-primary/20 text-blue-300 border border-primary/40 text-[10px] font-black shrink-0">
            <Loader2 className="w-3 h-3 animate-spin" />
            保存中...
          </span>
        ) : hasSavedCloud ? (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 text-[10px] font-black shrink-0">
            <CheckCircle2 className="w-3 h-3" />
            チーム保存済
          </span>
        ) : (
          <span className="px-2.5 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-slate-700 text-[10px] font-bold shrink-0">
            カスタム可能
          </span>
        )}
      </div>

      <div className="p-4 space-y-4">
        <p className="text-[11px] font-bold text-muted-foreground leading-relaxed">
          ここで設定した
          <strong className="text-foreground font-black">
            マス目や記号ルールが試合情報ページのスコアブック（清書シート）にそのまま反映
          </strong>
          されます。設定内容は
          {teamName ? ` ${teamName} ` : "チーム"}全員に共有されます。
        </p>

        {/* リアルタイム4マス記号プレビュー */}
        <div className="space-y-2 rounded-2xl bg-muted/35 border border-border p-2.5">
          <div className="flex items-center justify-between px-0.5">
            <span className="text-[11px] font-black text-foreground flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5 text-primary" />
              <span>現在の「チーム記号ルール」プレビュー</span>
            </span>
            <span className="text-[10px] font-bold text-muted-foreground">
              {canEdit ? "タップで即反映" : "チーム共通設定"}
            </span>
          </div>
          <ScorebookSymbolSamplePreview rules={rules} />

          {onOpenChartGenerator && (
            <button
              type="button"
              onClick={onOpenChartGenerator}
              className="w-full py-2.5 px-3 rounded-xl bg-[#0f172a] hover:bg-slate-800 text-white border border-amber-500/50 text-xs font-black flex items-center justify-center gap-2 shadow-2xs active:scale-[0.99] transition-all cursor-pointer"
            >
              <Printer className="w-4 h-4 text-amber-400 shrink-0" />
              <span>
                {canExtractAi || isDemo
                  ? "本物の清書マス目で「スコア記号 早見表」を作成・印刷・登録"
                  : "本物の清書マス目で「スコア記号 早見表」を表示・A4出力・印刷"}
              </span>
            </button>
          )}
        </div>

        {/* 登録済み早見表画像からのAIワンタップ自動抽出ボタン */}
        {!isLoadingTeam && savedLegendUrl && canExtractAi && (
          <div className="space-y-2">
            <button
              type="button"
              disabled={isExtractingAi}
              onClick={handleExtractFromLegendWithAi}
              className="w-full py-3 px-3.5 rounded-2xl bg-primary hover:bg-primary/90 text-primary-foreground font-black text-xs flex items-center justify-center gap-2 shadow-xs active:scale-[0.98] transition-all cursor-pointer disabled:opacity-60"
            >
              {isExtractingAi ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>登録済みの早見表画像をAI解析中...</span>
                </>
              ) : (
                <>
                  <Wand2 className="w-4 h-4 shrink-0" />
                  <span>登録済みの「早見表画像」からAIで自動設定する</span>
                </>
              )}
            </button>

            {lastAiSummary && (
              <div className="p-2.5 rounded-xl bg-primary/10 border border-primary/25 text-[11px] font-bold text-foreground leading-snug">
                AI読取結果: {lastAiSummary}
              </div>
            )}
          </div>
        )}

        {!isLoadingTeam && savedLegendUrl && !canExtractAi && isDemo && (
          <div className="p-2.5 rounded-xl bg-muted/45 border border-border text-[11px] font-bold text-muted-foreground leading-snug">
            ※ 体験デモモードでは早見表画像からのAI自動読取は対象外です（下のテンプレートや個別選択はお試しいただけます）
          </div>
        )}

        {/* 1. かんたん一括プリセット */}
        {canEdit ? (
          <div className="rounded-2xl border border-[#cbd5e1] dark:border-border bg-[#eef2f6] dark:bg-muted/40 overflow-hidden">
            <div className="bg-card border-b border-[#cbd5e1] dark:border-border px-3 py-2 flex items-center justify-between gap-2">
              <span className="text-xs font-black text-foreground">
                一括テンプレートからまとめてセット
              </span>
              <span className="text-[10px] font-bold text-muted-foreground shrink-0">
                あとから個別変更OK
              </span>
            </div>
            <div className="p-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2">
              {SCOREBOOK_SYMBOL_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleApplyPreset(preset.label, preset.rules)}
                  className="p-2.5 rounded-xl border border-[#cbd5e1] dark:border-border bg-card hover:bg-muted/60 hover:border-primary/50 text-left transition-all active:scale-[0.98] shadow-2xs cursor-pointer"
                >
                  <p className="text-xs font-black text-foreground leading-tight">
                    {preset.label}
                  </p>
                  <p className="text-[10px] font-bold text-muted-foreground leading-snug mt-1">
                    {preset.description}
                  </p>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="p-3 rounded-xl bg-muted/45 border border-border text-[11px] font-bold text-muted-foreground leading-relaxed">
            ※ 現在の役職は閲覧モードのため、チーム記号ルールの変更・保存は行えません（「運用・規定の設定」権限が必要です。現在の設定と早見表のA4出力はご確認いただけます）
          </div>
        )}

        {/* 2. カテゴリ別・各記号の詳細カスタマイズ（全25項目・各項目独立カード枠＋見出し帯） */}
        <div className="pt-3 border-t-2 border-slate-200 dark:border-border space-y-5">
          <div className="flex items-center justify-between gap-2 px-0.5">
            <div>
              <h3 className="text-xs sm:text-[13px] font-black text-foreground">
                項目ごとの詳細ルール選択（全25項目）
              </h3>
              <p className="text-[10px] font-bold text-muted-foreground mt-0.5">
                {canEdit
                  ? "5つのカテゴリ別に整理しています。各見本をタップすると即座に保存されます。"
                  : "5つのカテゴリ別に現在のチーム設定を表示しています（閲覧専用）。"}
              </p>
            </div>
          </div>

          {categoryGroups.map((group, groupIdx) => (
            <div
              key={group.id}
              className={cn(
                "space-y-3",
                groupIdx > 0 &&
                  "pt-4 border-t-2 border-slate-200 dark:border-border"
              )}
            >
              {/* カテゴリ大見出しキャップ */}
              <div
                className={cn(
                  "rounded-xl bg-[#0f172a] text-slate-50 border-l-4 px-3.5 py-2.5 flex items-center justify-between gap-2 shadow-2xs",
                  group.accentBorderClass
                )}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    {group.icon}
                    <span className="text-[10px] font-black text-slate-300 tracking-wide">
                      {group.stepLabel}
                    </span>
                    <h4 className="text-xs sm:text-[13px] font-black text-white truncate">
                      {group.title}
                    </h4>
                  </div>
                  <p className="text-[10px] font-bold text-slate-300 leading-snug mt-0.5">
                    {group.subtitle}
                  </p>
                </div>
                <span className="px-2 py-0.5 rounded-md bg-slate-800 text-slate-200 border border-slate-700 font-mono text-[10px] font-black shrink-0">
                  {group.rangeLabel}
                </span>
              </div>

              {/* カテゴリ内の各設定項目（1項目ごとに独立した枠線＋白ヘッダー帯＋スレート背景トレイで完全分離） */}
              <div className="space-y-3.5">
                {group.items.map((sec) => {
                  const currentVal = rules[sec.key];
                  const gridClass =
                    sec.key === "lineupStyle"
                      ? "grid-cols-1 sm:grid-cols-2"
                      : "grid-cols-2";
                  return (
                    <div
                      key={sec.key}
                      className="rounded-2xl border border-[#cbd5e1] dark:border-border bg-[#eef2f6] dark:bg-muted/45 overflow-hidden shadow-2xs"
                    >
                      {/* 項目見出しバー */}
                      <div className="bg-card border-b border-[#cbd5e1] dark:border-border px-3 py-2 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="inline-flex items-center justify-center min-w-[26px] h-5 px-1.5 rounded-md bg-[#0f172a] text-white font-mono text-[10px] font-black shrink-0">
                            {sec.itemNo}
                          </span>
                          <label className="text-xs sm:text-[13px] font-black text-foreground leading-snug">
                            {sec.title}
                          </label>
                        </div>
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-muted text-slate-600 dark:text-muted-foreground border border-slate-300 dark:border-border text-[10px] font-black shrink-0">
                          {sec.options.length}択
                        </span>
                      </div>

                      {/* 選択肢カード群 */}
                      <div className={cn("p-2.5 grid gap-2", gridClass)}>
                        {sec.options.map((opt) => {
                          const isActive = currentVal === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              disabled={!canEdit}
                              onClick={() =>
                                handleFieldSelect(
                                  sec.key,
                                  opt.value as ScorebookSymbolRules[typeof sec.key],
                                  sec.title
                                )
                              }
                              className={cn(
                                "p-2 rounded-xl text-left transition-all flex flex-col gap-1.5 disabled:opacity-85 disabled:cursor-default",
                                canEdit && "active:scale-[0.98] cursor-pointer",
                                isActive
                                  ? "bg-blue-50 dark:bg-primary/15 text-primary border-2 border-primary shadow-xs"
                                  : "bg-card border border-[#cbd5e1] dark:border-border text-foreground hover:border-slate-400 shadow-2xs"
                              )}
                            >
                              <ScorebookRuleOptionMiniPreview
                                fieldKey={sec.key}
                                optionValue={opt.value}
                                baseRules={rules}
                                className={
                                  isActive
                                    ? "border-primary/50"
                                    : "border-slate-300/90"
                                }
                              />
                              <div className="w-full min-w-0 px-0.5">
                                <div className="flex items-start justify-between gap-1">
                                  <p className="text-[11px] font-black leading-snug">
                                    {opt.label}
                                  </p>
                                  {isActive && (
                                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-primary text-primary-foreground text-[9px] font-black shrink-0">
                                      <CheckCircle2 className="w-2.5 h-2.5 shrink-0" />
                                      <span>選択中</span>
                                    </span>
                                  )}
                                </div>
                                <p
                                  className={cn(
                                    "text-[10px] font-mono font-bold leading-tight mt-0.5 truncate",
                                    isActive
                                      ? "text-primary/85"
                                      : "text-muted-foreground"
                                  )}
                                >
                                  {opt.sample}
                                </p>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}

          {/* 3. チーム補足メモ（独立ボックス） */}
          <div className="pt-4 border-t-2 border-slate-200 dark:border-border">
            <div className="rounded-2xl border border-[#cbd5e1] dark:border-border bg-[#eef2f6] dark:bg-muted/40 overflow-hidden shadow-2xs">
              <div className="bg-card border-b border-[#cbd5e1] dark:border-border px-3 py-2 flex items-center gap-2">
                <NotebookPen className="w-3.5 h-3.5 text-primary shrink-0" />
                <label className="text-xs font-black text-foreground block">
                  チーム独自ルール補足メモ（任意・シート上部に印字）
                </label>
              </div>
              <div className="p-2.5 flex gap-2">
                <div className="relative flex-1 min-w-0">
                  <input
                    type="text"
                    maxLength={80}
                    disabled={!canEdit}
                    value={rules.customNote || ""}
                    onChange={(e) =>
                      setRules((prev) => ({
                        ...prev,
                        customNote: e.target.value,
                      }))
                    }
                    placeholder="例: 臨時代走はTR表記、タイブレーク開始走者はTB"
                    className="w-full h-10 pl-3 pr-8 rounded-xl bg-card border border-[#cbd5e1] dark:border-border text-xs font-bold text-foreground placeholder:text-muted-foreground/60 focus:outline-hidden focus:border-primary disabled:opacity-75 disabled:cursor-default"
                  />
                  {canEdit && Boolean(rules.customNote) && (
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() =>
                        void persistRules(
                          { ...rules, customNote: "" },
                          "補足メモのクリア"
                        )
                      }
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-full text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                      aria-label="補足メモを消去"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                {canEdit && (
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => void persistRules(rules, "補足メモ")}
                    className="h-10 px-3.5 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-black shrink-0 active:scale-95 transition-all cursor-pointer disabled:opacity-50"
                  >
                    保存
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

