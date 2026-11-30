// filepath: src/app/liff/faq/page.tsx
"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import { LiffHeader } from "@/components/liff/LiffHeader";
import { LiffPageHeader } from "@/components/liff/LiffPageHeader";
import {
  LiffDataLoadErrorCard,
  useLiffAutoRetryOnResume,
} from "@/components/liff/LiffDataLoadErrorCard";
import { EmptyState } from "@/components/layout/EmptyState";
import {
  LiffSelect,
  type LiffSelectOption,
} from "@/components/liff/LiffSelect";
import { useLiffConfirmDialog } from "@/components/liff/LiffConfirmDialog";
import { useLiff, useLiffPermissions } from "@/components/liff/LiffProvider";
import { invalidateLiffApiCache, peekLiffApiCache } from "@/lib/liff/api-cache";
import {
  HelpCircle,
  ChevronDown,
  Search,
  Plus,
  X,
  Building2,
  Users2,
  Loader2,
  AlertCircle,
  MessageCircleQuestion,
  Pencil,
  Trash2,
} from "lucide-react";

interface FaqItem {
  id: string;
  category: string;
  categoryLabel: string;
  question: string;
  answer: string;
  scope: "organization" | "team";
  scopeLabel: string;
}

const FAQ_CATEGORY_OPTIONS: ReadonlyArray<LiffSelectOption> = [
  { value: "rain", label: "雨天・中止判断" },
  { value: "duty", label: "当番・配車" },
  { value: "equipment", label: "用具・持ち物" },
  { value: "trip", label: "遠征・合宿" },
  { value: "cost", label: "部費・保険" },
  { value: "manner", label: "観戦マナー" },
  { value: "general", label: "その他・全般" },
];

function readStoredTeamIdFallback(): string {
  if (typeof window === "undefined") return "demo-team";
  try {
    return localStorage.getItem("iscore_selectedTeamId") || "demo-team";
  } catch {
    return "demo-team";
  }
}

