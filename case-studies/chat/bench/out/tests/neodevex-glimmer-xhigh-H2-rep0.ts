import { Hono } from '../../hono'
import { MESSAGE_MATCHER_IS_ALREADY_BUILT } from '../../router'

describe('SmartRouter (default Hono)', () => {
  it('uses RegExpRouter when only ordinary routes are registered', async () => {
    const app = new Hono()

    app.get('/', (c) => c.text('index'))
    app.get('/hello', (c) => c.text('hello'))
    app.get('/users/:id', (c) => c.text(`user ${c.req.param('id')}`))
    app.post('/users', (c) => c.text('created', 201))

    // The router is only chosen on the first match, so make a request first.
    const indexRes = await app.request('/')
    expect(indexRes.status).toBe(200)
    expect(await indexRes.text()).toBe('index')

    const userRes = await app.request('/users/42')
    expect(userRes.status).toBe(200)
    expect(await userRes.text()).toBe('user 42')

    const createdRes = await app.request('/users', { method: 'POST' })
    expect(createdRes.status).toBe(201)
    expect(await createdRes.text()).toBe('created')

    expect(app.router.name).toBe('SmartRouter + RegExpRouter')
  })

  it('falls back to TrieRouter for a route RegExpRouter cannot handle and still answers correctly', async () => {
    const app = new Hono()

    app.get('/hello', (c) => c.text('hello'))
    // Capturing group inside a param regex: RegExpRouter throws
    // UnsupportedPathError for this, TrieRouter handles it.
    app.get('/foo/:capture{ba(r|z)}', (c) => c.text(`capture ${c.req.param('capture')}`))

    const barRes = await app.request('/foo/bar')
    expect(barRes.status).toBe(200)
    expect(await barRes.text()).toBe('capture bar')

    const bazRes = await app.request('/foo/baz')
    expect(bazRes.status).toBe(200)
    expect(await bazRes.text()).toBe('capture baz')

    const helloRes = await app.request('/hello')
    expect(helloRes.status).toBe(200)
    expect(await helloRes.text()).toBe('hello')

    expect(app.router.name).toBe('SmartRouter + TrieRouter')
  })

  it('throws when adding a route after the first request has been handled', async () => {
    const app = new Hono()

    app.get('/hello', (c) => c.text('hello'))

    const res = await app.request('/hello')
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('hello')

    expect(() => {
      app.get('/late', (c) => c.text('late'))
    }).toThrowError(MESSAGE_MATCHER_IS_ALREADY_BUILT)
  })
})
