// filepath: src/app/liff/documents/page.tsx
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
  FileText,
  Search,
  Plus,
  X,
  Building2,
  Users2,
  ExternalLink,
  Loader2,
  AlertCircle,
  UploadCloud,
  Link2,
  Paperclip,
  Pencil,
  Trash2,
  Eye,
  ImageIcon,
  Download,
  FileSpreadsheet,
  BookOpen,
} from "lucide-react";
import type { RulesGuideTabId } from "@/lib/liff/baseball-rules-guide-data";
import {
  isImageDocumentSource,
  isPdfDocumentSource,
} from "@/lib/liff/pdf-viewer-utils";
const PdfCanvasViewer = dynamic(
  () => import("@/components/common/PdfCanvasViewer").then((m) => m.PdfCanvasViewer),
  { ssr: false }
);
const OfficialBaseballRulesGuideModal = dynamic(
  () =>
    import("@/components/liff/OfficialBaseballRulesGuideModal").then(
      (m) => m.OfficialBaseballRulesGuideModal
    ),
  { ssr: false }
);

interface TeamDocument {
  id: string;
  title: string;
  category: string;
  categoryLabel: string;
  fileType: string;
  fileSize: string;
  updatedAt: string;
  description: string;
  fileUrl: string;
  scope: "organization" | "team";
  scopeLabel: string;
}

