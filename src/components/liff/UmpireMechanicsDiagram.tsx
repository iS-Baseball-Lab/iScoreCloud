// filepath: src/components/liff/UmpireMechanicsDiagram.tsx
"use client";

import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Compass,
  Eye,
  Info,
  ShieldCheck,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  MECHANICS_PHASE_OPTIONS,
  MECHANICS_RUNNER_OPTIONS,
  STANDARD_UMPIRE_POSITIONS,
  getAvailableRoleFilters,
  resolveMechanicsScenario,
  type MechanicsCrewSize,
  type MechanicsPlayPhaseId,
  type MechanicsRoleKey,
  type MechanicsRunnerStateId,
} from "@/lib/liff/umpire-mechanics-data";

function MiniDiamondBasesIcon({
  first,
  second,
  third,
  active,
}: {
  first: boolean;
  second: boolean;
  third: boolean;
  active: boolean;
}) {
  const emptyFill = active ? "rgba(255,255,255,0.22)" : "transparent";
  const emptyStroke = active ? "#ffffff" : "#64748b";
  const occupiedFill = active ? "#fbbf24" : "#f59e0b";
  const occupiedStroke = active ? "#ffffff" : "#b45309";

  return (
    <svg
      viewBox="0 0 28 22"
      width={24}
      height={19}
      aria-hidden="true"
      className="shrink-0"
    >
      {/* 二塁 */}
      <polygon
        points="14,2 18.5,6.5 14,11 9.5,6.5"
        fill={second ? occupiedFill : emptyFill}
        stroke={second ? occupiedStroke : emptyStroke}
        strokeWidth={1.5}
      />
      {/* 三塁 */}
      <polygon
        points="6.5,9.5 11,14 6.5,18.5 2,14"
        fill={third ? occupiedFill : emptyFill}
        stroke={third ? occupiedStroke : emptyStroke}
        strokeWidth={1.5}
      />
      {/* 一塁 */}
      <polygon
        points="21.5,9.5 26,14 21.5,18.5 17,14"
        fill={first ? occupiedFill : emptyFill}
        stroke={first ? occupiedStroke : emptyStroke}
        strokeWidth={1.5}
      />
    </svg>
  );
}

export interface UmpireMechanicsDiagramProps {
  initialCrewSize?: MechanicsCrewSize;
}

