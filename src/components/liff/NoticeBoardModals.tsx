// filepath: src/components/liff/NoticeBoardModals.tsx
"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import {
  AlertCircle,
  BellRing,
  Check,
  CheckCircle2,
  Clock,
  FileText,
  Image as ImageIcon,
  Loader2,
  Pin,
  Search,
  Send,
  Trash2,
  Upload,
  Users,
  X,
} from "lucide-react";
import {
  LiffSelect,
  type LiffSelectOption,
} from "@/components/liff/LiffSelect";
import {
  NOTICE_CATEGORY_SELECT_OPTIONS,
  NOTICE_QUICK_TEMPLATES,
  NOTICE_TARGET_SCOPE_OPTIONS,
  buildNoticeUnconfirmedReminderLineText,
  normalizeNoticeCategory,
  normalizeNoticeTargetScope,
  type NoticeCategory,
  type NoticeDetailItem,
  type NoticeRecipientItem,
  type NoticeTargetScope,
} from "@/lib/liff/notices-schema";
import {
  buildLineMiniAppTargets,
  getCachedLineMiniAppConfig,
} from "@/lib/line-miniapp";
import { LineTextShareModal } from "@/components/liff/LineTextShareModal";
import { cn } from "@/lib/utils";

export interface UpsertNoticeFormPayload {
  title: string;
  content: string;
  category: NoticeCategory;
  isPinned: boolean;
  pinUntilDate: string | null;
  targetScope: NoticeTargetScope;
  targetMemberIds: string[];
  requireAck: boolean;
  imageUrl: string | null;
  pdfUrl: string | null;
  pdfName: string | null;
}

type PinDurationPreset = "none" | "3d" | "7d" | "14d" | "month_end" | "custom";

const PIN_DURATION_OPTIONS: ReadonlyArray<LiffSelectOption> = [
  {
    value: "none",
    label: "手動で外すまで常時ピン留め",
    sublabel: "期限なしでホーム上部・一覧先頭に表示",
    badge: "標準",
    badgeTone: "amber",
  },
  {
    value: "3d",
    label: "3日間ピン留め",
    sublabel: "直近の連絡・週末前の短期掲示に最適",
  },
  {
    value: "7d",
    label: "1週間ピン留め",
    sublabel: "7日後に自動で通常一覧へ戻す",
  },
  {
    value: "14d",
    label: "2週間ピン留め",
    sublabel: "提出物・大会要項などの掲示に最適",
  },
  {
    value: "month_end",
    label: "今月末までピン留め",
    sublabel: "月末日をもって自動的にピン留め解除",
  },
  {
    value: "custom",
    label: "解除日をカレンダーで指定",
    sublabel: "試合日や提出期限日を指定して自動解除",
  },
];

function getJstYearMonthDay(baseDate = new Date()): {
  year: number;
  month: number;
  day: number;
} {
  const parts = new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(baseDate);
  const year = Number(parts.find((p) => p.type === "year")?.value || 2026);
  const month = Number(parts.find((p) => p.type === "month")?.value || 1);
  const day = Number(parts.find((p) => p.type === "day")?.value || 1);
  return { year, month, day };
}