const DOCUMENT_CATEGORY_OPTIONS: ReadonlyArray<LiffSelectOption> = [
  { value: "rules", label: "規約・会則" },
  { value: "match", label: "大会・試合" },
  { value: "manual", label: "配車・当番" },
  { value: "equipment", label: "用具・服装" },
  { value: "trip", label: "遠征・合宿" },
  { value: "insurance", label: "保険・安全" },
  { value: "form", label: "届出書類" },
  { value: "other", label: "その他" },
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

export default function LiffDocumentsPage() {
  const { currentTeam, profile } = useLiff();
  const { canEditSchedule, canManageTeam, isDemoMode } = useLiffPermissions();
  const effectiveCanEdit = canEditSchedule || canManageTeam || isDemoMode;

  const activeTeamId = currentTeam?.id || readStoredTeamIdFallback() || "demo-team";

  const initialCachedDocs = React.useMemo(() => {
    if (typeof window === "undefined") return null;
    return peekLiffApiCache<{ success: boolean; documents?: TeamDocument[] }>(
      `/api/liff/documents?teamId=${encodeURIComponent(activeTeamId)}`
    );
  }, [activeTeamId]);

  const [documents, setDocuments] = useState<TeamDocument[]>(
    () => initialCachedDocs?.documents ?? []
  );
  const [hasLoaded, setHasLoaded] = useState<boolean>(
    () => Array.isArray(initialCachedDocs?.documents)
  );
  const [isLoading, setIsLoading] = useState<boolean>(
    () => !Array.isArray(initialCachedDocs?.documents)
  );
  const [loadError, setLoadError] = useState<boolean>(false);
  const [isRetrying, setIsRetrying] = useState<boolean>(false);
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [selectedScope, setSelectedScope] = useState<"all" | "organization" | "team">("all");
  const [selectedFileType, setSelectedFileType] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");

  const hasLoadedRef = useRef<boolean>(hasLoaded);
  hasLoadedRef.current = hasLoaded;
  const docsCountRef = useRef<number>(documents.length);
  docsCountRef.current = documents.length;
  const loadedTeamIdRef = useRef<string>(
    Array.isArray(initialCachedDocs?.documents) ? activeTeamId : ""
  );

  // 新規登録モーダル用ステート
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [uploadMode, setUploadMode] = useState<"file" | "url">("file");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [newTitle, setNewTitle] = useState("");
  const [newCategory, setNewCategory] = useState("rules");
  const [newScope, setNewScope] = useState<"organization" | "team">("team");
  const [newFileUrl, setNewFileUrl] = useState("");
  const [newFileType, setNewFileType] = useState("PDF");
  const [newDescription, setNewDescription] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // プレビューモーダル用ステート
  const [previewDoc, setPreviewDoc] = useState<TeamDocument | null>(null);
  const [isRulesGuideOpen, setIsRulesGuideOpen] = useState(false);
  const [rulesGuideTab, setRulesGuideTab] = useState<RulesGuideTabId>("chapter9");

  // 編集モーダル用ステート
  const [editingDoc, setEditingDoc] = useState<TeamDocument | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editCategory, setEditCategory] = useState("rules");
  const [editScope, setEditScope] = useState<"organization" | "team">("team");
  const [editFileUrl, setEditFileUrl] = useState("");
  const [editFileType, setEditFileType] = useState("PDF");
  const [editFileSize, setEditFileSize] = useState("WEB");
  const [editDescription, setEditDescription] = useState("");
  const [editUploadMode, setEditUploadMode] = useState<"current" | "file" | "url">("current");
  const [editSelectedFile, setEditSelectedFile] = useState<File | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const editFileInputRef = useRef<HTMLInputElement>(null);
  const { requestConfirm, confirmDialogNode } = useLiffConfirmDialog();

  useEffect(() => {
    setMounted(true);
  }, []);

  const loadDocuments = useCallback(
    async (options?: { manualRetry?: boolean }) => {
      const tid = activeTeamId;
      const url = `/api/liff/documents?teamId=${encodeURIComponent(tid)}`;
      const isSameTeamLoaded =
        loadedTeamIdRef.current === tid &&
        (hasLoadedRef.current || docsCountRef.current > 0);
      const cached = peekLiffApiCache<{ success: boolean; documents?: TeamDocument[] }>(url);
      const hasCachedArray = Array.isArray(cached?.documents);

      if (hasCachedArray) {
        setDocuments(cached!.documents!);
        loadedTeamIdRef.current = tid;
        setHasLoaded(true);
        setIsLoading(false);
        setLoadError(false);
      } else if (!isSameTeamLoaded) {
        setDocuments([]);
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
          documents?: TeamDocument[];
          error?: string;
        };
        if (!data.success || !Array.isArray(data.documents)) {
          throw new Error(data.error || "資料の取得に失敗しました");
        }
        setDocuments(data.documents);
        loadedTeamIdRef.current = tid;
        setHasLoaded(true);
        setLoadError(false);
      } catch (err) {
        console.error("Failed to fetch documents:", err);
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
    void loadDocuments();
  }, [loadDocuments]);

  useLiffAutoRetryOnResume(loadError && !hasLoaded, () => {
    void loadDocuments({ manualRetry: true });
  });

  // 新規作成ファイル選択
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSelectedFile(file);

    if (!newTitle.trim()) {
      const nameWithoutExt = file.name.replace(/\.[^/.]+$/, "");
      setNewTitle(nameWithoutExt);
    }

    const ext = file.name.split(".").pop()?.toLowerCase() || "";
    const isExcel =
      ["xls", "xlsx", "csv", "xlsm"].includes(ext) ||
      file.type.includes("sheet") ||
      file.type.includes("excel") ||
      file.type.includes("csv");
    const isWord =
      ["doc", "docx"].includes(ext) || file.type.includes("word");
    const isImg =
      ["png", "jpg", "jpeg", "webp", "gif"].includes(ext) ||
      file.type.startsWith("image/");
    const isPpt =
      ["ppt", "pptx"].includes(ext) || file.type.includes("presentation");

    if (isExcel) setNewFileType("XLSX");
    else if (isWord) setNewFileType("DOCX");
    else if (isImg) setNewFileType("IMG");
    else if (isPpt) setNewFileType("PPTX");
    else setNewFileType("PDF");
  };

  // 編集時ファイル選択
  const handleEditFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setEditSelectedFile(file);

    const ext = file.name.split(".").pop()?.toLowerCase() || "";
    const isExcel =
      ["xls", "xlsx", "csv", "xlsm"].includes(ext) ||
      file.type.includes("sheet") ||
      file.type.includes("excel") ||
      file.type.includes("csv");
    const isWord =
      ["doc", "docx"].includes(ext) || file.type.includes("word");
    const isImg =
      ["png", "jpg", "jpeg", "webp", "gif"].includes(ext) ||
      file.type.startsWith("image/");
    const isPpt =
      ["ppt", "pptx"].includes(ext) || file.type.includes("presentation");

    if (isExcel) setEditFileType("XLSX");
    else if (isWord) setEditFileType("DOCX");
    else if (isImg) setEditFileType("IMG");
    else if (isPpt) setEditFileType("PPTX");
    else setEditFileType("PDF");
  };

  // 編集モーダルを開く
  const openEditModal = (doc: TeamDocument) => {
    if (!effectiveCanEdit || (!isDemoMode && doc.id.startsWith("demo-"))) return;
    setEditingDoc(doc);
    setEditTitle(doc.title);
    setEditCategory(doc.category);
    setEditScope(doc.scope);
    setEditFileUrl(doc.fileUrl);
    const isExcelDoc = doc.fileType === "XLSX" || Boolean(doc.fileUrl.match(/\.(xlsx?|csv|xlsm)($|\?)/i));
    const isDocxDoc = doc.fileType === "DOCX" || Boolean(doc.fileUrl.match(/\.docx?($|\?)/i));
    const isImgDoc = isImageDocumentSource(doc.fileType, doc.fileUrl);
    const isPdfDoc = isPdfDocumentSource(doc.fileType, doc.fileUrl);
    setEditFileType(isExcelDoc ? "XLSX" : isDocxDoc ? "DOCX" : isImgDoc ? "IMG" : isPdfDoc ? "PDF" : (doc.fileType || "PDF"));
    setEditFileSize(doc.fileSize);
    setEditDescription(doc.description || "");
    setEditUploadMode("current");
    setEditSelectedFile(null);
    setSubmitError(null);
  };

  // ファイルをBase64文字列に変換するヘルパー関数
  const fileToBase64 = (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = (error) => reject(error);
    });
  };

  // 新規登録処理
  const handleCreateDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveCanEdit || !newTitle.trim()) return;

    try {
      setIsSubmitting(true);
      setSubmitError(null);
      const teamId = activeTeamId;

      let finalFileUrl = newFileUrl.trim();
      let finalFileType = newFileType;
      let finalFileSize = "WEB";

      if (uploadMode === "file") {
        if (!selectedFile) {
          throw new Error("アップロードするファイルを選択してください");
        }

        const sizeBytes = selectedFile.size || 0;
        finalFileSize = sizeBytes >= 1024 * 1024 
          ? `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB` 
          : `${Math.max(1, Math.round(sizeBytes / 1024))} KB`;

        let uploadSuccess = false;

        // 🌟 1. R2アップロードを試行
        try {
          const formData = new FormData();
          formData.append("file", selectedFile);
          formData.append("teamId", teamId);

          const uploadRes = await fetch(
            `/api/liff/documents/upload?teamId=${encodeURIComponent(teamId)}`,
            {
              method: "POST",
              body: formData,
            }
          );

          if (uploadRes.ok) {
            const uploadData = (await uploadRes.json()) as {
              success: boolean;
              fileUrl?: string;
              fileType?: string;
              fileSize?: string;
            };

            if (uploadData.success && uploadData.fileUrl) {
              finalFileUrl = uploadData.fileUrl;
              if (uploadData.fileType) finalFileType = uploadData.fileType;
              if (uploadData.fileSize) finalFileSize = uploadData.fileSize;
              uploadSuccess = true;
            }
          }
        } catch (uploadErr) {
          console.warn("R2 upload endpoint failed, falling back to data URL:", uploadErr);
        }

        // 🌟 2. アップロードAPIが未応答/失敗した場合は Base64 Data URL でフォールバック保存
        if (!uploadSuccess) {
          try {
            finalFileUrl = await fileToBase64(selectedFile);
          } catch {
            throw new Error("ファイルの読み込みに失敗しました。もう一度お試しください。");
          }
        }
      } else {
        if (!finalFileUrl || !isValidHttpUrl(finalFileUrl)) {
          throw new Error("http:// または https:// で始まる有効な資料URLを入力してください");
        }
      }

      const res = await fetch("/api/liff/documents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamId,
          title: newTitle.trim(),
          category: newCategory,
          scope: newScope,
          fileUrl: finalFileUrl,
          fileType: finalFileType,
          fileSize: finalFileSize,
          description: newDescription.trim(),
          userId: profile?.userId,
        }),
      });

      if (!res.ok) {
        const errText = await res.text();
        throw new Error(errText || "資料の登録に失敗しました");
      }

      const data = (await res.json()) as { success: boolean; error?: string };
      if (!data.success) {
        throw new Error(data.error || "登録に失敗しました");
      }

      invalidateLiffApiCache("/api/liff/documents");
      setIsCreateModalOpen(false);
      setSelectedFile(null);
      setNewTitle("");
      setNewFileUrl("");
      setNewDescription("");
      void loadDocuments();
    } catch (err: unknown) {
      console.error("Error creating document:", err);
      setSubmitError(err instanceof Error ? err.message : "資料の登録に失敗しました");
    } finally {
      setIsSubmitting(false);
    }
  };

  // 更新処理
  const handleUpdateDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveCanEdit || !editingDoc || !editTitle.trim()) return;

    try {
      setIsSubmitting(true);
      setSubmitError(null);
      const teamId = activeTeamId;

      let finalFileUrl = editFileUrl.trim();
      let finalFileType = editFileType;
      let finalFileSize = editFileSize;

      if (editUploadMode === "url" && (!finalFileUrl || !isValidHttpUrl(finalFileUrl))) {
        throw new Error("http:// または https:// で始まる有効な資料URLを入力してください");
      }

      if (editUploadMode === "file" && editSelectedFile) {
        const sizeBytes = editSelectedFile.size || 0;
        finalFileSize = sizeBytes >= 1024 * 1024 
          ? `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB` 
          : `${Math.max(1, Math.round(sizeBytes / 1024))} KB`;

        let uploadSuccess = false;

        try {
          const formData = new FormData();
          formData.append("file", editSelectedFile);
          formData.append("teamId", teamId);

          const uploadRes = await fetch(
            `/api/liff/documents/upload?teamId=${encodeURIComponent(teamId)}`,
            {
              method: "POST",
              body: formData,
            }
          );

          if (uploadRes.ok) {
            const uploadData = (await uploadRes.json()) as {
              success: boolean;
              fileUrl?: string;
              fileType?: string;
              fileSize?: string;
            };

            if (uploadData.success && uploadData.fileUrl) {
              finalFileUrl = uploadData.fileUrl;
              if (uploadData.fileType) finalFileType = uploadData.fileType;
              if (uploadData.fileSize) finalFileSize = uploadData.fileSize;
              uploadSuccess = true;
            }
          }
        } catch (uploadErr) {
          console.warn("R2 edit upload failed, fallback to base64:", uploadErr);
        }

        if (!uploadSuccess) {
          try {
            finalFileUrl = await fileToBase64(editSelectedFile);
          } catch {
            throw new Error("ファイルの読み込みに失敗しました");
          }
        }
      }

      const res = await fetch(`/api/liff/documents/${editingDoc.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamId,
          title: editTitle.trim(),
          category: editCategory,
          scope: editScope,
          fileUrl: finalFileUrl,
          fileType: finalFileType,
          fileSize: finalFileSize,
          description: editDescription.trim(),
        }),
      });

      const data = (await res.json()) as { success: boolean; error?: string };
      if (!data.success) {
        throw new Error(data.error || "資料の更新に失敗しました");
      }

      invalidateLiffApiCache("/api/liff/documents");
      setEditingDoc(null);
      void loadDocuments();
    } catch (err: unknown) {
      console.error("Error updating document:", err);
      setSubmitError(err instanceof Error ? err.message : "資料の更新に失敗しました");
    } finally {
      setIsSubmitting(false);
    }
  };

  // 削除処理
  const handleDeleteDocument = async () => {
    if (!editingDoc || !effectiveCanEdit) return;
    if (
      !(await requestConfirm({
        title: "配布資料を削除しますか？",
        description: `「${editingDoc.title}」を削除します。この操作は元に戻せません。`,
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
        `/api/liff/documents/${encodeURIComponent(editingDoc.id)}?teamId=${encodeURIComponent(teamId)}`,
        {
          method: "DELETE",
        }
      );

      const data = (await res.json()) as { success: boolean; error?: string };
      if (!data.success) {
        throw new Error(data.error || "資料の削除に失敗しました");
      }

      invalidateLiffApiCache("/api/liff/documents");
      setEditingDoc(null);
      void loadDocuments();
    } catch (err: unknown) {
      console.error("Error deleting document:", err);
      setSubmitError(err instanceof Error ? err.message : "資料の削除に失敗しました");
    } finally {
      setIsDeleting(false);
    }
  };

  const categories = [
    { id: "all", label: "すべて" },
    { id: "match", label: "大会・試合" },
    { id: "rules", label: "規約・会則" },
    { id: "manual", label: "配車・当番" },
    { id: "equipment", label: "用具・服装" },
    { id: "trip", label: "遠征・合宿" },
    { id: "insurance", label: "保険・安全" },
    { id: "form", label: "届出書類" },
    { id: "other", label: "その他" },
  ];

  const filteredDocs = documents.filter((doc) => {
    const matchesCategory = selectedCategory === "all" || doc.category === selectedCategory;
    const matchesScope = selectedScope === "all" || doc.scope === selectedScope;
    const isExcelDoc = doc.fileType === "XLSX" || Boolean(doc.fileUrl.match(/\.(xlsx?|csv|xlsm)($|\?)/i));
    const isPdfDoc = isPdfDocumentSource(doc.fileType, doc.fileUrl);
    const isWordDoc = doc.fileType === "DOCX" || Boolean(doc.fileUrl.match(/\.docx?($|\?)/i));
    const isImgDoc = isImageDocumentSource(doc.fileType, doc.fileUrl);

    const matchesFileType =
      selectedFileType === "all" ||
      (selectedFileType === "XLSX" && isExcelDoc) ||
      (selectedFileType === "PDF" && isPdfDoc) ||
      (selectedFileType === "DOCX" && isWordDoc) ||
      (selectedFileType === "IMG" && isImgDoc);

    const matchesSearch =
      doc.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      doc.description.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesCategory && matchesScope && matchesFileType && matchesSearch;
  });

  return (
    <div className="flex flex-col flex-1">
      <LiffHeader />

      <div className="p-4 space-y-4">
        {/* ページ内ヘッダー */}
        <LiffPageHeader
          title="配布資料・書類"
          subtitle="規約・マニュアル・各種様式"
          icon={
            <span className="w-8 h-8 rounded-xl bg-amber-500/12 text-amber-600 dark:text-amber-400 flex items-center justify-center font-black">
              <FileText className="w-4 h-4" />
            </span>
          }
          showBack
          shareData={{
            title: `【配布資料・書類】各種規約・マニュアル一覧`,
            text: `チーム規約、配車ガイド、用具規定などの配布資料はこちらから閲覧できます`,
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
            すべて ({documents.length})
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
              placeholder="資料名やキーワードで検索..."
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
                setSelectedFile(null);
                setSubmitError(null);
              }}
              className="h-10 px-3.5 rounded-2xl bg-primary text-primary-foreground font-black text-xs shadow-xs hover:bg-primary/90 active:scale-95 transition-all flex items-center gap-1.5 shrink-0 cursor-pointer"
              title="新しいチーム資料を追加"
            >
              <Plus className="w-4 h-4" />
              <span>追加</span>
            </button>
          )}
        </div>

        {/* 形式フィルター (すべて / Excel / PDF / Word / 画像) */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 -mx-4 px-4 scrollbar-none">
          {[
            { id: "all", label: "すべての形式", icon: FileText },
            { id: "XLSX", label: "Excel (表計算)", icon: FileSpreadsheet },
            { id: "PDF", label: "PDF", icon: FileText },
            { id: "DOCX", label: "Word (文書)", icon: FileText },
            { id: "IMG", label: "画像", icon: ImageIcon },
          ].map((type) => {
            const Icon = type.icon;
            const isSelected = selectedFileType === type.id;
            return (
              <button
                key={type.id}
                type="button"
                onClick={() => setSelectedFileType(type.id)}
                className={`px-3 py-1.5 rounded-xl text-xs shrink-0 transition-all flex items-center gap-1.5 cursor-pointer ${
                  isSelected
                    ? "bg-primary/12 text-primary border border-primary/35 font-black shadow-2xs"
                    : "bg-card text-muted-foreground border border-border hover:text-foreground hover:bg-muted/50 font-bold"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{type.label}</span>
              </button>
            );
          })}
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

        {isRulesGuideOpen && (
          <OfficialBaseballRulesGuideModal
            isOpen={isRulesGuideOpen}
            onClose={() => setIsRulesGuideOpen(false)}
            initialTab={rulesGuideTab}
            initialQuery={searchQuery}
          />
        )}

        {/* 📘 常設公式リファレンス：公認野球規則 ＆ スコア判定ガイド (A-3 Solid Card) */}
        {(selectedCategory === "all" ||
          selectedCategory === "rules" ||
          selectedCategory === "match") &&
          (selectedFileType === "all" || selectedFileType === "PDF") && (
            <section className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden">
              <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-amber-500 px-4 py-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-7 h-7 rounded-xl bg-amber-500/20 text-amber-300 border border-amber-400/35 flex items-center justify-center shrink-0">
                    <BookOpen className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <h2 className="text-xs sm:text-sm font-black text-white truncate">
                      公認野球規則 ＆ スコア判定ガイド
                    </h2>
                    <p className="text-[10px] font-bold text-slate-300 truncate">
                      第9章（9.01〜9.22 全22条）・重要試合ルール・実例Q&A
                    </p>
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded-md bg-amber-500 text-slate-950 text-[10px] font-black shrink-0">
                  常設ガイド
                </span>
              </div>

              <div className="p-3.5 space-y-2.5">
                <p className="text-xs font-bold text-muted-foreground leading-relaxed">
                  振り逃げ・インフィールドフライ・タイムプレー・自責点・勝敗/セーブ条件・規定打席特例など、現場とスコア記入で迷いやすい公認野球規則を検索＆A4携行PDF出力できます。
                </p>

                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setRulesGuideTab("chapter9");
                      setIsRulesGuideOpen(true);
                    }}
                    className="h-9 px-1.5 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-[10.5px] sm:text-[11px] font-black whitespace-nowrap flex items-center justify-center gap-1 shadow-2xs active:scale-95 transition-all cursor-pointer"
                  >
                    <BookOpen className="w-3.5 h-3.5 shrink-0" />
                    <span>第9章 記録規則</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRulesGuideTab("game_rules");
                      setIsRulesGuideOpen(true);
                    }}
                    className="h-9 px-1.5 rounded-xl bg-card hover:bg-muted border border-border text-foreground text-[10.5px] sm:text-[11px] font-black whitespace-nowrap flex items-center justify-center gap-1 active:scale-95 transition-all cursor-pointer"
                  >
                    <span>試合ルール</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRulesGuideTab("case_qa");
                      setIsRulesGuideOpen(true);
                    }}
                    className="h-9 px-1.5 rounded-xl bg-card hover:bg-muted border border-border text-foreground text-[10.5px] sm:text-[11px] font-black whitespace-nowrap flex items-center justify-center gap-1 active:scale-95 transition-all cursor-pointer"
                  >
                    <span>実例 Q&A・PDF</span>
                  </button>
                </div>
              </div>
            </section>
          )}

        {/* 📋 チーム資料 セクションカード (A-3 Dark Solid Header Cap) */}
        <section className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden">
          <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-amber-500 px-4 py-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-7 h-7 rounded-xl bg-amber-500/20 text-amber-300 border border-amber-400/30 flex items-center justify-center shrink-0">
                <FileText className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <h2 className="text-xs sm:text-sm font-black text-white truncate">
                  {selectedCategory === "all"
                    ? "チーム資料一覧"
                    : `${categories.find((cat) => cat.id === selectedCategory)?.label || ""} の資料`}
                </h2>
                <p className="text-[10px] font-bold text-slate-300 truncate">
                  Excel・PDF・Word・写真資料の閲覧・ダウンロード
                </p>
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-200 border border-slate-700 text-[11px] font-black shrink-0">
              {filteredDocs.length}件
            </span>
          </div>

          <div className="p-4">
            {/* ローディング */}
            {!hasLoaded && isLoading ? (
              <div className="flex flex-col items-center justify-center py-12 text-muted-foreground space-y-2">
                <Loader2 className="w-6 h-6 animate-spin text-primary" />
                <span className="text-xs font-bold">資料を読み込み中...</span>
              </div>
            ) : !hasLoaded && loadError ? (
              <LiffDataLoadErrorCard
                onRetry={() => void loadDocuments({ manualRetry: true })}
                isRetrying={isRetrying}
              />
            ) : filteredDocs.length === 0 ? (
              <EmptyState
                icon={FileText}
                title="登録されている資料はありません"
                description={
                  effectiveCanEdit
                    ? "上の「追加」ボタンからExcel・PDF・写真を直接アップロードできます。"
                    : "検索条件を変更するか、資料の公開をお待ちください。"
                }
              />
            ) : (
              /* 資料カード一覧 */
              <div className="space-y-3">
                {filteredDocs.map((doc) => {
                  const isExcel = doc.fileType === "XLSX" || Boolean(doc.fileUrl.match(/\.(xlsx?|csv|xlsm)($|\?)/i));
                  const isWord = doc.fileType === "DOCX" || Boolean(doc.fileUrl.match(/\.docx?($|\?)/i));
                  const isPdf = isPdfDocumentSource(doc.fileType, doc.fileUrl);
                  const isImg = isImageDocumentSource(doc.fileType, doc.fileUrl);

                  return (
                    <div
                      key={doc.id}
                      className="rounded-2xl border border-border bg-card shadow-xs p-4 space-y-3 hover:border-primary/40 transition-colors"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <span className="w-9 h-9 rounded-2xl flex items-center justify-center shrink-0 font-black text-xs bg-amber-500/12 text-amber-600 dark:text-amber-400">
                            {isExcel ? (
                              <FileSpreadsheet className="w-4 h-4" />
                            ) : isImg ? (
                              <ImageIcon className="w-4 h-4" />
                            ) : (
                              <FileText className="w-4 h-4" />
                            )}
                          </span>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {/* スコープバッジ */}
                              <span
                                className={`px-2 py-0.5 rounded-md text-[10px] font-black flex items-center gap-1 ${
                                  doc.scope === "organization"
                                    ? "bg-primary/10 text-primary border border-primary/25"
                                    : "bg-muted text-muted-foreground border border-border"
                                }`}
                              >
                                {doc.scope === "organization" ? (
                                  <Building2 className="w-3 h-3" />
                                ) : (
                                  <Users2 className="w-3 h-3" />
                                )}
                                <span>{doc.scopeLabel}</span>
                              </span>

                              <span className="px-2 py-0.5 rounded-md bg-muted text-muted-foreground text-[10px] font-black">
                                {doc.categoryLabel}
                              </span>
                            </div>

                            <h3 className="text-sm font-black text-foreground mt-1.5 tracking-tight leading-snug">
                              {doc.title}
                            </h3>
                          </div>
                        </div>

                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-black shrink-0 ${
                            isPdf
                              ? "bg-rose-500/12 text-rose-600 dark:text-rose-400 border border-rose-500/25"
                              : isExcel
                              ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 border border-emerald-500/25"
                              : isWord
                              ? "bg-sky-500/12 text-sky-700 dark:text-sky-400 border border-sky-500/25"
                              : "bg-primary/10 text-primary border border-primary/25"
                          }`}
                        >
                          {isExcel ? "Excel" : isWord ? "Word" : isPdf ? "PDF" : isImg ? "画像" : doc.fileType}
                        </span>
                      </div>

                      {doc.description && (
                        <p className="text-xs text-muted-foreground font-medium leading-relaxed">
                          {doc.description}
                        </p>
                      )}

                      <div className="flex items-center justify-between pt-2 border-t border-border text-[11px] font-bold text-muted-foreground">
                        <div className="flex items-center gap-2">
                          <span>{doc.fileSize}</span>
                          <span>•</span>
                          <span>更新: {doc.updatedAt}</span>
                        </div>

                        <div className="flex items-center gap-2">
                          {effectiveCanEdit && (isDemoMode || !doc.id.startsWith("demo-")) && (
                            <button
                              type="button"
                              onClick={() => openEditModal(doc)}
                              className="p-1.5 rounded-xl border border-border bg-card hover:bg-muted text-muted-foreground hover:text-foreground transition-all flex items-center gap-1 text-xs font-black"
                              title="資料を編集・削除"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              <span>編集</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => setPreviewDoc(doc)}
                            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-black transition-all active:scale-95 shadow-xs"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>資料を見る</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        <div className="h-8 w-full shrink-0 pointer-events-none select-none" aria-hidden="true" />
      </div>

      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          ➕ 資料 新規追加モーダル (ボトムシート・Safe Area対応)
          ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      {isCreateModalOpen &&
        mounted &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            onClick={() => setIsCreateModalOpen(false)}
            className="fixed inset-0 z-[9999] bg-slate-950/70 flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150"
          >
            <form
              onSubmit={handleCreateDocument}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden max-h-[90dvh] flex flex-col"
            >
              <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-amber-500 px-4 py-3 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-amber-500/20 text-amber-300 border border-amber-400/30 flex items-center justify-center">
                    <Plus className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-black text-white">資料の新規登録</h3>
                    <p className="text-[11px] font-bold text-slate-300">PDF・しおりをクラウドに保存</p>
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

              <div className="flex-1 min-h-0 p-5 sm:p-6 space-y-4 overflow-y-auto">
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
                      className={`p-3 rounded-2xl text-left border transition-all flex flex-col gap-1 cursor-pointer ${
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
                      className={`p-3 rounded-2xl text-left border transition-all flex flex-col gap-1 cursor-pointer ${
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

                {/* アップロード方式 */}
                <div className="space-y-1.5">
                  <label className="text-xs font-black text-foreground">アップロード方法</label>
                  <div className="grid grid-cols-2 gap-1 bg-muted/80 dark:bg-muted/50 p-1 rounded-2xl border border-border">
                    <button
                      type="button"
                      onClick={() => setUploadMode("file")}
                      className={`py-1.5 rounded-xl text-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                        uploadMode === "file"
                          ? "bg-card text-foreground shadow-sm border border-border font-black"
                          : "text-muted-foreground hover:text-foreground font-bold border border-transparent"
                      }`}
                    >
                      <UploadCloud
                        className={`w-3.5 h-3.5 ${uploadMode === "file" ? "text-primary" : ""}`}
                      />
                      <span>ファイル選択 (R2)</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setUploadMode("url")}
                      className={`py-1.5 rounded-xl text-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                        uploadMode === "url"
                          ? "bg-card text-foreground shadow-sm border border-border font-black"
                          : "text-muted-foreground hover:text-foreground font-bold border border-transparent"
                      }`}
                    >
                      <Link2 className={`w-3.5 h-3.5 ${uploadMode === "url" ? "text-primary" : ""}`} />
                      <span>外部URL指定</span>
                    </button>
                  </div>
                </div>

                {uploadMode === "file" ? (
                  <div className="space-y-1.5">
                    <label className="text-xs font-black text-foreground">
                      ファイルを選択 <span className="text-destructive">*</span>
                    </label>
                    <input
                      type="file"
                      id="create-doc-file-input"
                      ref={fileInputRef}
                      onChange={handleFileChange}
                      accept=".xlsx,.xls,.xlsm,.csv,.pdf,.doc,.docx,.ppt,.pptx,.png,.jpg,.jpeg,.webp,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,application/vnd.ms-excel.sheet.macroEnabled.12,application/vnd.ms-excel.sheet.binary.macroEnabled.12,text/csv,application/csv,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation,image/*"
                      className="sr-only"
                    />

                    {selectedFile ? (
                      <div className="p-3 rounded-2xl bg-primary/10 border border-dashed border-primary/40 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <Paperclip className="w-4 h-4 text-primary shrink-0" />
                          <div className="min-w-0">
                            <p className="text-xs font-black text-foreground truncate">
                              {selectedFile.name}
                            </p>
                            <span className="text-[10px] text-muted-foreground font-bold">
                              {(selectedFile.size / 1024).toFixed(0)} KB
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedFile(null);
                            if (fileInputRef.current) fileInputRef.current.value = "";
                          }}
                          className="p-1.5 rounded-full hover:bg-muted text-muted-foreground hover:text-foreground cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    ) : (
                      <label
                        htmlFor="create-doc-file-input"
                        className="w-full py-6 rounded-2xl border border-dashed border-border bg-card shadow-xs hover:border-primary/40 hover:bg-muted/35 transition-all flex flex-col items-center justify-center gap-1.5 text-muted-foreground cursor-pointer group active:scale-[0.99]"
                      >
                        <div className="w-10 h-10 rounded-2xl bg-primary/10 text-primary flex items-center justify-center group-hover:scale-110 transition-transform">
                          <UploadCloud className="w-5 h-5" />
                        </div>
                        <span className="text-xs font-bold text-foreground">
                          ここをタップしてExcel・PDF・写真を選択
                        </span>
                        <span className="text-[10px] text-muted-foreground">
                          Excel (.xlsx, .xls), PDF, Word, 画像に対応
                        </span>
                      </label>
                    )}
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <label className="text-xs font-black text-foreground">
                      資料URL / 共有リンク <span className="text-destructive">*</span>
                    </label>
                    <div className="relative">
                      <Link2 className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                      <input
                        type="url"
                        placeholder="https://... (Google Drive, Dropbox, PDF等の共有URL)"
                        value={newFileUrl}
                        onChange={(e) => setNewFileUrl(e.target.value)}
                        className="w-full pl-9 pr-3.5 py-2.5 rounded-xl border border-border bg-background text-xs font-bold placeholder:text-muted-foreground/60 focus:outline-hidden focus:ring-2 focus:ring-primary/20"
                        required
                      />
                    </div>
                  </div>
                )}

                {/* ファイル形式 / 種別選択 */}
                <div className="space-y-1.5">
                  <label className="text-xs font-black text-foreground">
                    ファイル形式 / 種類 <span className="text-destructive">*</span>
                  </label>
                  <div className="grid grid-cols-4 gap-1.5">
                    {[
                      { id: "XLSX", label: "Excel", sub: "表計算", icon: FileSpreadsheet },
                      { id: "PDF", label: "PDF", sub: "文書", icon: FileText },
                      { id: "DOCX", label: "Word", sub: "書類", icon: FileText },
                      { id: "IMG", label: "画像", sub: "写真", icon: ImageIcon },
                    ].map((fmt) => {
                      const isSelected = newFileType === fmt.id;
                      const Icon = fmt.icon;
                      return (
                        <button
                          key={fmt.id}
                          type="button"
                          onClick={() => setNewFileType(fmt.id)}
                          className={`p-2 rounded-2xl border text-center transition-all flex flex-col items-center gap-0.5 cursor-pointer ${
                            isSelected
                              ? "border-primary bg-primary/10 text-primary shadow-xs font-black"
                              : "bg-background border-border text-muted-foreground hover:bg-muted hover:text-foreground font-bold"
                          }`}
                        >
                          <Icon className="w-4 h-4 mb-0.5" />
                          <span className="text-xs leading-none">{fmt.label}</span>
                          <span className="text-[9px] opacity-70 leading-none">{fmt.sub}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 資料タイトル */}
                <div className="space-y-1.5">
                  <label className="text-xs font-black text-foreground">
                    資料名 / タイトル <span className="text-destructive">*</span>
                  </label>
                  <input
                    type="text"
                    placeholder="例: 2026年度 遠征合宿のしおり"
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-border bg-background text-xs font-bold placeholder:text-muted-foreground/60 focus:outline-hidden focus:ring-2 focus:ring-primary/20"
                    required
                  />
                </div>

                {/* カテゴリ */}
                <div className="space-y-1.5">
                  <label className="text-xs font-black text-foreground">カテゴリ</label>
                  <LiffSelect
                    value={newCategory}
                    onChange={setNewCategory}
                    options={DOCUMENT_CATEGORY_OPTIONS}
                    title="資料カテゴリを選択"
                    accent="amber"
                    searchable={false}
                    className="w-full bg-background"
                  />
                </div>

                {/* 説明・メモ */}
                <div className="space-y-1.5">
                  <label className="text-xs font-black text-foreground">説明・持ち物メモ (任意)</label>
                  <textarea
                    rows={2}
                    placeholder="資料の概要や保護者への連絡事項を記入"
                    value={newDescription}
                    onChange={(e) => setNewDescription(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-border bg-background text-xs font-bold placeholder:text-muted-foreground/60 focus:outline-hidden focus:ring-2 focus:ring-primary/20 resize-none"
                  />
                </div>
              </div>

              <div className="shrink-0 px-5 py-3.5 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 border-t border-border bg-card flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsCreateModalOpen(false)}
                  className="py-2.5 px-4 rounded-xl bg-card border border-border text-muted-foreground hover:bg-muted hover:text-foreground font-black text-xs transition-all cursor-pointer shrink-0"
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting || (uploadMode === "file" && !selectedFile)}
                  className="flex-1 py-2.5 rounded-xl bg-primary text-primary-foreground font-black text-xs hover:bg-primary/90 active:scale-[0.99] transition-all flex items-center justify-center gap-2 shadow-xs disabled:opacity-50 cursor-pointer"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>クラウドへ保存中...</span>
                    </>
                  ) : (
                    <>
                      <Plus className="w-4 h-4" />
                      <span>資料を保存する</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}

      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          ✏️ 資料 編集・削除モーダル (ボトムシート・Safe Area対応)
          ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      {editingDoc &&
        mounted &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            onClick={() => setEditingDoc(null)}
            className="fixed inset-0 z-[9999] bg-slate-950/70 flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150"
          >
            <form
              onSubmit={handleUpdateDocument}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden max-h-[90dvh] flex flex-col"
            >
              <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-amber-500 px-4 py-3 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-amber-500/20 text-amber-300 border border-amber-400/30 flex items-center justify-center font-black">
                    <Pencil className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-base font-black text-white">資料の編集</h3>
                    <p className="text-[11px] font-bold text-slate-300">公開範囲や内容の更新・削除</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingDoc(null)}
                  className="p-1.5 rounded-full text-slate-300 hover:text-white hover:bg-slate-800 transition-all cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex-1 min-h-0 p-5 sm:p-6 space-y-4 overflow-y-auto">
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
                      className={`p-3 rounded-2xl text-left border transition-all flex flex-col gap-1 cursor-pointer ${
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
                      className={`p-3 rounded-2xl text-left border transition-all flex flex-col gap-1 cursor-pointer ${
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

                {/* ファイル形式 / 種別選択 (編集) */}
                <div className="space-y-1.5">
                  <label className="text-xs font-black text-foreground">
                    ファイル形式 / 種類 <span className="text-destructive">*</span>
                  </label>
                  <div className="grid grid-cols-4 gap-1.5">
                    {[
                      { id: "XLSX", label: "Excel", sub: "表計算", icon: FileSpreadsheet },
                      { id: "PDF", label: "PDF", sub: "文書", icon: FileText },
                      { id: "DOCX", label: "Word", sub: "書類", icon: FileText },
                      { id: "IMG", label: "画像", sub: "写真", icon: ImageIcon },
                    ].map((fmt) => {
                      const isSelected = editFileType === fmt.id;
                      const Icon = fmt.icon;
                      return (
                        <button
                          key={fmt.id}
                          type="button"
                          onClick={() => setEditFileType(fmt.id)}
                          className={`p-2 rounded-2xl border text-center transition-all flex flex-col items-center gap-0.5 cursor-pointer ${
                            isSelected
                              ? "border-primary bg-primary/10 text-primary shadow-xs font-black"
                              : "bg-background border-border text-muted-foreground hover:bg-muted hover:text-foreground font-bold"
                          }`}
                        >
                          <Icon className="w-4 h-4 mb-0.5" />
                          <span className="text-xs leading-none">{fmt.label}</span>
                          <span className="text-[9px] opacity-70 leading-none">{fmt.sub}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 資料タイトル */}
                <div className="space-y-1.5">
                  <label className="text-xs font-black text-foreground">
                    資料名 / タイトル <span className="text-destructive">*</span>
                  </label>
                  <input
                    type="text"
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-border bg-background text-xs font-bold placeholder:text-muted-foreground/60 focus:outline-hidden focus:ring-2 focus:ring-primary/20"
                    required
                  />
                </div>

                {/* カテゴリ */}
                <div className="space-y-1.5">
                  <label className="text-xs font-black text-foreground">カテゴリ</label>
                  <LiffSelect
                    value={editCategory}
                    onChange={setEditCategory}
                    options={DOCUMENT_CATEGORY_OPTIONS}
                    title="資料カテゴリを選択"
                    accent="amber"
                    searchable={false}
                    className="w-full bg-background"
                  />
                </div>

                {/* ファイルの変更オプション */}
                <div className="space-y-1.5">
                  <label className="text-xs font-black text-foreground">ファイルの差し替え</label>
                  <div className="grid grid-cols-3 gap-1 bg-muted/80 dark:bg-muted/50 p-1 rounded-2xl border border-border">
                    <button
                      type="button"
                      onClick={() => setEditUploadMode("current")}
                      className={`py-1.5 rounded-xl text-[11px] transition-all cursor-pointer ${
                        editUploadMode === "current"
                          ? "bg-card text-foreground shadow-sm border border-border font-black"
                          : "text-muted-foreground hover:text-foreground font-bold border border-transparent"
                      }`}
                    >
                      変更しない
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditUploadMode("file")}
                      className={`py-1.5 rounded-xl text-[11px] transition-all cursor-pointer ${
                        editUploadMode === "file"
                          ? "bg-card text-foreground shadow-sm border border-border font-black"
                          : "text-muted-foreground hover:text-foreground font-bold border border-transparent"
                      }`}
                    >
                      ファイル選択
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditUploadMode("url")}
                      className={`py-1.5 rounded-xl text-[11px] transition-all cursor-pointer ${
                        editUploadMode === "url"
                          ? "bg-card text-foreground shadow-sm border border-border font-black"
                          : "text-muted-foreground hover:text-foreground font-bold border border-transparent"
                      }`}
                    >
                      URL変更
                    </button>
                  </div>

                  {editUploadMode === "file" && (
                    <div className="pt-1.5">
                      <input
                        type="file"
                        id="edit-doc-file-input"
                        ref={editFileInputRef}
                        onChange={handleEditFileChange}
                        accept=".xlsx,.xls,.xlsm,.csv,.pdf,.doc,.docx,.ppt,.pptx,.png,.jpg,.jpeg,.webp,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,application/vnd.ms-excel.sheet.macroEnabled.12,application/vnd.ms-excel.sheet.binary.macroEnabled.12,text/csv,application/csv,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation,image/*"
                        className="sr-only"
                      />
                      {editSelectedFile ? (
                        <div className="p-3 rounded-2xl bg-primary/10 border border-dashed border-primary/40 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <Paperclip className="w-4 h-4 text-primary shrink-0" />
                            <p className="text-xs font-black text-foreground truncate">
                              {editSelectedFile.name}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setEditSelectedFile(null);
                              if (editFileInputRef.current) editFileInputRef.current.value = "";
                            }}
                            className="p-1 text-muted-foreground hover:text-foreground cursor-pointer"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      ) : (
                        <label
                          htmlFor="edit-doc-file-input"
                          className="w-full py-4 rounded-2xl border border-dashed border-border bg-card shadow-xs hover:border-primary/40 hover:bg-muted/35 flex flex-col items-center justify-center gap-1 text-muted-foreground cursor-pointer group active:scale-[0.99]"
                        >
                          <UploadCloud className="w-5 h-5 text-primary group-hover:scale-110 transition-transform" />
                          <span className="text-xs font-bold text-foreground">
                            新しいExcel・PDF・写真を選択
                          </span>
                        </label>
                      )}
                    </div>
                  )}

                  {editUploadMode === "url" && (
                    <div className="pt-1.5 relative">
                      <Link2 className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                      <input
                        type="url"
                        placeholder="https://... (Google Drive, Dropbox等のURL)"
                        value={editFileUrl}
                        onChange={(e) => setEditFileUrl(e.target.value)}
                        className="w-full pl-9 pr-3.5 py-2.5 rounded-xl border border-border bg-background text-xs font-bold focus:outline-hidden focus:ring-2 focus:ring-primary/20"
                        required
                      />
                    </div>
                  )}
                </div>

                {/* 説明・持ち物メモ */}
                <div className="space-y-1.5">
                  <label className="text-xs font-black text-foreground">説明・持ち物メモ (任意)</label>
                  <textarea
                    rows={2}
                    value={editDescription}
                    onChange={(e) => setEditDescription(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-border bg-background text-xs font-bold placeholder:text-muted-foreground/60 focus:outline-hidden focus:ring-2 focus:ring-primary/20 resize-none"
                  />
                </div>
              </div>

              <div className="shrink-0 px-5 py-3.5 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 border-t border-border bg-card flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleDeleteDocument}
                  disabled={isDeleting || isSubmitting}
                  className="py-2.5 px-3.5 rounded-xl border border-rose-500 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 font-black text-xs transition-all flex items-center justify-center gap-1.5 shrink-0 active:scale-95 disabled:opacity-50 cursor-pointer"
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
                  onClick={() => setEditingDoc(null)}
                  className="py-2.5 px-3.5 rounded-xl bg-card border border-border text-muted-foreground hover:bg-muted hover:text-foreground font-black text-xs transition-all cursor-pointer shrink-0"
                >
                  キャンセル
                </button>

                <button
                  type="submit"
                  disabled={isSubmitting || isDeleting}
                  className="flex-1 py-2.5 rounded-xl bg-primary text-primary-foreground font-black text-xs hover:bg-primary/90 active:scale-[0.99] transition-all flex items-center justify-center gap-2 shadow-xs disabled:opacity-50 cursor-pointer"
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
          </div>,
          document.body
        )}

      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          👁️ 資料 プレビュー・閲覧モーダル (画像/PDF/URL・ボトムシート対応)
          ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      {previewDoc &&
        mounted &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            onClick={() => setPreviewDoc(null)}
            className="fixed inset-0 z-[9999] bg-slate-950/70 flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-2xl rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden flex flex-col max-h-[90dvh] relative z-10"
            >
              {/* モーダルヘッダー (A-3 Dark Solid Header Cap) */}
              <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-amber-500 px-4 py-3 flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0 bg-amber-500/20 text-amber-300 border border-amber-400/30">
                    {previewDoc.fileType === "XLSX" ||
                    previewDoc.fileUrl.match(/\.(xlsx?|csv|xlsm)($|\?)/i) ? (
                      <FileSpreadsheet className="w-4 h-4" />
                    ) : isImageDocumentSource(previewDoc.fileType, previewDoc.fileUrl) ? (
                      <ImageIcon className="w-4 h-4" />
                    ) : (
                      <FileText className="w-4 h-4" />
                    )}
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-sm font-black text-white truncate">{previewDoc.title}</h3>
                    <p className="text-[10px] font-bold text-slate-300 truncate">
                      {previewDoc.categoryLabel} • {previewDoc.fileSize}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {/* ダウンロード / 共有リンク */}
                  {isValidHttpUrl(getAbsoluteUrl(previewDoc.fileUrl)) && (
                    <a
                      href={getAbsoluteUrl(previewDoc.fileUrl)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-1.5 rounded-xl text-slate-300 hover:text-white hover:bg-slate-800 transition-all"
                      title="外部ブラウザで開く"
                    >
                      <ExternalLink className="w-4 h-4" />
                    </a>
                  )}

                  <button
                    type="button"
                    onClick={() => setPreviewDoc(null)}
                    className="p-1.5 rounded-full text-slate-300 hover:text-white hover:bg-slate-800 transition-all cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              {/* プレビューコンテンツ本体 */}
              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 flex flex-col items-center bg-muted/35">
                {isImageDocumentSource(previewDoc.fileType, previewDoc.fileUrl) ? (
                  <div className="flex flex-col items-center justify-center w-full space-y-3 my-auto">
                    <div className="relative max-w-full rounded-2xl overflow-hidden shadow-xs border border-border bg-black/5 flex items-center justify-center">
                      <img
                        src={previewDoc.fileUrl}
                        alt={previewDoc.title}
                        className="max-h-[60dvh] max-w-full object-contain rounded-2xl select-none"
                      />
                    </div>
                    <p className="text-[11px] font-bold text-muted-foreground text-center">
                      💡 画像を長押しするとスマートフォンに保存できます
                    </p>
                  </div>
                ) : isPdfDocumentSource(previewDoc.fileType, previewDoc.fileUrl) ? (
                  <div className="w-full flex flex-col items-center justify-center space-y-2 my-auto">
                    <PdfCanvasViewer
                      url={previewDoc.fileUrl}
                      title={previewDoc.title}
                      aspectRatioA4={true}
                    />
                    <div className="flex items-center justify-between gap-2 w-full px-1 text-[10px] text-muted-foreground font-medium">
                      <span className="min-w-0">💡 端末によって表示されない場合は右のボタンをお試しください</span>
                      <div className="flex items-center gap-2 shrink-0">
                        {isValidHttpUrl(getExternalBrowserUrl(previewDoc.fileUrl)) && (
                          <a
                            href={getExternalBrowserUrl(previewDoc.fileUrl)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-primary font-black hover:underline flex items-center gap-0.5 shrink-0"
                          >
                            <span>ブラウザで開く</span>
                            <ExternalLink className="w-2.5 h-2.5" />
                          </a>
                        )}
                        {isValidHttpUrl(getExternalBrowserUrl(previewDoc.fileUrl)) &&
                          (isValidHttpUrl(getAbsoluteUrl(previewDoc.fileUrl)) ||
                            previewDoc.fileUrl.startsWith("data:")) && (
                            <span className="text-border">•</span>
                          )}
                        {(isValidHttpUrl(getAbsoluteUrl(previewDoc.fileUrl)) ||
                          previewDoc.fileUrl.startsWith("data:")) && (
                          <a
                            href={
                              previewDoc.fileUrl.startsWith("data:")
                                ? previewDoc.fileUrl
                                : getAbsoluteUrl(previewDoc.fileUrl)
                            }
                            download={
                              /\.pdf$/i.test(previewDoc.title)
                                ? previewDoc.title
                                : `${previewDoc.title}.pdf`
                            }
                            className="text-muted-foreground hover:text-foreground font-black flex items-center gap-0.5 shrink-0"
                          >
                            <span>保存</span>
                            <Download className="w-2.5 h-2.5" />
                          </a>
                        )}
                      </div>
                    </div>
                  </div>
                ) : previewDoc.fileType === "XLSX" ||
                  previewDoc.fileUrl.match(/\.(xlsx?|csv|xlsm)($|\?)/i) ? (
                  <div className="flex flex-col items-center justify-center py-8 px-4 text-center space-y-4 max-w-sm w-full my-auto">
                    <div className="w-16 h-16 rounded-2xl bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 flex items-center justify-center border border-emerald-500/25">
                      <FileSpreadsheet className="w-8 h-8" />
                    </div>
                    <div className="space-y-1.5">
                      <span className="px-2.5 py-0.5 rounded-md bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 text-[10px] font-black border border-emerald-500/25 inline-block">
                        Excel スプレッドシート
                      </span>
                      <h4 className="text-sm font-black text-foreground">{previewDoc.title}</h4>
                      <p className="text-xs font-medium text-muted-foreground">
                        {previewDoc.description || "表計算テンプレート資料"}
                      </p>
                    </div>

                    <div className="p-3 rounded-2xl bg-muted/50 border border-border text-[11px] font-bold text-muted-foreground text-left w-full space-y-1">
                      <p className="flex items-center gap-1.5 text-foreground">
                        <span>💡</span>
                        <span>ご利用方法</span>
                      </p>
                      <p className="text-[10px] leading-relaxed">
                        ダウンロード後、スマートフォンやPCのExcel・Numbers・Googleスプレッドシートアプリ等で開いて閲覧・編集できます。
                      </p>
                    </div>

                    {isValidHttpUrl(previewDoc.fileUrl) &&
                    !previewDoc.fileUrl.includes("/api/liff/documents/files") &&
                    !previewDoc.fileUrl.includes("/api/documents/files") ? (
                      <a
                        href={previewDoc.fileUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="w-full py-3 rounded-2xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-black transition-all flex items-center justify-center gap-2 shadow-xs active:scale-95 cursor-pointer"
                      >
                        <ExternalLink className="w-4 h-4" />
                        <span>外部スプレッドシートで開く</span>
                      </a>
                    ) : (isValidHttpUrl(getAbsoluteUrl(previewDoc.fileUrl)) ||
                        previewDoc.fileUrl.startsWith("data:")) ? (
                      <a
                        href={
                          previewDoc.fileUrl.startsWith("data:")
                            ? previewDoc.fileUrl
                            : getAbsoluteUrl(previewDoc.fileUrl)
                        }
                        download={
                          previewDoc.title.match(/\.(xlsx?|csv|xlsm)$/i)
                            ? previewDoc.title
                            : `${previewDoc.title}.xlsx`
                        }
                        className="w-full py-3 rounded-2xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-black transition-all flex items-center justify-center gap-2 shadow-xs active:scale-95 cursor-pointer"
                      >
                        <Download className="w-4 h-4" />
                        <span>Excelファイルをダウンロード</span>
                      </a>
                    ) : null}
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center py-10 text-center space-y-3 my-auto">
                    <div
                      className={`w-16 h-16 rounded-2xl flex items-center justify-center ${
                        previewDoc.fileType === "DOCX" ||
                        previewDoc.fileUrl.match(/\.docx?($|\?)/i)
                          ? "bg-sky-500/12 text-sky-700 dark:text-sky-400 border border-sky-500/25"
                          : "bg-amber-500/12 text-amber-600 dark:text-amber-400"
                      }`}
                    >
                      <FileText className="w-8 h-8" />
                    </div>
                    <div className="space-y-1">
                      <h4 className="text-sm font-black text-foreground">{previewDoc.title}</h4>
                      <p className="text-xs font-bold text-muted-foreground">
                        {previewDoc.description || "外部共有リンク資料"}
                      </p>
                    </div>
                    {isValidHttpUrl(previewDoc.fileUrl) ? (
                      <a
                        href={previewDoc.fileUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-5 py-2.5 rounded-2xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-black transition-all flex items-center gap-2 shadow-xs active:scale-95"
                      >
                        <ExternalLink className="w-4 h-4" />
                        <span>外部サイトで閲覧する</span>
                      </a>
                    ) : (isValidHttpUrl(getAbsoluteUrl(previewDoc.fileUrl)) ||
                        previewDoc.fileUrl.startsWith("data:")) ? (
                      <a
                        href={
                          previewDoc.fileUrl.startsWith("data:")
                            ? previewDoc.fileUrl
                            : getAbsoluteUrl(previewDoc.fileUrl)
                        }
                        download={previewDoc.title}
                        className="px-5 py-2.5 rounded-2xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-black transition-all flex items-center gap-2 shadow-xs active:scale-95"
                      >
                        <Download className="w-4 h-4" />
                        <span>ファイルを保存する</span>
                      </a>
                    ) : null}
                  </div>
                )}
              </div>

              {/* モーダルフッター (Safe Area対応) */}
              <div className="shrink-0 px-4 py-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3 border-t border-border bg-card flex items-center justify-between gap-3">
                <p className="text-xs text-muted-foreground font-medium line-clamp-2 flex-1 min-w-0">
                  {previewDoc.description || `${previewDoc.categoryLabel} • ${previewDoc.fileSize}`}
                </p>
                <button
                  type="button"
                  onClick={() => setPreviewDoc(null)}
                  className="px-4 py-2 rounded-xl bg-card border border-border text-foreground hover:bg-muted font-black text-xs transition-all cursor-pointer shrink-0"
                >
                  閉じる
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
      {confirmDialogNode}
    </div>
  );
}
