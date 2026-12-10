// A failed query must throw. Keystone 6.5 catches every Prisma error and returns it as a
// value, and its catch runs after any app-level $extends, so the client is wrapped instead
// (features/keystone/lib/keystonePrismaErrors.ts). Without this a transaction carries on
// past a failed statement and callers treat the error as a row.
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { getTestContext, skipReason, root } = require('./support/db.cjs')

const skip = skipReason()
let ctx
test.after(async () => { if (ctx) await ctx.disconnect() })

test('a query against a database that cannot be reached throws', async () => {
  const saved = { url: process.env.DATABASE_URL, secret: process.env.SESSION_SECRET, error: console.error }
  const url = 'postgresql://nobody:nothing@127.0.0.1:1/none?connect_timeout=2'
  process.env.DATABASE_URL = url
  process.env.SESSION_SECRET ||= 'x'.repeat(40)
  console.error = () => {}
  require('tsx/cjs/api').register()
  const { getContext } = require('@keystone-6/core/context')
  const config = require(path.join(root, 'features/keystone/index.ts')).default
  const sudo = getContext({ ...config, db: { ...config.db, url } }, require(path.join(root, 'node_modules/.prisma/client'))).sudo()
  try {
    await assert.rejects(() => sudo.prisma.saleEvent.findMany({ take: 1 }))
    await assert.rejects(() => sudo.prisma.$queryRawUnsafe('SELECT 1'))
  } finally {
    console.error = saved.error
    if (saved.url === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = saved.url
    if (saved.secret === undefined) delete process.env.SESSION_SECRET
  }
})

test('a failed statement inside a transaction throws and nothing after it commits', { skip }, async () => {
  ctx = await getTestContext()
  const quiet = console.error
  console.error = () => {}
  const type = `prisma-errors-${Date.now()}`
  try {
    await assert.rejects(() => ctx.prisma.$transaction(async (tx) => {
      await tx.$queryRawUnsafe('SELECT 1/0')
      await tx.auditEvent.create({ data: { action: type, entityType: 'Test', entityId: '1' } })
    }))
    assert.equal(await ctx.prisma.auditEvent.count({ where: { action: type } }), 0)
    // A unique conflict keeps its code, which webhook replay and idempotency checks read.
    const name = `${type}-role`
    const role = await ctx.prisma.role.create({ data: { name } })
    try {
      await assert.rejects(() => ctx.prisma.role.create({ data: { id: role.id, name } }), (error) => error.code === 'P2002')
    } finally {
      await ctx.prisma.role.delete({ where: { id: role.id } })
    }
  } finally {
    console.error = quiet
  }
})
