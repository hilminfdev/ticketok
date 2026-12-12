// Reads settings from environment variables (Railway Variables or a local .env file).

function required(name) {
  const value = process.env[name];
  if (!value) {
    console.error(`[config] Missing environment variable: ${name}`);
    process.exit(1);
  }
  return value;
}

module.exports = {
  token: required('DISCORD_TOKEN'),
  databaseUrl: required('DATABASE_URL'),
  // Your own Discord user ID. Only this user can run /backup and /restore.
  ownerId: process.env.OWNER_ID || null,
  // A private channel in your own server. Daily backups are posted here.
  backupChannelId: process.env.BACKUP_CHANNEL_ID || null,
  // Hour of the day (UTC, 0-23) when the daily backup runs. Default 20 = 03:00 WIB.
  backupHourUtc: Number.parseInt(process.env.BACKUP_HOUR_UTC ?? '20', 10),
  // Backups older than this are deleted from the backup channel.
  backupRetentionDays: Number.parseInt(process.env.BACKUP_RETENTION_DAYS ?? '30', 10),
  color: 0xffb547,
};
