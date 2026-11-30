// filepath: src/components/liff/UmpireManagementModals.tsx
"use client";

import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  Award,
  Check,
  Loader2,
  Plus,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { LiffSelect, type LiffSelectOption } from "@/components/liff/LiffSelect";
import {
  LiffLocationPicker,
  type LiffGroundItem,
} from "@/components/liff/LiffLocationPicker";
import { cn } from "@/lib/utils";
import {
  MATCH_ARRANGEMENT_MODE_OPTIONS,
  UMPIRE_CERTIFICATION_OPTIONS,
  UMPIRE_DISPATCH_STATUS_OPTIONS,
  UMPIRE_DISPATCH_TYPE_OPTIONS,
  UMPIRE_GEAR_OPTIONS,
  UMPIRE_MEMBER_CATEGORY_OPTIONS,
  UMPIRE_PLATE_SCOPE_OPTIONS,
  UMPIRE_POSITION_META,
  UMPIRE_UNIFORM_PRESETS,
  classifyUmpireMemberCategories,
  formatJaShortDate,
  getCertificationMeta,
  getSlotPositionDisplayLabel,
  getStandardPositionsForCrewSize,
  getUmpireMemberCategoryMeta,
  normalizeMatchUmpireSlots,
  normalizeUmpireMemberCategoryOverride,
  type MatchUmpireArrangementMode,
  type MatchUmpirePlanItem,
  type MatchUmpireSlot,
  type MatchUmpireSlotSource,
  type MemberUmpireTrackRecord,
  type TeamUmpireSkillProfile,
  type UmpireAdultMemberSummary,
  type UmpireCertificationId,
  type UmpireCrewSize,
  type UmpireDispatchAssignment,
  type UmpireDispatchRecordItem,
  type UmpireDispatchStatus,
  type UmpireDispatchType,
  type UmpireGearId,
  type UmpireMemberCategoryOverride,
  type UmpirePlateScope,
  type UmpirePositionCode,
} from "@/lib/liff/umpire-schema";

// =========================================================
// 1. 審判スキル・資格・所有用具 編集モーダル
// =========================================================
export interface SaveUmpireSkillPayload {
  memberId: string;
  memberName: string;
  memberCategory: UmpireMemberCategoryOverride;
  certification: UmpireCertificationId;
  plateScope: UmpirePlateScope;
  canFirstThird: boolean;
  canSecond: boolean;
  canLeagueDispatch: boolean;
  experienceYears: number | null;
  ownedGear: UmpireGearId[];
  availabilityNote: string;
}

export interface EditUmpireSkillModalProps {
  isOpen: boolean;
  onClose: () => void;
  member: UmpireAdultMemberSummary | null;
  existingProfile: TeamUmpireSkillProfile | null;
  isSaving: boolean;
  onSave: (payload: SaveUmpireSkillPayload) => Promise<void>;
}

