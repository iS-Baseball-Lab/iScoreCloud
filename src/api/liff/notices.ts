// filepath: src/api/liff/notices.ts
import { Hono } from "hono";
import { and, desc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import {
  parentChildRelations,
  playerConditionPeriods,
  players,
  teamMembers,
  teamNoticeReads,
  teamNotices,
} from "@/db/schema";
import {
  buildDemoNoticesBundle,
  buildNoticeDetailItemsFromRaw,
  buildTeamNoticeRecipients,
  normalizeNoticeCategory,
  normalizeNoticeTargetScope,
  normalizeTargetMemberIds,
  sanitizeOptionalIsoDate,
  toHubPinnedNoticeSummaries,
  type HubPinnedNoticeSummary,
  type NoticeRecipientItem,
  type NoticeRosterMemberInput,
  type NoticeRosterPlayerInput,
  type RawNoticeDbRow,
  type RawNoticeReadDbRow,
} from "@/lib/liff/notices-schema";
import type { PlayerConditionPeriod } from "@/lib/liff/player-condition";
import { ensureAllSchemasOnce } from "@/lib/db-helper";
import { deleteR2UrlsSafely } from "@/lib/r2-cleanup";
import {
  isDemoEntityId,
  isDemoTeamId,
  resolveCallerTeamAccess,
  type CallerTeamAccess,
} from "@/lib/team-access";
import type { TeamRoleDefinition } from "@/lib/roles";
import type { WorkerEnv } from "@/types/api";

const liffNoticesRouter = new Hono<{ Bindings: WorkerEnv }>();

const SAFE_TEAM_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

function getTodayJstDateKey(): string {
  const parts = new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === "year")?.value || "2026";
  const m = parts.find((p) => p.type === "month")?.value || "01";
  const d = parts.find((p) => p.type === "day")?.value || "01";
  return `${y}-${m}-${d}`;
}

export function canPostTeamNotices(
  access: CallerTeamAccess,
  teamId: string
): boolean {
  return (
    access.canManageTeamId(teamId) ||
    access.canManageOpsForTeam(teamId) ||
    access.canManagePlayersForTeam(teamId) ||
    access.canEditScheduleForTeam(teamId)
  );
}

function sanitizeNoticeAttachmentUrl(
  raw: unknown,
  teamId: string
): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500 || trimmed.includes("..")) return null;
  if (
    trimmed.startsWith(`/api/images/notices/${teamId}/`) ||
    trimmed.startsWith(`/api/images/rules/${teamId}/`) ||
    trimmed.startsWith(`/api/documents/files/${teamId}/`)
  ) {
    return trimmed;
  }
  if (teamId === "demo-team" && trimmed.startsWith("/")) {
    return trimmed;
  }
  return null;
}

function filterNoticesForViewerPrivacy<
  T extends {
    targetScope: string;
    isMyTarget: boolean;
    createdByUserId: string | null;
  },
>(
  items: readonly T[],
  canPost: boolean,
  primaryUserId?: string | null,
  candidateUserIds?: readonly string[]
): T[] {
  if (canPost) return [...items];
  const candidateSet = new Set((candidateUserIds || []).filter(Boolean));
  if (primaryUserId) candidateSet.add(primaryUserId);
  return items.filter((item) => {
    if (item.targetScope !== "staff" && item.targetScope !== "selected") {
      return true;
    }
    if (item.isMyTarget) return true;
    if (item.createdByUserId && candidateSet.has(item.createdByUserId)) {
      return true;
    }
    return false;
  });
}

export function buildHubPinnedNoticesFromRaw(params: {
  noticeRows: readonly RawNoticeDbRow[];
  readRows: readonly RawNoticeReadDbRow[];
  players: readonly NoticeRosterPlayerInput[];
  teamMembers: readonly NoticeRosterMemberInput[];
  relations: ReadonlyArray<{ parentId: string | null; childId: string | null }>;
  candidateUserIds: readonly string[];
  callerPrimaryUserId?: string;
  callerUserName?: string;
  canPost?: boolean;
  todayKey: string;
  roleDefinitions?: ReadonlyArray<TeamRoleDefinition> | null;
}): HubPinnedNoticeSummary[] {
  if (params.noticeRows.length === 0) return [];
  const roster = buildTeamNoticeRecipients({
    teamMembers: params.teamMembers,
    players: params.players,
    relations: params.relations,
    candidateUserIds: params.candidateUserIds,
    callerPrimaryUserId: params.callerPrimaryUserId,
    callerUserName: params.callerUserName,
    todayKey: params.todayKey,
    roleDefinitions: params.roleDefinitions,
  });
  const detailItems = buildNoticeDetailItemsFromRaw({
    noticeRows: params.noticeRows,
    readRows: params.readRows,
    recipients: roster.recipients,
    myRecipientKey: roster.myRecipientKey,
    candidateUserIds: params.candidateUserIds,
    todayKey: params.todayKey,
  });
  const visibleItems = filterNoticesForViewerPrivacy(
    detailItems,
    Boolean(params.canPost),
    params.callerPrimaryUserId,
    params.candidateUserIds
  );
  return toHubPinnedNoticeSummaries(visibleItems, 5);
}

