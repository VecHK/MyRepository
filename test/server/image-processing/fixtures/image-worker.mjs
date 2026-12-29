import fs from 'node:fs'

// Small protocol-compatible worker used to exercise parent-side supervision
// without depending on the TypeScript worker entry's real image work.
const log_path = process.env.TEST_IMAGE_WORKER_LOG

function log(message) {
  if (!log_path) return
  fs.appendFileSync(log_path, `${message} pid=${process.pid}\n`)
}

function send(message) {
  if (process.connected && process.send !== undefined) process.send(message)
}

let configured = null
let delaying_disconnect_exit = false

log('start')
if (process.env.TEST_IMAGE_WORKER_EXIT_BEFORE_READY === '1') {
  log('exit-before-ready')
  process.exit(19)
}

send({
  type: 'ready',
  pid: process.pid,
  uvThreadPoolSize: process.env.UV_THREADPOOL_SIZE ?? null,
})

function send_thumbnail_result(job_id, source_path) {
  send({
    type: 'job-result',
    jobId: job_id,
    ok: true,
    result: {
      kind: 'thumbnail',
      result: {
        data: Buffer.from(`thumbnail:${source_path}`),
        width: configured ?? -1,
        height: Number(process.env.UV_THREADPOOL_SIZE ?? -1),
      },
    },
  })
}

process.on('message', message => {
  if (message.type === 'configure') {
    configured = message.concurrency
    log(`configure:${configured}`)
    send({ type: 'configured', concurrency: configured })
    return
  }
  if (message.type === 'shutdown') {
    log('shutdown')
    process.exit(0)
  }
  if (message.type !== 'job') return

  const source_path = message.job.input.source_path
  if (source_path === 'crash') {
    log('crash')
    process.exit(17)
  }
  if (source_path === 'crash-once') {
    const marker = process.env.TEST_IMAGE_WORKER_CRASH_ONCE_FILE
    if (marker && !fs.existsSync(marker)) {
      fs.writeFileSync(marker, 'crashed')
      log('crash-once')
      process.exit(17)
    }
  }
  if (source_path === 'ordinary-error') {
    send({
      type: 'job-result',
      jobId: message.jobId,
      ok: false,
      message: 'fixture conversion failed',
    })
    return
  }
  if (source_path === 'hang') return
  if (source_path === 'disconnect-delayed') {
    send({ type: 'sharp-activity', active: 1 })
    delaying_disconnect_exit = true
    process.disconnect()
    setTimeout(() => process.exit(17), 150)
    return
  }
  if (source_path === 'activity') {
    send({ type: 'sharp-activity', active: 1 })
    send({ type: 'sharp-activity', active: 0 })
  }
  send_thumbnail_result(message.jobId, source_path)
})

process.on('disconnect', () => {
  if (!delaying_disconnect_exit) process.exit(0)
})
process.on('exit', () => log('exit'))
