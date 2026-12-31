import {
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type MouseEvent as ReactMouseEvent,
} from 'react'

import Button, { type ButtonColorTheme } from '../../components/Button'
import FlatButton from '../../components/FlatButton'
import LayoutDialog, {
  type LayoutDialogActions,
  type LayoutDialogPoint,
  type LayoutDialogShowRule,
} from '../../components/LayoutDialog'
import { LedIndicator } from '../../components/LedIndicator/LedIndicator'
import MenuSelect from '../../components/Menu/MenuSelect'
import OperationWindow from '../../components/OperationWindow'
import SegmentLCDProgress from '../../components/SegmentLCDProgress'
import Spinner from '../../components/Spinner'
import TabularNumber from '../../components/TabularNumber'
import TextButton from '../../components/TextButton'
import { TicksSlider } from '../../components/TicksSlider/TicksSlider'
import { appAlert, appConfirm, appPrompt } from '../../components/WindowDialog'
import {
  COMPONENT_PLAYGROUND_NAMES,
  type ComponentPlaygroundId,
} from './registry'
import './index.scss'

export type { ComponentPlaygroundId }

type ComponentPlaygroundEntry = {
  id: ComponentPlaygroundId
  name: string
  short: string
  description: string
  showcase: ComponentType
}

type LiveThemeKey = 'primary' | 'danger' | 'warning' | 'normal' | 'leaf' | 'violet'

const LIVE_THEMES: ReadonlyArray<{
  value: LiveThemeKey
  label: string
  theme: ButtonColorTheme
}> = [
  { value: 'primary', label: 'primary', theme: 'primary' },
  { value: 'danger', label: 'danger', theme: 'danger' },
  { value: 'warning', label: 'warning', theme: 'warning' },
  { value: 'normal', label: 'normal', theme: 'normal' },
  {
    value: 'leaf',
    label: '自定义 · 叶绿',
    theme: {
      backgroundColor: 'hsl(148, 55%, 38%)',
      fontColor: 'hsl(0, 0%, 100%)',
    },
  },
  {
    value: 'violet',
    label: '自定义 · 紫',
    theme: {
      backgroundColor: 'hsl(268, 52%, 52%)',
      fontColor: 'hsl(0, 0%, 100%)',
    },
  },
]

const MENU_OPTIONS = [
  { value: 'alpha', label: '选项 A', description: '较长的说明文字用于检验菜单布局' },
  { value: 'beta', label: '选项 B' },
  { value: 'gamma', label: '选项 C' },
] as const

const SLIDER_TICKS = [-2, -1, 0, 1, 2] as const
const OPERATION_WINDOW_TICKS = [1, 2, 4, 8, 16] as const
const OPERATION_WINDOW_TOTAL_FILES = 37
type LayoutDialogDemoKind = 'rename' | 'delete' | 'auto-close' | 'custom' | 'absolute'
type LayoutDialogDemo = {
  id: number
  kind: LayoutDialogDemoKind
  mode: 'absolute' | 'fixed'
  point: LayoutDialogPoint
  value?: string
}
const LAYOUT_DIALOG_DEMO_NAMES: Record<LayoutDialogDemoKind, string> = {
  rename: '重命名确认',
  delete: '删除确认',
  'auto-close': '自动关闭',
  custom: '自定义操作',
  absolute: '绝对定位',
}
const HOVER_CURSORS = ['pointer', 'grab', 'help', 'crosshair'] as const
const LED_COLORS = ['green', 'red', 'blue', 'yellow', 'purple', 'amber'] as const
const TABULAR_NUMBER_DEMO_INTERVAL_MS = 100

