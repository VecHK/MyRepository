const TICK_NOISE_DURATION_S = 0.04
const TICK_HIGH_FREQUENCY_HZ = 2450
const TICK_LOW_FREQUENCY_HZ = 1750
const TICK_FILTER_Q = 1.8
const AUDIO_SILENCE_GAIN = 0.0001
const TICK_VOLUME_RATIO = 0.55
const TICK_ATTACK_DURATION_S = 0.0015
const TICK_RELEASE_DURATION_S = 0.03
const TICK_SOUND_DURATION_S = 0.04

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function resolveSpinnerAudioVolume(
  audioVolume: number = 0,
  mute: boolean = false,
): number {
  if (mute) {
    return 0
  }
  return clamp(audioVolume, 0, 1)
}

const tickNoiseBuffers = new WeakMap<AudioContext, AudioBuffer>()

function getTickNoise(context: AudioContext): AudioBuffer {
  const cached = tickNoiseBuffers.get(context)
  if (cached !== undefined) {
    return cached
  }

  const buffer = context.createBuffer(
    1,
    Math.ceil(context.sampleRate * TICK_NOISE_DURATION_S),
    context.sampleRate,
  )
  const data = buffer.getChannelData(0)
  for (let index = 0; index < data.length; index += 1) {
    data[index] = Math.random() * 2 - 1
  }
  tickNoiseBuffers.set(context, buffer)
  return buffer
}

function playTick(context: AudioContext, volume: number, tick: boolean): void {
  const now = context.currentTime
  const source = context.createBufferSource()
  const filter = context.createBiquadFilter()
  const gain = context.createGain()

  source.buffer = getTickNoise(context)
  filter.type = 'bandpass'
  filter.frequency.setValueAtTime(
    tick ? TICK_HIGH_FREQUENCY_HZ : TICK_LOW_FREQUENCY_HZ,
    now,
  )
  filter.Q.value = TICK_FILTER_Q

  gain.gain.setValueAtTime(AUDIO_SILENCE_GAIN, now)
  gain.gain.linearRampToValueAtTime(
    Math.max(AUDIO_SILENCE_GAIN, volume * TICK_VOLUME_RATIO),
    now + TICK_ATTACK_DURATION_S,
  )
  gain.gain.exponentialRampToValueAtTime(
    AUDIO_SILENCE_GAIN,
    now + TICK_RELEASE_DURATION_S,
  )

  source.connect(filter)
  filter.connect(gain)
  gain.connect(context.destination)
  source.start(now)
  source.stop(now + TICK_SOUND_DURATION_S)
}

export type SpinnerAudioEventTarget = {
  addEventListener: (
    type: string,
    listener: () => void,
    options?: boolean,
  ) => void
  removeEventListener: (
    type: string,
    listener: () => void,
    options?: boolean,
  ) => void
}

export function createSpinnerAudioController({
  audioVolume = 0,
  mute = false,
  createAudioContext,
  eventTarget,
}: {
  audioVolume?: number
  mute?: boolean
  createAudioContext: () => AudioContext | null
  eventTarget: SpinnerAudioEventTarget
}) {
  const volume = resolveSpinnerAudioVolume(audioVolume, mute)
  let audioContext: AudioContext | null = null

  const getAudioContext = (): AudioContext | null => {
    if (volume <= 0) {
      return null
    }
    if (audioContext === null) {
      try {
        audioContext = createAudioContext()
      } catch {
        return null
      }
      if (audioContext === null) {
        return null
      }
    }
    if (audioContext.state === 'suspended') {
      void audioContext.resume().catch(() => undefined)
      return null
    }
    if (audioContext.state !== 'running') {
      return null
    }
    return audioContext
  }

  const resumeAudio = () => {
    if (audioContext !== null && audioContext.state === 'suspended') {
      void audioContext.resume().catch(() => undefined)
    }
  }

  if (volume > 0) {
    eventTarget.addEventListener('pointerdown', resumeAudio, true)
    eventTarget.addEventListener('keydown', resumeAudio, true)
  }

  return {
    tick(isHighTick: boolean) {
      const context = getAudioContext()
      if (context === null) {
        return
      }
      try {
        playTick(context, volume, isHighTick)
      } catch {
        // 音频不可用时静默降级，不影响动画。
      }
    },
    dispose() {
      if (volume > 0) {
        eventTarget.removeEventListener('pointerdown', resumeAudio, true)
        eventTarget.removeEventListener('keydown', resumeAudio, true)
      }
      if (audioContext !== null && audioContext.state !== 'closed') {
        void audioContext.close().catch(() => undefined)
      }
    },
  }
}
