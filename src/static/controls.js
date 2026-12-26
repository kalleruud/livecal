import { h, iconButton } from './dom.js'
import { toggleItem } from './filters.js'
import { icon } from './icons.js'
import { openPicker } from './picker.js'

/** More choices than this do not fit side by side on a phone */
const MAX_SEGMENTS = 4

/**
 * Build the controls for a calendar's filters.
 * `getFilters` returns the current values. `onChange(name, value)` stores one.
 */
export function createControls({ params, color, getFilters, onChange }) {
  return params.map(param => {
    const context = { param, color, getFilters, onChange }
    switch (param.type) {
      case 'checkbox':
        return switchControl(context)
      case 'select':
        return param.options.length > MAX_SEGMENTS
          ? dropdownControl(context)
          : segmentedControl(context)
      case 'multi-select-dynamic':
        return param.options ? choiceControl(context) : pickerControl(context)
      default:
        return textControl(context)
    }
  })
}

function hint(param) {
  return param.description
    ? h('small', { id: `${param.name}-hint` }, param.description)
    : null
}

function describedBy(param) {
  return param.description ? `${param.name}-hint` : undefined
}

function group(param, ...content) {
  return h(
    'fieldset',
    { class: 'field', 'aria-describedby': describedBy(param) },
    h('legend', {}, param.label),
    ...content,
    hint(param)
  )
}

function textControl({ param, getFilters, onChange }) {
  const input = h('input', {
    id: param.name,
    class: 'input',
    placeholder: param.placeholder,
    autocomplete: 'off',
    'aria-describedby': describedBy(param),
    input: () => onChange(param.name, input.value.trim()),
  })
  input.value = getFilters()[param.name]
  return h(
    'div',
    { class: 'field' },
    h('label', { for: param.name }, param.label),
    input,
    hint(param)
  )
}

function dropdownControl({ param, getFilters, onChange }) {
  const select = h(
    'select',
    {
      id: param.name,
      class: 'input',
      'aria-describedby': describedBy(param),
      change: () => onChange(param.name, select.value),
    },
    ...param.options.map(({ value, label }) => h('option', { value }, label))
  )
  select.value = getFilters()[param.name]
  return h(
    'div',
    { class: 'field' },
    h('label', { for: param.name }, param.label),
    select,
    hint(param)
  )
}

function segmentedControl({ param, getFilters, onChange }) {
  const selected = getFilters()[param.name]
  return group(
    param,
    h(
      'div',
      { class: 'segments' },
      ...param.options.map(({ value, label }) =>
        h(
          'label',
          {},
          h('input', {
            type: 'radio',
            name: param.name,
            value,
            checked: value === selected,
            change: () => onChange(param.name, value),
          }),
          h('span', {}, label)
        )
      )
    )
  )
}

function switchControl({ param, getFilters, onChange }) {
  const input = h('input', {
    type: 'checkbox',
    role: 'switch',
    checked: getFilters()[param.name],
    'aria-describedby': describedBy(param),
    change: () => onChange(param.name, input.checked),
  })
  return h(
    'label',
    { class: 'field switch' },
    h('span', {}, param.label, hint(param)),
    input
  )
}

function choiceControl({ param, getFilters, onChange }) {
  const isSelected = option =>
    getFilters()[param.name].some(item => item.value === option.value)
  return group(
    param,
    h(
      'div',
      { class: 'chips' },
      ...param.options.map(option =>
        h(
          'label',
          { class: 'choice' },
          h('input', {
            type: 'checkbox',
            checked: isSelected(option),
            change: () =>
              onChange(
                param.name,
                toggleItem(getFilters()[param.name], option)
              ),
          }),
          h('span', {}, option.label)
        )
      )
    )
  )
}

function pickerControl({ param, color, getFilters, onChange }) {
  const addButton = iconButton('plus', `Add ${param.label.toLowerCase()}`, {
    'aria-haspopup': 'dialog',
    click: () =>
      openPicker({
        param,
        color,
        dependencyValue: getFilters()[param.dependsOn],
        getSelected: () => getFilters()[param.name],
        onToggle: toggle,
      }),
  })
  const chips = h('div', { class: 'chips' })

  function toggle(option) {
    onChange(param.name, toggleItem(getFilters()[param.name], option))
    show()
  }

  function show() {
    chips.replaceChildren(
      ...getFilters()[param.name].map(item =>
        h(
          'button',
          {
            type: 'button',
            class: 'chip',
            'aria-label': `Remove ${item.label}`,
            click: () => {
              toggle(item)
              addButton.focus()
            },
          },
          h('span', {}, item.label),
          icon('x')
        )
      ),
      addButton
    )
  }

  show()
  const field = group(param, chips)
  // Changing another filter can clear this one
  field.addEventListener('refresh', show)
  return field
}
