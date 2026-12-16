export const HOME_PERIODS = ['week', 'month', 'quarter', 'year', 'all'] as const
export type HomePeriod = typeof HOME_PERIODS[number]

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
    23,
    59,
    59,
    999,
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
    const monday_offset = (now.getDay() + 6) % 7
    const monday = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - monday_offset,
    )
    const sunday = new Date(
      monday.getFullYear(),
      monday.getMonth(),
      monday.getDate() + 6,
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
    const quarter_start_month = Math.floor(now.getMonth() / 3) * 3
    const first_day = new Date(now.getFullYear(), quarter_start_month, 1)
    const last_day = new Date(now.getFullYear(), quarter_start_month + 3, 0)
    return {
      start_date: startOfDay(first_day).toISOString(),
      end_date: endOfDay(last_day).toISOString(),
    }
  }

  const first_day = new Date(now.getFullYear(), 0, 1)
  const last_day = new Date(now.getFullYear(), 11, 31)
  return {
    start_date: startOfDay(first_day).toISOString(),
    end_date: endOfDay(last_day).toISOString(),
  }
}
