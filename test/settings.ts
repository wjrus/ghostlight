import type { Page } from 'playwright-core'

export async function selectSettingsSection(page: Page, name: string) {
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true })
  await dialog.waitFor()
  const picker = dialog.getByRole('combobox', { name: 'Settings section', exact: true })
  if (await picker.isVisible()) await picker.selectOption({ label: name })
  else await dialog.getByRole('tab', { name, exact: true }).click()
}

export async function openSettingsSection(page: Page, name: string) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await selectSettingsSection(page, name)
}
