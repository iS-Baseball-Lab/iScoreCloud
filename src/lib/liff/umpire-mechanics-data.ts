// filepath: src/lib/liff/umpire-mechanics-data.ts

/**
 * ⚾ JSBB（全日本軟式野球連盟）・公認野球規則 準拠
 * 2人制・3人制・4人制 立ち位置（A/B/C/D）・フェア/ファウル責任境界・ローテーション図解エンジン
 *
 * SVG 座標系: viewBox="0 0 400 380"
 * - 本塁 (HP): (200, 326)
 * - 一塁 (1B): (304, 222)
 * - 二塁 (2B): (200, 118)
 * - 三塁 (3B): (96, 222)
 * - 投手板 (Mound): (200, 224)
 */

export type MechanicsCrewSize = 2 | 3 | 4;

export type MechanicsRunnerStateId =
  | "none"
  | "r1"
  | "r2"
  | "r3"
  | "r12"
  | "r13"
  | "r23"
  | "full";

export type MechanicsPlayPhaseId =
  | "pre_pitch"
  | "infield_grounder"
  | "outfield_hit_rotation"
  | "fly_line_drive";

export type MechanicsRoleKey = "P" | "U1" | "1B" | "2B" | "3B";

export interface MechanicsRunnerOption {
  id: MechanicsRunnerStateId;
  label: string;
  shortLabel: string;
  bases: {
    first: boolean;
    second: boolean;
    third: boolean;
  };
}

export const MECHANICS_RUNNER_OPTIONS: ReadonlyArray<MechanicsRunnerOption> = [
  {
    id: "none",
    label: "走者なし",
    shortLabel: "無走者",
    bases: { first: false, second: false, third: false },
  },
  {
    id: "r1",
    label: "走者一塁",
    shortLabel: "一塁",
    bases: { first: true, second: false, third: false },
  },
  {
    id: "r2",
    label: "走者二塁",
    shortLabel: "二塁",
    bases: { first: false, second: true, third: false },
  },
  {
    id: "r3",
    label: "走者三塁",
    shortLabel: "三塁",
    bases: { first: false, second: false, third: true },
  },
  {
    id: "r12",
    label: "走者一・二塁",
    shortLabel: "一・二塁",
    bases: { first: true, second: true, third: false },
  },
  {
    id: "r13",
    label: "走者一・三塁",
    shortLabel: "一・三塁",
    bases: { first: true, second: false, third: true },
  },
  {
    id: "r23",
    label: "走者二・三塁",
    shortLabel: "二・三塁",
    bases: { first: false, second: true, third: true },
  },
  {
    id: "full",
    label: "満塁",
    shortLabel: "満塁",
    bases: { first: true, second: true, third: true },
  },
];

export interface MechanicsPhaseOption {
  id: MechanicsPlayPhaseId;
  label: string;
  shortLabel: string;
  summary: string;
}

export const MECHANICS_PHASE_OPTIONS: ReadonlyArray<MechanicsPhaseOption> = [
  {
    id: "pre_pitch",
    label: "① 基本立ち位置（投球前）",
    shortLabel: "基本立ち位置",
    summary: "A/B/C/Dポジション・フェア/ファウル責任・牽制/盗塁の担当範囲",
  },
  {
    id: "infield_grounder",
    label: "② 内野ゴロ・併殺プレイ",
    shortLabel: "内野ゴロ・併殺",
    summary: "一塁送球90度確保・二塁フォース＆一塁転送（ゲッツー）の視線移動",
  },
  {
    id: "outfield_hit_rotation",
    label: "③ 外野安打・長打ローテ",
    shortLabel: "外野長打ローテ",
    summary: "誰がベースカバーに回り、誰が触塁・本塁送球を判定するか",
  },
  {
    id: "fly_line_drive",
    label: "④ 外野飛球・ライン際",
    shortLabel: "飛球・ライン際",
    summary: "誰が外野へ追球（ゴーイングアウト）し、誰がリタッチを見るか",
  },
];

export interface BasePositionGuideItem {
  code: "P" | "A" | "B" | "C" | "D";
  name: string;
  x: number;
  y: number;
  description: string;
}

