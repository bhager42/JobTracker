import { expect, test } from '@playwright/test'

import { ensureData } from './fixtures'

test.beforeAll(async ({ request }) => ensureData(request))

test('dragging a card with the mouse changes its status', async ({ page, request }) => {
  const created = await (
    await request.post('/api/applications', {
      headers: { 'X-Requested-With': 'jobtracker' },
      data: { company: 'Drag Me Inc', job_title: 'Engineer' },
    })
  ).json()
  await page.goto('/applications')
  await page.getByRole('radio', { name: 'Board view' }).click()
  const board = page.getByRole('region', { name: 'Application board' })
  const card = board.getByText('Drag Me Inc')
  const target = board.getByRole('region', { name: /^Recruiter Screen, / })

  // Grab the card body (not the handle) and move past dnd-kit's 6px threshold.
  const from = (await card.boundingBox())!
  const to = (await target.boundingBox())!
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(from.x + from.width / 2 + 12, from.y + 20, { steps: 4 })
  await page.mouse.move(to.x + to.width / 2, to.y + 80, { steps: 12 })
  await page.mouse.up()

  // Look in the toast: dnd-kit's screen-reader live region announces the same words.
  await expect(
    page.locator('[data-sonner-toast]', { hasText: 'Moved Drag Me Inc to Recruiter Screen' }),
  ).toBeVisible()
  const detail = await (await request.get(`/api/applications/${created.id}`)).json()
  expect(detail.status).toBe('screening')
  expect(detail.history.at(-1)).toMatchObject({ from_status: 'applied', to_status: 'screening' })
})

test.describe('phone width', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  for (const path of [
    '/',
    '/applications',
    '/applications/1',
    '/documents',
    '/metrics',
    '/settings',
  ]) {
    test(`${path} fits without sideways scrolling`, async ({ page }) => {
      await page.goto(path)
      await expect(page.locator('#main')).toBeVisible()
      await page.waitForLoadState('networkidle')
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      )
      expect(overflow).toBeLessThanOrEqual(0)
    })
  }
})

test('Undo after a board move leaves no trace in the history', async ({ page, request }) => {
  const created = await (
    await request.post('/api/applications', {
      headers: { 'X-Requested-With': 'jobtracker' },
      data: { company: 'Undo Co', job_title: 'Engineer', status: 'saved' },
    })
  ).json()
  const current = async () => (await request.get(`/api/applications/${created.id}`)).json()

  await page.goto('/applications')
  await page.getByRole('radio', { name: 'Board view' }).click()
  await page.getByRole('button', { name: 'Move Undo Co' }).click()
  await page.getByRole('menuitem', { name: 'Interviewing' }).click()
  await expect(page.getByText('Moved Undo Co to Interviewing')).toBeVisible()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()

  await expect.poll(async () => (await current()).status).toBe('saved')
  const undone = await current()
  expect(undone.history).toEqual(created.history)
  expect(undone.date_applied).toBeNull()
  await request.delete(`/api/applications/${created.id}`, {
    headers: { 'X-Requested-With': 'jobtracker' },
  })
})

test('Back and closing the tab ask before dropping unsaved edits', async ({ page, request }) => {
  const created = await (
    await request.post('/api/applications', {
      headers: { 'X-Requested-With': 'jobtracker' },
      data: { company: 'Half Edited Co', job_title: 'Engineer' },
    })
  ).json()
  await page.goto('/applications')
  await page.getByRole('link', { name: 'Half Edited Co' }).click()
  await page.getByLabel('Location').fill('Chicago')
  await page.goBack()
  const dialog = page.getByRole('alertdialog', { name: 'Leave without saving?' })
  await dialog.getByRole('button', { name: 'Keep editing' }).click()
  await expect(page.getByLabel('Location')).toHaveValue('Chicago')
  await expect(page).toHaveURL(`/applications/${created.id}`)

  // Closing the tab gets the browser's own prompt; dismissing it stays on the page.
  const prompt = page.waitForEvent('dialog')
  await page.close({ runBeforeUnload: true })
  const closing = await prompt
  expect(closing.type()).toBe('beforeunload')
  await closing.dismiss()

  await page.goBack()
  await dialog.getByRole('button', { name: 'Leave without saving' }).click()
  await expect(page).toHaveURL(/\/applications(\?|$)/)
  await request.delete(`/api/applications/${created.id}`, {
    headers: { 'X-Requested-With': 'jobtracker' },
  })
})
