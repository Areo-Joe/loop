import { createEffect, createSignal, For, onCleanup, Show } from 'solid-js'
import type { Settings } from './api'
import { Icon } from './icons'

type Order = Settings['sort']
const labels: Record<Order, string> = {
  gap: '间隔从大到小',
  similarity: '相似度从高到低',
  quality: '循环质量优先',
}
const orders = Object.keys(labels) as Order[]

export function SortMenu(props: { value: Order; onChange: (value: Order) => void }) {
  const [open, setOpen] = createSignal(false)
  const [hovered, setHovered] = createSignal(false)
  const [focused, setFocused] = createSignal(false)
  const [tapped, setTapped] = createSignal(false)
  const hint = () => hovered() || focused() || tapped()
  let root!: HTMLDivElement
  let trigger!: HTMLButtonElement
  let popup!: HTMLDivElement
  let tooltip!: HTMLSpanElement
  let leaveTimer: number | undefined
  const items: HTMLButtonElement[] = []

  function changeMenu(shown: boolean, keyboard = false) {
    clearTimeout(leaveTimer)
    setHovered(false)
    setFocused(shown && keyboard && props.value === 'quality')
    setTapped(false)
    popup.classList.toggle('keyboard', shown && keyboard)
    setOpen(shown)
  }

  function dismissOutside(e: Event) {
    const target = e.target as Element
    if (!root.contains(target)) {
      if (open() || hint()) changeMenu(false)
      return
    }
    // WebKit blurs the button before a second tap. Only a focus move to
    // another control should dismiss a hint opened by tapping.
    if (e.type === 'focusin' && !target.matches('.sort-info')) setTapped(false)
  }
  function escape(e: KeyboardEvent) {
    if (e.key !== 'Escape' || (!open() && !hint())) return
    changeMenu(false)
    if (root.contains(document.activeElement)) trigger.focus({ preventScroll: true })
  }

  function position() {
    if (!open() && !hint()) return
    const anchor = trigger.getBoundingClientRect()
    if (anchor.bottom <= 0 || anchor.top >= window.innerHeight) {
      changeMenu(false)
      return
    }
    const below = window.innerHeight - anchor.bottom
    const menuHeight = popup.offsetHeight
    const margin = 8
    // Use a stable layout while scrolling if a centered trigger would clip the menu.
    const cramped = open() && window.innerHeight < anchor.height + 2 * (menuHeight + margin)
    // Reserve room for a two-line hint without moving the menu on hover.
    const reserve = 80
    const above = !cramped && open() && below < menuHeight + reserve && anchor.top > below
    if (open()) {
      popup.style.right = cramped ? anchor.width + margin + 'px' : ''
      popup.style.maxWidth = cramped ? anchor.left - 2 * margin + 'px' : ''
      // In short landscape views keep all three targets on screen.
      const y = cramped
        ? Math.max(4, (window.innerHeight - menuHeight - reserve) / 2)
        : above ? anchor.top - margin - menuHeight : anchor.bottom + margin
      popup.style.top = y - anchor.top + 'px'
    }
    if (!hint()) return

    // A side menu and its hint share a column clear of the trigger.
    const panel = open() ? popup.getBoundingClientRect() : anchor
    const top = cramped ? panel.top : Math.min(panel.top, anchor.top)
    const bottom = cramped ? panel.bottom : Math.max(panel.bottom, anchor.bottom)
    const space = window.innerHeight - bottom
    const gap = 13
    tooltip.style.maxWidth = panel.right - margin + 'px'
    const height = tooltip.offsetHeight
    const fits = (above ? top : space) >= height + gap + 4
    const beside = open() && !fits && panel.left > tooltip.offsetWidth + gap
    const up = fits ? above : top > space
    tooltip.classList.toggle('beside', beside)
    tooltip.classList.toggle('above', !beside && up)
    let y = up ? top - gap - height : bottom + gap
    if (beside) {
      const row = items[orders.indexOf('quality')].getBoundingClientRect()
      y = row.top + (row.height - height) / 2
    } else if (open()) {
      const icon = popup.querySelector('.sort-info')!.getBoundingClientRect()
      tooltip.style.setProperty('--arrow-right', panel.right - icon.left - icon.width / 2 - 5 + 'px')
    }
    tooltip.style.right = anchor.right - (beside ? panel.left - gap : panel.right) + 'px'
    tooltip.style.top = Math.max(4, Math.min(y, window.innerHeight - height - 4)) - anchor.top + 'px'
  }

  document.addEventListener('pointerdown', dismissOutside)
  document.addEventListener('focusin', dismissOutside)
  document.addEventListener('keydown', escape)
  window.addEventListener('resize', position)
  window.addEventListener('scroll', position)
  onCleanup(() => {
    clearTimeout(leaveTimer)
    document.removeEventListener('pointerdown', dismissOutside)
    document.removeEventListener('focusin', dismissOutside)
    document.removeEventListener('keydown', escape)
    window.removeEventListener('resize', position)
    window.removeEventListener('scroll', position)
  })

  createEffect(() => [open(), hint()], position)
  createEffect(open, (shown) => {
    if (shown) items[orders.indexOf(props.value)].focus({ preventScroll: true })
  })

  function focusHint(e: FocusEvent & { currentTarget: HTMLButtonElement }) {
    if (e.currentTarget.matches(':focus-visible')) setFocused(true)
  }
  function enterHint(e: PointerEvent) {
    clearTimeout(leaveTimer)
    if (e.pointerType !== 'touch') setHovered(true)
  }
  function leaveHint(e: PointerEvent) {
    if (e.pointerType !== 'touch' && hovered()) {
      // Let the pointer cross the gap between the icon and its explanation.
      leaveTimer = window.setTimeout(() => setHovered(false), 180)
    }
  }
  function QualityInfo() {
    return (
      <button
        type="button"
        class="sort-info"
        aria-label="了解循环质量优先"
        aria-describedby="quality-tip"
        onPointerEnter={enterHint}
        onPointerLeave={leaveHint}
        onFocus={focusHint}
        onBlur={() => setFocused(false)}
        onClick={(e) => {
          const show = !hint()
          e.currentTarget.focus({ preventScroll: true })
          setFocused(false)
          setTapped(show)
        }}
      >
        <Icon name="info" size={16} />
      </button>
    )
  }

  function navigate(e: KeyboardEvent) {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
    e.preventDefault()
    if (!open()) {
      changeMenu(true, true)
      return
    }
    const current = items.indexOf(document.activeElement as HTMLButtonElement)
    const step = e.key === 'ArrowDown' ? 1 : -1
    const next = ((current < 0 ? items.length - 1 : current) + step + items.length) % items.length
    const item = e.key === 'Home' ? items[0] : e.key === 'End' ? items[items.length - 1] : items[next]
    // WebKit can omit :focus-visible on programmatic focus after a pointer click.
    popup.classList.add('keyboard')
    item.focus()
    setFocused(item.value === 'quality')
  }

  return (
    <div class="sort" ref={root} onKeyDown={navigate}>
      <button
        type="button"
        ref={trigger}
        class="sort-trigger"
        aria-label={'排序方式，' + labels[props.value]}
        aria-haspopup="menu"
        aria-expanded={open() ? 'true' : 'false'}
        aria-controls="sort-options"
        value={props.value}
        onClick={(e) => changeMenu(!open(), e.detail === 0)}
      >
        <Icon name="sort" size={16} />
        {labels[props.value]}
        <Icon name="down" size={15} />
      </button>
      <Show when={props.value === 'quality' && !open()}>
        <QualityInfo />
      </Show>
      <div class="sort-popup" ref={popup} hidden={!open()}>
        <div id="sort-options" role="menu" aria-label="候选片段排序">
          <For each={orders}>
            {(value) => (
              <button
                type="button"
                ref={(el) => {
                  items[orders.indexOf(value)] = el
                }}
                role="menuitemradio"
                tabindex={-1}
                aria-checked={props.value === value ? 'true' : 'false'}
                aria-describedby={value === 'quality' ? 'quality-tip' : undefined}
                onBlur={() => setFocused(false)}
                value={value}
                onClick={() => {
                  changeMenu(false)
                  trigger.focus({ preventScroll: true })
                  if (value !== props.value) props.onChange(value)
                }}
              >
                {labels[value]}
                <Show when={props.value === value}>
                  <Icon name="check" size={16} />
                </Show>
              </button>
            )}
          </For>
        </div>
        <QualityInfo />
      </div>
      <span
        ref={tooltip}
        id="quality-tip"
        role="tooltip"
        hidden={!hint()}
        onPointerEnter={enterHint}
        onPointerLeave={leaveHint}
      >
        优先推荐首尾动作连贯、速度接近的片段。
      </span>
    </div>
  )
}