export function EditUmpireSkillModal({
  isOpen,
  onClose,
  member,
  existingProfile,
  isSaving,
  onSave,
}: EditUmpireSkillModalProps) {
  const [mounted, setMounted] = useState(false);
  const [memberCategory, setMemberCategory] =
    useState<UmpireMemberCategoryOverride>("auto");
  const [certification, setCertification] =
    useState<UmpireCertificationId>("none");
  const [plateScope, setPlateScope] = useState<UmpirePlateScope>("none");
  const [canFirstThird, setCanFirstThird] = useState<boolean>(true);
  const [canSecond, setCanSecond] = useState<boolean>(false);
  const [canLeagueDispatch, setCanLeagueDispatch] = useState<boolean>(false);
  const [experienceYearsText, setExperienceYearsText] = useState<string>("");
  const [ownedGear, setOwnedGear] = useState<UmpireGearId[]>([]);
  const [availabilityNote, setAvailabilityNote] = useState<string>("");

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!isOpen || !member) return;
    setMemberCategory(
      normalizeUmpireMemberCategoryOverride(existingProfile?.memberCategory)
    );
    setCertification(existingProfile?.certification || "none");
    setPlateScope(existingProfile?.plateScope || "none");
    setCanFirstThird(
      existingProfile ? existingProfile.canFirstThird : true
    );
    setCanSecond(existingProfile ? existingProfile.canSecond : false);
    setCanLeagueDispatch(
      existingProfile ? existingProfile.canLeagueDispatch : false
    );
    setExperienceYearsText(
      existingProfile?.experienceYears !== null &&
        existingProfile?.experienceYears !== undefined
        ? String(existingProfile.experienceYears)
        : ""
    );
    setOwnedGear(existingProfile ? [...existingProfile.ownedGear] : []);
    setAvailabilityNote(existingProfile?.availabilityNote || "");
  }, [isOpen, member, existingProfile]);

  const certSelectOptions: LiffSelectOption[] = useMemo(
    () =>
      UMPIRE_CERTIFICATION_OPTIONS.map((c) => ({
        value: c.id,
        label: c.label,
        badge: c.shortLabel,
        badgeTone: c.badgeTone,
      })),
    []
  );

  const categorySelectOptions: LiffSelectOption[] = useMemo(() => {
    const autoClassified = member
      ? classifyUmpireMemberCategories({
          memberType: member.memberType,
          role: member.role,
          subRoles: member.subRoles,
          name: member.name,
          subLabel: member.subLabel,
          hasKids: Boolean(member.childSummary),
        })
      : null;
    const autoLabel = autoClassified
      ? autoClassified.autoCategories
          .map((c) => getUmpireMemberCategoryMeta(c).shortLabel)
          .join("・")
      : "自動";

    return [
      {
        value: "auto",
        label: "自動判定（名簿・役職から自動分類）",
        sublabel: `現在の自動判定: ${autoLabel}`,
        badge: `自動:${autoLabel}`,
        badgeTone: "slate",
      },
      ...UMPIRE_MEMBER_CATEGORY_OPTIONS.map((cat) => ({
        value: cat.id,
        label: `${cat.emoji} ${cat.label}`,
        sublabel: cat.description,
        badge: cat.shortLabel,
        badgeTone: cat.badgeTone,
      })),
    ];
  }, [member]);

  if (!mounted || !isOpen || !member) return null;

  const toggleGear = (gearId: UmpireGearId) => {
    setOwnedGear((prev) =>
      prev.includes(gearId) ? prev.filter((g) => g !== gearId) : [...prev, gearId]
    );
  };

  const toggleAllPlateArmor = () => {
    const armorIds: UmpireGearId[] = ["mask", "protector", "leg_guards"];
    const hasAll = armorIds.every((id) => ownedGear.includes(id));
    if (hasAll) {
      setOwnedGear((prev) => prev.filter((g) => !armorIds.includes(g)));
    } else {
      setOwnedGear((prev) => Array.from(new Set([...prev, ...armorIds])));
    }
  };

  const handleSubmit = async () => {
    const expNum =
      experienceYearsText.trim() !== "" &&
      Number.isFinite(Number(experienceYearsText))
        ? Math.max(0, Math.min(60, Math.round(Number(experienceYearsText))))
        : null;

    await onSave({
      memberId: member.id,
      memberName: member.name,
      memberCategory,
      certification,
      plateScope,
      canFirstThird,
      canSecond,
      canLeagueDispatch,
      experienceYears: expNum,
      ownedGear,
      availabilityNote: availabilityNote.trim(),
    });
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="審判スキル・所有用具の編集"
      className="fixed inset-0 z-[9999] bg-slate-950/70 flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSaving) onClose();
      }}
    >
      <div
        className="w-full sm:max-w-lg max-h-[88dvh] sm:max-h-[90dvh] rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-amber-500 px-4 py-3 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <p className="text-xs sm:text-sm font-black text-white truncate">
              審判スキル・資格・所有用具設定
            </p>
            <p className="text-[10px] font-bold text-amber-300 truncate">
              対象: {member.name}
              {member.isMe ? "（あなた）" : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            aria-label="閉じる"
            className="w-8 h-8 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* 0. メンバー区分（カテゴリー） */}
          <div className="space-y-1.5">
            <label className="text-xs font-black text-foreground flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-teal-500" />
              <span>メンバー区分（表示カテゴリー）</span>
            </label>
            <LiffSelect
              value={memberCategory}
              onChange={(val) =>
                setMemberCategory(val as UmpireMemberCategoryOverride)
              }
              options={categorySelectOptions}
              title="メンバー区分（カテゴリー）を選択"
              accent="amber"
              searchable={false}
            />
          </div>

          {/* 1. 公認資格・経験レベル */}
          <div className="space-y-1.5">
            <label className="text-xs font-black text-foreground flex items-center gap-1.5">
              <Award className="w-3.5 h-3.5 text-amber-500" />
              <span>審判資格・経験区分</span>
            </label>
            <LiffSelect
              value={certification}
              onChange={(val) => setCertification(val as UmpireCertificationId)}
              options={certSelectOptions}
              title="審判資格・経験区分を選択"
              accent="amber"
              searchable={false}
            />
          </div>

          {/* 2. 球審の対応範囲 */}
          <div className="space-y-1.5">
            <label className="text-xs font-black text-foreground block">
              球審（プレートアンパイア）の対応可否
            </label>
            <div className="grid grid-cols-1 gap-1.5">
              {UMPIRE_PLATE_SCOPE_OPTIONS.map((opt) => {
                const active = plateScope === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setPlateScope(opt.id);
                      if (opt.id !== "none") {
                        setCanFirstThird(true);
                      }
                    }}
                    className={cn(
                      "px-3 py-2.5 rounded-xl border text-left flex items-center justify-between gap-2 transition-all cursor-pointer",
                      active
                        ? "bg-primary/12 border-2 border-primary text-foreground"
                        : "bg-card hover:bg-muted border-border text-foreground"
                    )}
                  >
                    <span className="text-xs font-black">{opt.label}</span>
                    <span
                      className={cn(
                        "px-2 py-0.5 rounded text-[10px] font-black shrink-0",
                        active
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted text-muted-foreground"
                      )}
                    >
                      {opt.shortLabel}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3. 塁審・連盟派遣の対応可否 */}
          <div className="space-y-1.5">
            <label className="text-xs font-black text-foreground block">
              対応できる塁審・派遣区分（複数選択可）
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => setCanFirstThird((p) => !p)}
                className={cn(
                  "p-2.5 rounded-xl border text-left flex items-center justify-between gap-1.5 cursor-pointer transition-all",
                  canFirstThird
                    ? "bg-teal-500/12 border-teal-500 text-teal-800 dark:text-teal-300 font-black"
                    : "bg-card border-border text-muted-foreground font-bold"
                )}
              >
                <span className="text-xs">1・3塁審 OK</span>
                {canFirstThird && <Check className="w-3.5 h-3.5 shrink-0" />}
              </button>

              <button
                type="button"
                onClick={() => setCanSecond((p) => !p)}
                className={cn(
                  "p-2.5 rounded-xl border text-left flex items-center justify-between gap-1.5 cursor-pointer transition-all",
                  canSecond
                    ? "bg-teal-500/12 border-teal-500 text-teal-800 dark:text-teal-300 font-black"
                    : "bg-card border-border text-muted-foreground font-bold"
                )}
              >
                <span className="text-xs">2塁審(中入り)OK</span>
                {canSecond && <Check className="w-3.5 h-3.5 shrink-0" />}
              </button>

              <button
                type="button"
                onClick={() => setCanLeagueDispatch((p) => !p)}
                className={cn(
                  "p-2.5 rounded-xl border text-left flex items-center justify-between gap-1.5 cursor-pointer transition-all",
                  canLeagueDispatch
                    ? "bg-amber-500/15 border-amber-500 text-amber-800 dark:text-amber-300 font-black"
                    : "bg-card border-border text-muted-foreground font-bold"
                )}
              >
                <span className="text-xs">連盟派遣 OK</span>
                {canLeagueDispatch && <Check className="w-3.5 h-3.5 shrink-0" />}
              </button>
            </div>
          </div>

          {/* 4. 個人所有している審判用具 */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-black text-foreground">
                個人所有している審判服・防具
              </label>
              <button
                type="button"
                onClick={toggleAllPlateArmor}
                className="text-[10.5px] font-black text-primary hover:underline cursor-pointer"
              >
                球審防具3点を一括切替
              </button>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {UMPIRE_GEAR_OPTIONS.map((gear) => {
                const selected = ownedGear.includes(gear.id);
                return (
                  <button
                    key={gear.id}
                    type="button"
                    onClick={() => toggleGear(gear.id)}
                    className={cn(
                      "py-2 px-2 rounded-xl border text-[11px] flex items-center justify-center gap-1 transition-all cursor-pointer",
                      selected
                        ? "bg-primary/12 border-primary text-primary font-black"
                        : "bg-card border-border text-muted-foreground hover:bg-muted font-bold"
                    )}
                  >
                    {selected && <Check className="w-3 h-3 shrink-0" />}
                    <span className="truncate">{gear.shortLabel}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 5. 経験年数＆補足メモ */}
          <div className="grid grid-cols-3 gap-2.5">
            <div className="col-span-1 space-y-1">
              <label className="text-[11px] font-black text-foreground block">
                経験年数
              </label>
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  min={0}
                  max={60}
                  value={experienceYearsText}
                  onChange={(e) => setExperienceYearsText(e.target.value)}
                  placeholder="例: 2"
                  className="w-full px-2.5 py-2 rounded-xl bg-muted/50 border border-border text-xs font-bold text-foreground"
                />
                <span className="text-xs font-bold text-muted-foreground shrink-0">
                  年
                </span>
              </div>
            </div>

            <div className="col-span-2 space-y-1">
              <label className="text-[11px] font-black text-foreground block">
                稼働条件・ひとことメモ（任意）
              </label>
              <input
                type="text"
                value={availabilityNote}
                onChange={(e) => setAvailabilityNote(e.target.value)}
                placeholder="例: 土曜午後のみ可 / 低学年球審練習中"
                className="w-full px-3 py-2 rounded-xl bg-muted/50 border border-border text-xs font-bold text-foreground"
              />
            </div>
          </div>
        </div>

        <div className="p-3.5 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 border-t border-border bg-card flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className="flex-1 py-2.5 rounded-xl bg-card hover:bg-muted border border-border text-xs font-bold text-foreground cursor-pointer"
          >
            キャンセル
          </button>
          <button
            type="button"
            onClick={() => void handleSubmit()}
            disabled={isSaving}
            className="flex-1 py-2.5 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-black shadow-xs flex items-center justify-center gap-1.5 disabled:opacity-60 cursor-pointer"
          >
            {isSaving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Check className="w-4 h-4" />
            )}
            <span>スキルを保存</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// =========================================================
// 2. 自チーム試合の2/3/4人制 審判割当モーダル（match_day_ops 自動同期）
// =========================================================
export interface SaveMatchUmpirePlanPayload {
  matchId: string;
  crewSize: UmpireCrewSize;
  arrangementMode: MatchUmpireArrangementMode;
  slots: MatchUmpireSlot[];
  groundRuleMemo: string;
}

export interface MatchUmpirePlanModalProps {
  isOpen: boolean;
  onClose: () => void;
  plan: MatchUmpirePlanItem | null;
  adultMembers: readonly UmpireAdultMemberSummary[];
  skillProfiles: readonly TeamUmpireSkillProfile[];
  trackRecords: readonly MemberUmpireTrackRecord[];
  isSaving: boolean;
  onSave: (payload: SaveMatchUmpirePlanPayload) => Promise<void>;
}

export function MatchUmpirePlanModal({
  isOpen,
  onClose,
  plan,
  adultMembers,
  skillProfiles,
  trackRecords,
  isSaving,
  onSave,
}: MatchUmpirePlanModalProps) {
  const [mounted, setMounted] = useState(false);
  const [crewSize, setCrewSize] = useState<UmpireCrewSize>(4);
  const [arrangementMode, setArrangementMode] =
    useState<MatchUmpireArrangementMode>("mutual");
  const [slots, setSlots] = useState<MatchUmpireSlot[]>([]);
  const [groundRuleMemo, setGroundRuleMemo] = useState<string>("");

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!isOpen || !plan) return;
    setCrewSize(plan.crewSize);
    setArrangementMode(plan.arrangementMode);
    setSlots(normalizeMatchUmpireSlots(plan.slots, plan.crewSize));
    setGroundRuleMemo(plan.groundRuleMemo || "");
  }, [isOpen, plan]);

  const profileByMemberId = useMemo(
    () => new Map(skillProfiles.map((p) => [p.memberId, p])),
    [skillProfiles]
  );

  const trackByMemberId = useMemo(() => {
    const m = new Map<string, MemberUmpireTrackRecord>();
    for (const r of trackRecords) {
      if (r.memberId) m.set(r.memberId, r);
    }
    return m;
  }, [trackRecords]);

  // ポジション適性と現在の負担回数を加味したLiffSelect候補リスト生成
  const buildMemberOptionsForPosition = (
    pos: "P" | "1B" | "2B" | "3B" | "SUB"
  ): LiffSelectOption[] => {
    const sorted = [...adultMembers].sort((a, b) => {
      const pa = profileByMemberId.get(a.id);
      const pb = profileByMemberId.get(b.id);
      const fitA =
        pos === "P"
          ? pa?.plateScope === "official"
            ? 2
            : pa?.canPlate
            ? 1
            : 0
          : pos === "2B"
          ? pa?.canSecond
            ? 2
            : pa?.canFirstThird
            ? 1
            : 0
          : pa?.canFirstThird || pa?.canPlate
          ? 2
          : 0;
      const fitB =
        pos === "P"
          ? pb?.plateScope === "official"
            ? 2
            : pb?.canPlate
            ? 1
            : 0
          : pos === "2B"
          ? pb?.canSecond
            ? 2
            : pb?.canFirstThird
            ? 1
            : 0
          : pb?.canFirstThird || pb?.canPlate
          ? 2
          : 0;
      if (fitA !== fitB) return fitB - fitA;

      const countA = trackByMemberId.get(a.id)?.totalGames || 0;
      const countB = trackByMemberId.get(b.id)?.totalGames || 0;
      if (countA !== countB) return countA - countB; // 負担の少ない順を上位に！

      if (a.isFatherOrStaff !== b.isFatherOrStaff) {
        return a.isFatherOrStaff ? -1 : 1;
      }
      return a.name.localeCompare(b.name, "ja");
    });

    const opts: LiffSelectOption[] = [
      {
        value: "__UNSET__",
        label: "担当者を選択してください",
        badge: "未選択",
        badgeTone: "slate",
      },
    ];

    for (const m of sorted) {
      const prof = profileByMemberId.get(m.id);
      const rec = trackByMemberId.get(m.id);
      const certMeta = getCertificationMeta(prof?.certification || "none");
      const skillTags: string[] = [];
      if (prof && prof.certification !== "none") {
        skillTags.push(certMeta.shortLabel);
      }
      if (prof?.plateScope === "official") {
        skillTags.push("公式球審◎");
      } else if (prof?.plateScope === "practice_only") {
        skillTags.push("OP球審○");
      } else if (prof?.canFirstThird) {
        skillTags.push("塁審OK");
      }
      const loadLabel = rec
        ? `計${rec.totalGames}回(球${rec.plateCount}・塁${rec.baseCount})`
        : "今季0回";

      opts.push({
        value: `id:${m.id}`,
        label: m.name,
        sublabel:
          skillTags.length > 0
            ? `${skillTags.join(" / ")}${m.childSummary ? ` ｜ 選手: ${m.childSummary}` : ""}`
            : m.childSummary
            ? `選手: ${m.childSummary}`
            : undefined,
        badge: loadLabel,
        badgeTone:
          pos === "P" && prof?.canPlate
            ? "amber"
            : prof?.canFirstThird || prof?.canPlate
            ? "teal"
            : "slate",
        group:
          prof?.canPlate || prof?.canFirstThird
            ? "審判スキル登録メンバー（負担が少ない順）"
            : "その他のチームメンバー",
      });
    }

    return opts;
  };

  if (!mounted || !isOpen || !plan) return null;

  const handleCrewSizeChange = (nextSize: UmpireCrewSize) => {
    setCrewSize(nextSize);
    setSlots((prev) => normalizeMatchUmpireSlots(prev, nextSize));
  };

  const updateSlotSource = (
    pos: "P" | "1B" | "2B" | "3B" | "SUB",
    nextSource: MatchUmpireSlotSource
  ) => {
    setSlots((prev) =>
      prev.map((s) => {
        if (s.position !== pos) return s;
        if (nextSource !== "my_team") {
          return {
            ...s,
            source: nextSource,
            memberId: null,
            assigneeName: "",
          };
        }
        return {
          ...s,
          source: "my_team",
        };
      })
    );
  };

  const updateSlotMemberSelect = (
    pos: "P" | "1B" | "2B" | "3B" | "SUB",
    selectedVal: string
  ) => {
    if (selectedVal === "__UNSET__") {
      setSlots((prev) =>
        prev.map((s) =>
          s.position === pos
            ? { ...s, source: "unset", memberId: null, assigneeName: "" }
            : s
        )
      );
      return;
    }
    if (selectedVal.startsWith("id:")) {
      const memId = selectedVal.slice(3);
      const found = adultMembers.find((m) => m.id === memId);
      if (found) {
        setSlots((prev) =>
          prev.map((s) =>
            s.position === pos
              ? {
                  ...s,
                  source: "my_team",
                  memberId: found.id,
                  assigneeName: found.name,
                }
              : s
          )
        );
      }
    }
  };

  const updateSlotFreeName = (
    pos: "P" | "1B" | "2B" | "3B" | "SUB",
    freeName: string
  ) => {
    const matched = adultMembers.find((m) => m.name === freeName.trim());
    setSlots((prev) =>
      prev.map((s) =>
        s.position === pos
          ? {
              ...s,
              source: freeName.trim() ? "my_team" : "unset",
              memberId: matched?.id || null,
              assigneeName: freeName,
            }
          : s
      )
    );
  };

  const handleToggleReserveSlot = () => {
    const hasSub = slots.some((s) => s.position === "SUB");
    if (hasSub) {
      setSlots((prev) => prev.filter((s) => s.position !== "SUB"));
    } else {
      setSlots((prev) => [
        ...prev,
        {
          position: "SUB",
          source: "my_team",
          memberId: null,
          assigneeName: "",
        },
      ]);
    }
  };

  const handleSubmit = async () => {
    await onSave({
      matchId: plan.matchId,
      crewSize,
      arrangementMode,
      slots,
      groundRuleMemo: groundRuleMemo.trim(),
    });
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="試合の審判クルー割当"
      className="fixed inset-0 z-[9999] bg-slate-950/70 flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSaving) onClose();
      }}
    >
      <div
        className="w-full sm:max-w-lg max-h-[88dvh] sm:max-h-[90dvh] rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-primary px-4 py-3 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <p className="text-xs sm:text-sm font-black text-white truncate">
              試合の審判クルー割当（当日のしおり自動連動）
            </p>
            <p className="text-[10px] font-bold text-slate-300 truncate">
              {formatJaShortDate(plan.date)} vs {plan.opponent}
              {plan.venueName ? ` ＠${plan.venueName}` : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            aria-label="閉じる"
            className="w-8 h-8 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* 1. 運用方式 */}
          <div className="space-y-1.5">
            <label className="text-xs font-black text-foreground block">
              審判の運用形式
            </label>
            <LiffSelect
              value={arrangementMode}
              onChange={(val) =>
                setArrangementMode(val as MatchUmpireArrangementMode)
              }
              options={MATCH_ARRANGEMENT_MODE_OPTIONS.map((m) => ({
                value: m.id,
                label: m.label,
                sublabel: m.description,
                badge: m.shortLabel,
                badgeTone: m.id === "league_assigned" ? "slate" : "primary",
              }))}
              title="審判の運用形式を選択"
              searchable={false}
            />
          </div>

          {arrangementMode === "league_assigned" ? (
            <div className="rounded-xl bg-muted/60 border border-border p-3.5 text-xs font-bold text-muted-foreground leading-relaxed">
              大会本部・連盟派遣審判のみで運営されるため、試合詳細の当日のしおり「審判」枠も自動的に
              <strong className="text-foreground">「なし（自チーム出し不要）」</strong>
              へ同期されます。
            </div>
          ) : (
            <>
              {/* 2. 審判人数（1〜4人制） */}
              <div className="space-y-1.5">
                <label className="text-xs font-black text-foreground block">
                  審判人数（クルー編成）
                </label>
                <div className="grid grid-cols-4 gap-1.5">
                  {([2, 3, 4, 1] as const).map((sz) => {
                    const active = crewSize === sz;
                    const posText = getStandardPositionsForCrewSize(sz)
                      .map((p) => (sz === 2 && p === "1B" ? "塁" : p))
                      .join("・");
                    return (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => handleCrewSizeChange(sz)}
                        className={cn(
                          "py-2 px-1.5 rounded-xl border text-center cursor-pointer transition-all",
                          active
                            ? "bg-primary text-primary-foreground border-primary font-black"
                            : "bg-card hover:bg-muted text-foreground border-border font-bold"
                        )}
                      >
                        <span className="text-xs block">{sz}人制</span>
                        <span
                          className={cn(
                            "text-[9px] block mt-0.5",
                            active
                              ? "text-primary-foreground/85"
                              : "text-muted-foreground"
                          )}
                        >
                          {posText}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 3. ポジション別割当スロット */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-foreground">
                    ポジション別割当（スキル・担当回数順で表示）
                  </span>
                  <button
                    type="button"
                    onClick={handleToggleReserveSlot}
                    className="text-[11px] font-black text-primary hover:underline cursor-pointer"
                  >
                    {slots.some((s) => s.position === "SUB")
                      ? "− 予備審枠を外す"
                      : "＋ 予備・待機審判枠を追加"}
                  </button>
                </div>

                {slots.map((slot) => {
                  const posLabel = getSlotPositionDisplayLabel(
                    slot.position,
                    crewSize
                  );
                  const selectVal = slot.memberId
                    ? `id:${slot.memberId}`
                    : "__UNSET__";

                  return (
                    <div
                      key={slot.position}
                      className="rounded-xl border border-border bg-muted/35 p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg bg-[#0f172a] text-amber-300 text-xs font-black">
                          {posLabel}
                        </span>

                        <div className="flex items-center gap-1">
                          {(
                            [
                              { key: "my_team", label: "自チーム" },
                              { key: "opponent", label: "相手" },
                              { key: "league", label: "本部" },
                              { key: "unset", label: "未定" },
                            ] as const
                          ).map((src) => {
                            const isSelected = slot.source === src.key;
                            return (
                              <button
                                key={src.key}
                                type="button"
                                onClick={() =>
                                  updateSlotSource(slot.position, src.key)
                                }
                                className={cn(
                                  "px-2 py-1 rounded-lg text-[10.5px] border transition-all cursor-pointer",
                                  isSelected
                                    ? src.key === "my_team"
                                      ? "bg-primary text-primary-foreground border-primary font-black"
                                      : "bg-[#0f172a] text-white border-[#0f172a] font-black"
                                    : "bg-card text-muted-foreground border-border hover:bg-muted font-bold"
                                )}
                              >
                                {src.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {slot.source === "my_team" && (
                        <div className="space-y-1.5">
                          <LiffSelect
                            value={selectVal}
                            onChange={(val) =>
                              updateSlotMemberSelect(slot.position, val)
                            }
                            options={buildMemberOptionsForPosition(
                              slot.position
                            )}
                            title={`${posLabel}の担当者を選択`}
                            subtitle="スキル登録および今季担当回数が少ない順で並んでいます"
                            searchable={true}
                            searchPlaceholder="名前で検索..."
                            displayValueOverride={
                              !slot.memberId && slot.assigneeName
                                ? `${slot.assigneeName}（自由入力）`
                                : undefined
                            }
                          />
                          <input
                            type="text"
                            value={slot.assigneeName}
                            onChange={(e) =>
                              updateSlotFreeName(slot.position, e.target.value)
                            }
                            placeholder="名簿外のお父さん・OB等の場合は直接入力も可"
                            className="w-full px-2.5 py-1.5 rounded-lg bg-card border border-border text-[11px] font-bold text-foreground"
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {/* 4. 試合前確認・グラウンドルールメモ */}
          <div className="space-y-1">
            <label className="text-xs font-black text-foreground block">
              グラウンドルール・審判引継メモ（任意）
            </label>
            <input
              type="text"
              value={groundRuleMemo}
              onChange={(e) => setGroundRuleMemo(e.target.value)}
              placeholder="例: 後攻が球審 / 1時間20分制限・70球確認・審判服着用"
              className="w-full px-3 py-2 rounded-xl bg-muted/50 border border-border text-xs font-bold text-foreground"
            />
            <p className="text-[10px] font-bold text-muted-foreground">
              ※保存すると試合詳細ページの「当日のしおり・審判担当」およびLINE連絡文へ自動反映されます
            </p>
          </div>
        </div>

        <div className="p-3.5 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 border-t border-border bg-card flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className="flex-1 py-2.5 rounded-xl bg-card hover:bg-muted border border-border text-xs font-bold text-foreground cursor-pointer"
          >
            キャンセル
          </button>
          <button
            type="button"
            onClick={() => void handleSubmit()}
            disabled={isSaving}
            className="flex-1 py-2.5 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-black shadow-xs flex items-center justify-center gap-1.5 disabled:opacity-60 cursor-pointer"
          >
            {isSaving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <ShieldCheck className="w-4 h-4" />
            )}
            <span>割当を保存（しおり同期）</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// =========================================================
// 3. 連盟派遣審判・大会本部割当・講習会 登録／編集モーダル
// =========================================================
export interface UpsertUmpireDispatchPayload {
  id?: string;
  dispatchDate: string;
  startTime: string | null;
  endTime: string | null;
  dispatchType: UmpireDispatchType;
  status: UmpireDispatchStatus;
  title: string;
  leagueOrTournament: string;
  venueName: string;
  matchCardText: string;
  crewSize: UmpireCrewSize;
  assignments: UmpireDispatchAssignment[];
  belongingsOrUniform: string;
  importantNotice: string;
  notes: string;
}

export interface UpsertUmpireDispatchModalProps {
  isOpen: boolean;
  onClose: () => void;
  editingItem: UmpireDispatchRecordItem | null;
  adultMembers: readonly UmpireAdultMemberSummary[];
  skillProfiles: readonly TeamUmpireSkillProfile[];
  grounds: readonly LiffGroundItem[];
  canDelete: boolean;
  isSaving: boolean;
  onSave: (payload: UpsertUmpireDispatchPayload) => Promise<void>;
  onDelete?: (id: string) => Promise<void>;
}

export function UpsertUmpireDispatchModal({
  isOpen,
  onClose,
  editingItem,
  adultMembers,
  skillProfiles,
  grounds,
  canDelete,
  isSaving,
  onSave,
  onDelete,
}: UpsertUmpireDispatchModalProps) {
  const [mounted, setMounted] = useState(false);
  const [dispatchType, setDispatchType] =
    useState<UmpireDispatchType>("league_game");
  const [status, setStatus] = useState<UmpireDispatchStatus>("scheduled");
  const [dispatchDate, setDispatchDate] = useState<string>("");
  const [startTime, setStartTime] = useState<string>("08:30");
  const [endTime, setEndTime] = useState<string>("12:30");
  const [title, setTitle] = useState<string>("");
  const [leagueOrTournament, setLeagueOrTournament] = useState<string>("");
  const [venueName, setVenueName] = useState<string>("");
  const [matchCardText, setMatchCardText] = useState<string>("");
  const [crewSize, setCrewSize] = useState<UmpireCrewSize>(4);
  const [assignments, setAssignments] = useState<UmpireDispatchAssignment[]>([]);
  const [belongingsOrUniform, setBelongingsOrUniform] = useState<string>("");
  const [importantNotice, setImportantNotice] = useState<string>("");
  const [notes, setNotes] = useState<string>("");
  const [confirmDelete, setConfirmDelete] = useState<boolean>(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setConfirmDelete(false);
    if (editingItem) {
      setDispatchType(editingItem.dispatchType);
      setStatus(editingItem.status);
      setDispatchDate(editingItem.dispatchDate);
      setStartTime(editingItem.startTime || "");
      setEndTime(editingItem.endTime || "");
      setTitle(editingItem.title);
      setLeagueOrTournament(editingItem.leagueOrTournament || "");
      setVenueName(editingItem.venueName || "");
      setMatchCardText(editingItem.matchCardText || "");
      setCrewSize(editingItem.crewSize);
      setAssignments(
        editingItem.assignments.length > 0
          ? editingItem.assignments.map((a) => ({ ...a }))
          : [{ memberId: null, memberName: "", position: "1B", gameCount: 1 }]
      );
      setBelongingsOrUniform(editingItem.belongingsOrUniform || "");
      setImportantNotice(editingItem.importantNotice || "");
      setNotes(editingItem.notes || "");
    } else {
      const today = new Date();
      const yyyy = today.getFullYear();
      const mm = String(today.getMonth() + 1).padStart(2, "0");
      const dd = String(today.getDate()).padStart(2, "0");
      setDispatchType("league_game");
      setStatus("scheduled");
      setDispatchDate(`${yyyy}-${mm}-${dd}`);
      setStartTime("08:30");
      setEndTime("12:30");
      setTitle("");
      setLeagueOrTournament("");
      setVenueName("");
      setMatchCardText("");
      setCrewSize(4);
      setAssignments([
        { memberId: null, memberName: "", position: "1B", gameCount: 1 },
      ]);
      setBelongingsOrUniform("");
      setImportantNotice("");
      setNotes("");
    }
  }, [isOpen, editingItem]);

  const profileByMemberId = useMemo(
    () => new Map(skillProfiles.map((p) => [p.memberId, p])),
    [skillProfiles]
  );

  const memberSelectOptions: LiffSelectOption[] = useMemo(() => {
    const sorted = [...adultMembers].sort((a, b) => {
      const pa = profileByMemberId.get(a.id);
      const pb = profileByMemberId.get(b.id);
      const dispA = pa?.canLeagueDispatch ? 1 : 0;
      const dispB = pb?.canLeagueDispatch ? 1 : 0;
      if (dispA !== dispB) return dispB - dispA;
      if (a.isFatherOrStaff !== b.isFatherOrStaff) {
        return a.isFatherOrStaff ? -1 : 1;
      }
      return a.name.localeCompare(b.name, "ja");
    });

    return [
      { value: "__UNSET__", label: "派遣メンバーを選択" },
      ...sorted.map((m) => {
        const prof = profileByMemberId.get(m.id);
        const certMeta = getCertificationMeta(prof?.certification || "none");
        return {
          value: `id:${m.id}`,
          label: m.name,
          sublabel: prof?.canLeagueDispatch
            ? "連盟派遣OK登録メンバー"
            : m.childSummary
            ? `選手: ${m.childSummary}`
            : undefined,
          badge: prof && prof.certification !== "none" ? certMeta.shortLabel : undefined,
          badgeTone: prof?.canLeagueDispatch ? ("amber" as const) : ("slate" as const),
        };
      }),
    ];
  }, [adultMembers, profileByMemberId]);

  const positionOptions: LiffSelectOption[] = useMemo(
    () =>
      (["P", "1B", "2B", "3B", "SUB", "CLINIC"] as UmpirePositionCode[]).map(
        (code) => ({
          value: code,
          label: UMPIRE_POSITION_META[code].label,
        })
      ),
    []
  );

  if (!mounted || !isOpen) return null;

  const addAssignmentRow = () => {
    setAssignments((prev) => [
      ...prev,
      {
        memberId: null,
        memberName: "",
        position: dispatchType === "clinic" ? "CLINIC" : "3B",
        gameCount: 1,
      },
    ]);
  };

  const removeAssignmentRow = (idx: number) => {
    setAssignments((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = async () => {
    if (!dispatchDate) {
      toast.error("派遣日を選択してください");
      return;
    }
    if (!title.trim()) {
      toast.error("派遣件名（大会名・講習名など）を入力してください");
      return;
    }
    const validAssignments = assignments.filter((a) => a.memberName.trim().length > 0);
    if (validAssignments.length === 0) {
      toast.error("派遣メンバーを1名以上選択または入力してください");
      return;
    }

    await onSave({
      id: editingItem?.id,
      dispatchDate,
      startTime: startTime || null,
      endTime: endTime || null,
      dispatchType,
      status,
      title: title.trim(),
      leagueOrTournament: leagueOrTournament.trim(),
      venueName: venueName.trim(),
      matchCardText: matchCardText.trim(),
      crewSize,
      assignments: validAssignments,
      belongingsOrUniform: belongingsOrUniform.trim(),
      importantNotice: importantNotice.trim(),
      notes: notes.trim(),
    });
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={editingItem ? "審判派遣・講習の編集" : "審判派遣・講習の新規登録"}
      className="fixed inset-0 z-[9999] bg-slate-950/70 flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSaving) onClose();
      }}
    >
      <div
        className="w-full sm:max-w-lg max-h-[88dvh] sm:max-h-[90dvh] rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-teal-500 px-4 py-3 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <p className="text-xs sm:text-sm font-black text-white truncate">
              {editingItem
                ? "連盟派遣・講習実績の編集"
                : "連盟派遣審判・講習会を登録"}
            </p>
            <p className="text-[10px] font-bold text-slate-300 truncate">
              自チーム以外の大会本部割当・連盟派遣・審判講習を記録
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            aria-label="閉じる"
            className="w-8 h-8 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
          {/* 種別 ＆ ステータス */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="text-[11px] font-black text-foreground block">
                派遣区分
              </label>
              <LiffSelect
                value={dispatchType}
                onChange={(val) => {
                  const nextType = val as UmpireDispatchType;
                  setDispatchType(nextType);
                  if (nextType === "clinic") {
                    setAssignments((prev) =>
                      prev.map((a) => ({ ...a, position: "CLINIC", gameCount: 1 }))
                    );
                  }
                }}
                options={UMPIRE_DISPATCH_TYPE_OPTIONS.map((t) => ({
                  value: t.id,
                  label: t.label,
                }))}
                title="派遣区分を選択"
                accent="teal"
                searchable={false}
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-black text-foreground block">
                進行ステータス
              </label>
              <LiffSelect
                value={status}
                onChange={(val) => setStatus(val as UmpireDispatchStatus)}
                options={UMPIRE_DISPATCH_STATUS_OPTIONS.map((s) => ({
                  value: s.id,
                  label: s.label,
                }))}
                title="ステータスを選択"
                accent="teal"
                searchable={false}
              />
            </div>
          </div>

          {/* 件名 */}
          <div className="space-y-1">
            <label className="text-[11px] font-black text-foreground block">
              件名（大会・派遣枠・講習会名） <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例: 秋季区民大会 準決勝 第1・第2試合 / 春季連盟審判講習会"
              className="w-full px-3 py-2 rounded-xl bg-muted/50 border border-border text-xs font-bold text-foreground"
            />
          </div>

          {/* 日付 ＆ 開始・終了時刻（Time ピッカー） */}
          <div className="grid grid-cols-3 gap-2">
            <div className="space-y-1">
              <label className="text-[11px] font-black text-foreground block">
                派遣日 <span className="text-rose-500">*</span>
              </label>
              <input
                type="date"
                value={dispatchDate}
                onChange={(e) => setDispatchDate(e.target.value)}
                className="w-full px-2 py-2 rounded-xl bg-muted/50 border border-border text-xs font-bold text-foreground"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-black text-foreground block">
                開始時刻
              </label>
              <input
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                className="w-full px-2 py-2 rounded-xl bg-muted/50 border border-border text-xs font-bold text-foreground"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-black text-foreground block">
                終了予定
              </label>
              <input
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                className="w-full px-2 py-2 rounded-xl bg-muted/50 border border-border text-xs font-bold text-foreground"
              />
            </div>
          </div>

          {/* 会場（LiffLocationPicker） ＆ 主催連盟 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="text-[11px] font-black text-foreground block">
                派遣先球場・会場
              </label>
              <LiffLocationPicker
                value={venueName}
                onChange={setVenueName}
                grounds={grounds}
                title="派遣先の球場・会場を選択"
                placeholder="球場マスタまたは手入力"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-black text-foreground block">
                主催連盟・大会名（任意）
              </label>
              <input
                type="text"
                value={leagueOrTournament}
                onChange={(e) => setLeagueOrTournament(e.target.value)}
                placeholder="例: 〇〇軟式野球連盟 学童部"
                className="w-full px-3 py-2 rounded-xl bg-muted/50 border border-border text-xs font-bold text-foreground"
              />
            </div>
          </div>

          {/* 担当カード詳細 ＆ 審判制 */}
          {dispatchType !== "clinic" && (
            <div className="grid grid-cols-3 gap-2">
              <div className="col-span-2 space-y-1">
                <label className="text-[11px] font-black text-foreground block">
                  担当試合枠・対戦カードメモ
                </label>
                <input
                  type="text"
                  value={matchCardText}
                  onChange={(e) => setMatchCardText(e.target.value)}
                  placeholder="例: A面 第1試合(1塁審)・第2試合(球審)"
                  className="w-full px-3 py-2 rounded-xl bg-muted/50 border border-border text-xs font-bold text-foreground"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-black text-foreground block">
                  審判制
                </label>
                <LiffSelect
                  value={String(crewSize)}
                  onChange={(v) => setCrewSize(Number(v) as UmpireCrewSize)}
                  options={[
                    { value: "4", label: "4人制" },
                    { value: "3", label: "3人制" },
                    { value: "2", label: "2人制" },
                  ]}
                  title="審判人数を選択"
                  accent="teal"
                  searchable={false}
                />
              </div>
            </div>
          )}

          {/* 派遣メンバー＆担当ポジション・試合数 */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-black text-foreground flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                <span>派遣メンバー・担当内訳</span>
              </label>
              <button
                type="button"
                onClick={addAssignmentRow}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-teal-500/12 text-teal-700 dark:text-teal-300 border border-teal-500/30 text-[11px] font-black cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                <span>1名追加</span>
              </button>
            </div>

            <div className="space-y-2">
              {assignments.map((row, idx) => {
                const selectVal = row.memberId ? `id:${row.memberId}` : "__UNSET__";
                return (
                  <div
                    key={idx}
                    className="rounded-xl border border-border bg-muted/35 p-2.5 space-y-2"
                  >
                    <div className="flex items-center gap-2">
                      <div className="flex-1 min-w-0">
                        <LiffSelect
                          value={selectVal}
                          onChange={(val) => {
                            if (val === "__UNSET__") {
                              setAssignments((prev) =>
                                prev.map((a, i) =>
                                  i === idx
                                    ? { ...a, memberId: null, memberName: "" }
                                    : a
                                )
                              );
                            } else if (val.startsWith("id:")) {
                              const mid = val.slice(3);
                              const found = adultMembers.find((m) => m.id === mid);
                              if (found) {
                                setAssignments((prev) =>
                                  prev.map((a, i) =>
                                    i === idx
                                      ? { ...a, memberId: found.id, memberName: found.name }
                                      : a
                                  )
                                );
                              }
                            }
                          }}
                          options={memberSelectOptions}
                          title="派遣メンバーを選択"
                          accent="teal"
                          size="sm"
                          searchable={true}
                          displayValueOverride={
                            !row.memberId && row.memberName
                              ? `${row.memberName}（手入力）`
                              : undefined
                          }
                        />
                      </div>
                      {assignments.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeAssignmentRow(idx)}
                          aria-label="枠を削除"
                          className="p-2 rounded-lg text-rose-600 hover:bg-rose-500/10 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-12 gap-1.5 items-center">
                      <input
                        type="text"
                        value={row.memberName}
                        onChange={(e) => {
                          const v = e.target.value;
                          const matched = adultMembers.find((m) => m.name === v.trim());
                          setAssignments((prev) =>
                            prev.map((a, i) =>
                              i === idx
                                ? { ...a, memberId: matched?.id || null, memberName: v }
                                : a
                            )
                          );
                        }}
                        placeholder="氏名（リスト選択または直接入力）"
                        className="col-span-5 px-2.5 py-1.5 rounded-lg bg-card border border-border text-[11px] font-bold text-foreground"
                      />
                      <div className="col-span-4">
                        <LiffSelect
                          value={row.position}
                          onChange={(val) =>
                            setAssignments((prev) =>
                              prev.map((a, i) =>
                                i === idx
                                  ? { ...a, position: val as UmpirePositionCode }
                                  : a
                              )
                            )
                          }
                          options={positionOptions}
                          title="担当ポジション"
                          size="xs"
                          searchable={false}
                        />
                      </div>
                      <div className="col-span-3">
                        <LiffSelect
                          value={String(row.gameCount)}
                          onChange={(val) =>
                            setAssignments((prev) =>
                              prev.map((a, i) =>
                                i === idx ? { ...a, gameCount: Number(val) } : a
                              )
                            )
                          }
                          options={[1, 2, 3, 4].map((n) => ({
                            value: String(n),
                            label: `${n}試合`,
                          }))}
                          title="担当試合数"
                          size="xs"
                          searchable={false}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 服装・持ち物 */}
          <div className="space-y-1.5">
            <label className="text-[11px] font-black text-foreground block">
              服装・持ち物指定（タップで定型文セット可）
            </label>
            <div className="flex items-center gap-1 flex-wrap">
              {UMPIRE_UNIFORM_PRESETS.map((preset, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setBelongingsOrUniform(preset)}
                  className="px-2 py-0.5 rounded-md bg-muted hover:bg-muted/80 border border-border text-[10px] font-bold text-foreground cursor-pointer"
                >
                  定型{i + 1}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={belongingsOrUniform}
              onChange={(e) => setBelongingsOrUniform(e.target.value)}
              placeholder="例: 連盟審判服・紺ズボン・黒靴・ハケ・インジケーター"
              className="w-full px-3 py-2 rounded-xl bg-muted/50 border border-border text-xs font-bold text-foreground"
            />
          </div>

          {/* 注意事項・特記事項（ImportantNoticeBanner 連動） */}
          <div className="space-y-1">
            <label className="text-[11px] font-black text-amber-800 dark:text-amber-300 flex items-center gap-1">
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>注意事項・特記事項（点呼時刻・駐車証ルール等・任意）</span>
            </label>
            <textarea
              rows={2}
              value={importantNotice}
              onChange={(e) => setImportantNotice(e.target.value)}
              placeholder="例: 08:00 本部前点呼あり / 専用駐車証をダッシュボードに掲示"
              className="w-full px-3 py-2 rounded-xl bg-amber-500/[0.06] border border-amber-500/35 text-xs font-bold text-foreground resize-y"
            />
          </div>

          {/* 備考 */}
          <div className="space-y-1">
            <label className="text-[11px] font-black text-foreground block">
              備考・日当/弁当連絡メモ（任意）
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="例: 連盟より昼食支給あり / 雨天時は06:30判断"
              className="w-full px-3 py-2 rounded-xl bg-muted/50 border border-border text-xs font-bold text-foreground"
            />
          </div>

          {/* 削除導線（編集時・権限者のみ） */}
          {editingItem && canDelete && onDelete && (
            <div className="pt-2 border-t border-border">
              {confirmDelete ? (
                <div className="rounded-xl bg-rose-500/10 border border-rose-500/35 p-3 flex items-center justify-between gap-2">
                  <span className="text-xs font-black text-rose-700 dark:text-rose-300">
                    この派遣記録を削除しますか？
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="px-2.5 py-1 rounded-lg bg-card border border-border text-[11px] font-bold cursor-pointer"
                    >
                      戻る
                    </button>
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => void onDelete(editingItem.id)}
                      className="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-black cursor-pointer"
                    >
                      削除確定
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex items-center gap-1 text-xs font-bold text-rose-600 hover:underline cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>この派遣データを削除</span>
                </button>
              )}
            </div>
          )}
        </div>

        <div className="p-3.5 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 border-t border-border bg-card flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className="flex-1 py-2.5 rounded-xl bg-card hover:bg-muted border border-border text-xs font-bold text-foreground cursor-pointer"
          >
            キャンセル
          </button>
          <button
            type="button"
            onClick={() => void handleSubmit()}
            disabled={isSaving}
            className="flex-1 py-2.5 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-black shadow-xs flex items-center justify-center gap-1.5 disabled:opacity-60 cursor-pointer"
          >
            {isSaving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Check className="w-4 h-4" />
            )}
            <span>{editingItem ? "更新する" : "派遣を登録"}</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
