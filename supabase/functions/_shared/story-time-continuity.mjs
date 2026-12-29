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

function explicitDurationMinutes(text) {
  const match = text.match(/(?:(?:大約|大概|約莫)?\s*(?:等了?|過了|經過|经过)?\s*)(十幾|十多|\d+|[零〇一二兩两三四五六七八九十]+)\s*(?:個|个)?\s*(分鐘|分|小時|小时|天|日)/u);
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
  const text = storyTimeEvidence(...sources);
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

function isHistoricalClockReference(source, index) {
  const sentenceStart = Math.max(
    source.lastIndexOf("。", index - 1),
    source.lastIndexOf("！", index - 1),
    source.lastIndexOf("？", index - 1),
    source.lastIndexOf("!", index - 1),
    source.lastIndexOf("?", index - 1),
    source.lastIndexOf("\n", index - 1),
  ) + 1;
  return /(?:昨天|前天|去年|上週|上周|之前)/u.test(source.slice(sentenceStart, index));
}

function narratedClockTime(current, assistantReply) {
  const currentMs = parseTimestamp(current);
  if (currentMs === null || !assistantReply) return "";
  const currentClock = current.match(/T(\d{2}):(\d{2})/u);
  const offset = current.match(/([+-])(\d{2}):(\d{2})$/u);
  if (!currentClock || !offset) return "";
  const currentMinutes = Number(currentClock[1]) * 60 + Number(currentClock[2]);
  const source = String(assistantReply).normalize("NFKC");
  const matches = [];
  const chineseDigits = "零〇一二兩两三四五六七八九十";
  const clockPattern = new RegExp("(上午|下午|晚上|凌晨|中午)?\\s*(\\d{1,2}|[" + chineseDigits + "]+)\\s*點(?:鐘)?\\s*(半|\\d{1,2}分|[" + chineseDigits + "]+分)?", "gu");
  for (const match of source.matchAll(clockPattern)) {
    if (isHistoricalClockReference(source, match.index)) continue;
    const rawHour = chineseNumber(match[2]);
    if (rawHour === null || rawHour < 0 || rawHour > 23) continue;
    let hour = rawHour;
    const period = match[1] || "";
    if ((period === "下午" || period === "晚上" || period === "中午" || (!period && currentMinutes >= 12 * 60)) && hour < 12) hour += 12;
    if ((period === "上午" || period === "凌晨" || (!period && currentMinutes < 12 * 60)) && hour === 12) hour = 0;
    let minute = 0;
    if (match[3] === "半") minute = 30;
    else if (match[3]) minute = chineseNumber(match[3].replace(/分$/u, ""));
    if (minute === null || minute < 0 || minute > 59) continue;
    matches.push({ index: match.index, minutes: hour * 60 + minute });
  }
  const numericPattern = /(?:上午|下午|晚上|凌晨|中午)?\s*(\d{1,2}):(\d{2})/gu;
  for (const match of source.matchAll(numericPattern)) {
    if (isHistoricalClockReference(source, match.index)) continue;
    let hour = Number(match[1]);
    const period = match[0].match(/^(上午|下午|晚上|凌晨|中午)/u)?.[1] || "";
    if ((period === "下午" || period === "晚上" || period === "中午" || (!period && currentMinutes >= 12 * 60)) && hour < 12) hour += 12;
    if ((period === "上午" || period === "凌晨" || (!period && currentMinutes < 12 * 60)) && hour === 12) hour = 0;
    const minute = Number(match[2]);
    if (hour <= 23 && minute <= 59) matches.push({ index: match.index, minutes: hour * 60 + minute });
  }
  if (!matches.length) return "";
  matches.sort((left, right) => left.index - right.index);
  const narratedMinutes = matches[matches.length - 1].minutes;
  const elapsed = narratedMinutes - currentMinutes;
  // An explicit same-day clock in the generated scene is stronger evidence
  // than the generic per-turn cap, but must remain a plausible forward move.
  if (elapsed <= 0 || elapsed > 12 * 60) return "";
  const sign = offset[1] === "-" ? -1 : 1;
  const offsetMinutes = sign * (Number(offset[2]) * 60 + Number(offset[3]));
  const local = new Date(currentMs + offsetMinutes * 60000 + elapsed * 60000);
  const wallClock = local.toISOString().slice(0, 19);
  return wallClock + offset[1] + offset[2] + ":" + offset[3];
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

export function resolveStoryTimeContinuity(currentStoryTime, proposedStoryTime, playerMessage = "", assistantReply = "", phoneStatusText = "") {
  const current = typeof currentStoryTime === "string" ? currentStoryTime.trim() : "";
  const proposed = typeof proposedStoryTime === "string" ? proposedStoryTime.trim() : "";
  if (!current) return proposed;
  if (!proposed || proposed === current) return current;
  const currentMs = parseTimestamp(current);
  const proposedMs = parseTimestamp(proposed);
  const playerText = storyTimeEvidence(playerMessage, phoneStatusText);
  const assistantText = storyTimeEvidence(assistantReply);
  const playerDuration = explicitDurationMinutes(playerText);
  const playerRequestedSleepOrSkip = /(?:睡到(?:天亮|早上|明天)|睡一晚|休息到明天|直接到隔天|跳到隔天|隔天早上|明天早上|時間跳到|過了(?:一夜|一晚))/u.test(playerText);
  const playerExplicitOvernight = /(?:隔天|隔日|第二天|翌日|明天|明早)/u.test(playerText);
  const assistantDuration = explicitDurationMinutes(assistantText);
  const assistantEventMinimum = inferredEventMinimumMinutes(assistantText);
  const intimacy = /(?:親吻|接吻|擁吻|做愛|做愛|性行為|親密(?:接觸|互動)|撫摸|愛撫|激情)/u.test(playerText + "\n" + assistantText);

  // The player may explicitly authorize a time skip. Otherwise a single
  // conversational turn advances only a small amount; romance/intimacy gets
  // a little more room, but AI-generated sleep alone cannot jump to tomorrow.
  let maxAdvanceMinutes = 10;
  if (playerDuration > 0) maxAdvanceMinutes = Math.min(playerDuration, 7 * 1440);
  else if (playerRequestedSleepOrSkip) maxAdvanceMinutes = 14 * 60;
  else if (playerExplicitOvernight) maxAdvanceMinutes = 36 * 60;
  // AI narration cannot use a claimed duration to fast-forward an intimate scene.
  // Only an explicit player time-skip/duration above may override this cap.
  else if (intimacy) maxAdvanceMinutes = 60;
  else if (assistantDuration > 0) maxAdvanceMinutes = Math.min(assistantDuration, 7 * 1440);
  else if (assistantEventMinimum > 0) maxAdvanceMinutes = Math.max(10, assistantEventMinimum);

  if (currentMs !== null && proposedMs !== null) {
    if (proposedMs < currentMs) return current;
    const elapsedMinutes = Math.floor((proposedMs - currentMs) / 60000);
    return elapsedMinutes <= maxAdvanceMinutes ? proposed
      : addMinutesPreservingOffset(current, maxAdvanceMinutes);
  }

  // Group sessions may persist weekday + HH:mm rather than an ISO timestamp.
  const weekdayClock = (value) => {
    const match = value.match(/(?:星期|週|周)(日|天|一|二|三|四|五|六)\s*(\d{1,2}):(\d{2})/u);
    if (!match) return null;
    const weekday = match[1] === "天" ? 0 : ["日", "一", "二", "三", "四", "五", "六"].indexOf(match[1]);
    const hour = Number(match[2]), minute = Number(match[3]);
    if (weekday < 0 || hour > 23 || minute > 59) return null;
    return weekday * 1440 + hour * 60 + minute;
  };
  const from = weekdayClock(current), to = weekdayClock(proposed);
  if (from !== null && to !== null) {
    if (to < from) return current;
    if (to - from <= maxAdvanceMinutes) return proposed;
    const total = from + maxAdvanceMinutes;
    const weekday = Math.floor(total / 1440) % 7;
    const hour = Math.floor((total % 1440) / 60);
    const minute = total % 60;
    return current.replace(/(?:星期|週|周)(?:日|天|一|二|三|四|五|六)\s*\d{1,2}:\d{2}/u,
      "星期" + ["日","一","二","三","四","五","六"][weekday] + " " + String(hour).padStart(2,"0") + ":" + String(minute).padStart(2,"0"));
  }
  return current;
}
