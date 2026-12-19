import { Children, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown } from 'lucide-react'

function readOptions(children, group = '', disabled = false) {
  return Children.toArray(children).flatMap(child => {
    const props = child.props
    if (child.type === 'optgroup') return readOptions(props.children, props.label, disabled || props.disabled)
    const label = Children.toArray(props.children).join('')
    const value = String(props.value ?? label)
    return [{ group, value, label, disabled: Boolean(disabled || props.disabled),
      search: [label, value, props['data-search'], group].join(' ').toLowerCase() }]
  })
}

function Menu({ trigger, id, options, value, close, choose, renderAction }) {
  const panel = useRef(null)
  const [query, setQuery] = useState('')
  const [highlight, setHighlight] = useState(value)
  const filtered = options.filter(option => option.search.includes(query.trim().toLowerCase()))
  const enabled = filtered.filter(option => !option.disabled)
  const current = enabled.find(option => option.value === highlight) || enabled[0]
  const currentId = current ? id + '-' + filtered.indexOf(current) : undefined

  useLayoutEffect(() => {
    const anchor = trigger.current
    const menu = panel.current
    const viewport = window.visualViewport
    const position = () => {
      const box = anchor.getBoundingClientRect()
      const top = viewport?.offsetTop || 0
      const bottom = top + (viewport?.height || innerHeight)
      const width = Math.min(Math.max(box.width, 260), innerWidth - 20)
      const above = box.top - top
      const below = bottom - box.bottom
      const flip = below < 290 && above > below
      const height = Math.min(360, Math.max(160, (flip ? above : below) - 14), bottom - top - 20)
      Object.assign(menu.style, {
        width: width + 'px', maxHeight: height + 'px',
        left: Math.max(10, Math.min(box.left, innerWidth - width - 10)) + 'px',
        top: (flip ? Math.min(bottom - 8, Math.max(top + height + 8, box.top - 5)) : Math.max(top + 8, Math.min(bottom - height - 8, box.bottom + 5))) + 'px',
        transform: flip ? 'translateY(-100%)' : '',
      })
    }
    const outside = event => {
      if (!menu.contains(event.target) && !anchor.contains(event.target)) close(false)
    }
    position()
    window.addEventListener('scroll', position, true)
    window.addEventListener('resize', position)
    viewport?.addEventListener('resize', position)
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside, true)
    return () => {
      window.removeEventListener('scroll', position, true)
      window.removeEventListener('resize', position)
      viewport?.removeEventListener('resize', position)
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside, true)
    }
  }, [trigger, close])

  useLayoutEffect(() => {
    if (currentId) document.getElementById(currentId)?.scrollIntoView({ block: 'nearest' })
  }, [currentId, query])

  function handleKey(event) {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') {
      event.stopPropagation()
      event.preventDefault()
      close()
    } else if (event.key === 'Tab') {
      const stops = [...panel.current.querySelectorAll('input:not(:disabled),button:not(:disabled)')]
      if (event.target === (event.shiftKey ? stops[0] : stops.at(-1))) close()
    } else if (event.target.getAttribute('role') === 'combobox') {
      if (event.key === 'Enter') {
        event.preventDefault()
        if (current) choose(current.value)
      } else if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
        event.preventDefault()
        if (!enabled.length) return
        const direction = event.key === 'ArrowDown' ? 1 : -1
        setHighlight(enabled[(enabled.indexOf(current) + direction + enabled.length) % enabled.length]?.value)
      }
    }
  }

  return createPortal(
    <div ref={panel} className="select-menu" onKeyDown={handleKey} onClick={event => event.stopPropagation()}>
      <input autoFocus role="combobox" aria-label="Search options" aria-expanded="true" aria-controls={id}
        aria-autocomplete="list" aria-activedescendant={currentId} placeholder="Search…" value={query}
        onChange={event => { setQuery(event.target.value); setHighlight(null) }} />
      <div id={id} role="listbox" aria-label="Options" className="select-options">
        {!filtered.length && <div role="status">No results found</div>}
        {filtered.map((option, index) => (
          <div key={option.value}>
            {option.group && option.group !== filtered[index - 1]?.group && <strong>{option.group}</strong>}
            <div id={id + '-' + index} role="option" aria-selected={value === option.value}
              aria-disabled={option.disabled} className={option === current ? 'highlight' : ''}
              onClick={() => !option.disabled && choose(option.value)}>{option.label}</div>
          </div>
        ))}
      </div>
      {renderAction?.({ query, choose, close })}
    </div>, document.body,
  )
}

export default function SearchableSelect({ value, onChange, children, className = '', renderAction, ...props }) {
  const trigger = useRef(null)
  const [open, setOpen] = useState(false)
  const id = useId()
  const options = readOptions(children)
  const selected = options.find(option => option.value === String(value)) || options[0]
  const close = (focus = true) => {
    setOpen(false)
    if (focus) trigger.current?.focus({ preventScroll: true })
  }
  const choose = next => {
    close()
    if (next !== String(value)) onChange({ target: { value: next, name: props.name } })
  }
  return (
    <div className={`select-wrap ${className}`}>
      <button type="button" ref={trigger} className="select-trigger" disabled={props.disabled}
        aria-label={props['aria-label']} aria-busy={props['aria-busy']} aria-haspopup="listbox" aria-expanded={open}
        aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}
        onKeyDown={event => {
          if (['ArrowUp', 'ArrowDown', 'Enter', ' '].includes(event.key)) {
            event.preventDefault()
            setOpen(true)
          }
        }}>{selected?.label || 'Select'}</button>
      <ChevronDown size={15} aria-hidden="true" />
      <select {...props} className="select-native" tabIndex={-1} aria-hidden="true"
        value={value} onChange={onChange} onInvalid={event => {
          event.preventDefault()
          trigger.current?.focus()
          setOpen(true)
        }}>{children}</select>
      {open && !props.disabled && <Menu {...{ trigger, id, options, close, choose, renderAction }} value={String(value)} />}
    </div>
  )
}