// =========================================================
// GET /api/liff/notices?teamId=...
// 単一 db.batch() による一括取得（N+1ゼロ・JOIN衝突ゼロ）
// =========================================================
liffNoticesRouter.get("/", async (c) => {
  const teamId = (c.req.query("teamId") || "").trim();
  const queryUserName = (c.req.query("userName") || "").trim();
  const todayKey = getTodayJstDateKey();

  if (!teamId || isDemoTeamId(teamId)) {
    const demo = buildDemoNoticesBundle(todayKey);
    return c.json({
      success: true,
      isDemo: true,
      canPost: true,
      myRecipientKey: demo.myRecipientKey,
      myDisplayName: demo.myDisplayName,
      recipients: demo.recipients,
      notices: demo.notices,
    });
  }

  try {
    await ensureAllSchemasOnce(c.env.DB);
    const access = await resolveCallerTeamAccess(c);
    if (!access.canAccessTeam(teamId)) {
      return c.json(
        {
          success: false,
          error: "このチームのお知らせへのアクセス権限がありません",
          isForbidden: true,
        },
        403
      );
    }

    const db = drizzle(c.env.DB);
    const [
      noticeRows,
      readRows,
      memberRows,
      playerRows,
      relationRows,
      condPeriodRows,
    ] = await db.batch([
      db
        .select()
        .from(teamNotices)
        .where(eq(teamNotices.teamId, teamId))
        .orderBy(desc(teamNotices.createdAt)),
      db
        .select()
        .from(teamNoticeReads)
        .where(eq(teamNoticeReads.teamId, teamId)),
      db
        .select({
          id: teamMembers.id,
          userId: teamMembers.userId,
          name: teamMembers.name,
          nameKana: teamMembers.nameKana,
          memberType: teamMembers.memberType,
          role: teamMembers.role,
          subRoles: teamMembers.subRoles,
          status: teamMembers.status,
        })
        .from(teamMembers)
        .where(eq(teamMembers.teamId, teamId)),
      db
        .select({
          id: players.id,
          name: players.name,
          nameKana: players.nameKana,
          uniformNumber: players.uniformNumber,
          userId: players.userId,
          isActive: players.isActive,
          conditionStatus: players.conditionStatus,
        })
        .from(players)
        .where(eq(players.teamId, teamId)),
      db
        .select({
          parentId: parentChildRelations.parentId,
          childId: parentChildRelations.childId,
        })
        .from(parentChildRelations)
        .where(eq(parentChildRelations.teamId, teamId)),
      db
        .select()
        .from(playerConditionPeriods)
        .where(eq(playerConditionPeriods.teamId, teamId)),
    ]);

    const periodsByPlayer = new Map<string, PlayerConditionPeriod[]>();
    for (const cp of condPeriodRows) {
      const list = periodsByPlayer.get(cp.playerId) || [];
      list.push({
        id: cp.id,
        playerId: cp.playerId,
        status:
          cp.status === "on_leave" ||
          cp.status === "rehab" ||
          cp.status === "restricted"
            ? cp.status
            : "restricted",
        startDate: cp.startDate,
        endDate: cp.endDate,
        privateNote: null,
      });
      periodsByPlayer.set(cp.playerId, list);
    }

    const enrichedPlayers: NoticeRosterPlayerInput[] = playerRows.map((p) => ({
      ...p,
      conditionPeriods: periodsByPlayer.get(p.id) || [],
    }));

    const callerName =
      access.primaryUserName || access.headerUserName || queryUserName || "";

    const roster = buildTeamNoticeRecipients({
      teamMembers: memberRows,
      players: enrichedPlayers,
      relations: relationRows,
      candidateUserIds: access.candidateUserIds,
      callerPrimaryUserId: access.primaryUserId,
      callerUserName: callerName,
      todayKey,
      roleDefinitions: access.getTeamRoleDefinitions?.(teamId),
    });

    const canPost = canPostTeamNotices(access, teamId);
    const detailItems = buildNoticeDetailItemsFromRaw({
      noticeRows,
      readRows,
      recipients: roster.recipients,
      myRecipientKey: roster.myRecipientKey,
      candidateUserIds: access.candidateUserIds,
      todayKey,
    });
    const notices = filterNoticesForViewerPrivacy(
      detailItems,
      canPost,
      access.primaryUserId,
      access.candidateUserIds
    );

    return c.json({
      success: true,
      isDemo: false,
      canPost,
      myRecipientKey: roster.myRecipientKey,
      myDisplayName: roster.myDisplayName,
      recipients: roster.recipients satisfies NoticeRecipientItem[],
      notices,
    });
  } catch (err) {
    console.error("[GET /api/liff/notices] Error:", err);
    return c.json(
      { success: false, error: "お知らせ掲示板の読み込みに失敗しました" },
      500
    );
  }
});

