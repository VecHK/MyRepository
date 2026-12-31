/** Serialize async mutations for one key while keeping different keys independent. */
export class KeyedMutex {
  private tails = new Map<string, Promise<void>>()

  async run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve()
    let release!: () => void
    const done = new Promise<void>(resolve => { release = resolve })
    const chain = previous.then(() => done)
    this.tails.set(key, chain)
    await previous
    try {
      return await fn()
    } finally {
      release()
      queueMicrotask(() => {
        if (this.tails.get(key) === chain) this.tails.delete(key)
      })
    }
  }
}