export function UmpireMechanicsDiagram({
  initialCrewSize = 2,
}: UmpireMechanicsDiagramProps) {
  const [crewSize, setCrewSize] = useState<MechanicsCrewSize>(initialCrewSize);
  const [runnerId, setRunnerId] = useState<MechanicsRunnerStateId>("none");
  const [phaseId, setPhaseId] = useState<MechanicsPlayPhaseId>("pre_pitch");
  const [selectedRole, setSelectedRole] = useState<"ALL" | MechanicsRoleKey>("ALL");
  const [showPositionGlossary, setShowPositionGlossary] = useState<boolean>(false);

  const roleFilters = useMemo(
    () => getAvailableRoleFilters(crewSize),
    [crewSize]
  );

  const effectiveRole: "ALL" | MechanicsRoleKey = useMemo(() => {
    if (selectedRole === "ALL") return "ALL";
    return roleFilters.some((f) => f.key === selectedRole) ? selectedRole : "ALL";
  }, [roleFilters, selectedRole]);

  const scenario = useMemo(
    () => resolveMechanicsScenario(crewSize, runnerId, phaseId),
    [crewSize, runnerId, phaseId]
  );

  const visibleUmpireCards = useMemo(() => {
    if (effectiveRole === "ALL") return scenario.umpires;
    return scenario.umpires.filter((u) => u.roleKey === effectiveRole);
  }, [effectiveRole, scenario.umpires]);

  const handleCrewChange = (nextCrew: MechanicsCrewSize) => {
    setCrewSize(nextCrew);
    setSelectedRole("ALL");
  };

  const rightLineOwnerLabel =
    scenario.fairFoul.rightFieldLine === "P"
      ? "球審責任"
      : scenario.fairFoul.rightFieldLine === "U1"
      ? "塁審責任"
      : "1塁審責任";

  const leftLineOwnerLabel =
    scenario.fairFoul.leftFieldLine === "P" ? "球審責任" : "3塁審責任";

  return (
    <div className="space-y-3.5">
      {/* ━━━ メイン図解カード（A-3 上帯ダークキャップ × 高視認ソリッドフィールド） ━━━ */}
      <section className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden">
        <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-primary px-4 py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Compass className="w-4 h-4 text-amber-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-xs sm:text-sm font-black text-white truncate">
                2・3・4人制 立ち位置＆ローテーション図解
              </h2>
              <p className="text-[10px] font-bold text-slate-300 truncate">
                人数・走者・打球場面を切り替えて責任範囲を確認
              </p>
            </div>
          </div>
          <span className="px-2 py-0.5 rounded bg-slate-800 text-amber-300 border border-slate-700 text-[10px] font-black shrink-0">
            JSBB準拠
          </span>
        </div>

        <div className="p-3.5 space-y-3">
          {/* ① 審判人数セレクタ（2人制・3人制・4人制） */}
          <div className="space-y-1">
            <span className="text-[10px] font-black text-muted-foreground px-0.5 block">
              STEP 1. 審判の人数を選択
            </span>
            <div className="grid grid-cols-3 gap-1.5 bg-muted p-1 rounded-2xl border border-border">
              {([2, 3, 4] as const).map((n) => {
                const isActive = crewSize === n;
                const subText =
                  n === 2
                    ? "練習・学童定番"
                    : n === 3
                    ? "地区・連盟戦"
                    : "公式戦フル編成";
                return (
                  <button
                    key={n}
                    type="button"
                    onClick={() => handleCrewChange(n)}
                    className={cn(
                      "py-2 px-2 rounded-xl text-center transition-all cursor-pointer select-none",
                      isActive
                        ? "bg-primary text-primary-foreground shadow-xs font-black"
                        : "bg-transparent text-foreground hover:bg-card/70 font-bold"
                    )}
                  >
                    <span className="text-xs sm:text-sm font-black block leading-tight">
                      {n}人制
                    </span>
                    <span
                      className={cn(
                        "text-[9.5px] font-bold block mt-0.5 leading-none",
                        isActive ? "text-primary-foreground/90" : "text-muted-foreground"
                      )}
                    >
                      {subText}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* ② 走者状況ワンタップ切替（全8パターン・ミニ塁アイコン付き） */}
          <div className="space-y-1">
            <span className="text-[10px] font-black text-muted-foreground px-0.5 block">
              STEP 2. 塁上の走者を選択
            </span>
            <div className="grid grid-cols-4 gap-1.5">
              {MECHANICS_RUNNER_OPTIONS.map((opt) => {
                const isActive = runnerId === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setRunnerId(opt.id)}
                    className={cn(
                      "py-1.5 px-1.5 rounded-xl border flex flex-col items-center justify-center gap-1 transition-all cursor-pointer select-none active:scale-95",
                      isActive
                        ? "bg-[#0f172a] text-white border-[#0f172a] dark:bg-primary dark:border-primary shadow-2xs"
                        : "bg-card text-foreground border-border hover:bg-muted"
                    )}
                  >
                    <MiniDiamondBasesIcon
                      first={opt.bases.first}
                      second={opt.bases.second}
                      third={opt.bases.third}
                      active={isActive}
                    />
                    <span className="text-[10px] font-black leading-none truncate max-w-full">
                      {opt.shortLabel}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* ③ 場面・ローテーション切替 */}
          <div className="space-y-1">
            <span className="text-[10px] font-black text-muted-foreground px-0.5 block">
              STEP 3. プレイ場面・動き方
            </span>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {MECHANICS_PHASE_OPTIONS.map((ph) => {
                const isActive = phaseId === ph.id;
                return (
                  <button
                    key={ph.id}
                    type="button"
                    onClick={() => setPhaseId(ph.id)}
                    className={cn(
                      "py-2 px-2.5 rounded-xl border text-[11px] text-center transition-all cursor-pointer select-none active:scale-95",
                      isActive
                        ? "bg-primary/12 text-primary border-2 border-primary font-black"
                        : "bg-card text-muted-foreground hover:text-foreground border-border font-bold"
                    )}
                  >
                    {ph.shortLabel}
                  </button>
                );
              })}
            </div>
          </div>

          {/* ④ 審判視点スポットライト（自分の担当をタップして強調） */}
          <div className="flex items-center justify-between gap-2 flex-wrap pt-0.5">
            <span className="text-[10px] font-black text-muted-foreground flex items-center gap-1">
              <Eye className="w-3.5 h-3.5 text-primary" />
              <span>あなたの担当視点で強調:</span>
            </span>
            <div className="flex items-center gap-1 flex-wrap">
              {roleFilters.map((rf) => {
                const isActive = effectiveRole === rf.key;
                return (
                  <button
                    key={rf.key}
                    type="button"
                    onClick={() => setSelectedRole(rf.key)}
                    className={cn(
                      "px-2.5 py-1 rounded-full text-[10px] border transition-all cursor-pointer select-none",
                      isActive
                        ? "bg-amber-500 text-slate-950 border-amber-600 font-black"
                        : "bg-muted text-foreground border-border hover:bg-muted/80 font-bold"
                    )}
                  >
                    {rf.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* ━━━ ⚾ 屋外高視認ソリッド SVG 野球場図解（グラデーションゼロ） ━━━ */}
          <div className="rounded-2xl border-2 border-[#0f172a] overflow-hidden bg-[#14532d] shadow-xs">
            <div className="bg-[#0f172a] px-3 py-2 flex items-center justify-between gap-2 border-b border-slate-800">
              <p className="text-[11px] sm:text-xs font-black text-amber-300 leading-snug">
                {scenario.headline}
              </p>
              <span className="text-[9.5px] font-bold text-slate-300 shrink-0">
                丸アイコンタップで絞込
              </span>
            </div>

            <svg
              viewBox="0 0 400 376"
              className="w-full h-auto block select-none"
              role="img"
              aria-label={`${scenario.headline} の審判立ち位置図`}
            >
              <defs>
                <marker
                  id="umpire-move-arrow"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6.5"
                  markerHeight="6.5"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#fde047" />
                </marker>
              </defs>

              {/* 外野天然芝（単色ソリッド） */}
              <rect x={0} y={0} width={400} height={376} fill="#15803d" />

              {/* 外野ウォーニングゾーン円弧 */}
              <path
                d="M 16,144 A 232,232 0 0,1 384,144 L 200,328 Z"
                fill="#166534"
              />
              <path
                d="M 28,154 A 215,215 0 0,1 372,154 L 200,326 Z"
                fill="#15803d"
              />

              {/* 内野アンツーカ・黒土エリア（単色ソリッド） */}
              <path
                d="M 62,188 A 164,164 0 0,1 338,188 L 200,326 Z"
                fill="#b45309"
              />

              {/* 内野芝生ダイヤモンド（参考コントラスト） */}
              <polygon
                points="200,126 296,222 200,318 104,222"
                fill="#15803d"
              />
              {/* ベース走路の土ライン */}
              <polygon
                points="200,118 304,222 200,326 96,222"
                fill="none"
                stroke="#b45309"
                strokeWidth={18}
                strokeLinejoin="round"
              />

              {/* 本塁周辺ダートサークル＆マウンド */}
              <circle cx={200} cy={326} r={24} fill="#b45309" />
              <circle cx={200} cy={224} r={17} fill="#b45309" stroke="#92400e" strokeWidth={1.5} />
              <rect x={193} y={222} width={14} height={4} rx={1} fill="#ffffff" />

              {/* 一・三塁ボールデッドライン（破線） */}
              <line
                x1={232}
                y1={352}
                x2={376}
                y2={208}
                stroke="#cbd5e1"
                strokeWidth={1.2}
                strokeDasharray="4 4"
              />
              <line
                x1={168}
                y1={352}
                x2={24}
                y2={208}
                stroke="#cbd5e1"
                strokeWidth={1.2}
                strokeDasharray="4 4"
              />

              {/* ファウルライン（本塁〜両翼ポール：フェア/ファウル責任色分け表示） */}
              {/* 三塁線 内野区間（常時球審） */}
              <line
                x1={200}
                y1={326}
                x2={96}
                y2={222}
                stroke="#ffffff"
                strokeWidth={2.6}
              />
              {/* 三塁線 外野区間 */}
              <line
                x1={96}
                y1={222}
                x2={18}
                y2={144}
                stroke={scenario.fairFoul.leftFieldLine === "P" ? "#38bdf8" : "#2dd4bf"}
                strokeWidth={3.2}
              />
              {/* 一塁線 内野区間（常時球審） */}
              <line
                x1={200}
                y1={326}
                x2={304}
                y2={222}
                stroke="#ffffff"
                strokeWidth={2.6}
              />
              {/* 一塁線 外野区間 */}
              <line
                x1={304}
                y1={222}
                x2={382}
                y2={144}
                stroke={scenario.fairFoul.rightFieldLine === "P" ? "#38bdf8" : "#fbbf24"}
                strokeWidth={3.2}
              />

              {/* スリーフットレーン（一塁線後半） */}
              <line
                x1={256}
                y1={278}
                x2={308}
                y2={226}
                stroke="#fde68a"
                strokeWidth={1.6}
                strokeDasharray="3 2"
              />

              {/* 左右ライン責任ラベル */}
              <g transform="translate(46, 134)">
                <rect
                  x={-34}
                  y={-10}
                  width={68}
                  height={16}
                  rx={4}
                  fill="#0f172a"
                  stroke="#334155"
                  strokeWidth={1}
                />
                <text
                  x={0}
                  y={1.5}
                  textAnchor="middle"
                  fontSize={8.5}
                  fontWeight={900}
                  fill={scenario.fairFoul.leftFieldLine === "P" ? "#7dd3fc" : "#5eead4"}
                >
                  {`左翼線:${leftLineOwnerLabel}`}
                </text>
              </g>

              <g transform="translate(354, 134)">
                <rect
                  x={-34}
                  y={-10}
                  width={68}
                  height={16}
                  rx={4}
                  fill="#0f172a"
                  stroke="#334155"
                  strokeWidth={1}
                />
                <text
                  x={0}
                  y={1.5}
                  textAnchor="middle"
                  fontSize={8.5}
                  fontWeight={900}
                  fill={scenario.fairFoul.rightFieldLine === "P" ? "#7dd3fc" : "#fde047"}
                >
                  {`右翼線:${rightLineOwnerLabel}`}
                </text>
              </g>

              {/* 塁ベース描画（本塁・一塁・二塁・三塁） */}
              {/* 本塁五角形 */}
              <polygon
                points="200,333 194,327 194,321 206,321 206,327"
                fill="#ffffff"
                stroke="#0f172a"
                strokeWidth={1}
              />
              {/* 二塁 */}
              <polygon
                points="200,111 207,118 200,125 193,118"
                fill="#ffffff"
                stroke="#0f172a"
                strokeWidth={1}
              />
              {/* 三塁 */}
              <polygon
                points="96,215 103,222 96,229 89,222"
                fill="#ffffff"
                stroke="#0f172a"
                strokeWidth={1}
              />
              {/* 一塁 */}
              <polygon
                points="304,215 311,222 304,229 297,222"
                fill="#ffffff"
                stroke="#0f172a"
                strokeWidth={1}
              />

              {/* A / B / C / D 基準ポジションゴーストガイド */}
              {STANDARD_UMPIRE_POSITIONS.filter((p) => p.code !== "P").map((pos) => {
                const isOccupied = scenario.umpires.some(
                  (u) => u.positionCode === pos.code
                );
                if (isOccupied) return null;
                return (
                  <g key={`ghost-${pos.code}`}>
                    <circle
                      cx={pos.x}
                      cy={pos.y}
                      r={10}
                      fill="#0f172a"
                      fillOpacity={0.42}
                      stroke="#cbd5e1"
                      strokeWidth={1}
                      strokeDasharray="2 2"
                    />
                    <text
                      x={pos.x}
                      y={pos.y + 3.5}
                      textAnchor="middle"
                      fontSize={9}
                      fontWeight={900}
                      fill="#e2e8f0"
                    >
                      {pos.code}
                    </text>
                  </g>
                );
              })}

              {/* 塁上走者バッジ（R1 / R2 / R3） */}
              {scenario.runnerState.bases.first && (
                <g transform="translate(292, 240)">
                  <rect
                    x={-13}
                    y={-8}
                    width={26}
                    height={16}
                    rx={8}
                    fill="#ef4444"
                    stroke="#ffffff"
                    strokeWidth={1.5}
                  />
                  <text
                    x={0}
                    y={3.2}
                    textAnchor="middle"
                    fontSize={8.5}
                    fontWeight={900}
                    fill="#ffffff"
                  >
                    1走
                  </text>
                </g>
              )}
              {scenario.runnerState.bases.second && (
                <g transform="translate(200, 96)">
                  <rect
                    x={-13}
                    y={-8}
                    width={26}
                    height={16}
                    rx={8}
                    fill="#ef4444"
                    stroke="#ffffff"
                    strokeWidth={1.5}
                  />
                  <text
                    x={0}
                    y={3.2}
                    textAnchor="middle"
                    fontSize={8.5}
                    fontWeight={900}
                    fill="#ffffff"
                  >
                    2走
                  </text>
                </g>
              )}
              {scenario.runnerState.bases.third && (
                <g transform="translate(108, 240)">
                  <rect
                    x={-13}
                    y={-8}
                    width={26}
                    height={16}
                    rx={8}
                    fill="#ef4444"
                    stroke="#ffffff"
                    strokeWidth={1.5}
                  />
                  <text
                    x={0}
                    y={3.2}
                    textAnchor="middle"
                    fontSize={8.5}
                    fontWeight={900}
                    fill="#ffffff"
                  >
                    3走
                  </text>
                </g>
              )}

              {/* ローテーション・プレイ移動ベクトル矢印 */}
              {scenario.umpires.map((ump) => {
                if (ump.moveToX === undefined || ump.moveToY === undefined) {
                  return null;
                }
                const isDimmed =
                  effectiveRole !== "ALL" && effectiveRole !== ump.roleKey;
                const dx = ump.moveToX - ump.x;
                const dy = ump.moveToY - ump.y;
                const dist = Math.hypot(dx, dy);
                if (dist < 10) return null;

                return (
                  <g
                    key={`move-${ump.roleKey}`}
                    opacity={isDimmed ? 0.28 : 1}
                  >
                    <line
                      x1={ump.x}
                      y1={ump.y}
                      x2={ump.moveToX}
                      y2={ump.moveToY}
                      stroke="#fde047"
                      strokeWidth={2.8}
                      strokeDasharray="5 3"
                      markerEnd="url(#umpire-move-arrow)"
                    />
                    <circle
                      cx={ump.moveToX}
                      cy={ump.moveToY}
                      r={6}
                      fill="#fde047"
                      stroke="#0f172a"
                      strokeWidth={1.5}
                    />
                    {ump.moveLabel && !isDimmed && (
                      <g
                        transform={`translate(${Math.max(
                          68,
                          Math.min(332, ump.moveToX)
                        )}, ${
                          ump.moveToY < 160 ? ump.moveToY - 14 : ump.moveToY + 18
                        })`}
                      >
                        <rect
                          x={-68}
                          y={-9}
                          width={136}
                          height={16}
                          rx={4}
                          fill="#0f172a"
                          stroke="#fde047"
                          strokeWidth={1}
                        />
                        <text
                          x={0}
                          y={2}
                          textAnchor="middle"
                          fontSize={8}
                          fontWeight={900}
                          fill="#fef08a"
                        >
                          {ump.moveLabel.slice(0, 17)}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}

              {/* 審判マーカー本体（タップで担当視点切替） */}
              {scenario.umpires.map((ump) => {
                const isSpotlight = effectiveRole === ump.roleKey;
                const isDimmed =
                  effectiveRole !== "ALL" && effectiveRole !== ump.roleKey;

                return (
                  <g
                    key={ump.roleKey}
                    onClick={() =>
                      setSelectedRole((prev) =>
                        prev === ump.roleKey ? "ALL" : ump.roleKey
                      )
                    }
                    className="cursor-pointer"
                    opacity={isDimmed ? 0.35 : 1}
                  >
                    {isSpotlight && (
                      <circle
                        cx={ump.x}
                        cy={ump.y}
                        r={21}
                        fill="none"
                        stroke="#fde047"
                        strokeWidth={3}
                      />
                    )}
                    <circle
                      cx={ump.x}
                      cy={ump.y}
                      r={15}
                      fill={ump.colorHex}
                      stroke="#ffffff"
                      strokeWidth={2.5}
                    />
                    <text
                      x={ump.x}
                      y={ump.y + 4}
                      textAnchor="middle"
                      fontSize={10.5}
                      fontWeight={900}
                      fill="#ffffff"
                    >
                      {ump.badgeText}
                    </text>

                    {/* ポジション記号ピル（A / B / C / D / P） */}
                    <rect
                      x={ump.x + 9}
                      y={ump.y - 20}
                      width={ump.positionCode.length > 1 ? 26 : 16}
                      height={14}
                      rx={4}
                      fill="#0f172a"
                      stroke="#ffffff"
                      strokeWidth={1}
                    />
                    <text
                      x={ump.x + 9 + (ump.positionCode.length > 1 ? 13 : 8)}
                      y={ump.y - 10.2}
                      textAnchor="middle"
                      fontSize={8.5}
                      fontWeight={900}
                      fill="#fbbf24"
                    >
                      {ump.positionCode}
                    </text>
                  </g>
                );
              })}
            </svg>

            {/* 図解凡例フッター */}
            <div className="bg-[#0f172a] px-3 py-2 border-t border-slate-800 flex items-center justify-between gap-2 flex-wrap text-[10px] font-bold text-slate-200">
              <div className="flex items-center gap-2.5 flex-wrap">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#0284c7] inline-block border border-white" />
                  <span>球審</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#d97706] inline-block border border-white" />
                  <span>{crewSize === 2 ? "塁審" : "1塁審"}</span>
                </span>
                {crewSize === 4 && (
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#7c3aed] inline-block border border-white" />
                    <span>2塁審</span>
                  </span>
                )}
                {crewSize >= 3 && (
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#0d9488] inline-block border border-white" />
                    <span>3塁審</span>
                  </span>
                )}
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-full bg-red-500 inline-block border border-white" />
                  <span>走者</span>
                </span>
              </div>
              <span className="text-amber-300 font-black">
                破線矢印＝打球後の移動
              </span>
            </div>
          </div>

          {/* 要点＆現場で多い勘違い注意ボックス */}
          <div className="rounded-xl bg-muted/60 border border-border p-3 space-y-2">
            <p className="text-xs font-black text-foreground leading-relaxed">
              {scenario.keyTakeaway}
            </p>
            <div className="rounded-xl bg-amber-500/12 border border-amber-500/35 border-l-4 border-l-amber-500 p-2.5 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <p className="text-[11px] font-bold text-foreground leading-relaxed">
                {scenario.trapWarning}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* ━━━ 各審判の具体的な責任範囲・動きカード ━━━ */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between px-1">
          <h3 className="text-xs font-black text-foreground flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-primary shrink-0" />
            <span>
              {effectiveRole === "ALL"
                ? `各審判の立ち位置・見るべき責任範囲（${crewSize}人制）`
                : `選択中の担当視点：${visibleUmpireCards[0]?.roleTitle || ""}`}
            </span>
          </h3>
          {effectiveRole !== "ALL" && (
            <button
              type="button"
              onClick={() => setSelectedRole("ALL")}
              className="text-[11px] font-black text-primary hover:underline cursor-pointer"
            >
              全員を表示
            </button>
          )}
        </div>

        <div className="space-y-2.5">
          {visibleUmpireCards.map((ump) => (
            <div
              key={`detail-${ump.roleKey}`}
              className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden"
            >
              <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-primary px-3.5 py-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-6 h-6 rounded-full text-white text-[10px] font-black flex items-center justify-center border border-white shrink-0"
                    style={{ backgroundColor: ump.colorHex }}
                  >
                    {ump.badgeText}
                  </span>
                  <span className="text-xs font-black text-white truncate">
                    {ump.roleTitle}
                  </span>
                </div>
                <span className="px-2 py-0.5 rounded bg-slate-800 text-amber-300 border border-slate-700 text-[10px] font-black shrink-0">
                  定位置: {ump.positionCode}
                </span>
              </div>

              <div className="p-3.5 space-y-2 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="p-2.5 rounded-xl bg-muted/50 border border-border">
                    <span className="text-[10px] font-black text-muted-foreground block mb-0.5">
                      📍 構える位置
                    </span>
                    <p className="text-[11px] font-bold text-foreground leading-snug">
                      {ump.standPoint}
                    </p>
                  </div>
                  <div className="p-2.5 rounded-xl bg-muted/50 border border-border">
                    <span className="text-[10px] font-black text-muted-foreground block mb-0.5">
                      🏳️ フェア / ファウル境界
                    </span>
                    <p className="text-[11px] font-bold text-foreground leading-snug">
                      {ump.fairFoulDuty}
                    </p>
                  </div>
                </div>

                <div className="p-2.5 rounded-xl bg-primary/[0.06] border border-primary/25">
                  <span className="text-[10px] font-black text-primary block mb-0.5">
                    🎯 この場面での動き・最優先チェック
                  </span>
                  <p className="text-[11px] font-bold text-foreground leading-relaxed">
                    {ump.playAction}
                  </p>
                </div>

                <p className="text-[10.5px] font-bold text-muted-foreground leading-snug px-0.5">
                  👀 スイング・ボーク分担：{ump.checkSwingAndBalkDuty}
                </p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* ━━━ A / B / C / D ポジション用語ミニ辞典（折りたたみ） ━━━ */}
      <section className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden">
        <button
          type="button"
          onClick={() => setShowPositionGlossary((prev) => !prev)}
          className="w-full bg-[#0f172a] text-slate-50 border-b-[3px] border-slate-500 px-4 py-3 flex items-center justify-between gap-2 cursor-pointer text-left"
        >
          <div className="flex items-center gap-2 min-w-0">
            <Info className="w-4 h-4 text-sky-400 shrink-0" />
            <span className="text-xs font-black text-white truncate">
              はじめてのお父さん審判向け：「A・B・C・D」ポジションとは？
            </span>
          </div>
          {showPositionGlossary ? (
            <ChevronUp className="w-4 h-4 text-slate-300 shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-300 shrink-0" />
          )}
        </button>

        {showPositionGlossary && (
          <div className="p-3.5 divide-y divide-border">
            {STANDARD_UMPIRE_POSITIONS.map((item) => (
              <div
                key={item.code}
                className="py-2.5 first:pt-0 last:pb-0 flex items-start gap-2.5"
              >
                <span className="w-7 h-7 rounded-lg bg-[#0f172a] text-amber-300 text-xs font-black flex items-center justify-center shrink-0 mt-0.5">
                  {item.code}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-black text-foreground">{item.name}</p>
                  <p className="text-[11px] font-bold text-muted-foreground leading-relaxed mt-0.5">
                    {item.description}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
