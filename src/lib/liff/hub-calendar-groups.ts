// filepath: src/lib/liff/hub-calendar-groups.ts

export type HubCalendarActivitySlotType =
  | "match"
  | "practice"
  | "camp"
  | "meeting"
  | "off";

export type HubCalendarGroupEventType =
  | "match"
  | "practice"
  | "camp"
  | "meeting";

export interface HubCalendarActivityGroupInput {
  id?: string;
  name?: string;
  targetGroup?: string | null;
  hasAm?: boolean;
  amType?: string | null;
  amTime?: string | null;
  amLocation?: string | null;
  hasPm?: boolean;
  pmType?: string | null;
  pmTime?: string | null;
  pmLocation?: string | null;
  dutyGroup?: string | null;
  carInfo?: string | null;
  // 互換フィールド
  time?: string | null;
  location?: string | null;
  eventType?: string | null;
}

export interface ParsedHubCalendarActivityGroup {
  id: string;
  name: string;
  targetGroup: string | null;
  showTargetBadge: boolean;
  type: HubCalendarGroupEventType;
  hasAm: boolean;
  amType: HubCalendarActivitySlotType;
  amTime: string;
  amLocation: string;
  hasPm: boolean;
  pmType: HubCalendarActivitySlotType;
  pmTime: string;
  pmLocation: string;
  dutyGroup: string;
}

function normalizeSlotType(
  raw: string | null | undefined
): HubCalendarActivitySlotType | null {
  const value = (raw || "").trim().toLowerCase();
  if (
    value === "match" ||
    value === "practice" ||
    value === "camp" ||
    value === "meeting" ||
    value === "off"
  ) {
    return value;
  }
  return null;
}

export function resolveHubCalendarEventCategory(params: {
  amType?: string | null;
  pmType?: string | null;
  eventType?: string | null;
  hasAm?: boolean;
  hasPm?: boolean;
}): HubCalendarGroupEventType {
  const normAm = normalizeSlotType(params.amType);
  const normPm = normalizeSlotType(params.pmType);
  const normEv = normalizeSlotType(params.eventType);

  const candidates = [
    params.hasAm !== false && normAm && normAm !== "off" ? normAm : null,
    params.hasPm !== false && normPm && normPm !== "off" ? normPm : null,
    normEv && normEv !== "off" ? normEv : null,
  ].filter((v): v is HubCalendarGroupEventType => Boolean(v));

  if (candidates.includes("match")) return "match";
  if (candidates.includes("camp")) return "camp";
  if (candidates.includes("meeting")) return "meeting";
  return "practice";
}

function toSafeString(raw: unknown): string {
  return typeof raw === "string" ? raw.trim() : "";
}

function normalizeDutyGroupLabel(raw: string | null | undefined): string {
  const trimmed = toSafeString(raw);
  if (!trimmed || trimmed === "なし") return "";
  return trimmed;
}

/**
 * DB / API から受け取る `activityGroups`（配列またはJSON文字列）を
 * トップページ「チームカレンダー」表示用の正規化済みグループ配列に変換する。
 * ※ 対象グループが「全体」の場合は冗長なためバッジ表示しない。
 */
