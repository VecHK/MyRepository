export const HOME_PERIODS = ['week', 'month', 'quarter', 'year', 'all'] as const
export type HomePeriod = typeof HOME_PERIODS[number]

const END_OF_DAY_HOUR = 23
const END_OF_DAY_MINUTE = 59
const END_OF_DAY_SECOND = 59
const END_OF_DAY_MILLISECOND = 999
const DAYS_PER_WEEK = 7
const MONTHS_PER_QUARTER = 3
const LAST_MONTH_INDEX = 11
const DECEMBER_LAST_DAY = 31

export type HomeDateRange = {
  start_date: string | null
  end_date: string | null
}

function startOfDay(date: Date): Date {
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
    0,
    0,
    0,
    0,
  )
}

function endOfDay(date: Date): Date {
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
    END_OF_DAY_HOUR,
    END_OF_DAY_MINUTE,
    END_OF_DAY_SECOND,
    END_OF_DAY_MILLISECOND,
  )
}

export function isHomePeriod(value: unknown): value is HomePeriod {
  return (
    typeof value === 'string' &&
    (HOME_PERIODS as ReadonlyArray<string>).includes(value)
  )
}

export function getHomeDateRange(
  period: HomePeriod,
  now: Date = new Date(),
): HomeDateRange {
  if (period === 'all') {
    return {
      start_date: null,
      end_date: null,
    }
  }

  if (period === 'week') {
    const monday_offset = (now.getDay() + DAYS_PER_WEEK - 1) % DAYS_PER_WEEK
    const monday = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - monday_offset,
    )
    const sunday = new Date(
      monday.getFullYear(),
      monday.getMonth(),
      monday.getDate() + DAYS_PER_WEEK - 1,
    )
    return {
      start_date: startOfDay(monday).toISOString(),
      end_date: endOfDay(sunday).toISOString(),
    }
  }

  if (period === 'month') {
    const first_day = new Date(now.getFullYear(), now.getMonth(), 1)
    const last_day = new Date(now.getFullYear(), now.getMonth() + 1, 0)
    return {
      start_date: startOfDay(first_day).toISOString(),
      end_date: endOfDay(last_day).toISOString(),
    }
  }

  if (period === 'quarter') {
    const quarter_start_month = Math.floor(now.getMonth() / MONTHS_PER_QUARTER) * MONTHS_PER_QUARTER
    const first_day = new Date(now.getFullYear(), quarter_start_month, 1)
    const last_day = new Date(now.getFullYear(), quarter_start_month + MONTHS_PER_QUARTER, 0)
    return {
      start_date: startOfDay(first_day).toISOString(),
      end_date: endOfDay(last_day).toISOString(),
    }
  }

  const first_day = new Date(now.getFullYear(), 0, 1)
  const last_day = new Date(now.getFullYear(), LAST_MONTH_INDEX, DECEMBER_LAST_DAY)
  return {
    start_date: startOfDay(first_day).toISOString(),
    end_date: endOfDay(last_day).toISOString(),
  }
}
