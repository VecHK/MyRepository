import readline from 'readline'
import { Reference } from 'vait'

const STATUS_RENDER_INTERVAL_MS = 500

export function myConfirm(
  message: string,
  callbacks: {
    yes: () => void,
    no: () => void
  }
) {
  const inter = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  })

  inter.question(`${message} (y/n)`, (ans) => {
    if (ans == 'y' || ans == 'yes') {
      inter.close()
      callbacks.yes()
    } else if (ans === 'n' || ans === 'no') {
      inter.close()
      callbacks.no()
    }
  })
}

export function processingStatus<R>(task: (d: {
  updateStatus(s: string): void
  done(s: string): void
}) => R): R
export async function processingStatus<
  R
>(task: (d: {
  updateStatus(s: string): void
  done(s: string): void
}) => Promise<R>): Promise<R> {
  const [needRefresh, setNeedRefresh] = Reference.tuple(true)

  const can_render = Boolean(
    process.stdout.isTTY &&
    typeof process.stdout.clearLine === 'function' &&
    typeof process.stdout.cursorTo === 'function'
  )

  const text_ref = Reference('')

  function fillString(input: string): string {
    const { columns } = process.stdout
    const out: string[] = []
    for (let i = 0; i < columns; ++i) {
      out.push(input[i])
    }
    return out.join('')
  }

  function render() {
    if (can_render && needRefresh()) {
      process.stdout.clearLine(-1)
      process.stdout.cursorTo(0)
      process.stdout.write(text_ref.get())
      setNeedRefresh(false)
    }
  }

  const interval_handler = setInterval(render, STATUS_RENDER_INTERVAL_MS)

  function updateStatus(new_text: string) {
    text_ref.mutate(fillString(new_text))
    setNeedRefresh(true)
  }

  function done(string: string) {
    process.stdout.write(`\n${string}`)
  }

  try {
    return (
      await task({ updateStatus, done })
    )
  } finally {
    clearInterval(interval_handler)
  }
}
