// filepath: src/components/liff/UmpireCheatSheetSection.tsx
"use client";

import React, { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Megaphone,
  RotateCcw,
  Scale,
  Search,
  Volume2,
  X,
} from "lucide-react";
import { EmptyState } from "@/components/layout/EmptyState";
import { cn } from "@/lib/utils";
import {
  CHEATSHEET_CATEGORIES,
  ESSENTIAL_CALL_GESTURES,
  PRE_GAME_GROUND_RULE_CHECKS,
  filterCheatSheetCases,
  type CheatSheetCategoryId,
} from "@/lib/liff/umpire-cheatsheet-data";

const OfficialBaseballRulesGuideModal = dynamic(
  () =>
    import("@/components/liff/OfficialBaseballRulesGuideModal").then(
      (m) => m.OfficialBaseballRulesGuideModal
    ),
  { ssr: false }
);

const QUICK_CHEAT_CHIPS: readonly string[] = [
  "インフィールドフライ",
  "振り逃げ",
  "タイムプレー",
  "オブストラクション",
  "スリーフット",
  "ボーク",
  "悪送球",
  "70球",
];

export interface UmpireCheatSheetSectionProps {
  teamId: string;
}

export function UmpireCheatSheetSection({
  teamId,
}: UmpireCheatSheetSectionProps) {
  const [category, setCategory] = useState<CheatSheetCategoryId>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({
    "cs-infield-fly": true,
    "cs-dropped-third": true,
    "cs-time-play": true,
  });
  const [showCallsSection, setShowCallsSection] = useState<boolean>(true);
  const [showPreGameCheck, setShowPreGameCheck] = useState<boolean>(false);
  const [checkedRuleIds, setCheckedRuleIds] = useState<string[]>([]);
  const [isOfficialRulesModalOpen, setIsOfficialRulesModalOpen] =
    useState<boolean>(false);

  const storageKey = useMemo(
    () => `iscore_umpire_pregame_chk_v1_${teamId || "demo-team"}`,
    [teamId]
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const saved = localStorage.getItem(storageKey);
      if (!saved) {
        setCheckedRuleIds([]);
        return;
      }
      const parsed = JSON.parse(saved) as unknown;
      if (Array.isArray(parsed)) {
        setCheckedRuleIds(
          parsed.filter((v): v is string => typeof v === "string")
        );
      } else {
        setCheckedRuleIds([]);
      }
    } catch {
      setCheckedRuleIds([]);
    }
  }, [storageKey]);

  const togglePreGameCheckItem = (itemId: string) => {
    setCheckedRuleIds((prev) => {
      const next = prev.includes(itemId)
        ? prev.filter((x) => x !== itemId)
        : [...prev, itemId];
      if (typeof window !== "undefined") {
        try {
          localStorage.setItem(storageKey, JSON.stringify(next));
        } catch {
          // ignore storage quota errors
        }
      }
      return next;
    });
  };

  const resetPreGameChecks = () => {
    setCheckedRuleIds([]);
    if (typeof window !== "undefined") {
      try {
        localStorage.removeItem(storageKey);
      } catch {
        // ignore storage errors
      }
    }
  };

  const filteredCases = useMemo(
    () => filterCheatSheetCases(category, searchQuery),
    [category, searchQuery]
  );

  const toggleCaseExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="space-y-3.5">
      {/* ━━━ ① 試合前・本塁集合での確認事項チェックリスト（タップでチェック保存） ━━━ */}
      <section className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden">
        <button
          type="button"
          onClick={() => setShowPreGameCheck((prev) => !prev)}
          className="w-full bg-[#0f172a] text-slate-50 border-b-[3px] border-teal-500 px-4 py-3 flex items-center justify-between gap-2 cursor-pointer text-left"
        >
          <div className="flex items-center gap-2 min-w-0">
            <CheckSquare className="w-4 h-4 text-teal-400 shrink-0" />
            <span className="text-xs sm:text-sm font-black text-white truncate">
              試合前・両監督確認チェックリスト
            </span>
            <span className="px-2 py-0.5 rounded bg-slate-800 text-teal-300 border border-slate-700 text-[10px] font-black font-mono tabular-nums shrink-0">
              {checkedRuleIds.length}/{PRE_GAME_GROUND_RULE_CHECKS.length}
            </span>
          </div>
          {showPreGameCheck ? (
            <ChevronUp className="w-4 h-4 text-slate-300 shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-300 shrink-0" />
          )}
        </button>

        {showPreGameCheck && (
          <div className="p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-bold text-muted-foreground">
                整列前・本塁でのグラウンドルール確認にお使いください
              </p>
              {checkedRuleIds.length > 0 && (
                <button
                  type="button"
                  onClick={resetPreGameChecks}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-muted hover:bg-muted/80 border border-border text-[10px] font-black text-foreground cursor-pointer shrink-0"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>リセット</span>
                </button>
              )}
            </div>

            <div className="space-y-1.5">
              {PRE_GAME_GROUND_RULE_CHECKS.map((item) => {
                const isDone = checkedRuleIds.includes(item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => togglePreGameCheckItem(item.id)}
                    className={cn(
                      "w-full p-2.5 rounded-xl border text-left flex items-start gap-2.5 transition-all cursor-pointer",
                      isDone
                        ? "bg-teal-500/10 border-teal-500/40"
                        : "bg-muted/35 hover:bg-muted/60 border-border"
                    )}
                  >
                    <span
                      className={cn(
                        "w-5 h-5 rounded-md border flex items-center justify-center shrink-0 mt-0.5",
                        isDone
                          ? "bg-teal-600 border-teal-600 text-white"
                          : "bg-card border-border text-transparent"
                      )}
                    >
                      <Check className="w-3.5 h-3.5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p
                        className={cn(
                          "text-xs font-black leading-snug",
                          isDone ? "text-teal-800 dark:text-teal-300" : "text-foreground"
                        )}
                      >
                        {item.title}
                      </p>
                      <p className="text-[11px] font-bold text-muted-foreground leading-relaxed mt-0.5">
                        {item.detail}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* ━━━ ② 球審・塁審の基本発声コール＆ジェスチャー6選 ━━━ */}
      <section className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden">
        <button
          type="button"
          onClick={() => setShowCallsSection((prev) => !prev)}
          className="w-full bg-[#0f172a] text-slate-50 border-b-[3px] border-primary px-4 py-3 flex items-center justify-between gap-2 cursor-pointer text-left"
        >
          <div className="flex items-center gap-2 min-w-0">
            <Volume2 className="w-4 h-4 text-sky-400 shrink-0" />
            <span className="text-xs sm:text-sm font-black text-white truncate">
              基本コール＆ジェスチャー早見表
            </span>
          </div>
          {showCallsSection ? (
            <ChevronUp className="w-4 h-4 text-slate-300 shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-300 shrink-0" />
          )}
        </button>

        {showCallsSection && (
          <div className="p-3.5 divide-y divide-border">
            {ESSENTIAL_CALL_GESTURES.map((call) => (
              <div key={call.id} className="py-2.5 first:pt-0 last:pb-0 space-y-1.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-black text-foreground">
                    {call.title}
                  </span>
                  <span
                    className={cn(
                      "px-2 py-0.5 rounded-md text-[10px] font-black border shrink-0",
                      call.ballState === "dead_ball"
                        ? "bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/30"
                        : "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30"
                    )}
                  >
                    {call.ballStateLabel}
                  </span>
                </div>

                <div className="px-2.5 py-1.5 rounded-lg bg-[#0f172a] text-amber-300 text-xs font-black flex items-center gap-1.5">
                  <Megaphone className="w-3.5 h-3.5 shrink-0 text-amber-400" />
                  <span>{call.callPhrase}</span>
                </div>

                <p className="text-[11px] font-bold text-foreground leading-relaxed">
                  ✋ 動作：{call.gesture}
                </p>
                <p className="text-[10.5px] font-bold text-amber-800 dark:text-amber-300 leading-snug">
                  💡 {call.caution}
                </p>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* ━━━ ③ 現場即引き「迷いやすい判定カンペ事典」（検索＋カテゴリ絞込） ━━━ */}
      <section className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden">
        <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-amber-500 px-4 py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Scale className="w-4 h-4 text-amber-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-xs sm:text-sm font-black text-white truncate">
                迷いやすい判定カンペ（1秒結論＋処置手順）
              </h2>
              <p className="text-[10px] font-bold text-slate-300 truncate">
                揉めやすい14ケースの成立条件・宣告セリフを即確認
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setIsOfficialRulesModalOpen(true)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 border border-slate-700 text-[10px] font-black shrink-0 cursor-pointer"
          >
            <BookOpen className="w-3 h-3" />
            <span>第9章記録規則</span>
          </button>
        </div>

        <div className="p-3.5 space-y-3">
          {/* キーワード検索ボックス */}
          <div className="relative">
            <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="例: 振り逃げ / インフィールドフライ / 悪送球 / 70球..."
              className="w-full pl-9 pr-8 py-2 rounded-xl bg-muted/50 border border-border text-xs font-bold text-foreground focus:outline-hidden focus:ring-2 focus:ring-primary/40"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="検索クリア"
                className="p-1 text-muted-foreground hover:text-foreground absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* ワンタップ検索チップ */}
          <div className="flex items-center gap-1.5 flex-wrap">
            {QUICK_CHEAT_CHIPS.map((chip) => {
              const isSelected = searchQuery === chip;
              return (
                <button
                  key={chip}
                  type="button"
                  onClick={() => {
                    setCategory("all");
                    setSearchQuery((prev) => (prev === chip ? "" : chip));
                  }}
                  className={cn(
                    "px-2.5 py-1 rounded-full text-[10.5px] border transition-all cursor-pointer select-none",
                    isSelected
                      ? "bg-amber-500 text-slate-950 border-amber-600 font-black"
                      : "bg-card hover:bg-muted text-foreground border-border font-bold"
                  )}
                >
                  #{chip}
                </button>
              );
            })}
          </div>

          {/* カテゴリ切替ピル */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {CHEATSHEET_CATEGORIES.map((cat) => {
              const isActive = category === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategory(cat.id)}
                  className={cn(
                    "px-3 py-1.5 rounded-xl text-[11px] border shrink-0 transition-all cursor-pointer select-none",
                    isActive
                      ? "bg-[#0f172a] text-white border-[#0f172a] dark:bg-primary dark:border-primary font-black"
                      : "bg-muted/50 text-muted-foreground hover:text-foreground border-border font-bold"
                  )}
                >
                  {cat.label}
                </button>
              );
            })}
          </div>

          {/* 判定ケースカード一覧 */}
          {filteredCases.length === 0 ? (
            <EmptyState
              icon={Scale}
              title="一致する判定カンペが見つかりません"
              description="別のキーワードや「すべて」カテゴリをお試しください"
            />
          ) : (
            <div className="space-y-2.5">
              {filteredCases.map((item) => {
                const isExpanded = Boolean(expandedIds[item.id]) || Boolean(searchQuery.trim());
                return (
                  <div
                    key={item.id}
                    className="rounded-2xl border border-border bg-card overflow-hidden shadow-2xs"
                  >
                    <button
                      type="button"
                      onClick={() => toggleCaseExpand(item.id)}
                      className="w-full p-3 text-left space-y-2 hover:bg-muted/30 transition-colors cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="px-2 py-0.5 rounded bg-amber-500 text-slate-950 text-[10px] font-black">
                            {item.badge}
                          </span>
                          <span
                            className={cn(
                              "px-2 py-0.5 rounded text-[10px] font-black border",
                              item.ballStatus === "即ボールデッド"
                                ? "bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/30"
                                : item.ballStatus === "遅延ボールデッド"
                                ? "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/35"
                                : "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30"
                            )}
                          >
                            {item.ballStatus}
                          </span>
                          <span className="text-[10px] font-bold text-muted-foreground">
                            {item.ruleRef}
                          </span>
                        </div>
                        {isExpanded ? (
                          <ChevronUp className="w-4 h-4 text-muted-foreground shrink-0" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-muted-foreground shrink-0" />
                        )}
                      </div>

                      <p className="text-xs sm:text-sm font-black text-foreground leading-snug">
                        {item.title}
                      </p>

                      {/* 1秒結論ボックス（常時表示で開かなくても結論が即わかる！） */}
                      <div className="p-2.5 rounded-xl bg-[#0f172a] text-white border-l-4 border-l-amber-400">
                        <span className="text-[9.5px] font-black text-amber-300 block mb-0.5">
                          ⚡ 1秒結論
                        </span>
                        <p className="text-[11.5px] font-black text-white leading-relaxed">
                          {item.instantConclusion}
                        </p>
                      </div>
                    </button>

                    {isExpanded && (
                      <div className="px-3 pb-3 pt-1 space-y-2.5 border-t border-border bg-muted/20">
                        <div className="space-y-1 pt-1.5">
                          <span className="text-[10px] font-black text-muted-foreground block">
                            📋 成立条件・判断基準
                          </span>
                          <ul className="space-y-1">
                            {item.conditions.map((cond, idx) => (
                              <li
                                key={idx}
                                className="text-[11px] font-bold text-foreground leading-relaxed flex items-start gap-1.5"
                              >
                                <span className="text-primary font-black shrink-0">•</span>
                                <span>{cond}</span>
                              </li>
                            ))}
                          </ul>
                        </div>

                        <div className="p-2.5 rounded-xl bg-primary/[0.08] border border-primary/25">
                          <span className="text-[10px] font-black text-primary block mb-0.5">
                            🗣️ 審判の宣告コール・処置手順
                          </span>
                          <p className="text-[11px] font-bold text-foreground leading-relaxed">
                            {item.umpireAction}
                          </p>
                        </div>

                        <div className="p-2.5 rounded-xl bg-amber-500/12 border border-amber-500/35 flex items-start gap-2">
                          <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                          <div className="min-w-0 flex-1">
                            <span className="text-[10px] font-black text-amber-800 dark:text-amber-300 block">
                              よくある勘違い・注意点
                            </span>
                            <p className="text-[11px] font-bold text-foreground leading-relaxed mt-0.5">
                              {item.commonTrap}
                            </p>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {isOfficialRulesModalOpen && (
        <OfficialBaseballRulesGuideModal
          isOpen={isOfficialRulesModalOpen}
          onClose={() => setIsOfficialRulesModalOpen(false)}
          initialTab="game_rules"
        />
      )}
    </div>
  );
}
