import { CHARACTERS } from "./constants.js";

// 特性カード一覧
export const CARDS = {
  atk1: { id: "atk1", name: "攻-1", group: "攻", desc: "AT +5%", atMult: 0.05 },
  atk2: { id: "atk2", name: "攻-2", group: "攻", desc: "AT +8%", atMult: 0.08 },
  atk3: { id: "atk3", name: "攻-3", group: "攻", desc: "AT +15%", atMult: 0.15 },
  hp1:  { id: "hp1",  name: "体-1", group: "体", desc: "HP +5%", hpMult: 0.05 },
  hp2:  { id: "hp2",  name: "体-2", group: "体", desc: "HP +8%", hpMult: 0.08 },
  hp3:  { id: "hp3",  name: "体-3", group: "体", desc: "HP +15%", hpMult: 0.15 },
  def:  { id: "def",  name: "防",   group: "防", desc: "受けるダメージ -5%", dmgTakenMult: -0.05 },
  sk1:  { id: "sk1",  name: "技-1", group: "技", desc: "Sk-1のCD -10%", sk1CdMult: -0.10 },
  sk2:  { id: "sk2",  name: "技-2", group: "技", desc: "Sk-2のCD -10%", sk2CdMult: -0.10 },
  spd:  { id: "spd",  name: "足",   group: "足", desc: "移動速度 +10%", speedMult: 0.10 },
  rev:  { id: "rev",  name: "反",   group: "反", desc: "HP20%以下でAT +30%", lowHpAtBonus: 0.30 },
};

export const CARD_IDS = Object.keys(CARDS);

// シナジー判定（スロット2個の組み合わせ）
export function detectSynergy(slot0Id, slot1Id) {
  if (!slot0Id || !slot1Id) return null;
  const g = [CARDS[slot0Id].group, CARDS[slot1Id].group].sort().join("+");
  if (g === "反+攻") return { name: "攻+反", desc: "HP20%以下でAT +50%", lowHpAtMult: 1.5 };
  if (g === "体+防") return { name: "体+防", desc: "HP +10% / 被ダメ -10%", hpMult: 1.1, dmgTakenMult: 0.9 };
  if (g === "技+足") return { name: "技+足", desc: "CD -20%", cdMult: 0.8 };
  if (g === "体+体") return { name: "体+体", desc: "HP +20%", hpMult: 1.2 };
  if (g === "攻+攻") return { name: "攻+攻", desc: "AT +30%", atMult: 1.3 };
  return null;
}

// キャラLv・スキルLv・特性カード2枚・シナジーから最終ステータスを計算
export function calcStats(charId, level, skillLevel, slots = [null, null]) {
  const c = CHARACTERS[charId];
  const lvScale = 1 + (level - 1) * 0.02; // MAX100Lvで約3倍
  const baseHp = c.maxHp * lvScale;
  const baseAt = c.at * lvScale;

  let hpBonus = 0;
  let atBonus = 0;
  let dmgTakenMult = 1.0;
  let sk1CdMult = 1.0;
  let sk2CdMult = 1.0;
  let speedMult = 1.0;
  let lowHpAtBonus = 0;

  for (const id of slots) {
    const card = CARDS[id];
    if (!card) continue;
    if (card.hpMult) hpBonus += card.hpMult;
    if (card.atMult) atBonus += card.atMult;
    if (card.dmgTakenMult) dmgTakenMult += card.dmgTakenMult;
    if (card.sk1CdMult) sk1CdMult += card.sk1CdMult;
    if (card.sk2CdMult) sk2CdMult += card.sk2CdMult;
    if (card.speedMult) speedMult += card.speedMult;
    if (card.lowHpAtBonus) lowHpAtBonus += card.lowHpAtBonus;
  }

  // 固有能力を反映した「開幕HP」「開幕AT」
  let openingHp = Math.round(baseHp * (1 + hpBonus));
  let openingAt = Math.round(baseAt * (1 + atBonus));

  // シナジー効果を開幕HP / 開幕ATに乗算
  const synergy = detectSynergy(slots[0], slots[1]);
  if (synergy) {
    if (synergy.hpMult) openingHp = Math.round(openingHp * synergy.hpMult);
    if (synergy.atMult) openingAt = Math.round(openingAt * synergy.atMult);
    if (synergy.dmgTakenMult) dmgTakenMult *= synergy.dmgTakenMult;
    if (synergy.cdMult) {
      sk1CdMult *= synergy.cdMult;
      sk2CdMult *= synergy.cdMult;
    }
  }

  const skillDmgMult = 1 + (skillLevel - 1) * 0.12; // MAX5Lvで+48%

  return {
    openingHp,
    openingAt,
    dmgTakenMult: Math.max(0.3, dmgTakenMult),
    sk1Cd: c.sk1Cd * Math.max(0.4, sk1CdMult),
    sk2Cd: c.sk2Cd * Math.max(0.4, sk2CdMult),
    speed: c.speed * speedMult,
    lowHpAtBonus,
    lowHpSynergyMult: synergy?.lowHpAtMult ?? 1.0,
    skillDmgMult,
    synergy,
  };
}
