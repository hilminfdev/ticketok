const zlib = require('node:zlib');
const { AttachmentBuilder } = require('discord.js');
const db = require('./db');
const config = require('./config');

const TABLES = {
  guild_config: ['guild_id', 'category_id', 'support_role_id', 'log_channel_id', 'vouch_channel_id', 'ticket_counter', 'form_enabled', 'form_title', 'form_fields',
    'require_claim', 'vouch_title', 'vouch_staff_label', 'vouch_customer_label', 'updated_at'],
  tickets: ['id', 'guild_id', 'channel_id', 'user_id', 'number', 'reason', 'answers', 'status', 'claimed_by', 'closed_by', 'created_at', 'closed_at'],
  vouches: ['id', 'guild_id', 'target_id', 'author_id', 'rating', 'message', 'channel_id', 'message_id', 'ticket_id', 'created_at'],
};

async function exportData() {
  const data = { app: 'ticketok', version: 1, created_at: new Date().toISOString(), tables: {} };
  for (const [table, cols] of Object.entries(TABLES)) {
    const { rows } = await db.query(`SELECT ${cols.join(', ')} FROM ${table} ORDER BY 1`);
    data.tables[table] = rows;
  }
  return data;
}

function pack(data) {
  return zlib.gzipSync(Buffer.from(JSON.stringify(data)));
}

function unpack(buffer) {
  const text = buffer[0] === 0x1f && buffer[1] === 0x8b ? zlib.gunzipSync(buffer).toString('utf8') : buffer.toString('utf8');
  const data = JSON.parse(text);
  if (data.app !== 'ticketok' || !data.tables) throw new Error('This is not a Ticketok backup file.');
  return data;
}

// Replaces every table with the backup's rows, in one transaction.
async function importData(data) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('TRUNCATE guild_config, tickets, vouches RESTART IDENTITY');
    const counts = {};
    for (const [table, cols] of Object.entries(TABLES)) {
      const rows = data.tables[table] ?? [];
      for (const row of rows) {
        // Only columns present in the file, so older backups fall back to column defaults.
        const present = cols.filter((c) => row[c] !== undefined);
        // JSON columns must go in as text, or pg turns arrays into Postgres arrays.
        const values = present.map((c) => {
          const v = row[c];
          return v !== null && typeof v === 'object' ? JSON.stringify(v) : v;
        });
        const placeholders = present.map((_, i) => `$${i + 1}`).join(', ');
        await client.query(`INSERT INTO ${table} (${present.join(', ')}) VALUES (${placeholders})`, values);
      }
      counts[table] = rows.length;
    }
    // Keep SERIAL counters ahead of the restored IDs.
    for (const table of ['tickets', 'vouches']) {
      await client.query(`SELECT setval(pg_get_serial_sequence('${table}', 'id'), COALESCE((SELECT MAX(id) FROM ${table}), 0) + 1, false)`);
    }
    await client.query('COMMIT');
    return counts;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Sends the backup file to the owner by DM.
async function runBackup(client, reason = 'daily') {
  if (!config.ownerId) return null;
  const owner = await client.users.fetch(config.ownerId).catch(() => null);
  const channel = owner ? await owner.createDM().catch(() => null) : null;
  if (!channel) {
    console.error('[backup] Could not open a DM with OWNER_ID. Check the ID and that the bot shares a server with you.');
    return null;
  }

  const data = await exportData();
  const stamp = data.created_at.replace(/[:.]/g, '-').slice(0, 19);
  const file = new AttachmentBuilder(pack(data), { name: `ticketok-backup-${stamp}.json.gz` });
  const counts = Object.entries(data.tables).map(([t, rows]) => `${t}: ${rows.length}`).join(', ');
  try {
    await channel.send({ content: `Backup (${reason}) - ${counts}`, files: [file] });
  } catch (err) {
    console.error('[backup] Could not DM the backup. Allow DMs from server members in a server you share with the bot.', err.message);
    return null;
  }
  console.log(`[backup] Posted ${reason} backup (${counts})`);

  await pruneOldBackups(channel, client.user.id);
  return counts;
}

async function pruneOldBackups(channel, botId) {
  const cutoff = Date.now() - config.backupRetentionDays * 86_400_000;
  let before;
  for (let page = 0; page < 10; page += 1) {
    const batch = await channel.messages.fetch({ limit: 100, before }).catch(() => null);
    if (!batch?.size) break;
    for (const m of batch.values()) {
      if (m.author.id === botId && m.createdTimestamp < cutoff && m.attachments.size) {
        await m.delete().catch(() => {});
      }
    }
    before = batch.last().id;
    if (batch.size < 100) break;
  }
}

// Runs once a day at BACKUP_HOUR_UTC.
function scheduleDaily(client) {
  if (!config.ownerId) {
    console.warn('[backup] OWNER_ID not set: automatic backups are off.');
    return;
  }
  const next = () => {
    const now = new Date();
    const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), config.backupHourUtc, 0, 0));
    if (at <= now) at.setUTCDate(at.getUTCDate() + 1);
    return at.getTime() - now.getTime();
  };
  const loop = () => {
    setTimeout(async () => {
      try {
        await runBackup(client, 'daily');
      } catch (err) {
        console.error('[backup] Daily backup failed:', err);
      }
      loop();
    }, next());
  };
  loop();
  console.log(`[backup] Daily backup to the owner's DMs at ${String(config.backupHourUtc).padStart(2, '0')}:00 UTC.`);
}

module.exports = { exportData, importData, pack, unpack, runBackup, scheduleDaily };
