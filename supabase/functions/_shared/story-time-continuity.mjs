/**
 * Server-side guard for the fictional story clock.
 *
 * The model may suggest a new timestamp, but only an explicit player-described
 * passage-of-time event can authorize it. Ordinary dialogue, scene continuity,
 * meals, and location wording alone never advance the clock by a day.
 */
const parseTimestamp = (value) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(value.trim())) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : null;
};

const chineseNumber = (value) => {
  if (/^\d+$/.test(value)) return Number(value);
  const digits = { 零: 0, 〇: 0, 一: 1, 二: 2, 兩: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  if (value === "十") return 10;
  if (value.startsWith("十")) return 10 + (digits[value.slice(1)] || 0);
  if (value.endsWith("十")) return (digits[value[0]] || 1) * 10;
  if (value.includes("十")) {
    const [tens, ones] = value.split("十");
    return (digits[tens] || 1) * 10 + (digits[ones] || 0);
  }
  return digits[value] ?? null;
};

function allowedAdvanceMinutes(message) {
  const text = String(message || "").normalize("NFKC");
  if (!text.trim()) return 0;

  const explicitDuration = text.match(/(?:等了?|過了|经过|經過)\s*(\d+|[零〇一二兩两三四五六七八九十]+)\s*(?:個|个)?\s*(分鐘|分|小時|小时|天|日)/u);
  if (explicitDuration) {
    const amount = chineseNumber(explicitDuration[1]);
    if (amount !== null && amount > 0) {
      const unit = explicitDuration[2];
      const minutes = unit === "天" || unit === "日" ? amount * 1440
        : unit === "小時" || unit === "小时" ? amount * 60 : amount;
      return Math.min(minutes, 7 * 1440);
    }
  }

  if (/(?:睡了|睡著|睡着|睡了一覺|睡了一觉|睡到|一覺醒來|一觉醒来|睡醒)/u.test(text)) return 14 * 60;
  if (/(?:隔天|隔日|第二天|翌日|明天|明早|到了隔天|到了第二天)/u.test(text)) return 36 * 60;
  if (/(?:回家|到家|抵達|抵达|到達|到达|搭車|搭车|開車|开车|走到|前往|移動到|移动到)/u.test(text)) return 180;
  return 0;
}

export function resolveStoryTimeContinuity(currentStoryTime, proposedStoryTime, playerMessage = "") {
  const current = typeof currentStoryTime === "string" ? currentStoryTime.trim() : "";
  const proposed = typeof proposedStoryTime === "string" ? proposedStoryTime.trim() : "";
  if (!current) return proposed;
  if (!proposed || proposed === current) return current;

  const currentMs = parseTimestamp(current);
  const proposedMs = parseTimestamp(proposed);
  // If either side is not a full, parseable in-world timestamp, fail closed.
  if (currentMs === null || proposedMs === null) return current;

  const elapsedMinutes = (proposedMs - currentMs) / 60000;
  const maxAdvance = allowedAdvanceMinutes(playerMessage);
  if (elapsedMinutes <= 0 || maxAdvance <= 0 || elapsedMinutes > maxAdvance) return current;
  return proposed;
}
