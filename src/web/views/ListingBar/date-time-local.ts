const DATE_COMPONENT_PAD_LENGTH = 2
const YEAR_PAD_LENGTH = 4

function pad(value: number, length = DATE_COMPONENT_PAD_LENGTH): string {
  return String(value).padStart(length, '0')
}

export function isoToDateTimeLocal(value: string): string {
  if (value === '') {
    return ''
  }
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return ''
  }
  return [
    `${pad(date.getFullYear(), YEAR_PAD_LENGTH)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    `${pad(date.getHours())}:${pad(date.getMinutes())}`,
  ].join('T')
}

export function dateTimeLocalToIso(value: string): string {
  if (value === '') {
    return ''
  }
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return ''
  }
  return date.toISOString()
}
