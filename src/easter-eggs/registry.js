/**
 * Single source of truth for the hidden Easter Egg registry.
 *
 * Keep this module pure (zero React/DOM dependencies) so it can be unit-tested
 * directly with `node --test`.
 */

export const EASTER_EGG_REGISTRY = Object.freeze({
  whoami: Object.freeze({
    id: 'whoami',
    triggers: Object.freeze(['whoami', 'amal42']),
    title: 'whoami',
    theme: 'whoami',
    hasAmbientAudio: true,
  }),
  answer42: Object.freeze({
    id: 'answer42',
    triggers: Object.freeze(['42', 'the answer']),
    title: '42',
    theme: 'answer42',
    hasAmbientAudio: true,
  }),
  doom: Object.freeze({
    id: 'doom',
    triggers: Object.freeze(['doom', 'god emperor doom']),
    title: 'God Emperor Doom',
    theme: 'doom',
    hasAmbientAudio: true,
  }),
  batman: Object.freeze({
    id: 'batman',
    triggers: Object.freeze(['batman', 'gotham']),
    title: 'Gotham',
    theme: 'batman',
    hasAmbientAudio: true,
  }),
  marvel: Object.freeze({
    id: 'marvel',
    triggers: Object.freeze(['marvel', 'mcu']),
    title: 'MCU Timeline',
    theme: 'marvel',
    hasAmbientAudio: false,
  }),
  abhirami: Object.freeze({
    id: 'abhirami',
    triggers: Object.freeze(['abhirami']),
    title: 'Some moments stay.',
    theme: 'abhirami',
    hasAmbientAudio: false,
  }),
});

export const EASTER_EGG_IDS = Object.freeze(Object.keys(EASTER_EGG_REGISTRY));

export const EASTER_EGG_TRIGGER_LIST = Object.freeze(
  EASTER_EGG_IDS.flatMap((id) =>
    EASTER_EGG_REGISTRY[id].triggers.map((phrase) => ({ id, phrase }))
  )
);
