/**
 * Thai Buddhist Era (พ.ศ.) date formatting, strict leap-year parsing,
 * search query normalization, and Asia/Bangkok calendar utilities.
 */

const BANGKOK_TIMEZONE = 'Asia/Bangkok';
const BUDDHIST_ERA_OFFSET = 543;
const MIN_CE_YEAR = 1800;
const MAX_CE_YEAR = 2500;

const bangkokDateFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: BANGKOK_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const bangkokDateTimeFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: BANGKOK_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function isValidGregorianDate(year: number, month: number, day: number): boolean {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    year < MIN_CE_YEAR ||
    year > MAX_CE_YEAR ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return false;
  }

  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

function extractParts(
  formatter: Intl.DateTimeFormat,
  date: Date
): Record<string, string> {
  const parts: Record<string, string> = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') {
      parts[part.type] = part.value;
    }
  }
  return parts;
}

/**
 * Converts an ISO date (`YYYY-MM-DD`) or ISO-8601 timestamp into an `Asia/Bangkok` calendar date (`YYYY-MM-DD`).
 */
export function toBangkokIsoDate(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) {
    return null;
  }

  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (dateOnlyMatch) {
    const year = Number(dateOnlyMatch[1]);
    const month = Number(dateOnlyMatch[2]);
    const day = Number(dateOnlyMatch[3]);
    if (!isValidGregorianDate(year, month, day)) {
      return null;
    }
    return `${year}-${pad2(month)}-${pad2(day)}`;
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  const parts = extractParts(bangkokDateFormatter, parsed);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/**
 * Formats an ISO date (`YYYY-MM-DD`) or ISO-8601 timestamp into Thai Buddhist Era `DD/MM/BBBB`.
 */
export function formatBuddhistDate(isoDate: string): string {
  const bangkokIso = toBangkokIsoDate(isoDate);
  if (!bangkokIso) {
    return '';
  }
  const [yearStr, monthStr, dayStr] = bangkokIso.split('-');
  return `${dayStr}/${monthStr}/${Number(yearStr) + BUDDHIST_ERA_OFFSET}`;
}

/**
 * Formats an ISO-8601 datetime string into `DD/MM/BBBB HH:mm` evaluated in `Asia/Bangkok`.
 */
export function formatBuddhistDateTime(isoDateTime: string): string {
  const trimmed = isoDateTime.trim();
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    return '';
  }

  const parts = extractParts(bangkokDateTimeFormatter, parsed);
  const year = Number(parts.year);
  return `${parts.day}/${parts.month}/${year + BUDDHIST_ERA_OFFSET} ${parts.hour}:${parts.minute}`;
}

/**
 * Parses either Thai Buddhist Era (`DD/MM/BBBB`) or ISO (`YYYY-MM-DD`) into validated ISO `YYYY-MM-DD`.
 * Strictly rejects invalid calendar dates and non-leap-year Feb 29 (e.g., `29/02/2569` -> `null`).
 */
export function parseBuddhistDateToIso(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) {
    return null;
  }

  const buddhistMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
  if (buddhistMatch) {
    const day = Number(buddhistMatch[1]);
    const month = Number(buddhistMatch[2]);
    const beYear = Number(buddhistMatch[3]);
    const ceYear = beYear - BUDDHIST_ERA_OFFSET;
    if (!isValidGregorianDate(ceYear, month, day)) {
      return null;
    }
    return `${ceYear}-${pad2(month)}-${pad2(day)}`;
  }

  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (isoMatch) {
    const ceYear = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    if (!isValidGregorianDate(ceYear, month, day)) {
      return null;
    }
    return `${ceYear}-${pad2(month)}-${pad2(day)}`;
  }

  return null;
}

/**
 * Normalizes full or partial Buddhist Era (`DD/MM/BBBB`, `MM/BBBB`, `BBBB`) or ISO search queries
 * into candidate ISO date fragments for matching stored `YYYY-MM-DD` columns.
 */
export function normalizeDateSearchQuery(query: string): string[] {
  const trimmed = query.trim();
  if (!trimmed) {
    return [];
  }

  const candidates: string[] = [];

  const exactIso = parseBuddhistDateToIso(trimmed);
  if (exactIso) {
    candidates.push(exactIso);
  }

  const monthYearBe = /^(\d{1,2})\/(\d{4})$/.exec(trimmed);
  if (monthYearBe) {
    const month = Number(monthYearBe[1]);
    const beYear = Number(monthYearBe[2]);
    const ceYear = beYear - BUDDHIST_ERA_OFFSET;
    if (month >= 1 && month <= 12 && ceYear >= MIN_CE_YEAR && ceYear <= MAX_CE_YEAR) {
      candidates.push(`${ceYear}-${pad2(month)}`);
    }
  }

  const yearOnly = /^(\d{4})$/.exec(trimmed);
  if (yearOnly) {
    const yearNum = Number(yearOnly[1]);
    const ceFromBe = yearNum - BUDDHIST_ERA_OFFSET;
    if (ceFromBe >= MIN_CE_YEAR && ceFromBe <= MAX_CE_YEAR) {
      candidates.push(String(ceFromBe));
    }
    if (yearNum >= MIN_CE_YEAR && yearNum <= MAX_CE_YEAR) {
      candidates.push(String(yearNum));
    }
  }

  const isoMonthYear = /^(\d{4})-(\d{2})$/.exec(trimmed);
  if (isoMonthYear) {
    const year = Number(isoMonthYear[1]);
    const month = Number(isoMonthYear[2]);
    if (year >= MIN_CE_YEAR && year <= MAX_CE_YEAR && month >= 1 && month <= 12) {
      candidates.push(`${year}-${pad2(month)}`);
    }
  }

  return Array.from(new Set(candidates));
}

