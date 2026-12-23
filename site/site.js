const switcher = document.querySelector('.switcher')
const tabs = [...switcher.querySelectorAll('a')]
const panels = tabs.map((tab) => document.getElementById(tab.dataset.panel))

function select(index) {
  tabs.forEach((tab, position) => {
    const selected = index === position
    tab.tabIndex = selected ? 0 : -1
    tab.setAttribute('aria-selected', String(selected))
    panels[position].hidden = !selected
  })
}

switcher.setAttribute('role', 'tablist')
tabs.forEach((tab, index) => {
  tab.setAttribute('role', 'tab')
  tab.setAttribute('aria-controls', panels[index].id)
  panels[index].setAttribute('role', 'tabpanel')
  panels[index].setAttribute('aria-labelledby', tab.id)
  tab.addEventListener('click', (event) => {
    event.preventDefault()
    select(index)
  })
  tab.addEventListener('keydown', (event) => {
    const target = {
      ArrowLeft: (index + tabs.length - 1) % tabs.length,
      ArrowRight: (index + 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
      ' ': index,
    }[event.key]
    if (target === undefined) return
    event.preventDefault()
    select(target)
    tabs[target].focus()
  })
})
select(0)

const dialog = document.querySelector('dialog')
if (dialog.showModal) {
  const enlarge = document.querySelector('.expand')
  const detail = dialog.querySelector('.detail')
  function show(image) {
    const copy = image.cloneNode()
    copy.loading = 'eager'
    detail.replaceChildren(copy)
    dialog.showModal()
    detail.scrollTop = detail.scrollLeft = 0
  }
  for (const link of document.querySelectorAll('figure a, .phones a')) {
    link.addEventListener('click', (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      event.preventDefault()
      show(link.querySelector('img'))
    })
  }
  enlarge.hidden = false
  enlarge.addEventListener('click', () =>
    show(panels.find((panel) => !panel.hidden).querySelector('img')),
  )
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close()
  })
}

const copy = document.querySelector('.copy')
const label = copy.querySelector('span')
const code = document.querySelector('.terminal code')
let timer
copy.hidden = false
copy.addEventListener('click', async () => {
  clearTimeout(timer)
  try {
    await navigator.clipboard.writeText(code.textContent)
    label.textContent = 'Copied'
  } catch {
    window.getSelection().selectAllChildren(code)
    label.textContent = 'Copy manually'
  }
  timer = setTimeout(() => {
    label.textContent = 'Copy'
  }, 2500)
})
