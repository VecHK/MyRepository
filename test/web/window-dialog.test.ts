import { afterEach, describe, expect, it } from 'vitest'
import {
  WINDOW_DIALOG_VIEWPORT_MARGIN_PX,
  appAlert,
  appConfirm,
  appPrompt,
  clampDialogPosition,
  useWindowDialogStore,
} from 'web/components/WindowDialog/store'

afterEach(() => {
  useWindowDialogStore.getState().resetForTests()
})

describe('WindowDialog FIFO queue and promise resolution', () => {
  it('queues alert, confirm, and prompt in FIFO order and resolves each sequentially', async () => {
    const first = appAlert('第一条提示')
    const second = appConfirm('是否删除该项？', {
      title: '删除确认',
      confirmLabel: '删除',
      tone: 'danger',
    })
    const third = appPrompt('请输入新名称', {
      title: '重命名',
      defaultValue: '默认名称',
    })

    expect(useWindowDialogStore.getState().queue).toHaveLength(3)
    expect(useWindowDialogStore.getState().queue[0]).toMatchObject({
      kind: 'alert',
      title: '提示',
      message: '第一条提示',
      confirmLabel: '确定',
    })

    useWindowDialogStore.getState().confirmCurrent()
    await expect(first).resolves.toBeUndefined()

    expect(useWindowDialogStore.getState().queue).toHaveLength(2)
    expect(useWindowDialogStore.getState().queue[0]).toMatchObject({
      kind: 'confirm',
      title: '删除确认',
      message: '是否删除该项？',
      confirmLabel: '删除',
      cancelLabel: '取消',
      tone: 'danger',
    })

    useWindowDialogStore.getState().confirmCurrent()
    await expect(second).resolves.toBe(true)

    expect(useWindowDialogStore.getState().queue).toHaveLength(1)
    expect(useWindowDialogStore.getState().queue[0]).toMatchObject({
      kind: 'prompt',
      title: '重命名',
      message: '请输入新名称',
      defaultValue: '默认名称',
    })

    useWindowDialogStore.getState().confirmCurrent('新的查询')
    await expect(third).resolves.toBe('新的查询')
    expect(useWindowDialogStore.getState().queue).toHaveLength(0)
  })

  it('resolves cancel / Escape / close-button actions with expected return values', async () => {
    const alertPromise = appAlert('提醒内容')
    const confirmPromise = appConfirm('确认继续吗？')
    const promptPromise = appPrompt('输入名称', { defaultValue: '初始值' })

    useWindowDialogStore.getState().cancelCurrent()
    await expect(alertPromise).resolves.toBeUndefined()

    useWindowDialogStore.getState().cancelCurrent()
    await expect(confirmPromise).resolves.toBe(false)

    useWindowDialogStore.getState().cancelCurrent()
    await expect(promptPromise).resolves.toBeNull()
  })

  it('distinguishes empty-string submission from cancellation in appPrompt', async () => {
    const emptySubmit = appPrompt('请输入查询名称', { defaultValue: '旧值' })
    useWindowDialogStore.getState().confirmCurrent('')
    await expect(emptySubmit).resolves.toBe('')

    const defaultSubmit = appPrompt('请输入查询名称', { defaultValue: '预设值' })
    useWindowDialogStore.getState().confirmCurrent()
    await expect(defaultSubmit).resolves.toBe('预设值')
  })
})

describe('clampDialogPosition', () => {
  it('clamps dragged window coordinates within viewport margin bounds', () => {
    const rect = { width: 420, height: 200 }
    const viewport = { width: 1000, height: 700 }

    expect(clampDialogPosition(rect, viewport, -50, -20)).toEqual({
      left: WINDOW_DIALOG_VIEWPORT_MARGIN_PX,
      top: WINDOW_DIALOG_VIEWPORT_MARGIN_PX,
    })

    expect(clampDialogPosition(rect, viewport, 900, 650)).toEqual({
      left: 1000 - WINDOW_DIALOG_VIEWPORT_MARGIN_PX - 420,
      top: 700 - WINDOW_DIALOG_VIEWPORT_MARGIN_PX - 200,
    })

    expect(clampDialogPosition(rect, viewport, 280, 220)).toEqual({
      left: 280,
      top: 220,
    })
  })

  it('pins to margin when viewport is narrower than the dialog', () => {
    const rect = { width: 420, height: 300 }
    const tinyViewport = { width: 360, height: 260 }
    expect(clampDialogPosition(rect, tinyViewport, 100, 100)).toEqual({
      left: WINDOW_DIALOG_VIEWPORT_MARGIN_PX,
      top: WINDOW_DIALOG_VIEWPORT_MARGIN_PX,
    })
  })
})