export const STANDARD_UMPIRE_POSITIONS: ReadonlyArray<BasePositionGuideItem> = [
  {
    code: "P",
    name: "球審スロット位置",
    x: 200,
    y: 350,
    description: "本塁後方・捕手の内角肩越し（投球が見やすく捕手と接触しないスロット）",
  },
  {
    code: "A",
    name: "Aポジション（一塁線後方）",
    x: 332,
    y: 196,
    description: "一塁ベース後方約3〜4.5m・ファウルライン外側に両足を揃えて構える",
  },
  {
    code: "B",
    name: "Bポジション（一塁側内野）",
    x: 244,
    y: 164,
    description: "マウンド後方・二塁ベースの一塁寄り内野内（二塁手・一塁手の視線を遮らない位置）",
  },
  {
    code: "C",
    name: "Cポジション（遊撃側内野）",
    x: 156,
    y: 164,
    description: "マウンド後方・二塁ベースの三塁/遊撃寄り内野内（二塁牽制・二三塁プレイの要所）",
  },
  {
    code: "D",
    name: "Dポジション（三塁線後方）",
    x: 68,
    y: 196,
    description: "三塁ベース後方約3〜4.5m・ファウルライン外側に両足を揃えて構える",
  },
];

export interface UmpireMarkerNode {
  roleKey: MechanicsRoleKey;
  badgeText: string;
  roleTitle: string;
  positionCode: "P" | "A" | "B" | "C" | "D" | "2B外";
  x: number;
  y: number;
  /** プレイ発生後の移動先座標（矢印描画用） */
  moveToX?: number;
  moveToY?: number;
  moveLabel?: string;
  colorHex: string;
  standPoint: string;
  fairFoulDuty: string;
  checkSwingAndBalkDuty: string;
  playAction: string;
}

export interface FairFoulLineOwnership {
  /** 本塁〜一塁ベース手前 */
  firstBaseInfield: MechanicsRoleKey;
  /** 一塁ベース〜右翼ポール */
  rightFieldLine: MechanicsRoleKey;
  /** 本塁〜三塁ベース手前 */
  thirdBaseInfield: MechanicsRoleKey;
  /** 三塁ベース〜左翼ポール */
  leftFieldLine: MechanicsRoleKey;
}

export interface MechanicsScenarioResult {
  crewSize: MechanicsCrewSize;
  runnerState: MechanicsRunnerOption;
  phase: MechanicsPhaseOption;
  headline: string;
  keyTakeaway: string;
  trapWarning: string;
  fairFoul: FairFoulLineOwnership;
  umpires: UmpireMarkerNode[];
}

const POS_COORDS = {
  P: { x: 200, y: 352 },
  A: { x: 332, y: 196 },
  B: { x: 244, y: 164 },
  C: { x: 156, y: 164 },
  D: { x: 68, y: 196 },
  OUT_2B_DEEP: { x: 248, y: 112 },
} as const;

export function getAvailableRoleFilters(
  crewSize: MechanicsCrewSize
): ReadonlyArray<{ key: "ALL" | MechanicsRoleKey; label: string }> {
  if (crewSize === 2) {
    return [
      { key: "ALL", label: "全員" },
      { key: "P", label: "球審 (P)" },
      { key: "U1", label: "塁審 (1名)" },
    ];
  }
  if (crewSize === 3) {
    return [
      { key: "ALL", label: "全員" },
      { key: "P", label: "球審 (P)" },
      { key: "1B", label: "1塁審" },
      { key: "3B", label: "3塁審" },
    ];
  }
  return [
    { key: "ALL", label: "全員" },
    { key: "P", label: "球審 (P)" },
    { key: "1B", label: "1塁審" },
    { key: "2B", label: "2塁審" },
    { key: "3B", label: "3塁審" },
  ];
}

export function resolveMechanicsScenario(
  crewSize: MechanicsCrewSize,
  runnerId: MechanicsRunnerStateId,
  phaseId: MechanicsPlayPhaseId
): MechanicsScenarioResult {
  const runnerState =
    MECHANICS_RUNNER_OPTIONS.find((r) => r.id === runnerId) ||
    MECHANICS_RUNNER_OPTIONS[0];
  const phase =
    MECHANICS_PHASE_OPTIONS.find((p) => p.id === phaseId) ||
    MECHANICS_PHASE_OPTIONS[0];

  if (crewSize === 2) {
    return buildTwoUmpireScenario(runnerState, phase);
  }
  if (crewSize === 3) {
    return buildThreeUmpireScenario(runnerState, phase);
  }
  return buildFourUmpireScenario(runnerState, phase);
}

