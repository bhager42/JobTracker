import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { makeApplication, page, renderApp } from '@/test/render-app'

describe('Applications page', () => {
  test('lists applications from the API', async () => {
    renderApp('/applications', {
      'GET /api/applications': () =>
        page([
          makeApplication({ company: 'Acme', status: 'interviewing' }),
          makeApplication({
            company: 'Globex',
            job_title: 'Data Engineer',
            status: 'rejected_after_interview',
            interview_rounds: 2,
          }),
        ]),
    })
    const table = await screen.findByRole('table')
    expect(within(table).getByRole('link', { name: 'Acme' })).toBeInTheDocument()
    expect(within(table).getByText('Data Engineer')).toBeInTheDocument()
    expect(within(table).getByText('Rejected (After Round 2)')).toBeInTheDocument()
    expect(screen.getByText('1–2 of 2')).toBeInTheDocument()
  })

  test('URL filters are sent to the API', async () => {
    const { api } = renderApp('/applications?status=%5B%22applied%22%5D&q=%22acme%22', {
      'GET /api/applications': () => page([makeApplication()]),
    })
    await screen.findByRole('table')
    const url = api.calls.find((c) => c.path === '/api/applications')!.req.url
    expect(url.searchParams.getAll('status')).toEqual(['applied'])
    expect(url.searchParams.get('q')).toBe('acme')
    expect(url.searchParams.get('sort')).toBe('-date_applied')
  })

  test('shows an empty state with an add button when there are no applications', async () => {
    renderApp('/applications', { 'GET /api/applications': () => page([]) })
    expect(await screen.findByText('No applications yet')).toBeInTheDocument()
  })

  test('quick add posts the form and sends the CSRF header', async () => {
    const user = userEvent.setup()
    const created = makeApplication({ company: 'Initech' })
    const { api } = renderApp('/applications', {
      'GET /api/applications': () => page([]),
      'POST /api/applications': () => Response.json(created, { status: 201 }),
    })
    await screen.findByText('No applications yet')
    await user.click(screen.getAllByRole('button', { name: 'New application' })[0]!)

    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Add application' }))
    expect(await within(dialog).findByText('Company is required')).toBeInTheDocument()

    await user.type(within(dialog).getByLabelText('Company'), 'Initech')
    await user.type(within(dialog).getByLabelText('Job title'), 'Engineer')
    await user.type(within(dialog).getByLabelText('Job posting URL'), 'https://initech.example/1')
    await user.click(within(dialog).getByRole('button', { name: 'Add application' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    const post = api.calls.find((c) => c.method === 'POST')!
    expect(post.req.body).toMatchObject({
      company: 'Initech',
      job_title: 'Engineer',
      job_url: 'https://initech.example/1',
      status: 'applied',
    })
    expect(post.req.headers.get('X-Requested-With')).toBe('jobtracker')
    expect(await screen.findByText('Added Initech')).toBeInTheDocument()
  })

  test('bulk delete asks for confirmation, then posts the selected ids', async () => {
    const user = userEvent.setup()
    const a = makeApplication({ company: 'Acme' })
    const b = makeApplication({ company: 'Globex' })
    const { api } = renderApp('/applications', {
      'GET /api/applications': () => page([a, b]),
      'POST /api/applications/bulk': () => Response.json({ affected: 2 }),
    })
    await screen.findByRole('table')
    await user.click(screen.getByRole('checkbox', { name: 'Select all on this page' }))
    const bar = screen.getByRole('region', { name: 'Bulk actions' })
    expect(within(bar).getByText('2 applications selected')).toBeInTheDocument()

    await user.click(within(bar).getByRole('button', { name: 'Delete' }))
    const confirm = await screen.findByRole('alertdialog')
    await user.click(within(confirm).getByRole('button', { name: 'Delete' }))

    await waitFor(() =>
      expect(api.calls.find((c) => c.path === '/api/applications/bulk')?.req.body).toEqual({
        action: 'delete',
        ids: [a.id, b.id],
      }),
    )
  })
})

describe('Application detail page', () => {
  test('shows details and the status timeline', async () => {
    const app = makeApplication({
      company: 'Acme',
      status: 'screening',
      notes: 'Talked to **Jane**',
      history: [
        {
          id: 1,
          from_status: null,
          to_status: 'applied',
          changed_at: '2026-03-10T15:00:00Z',
          source: 'user',
          note: null,
        },
        {
          id: 2,
          from_status: 'applied',
          to_status: 'screening',
          changed_at: '2026-03-12T15:00:00Z',
          source: 'user',
          note: 'Recruiter called',
        },
      ],
    })
    renderApp(`/applications/${app.id}`, { 'GET /api/applications/:id': () => Response.json(app) })

    expect(await screen.findByRole('heading', { name: 'Acme' })).toBeInTheDocument()
    const timeline = screen.getByRole('list', { name: 'Status history' })
    const entries = within(timeline).getAllByRole('listitem')
    expect(entries[0]).toHaveTextContent('Recruiter called')
    expect(entries[1]).toHaveTextContent('Created as Applied')
    // Notes render as markdown.
    expect(screen.getByText('Jane').tagName).toBe('STRONG')
  })

  test('changing status posts to the status endpoint with rounds and note', async () => {
    const user = userEvent.setup()
    const app = makeApplication({ status: 'applied' })
    const { api } = renderApp(`/applications/${app.id}`, {
      'GET /api/applications/:id': () => Response.json(app),
      'POST /api/applications/:id/status': ({ body }) =>
        Response.json({ ...app, ...(body as object) }),
    })
    await user.click(await screen.findByRole('button', { name: 'Change status' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('combobox', { name: 'Status' }))
    await user.click(await screen.findByRole('option', { name: 'Rejected (After Interview)' }))
    const rounds = within(dialog).getByLabelText('Interview rounds reached')
    await user.clear(rounds)
    await user.type(rounds, '2')
    await user.type(within(dialog).getByLabelText('Note'), 'Went with another candidate')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(api.calls.find((c) => c.method === 'POST')?.req.body).toEqual({
        status: 'rejected_after_interview',
        interview_rounds: 2,
        note: 'Went with another candidate',
      }),
    )
  })

  test('editing a field and saving sends a PATCH', async () => {
    const user = userEvent.setup()
    const app = makeApplication({ location: null })
    const { api } = renderApp(`/applications/${app.id}`, {
      'GET /api/applications/:id': () => Response.json(app),
      'PATCH /api/applications/:id': ({ body }) => Response.json({ ...app, ...(body as object) }),
    })
    await user.type(await screen.findByLabelText('Location'), 'Chicago, IL')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() =>
      expect(api.calls.find((c) => c.method === 'PATCH')?.req.body).toMatchObject({
        location: 'Chicago, IL',
        company: 'Acme',
      }),
    )
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument(),
    )
  })

  test('a missing application shows not found', async () => {
    renderApp('/applications/999', {})
    expect(await screen.findByText('Application not found')).toBeInTheDocument()
  })
})

test('the detail page saves a salary expectation', async () => {
  const user = userEvent.setup()
  const app = makeApplication({ salary_min: 120000, salary_max: 150000 })
  const { api } = renderApp(`/applications/${app.id}`, {
    'GET /api/applications/:id': () => Response.json(app),
    'PATCH /api/applications/:id': ({ body }) => Response.json({ ...app, ...(body as object) }),
  })
  expect(await screen.findByLabelText('Salary min')).toHaveValue('120,000')
  const expectation = screen.getByLabelText('Salary expectation')
  await user.type(expectation, '145000')
  expect(expectation).toHaveValue('145,000')
  await user.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() =>
    expect(api.calls.find((c) => c.method === 'PATCH')?.req.body).toMatchObject({
      salary_expectation: 145000,
      salary_min: 120000,
    }),
  )
})

test('unsaved edits stay with their application when jumping to another', async () => {
  const user = userEvent.setup()
  const acme = makeApplication({ company: 'Acme' })
  const globex = makeApplication({ company: 'Globex' })
  const { router } = renderApp(`/applications/${globex.id}`, {
    [`GET /api/applications/${acme.id}`]: () => Response.json(acme),
    [`GET /api/applications/${globex.id}`]: () => Response.json(globex),
  })
  const open = (id: number) =>
    act(() => router.navigate({ to: '/applications/$id', params: { id: String(id) } }))
  // Visit Globex first: a cached page shows straight away, without a loading state between.
  await screen.findByRole('heading', { name: 'Globex' })
  await open(acme.id)
  await screen.findByRole('heading', { name: 'Acme' })
  await user.type(screen.getByLabelText('Location'), 'Chicago, IL')
  // Not in act(): this waits for the answer below.
  void router.navigate({ to: '/applications/$id', params: { id: String(globex.id) } })
  await user.click(await screen.findByRole('button', { name: 'Leave without saving' }))
  await screen.findByRole('heading', { name: 'Globex' })
  expect(screen.getByLabelText('Location')).toHaveValue('')
  expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument()
})

test('quick add leaves the applied date empty for a saved job', async () => {
  const user = userEvent.setup()
  const { api } = renderApp('/applications', {
    'GET /api/applications': () => page([]),
    'GET /api/documents': () => Response.json([]),
    'POST /api/applications': () => Response.json(makeApplication(), { status: 201 }),
  })
  await screen.findByText('No applications yet')
  await user.click(screen.getAllByRole('button', { name: 'New application' })[0]!)
  const dialog = await screen.findByRole('dialog')
  const pick = async (status: string) => {
    await user.click(within(dialog).getByLabelText('Status'))
    await user.click(await screen.findByRole('option', { name: status }))
  }
  const date = within(dialog).getByLabelText('Date applied')
  const today = (date as HTMLInputElement).value
  expect(today).not.toBe('')
  await pick('Saved / Wishlist')
  expect(date).toHaveValue('')
  await pick('Applied')
  expect(date).toHaveValue(today)
  await pick('Saved / Wishlist')

  await user.type(within(dialog).getByLabelText('Company'), 'Initech')
  await user.type(within(dialog).getByLabelText('Job title'), 'Engineer')
  await user.click(within(dialog).getByRole('button', { name: 'Add application' }))
  await waitFor(() =>
    expect(api.calls.find((c) => c.method === 'POST')?.req.body).toMatchObject({
      status: 'saved',
      date_applied: null,
    }),
  )
})

test('a bulk status change keeps interview rounds unless a number is entered', async () => {
  const user = userEvent.setup()
  const apps = [1, 3].map((interview_rounds) =>
    makeApplication({ status: 'interviewing', interview_rounds }),
  )
  const { api } = renderApp('/applications', {
    'GET /api/applications': () => page(apps),
    'POST /api/applications/bulk': () => Response.json({ affected: 2 }),
  })
  await screen.findByRole('table')
  await user.click(screen.getByRole('checkbox', { name: 'Select all on this page' }))
  await user.click(screen.getByRole('button', { name: 'Change status' }))
  const dialog = await screen.findByRole('dialog')
  expect(within(dialog).getByLabelText('Interview rounds reached')).toHaveValue(null)
  await user.click(within(dialog).getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(api.calls.find((c) => c.method === 'POST')?.req.body).toMatchObject({
      payload: { status: 'interviewing', interview_rounds: null },
    }),
  )
})

test('the search box keeps a trailing space while the URL catches up', async () => {
  const user = userEvent.setup()
  const { router } = renderApp('/applications', {
    'GET /api/applications': () => page([makeApplication()]),
  })
  const search = await screen.findByRole('searchbox', { name: 'Search company, title, or notes' })
  await user.type(search, 'acme ')
  await waitFor(() => expect(router.state.location.search).toMatchObject({ q: 'acme' }))
  expect(search).toHaveValue('acme ')
  await user.type(search, 'corp')
  await waitFor(() => expect(router.state.location.search).toMatchObject({ q: 'acme corp' }))
  // It still follows changes made elsewhere.
  await act(() => router.navigate({ to: '/applications', search: {} }))
  await waitFor(() => expect(search).toHaveValue(''))
})

describe('leaving with unsaved edits', () => {
  const openDetail = async () => {
    const user = userEvent.setup()
    const app = makeApplication({ company: 'Acme' })
    const result = renderApp(`/applications/${app.id}`, {
      'GET /api/applications/:id': () => Response.json(app),
      'GET /api/applications': () => page([app]),
      'PATCH /api/applications/:id': ({ body }) => Response.json({ ...app, ...(body as object) }),
      'DELETE /api/applications/:id': () => new Response(null, { status: 204 }),
    })
    const location = await screen.findByLabelText('Location')
    const leave = () => user.click(screen.getAllByRole('link', { name: 'Applications' }).at(-1)!)
    const path = () => result.router.state.location.pathname
    return { user, app, location, leave, path }
  }

  test('asks first, and keeps the edits if you stay', async () => {
    const { user, app, location, leave, path } = await openDetail()
    await user.type(location, 'Chicago')
    await leave()
    const dialog = await screen.findByRole('alertdialog', { name: 'Leave without saving?' })
    await user.click(within(dialog).getByRole('button', { name: 'Keep editing' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(path()).toBe(`/applications/${app.id}`)
    expect(location).toHaveValue('Chicago')

    await leave()
    await user.click(await screen.findByRole('button', { name: 'Leave without saving' }))
    await waitFor(() => expect(path()).toBe('/applications'))
  })

  test('does not ask when deleting', async () => {
    const { user, location, path } = await openDetail()
    await user.type(location, 'Chicago')
    await user.click(screen.getByRole('button', { name: 'Delete application' }))
    await user.click(await screen.findByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(path()).toBe('/applications'))
    expect(screen.queryByText('Leave without saving?')).not.toBeInTheDocument()
  })

  test('leaves straight away once saved', async () => {
    const { user, location, leave, path } = await openDetail()
    await user.type(location, 'Chicago')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument(),
    )
    await leave()
    await waitFor(() => expect(path()).toBe('/applications'))
  })
})
