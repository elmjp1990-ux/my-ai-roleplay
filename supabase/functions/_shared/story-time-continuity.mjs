/**
 * Server-side guard for the fictional story clock.
 *
 * The model may suggest a new timestamp, but the server checks it against
 * elapsed-time evidence in both player input and generated narration. The clock
 * remains monotonic and ordinary dialogue cannot justify an unexplained jump.
 */
const parseTimestamp = (value) => {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(?::\d{2})?$/.test(normalized)) {
    const timestamp = Date.parse(normalized.replace(" ", "T") + "Z");
    return Number.isFinite(timestamp) ? timestamp : null;
  }
  if (!/^\d{4}-\d{2}-\d{2}T/.test(normalized)) return null;
  const timestamp = Date.parse(normalized);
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

function storyTimeEvidence(...sources) {
  return sources.map(value => String(value || "").normalize("NFKC")).join("\n");
}

function removeClockTimeMentions(text) {
  return String(text || "")
    .replace(/(?:上午|早上|清晨|中午|下午|傍晚|晚上|凌晨)\\s*(?:\\d{1,2}|[零〇一二兩两三四五六七八九十]+)\\s*(?:點|点|時|时)\\s*(?:(?:\\d{1,2}|[零〇一二兩两三四五六七八九十]+)\\s*分)?/gu, " ")
    .replace(/(?:上午|早上|清晨|中午|下午|傍晚|晚上|凌晨)\\s*\\d{1,2}\\s*[:：]\\s*\\d{2}/gu, " ");
}

function explicitDurationMinutes(text) {
  const evidence = removeClockTimeMentions(text);
  const match = evidence.match(/(?:(?:大約|大概|約莫)?\s*(?:等了?|過了|經過|经过)?\s*)(十幾|十多|\d+|[零〇一二兩两三四五六七八九十]+)\s*(?:個|个)?\s*(分鐘|分|小時|小时|天|日)/u);
  if (!match) return 0;
  const amount = match[1] === "十幾" || match[1] === "十多" ? 15 : chineseNumber(match[1]);
  if (amount === null || amount <= 0) return 0;
  const unit = match[2];
  return unit === "天" || unit === "日" ? amount * 1440
    : unit === "小時" || unit === "小时" ? amount * 60 : amount;
}

function inferredEventMinimumMinutes(text) {
  const explicit = explicitDurationMinutes(text);
  if (explicit) return explicit;
  if (/(?:睡了|睡著|睡着|睡了一覺|睡了一觉|睡到|一覺醒來|一觉醒来|睡醒)/u.test(text)) return 0;
  if (/(?:買|買了|買完|買好|買到|去買|買回|購買|购买).{0,16}(?:午餐|午飯|午饭|便當|便当|晚餐|早餐).{0,30}(?:回來|回到|帶回|拿回|返程|回家)?/u.test(text)) return 45;
  if (/(?:午餐|午飯|午饭|晚餐|早餐).{0,24}(?:(?<!快)(?:吃完|用完)|吃過|吃过|回來|回到)|(?:(?<!快)(?:吃完|用完)).{0,12}(?:午餐|午飯|午饭|晚餐|早餐)/u.test(text)) return 30;
  if (/(?:開始|準備|正在)?(?:吃飯|用餐|吃午餐|吃晚餐|吃早餐)/u.test(text)) return 25;
  if (/(?:逛街|購物|购物|採買|采买).{0,24}(?:回來|回到|結束|结束)/u.test(text)) return 45;
  return 0;
}

function allowedAdvanceMinutes(...sources) {
  const text = removeClockTimeMentions(storyTimeEvidence(...sources));
  const explicitDuration = text.match(/(?:(?:大約|大概|約莫)?\s*(?:等了?|過了|經過|经过)?\s*)(十幾|十多|\d+|[零〇一二兩两三四五六七八九十]+)\s*(?:個|个)?\s*(分鐘|分|小時|小时|天|日)/u);
  if (explicitDuration) {
    const amount = explicitDuration[1] === "十幾" || explicitDuration[1] === "十多" ? 15 : chineseNumber(explicitDuration[1]);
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
  return 5;
}

function addMinutesPreservingOffset(value, minutes) {
  const timestamp = parseTimestamp(value);
  if (timestamp === null) return "";
  const match = value.match(/([+-])(\d{2}):(\d{2})$/);
  const offsetMinutes = match ? (match[1] === "-" ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3])) : 0;
  const local = new Date(timestamp + offsetMinutes * 60000 + minutes * 60000);
  const wallClock = local.toISOString().slice(0, 19);
  if (!match) {
    if (value.includes(" ")) return wallClock.slice(0, 16).replace("T", " ");
    return wallClock + "Z";
  }
  return wallClock + match[1] + match[2] + ":" + match[3];
}


