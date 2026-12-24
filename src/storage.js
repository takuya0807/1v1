import { CARD_IDS } from "./cards.js";

const STORAGE_KEY = "brawl_1v1_save_v1";

export function createDefaultSave() {
  return {
    username: "Player",
    rp: 100, // 初期ランクポイント
    gachaCount: 0,
    selectedChar: "A",
    chars: {
      A: { level: 1, skillLevel: 1, slots: [null, null] },
      B: { level: 1, skillLevel: 1, slots: [null, null] },
      C: { level: 1, skillLevel: 1, slots: [null, null] },
    },
    ownedCards: { atk1: 1, hp1: 1 }, // 初期カード
    items: {
      expMat: 10,    // 経験値素材
      skillMat: 3,   // スキル強化特殊アイテム
    },
  };
}

export function loadSave() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultSave();
    return { ...createDefaultSave(), ...JSON.parse(raw) };
  } catch {
    return createDefaultSave();
  }
}

export function persistSave(data) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
}

export function levelUpChar(save, charId) {
  const ch = save.chars[charId];
  if (ch.level >= 100 || save.items.expMat <= 0) return false;
  save.items.expMat--;
  ch.level++;
  persistSave(save);
  return true;
}

export function levelUpSkill(save, charId) {
  const ch = save.chars[charId];
  if (ch.skillLevel >= 5 || save.items.skillMat <= 0) return false;
  save.items.skillMat--;
  ch.skillLevel++;
  persistSave(save);
  return true;
}

export function pullGacha(save) {
  save.gachaCount++;
  const cardId = CARD_IDS[Math.floor(Math.random() * CARD_IDS.length)];
  save.ownedCards[cardId] = (save.ownedCards[cardId] || 0) + 1;
  persistSave(save);
  return cardId;
}

export function applyMatchResult(save, isWin) {
  save.rp = Math.max(0, save.rp + (isWin ? 10 : -5));
  // 報酬アイテム
  save.items.expMat += isWin ? 3 : 1;
  if (isWin && Math.random() < 0.5) save.items.skillMat += 1;
  persistSave(save);
}
