import { describe, expect, it, vi } from 'vitest'
import {
  createSpinnerAudioController,
  resolveSpinnerAudioVolume,
} from 'web/components/Spinner/audio'

describe('Spinner mute and audio controller', () => {
  it('forces effective volume to 0 when mute is true regardless of audioVolume', () => {
    expect(resolveSpinnerAudioVolume(0.8, true)).toBe(0)
    expect(resolveSpinnerAudioVolume(1, true)).toBe(0)
    expect(resolveSpinnerAudioVolume(0.8, false)).toBe(0.8)
    expect(resolveSpinnerAudioVolume(2, false)).toBe(1)
    expect(resolveSpinnerAudioVolume(-0.5, false)).toBe(0)
  })

  it('never instantiates AudioContext or attaches listeners when mute is true even if audioVolume > 0', () => {
    const createAudioContext = vi.fn(() => null)
    const eventTarget = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }

    const controller = createSpinnerAudioController({
      audioVolume: 0.8,
      mute: true,
      createAudioContext,
      eventTarget,
    })

    controller.tick(true)
    controller.tick(false)
    controller.dispose()

    expect(createAudioContext).not.toHaveBeenCalled()
    expect(eventTarget.addEventListener).not.toHaveBeenCalled()
    expect(eventTarget.removeEventListener).not.toHaveBeenCalled()
  })

  it('attaches resume listeners and instantiates AudioContext when unmuted with audioVolume > 0', () => {
    const close = vi.fn(async () => undefined)
    const resume = vi.fn(async () => undefined)
    const fakeContext = {
      state: 'suspended',
      resume,
      close,
    } as unknown as AudioContext
    const createAudioContext = vi.fn(() => fakeContext)
    const eventTarget = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }

    const controller = createSpinnerAudioController({
      audioVolume: 0.8,
      mute: false,
      createAudioContext,
      eventTarget,
    })

    expect(eventTarget.addEventListener).toHaveBeenCalledTimes(2)
    controller.tick(true)
    expect(createAudioContext).toHaveBeenCalledOnce()
    expect(resume).toHaveBeenCalledOnce()

    controller.dispose()
    expect(eventTarget.removeEventListener).toHaveBeenCalledTimes(2)
    expect(close).toHaveBeenCalledOnce()
  })
})