/**
 * Returns today's calendar date (`YYYY-MM-DD`) in `Asia/Bangkok` timezone.
 */
export function todayBangkokIso(): string {
  const parts = extractParts(bangkokDateFormatter, new Date());
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/**
 * Adds whole calendar days to an ISO `YYYY-MM-DD` date.
 */
export function addDaysIso(isoDate: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) {
    throw new Error('รูปแบบวันที่อ้างอิงไม่ถูกต้อง');
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!isValidGregorianDate(year, month, day)) {
    throw new Error('วันที่อ้างอิงไม่ถูกต้องตามปฏิทิน');
  }
  const dt = new Date(Date.UTC(year, month - 1, day + days));
  return dt.toISOString().slice(0, 10);
}

/**
 * Returns the signed whole-day difference (`toIso - fromIso`) in UTC calendar days.
 */
export function diffDaysIso(fromIso: string, toIso: string): number {
  const fromNorm = toBangkokIsoDate(fromIso);
  const toNorm = toBangkokIsoDate(toIso);
  if (!fromNorm || !toNorm) {
    throw new Error('รูปแบบวันที่อ้างอิงไม่ถูกต้อง');
  }
  const [fy, fm, fd] = fromNorm.split('-').map(Number);
  const [ty, tm, td] = toNorm.split('-').map(Number);
  const fromMs = Date.UTC(fy!, fm! - 1, fd!);
  const toMs = Date.UTC(ty!, tm! - 1, td!);
  return Math.round((toMs - fromMs) / (24 * 60 * 60 * 1000));
}

/**
 * Adds whole calendar years to an ISO `YYYY-MM-DD` date, clamping Feb 29 to Feb 28 in non-leap years.
 */
export function addYearsIso(isoDate: string, years: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) {
    throw new Error('รูปแบบวันที่อ้างอิงไม่ถูกต้อง');
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!isValidGregorianDate(year, month, day)) {
    throw new Error('วันที่อ้างอิงไม่ถูกต้องตามปฏิทิน');
  }

  const targetYear = year + years;
  const maxDayInMonth = new Date(Date.UTC(targetYear, month, 0)).getUTCDate();
  const clampedDay = Math.min(day, maxDayInMonth);
  return `${targetYear}-${pad2(month)}-${pad2(clampedDay)}`;
}

/**
 * Converts an inclusive ISO calendar date span (`YYYY-MM-DD`) in `Asia/Bangkok` (+07:00)
 * into UTC ISO-8601 boundary timestamps (`startUtc` .. `endUtc`).
 */
export function bangkokDayRangeUtc(
  startIso: string,
  endIso: string = startIso
): { startUtc: string; endUtc: string } {
  return {
    startUtc: new Date(`${startIso}T00:00:00.000+07:00`).toISOString(),
    endUtc: new Date(`${endIso}T23:59:59.999+07:00`).toISOString(),
  };
}

/**
 * Resolves a Buddhist Era (`DD/MM/BBBB`, `MM/BBBB`, `BBBB`) or ISO (`YYYY-MM-DD`, `YYYY-MM`, `YYYY`)
 * date string into an `Asia/Bangkok` UTC timestamp range (`startUtc` .. `endUtc`).
 */
export function resolveBangkokDateRange(
  rawDate: string
): { startUtc: string; endUtc: string } | null {
  const trimmed = rawDate.trim();
  if (!trimmed) {
    return null;
  }

  const exactIso = parseBuddhistDateToIso(trimmed);
  if (exactIso) {
    return bangkokDayRangeUtc(exactIso, exactIso);
  }

  const monthYearBe = /^(\d{1,2})\/(\d{4})$/.exec(trimmed);
  if (monthYearBe) {
    const month = Number(monthYearBe[1]);
    const ceYear = Number(monthYearBe[2]) - BUDDHIST_ERA_OFFSET;
    if (month >= 1 && month <= 12 && ceYear >= MIN_CE_YEAR && ceYear <= MAX_CE_YEAR) {
      const lastDay = new Date(Date.UTC(ceYear, month, 0)).getUTCDate();
      return bangkokDayRangeUtc(
        `${ceYear}-${pad2(month)}-01`,
        `${ceYear}-${pad2(month)}-${pad2(lastDay)}`
      );
    }
  }

  const isoMonthYear = /^(\d{4})-(\d{2})$/.exec(trimmed);
  if (isoMonthYear) {
    const year = Number(isoMonthYear[1]);
    const month = Number(isoMonthYear[2]);
    if (year >= MIN_CE_YEAR && year <= MAX_CE_YEAR && month >= 1 && month <= 12) {
      const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
      return bangkokDayRangeUtc(
        `${year}-${pad2(month)}-01`,
        `${year}-${pad2(month)}-${pad2(lastDay)}`
      );
    }
  }

  const yearOnly = /^(\d{4})$/.exec(trimmed);
  if (yearOnly) {
    const num = Number(yearOnly[1]);
    const ceYear = num >= 2300 ? num - BUDDHIST_ERA_OFFSET : num;
    if (ceYear >= MIN_CE_YEAR && ceYear <= MAX_CE_YEAR) {
      return bangkokDayRangeUtc(`${ceYear}-01-01`, `${ceYear}-12-31`);
    }
  }

  return null;
}