function ButtonShowcase() {
  const [theme, setTheme] = useState<LiveThemeKey>('primary')
  const [show_shadow, setShowShadow] = useState(true)
  const [active, setActive] = useState(false)
  const [disabled, setDisabled] = useState(false)
  const [hover_cursor, setHoverCursor] = useState('pointer')
  const [preview_clicks, setPreviewClicks] = useState(0)
  const live_theme = LIVE_THEMES.find(option => option.value === theme) ?? LIVE_THEMES[0]!

  return (
    <div className="playground-card-grid">
      <div className="playground-card playground-card--wide">
        <h3>预设主题</h3>
        <p className="playground-card-note">
          primary / danger / warning 沿用参考按钮的 HSL 渐变与光照；normal 是浅色中性按钮。
        </p>
        <div className="playground-demo-surface playground-row">
          <Button color-theme="primary">主要操作</Button>
          <Button color-theme="danger">危险操作</Button>
          <Button color-theme="warning">警告操作</Button>
          <Button color-theme="normal">普通操作</Button>
        </div>
        <div className="playground-demo-surface playground-row">
          <Button color-theme="primary" showShadow={false}>主要操作 · 无阴影</Button>
          <Button color-theme="danger" showShadow={false}>危险操作 · 无阴影</Button>
          <Button color-theme="warning" showShadow={false}>警告操作 · 无阴影</Button>
          <Button color-theme="normal" showShadow={false}>普通操作 · 无阴影</Button>
        </div>
      </div>

      <div className="playground-card">
        <h3>自定义 HSL</h3>
        <p className="playground-card-note">
          自定义主题只接受 <code>hsl()</code>，渐变上端、边框与光照由组件推导。
        </p>
        <div className="playground-demo-surface playground-row">
          <Button
            color-theme={{
              backgroundColor: 'hsl(148, 55%, 38%)',
              fontColor: 'hsl(0, 0%, 100%)',
            }}
          >森林绿</Button>
          <Button
            color-theme={{
              backgroundColor: 'hsl(38, 82%, 52%)',
              fontColor: 'hsl(25, 35%, 16%)',
            }}
          >暖黄色</Button>
          <Button
            color-theme={{
              backgroundColor: 'hsl(262, 42%, 34%)',
              fontColor: 'hsl(45, 80%, 92%)',
            }}
          >深紫色</Button>
        </div>
      </div>

      <div className="playground-card">
        <h3>状态与指针</h3>
        <p className="playground-card-note">
          active 对应 tag-manager 的按下外观；禁用时半透明并使用拒绝指针。
        </p>
        <div className="playground-demo-surface playground-row">
          <Button color-theme="primary" active>按下状态</Button>
          <Button color-theme="danger" active showShadow={false}>按下 · 无阴影</Button>
          <Button color-theme="normal" disabled>禁用状态</Button>
          <Button color-theme="primary" disabled active>禁用且 active</Button>
        </div>
        <div className="playground-demo-surface playground-row">
          <Button color-theme="normal" hoverCursor="grab">grab</Button>
          <Button color-theme="normal" hoverCursor="help">help</Button>
          <Button color-theme="normal" hoverCursor="crosshair">crosshair</Button>
          <Button color-theme="normal" hoverCursor="grab" disabled>禁用时仍为拒绝指针</Button>
        </div>
      </div>

      <div className="playground-card playground-card--wide">
        <h3>交互预览</h3>
        <p className="playground-card-note">
          切换参数查看边缘情况；也可按住按钮观察原生 <code>:active</code>。
        </p>
        <div className="playground-live">
          <div className="playground-controls">
            <label className="playground-field">
              <span>color-theme</span>
              <select
                className="playground-select"
                value={theme}
                onChange={event => setTheme(event.target.value as LiveThemeKey)}
              >
                {LIVE_THEMES.map(option => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </label>
            <label className="playground-field">
              <span>hoverCursor</span>
              <select
                className="playground-select"
                value={hover_cursor}
                onChange={event => setHoverCursor(event.target.value)}
              >
                {HOVER_CURSORS.map(cursor => (
                  <option key={cursor} value={cursor}>{cursor}</option>
                ))}
              </select>
            </label>
            <label className="playground-check">
              <input
                type="checkbox"
                checked={show_shadow}
                onChange={event => setShowShadow(event.target.checked)}
              />
              showShadow
            </label>
            <label className="playground-check">
              <input
                type="checkbox"
                checked={active}
                onChange={event => setActive(event.target.checked)}
              />
              active
            </label>
            <label className="playground-check">
              <input
                type="checkbox"
                checked={disabled}
                onChange={event => setDisabled(event.target.checked)}
              />
              disabled
            </label>
          </div>
          <div className="playground-preview-stage">
            <Button
              color-theme={live_theme.theme}
              showShadow={show_shadow}
              active={active}
              disabled={disabled}
              hoverCursor={hover_cursor}
              onClick={() => setPreviewClicks(count => count + 1)}
            >
              点击预览 ({preview_clicks})
            </Button>
          </div>
        </div>
      </div>

      <div className="playground-card playground-card--wide">
        <h3>用法</h3>
        <pre className="playground-code"><code>{`<Button color-theme="primary" showShadow>保存</Button>
<Button color-theme="danger" showShadow={false} hoverCursor="pointer">删除</Button>
<Button color-theme="warning">警告</Button>
<Button
  color-theme={{ backgroundColor: 'hsl(148, 55%, 38%)', fontColor: 'hsl(0, 0%, 100%)' }}
  active={false}
  disabled={false}
>自定义</Button>`}</code></pre>
        <p className="playground-card-note">
          默认：<code>color-theme="normal"</code>、<code>showShadow</code>、<code>type="button"</code>、
          <code>hoverCursor="pointer"</code>。只接受 <code>hsl()</code>；非法颜色会抛出错误。
        </p>
      </div>
    </div>
  )
}

function FlatButtonShowcase() {
  return (
    <div className="playground-card-grid">
      <div className="playground-card playground-card--wide">
        <h3>预设主题</h3>
        <p className="playground-card-note">
          沿用 Button 的 color-theme，但使用纯色背景、无外阴影、无内高光，也没有 text-shadow。
        </p>
        <div className="playground-demo-surface playground-row">
          <FlatButton color-theme="primary">主要操作</FlatButton>
          <FlatButton color-theme="danger">危险操作</FlatButton>
          <FlatButton color-theme="warning">警告操作</FlatButton>
          <FlatButton color-theme="normal">普通操作</FlatButton>
        </div>
      </div>

      <div className="playground-card playground-card--wide">
        <h3>透明背景 + 边框</h3>
        <p className="playground-card-note">
          <code>variant="outline"</code> 时背景透明、保留边框；文字取主题字色与边框色中较深者，按下时填充边框色并切回主题字色。
        </p>
        <div className="playground-demo-surface playground-row">
          <FlatButton variant="outline" color-theme="primary">主要操作 · 描边</FlatButton>
          <FlatButton variant="outline" color-theme="danger">危险操作 · 描边</FlatButton>
          <FlatButton variant="outline" color-theme="warning">警告操作 · 描边</FlatButton>
          <FlatButton variant="outline" color-theme="normal">普通操作 · 描边</FlatButton>
        </div>
        <div className="playground-demo-surface playground-row">
          <FlatButton variant="outline" color-theme="primary" borderColor="hsl(220, 55%, 30%)">描边深色边框</FlatButton>
          <FlatButton variant="outline" color-theme="normal" borderColor="hsl(216, 70%, 45%)">描边蓝色边框</FlatButton>
          <FlatButton variant="outline" color-theme="primary" active>按下状态 · 描边</FlatButton>
          <FlatButton variant="outline" color-theme="normal" disabled>禁用状态 · 描边</FlatButton>
        </div>
      </div>

      <div className="playground-card playground-card--wide">
        <h3>borderColor 自定义</h3>
        <p className="playground-card-note">
          borderColor 覆盖由 color-theme 推导出的边框，也用作按下时的纯色背景；未传时使用主题边框色。
        </p>
        <div className="playground-demo-surface playground-row">
          <FlatButton color-theme="primary" borderColor="hsl(220, 55%, 30%)">深色边框</FlatButton>
          <FlatButton color-theme="normal" borderColor="hsl(216, 70%, 45%)">蓝色边框</FlatButton>
          <FlatButton color-theme="warning" borderColor="hsl(32, 82%, 30%)">警告深边框</FlatButton>
          <FlatButton
            color-theme={{ backgroundColor: 'hsl(148, 55%, 38%)', fontColor: 'hsl(0, 0%, 100%)' }}
            borderColor="hsl(148, 55%, 24%)"
          >森林绿</FlatButton>
        </div>
      </div>

      <div className="playground-card playground-card--wide">
        <h3>状态与指针</h3>
        <p className="playground-card-note">
          active 使用 borderColor 作为按下背景并下移 1px；禁用、hoverCursor 与 Button 一致。
        </p>
        <div className="playground-demo-surface playground-row">
          <FlatButton color-theme="primary" active>按下状态</FlatButton>
          <FlatButton color-theme="danger" active>危险按下</FlatButton>
          <FlatButton color-theme="warning" active>警告按下</FlatButton>
          <FlatButton color-theme="normal" disabled>禁用状态</FlatButton>
        </div>
        <div className="playground-demo-surface playground-row">
          <FlatButton color-theme="normal" hoverCursor="grab">grab</FlatButton>
          <FlatButton color-theme="normal" hoverCursor="help">help</FlatButton>
          <FlatButton color-theme="normal" hoverCursor="grab" disabled>禁用时仍为拒绝指针</FlatButton>
        </div>
      </div>

      <div className="playground-card playground-card--wide">
        <h3>用法</h3>
        <pre className="playground-code"><code>{`<FlatButton color-theme="primary" borderColor="hsl(220, 55%, 30%)">保存</FlatButton>
<FlatButton variant="outline" color-theme="primary">取消</FlatButton>
<FlatButton color-theme="warning">警告</FlatButton>`}</code></pre>
        <p className="playground-card-note">
          支持原生 button 属性、<code>ref</code>、<code>active</code>、<code>disabled</code> 与{' '}
          <code>hoverCursor</code>；<code>variant</code> 取 <code>solid</code> 或 <code>outline</code>，
          <code>borderColor</code> 只接受 <code>hsl()</code>。
        </p>
      </div>
    </div>
  )
}

function TextButtonShowcase() {
  const [clicks, setClicks] = useState(0)

  return (
    <div className="playground-card-grid">
      <div className="playground-card playground-card--wide">
        <h3>交互演示</h3>
        <p className="playground-card-note">
          无边框、无背景、无阴影；hover 显示下划线。点击时复制文字，以按钮中心为 transform-origin，
          非等比拉伸到按钮最长边并渐隐。颜色继承当前文字色，也可通过 style 或 className 指定。
        </p>
        <div className="playground-demo-surface playground-demo-row">
          <TextButton onClick={() => setClicks(count => count + 1)}>纯文字按钮</TextButton>
          <TextButton style={{ color: 'hsl(216, 68%, 42%)' }}>蓝色文字</TextButton>
          <TextButton style={{ color: 'hsl(2, 68%, 44%)' }}>危险文字</TextButton>
          <TextButton disabled>禁用状态</TextButton>
        </div>
        <p className="playground-result" role="status">点击次数：{clicks}（观察拉伸渐隐）</p>
      </div>

      <div className="playground-card playground-card--wide">
        <h3>用法</h3>
        <pre className="playground-code"><code>{`<TextButton onClick={save}>保存</TextButton>
<TextButton style={{ color: 'hsl(216, 68%, 42%)' }}>查看详情</TextButton>`}</code></pre>
        <p className="playground-card-note">
          支持原生 button 属性、<code>ref</code>、<code>disabled</code> 与 <code>hoverCursor</code>；
          迸发以按钮中心为 transform-origin；长边方向不放大，短边拉伸到最长边；点击动效遵循 <code>prefers-reduced-motion</code>。
        </p>
      </div>
    </div>
  )
}

function SpinnerShowcase() {
  return (
    <div className="playground-card-grid">
      <div className="playground-card playground-card--wide">
        <h3>加载指示</h3>
        <p className="playground-card-note">
          Spinner 支持尺寸、颜色、扫描速度和块数配置，不需要额外的样式覆盖。
        </p>
        <div className="playground-demo-surface playground-row playground-row--center">
          <Spinner size={24} />
          <Spinner size={40} highlightColor="hsl(220, 65%, 55%)" />
          <Spinner size={40} highlightColor="hsl(148, 55%, 40%)" decayColor="hsl(148, 45%, 88%)" />
          <Spinner size={32} sweepSpeed={1400} />
        </div>
      </div>
      <div className="playground-card">
        <h3>默认尺寸</h3>
        <p className="playground-card-note">不传参数时使用组件默认尺寸、颜色和速度。</p>
        <div className="playground-demo-surface playground-row playground-row--center">
          <Spinner />
        </div>
      </div>
      <div className="playground-card">
        <h3>自定义配色</h3>
        <p className="playground-card-note">highlightColor 与 decayColor 可分别控制高亮和衰减颜色。</p>
        <div className="playground-demo-surface playground-row playground-row--center">
          <Spinner size={40} highlightColor="hsl(38, 82%, 48%)" decayColor="hsl(38, 60%, 86%)" />
        </div>
      </div>
    </div>
  )
}

function TabularNumberShowcase() {
  const [demo_value, setDemoValue] = useState(1)

  useEffect(() => {
    const timer = window.setInterval(() => {
      setDemoValue(value => value + 1)
    }, TABULAR_NUMBER_DEMO_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [])

  return (
    <div className="playground-card-grid">
      <div className="playground-card playground-card--wide">
        <h3>自增演示</h3>
        <p className="playground-card-note">
          数值每 100 毫秒自增一次，三组示例使用同一个值。
        </p>
        <div className="playground-demo-surface playground-demo-lines">
          <div className="playground-demo-block">
            <p className="playground-demo-caption">如果不使用等宽字体，显示不断变化的数字的时候，会出现抖动的情况，如：</p>
            <p>这是一个自增演示字段，当前经过了<span className="playground-jitter-number">{demo_value}</span>毫秒。</p>
          </div>
          <div className="playground-demo-block">
            <p className="playground-demo-caption">使用了TabularNumber后将会是：</p>
            <p>这是一个自增演示字段，当前经过了<TabularNumber value={demo_value} />毫秒。</p>
          </div>
          <div className="playground-demo-block">
            <p className="playground-demo-caption">还支持padLeft和padChar：</p>
            <p>这是一个自增演示字段，当前经过了<TabularNumber value={demo_value} rule={{ scene: 'padleft', padLength: 4, padChar: '0' }} />毫秒。</p>
          </div>
        </div>
      </div>
      <div className="playground-card playground-card--wide">
        <h3>规则与效果</h3>
        <p className="playground-card-note">
          <code>rule</code> 决定显示规则，<code>effect</code> 选择等宽数字的实现方式，
          <code>slashedZero</code> 追加斜线零，<code>minWidth</code> 设置最小宽度，
          <code>innerAlign</code> 控制最小宽度内的对齐。
        </p>
        <div className="playground-demo-surface playground-demo-lines">
          <div className="playground-demo-block">
            <p className="playground-demo-caption">rule</p>
            <p>commas：<TabularNumber value={1234567} rule={{ scene: 'commas' }} /></p>
            <p>direct：<TabularNumber value={1234567} rule={{ scene: 'direct' }} /></p>
            <p>padleft：<TabularNumber value={40} rule={{ scene: 'padleft', padLength: 4, padChar: '0' }} /></p>
          </div>
          <div className="playground-demo-block">
            <p className="playground-demo-caption">effect</p>
            <p>use_css：<TabularNumber value={1234567890} effect="use_css" /></p>
            <p>use_font：<TabularNumber value={1234567890} effect="use_font" /></p>
          </div>
          <div className="playground-demo-block">
            <p className="playground-demo-caption">slashedZero</p>
            <p>默认：<TabularNumber value={1002003} rule={{ scene: 'direct' }} /></p>
            <p>slashedZero：<TabularNumber value={1002003} rule={{ scene: 'direct' }} slashedZero /></p>
          </div>
          <div className="playground-demo-block">
            <p className="playground-demo-caption">minWidth / innerAlign</p>
            <p>默认：<TabularNumber value={40} rule={{ scene: 'direct' }} />|</p>
            <p>minWidth="8ch"（center 默认）：<TabularNumber value={40} rule={{ scene: 'direct' }} minWidth="8ch" />|</p>
            <p>innerAlign="left"：<TabularNumber value={40} rule={{ scene: 'direct' }} minWidth="8ch" innerAlign="left" />|</p>
            <p>innerAlign="right"：<TabularNumber value={40} rule={{ scene: 'direct' }} minWidth="8ch" innerAlign="right" />|</p>
          </div>
        </div>
      </div>
      <div className="playground-card playground-card--wide">
        <h3>等宽数字</h3>
        <p className="playground-card-note">
          TabularNumber 使用等宽数字，数值变化或并排比较时保持列宽稳定。
        </p>
        <div className="playground-demo-surface playground-row">
          <span className="playground-number"><TabularNumber value={1234567} /></span>
          <span className="playground-number"><TabularNumber value={7654321} /></span>
          <span className="playground-number"><TabularNumber value={7} /></span>
        </div>
      </div>
    </div>
  )
}

function LedIndicatorShowcase() {
  const [led_pulse, setLedPulse] = useState(0)

  return (
    <div className="playground-card-grid">
      <div className="playground-card playground-card--wide">
        <h3>状态指示灯</h3>
        <p className="playground-card-note">常亮颜色示例，对应仓库中的状态指示灯。</p>
        <div className="playground-demo-surface playground-leds">
          {LED_COLORS.map(color => <LedIndicator key={color} color={color} label={color} />)}
        </div>
      </div>
      <div className="playground-card playground-card--wide">
        <h3>脉冲频闪</h3>
        <p className="playground-card-note">
          <code>mode="flicker"</code> 配合 <code>pulseTrigger</code> 触发一次频闪。
        </p>
        <div className="playground-demo-surface playground-demo-row">
          <LedIndicator color="green" mode="flicker" pulseTrigger={led_pulse} label="flicker / green" />
          <Button
            color-theme="normal"
            showShadow={false}
            onClick={() => setLedPulse(value => value + 1)}
          >触发频闪</Button>
        </div>
      </div>
    </div>
  )
}

function SegmentLCDProgressShowcase() {
  const [lcd_progress, setLcdProgress] = useState(42)

  return (
    <div className="playground-card-grid">
      <div className="playground-card playground-card--wide">
        <h3>液晶分段进度</h3>
        <p className="playground-card-note">带拟物金属边框的液晶分段进度，可调整高度和边框参数。</p>
        <div className="playground-demo-surface">
          <SegmentLCDProgress progress={lcd_progress} height={40} showFrame frameThickness={8} screenPadding={5} />
          <label className="playground-field playground-field--full">
            <span>progress：{lcd_progress}%</span>
            <input
              className="playground-range"
              type="range"
              min={0}
              max={100}
              value={lcd_progress}
              onChange={event => setLcdProgress(Number(event.target.value))}
            />
          </label>
        </div>
      </div>
    </div>
  )
}

function TicksSliderShowcase() {
  const [slider_value, setSliderValue] = useState(0)

  return (
    <div className="playground-card-grid">
      <div className="playground-card playground-card--wide">
        <h3>刻度滑块</h3>
        <p className="playground-card-note">可选择刻度的拟物滑块；左右方向键也可以切换刻度。</p>
        <div className="playground-demo-surface playground-row playground-row--center">
          <TicksSlider
            ticks={SLIDER_TICKS}
            value={slider_value}
            onChange={value => setSliderValue(value)}
            renderLabel={tick => (tick > 0 ? `+${tick}` : String(tick))}
            ariaLabel="示例刻度滑块"
          />
          <span>当前值：<TabularNumber value={slider_value} minWidth="2.5ch" /></span>
        </div>
      </div>
    </div>
  )
}

function MenuSelectShowcase() {
  const [menu_value, setMenuValue] = useState<'alpha' | 'beta' | 'gamma'>('alpha')

  return (
    <div className="playground-card-grid">
      <div className="playground-card playground-card--wide">
        <h3>下拉选择</h3>
        <p className="playground-card-note">支持键盘、菜单定位与局部说明的下拉选择。</p>
        <div className="playground-demo-surface playground-row">
          <MenuSelect
            label="示例菜单选项"
            value={menu_value}
            options={MENU_OPTIONS}
            onChange={value => setMenuValue(value)}
          />
          <span>当前值：{menu_value}</span>
        </div>
      </div>
    </div>
  )
}

function WindowDialogShowcase() {
  const [dialog_result, setDialogResult] = useState('尚未打开弹窗')

  return (
    <div className="playground-card-grid">
      <div className="playground-card playground-card--wide">
        <h3>模态窗口</h3>
        <p className="playground-card-note">
          通用弹窗通过全局层呈现；确认/取消按钮与 Button 共用同一套外观。
        </p>
        <div className="playground-demo-surface playground-row">
          <Button
            color-theme="primary"
            showShadow={false}
            onClick={() => {
              void appAlert('这是一个提示弹窗。', { title: '提示示例' })
                .then(() => setDialogResult('提示已关闭'))
            }}
          >提示</Button>
          <Button
            color-theme="danger"
            showShadow={false}
            onClick={() => {
              void appConfirm('此操作将删除示例对象，是否继续？', {
                title: '危险确认示例',
                tone: 'danger',
                confirmLabel: '删除',
              }).then(confirmed => setDialogResult(confirmed ? '已确认删除' : '已取消删除'))
            }}
          >危险确认</Button>
          <Button
            color-theme="normal"
            showShadow={false}
            onClick={() => {
              void appPrompt('输入一个示例值', {
                title: '输入示例',
                defaultValue: 'hello',
                placeholder: '输入文本',
              }).then(value => setDialogResult(value === null ? '已取消输入' : `输入结果：${value}`))
            }}
          >输入</Button>
        </div>
        <p className="playground-result" role="status">最近结果：{dialog_result}</p>
      </div>
    </div>
  )
}

function LayoutDialogShowcase() {
  const [dialogs, setDialogs] = useState<Array<LayoutDialogDemo>>([])
  const next_demo_id_ref = useRef(0)
  const [layout_result, setLayoutResult] = useState('尚未操作')

  function open_demo(
    kind: LayoutDialogDemoKind,
    mode: LayoutDialogDemo['mode'],
    event: ReactMouseEvent<HTMLButtonElement>,
  ) {
    const id = next_demo_id_ref.current + 1
    next_demo_id_ref.current = id
    setDialogs(current => [
      ...current,
      {
        id,
        kind,
        mode,
        point: { x: event.clientX, y: event.clientY },
        value: kind === 'rename' ? '示例名称' : undefined,
      },
    ])
  }

  function finish_demo(id: number, result: string) {
    setDialogs(current => current.filter(dialog => dialog.id !== id))
    setLayoutResult(result)
  }

  function handle_action(dialog: LayoutDialogDemo, action: 'yes' | 'no') {
    if (dialog.kind === 'rename') {
      finish_demo(dialog.id, action === 'yes'
        ? `重命名结果：${(dialog.value ?? '').trim() || '（未填写）'}`
        : '重命名已取消')
      return
    }
    if (dialog.kind === 'delete') {
      finish_demo(dialog.id, action === 'yes' ? '删除已确认' : '删除已取消')
      return
    }
    if (dialog.kind === 'absolute') {
      finish_demo(dialog.id, action === 'yes' ? 'absolute 已确认' : 'absolute 已取消')
      return
    }
    finish_demo(dialog.id, action === 'yes' ? '自定义操作已确认' : '自定义操作已取消')
  }

  function update_rename_value(id: number, value: string) {
    setDialogs(current => current.map(dialog => (
      dialog.id === id ? { ...dialog, value } : dialog
    )))
  }

  function render_dialog(dialog: LayoutDialogDemo) {
    const show_rule: LayoutDialogShowRule = {
      scene: dialog.kind === 'delete' ? 'show-on-no' : 'center-bottom',
    }
    const actions: LayoutDialogActions = dialog.kind === 'auto-close'
      ? { scene: 'auto-close' }
      : {
        scene: 'actions',
        position: dialog.kind === 'delete' ? 'bottom' : 'right',
        actions: dialog.kind === 'custom'
          ? [
            { type: 'yes' },
            {
              type: 'custom',
              node: (
                <Button
                  color-theme="normal"
                  showShadow={false}
                  onClick={() => finish_demo(dialog.id, '已选择稍后处理')}
                >稍后</Button>
              ),
            },
            { type: 'no' },
          ]
          : [{ type: 'yes' }, { type: 'no' }],
      }
    let content = (
      <p className="playground-layout-dialog-text">
        {dialog.kind === 'delete' && '删除这个示例对象？'}
        {dialog.kind === 'auto-close' && '操作已完成，即将自动关闭。'}
        {dialog.kind === 'custom' && '选择确认、取消或稍后处理。'}
        {dialog.kind === 'absolute' && 'absolute：相对最近的定位祖先。'}
      </p>
    )
    if (dialog.kind === 'rename') {
      content = (
        <input
          className="playground-layout-dialog-input"
          type="text"
          value={dialog.value ?? ''}
          aria-label="示例新标题"
          onChange={event => update_rename_value(dialog.id, event.currentTarget.value)}
        />
      )
    }

    return (
      <LayoutDialog
        key={dialog.id}
        mode={dialog.mode}
        showRule={show_rule}
        anchorPoint={dialog.point}
        actions={actions}
        onAction={dialog.kind === 'auto-close'
          ? undefined
          : action => handle_action(dialog, action)}
        onAutoClose={dialog.kind === 'auto-close'
          ? () => finish_demo(dialog.id, '自动关闭完成')
          : undefined}
        autoCloseDurationMs={dialog.kind === 'auto-close' ? 2600 : undefined}
        role="dialog"
        aria-label={`${LAYOUT_DIALOG_DEMO_NAMES[dialog.kind]}示例浮层`}
      >
        {content}
      </LayoutDialog>
    )
  }

  return (
    <>
      <div className="playground-card-grid">
        <div className="playground-card playground-card--wide">
          <h3>显示位置与操作栏</h3>
          <p className="playground-card-note">
            <code>showRule</code> 通过 <code>center-bottom</code> 与 <code>show-on-no</code>
            复用重命名确认、删除确认的显示位置；点击按钮时把 <code>anchorPoint</code>
            设为点击坐标。<code>actions</code> 控制操作栏、自定义节点与自动关闭环形动画，
            <code>position</code> 决定左右或上下布局，默认 <code>bottom</code>。内容统一包裹为
            body：bottom 布局 padding 为 14px 16px 8px，right 布局为 8px 16px。
            每次点击都会追加一个独立实例，不会替换已有浮层。
          </p>
          <div className="playground-layout-dialog-stage">
            <span className="playground-layout-dialog-stage-label">fixed：按点击位置显示</span>
            <div className="playground-layout-dialog-triggers">
              <Button
                color-theme="primary"
                showShadow={false}
                onClick={event => open_demo('rename', 'fixed', event)}
              >重命名 · center-bottom</Button>
              <Button
                color-theme="danger"
                showShadow={false}
                onClick={event => open_demo('delete', 'fixed', event)}
              >删除 · show-on-no</Button>
              <Button
                color-theme="normal"
                showShadow={false}
                onClick={event => open_demo('auto-close', 'fixed', event)}
              >自动关闭 · auto-close</Button>
              <Button
                color-theme="normal"
                showShadow={false}
                onClick={event => open_demo('custom', 'fixed', event)}
              >自定义 · custom</Button>
            </div>
          </div>
          <p className="playground-result" role="status">最近结果：{layout_result}</p>
        </div>
        <div className="playground-card playground-card--wide">
          <h3>局部容器内的 absolute</h3>
          <p className="playground-card-note">
            <code>mode="absolute"</code> 时，同样的 <code>showRule</code> 会相对最近的定位祖先定位。
            下方容器使用 <code>position: relative</code>。
          </p>
          <div className="playground-layout-dialog-stage playground-layout-dialog-stage--absolute">
            <span className="playground-layout-dialog-stage-label">position: relative 容器</span>
            <div className="playground-layout-dialog-triggers">
              <Button
                color-theme="primary"
                showShadow={false}
                onClick={event => open_demo('absolute', 'absolute', event)}
              >绝对定位 · absolute</Button>
            </div>
            {dialogs
              .filter(dialog => dialog.mode === 'absolute')
              .map(dialog => render_dialog(dialog))}
          </div>
        </div>
        <div className="playground-card playground-card--wide">
          <h3>actions 写法</h3>
          <pre className="playground-code"><code>{`<LayoutDialog
  mode="fixed"
  showRule={{ scene: 'center-bottom' }}
  anchorPoint={{ x: event.clientX, y: event.clientY }}
  actions={{ scene: 'actions', position: 'right', actions: [{ type: 'yes' }, { type: 'no' }] }}
  onAction={action => handleAction(action)}
>
  ...
</LayoutDialog>`}</code></pre>
        </div>
      </div>
      {dialogs
        .filter(dialog => dialog.mode === 'fixed')
        .map(dialog => render_dialog(dialog))}
    </>
  )
}

function OperationWindowShowcase() {
  const [open, setOpen] = useState(true)
  const [completed, setCompleted] = useState(3)
  const [concurrency, setConcurrency] = useState(4)
  const [default_label_concurrency, setDefaultLabelConcurrency] = useState(2)
  const [operation_result, setOperationResult] = useState('尚未操作')
  const percentage = Math.floor(
    completed / OPERATION_WINDOW_TOTAL_FILES * 100,
  )

  return (
    <div className="playground-card-grid">
      <div className="playground-card playground-card--wide">
        <h3>操作进度窗口</h3>
        <p className="playground-card-note">
          <code>title</code> 与 <code>titleRight</code> 支持 ReactNode，
          <code>percentage</code> 驱动液晶进度条；<code>concurrentActions.slider</code> 直接接收
          TicksSlider 属性。
        </p>
        <div className="playground-demo-surface playground-operation-window-preview">
          {open
            ? (
              <OperationWindow
                title="正在导出"
                titleRight={(
                  <>
                    <TabularNumber value={completed} />
                    {' / '}
                    <TabularNumber value={OPERATION_WINDOW_TOTAL_FILES} />
                    {' 个文件'}
                  </>
                )}
                percentage={percentage}
                onClose={() => {
                  setOpen(false)
                  setOperationResult('窗口已关闭')
                }}
                closeLabel="取消导出"
                progressLabel="导出进度"
                concurrentActions={{
                  label: '导出并发',
                  slider: {
                    ticks: OPERATION_WINDOW_TICKS,
                    value: concurrency,
                    onChange: setConcurrency,
                    ariaLabel: '导出并发',
                  },
                }}
              />
            )
            : (
              <div className="playground-operation-window-closed">
                <span>操作窗口已关闭。</span>
                <Button
                  color-theme="primary"
                  showShadow={false}
                  onClick={() => {
                    setOpen(true)
                    setCompleted(3)
                    setOperationResult('已重新打开')
                  }}
                >重新打开</Button>
              </div>
            )}
        </div>
        <div className="playground-row">
          <Button
            color-theme="primary"
            showShadow={false}
            disabled={!open || completed >= OPERATION_WINDOW_TOTAL_FILES}
            onClick={() => {
              setCompleted(value => Math.min(value + 1, OPERATION_WINDOW_TOTAL_FILES))
              setOperationResult('进度已推进')
            }}
          >推进一步</Button>
          <Button
            color-theme="normal"
            showShadow={false}
            disabled={!open}
            onClick={() => {
              setCompleted(3)
              setOperationResult('进度已重置')
            }}
          >重置进度</Button>
          <span>当前进度：{percentage}%</span>
        </div>
        <p className="playground-result" role="status">最近结果：{operation_result}</p>
      </div>
      <div className="playground-card playground-card--wide">
        <h3>并发区域</h3>
        <p className="playground-card-note">
          省略 <code>concurrentActions</code> 时只显示进度；传入 <code>slider</code> 但省略
          <code>label</code> 时使用默认文案“并发量”。
        </p>
        <div className="playground-demo-surface playground-operation-window-previews">
          <OperationWindow
            title="批量处理"
            titleRight="18 / 40"
            percentage={45}
          />
          <OperationWindow
            title="批量更新"
            titleRight="18 / 40"
            percentage={45}
            concurrentActions={{
              slider: {
                ticks: OPERATION_WINDOW_TICKS,
                value: default_label_concurrency,
                onChange: setDefaultLabelConcurrency,
                ariaLabel: '批量并发',
              },
            }}
          />
        </div>
        <pre className="playground-code"><code>{`<OperationWindow
  title="正在导出"
  titleRight={<><TabularNumber value={3} /> / <TabularNumber value={37} /> 个文件</>}
  percentage={8}
  concurrentActions={{ label: '导出并发', slider: { ticks, value, onChange } }}
/>`}</code></pre>
      </div>
    </div>
  )
}

const COMPONENT_PLAYGROUND_ENTRIES: readonly ComponentPlaygroundEntry[] = [
  {
    id: 'button',
    name: COMPONENT_PLAYGROUND_NAMES.button,
    short: '统一动作按钮',
    description: '统一动作按钮的预设主题、自定义 HSL、阴影、按下与禁用状态。',
    showcase: ButtonShowcase,
  },
  {
    id: 'flat-button',
    name: COMPONENT_PLAYGROUND_NAMES['flat-button'],
    short: '实心 / 描边按钮',
    description: '纯色或透明描边、无阴影、无 text-shadow，并使用 borderColor 控制边框。',
    showcase: FlatButtonShowcase,
  },
  {
    id: 'text-button',
    name: COMPONENT_PLAYGROUND_NAMES['text-button'],
    short: '文字按钮',
    description: '无框纯文字按钮，hover 下划线，点击时非等比拉伸并渐隐。',
    showcase: TextButtonShowcase,
  },
  {
    id: 'spinner',
    name: COMPONENT_PLAYGROUND_NAMES.spinner,
    short: '加载指示',
    description: '支持尺寸、配色、扫描速度和块数配置的加载指示。',
    showcase: SpinnerShowcase,
  },
  {
    id: 'tabular-number',
    name: COMPONENT_PLAYGROUND_NAMES['tabular-number'],
    short: '等宽数字',
    description: '等宽数字排版，避免数值变化或并排比较时左右跳动。',
    showcase: TabularNumberShowcase,
  },
  {
    id: 'led-indicator',
    name: COMPONENT_PLAYGROUND_NAMES['led-indicator'],
    short: '状态指示灯',
    description: '常亮与脉冲频闪的状态指示灯。',
    showcase: LedIndicatorShowcase,
  },
  {
    id: 'segment-lcd-progress',
    name: COMPONENT_PLAYGROUND_NAMES['segment-lcd-progress'],
    short: '液晶分段进度',
    description: '带金属边框和液晶分段效果的进度显示。',
    showcase: SegmentLCDProgressShowcase,
  },
  {
    id: 'ticks-slider',
    name: COMPONENT_PLAYGROUND_NAMES['ticks-slider'],
    short: '刻度滑块',
    description: '可按刻度选择的拟物滑块，支持方向键切换。',
    showcase: TicksSliderShowcase,
  },
  {
    id: 'menu-select',
    name: COMPONENT_PLAYGROUND_NAMES['menu-select'],
    short: '下拉选择',
    description: '支持键盘操作、菜单定位和说明文字的统一选择器。',
    showcase: MenuSelectShowcase,
  },
  {
    id: 'window-dialog',
    name: COMPONENT_PLAYGROUND_NAMES['window-dialog'],
    short: '全局模态窗',
    description: '可拖拽的全局模态窗队列，appAlert / appConfirm / appPrompt 共用此层。',
    showcase: WindowDialogShowcase,
  },
  {
    id: 'layout-dialog',
    name: COMPONENT_PLAYGROUND_NAMES['layout-dialog'],
    short: '布局浮层',
    description: '通过 showRule 对齐触发点，并用 actions 呈现操作栏或自动关闭环形动画的浮层。',
    showcase: LayoutDialogShowcase,
  },
  {
    id: 'operation-window',
    name: COMPONENT_PLAYGROUND_NAMES['operation-window'],
    short: '操作进度窗口',
    description: '标题、右侧信息、液晶进度条与可选并发滑块组成的操作窗口。',
    showcase: OperationWindowShowcase,
  },
]

export type ComponentPlaygroundViewProps = {
  initial_component?: ComponentPlaygroundId
  selected_component?: ComponentPlaygroundId
  on_select_component?: (component: ComponentPlaygroundId) => void
}

export function ComponentPlaygroundView({
  initial_component = 'button',
  selected_component,
  on_select_component,
}: ComponentPlaygroundViewProps) {
  const [local_selected, setLocalSelected] = useState<ComponentPlaygroundId>(initial_component)
  const selected = selected_component ?? local_selected
  const detail_ref = useRef<HTMLElement>(null)
  const entry = COMPONENT_PLAYGROUND_ENTRIES.find(item => item.id === selected)
    ?? COMPONENT_PLAYGROUND_ENTRIES[0]!
  const Showcase = entry.showcase

  useEffect(() => {
    if (detail_ref.current !== null) detail_ref.current.scrollTop = 0
  }, [selected])

  return (
    <main className="component-playground-view">
      <aside className="component-playground-list-area">
        <header className="component-playground-list-header">
          <span className="component-playground-eyebrow">npm run dev · 仅开发模式</span>
          <h1>组件展台</h1>
          <p>从组件列表选择要查看的组件展示页，地址栏会同步当前组件路径。</p>
        </header>
        <div className="component-playground-list-label">组件列表</div>
        <nav className="component-playground-list" aria-label="组件列表">
          {COMPONENT_PLAYGROUND_ENTRIES.map(item => (
            <button
              key={item.id}
              type="button"
              className={`component-playground-list-item${item.id === entry.id ? ' active' : ''}`}
              aria-current={item.id === entry.id ? 'true' : undefined}
              onClick={() => {
                setLocalSelected(item.id)
                on_select_component?.(item.id)
              }}
            >
              <span className="component-playground-list-name">{item.name}</span>
              <span className="component-playground-list-description">{item.short}</span>
            </button>
          ))}
        </nav>
      </aside>
      <section
        ref={detail_ref}
        className="component-playground-detail"
        aria-labelledby="component-playground-detail-title"
      >
        <div className="component-playground-detail-inner">
          <header className="component-playground-detail-header">
            <span className="component-playground-eyebrow">组件展示页</span>
            <h2 id="component-playground-detail-title">{entry.name}</h2>
            <p>{entry.description}</p>
          </header>
          <Showcase />
        </div>
      </section>
    </main>
  )
}

export default function ComponentPlayground(props: ComponentPlaygroundViewProps) {
  return <ComponentPlaygroundView {...props} />
}