/**
 * A clearly stated player-owned "today/current date" is an authoritative
 * calendar anchor. It can repair a stale/corrupted saved date, but a casual
 * historical mention (for example, "last year on 12/29") cannot reset the clock.
 */
function explicitPlayerDateAnchor(current, proposed, playerMessage) {
  const source = String(playerMessage || "").normalize("NFKC");
  const match = source.match(
    /(?:今天|今日|現在|目前|日期(?:顯示(?:著)?|是|為|寫著)?|看到日期)\s*(?:是|為|顯示(?:著|為)?|寫著|：|:)?\s*(?:(20\d{2})\s*[年./-]\s*)?(\d{1,2})\s*(?:月|[./-])\s*(\d{1,2})\s*日?/u,
  );
  if (!match) return "";

  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return "";

  const currentMs = parseTimestamp(current);
  const proposedMs = parseTimestamp(proposed);
  // Use the timestamp's displayed calendar portion, not UTC components:
  // a +08:00 midnight can belong to the previous UTC date.
  const currentDateParts = current.match(/^(\d{4})-(\d{2})-(\d{2})/u);
  const proposedDateParts = proposed.match(/^(\d{4})-(\d{2})-(\d{2})/u);
  const currentYear = currentDateParts ? Number(currentDateParts[1]) : 0;
  const currentMonth = currentDateParts ? Number(currentDateParts[2]) : 0;
  const proposedMatches = Boolean(proposedDateParts
    && Number(proposedDateParts[2]) === month
    && Number(proposedDateParts[3]) === day);
  let year = Number(match[1]) || (proposedMatches
    ? Number(proposedDateParts[1])
    : currentYear || (proposedDateParts ? Number(proposedDateParts[1]) : 0));

  // Resolve an unqualified year around New Year using the saved calendar year.
  if (!match[1] && !proposedMatches && currentYear) {
    if (currentMonth <= 2 && month >= 11) year -= 1;
    else if (currentMonth >= 11 && month <= 2) year += 1;
  }
  if (!year) return "";

  const dateCheck = new Date(Date.UTC(year, month - 1, day));
  if (dateCheck.getUTCFullYear() !== year || dateCheck.getUTCMonth() + 1 !== month || dateCheck.getUTCDate() !== day) return "";

  // The model's clock-of-day is still useful; only the player-confirmed date
  // replaces the stale calendar portion.
  const clockSource = proposedMs !== null ? proposed : current;
  const clockMatch = clockSource.match(/^\d{4}-\d{2}-\d{2}([T ])(\d{2}:\d{2}(?::\d{2})?)(.*)$/u);
  if (!clockMatch) return "";
  const anchored = String(year).padStart(4, "0") + "-" +
    String(month).padStart(2, "0") + "-" + String(day).padStart(2, "0") +
    clockMatch[1] + clockMatch[2] + clockMatch[3];
  return parseTimestamp(anchored) === null ? "" : anchored;
}

function narratedClockMinutes(...sources) {
  const text = storyTimeEvidence(...sources);
  const patterns = [
    /(上午|早上|清晨|中午|下午|傍晚|晚上|凌晨)\s*(\d{1,2})\s*[:：]\s*(\d{2})/gu,
    /(上午|早上|清晨|中午|下午|傍晚|晚上|凌晨)\s*(\d{1,2}|[零〇一二兩两三四五六七八九十]+)\s*(?:點|点|時|时)\s*(?:(\d{1,2}|[零〇一二兩两三四五六七八九十]+)\s*分)?/gu,
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      let hour = chineseNumber(match[2]);
      const minute = match[3] ? chineseNumber(match[3]) : 0;
      if (hour === null || minute === null || hour < 0 || hour > 12 || minute < 0 || minute > 59) continue;
      const period = match[1];
      if (["上午", "早上", "清晨", "凌晨"].includes(period)) {
        if (hour === 12) hour = 0;
      } else if (hour !== 12) {
        hour += 12;
      }
      return hour * 60 + minute;
    }
  }
  return null;
}

function proposedMatchesNarratedClock(proposed, proposedMs, ...sources) {
  const narratedMinutes = narratedClockMinutes(...sources);
  if (narratedMinutes === null) return false;
  const offset = proposed.match(/([+-])(\d{2}):(\d{2})$/);
  const offsetMinutes = offset
    ? (offset[1] === "-" ? -1 : 1) * (Number(offset[2]) * 60 + Number(offset[3]))
    : 0;
  const local = new Date(proposedMs + offsetMinutes * 60000);
  return local.getUTCHours() * 60 + local.getUTCMinutes() === narratedMinutes;
}