function buildTwoUmpireScenario(
  runner: MechanicsRunnerOption,
  phase: MechanicsPhaseOption
): MechanicsScenarioResult {
  const isNoRunner = runner.id === "none";
  const isRunnerFirstOnly = runner.id === "r1";
  const u1PosCode: "A" | "B" | "C" = isNoRunner
    ? "A"
    : isRunnerFirstOnly
    ? "B"
    : "C";
  const u1Coord = POS_COORDS[u1PosCode];

  const fairFoul: FairFoulLineOwnership = isNoRunner
    ? {
        firstBaseInfield: "P",
        rightFieldLine: "U1",
        thirdBaseInfield: "P",
        leftFieldLine: "P",
      }
    : {
        firstBaseInfield: "P",
        rightFieldLine: "P",
        thirdBaseInfield: "P",
        leftFieldLine: "P",
      };

  let pMove: { x?: number; y?: number; label?: string } = {};
  let u1Move: { x?: number; y?: number; label?: string } = {};

  if (phase.id === "infield_grounder") {
    if (isNoRunner) {
      pMove = { x: 232, y: 296, label: "一塁線スリーフット追尾" };
      u1Move = { x: 314, y: 204, label: "ファウル地域で90度確保" };
    } else {
      pMove = { x: 224, y: 302, label: "本塁待機＋スリーフット監視" };
      u1Move =
        u1PosCode === "B"
          ? { x: 234, y: 174, label: "二塁封殺➔反転して一塁判定" }
          : { x: 174, y: 174, label: "二/三塁封殺➔一塁送球判定" };
    }
  } else if (phase.id === "outfield_hit_rotation") {
    if (isNoRunner) {
      pMove = { x: 186, y: 326, label: "本塁確保（三塁送球も補助視野）" };
      u1Move = { x: 232, y: 196, label: "内野へピボットインし1〜3塁追尾" };
    } else {
      pMove = { x: 192, y: 332, label: "本塁タッグ・タイムプレー厳守！" };
      u1Move = { x: 200, y: 184, label: "マウンド付近で1・2・3塁の全触塁と送球を担当" };
    }
  } else if (phase.id === "fly_line_drive") {
    if (isNoRunner) {
      pMove = { x: 168, y: 298, label: "左翼〜中堅と三塁線を追視" };
      u1Move = { x: 338, y: 162, label: "右翼線フェア/ファウル＆捕球確認" };
    } else {
      // 2人制・走者ありは塁審が外野へ飛び出すと内野全塁が無人になるためゴーイングアウト禁止！
      pMove = { x: 200, y: 318, label: "両翼ライン際フェア/ファウル＆本塁リタッチ" };
      u1Move = { x: 200, y: 172, label: "外野深追い禁止！内野内で捕球＋1〜3塁リタッチ確認" };
    }
  }

  const headline = isNoRunner
    ? "2人制・無走者：塁審は一塁線外「Aポジション」"
    : isRunnerFirstOnly
    ? "2人制・走者一塁：塁審はマウンド一塁側「Bポジション」"
    : `2人制・${runner.label}：塁審はマウンド遊撃側「Cポジション」`;

  const keyTakeaway = isNoRunner
    ? "無走者のみ塁審がファウル地域のAに立ち、一塁ベース以降の右翼線フェア/ファウルを分担します。"
    : "走者が出たら塁審は内野（一塁のみ＝B、二塁以上＝C）へ入ります。一・三塁すべての塁判定を塁審1名、本塁と両翼フェア/ファウル全域を球審が受け持ちます。";

  const trapWarning = isNoRunner
    ? "⚠️ 外野への安打時、Aの塁審がファウル地域に突っ立ったままだと二塁・三塁への進塁を背中側から見ることになります。打球が外野へ抜けたら素早く内野側（ピッチャーサークル付近）へ入りましょう！"
    : "⚠️ 走者あり（B・C位置）のとき、一塁ベースより先のライト線フェア/ファウルも『球審』の責任です！また2人制の走者ありで塁審が外野奥まで打球を追いかける（ゴーイングアウト）と塁上が無人になるため厳禁です。";

  const umpires: UmpireMarkerNode[] = [
    {
      roleKey: "P",
      badgeText: "球",
      roleTitle: "球審 (P)",
      positionCode: "P",
      x: POS_COORDS.P.x,
      y: POS_COORDS.P.y,
      moveToX: pMove.x,
      moveToY: pMove.y,
      moveLabel: pMove.label,
      colorHex: "#0284c7",
      standPoint: "本塁後方スロット位置（捕手の頭上・内角肩越しからストライクゾーンを見通す）",
      fairFoulDuty: isNoRunner
        ? "三塁線全域（本塁〜レフトポール）＋ 本塁〜一塁ベース手前まで"
        : "一塁線・三塁線とも外野ポールまで全責任！（塁審が内野B/Cに入るため）",
      checkSwingAndBalkDuty:
        "ハーフスイングは一塁側（右打者）を中心に塁審へ照会可。ボーク・打撃妨害・インフィールドフライ宣告の主導。",
      playAction:
        phase.id === "infield_grounder"
          ? "マスクを外し本塁一塁線方向へ数歩出てスリーフットレーン違反・一塁悪送球のボールデッド境界を監視（走者あり時は本塁を空けない！）"
          : phase.id === "outfield_hit_rotation"
          ? isNoRunner
            ? "本塁を確保しつつ、打者走者が三塁へ向かう場合は三塁側の角度も補助確認する。"
            : "絶対に本塁を離れず、返球に対する本塁タッグプレイと第3アウトのタイムプレー（得点有効/無効）に集中！"
          : phase.id === "fly_line_drive"
          ? "マスクを外して打球の捕球/落球を確認。三塁走者の本塁タッグアップ（捕球前の離塁有無）を見落とさない。"
          : "投球判定・ファウルチップ確認。二死走者一塁等での第3ストライク落球（振り逃げ成立）を常に頭に入れておく。",
    },
    {
      roleKey: "U1",
      badgeText: "塁",
      roleTitle: "塁審 (U1)",
      positionCode: u1PosCode,
      x: u1Coord.x,
      y: u1Coord.y,
      moveToX: u1Move.x,
      moveToY: u1Move.y,
      moveLabel: u1Move.label,
      colorHex: "#d97706",
      standPoint:
        u1PosCode === "A"
          ? "Aポジション（一塁ベース後方3〜4.5m・ファウルライン外側）"
          : u1PosCode === "B"
          ? "Bポジション（投手板と二塁を結ぶ線の一塁寄り内野・二塁手の視線を遮らない位置）"
          : "Cポジション（投手板と二塁を結ぶ線の遊撃寄り内野・二塁牽制と二三塁が見渡せる位置）",
      fairFoulDuty: isNoRunner
        ? "一塁ベース上〜ライトポール際までのフェア/ファウルを担当"
        : "フェア/ファウル判定なし（内野内からはラインを見通せないため球審に任せる）",
      checkSwingAndBalkDuty:
        "球審から指差し照会されたときのみハーフスイングを回答。投手のセット静止・軸足・偽投ボークを横角度から厳格に確認。",
      playAction:
        phase.id === "infield_grounder"
          ? isNoRunner
            ? "送球方向に対して90度の角度を取り、先に一塁ベースを見て野手の足と打者走者の触塁、ミットの捕球音を同時比較！"
            : "まず二塁（または三塁）のフォースアウトを判定し、直ちに体を一塁へ向けて併殺の一塁送球を判定する。"
          : phase.id === "outfield_hit_rotation"
          ? isNoRunner
            ? "打球が外野へ抜けたら一塁ベース内側へピボットインして触塁確認後、走者と一緒に二塁・三塁まで内野から追尾！"
            : "マウンド周辺を軸に動き、一・二・三塁すべての触塁（ベース空過）と外野からの返球タッグプレイを1人でカバー！"
          : phase.id === "fly_line_drive"
          ? isNoRunner
            ? "一塁線際の飛球はラインを跨いでフェア/ファウルとノーバウンド捕球を判定。"
            : "外野へ飛び出さず内野内に留まり、中堅〜右翼の捕球確認と一塁・二塁走者のリタッチ（離塁タイミング）を判定！"
          : u1PosCode === "B"
          ? "一塁への牽制球と二塁盗塁のタッグ判定に全集中！"
          : u1PosCode === "C"
          ? "二塁・三塁への牽制球、三盗・重盗、内野手の走塁妨害（オブストラクション）を監視。"
          : "投球と同時にハンズオンニーズで静止し、一塁への打球・送球に備える。",
    },
  ];

  return {
    crewSize: 2,
    runnerState: runner,
    phase,
    headline,
    keyTakeaway,
    trapWarning,
    fairFoul,
    umpires,
  };
}

