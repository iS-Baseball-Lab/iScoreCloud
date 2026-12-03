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

function resolveGroupOverallType(
  amType: HubCalendarActivitySlotType,
  pmType: HubCalendarActivitySlotType,
  fallbackEventType: string | null | undefined
): HubCalendarGroupEventType {
  const candidates = [
    amType !== "off" ? amType : null,
    pmType !== "off" ? pmType : null,
    normalizeSlotType(fallbackEventType),
  ].filter((v): v is HubCalendarGroupEventType => Boolean(v && v !== "off"));

  if (candidates.includes("match")) return "match";
  if (candidates.includes("camp")) return "camp";
  if (candidates.includes("meeting")) return "meeting";
  return "practice";
}

function toSafeString(raw: unknown): string {
  return typeof raw === "string" ? raw.trim() : "";
}

/**
 * DB / API から受け取る `activityGroups`（配列またはJSON文字列）を
 * トップページ「チームカレンダー」表示用の正規化済みグループ配列に変換する。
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
    const name = rawName || targetGroup || `グループ${idx + 1}`;

    const showTargetBadge = Boolean(targetGroup && !name.includes(targetGroup));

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

    const type = resolveGroupOverallType(
      resolvedAmType,
      resolvedPmType,
      item.eventType
    );

    const amTime = hasAm ? rawAmTime || "時間調整中" : "";
    const amLocation = hasAm ? rawAmLocation || "確認中" : "";
    const pmTime = hasPm ? rawPmTime || "13:00〜17:00" : "";
    const pmLocation = hasPm
      ? rawPmLocation || rawAmLocation || "確認中"
      : "";

    const rawDuty = toSafeString(item.dutyGroup);
    const dutyGroup = rawDuty && rawDuty !== "なし" ? rawDuty : "";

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

export interface HubCalendarSingleEventFallbackInput {
  id: string;
  targetGroup?: string | null;
  eventType?: string | null;
  hasAm?: boolean;
  amType?: string | null;
  amTime?: string | null;
  amLocation?: string | null;
  hasPm?: boolean;
  pmType?: string | null;
  pmTime?: string | null;
  pmLocation?: string | null;
  location?: string | null;
  dutyGroup?: string | null;
  activityGroups?: unknown;
}

/**
 * 単一予定（1班）も複数グループ予定（2班以上）も同じ構造の配列に正規化する。
 * - 複数グループ: 各グループをそのまま表示用リストとして返却
 * - 単一グループ / 単一予定: 1班として対象グループ（「全体」含む）＋当番班＋午前/午後を返却
 */
export function buildHubCalendarDisplayGroups(
  ev: HubCalendarSingleEventFallbackInput
): ParsedHubCalendarActivityGroup[] {
  const parsedGroups = parseHubCalendarActivityGroups(ev.activityGroups);
  const rawParentDuty = toSafeString(ev.dutyGroup);
  const parentDuty = rawParentDuty && rawParentDuty !== "なし" ? rawParentDuty : "";

  if (parsedGroups.length >= 2) {
    return parsedGroups;
  }

  if (parsedGroups.length === 1) {
    const only = parsedGroups[0];
    return [
      {
        ...only,
        dutyGroup: only.dutyGroup || parentDuty,
      },
    ];
  }

  const resolvedTarget = toSafeString(ev.targetGroup) || "全体";
  const rawAmType = normalizeSlotType(ev.amType);
  const rawPmType = normalizeSlotType(ev.pmType);
  const rawEventType = normalizeSlotType(ev.eventType);
  const activeAmType = rawAmType && rawAmType !== "off" ? rawAmType : null;
  const activePmType = rawPmType && rawPmType !== "off" ? rawPmType : null;
  const activeEventType =
    rawEventType && rawEventType !== "off" ? rawEventType : null;

  const isAmExplicitOff = ev.hasAm === false || rawAmType === "off";
  const isPmExplicitOff = ev.hasPm === false || rawPmType === "off";

  const rawPmTime = toSafeString(ev.pmTime);
  const rawPmLocation = toSafeString(ev.pmLocation);
  const hasPm =
    !isPmExplicitOff &&
    Boolean(ev.hasPm === true || rawPmTime || rawPmLocation || activePmType);
  const hasAm = !isAmExplicitOff;

  const resolvedAmType: HubCalendarActivitySlotType = hasAm
    ? activeAmType || activeEventType || "practice"
    : "off";
  const resolvedPmType: HubCalendarActivitySlotType = hasPm
    ? activePmType || activeEventType || "practice"
    : "off";

  const type = resolveGroupOverallType(
    resolvedAmType,
    resolvedPmType,
    ev.eventType
  );

  const fallbackBaseLocation =
    toSafeString(ev.amLocation) || toSafeString(ev.location) || "グラウンド";
  const amTime = hasAm ? toSafeString(ev.amTime) || "08:00〜12:00" : "";
  const amLocation = hasAm ? fallbackBaseLocation : "";
  const pmTime = hasPm ? rawPmTime || "13:00〜17:00" : "";
  const pmLocation = hasPm ? rawPmLocation || fallbackBaseLocation : "";

  return [
    {
      id: `${ev.id}_main`,
      name: resolvedTarget,
      targetGroup: resolvedTarget,
      showTargetBadge: false,
      type,
      hasAm,
      amType: resolvedAmType,
      amTime,
      amLocation,
      hasPm,
      pmType: resolvedPmType,
      pmTime,
      pmLocation,
      dutyGroup: parentDuty,
    },
  ];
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
