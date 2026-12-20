import { Hono } from '../../hono'
import { MESSAGE_MATCHER_IS_ALREADY_BUILT } from '../../router'

describe('SmartRouter (default Hono app)', () => {
  it('uses RegExpRouter when only ordinary routes are registered', async () => {
    const app = new Hono()

    app.get('/', (c) => c.text('Hello Hono!'))
    app.get('/users', (c) => c.text('users'))
    app.get('/users/:id', (c) => c.text(`user:${c.req.param('id')}`))

    const res = await app.request('/users/123')
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('user:123')
    expect(app.router.name).toBe('SmartRouter + RegExpRouter')
  })

  it('falls back to TrieRouter for a route RegExpRouter cannot handle and still answers requests', async () => {
    const app = new Hono()

    app.get('/hello', (c) => c.text('Hello Hono!'))
    app.get('/foo/:capture{ba(r|z)}', (c) => c.text(`capture:${c.req.param('capture')}`))

    const barRes = await app.request('/foo/bar')
    expect(barRes.status).toBe(200)
    expect(await barRes.text()).toBe('capture:bar')
    expect(app.router.name).toBe('SmartRouter + TrieRouter')

    const bazRes = await app.request('/foo/baz')
    expect(bazRes.status).toBe(200)
    expect(await bazRes.text()).toBe('capture:baz')

    const helloRes = await app.request('/hello')
    expect(helloRes.status).toBe(200)
    expect(await helloRes.text()).toBe('Hello Hono!')
  })

  it('throws when a route is added after the first request has been handled', async () => {
    const app = new Hono()

    app.get('/hello', (c) => c.text('Hello Hono!'))

    const res = await app.request('/hello')
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('Hello Hono!')

    expect(() => {
      app.get('/late', (c) => c.text('late'))
    }).toThrowError(MESSAGE_MATCHER_IS_ALREADY_BUILT)
  })
})
