const { ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits: P } = require('discord.js');
const db = require('../db');
const form = require('../form');
const { embed, reply, missingPerms } = require('../util');
const { buildVouchCard, cardLabels } = require('./vouches');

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

  const o = interaction.options;
  const field = {
    id: form.newFieldId(),
    label: o.getString('label', true).trim(),
    type: o.getString('type', true),
    required: o.getBoolean('required') ?? true,
    hint: o.getString('hint')?.trim() || undefined,
    options: form.parseOptions(o.getString('options')),
    add_to_ticket: o.getBoolean('add_to_ticket') ?? undefined,
    show_in_vouch: o.getBoolean('show_in_vouch') ?? false,
  };
  const problem = form.validateField(field);
  if (problem) return reply(interaction, problem);

  const updated = await db.updateForm(interaction.guildId, { fields: [...current, field] });
  return reply(interaction, overview(updated, `Added **${field.label}**.`));
}

// Change only what is given; everything else about the question stays the same.
async function edit(interaction) {
  const config = await needConfig(interaction);
  if (!config) return;
  const current = form.formOf(config).fields.map((f) => ({ ...f }));
  const n = interaction.options.getInteger('number', true);
  if (n < 1 || n > current.length) return reply(interaction, `Pick a number from 1 to ${current.length}. See them with /form view.`);

  const o = interaction.options;
  const field = current[n - 1];
  const changes = {
    label: o.getString('label')?.trim(),
    type: o.getString('type') ?? undefined,
    required: o.getBoolean('required') ?? undefined,
    add_to_ticket: o.getBoolean('add_to_ticket') ?? undefined,
    show_in_vouch: o.getBoolean('show_in_vouch') ?? undefined,
  };
  const hint = o.getString('hint');
  if (hint !== null) changes.hint = hint.trim() === '-' ? undefined : hint.trim();
  const options = o.getString('options');
  if (options !== null) changes.options = form.parseOptions(options);

  const given = Object.entries(changes).filter(([k, v]) => v !== undefined || (k === 'hint' && hint !== null));
  if (!given.length) return reply(interaction, 'Nothing to change. Pick at least one option, like label or type.');
  for (const [k, v] of given) field[k] = v;

  const problem = form.validateField(field);
  if (problem) return reply(interaction, problem);

  current[n - 1] = field;
  const updated = await db.updateForm(interaction.guildId, { fields: current });
  return reply(interaction, overview(updated, `Updated question ${n}.`));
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

// /vouch-settings: where vouches go and how the card reads. With no options it just shows a sample.
async function vouchSettings(interaction) {
  const config = await needConfig(interaction);
  if (!config) return;
  const o = interaction.options;
  const changes = {};
  const notes = [];

  if (o.getBoolean('off')) {
    changes.vouch_channel_id = null;
    notes.push('Vouches are off. Closed tickets will not ask for a vouch.');
  } else {
    const channel = o.getChannel('channel');
    if (channel) {
      const missing = missingPerms(channel, interaction.guild.members.me, [
        [P.ViewChannel, 'View Channel'], [P.SendMessages, 'Send Messages'], [P.EmbedLinks, 'Embed Links'],
      ]);
      if (missing.length) return reply(interaction, `I am missing these permissions in ${channel}: ${missing.join(', ')}`);
      changes.vouch_channel_id = channel.id;
    }
  }
  const text = (name) => {
    const v = o.getString(name);
    if (v === null) return undefined;
    return v.trim() === '-' ? null : v.trim();
  };
  changes.vouch_title = text('title');
  changes.vouch_staff_label = text('staff_label');
  changes.vouch_customer_label = text('customer_label');

  const updated = await db.updateConfig(interaction.guildId, changes);
  const l = cardLabels(updated);
  const shown = form.formOf(updated).fields.filter((f) => f.show_in_vouch);
  const info = [
    ...notes,
    `Channel: ${updated.vouch_channel_id ? `<#${updated.vouch_channel_id}>` : 'off'}`,
    `Title: ${l.title}`,
    `Staff label: ${l.staff}`,
    `Customer label: ${l.customer}`,
    `Form answers shown: ${shown.length ? shown.map((f) => f.label).join(', ') : 'none (use /form edit show_in_vouch:True)'}`,
    `Claim required before close: ${updated.require_claim ? 'yes' : 'no'} (change with /settings)`,
    '',
    'Sample card:',
  ];
  const sample = buildVouchCard({
    config: updated,
    ticketNumber: 1,
    rating: 5,
    message: 'Fast and safe trade, thank you.',
    authorId: interaction.user.id,
    targetId: interaction.client.user.id,
    targetUser: interaction.client.user,
    total: 1,
    vouchId: 1,
    answers: shown.map((f) => ({ label: f.label, value: f.type === 'user' ? `<@${interaction.user.id}>` : '(answer)' })),
  });
  return reply(interaction, { embeds: [embed(info.join('\n'), 'Vouch settings'), sample], allowedMentions: { parse: [] } });
}

const subcommands = { view, toggle, title, add, edit, remove, reset };

module.exports = {
  form: (interaction) => subcommands[interaction.options.getSubcommand()](interaction),
  preview,
  previewSubmit,
  vouchSettings,
};
