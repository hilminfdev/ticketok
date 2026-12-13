const { Pool } = require('pg');
const { databaseUrl } = require('./config');

// Railway's private network does not use SSL. A public URL (for example from
// another host) usually does, so SSL is turned on only for non-internal hosts.
function sslFor(url) {
  try {
    const host = new URL(url).hostname;
    if (host.endsWith('.railway.internal') || host === 'localhost' || host === '127.0.0.1') return false;
    return { rejectUnauthorized: false };
  } catch {
    return false;
  }
}

const pool = new Pool({ connectionString: databaseUrl, ssl: sslFor(databaseUrl), max: 5 });

pool.on('error', (err) => console.error('[db] Pool error:', err.message));

const query = (text, params) => pool.query(text, params);

async function init() {
  await query(`
    CREATE TABLE IF NOT EXISTS guild_config (
      guild_id          TEXT PRIMARY KEY,
      category_id       TEXT,
      support_role_id   TEXT,
      log_channel_id    TEXT,
      vouch_channel_id  TEXT,
      ticket_counter    INTEGER NOT NULL DEFAULT 0,
      updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS tickets (
      id          SERIAL PRIMARY KEY,
      guild_id    TEXT NOT NULL,
      channel_id  TEXT UNIQUE,
      user_id     TEXT NOT NULL,
      number      INTEGER NOT NULL,
      reason      TEXT,
      status      TEXT NOT NULL DEFAULT 'open',
      claimed_by  TEXT,
      closed_by   TEXT,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      closed_at   TIMESTAMPTZ
    );
    CREATE UNIQUE INDEX IF NOT EXISTS tickets_one_open_per_user
      ON tickets (guild_id, user_id) WHERE status = 'open';

    CREATE TABLE IF NOT EXISTS vouches (
      id          SERIAL PRIMARY KEY,
      guild_id    TEXT NOT NULL,
      target_id   TEXT NOT NULL,
      author_id   TEXT NOT NULL,
      rating      SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
      message     TEXT NOT NULL,
      channel_id  TEXT,
      message_id  TEXT,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS vouches_target ON vouches (guild_id, target_id);

    -- Ticket form settings per server (see src/form.js).
    ALTER TABLE guild_config ADD COLUMN IF NOT EXISTS form_enabled BOOLEAN NOT NULL DEFAULT true;
    ALTER TABLE guild_config ADD COLUMN IF NOT EXISTS form_title TEXT;
    ALTER TABLE guild_config ADD COLUMN IF NOT EXISTS form_fields JSONB;

    -- Ticket and vouch options.
    ALTER TABLE guild_config ADD COLUMN IF NOT EXISTS require_claim BOOLEAN NOT NULL DEFAULT false;
    ALTER TABLE guild_config ADD COLUMN IF NOT EXISTS vouch_title TEXT;
    ALTER TABLE guild_config ADD COLUMN IF NOT EXISTS vouch_staff_label TEXT;
    ALTER TABLE guild_config ADD COLUMN IF NOT EXISTS vouch_customer_label TEXT;

    -- Form answers given when the ticket was opened: [{ id, label, value }].
    ALTER TABLE tickets ADD COLUMN IF NOT EXISTS answers JSONB;

    -- Each vouch belongs to one closed ticket, and a ticket can only be vouched once.
    ALTER TABLE vouches ADD COLUMN IF NOT EXISTS ticket_id INTEGER;
    CREATE UNIQUE INDEX IF NOT EXISTS vouches_one_per_ticket ON vouches (ticket_id) WHERE ticket_id IS NOT NULL;
  `);
}

// ---------- guild config ----------

async function getConfig(guildId) {
  const { rows } = await query('SELECT * FROM guild_config WHERE guild_id = $1', [guildId]);
  return rows[0] || null;
}

async function saveConfig(guildId, { categoryId, supportRoleId, logChannelId, vouchChannelId }) {
  const { rows } = await query(
    `INSERT INTO guild_config (guild_id, category_id, support_role_id, log_channel_id, vouch_channel_id)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (guild_id) DO UPDATE SET
       category_id = EXCLUDED.category_id,
       support_role_id = EXCLUDED.support_role_id,
       log_channel_id = EXCLUDED.log_channel_id,
       vouch_channel_id = COALESCE(EXCLUDED.vouch_channel_id, guild_config.vouch_channel_id),
       updated_at = now()
     RETURNING *`,
    [guildId, categoryId, supportRoleId, logChannelId, vouchChannelId],
  );
  return rows[0];
}

// Simple per-server options that can be changed one at a time.
const EDITABLE = ['vouch_channel_id', 'vouch_title', 'vouch_staff_label', 'vouch_customer_label', 'require_claim'];

async function updateConfig(guildId, changes) {
  const keys = Object.keys(changes).filter((k) => EDITABLE.includes(k) && changes[k] !== undefined);
  if (!keys.length) return getConfig(guildId);
  const sets = keys.map((k, i) => `${k} = $${i + 2}`);
  const { rows } = await query(
    `UPDATE guild_config SET ${sets.join(', ')}, updated_at = now() WHERE guild_id = $1 RETURNING *`,
    [guildId, ...keys.map((k) => changes[k])],
  );
  return rows[0] || null;
}

