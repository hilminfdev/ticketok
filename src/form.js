// The ticket form: what members fill in when they click Create Ticket.
// Each server can turn it off or change its title and fields with /form.

const {
  ModalBuilder, LabelBuilder, TextInputBuilder, TextInputStyle, StringSelectMenuBuilder, UserSelectMenuBuilder,
} = require('discord.js');

const MAX_FIELDS = 5; // Discord allows 5 inputs per form
const DEFAULT_TITLE = 'Open a ticket';
const DEFAULT_FIELDS = [{ id: 'reason', label: 'What do you need help with?', type: 'paragraph', required: true }];

const TYPES = {
  short: 'Short text',
  paragraph: 'Long text',
  user: 'Member',
  choice: 'Dropdown',
};

function formOf(config) {
  return {
    enabled: config?.form_enabled !== false,
    title: config?.form_title || DEFAULT_TITLE,
    fields: Array.isArray(config?.form_fields) ? config.form_fields : DEFAULT_FIELDS,
  };
}

function newFieldId() {
  return `q${Math.random().toString(36).slice(2, 8)}`;
}

function buildModal(config, customId) {
  const form = formOf(config);
  const modal = new ModalBuilder().setCustomId(customId).setTitle(form.title.slice(0, 45));

  for (const f of form.fields) {
    const label = new LabelBuilder().setLabel(f.label.slice(0, 45));
    if (f.hint) label.setDescription(f.hint.slice(0, 100));

    if (f.type === 'short' || f.type === 'paragraph') {
      label.setTextInputComponent(
        new TextInputBuilder()
          .setCustomId(f.id)
          .setStyle(f.type === 'short' ? TextInputStyle.Short : TextInputStyle.Paragraph)
          .setMaxLength(f.type === 'short' ? 200 : 1000)
          .setRequired(Boolean(f.required)),
      );
    } else if (f.type === 'user') {
      label.setUserSelectMenuComponent(
        new UserSelectMenuBuilder()
          .setCustomId(f.id)
          .setPlaceholder('Pick a member')
          .setMinValues(f.required ? 1 : 0)
          .setMaxValues(1)
          .setRequired(Boolean(f.required)),
      );
    } else if (f.type === 'choice') {
      label.setStringSelectMenuComponent(
        new StringSelectMenuBuilder()
          .setCustomId(f.id)
          .setPlaceholder('Choose one')
          .setMinValues(f.required ? 1 : 0)
          .setMaxValues(1)
          .setRequired(Boolean(f.required))
          .addOptions(f.options.slice(0, 25).map((o) => ({ label: o.slice(0, 100), value: o.slice(0, 100) }))),
      );
    } else {
      continue;
    }
    modal.addLabelComponents(label);
  }
  return modal;
}

// Reads the submitted form. Returns the answers for display and the members to add to the ticket.
function readAnswers(config, fields) {
  const form = formOf(config);
  const answers = [];
  const addUsers = [];

  for (const f of form.fields) {
    let value = null;
    try {
      if (f.type === 'short' || f.type === 'paragraph') {
        value = fields.getTextInputValue(f.id)?.trim() || null;
      } else if (f.type === 'choice') {
        value = fields.getStringSelectValues(f.id)?.[0] ?? null;
      } else if (f.type === 'user') {
        const user = fields.getSelectedUsers(f.id)?.first();
        if (user) {
          value = `<@${user.id}>`;
          if (f.add_to_ticket !== false && !user.bot) addUsers.push(user.id);
        }
      }
    } catch {
      value = null; // the form changed while this member had it open
    }
    answers.push({ label: f.label, value });
  }
  return { answers, addUsers };
}

// Plain-text version of the answers, stored with the ticket and shown in the log.
function answersText(answers) {
  if (!answers.length) return null;
  return answers.map((a) => `${a.label}: ${a.value ?? '-'}`).join('\n').slice(0, 1500);
}

function describeField(f, i) {
  const bits = [TYPES[f.type] ?? f.type, f.required ? 'required' : 'optional'];
  if (f.type === 'user') bits.push(f.add_to_ticket === false ? 'not added to ticket' : 'added to ticket');
  if (f.type === 'choice') bits.push(`options: ${f.options.join(', ')}`);
  return `**${i + 1}. ${f.label}**\n${bits.join('  |  ')}${f.hint ? `\nHint: ${f.hint}` : ''}`;
}

module.exports = {
  MAX_FIELDS, DEFAULT_TITLE, DEFAULT_FIELDS, TYPES, formOf, newFieldId, buildModal, readAnswers, answersText, describeField,
};