function buildThreeUmpireScenario(
  runner: MechanicsRunnerOption,
  phase: MechanicsPhaseOption
): MechanicsScenarioResult {
  // JSBB 3人制公式メカニクス:
  // - 無走者: 1B = A, 3B = D
  // - 走者一塁のみ: 1B = A, 3B = C（反時計回りローテーション準備）
  // - 二塁以上に走者あり（r2, r3, r12, r13, r23, full）: 1B = B, 3B = D
  const isNoRunner = runner.id === "none";
  const isRunnerFirstOnly = runner.id === "r1";

  const u1PosCode: "A" | "B" = isNoRunner || isRunnerFirstOnly ? "A" : "B";
  const u3PosCode: "C" | "D" = isRunnerFirstOnly ? "C" : "D";

  const u1Coord = POS_COORDS[u1PosCode];
  const u3Coord = POS_COORDS[u3PosCode];

  const fairFoul: FairFoulLineOwnership = {
    firstBaseInfield: "P",
    rightFieldLine: u1PosCode === "A" ? "1B" : "P",
    thirdBaseInfield: "P",
    leftFieldLine: u3PosCode === "D" ? "3B" : "P",
  };

  let pMove: { x?: number; y?: number; label?: string } = {};
  let u1Move: { x?: number; y?: number; label?: string } = {};
  let u3Move: { x?: number; y?: number; label?: string } = {};

  if (phase.id === "infield_grounder") {
    if (isNoRunner) {
      pMove = { x: 226, y: 300, label: "スリーフット追尾" };
      u1Move = { x: 314, y: 204, label: "一塁送球90度判定" };
      u3Move = { x: 84, y: 210, label: "三塁打球・悪送球角度補助" };
    } else if (isRunnerFirstOnly) {
      pMove = { x: 224, y: 302, label: "本塁確保＋一塁線監視" };
      u1Move = { x: 314, y: 204, label: "併殺の一塁転送を専門判定！" };
      u3Move = { x: 184, y: 152, label: "Cから二塁封殺を専門判定！" };
    } else {
      pMove = { x: 200, y: 334, label: "本塁封殺・タッグ集中" };
      u1Move = { x: 236, y: 174, label: "Bから二塁封殺＆一塁送球判定" };
      u3Move = { x: 82, y: 208, label: "三塁プレイ＆三塁触塁判定" };
    }
  } else if (phase.id === "outfield_hit_rotation") {
    if (isNoRunner) {
      // 無走者長打：1Bが内野ピボットで1塁➔2塁追尾、3Bが三塁待機、Pが本塁待機
      pMove = { x: 196, y: 334, label: "本塁待機" };
      u1Move = { x: 236, y: 182, label: "一塁触塁確認➔二塁まで追尾" };
      u3Move = { x: 112, y: 218, label: "ファウルから内野カットで三塁判定" };
    } else if (isRunnerFirstOnly) {
      // 🌟 3人制最大の山場：走者一塁（A & C）からの外野長打「反時計回りローテーション」！
      pMove = { x: 116, y: 234, label: "球審が三塁カバーへ走る！" };
      u1Move = { x: 218, y: 316, label: "一塁触塁確認後、1塁審が本塁カバーへ！" };
      u3Move = { x: 196, y: 146, label: "Cの3塁審が二塁進塁・二塁触塁を担当" };
    } else {
      // B & D からの外野安打：P本塁、3B三塁、1B(B)が一・二塁を担当
      pMove = { x: 200, y: 334, label: "本塁タッグ・タイムプレー厳守" };
      u1Move = { x: 232, y: 174, label: "一塁触塁＆打者走者の二塁進塁を担当" };
      u3Move = { x: 112, y: 218, label: "三塁触塁＆三塁タッグプレイを担当" };
    }
  } else if (phase.id === "fly_line_drive") {
    if (isNoRunner) {
      pMove = { x: 200, y: 320, label: "本塁待機・内野カバー" };
      u1Move = { x: 338, y: 146, label: "右翼〜右中間を追球可" };
      u3Move = { x: 64, y: 146, label: "左翼〜左中間を追球可" };
    } else if (isRunnerFirstOnly) {
      // 1B(A)が右翼線へ出た場合はPが一塁、3B(C)が二・三塁を見る
      pMove = { x: 162, y: 278, label: "左翼線フェア/ファウル＆三塁カバー意識" };
      u1Move = { x: 336, y: 152, label: "右翼線判定＋一塁リタッチ確認" };
      u3Move = { x: 176, y: 146, label: "中堅〜左中間の捕球＆二塁進塁を担当" };
    } else {
      pMove = { x: 236, y: 294, label: "一塁線フェア/ファウル＆本塁リタッチ" };
      u1Move = { x: 236, y: 152, label: "右中間捕球確認＆一・二塁リタッチ" };
      u3Move = { x: 72, y: 162, label: "左翼線判定＆三塁リタッチ確認" };
    }
  }

  const headline = isNoRunner
    ? "3人制・無走者：1塁審＝「A」、3塁審＝「D」の両翼ライン体制"
    : isRunnerFirstOnly
    ? "3人制・走者一塁：1塁審＝「A」維持、3塁審が内野「C」へ移動！"
    : `3人制・${runner.label}：1塁審が内野「B」へ入り、3塁審は「D」へ戻る！`;

  const keyTakeaway = isNoRunner
    ? "無走者では一・三塁審が両ファウルライン外（A・D）に立ち、外野ポール際までのフェア/ファウルと左右打者のハーフスイングを完璧に分担します。"
    : isRunnerFirstOnly
    ? "走者一塁では一塁牽制と併殺の一塁判定が多いため1塁審をAに残し、3塁審が内野Cへ入って二盗・二塁封殺を受け持ちます（三塁線フェア/ファウルは球審担当）。"
    : "二塁以上に走者が進んだら三塁タッグと三塁線フェア/ファウルが最重要になるため、3塁審がDに戻り、入れ替わりで1塁審が内野Bへ入ります（一塁線フェア/ファウルは球審担当）。";

  const trapWarning = isRunnerFirstOnly
    ? "🔥【3人制・最重要ローテーション】走者一塁（1B=A, 3B=C）で外野長打が出て一塁走者が三塁へ向かうとき、三塁が空いています！球審が三塁へ上がり、1塁審が一塁触塁を見てから本塁をカバーする『反時計回りローテーション』を試合前に必ず3人で声掛け確認しましょう！"
    : !isNoRunner
    ? "⚠️ 二塁以上に走者がいるとき（1B=B, 3B=D）、1塁審は内野Bにいるため一塁ベース先のライト線フェア/ファウルは『球審』の責任に切り替わります！"
    : "⚠️ 走者が出塁した瞬間に「次、3塁審がCに入ります！」「次、1塁審B・3塁審Dに戻ります！」とアイコンタクト＆ハンドサインで確認しましょう。";

  const umpires: UmpireMarkerNode[] = [
    {
      roleKey: "P",
      badgeText: "球",
      roleTitle: "球審 (P)",
      positionCode: "P",
      x: POS_COORDS.P.x,
      y: POS_COORDS.P.y,
      moveToX: pMove.x,
      moveToY: pMove.y,
      moveLabel: pMove.label,
      colorHex: "#0284c7",
      standPoint: "本塁後方スロット位置",
      fairFoulDuty: isNoRunner
        ? "一・三塁ともベース手前までのフェア/ファウル"
        : isRunnerFirstOnly
        ? "一塁ベース手前まで ＋ 三塁線はレフトポールまで全責任！（3塁審がCにいるため）"
        : "三塁ベース手前まで ＋ 一塁線はライトポールまで全責任！（1塁審がBにいるため）",
      checkSwingAndBalkDuty:
        u1PosCode === "A" && u3PosCode === "D"
          ? "右打者は1塁審(A)、左打者は3塁審(D)へハーフスイング照会。"
          : u1PosCode === "A"
          ? "右打者は1塁審(A)へ照会。左打者はCの3塁審ではなく球審自身で極力判断。"
          : "左打者は3塁審(D)へ照会。右打者はBの1塁審ではなく球審自身で極力判断。",
      playAction:
        phase.id === "outfield_hit_rotation" && isRunnerFirstOnly
          ? "一塁走者が二塁を蹴って三塁へ向かう気配を見たら、マスクを外して『サード行くぞ！』と声掛けし三塁ファウル側から三塁タッグを判定（その間の本塁は1塁審がカバー）！"
          : "本塁での得点・タッグプレイおよび担当ラインのフェア/ファウルを確実に判定する。",
    },
    {
      roleKey: "1B",
      badgeText: "1塁",
      roleTitle: "1塁審 (1B)",
      positionCode: u1PosCode,
      x: u1Coord.x,
      y: u1Coord.y,
      moveToX: u1Move.x,
      moveToY: u1Move.y,
      moveLabel: u1Move.label,
      colorHex: "#d97706",
      standPoint:
        u1PosCode === "A"
          ? "Aポジション（一塁ベース後方ファウル地域）"
          : "Bポジション（二塁以上走者ありのためマウンド一塁側内野へ移動！）",
      fairFoulDuty:
        u1PosCode === "A"
          ? "一塁ベース上〜ライトポール際までのフェア/ファウル"
          : "フェア/ファウル判定なし（球審が一塁線全域を担当）",
      checkSwingAndBalkDuty:
        u1PosCode === "A"
          ? "右打者のハーフスイング照会に対応。投手のセット静止・一塁牽制ボークを確認。"
          : "内野Bから投手のセット完全静止・軸足外し・二塁/一塁へのボークを監視。",
      playAction:
        phase.id === "outfield_hit_rotation" && isRunnerFirstOnly
          ? "球審が三塁カバーへ上がったのを確認したら、打者走者の一塁触塁を見届けた直後に本塁へダッシュして本塁カバーに入る！"
          : u1PosCode === "A"
          ? "一塁牽制と内野ゴロの一塁アウト/セーフに集中（走者一塁の併殺では二塁を3塁審に任せ、自分は一塁転送だけに集中できる！）。"
          : "内野Bから一塁送球・二塁フォースプレイ・一塁走者の二塁進塁を担当する。",
    },
    {
      roleKey: "3B",
      badgeText: "3塁",
      roleTitle: "3塁審 (3B)",
      positionCode: u3PosCode,
      x: u3Coord.x,
      y: u3Coord.y,
      moveToX: u3Move.x,
      moveToY: u3Move.y,
      moveLabel: u3Move.label,
      colorHex: "#0d9488",
      standPoint:
        u3PosCode === "C"
          ? "Cポジション（走者一塁のため三塁線から内野遊撃側Cへ移動！）"
          : "Dポジション（三塁ベース後方ファウル地域）",
      fairFoulDuty:
        u3PosCode === "D"
          ? "三塁ベース上〜レフトポール際までのフェア/ファウル"
          : "フェア/ファウル判定なし（球審が三塁線全域を担当）",
      checkSwingAndBalkDuty:
        u3PosCode === "D"
          ? "左打者のハーフスイング照会に対応。一塁側からの投手ボークも確認。"
          : "内野Cから二盗・二塁封殺および投手のボークを確認。",
      playAction:
        u3PosCode === "C"
          ? "一塁走者の二盗タッグ、内野ゴロの二塁フォースアウト、外野安打時の二塁触塁・二塁プレイを専門担当！"
          : "三塁でのタッグプレイ、三塁走者のリタッチ（離塁早すぎアピール）、三塁線際のライナー・フェア/ファウルを担当！",
    },
  ];

  return {
    crewSize: 3,
    runnerState: runner,
    phase,
    headline,
    keyTakeaway,
    trapWarning,
    fairFoul,
    umpires,
  };
}