export function parseHubCalendarActivityGroups(
  raw: unknown
): ParsedHubCalendarActivityGroup[] {
  let list: unknown[] = [];

  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        list = parsed;
      }
    } catch {
      return [];
    }
  } else {
    return [];
  }

  const normalized: ParsedHubCalendarActivityGroup[] = [];

  list.forEach((entry, idx) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return;
    const item = entry as HubCalendarActivityGroupInput;

    const rawId = toSafeString(item.id);
    const rawTarget = toSafeString(item.targetGroup);
    const targetGroup = rawTarget || null;
    const rawName = toSafeString(item.name);
    const name =
      rawName ||
      (targetGroup && targetGroup !== "全体"
        ? targetGroup
        : `グループ${idx + 1}`);

    const showTargetBadge = Boolean(
      targetGroup && targetGroup !== "全体" && !name.includes(targetGroup)
    );

    const rawAmType = normalizeSlotType(item.amType);
    const rawPmType = normalizeSlotType(item.pmType);
    const rawEventType = normalizeSlotType(item.eventType);

    const rawAmTime = toSafeString(item.amTime) || toSafeString(item.time);
    const rawAmLocation =
      toSafeString(item.amLocation) || toSafeString(item.location);
    const rawPmTime = toSafeString(item.pmTime);
    const rawPmLocation = toSafeString(item.pmLocation);

    const isAmExplicitOff = item.hasAm === false || rawAmType === "off";
    const isPmExplicitOff = item.hasPm === false || rawPmType === "off";
    const activeAmType = rawAmType && rawAmType !== "off" ? rawAmType : null;
    const activePmType = rawPmType && rawPmType !== "off" ? rawPmType : null;
    const activeEventType =
      rawEventType && rawEventType !== "off" ? rawEventType : null;

    const hasPm =
      !isPmExplicitOff &&
      Boolean(
        item.hasPm === true ||
          rawPmTime ||
          rawPmLocation ||
          activePmType
      );

    const hasAmSignal = Boolean(
      item.hasAm === true ||
        rawAmTime ||
        rawAmLocation ||
        activeAmType
    );
    const hasAm = !isAmExplicitOff && (hasAmSignal || !hasPm);

    const resolvedAmType: HubCalendarActivitySlotType = hasAm
      ? activeAmType || activeEventType || "practice"
      : "off";

    const resolvedPmType: HubCalendarActivitySlotType = hasPm
      ? activePmType || activeEventType || "practice"
      : "off";

    const type = resolveHubCalendarEventCategory({
      amType: resolvedAmType,
      pmType: resolvedPmType,
      eventType: item.eventType,
      hasAm,
      hasPm,
    });

    const amTime = hasAm ? rawAmTime || "時間調整中" : "";
    const amLocation = hasAm ? rawAmLocation || "確認中" : "";
    const pmTime = hasPm ? rawPmTime || "13:00〜17:00" : "";
    const pmLocation = hasPm
      ? rawPmLocation || rawAmLocation || "確認中"
      : "";

    const dutyGroup = normalizeDutyGroupLabel(item.dutyGroup);

    normalized.push({
      id: rawId || `grp_${idx + 1}`,
      name,
      targetGroup,
      showTargetBadge,
      type,
      hasAm,
      amType: resolvedAmType,
      amTime,
      amLocation,
      hasPm,
      pmType: resolvedPmType,
      pmTime,
      pmLocation,
      dutyGroup,
    });
  });

  return normalized;
}

/**
 * タイトル行右端に表示する当番班ラベルを解決する。
 * - グループ個別の当番班がある場合は重複排除して結合（例: "1班", "1班・2班"）
 * - グループ側に無い場合は親イベントの当番班へフォールバック
 */
export function resolveHubCalendarEventDutyLabel(
  groups: ReadonlyArray<Pick<ParsedHubCalendarActivityGroup, "dutyGroup">>,
  parentDutyGroup?: string | null
): string {
  const uniqueGroupDuties: string[] = [];
  for (const grp of groups) {
    const label = normalizeDutyGroupLabel(grp.dutyGroup);
    if (label && !uniqueGroupDuties.includes(label)) {
      uniqueGroupDuties.push(label);
    }
  }
  if (uniqueGroupDuties.length > 0) {
    return uniqueGroupDuties.join("・");
  }
  return normalizeDutyGroupLabel(parentDutyGroup);
}

/**
 * サーバーAPI側で `activityGroups` 内の場所名を球場マスタの正式名へ解決する。
 */
export function resolveActivityGroupLocationsWithVenueMap(
  groups: ReadonlyArray<Record<string, unknown>>,
  venueMap: ReadonlyMap<string, string>
): Array<Record<string, unknown>> {
  if (groups.length === 0 || venueMap.size === 0) {
    return groups.map((g) => ({ ...g }));
  }

  const resolveLoc = (val: unknown): unknown => {
    if (typeof val !== "string") return val;
    const trimmed = val.trim();
    if (!trimmed) return val;
    return venueMap.get(trimmed) || val;
  };

  return groups.map((grp) => ({
    ...grp,
    ...(grp.location !== undefined ? { location: resolveLoc(grp.location) } : {}),
    ...(grp.amLocation !== undefined
      ? { amLocation: resolveLoc(grp.amLocation) }
      : {}),
    ...(grp.pmLocation !== undefined
      ? { pmLocation: resolveLoc(grp.pmLocation) }
      : {}),
  }));
}