export default function LiffFaqPage() {
  const { currentTeam, profile } = useLiff();
  const { canEditSchedule, canManageTeam, isDemoMode } = useLiffPermissions();
  const effectiveCanEdit = canEditSchedule || canManageTeam || isDemoMode;

  const activeTeamId = currentTeam?.id || readStoredTeamIdFallback() || "demo-team";

  const initialCachedFaqs = React.useMemo(() => {
    if (typeof window === "undefined") return null;
    return peekLiffApiCache<{ success: boolean; faqs?: FaqItem[] }>(
      `/api/liff/faqs?teamId=${encodeURIComponent(activeTeamId)}`
    );
  }, [activeTeamId]);

  const [faqs, setFaqs] = useState<FaqItem[]>(() => initialCachedFaqs?.faqs ?? []);
  const [hasLoaded, setHasLoaded] = useState<boolean>(
    () => Array.isArray(initialCachedFaqs?.faqs)
  );
  const [isLoading, setIsLoading] = useState<boolean>(
    () => !Array.isArray(initialCachedFaqs?.faqs)
  );
  const [loadError, setLoadError] = useState<boolean>(false);
  const [isRetrying, setIsRetrying] = useState<boolean>(false);
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [selectedScope, setSelectedScope] = useState<"all" | "organization" | "team">("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [openIds, setOpenIds] = useState<string[]>([]);

  const hasLoadedRef = useRef<boolean>(hasLoaded);
  hasLoadedRef.current = hasLoaded;
  const faqsCountRef = useRef<number>(faqs.length);
  faqsCountRef.current = faqs.length;
  const loadedTeamIdRef = useRef<string>(
    Array.isArray(initialCachedFaqs?.faqs) ? activeTeamId : ""
  );

  // 新規登録モーダル用ステート
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [newQuestion, setNewQuestion] = useState("");
  const [newAnswer, setNewAnswer] = useState("");
  const [newCategory, setNewCategory] = useState("rain");
  const [newScope, setNewScope] = useState<"organization" | "team">("team");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // 編集モーダル用ステート
  const [editingFaq, setEditingFaq] = useState<FaqItem | null>(null);
  const [editQuestion, setEditQuestion] = useState("");
  const [editAnswer, setEditAnswer] = useState("");
  const [editCategory, setEditCategory] = useState("rain");
  const [editScope, setEditScope] = useState<"organization" | "team">("team");
  const [isDeleting, setIsDeleting] = useState(false);
  const { requestConfirm, confirmDialogNode } = useLiffConfirmDialog();

  useEffect(() => {
    setMounted(true);
  }, []);

  const loadFaqs = useCallback(
    async (options?: { manualRetry?: boolean }) => {
      const tid = activeTeamId;
      const url = `/api/liff/faqs?teamId=${encodeURIComponent(tid)}`;
      const isSameTeamLoaded =
        loadedTeamIdRef.current === tid &&
        (hasLoadedRef.current || faqsCountRef.current > 0);
      const cached = peekLiffApiCache<{ success: boolean; faqs?: FaqItem[] }>(url);
      const hasCachedArray = Array.isArray(cached?.faqs);

      if (hasCachedArray) {
        setFaqs(cached!.faqs!);
        loadedTeamIdRef.current = tid;
        setHasLoaded(true);
        setIsLoading(false);
        setLoadError(false);
      } else if (!isSameTeamLoaded) {
        setFaqs([]);
        setHasLoaded(false);
        setLoadError(false);
        setIsLoading(true);
      }

      if (options?.manualRetry) {
        setIsRetrying(true);
      }

      try {
        const res = await fetch(url);
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = (await res.json()) as {
          success: boolean;
          faqs?: FaqItem[];
          error?: string;
        };
        if (!data.success || !Array.isArray(data.faqs)) {
          throw new Error(data.error || "Q&Aの取得に失敗しました");
        }
        setFaqs(data.faqs);
        loadedTeamIdRef.current = tid;
        setHasLoaded(true);
        setLoadError(false);
      } catch (err) {
        console.error("Failed to fetch faqs:", err);
        if (!isSameTeamLoaded && !hasCachedArray) {
          setLoadError(true);
        }
      } finally {
        setIsLoading(false);
        setIsRetrying(false);
      }
    },
    [activeTeamId]
  );

  useEffect(() => {
    void loadFaqs();
  }, [loadFaqs]);

  useLiffAutoRetryOnResume(loadError && !hasLoaded, () => {
    void loadFaqs({ manualRetry: true });
  });

  // 編集モーダルを開く
  const openEditModal = (faq: FaqItem) => {
    if (!effectiveCanEdit || (!isDemoMode && faq.id.startsWith("demo-"))) return;
    setEditingFaq(faq);
    setEditQuestion(faq.question);
    setEditAnswer(faq.answer);
    setEditCategory(faq.category);
    setEditScope(faq.scope);
    setSubmitError(null);
  };

  // 新規登録処理
  const handleCreateFaq = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveCanEdit || !newQuestion.trim() || !newAnswer.trim()) return;

    try {
      setIsSubmitting(true);
      setSubmitError(null);
      const teamId = activeTeamId;

      const res = await fetch("/api/liff/faqs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamId,
          question: newQuestion.trim(),
          answer: newAnswer.trim(),
          category: newCategory,
          scope: newScope,
          userId: profile?.userId,
        }),
      });

      const data = (await res.json()) as { success: boolean; error?: string };
      if (!data.success) {
        throw new Error(data.error || "Q&Aの登録に失敗しました");
      }

      invalidateLiffApiCache("/api/liff/faqs");
      setIsCreateModalOpen(false);
      setNewQuestion("");
      setNewAnswer("");
      void loadFaqs();
    } catch (err: unknown) {
      console.error("Error creating FAQ:", err);
      setSubmitError(err instanceof Error ? err.message : "Q&Aの登録に失敗しました");
    } finally {
      setIsSubmitting(false);
    }
  };

  // 更新処理
  const handleUpdateFaq = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveCanEdit || !editingFaq || !editQuestion.trim() || !editAnswer.trim()) return;

    try {
      setIsSubmitting(true);
      setSubmitError(null);
      const teamId = activeTeamId;

      const res = await fetch(`/api/liff/faqs/${editingFaq.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamId,
          question: editQuestion.trim(),
          answer: editAnswer.trim(),
          category: editCategory,
          scope: editScope,
        }),
      });

      const data = (await res.json()) as { success: boolean; error?: string };
      if (!data.success) {
        throw new Error(data.error || "Q&Aの更新に失敗しました");
      }

      invalidateLiffApiCache("/api/liff/faqs");
      setEditingFaq(null);
      void loadFaqs();
    } catch (err: unknown) {
      console.error("Error updating FAQ:", err);
      setSubmitError(err instanceof Error ? err.message : "Q&Aの更新に失敗しました");
    } finally {
      setIsSubmitting(false);
    }
  };

  // 削除処理
  const handleDeleteFaq = async () => {
    if (!editingFaq || !effectiveCanEdit) return;
    if (
      !(await requestConfirm({
        title: "Q&Aを削除しますか？",
        description: `「${editingFaq.question}」を削除します。この操作は元に戻せません。`,
        confirmLabel: "削除する",
        tone: "danger",
      }))
    ) {
      return;
    }

    try {
      setIsDeleting(true);
      setSubmitError(null);
      const teamId = activeTeamId;

      const res = await fetch(
        `/api/liff/faqs/${encodeURIComponent(editingFaq.id)}?teamId=${encodeURIComponent(teamId)}`,
        {
          method: "DELETE",
        }
      );

      const data = (await res.json()) as { success: boolean; error?: string };
      if (!data.success) {
        throw new Error(data.error || "Q&Aの削除に失敗しました");
      }

      invalidateLiffApiCache("/api/liff/faqs");
      setEditingFaq(null);
      void loadFaqs();
    } catch (err: unknown) {
      console.error("Error deleting FAQ:", err);
      setSubmitError(err instanceof Error ? err.message : "Q&Aの削除に失敗しました");
    } finally {
      setIsDeleting(false);
    }
  };

  const categories = [
    { id: "all", label: "すべて" },
    { id: "rain", label: "雨天判断" },
    { id: "duty", label: "当番・配車" },
    { id: "equipment", label: "用具・持ち物" },
    { id: "trip", label: "遠征・合宿" },
    { id: "cost", label: "部費・保険" },
    { id: "manner", label: "観戦マナー" },
    { id: "general", label: "その他" },
  ];

  const toggleAccordion = (id: string) => {
    setOpenIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const filteredFaqs = faqs.filter((faq) => {
    const matchesCategory = selectedCategory === "all" || faq.category === selectedCategory;
    const matchesScope = selectedScope === "all" || faq.scope === selectedScope;
    const matchesSearch =
      faq.question.toLowerCase().includes(searchQuery.toLowerCase()) ||
      faq.answer.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesCategory && matchesScope && matchesSearch;
  });

  return (
    <div className="flex flex-col flex-1">
      <LiffHeader />

      <div className="p-4 space-y-4">
        {/* ページ内ヘッダー */}
        <LiffPageHeader
          title="よくある質問 (Q&A)"
          subtitle="保護者・選手の疑問を即座に解決"
          icon={
            <span className="w-8 h-8 rounded-xl bg-amber-500/12 text-amber-600 dark:text-amber-400 flex items-center justify-center font-black">
              <HelpCircle className="w-4 h-4" />
            </span>
          }
          showBack
          shareData={{
            title: `【よくある質問】チームQ&A一覧`,
            text: `雨天時の連絡、当番・配車、用具規定などのFAQはこちらから確認できます`,
          }}
        />

        {/* 🏢 チーム全体 vs 👥 編成限定 スコープ切り替えタブ */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 -mx-4 px-4 scrollbar-none">
          <button
            type="button"
            onClick={() => setSelectedScope("all")}
            className={`px-3.5 py-1.5 rounded-xl text-xs shrink-0 transition-all cursor-pointer ${
              selectedScope === "all"
                ? "bg-primary/12 text-primary border border-primary/35 font-black shadow-2xs"
                : "bg-card text-muted-foreground border border-border hover:text-foreground hover:bg-muted/50 font-bold"
            }`}
          >
            すべて ({faqs.length})
          </button>
          <button
            type="button"
            onClick={() => setSelectedScope("organization")}
            className={`px-3.5 py-1.5 rounded-xl text-xs shrink-0 transition-all flex items-center gap-1.5 cursor-pointer ${
              selectedScope === "organization"
                ? "bg-primary/12 text-primary border border-primary/35 font-black shadow-2xs"
                : "bg-card text-muted-foreground border border-border hover:text-foreground hover:bg-muted/50 font-bold"
            }`}
          >
            <Building2 className="w-3.5 h-3.5" />
            <span>チーム全体</span>
          </button>
          <button
            type="button"
            onClick={() => setSelectedScope("team")}
            className={`px-3.5 py-1.5 rounded-xl text-xs shrink-0 transition-all flex items-center gap-1.5 cursor-pointer ${
              selectedScope === "team"
                ? "bg-primary/12 text-primary border border-primary/35 font-black shadow-2xs"
                : "bg-card text-muted-foreground border border-border hover:text-foreground hover:bg-muted/50 font-bold"
            }`}
          >
            <Users2 className="w-3.5 h-3.5" />
            <span>{currentTeam?.teamName || "編成"}</span>
          </button>
        </div>

        {/* 🔍 検索バー ＆ ➕ 追加ボタン (1行レイアウト) */}
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <input
              type="text"
              placeholder="知りたいことを検索 (例: 雨天、配車、合宿)..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9.5 pr-8 py-2.5 bg-card border border-border rounded-2xl text-xs font-bold placeholder:text-muted-foreground/60 focus:outline-hidden focus:ring-2 focus:ring-primary/40 transition-all"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {effectiveCanEdit && (
            <button
              type="button"
              onClick={() => {
                setIsCreateModalOpen(true);
                setSubmitError(null);
              }}
              className="h-10 px-3.5 rounded-2xl bg-primary text-primary-foreground font-black text-xs shadow-xs hover:bg-primary/90 active:scale-95 transition-all flex items-center gap-1.5 shrink-0 cursor-pointer"
              title="新しいQ&Aを追加"
            >
              <Plus className="w-4 h-4" />
              <span>追加</span>
            </button>
          )}
        </div>

        {/* カテゴリフィルター */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 -mx-4 px-4 scrollbar-none">
          {categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setSelectedCategory(cat.id)}
              className={`px-3 py-1.5 rounded-xl text-xs shrink-0 transition-all cursor-pointer ${
                selectedCategory === cat.id
                  ? "bg-primary/12 text-primary border border-primary/35 font-black shadow-2xs"
                  : "bg-card text-muted-foreground border border-border hover:text-foreground hover:bg-muted/50 font-bold"
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>

        {/* Q&A セクションカード (A-3 Dark Solid Header Cap) */}
        <section className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden">
          <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-amber-500 px-4 py-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-7 h-7 rounded-xl bg-amber-500/20 text-amber-300 border border-amber-400/30 flex items-center justify-center shrink-0">
                <HelpCircle className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <h2 className="text-xs sm:text-sm font-black text-white truncate">
                  {selectedCategory === "all"
                    ? "Q&A一覧"
                    : `${categories.find((cat) => cat.id === selectedCategory)?.label || ""} のQ&A`}
                </h2>
                <p className="text-[10px] font-bold text-slate-300 truncate">
                  質問をタップすると回答が開きます
                </p>
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-200 border border-slate-700 text-[11px] font-black shrink-0">
              {filteredFaqs.length}件
            </span>
          </div>

          <div className="p-4">
            {/* ローディング */}
            {!hasLoaded && isLoading ? (
              <div className="flex flex-col items-center justify-center py-12 text-muted-foreground space-y-2">
                <Loader2 className="w-6 h-6 animate-spin text-primary" />
                <span className="text-xs font-bold">Q&Aを読み込み中...</span>
              </div>
            ) : !hasLoaded && loadError ? (
              <LiffDataLoadErrorCard
                onRetry={() => void loadFaqs({ manualRetry: true })}
                isRetrying={isRetrying}
              />
            ) : filteredFaqs.length === 0 ? (
              <EmptyState
                icon={MessageCircleQuestion}
                title="該当するQ&Aがありません"
                description={
                  effectiveCanEdit
                    ? "上の「追加」ボタンから新しい質問と回答を登録できます。"
                    : "検索条件やカテゴリを変更して再度ご確認ください。"
                }
              />
            ) : (
              /* Q&A アコーディオン一覧 */
              <div className="space-y-3">
                {filteredFaqs.map((faq) => {
                  const isOpen = openIds.includes(faq.id);
                  return (
                    <div
                      key={faq.id}
                      className={`rounded-2xl border border-border bg-card shadow-xs overflow-hidden transition-all hover:border-primary/40 ${
                        isOpen ? "ring-1 ring-primary/25" : ""
                      }`}
                    >
                      <div className="w-full p-4 text-left flex items-start justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => toggleAccordion(faq.id)}
                          className="flex items-start gap-2.5 min-w-0 flex-1 focus:outline-hidden text-left"
                        >
                          <span className="w-6 h-6 rounded-lg bg-primary/12 text-primary font-black text-xs flex items-center justify-center shrink-0 mt-0.5">
                            Q
                          </span>
                          <div className="space-y-1.5 min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {/* スコープバッジ */}
                              <span
                                className={`px-2 py-0.5 rounded-md text-[10px] font-black flex items-center gap-1 ${
                                  faq.scope === "organization"
                                    ? "bg-primary/10 text-primary border border-primary/25"
                                    : "bg-muted text-muted-foreground border border-border"
                                }`}
                              >
                                {faq.scope === "organization" ? (
                                  <Building2 className="w-3 h-3" />
                                ) : (
                                  <Users2 className="w-3 h-3" />
                                )}
                                <span>{faq.scopeLabel}</span>
                              </span>

                              <span className="px-2 py-0.5 rounded-md bg-muted text-muted-foreground text-[10px] font-black">
                                {faq.categoryLabel}
                              </span>
                            </div>
                            <h3 className="text-xs sm:text-sm font-black text-foreground tracking-tight leading-snug">
                              {faq.question}
                            </h3>
                          </div>
                        </button>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {effectiveCanEdit && (isDemoMode || !faq.id.startsWith("demo-")) && (
                            <button
                              type="button"
                              onClick={() => openEditModal(faq)}
                              className="p-1.5 rounded-xl border border-border bg-card hover:bg-muted text-muted-foreground hover:text-foreground transition-all flex items-center gap-1 text-[11px] font-black"
                              title="Q&Aを編集・削除"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              <span>編集</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => toggleAccordion(faq.id)}
                            className={`w-6 h-6 rounded-full bg-muted flex items-center justify-center transition-transform duration-200 ${
                              isOpen ? "rotate-180 bg-primary/12 text-primary" : "text-muted-foreground"
                            }`}
                          >
                            <ChevronDown className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {isOpen && (
                        <div className="px-4 pb-4 pt-2 border-t border-border border-l-4 border-l-emerald-500 bg-emerald-500/[0.04] dark:bg-emerald-500/[0.08] animate-in fade-in duration-200">
                          <div className="flex items-start gap-2.5 mt-1.5">
                            <span className="w-6 h-6 rounded-lg bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 font-black text-xs flex items-center justify-center shrink-0 mt-0.5">
                              A
                            </span>
                            <p className="text-xs text-foreground/90 font-bold leading-relaxed whitespace-pre-wrap flex-1">
                              {faq.answer}
                            </p>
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

        <div className="h-8 w-full shrink-0" aria-hidden="true" />
      </div>

      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          ➕ Q&A 新規追加モーダル
          ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      {isCreateModalOpen &&
        mounted &&
        createPortal(
          <div
            onClick={() => !isSubmitting && setIsCreateModalOpen(false)}
            className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/60 animate-in fade-in duration-200"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-md max-h-[88dvh] rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xs overflow-hidden flex flex-col"
            >
              <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-amber-500 px-4 py-3 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-amber-500/20 text-amber-300 border border-amber-400/30 flex items-center justify-center font-black">
                    <Plus className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-black text-white">Q&Aの新規登録</h3>
                    <p className="text-[11px] font-bold text-slate-300">よくある質問と回答を共有</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsCreateModalOpen(false)}
                  className="p-1.5 rounded-full text-slate-300 hover:text-white hover:bg-slate-800 transition-all cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form
                onSubmit={handleCreateFaq}
                className="flex flex-col flex-1 min-h-0"
              >
                <div className="p-5 sm:p-6 space-y-4 overflow-y-auto flex-1 min-h-0">
                  {submitError && (
                    <div className="p-3 rounded-xl bg-destructive/10 border border-destructive/20 text-destructive text-xs font-bold flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{submitError}</span>
                    </div>
                  )}

                  {/* 登録スコープ選択 */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-black text-foreground">
                      登録範囲 (公開対象) <span className="text-destructive">*</span>
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setNewScope("organization")}
                        className={`p-3 rounded-2xl text-left border transition-all flex flex-col gap-1 ${
                          newScope === "organization"
                            ? "bg-primary/10 border-primary text-primary shadow-xs"
                            : "bg-background border-border text-muted-foreground hover:bg-muted hover:text-foreground"
                        }`}
                      >
                        <div className="flex items-center gap-1.5 font-black text-xs">
                          <Building2 className="w-4 h-4 shrink-0" />
                          <span>チーム全体</span>
                        </div>
                        <p className="text-[10px] font-medium leading-tight opacity-80">
                          {currentTeam?.orgName || "クラブ"}の全編成・全学年で共通
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={() => setNewScope("team")}
                        className={`p-3 rounded-2xl text-left border transition-all flex flex-col gap-1 ${
                          newScope === "team"
                            ? "bg-primary/10 border-primary text-primary shadow-xs"
                            : "bg-background border-border text-muted-foreground hover:bg-muted hover:text-foreground"
                        }`}
                      >
                        <div className="flex items-center gap-1.5 font-black text-xs">
                          <Users2 className="w-4 h-4 shrink-0" />
                          <span>{currentTeam?.teamName || "この編成"}</span>
                        </div>
                        <p className="text-[10px] font-medium leading-tight opacity-80">
                          {currentTeam?.teamName || "選択中の編成"} メンバーに公開
                        </p>
                      </button>
                    </div>
                  </div>

                  {/* カテゴリ選択 */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-black text-foreground">カテゴリ</label>
                    <LiffSelect
                      value={newCategory}
                      onChange={setNewCategory}
                      options={FAQ_CATEGORY_OPTIONS}
                      title="Q&Aカテゴリを選択"
                      accent="amber"
                      searchable={false}
                      className="w-full bg-background"
                    />
                  </div>

                  {/* 質問（Q） */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-black text-foreground">
                      質問 (Q) <span className="text-destructive">*</span>
                    </label>
                    <input
                      type="text"
                      placeholder="例: 雨天時の練習中止の連絡は何時頃入りますか？"
                      value={newQuestion}
                      onChange={(e) => setNewQuestion(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-border bg-background text-xs font-bold placeholder:text-muted-foreground/60 focus:outline-hidden focus:ring-2 focus:ring-primary/20"
                      required
                    />
                  </div>

                  {/* 回答（A） */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-black text-foreground">
                      回答 (A) <span className="text-destructive">*</span>
                    </label>
                    <textarea
                      rows={4}
                      placeholder="保護者や選手に向けた分かりやすい回答を記入"
                      value={newAnswer}
                      onChange={(e) => setNewAnswer(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-border bg-background text-xs font-bold placeholder:text-muted-foreground/60 focus:outline-hidden focus:ring-2 focus:ring-primary/20 resize-none"
                      required
                    />
                  </div>
                </div>

                <div className="shrink-0 border-t border-border bg-card px-5 pt-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => setIsCreateModalOpen(false)}
                    className="px-4 py-2.5 rounded-xl bg-card border border-border text-muted-foreground hover:bg-muted hover:text-foreground font-black text-xs transition-all cursor-pointer"
                  >
                    キャンセル
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmitting || !newQuestion.trim() || !newAnswer.trim()}
                    className="flex-1 py-2.5 px-4 rounded-xl bg-primary text-primary-foreground font-black text-xs hover:bg-primary/90 active:scale-[0.99] transition-all flex items-center justify-center gap-2 shadow-xs disabled:opacity-50 cursor-pointer"
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>登録中...</span>
                      </>
                    ) : (
                      <>
                        <Plus className="w-4 h-4" />
                        <span>Q&Aを登録する</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}

      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          ✏️ Q&A 編集・削除モーダル
          ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      {editingFaq &&
        mounted &&
        createPortal(
          <div
            onClick={() => !isSubmitting && !isDeleting && setEditingFaq(null)}
            className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/60 animate-in fade-in duration-200"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-md max-h-[88dvh] rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xs overflow-hidden flex flex-col"
            >
              <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-amber-500 px-4 py-3 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-amber-500/20 text-amber-300 border border-amber-400/30 flex items-center justify-center font-black">
                    <Pencil className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-base font-black text-white">Q&Aの編集</h3>
                    <p className="text-[11px] font-bold text-slate-300">公開範囲や質問・回答の更新・削除</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingFaq(null)}
                  className="p-1.5 rounded-full text-slate-300 hover:text-white hover:bg-slate-800 transition-all cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form
                onSubmit={handleUpdateFaq}
                className="flex flex-col flex-1 min-h-0"
              >
                <div className="p-5 sm:p-6 space-y-4 overflow-y-auto flex-1 min-h-0">
                  {submitError && (
                    <div className="p-3 rounded-xl bg-destructive/10 border border-destructive/20 text-destructive text-xs font-bold flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{submitError}</span>
                    </div>
                  )}

                  {/* 登録スコープ選択 */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-black text-foreground">
                      登録範囲 (公開対象) <span className="text-destructive">*</span>
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setEditScope("organization")}
                        className={`p-3 rounded-2xl text-left border transition-all flex flex-col gap-1 ${
                          editScope === "organization"
                            ? "bg-primary/10 border-primary text-primary shadow-xs"
                            : "bg-background border-border text-muted-foreground hover:bg-muted hover:text-foreground"
                        }`}
                      >
                        <div className="flex items-center gap-1.5 font-black text-xs">
                          <Building2 className="w-4 h-4 shrink-0" />
                          <span>チーム全体</span>
                        </div>
                        <p className="text-[10px] font-medium leading-tight opacity-80">
                          {currentTeam?.orgName || "クラブ"}の全編成・全学年で共通
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={() => setEditScope("team")}
                        className={`p-3 rounded-2xl text-left border transition-all flex flex-col gap-1 ${
                          editScope === "team"
                            ? "bg-primary/10 border-primary text-primary shadow-xs"
                            : "bg-background border-border text-muted-foreground hover:bg-muted hover:text-foreground"
                        }`}
                      >
                        <div className="flex items-center gap-1.5 font-black text-xs">
                          <Users2 className="w-4 h-4 shrink-0" />
                          <span>{currentTeam?.teamName || "この編成"}</span>
                        </div>
                        <p className="text-[10px] font-medium leading-tight opacity-80">
                          {currentTeam?.teamName || "選択中の編成"} メンバーに公開
                        </p>
                      </button>
                    </div>
                  </div>

                  {/* カテゴリ選択 */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-black text-foreground">カテゴリ</label>
                    <LiffSelect
                      value={editCategory}
                      onChange={setEditCategory}
                      options={FAQ_CATEGORY_OPTIONS}
                      title="Q&Aカテゴリを選択"
                      accent="amber"
                      searchable={false}
                      className="w-full bg-background"
                    />
                  </div>

                  {/* 質問（Q） */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-black text-foreground">
                      質問 (Q) <span className="text-destructive">*</span>
                    </label>
                    <input
                      type="text"
                      value={editQuestion}
                      onChange={(e) => setEditQuestion(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-border bg-background text-xs font-bold placeholder:text-muted-foreground/60 focus:outline-hidden focus:ring-2 focus:ring-primary/20"
                      required
                    />
                  </div>

                  {/* 回答（A） */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-black text-foreground">
                      回答 (A) <span className="text-destructive">*</span>
                    </label>
                    <textarea
                      rows={4}
                      value={editAnswer}
                      onChange={(e) => setEditAnswer(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-border bg-background text-xs font-bold placeholder:text-muted-foreground/60 focus:outline-hidden focus:ring-2 focus:ring-primary/20 resize-none"
                      required
                    />
                  </div>
                </div>

                <div className="shrink-0 border-t border-border bg-card px-5 pt-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDeleteFaq}
                    disabled={isDeleting || isSubmitting}
                    className="py-2.5 px-3.5 rounded-xl border border-rose-500/40 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 font-black text-xs transition-all flex items-center justify-center gap-1.5 shrink-0 active:scale-95 disabled:opacity-50 cursor-pointer"
                  >
                    {isDeleting ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Trash2 className="w-4 h-4" />
                    )}
                    <span>削除</span>
                  </button>

                  <button
                    type="button"
                    disabled={isSubmitting || isDeleting}
                    onClick={() => setEditingFaq(null)}
                    className="py-2.5 px-3.5 rounded-xl bg-card border border-border text-muted-foreground hover:bg-muted hover:text-foreground font-black text-xs transition-all shrink-0 cursor-pointer"
                  >
                    キャンセル
                  </button>

                  <button
                    type="submit"
                    disabled={isSubmitting || isDeleting || !editQuestion.trim() || !editAnswer.trim()}
                    className="flex-1 py-2.5 px-4 rounded-xl bg-primary text-primary-foreground font-black text-xs hover:bg-primary/90 active:scale-[0.99] transition-all flex items-center justify-center gap-2 shadow-xs disabled:opacity-50 cursor-pointer"
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>保存中...</span>
                      </>
                    ) : (
                      <span>変更を保存</span>
                    )}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}
      {confirmDialogNode}
    </div>
  );
}
