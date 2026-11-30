// filepath: src/app/liff/rules/page.tsx
"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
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
  AlertTriangle,
  ChevronDown,
  Search,
  Plus,
  X,
  Building2,
  Users2,
  Loader2,
  AlertCircle,
  BookmarkCheck,
  Pencil,
  Trash2,
  Car,
  ClipboardList,
  MapPin,
  ShieldCheck,
  Sun,
  CloudRain,
  HelpCircle,
  FileText,
  Trophy,
  Flame,
  Image as ImageIcon,
  Upload,
  ExternalLink,
  CheckCircle2,
  Eye,
  Download,
} from "lucide-react";
const PdfCanvasViewer = dynamic(
  () => import("@/components/common/PdfCanvasViewer").then((m) => m.PdfCanvasViewer),
  { ssr: false }
);

const RULE_CATEGORY_OPTIONS: ReadonlyArray<LiffSelectOption> = [
  { value: "match", label: "🏆 試合・遠征" },
  { value: "carpool", label: "🚗 配車・送迎" },
  { value: "duty", label: "📋 当番・保護者" },
  { value: "venue", label: "🏟️ グラウンド・観戦" },
  { value: "equipment", label: "⚾ 用具・ユニフォーム" },
  { value: "safety", label: "☀️ 熱中症・安全管理" },
  { value: "emergency", label: "🌧️ 雨天・緊急連絡" },
  { value: "general", label: "💡 その他・心得" },
];

function readStoredTeamIdFallback(): string {
  if (typeof window === "undefined") return "demo-team";
  try {
    return localStorage.getItem("iscore_selectedTeamId") || "demo-team";
  } catch {
    return "demo-team";
  }
}

