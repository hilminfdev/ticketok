const { ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits: P } = require('discord.js');
const db = require('../db');
const form = require('../form');
const { embed, reply, missingPerms } = require('../util');

async function needConfig(interaction) {
  const config = await db.getConfig(interaction.guildId);
  if (!config) await reply(interaction, 'Run **/setup** first.');
  return config;
}

function overview(config, note) {
  const f = form.formOf(config);
  const lines = [
    `Form: **${f.enabled ? 'on' : 'off'}**${f.enabled ? '' : ' (tickets open straight away, no questions)'}`,
    `Title: ${f.title}`,
    '',
    f.fields.length ? f.fields.map(form.describeField).join('\n\n') : 'No fields. Add one with /form add.',
  ];
  if (note) lines.unshift(note, '');
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('form:preview').setLabel('Preview form').setStyle(ButtonStyle.Secondary)
      .setDisabled(!f.fields.length),
  );
  return { embeds: [embed(lines.join('\n'), 'Ticket form')], components: [row] };
}

async function view(interaction) {
  const config = await needConfig(interaction);
  if (config) return reply(interaction, overview(config));
}

async function toggle(interaction) {
  if (!(await needConfig(interaction))) return;
  const enabled = interaction.options.getBoolean('enabled', true);
  const config = await db.updateForm(interaction.guildId, { enabled });
  return reply(interaction, overview(config, enabled ? 'The form is on.' : 'The form is off.'));
}

async function title(interaction) {
  if (!(await needConfig(interaction))) return;
  const text = interaction.options.getString('text', true).trim();
  const config = await db.updateForm(interaction.guildId, { title: text });
  return reply(interaction, overview(config, 'Title updated.'));
}

async function add(interaction) {
  const config = await needConfig(interaction);
  if (!config) return;
  const current = form.formOf(config).fields;
  if (current.length >= form.MAX_FIELDS) {
    return reply(interaction, `A form can have at most ${form.MAX_FIELDS} fields. Remove one first with /form remove.`);
  }

  const type = interaction.options.getString('type', true);
  const field = {
    id: form.newFieldId(),
    label: interaction.options.getString('label', true).trim(),
    type,
    required: interaction.options.getBoolean('required') ?? true,
  };
  const hint = interaction.options.getString('hint')?.trim();
  if (hint) field.hint = hint;

  if (type === 'choice') {
    const raw = interaction.options.getString('options') ?? '';
    const options = [...new Set(raw.split(',').map((o) => o.trim()).filter(Boolean))];
    if (options.length < 1) return reply(interaction, 'A Dropdown needs options, separated by commas. Example: `Buy, Sell, Trade`');
    if (options.length > 25) return reply(interaction, 'A Dropdown can have at most 25 options.');
    if (options.some((o) => o.length > 100)) return reply(interaction, 'Each option can be at most 100 characters.');
    field.options = options;
  }
  if (type === 'user') field.add_to_ticket = interaction.options.getBoolean('add_to_ticket') ?? true;

  const updated = await db.updateForm(interaction.guildId, { fields: [...current, field] });
  return reply(interaction, overview(updated, `Added **${field.label}**.`));
}

async function remove(interaction) {
  const config = await needConfig(interaction);
  if (!config) return;
  const current = form.formOf(config).fields;
  const n = interaction.options.getInteger('number', true);
  if (n < 1 || n > current.length) return reply(interaction, `Pick a number from 1 to ${current.length}. See them with /form view.`);
  const [gone] = current.splice(n - 1, 1);
  const updated = await db.updateForm(interaction.guildId, { fields: current });
  return reply(interaction, overview(updated, `Removed **${gone.label}**.`));
}

async function reset(interaction) {
  if (!(await needConfig(interaction))) return;
  const config = await db.updateForm(interaction.guildId, { enabled: true, title: null, fields: null });
  return reply(interaction, overview(config, 'The form is back to the default.'));
}

async function preview(interaction) {
  const config = await needConfig(interaction);
  if (!config) return;
  if (!form.formOf(config).fields.length) return reply(interaction, 'The form has no fields.');
  return interaction.showModal(form.buildModal(config, 'form:preview-submit'));
}

async function previewSubmit(interaction) {
  const config = await db.getConfig(interaction.guildId);
  const { answers, addUsers } = form.readAnswers(config, interaction.fields);
  const lines = answers.map((a) => `**${a.label}**\n${a.value ?? '-'}`);
  if (addUsers.length) lines.push('', `Would be added to the ticket: ${addUsers.map((id) => `<@${id}>`).join(', ')}`);
  return reply(interaction, { embeds: [embed(lines.join('\n'), 'Preview only, no ticket was opened')], allowedMentions: { parse: [] } });
}

async function vouchChannel(interaction) {
  if (!(await needConfig(interaction))) return;
  const channel = interaction.options.getChannel('channel');
  if (!channel) {
    await db.setVouchChannel(interaction.guildId, null);
    return reply(interaction, 'Vouches are off. Closed tickets will not ask for a vouch.');
  }
  const missing = missingPerms(channel, interaction.guild.members.me, [
    [P.ViewChannel, 'View Channel'], [P.SendMessages, 'Send Messages'], [P.EmbedLinks, 'Embed Links'],
  ]);
  if (missing.length) return reply(interaction, `I am missing these permissions in ${channel}: ${missing.join(', ')}`);
  await db.setVouchChannel(interaction.guildId, channel.id);
  return reply(interaction, `Vouches will be posted in ${channel}. After a ticket closes, the person who opened it gets a DM to rate the staff member who handled it.`);
}

const subcommands = { view, toggle, title, add, remove, reset };

module.exports = {
  form: (interaction) => subcommands[interaction.options.getSubcommand()](interaction),
  preview,
  previewSubmit,
  vouchChannel,
};