// Pass only the keys to change: enabled (boolean), title (string or null), fields (array or null).
async function updateForm(guildId, { enabled, title, fields }) {
  const sets = [];
  const params = [guildId];
  if (enabled !== undefined) { params.push(enabled); sets.push(`form_enabled = $${params.length}`); }
  if (title !== undefined) { params.push(title); sets.push(`form_title = $${params.length}`); }
  if (fields !== undefined) { params.push(fields === null ? null : JSON.stringify(fields)); sets.push(`form_fields = $${params.length}::jsonb`); }
  if (!sets.length) return getConfig(guildId);
  const { rows } = await query(
    `UPDATE guild_config SET ${sets.join(', ')}, updated_at = now() WHERE guild_id = $1 RETURNING *`,
    params,
  );
  return rows[0] || null;
}

async function deleteGuildData(guildId) {
  await query('DELETE FROM tickets WHERE guild_id = $1', [guildId]);
  await query('DELETE FROM vouches WHERE guild_id = $1', [guildId]);
  await query('DELETE FROM guild_config WHERE guild_id = $1', [guildId]);
}

// ---------- tickets ----------

async function getOpenTicketByUser(guildId, userId) {
  const { rows } = await query(
    "SELECT * FROM tickets WHERE guild_id = $1 AND user_id = $2 AND status = 'open'",
    [guildId, userId],
  );
  return rows[0] || null;
}

async function getTicketByChannel(channelId) {
  const { rows } = await query('SELECT * FROM tickets WHERE channel_id = $1', [channelId]);
  return rows[0] || null;
}

// Reserves a ticket number and an "open" row. Returns null if the user already has an open ticket.
async function createTicket(guildId, userId, reason, answers = null) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const counter = await client.query(
      'UPDATE guild_config SET ticket_counter = ticket_counter + 1 WHERE guild_id = $1 RETURNING ticket_counter',
      [guildId],
    );
    if (!counter.rows[0]) throw new Error('Server is not set up');
    const number = counter.rows[0].ticket_counter;
    const { rows } = await client.query(
      'INSERT INTO tickets (guild_id, user_id, number, reason, answers) VALUES ($1, $2, $3, $4, $5::jsonb) RETURNING *',
      [guildId, userId, number, reason, answers ? JSON.stringify(answers) : null],
    );
    await client.query('COMMIT');
    return rows[0];
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.code === '23505') return null; // unique violation: already has an open ticket
    throw err;
  } finally {
    client.release();
  }
}

async function setTicketChannel(ticketId, channelId) {
  await query('UPDATE tickets SET channel_id = $2 WHERE id = $1', [ticketId, channelId]);
}

async function deleteTicket(ticketId) {
  await query('DELETE FROM tickets WHERE id = $1', [ticketId]);
}

async function claimTicket(ticketId, userId) {
  const { rows } = await query(
    "UPDATE tickets SET claimed_by = $2 WHERE id = $1 AND claimed_by IS NULL AND status = 'open' RETURNING *",
    [ticketId, userId],
  );
  return rows[0] || null;
}

async function closeTicket(ticketId, userId) {
  const { rows } = await query(
    "UPDATE tickets SET status = 'closed', closed_by = $2, closed_at = now() WHERE id = $1 AND status = 'open' RETURNING *",
    [ticketId, userId],
  );
  return rows[0] || null;
}

// ---------- vouches ----------

async function getTicket(ticketId) {
  const { rows } = await query('SELECT * FROM tickets WHERE id = $1', [ticketId]);
  return rows[0] || null;
}

async function getVouchByTicket(ticketId) {
  const { rows } = await query('SELECT * FROM vouches WHERE ticket_id = $1', [ticketId]);
  return rows[0] || null;
}

// Returns null if this ticket already has a vouch.
async function addVouch(guildId, targetId, authorId, rating, message, ticketId) {
  try {
    const { rows } = await query(
      `INSERT INTO vouches (guild_id, target_id, author_id, rating, message, ticket_id)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [guildId, targetId, authorId, rating, message, ticketId],
    );
    return rows[0];
  } catch (err) {
    if (err.code === '23505') return null;
    throw err;
  }
}

async function setVouchMessage(vouchId, channelId, messageId) {
  await query('UPDATE vouches SET channel_id = $2, message_id = $3 WHERE id = $1', [vouchId, channelId, messageId]);
}

async function vouchStats(guildId, targetId) {
  const { rows } = await query(
    `SELECT COUNT(*)::int AS total, COALESCE(AVG(rating), 0)::float AS average
     FROM vouches WHERE guild_id = $1 AND target_id = $2`,
    [guildId, targetId],
  );
  return rows[0];
}

async function recentVouches(guildId, targetId, limit = 5) {
  const { rows } = await query(
    `SELECT * FROM vouches WHERE guild_id = $1 AND target_id = $2
     ORDER BY created_at DESC LIMIT $3`,
    [guildId, targetId, limit],
  );
  return rows;
}

async function topVouched(guildId, limit = 10) {
  const { rows } = await query(
    `SELECT target_id, COUNT(*)::int AS total, AVG(rating)::float AS average
     FROM vouches WHERE guild_id = $1
     GROUP BY target_id ORDER BY total DESC, average DESC LIMIT $2`,
    [guildId, limit],
  );
  return rows;
}

async function removeVouch(guildId, vouchId) {
  const { rows } = await query('DELETE FROM vouches WHERE guild_id = $1 AND id = $2 RETURNING *', [guildId, vouchId]);
  return rows[0] || null;
}

module.exports = {
  pool,
  query,
  init,
  getConfig,
  saveConfig,
  updateConfig,
  updateForm,
  deleteGuildData,
  getOpenTicketByUser,
  getTicketByChannel,
  createTicket,
  setTicketChannel,
  deleteTicket,
  claimTicket,
  closeTicket,
  getTicket,
  getVouchByTicket,
  addVouch,
  setVouchMessage,
  vouchStats,
  recentVouches,
  topVouched,
  removeVouch,
};
