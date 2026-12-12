const { PermissionFlagsBits: P } = require('discord.js');
const db = require('../db');
const { embed, reply, stars, missingPerms } = require('../util');

const COOLDOWN_HOURS = 24;

async function vouch(interaction) {
  const target = interaction.options.getUser('user', true);
  const rating = interaction.options.getInteger('rating', true);
  const message = interaction.options.getString('message', true).trim();

  if (target.id === interaction.user.id) return reply(interaction, 'You cannot vouch for yourself.');
  if (target.bot) return reply(interaction, 'You cannot vouch for a bot.');

  const config = await db.getConfig(interaction.guildId);
  if (!config?.vouch_channel_id) return reply(interaction, 'Vouches are not set up here. An admin can add a vouch channel with /setup.');

  const channel = await interaction.guild.channels.fetch(config.vouch_channel_id).catch(() => null);
  if (!channel) return reply(interaction, 'The vouch channel no longer exists. Ask an admin to run /setup again.');
  const missing = missingPerms(channel, interaction.guild.members.me, [
    [P.ViewChannel, 'View Channel'], [P.SendMessages, 'Send Messages'], [P.EmbedLinks, 'Embed Links'],
  ]);
  if (missing.length) return reply(interaction, `I cannot post in ${channel} (missing: ${missing.join(', ')}).`);

  const last = await db.lastVouch(interaction.guildId, interaction.user.id, target.id);
  if (last) {
    const hoursAgo = (Date.now() - new Date(last.created_at).getTime()) / 3_600_000;
    if (hoursAgo < COOLDOWN_HOURS) {
      const next = Math.floor(new Date(last.created_at).getTime() / 1000) + COOLDOWN_HOURS * 3600;
      return reply(interaction, `You already vouched for ${target} recently. You can vouch again <t:${next}:R>.`);
    }
  }

  const saved = await db.addVouch(interaction.guildId, target.id, interaction.user.id, rating, message);
  const stats = await db.vouchStats(interaction.guildId, target.id);

  const card = embed(message)
    .setAuthor({ name: `Vouch for ${target.username}`, iconURL: target.displayAvatarURL() })
    .addFields(
      { name: 'Rating', value: `${stars(rating)}  (${rating}/5)`, inline: true },
      { name: 'From', value: `${interaction.user}`, inline: true },
      { name: 'For', value: `${target}`, inline: true },
    )
    .setFooter({ text: `Vouch ID ${saved.id}  |  ${target.username} now has ${stats.total} vouch${stats.total === 1 ? '' : 'es'}` })
    .setTimestamp();

  const posted = await channel.send({ embeds: [card], allowedMentions: { parse: [] } });
  await db.setVouchMessage(saved.id, channel.id, posted.id);

  return reply(interaction, `Thanks, your vouch was posted in ${channel}.`);
}

async function vouches(interaction) {
  const target = interaction.options.getUser('user') ?? interaction.user;
  const stats = await db.vouchStats(interaction.guildId, target.id);
  if (stats.total === 0) return reply(interaction, `${target} has no vouches yet.`);

  const recent = await db.recentVouches(interaction.guildId, target.id, 5);
  const lines = recent.map((v) => {
    const text = v.message.length > 120 ? `${v.message.slice(0, 117)}...` : v.message;
    return `${stars(v.rating)}  <@${v.author_id}>  <t:${Math.floor(new Date(v.created_at).getTime() / 1000)}:d>\n${text}`;
  });

  const card = embed(lines.join('\n\n'))
    .setAuthor({ name: `${target.username}'s vouches`, iconURL: target.displayAvatarURL() })
    .addFields(
      { name: 'Total', value: String(stats.total), inline: true },
      { name: 'Average', value: `${stats.average.toFixed(1)} / 5`, inline: true },
    )
    .setFooter({ text: 'Latest 5 shown' });

  return interaction.reply({ embeds: [card], allowedMentions: { parse: [] } });
}

async function top(interaction) {
  const rows = await db.topVouched(interaction.guildId, 10);
  if (!rows.length) return reply(interaction, 'No vouches in this server yet.');
  const lines = rows.map((r, i) => `**${i + 1}.** <@${r.target_id}>  ${r.total} vouch${r.total === 1 ? '' : 'es'}  (avg ${r.average.toFixed(1)})`);
  return interaction.reply({ embeds: [embed(lines.join('\n'), 'Most vouched')], allowedMentions: { parse: [] } });
}

async function remove(interaction) {
  const id = interaction.options.getInteger('id', true);
  const removed = await db.removeVouch(interaction.guildId, id);
  if (!removed) return reply(interaction, `No vouch with ID ${id} in this server.`);

  if (removed.channel_id && removed.message_id) {
    const channel = await interaction.guild.channels.fetch(removed.channel_id).catch(() => null);
    await channel?.messages.delete(removed.message_id).catch(() => {});
  }
  return reply(interaction, `Vouch ${id} (from <@${removed.author_id}> for <@${removed.target_id}>) was deleted.`);
}

module.exports = { vouch, vouches, top, remove };
