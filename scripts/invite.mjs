const [action = 'create', value = '168'] = process.argv.slice(2)
if (!['create', 'revoke'].includes(action) || !process.env.ADMIN_SECRET || !process.env.ROOM_API_URL) throw new Error('Set ADMIN_SECRET and ROOM_API_URL; usage: node scripts/invite.mjs create [hours] | revoke <id>')
const response = await fetch(`${process.env.ROOM_API_URL.replace(/\/$/, '')}/api/admin/${action === 'create' ? 'invites' : 'revoke'}`, {
  method: 'POST', headers: { Authorization: `Bearer ${process.env.ADMIN_SECRET}`, 'Content-Type': 'application/json' },
  body: JSON.stringify(action === 'create' ? { hours: Number(value) } : { id: value }),
})
const result = await response.json()
if (!response.ok) throw new Error(result.error)
if (result.token) {
  console.log(`Invite ID: ${result.id}\nExpires: ${new Date(result.expiresAt).toISOString()}`)
  console.log(`${process.env.ROOM_SITE_URL || 'http://localhost:3000'}/#invite=${result.token}`)
} else console.log('Revoked')
