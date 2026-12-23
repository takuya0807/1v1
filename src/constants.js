// ダメージ威力基準
export const POWER = {
  SMALL: 2.0,  // AT × 200%
  MEDIUM: 4.0, // AT × 400%
  LARGE: 7.0,  // AT × 700%
};

export function calcDamage(at, powerMultiplier) {
  return Math.round(at * powerMultiplier);
}

// 武器詳細
export const WEAPONS = {
  KATANA: {
    name: "刀",
    auto: false,
    magSize: Infinity,
    reloadTime: 0,
    fireRate: 0.35, // 秒/回
  },
  PISTOL: {
    name: "拳銃",
    auto: false,   // オート不可（単発）
    magSize: 6,
    reloadTime: 3.0,
    fireRate: 0.25,
  },
  LMG: {
    name: "LMG",
    auto: true,    // フルオート
    magSize: 45,
    reloadTime: 5.0,
    fireRate: 1 / 3, // 3発/秒
  },
};

// キャラクター定義（開幕HP/ATの仮ベース値）
export const CHARACTERS = {
  A: {
    id: "A",
    name: "Type A（近距離/刀）",
    color: "#f56565",
    maxHp: 1200,
    at: 100,
    speed: 240,
    weapon: WEAPONS.KATANA,
    sk1Cd: 5.0, // 突進＋撃つ（中）
    sk2Cd: 8.0, // 貫通3本（大）
  },
  B: {
    id: "B",
    name: "Type B（バランス/短剣・拳銃）",
    color: "#ecc94b",
    maxHp: 1000,
    at: 110,
    speed: 225,
    weapon: WEAPONS.PISTOL,
    sk1Cd: 7.0, // 背後テレポート＋一撃（大）
    sk2Cd: 9.0, // 1マガジン全消費の渾身の一発（距離で威力増大）
  },
  C: {
    id: "C",
    name: "Type C（遠距離/LMG）",
    color: "#4fd1c5",
    maxHp: 900,
    at: 60,
    speed: 205,
    weapon: WEAPONS.LMG,
    sk1Cd: 6.0, // 地雷設置（中）
    sk2Cd: 7.0, // グレネード投擲（中）
  },
};
