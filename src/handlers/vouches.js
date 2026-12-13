const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle,
  PermissionFlagsBits: P,
} = require('discord.js');
const db = require('../db');
const form = require('../form');
const { embed, reply, stars, missingPerms } = require('../util');

// How long the opener has to leave a vouch after the ticket is closed.
const VOUCH_WINDOW_DAYS = 7;

// The person being vouched for: whoever claimed the ticket. If claiming is optional on this server
// and nobody claimed it, the staff member who closed it.
function vouchTarget(ticket, config) {
  const id = config?.require_claim ? ticket.claimed_by : (ticket.claimed_by || ticket.closed_by);
  if (!id || id === ticket.user_id) return null;
  return id;
}

// Card wording each server can change with /vouch-settings.
function cardLabels(config) {
  return {
    title: config?.vouch_title || 'Vouch',
    staff: config?.vouch_staff_label || 'Handled by',
    customer: config?.vouch_customer_label || 'From',
  };
}

function buildVouchCard({ config, ticketNumber, rating, message, authorId, targetId, targetUser, total, vouchId, answers }) {
  const l = cardLabels(config);
  const name = targetUser?.username ?? 'staff';
  const card = embed(message)
    .setAuthor({ name: `${l.title}  |  ${name}`.slice(0, 256), iconURL: targetUser?.displayAvatarURL() })
    .addFields(
      { name: 'Rating', value: `${stars(rating)}  (${rating}/5)`, inline: true },
      { name: l.customer.slice(0, 256), value: `<@${authorId}>`, inline: true },
      { name: l.staff.slice(0, 256), value: `<@${targetId}>`, inline: true },
      ...(answers ?? []).slice(0, 20).map((a) => ({ name: a.label.slice(0, 256), value: String(a.value).slice(0, 1024) })),
    )
    .setFooter({ text: `Ticket #${ticketNumber}  |  Vouch ID ${vouchId}  |  ${name} has ${total} vouch${total === 1 ? '' : 'es'}` })
    .setTimestamp();
  return card;
}

// Called when a ticket closes. DMs the opener a 1-5 rating prompt.
// Returns 'sent', 'dm-closed' or 'skipped' (no vouch channel, or nobody from staff handled it).
async function requestVouch(guild, ticket, config) {
  const targetId = vouchTarget(ticket, config);
  if (!config?.vouch_channel_id || !targetId) return 'skipped';

  const [opener, target] = await Promise.all([
    guild.client.users.fetch(ticket.user_id).catch(() => null),
    guild.client.users.fetch(targetId).catch(() => null),
  ]);
  if (!opener || !target) return 'skipped';

  const row = new ActionRowBuilder().addComponents(
    [1, 2, 3, 4, 5].map((n) =>
      new ButtonBuilder()
        .setCustomId(`vouch:rate:${ticket.id}:${n}`)
        .setLabel(`${n} ★`)
        .setStyle(n >= 4 ? ButtonStyle.Primary : ButtonStyle.Secondary)),
  );
  const card = embed(
    [
      `Your ticket #${ticket.number} in **${guild.name}** is closed.`,
      `${cardLabels(config).staff}: **${target.username}**`,
      '',
      'How did it go? Pick a rating, then write a short review. It will be posted in the server\'s vouch channel.',
      '',
      `You can do this within ${VOUCH_WINDOW_DAYS} days.`,
    ].join('\n'),
    'Rate your support',
  );

  try {
    await opener.send({ embeds: [card], components: [row] });
    return 'sent';
  } catch {
    return 'dm-closed';
  }
}

// Checks that the button or form belongs to this user, the ticket is closed, still in time, and not vouched yet.
async function loadVouchable(interaction, ticketId) {
  const ticket = await db.getTicket(ticketId);
  if (!ticket || ticket.user_id !== interaction.user.id) {
    await reply(interaction, 'This vouch request is not for you.');
    return null;
  }
  if (ticket.status !== 'closed' || !ticket.closed_at) {
    await reply(interaction, 'This ticket is not closed yet.');
    return null;
  }
  const ageDays = (Date.now() - new Date(ticket.closed_at).getTime()) / 86_400_000;
  if (ageDays > VOUCH_WINDOW_DAYS) {
    await reply(interaction, 'This vouch request has expired.');
    return null;
  }
  if (await db.getVouchByTicket(ticket.id)) {
    await reply(interaction, 'You already left a vouch for this ticket.');
    return null;
  }
  return ticket;
}

async function rateButton(interaction) {
  const [, , ticketId, rating] = interaction.customId.split(':');
  const ticket = await loadVouchable(interaction, Number(ticketId));
  if (!ticket) return;

  const modal = new ModalBuilder()
    .setCustomId(`vouch:modal:${ticket.id}:${Number(rating)}`)
    .setTitle(`${stars(Number(rating))}  Ticket #${ticket.number}`)
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('message')
          .setLabel('Your review')
          .setPlaceholder('What went well, or what could be better?')
          .setStyle(TextInputStyle.Paragraph)
          .setMinLength(3)
          .setMaxLength(500)
          .setRequired(true),
      ),
    );
  return interaction.showModal(modal);
}

async function submitVouch(interaction) {
  const [, , ticketId, ratingText] = interaction.customId.split(':');
  const rating = Number(ratingText);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return reply(interaction, 'Invalid rating.');

  const ticket = await loadVouchable(interaction, Number(ticketId));
  if (!ticket) return;

  const guild = interaction.client.guilds.cache.get(ticket.guild_id);
  const config = await db.getConfig(ticket.guild_id);
  const targetId = vouchTarget(ticket, config);
  const channel = guild && config?.vouch_channel_id
    ? await guild.channels.fetch(config.vouch_channel_id).catch(() => null)
    : null;
  if (!guild || !targetId || !channel) return reply(interaction, 'Vouches are no longer set up in that server, so this could not be posted.');

  const missing = missingPerms(channel, guild.members.me, [
    [P.ViewChannel, 'View Channel'], [P.SendMessages, 'Send Messages'], [P.EmbedLinks, 'Embed Links'],
  ]);
  if (missing.length) return reply(interaction, 'I cannot post in that server\'s vouch channel right now. Please tell a server admin.');

  const message = interaction.fields.getTextInputValue('message').trim();
  const saved = await db.addVouch(ticket.guild_id, targetId, interaction.user.id, rating, message, ticket.id);
  if (!saved) return reply(interaction, 'You already left a vouch for this ticket.');

  const target = await interaction.client.users.fetch(targetId).catch(() => null);
  const stats = await db.vouchStats(ticket.guild_id, targetId);
  const name = target?.username ?? 'staff';
  const card = buildVouchCard({
    config,
    ticketNumber: ticket.number,
    rating,
    message,
    authorId: interaction.user.id,
    targetId,
    targetUser: target,
    total: stats.total,
    vouchId: saved.id,
    answers: form.answersForVouch(config, ticket),
  });

  const posted = await channel.send({ embeds: [card], allowedMentions: { parse: [] } });
  await db.setVouchMessage(saved.id, channel.id, posted.id);

  const thanks = { embeds: [embed(`Thanks. Your ${rating}/5 vouch for **${name}** was posted in **${guild.name}**.`, 'Vouch posted')], components: [] };
  if (interaction.isFromMessage()) return interaction.update(thanks);
  return reply(interaction, thanks);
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

module.exports = { requestVouch, rateButton, submitVouch, vouches, top, remove, buildVouchCard, cardLabels };