export function resolveStoryTimeContinuity(currentStoryTime, proposedStoryTime, playerMessage = "", assistantReply = "", phoneStatusText = "") {
  const current = typeof currentStoryTime === "string" ? currentStoryTime.trim() : "";
  const proposed = typeof proposedStoryTime === "string" ? proposedStoryTime.trim() : "";
  const anchoredDate = explicitPlayerDateAnchor(current, proposed, playerMessage);
  // Apply the player-owned calendar anchor even when it matches the saved date.
  // Otherwise the ordinary duration guard can still accept a model-proposed date jump.
  if (anchoredDate) return anchoredDate;
  if (!current) return proposed;
  const currentMs = parseTimestamp(current);
  const evidence = storyTimeEvidence(playerMessage, assistantReply);
  const maxAdvance = allowedAdvanceMinutes(evidence);
  let minimumEventAdvance = inferredEventMinimumMinutes(evidence);
  // An active lunch-break phone state is a clock consistency signal. It may
  // move a morning clock forward to the start of the normal lunch window,
  // but it can never move an afternoon/evening clock backward.
  if (/(?:目前|現在|正在)?(?:午休時間|午休中|午餐時間|午餐時段)/u.test(String(phoneStatusText || "").normalize("NFKC"))) {
    const clock = current.match(/(\d{1,2}):(\d{2})/);
    if (clock) {
      const currentMinutes = Number(clock[1]) * 60 + Number(clock[2]);
      if (currentMinutes < 11 * 60) minimumEventAdvance = Math.max(minimumEventAdvance, 11 * 60 - currentMinutes);
    }
  }
  if (currentMs === null) {
    // Group stories and Encounter may store a weekday plus HH:mm rather than
    // an ISO timestamp. Keep that native format while advancing the same clock.
    const currentClock = current.match(/(\d{1,2}):(\d{2})/);
    if (!currentClock || Number(currentClock[1]) > 23 || Number(currentClock[2]) > 59) return current;
    const currentMinutes = Number(currentClock[1]) * 60 + Number(currentClock[2]);
    const proposedClock = proposed.match(/(\d{1,2}):(\d{2})/);
    if (proposedClock && Number(proposedClock[1]) <= 23 && Number(proposedClock[2]) <= 59) {
      const proposedMinutes = Number(proposedClock[1]) * 60 + Number(proposedClock[2]);
      const elapsed = proposedMinutes - currentMinutes;
      if (elapsed > 0 && elapsed <= maxAdvance && minimumEventAdvance <= elapsed) return proposed;
    }
    const nextMinutes = currentMinutes + Math.max(maxAdvance, minimumEventAdvance);
    const dayOffset = Math.floor(nextMinutes / 1440);
    const nextClock = String(Math.floor((nextMinutes % 1440) / 60)).padStart(2, "0") + ":" +
      String(nextMinutes % 60).padStart(2, "0");
    let next = current.replace(currentClock[0], nextClock);
    const weekday = next.match(/(星期|週|周)(日|天|一|二|三|四|五|六)/u);
    if (weekday && dayOffset > 0) {
      const days = ["日", "一", "二", "三", "四", "五", "六"];
      const day = weekday[2] === "天" ? "日" : weekday[2];
      next = next.replace(weekday[0], weekday[1] + days[(days.indexOf(day) + dayOffset) % 7]);
    }
    return next;
  }
  if (!proposed || proposed === current) return addMinutesPreservingOffset(current, Math.max(maxAdvance, minimumEventAdvance)) || current;

  const proposedMs = parseTimestamp(proposed);
  if (proposedMs === null) return addMinutesPreservingOffset(current, Math.max(maxAdvance, minimumEventAdvance)) || current;
  const elapsedMinutes = (proposedMs - currentMs) / 60000;
  if (elapsedMinutes <= 0) {
    return addMinutesPreservingOffset(current, Math.max(maxAdvance, minimumEventAdvance)) || current;
  }
  // A precise clock written in the generated scene is stronger evidence than
  // the ordinary five-minute conversational cap. Accept it only when the
  // structured timestamp matches that exact local clock and the forward jump
  // remains within one plausible waking-day window.
  if (elapsedMinutes > maxAdvance) {
    if (elapsedMinutes <= 18 * 60 && proposedMatchesNarratedClock(proposed, proposedMs, assistantReply, phoneStatusText)) {
      return proposed;
    }
    return addMinutesPreservingOffset(current, Math.max(maxAdvance, minimumEventAdvance)) || current;
  }
  if (minimumEventAdvance > elapsedMinutes) {
    return addMinutesPreservingOffset(current, minimumEventAdvance) || current;
  }
  return proposed;
}