function buildFourUmpireScenario(
  runner: MechanicsRunnerOption,
  phase: MechanicsPhaseOption
): MechanicsScenarioResult {
  // 4人制公式メカニクス:
  // - 1B = 常時 A、3B = 常時 D（両翼ファウルライン常時固定で鉄壁！）
  // - 2B のみ走者で移動: 無走者＝外野側深め定位置(またはB後方)、走者一塁のみ＝B、二塁以上に走者あり＝C
  const isNoRunner = runner.id === "none";
  const isRunnerFirstOnly = runner.id === "r1";

  const u2PosCode: "2B外" | "B" | "C" = isNoRunner
    ? "2B外"
    : isRunnerFirstOnly
    ? "B"
    : "C";
  const u2Coord =
    u2PosCode === "2B外"
      ? POS_COORDS.OUT_2B_DEEP
      : u2PosCode === "B"
      ? POS_COORDS.B
      : POS_COORDS.C;

  const fairFoul: FairFoulLineOwnership = {
    firstBaseInfield: "P",
    rightFieldLine: "1B",
    thirdBaseInfield: "P",
    leftFieldLine: "3B",
  };

  let pMove: { x?: number; y?: number; label?: string } = {};
  let u1Move: { x?: number; y?: number; label?: string } = {};
  let u2Move: { x?: number; y?: number; label?: string } = {};
  let u3Move: { x?: number; y?: number; label?: string } = {};

  if (phase.id === "infield_grounder") {
    pMove = { x: 222, y: 304, label: "スリーフット＆本塁確保" };
    u1Move = { x: 314, y: 204, label: "一塁判定（90度確保）" };
    u2Move = isNoRunner
      ? { x: 232, y: 142, label: "二塁カバー・打球処理補助" }
      : { x: 200, y: 148, label: "二塁封殺・併殺ピボット専門判定" };
    u3Move = { x: 84, y: 208, label: "三塁判定" };
  } else if (phase.id === "outfield_hit_rotation") {
    pMove = { x: 200, y: 334, label: "本塁確保（全ケース固定）" };
    u1Move = { x: 292, y: 224, label: "内野カットで一塁触塁＆一塁返球" };
    u2Move = { x: 200, y: 150, label: "内野へ入り二塁触塁＆二塁送球" };
    u3Move = { x: 108, y: 224, label: "内野カットで三塁触塁＆三塁送球" };
  } else if (phase.id === "fly_line_drive") {
    // 4人制のゴーイングアウト例（中堅〜右中間飛球で2塁審が追球に出るケース）
    pMove = { x: 200, y: 330, label: "本塁リタッチ＆本塁タッグ" };
    u1Move = isRunnerFirstOnly
      ? { x: 256, y: 178, label: "2B外野追球時は一塁リタッチ＋二塁もカバー！" }
      : { x: 326, y: 176, label: "右翼線際判定＆一塁リタッチ" };
    u2Move = { x: 236, y: 78, label: "中堅〜右中間飛球へ外野追球（ゴーイングアウト）" };
    u3Move = { x: 74, y: 176, label: "左翼線際判定＆三塁リタッチ" };
  }

  const headline = isNoRunner
    ? "4人制・無走者：1塁審「A」・3塁審「D」固定、2塁審は外野芝生側定位置"
    : isRunnerFirstOnly
    ? "4人制・走者一塁：2塁審のみ内野「B」へ！（1塁審A・3塁審Dは不変）"
    : `4人制・${runner.label}：2塁審のみ内野「C」へ！（1塁審A・3塁審Dは不変）`;

  const keyTakeaway =
    "4人制では1塁審(A)と3塁審(D)が常にファウルライン際を守れるため、原則1人＝1ベースを受け持ちます。走者状況によって初期位置を変えるのは『2塁審だけ（外野側 ➔ 一塁のみB ➔ 二塁以上C）』です！";

  const trapWarning =
    "💡 外野の微妙な飛球で1人の塁審が外野深く追いかけた（ゴーイングアウトした）時だけ、残りの3人で『3人制ローテーション』に切り替わります。誰が外野へ出たか声とジェスチャーで連携しましょう！";

  const umpires: UmpireMarkerNode[] = [
    {
      roleKey: "P",
      badgeText: "球",
      roleTitle: "球審 (P)",
      positionCode: "P",
      x: POS_COORDS.P.x,
      y: POS_COORDS.P.y,
      moveToX: pMove.x,
      moveToY: pMove.y,
      moveLabel: pMove.label,
      colorHex: "#0284c7",
      standPoint: "本塁後方スロット位置",
      fairFoulDuty: "一塁・三塁ともベース手前までのフェア/ファウル（ベース以降は常時1・3塁審）",
      checkSwingAndBalkDuty:
        "右打者は1塁審(A)、左打者は3塁審(D)へハーフスイング照会。ボーク・IFF・本塁プレイ統括。",
      playAction:
        "原則として本塁を離れず、投球判定・スリーフットレーン・本塁タッグプレイ・タイムプレー得点確認に専念する（3塁審がレフト奥へ追球に出た時のみ三塁カバーを意識）。",
    },
    {
      roleKey: "1B",
      badgeText: "1塁",
      roleTitle: "1塁審 (1B)",
      positionCode: "A",
      x: POS_COORDS.A.x,
      y: POS_COORDS.A.y,
      moveToX: u1Move.x,
      moveToY: u1Move.y,
      moveLabel: u1Move.label,
      colorHex: "#d97706",
      standPoint: "Aポジション常時固定（一塁ベース後方ファウル地域）",
      fairFoulDuty: "一塁ベース上〜ライトポール・右翼フェンス際までのフェア/ファウル",
      checkSwingAndBalkDuty: "右打者のハーフスイング照会・一塁牽制＆セット静止ボーク確認。",
      playAction:
        phase.id === "fly_line_drive" && isRunnerFirstOnly
          ? "2塁審がセンター方向へ追球に出た場合、一塁走者のリタッチ確認後に二塁ベースまでカバーに入る。"
          : "一塁でのフォースプレイ・牽制タッグ・一塁触塁・右翼線フェア/ファウルに専念。",
    },
    {
      roleKey: "2B",
      badgeText: "2塁",
      roleTitle: "2塁審 (2B)",
      positionCode: u2PosCode,
      x: u2Coord.x,
      y: u2Coord.y,
      moveToX: u2Move.x,
      moveToY: u2Move.y,
      moveLabel: u2Move.label,
      colorHex: "#7c3aed",
      standPoint:
        u2PosCode === "2B外"
          ? "一・二塁間の外野芝生際（二塁ベース後方右寄り）"
          : u2PosCode === "B"
          ? "Bポジション（マウンド後方・一塁側内野）"
          : "Cポジション（マウンド後方・遊撃側内野）",
      fairFoulDuty: "フェア/ファウルライン担当なし（中堅〜右中間・左中間の外野打球捕球を担当）",
      checkSwingAndBalkDuty: "投手正面・背面から二段モーション・セット完全静止・二塁牽制ボークを確認。",
      playAction:
        "二塁での盗塁タッグ・二塁フォースアウト・併殺の二塁ベース踏み＆守備妨害、およびセンター前後の微妙な飛球捕球を専門担当！",
    },
    {
      roleKey: "3B",
      badgeText: "3塁",
      roleTitle: "3塁審 (3B)",
      positionCode: "D",
      x: POS_COORDS.D.x,
      y: POS_COORDS.D.y,
      moveToX: u3Move.x,
      moveToY: u3Move.y,
      moveLabel: u3Move.label,
      colorHex: "#0d9488",
      standPoint: "Dポジション常時固定（三塁ベース後方ファウル地域）",
      fairFoulDuty: "三塁ベース上〜レフトポール・左翼フェンス際までのフェア/ファウル",
      checkSwingAndBalkDuty: "左打者のハーフスイング照会・一塁側からのボーク確認。",
      playAction:
        "三塁でのタッグプレイ・三塁フォース・三塁走者のリタッチ（離塁早すぎアピール）・左翼線フェア/ファウルに専念。",
    },
  ];

  return {
    crewSize: 4,
    runnerState: runner,
    phase,
    headline,
    keyTakeaway,
    trapWarning,
    fairFoul,
    umpires,
  };
}