function computeFutureDateIso(daysAhead: number): string {
  const { year, month, day } = getJstYearMonthDay(new Date());
  const utc = new Date(Date.UTC(year, month - 1, day + daysAhead));
  const y = utc.getUTCFullYear();
  const m = String(utc.getUTCMonth() + 1).padStart(2, "0");
  const d = String(utc.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function computeEndOfMonthIso(): string {
  const { year, month } = getJstYearMonthDay(new Date());
  const endUtc = new Date(Date.UTC(year, month, 0));
  const y = endUtc.getUTCFullYear();
  const m = String(endUtc.getUTCMonth() + 1).padStart(2, "0");
  const day = String(endUtc.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

async function optimizeNoticeImageBeforeUpload(file: File): Promise<File> {
  if (
    typeof window === "undefined" ||
    file.type === "image/gif" ||
    file.size <= 700 * 1024
  ) {
    return file;
  }

  return new Promise<File>((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      const maxEdge = 1800;
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      if (!w || !h || (w <= maxEdge && h <= maxEdge && file.size <= 1.5 * 1024 * 1024)) {
        resolve(file);
        return;
      }
      const scale = Math.min(1, maxEdge / Math.max(w, h));
      const targetW = Math.max(1, Math.round(w * scale));
      const targetH = Math.max(1, Math.round(h * scale));
      const canvas = document.createElement("canvas");
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(file);
        return;
      }
      ctx.drawImage(img, 0, 0, targetW, targetH);
      canvas.toBlob(
        (blob) => {
          if (!blob || blob.size >= file.size) {
            resolve(file);
            return;
          }
          const baseName = file.name.replace(/\.[^.]+$/, "") || "notice_photo";
          resolve(
            new File([blob], `${baseName}.jpg`, {
              type: "image/jpeg",
              lastModified: Date.now(),
            })
          );
        },
        "image/jpeg",
        0.85
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(file);
    };
    img.src = objectUrl;
  });
}

// =========================================================
// 1. お知らせ投稿・編集モーダル (A-3 ソリッド規格・createPortal z-[9999])
// =========================================================
export function CreateOrEditNoticeModal(props: {
  isOpen: boolean;
  teamId: string;
  editingNotice: NoticeDetailItem | null;
  recipients: readonly NoticeRecipientItem[];
  onClose: () => void;
  onSubmit: (payload: UpsertNoticeFormPayload) => Promise<void>;
  onDelete?: (noticeId: string) => Promise<void>;
}) {
  const {
    isOpen,
    teamId,
    editingNotice,
    recipients,
    onClose,
    onSubmit,
    onDelete,
  } = props;

  const [mounted, setMounted] = useState(false);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [category, setCategory] = useState<NoticeCategory>("general");
  const [targetScope, setTargetScope] = useState<NoticeTargetScope>("all");
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [memberSearch, setMemberSearch] = useState("");
  const [isPinned, setIsPinned] = useState(false);
  const [pinPreset, setPinPreset] = useState<PinDurationPreset>("none");
  const [customPinDate, setCustomPinDate] = useState("");
  const [requireAck, setRequireAck] = useState(true);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfName, setPdfName] = useState<string | null>(null);

  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [isUploadingPdf, setIsUploadingPdf] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const imageInputRef = useRef<HTMLInputElement>(null);
  const pdfInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const unsavedUploadsRef = useRef<Set<string>>(new Set());

  const cleanupUnsavedUploadUrls = (urls: readonly string[]) => {
    const effectiveTeamId = teamId || "demo-team";
    if (effectiveTeamId === "demo-team") return;
    const valid = urls.filter((u) =>
      u.startsWith(`/api/images/notices/${effectiveTeamId}/`)
    );
    if (valid.length === 0) return;
    void fetch(
      `/api/liff/notices/upload?teamId=${encodeURIComponent(effectiveTeamId)}`,
      {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ teamId: effectiveTeamId, urls: valid }),
      }
    ).catch(() => {
      // ignore best-effort cleanup failure
    });
  };

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    unsavedUploadsRef.current.clear();
    setErrorMessage(null);
    setIsConfirmingDelete(false);
    setMemberSearch("");

    if (editingNotice) {
      setTitle(editingNotice.title);
      setContent(editingNotice.content);
      setCategory(editingNotice.category);
      setTargetScope(editingNotice.targetScope);
      setSelectedMemberIds(editingNotice.targetMemberIds);
      setIsPinned(editingNotice.isEffectivelyPinned);
      if (editingNotice.isEffectivelyPinned && editingNotice.pinUntilDate) {
        setPinPreset("custom");
        setCustomPinDate(editingNotice.pinUntilDate);
      } else {
        setPinPreset("none");
        setCustomPinDate(computeFutureDateIso(7));
      }
      setRequireAck(editingNotice.requireAck);
      setImageUrl(editingNotice.imageUrl);
      setPdfUrl(editingNotice.pdfUrl);
      setPdfName(editingNotice.pdfName);
    } else {
      setTitle("");
      setContent("");
      setCategory("general");
      setTargetScope("all");
      setSelectedMemberIds([]);
      setIsPinned(false);
      setPinPreset("none");
      setCustomPinDate(computeFutureDateIso(7));
      setRequireAck(true);
      setImageUrl(null);
      setPdfUrl(null);
      setPdfName(null);
    }
  }, [editingNotice, isOpen]);

  const filteredRecipients = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    if (!q) return recipients;
    return recipients.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.roleLabel.toLowerCase().includes(q) ||
        r.childNames.some((cn) => cn.toLowerCase().includes(q))
    );
  }, [memberSearch, recipients]);

  const selectedSet = useMemo(
    () => new Set(selectedMemberIds),
    [selectedMemberIds]
  );

  if (!mounted || !isOpen) return null;

  const handleCloseModal = () => {
    if (unsavedUploadsRef.current.size > 0) {
      const pending = Array.from(unsavedUploadsRef.current);
      unsavedUploadsRef.current.clear();
      cleanupUnsavedUploadUrls(pending);
    }
    onClose();
  };

  const applyQuickTemplate = (tplId: string) => {
    const tpl = NOTICE_QUICK_TEMPLATES.find((t) => t.id === tplId);
    if (!tpl) return;
    if (!title.trim()) {
      setTitle(tpl.title);
    }
    if (!content.trim()) {
      setContent(tpl.content);
    } else {
      setContent((prev) => `${prev.trimEnd()}\n\n${tpl.content}`);
    }
    setCategory(tpl.category);
    setTargetScope(tpl.targetScope);
    setIsPinned(tpl.isPinned);
  };

  const handleInsertBullet = () => {
    const el = textareaRef.current;
    if (!el) {
      setContent((prev) => (prev ? `${prev}\n・` : "・"));
      return;
    }
    const start = el.selectionStart ?? content.length;
    const end = el.selectionEnd ?? content.length;
    const prefix = start > 0 && content[start - 1] !== "\n" ? "\n・" : "・";
    const next = content.slice(0, start) + prefix + content.slice(end);
    setContent(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + prefix.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const toggleMemberSelection = (memberKey: string) => {
    setSelectedMemberIds((prev) =>
      prev.includes(memberKey)
        ? prev.filter((k) => k !== memberKey)
        : [...prev, memberKey]
    );
  };

  const handleImageSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawFile = e.target.files?.[0];
    if (!rawFile) return;
    try {
      setIsUploadingImage(true);
      setErrorMessage(null);
      const effectiveTeamId = teamId || "demo-team";
      const optimized = await optimizeNoticeImageBeforeUpload(rawFile);
      const formData = new FormData();
      formData.append("file", optimized);
      formData.append("teamId", effectiveTeamId);

      const res = await fetch(
        `/api/liff/notices/upload?teamId=${encodeURIComponent(effectiveTeamId)}`,
        {
          method: "POST",
          body: formData,
        }
      );
      const data = (await res.json()) as {
        success: boolean;
        imageUrl?: string;
        fileUrl?: string;
        error?: string;
      };
      if (!res.ok || !data.success) {
        throw new Error(data.error || "画像のアップロードに失敗しました");
      }
      const nextImg = data.imageUrl || data.fileUrl || null;
      if (
        imageUrl &&
        imageUrl !== nextImg &&
        unsavedUploadsRef.current.has(imageUrl)
      ) {
        unsavedUploadsRef.current.delete(imageUrl);
        cleanupUnsavedUploadUrls([imageUrl]);
      }
      if (nextImg && nextImg !== editingNotice?.imageUrl) {
        unsavedUploadsRef.current.add(nextImg);
      }
      setImageUrl(nextImg);
      toast.success("画像を添付しました");
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "画像のアップロードに失敗しました"
      );
    } finally {
      setIsUploadingImage(false);
      if (imageInputRef.current) imageInputRef.current.value = "";
    }
  };

  const handlePdfSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawFile = e.target.files?.[0];
    if (!rawFile) return;
    if (
      !rawFile.name.toLowerCase().endsWith(".pdf") &&
      rawFile.type !== "application/pdf"
    ) {
      setErrorMessage("PDFファイル（.pdf）を選択してください");
      return;
    }
    try {
      setIsUploadingPdf(true);
      setErrorMessage(null);
      const effectiveTeamId = teamId || "demo-team";
      const formData = new FormData();
      formData.append("file", rawFile);
      formData.append("teamId", effectiveTeamId);

      const res = await fetch(
        `/api/liff/notices/upload?teamId=${encodeURIComponent(effectiveTeamId)}`,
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
      if (!res.ok || !data.success) {
        throw new Error(data.error || "PDFのアップロードに失敗しました");
      }
      const nextPdf = data.pdfUrl || data.fileUrl || null;
      if (
        pdfUrl &&
        pdfUrl !== nextPdf &&
        unsavedUploadsRef.current.has(pdfUrl)
      ) {
        unsavedUploadsRef.current.delete(pdfUrl);
        cleanupUnsavedUploadUrls([pdfUrl]);
      }
      if (nextPdf && nextPdf !== editingNotice?.pdfUrl) {
        unsavedUploadsRef.current.add(nextPdf);
      }
      setPdfUrl(nextPdf);
      setPdfName(data.fileName || rawFile.name || "添付資料.pdf");
      toast.success("PDF資料を添付しました");
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "PDFのアップロードに失敗しました"
      );
    } finally {
      setIsUploadingPdf(false);
      if (pdfInputRef.current) pdfInputRef.current.value = "";
    }
  };

  const resolvePinUntilDateValue = (): string | null => {
    if (!isPinned) return null;
    switch (pinPreset) {
      case "none":
        return null;
      case "3d":
        return computeFutureDateIso(3);
      case "7d":
        return computeFutureDateIso(7);
      case "14d":
        return computeFutureDateIso(14);
      case "month_end":
        return computeEndOfMonthIso();
      case "custom":
        return /^\d{4}-\d{2}-\d{2}$/.test(customPinDate) ? customPinDate : null;
      default:
        return null;
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !content.trim()) {
      setErrorMessage("タイトルと本文を入力してください");
      return;
    }
    if (targetScope === "selected" && selectedMemberIds.length === 0) {
      setErrorMessage("回覧する対象メンバーを1名以上選択してください");
      return;
    }
    try {
      setIsSaving(true);
      setErrorMessage(null);
      await onSubmit({
        title: title.trim(),
        content: content.trim(),
        category,
        isPinned,
        pinUntilDate: resolvePinUntilDateValue(),
        targetScope,
        targetMemberIds: targetScope === "selected" ? selectedMemberIds : [],
        requireAck,
        imageUrl,
        pdfUrl,
        pdfName: pdfUrl ? pdfName || "添付資料.pdf" : null,
      });
      if (imageUrl) unsavedUploadsRef.current.delete(imageUrl);
      if (pdfUrl) unsavedUploadsRef.current.delete(pdfUrl);
      if (unsavedUploadsRef.current.size > 0) {
        const discarded = Array.from(unsavedUploadsRef.current);
        unsavedUploadsRef.current.clear();
        cleanupUnsavedUploadUrls(discarded);
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "お知らせの保存に失敗しました"
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!editingNotice || !onDelete) return;
    try {
      setIsDeleting(true);
      if (unsavedUploadsRef.current.size > 0) {
        const pending = Array.from(unsavedUploadsRef.current);
        unsavedUploadsRef.current.clear();
        cleanupUnsavedUploadUrls(pending);
      }
      await onDelete(editingNotice.id);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "削除に失敗しました"
      );
    } finally {
      setIsDeleting(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={handleCloseModal}
    >
      <div
        className="w-full sm:max-w-lg max-h-[90dvh] rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden flex flex-col animate-in slide-in-from-bottom-4 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* A-3 上帯ダークキャップ */}
        <div className="px-4 py-3 bg-[#0f172a] text-slate-50 border-b-[3px] border-amber-500 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-slate-800 border border-slate-700 text-amber-400 flex items-center justify-center shrink-0">
              <BellRing className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-black text-white truncate">
                {editingNotice ? "お知らせ・回覧板を編集" : "お知らせ・回覧板を投稿"}
              </h2>
              <p className="text-[11px] font-bold text-slate-300 truncate">
                ピン留め・添付資料・1タップ既読確認に対応
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleCloseModal}
            className="w-10 h-10 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white flex items-center justify-center shrink-0 cursor-pointer"
            aria-label="閉じる"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* スクロールボディ */}
        <form
          id="notice-upsert-form"
          onSubmit={handleSubmit}
          className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-4 bg-card"
        >
          {errorMessage && (
            <div className="p-3 rounded-xl bg-rose-500/12 border border-rose-500/35 text-rose-700 dark:text-rose-300 text-xs font-bold flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* 新規作成時：1タップ定型ひな形チップ */}
          {!editingNotice && (
            <div className="space-y-2">
              <span className="text-xs font-black text-muted-foreground block">
                定型ひな形（1タップ入力）
              </span>
              <div className="grid grid-cols-2 gap-2">
                {NOTICE_QUICK_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => applyQuickTemplate(tpl.id)}
                    className="min-h-[42px] px-3 py-2 rounded-xl border border-border bg-muted/45 hover:bg-muted active:scale-[0.98] text-xs font-black text-foreground transition-all cursor-pointer text-left truncate"
                  >
                    {tpl.chipLabel}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* カテゴリ ＆ 対象範囲（LiffSelect） */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-xs font-black text-foreground block">
                カテゴリ
              </label>
              <LiffSelect
                value={category}
                onChange={(val) => setCategory(normalizeNoticeCategory(val))}
                options={NOTICE_CATEGORY_SELECT_OPTIONS}
                title="お知らせのカテゴリを選択"
                accent="amber"
                size="md"
                className="w-full"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-black text-foreground block">
                対象範囲（既読確認の対象）
              </label>
              <LiffSelect
                value={targetScope}
                onChange={(val) =>
                  setTargetScope(normalizeNoticeTargetScope(val))
                }
                options={NOTICE_TARGET_SCOPE_OPTIONS}
                title="回覧・確認対象の範囲を選択"
                accent="amber"
                size="md"
                className="w-full"
              />
            </div>
          </div>

          {/* 個別指定時の対象メンバー選択パネル */}
          {targetScope === "selected" && (
            <div className="rounded-xl border border-border bg-muted/35 p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs font-black text-foreground flex items-center gap-1.5">
                  <Users className="w-4 h-4 text-primary" />
                  <span>対象メンバー選択（{selectedMemberIds.length}名選択中）</span>
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedMemberIds(
                        recipients
                          .filter((r) => !r.isOnLeave)
                          .map((r) => r.memberKey)
                      )
                    }
                    className="min-h-[36px] px-3 rounded-lg bg-card border border-border text-xs font-black text-foreground hover:bg-muted cursor-pointer"
                  >
                    全員選択
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedMemberIds(
                        recipients
                          .filter((r) => !r.isOnLeave && r.group === "parent")
                          .map((r) => r.memberKey)
                      )
                    }
                    className="min-h-[36px] px-3 rounded-lg bg-card border border-border text-xs font-black text-foreground hover:bg-muted cursor-pointer"
                  >
                    保護者
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedMemberIds([])}
                    className="min-h-[36px] px-3 rounded-lg bg-card border border-border text-xs font-black text-muted-foreground hover:bg-muted cursor-pointer"
                  >
                    解除
                  </button>
                </div>
              </div>

              <div className="relative">
                <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={memberSearch}
                  onChange={(e) => setMemberSearch(e.target.value)}
                  placeholder="名前・役職・お子様名で検索..."
                  className="w-full h-10 pl-9 pr-3 rounded-xl border border-border bg-card text-sm font-bold text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>

              <div className="max-h-52 overflow-y-auto divide-y divide-border rounded-xl border border-border bg-card">
                {filteredRecipients.length === 0 ? (
                  <p className="p-4 text-center text-xs font-bold text-muted-foreground">
                    該当するメンバーが見つかりません
                  </p>
                ) : (
                  filteredRecipients.map((rec) => {
                    const checked = selectedSet.has(rec.memberKey);
                    return (
                      <button
                        key={rec.memberKey}
                        type="button"
                        onClick={() => toggleMemberSelection(rec.memberKey)}
                        className={cn(
                          "w-full min-h-[50px] px-3.5 py-2.5 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer",
                          checked ? "bg-primary/8" : "hover:bg-muted/40"
                        )}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-sm font-black text-foreground truncate">
                              {rec.name}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-muted text-[10px] font-black text-muted-foreground">
                              {rec.roleLabel}
                            </span>
                            {rec.isOnLeave && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300 text-[10px] font-black">
                                休部中
                              </span>
                            )}
                          </div>
                          {rec.childNames.length > 0 && (
                            <p className="text-[11px] font-bold text-muted-foreground truncate mt-0.5">
                              お子様：{rec.childNames.join("・")}
                            </p>
                          )}
                        </div>
                        <span
                          className={cn(
                            "w-6 h-6 rounded-lg border flex items-center justify-center shrink-0",
                            checked
                              ? "bg-primary border-primary text-primary-foreground"
                              : "border-border bg-card"
                          )}
                        >
                          {checked && <Check className="w-4 h-4" />}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* タイトル */}
          <div className="space-y-1.5">
            <label className="text-xs font-black text-foreground block">
              タイトル <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={120}
              placeholder="例：【重要】日曜・公式戦の集合時間と駐車場ルールについて"
              className="w-full h-11 px-3.5 rounded-xl border border-border bg-background text-sm font-bold text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
              required
            />
          </div>

          {/* 本文 */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-black text-foreground">
                連絡内容・本文 <span className="text-rose-500">*</span>
              </label>
              <button
                type="button"
                onClick={handleInsertBullet}
                className="min-h-[36px] px-3 rounded-lg border border-border bg-muted/60 hover:bg-muted text-xs font-black text-foreground cursor-pointer"
              >
                ＋「・」箇条書き
              </button>
            </div>
            <textarea
              ref={textareaRef}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              rows={6}
              maxLength={6000}
              placeholder="日時・場所・持ち物・注意事項などを分かりやすく記載してください"
              className="w-full p-3.5 rounded-xl border border-border bg-background text-sm font-medium text-foreground placeholder:text-muted-foreground leading-relaxed resize-y focus:outline-none focus:ring-2 focus:ring-primary/30"
              required
            />
          </div>

          {/* 重要ピン留め設定（行全体タップで切り替え可能） */}
          <div className="rounded-xl border border-border bg-muted/30 overflow-hidden">
            <button
              type="button"
              role="switch"
              aria-checked={isPinned}
              onClick={() => setIsPinned((prev) => !prev)}
              className="w-full min-h-[60px] p-3.5 flex items-center justify-between gap-3 text-left hover:bg-muted/50 transition-colors cursor-pointer"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <Pin className="w-4 h-4 text-rose-500 shrink-0" />
                  <span className="text-xs sm:text-sm font-black text-foreground">
                    ホーム上部に重要ピン留めする
                  </span>
                </div>
                <p className="text-[11px] font-bold text-muted-foreground mt-0.5">
                  ONにするとホーム画面最上部と掲示板先頭に固定表示されます
                </p>
              </div>
              <span
                aria-hidden="true"
                className={cn(
                  "relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border-2 border-transparent transition-colors",
                  isPinned
                    ? "bg-rose-600"
                    : "bg-slate-300 dark:bg-slate-600"
                )}
              >
                <span
                  className={cn(
                    "pointer-events-none block h-6 w-6 rounded-full bg-white shadow-sm ring-0 transition-transform",
                    isPinned ? "translate-x-5" : "translate-x-0"
                  )}
                />
              </span>
            </button>

            {isPinned && (
              <div className="px-3.5 pb-3.5 pt-2.5 border-t border-border space-y-2 bg-card/60">
                <label className="text-xs font-black text-foreground block">
                  ピン留め表示期間
                </label>
                <LiffSelect
                  value={pinPreset}
                  onChange={(val) => setPinPreset(val as PinDurationPreset)}
                  options={PIN_DURATION_OPTIONS}
                  title="ピン留めの表示期間を選択"
                  accent="amber"
                  size="md"
                  className="w-full"
                />
                {pinPreset === "custom" && (
                  <input
                    type="date"
                    value={customPinDate}
                    onChange={(e) => setCustomPinDate(e.target.value)}
                    className="w-full h-11 px-3.5 rounded-xl border border-border bg-card text-sm font-bold text-foreground"
                  />
                )}
              </div>
            )}
          </div>

          {/* 確認スタンプ設定（行全体タップで切り替え可能） */}
          <button
            type="button"
            role="switch"
            aria-checked={requireAck}
            onClick={() => setRequireAck((prev) => !prev)}
            className="w-full min-h-[60px] rounded-xl border border-border bg-muted/30 hover:bg-muted/50 p-3.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span className="text-xs sm:text-sm font-black text-foreground">
                  「確認しました」既読確認を集計する
                </span>
              </div>
              <p className="text-[11px] font-bold text-muted-foreground mt-0.5">
                誰が確認済み／未確認かを一覧で把握できます
              </p>
            </div>
            <span
              aria-hidden="true"
              className={cn(
                "relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border-2 border-transparent transition-colors",
                requireAck
                  ? "bg-emerald-600"
                  : "bg-slate-300 dark:bg-slate-600"
              )}
            >
              <span
                className={cn(
                  "pointer-events-none block h-6 w-6 rounded-full bg-white shadow-sm ring-0 transition-transform",
                  requireAck ? "translate-x-5" : "translate-x-0"
                )}
              />
            </span>
          </button>

          {/* 添付画像 / PDF（任意） */}
          <div className="space-y-2">
            <span className="text-xs font-black text-foreground block">
              添付画像・PDF資料（任意）
            </span>

            <input
              ref={imageInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              onChange={handleImageSelect}
              className="hidden"
            />
            <input
              ref={pdfInputRef}
              type="file"
              accept="application/pdf,.pdf"
              onChange={handlePdfSelect}
              className="hidden"
            />

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={isUploadingImage}
                onClick={() => imageInputRef.current?.click()}
                className="min-h-[48px] px-3 rounded-xl border border-border bg-muted/40 hover:bg-muted text-xs sm:text-sm font-black text-foreground flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isUploadingImage ? (
                  <Loader2 className="w-4 h-4 animate-spin text-primary" />
                ) : (
                  <ImageIcon className="w-4 h-4 text-primary" />
                )}
                <span>{imageUrl ? "画像を変更" : "画像を添付"}</span>
              </button>

              <button
                type="button"
                disabled={isUploadingPdf}
                onClick={() => pdfInputRef.current?.click()}
                className="min-h-[48px] px-3 rounded-xl border border-border bg-muted/40 hover:bg-muted text-xs sm:text-sm font-black text-foreground flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isUploadingPdf ? (
                  <Loader2 className="w-4 h-4 animate-spin text-amber-600" />
                ) : (
                  <Upload className="w-4 h-4 text-amber-600" />
                )}
                <span>{pdfUrl ? "PDFを変更" : "PDFを添付"}</span>
              </button>
            </div>

            {imageUrl && (
              <div className="p-2.5 rounded-xl border border-border bg-muted/30 flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <img
                    src={imageUrl}
                    alt="添付画像プレビュー"
                    width={48}
                    height={48}
                    className="w-12 h-12 rounded-lg object-cover border border-border shrink-0"
                  />
                  <span className="text-xs font-black text-foreground truncate">
                    画像添付済み
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (imageUrl && unsavedUploadsRef.current.has(imageUrl)) {
                      unsavedUploadsRef.current.delete(imageUrl);
                      cleanupUnsavedUploadUrls([imageUrl]);
                    }
                    setImageUrl(null);
                  }}
                  className="min-h-[38px] px-3.5 rounded-xl bg-rose-500/12 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 text-xs font-black shrink-0 cursor-pointer"
                >
                  削除
                </button>
              </div>
            )}

            {pdfUrl && (
              <div className="p-2.5 rounded-xl border border-border bg-muted/30 flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2 min-w-0">
                  <FileText className="w-4 h-4 text-amber-600 shrink-0" />
                  <span className="text-xs font-black text-foreground truncate">
                    {pdfName || "添付資料.pdf"}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (pdfUrl && unsavedUploadsRef.current.has(pdfUrl)) {
                      unsavedUploadsRef.current.delete(pdfUrl);
                      cleanupUnsavedUploadUrls([pdfUrl]);
                    }
                    setPdfUrl(null);
                    setPdfName(null);
                  }}
                  className="min-h-[38px] px-3.5 rounded-xl bg-rose-500/12 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 text-xs font-black shrink-0 cursor-pointer"
                >
                  削除
                </button>
              </div>
            )}
          </div>

          {/* 編集時のみ：削除エリア */}
          {editingNotice && onDelete && (
            <div className="pt-2 border-t border-border">
              {!isConfirmingDelete ? (
                <button
                  type="button"
                  onClick={() => setIsConfirmingDelete(true)}
                  className="w-full min-h-[46px] rounded-xl border border-rose-500/35 bg-rose-500/8 hover:bg-rose-500/15 text-rose-600 dark:text-rose-400 text-xs sm:text-sm font-black flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>このお知らせを削除する</span>
                </button>
              ) : (
                <div className="p-3.5 rounded-xl border border-rose-500/40 bg-rose-500/10 space-y-2.5">
                  <p className="text-xs font-black text-rose-700 dark:text-rose-300 leading-relaxed">
                    このお知らせと確認スタンプ履歴を削除しますか？（元に戻せません）
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setIsConfirmingDelete(false)}
                      className="flex-1 min-h-[44px] rounded-xl border border-border bg-card text-xs sm:text-sm font-black text-foreground cursor-pointer"
                    >
                      キャンセル
                    </button>
                    <button
                      type="button"
                      disabled={isDeleting}
                      onClick={handleConfirmDelete}
                      className="flex-1 min-h-[44px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs sm:text-sm font-black flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      {isDeleting && <Loader2 className="w-4 h-4 animate-spin" />}
                      <span>完全に削除</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </form>

        {/* フッター */}
        <div className="px-4 pt-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 border-t border-border bg-card flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleCloseModal}
            className="min-h-[48px] px-4 rounded-xl border border-border bg-muted/50 hover:bg-muted text-sm font-black text-foreground cursor-pointer"
          >
            キャンセル
          </button>
          <button
            type="submit"
            form="notice-upsert-form"
            disabled={isSaving || isUploadingImage || isUploadingPdf}
            className="flex-1 min-h-[48px] px-4 rounded-xl bg-primary hover:bg-primary/90 active:scale-[0.99] text-primary-foreground text-sm font-black flex items-center justify-center gap-2 shadow-xs cursor-pointer disabled:opacity-50 transition-transform"
          >
            {isSaving && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>{editingNotice ? "変更を保存する" : "お知らせを投稿する"}</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// =========================================================
// 2. 既読・未確認メンバー一覧モーダル (createPortal z-[9999])
// =========================================================
export function NoticeReadStatusModal(props: {
  notice: NoticeDetailItem | null;
  canPost: boolean;
  busyMemberKey: string | null;
  onClose: () => void;
  onToggleMemberAck: (
    noticeId: string,
    memberKey: string,
    readerName: string,
    nextConfirmed: boolean
  ) => Promise<void>;
}) {
  const { notice, canPost, busyMemberKey, onClose, onToggleMemberAck } = props;
  const [mounted, setMounted] = useState(false);
  const [tab, setTab] = useState<"unconfirmed" | "confirmed" | "all">("unconfirmed");
  const [includeNamesInLine, setIncludeNamesInLine] = useState(false);
  const [memberFilter, setMemberFilter] = useState("");

  useEffect(() => {
    setMounted(true);
  }, []);

  const [isReminderShareOpen, setIsReminderShareOpen] = useState(false);

  useEffect(() => {
    if (!notice) return;
    setTab(notice.unconfirmedCount > 0 ? "unconfirmed" : "confirmed");
    setIsReminderShareOpen(false);
    setMemberFilter("");
  }, [notice?.id]);

  const filterQuery = memberFilter.trim().toLowerCase();

  const visibleUnconfirmed = useMemo(() => {
    if (!notice) return [];
    if (!filterQuery) return notice.unconfirmedRecipients;
    return notice.unconfirmedRecipients.filter(
      (r) =>
        r.name.toLowerCase().includes(filterQuery) ||
        r.roleLabel.toLowerCase().includes(filterQuery) ||
        r.childNames.some((c) => c.toLowerCase().includes(filterQuery))
    );
  }, [filterQuery, notice]);

  const visibleConfirmed = useMemo(() => {
    if (!notice) return [];
    if (!filterQuery) return notice.confirmedRecipients;
    return notice.confirmedRecipients.filter(
      (s) =>
        s.readerName.toLowerCase().includes(filterQuery) ||
        s.roleLabel.toLowerCase().includes(filterQuery)
    );
  }, [filterQuery, notice]);

  const visibleExtra = useMemo(() => {
    if (!notice) return [];
    if (!filterQuery) return notice.extraConfirmedStamps;
    return notice.extraConfirmedStamps.filter((s) =>
      s.readerName.toLowerCase().includes(filterQuery)
    );
  }, [filterQuery, notice]);

  if (!mounted || !notice) return null;

  const progressPct =
    notice.targetCount > 0
      ? Math.min(100, Math.round((notice.confirmedCount / notice.targetCount) * 100))
      : 100;

  const showSearchInput = notice.targetCount >= 8;

  const buildReminderText = () => {
    const targets = buildLineMiniAppTargets({
      config: getCachedLineMiniAppConfig(),
      subPath: "/notices",
    });
    return buildNoticeUnconfirmedReminderLineText(notice, {
      includeNames: includeNamesInLine,
      appUrl: targets.qrTargetUrl,
    });
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg max-h-[88dvh] rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden flex flex-col animate-in slide-in-from-bottom-4 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* A-3 上帯ダークキャップ */}
        <div className="px-4 py-3 bg-[#0f172a] text-slate-50 border-b-[3px] border-amber-500 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h2 className="text-sm font-black text-white truncate">
              既読・確認スタンプ状況
            </h2>
            <p className="text-[11px] font-bold text-slate-300 truncate">
              {notice.title}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-10 h-10 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white flex items-center justify-center shrink-0 cursor-pointer"
            aria-label="閉じる"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 上部集計サマリー ＆ タブ */}
        <div className="p-3.5 border-b border-border bg-card space-y-2.5 shrink-0">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-baseline gap-1.5">
              <span className="text-xl font-black text-foreground tabular-nums">
                {notice.confirmedCount}
              </span>
              <span className="text-xs font-bold text-muted-foreground tabular-nums">
                / {notice.targetCount}名 確認済み（{progressPct}%）
              </span>
            </div>
            <span className="px-2.5 py-0.5 rounded-full bg-muted text-[11px] font-black text-muted-foreground">
              対象：{notice.targetScopeLabel}
            </span>
          </div>

          <div className="h-2.5 w-full rounded-full bg-muted border border-border overflow-hidden">
            <div
              className="h-full bg-emerald-600 transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>

          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-muted border border-border">
            <button
              type="button"
              onClick={() => setTab("unconfirmed")}
              className={cn(
                "min-h-[42px] px-2 rounded-lg text-xs font-black transition-colors cursor-pointer",
                tab === "unconfirmed"
                  ? "bg-card text-rose-600 dark:text-rose-400 shadow-xs border border-rose-500/30"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              未確認 ({notice.unconfirmedCount})
            </button>
            <button
              type="button"
              onClick={() => setTab("confirmed")}
              className={cn(
                "min-h-[42px] px-2 rounded-lg text-xs font-black transition-colors cursor-pointer",
                tab === "confirmed"
                  ? "bg-card text-emerald-700 dark:text-emerald-400 shadow-xs border border-emerald-600/30"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              確認済み ({notice.confirmedCount})
            </button>
            <button
              type="button"
              onClick={() => setTab("all")}
              className={cn(
                "min-h-[42px] px-2 rounded-lg text-xs font-black transition-colors cursor-pointer",
                tab === "all"
                  ? "bg-card text-foreground shadow-xs border border-border/60"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              全対象 ({notice.targetCount})
            </button>
          </div>

          {showSearchInput && (
            <div className="relative">
              <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={memberFilter}
                onChange={(e) => setMemberFilter(e.target.value)}
                placeholder="名前・お子様名で検索..."
                className="w-full h-10 pl-9 pr-9 rounded-xl border border-border bg-background text-sm font-bold text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
              {memberFilter && (
                <button
                  type="button"
                  onClick={() => setMemberFilter("")}
                  className="w-8 h-8 rounded-lg absolute right-1 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground flex items-center justify-center cursor-pointer"
                  aria-label="検索をクリア"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          )}
        </div>

        {/* リスト本体 */}
        <div className="flex-1 overflow-y-auto overscroll-contain divide-y divide-border bg-card">
          {(tab === "unconfirmed" || tab === "all") &&
            visibleUnconfirmed.map((rec) => {
              const isBusy = busyMemberKey === rec.memberKey;
              return (
                <div
                  key={`unconf-${rec.memberKey}`}
                  className="px-4 py-3 flex items-center justify-between gap-2.5"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="w-2.5 h-2.5 rounded-full bg-amber-500 shrink-0" />
                      <span className="text-sm font-black text-foreground truncate">
                        {rec.name}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-muted text-[10px] font-black text-muted-foreground">
                        {rec.roleLabel}
                      </span>
                    </div>
                    {rec.childNames.length > 0 && (
                      <p className="text-[11px] font-bold text-muted-foreground truncate mt-0.5 pl-4">
                        お子様：{rec.childNames.join("・")}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {!canPost && (
                      <span className="px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/35 text-[11px] font-black">
                        未確認
                      </span>
                    )}
                    {canPost && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          onToggleMemberAck(notice.id, rec.memberKey, rec.name, true)
                        }
                        className="min-h-[40px] px-3.5 rounded-xl border border-primary/40 bg-primary/10 hover:bg-primary/18 active:scale-[0.97] text-xs font-black text-primary cursor-pointer disabled:opacity-50 transition-all"
                      >
                        {isBusy ? "処理中..." : "代理確認"}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}

          {(tab === "confirmed" || tab === "all") &&
            visibleConfirmed.map((stamp) => {
              const isBusy = busyMemberKey === stamp.memberKey;
              return (
                <div
                  key={`conf-${stamp.memberKey}`}
                  className="px-4 py-3 flex items-center justify-between gap-2.5"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span className="text-sm font-black text-foreground truncate">
                        {stamp.readerName}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-muted text-[10px] font-black text-muted-foreground">
                        {stamp.roleLabel}
                      </span>
                    </div>
                    {stamp.confirmedAtLabel && (
                      <p className="text-[11px] font-bold text-muted-foreground mt-0.5 pl-5.5 flex items-center gap-1 tabular-nums">
                        <Clock className="w-3 h-3" />
                        <span>{stamp.confirmedAtLabel} 確認</span>
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {!canPost && (
                      <span className="px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35 text-[11px] font-black">
                        確認済
                      </span>
                    )}
                    {canPost && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          onToggleMemberAck(
                            notice.id,
                            stamp.memberKey,
                            stamp.readerName,
                            false
                          )
                        }
                        className="min-h-[40px] px-3 rounded-xl border border-border bg-card hover:bg-muted active:scale-[0.97] text-xs font-black text-muted-foreground hover:text-foreground cursor-pointer disabled:opacity-50 transition-all"
                      >
                        {isBusy ? "..." : "解除"}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}

          {tab === "confirmed" &&
            visibleExtra.map((stamp) => (
              <div
                key={`extra-${stamp.memberKey}`}
                className="px-4 py-3 flex items-center justify-between gap-2 bg-muted/20"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span className="text-sm font-black text-foreground truncate">
                    {stamp.readerName}
                  </span>
                  <span className="text-[11px] font-bold text-muted-foreground">
                    （対象外・任意確認）
                  </span>
                </div>
                <span className="text-[11px] font-bold text-muted-foreground tabular-nums shrink-0">
                  {stamp.confirmedAtLabel}
                </span>
              </div>
            ))}

          {filterQuery &&
            ((tab === "unconfirmed" && visibleUnconfirmed.length === 0) ||
              (tab === "confirmed" &&
                visibleConfirmed.length === 0 &&
                visibleExtra.length === 0) ||
              (tab === "all" &&
                visibleUnconfirmed.length === 0 &&
                visibleConfirmed.length === 0)) && (
              <div className="p-8 text-center space-y-1">
                <p className="text-sm font-black text-foreground">
                  該当するメンバーが見つかりません
                </p>
                <p className="text-xs font-bold text-muted-foreground">
                  検索ワードを変えてお試しください
                </p>
              </div>
            )}

          {!filterQuery &&
            tab === "unconfirmed" &&
            notice.unconfirmedRecipients.length === 0 && (
              <div className="p-8 text-center space-y-1.5">
                <CheckCircle2 className="w-9 h-9 text-emerald-600 mx-auto" />
                <p className="text-sm font-black text-foreground">
                  対象メンバー全員が確認済みです！
                </p>
                <p className="text-xs font-bold text-muted-foreground">
                  未確認のメンバーはいません
                </p>
              </div>
            )}

          {!filterQuery &&
            tab === "confirmed" &&
            notice.confirmedRecipients.length === 0 &&
            notice.extraConfirmedStamps.length === 0 && (
              <div className="p-8 text-center space-y-1">
                <p className="text-sm font-black text-foreground">
                  まだ確認スタンプがありません
                </p>
                <p className="text-xs font-bold text-muted-foreground">
                  メンバーが「確認しました」を押すとここに表示されます
                </p>
              </div>
            )}
        </div>

        {/* 下部リマインド共有・閉じるフッター */}
        <div className="px-4 pt-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 border-t border-border bg-card space-y-2 shrink-0">
          {canPost && notice.unconfirmedCount > 0 && (
            <button
              type="button"
              onClick={() => setIsReminderShareOpen(true)}
              className="w-full min-h-[48px] px-4 rounded-xl bg-[#06C755] hover:bg-[#05b34c] text-white text-sm font-black flex items-center justify-center gap-2 shadow-xs active:scale-[0.99] transition-all cursor-pointer"
            >
              <Send className="w-4 h-4 shrink-0" />
              <span>未確認メンバーへリマインド共有</span>
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[48px] rounded-xl border border-border bg-muted/50 hover:bg-muted text-sm font-black text-foreground cursor-pointer"
          >
            閉じる
          </button>
        </div>

        {isReminderShareOpen && (
          <LineTextShareModal
            isOpen={isReminderShareOpen}
            onClose={() => setIsReminderShareOpen(false)}
            title="未確認メンバーへのリマインド共有"
            subtitle={`${notice.title}（未確認 ${notice.unconfirmedCount}名）`}
            accent="amber"
            contextKey={`notice-remind:${notice.id}`}
            initialText={buildReminderText()}
            toggleOptions={[
              {
                id: "include-names",
                active: includeNamesInLine,
                activeLabel: `✓ 未確認メンバー名あり(${notice.unconfirmedCount}名)`,
                inactiveLabel: `＋ 未確認メンバー名を記載(${notice.unconfirmedCount}名)`,
                icon: <Users className="w-3 h-3 shrink-0" />,
                onToggle: () => setIncludeNamesInLine((prev) => !prev),
              },
            ]}
            copySuccessMessage="リマインド文をクリップボードにコピーしました！"
            lineSuccessMessage="LINEへリマインド文を送信しました！"
            zIndexClass="z-[10020]"
          />
        )}
      </div>
    </div>,
    document.body
  );
}