function isValidHttpUrl(url: string | null | undefined): boolean {
  return Boolean(url && /^https?:\/\//i.test(url.trim()));
}

// 📄 PDFをスマートフォンやLINE WebViewで確実に表示するためのURL変換ヘルパー
function getAbsoluteUrl(url: string | null | undefined): string {
  if (!url) return "";
  if (isValidHttpUrl(url)) return url.trim();
  if (!url.startsWith("/") && url.includes(":")) return "";
  if (typeof window !== "undefined") {
    return `${window.location.origin}${url.startsWith("/") ? "" : "/"}${url}`;
  }
  return `https://iscorecloud.com${url.startsWith("/") ? "" : "/"}${url}`;
}

function getExternalBrowserUrl(url: string | null | undefined): string {
  const abs = getAbsoluteUrl(url);
  if (!isValidHttpUrl(abs)) return "";
  return abs;
}

interface RuleItem {
  id: string;
  category: string;
  categoryLabel: string;
  title: string;
  content: string;
  scope: "organization" | "team";
  scopeLabel: string;
  priority?: number;
  isImportant?: boolean;
  imageUrl?: string | null;
  pdfUrl?: string | null;
  pdfName?: string | null;
}

export default function LiffRulesPage() {
  const { currentTeam, profile } = useLiff();
  const { canEditSchedule, canManageTeam, isDemoMode } = useLiffPermissions();
  const effectiveCanEdit = canEditSchedule || canManageTeam || isDemoMode;

  const activeTeamId = currentTeam?.id || readStoredTeamIdFallback() || "demo-team";

  const initialCachedRules = React.useMemo(() => {
    if (typeof window === "undefined") return null;
    return peekLiffApiCache<{ success: boolean; rules?: RuleItem[] }>(
      `/api/liff/rules?teamId=${encodeURIComponent(activeTeamId)}`
    );
  }, [activeTeamId]);

  const [rules, setRules] = useState<RuleItem[]>(() => initialCachedRules?.rules ?? []);
  const [hasLoaded, setHasLoaded] = useState<boolean>(
    () => Array.isArray(initialCachedRules?.rules)
  );
  const [isLoading, setIsLoading] = useState<boolean>(
    () => !Array.isArray(initialCachedRules?.rules)
  );
  const [loadError, setLoadError] = useState<boolean>(false);
  const [isRetrying, setIsRetrying] = useState<boolean>(false);
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [selectedScope, setSelectedScope] = useState<"all" | "organization" | "team">("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [openIds, setOpenIds] = useState<string[]>([]);
  const [previewImageModalUrl, setPreviewImageModalUrl] = useState<string | null>(null);
  const [previewPdfModal, setPreviewPdfModal] = useState<{ url: string; name: string } | null>(null);

  const hasLoadedRef = useRef<boolean>(hasLoaded);
  hasLoadedRef.current = hasLoaded;
  const rulesCountRef = useRef<number>(rules.length);
  rulesCountRef.current = rules.length;
  const loadedTeamIdRef = useRef<string>(
    Array.isArray(initialCachedRules?.rules) ? activeTeamId : ""
  );

  // 新規登録モーダル用ステート
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newContent, setNewContent] = useState("");
  const [newCategory, setNewCategory] = useState("match");
  const [newScope, setNewScope] = useState<"organization" | "team">("team");
  const [newIsImportant, setNewIsImportant] = useState(false);
  const [newImageUrl, setNewImageUrl] = useState<string>("");
  const [newPdfUrl, setNewPdfUrl] = useState<string>("");
  const [newPdfName, setNewPdfName] = useState<string>("");
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [isUploadingPdf, setIsUploadingPdf] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pdfInputRef = useRef<HTMLInputElement>(null);

  // 編集モーダル用ステート
  const [editingRule, setEditingRule] = useState<RuleItem | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editContent, setEditContent] = useState("");
  const [editCategory, setEditCategory] = useState("match");
  const [editScope, setEditScope] = useState<"organization" | "team">("team");
  const [editIsImportant, setEditIsImportant] = useState(false);
  const [editImageUrl, setEditImageUrl] = useState<string>("");
  const [editPdfUrl, setEditPdfUrl] = useState<string>("");
  const [editPdfName, setEditPdfName] = useState<string>("");
  const [isEditUploadingImage, setIsEditUploadingImage] = useState(false);
  const [isEditUploadingPdf, setIsEditUploadingPdf] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const editFileInputRef = useRef<HTMLInputElement>(null);
  const editPdfInputRef = useRef<HTMLInputElement>(null);
  const { requestConfirm, confirmDialogNode } = useLiffConfirmDialog();

  useEffect(() => {
    setMounted(true);
  }, []);

  const loadRules = useCallback(
    async (options?: { manualRetry?: boolean }) => {
      const tid = activeTeamId;
      const url = `/api/liff/rules?teamId=${encodeURIComponent(tid)}`;
      const isSameTeamLoaded =
        loadedTeamIdRef.current === tid &&
        (hasLoadedRef.current || rulesCountRef.current > 0);
      const cached = peekLiffApiCache<{ success: boolean; rules?: RuleItem[] }>(url);
      const hasCachedArray = Array.isArray(cached?.rules);

      if (hasCachedArray) {
        setRules(cached!.rules!);
        loadedTeamIdRef.current = tid;
        setHasLoaded(true);
        setIsLoading(false);
        setLoadError(false);
      } else if (!isSameTeamLoaded) {
        setRules([]);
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
          rules?: RuleItem[];
          error?: string;
        };
        if (!data.success || !Array.isArray(data.rules)) {
          throw new Error(data.error || "ルールの取得に失敗しました");
        }
        setRules(data.rules);
        loadedTeamIdRef.current = tid;
        setHasLoaded(true);
        setLoadError(false);
      } catch (err) {
        console.error("Failed to fetch rules:", err);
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
    void loadRules();
  }, [loadRules]);

  useLiffAutoRetryOnResume(loadError && !hasLoaded, () => {
    void loadRules({ manualRetry: true });
  });

  // 画像アップロードハンドラー
  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>, isEdit: boolean) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      if (isEdit) setIsEditUploadingImage(true);
      else setIsUploadingImage(true);
      setSubmitError(null);

      const formData = new FormData();
      formData.append("file", file);
      formData.append("teamId", activeTeamId);

      const res = await fetch(
        `/api/liff/rules/upload?teamId=${encodeURIComponent(activeTeamId)}`,
        {
          method: "POST",
          body: formData,
        }
      );

      const data = (await res.json()) as { success: boolean; imageUrl?: string; error?: string };
      if (!data.success || !data.imageUrl) {
        throw new Error(data.error || "画像のアップロードに失敗しました");
      }

      if (isEdit) {
        setEditImageUrl(data.imageUrl);
      } else {
        setNewImageUrl(data.imageUrl);
      }
    } catch (err: unknown) {
      console.error("Image upload failed:", err);
      setSubmitError(err instanceof Error ? err.message : "画像のアップロードに失敗しました");
    } finally {
      if (isEdit) setIsEditUploadingImage(false);
      else setIsUploadingImage(false);
    }
  };

  // PDFアップロードハンドラー
  const handlePdfUpload = async (e: React.ChangeEvent<HTMLInputElement>, isEdit: boolean) => {
    const file = e.target.files?.[0];
    if (!file || !effectiveCanEdit) return;

    if (!file.name.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf") {
      setSubmitError("PDFファイル（.pdf）を選択してください");
      return;
    }

    try {
      if (isEdit) setIsEditUploadingPdf(true);
      else setIsUploadingPdf(true);
      setSubmitError(null);

      const formData = new FormData();
      formData.append("file", file);
      formData.append("teamId", activeTeamId);

      const res = await fetch(
        `/api/liff/rules/upload?teamId=${encodeURIComponent(activeTeamId)}`,
        {
          method: "POST",
          body: formData,
        }
      );

      const data = (await res.json()) as {
        success: boolean;
        pdfUrl?: string;
        fileUrl?: string;
        fileName?: string;
        error?: string;
      };

      if (!data.success) {
        throw new Error(data.error || "PDFのアップロードに失敗しました");
      }

      const url = data.pdfUrl || data.fileUrl || "";
      const name = data.fileName || file.name || "規約・ルール資料.pdf";

      if (isEdit) {
        setEditPdfUrl(url);
        setEditPdfName(name);
      } else {
        setNewPdfUrl(url);
        setNewPdfName(name);
      }
    } catch (err: unknown) {
      console.error("PDF upload failed:", err);
      setSubmitError(err instanceof Error ? err.message : "PDFのアップロードに失敗しました");
    } finally {
      if (isEdit) {
        setIsEditUploadingPdf(false);
        if (editPdfInputRef.current) editPdfInputRef.current.value = "";
      } else {
        setIsUploadingPdf(false);
        if (pdfInputRef.current) pdfInputRef.current.value = "";
      }
    }
  };

  // 編集モーダルを開く
  const openEditModal = (rule: RuleItem) => {
    if (!effectiveCanEdit || (!isDemoMode && rule.id.startsWith("demo-"))) return;
    setEditingRule(rule);
    setEditTitle(rule.title);
    setEditContent(rule.content);
    setEditCategory(rule.category);
    setEditScope(rule.scope);
    setEditIsImportant(!!rule.isImportant);
    setEditImageUrl(rule.imageUrl || "");
    setEditPdfUrl(rule.pdfUrl || "");
    setEditPdfName(rule.pdfName || "");
    setSubmitError(null);
  };

  // 新規登録処理
  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveCanEdit || !newTitle.trim() || !newContent.trim()) return;

    try {
      setIsSubmitting(true);
      setSubmitError(null);
      const teamId = activeTeamId;

      const res = await fetch("/api/liff/rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamId,
          title: newTitle.trim(),
          content: newContent.trim(),
          category: newCategory,
          scope: newScope,
          isImportant: newIsImportant,
          imageUrl: newImageUrl.trim() || null,
          pdfUrl: newPdfUrl.trim() || null,
          pdfName: newPdfName.trim() || null,
          userId: profile?.userId,
        }),
      });

      const data = (await res.json()) as { success: boolean; error?: string };
      if (!data.success) {
        throw new Error(data.error || "ルール & 注意事項の登録に失敗しました");
      }

      invalidateLiffApiCache("/api/liff/rules");
      setIsCreateModalOpen(false);
      setNewTitle("");
      setNewContent("");
      setNewIsImportant(false);
      setNewImageUrl("");
      setNewPdfUrl("");
      setNewPdfName("");
      void loadRules();
    } catch (err: unknown) {
      console.error("Error creating rule:", err);
      setSubmitError(err instanceof Error ? err.message : "ルール & 注意事項の登録に失敗しました");
    } finally {
      setIsSubmitting(false);
    }
  };

  // 更新処理
  const handleUpdateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveCanEdit || !editingRule || !editTitle.trim() || !editContent.trim()) return;

    try {
      setIsSubmitting(true);
      setSubmitError(null);
      const teamId = activeTeamId;

      const res = await fetch(`/api/liff/rules/${editingRule.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamId,
          title: editTitle.trim(),
          content: editContent.trim(),
          category: editCategory,
          scope: editScope,
          isImportant: editIsImportant,
          imageUrl: editImageUrl.trim() || null,
          pdfUrl: editPdfUrl.trim() || null,
          pdfName: editPdfName.trim() || null,
        }),
      });

      const data = (await res.json()) as { success: boolean; error?: string };
      if (!data.success) {
        throw new Error(data.error || "ルール & 注意事項の更新に失敗しました");
      }

      invalidateLiffApiCache("/api/liff/rules");
      setEditingRule(null);
      void loadRules();
    } catch (err: unknown) {
      console.error("Error updating rule:", err);
      setSubmitError(
        err instanceof Error ? err.message : "ルール & 注意事項の更新に失敗しました"
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  // 削除処理
  const handleDeleteRule = async () => {
    if (!editingRule || !effectiveCanEdit) return;
    if (
      !(await requestConfirm({
        title: "ルール項目を削除しますか？",
        description: `「${editingRule.title}」を削除します。この操作は元に戻せません。`,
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
        `/api/liff/rules/${encodeURIComponent(editingRule.id)}?teamId=${encodeURIComponent(teamId)}`,
        {
          method: "DELETE",
        }
      );

      const data = (await res.json()) as { success: boolean; error?: string };
      if (!data.success) {
        throw new Error(data.error || "ルール & 注意事項の削除に失敗しました");
      }

      invalidateLiffApiCache("/api/liff/rules");
      setEditingRule(null);
      void loadRules();
    } catch (err: unknown) {
      console.error("Error deleting rule:", err);
      setSubmitError(
        err instanceof Error ? err.message : "ルール & 注意事項の削除に失敗しました"
      );
    } finally {
      setIsDeleting(false);
    }
  };

  const categories = [
    { id: "all", label: "すべて", icon: BookmarkCheck },
    { id: "match", label: "試合・遠征", icon: Trophy },
    { id: "carpool", label: "配車・送迎", icon: Car },
    { id: "duty", label: "当番・保護者", icon: ClipboardList },
    { id: "venue", label: "グラウンド", icon: MapPin },
    { id: "equipment", label: "用具・規定", icon: ShieldCheck },
    { id: "safety", label: "熱中症・安全", icon: Sun },
    { id: "emergency", label: "雨天・緊急", icon: CloudRain },
    { id: "general", label: "その他", icon: FileText },
  ];

  const toggleAccordion = (id: string) => {
    setOpenIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const filteredRules = rules.filter((rule) => {
    const matchesCategory = selectedCategory === "all" || rule.category === selectedCategory;
    const matchesScope = selectedScope === "all" || rule.scope === selectedScope;
    const matchesSearch =
      rule.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      rule.content.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesCategory && matchesScope && matchesSearch;
  });

  return (
    <div className="flex flex-col flex-1">
      <LiffHeader />

      <div className="p-4 space-y-4">
        {/* ページ内ヘッダー */}
        <LiffPageHeader
          title="チームルール・心得"
          subtitle="活動ルール・当番・配車の決まり"
          icon={
            <span className="w-8 h-8 rounded-xl bg-amber-500/12 text-amber-600 dark:text-amber-400 flex items-center justify-center font-black">
              <AlertTriangle className="w-4 h-4" />
            </span>
          }
          showBack
          shareData={{
            title: `【チームルール・心得】${currentTeam?.name || "チーム"} 活動ガイドライン一覧`,
            text: `試合・遠征・配車マナー・当番・用具規定・熱中症対策などのルール・心得はこちらから確認できます`,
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
            すべて ({rules.length})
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
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="キーワードで検索 (例: 遠征、用具...)"
              className="w-full pl-9.5 pr-8 py-2.5 rounded-2xl bg-card border border-border text-xs placeholder:text-muted-foreground/70 focus:outline-hidden focus:ring-2 focus:ring-primary/40 transition-all"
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
              title="新しいルール & 注意事項を追加"
            >
              <Plus className="w-4 h-4" />
              <span>追加</span>
            </button>
          )}
        </div>

        {/* 🏷️ カテゴリチップ一覧 */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 -mx-4 px-4 scrollbar-none">
          {categories.map((c) => {
            const Icon = c.icon;
            const isSelected = selectedCategory === c.id;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => setSelectedCategory(c.id)}
                className={`px-3 py-1.5 rounded-xl text-xs shrink-0 transition-all flex items-center gap-1.5 cursor-pointer ${
                  isSelected
                    ? "bg-primary/12 text-primary border border-primary/35 font-black shadow-2xs"
                    : "bg-card text-muted-foreground border border-border hover:text-foreground hover:bg-muted/50 font-bold"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{c.label}</span>
              </button>
            );
          })}
        </div>

        {/* 📋 ルール & 注意事項 セクションカード (A-3 Dark Solid Header Cap) */}
        <section className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden">
          <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-amber-500 px-4 py-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-7 h-7 rounded-xl bg-amber-500/20 text-amber-300 border border-amber-400/30 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <h2 className="text-xs sm:text-sm font-black text-white truncate">
                  {selectedCategory === "all"
                    ? "ルール & 注意事項一覧"
                    : `${categories.find((c) => c.id === selectedCategory)?.label || ""} のガイドライン`}
                </h2>
                <p className="text-[10px] font-bold text-slate-300 truncate">
                  項目をタップすると詳細・図解・PDFが開きます
                </p>
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-200 border border-slate-700 text-[11px] font-black shrink-0">
              {filteredRules.length}件
            </span>
          </div>

          <div className="p-4">
            {!hasLoaded && isLoading ? (
              <div className="flex flex-col items-center justify-center py-12 text-muted-foreground gap-2">
                <Loader2 className="w-6 h-6 animate-spin text-primary" />
                <span className="text-xs font-bold">ルール & 注意事項を読み込み中...</span>
              </div>
            ) : !hasLoaded && loadError ? (
              <LiffDataLoadErrorCard
                onRetry={() => void loadRules({ manualRetry: true })}
                isRetrying={isRetrying}
              />
            ) : filteredRules.length === 0 ? (
              <EmptyState
                icon={AlertTriangle}
                title="該当するルール & 注意事項が見つかりませんでした"
                description={
                  effectiveCanEdit
                    ? "検索条件を変更するか、新しいルール & 注意事項を登録してください。"
                    : "検索条件やカテゴリを変更して再度ご確認ください。"
                }
              />
            ) : (
              <div className="space-y-3">
                {filteredRules.map((rule) => {
                  const isOpen = openIds.includes(rule.id);
                  const isOrg = rule.scope === "organization";
                  const isImportant = !!rule.isImportant;

                  return (
                    <div
                      key={rule.id}
                      className={`rounded-2xl border border-border bg-card shadow-xs transition-all duration-200 overflow-hidden hover:border-primary/40 ${
                        isImportant ? "border-l-4 border-l-amber-500" : ""
                      } ${isOpen ? "ring-1 ring-primary/25" : ""}`}
                    >
                      {/* ヘッダー・開閉トグル */}
                      <div
                        onClick={() => toggleAccordion(rule.id)}
                        className="p-3.5 sm:p-4 cursor-pointer select-none flex items-start justify-between gap-3"
                      >
                        <div className="flex items-start gap-2.5 min-w-0 flex-1">
                          <span className="w-5 h-5 rounded-lg flex items-center justify-center text-xs font-black shrink-0 mt-0.5 bg-amber-500/12 text-amber-600 dark:text-amber-400">
                            {isImportant ? "🔥" : "⚠️"}
                          </span>

                          <div className="space-y-1 min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {/* 🔥 重要バッジ */}
                              {isImportant && (
                                <span className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 text-[9.5px] font-black shrink-0 flex items-center gap-0.5">
                                  <Flame className="w-3 h-3" />
                                  <span>重要</span>
                                </span>
                              )}

                              {/* スコープバッジ */}
                              <span
                                className={`px-2 py-0.5 rounded-md text-[9.5px] font-black shrink-0 ${
                                  isOrg
                                    ? "bg-primary/10 text-primary border border-primary/25"
                                    : "bg-muted text-muted-foreground border border-border"
                                }`}
                              >
                                {rule.scopeLabel}
                              </span>

                              {/* カテゴリバッジ */}
                              <span className="px-2 py-0.5 rounded-md bg-muted text-muted-foreground text-[9.5px] font-black shrink-0">
                                {rule.categoryLabel}
                              </span>

                              {/* 画像添付バッジ */}
                              {rule.imageUrl && (
                                <span className="px-1.5 py-0.5 rounded-md bg-primary/10 text-primary text-[9.5px] font-black shrink-0 flex items-center gap-0.5 border border-primary/25">
                                  <ImageIcon className="w-2.5 h-2.5" />
                                  <span>写真あり</span>
                                </span>
                              )}

                              {/* PDF添付バッジ */}
                              {rule.pdfUrl && (
                                <span className="px-1.5 py-0.5 rounded-md bg-rose-500/12 text-rose-600 dark:text-rose-400 text-[9.5px] font-black shrink-0 flex items-center gap-0.5 border border-rose-500/25">
                                  <FileText className="w-2.5 h-2.5" />
                                  <span>PDFあり</span>
                                </span>
                              )}
                            </div>

                            <h3 className="text-xs sm:text-sm font-black text-foreground leading-snug">
                              {rule.title}
                            </h3>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0 mt-0.5">
                          {effectiveCanEdit && (isDemoMode || !rule.id.startsWith("demo-")) && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openEditModal(rule);
                              }}
                              className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted active:scale-95 transition-all"
                              title="編集"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}

                          <div
                            className={`p-1.5 rounded-lg text-muted-foreground transition-transform duration-200 ${
                              isOpen ? "rotate-180 text-primary" : ""
                            }`}
                          >
                            <ChevronDown className="w-4 h-4" />
                          </div>
                        </div>
                      </div>

                      {/* 本文エリア */}
                      {isOpen && (
                        <div className="px-4 pb-4 pt-2.5 border-t border-border space-y-3 animate-in fade-in slide-in-from-top-1 duration-150">
                          <p className="text-xs sm:text-[13px] text-foreground/90 font-bold whitespace-pre-wrap leading-relaxed">
                            {rule.content}
                          </p>

                          {/* 📷 添付画像表示 */}
                          {rule.imageUrl && (
                            <div className="space-y-1.5 pt-1">
                              <div className="flex items-center justify-between text-[11px] font-bold text-muted-foreground">
                                <span className="flex items-center gap-1 font-black text-foreground/80">
                                  <ImageIcon className="w-3.5 h-3.5 text-primary" />
                                  <span>参考画像・図解</span>
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setPreviewImageModalUrl(rule.imageUrl || null)}
                                  className="text-primary hover:underline flex items-center gap-1 text-[11px] font-black cursor-pointer"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  <span>タップで拡大</span>
                                </button>
                              </div>
                              <div
                                onClick={() => setPreviewImageModalUrl(rule.imageUrl || null)}
                                className="relative overflow-hidden rounded-2xl border border-border bg-muted/35 cursor-pointer group flex items-center justify-center p-1"
                              >
                                <img
                                  src={rule.imageUrl}
                                  alt={rule.title}
                                  className="w-full h-auto object-contain max-h-80 sm:max-h-96 rounded-xl group-hover:scale-[1.01] transition-transform duration-200"
                                  loading="lazy"
                                  decoding="async"
                                />
                              </div>
                            </div>
                          )}

                          {/* 📄 添付PDF資料（インライン表示＆拡大・ダウンロード） */}
                          {rule.pdfUrl && (
                            <div className="space-y-2 pt-1">
                              <div className="flex items-center justify-between text-[11px] font-bold text-muted-foreground">
                                <span className="flex items-center gap-1.5 font-black text-foreground/80 min-w-0">
                                  <FileText className="w-3.5 h-3.5 text-primary shrink-0" />
                                  <span className="truncate">{rule.pdfName || "添付PDF資料"}</span>
                                </span>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setPreviewPdfModal({
                                        url: rule.pdfUrl!,
                                        name: rule.pdfName || "添付PDF資料.pdf",
                                      })
                                    }
                                    className="px-2 py-1 rounded-lg bg-primary/10 text-primary hover:bg-primary/20 flex items-center gap-1 text-[11px] font-black cursor-pointer transition-colors"
                                  >
                                    <Eye className="w-3 h-3" />
                                    <span>全画面</span>
                                  </button>
                                  {isValidHttpUrl(getExternalBrowserUrl(rule.pdfUrl)) && (
                                    <a
                                      href={getExternalBrowserUrl(rule.pdfUrl)}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="px-2 py-1 rounded-lg border border-border hover:bg-muted text-muted-foreground hover:text-foreground flex items-center gap-1 text-[11px] font-bold transition-colors"
                                    >
                                      <ExternalLink className="w-3 h-3" />
                                      <span>ブラウザ</span>
                                    </a>
                                  )}
                                </div>
                              </div>

                              {/* 📄 PDF インラインプレビュー (純白・黒余白ゼロ・A4比率) */}
                              <PdfCanvasViewer
                                url={rule.pdfUrl}
                                title={rule.pdfName || "添付PDF資料"}
                                aspectRatioA4={true}
                              />

                              {/* 補助ボタンバー */}
                              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 px-1 pt-0.5">
                                <span className="text-[10px] text-muted-foreground font-medium">
                                  💡 枠内でスクロール閲覧できます。表示されない場合は「ブラウザで開く」をお試しください。
                                </span>
                                <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
                                  {isValidHttpUrl(getExternalBrowserUrl(rule.pdfUrl)) && (
                                    <a
                                      href={getExternalBrowserUrl(rule.pdfUrl)}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="text-[10px] font-black text-primary hover:underline flex items-center gap-0.5"
                                    >
                                      <span>ブラウザで開く</span>
                                      <ExternalLink className="w-2.5 h-2.5" />
                                    </a>
                                  )}
                                  {isValidHttpUrl(getExternalBrowserUrl(rule.pdfUrl)) &&
                                    (isValidHttpUrl(getAbsoluteUrl(rule.pdfUrl)) ||
                                      rule.pdfUrl.startsWith("data:")) && (
                                      <span className="text-border">•</span>
                                    )}
                                  {(isValidHttpUrl(getAbsoluteUrl(rule.pdfUrl)) ||
                                    rule.pdfUrl.startsWith("data:")) && (
                                    <a
                                      href={
                                        rule.pdfUrl.startsWith("data:")
                                          ? rule.pdfUrl
                                          : getAbsoluteUrl(rule.pdfUrl)
                                      }
                                      download={rule.pdfName || "添付資料.pdf"}
                                      className="text-[10px] font-black text-muted-foreground hover:text-foreground flex items-center gap-0.5"
                                    >
                                      <span>保存</span>
                                      <Download className="w-2.5 h-2.5" />
                                    </a>
                                  )}
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        <div className="h-8 w-full shrink-0 pointer-events-none select-none" aria-hidden="true" />
      </div>

      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      {/* 🖼️ 画像拡大モーダル */}
      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      {mounted &&
        typeof document !== "undefined" &&
        previewImageModalUrl &&
        createPortal(
          <div
            onClick={() => setPreviewImageModalUrl(null)}
            className="fixed inset-0 z-[9999] bg-slate-950/70 flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-2xl rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden max-h-[90dvh] flex flex-col"
            >
              <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-amber-500 px-4 py-3 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-7 h-7 rounded-xl bg-amber-500/20 text-amber-300 border border-amber-400/30 flex items-center justify-center shrink-0">
                    <ImageIcon className="w-4 h-4" />
                  </span>
                  <h3 className="text-xs sm:text-sm font-black text-white truncate">
                    参考画像・図解の拡大表示
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewImageModalUrl(null)}
                  className="p-1.5 rounded-full text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4 bg-muted/35 flex items-center justify-center">
                <img
                  src={previewImageModalUrl}
                  alt="拡大画像"
                  className="max-h-[72dvh] max-w-full rounded-xl object-contain border border-border bg-card"
                />
              </div>

              <div className="shrink-0 px-4 py-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3 border-t border-border bg-card flex items-center justify-between gap-2">
                <span className="text-[10.5px] font-bold text-muted-foreground">
                  💡 ピンチ操作や長押しで保存できます
                </span>
                <button
                  type="button"
                  onClick={() => setPreviewImageModalUrl(null)}
                  className="px-4 py-2 rounded-xl bg-card border border-border text-foreground hover:bg-muted font-black text-xs transition-all cursor-pointer"
                >
                  閉じる
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      {/* 📄 PDF全画面閲覧モーダル */}
      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      {mounted &&
        typeof document !== "undefined" &&
        previewPdfModal &&
        createPortal(
          <div
            onClick={() => setPreviewPdfModal(null)}
            className="fixed inset-0 z-[9999] bg-slate-950/70 flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="relative w-full max-w-4xl h-[90dvh] max-h-[90dvh] rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden flex flex-col z-10"
            >
              <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-amber-500 px-4 py-3 flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-8 h-8 rounded-xl bg-amber-500/20 text-amber-300 border border-amber-400/30 flex items-center justify-center shrink-0">
                    <FileText className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-xs sm:text-sm font-black text-white truncate">
                      {previewPdfModal.name}
                    </h3>
                    <p className="text-[10px] text-slate-300 font-bold">PDFプレビュー表示</p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {isValidHttpUrl(getExternalBrowserUrl(previewPdfModal.url)) && (
                    <a
                      href={getExternalBrowserUrl(previewPdfModal.url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1.5 rounded-xl bg-primary/20 text-blue-300 border border-primary/40 hover:bg-primary/30 text-xs font-black flex items-center gap-1 transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">ブラウザで開く</span>
                    </a>
                  )}
                  {(isValidHttpUrl(getAbsoluteUrl(previewPdfModal.url)) ||
                    previewPdfModal.url.startsWith("data:")) && (
                    <a
                      href={
                        previewPdfModal.url.startsWith("data:")
                          ? previewPdfModal.url
                          : getAbsoluteUrl(previewPdfModal.url)
                      }
                      download={previewPdfModal.name}
                      className="px-2.5 py-1.5 rounded-xl bg-slate-800 text-slate-200 border border-slate-700 hover:bg-slate-700 hover:text-white text-xs font-black flex items-center gap-1 transition-colors"
                      title="ダウンロード"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">保存</span>
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => setPreviewPdfModal(null)}
                    className="p-1.5 rounded-full text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              <div className="flex-1 min-h-0 bg-muted/35 relative w-full overflow-y-auto p-2 sm:p-4 flex items-center justify-center">
                <div className="w-full max-w-2xl h-auto my-auto rounded-2xl overflow-hidden">
                  <PdfCanvasViewer
                    url={previewPdfModal.url}
                    title={previewPdfModal.name}
                    aspectRatioA4={true}
                  />
                </div>
              </div>

              <div className="shrink-0 px-4 py-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3 border-t border-border bg-card flex items-center justify-between gap-2">
                <span className="text-[10.5px] font-bold text-muted-foreground truncate">
                  {previewPdfModal.name}
                </span>
                <button
                  type="button"
                  onClick={() => setPreviewPdfModal(null)}
                  className="px-4 py-2 rounded-xl bg-card border border-border text-foreground hover:bg-muted font-black text-xs transition-all cursor-pointer shrink-0"
                >
                  閉じる
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      {/* ➕ 新規登録モーダル (ポータル描画・ボトムシート対応) */}
      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      {mounted &&
        typeof document !== "undefined" &&
        isCreateModalOpen &&
        createPortal(
          <div
            onClick={() => setIsCreateModalOpen(false)}
            className="fixed inset-0 z-[9999] bg-slate-950/70 flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150"
          >
            <form
              onSubmit={handleCreateRule}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden max-h-[90dvh] flex flex-col"
            >
              <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-amber-500 px-4 py-3 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2.5">
                  <span className="w-8 h-8 rounded-xl bg-amber-500/20 text-amber-300 border border-amber-400/30 flex items-center justify-center font-black">
                    <AlertTriangle className="w-4 h-4" />
                  </span>
                  <div>
                    <h3 className="text-sm font-black text-white">新しいルール & 注意事項の登録</h3>
                    <p className="text-[10px] text-slate-300 font-bold">
                      チーム共通ルールや活動上の注意を共有
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsCreateModalOpen(false)}
                  className="p-1.5 rounded-full text-slate-300 hover:text-white hover:bg-slate-800 transition-all cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 min-h-0 p-5 space-y-4 overflow-y-auto text-xs font-bold">
                {submitError && (
                  <div className="p-3 rounded-2xl bg-destructive/10 text-destructive text-xs font-bold flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{submitError}</span>
                  </div>
                )}

                {/* 🔥 重要バッジ・フラグ選択 */}
                <div
                  onClick={() => setNewIsImportant(!newIsImportant)}
                  className={`p-3 rounded-2xl border transition-all cursor-pointer flex items-center justify-between gap-3 select-none ${
                    newIsImportant
                      ? "bg-amber-500/12 border-amber-500/40 text-amber-700 dark:text-amber-300"
                      : "bg-muted/35 border-border text-muted-foreground hover:bg-muted"
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`w-7 h-7 rounded-xl flex items-center justify-center text-sm font-black ${
                        newIsImportant
                          ? "bg-amber-500/20 text-amber-700 dark:text-amber-300"
                          : "bg-muted text-muted-foreground"
                      }`}
                    >
                      <Flame className="w-4 h-4" />
                    </span>
                    <div>
                      <span className="font-black text-xs text-foreground block">
                        重要ルールに設定する
                      </span>
                      <span className="text-[10px] text-muted-foreground font-bold block">
                        一覧の上部に優先表示され、目立つ重要バッジが付きます
                      </span>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={newIsImportant}
                    onChange={(e) => setNewIsImportant(e.target.checked)}
                    onClick={(e) => e.stopPropagation()}
                    className="w-4 h-4 rounded accent-primary"
                  />
                </div>

                {/* スコープ選択 */}
                <div className="space-y-1.5">
                  <label className="text-muted-foreground">公開範囲</label>
                  <div className="grid grid-cols-2 gap-1 bg-muted/80 dark:bg-muted/50 p-1 rounded-2xl border border-border">
                    <button
                      type="button"
                      onClick={() => setNewScope("team")}
                      className={`py-2 px-3 rounded-xl text-xs transition-all cursor-pointer ${
                        newScope === "team"
                          ? "bg-card text-foreground shadow-sm border border-border font-black"
                          : "text-muted-foreground hover:text-foreground font-bold border border-transparent"
                      }`}
                    >
                      👥 {currentTeam?.teamName || "この編成"} のみ
                    </button>
                    <button
                      type="button"
                      onClick={() => setNewScope("organization")}
                      className={`py-2 px-3 rounded-xl text-xs transition-all cursor-pointer ${
                        newScope === "organization"
                          ? "bg-card text-foreground shadow-sm border border-border font-black"
                          : "text-muted-foreground hover:text-foreground font-bold border border-transparent"
                      }`}
                    >
                      🏢 チーム全体（共通）
                    </button>
                  </div>
                </div>

                {/* カテゴリ選択 */}
                <div className="space-y-1.5">
                  <label className="text-muted-foreground">カテゴリ</label>
                  <LiffSelect
                    value={newCategory}
                    onChange={setNewCategory}
                    options={RULE_CATEGORY_OPTIONS}
                    title="ルールカテゴリを選択"
                    accent="amber"
                    searchable={false}
                    className="w-full"
                  />
                </div>

                {/* タイトル */}
                <div className="space-y-1.5">
                  <label className="text-muted-foreground">タイトル</label>
                  <input
                    type="text"
                    required
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    placeholder="例: 配車時のチャイルドシート着用について"
                    className="w-full px-3 py-2.5 rounded-xl bg-card border border-border text-foreground font-bold focus:outline-hidden focus:ring-2 focus:ring-primary/40 placeholder:text-muted-foreground/60"
                  />
                </div>

                {/* 詳細内容 */}
                <div className="space-y-1.5">
                  <label className="text-muted-foreground">詳細内容・箇条書き</label>
                  <textarea
                    required
                    rows={5}
                    value={newContent}
                    onChange={(e) => setNewContent(e.target.value)}
                    placeholder="ルールや注意事項の詳しい内容や遵守事項を記入してください（箇条書き推奨）"
                    className="w-full px-3 py-2.5 rounded-xl bg-card border border-border text-foreground font-bold focus:outline-hidden focus:ring-2 focus:ring-primary/40 placeholder:text-muted-foreground/60 leading-relaxed"
                  />
                </div>

                {/* 📷 画像添付エリア */}
                <div className="space-y-2 p-3 rounded-2xl bg-muted/35 border border-border">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-foreground flex items-center gap-1.5">
                      <ImageIcon className="w-4 h-4 text-primary" />
                      <span>参考画像・図解の添付 (任意)</span>
                    </span>
                    {newImageUrl && (
                      <button
                        type="button"
                        onClick={() => setNewImageUrl("")}
                        className="text-[10px] text-destructive hover:underline font-bold cursor-pointer"
                      >
                        画像を削除
                      </button>
                    )}
                  </div>

                  {newImageUrl ? (
                    <div className="relative rounded-xl overflow-hidden border border-border bg-card max-h-40 flex items-center justify-center">
                      <img
                        src={newImageUrl}
                        alt="プレビュー"
                        loading="lazy"
                        decoding="async"
                        className="max-h-40 w-full object-cover"
                      />
                    </div>
                  ) : (
                    <div>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*"
                        onChange={(e) => handleImageUpload(e, false)}
                        className="hidden"
                      />
                      <button
                        type="button"
                        disabled={isUploadingImage}
                        onClick={() => fileInputRef.current?.click()}
                        className="w-full py-2.5 px-3 rounded-xl border border-dashed border-border hover:border-primary/40 bg-card hover:bg-muted/50 text-muted-foreground hover:text-foreground font-bold text-xs flex items-center justify-center gap-2 transition-all cursor-pointer"
                      >
                        {isUploadingImage ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin text-primary" />
                            <span>アップロード中...</span>
                          </>
                        ) : (
                          <>
                            <Upload className="w-4 h-4 text-primary" />
                            <span>写真・画像を選択または撮影</span>
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>

                {/* 📄 PDF添付エリア */}
                <div className="space-y-2 p-3 rounded-2xl bg-muted/35 border border-border">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-foreground flex items-center gap-1.5">
                      <FileText className="w-4 h-4 text-primary" />
                      <span>PDF資料・規約の添付 (任意)</span>
                    </span>
                    {newPdfUrl && (
                      <button
                        type="button"
                        onClick={() => {
                          setNewPdfUrl("");
                          setNewPdfName("");
                        }}
                        className="text-[10px] text-destructive hover:underline font-bold cursor-pointer"
                      >
                        PDFを削除
                      </button>
                    )}
                  </div>

                  {newPdfUrl ? (
                    <div className="flex items-center justify-between p-2.5 rounded-xl border border-border bg-card">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0">
                          <FileText className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-black text-foreground truncate">
                            {newPdfName || "添付PDFファイル"}
                          </p>
                          {(isValidHttpUrl(getAbsoluteUrl(newPdfUrl)) ||
                            newPdfUrl.startsWith("data:")) && (
                            <a
                              href={
                                newPdfUrl.startsWith("data:")
                                  ? newPdfUrl
                                  : getAbsoluteUrl(newPdfUrl)
                              }
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-[10px] text-primary hover:underline font-bold flex items-center gap-0.5 mt-0.5"
                            >
                              <span>プレビュー確認</span>
                              <ExternalLink className="w-2.5 h-2.5" />
                            </a>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setNewPdfUrl("");
                          setNewPdfName("");
                        }}
                        className="p-1.5 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <div>
                      <input
                        ref={pdfInputRef}
                        type="file"
                        accept="application/pdf,.pdf"
                        onChange={(e) => handlePdfUpload(e, false)}
                        className="hidden"
                      />
                      <button
                        type="button"
                        disabled={isUploadingPdf}
                        onClick={() => pdfInputRef.current?.click()}
                        className="w-full py-2.5 px-3 rounded-xl border border-dashed border-border hover:border-primary/40 bg-card hover:bg-muted/50 text-muted-foreground hover:text-foreground font-bold text-xs flex items-center justify-center gap-2 transition-all cursor-pointer"
                      >
                        {isUploadingPdf ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin text-primary" />
                            <span>アップロード中...</span>
                          </>
                        ) : (
                          <>
                            <Upload className="w-4 h-4 text-primary" />
                            <span>PDFファイルを選択 (規約・マニュアル等)</span>
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div className="shrink-0 px-5 py-3.5 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 border-t border-border bg-card flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsCreateModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl bg-card border border-border text-muted-foreground hover:bg-muted hover:text-foreground font-black text-xs transition-all cursor-pointer"
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting || !newTitle.trim() || !newContent.trim()}
                  className="px-5 py-2.5 rounded-xl bg-primary text-primary-foreground font-black text-xs shadow-xs hover:bg-primary/90 active:scale-95 disabled:opacity-50 transition-all flex items-center gap-1.5 cursor-pointer"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>登録中...</span>
                    </>
                  ) : (
                    <span>登録する</span>
                  )}
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}

      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      {/* ✏️ 編集・削除モーダル (ポータル描画・ボトムシート対応) */}
      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      {mounted &&
        typeof document !== "undefined" &&
        editingRule &&
        createPortal(
          <div
            onClick={() => setEditingRule(null)}
            className="fixed inset-0 z-[9999] bg-slate-950/70 flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150"
          >
            <form
              onSubmit={handleUpdateRule}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden max-h-[90dvh] flex flex-col"
            >
              <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-amber-500 px-4 py-3 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2.5">
                  <span className="w-8 h-8 rounded-xl bg-amber-500/20 text-amber-300 border border-amber-400/30 flex items-center justify-center font-black">
                    <Pencil className="w-4 h-4" />
                  </span>
                  <div>
                    <h3 className="text-sm font-black text-white">ルール & 注意事項の編集</h3>
                    <p className="text-[10px] text-slate-300 font-bold">内容の更新または削除</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingRule(null)}
                  className="p-1.5 rounded-full text-slate-300 hover:text-white hover:bg-slate-800 transition-all cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 min-h-0 p-5 space-y-4 overflow-y-auto text-xs font-bold">
                {submitError && (
                  <div className="p-3 rounded-2xl bg-destructive/10 text-destructive text-xs font-bold flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{submitError}</span>
                  </div>
                )}

                {/* 🔥 重要バッジ・フラグ選択 */}
                <div
                  onClick={() => setEditIsImportant(!editIsImportant)}
                  className={`p-3 rounded-2xl border transition-all cursor-pointer flex items-center justify-between gap-3 select-none ${
                    editIsImportant
                      ? "bg-amber-500/12 border-amber-500/40 text-amber-700 dark:text-amber-300"
                      : "bg-muted/35 border-border text-muted-foreground hover:bg-muted"
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`w-7 h-7 rounded-xl flex items-center justify-center text-sm font-black ${
                        editIsImportant
                          ? "bg-amber-500/20 text-amber-700 dark:text-amber-300"
                          : "bg-muted text-muted-foreground"
                      }`}
                    >
                      <Flame className="w-4 h-4" />
                    </span>
                    <div>
                      <span className="font-black text-xs text-foreground block">
                        重要ルールに設定する
                      </span>
                      <span className="text-[10px] text-muted-foreground font-bold block">
                        一覧の上部に優先表示され、目立つ重要バッジが付きます
                      </span>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={editIsImportant}
                    onChange={(e) => setEditIsImportant(e.target.checked)}
                    onClick={(e) => e.stopPropagation()}
                    className="w-4 h-4 rounded accent-primary"
                  />
                </div>

                {/* スコープ選択 */}
                <div className="space-y-1.5">
                  <label className="text-muted-foreground">公開範囲</label>
                  <div className="grid grid-cols-2 gap-1 bg-muted/80 dark:bg-muted/50 p-1 rounded-2xl border border-border">
                    <button
                      type="button"
                      onClick={() => setEditScope("team")}
                      className={`py-2 px-3 rounded-xl text-xs transition-all cursor-pointer ${
                        editScope === "team"
                          ? "bg-card text-foreground shadow-sm border border-border font-black"
                          : "text-muted-foreground hover:text-foreground font-bold border border-transparent"
                      }`}
                    >
                      👥 {currentTeam?.teamName || "この編成"} のみ
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditScope("organization")}
                      className={`py-2 px-3 rounded-xl text-xs transition-all cursor-pointer ${
                        editScope === "organization"
                          ? "bg-card text-foreground shadow-sm border border-border font-black"
                          : "text-muted-foreground hover:text-foreground font-bold border border-transparent"
                      }`}
                    >
                      🏢 チーム全体（共通）
                    </button>
                  </div>
                </div>

                {/* カテゴリ選択 */}
                <div className="space-y-1.5">
                  <label className="text-muted-foreground">カテゴリ</label>
                  <LiffSelect
                    value={editCategory}
                    onChange={setEditCategory}
                    options={RULE_CATEGORY_OPTIONS}
                    title="ルールカテゴリを選択"
                    accent="amber"
                    searchable={false}
                    className="w-full"
                  />
                </div>

                {/* タイトル */}
                <div className="space-y-1.5">
                  <label className="text-muted-foreground">タイトル</label>
                  <input
                    type="text"
                    required
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl bg-card border border-border text-foreground font-bold focus:outline-hidden focus:ring-2 focus:ring-primary/40"
                  />
                </div>

                {/* 詳細内容 */}
                <div className="space-y-1.5">
                  <label className="text-muted-foreground">詳細内容</label>
                  <textarea
                    required
                    rows={5}
                    value={editContent}
                    onChange={(e) => setEditContent(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl bg-card border border-border text-foreground font-bold focus:outline-hidden focus:ring-2 focus:ring-primary/40 leading-relaxed"
                  />
                </div>

                {/* 📷 画像添付エリア */}
                <div className="space-y-2 p-3 rounded-2xl bg-muted/35 border border-border">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-foreground flex items-center gap-1.5">
                      <ImageIcon className="w-4 h-4 text-primary" />
                      <span>参考画像・図解の添付 (任意)</span>
                    </span>
                    {editImageUrl && (
                      <button
                        type="button"
                        onClick={() => setEditImageUrl("")}
                        className="text-[10px] text-destructive hover:underline font-bold cursor-pointer"
                      >
                        画像を削除
                      </button>
                    )}
                  </div>

                  {editImageUrl ? (
                    <div className="relative rounded-xl overflow-hidden border border-border bg-card max-h-40 flex items-center justify-center">
                      <img
                        src={editImageUrl}
                        alt="プレビュー"
                        loading="lazy"
                        decoding="async"
                        className="max-h-40 w-full object-cover"
                      />
                    </div>
                  ) : (
                    <div>
                      <input
                        ref={editFileInputRef}
                        type="file"
                        accept="image/*"
                        onChange={(e) => handleImageUpload(e, true)}
                        className="hidden"
                      />
                      <button
                        type="button"
                        disabled={isEditUploadingImage}
                        onClick={() => editFileInputRef.current?.click()}
                        className="w-full py-2.5 px-3 rounded-xl border border-dashed border-border hover:border-primary/40 bg-card hover:bg-muted/50 text-muted-foreground hover:text-foreground font-bold text-xs flex items-center justify-center gap-2 transition-all cursor-pointer"
                      >
                        {isEditUploadingImage ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin text-primary" />
                            <span>アップロード中...</span>
                          </>
                        ) : (
                          <>
                            <Upload className="w-4 h-4 text-primary" />
                            <span>写真・画像を選択または撮影</span>
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>

                {/* 📄 PDF添付エリア */}
                <div className="space-y-2 p-3 rounded-2xl bg-muted/35 border border-border">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-foreground flex items-center gap-1.5">
                      <FileText className="w-4 h-4 text-primary" />
                      <span>PDF資料・規約の添付 (任意)</span>
                    </span>
                    {editPdfUrl && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditPdfUrl("");
                          setEditPdfName("");
                        }}
                        className="text-[10px] text-destructive hover:underline font-bold cursor-pointer"
                      >
                        PDFを削除
                      </button>
                    )}
                  </div>

                  {editPdfUrl ? (
                    <div className="flex items-center justify-between p-2.5 rounded-xl border border-border bg-card">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0">
                          <FileText className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-black text-foreground truncate">
                            {editPdfName || "添付PDFファイル"}
                          </p>
                          {(isValidHttpUrl(getAbsoluteUrl(editPdfUrl)) ||
                            editPdfUrl.startsWith("data:")) && (
                            <a
                              href={
                                editPdfUrl.startsWith("data:")
                                  ? editPdfUrl
                                  : getAbsoluteUrl(editPdfUrl)
                              }
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-[10px] text-primary hover:underline font-bold flex items-center gap-0.5 mt-0.5"
                            >
                              <span>プレビュー確認</span>
                              <ExternalLink className="w-2.5 h-2.5" />
                            </a>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setEditPdfUrl("");
                          setEditPdfName("");
                        }}
                        className="p-1.5 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <div>
                      <input
                        ref={editPdfInputRef}
                        type="file"
                        accept="application/pdf,.pdf"
                        onChange={(e) => handlePdfUpload(e, true)}
                        className="hidden"
                      />
                      <button
                        type="button"
                        disabled={isEditUploadingPdf}
                        onClick={() => editPdfInputRef.current?.click()}
                        className="w-full py-2.5 px-3 rounded-xl border border-dashed border-border hover:border-primary/40 bg-card hover:bg-muted/50 text-muted-foreground hover:text-foreground font-bold text-xs flex items-center justify-center gap-2 transition-all cursor-pointer"
                      >
                        {isEditUploadingPdf ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin text-primary" />
                            <span>アップロード中...</span>
                          </>
                        ) : (
                          <>
                            <Upload className="w-4 h-4 text-primary" />
                            <span>PDFファイルを選択 (規約・マニュアル等)</span>
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div className="shrink-0 px-5 py-3.5 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 border-t border-border bg-card flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={handleDeleteRule}
                  disabled={isDeleting}
                  className="px-3 py-2 rounded-xl border border-rose-500 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 font-black text-xs transition-all flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>削除</span>
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingRule(null)}
                    className="px-4 py-2.5 rounded-xl bg-card border border-border text-muted-foreground hover:bg-muted hover:text-foreground font-black text-xs transition-all cursor-pointer"
                  >
                    キャンセル
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmitting || !editTitle.trim() || !editContent.trim()}
                    className="px-5 py-2.5 rounded-xl bg-primary text-primary-foreground font-black text-xs shadow-xs hover:bg-primary/90 active:scale-95 disabled:opacity-50 transition-all flex items-center gap-1.5 cursor-pointer"
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>更新中...</span>
                      </>
                    ) : (
                      <span>保存する</span>
                    )}
                  </button>
                </div>
              </div>
            </form>
          </div>,
          document.body
        )}
      {confirmDialogNode}
    </div>
  );
}