// =========================================================
// POST /api/liff/notices/upload
// 画像（10MB以下）または PDF（20MB以下）を R2 へ保存
// =========================================================
liffNoticesRouter.post("/upload", async (c) => {
  try {
    let file: File | null = null;
    let teamId = "";

    try {
      const formData = await c.req.formData();
      const rawFile = formData.get("file");
      if (rawFile instanceof File) file = rawFile;
      const t = formData.get("teamId");
      if (typeof t === "string" && t.trim()) teamId = t.trim();
    } catch {
      const body = await c.req.parseBody();
      const rawFile = body["file"];
      if (rawFile instanceof File) file = rawFile;
      if (typeof body["teamId"] === "string" && body["teamId"].trim()) {
        teamId = body["teamId"].trim();
      }
    }

    if (!teamId || !SAFE_TEAM_ID_RE.test(teamId)) {
      return c.json(
        { success: false, error: "有効なチームIDが指定されていません" },
        400
      );
    }

    if (!file || !file.name) {
      return c.json(
        { success: false, error: "ファイルが選択されていません" },
        400
      );
    }

    const originalName = file.name.trim() || "notice_attachment";
    const ext = originalName.split(".").pop()?.toLowerCase() || "";
    const allowedExts: Record<string, { mime: string; isPdf: boolean }> = {
      pdf: { mime: "application/pdf", isPdf: true },
      jpg: { mime: "image/jpeg", isPdf: false },
      jpeg: { mime: "image/jpeg", isPdf: false },
      png: { mime: "image/png", isPdf: false },
      webp: { mime: "image/webp", isPdf: false },
      gif: { mime: "image/gif", isPdf: false },
    };
    const spec = allowedExts[ext];
    if (!spec) {
      return c.json(
        {
          success: false,
          error: "PDF または画像（JPEG / PNG / WebP / GIF）のみ添付可能です",
        },
        400
      );
    }

    const maxBytes = spec.isPdf ? 20 * 1024 * 1024 : 10 * 1024 * 1024;
    if (!file.size || file.size <= 0 || file.size > maxBytes) {
      return c.json(
        {
          success: false,
          error: spec.isPdf
            ? "PDFファイルは20MB以下にしてください"
            : "画像ファイルは10MB以下にしてください",
        },
        413
      );
    }

    if (isDemoTeamId(teamId)) {
      const demoUrl = spec.isPdf
        ? "/api/documents/files/demo-team/sample.pdf"
        : "/liff-logo.png";
      return c.json({
        success: true,
        fileUrl: demoUrl,
        imageUrl: spec.isPdf ? null : demoUrl,
        pdfUrl: spec.isPdf ? demoUrl : null,
        fileName: originalName,
        isPdf: spec.isPdf,
      });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const access = await resolveCallerTeamAccess(c);
    if (!access.isAuthenticated || !canPostTeamNotices(access, teamId)) {
      return c.json(
        { success: false, error: "お知らせの添付ファイル登録権限がありません" },
        403
      );
    }

    if (!c.env.BUCKET) {
      return c.json(
        { success: false, error: "ストレージバケットが設定されていません" },
        503
      );
    }

    const randomToken = crypto.randomUUID().replace(/-/g, "");
    const r2Key = `notices/${teamId}/${Date.now()}-${randomToken}.${ext}`;
    const safeDispName = encodeURIComponent(
      originalName.replace(/[\r\n"]/g, "_")
    );
    const arrayBuffer = await file.arrayBuffer();

    await c.env.BUCKET.put(r2Key, arrayBuffer, {
      httpMetadata: {
        contentType: spec.mime,
        contentDisposition: `inline; filename*=UTF-8''${safeDispName}`,
      },
      customMetadata: {
        originalName: safeDispName,
        teamId,
      },
    });

    const fileUrl = `/api/images/${r2Key}`;
    return c.json({
      success: true,
      fileUrl,
      imageUrl: spec.isPdf ? null : fileUrl,
      pdfUrl: spec.isPdf ? fileUrl : null,
      fileName: originalName,
      isPdf: spec.isPdf,
    });
  } catch (err) {
    console.error("[POST /api/liff/notices/upload] Error:", err);
    return c.json(
      { success: false, error: "添付ファイルのアップロードに失敗しました" },
      500
    );
  }
});

// =========================================================
// DELETE /api/liff/notices/upload
// 未保存のままキャンセル・差し替えされた一時アップロードR2オブジェクトのクリーンアップ
// =========================================================
liffNoticesRouter.delete("/upload", async (c) => {
  try {
    const body = (await c.req.json().catch(() => ({}))) as {
      teamId?: string;
      urls?: unknown;
    };
    const teamId = (c.req.query("teamId") || body.teamId || "").trim();
    if (!teamId || !SAFE_TEAM_ID_RE.test(teamId)) {
      return c.json(
        { success: false, error: "有効なチームIDが指定されていません" },
        400
      );
    }
    if (isDemoTeamId(teamId)) {
      return c.json({ success: true, isDemo: true });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const access = await resolveCallerTeamAccess(c);
    if (!access.isAuthenticated || !canPostTeamNotices(access, teamId)) {
      return c.json(
        { success: false, error: "添付ファイルを削除する権限がありません" },
        403
      );
    }

    const rawUrls = Array.isArray(body.urls) ? body.urls.slice(0, 10) : [];
    const candidateUrls = rawUrls
      .map((u) => sanitizeNoticeAttachmentUrl(u, teamId))
      .filter(
        (u): u is string =>
          Boolean(u && u.startsWith(`/api/images/notices/${teamId}/`))
      );

    if (candidateUrls.length === 0) {
      return c.json({ success: true });
    }

    const db = drizzle(c.env.DB);
    const existingRows = await db
      .select({
        imageUrl: teamNotices.imageUrl,
        pdfUrl: teamNotices.pdfUrl,
      })
      .from(teamNotices)
      .where(eq(teamNotices.teamId, teamId))
      .all();

    const referencedUrls = new Set<string>();
    for (const row of existingRows) {
      if (row.imageUrl) referencedUrls.add(row.imageUrl);
      if (row.pdfUrl) referencedUrls.add(row.pdfUrl);
    }

    const unreferencedUrls = candidateUrls.filter(
      (u) => !referencedUrls.has(u)
    );
    if (unreferencedUrls.length > 0) {
      await deleteR2UrlsSafely(c.env.BUCKET, unreferencedUrls);
    }

    return c.json({ success: true });
  } catch (err) {
    console.error("[DELETE /api/liff/notices/upload] Error:", err);
    return c.json(
      { success: false, error: "一時添付ファイルの削除に失敗しました" },
      500
    );
  }
});

// =========================================================
// POST /api/liff/notices
// お知らせ新規投稿（指導者・管理者・予定編集権限）
// =========================================================
liffNoticesRouter.post("/", async (c) => {
  try {
    const body = (await c.req.json()) as {
      teamId?: string;
      title?: string;
      content?: string;
      category?: unknown;
      isPinned?: unknown;
      pinUntilDate?: unknown;
      targetScope?: unknown;
      targetMemberIds?: unknown;
      requireAck?: unknown;
      imageUrl?: unknown;
      pdfUrl?: unknown;
      pdfName?: unknown;
      authorName?: unknown;
    };

    const teamId = (body.teamId || "").trim();
    const title = typeof body.title === "string" ? body.title.trim().slice(0, 120) : "";
    const content =
      typeof body.content === "string" ? body.content.trim().slice(0, 6000) : "";

    if (!teamId || !title || !content) {
      return c.json(
        { success: false, error: "タイトルと本文を入力してください" },
        400
      );
    }

    const category = normalizeNoticeCategory(body.category);
    const isPinned = Boolean(body.isPinned);
    const pinUntilDate = isPinned ? sanitizeOptionalIsoDate(body.pinUntilDate) : null;
    const targetScope = normalizeNoticeTargetScope(body.targetScope);
    const targetMemberIds =
      targetScope === "selected"
        ? normalizeTargetMemberIds(body.targetMemberIds)
        : [];

    if (targetScope === "selected" && targetMemberIds.length === 0) {
      return c.json(
        { success: false, error: "回覧する対象メンバーを1名以上選択してください" },
        400
      );
    }

    const requireAck = body.requireAck === false ? false : true;
    const imageUrl = sanitizeNoticeAttachmentUrl(body.imageUrl, teamId);
    const pdfUrl = sanitizeNoticeAttachmentUrl(body.pdfUrl, teamId);
    const pdfName =
      pdfUrl && typeof body.pdfName === "string" && body.pdfName.trim()
        ? body.pdfName.trim().slice(0, 140)
        : pdfUrl
        ? "添付資料.pdf"
        : null;

    if (isDemoTeamId(teamId)) {
      return c.json({
        success: true,
        isDemo: true,
        noticeId: `demo-notice-${Date.now()}`,
      });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const access = await resolveCallerTeamAccess(c);
    if (!access.isAuthenticated || !canPostTeamNotices(access, teamId)) {
      return c.json(
        { success: false, error: "お知らせを投稿する権限がありません" },
        403
      );
    }

    const db = drizzle(c.env.DB);
    const nowDate = new Date();
    const noticeId = `ntc_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
    const authorName =
      (typeof body.authorName === "string" ? body.authorName.trim() : "") ||
      access.primaryUserName ||
      access.headerUserName ||
      "指導者・スタッフ";

    await db.insert(teamNotices).values({
      id: noticeId,
      teamId,
      title,
      content,
      category,
      isPinned,
      pinUntilDate,
      targetScope,
      targetMemberIdsJson: JSON.stringify(targetMemberIds),
      requireAck,
      imageUrl,
      pdfUrl,
      pdfName,
      createdByUserId: access.primaryUserId || null,
      createdByName: authorName.slice(0, 60),
      createdAt: nowDate,
      updatedAt: nowDate,
    });

    // 投稿者自身がチームメンバーとして存在し対象範囲に含まれる場合は自動で既読スタンプも付与
    const grant = access.teamRoles.get(teamId);
    const shouldAutoAckAuthor =
      requireAck &&
      Boolean(grant?.memberId) &&
      (targetScope === "all" ||
        targetScope === "staff" ||
        targetScope === "parents_and_staff" ||
        (targetScope === "selected" &&
          Boolean(grant?.memberId && targetMemberIds.includes(grant.memberId))));
    if (shouldAutoAckAuthor && grant?.memberId) {
      await db
        .insert(teamNoticeReads)
        .values({
          id: `ntcr_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`,
          noticeId,
          teamId,
          memberId: grant.memberId,
          userId: access.primaryUserId || null,
          readerName: authorName.slice(0, 60),
          confirmedAt: nowDate,
        })
        .onConflictDoNothing();
    }

    return c.json({
      success: true,
      isDemo: false,
      noticeId,
    });
  } catch (err) {
    console.error("[POST /api/liff/notices] Error:", err);
    return c.json(
      { success: false, error: "お知らせの投稿に失敗しました" },
      500
    );
  }
});

// =========================================================
// PUT /api/liff/notices/:id
// お知らせ編集・ピン留め切替（R2旧ファイル自動削除付）
// =========================================================
liffNoticesRouter.put("/:id", async (c) => {
  try {
    const noticeId = (c.req.param("id") || "").trim();
    const body = (await c.req.json()) as {
      teamId?: string;
      title?: string;
      content?: string;
      category?: unknown;
      isPinned?: unknown;
      pinUntilDate?: unknown;
      targetScope?: unknown;
      targetMemberIds?: unknown;
      requireAck?: unknown;
      imageUrl?: unknown;
      pdfUrl?: unknown;
      pdfName?: unknown;
    };

    const requestedTeamId = (body.teamId || "").trim();
    if (!noticeId) {
      return c.json({ success: false, error: "お知らせIDが必要です" }, 400);
    }

    if (isDemoTeamId(requestedTeamId) || isDemoEntityId(noticeId)) {
      return c.json({ success: true, isDemo: true, noticeId });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const access = await resolveCallerTeamAccess(c);
    const db = drizzle(c.env.DB);

    const existing = await db
      .select()
      .from(teamNotices)
      .where(eq(teamNotices.id, noticeId))
      .get();

    if (!existing || (requestedTeamId && existing.teamId !== requestedTeamId)) {
      return c.json(
        { success: false, error: "対象のお知らせが見つかりません" },
        404
      );
    }

    if (!access.isAuthenticated || !canPostTeamNotices(access, existing.teamId)) {
      return c.json(
        { success: false, error: "お知らせを編集する権限がありません" },
        403
      );
    }

    const nextTitle =
      typeof body.title === "string"
        ? body.title.trim().slice(0, 120)
        : existing.title;
    const nextContent =
      typeof body.content === "string"
        ? body.content.trim().slice(0, 6000)
        : existing.content;

    if (!nextTitle || !nextContent) {
      return c.json(
        { success: false, error: "タイトルと本文を入力してください" },
        400
      );
    }

    const nextCategory =
      body.category !== undefined
        ? normalizeNoticeCategory(body.category)
        : normalizeNoticeCategory(existing.category);
    const nextIsPinned =
      typeof body.isPinned === "boolean" ? body.isPinned : Boolean(existing.isPinned);
    const nextPinUntil = nextIsPinned
      ? body.pinUntilDate !== undefined
        ? sanitizeOptionalIsoDate(body.pinUntilDate)
        : existing.pinUntilDate
      : null;
    const nextScope =
      body.targetScope !== undefined
        ? normalizeNoticeTargetScope(body.targetScope)
        : normalizeNoticeTargetScope(existing.targetScope);
    const nextTargetMemberIds =
      nextScope === "selected"
        ? body.targetMemberIds !== undefined
          ? normalizeTargetMemberIds(body.targetMemberIds)
          : normalizeTargetMemberIds(existing.targetMemberIdsJson)
        : [];

    if (nextScope === "selected" && nextTargetMemberIds.length === 0) {
      return c.json(
        { success: false, error: "回覧する対象メンバーを1名以上選択してください" },
        400
      );
    }

    const nextRequireAck =
      typeof body.requireAck === "boolean"
        ? body.requireAck
        : Boolean(existing.requireAck);

    const nextImageUrl =
      body.imageUrl !== undefined
        ? sanitizeNoticeAttachmentUrl(body.imageUrl, existing.teamId)
        : existing.imageUrl;
    const nextPdfUrl =
      body.pdfUrl !== undefined
        ? sanitizeNoticeAttachmentUrl(body.pdfUrl, existing.teamId)
        : existing.pdfUrl;
    const nextPdfName = nextPdfUrl
      ? typeof body.pdfName === "string" && body.pdfName.trim()
        ? body.pdfName.trim().slice(0, 140)
        : existing.pdfName || "添付資料.pdf"
      : null;

    const obsoleteR2Urls: string[] = [];
    if (existing.imageUrl && existing.imageUrl !== nextImageUrl) {
      obsoleteR2Urls.push(existing.imageUrl);
    }
    if (existing.pdfUrl && existing.pdfUrl !== nextPdfUrl) {
      obsoleteR2Urls.push(existing.pdfUrl);
    }

    await db
      .update(teamNotices)
      .set({
        title: nextTitle,
        content: nextContent,
        category: nextCategory,
        isPinned: nextIsPinned,
        pinUntilDate: nextPinUntil,
        targetScope: nextScope,
        targetMemberIdsJson: JSON.stringify(nextTargetMemberIds),
        requireAck: nextRequireAck,
        imageUrl: nextImageUrl,
        pdfUrl: nextPdfUrl,
        pdfName: nextPdfName,
        updatedAt: new Date(),
      })
      .where(eq(teamNotices.id, noticeId));

    if (obsoleteR2Urls.length > 0) {
      await deleteR2UrlsSafely(c.env.BUCKET, obsoleteR2Urls);
    }

    return c.json({ success: true, isDemo: false, noticeId });
  } catch (err) {
    console.error("[PUT /api/liff/notices/:id] Error:", err);
    return c.json(
      { success: false, error: "お知らせの更新に失敗しました" },
      500
    );
  }
});

// =========================================================
// DELETE /api/liff/notices/:id
// お知らせ削除（既読レコード・R2添付ファイル一括クリーンアップ）
// =========================================================
liffNoticesRouter.delete("/:id", async (c) => {
  try {
    const noticeId = (c.req.param("id") || "").trim();
    const requestedTeamId = (c.req.query("teamId") || "").trim();

    if (!noticeId) {
      return c.json({ success: false, error: "お知らせIDが必要です" }, 400);
    }

    if (isDemoTeamId(requestedTeamId) || isDemoEntityId(noticeId)) {
      return c.json({ success: true, isDemo: true });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const access = await resolveCallerTeamAccess(c);
    const db = drizzle(c.env.DB);

    const existing = await db
      .select()
      .from(teamNotices)
      .where(eq(teamNotices.id, noticeId))
      .get();

    if (!existing || (requestedTeamId && existing.teamId !== requestedTeamId)) {
      return c.json(
        { success: false, error: "対象のお知らせが見つかりません" },
        404
      );
    }

    if (!access.isAuthenticated || !canPostTeamNotices(access, existing.teamId)) {
      return c.json(
        { success: false, error: "お知らせを削除する権限がありません" },
        403
      );
    }

    await db.batch([
      db.delete(teamNoticeReads).where(eq(teamNoticeReads.noticeId, noticeId)),
      db.delete(teamNotices).where(eq(teamNotices.id, noticeId)),
    ]);

    await deleteR2UrlsSafely(c.env.BUCKET, [existing.imageUrl, existing.pdfUrl]);

    return c.json({ success: true, isDemo: false });
  } catch (err) {
    console.error("[DELETE /api/liff/notices/:id] Error:", err);
    return c.json(
      { success: false, error: "お知らせの削除に失敗しました" },
      500
    );
  }
});

// =========================================================
// POST /api/liff/notices/:id/ack
// 1タップ「確認しました」既読スタンプ登録・解除（管理者代理確認にも対応）
// =========================================================
liffNoticesRouter.post("/:id/ack", async (c) => {
  try {
    const noticeId = (c.req.param("id") || "").trim();
    const body = (await c.req.json()) as {
      teamId?: string;
      confirmed?: boolean;
      targetMemberKey?: string;
      targetReaderName?: string;
      userName?: string;
    };

    const requestedTeamId = (body.teamId || "").trim();
    if (!noticeId) {
      return c.json({ success: false, error: "お知らせIDが必要です" }, 400);
    }

    if (isDemoTeamId(requestedTeamId) || isDemoEntityId(noticeId)) {
      return c.json({
        success: true,
        isDemo: true,
        confirmed: body.confirmed !== false,
      });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const access = await resolveCallerTeamAccess(c);
    const db = drizzle(c.env.DB);

    const existing = await db
      .select({ id: teamNotices.id, teamId: teamNotices.teamId })
      .from(teamNotices)
      .where(eq(teamNotices.id, noticeId))
      .get();

    if (!existing || (requestedTeamId && existing.teamId !== requestedTeamId)) {
      return c.json(
        { success: false, error: "対象のお知らせが見つかりません" },
        404
      );
    }

    const teamId = existing.teamId;
    if (!access.isAuthenticated || !access.canMutateTeamData(teamId)) {
      return c.json(
        { success: false, error: "確認スタンプを押す権限がありません" },
        403
      );
    }

    const proxyKey =
      typeof body.targetMemberKey === "string"
        ? body.targetMemberKey.trim().slice(0, 96)
        : "";

    let resolvedMemberKey = "";
    let resolvedReaderName = "";

    const todayKey = getTodayJstDateKey();
    const [memberRows, playerRows, relationRows, condPeriodRows] =
      await db.batch([
        db
          .select({
            id: teamMembers.id,
            userId: teamMembers.userId,
            name: teamMembers.name,
            nameKana: teamMembers.nameKana,
            memberType: teamMembers.memberType,
            role: teamMembers.role,
            subRoles: teamMembers.subRoles,
            status: teamMembers.status,
          })
          .from(teamMembers)
          .where(eq(teamMembers.teamId, teamId)),
        db
          .select({
            id: players.id,
            name: players.name,
            nameKana: players.nameKana,
            uniformNumber: players.uniformNumber,
            userId: players.userId,
            isActive: players.isActive,
            conditionStatus: players.conditionStatus,
          })
          .from(players)
          .where(eq(players.teamId, teamId)),
        db
          .select({
            parentId: parentChildRelations.parentId,
            childId: parentChildRelations.childId,
          })
          .from(parentChildRelations)
          .where(eq(parentChildRelations.teamId, teamId)),
        db
          .select()
          .from(playerConditionPeriods)
          .where(eq(playerConditionPeriods.teamId, teamId)),
      ]);

    const periodsByPlayer = new Map<string, PlayerConditionPeriod[]>();
    for (const cp of condPeriodRows) {
      const list = periodsByPlayer.get(cp.playerId) || [];
      list.push({
        id: cp.id,
        playerId: cp.playerId,
        status:
          cp.status === "on_leave" ||
          cp.status === "rehab" ||
          cp.status === "restricted"
            ? cp.status
            : "restricted",
        startDate: cp.startDate,
        endDate: cp.endDate,
        privateNote: null,
      });
      periodsByPlayer.set(cp.playerId, list);
    }

    const enrichedPlayers: NoticeRosterPlayerInput[] = playerRows.map((p) => ({
      ...p,
      conditionPeriods: periodsByPlayer.get(p.id) || [],
    }));

    const roster = buildTeamNoticeRecipients({
      teamMembers: memberRows,
      players: enrichedPlayers,
      relations: relationRows,
      candidateUserIds: access.candidateUserIds,
      callerPrimaryUserId: access.primaryUserId,
      callerUserName:
        access.primaryUserName ||
        access.headerUserName ||
        (typeof body.userName === "string" ? body.userName.trim() : ""),
      todayKey,
      roleDefinitions: access.getTeamRoleDefinitions?.(teamId),
    });

    if (proxyKey) {
      // 他メンバー分の代理チェック操作は指導者・管理者のみ許可（本人キーと一致する場合は通常処理）
      const isSelfKey = roster.myRecipientKey === proxyKey;
      if (!isSelfKey && !canPostTeamNotices(access, teamId)) {
        return c.json(
          { success: false, error: "他メンバーの確認状態を代理変更する権限がありません" },
          403
        );
      }

      const targetRec = roster.recipients.find((r) => r.memberKey === proxyKey);
      if (!isSelfKey && !targetRec) {
        return c.json(
          { success: false, error: "対象メンバーが見つかりません" },
          400
        );
      }

      resolvedMemberKey = proxyKey;
      resolvedReaderName =
        targetRec?.name ||
        (typeof body.targetReaderName === "string"
          ? body.targetReaderName.trim().slice(0, 60)
          : "") ||
        roster.myDisplayName ||
        "メンバー";
    } else {
      if (!roster.myRecipientKey) {
        return c.json(
          { success: false, error: "メンバー情報の特定に失敗しました" },
          400
        );
      }
      resolvedMemberKey = roster.myRecipientKey;
      resolvedReaderName = roster.myDisplayName || "メンバー";
    }

    const shouldConfirm = body.confirmed !== false;
    const nowDate = new Date();

    if (shouldConfirm) {
      await db
        .insert(teamNoticeReads)
        .values({
          id: `ntcr_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`,
          noticeId,
          teamId,
          memberId: resolvedMemberKey,
          userId: proxyKey ? null : access.primaryUserId || null,
          readerName: resolvedReaderName.slice(0, 60),
          confirmedAt: nowDate,
        })
        .onConflictDoUpdate({
          target: [teamNoticeReads.noticeId, teamNoticeReads.memberId],
          set: {
            readerName: resolvedReaderName.slice(0, 60),
            confirmedAt: nowDate,
          },
        });
    } else {
      await db
        .delete(teamNoticeReads)
        .where(
          and(
            eq(teamNoticeReads.noticeId, noticeId),
            eq(teamNoticeReads.memberId, resolvedMemberKey)
          )
        );
    }

    return c.json({
      success: true,
      isDemo: false,
      confirmed: shouldConfirm,
      memberKey: resolvedMemberKey,
    });
  } catch (err) {
    console.error("[POST /api/liff/notices/:id/ack] Error:", err);
    return c.json(
      { success: false, error: "確認スタンプの保存に失敗しました" },
      500
    );
  }
});

export default liffNoticesRouter;
